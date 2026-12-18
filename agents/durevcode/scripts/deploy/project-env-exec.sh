#!/usr/bin/env bash
set -euo pipefail

if (($# == 0)); then
    printf 'usage: project-env-exec <command> [args...]\n' >&2
    exit 2
fi

if [[ -z "${CREDENTIALS_DIRECTORY:-}" ]]; then
    printf 'project-env-exec: CREDENTIALS_DIRECTORY is not set\n' >&2
    exit 78
fi

ENV_CREDENTIAL="$CREDENTIALS_DIRECTORY/env"
if [[ ! -r "$ENV_CREDENTIAL" ]]; then
    printf 'project-env-exec: env credential is missing: %s\n' "$ENV_CREDENTIAL" >&2
    exit 78
fi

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
    if [[ ! "$key" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]]; then
        continue
    fi
    value="${trimmed#*=}"
    value="${value#"${value%%[![:space:]]*}"}"
    value="${value%"${value##*[![:space:]]}"}"
    if [[ "$value" == \"*\" && "$value" == *\" && ${#value} -ge 2 ]]; then
        value="${value:1:${#value}-2}"
    fi
    if [[ "$value" == \'*\' && "$value" == *\' && ${#value} -ge 2 ]]; then
        value="${value:1:${#value}-2}"
    fi
    export "$key=$value"
done < "$ENV_CREDENTIAL"

exec "$@"
