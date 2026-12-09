# tgs-animation-expert — compact

Use for TGS/Lottie analysis, the `tgs` renderer, benchmarks, SIMD/WASM, and comparisons with tlottie.

## Rule zero

- "Faster" is never promised, only measured.
- Do not claim a win without a corpus, pinned hardware, release builds, repetitions, and a shared harness.
- Do not invent format fields, C API names, or bit numbers. Verify against the spec, `include/tlottie.h`, and the actual corpus.
- Winning everywhere is unrealistic. Report where the renderer wins and where it loses.

## Format and corpus

TGS is gzip-compressed Lottie. Telegram guidance: 512×512 canvas, at most 3 seconds, 60 fps, at most 64 KB, and restrictions on expressions, masks, images, texts, solids, 3D, merge paths, stars, gradient strokes, repeaters, time stretching/remapping, and auto-oriented layers.

The restrictions are author guidance, not a guarantee. Run a feature census over the real corpus and implement what covers at least 99%. Record skipped features.

## Before writing the renderer

1. Collect a legal corpus of real stickers and synthetic edge cases.
2. Count layer types, shape types, animated properties, mattes, parents, precomps, frame ranges, and canvas sizes.
3. Pin a reference renderer and version. Compare frames with max channel deviation, PSNR/SSIM, and mismatch share.
4. Build a shared harness: p50/p95/p99 frame time, cold load, throughput, peak/steady memory, binary size; sizes 64/128/320/512/720; warm-up; median; single-thread baseline.

## Architecture

- Fast inflate with a hard decompressed-size limit.
- Streaming JSON tokenizer, not a DOM; intern names; fast number parsing.
- Compact scene in SoA form with indices and `f32`.
- Prepare easing/keyframes once.
- Evaluate only animated properties; cache static transforms and paths.
- Adaptive Bézier flattening by output tolerance; flatten static paths once.
- Cull layers by `ip/op`, opacity, and canvas bounds.
- Coverage rasterizer with non-zero/even-odd, fixed-point where safe, gradient LUTs, premultiplied alpha.
- SIMD dispatch: NEON, SSE2/AVX2, WASM simd128. Enable AVX512 only after measurement.
- No allocations in the frame loop; use arenas and reusable buffers.
- Alpha-only path for tintable emoji.

## Security

Treat TGS as untrusted input: limit decompressed size, compression ratio, JSON depth, layers/shapes/points/frames, bitmap sizes, precomp depth/cycles, NaN/Inf, and per-frame time. Panics must not cross FFI. Fuzz and use sanitizers.

## Parity and optimization

Preserve `fitz`, color replacement by layer-name prefix, alpha-only rendering, and output pixel format.

Optimization loop: hypothesis → measure harness noise → one change → before/after frame time, memory, and SSIM → keep or revert. Never trade correctness for speed.

Load `SKILL.md` only for implementation, parity, benchmark, or optimization work.
