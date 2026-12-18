#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../../.." && pwd)"

source "$SCRIPT_DIR/deploy/project-env-lib.sh"

NAME="durevcode"
NAME_EXPLICIT=0
PROJECT_DIR=""
PROJECT_REF=""
DURECODE_SOURCE="$REPO_ROOT"
SECRETS_FILE=""
DEFAULT_SECRETS="$REPO_ROOT/agents/durevcode/.env"
ENGINES="all"
CPUS="2"
MEMORY_MB="8192"
DISK_GB="60"
SSH_PORT="2222"
CONNECT="${DUREVCODE_KVM_CONNECT:-qemu:///system}"
IMAGE_PATH=""
IMAGE_URL="${DUREVCODE_KVM_IMAGE_URL:-https://cloud-images.ubuntu.com/noble/current/noble-server-cloudimg-amd64.img}"
OS_VARIANT="${DUREVCODE_KVM_OS_VARIANT:-ubuntu24.04}"
BOOT_MODE="${DUREVCODE_KVM_BOOT:-hd}"
DRY_RUN=0
DESTROY=0
UPDATE=0
COPY_AUTH=0
declare -a PROJECT_ENV_SPECS=()
declare -a PROJECT_COMMAND_SPECS=()

CACHE_DIR="${XDG_CACHE_HOME:-$HOME/.cache}/durevcode/kvm"
STATE_ROOT="${XDG_STATE_HOME:-$HOME/.local/share}/durevcode/kvm"
SERVICE_USER="durevcode"
SERVICE_HOME="/home/durevcode"
ADMIN_USER="durevcode-admin"
ADMIN_HOME="/home/durevcode-admin"
DURECODE_DIR="/opt/durevcode"

log() {
    printf '>>> %s\n' "$*"
}

usage() {
    cat <<'EOF'
Usage: agents/durevcode/scripts/deploy-kvm.sh --project <path|git-url> [options]

Options:
  --name <name>            VM name and project id (default: durevcode)
  --project <path|git-url> Project source directory or GitHub/git URL to copy without env files
  --project-ref <ref>      Branch, tag or commit for a git URL project (default: repository default branch)
  --durevcode-source <path> DurevCode repository source (default: this repo)
  --secrets <file>         KEY=VALUE runtime env file; or export TELEGRAM_BOT_API_TOKEN and DUREVCODE_CHAT_ID
  --project-env <subpath>=<file> Per-subproject env file stored outside the workspace for a monorepo
  --project-command <subpath>=<cmd> Service command for a --project-env subproject systemd unit
  --engines <list|all>     Engines to configure for RAG (default: all)
  --cpus <n>               vCPU count (default: 2)
  --memory <MB>            Memory in MiB (default: 8192)
  --disk <GB>              Disk size in GiB (default: 60)
  --ssh-port <port>        SSH forward port for passt/session mode (default: 2222)
  --connect <uri>          libvirt URI (default: qemu:///system)
  --image <path>           Local base cloud image; skips download
  --image-url <url>        Cloud image URL when --image is not set
  --os-variant <name>      libvirt os-variant (default: ubuntu24.04)
  --boot <boot>            virt-install boot mode (default: hd)
  --copy-auth              Copy already configured engine auth/config files from host user
  --update                 Reuse an existing VM, resync code and re-run provisioning
  --destroy                Destroy and undefine the named VM and delete its disks
  --dry-run                Print the deployment plan without creating anything
  -h, --help               Show this help
EOF
}

while [[ $# -gt 0 ]]; do
    case "$1" in
        --name) NAME="${2:?}"; NAME_EXPLICIT=1; shift 2 ;;
        --project) PROJECT_DIR="${2:?}"; shift 2 ;;
        --project-ref) PROJECT_REF="${2:?}"; shift 2 ;;
        --durevcode-source) DURECODE_SOURCE="${2:?}"; shift 2 ;;
        --secrets) SECRETS_FILE="${2:?}"; shift 2 ;;
        --project-env) PROJECT_ENV_SPECS+=("${2:?}"); shift 2 ;;
        --project-command) PROJECT_COMMAND_SPECS+=("${2:?}"); shift 2 ;;
        --engines) ENGINES="${2:?}"; shift 2 ;;
        --cpus) CPUS="${2:?}"; shift 2 ;;
        --memory) MEMORY_MB="${2:?}"; shift 2 ;;
        --disk) DISK_GB="${2:?}"; shift 2 ;;
        --ssh-port) SSH_PORT="${2:?}"; shift 2 ;;
        --connect) CONNECT="${2:?}"; shift 2 ;;
        --image) IMAGE_PATH="${2:?}"; shift 2 ;;
        --image-url) IMAGE_URL="${2:?}"; shift 2 ;;
        --os-variant) OS_VARIANT="${2:?}"; shift 2 ;;
        --boot) BOOT_MODE="${2:?}"; shift 2 ;;
        --copy-auth) COPY_AUTH=1; shift ;;
        --update) UPDATE=1; shift ;;
        --destroy) DESTROY=1; shift ;;
        --dry-run) DRY_RUN=1; shift ;;
        -h|--help) usage; exit 0 ;;
        *) printf 'unknown option: %s\n' "$1" >&2; usage >&2; exit 2 ;;
    esac
done

if [[ -z "$PROJECT_DIR" && "$DESTROY" -eq 0 ]]; then
    printf '%s\n' '--project is required' >&2
    usage >&2
    exit 2
fi
if [[ ! "$CPUS" =~ ^[1-9][0-9]*$ ]]; then
    printf 'invalid --cpus value: %s\n' "$CPUS" >&2
    exit 2
