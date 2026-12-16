#!/bin/bash
set -e
cd "$(dirname "$0")"
export CARGO_TARGET_DIR="${HEVC_WASM_CARGO_TARGET_DIR:-$HOME/.cache/hevc-cargo-target-w32}"
RUSTFLAGS="${RUSTFLAGS:+$RUSTFLAGS }-C target-feature=+simd128" \
  cargo build --release --target wasm32-unknown-unknown -p hevc
mkdir -p wasm
cp "$CARGO_TARGET_DIR/wasm32-unknown-unknown/release/hevc.wasm" wasm/hevc_wasm.wasm
if command -v wasm-opt >/dev/null 2>&1; then
  wasm-opt -Oz wasm/hevc_wasm.wasm -o wasm/hevc_wasm.wasm
fi
if command -v wasm-strip >/dev/null 2>&1; then
  wasm-strip wasm/hevc_wasm.wasm
fi
ls -la wasm/hevc_wasm.wasm
