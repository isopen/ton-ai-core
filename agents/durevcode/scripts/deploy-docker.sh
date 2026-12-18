#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../../.." && pwd)"

source "$SCRIPT_DIR/deploy/project-env-lib.sh"
source "$SCRIPT_DIR/deploy/edit-baseline-lib.sh"

NAME="durevcode"
NAME_EXPLICIT=0
PROJECT_DIR=""
PROJECT_REF=""
DURECODE_SOURCE="$REPO_ROOT"
MODE="live"
SECRETS_FILE=""
DEFAULT_SECRETS="$REPO_ROOT/agents/durevcode/.env"
ENGINES="all"
CPUS="2"
MEMORY_MB="4096"
COPY_AUTH=0
PULL_EDITS=0
COMMIT_EDITS=0
EDITS_BRANCH=""
FORCE=0
DRY_RUN=0
DESTROY=0
UPDATE=0
declare -a PROJECT_ENV_SPECS=()
declare -a PROJECT_COMMAND_SPECS=()

STATE_ROOT="${XDG_STATE_HOME:-$HOME/.local/share}/durevcode/docker"

log() {
    printf '>>> %s\n' "$*"
}

usage() {
    cat <<'EOF'
Usage: agents/durevcode/scripts/deploy-docker.sh --project <path|git-url> [options]

Options:
  --name <name>            Deployment name (default: durevcode)
  --project <path|git-url> Project source directory or GitHub/git URL to copy without env files
  --project-ref <ref>      Branch, tag or commit for a git URL project (default: repository default branch)
  --durevcode-source <path> DurevCode repository source (default: this repo)
  --mode <live|snapshot>   Source mode: live git worktrees (default) or snapshot copies
  --secrets <file>         KEY=VALUE runtime env file; or export TELEGRAM_BOT_API_TOKEN and DUREVCODE_CHAT_ID
  --project-env <subpath>=<file> Per-subproject env file stored outside the workspace as a compose secret
  --project-command <subpath>=<cmd> Compose service command for a --project-env subproject
  --engines <list|all>     Engines to configure for RAG (default: all)
  --cpus <n>               CPU limit for deployment containers (default: 2)
  --memory <MB>            Memory limit for deployment containers in MiB (default: 4096)
  --copy-auth              Copy already configured engine auth/config files from host user
  --update                 Reuse an existing deployment, resync code and re-provision
  --pull-edits             Pull unpulled edits from the deployment state into host repositories before update
  --commit-edits           With --pull-edits, commit pulled edits to a branch before update
  --edits-branch <name>    Branch name for --commit-edits (default: docker-edits/<timestamp>)
  --force                  Discard unpulled deployment edits instead of refusing update
  --destroy                Stop and remove deployment containers and state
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
        --mode) MODE="${2:?}"; shift 2 ;;
        --secrets) SECRETS_FILE="${2:?}"; shift 2 ;;
        --project-env) PROJECT_ENV_SPECS+=("${2:?}"); shift 2 ;;
        --project-command) PROJECT_COMMAND_SPECS+=("${2:?}"); shift 2 ;;
        --engines) ENGINES="${2:?}"; shift 2 ;;
        --cpus) CPUS="${2:?}"; shift 2 ;;
        --memory) MEMORY_MB="${2:?}"; shift 2 ;;
        --copy-auth) COPY_AUTH=1; shift ;;
        --pull-edits) PULL_EDITS=1; shift ;;
        --commit-edits) COMMIT_EDITS=1; shift ;;
        --edits-branch) EDITS_BRANCH="${2:?}"; shift 2 ;;
        --force) FORCE=1; shift ;;
        --update) UPDATE=1; shift ;;
        --destroy) DESTROY=1; shift ;;
        --dry-run) DRY_RUN=1; shift ;;
        -h|--help) usage; exit 0 ;;
        *) printf 'unknown option: %s\n' "$1" >&2; usage >&2; exit 2 ;;
    esac
done

case "$MODE" in
    1|snapshot) MODE="snapshot" ;;
    2|live) MODE="live" ;;
    *) printf 'invalid --mode value: %s (expected live or snapshot)\n' "$MODE" >&2; exit 2 ;;
esac

if [[ -z "$PROJECT_DIR" && "$DESTROY" -eq 0 ]]; then
    printf '%s\n' '--project is required' >&2
    usage >&2
    exit 2
fi

if [[ ! "$CPUS" =~ ^[1-9][0-9]*$ ]]; then
    printf 'invalid --cpus value: %s\n' "$CPUS" >&2
    exit 2
fi

if [[ ! "$MEMORY_MB" =~ ^[1-9][0-9]*$ ]]; then
    printf 'invalid --memory value: %s\n' "$MEMORY_MB" >&2
    exit 2
fi

if [[ "$COMMIT_EDITS" -eq 1 && "$PULL_EDITS" -ne 1 ]]; then
    printf '%s\n' '--commit-edits requires --pull-edits' >&2
    exit 2
fi
if [[ -n "$EDITS_BRANCH" && "$COMMIT_EDITS" -ne 1 ]]; then
    printf '%s\n' '--edits-branch requires --commit-edits' >&2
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

