edit_part_excludes() {
    local part="$1"
    EDIT_RSYNC_EXCLUDES=()
    case "$part" in
        durevcode)
            EDIT_RSYNC_EXCLUDES=(
                '--include=.env.example'
                '--exclude=.env'
                '--exclude=.env.*'
                '--exclude=.git/'
                '--exclude=node_modules/'
                '--exclude=tmp/'
                '--exclude=dist/'
                '--exclude=coverage/'
                '--exclude=target/'
                '--exclude=plugins/durevengine/rust/target/'
                '--exclude=plugins/durevengine/wasm/'
                '--exclude=agents/tgs-gallary/app/fixtures/'
                '--exclude=*.tgz'
                '--exclude=*.log'
                '--exclude=*.tsbuildinfo'
                '--exclude=.opencode/rag-memory.md'
                '--exclude=.opencode/rag-memory-probe.md'
                '--exclude=.opencode/plugins/durevengine-tools.js'
            )
            ;;
        workspace)
            EDIT_RSYNC_EXCLUDES=(
                '--include=.env.example'
                '--exclude=.env'
                '--exclude=.env.*'
                '--exclude=.git/'
                '--exclude=node_modules/'
                '--exclude=tmp/'
                '--exclude=dist/'
                '--exclude=coverage/'
                '--exclude=target/'
                '--exclude=*.tgz'
                '--exclude=*.log'
                '--exclude=*.tsbuildinfo'
                '--exclude=.opencode/rag-memory.md'
                '--exclude=.opencode/rag-memory-probe.md'
                '--exclude=plugins/durevengine/rust/target/'
                '--exclude=plugins/durevengine/wasm/'
                '--exclude=agents/tgs-gallary/app/fixtures/'
            )
            ;;
        *)
            printf 'unknown edit baseline part: %s\n' "$part" >&2
            return 1
            ;;
    esac
}

edit_copy_part() {
    local part="$1"
    local source="$2"
    local dest="$3"
    edit_part_excludes "$part" || return 1
    mkdir -p "$dest"
    rsync -a --delete "${EDIT_RSYNC_EXCLUDES[@]}" "$source/" "$dest/"
}

edit_snapshot_state() {
    local state_dir="$1"
    local part source dest
    mkdir -p "$state_dir/baseline"
    chmod 0700 "$state_dir/baseline"
    for part in durevcode workspace; do
        source="$state_dir/$part"
        dest="$state_dir/baseline/$part"
        if [[ -d "$source" ]]; then
            edit_copy_part "$part" "$source" "$dest" || return 1
        fi
    done
}
