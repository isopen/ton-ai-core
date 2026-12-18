#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$SCRIPT_DIR/deploy/edit-baseline-lib.sh"

NAME="durevcode"
STATE_DIR=""
REPO_DIR=""
SOURCE="durevcode"
APPLY=0
COMMIT=0
CHECK=0
BRANCH=""
MESSAGE=""

usage() {
    cat <<'EOF'
Usage: agents/durevcode/scripts/pull-docker-edits.sh [options]

Pull source edits made inside a Docker Compose deployment back to the host repository.

Options:
  --name <name>                 Deployment name (default: durevcode)
  --state-dir <path>            Deployment state directory (default: $XDG_STATE_HOME/durevcode/docker/<name>)
  --repo <path>                 Host repository root (default: this repository)
  --source <durevcode|workspace|all>  Deployment copy to compare (default: durevcode)
  --apply                       Copy safe changes into the repository (default: dry run)
  --commit                      Create a branch and commit applied changes (requires --apply)
  --check                       Exit 0 when clean, 10 when Docker edits need pulling (no file changes)
  --branch <name>               Branch to create for --commit (default: docker-edits/<timestamp>)
  --message <text>              Commit message for --commit
  -h, --help                    Show this help
EOF
}

while [[ $# -gt 0 ]]; do
    case "$1" in
        --name) NAME="${2:?}"; shift 2 ;;
        --state-dir) STATE_DIR="${2:?}"; shift 2 ;;
        --repo) REPO_DIR="${2:?}"; shift 2 ;;
        --source) SOURCE="${2:?}"; shift 2 ;;
        --apply) APPLY=1; shift ;;
        --commit) COMMIT=1; shift ;;
        --check) CHECK=1; shift ;;
        --branch) BRANCH="${2:?}"; shift 2 ;;
        --message) MESSAGE="${2:?}"; shift 2 ;;
        -h|--help) usage; exit 0 ;;
        *) printf 'unknown option: %s\n' "$1" >&2; usage >&2; exit 2 ;;
    esac
done

case "$SOURCE" in
    durevcode|workspace|all) ;;
    *) printf 'invalid --source value: %s\n' "$SOURCE" >&2; exit 2 ;;
esac
if [[ "$COMMIT" -eq 1 && "$APPLY" -ne 1 ]]; then
    printf '%s\n' '--commit requires --apply' >&2
    exit 2
fi
if [[ "$CHECK" -eq 1 && ( "$APPLY" -eq 1 || "$COMMIT" -eq 1 ) ]]; then
    printf '%s\n' '--check cannot be combined with --apply or --commit' >&2
    exit 2
fi
if [[ -z "$STATE_DIR" ]]; then
    STATE_DIR="${XDG_STATE_HOME:-$HOME/.local/share}/durevcode/docker/$NAME"
fi
if [[ -d "$STATE_DIR" ]]; then
    if [[ -f "$STATE_DIR/mode" && "$(tr -d '[:space:]' < "$STATE_DIR/mode")" == "live" ]]; then
        if [[ "$CHECK" -eq 1 ]]; then
            exit 0
        fi
        printf 'Deployment %s is in live mode; edits are already in %s/live/{durevcode,workspace}.\n' "$NAME" "$STATE_DIR"
        exit 0
    fi
fi
if [[ ! -d "$STATE_DIR" ]]; then
    printf 'deployment state directory does not exist: %s\n' "$STATE_DIR" >&2
    exit 1
fi
STATE_DIR="$(cd "$STATE_DIR" && pwd)"
if [[ -z "$REPO_DIR" ]]; then
    REPO_DIR="$(cd "$SCRIPT_DIR/../../.." && pwd)"
fi
if [[ ! -d "$REPO_DIR" ]]; then
    printf 'repository directory does not exist: %s\n' "$REPO_DIR" >&2
    exit 1
fi
REPO_DIR="$(cd "$REPO_DIR" && pwd)"
if [[ "$COMMIT" -eq 1 ]] && ! git -C "$REPO_DIR" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
    printf 'repository is not a git work tree: %s\n' "$REPO_DIR" >&2
    exit 1
fi

if [[ "$SOURCE" == "all" ]]; then
    SOURCE_PARTS=(durevcode workspace)
else
    SOURCE_PARTS=("$SOURCE")
fi

