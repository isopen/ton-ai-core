#!/usr/bin/env bash
set -euo pipefail

PROJECT_NAME="${PROJECT_NAME:?}"
WORKSPACE_DIR="${WORKSPACE_DIR:?}"
DURECODE_DIR="${DURECODE_DIR:-/opt/durevcode}"
RUNTIME_ENV_SRC="${RUNTIME_ENV_SRC:?}"
ENGINES="${ENGINES:-all}"
SERVICE_USER="${SERVICE_USER:-durevcode}"
SERVICE_HOME="${SERVICE_HOME:-/home/durevcode}"
DEPLOY_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SERVICE_TEMPLATE="${SERVICE_TEMPLATE:-$DEPLOY_DIR/durevcode.service.tpl}"
SETUP_RAG="${SETUP_RAG:-$DEPLOY_DIR/setup-rag.cjs}"
RUNTIME_ENV="/etc/durevcode/runtime.env"
PROJECT_ENV_MANIFEST="${PROJECT_ENV_MANIFEST:-$DEPLOY_DIR/project-envs/manifest.tsv}"
PROJECT_ENV_ROOT="/etc/durevcode/projects"
PROJECT_EXEC_ROOT="/usr/local/libexec/durevcode"
PROJECT_STATE_ROOT="/var/lib/durevcode-projects"
PROJECT_UNIT_PREFIX="durevcode-project"
PROJECT_ENV_EXEC_SRC="${PROJECT_ENV_EXEC_SRC:-$DEPLOY_DIR/project-env-exec.sh}"
PROJECT_UNIT_TEMPLATE="${PROJECT_UNIT_TEMPLATE:-$DEPLOY_DIR/durevcode-project.service.tpl}"

source "$DEPLOY_DIR/project-env-lib.sh"

log() {
    printf '>>> %s\n' "$*"
}

service_run() {
    local command="$1"
    sudo -H -u "$SERVICE_USER" env \
        HOME="$SERVICE_HOME" \
        USER="$SERVICE_USER" \
        LOGNAME="$SERVICE_USER" \
        NPM_CONFIG_PREFIX="$SERVICE_HOME/.local" \
        PATH="$SERVICE_HOME/.cargo/bin:$SERVICE_HOME/.opencode/bin:$SERVICE_HOME/.local/bin:/usr/local/bin:/usr/bin:/bin" \
        bash -lc "$command"
}

soft_run() {
    local label="$1"
    local command="$2"
    if ! service_run "$command"; then
        log "warning: $label failed (continuing)"
    fi
}

install_system_packages() {
    log "Installing base packages"
    export DEBIAN_FRONTEND=noninteractive
    apt-get update -y
    apt-get install -y ca-certificates curl git rsync build-essential python3 cmake pkg-config libssl-dev jq acl
    if ! command -v node >/dev/null 2>&1 || [[ "$(node -p 'Number(process.versions.node.split(".")[0]) * 1000 + Number(process.versions.node.split(".")[1])')" -lt 24009 ]]; then
        log "Installing Node.js 24"
        curl -fsSL https://deb.nodesource.com/setup_24.x | bash -
        apt-get install -y nodejs
    fi
    NODE_BIN="$(command -v node)"
}

ensure_user() {
    if ! id -u "$SERVICE_USER" >/dev/null 2>&1; then
        log "Creating service user $SERVICE_USER"
        useradd -m -s /bin/bash "$SERVICE_USER"
        passwd -l "$SERVICE_USER" >/dev/null 2>&1 || true
    fi
    mkdir -p "$SERVICE_HOME"
    chown "$SERVICE_USER:$SERVICE_USER" "$SERVICE_HOME"
    install -d -o "$SERVICE_USER" -g "$SERVICE_USER" "$SERVICE_HOME/.local/bin" "$SERVICE_HOME/.local/lib"
    install -d -o "$SERVICE_USER" -g "$SERVICE_USER" "$DURECODE_DIR"
    install -d -o "$SERVICE_USER" -g "$SERVICE_USER" "$(dirname "$WORKSPACE_DIR")"
}