if [[ ! "$NAME" =~ ^[A-Za-z0-9][A-Za-z0-9._-]*$ ]]; then
    printf 'invalid deployment name: %s\n' "$NAME" >&2
    exit 1
fi

if [[ ! -d "$DURECODE_SOURCE" && "$DESTROY" -eq 0 ]]; then
    printf 'durevcode source directory does not exist: %s\n' "$DURECODE_SOURCE" >&2
    exit 1
fi
if [[ -d "$DURECODE_SOURCE" ]]; then
    DURECODE_SOURCE="$(cd "$DURECODE_SOURCE" && pwd)"
fi

if [[ -n "$SECRETS_FILE" && ! -f "$SECRETS_FILE" ]]; then
    printf 'secrets file does not exist: %s\n' "$SECRETS_FILE" >&2
    exit 1
fi
if [[ "$DESTROY" -eq 0 && -z "$SECRETS_FILE" ]]; then
    if [[ -z "${TELEGRAM_BOT_API_TOKEN:-}" || -z "${DUREVCODE_CHAT_ID:-}" ]]; then
        if [[ -f "$DEFAULT_SECRETS" ]]; then
            SECRETS_FILE="$DEFAULT_SECRETS"
        fi
    fi
fi

COMPOSE_SLUG="$(printf '%s' "$NAME" | tr '[:upper:]' '[:lower:]' | sed -E 's/[^a-z0-9_-]+/-/g; s/^-+//; s/-+$//')"
if [[ -z "$COMPOSE_SLUG" ]]; then
    COMPOSE_SLUG="deployment"
fi
COMPOSE_PROJECT="durevcode-$COMPOSE_SLUG"
IMAGE_NAME="durevcode-docker-$COMPOSE_SLUG"

STATE_DIR="$STATE_ROOT/$NAME"
LIVE_ROOT="$STATE_DIR/live"
LIVE_DURECODE_DIR="$LIVE_ROOT/durevcode"
LIVE_WORKSPACE_DIR="$LIVE_ROOT/workspace"
RUNTIME_WORKSPACE_DIR="$STATE_DIR/runtime-workspace"
MODE_FILE="$STATE_DIR/mode"
WORK_DIR="$STATE_DIR/workspace"
DURECODE_STATE_DIR="$STATE_DIR/durevcode"
HOME_DIR="$STATE_DIR/home"
DEPLOY_DIR="$STATE_DIR/deploy"
DOCKER_DIR="$STATE_DIR/docker"
SECRETS_DIR="$STATE_DIR/secrets"
PROJECT_ENV_DIR="$SECRETS_DIR/project-envs"
PROJECT_HOME_ROOT="$STATE_DIR/project-homes"
PROJECT_CLONE_DIR="$STATE_DIR/project-clone"
RUNTIME_ENV_LOCAL="$SECRETS_DIR/runtime.env"
COMPOSE_FILE="$STATE_DIR/compose.yml"
CONTAINER_WORKSPACE="/srv/projects/$NAME"
SERVICE_HOME="/home/durevcode"
SERVICE_PATH="/home/durevcode/.opencode/bin:/home/durevcode/.local/bin:/home/durevcode/.cargo/bin:/usr/local/cargo/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"

PREVIOUS_MODE=""
if [[ -f "$MODE_FILE" ]]; then
    PREVIOUS_MODE="$(tr -d '[:space:]' < "$MODE_FILE" 2>/dev/null || true)"
elif [[ -d "$STATE_DIR" ]]; then
    PREVIOUS_MODE="snapshot"
fi
if [[ "$MODE" == "live" ]]; then
    DURECODE_HOST_DIR="$LIVE_DURECODE_DIR"
    WORKSPACE_HOST_DIR="$LIVE_WORKSPACE_DIR"
    DURECODE_MOUNT_REL="./live/durevcode"
    WORKSPACE_MOUNT_REL="./live/workspace"
else
    DURECODE_HOST_DIR="$DURECODE_STATE_DIR"
    WORKSPACE_HOST_DIR="$WORK_DIR"
    DURECODE_MOUNT_REL="./durevcode"
    WORKSPACE_MOUNT_REL="./workspace"
fi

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

validate_project_env_mappings

if [[ "$DRY_RUN" -eq 1 ]]; then
    cat <<EOF
durevcode docker compose deployment plan
  name: $NAME
  compose project: $COMPOSE_PROJECT
  compose file: $COMPOSE_FILE
  state dir: $STATE_DIR
  mode: $MODE
  workspace (host): $WORKSPACE_HOST_DIR -> $CONTAINER_WORKSPACE
  durevcode source (host): $DURECODE_HOST_DIR -> /opt/durevcode
  project source: ${PROJECT_DIR}${PROJECT_REF:+ @ $PROJECT_REF}
  project mode: $([[ "$PROJECT_IS_URL" -eq 1 ]] && printf "git clone" || printf "local directory")
  image: ${IMAGE_NAME}:local
  cpus: $CPUS
  memory: ${MEMORY_MB} MiB
  secrets: ${SECRETS_FILE:-environment variables}
  engines: $ENGINES
  copy auth: $COPY_AUTH
  update: $UPDATE
  pull edits: $PULL_EDITS
  commit edits: $COMMIT_EDITS
  force: $FORCE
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
                printf '    %s -> %s/%s (env /run/secrets/env, service project-%s, command: %s)\n' \
                    "$subpath" "$CONTAINER_WORKSPACE" "$subpath" "$slug" "$command"
            else
                printf '    %s -> %s/%s.env (%s)\n' \
                    "$subpath" "$PROJECT_ENV_DIR" "$slug" "$file"
            fi
        done
    fi
    exit 0
