#!/bin/bash
set -e
cd "$(dirname "$0")"
export CARGO_TARGET_DIR="${HEVC_WASM_CARGO_TARGET_DIR:-$HOME/.cache/hevc-cargo-target-w32}"
RUSTFLAGS="${RUSTFLAGS:+$RUSTFLAGS }-C target-feature=+simd128" \
  cargo build --release --target wasm32-unknown-unknown -p hevc
mkdir -p wasm
cp "$CARGO_TARGET_DIR/wasm32-unknown-unknown/release/hevc.wasm" wasm/hevc_wasm.wasm
if command -v wasm-opt >/dev/null 2>&1; then
  wasm-opt --enable-simd --enable-bulk-memory -O3 wasm/hevc_wasm.wasm -o wasm/hevc_wasm.wasm
fi
if command -v wasm-strip >/dev/null 2>&1; then
  wasm-strip wasm/hevc_wasm.wasm
fi
ls -la wasm/hevc_wasm.wasm
if [ "${HEVC_SKIP_THREADS:-0}" != "1" ]; then
  if command -v rustup >/dev/null 2>&1 && rustup toolchain list 2>/dev/null | grep -q nightly && rustup component list --toolchain nightly --installed 2>/dev/null | grep -q rust-src; then
    bash build-threads.sh || echo "hevc threads wasm build failed"
  else
    echo "hevc threads wasm skipped (nightly toolchain with rust-src is required)"
  fi
fi
if [ ! -f wasm/hevc_threads.wasm ]; then
  cp wasm/hevc_wasm.wasm wasm/hevc_threads.wasm
fi
