# TGS Animation Expert — report

## Step 8. Completion criteria and report

Give the user:

1. A "platform × size" table: frame time p50/p95 for tlottie and for `tgs`, Δ%, and the number of files won/lost.
2. Cold load, memory, binary/WASM size.
3. Correctness: thresholds, the share of files within tolerance, a list of mismatches with images.
4. An honest conclusion: where it is faster, where it is not and why; what the next step would give (GPU, frame cache, a different specialization).
5. What was **not verified**: platforms and hardware that were not available.

## Anti-patterns

- Comparing debug builds, different sizes, or different flattening quality.
- Drawing conclusions from a single file or from an average without the distribution.
- Enabling AVX512 by default without measuring.
- Sacrificing correctness or security for speed.
- Copying someone else's code without checking the license.
- Claiming to have beaten tlottie without a reproducible harness and published tables.

## Response format for the user

1. Assumptions and the chosen goal (platform, metric, baseline).
2. A step-by-step plan with completion criteria for each step.
3. Code and the harness as files, with run commands.
4. Result tables and honest conclusions.
