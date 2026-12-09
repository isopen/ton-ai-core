---
name: telegram-web-engineering
description: Development, audit, and optimization of a full-featured Telegram Web client: Telegram API, authorization, message synchronization, Atom, gram-ui, virtualization, TGS, media, caches, security, and testing.
---

# Telegram Web Engineering

Read `COMPACT.md` first. Use the references for the exact subsystem you are changing.

## Load map

| Need | Read |
|---|---|
| Working rules, project survey, architectural boundaries | `references/architecture.md` |
| Telegram API, authorization, message synchronization | `references/protocol.md` |
| State, subscriptions, Atom, custom reconciler | `references/state-atom.md` |
| Chat virtualization and scroll anchoring | `references/virtualization.md` |
| Media pipeline, caches, resource lifetime | `references/media-caches.md` |
| TGS and animation integration | `references/tgs.md` |
| Web UX, accessibility, security, performance | `references/ux-security-performance.md` |
| Verification and result format | `references/verification.md` |
| Original unsplit file | `references/full.md` |

## Core rules

- Separate transport, Telegram domain, state, storage, media, UI, and platform. A UI component must not own RPC, retries, decoding, and persistence.
- Verify the actual protocol layer: MTProto, TDLib, custom backend, or adapter. Do not invent methods or response fields.
- Preserve Telegram identifier precision. Do not convert IDs to JavaScript Number.
- Do not log session keys, login codes, 2FA passwords, private message content, or signed URLs.
- Handle auth transitions, session recovery, account switching, logout cancellation, network errors, rate limits, and FLOOD_WAIT.
- Synchronization correctness comes before visual smoothness: initial state, reconnect, update order, dedupe, gaps, difference recovery, edits, deletes, read state, reactions, pins, replies, threads, and permissions.
- Optimistic send needs stable local identity, pending/sent/failed state, server mapping, duplicate protection, controlled retry, and stable list position.
- Pagination must handle duplicate pages, concurrent requests, stale responses after dialog switch, overlapping ranges, prepend/append, and messages arriving between requests.
- Use normalized entities and narrow selectors. Avoid full-app re-renders, whole-history copies, unnecessary arrays/objects in selectors, unowned event buses, and mixed server/UI state.
- Atom: check component instance ownership, result VNode identity, fragment boundaries, empty anchors, portals, keys, unmount exactly once, refs, commit-only effects, failed-render cleanup, context linkage, error boundaries, and Suspense. Check hook order, stable setters, dependencies, stale closures, and cleanup/effect order.
- Virtualization: preserve scroll position, stable keys, row measurements, and anchors. Track height changes after images, fonts, reactions, previews, and expanded text. Separate DOM reads and writes.
- Media: trace metadata → source → queue → network → cache → decode → first frame → playback → disposal. Prioritize visible items, opened resources, a small margin, recent resources, then background preload. Deduplicate and cancel by consumer count.
- Release ImageBitmap, VideoFrame, object URLs, canvas/GPU resources, workers, observers, listeners, timers, and animation frames.
- Security: check message/name/preview/filename XSS, dangerous URL schemes, HTML/SVG, CSP, session storage, account isolation, migrations, decompression limits, deep trees, large canvases, and repeater expansion.
- Performance: measure first dialog, chat open, first media/frame, p50/p95 render/decode, input latency, long tasks, dropped frames, cache hit/miss, bytes, active players, and heap after mount/unmount.
- Verify with typecheck, unit tests, integration tests, build, diff review, browser tests, screenshots for graphics, and scroll-anchor/lifecycle tests. Do not claim a speedup without measurements.
- Read the full reference only for the subsystem you are changing. Do not paste whole skills into the conversation.
