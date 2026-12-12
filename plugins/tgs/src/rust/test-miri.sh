#!/bin/bash
set -e
cd "$(dirname "$0")"

if ! rustup toolchain list 2>/dev/null | grep -q '^nightly'; then
    echo "tgs Miri skipped: nightly toolchain is not installed"
    exit 0
fi
if ! cargo +nightly miri --version >/dev/null 2>&1; then
    echo "tgs Miri skipped: miri component is not installed"
    echo "install it with: rustup component add --toolchain nightly miri"
    exit 0
fi

export MIRIFLAGS="${MIRIFLAGS:--Zmiri-disable-isolation}"

cargo +nightly miri test --lib json::tests
cargo +nightly miri test --lib parser::cache_tests
cargo +nightly miri test --lib direct::ease_tests

echo "tgs Rust under Miri OK"
