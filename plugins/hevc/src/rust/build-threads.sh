#!/bin/bash
set -e
cd "$(dirname "$0")"
export CARGO_TARGET_DIR="${HEVC_THREADS_CARGO_TARGET_DIR:-$HOME/.cache/hevc-cargo-target-w32-threads}"
RUSTFLAGS="${RUSTFLAGS:+$RUSTFLAGS }-C target-feature=+simd128,+atomics,+bulk-memory,+mutable-globals -C link-arg=--shared-memory -C link-arg=--max-memory=536870912 -C link-arg=--import-memory -C link-arg=--export=__stack_pointer -C link-arg=--export=__wasm_init_tls -C link-arg=--export=__tls_size -C link-arg=--export=__tls_align -C link-arg=--export=__tls_base" \
  cargo +nightly build --release --target wasm32-unknown-unknown -Z build-std=std,panic_abort -p hevc
mkdir -p wasm
cp "$CARGO_TARGET_DIR/wasm32-unknown-unknown/release/hevc.wasm" wasm/hevc_threads.wasm
if command -v wasm-opt >/dev/null 2>&1; then
  wasm-opt --enable-simd --enable-bulk-memory --enable-threads --enable-mutable-globals -O3 wasm/hevc_threads.wasm -o wasm/hevc_threads.wasm
fi
if command -v wasm-strip >/dev/null 2>&1; then
  wasm-strip wasm/hevc_threads.wasm
fi
ls -la wasm/hevc_threads.wasm
