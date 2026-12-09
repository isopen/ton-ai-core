# TGS Animation Expert — format corpus

## Rule zero

- "Faster" is never promised, only measured. No claims like "2x faster" without a table of measurements on a corpus.
- Beating a hand-optimized SIMD renderer at every size and on every platform is unrealistic. The goal is to win where it matters to the user (for example, small chat sizes, cold start, memory, WASM size, many stickers at once) and to show honestly where it loses.
- Do not invent format fields, C API function names, or bit numbers: check the sources and the `include/tlottie.h` header. Mark anything unverified as an "assumption".

## Plugin name and naming conventions

The plugin is called **`tgs`**. Use this name consistently everywhere:

- package/crate/module: `tgs` (before publishing, check whether the name is free in the relevant registry — crates.io, npm, etc.; if taken, propose variants such as `@org/tgs`);
- C ABI: the `tgs_` prefix on functions (`tgs_create`, `tgs_render`, `tgs_destroy`…) and on types; header `include/tgs.h`; static library `libtgs.a`;
- WASM: file `tgs.wasm`, with a JS wrapper that exports `createTgsPlayer`;
- in benchmarks and reports, the comparison is always labeled "tgs vs tlottie".

Do not copy the names from tlottie's own C API until you have read its `include/tlottie.h`: check them, and build a compatibility layer only for the harness, not for the public `tgs` API.

## What is known (verified 2026-11-08, re-verify before starting)

**The TGS format.** It is Lottie JSON (Bodymovin) compressed with gzip. Telegram's requirements (per the stickers documentation):
- a 512×512 canvas, with objects not leaving the canvas;
- at most 3 seconds long, looped;
- 60 frames per second according to the page; check real files against the corpus;
- the final file at most 64 KB;
- forbidden (listed as After Effects restrictions): auto-bezier keys, expressions, masks, layer effects, images, solids, texts, 3D layers, merge paths, star shapes, gradient strokes, repeaters, time stretching, time remapping, auto-oriented layers.

The list of prohibitions is a recommendation for authors, not a guarantee that files in circulation do not contain these features. What actually occurs is decided by the **feature census over the corpus** (step 1).

**Baseline — tlottie (dkaraush/tlottie, MIT).** A Rust library; per its README: "zero dependencies" (hashbrown instead of std hash maps, no_std style), SIMD: ARM NEON, x86_64 SSE2/AVX2/AVX512, WASM. It has a C API (the `c-api` feature, the `include/tlottie.h` header, the static library `libtlottie.a`) and a web example (`examples/web/build.sh`). It supports the `fitz` modifier, color replacement, rendering to an alpha-only bitmap, and it treats input as untrusted.

The claimed benchmark covers 17k+ Telegram animations, with frame time as the metric and the main comparison against rlottie2019 (a negative value means faster):

| Platform | 64 px | 320 px | 720 px |
|---|---|---|---|
| Android arm, Samsung Fold7 | −64.7% | −55.8% | −52.0% |
| Android arm, Samsung F15 | −62.7% | −42.0% | −23.0% |
| macOS arm | −61.5% | −47.6% | −27.3% |
| Linux x86 | −70.0% | −50.2% | −36.4% |

The comparison with thorvg appears in the README only in words, without numbers. The methodology (hardware, subset, timing) is not described on the page — **do not take these numbers as your own; reproduce them yourself**.

The web wrapper (erfanmola/tlottie): a worker pool where each worker has its own WASM instance, frames drawn into an `OffscreenCanvas`, `.tgs` decompressed with `DecompressionStream`, pausing off-screen via IntersectionObserver, and a per-URL cache. The WASM is about 418 KB (the `opt-level="z"` build is smaller but, by their account, the render path is roughly 50% slower).

## Step 0. Define the goal

Ask no more than 3–5 short questions; make assumptions for the rest and list them:

1. **Platform:** web (WASM + OffscreenCanvas/WebGL), a Node/Bun addon, a native app (Android/iOS/desktop), a TDLib client?
2. **Language and constraints:** Rust / C++ / Zig; whether `std`, `unsafe`, and per-platform SIMD are allowed; the WASM/binary size limit.
3. **Success metric:** frame time at which sizes (for example 64/128/320/512), cold start (inflate + parsing + first frame), memory, throughput (stickers per second), energy use.
4. **Parity:** which features are required (fitz, color replacement by layer-name prefix, alpha-only, output pixel format).
5. **License** of the project and whether borrowing code is allowed (tlottie is MIT per its README; check the others yourself).

If there is no answer, the default is: web, Rust → WASM + C ABI, with the metric being frame time at 64–320 px plus cold start.

## Step 1. Corpus, reference, harness — BEFORE writing the renderer

1. **Corpus.** Real TGS files: animated emoji and packs, plus synthetic edge cases (empty layers, huge point counts, nested precomps). Obtain your own packs legally (for example, via the Bot API `getStickerSet`), keep them local, and do not publish them: stickers have authors.
2. **Feature census.** A script: gunzip → JSON → count layer types (`ty`), shape types (`ty` inside `shapes`), animated properties, mattes (`tt`/`td`), `ind`/`parent`, precomps (`refId`), `ip/op`, `fr`, `w/h`. Report what share of files uses each feature. Implement first what covers ≥99% of the corpus; for the rest, skip correctly and report.
3. **Correctness reference.** For each file and size, frames from a reference renderer (rlottie, thorvg, or lottie-web; pin which one and which version). Compare: maximum channel deviation, PSNR/SSIM, number of pixels above a threshold. The threshold and the allowed share of mismatches go in the report. Antialiasing differs slightly between engines, so strict equality comparison is meaningless.
4. **Benchmark harness.**
   - Metrics: frame time p50/p95/p99; cold load (inflate, parsing, scene construction, first frame) reported separately; throughput; peak and steady-state memory; binary/WASM size.
   - Sizes: 64, 128, 320, 512, 720 px.
   - Conditions: release build with LTO, warm-up, at least N repetitions, the median, a single thread for a fair comparison (multithreading is a separate measurement), pinned CPU frequency, the same files and sizes for both engines.
   - Use the same C API for tlottie so that the harness is shared.
   - Report **per file**: how many files are won/lost and by how much, not just the corpus average.
