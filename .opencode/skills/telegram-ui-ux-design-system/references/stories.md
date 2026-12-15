# Telegram UI/UX — stories

# 26. STORIES

Stories are a segmented fullscreen viewer, not a stretched chat message and not a media gallery.

Source priority stays the same: existing project implementation (gram-browser / gram-ui) → existing tokens → existing Telegram components → official Telegram clients → this reference → general UX.

# 27. STORIES RAIL

The rail sits above the chat list and is cheap to scan.

* Avatar circle, stable size (56–64px), no layout shift.
* Unseen stories: gradient ring. Seen stories: neutral grey ring.
* Live story: LIVE badge on the ring, not a separate banner.
* "My story" tile: own avatar with a `+` affordance, first in the rail.
* Close-friends / suggested items keep the same geometry; only the ring and badge change.
* Name under the avatar truncates cleanly; long names, emoji, and mixed scripts never widen the tile.
* Horizontal scroll must not fight vertical page scroll; the rail never wraps to two rows.

# 28. STORY VIEWER CHROME

The viewer is a fullscreen dark layer above everything. Light theme does not apply inside it.

Top to bottom:

```text
progress segments
avatar · name · time · privacy/views        ⋯   ✕
media
reply input · quick reactions
```

* Segments sit at the very top with safe-area padding.
* Header is compact: back/close, avatar, name, time, actions (more, mute when the story has sound).
* Nothing decorative competes with the media. No extra title bars, no captions invented by the client.
* Close returns focus to the rail item that opened the viewer.

# 29. SEGMENTS AND TIMING

* One segment per story item. Photo: about 5 seconds. Video: segment length follows the clip; long videos arrive as several segments.
* The current segment fills left to right; completed segments stay filled; upcoming segments are dim.
* Auto-advance on completion. The last segment of the last item closes the viewer instead of looping.
* Buffering pauses the segment clock; it must not silently consume the segment while the media is not ready.
* Re-entering an item restarts its segment cleanly; seeking backwards replays from the item start.

# 30. GESTURES AND KEYS

* Tap right side: next segment/item. Tap left side: previous segment/item.
* Press and hold: pause (segment clock and playback pause together).
* Swipe down: close. Swipe up: focus the reply input.
* Keyboard: `→` next, `←` previous, `Space` pause/resume, `Esc` close. Every gesture has a keyboard equivalent.
* Touch targets stay large even when icons are small; edge taps remain usable with a thumb.

# 31. STORY MEDIA

* Media fills the viewer with `cover` only when the item itself is fullscreen; otherwise preserve aspect ratio and show the blurred/Theme background, never stretch.
* Show a placeholder/skeleton until the first frame; replace it without a layout jump.
* Video: start muted or unmuted per the saved viewer preference, not per item. Remember the choice.
* HEVC/unsupported codec: fall back to the alternate document or the existing HEVC path. Never render a permanent black frame or a broken-video icon.
* A failed item shows a small retry affordance next to the cause; skipping on tap still works, and the failure must not kill the whole viewer session.
* Do not block the viewer for a component-level load: segments before the broken one stay viewable.

# 32. REPLY AND REACTIONS

* Reply input is pinned at the bottom with safe-area padding; focusing it does not close the viewer.
* Sending a reply keeps the viewer open and pauses the segment clock while the input is focused.
* Quick reactions sit next to the input as a compact tray; a reaction does not navigate away.
* Replies and reactions carry the viewer language/scope of the chat they belong to, through the existing lang keys only. No hardcoded copy.

# 33. STATES

Cover all of these for rail and viewer:

```text
unseen · seen · live · close-friends · expired/hidden
loading · buffering · ready · paused · error with retry · empty rail
```

* Seen state updates everywhere at once (rail ring, header) without a reload.
* An expired or deleted item reached by auto-advance is skipped, not shown as an error.
* Empty rail collapses completely; no placeholder strip.

# 34. GRAM-BROWSER IMPLEMENTATION NOTES

* Search before creating: `plugins/gram-ui/src/components/stories-rail.tsx`, `story-viewer.tsx`, `hevc-story-media.tsx`, and `agents/gram-browser/src/app/gram-story-stream.ts` own the current implementation. Extend them; do not add `StoriesRail2` or a second viewer.
* Streamed story video goes through the existing media pipeline (gram-media host `streamUrl` → SW `/media/stream/`). Do not add a second renderer or a direct download-then-play path for stories.
* Unmount cleanup closes the stream token once; remount re-warms the same token. A close from an unmounted instance must not kill a token a remounted instance is already using.
* App state belongs to gram-db/initialState; diagnostics go through gram-debug; user text goes through gram-lang keys.
* Trace the full path before editing: stories update → state → rail → viewer open → segment tick → media stream → reply/reaction → seen marking → close/unmount cleanup.

# 35. STORIES FINAL CHECK

Rail geometry and rings; viewer on mobile and desktop widths; segment timing while buffering and while the reply input is focused; tap/hold/swipe gestures plus full keyboard path; seen/unseen/live rings; HEVC and unsupported-codec fallback; mute preference remembered; error with retry; empty rail; long names, emoji, mixed scripts, RTL; safe areas; reduced motion; focus return after close; no layout shift when media arrives.
