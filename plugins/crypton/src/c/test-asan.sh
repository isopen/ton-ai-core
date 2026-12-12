#!/bin/bash
set -e
cd "$(dirname "$0")"

CC_BIN="${CC:-gcc}"
WORK_DIR="${CRYPTON_ASAN_DIR:-/tmp/opencode/crypton-asan}"
SAN_FLAGS="-fsanitize=address,undefined -fno-sanitize-recover=all -fno-omit-frame-pointer -g -O1"
COMMON="$SAN_FLAGS -std=c11 -I src -I tests"
SOURCES="src/platform.c src/aes.c src/hashes.c src/bigint.c src/crypton.c src/mlkem.c src/mldsa.c tests/crypton_kat.c tests/test_main.c"

mkdir -p "$WORK_DIR"

"$CC_BIN" $COMMON $SOURCES -o "$WORK_DIR/kat_asan"
ASAN_OPTIONS="detect_leaks=1" "$WORK_DIR/kat_asan"

"$CC_BIN" $COMMON -DCRYPTON_KAT_FAULT_INJECTION $SOURCES -o "$WORK_DIR/kat_asan_fi"
ASAN_OPTIONS="detect_leaks=1" "$WORK_DIR/kat_asan_fi"

echo "crypton KAT under ASan+UBSan OK"
