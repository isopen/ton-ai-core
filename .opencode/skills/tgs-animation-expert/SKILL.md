---
name: tgs-animation-expert
description: Expert in TGS (Telegram animated stickers, gzip-compressed Lottie) and fast rendering. Use it to analyze the TGS format, develop the tgs plugin, and make it faster than tlottie (dkaraush/tlottie, Rust) — with a corpus, benchmarks, profiling, SIMD, WASM, and correctness checks.
license: MIT
compatibility: opencode
metadata:
  domain: tgs-lottie-rendering
  language: en
  baseline: dkaraush/tlottie
  verified: "2026-11-08"
---

# TGS animation expert

Read `COMPACT.md` first. Use the references for the exact stage you are working on.

## Load map

| Need | Read |
|---|---|
| Rule zero, naming, format facts, goal, corpus, reference frames, harness | `references/format-corpus.md` |
| Baseline profiling, renderer architecture | `references/architecture.md` |
| Untrusted-input limits, parity with tlottie | `references/security-parity.md` |
| Plugin interface, optimization loop | `references/interface-optimization.md` |
| Completion criteria, anti-patterns, result format | `references/report.md` |
| Original unsplit file | `references/full.md` |

## Core rules

- "Faster" is never promised, only measured. No speedup claim without a corpus, pinned hardware, release builds, repetitions, and a shared harness.
- Do not invent format fields, C API names, or bit numbers. Verify against the spec, `include/tlottie.h`, and the actual corpus.
- Winning everywhere is unrealistic. Report where the renderer wins and where it loses.
- TGS is gzip-compressed Lottie. Telegram guidance: 512×512 canvas, at most 3 seconds, 60 fps, at most 64 KB, with restrictions on expressions, masks, images, texts, solids, 3D, merge paths, stars, gradient strokes, repeaters, time stretching/remapping, and auto-oriented layers.
- The restrictions are author guidance, not a guarantee. Run a feature census over the real corpus and implement what covers at least 99%. Record skipped features.
- Before writing the renderer: collect a legal corpus, count features, pin a reference renderer, and build a shared harness with p50/p95/p99 frame time, cold load, throughput, memory, binary size, and multiple sizes.
- Architecture: fast inflate with a hard decompressed-size limit; streaming JSON tokenizer; compact SoA scene; prepared keyframes/easing; evaluate only animated properties; adaptive Bézier flattening; culling; coverage rasterizer; premultiplied alpha; SIMD dispatch; arena allocation; alpha-only path.
- Enable AVX512 only after measurement. Do not trade correctness for speed.
- Treat TGS as untrusted input: limit decompressed size, compression ratio, JSON depth, layers/shapes/points/frames, bitmap sizes, precomp depth/cycles, NaN/Inf, and per-frame time. Panics must not cross FFI. Fuzz and use sanitizers.
- Preserve `fitz`, color replacement by layer-name prefix, alpha-only rendering, and output pixel format.
- Optimization loop: hypothesis → measure harness noise → one change → before/after frame time, memory, and SSIM → keep or revert.
- The report must include platform × size tables, cold load, memory, binary size, correctness thresholds, honest wins/losses, and what was not verified.
