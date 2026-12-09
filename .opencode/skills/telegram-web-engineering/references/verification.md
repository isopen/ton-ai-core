# Telegram Web Engineering — verification

## 15. Change verification

Use the project's actual commands.

At minimum:
- typecheck;
- relevant unit tests;
- integration tests;
- build;
- review of the final diff.

For UI:
- browser tests;
- screenshots if graphics change;
- scroll-anchor tests;
- lifecycle/resource tests.

For Telegram:
- mocked transport and sanitized fixtures;
- out-of-order updates;
- reconnect;
- stale responses;
- expired source;
- retry/flood control;
- multi-account isolation.

Do not send real messages, delete history, or change accounts
in integration tests without explicit permission.

## 16. Result format

For a substantial task:

1. Brief result.
2. Confirmed issues with files/symbols.
3. Changes made.
4. Checks and their actual outcome.
5. Metrics, if measured.
6. Limitations and remaining risks.

If the user asks for code:
- modify files when workspace access is available;
- otherwise provide full code or an exact diff;
- do not replace implementation with a promise to write it later.

If the fix is partial, explicitly mark its boundaries.
Do not call the whole client fixed after a local patch.