TMP_ROOT="$(mktemp -d "$STATE_DIR/.pull-edits.XXXXXX")"
trap 'rm -rf "$TMP_ROOT"' EXIT

CHANGE_COUNT=0
CONFLICT_COUNT=0
CHANGE_PATHS=()

same_entry() {
    local a="$1"
    local b="$2"
    if [[ -L "$a" || -L "$b" ]]; then
        [[ -L "$a" && -L "$b" ]] && [[ "$(readlink "$a")" == "$(readlink "$b")" ]]
        return
    fi
    [[ -f "$a" && -f "$b" ]] && cmp -s -- "$a" "$b"
}

entry_exists() {
    local path="$1"
    [[ -e "$path" || -L "$path" ]]
}

copy_entry() {
    local src="$1"
    local dst="$2"
    mkdir -p "$(dirname "$dst")"
    if [[ -L "$src" ]]; then
        ln -sfn -- "$(readlink "$src")" "$dst"
    else
        cp -p -- "$src" "$dst"
    fi
}

show_diff() {
    local baseline="$1"
    local current="$2"
    local rel="$3"
    local old_label="a/$rel"
    local new_label="b/$rel"
    if [[ "$APPLY" -eq 1 || "$CHECK" -eq 1 ]]; then
        return
    fi
    if [[ "$baseline" == "/dev/null" ]]; then
        old_label="/dev/null"
    fi
    if [[ "$current" == "/dev/null" ]]; then
        new_label="/dev/null"
    fi
    diff -u --label "$old_label" --label "$new_label" "$baseline" "$current" || true
}

record_change() {
    local rel="$1"
    CHANGE_PATHS+=("$rel")
}

handle_added() {
    local base="$1"
    local cur="$2"
    local rel="$3"
    local target="$REPO_DIR/$rel"
    local src="$cur/$rel"
    if entry_exists "$target"; then
        if same_entry "$src" "$target"; then
            record_change "$rel"
            return
        fi
        printf 'conflict: added file already exists in repository with different content: %s\n' "$rel" >&2
        CONFLICT_COUNT=$((CONFLICT_COUNT + 1))
        return
    fi
    CHANGE_COUNT=$((CHANGE_COUNT + 1))
    record_change "$rel"
    if [[ "$CHECK" -eq 0 ]]; then
        printf 'A %s\n' "$rel"
    fi
    show_diff /dev/null "$src" "$rel"
    if [[ "$APPLY" -eq 1 ]]; then
        copy_entry "$src" "$target"
    fi
}

handle_modified() {
    local base="$1"
    local cur="$2"
    local rel="$3"
    local target="$REPO_DIR/$rel"
    local base_file="$base/$rel"
    local src="$cur/$rel"
    if ! entry_exists "$target"; then
        printf 'conflict: modified file is missing in repository: %s\n' "$rel" >&2
        CONFLICT_COUNT=$((CONFLICT_COUNT + 1))
        return
    fi
    if same_entry "$src" "$target"; then
        record_change "$rel"
        return
    fi
    if ! same_entry "$base_file" "$target"; then
        printf 'conflict: file changed in both deployment and repository: %s\n' "$rel" >&2
        CONFLICT_COUNT=$((CONFLICT_COUNT + 1))
        return
    fi
    CHANGE_COUNT=$((CHANGE_COUNT + 1))
    record_change "$rel"
    if [[ "$CHECK" -eq 0 ]]; then
        printf 'M %s\n' "$rel"
    fi
    show_diff "$base_file" "$src" "$rel"
    if [[ "$APPLY" -eq 1 ]]; then
        copy_entry "$src" "$target"
    fi
}

handle_deleted() {
    local base="$1"
    local rel="$2"
    local target="$REPO_DIR/$rel"
    local base_file="$base/$rel"
    if ! entry_exists "$target"; then
        record_change "$rel"
        return
    fi
    if ! same_entry "$base_file" "$target"; then
        printf 'conflict: deleted file was changed in repository: %s\n' "$rel" >&2
        CONFLICT_COUNT=$((CONFLICT_COUNT + 1))
        return
    fi
    CHANGE_COUNT=$((CHANGE_COUNT + 1))
    record_change "$rel"
    if [[ "$CHECK" -eq 0 ]]; then
        printf 'D %s\n' "$rel"
    fi
    show_diff "$base_file" /dev/null "$rel"
    if [[ "$APPLY" -eq 1 ]]; then
        rm -f -- "$target"
    fi
}