fi

DOCKER_COMPOSE=()

require_docker() {
    if ! command -v docker >/dev/null 2>&1; then
        printf 'docker is required for Docker Compose deployment\n' >&2
        exit 1
    fi
    if docker compose version >/dev/null 2>&1; then
        DOCKER_COMPOSE=(docker compose)
    elif command -v docker-compose >/dev/null 2>&1 && docker-compose version >/dev/null 2>&1; then
        DOCKER_COMPOSE=(docker-compose)
    else
        printf 'docker compose plugin (docker compose) or docker-compose is required\n' >&2
        exit 1
    fi
    if ! docker buildx version >/dev/null 2>&1; then
        printf 'docker buildx plugin is required for Docker Compose builds; install it (Ubuntu/Debian: sudo apt-get install -y docker-buildx)\n' >&2
        exit 1
    fi
}

compose() {
    "${DOCKER_COMPOSE[@]}" -f "$COMPOSE_FILE" -p "$COMPOSE_PROJECT" "$@"
}

if [[ "$DESTROY" -eq 1 ]]; then
    require_docker
    if [[ -d "$STATE_DIR" ]]; then
        log "Removing Docker Compose deployment $NAME"
        if [[ -f "$COMPOSE_FILE" ]]; then
            compose down --remove-orphans >/dev/null 2>&1 || true
            compose rm -f -s >/dev/null 2>&1 || true
        fi
        if docker image inspect "${IMAGE_NAME}:local" >/dev/null 2>&1; then
            docker image rm -f "${IMAGE_NAME}:local" >/dev/null 2>&1 || true
        fi
        rm -rf "$STATE_DIR"
    fi
    log "Removed deployment $NAME"
    exit 0
fi

require_docker

if ! command -v rsync >/dev/null 2>&1; then
    printf 'rsync is required for Docker Compose deployment\n' >&2
    exit 1
fi
if [[ "$PROJECT_IS_URL" -eq 1 ]] && ! command -v git >/dev/null 2>&1; then
    printf 'git is required to clone --project URL\n' >&2
    exit 1
fi
if [[ -z "$SECRETS_FILE" ]]; then
    if [[ -z "${TELEGRAM_BOT_API_TOKEN:-}" || -z "${DUREVCODE_CHAT_ID:-}" ]]; then
        printf 'provide --secrets <file> or export TELEGRAM_BOT_API_TOKEN and DUREVCODE_CHAT_ID\n' >&2
        exit 1
    fi
fi
if [[ -d "$STATE_DIR" && "$UPDATE" -ne 1 ]]; then
    printf 'deployment %s already exists; pass --update to resync or --destroy to remove it\n' "$NAME" >&2
    exit 1
fi

HOST_UID="$(id -u)"
HOST_GID="$(id -g)"

mkdir -p "$STATE_DIR" "$WORK_DIR" "$DURECODE_STATE_DIR" "$HOME_DIR" "$DEPLOY_DIR" "$DOCKER_DIR" "$SECRETS_DIR" "$PROJECT_ENV_DIR" "$PROJECT_HOME_ROOT"
chmod 0700 "$STATE_DIR" "$HOME_DIR" "$SECRETS_DIR" "$PROJECT_ENV_DIR" "$PROJECT_HOME_ROOT"

write_runtime_env() {
    : > "$RUNTIME_ENV_LOCAL"
    chmod 0600 "$RUNTIME_ENV_LOCAL"
    if [[ -n "$SECRETS_FILE" ]]; then
        log "Using secrets file $SECRETS_FILE"
        local raw_line line trimmed key value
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
        printf 'TELEGRAM_BOT_API_TOKEN=%s\n' "$TELEGRAM_BOT_API_TOKEN" >> "$RUNTIME_ENV_LOCAL"
        printf 'DUREVCODE_CHAT_ID=%s\n' "$DUREVCODE_CHAT_ID" >> "$RUNTIME_ENV_LOCAL"
        local key
        for key in DUREVCODE_ALLOWED_USERS DUREVCODE_LANG DUREVCODE_CHAT_LANG DUREVCODE_ENGINE DUREVCODE_ENGINE_PROVIDER; do
            if [[ -n "${!key:-}" ]]; then
                printf '%s=%s\n' "$key" "${!key}" >> "$RUNTIME_ENV_LOCAL"
            fi
        done
    fi
}

