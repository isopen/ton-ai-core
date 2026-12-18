#!/usr/bin/env bash

project_env_validate_subpath() {
    local subpath="$1"
    local part
    local -a parts=()
    if [[ -z "$subpath" ]]; then
        printf 'project env subpath is empty\n' >&2
        return 1
    fi
    if [[ "$subpath" == /* || "$subpath" == */ ]]; then
        printf 'project env subpath must be relative without leading or trailing slash: %s\n' "$subpath" >&2
        return 1
    fi
    if [[ ! "$subpath" =~ ^[A-Za-z0-9._/-]+$ ]]; then
        printf 'project env subpath contains unsupported characters: %s\n' "$subpath" >&2
        return 1
    fi
    IFS='/' read -r -a parts <<< "$subpath"
    for part in "${parts[@]}"; do
        if [[ -z "$part" || "$part" == "." || "$part" == ".." || "$part" == ".git" ]]; then
            printf 'project env subpath is not allowed: %s\n' "$subpath" >&2
            return 1
        fi
    done
    return 0
}

project_env_slug() {
    local subpath="$1"
    local raw hash
    raw="$(printf '%s' "$subpath" | tr '[:upper:]' '[:lower:]' | sed -E 's#[^a-z0-9]+#-#g; s#^-+##; s#-+$##')"
    if [[ -z "$raw" ]]; then
        raw="project"
    fi
    if ((${#raw} > 48)); then
        hash="$(printf '%s' "$subpath" | sha256sum | cut -c1-8)"
        raw="${raw:0:39}-${hash}"
    fi
    printf '%s' "$raw"
}

project_env_user() {
    local slug="$1"
    local base hash
    base="${slug:0:20}"
    base="${base%-}"
    hash="$(printf '%s' "$slug" | sha256sum | cut -c1-6)"
    printf 'dvp-%s-%s' "$base" "$hash"
}
