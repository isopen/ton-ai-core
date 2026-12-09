# telegram-web-engineering — compact

Use for a full Telegram Web client: protocol, auth, sync, state, virtualization, media, caches, security, performance, and tests.

## Boundaries

Keep transport, Telegram domain, state, storage, media, UI, and platform concerns separate. A UI component must not implement RPC, retries, decoding, and persistence at once.

## Protocol and auth

- Verify the actual layer: MTProto, TDLib, custom backend, or adapter.
- Preserve identifier precision. Do not convert Telegram IDs to JavaScript Number.
- Do not log session keys, login codes, 2FA passwords, private message content, or signed URLs.
- Handle auth transitions, session recovery, account switching, logout cancellation, network errors, rate limits, and FLOOD_WAIT.
- Do not weaken security for debugging.

## Synchronization

Check initial state, reconnect, update order, deduplication, gaps, difference recovery, edits, deletes, read state, reactions, pinned messages, replies, threads, and permissions.

Optimistic send needs a stable local identity, pending/sent/failed states, server mapping, duplicate protection, controlled retry, and stable list position.

Pagination must handle duplicate pages, concurrent requests, stale responses after dialog switch, overlapping ranges, prepend/append, and messages that arrive between requests. Do not sort history by the client clock alone.

## State and subscriptions

Use normalized entities and narrow selectors. Avoid full-app re-renders, copying whole histories, unnecessary arrays/objects in selectors, global event buses without cleanup, and mixing server state with UI state.

Check subscribe stability, snapshot comparison, render/subscribe races, account switching, unmount cleanup, memo invalidation, and stale closures.

## Atom

Check component instance ownership, result VNode identity, fragment boundaries, empty anchors, portal placeholders, keyed reconciliation, unmount exactly once, refs, effects only after commit, failed render cleanup, context provider linkage, error boundaries, and Suspense resources.

For hooks, check call order, stable setters/dispatch, dependency comparison, stale reducers/handlers, and cleanup/effect order. Add DOM and lifecycle tests for reconciler changes.

## Virtualization

Preserve scroll position, stable keys, row measurements, and anchors. Track height changes after images, fonts, reactions, previews, and expanded text. Separate DOM reads and writes. Do not treat every length increase as prepend. Bound overscan and account for scroll velocity.

## Media

Trace metadata → source → queue → network → cache → decode → first frame → playback → disposal. Separate images, thumbnails, TGS, WebM stickers, video, voice, audio, and documents. Prioritize visible items, opened resources, a small margin, recent resources, then background preload. Deduplicate in-flight work, bound network/decode/render budgets, cancel by consumer count, and release ImageBitmap, VideoFrame, object URLs, canvas/GPU resources, workers, observers, listeners, timers, and frames.

## TGS

Measure decompression, JSON parse, model construction, geometry preparation, first frame, and per-frame cost separately. Cache before repeated decompression. Prepare once. Stop invisible animations. Do not cache every frame without a byte budget. Keep visual correctness checks.

## Security

Check message/name/preview/filename XSS, dangerous URL schemes, HTML/SVG, CSP, session storage, account isolation, migrations, decompression limits, deep trees, recursion, large canvases, and repeater expansion. Do not make private Telegram files public for a CDN.

## Performance and verification

Measure first dialog, chat open, first media/frame, p50/p95 render/decode, input latency, long tasks, dropped frames, cache hit/miss, bytes, active players, and heap after mount/unmount. Test cold/warm cache, low-end device, slow network, long history, repeated custom emoji, fast scroll, reconnect, account switch, and logout during loading.

Verify with typecheck, unit tests, integration tests, build, diff review, browser tests, screenshots for graphics, and scroll-anchor/lifecycle tests. Do not claim a speedup without measurements.

Load `SKILL.md` only for deep protocol, Atom, media-pipeline, or performance work.