prepare_project_envs() {
    rm -rf "$PROJECT_ENV_DIR"
    mkdir -p "$PROJECT_ENV_DIR"
    chmod 0700 "$PROJECT_ENV_DIR"
    if ((${#PROJECT_ENV_SUBPATHS[@]} == 0)); then
        return
    fi
    local i slug file
    for i in "${!PROJECT_ENV_SUBPATHS[@]}"; do
        slug="${PROJECT_ENV_SLUGS[$i]}"
        file="${PROJECT_ENV_FILES[$i]}"
        cp "$file" "$PROJECT_ENV_DIR/$slug.env"
        chmod 0600 "$PROJECT_ENV_DIR/$slug.env"
    done
}

copy_auth_files() {
    if [[ "$COPY_AUTH" -ne 1 ]]; then
        return
    fi
    log "Copying already configured engine auth files from host"
    local stage
    stage="$(mktemp -d "${TMPDIR:-/tmp}/durevcode-auth.XXXXXX")"
    if ! bash "$SCRIPT_DIR/deploy/stage-auth.sh" "$HOME" "$stage" "$SERVICE_HOME" \
        || ! rsync -a "$stage/" "$HOME_DIR/"; then
        rm -rf "$stage"
        printf 'failed to copy engine auth files\n' >&2
        exit 1
    fi
    rm -rf "$stage"
}

live_worktree_issue() {
    local dir="$1"
    local label="$2"
    local expected_head="${3:-}"
    [[ -d "$dir/.git" ]] || return 0
    if [[ -n "$(git -C "$dir" status --porcelain 2>/dev/null || true)" ]]; then
        printf '%s: uncommitted changes in %s\n' "$label" "$dir" >&2
        return 1
    fi
    local head
    head="$(git -C "$dir" rev-parse HEAD 2>/dev/null || true)"
    if [[ -n "$expected_head" ]]; then
        if [[ "$head" != "$expected_head" ]]; then
            printf '%s: branch is not at source HEAD in %s\n' "$label" "$dir" >&2
            return 1
        fi
        return 0
    fi
    local upstream
    upstream="$(git -C "$dir" rev-parse '@{upstream}' 2>/dev/null || true)"
    if [[ -n "$upstream" && "$head" != "$upstream" ]]; then
        printf '%s: branch has commits not pushed in %s\n' "$label" "$dir" >&2
        return 1
    fi
    return 0
}

check_live_edit_state() {
    local failed=0
    local expected_durev=""
    if [[ -d "$LIVE_DURECODE_DIR/.git" ]]; then
        if ! expected_durev="$(git -C "$DURECODE_SOURCE" rev-parse HEAD 2>/dev/null)"; then
            printf 'live DurevCode source is not a git repository: %s\n' "$DURECODE_SOURCE" >&2
            failed=1
        else
            live_worktree_issue "$LIVE_DURECODE_DIR" "live DurevCode worktree" "$expected_durev" || failed=1
        fi
    fi
    if [[ -d "$LIVE_WORKSPACE_DIR/.git" ]]; then
        if [[ "$PROJECT_IS_URL" -eq 1 ]]; then
            live_worktree_issue "$LIVE_WORKSPACE_DIR" "live workspace worktree" "" || failed=1
        else
            local expected_proj=""
            if ! expected_proj="$(git -C "$PROJECT_DIR" rev-parse HEAD 2>/dev/null)"; then
                printf 'live project source is not a git repository: %s\n' "$PROJECT_DIR" >&2
                failed=1
            else
                live_worktree_issue "$LIVE_WORKSPACE_DIR" "live workspace worktree" "$expected_proj" || failed=1
            fi
        fi
    fi
    if [[ "$failed" -ne 0 ]]; then
        if [[ "$FORCE" -eq 1 ]]; then
            log "warning: switching from live to snapshot with unpulled live edits (--force)"
            return 0
        fi
        printf 'live worktrees contain unpulled changes; commit/push or sync them before switching to snapshot mode (or pass --force)\n' >&2
        return 1
    fi
    return 0
}

strip_live_tracked_env_files() {
    local live="$1"
    local rel base
    while IFS= read -r -d '' rel; do
        base="${rel##*/}"
        if [[ "$base" == ".env" || ( "$base" == .env.* && "$base" != ".env.example" ) ]]; then
            rm -f -- "$live/$rel"
            git -C "$live" update-index --skip-worktree -- "$rel" 2>/dev/null || true
        fi
    done < <(git -C "$live" ls-files -z)
}

prepare_live_local_clone() {
    local part="$1"
    local source="$2"
    local live="$3"
    local label="$4"
    local src_repo
    if ! src_repo="$(git -C "$source" rev-parse --show-toplevel 2>/dev/null)"; then
        printf 'live mode requires %s to be a git repository: %s\n' "$label" "$source" >&2
        exit 1
    fi
    mkdir -p "$(dirname "$live")"
    chmod 0700 "$(dirname "$live")"
    if [[ -e "$live" && ! -d "$live/.git" ]]; then
        printf 'live %s path exists but is not a git clone: %s\n' "$label" "$live" >&2
        exit 1
    fi
    if [[ ! -d "$live/.git" ]]; then
        git clone -q "$src_repo" "$live"
        local origin_url
        origin_url="$(git -C "$src_repo" remote get-url origin 2>/dev/null || true)"
        if [[ -n "$origin_url" ]]; then
            git -C "$live" remote set-url origin "$origin_url"
        fi
        edit_copy_part "$part" "$src_repo" "$live"
        strip_live_tracked_env_files "$live"
        log "Initialized live $label worktree at $live"
        return
    fi
    if [[ -n "$(git -C "$live" status --porcelain 2>/dev/null || true)" ]]; then
        edit_part_excludes "$part"
        local tree_changes
        tree_changes="$(rsync -rlcni --delete --out-format='%n' "${EDIT_RSYNC_EXCLUDES[@]}" "$src_repo/" "$live/" 2>/dev/null || true)"
        if [[ -n "$tree_changes" ]]; then
            strip_live_tracked_env_files "$live"
            log "Live $label worktree has local edits; keeping $live"
            return
        fi
    fi
    local head target
    head="$(git -C "$live" rev-parse HEAD 2>/dev/null || true)"
    target="$(git -C "$src_repo" rev-parse HEAD)"
    if [[ "$head" != "$target" ]]; then
        if ! git -C "$live" fetch -q "$src_repo" HEAD; then
            log "warning: cannot fetch $label source HEAD; keeping $live"
            return
        fi
        target="$(git -C "$live" rev-parse FETCH_HEAD)"
        if git -C "$live" merge-base --is-ancestor "$head" "$target" 2>/dev/null; then
            git -C "$live" reset -q --hard "$target"
        else
            strip_live_tracked_env_files "$live"
            log "Live $label worktree has commits not in source; keeping $live"
            return
        fi
    fi
    edit_copy_part "$part" "$src_repo" "$live"
    strip_live_tracked_env_files "$live"
}

prepare_live_url_clone() {
    local url="$1"
    local ref="$2"
    local live="$3"
    mkdir -p "$(dirname "$live")"
    chmod 0700 "$(dirname "$live")"
    if [[ -e "$live" && ! -d "$live/.git" ]]; then
        printf 'live workspace path exists but is not a git clone: %s\n' "$live" >&2
        exit 1
    fi
    if [[ ! -d "$live/.git" ]]; then
        if [[ -n "$ref" ]]; then
            git clone -q --branch "$ref" "$url" "$live"
        else
            git clone -q "$url" "$live"
        fi
        strip_live_tracked_env_files "$live"
        log "Cloned live workspace $url at $live"
        return
    fi
    if [[ -n "$(git -C "$live" status --porcelain 2>/dev/null || true)" ]]; then
        strip_live_tracked_env_files "$live"
        log "Live workspace worktree has local edits; keeping $live"
        return
    fi
    if ! git -C "$live" fetch -q origin; then
        strip_live_tracked_env_files "$live"
        log "warning: cannot fetch origin for live workspace; keeping $live"
        return
    fi
    local target=""
    if [[ -n "$ref" ]]; then
        target="$(git -C "$live" rev-parse "origin/$ref" 2>/dev/null || true)"
        if [[ -z "$target" ]] && git -C "$live" fetch -q origin "$ref" 2>/dev/null; then
            target="$(git -C "$live" rev-parse FETCH_HEAD)"
        fi
    else
        local branch
        branch="$(git -C "$live" symbolic-ref --quiet --short HEAD 2>/dev/null || true)"
        if [[ -n "$branch" ]]; then
            target="$(git -C "$live" rev-parse "origin/$branch" 2>/dev/null || true)"
        fi
        if [[ -z "$target" ]]; then
            target="$(git -C "$live" rev-parse '@{upstream}' 2>/dev/null || true)"
        fi
    fi
    if [[ -z "$target" ]]; then
        strip_live_tracked_env_files "$live"
        log "warning: cannot resolve live workspace upstream ref; keeping $live"
        return
    fi
    local head
    head="$(git -C "$live" rev-parse HEAD 2>/dev/null || true)"
    if [[ "$head" != "$target" ]]; then
        if git -C "$live" merge-base --is-ancestor "$head" "$target" 2>/dev/null; then
            git -C "$live" reset -q --hard "$target"
        else
            log "Live workspace worktree has commits not in origin; keeping $live"
        fi
    fi
    strip_live_tracked_env_files "$live"
}

prepare_live_mode() {
    mkdir -p "$LIVE_ROOT" "$RUNTIME_WORKSPACE_DIR"
    chmod 0700 "$LIVE_ROOT" "$RUNTIME_WORKSPACE_DIR"
    prepare_live_local_clone durevcode "$DURECODE_SOURCE" "$LIVE_DURECODE_DIR" "DurevCode"
    if [[ "$PROJECT_IS_URL" -eq 1 ]]; then
        prepare_live_url_clone "$PROJECT_DIR" "$PROJECT_REF" "$LIVE_WORKSPACE_DIR"
    else
        prepare_live_local_clone workspace "$PROJECT_DIR" "$LIVE_WORKSPACE_DIR" "project"
    fi
}

preflight_docker_edits() {
    if [[ "$UPDATE" -ne 1 || ! -d "$STATE_DIR" ]]; then
        return
    fi
    if [[ "$PREVIOUS_MODE" == "live" && "$MODE" == "snapshot" ]]; then
        if ! check_live_edit_state; then
            exit 1
        fi
        return
    fi
    if [[ "$MODE" == "live" && "$PREVIOUS_MODE" == "live" ]]; then
        return
    fi
    local -a edit_parts=()
    if [[ -d "$STATE_DIR/baseline/durevcode" ]]; then
        edit_parts+=("durevcode")
    fi
    if [[ -d "$STATE_DIR/baseline/workspace" ]]; then
        if [[ "$PROJECT_IS_URL" -eq 1 ]]; then
            log "warning: skipping Docker workspace edit check for URL project"
        else
            edit_parts+=("workspace")
        fi
    fi
    if ((${#edit_parts[@]} == 0)); then
        return
    fi
    local -a changed_parts=()
    local part repo_for_part check_rc
    for part in "${edit_parts[@]}"; do
        if [[ "$part" == "durevcode" ]]; then
            repo_for_part="$DURECODE_SOURCE"
        else
            repo_for_part="$PROJECT_DIR"
        fi
        check_rc=0
        bash "$SCRIPT_DIR/pull-docker-edits.sh" \
            --name "$NAME" \
            --state-dir "$STATE_DIR" \
            --repo "$repo_for_part" \
            --source "$part" \
            --check >/dev/null 2>&1 || check_rc=$?
        if [[ "$check_rc" -eq 10 ]]; then
            changed_parts+=("$part")
        elif [[ "$check_rc" -ne 0 ]]; then
            printf 'failed to inspect Docker edits for %s (exit %s)\n' "$part" "$check_rc" >&2
            exit 1
        fi
    done
    if ((${#changed_parts[@]} == 0)); then
        return
    fi
    if [[ "$FORCE" -eq 1 && "$PULL_EDITS" -ne 1 ]]; then
        log "warning: discarding unpulled Docker edits in $STATE_DIR (--force)"
        return
    fi
    if [[ "$PULL_EDITS" -ne 1 ]]; then
        printf 'unpulled Docker edits detected in %s; rerun with --pull-edits, --pull-edits --commit-edits, or --force to discard them\n' "$STATE_DIR" >&2
        exit 1
    fi
    if [[ "$COMMIT_EDITS" -eq 1 && -z "$EDITS_BRANCH" ]]; then
        EDITS_BRANCH="docker-edits/$(date +%Y%m%d-%H%M%S)"
    fi
    for part in "${changed_parts[@]}"; do
        if [[ "$part" == "durevcode" ]]; then
            repo_for_part="$DURECODE_SOURCE"
        else
            repo_for_part="$PROJECT_DIR"
        fi
        local -a pull_args=(--name "$NAME" --state-dir "$STATE_DIR" --repo "$repo_for_part" --source "$part" --apply)
        if [[ "$COMMIT_EDITS" -eq 1 ]]; then
            pull_args+=(--commit --branch "$EDITS_BRANCH")
        fi
        log "Pulling $part edits into $repo_for_part"
        if ! bash "$SCRIPT_DIR/pull-docker-edits.sh" "${pull_args[@]}"; then
            printf 'failed to pull Docker edits for %s; resolve conflicts before updating\n' "$part" >&2
            exit 1
        fi
    done
}

prepare_project_homes() {
    local -A service_slugs=()
    local i subpath slug command dir existing
    for i in "${!PROJECT_ENV_SUBPATHS[@]}"; do
        subpath="${PROJECT_ENV_SUBPATHS[$i]}"
        slug="${PROJECT_ENV_SLUGS[$i]}"
        command="${PROJECT_COMMAND_BY_SUBPATH[$subpath]:-}"
        if [[ -n "$command" ]]; then
            service_slugs[$slug]=1
            mkdir -p "$PROJECT_HOME_ROOT/$slug"
            chmod 0700 "$PROJECT_HOME_ROOT/$slug"
        fi
    done
    for dir in "$PROJECT_HOME_ROOT"/*; do
        [[ -e "$dir" ]] || continue
        existing="${dir##*/}"
        if [[ -z "${service_slugs[$existing]:-}" ]]; then
            rm -rf "$dir"
        fi
    done
}

yaml_quote() {
    local value="$1"
    value="${value//\\/\\\\}"
    value="${value//\"/\\\"}"
    value="${value//\$/\$\$}"
    printf '"%s"' "$value"
}

generate_compose() {
    local i subpath slug command service_name
    {
        printf 'services:\n'
        printf '  durevcode:\n'
        printf '    image: %s\n' "$(yaml_quote "${IMAGE_NAME}:local")"
        printf '    build:\n'
        printf '      context: "./docker"\n'
        printf '      dockerfile: "Dockerfile"\n'
        printf '      args:\n'
        printf '        DUREVCODE_UID: "%s"\n' "$HOST_UID"
        printf '        DUREVCODE_GID: "%s"\n' "$HOST_GID"
        printf '    working_dir: "/opt/durevcode/agents/durevcode"\n'
        printf '    command:\n'
        printf '      - "/opt/durevcode-deploy/project-env-exec.sh"\n'
        printf '      - "/usr/local/bin/npx"\n'
        printf '      - "ts-node"\n'
        printf '      - "index.ts"\n'
        printf '    environment:\n'
        printf '      HOME: "/home/durevcode"\n'
        printf '      DUREVCODE_DIR: %s\n' "$(yaml_quote "$CONTAINER_WORKSPACE")"
        printf '      CREDENTIALS_DIRECTORY: "/run/secrets/durevcode"\n'
        printf '      PATH: %s\n' "$(yaml_quote "$SERVICE_PATH")"
        printf '      NPM_CONFIG_PREFIX: "/home/durevcode/.local"\n'
        printf '      CARGO_HOME: "/home/durevcode/.cargo"\n'
        printf '      RUSTUP_HOME: "/usr/local/rustup"\n'
        printf '    volumes:\n'
        printf '      - %s\n' "$(yaml_quote "$DURECODE_MOUNT_REL:/opt/durevcode")"
        printf '      - %s\n' "$(yaml_quote "$WORKSPACE_MOUNT_REL:$CONTAINER_WORKSPACE")"
        if [[ "$MODE" == "live" ]]; then
            printf '      - %s\n' "$(yaml_quote "./runtime-workspace/.opencode/opencode.json:$CONTAINER_WORKSPACE/.opencode/opencode.json:ro")"
            printf '      - %s\n' "$(yaml_quote "./runtime-workspace/.opencode/rag-memory.md:$CONTAINER_WORKSPACE/.opencode/rag-memory.md")"
            printf '      - %s\n' "$(yaml_quote "./runtime-workspace/.opencode/mcp/rag-memory:$CONTAINER_WORKSPACE/.opencode/mcp/rag-memory:ro")"
        fi
        printf '      - "./home:/home/durevcode"\n'
        printf '      - "./deploy:/opt/durevcode-deploy:ro"\n'
        printf '      - "./secrets/runtime.env:/run/secrets/durevcode/env:ro"\n'
        printf '    init: true\n'
        printf '    restart: unless-stopped\n'
        printf '    deploy:\n'
        printf '      resources:\n'
        printf '        limits:\n'
        printf '          cpus: "%s"\n' "$CPUS"
        printf '          memory: "%sM"\n' "$MEMORY_MB"
        printf '  provision:\n'
        printf '    image: %s\n' "$(yaml_quote "${IMAGE_NAME}:local")"
        printf '    profiles:\n'
        printf '      - "deploy"\n'
        printf '    working_dir: "/opt/durevcode"\n'
        printf '    command:\n'
        printf '      - "/bin/bash"\n'
        printf '      - "/opt/durevcode-deploy/provision-docker.sh"\n'
        printf '    environment:\n'
        printf '      HOME: "/home/durevcode"\n'
        printf '      PROJECT_NAME: %s\n' "$(yaml_quote "$NAME")"
        printf '      WORKSPACE_DIR: %s\n' "$(yaml_quote "$CONTAINER_WORKSPACE")"
        printf '      DURECODE_DIR: "/opt/durevcode"\n'
        printf '      DEPLOY_DIR: "/opt/durevcode-deploy"\n'
        printf '      SERVICE_HOME: "/home/durevcode"\n'
        printf '      ENGINES: %s\n' "$(yaml_quote "$ENGINES")"
        printf '      DUREVCODE_DEPLOY_MODE: %s\n' "$(yaml_quote "$MODE")"
        printf '      RUNTIME_ENV_FILE: "/run/deploy/runtime.env"\n'
        if [[ "$MODE" == "live" ]]; then
            printf '      WORKSPACE_RUNTIME_DIR: "/opt/durevcode-runtime"\n'
        fi
        printf '      PATH: %s\n' "$(yaml_quote "$SERVICE_PATH")"
        printf '      NPM_CONFIG_PREFIX: "/home/durevcode/.local"\n'
        printf '      CARGO_HOME: "/home/durevcode/.cargo"\n'
        printf '      RUSTUP_HOME: "/usr/local/rustup"\n'
        printf '    volumes:\n'
        printf '      - %s\n' "$(yaml_quote "$DURECODE_MOUNT_REL:/opt/durevcode")"
        printf '      - %s\n' "$(yaml_quote "$WORKSPACE_MOUNT_REL:$CONTAINER_WORKSPACE")"
        if [[ "$MODE" == "live" ]]; then
            printf '      - "./runtime-workspace:/opt/durevcode-runtime"\n'
        fi
        printf '      - "./home:/home/durevcode"\n'
        printf '      - "./deploy:/opt/durevcode-deploy:ro"\n'
        printf '      - "./secrets:/run/deploy"\n'
        printf '    init: true\n'
        printf '    restart: "no"\n'
        for i in "${!PROJECT_ENV_SUBPATHS[@]}"; do
            subpath="${PROJECT_ENV_SUBPATHS[$i]}"
            slug="${PROJECT_ENV_SLUGS[$i]}"
            command="${PROJECT_COMMAND_BY_SUBPATH[$subpath]:-}"
            if [[ -z "$command" ]]; then
                continue
            fi
            service_name="project-$slug"
            printf '  %s:\n' "$service_name"
            printf '    image: %s\n' "$(yaml_quote "${IMAGE_NAME}:local")"
            printf '    working_dir: %s\n' "$(yaml_quote "$CONTAINER_WORKSPACE/$subpath")"
            printf '    command:\n'
            printf '      - "/opt/durevcode-deploy/project-env-exec.sh"\n'
            printf '      - "/bin/bash"\n'
            printf '      - "-c"\n'
            printf '      - %s\n' "$(yaml_quote "$command")"
            printf '    environment:\n'
            printf '      HOME: "/home/project"\n'
            printf '      CREDENTIALS_DIRECTORY: "/run/secrets"\n'
            printf '      PATH: "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"\n'
            printf '    volumes:\n'
            printf '      - %s\n' "$(yaml_quote "$WORKSPACE_MOUNT_REL:$CONTAINER_WORKSPACE")"
            printf '      - %s\n' "$(yaml_quote "./project-homes/$slug:/home/project")"
            printf '      - "./deploy:/opt/durevcode-deploy:ro"\n'
            printf '      - %s\n' "$(yaml_quote "./secrets/project-envs/$slug.env:/run/secrets/env:ro")"
            printf '    init: true\n'
            printf '    restart: on-failure\n'
            printf '    deploy:\n'
            printf '      resources:\n'
            printf '        limits:\n'
            printf '          cpus: "%s"\n' "$CPUS"
            printf '          memory: "%sM"\n' "$MEMORY_MB"
        done
    } > "$COMPOSE_FILE"
    chmod 0600 "$COMPOSE_FILE"
}

preflight_docker_edits
write_runtime_env
prepare_project_envs
copy_auth_files

if [[ "$MODE" == "live" ]]; then
    log "Preparing live git worktrees"
    prepare_live_mode
else
    log "Syncing DurevCode source to $DURECODE_STATE_DIR (env files excluded)"
    rsync -a --delete \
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
        "$DURECODE_SOURCE/" "$DURECODE_STATE_DIR/"

    if [[ "$PROJECT_IS_URL" -eq 1 ]]; then
        log "Cloning $PROJECT_DIR${PROJECT_REF:+ at $PROJECT_REF}"
        rm -rf "$PROJECT_CLONE_DIR"
        if [[ -n "$PROJECT_REF" ]]; then
            git clone --depth 1 --branch "$PROJECT_REF" "$PROJECT_DIR" "$PROJECT_CLONE_DIR"
        else
            git clone --depth 1 "$PROJECT_DIR" "$PROJECT_CLONE_DIR"
        fi
        PROJECT_SYNC_DIR="$PROJECT_CLONE_DIR"
    else
        PROJECT_SYNC_DIR="$PROJECT_DIR"
    fi

    log "Syncing project $PROJECT_DIR to $WORK_DIR (env files excluded)"
    rsync -a --delete \
        --include='.env.example' \
        --exclude='.env' \
        --exclude='.env.*' \
        --exclude='.git/' \
        --exclude='node_modules/' \
        --exclude='tmp/' \
        --exclude='.opencode/rag-memory.md' \
        --exclude='.opencode/rag-memory-probe.md' \
        "$PROJECT_SYNC_DIR/" "$WORK_DIR/"
fi

prepare_project_homes

cp "$SCRIPT_DIR/deploy/docker/Dockerfile" "$DOCKER_DIR/Dockerfile"
cp "$SCRIPT_DIR/deploy/provision-docker.sh" \
    "$SCRIPT_DIR/deploy/setup-rag.cjs" \
    "$SCRIPT_DIR/deploy/project-env-exec.sh" \
    "$SCRIPT_DIR/deploy/project-env-lib.sh" \
    "$DEPLOY_DIR/"
chmod 0755 "$DEPLOY_DIR/provision-docker.sh" "$DEPLOY_DIR/project-env-exec.sh"
chmod 0644 "$DEPLOY_DIR/setup-rag.cjs" "$DEPLOY_DIR/project-env-lib.sh" "$DOCKER_DIR/Dockerfile"

generate_compose

log "Building Docker image ${IMAGE_NAME}:local"
compose build durevcode

log "Provisioning deployment $NAME inside container"
compose --profile deploy run --rm provision

if [[ "$MODE" == "snapshot" ]]; then
    log "Saving edit baseline"
    edit_snapshot_state "$STATE_DIR"
fi

log "Starting Docker Compose deployment $NAME"
compose up -d --remove-orphans

container_id="$(compose ps -q durevcode 2>/dev/null | head -n 1 || true)"
if [[ -z "$container_id" ]]; then
    printf 'durevcode container was not created\n' >&2
    compose logs --tail=80 durevcode >&2 || true
    exit 1
fi
if [[ "$(docker inspect -f '{{.State.Running}}' "$container_id" 2>/dev/null || true)" != "true" ]]; then
    printf 'durevcode container is not running\n' >&2
    compose logs --tail=80 durevcode >&2 || true
    exit 1
fi

printf '%s\n' "$MODE" > "$MODE_FILE"
chmod 0600 "$MODE_FILE"

log "Deployment complete"
printf 'Mode: %s\n' "$MODE"
printf 'Compose file: %s\n' "$COMPOSE_FILE"
printf 'Logs: docker compose -f %s -p %s logs -f durevcode\n' "$COMPOSE_FILE" "$COMPOSE_PROJECT"
printf 'Shell: docker compose -f %s -p %s exec durevcode bash\n' "$COMPOSE_FILE" "$COMPOSE_PROJECT"
printf 'Workspace (host): %s; DurevCode source (host): %s; runtime env: %s\n' "$WORKSPACE_HOST_DIR" "$DURECODE_HOST_DIR" "$RUNTIME_ENV_LOCAL"