install_engine_toolchains() {
    log "Installing engine toolchains"
    if ! service_run 'test -x "$HOME/.cargo/bin/cargo"'; then
        soft_run "rustup" 'curl --proto "=https" --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal'
    fi
    if ! service_run 'wasm-pack --version 2>/dev/null | grep -qF 0.15.2'; then
        soft_run "wasm-pack" 'curl -fsSL https://wasm-bindgen.github.io/wasm-pack/installer/init.sh | sh -s -- -y -f || cargo install wasm-pack --version 0.15.2 --locked'
    fi
    if ! service_run 'test -x "$HOME/.opencode/bin/opencode" || command -v opencode >/dev/null 2>&1'; then
        soft_run "opencode" 'curl -fsSL https://opencode.ai/v2/install | bash'
    fi
    for package in @opencode/console @openai/codex @anthropic-ai/claude-code @deepseek-ai/dsh@0.2.2-rc.5; do
        soft_run "npm install -g $package" "npm install -g '$package'"
    done
}

install_runtime_env() {
    log "Installing runtime environment"
    install -d -m 0700 -o root -g root /etc/durevcode
    install -m 0600 -o root -g root "$RUNTIME_ENV_SRC" "$RUNTIME_ENV"
    rm -f "$RUNTIME_ENV_SRC"
    if ! grep -q '^TELEGRAM_BOT_API_TOKEN=' "$RUNTIME_ENV" || ! grep -q '^DUREVCODE_CHAT_ID=' "$RUNTIME_ENV"; then
        printf 'runtime env is missing TELEGRAM_BOT_API_TOKEN or DUREVCODE_CHAT_ID\n' >&2
        exit 1
    fi
}

grant_project_read() {
    local user="$1"
    if command -v setfacl >/dev/null 2>&1; then
        setfacl -R -m "u:$user:rX" "$WORKSPACE_DIR" 2>/dev/null || true
        find "$WORKSPACE_DIR" -type d -exec setfacl -m "d:u:$user:rX" {} + 2>/dev/null || true
    else
        chmod -R o+rX "$WORKSPACE_DIR" 2>/dev/null || true
    fi
}