process_part() {
    local part="$1"
    local part_state="$STATE_DIR/$part"
    local part_base="$STATE_DIR/baseline/$part"
    if [[ ! -d "$part_state" ]]; then
        printf 'deployment source directory is missing: %s\n' "$part_state" >&2
        return 1
    fi
    if [[ ! -d "$part_base" ]]; then
        printf 'edit baseline is missing for %s: %s (run deploy-docker.sh again to create it)\n' "$part" "$part_base" >&2
        return 1
    fi
    local filtered="$TMP_ROOT/$part"
    edit_copy_part "$part" "$part_state" "$filtered"
    local -a added=() modified=() deleted=()
    local file rel
    while IFS= read -r -d '' file; do
        rel="${file#"$filtered"/}"
        if ! entry_exists "$part_base/$rel"; then
            added+=("$rel")
        elif ! same_entry "$file" "$part_base/$rel"; then
            modified+=("$rel")
        fi
    done < <(find "$filtered" \( -type f -o -type l \) -print0 | sort -z)
    while IFS= read -r -d '' file; do
        rel="${file#"$part_base"/}"
        if ! entry_exists "$filtered/$rel"; then
            deleted+=("$rel")
        fi
    done < <(find "$part_base" \( -type f -o -type l \) -print0 | sort -z)
    for rel in "${added[@]}"; do
        handle_added "$part_base" "$filtered" "$rel"
    done
    for rel in "${modified[@]}"; do
        handle_modified "$part_base" "$filtered" "$rel"
    done
    for rel in "${deleted[@]}"; do
        handle_deleted "$part_base" "$rel"
    done
}

for part in "${SOURCE_PARTS[@]}"; do
    process_part "$part"
done

if [[ "$CHECK" -eq 1 ]]; then
    if [[ "$CHANGE_COUNT" -gt 0 || "$CONFLICT_COUNT" -gt 0 ]]; then
        exit 10
    fi
    exit 0
fi

if [[ "$CHANGE_COUNT" -eq 0 ]]; then
    printf 'No Docker edits found for %s in %s.\n' "$SOURCE" "$STATE_DIR"
fi
if [[ "$APPLY" -eq 0 && "$CHANGE_COUNT" -gt 0 ]]; then
    printf 'Dry run: %d change(s). Re-run with --apply to update %s.\n' "$CHANGE_COUNT" "$REPO_DIR"
fi
if [[ "$APPLY" -eq 1 && "$CHANGE_COUNT" -gt 0 ]]; then
    printf 'Applied %d change(s) to %s.\n' "$CHANGE_COUNT" "$REPO_DIR"
fi
if [[ "$CONFLICT_COUNT" -gt 0 ]]; then
    printf 'Found %d conflict(s); conflicting files were not applied.\n' "$CONFLICT_COUNT" >&2
    exit 1
fi

if [[ "$COMMIT" -eq 1 && "${#CHANGE_PATHS[@]}" -gt 0 ]]; then
    if [[ -z "$BRANCH" ]]; then
        BRANCH="docker-edits/$(date +%Y%m%d-%H%M%S)"
    fi
    if [[ -z "$MESSAGE" ]]; then
        MESSAGE="Pull Docker edits from $NAME ($SOURCE)"
    fi
    current_branch="$(git -C "$REPO_DIR" symbolic-ref --quiet --short HEAD || true)"
    if [[ "$current_branch" != "$BRANCH" ]]; then
        if git -C "$REPO_DIR" show-ref --verify --quiet "refs/heads/$BRANCH"; then
            printf 'branch already exists: %s\n' "$BRANCH" >&2
            exit 1
        fi
        git -C "$REPO_DIR" checkout -q -b "$BRANCH"
    fi
    git -C "$REPO_DIR" add -A -- "${CHANGE_PATHS[@]}"
    if git -C "$REPO_DIR" diff --cached --quiet -- "${CHANGE_PATHS[@]}"; then
        printf 'No staged changes to commit for applied paths.\n'
        exit 0
    fi
    git -C "$REPO_DIR" commit -q -m "$MESSAGE" -- "${CHANGE_PATHS[@]}"
    commit_hash="$(git -C "$REPO_DIR" rev-parse --short HEAD)"
    printf 'Committed %s on branch %s\n' "$commit_hash" "$BRANCH"
fi
