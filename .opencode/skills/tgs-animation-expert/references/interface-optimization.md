# TGS Animation Expert — interface optimization

## Step 6. Plugin interface

- A stable C ABI: create from bytes, frame count and dimensions, render a frame into a buffer with a `stride`, destroy. First read `include/tlottie.h`. The plugin's public ABI is `tgs_*` in `include/tgs.h`; for the harness, keep a thin adapter that lets both tlottie and `tgs` plug into the same test.
- WASM: an exported buffer in linear memory, with a JS wrapper that uses a worker and `OffscreenCanvas`.
- If needed, a Node addon (N-API).

## Step 7. Optimization loop

1. State a hypothesis ("static paths are re-flattened on every frame").
2. Measure the harness noise (repeat with no changes); an improvement smaller than the noise does not count.
3. One change, one before/after measurement; if there is no gain, revert.
4. Keep a log: hypothesis, change, Δ frame time, Δ memory, Δ SSIM.
5. Run the correctness check after every step. Speed gained at the cost of a broken picture does not count.
