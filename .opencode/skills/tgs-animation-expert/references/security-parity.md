# TGS Animation Expert — security parity

## Step 4. Security: TGS is untrusted input

- Limits: decompressed size and compression ratio, JSON nesting depth, number of layers/shapes/points/frames, bitmap sizes, precomp depth and cycles, NaN/Inf in numbers, index overflow, a per-frame deadline.
- Panics must not cross the FFI boundary (`catch_unwind` or panic-free code).
- Fuzzing (cargo-fuzz/libFuzzer) on the corpus and on mutations, sanitizers in CI.
- An unsupported feature is skipped with an entry in the report (in tests, a strict mode that fails).

## Step 5. Parity with tlottie

- The `fitz` modifier and color replacement by layer-name prefix (tlottie's web wrapper documents layer-name prefixes specifically — check the exact behavior in the sources).
- Rendering to an alpha-only bitmap.
- Output: pixel format and channel order according to the target (canvas `RGBA`, native `BGRA`, etc.), with no extra conversion pass.