install_project_envs() {
    log "Installing project environments"
    install -d -m 0700 -o root -g root "$PROJECT_ENV_ROOT"
    install -d -m 0755 -o root -g root "$PROJECT_EXEC_ROOT" "$PROJECT_EXEC_ROOT/projects" "$PROJECT_STATE_ROOT"
    install -m 0755 -o root -g root "$PROJECT_ENV_EXEC_SRC" "$PROJECT_EXEC_ROOT/project-env-exec"
    local -A new_env=()
    local -A new_units=()
    local -a unit_slugs=()
    local slug sub_b64 cmd_b64 subpath command src project_dir user run_script run_tmp unit_content unit_name
    if [[ -f "$PROJECT_ENV_MANIFEST" ]]; then
        while IFS=$'\t' read -r slug sub_b64 cmd_b64 || [[ -n "${slug:-}" ]]; do
            slug="${slug%$'\r'}"
            [[ -z "$slug" ]] && continue
            if [[ ! "$slug" =~ ^[a-z0-9][a-z0-9-]*$ ]]; then
                printf 'invalid project env slug: %s\n' "$slug" >&2
                exit 1
            fi
            subpath="$(printf '%s' "$sub_b64" | base64 -d)"
            command="$(printf '%s' "${cmd_b64:-}" | base64 -d)"
            project_env_validate_subpath "$subpath" || exit 1
            src="$DEPLOY_DIR/project-envs/$slug.env"
            if [[ ! -f "$src" ]]; then
                printf 'project env file is missing for %s: %s\n' "$slug" "$src" >&2
                exit 1
            fi
            install -m 0600 -o root -g root "$src" "$PROJECT_ENV_ROOT/$slug.env"
            new_env[$slug]=1
            if [[ -n "$command" ]]; then
                project_dir="$WORKSPACE_DIR/$subpath"
                if [[ ! -d "$project_dir" ]]; then
                    printf 'project directory is missing for %s: %s\n' "$slug" "$project_dir" >&2
                    exit 1
                fi
                user="$(project_env_user "$slug")"
                if ! id -u "$user" >/dev/null 2>&1; then
                    useradd --system --user-group --no-create-home --home-dir "$PROJECT_STATE_ROOT/$slug" --shell /usr/sbin/nologin "$user"
                fi
                grant_project_read "$user"
                run_script="$PROJECT_EXEC_ROOT/projects/$slug.run"
                run_tmp="${run_script}.tmp"
                {
                    printf '%s\n' '#!/bin/bash'
                    printf '%s\n' 'set -euo pipefail'
                    printf 'cd -- %q\n' "$project_dir"
                    printf 'exec /bin/bash -c %q\n' "$command"
                } > "$run_tmp"
                chmod 0755 "$run_tmp"
                chown root:root "$run_tmp"
                mv "$run_tmp" "$run_script"
                unit_name="$PROJECT_UNIT_PREFIX-$slug.service"
                unit_content="$(cat "$PROJECT_UNIT_TEMPLATE")"
                unit_content="${unit_content//__SLUG__/$slug}"
                unit_content="${unit_content//__PROJECT_USER__/$user}"
                unit_content="${unit_content//__PROJECT_DIR__/$project_dir}"
                printf '%s\n' "$unit_content" > "/etc/systemd/system/$unit_name"
                chmod 0644 "/etc/systemd/system/$unit_name"
                new_units[$slug]=1
                unit_slugs+=("$slug")
            fi
        done < "$PROJECT_ENV_MANIFEST"
    fi
    rm -rf "$DEPLOY_DIR/project-envs"
    local file base existing_slug
    for file in /etc/systemd/system/${PROJECT_UNIT_PREFIX}-*.service; do
        [[ -e "$file" ]] || continue
        base="${file##*/}"
        existing_slug="${base#${PROJECT_UNIT_PREFIX}-}"
        existing_slug="${existing_slug%.service}"
        if [[ -z "${new_units[$existing_slug]:-}" ]]; then
            systemctl disable --now "$base" >/dev/null 2>&1 || true
            rm -f "$file"
        fi
    done
    for file in "$PROJECT_EXEC_ROOT/projects"/*.run; do
        [[ -e "$file" ]] || continue
        base="${file##*/}"
        existing_slug="${base%.run}"
        if [[ -z "${new_units[$existing_slug]:-}" ]]; then
            rm -f "$file"
        fi
    done
    for file in "$PROJECT_ENV_ROOT"/*.env; do
        [[ -e "$file" ]] || continue
        base="${file##*/}"
        existing_slug="${base%.env}"
        if [[ -z "${new_env[$existing_slug]:-}" ]]; then
            rm -f "$file"
        fi
    done
    systemctl daemon-reload
    if ((${#unit_slugs[@]} > 0)); then
        for slug in "${unit_slugs[@]}"; do
            unit_name="$PROJECT_UNIT_PREFIX-$slug.service"
            systemctl enable "$unit_name" >/dev/null
            if ! systemctl restart "$unit_name"; then
                journalctl -u "$unit_name" -n 60 --no-pager >&2 || true
                exit 1
            fi
        done
        sleep 2
        for slug in "${unit_slugs[@]}"; do
            unit_name="$PROJECT_UNIT_PREFIX-$slug.service"
            if [[ "$(systemctl is-failed "$unit_name" || true)" == "failed" ]]; then
                journalctl -u "$unit_name" -n 60 --no-pager >&2 || true
                exit 1
            fi
            if [[ "$(systemctl is-active "$unit_name" || true)" != "active" ]]; then
                log "warning: $unit_name is not active"
            fi
        done
    fi
}

harden_service_user() {
    log "Restricting sudo access for $SERVICE_USER"
    local file tmp
    local -a sudoers_files=(/etc/sudoers)
    for file in /etc/sudoers.d/*; do
        [[ -f "$file" ]] && sudoers_files+=("$file")
    done
    for file in "${sudoers_files[@]}"; do
        [[ -f "$file" ]] || continue
        if grep -qE "^[[:space:]]*${SERVICE_USER}[[:space:]]" "$file"; then
            tmp="$(mktemp "${file}.tmp.XXXXXX")"
            grep -vE "^[[:space:]]*${SERVICE_USER}[[:space:]]" "$file" > "$tmp" || true
            chmod --reference="$file" "$tmp"
            chown --reference="$file" "$tmp"
            if ! visudo -cf "$tmp" >/dev/null 2>&1; then
                rm -f "$tmp"
                printf 'failed to validate updated sudoers file: %s\n' "$file" >&2
                exit 1
            fi
            mv "$tmp" "$file"
        fi
    done
    local group
    for group in sudo adm admin wheel; do
        if id -nG "$SERVICE_USER" 2>/dev/null | tr ' ' '\n' | grep -qx "$group"; then
            gpasswd -d "$SERVICE_USER" "$group" >/dev/null 2>&1 || true
        fi
    done
}

check_workspace_clean() {
    log "Checking workspace for env files"
    local leaked
    leaked="$(find "$WORKSPACE_DIR" -type f \( -name '.env' -o -name '.env.*' \) ! -name '.env.example' -print -quit)"
    if [[ -n "$leaked" ]]; then
        printf 'refusing to deploy: secret env file found in workspace: %s\n' "$leaked" >&2
        exit 1
    fi
}

init_workspace_git() {
    if [[ ! -d "$WORKSPACE_DIR/.git" ]]; then
        log "Initializing clean git repository in workspace"
        service_run "cd '$WORKSPACE_DIR' && git init -q && git add -A && (git diff --cached --quiet || git -c user.name='DurevCode' -c user.email='durevcode@local' commit -qm 'Initial deployment snapshot')"
    fi
}

import_opencode_auth() {
    local export_file="$SERVICE_HOME/.local/share/opencode/auth-export.json"
    if [[ ! -s "$export_file" ]]; then
        return
    fi
    log "Importing OpenCode credentials from host auth export"
    if ! service_run 'umask 077; opencode --standalone auth import "$HOME/.local/share/opencode/auth-export.json" >/dev/null'; then
        log "warning: OpenCode auth import failed; authenticated models may be unavailable"
        return
    fi
    rm -f "$export_file"
}

build_durevcode() {
    log "Building DurevCode from source"
    service_run "cd '$DURECODE_DIR' && make rebuild-durevcode"
}

setup_rag() {
    log "Configuring RAG memory for engines: $ENGINES"
    CODEX_HOME_DIR="$SERVICE_HOME/.codex"
    "$NODE_BIN" "$SETUP_RAG" \
        --project "$WORKSPACE_DIR" \
        --durevcode-dir "$DURECODE_DIR" \
        --node "$NODE_BIN" \
        --home "$SERVICE_HOME" \
        --codex-home "$CODEX_HOME_DIR" \
        --engines "$ENGINES" \
        --env-out "$RUNTIME_ENV"
    chown -R "$SERVICE_USER:$SERVICE_USER" "$WORKSPACE_DIR" "$SERVICE_HOME/.codex" 2>/dev/null || true
}

install_service() {
    log "Installing systemd service"
    sed \
        -e "s#__SERVICE_USER__#$SERVICE_USER#g" \
        -e "s#__SERVICE_HOME__#$SERVICE_HOME#g" \
        -e "s#__DURECODE_DIR__#$DURECODE_DIR#g" \
        -e "s#__WORKSPACE_DIR__#$WORKSPACE_DIR#g" \
        "$SERVICE_TEMPLATE" > /etc/systemd/system/durevcode.service
    chmod 0644 /etc/systemd/system/durevcode.service
    systemctl daemon-reload
    systemctl enable durevcode.service >/dev/null
    if ! systemctl restart durevcode.service; then
        printf 'DurevCode service failed to start\n' >&2
        journalctl -u durevcode.service -n 80 --no-pager >&2 || true
        exit 1
    fi
    sleep 4
    if ! systemctl is-active --quiet durevcode.service; then
        printf 'DurevCode service failed to start\n' >&2
        journalctl -u durevcode.service -n 80 --no-pager >&2 || true
        exit 1
    fi
    log "DurevCode service active"
}

main() {
    log "Provisioning project $PROJECT_NAME in $WORKSPACE_DIR"
    cloud-init status --wait >/dev/null 2>&1 || true
    install_system_packages
    ensure_user
    harden_service_user
    install_runtime_env
    check_workspace_clean
    install_engine_toolchains
    import_opencode_auth
    build_durevcode
    init_workspace_git
    install_project_envs
    setup_rag
    install_service
    log "Done: DurevCode is running for $WORKSPACE_DIR"
}

main "$@"
