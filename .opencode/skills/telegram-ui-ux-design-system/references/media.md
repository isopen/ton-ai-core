# Telegram UI/UX — media

# 23. MEDIA

Media-first UX.

Images and videos must:

* load progressively;
* have a placeholder;
* preserve aspect ratio;
* not cause layout shift;
* work correctly in dark mode;
* support fullscreen/open action.

---

# 24. MEDIA LOADING

Never show an empty area without explanation.

Use:

```text
placeholder
skeleton
blurred preview
progress
```

depending on the media type.

After loading:

> the placeholder must be correctly replaced by content without a layout jump.

---

# 25. VIDEO

Video UI must be minimal.

Do not add huge control bars.

Show:

```text
play
duration
progress
mute
```

only when they are really needed.

---

# 26. SENDING MEDIA IN CHAT

Sending a photo or video follows the Telegram flow: attach → pick → preview with caption → optimistic bubble with upload progress → server media in place.

The send box must never silently swallow a file. Every picked file ends in exactly one of: sent, cancelled by the user, or failed with a visible retry.

# 27. ATTACH ENTRY

* The attach (paperclip) button opens a Telegram-style attach menu: Gallery, Camera, File, plus the actions the client already supports. No custom popup invented for this flow.
* Drag-and-drop files or photos onto the chat window shows a clear drop zone; dropping sends them into the preview step, not straight into the chat.
* Paste from the clipboard (`Ctrl+V`) with an image creates the same preview; pasting text keeps normal text behavior.
* Attach entry points are keyboard reachable and have accessible names through gram-lang keys.

# 28. PICK AND PREVIEW

* Gallery picker is a grid with a clear selected state and a selected count. Selection order is preserved.
* Up to 10 photos/videos form one album; a single item sends alone.
* Before sending, show a preview strip above the input: thumbnails with a remove affordance, a caption field, and the toggles the item supports (mute video, spoiler; for video also compressed/original when the pipeline offers both).
* Removing an item from the strip only removes it from this send; the file itself is untouched.
* Editing the picked media (crop, trim) exists only when the existing pipeline already supports it. Do not add a second editor for the send flow.

# 29. SENDING, PROGRESS, CANCEL, RETRY

* On send, an optimistic bubble appears immediately with the local preview (object URL) and a circular or bar upload progress over it.
* Tapping the progress cancels that upload. Cancel cleans the queue entry and the progress state; nothing is sent half-way.
* On completion the local preview is replaced by the server media through the existing media pipeline and document update path. The bubble must not resize, jump, or reload when the swap happens.
* On failure the bubble shows a failed state next to the media; tapping it retries the same item from the same preview. A failed send never posts an empty or placeholder-only message.
* Progress is per message; an album shows overall progress while finished items become visible in place.

# 30. ALBUMS

* Album layout is the Telegram grouped grid: no holes, no horizontal scroll, order preserved.
* The caption belongs to the album as a whole and renders under it.
* Mixed photo+video albums keep their mixed order; video items keep duration and mute state.
* Cancelling or failing one item must not duplicate or drop the others.

# 31. PHOTO AND VIDEO RULES

* Photo: progressive rendering by quality layers; the earliest preview is blurred/small but correctly sized, so the bubble never jumps.
* Video: the sent message carries thumbnail, duration, and frame size; playback supports streaming when the document supports it.
* Compressed video sends as the regular (compressed) document; original sends as a file. The choice is visible before sending, never after.
* Muted video sent from the picker stays muted in the chat.
* File-size and format limits come from the existing plugins/protocol capabilities. Do not hardcode limits in the UI; surface the plugin's error next to the failed bubble.

# 32. GRAM-BROWSER IMPLEMENTATION NOTES

* Use only the existing pipeline: attach/picker/preview UI in gram-ui, sending and progress through the telegram and gram-media plugins, app state in gram-db (`initialState` for sync startup reads, async setup in `bgSetup`). No localStorage/sessionStorage for send state, no second upload queue, no third-party picker or uploader.
* Wire the existing dead attach events instead of inventing new ones; a dead button that does nothing is a bug, not a placeholder.
* User-visible text goes through gram-lang keys; diagnostics through gram-debug; no comments in code.
* Trace the full path before editing: attach/drop/paste → picker selection → preview strip → optimistic bubble → upload progress → server media update → bubble swap → cancel/retry cleanup.
* Preserve scroll position and the input focus when the optimistic bubble swaps to server media.

# 33. SENDING MEDIA FINAL CHECK

Attach menu, drag-and-drop, and paste all reach the same preview; picker count and order; preview strip removal and caption; mute/spoiler/compressed toggles only where supported; optimistic bubble with progress; cancel mid-upload; failure with retry mid-upload; album of 10 mixed items; long caption; video without a generated thumbnail; unsupported format error next to the cause; mobile widths, safe areas at the preview strip, keyboard-only send, reduced motion on progress animation, and no layout jump when server media replaces the local preview.
