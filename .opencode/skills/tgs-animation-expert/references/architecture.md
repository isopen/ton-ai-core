# TGS Animation Expert — architecture

## Step 2. Profile the baseline

Break down frame time and load time: inflate, JSON parsing, scene construction, evaluation of animated properties, curve flattening, rasterization, blending, pixel format conversion, JS↔WASM copying, canvas upload. Tools: `perf`/`samply`/flamegraphs, Instruments, the Chrome profiler (for WASM). Find **where tlottie's time goes** and aim at that, not at what merely seems slow.

## Step 3. Architecture of a fast renderer

**3.1 Loading**
- A fast inflate (libdeflate or an equivalent; in the browser, `DecompressionStream`) with a hard limit on the decompressed size.
- A streaming JSON tokenizer without a DOM: parse only the needed fields, intern layer and key names; fast number parsing.
- Build a compact scene: struct-of-arrays (SoA), indices instead of pointers, `f32`, "static/animated" flags.
- Prepare keyframes in advance: solve easing curves once per keyframe (or use a lookup table), not on every frame.

**3.2 Frame preparation**
- Evaluate only animated properties; cache static transforms and paths.
- Adaptive Bézier flattening with a tolerance derived from the output size; flatten static paths once in local coordinates and afterwards only transform the vertices.
- Culling: layers outside `ip/op`, zero opacity, bounding boxes outside the canvas.
- Identical frames (hold keyframes): reuse the finished bitmap; compute the changed bounding box and redraw only that.

**3.3 Rasterizer**
- Coverage via a signed-area accumulation buffer or sparse strips/tiles; non-zero and even-odd rules.
- Fixed-point arithmetic where precision allows.
- Gradients: a 256-entry lookup table per gradient.
- Premultiplied alpha everywhere, with the format conversion done once at output; fast paths for opaque src-over and solid spans.
- SIMD with runtime dispatch: NEON, SSE2/AVX2, WASM simd128. Enable AVX512 only if measurement confirms a gain (frequency throttling is possible).
- No allocations in the frame loop: use an arena and reuse buffers.
- An alpha-only mode for tintable emoji as a separate, lighter path.

**3.4 Parallelism**
- At the sticker level (a grid of stickers) and the tile level (large sizes).
- On the web: a worker pool, `OffscreenCanvas`, zero-copy buffer transfer; `SharedArrayBuffer` only if the page is cross-origin isolated (COOP/COEP); do not send a `postMessage` for every frame.

**3.5 Size specialization**
A separate profile for 64–200 px: a coarser flattening tolerance, simplified stroke joins — but only if SSIM against the reference stays within the threshold.

**3.6 Frame cache** (a memory/CPU trade-off). One 512×512×4-byte frame is about 1 MiB, and 180 frames (3 s × 60) are about 180 MiB — too much; at 128 px it is about 64 KiB per frame and about 11 MiB for the whole animation. Cache with a byte budget and LRU eviction.

**3.7 GPU (optional).** WebGL/WebGPU wins when many stickers are on screen; always measure together with texture upload.
