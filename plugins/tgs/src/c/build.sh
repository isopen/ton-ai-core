#!/bin/bash
set -e
cd "$(dirname "$0")"

CLANG="${CLANG:-$HOME/.local/llvm21/usr/lib/llvm-21/bin/clang}"
OUT_DIR=wasm
mkdir -p "$OUT_DIR"

PROF_FLAG=""
if [ -n "${TGS_PROF:-}" ]; then
  PROF_FLAG="-DTGS_PROF"
fi

"$CLANG" --target=wasm32 -O3 -flto -msimd128 $PROF_FLAG -std=c11 -Wall -Wextra -Wno-unused-parameter -fno-builtin -nostdlib \
  -Wl,--no-entry -Wl,-z,stack-size=262144 -Wl,--export-memory \
  src/*.c \
  -o "$OUT_DIR/tgs_c_wasm_bg.wasm"

echo "tgs_c_wasm_bg.wasm built OK"
