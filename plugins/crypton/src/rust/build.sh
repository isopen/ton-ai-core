#!/bin/bash
set -e
source "$HOME/.cargo/env"
cd "$(dirname "$0")"
export CARGO_TARGET_DIR="${CRYPTON_WASM_CARGO_TARGET_DIR:-$HOME/.cache/crypton-cargo-target-w32}"
CARGO_BIN=cargo
if [ -n "${CRYPTON_WASM_TOOLCHAIN:-}" ]; then
  CARGO_BIN="cargo +${CRYPTON_WASM_TOOLCHAIN}"
fi
$CARGO_BIN --version
RUSTFLAGS="${RUSTFLAGS:+$RUSTFLAGS }-C target-feature=+simd128 -C link-arg=--allow-undefined" \
  $CARGO_BIN build --release --target wasm32-unknown-unknown -p crypton-wasm
mkdir -p wasm
cp "$CARGO_TARGET_DIR/wasm32-unknown-unknown/release/crypton_wasm.wasm" wasm/crypton_wasm_bg.wasm
cp glue/crypton_wasm.js wasm/crypton_wasm.js
cp glue/crypton_wasm.d.ts wasm/crypton_wasm.d.ts
cp glue/package.json wasm/package.json
HASH="$(md5sum wasm/crypton_wasm_bg.wasm | cut -d' ' -f1) $(stat -c%s wasm/crypton_wasm_bg.wasm)"
LOCK=wasm.lock
if [ "${CRYPTON_UPDATE_WASM_LOCK:-0}" = "1" ] || [ ! -f "$LOCK" ]; then
  printf '%s\n' "$HASH" > "$LOCK"
  echo "wasm.lock updated: $HASH"
else
  EXPECTED="$(cat "$LOCK")"
  if [ "$EXPECTED" != "$HASH" ]; then
    echo "crypton wasm artifact drift: expected [$EXPECTED], got [$HASH]"
    echo "rerun with CRYPTON_UPDATE_WASM_LOCK=1 after reviewing the change"
    exit 1
  fi
fi
echo "crypton-wasm simd128 ABI built OK"
ls -la wasm/crypton_wasm_bg.wasm
echo "md5 $HASH"
