#!/usr/bin/env bash
set -euo pipefail

PROJECT_NAME="${PROJECT_NAME:?}"
WORKSPACE_DIR="${WORKSPACE_DIR:?}"
DURECODE_DIR="${DURECODE_DIR:-/opt/durevcode}"
DEPLOY_DIR="${DEPLOY_DIR:-/opt/durevcode-deploy}"
SERVICE_HOME="${SERVICE_HOME:-/home/durevcode}"
ENGINES="${ENGINES:-all}"
RUNTIME_ENV_FILE="${RUNTIME_ENV_FILE:-/run/deploy/runtime.env}"

log() {
    printf '>>> %s\n' "$*"
}

export HOME="$SERVICE_HOME"
export PATH="$SERVICE_HOME/.opencode/bin:$SERVICE_HOME/.local/bin:$SERVICE_HOME/.cargo/bin:/usr/local/cargo/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
export NPM_CONFIG_PREFIX="$SERVICE_HOME/.local"
export CARGO_HOME="$SERVICE_HOME/.cargo"
export RUSTUP_HOME="${RUSTUP_HOME:-/usr/local/rustup}"

run_user() {
    env HOME="$SERVICE_HOME" \
        PATH="$PATH" \
        NPM_CONFIG_PREFIX="$NPM_CONFIG_PREFIX" \
        CARGO_HOME="$CARGO_HOME" \
        RUSTUP_HOME="$RUSTUP_HOME" \
        bash -c "$1"
}

soft_run() {
    local label="$1"
    local command="$2"
    if ! run_user "$command"; then
        log "warning: $label failed (continuing)"
    fi
}

ensure_home() {
    mkdir -p "$SERVICE_HOME/.local/bin" "$SERVICE_HOME/.local/lib" "$SERVICE_HOME/.cargo" "$SERVICE_HOME/.opencode"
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

install_engine_toolchains() {
    log "Installing engine toolchains"
    if ! run_user 'command -v cargo >/dev/null 2>&1 || test -x "$HOME/.cargo/bin/cargo"'; then
        soft_run "rustup" 'curl --proto "=https" --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal'
    fi
    if ! run_user 'command -v wasm-pack >/dev/null 2>&1 || test -x "$HOME/.cargo/bin/wasm-pack"'; then
        soft_run "wasm-pack" 'curl -fsSL https://rustwasm.github.io/wasm-pack/installer/init.sh | sh -s -- -y || cargo install wasm-pack --locked'
    fi
    if ! run_user 'command -v opencode >/dev/null 2>&1 || test -x "$HOME/.opencode/bin/opencode"'; then
        soft_run "opencode" 'curl -fsSL https://opencode.ai/v2/install | bash'
    fi
    for package in @opencode/console @openai/codex @anthropic-ai/claude-code @deepseek-ai/dsh@0.2.2-rc.5; do
        soft_run "npm install -g $package" "npm install -g '$package'"
    done
}

build_durevcode() {
    log "Building DurevCode from source"
    run_user "cd '$DURECODE_DIR' && make rebuild-durevcode"
}

init_workspace_git() {
    if [[ ! -d "$WORKSPACE_DIR/.git" ]]; then
        log "Initializing clean git repository in workspace"
        run_user "cd '$WORKSPACE_DIR' && git init -q && git add -A && (git diff --cached --quiet || git -c user.name='DurevCode' -c user.email='durevcode@local' commit -qm 'Initial deployment snapshot')"
    fi
}

setup_rag() {
    log "Configuring RAG memory for engines: $ENGINES"
    local node_bin
    node_bin="$(command -v node)"
    "$node_bin" "$DEPLOY_DIR/setup-rag.cjs" \
        --project "$WORKSPACE_DIR" \
        --durevcode-dir "$DURECODE_DIR" \
        --node "$node_bin" \
        --home "$SERVICE_HOME" \
        --codex-home "$SERVICE_HOME/.codex" \
        --engines "$ENGINES" \
        --env-out "$RUNTIME_ENV_FILE"
}

main() {
    log "Provisioning Docker Compose project $PROJECT_NAME in $WORKSPACE_DIR"
    if [[ "$(node -p 'Number(process.versions.node.split(".")[0]) * 1000 + Number(process.versions.node.split(".")[1])')" -lt 24009 ]]; then
        printf 'Docker image requires Node.js >=24.9.0 for dsh (current %s)\n' "$(node -v)" >&2
        exit 1
    fi
    ensure_home
    check_workspace_clean
    install_engine_toolchains
    build_durevcode
    init_workspace_git
    setup_rag
    log "Done: DurevCode dependencies built for $WORKSPACE_DIR"
}

main "$@"