fi

is_git_url() {
    [[ "$1" =~ ^(https?://|ssh://|git://|git@) ]]
}

PROJECT_IS_URL=0
if [[ -n "$PROJECT_DIR" ]]; then
    if is_git_url "$PROJECT_DIR"; then
        PROJECT_IS_URL=1
        if [[ "$NAME_EXPLICIT" -eq 0 ]]; then
            derived="$(basename "${PROJECT_DIR%/}" .git | tr '[:upper:]' '[:lower:]' | tr -c 'a-z0-9._-' '-')"
            derived="${derived%-}"
            if [[ -n "$derived" ]]; then NAME="$derived"; fi
        fi
    else
        if [[ ! -d "$PROJECT_DIR" ]]; then
            printf 'project directory does not exist: %s\n' "$PROJECT_DIR" >&2
            exit 1
        fi
        PROJECT_DIR="$(cd "$PROJECT_DIR" && pwd)"
    fi
fi
if [[ ! -d "$DURECODE_SOURCE" && "$DESTROY" -eq 0 ]]; then
    printf 'durevcode source directory does not exist: %s\n' "$DURECODE_SOURCE" >&2
    exit 1
fi
DURECODE_SOURCE="$(cd "$DURECODE_SOURCE" && pwd)"
if [[ -z "$SECRETS_FILE" ]]; then
    if [[ -z "${TELEGRAM_BOT_API_TOKEN:-}" || -z "${DUREVCODE_CHAT_ID:-}" ]]; then
        if [[ -f "$DEFAULT_SECRETS" ]]; then
            SECRETS_FILE="$DEFAULT_SECRETS"
        fi
    fi
elif [[ ! -f "$SECRETS_FILE" ]]; then
    printf 'secrets file does not exist: %s\n' "$SECRETS_FILE" >&2
    exit 1
fi
STATE_DIR="$STATE_ROOT/$NAME"
WORKSPACE_DIR="/srv/projects/$NAME"

SSH_KEY="$STATE_DIR/id_ed25519"
KNOWN_HOSTS="$STATE_DIR/known_hosts"
DISK_PATH="$STATE_DIR/disk.qcow2"
SEED_PATH="$STATE_DIR/seed.iso"
WORK_DIR="$STATE_DIR/cloud-init"
RUNTIME_ENV_LOCAL="$STATE_DIR/runtime.env"
DEPLOY_STAGE="$STATE_DIR/deploy-files"

declare -a PROJECT_ENV_SUBPATHS=()
declare -a PROJECT_ENV_FILES=()
declare -a PROJECT_ENV_SLUGS=()
declare -A PROJECT_COMMAND_BY_SUBPATH=()

validate_project_env_mappings() {
    local spec subpath file dir base slug command
    local -A seen_subpath=()
    local -A seen_slug=()
    local -A seen_command=()
    if ((${#PROJECT_ENV_SPECS[@]} > 0)); then
        for spec in "${PROJECT_ENV_SPECS[@]}"; do
            if [[ "$spec" != *=* ]]; then
                printf 'invalid --project-env value: %s (expected <subpath>=<file>)\n' "$spec" >&2
                exit 1
            fi
            subpath="${spec%%=*}"
            file="${spec#*=}"
            project_env_validate_subpath "$subpath" || exit 1
            if [[ -z "$file" || ! -f "$file" ]]; then
                printf 'project env file does not exist: %s\n' "$file" >&2
                exit 1
            fi
            dir="$(cd "$(dirname "$file")" && pwd)"
            base="$(basename "$file")"
            file="$dir/$base"
            slug="$(project_env_slug "$subpath")"
            if [[ -n "${seen_subpath[$subpath]:-}" ]]; then
                printf 'duplicate --project-env subpath: %s\n' "$subpath" >&2
                exit 1
            fi
            if [[ -n "${seen_slug[$slug]:-}" ]]; then
                printf 'project env slug collision for %s: %s\n' "$subpath" "$slug" >&2
                exit 1
            fi
            seen_subpath[$subpath]=1
            seen_slug[$slug]=1
            PROJECT_ENV_SUBPATHS+=("$subpath")
            PROJECT_ENV_FILES+=("$file")
            PROJECT_ENV_SLUGS+=("$slug")
        done
    fi
    if ((${#PROJECT_COMMAND_SPECS[@]} > 0)); then
        for spec in "${PROJECT_COMMAND_SPECS[@]}"; do
            if [[ "$spec" != *=* ]]; then
                printf 'invalid --project-command value: %s (expected <subpath>=<command>)\n' "$spec" >&2
                exit 1
            fi
            subpath="${spec%%=*}"
            command="${spec#*=}"
            if [[ -z "${seen_subpath[$subpath]:-}" ]]; then
                printf '%s\n' "--project-command requires matching --project-env for $subpath" >&2
                exit 1
            fi
            if [[ -n "${seen_command[$subpath]:-}" ]]; then
                printf 'duplicate --project-command subpath: %s\n' "$subpath" >&2
                exit 1
            fi
            if [[ -z "$command" || "$command" == *$'\n'* || "$command" == *$'\r'* ]]; then
                printf 'invalid --project-command for %s\n' "$subpath" >&2
                exit 1
            fi
            seen_command[$subpath]=1
            PROJECT_COMMAND_BY_SUBPATH[$subpath]="$command"
        done
    fi
}

prepare_project_envs() {
    local stage="$DEPLOY_STAGE/project-envs"
    local manifest="$stage/manifest.tsv"
    local i slug subpath file command
    rm -rf "$stage"
    mkdir -p "$stage"
    chmod 0700 "$stage"
    : > "$manifest"
    chmod 0600 "$manifest"
    if ((${#PROJECT_ENV_SUBPATHS[@]} == 0)); then
        return
    fi
    for i in "${!PROJECT_ENV_SUBPATHS[@]}"; do
        subpath="${PROJECT_ENV_SUBPATHS[$i]}"
        file="${PROJECT_ENV_FILES[$i]}"
        slug="${PROJECT_ENV_SLUGS[$i]}"
        command="${PROJECT_COMMAND_BY_SUBPATH[$subpath]:-}"
        cp "$file" "$stage/$slug.env"
        chmod 0600 "$stage/$slug.env"
        printf '%s\t%s\t%s\n' \
            "$slug" \
            "$(printf '%s' "$subpath" | base64 -w0)" \
            "$(printf '%s' "$command" | base64 -w0)" >> "$manifest"
    done
}

validate_project_env_mappings

if [[ "$CONNECT" == *"/system" ]]; then
    SSH_PLAN="durevcode@<libvirt-default-dhcp-ip>:22"
else
    SSH_PLAN="durevcode@127.0.0.1:$SSH_PORT (passt)"
fi

if [[ "$DRY_RUN" -eq 1 ]]; then
    cat <<EOF
durevcode kvm deployment plan
  vm name: $NAME
  libvirt: $CONNECT
  vcpus: $CPUS
  domain disk: $DISK_PATH (${DISK_GB}G standalone qcow2)
  ssh endpoint: $SSH_PLAN
  project source: ${PROJECT_DIR}${PROJECT_REF:+ @ $PROJECT_REF}
  workspace in vm: $WORKSPACE_DIR
  project mode: $([[ "$PROJECT_IS_URL" -eq 1 ]] && printf "git clone" || printf "local directory")
  durevcode source: $DURECODE_SOURCE -> $DURECODE_DIR
  seeds: openssl/cloud-localds user-data + meta-data at $WORK_DIR
  images: ${IMAGE_PATH:-$IMAGE_URL} -> $CACHE_DIR
  secrets: ${SECRETS_FILE:-environment variables}
  engines: $ENGINES
  copy auth: $COPY_AUTH
  update: $UPDATE
  destroy: $DESTROY
EOF
    if ((${#PROJECT_ENV_SUBPATHS[@]} > 0)); then
        printf '  project envs:\n'
        for i in "${!PROJECT_ENV_SUBPATHS[@]}"; do
            subpath="${PROJECT_ENV_SUBPATHS[$i]}"
            file="${PROJECT_ENV_FILES[$i]}"
            slug="${PROJECT_ENV_SLUGS[$i]}"
            command="${PROJECT_COMMAND_BY_SUBPATH[$subpath]:-}"
            if [[ -n "$command" ]]; then
                printf '    %s -> /etc/durevcode/projects/%s.env (%s, unit command: %s)\n' \
                    "$subpath" "$slug" "$file" "$command"
            else
                printf '    %s -> /etc/durevcode/projects/%s.env (%s)\n' \
                    "$subpath" "$slug" "$file"
            fi
        done
    fi
    exit 0
fi

virsh_cmd() {
    virsh --connect "$CONNECT" "$@"
}

ensure_domain_running() {
    local state
    state="$(LC_ALL=C virsh --connect "$CONNECT" domstate "$NAME" 2>/dev/null || true)"
    state="${state%%$'\n'*}"
    if [[ "$state" == "running" ]]; then
        return
    fi
    if [[ "$state" == "paused" ]]; then
        log "Resuming paused VM $NAME"
        if ! virsh_cmd resume "$NAME"; then
            printf 'failed to resume VM %s\n' "$NAME" >&2
            exit 1
        fi
        return
    fi
    log "Starting existing VM $NAME (state: ${state:-unknown})"
    if ! virsh_cmd start "$NAME"; then
        printf 'failed to start VM %s\n' "$NAME" >&2
        exit 1
    fi
}

domain_vcpu_config() {
    local xml max current
    xml="$(LC_ALL=C virsh --connect "$CONNECT" dumpxml --inactive "$NAME" 2>/dev/null || true)"
    max="$(printf '%s\n' "$xml" | sed -nE 's/.*<vcpu[^>]*>([0-9]+)<\/vcpu>.*/\1/p' | head -n 1)"
    current="$(printf '%s\n' "$xml" | sed -nE "s/.*<vcpu[^>]*current='([0-9]+)'[^>]*>.*/\1/p" | head -n 1)"
    printf '%s %s' "${max:-}" "${current:-$max}"
}

apply_domain_vcpus() {
    local config max current state live
    config="$(domain_vcpu_config)"
    max="${config%% *}"
    current="${config#* }"
    if [[ -z "$max" || -z "$current" ]]; then
        log "warning: could not read vCPU configuration for VM $NAME"
        return
    fi
    state="$(LC_ALL=C virsh --connect "$CONNECT" domstate "$NAME" 2>/dev/null | head -n 1 || true)"
    live=""
    if [[ "$state" != "shut off" ]]; then
        live="$(LC_ALL=C virsh --connect "$CONNECT" vcpucount "$NAME" --live --active 2>/dev/null | tr -d '[:space:]' || true)"
    fi
    if [[ "$max" == "$CPUS" && "$current" == "$CPUS" && ( -z "$live" || "$live" == "$CPUS" ) ]]; then
        return
    fi
    log "Reconfiguring VM $NAME vCPUs: ${live:-$current}/${max} -> $CPUS"
    if [[ "$state" != "shut off" ]]; then
        log "Stopping VM $NAME to change vCPUs"
        virsh_cmd shutdown "$NAME" >/dev/null 2>&1 || true
        for attempt in $(seq 1 60); do
            state="$(LC_ALL=C virsh --connect "$CONNECT" domstate "$NAME" 2>/dev/null | head -n 1 || true)"
            if [[ "$state" == "shut off" ]]; then
                break
            fi
            sleep 2
        done
        if [[ "$state" != "shut off" ]]; then
            printf 'VM %s did not shut down; cannot change vCPUs to %s\n' "$NAME" "$CPUS" >&2
            exit 1
        fi
    fi
    if [[ "$max" != "$CPUS" || "$current" != "$CPUS" ]]; then
        if (( CPUS < max )); then
            if ! virsh_cmd setvcpus "$NAME" "$CPUS" --config >/dev/null; then
                printf 'failed to set VM %s vCPUs to %s\n' "$NAME" "$CPUS" >&2
                exit 1
            fi
            if ! virsh_cmd setvcpus "$NAME" "$CPUS" --config --maximum >/dev/null; then
                printf 'failed to set VM %s maximum vCPUs to %s\n' "$NAME" "$CPUS" >&2
                exit 1
            fi
        else
            if ! virsh_cmd setvcpus "$NAME" "$CPUS" --config --maximum >/dev/null; then
                printf 'failed to set VM %s maximum vCPUs to %s\n' "$NAME" "$CPUS" >&2
                exit 1
            fi
            if ! virsh_cmd setvcpus "$NAME" "$CPUS" --config >/dev/null; then
                printf 'failed to set VM %s vCPUs to %s\n' "$NAME" "$CPUS" >&2
                exit 1
            fi
        fi
    fi
}

discover_vm_ip() {
    local ip=""
    ip="$(LC_ALL=C virsh --connect "$CONNECT" domifaddr "$NAME" --source lease 2>/dev/null | sed -nE 's/.*ipv4[[:space:]]+([0-9]+\.[0-9]+\.[0-9]+\.[0-9]+)(\/[0-9]+)?.*/\1/p' | head -n 1)"
    if [[ -z "$ip" && -n "$LIBVIRT_NETWORK" ]]; then
        ip="$(LC_ALL=C virsh --connect "$CONNECT" net-dhcp-leases "$LIBVIRT_NETWORK" 2>/dev/null | sed -nE 's/.*ipv4[[:space:]]+([0-9]+\.[0-9]+\.[0-9]+\.[0-9]+)(\/[0-9]+)?.*/\1/p' | head -n 1)"
    fi
    if [[ -z "$ip" ]]; then
        ip="$(LC_ALL=C virsh --connect "$CONNECT" domifaddr "$NAME" --source arp 2>/dev/null | sed -nE 's/.*ipv4[[:space:]]+([0-9]+\.[0-9]+\.[0-9]+\.[0-9]+)(\/[0-9]+)?.*/\1/p' | head -n 1)"
    fi
    printf '%s' "$ip"
}

grant_qemu_access() {
    if [[ "$CONNECT" != *"/system" ]]; then
        return
    fi
    local qemu_user="libvirt-qemu"
    if ! id -u "$qemu_user" >/dev/null 2>&1; then
        return
    fi
    if ! command -v setfacl >/dev/null 2>&1; then
        printf 'warning: setfacl is unavailable; libvirt-qemu may not be able to traverse %s\n' "$STATE_DIR" >&2
        return
    fi
    local dir="$STATE_DIR"
    while [[ -n "$dir" && "$dir" != "/" ]]; do
        if [[ -d "$dir" && "$(stat -c '%u' "$dir" 2>/dev/null || true)" == "$(id -u)" ]]; then
            setfacl -m "u:$qemu_user:--x" "$dir" 2>/dev/null || true
        fi
        dir="$(dirname "$dir")"
    done
    if [[ -f "$DISK_PATH" ]]; then
        setfacl -m "u:$qemu_user:rw-" "$DISK_PATH" 2>/dev/null || true
    fi
    if [[ -f "$SEED_PATH" ]]; then
        setfacl -m "u:$qemu_user:r--" "$SEED_PATH" 2>/dev/null || true
    fi
}

destroy_vm() {
    if virsh_cmd dominfo "$NAME" >/dev/null 2>&1; then
        log "Destroying VM $NAME"
        virsh_cmd destroy "$NAME" >/dev/null 2>&1 || true
        virsh_cmd undefine "$NAME" --nvram >/dev/null 2>&1 || virsh_cmd undefine "$NAME" >/dev/null 2>&1 || true
    fi
    rm -f "$DISK_PATH" "$SEED_PATH" "$KNOWN_HOSTS"
    log "Removed VM $NAME"
}

if [[ "$DESTROY" -eq 1 ]]; then
    if ! command -v virsh >/dev/null 2>&1; then
        printf 'virsh is required to destroy a VM\n' >&2
        exit 1
    fi
    destroy_vm
    exit 0
fi

if [[ ! -e /dev/kvm ]]; then
    virt_type="$(systemd-detect-virt 2>/dev/null || true)"
    printf 'KVM is not available on this host: /dev/kvm is missing.\n' >&2
    if ! grep -qE '^flags[[:space:]]*:.* (vmx|svm)( |$)' /proc/cpuinfo; then
        printf 'CPU virtualization flags (vmx/svm) are not exposed to this guest.\n' >&2
        printf 'Messages like "Hypervisor detected: KVM" or kvm-clock in dmesg mean this OS itself is a guest on a hypervisor; they do not make /dev/kvm available inside it.\n' >&2
    fi
    printf 'Enable nested virtualization on the host and expose vmx/svm to this guest, then boot it again:\n' >&2
    printf '  KVM/libvirt/QEMU host (Intel): echo "options kvm_intel nested=1" | sudo tee /etc/modprobe.d/kvm.conf (AMD: kvm_amd nested=1), reload modules or reboot\n' >&2
    printf '  libvirt domain CPU: host-passthrough with vmx/svm feature (QEMU: -cpu host,+vmx or +svm)\n' >&2
    printf '  VirtualBox host: power off VM, Settings -> System -> Processor -> Enable Nested VT-x/AMD-V, or VBoxManage modifyvm "<vm-name>" --nested-hw-virt on\n' >&2
    printf 'Inside guest after host change: sudo modprobe kvm_intel (or kvm_amd) && ls -l /dev/kvm\n' >&2
    exit 1
fi
if [[ ! -r /dev/kvm || ! -w /dev/kvm ]]; then
    printf 'KVM device /dev/kvm is not accessible by %s; add the user to the kvm/libvirt group and re-login.\n' "${USER:-current user}" >&2
    exit 1
fi

missing_tools=()
for tool in qemu-img virt-install virsh curl ssh rsync scp ssh-keygen; do
    if ! command -v "$tool" >/dev/null 2>&1; then
        missing_tools+=("$tool")
    fi
done
if [[ ${#missing_tools[@]} -gt 0 ]]; then
    printf 'required host commands are missing: %s\n' "${missing_tools[*]}" >&2
    printf 'Ubuntu/Debian: sudo apt-get update && sudo apt-get install -y qemu-system-x86 qemu-utils libvirt-daemon-system libvirt-clients virtinst cloud-image-utils xorriso\n' >&2
    printf 'Fedora/RHEL: sudo dnf install -y qemu-kvm qemu-img libvirt virt-install cloud-utils xorriso\n' >&2
    exit 1
fi

SEED_TOOL=""
for tool in cloud-localds genisoimage mkisofs xorriso; do
    if command -v "$tool" >/dev/null 2>&1; then
        SEED_TOOL="$tool"
        break
    fi
done
if [[ -z "$SEED_TOOL" ]]; then
    printf 'one of cloud-localds, genisoimage, mkisofs or xorriso is required\n' >&2
    exit 1
fi

NETWORK_MODE=""
LIBVIRT_NETWORK=""
if [[ "$CONNECT" == *"/system" ]]; then
    if ! LC_ALL=C virsh --connect "$CONNECT" net-list --name 2>/dev/null | grep -qx default; then
        LC_ALL=C virsh --connect "$CONNECT" net-start default >/dev/null 2>&1 || true
    fi
    if LC_ALL=C virsh --connect "$CONNECT" net-list --name 2>/dev/null | grep -qx default; then
        NETWORK_MODE="libvirt"
        LIBVIRT_NETWORK="default"
    fi
fi
if [[ -z "$NETWORK_MODE" ]]; then
    if command -v passt >/dev/null 2>&1; then
        NETWORK_MODE="passt"
    else
        printf 'no usable VM network: start libvirt default network on %s or install passt (sudo apt-get install -y passt) for session mode\n' "$CONNECT" >&2
        exit 1
    fi
fi

if [[ -z "$SECRETS_FILE" ]]; then
    if [[ -z "${TELEGRAM_BOT_API_TOKEN:-}" || -z "${DUREVCODE_CHAT_ID:-}" ]]; then
        printf 'provide --secrets <file> or export TELEGRAM_BOT_API_TOKEN and DUREVCODE_CHAT_ID\n' >&2
        exit 1
    fi
fi

mkdir -p "$STATE_DIR" "$WORK_DIR" "$CACHE_DIR" "$DEPLOY_STAGE"
chmod 0700 "$STATE_DIR"
grant_qemu_access
prepare_project_envs

if [[ ! -f "$SSH_KEY" ]]; then
    log "Generating deployment SSH key"
    ssh-keygen -q -t ed25519 -N '' -C "durevcode-kvm-$NAME" -f "$SSH_KEY"
    chmod 0600 "$SSH_KEY"
fi
PUBLIC_KEY="$(cat "$SSH_KEY.pub")"

if [[ -n "$SECRETS_FILE" ]]; then
    log "Using secrets file $SECRETS_FILE"
    : > "$RUNTIME_ENV_LOCAL"
    chmod 0600 "$RUNTIME_ENV_LOCAL"
    while IFS= read -r raw_line || [[ -n "$raw_line" ]]; do
        line="${raw_line%$'\r'}"
        trimmed="${line#"${line%%[![:space:]]*}"}"
        trimmed="${trimmed%"${trimmed##*[![:space:]]}"}"
        [[ -z "$trimmed" || "$trimmed" == \#* ]] && continue
        if [[ "$trimmed" == export[[:space:]]* ]]; then
            trimmed="${trimmed#export}"
            trimmed="${trimmed#"${trimmed%%[![:space:]]*}"}"
        fi
        [[ "$trimmed" == *=* ]] || continue
        key="${trimmed%%=*}"
        key="${key%"${key##*[![:space:]]}"}"
        value="${trimmed#*=}"
        value="${value#"${value%%[![:space:]]*}"}"
        value="${value%"${value##*[![:space:]]}"}"
        if [[ "$value" == \"*\" && "$value" == *\" && ${#value} -ge 2 ]]; then value="${value:1:${#value}-2}"; fi
        if [[ "$value" == \'*\' && "$value" == *\' && ${#value} -ge 2 ]]; then value="${value:1:${#value}-2}"; fi
        printf '%s=%s\n' "$key" "$value" >> "$RUNTIME_ENV_LOCAL"
    done < "$SECRETS_FILE"
else
    : > "$RUNTIME_ENV_LOCAL"
    chmod 0600 "$RUNTIME_ENV_LOCAL"
    printf 'TELEGRAM_BOT_API_TOKEN=%s\n' "$TELEGRAM_BOT_API_TOKEN" >> "$RUNTIME_ENV_LOCAL"
    printf 'DUREVCODE_CHAT_ID=%s\n' "$DUREVCODE_CHAT_ID" >> "$RUNTIME_ENV_LOCAL"
    for key in DUREVCODE_ALLOWED_USERS DUREVCODE_LANG DUREVCODE_CHAT_LANG DUREVCODE_ENGINE DUREVCODE_ENGINE_PROVIDER; do
        if [[ -n "${!key:-}" ]]; then
            printf '%s=%s\n' "$key" "${!key}" >> "$RUNTIME_ENV_LOCAL"
        fi
    done
fi

if [[ "$PROJECT_IS_URL" -eq 1 ]]; then
    if ! command -v git >/dev/null 2>&1; then
        printf 'git is required to clone --project URL\n' >&2
        exit 1
    fi
    CLONE_DIR="$STATE_DIR/project-clone"
    rm -rf "$CLONE_DIR"
    log "Cloning $PROJECT_DIR${PROJECT_REF:+ at $PROJECT_REF}"
    if [[ -n "$PROJECT_REF" ]]; then
        git clone --depth 1 --branch "$PROJECT_REF" "$PROJECT_DIR" "$CLONE_DIR"
    else
        git clone --depth 1 "$PROJECT_DIR" "$CLONE_DIR"
    fi
    PROJECT_DIR="$CLONE_DIR"
fi

if virsh_cmd dominfo "$NAME" >/dev/null 2>&1; then
    if [[ "$UPDATE" -ne 1 ]]; then
        printf 'VM %s already exists; pass --update to resync or --destroy to remove it\n' "$NAME" >&2
        exit 1
    fi
    DOMAIN_EXISTS=1
    log "Updating existing VM $NAME"
    apply_domain_vcpus
    ensure_domain_running
else
    DOMAIN_EXISTS=0
fi


if [[ "$DOMAIN_EXISTS" -eq 0 ]]; then
    if [[ -n "$IMAGE_PATH" ]]; then
        if [[ ! -f "$IMAGE_PATH" ]]; then
            printf 'base image does not exist: %s\n' "$IMAGE_PATH" >&2
            exit 1
        fi
        BASE_IMAGE="$IMAGE_PATH"
    else
        IMAGE_NAME="$(basename "$IMAGE_URL")"
        BASE_IMAGE="$CACHE_DIR/$IMAGE_NAME"
        if [[ ! -f "$BASE_IMAGE" ]]; then
            log "Downloading cloud image $IMAGE_URL"
            curl -fL --retry 3 -o "$BASE_IMAGE.part" "$IMAGE_URL"
            mv "$BASE_IMAGE.part" "$BASE_IMAGE"
        fi
    fi
    if [[ -f "$DISK_PATH" ]] && qemu-img info "$DISK_PATH" 2>/dev/null | grep -q '^backing file:'; then
        log "Replacing backing-file overlay with a standalone disk (no VM data yet)"
        rm -f "$DISK_PATH"
    fi
    if [[ ! -f "$DISK_PATH" ]]; then
        log "Creating standalone qcow2 disk ${DISK_GB}G"
        cp --sparse=always "$BASE_IMAGE" "$DISK_PATH"
        qemu-img resize "$DISK_PATH" "${DISK_GB}G"
    fi
    cat > "$WORK_DIR/user-data" <<EOF
#cloud-config
hostname: $NAME
ssh_pwauth: false
disable_root: true
users:
  - name: $ADMIN_USER
    gecos: DurevCode Deploy Admin
    shell: /bin/bash
    lock_passwd: true
    sudo: ALL=(ALL) NOPASSWD:ALL
    ssh_authorized_keys:
      - $PUBLIC_KEY
  - name: $SERVICE_USER
    gecos: DurevCode Service
    shell: /bin/bash
    lock_passwd: true
    ssh_authorized_keys:
      - $PUBLIC_KEY
EOF
    cat > "$WORK_DIR/meta-data" <<EOF
instance-id: $NAME-01
local-hostname: $NAME
EOF
    log "Building cloud-init seed"
    case "$SEED_TOOL" in
        cloud-localds)
            cloud-localds "$SEED_PATH" "$WORK_DIR/user-data" "$WORK_DIR/meta-data"
            ;;
        genisoimage)
            genisoimage -quiet -output "$SEED_PATH" -volid cidata -joliet -rock "$WORK_DIR/user-data" "$WORK_DIR/meta-data"
            ;;
        mkisofs)
            mkisofs -quiet -output "$SEED_PATH" -volid cidata -joliet -rock "$WORK_DIR/user-data" "$WORK_DIR/meta-data"
            ;;
        xorriso)
            xorriso -as mkisofs -quiet -output "$SEED_PATH" -volid cidata -joliet -rock "$WORK_DIR/user-data" "$WORK_DIR/meta-data"
            ;;
    esac
    grant_qemu_access
    log "Creating KVM domain $NAME"
    virt-install \
        --connect "$CONNECT" \
        --name "$NAME" \
        --memory "$MEMORY_MB" \
        --vcpus "$CPUS" \
        --cpu host-passthrough \
        --os-variant "$OS_VARIANT" \
        --boot "$BOOT_MODE" \
        --import \
        --disk "path=$DISK_PATH,format=qcow2,bus=virtio" \
        --disk "path=$SEED_PATH,device=cdrom,readonly=on" \
        --network "$([[ "$NETWORK_MODE" == "libvirt" ]] && printf 'network=%s,model=virtio' "$LIBVIRT_NETWORK" || printf 'passt,model=virtio,portForward=127.0.0.1:%s:22' "$SSH_PORT")" \
        --graphics none \
        --noautoconsole
fi
if ! virsh_cmd autostart "$NAME" --disable >/dev/null 2>&1; then
    log "warning: could not disable autostart for VM $NAME"
fi

SSH_HOST=""
SSH_EFFECTIVE_PORT=""
if [[ "$NETWORK_MODE" == "libvirt" ]]; then
    log "Waiting for DHCP lease and SSH for $NAME"
    for attempt in $(seq 1 160); do
        VM_IP="$(discover_vm_ip)"
        if [[ -n "$VM_IP" ]]; then
            if ssh -i "$SSH_KEY" -p 22 -o BatchMode=yes -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile="$KNOWN_HOSTS" -o ConnectTimeout=3 "$SERVICE_USER@$VM_IP" true >/dev/null 2>&1; then
                SSH_HOST="$VM_IP"
                SSH_EFFECTIVE_PORT=22
                break
            fi
        fi
        sleep 3
    done
else
    log "Waiting for SSH on 127.0.0.1:$SSH_PORT"
    for attempt in $(seq 1 160); do
        if ssh -i "$SSH_KEY" -p "$SSH_PORT" -o BatchMode=yes -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile="$KNOWN_HOSTS" -o ConnectTimeout=3 "$SERVICE_USER@127.0.0.1" true >/dev/null 2>&1; then
            SSH_HOST="127.0.0.1"
            SSH_EFFECTIVE_PORT="$SSH_PORT"
            break
        fi
        sleep 3
    done
fi
if [[ -z "$SSH_HOST" ]]; then
    printf 'timed out waiting for VM SSH; inspect with: virsh --connect %s console %s\n' "$CONNECT" "$NAME" >&2
    exit 1
fi
SERVICE_REMOTE="$SERVICE_USER@$SSH_HOST"
ADMIN_REMOTE="$ADMIN_USER@$SSH_HOST"
SSH_OPTS=(-i "$SSH_KEY" -p "$SSH_EFFECTIVE_PORT" -o BatchMode=yes -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile="$KNOWN_HOSTS" -o ConnectTimeout=5)
RSYNC_SSH="ssh -i '$SSH_KEY' -p $SSH_EFFECTIVE_PORT -o BatchMode=yes -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile='$KNOWN_HOSTS' -o ConnectTimeout=5"
SERVICE_SSH_BASE=(ssh "${SSH_OPTS[@]}" "$SERVICE_REMOTE")
ADMIN_SSH_BASE=(ssh "${SSH_OPTS[@]}" "$ADMIN_REMOTE")

ensure_admin_access() {
    if "${ADMIN_SSH_BASE[@]}" true >/dev/null 2>&1; then
        return
    fi
    local attempt
    local pub_b64
    if ! "${SERVICE_SSH_BASE[@]}" "sudo -n true" >/dev/null 2>&1; then
        for attempt in $(seq 1 30); do
            if "${ADMIN_SSH_BASE[@]}" true >/dev/null 2>&1; then
                return
            fi
            sleep 1
        done
        printf 'deploy admin user %s is not reachable over SSH\n' "$ADMIN_USER" >&2
        exit 1
    fi
    log "Creating deploy admin user $ADMIN_USER in VM"
    pub_b64="$(printf '%s' "$PUBLIC_KEY" | base64 -w0)"
    if ! "${SERVICE_SSH_BASE[@]}" "sudo env ADMIN_USER='$ADMIN_USER' PUBLIC_KEY_B64='$pub_b64' bash -s" <<'EOS'
set -euo pipefail
if ! id -u "$ADMIN_USER" >/dev/null 2>&1; then
    useradd -m -s /bin/bash "$ADMIN_USER"
    passwd -l "$ADMIN_USER" >/dev/null 2>&1 || true
fi
install -d -m 0700 -o "$ADMIN_USER" -g "$ADMIN_USER" "/home/$ADMIN_USER"
install -d -m 0700 -o "$ADMIN_USER" -g "$ADMIN_USER" "/home/$ADMIN_USER/.ssh"
touch "/home/$ADMIN_USER/.ssh/authorized_keys"
chown "$ADMIN_USER:$ADMIN_USER" "/home/$ADMIN_USER/.ssh/authorized_keys"
chmod 0600 "/home/$ADMIN_USER/.ssh/authorized_keys"
ADMIN_KEY="$(printf '%s' "$PUBLIC_KEY_B64" | base64 -d)"
if ! grep -qxF "$ADMIN_KEY" "/home/$ADMIN_USER/.ssh/authorized_keys"; then
    printf '%s\n' "$ADMIN_KEY" >> "/home/$ADMIN_USER/.ssh/authorized_keys"
fi
printf '%s ALL=(ALL) NOPASSWD:ALL\n' "$ADMIN_USER" > /etc/sudoers.d/90-durevcode-admin
chmod 0440 /etc/sudoers.d/90-durevcode-admin
chown root:root /etc/sudoers.d/90-durevcode-admin
visudo -cf /etc/sudoers.d/90-durevcode-admin >/dev/null
EOS
    then
        printf 'failed to create deploy admin user %s in VM\n' "$ADMIN_USER" >&2
        exit 1
    fi
    for attempt in $(seq 1 20); do
        if "${ADMIN_SSH_BASE[@]}" true >/dev/null 2>&1; then
            return
        fi
        sleep 1
    done
    printf 'deploy admin user %s is not reachable over SSH\n' "$ADMIN_USER" >&2
    exit 1
}

ensure_admin_access
"${ADMIN_SSH_BASE[@]}" "chmod 700 '$ADMIN_HOME'"

log "Preparing remote directories"
"${ADMIN_SSH_BASE[@]}" "sudo mkdir -p '$DURECODE_DIR' '$WORKSPACE_DIR' && sudo chown -R '$SERVICE_USER:$SERVICE_USER' '$DURECODE_DIR' '$WORKSPACE_DIR'"

log "Syncing DurevCode source to $DURECODE_DIR (env files excluded)"
rsync -az --delete -e "$RSYNC_SSH" \
    --include='.env.example' \
    --exclude='.env' \
    --exclude='.env.*' \
    --exclude='.git/' \
    --exclude='node_modules/' \
    --exclude='tmp/' \
    --exclude='dist/' \
    --exclude='plugins/durevengine/rust/target/' \
    --exclude='plugins/durevengine/wasm/' \
    --exclude='*.tgz' \
    --exclude='*.log' \
    --exclude='.opencode/rag-memory.md' \
    "$DURECODE_SOURCE/" "$SERVICE_REMOTE:$DURECODE_DIR/"

log "Syncing project $PROJECT_DIR to $WORKSPACE_DIR (env files excluded)"
rsync -az --delete -e "$RSYNC_SSH" \
    --include='.env.example' \
    --exclude='.env' \
    --exclude='.env.*' \
    --exclude='.git/' \
    --exclude='node_modules/' \
    --exclude='tmp/' \
    --exclude='.opencode/rag-memory.md' \
    --exclude='.opencode/rag-memory-probe.md' \
    "$PROJECT_DIR/" "$SERVICE_REMOTE:$WORKSPACE_DIR/"

log "Uploading deployment helpers"
cp "$SCRIPT_DIR/deploy/provision.sh" \
    "$SCRIPT_DIR/deploy/setup-rag.cjs" \
    "$SCRIPT_DIR/deploy/durevcode.service.tpl" \
    "$SCRIPT_DIR/deploy/durevcode-project.service.tpl" \
    "$SCRIPT_DIR/deploy/project-env-exec.sh" \
    "$SCRIPT_DIR/deploy/project-env-lib.sh" \
    "$DEPLOY_STAGE/"
chmod +x "$DEPLOY_STAGE/provision.sh" "$DEPLOY_STAGE/project-env-exec.sh"
rsync -az --delete -e "$RSYNC_SSH" "$DEPLOY_STAGE/" "$ADMIN_REMOTE:$ADMIN_HOME/durevcode-deploy/"
scp -q -i "$SSH_KEY" -P "$SSH_EFFECTIVE_PORT" -o BatchMode=yes -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile="$KNOWN_HOSTS" "$RUNTIME_ENV_LOCAL" "$ADMIN_REMOTE:$ADMIN_HOME/durevcode-runtime.env"
"${ADMIN_SSH_BASE[@]}" "chmod 700 '$ADMIN_HOME/durevcode-deploy' && chmod 600 '$ADMIN_HOME/durevcode-runtime.env' && if [ -d '$ADMIN_HOME/durevcode-deploy/project-envs' ]; then chmod 700 '$ADMIN_HOME/durevcode-deploy/project-envs' && find '$ADMIN_HOME/durevcode-deploy/project-envs' -type f -exec chmod 600 {} +; fi"

if [[ "$COPY_AUTH" -eq 1 ]]; then
    log "Copying already configured engine auth files from host"
    for rel in \
        .local/share/opencode-console \
        .codex/config.toml \
        .codex/auth.json \
        .claude.json \
        .claude/.credentials.json \
        .dsh/.credentials.yaml \
        .dsh/cordis.patch.yml \
        .config/opencode/service.json \
        .local/share/opencode/auth.json; do
        if [[ -e "$HOME/$rel" ]]; then
            rsync -az -e "$RSYNC_SSH" -R "$HOME/./$rel" "$SERVICE_REMOTE:$SERVICE_HOME/"
        fi
    done
fi

log "Running provisioning inside VM"
"${ADMIN_SSH_BASE[@]}" "sudo env PROJECT_NAME='$NAME' WORKSPACE_DIR='$WORKSPACE_DIR' DURECODE_DIR='$DURECODE_DIR' RUNTIME_ENV_SRC='$ADMIN_HOME/durevcode-runtime.env' PROJECT_ENV_MANIFEST='$ADMIN_HOME/durevcode-deploy/project-envs/manifest.tsv' ENGINES='$ENGINES' SERVICE_USER='$SERVICE_USER' SERVICE_HOME='$SERVICE_HOME' bash '$ADMIN_HOME/durevcode-deploy/provision.sh'"

log "Deployment complete"
printf 'SSH: ssh -i %s -p %s %s\n' "$SSH_KEY" "$SSH_EFFECTIVE_PORT" "$SERVICE_REMOTE"
printf 'Deploy admin: ssh -i %s -p %s %s\n' "$SSH_KEY" "$SSH_EFFECTIVE_PORT" "$ADMIN_REMOTE"
printf 'Logs: ssh -i %s -p %s %s sudo journalctl -u durevcode.service -f\n' "$SSH_KEY" "$SSH_EFFECTIVE_PORT" "$ADMIN_REMOTE"
printf 'Workspace: %s; DurevCode source: %s; runtime env: /etc/durevcode/runtime.env\n' "$WORKSPACE_DIR" "$DURECODE_DIR"
