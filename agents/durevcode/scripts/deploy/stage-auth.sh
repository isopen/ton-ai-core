#!/usr/bin/env bash
set -euo pipefail

if [[ $# -ne 3 ]]; then
    printf 'usage: %s <source-home> <stage-dir> <target-home>\n' "$0" >&2
    exit 2
fi

SOURCE_HOME="${1%/}"
STAGE_DIR="${2%/}"
TARGET_HOME="${3%/}"

if [[ -z "$SOURCE_HOME" || -z "$STAGE_DIR" || -z "$TARGET_HOME" ]]; then
    printf 'source home, stage dir and target home are required\n' >&2
    exit 2
fi

mkdir -p "$STAGE_DIR"
chmod 0700 "$STAGE_DIR"

AUTH_PATHS=(
    .local/share/opencode-console
    .local/share/opencode/auth.json
    .config/opencode/service.json
    .codex/config.toml
    .codex/auth.json
    .codex/hooks.json
    .codex/rules
    .claude.json
    .claude/settings.json
    .claude/.credentials.json
    .dsh/.credentials.yaml
    .dsh/cordis.patch.yml
)

for rel in "${AUTH_PATHS[@]}"; do
    if [[ -e "$SOURCE_HOME/$rel" ]]; then
        rsync -aR "$SOURCE_HOME/./$rel" "$STAGE_DIR/"
    fi
done

REWRITE_PATHS=(
    .claude/settings.json
    .codex/config.toml
    .codex/hooks.json
    .dsh/cordis.patch.yml
    .local/share/opencode-console/claude-code.json
    .local/share/opencode-console/codex.json
    .local/share/opencode-console/deepseek-harness.json
    .local/share/opencode-console/cli/index.js
    .local/share/opencode-console/cli/dsh-plugin.js
    .local/share/opencode-console/cli/pi-extension.js
)

if [[ "$SOURCE_HOME" != "$TARGET_HOME" ]]; then
    old_re="$(printf '%s' "$SOURCE_HOME" | sed -e 's/[][\\.^$*+?(){}|/]/\\&/g')"
    new_re="$(printf '%s' "$TARGET_HOME" | sed -e 's/[\\&|]/\\&/g')"
    for rel in "${REWRITE_PATHS[@]}"; do
        file="$STAGE_DIR/$rel"
        [[ -f "$file" ]] || continue
        sed -i -e "s|${old_re}|${new_re}|g" "$file"
    done
fi

find_opencode_bin() {
    local candidate candidate_path
    for candidate in "${OPENCODE_BIN:-}" "$SOURCE_HOME/.opencode/bin/opencode" "$SOURCE_HOME/.local/bin/opencode"; do
        if [[ -n "$candidate" ]]; then
            if [[ -x "$candidate" && ! -d "$candidate" ]]; then
                printf '%s\n' "$candidate"
                return 0
            fi
            if [[ "$candidate" != */* ]] && candidate_path="$(command -v "$candidate" 2>/dev/null)"; then
                printf '%s\n' "$candidate_path"
                return 0
            fi
        fi
    done
    if candidate="$(command -v opencode 2>/dev/null)" && [[ -n "$candidate" ]]; then
        printf '%s\n' "$candidate"
        return 0
    fi
    return 1
}

export_dir="$STAGE_DIR/.local/share/opencode"
export_file="$export_dir/auth-export.json"
if opencode_bin="$(find_opencode_bin)"; then
    mkdir -p "$export_dir"
    chmod 0700 "$export_dir"
    (
        umask 077
        if ! HOME="$SOURCE_HOME" "$opencode_bin" --standalone auth export > "$export_file" 2>/dev/null; then
            if ! HOME="$SOURCE_HOME" "$opencode_bin" auth export > "$export_file" 2>/dev/null; then
                : > "$export_file"
                exit 1
            fi
        fi
    ) || {
        rm -f "$export_file"
        printf 'warning: could not export OpenCode credentials; set OPENCODE_BIN or log in with opencode\n' >&2
    }
    if [[ -s "$export_file" ]]; then
        chmod 0600 "$export_file"
    else
        rm -f "$export_file"
    fi
else
    printf 'warning: opencode CLI not found; skipping OpenCode credential export (set OPENCODE_BIN)\n' >&2
fi
