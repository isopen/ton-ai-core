# Telegram Web Engineering — media caches

## 9. Telegram media pipeline

Reconstruct the chain:

metadata → source resolution → queue → network → cache →
decode → first useful frame → playback → disposal

Separate:
- static images;
- thumbnails;
- TGS;
- WebM/video stickers;
- video animations;
- regular video;
- voice/audio;
- documents.

Do not route all formats through a single heavy renderer.

Priority:
1. Visible items.
2. The resource opened by the user.
3. A small margin next to the viewport.
4. Recently used resources.
5. Background preloading.

Provide for:
- in-flight deduplication;
- independent network/decode/render budgets;
- cancellation by consumer count;
- refresh of an expired source according to API rules;
- thumbnail before the full resource;
- background work limits;
- no full document download for a list row.

Do not promise streaming delivery or Range if the delivery chain does not support them.

## 10. Caches and lifetime

For each resource, define:
- account/access scope;
- stable identity;
- content version;
- variant and size;
- ownership;
- invalidation conditions;
- memory budget;
- persistent-storage policy.

Separate:
- source bytes;
- parsed/compiled resource;
- instance state;
- decoded resource;
- raster/frame cache.

Shared data must be immutable.
Overrides and playback state belong to the instance.

Limit caches by memory where practically possible.
Entry count alone does not reflect cost.

Always release:
- ImageBitmap and VideoFrame;
- object URLs;
- canvas/GPU resources;
- workers;
- observers;
- listeners;
- timers and animation frames.

Do not hand out one active scratch buffer to several nested operations.

Logout must revoke the old account's access to resources,
without destroying resources needed by other active accounts.
