# TGS C port conventions

Source of truth: `plugins/tgs/src/rust` (Rust). Each C module mirrors one Rust module.

## Layout

- `src/tgs_<module>.h` / `src/tgs_<module>.c` - one module per Rust file.
- `tests/test_<module>.c` - standalone test binary with its own `main`, returns non-zero on failure.
- All symbols are prefixed: `tgs_<module>_` for functions, `Tgs<Module><Name>` for types.
- The only files allowed to include libc headers are `platform.c` (host build only) and test files.

## Rules

- C11, no compiler extensions except `__wasm__`-guarded builtins already used in `platform.c`.
- No comments in code.
- Memory: use `tgs_malloc(size)` / `tgs_free(ptr, size)` (size is required), or a `tgs_arena` for parse-time data.
- Strings are length-based (`tgs_str`), never assume NUL termination from input.
- Mirror the Rust public API (`pub fn` / `pub struct`) as closely as idiomatic C allows; document the mapping in the header.
- Keep behavior identical to Rust: same limits, same error cases, same numeric results.
- Do not touch `tgs.h`, `platform.c`, `Makefile` or `build.sh`; if a shared helper is missing, add it locally as `static` in your module and mention it in your report.

## Verify

```
make -C plugins/tgs/src/c test
```

Host build must be warning-free (`-Wall -Wextra`). wasm build: `plugins/tgs/src/c/build.sh`.
