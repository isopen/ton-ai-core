# telegram-ui-ux-design-system — compact

Use for any Telegram client UI: chat, messages, media, polls, overlays, navigation, controls, themes, responsive, accessibility.

## Source of truth

Existing project implementation → existing tokens → existing Telegram components → official Telegram clients → Telegram patterns → general UX → personal preference.

Do not invent Telegram UI when a Telegram pattern exists. Do not create a parallel design system.

## Visual language

Fast, compact, soft, content-first, functional, unobtrusive. Avoid excessive gradients, glassmorphism, huge shadows, giant cards, neon, over-animation, and dashboard aesthetics.

Content first: message → sender/context → interaction → metadata → decoration.

## Chat and messages

- Chat layout: header, scrollable content, attachment/reply/editing area, input.
- Message bubbles: compact padding, natural width, max width, wrapping, timestamp, status, media, reply.
- Do not make every bubble full width. Check short, long, long word, URL, emoji-only, multiline, media, poll, reply, forward.
- Metadata is secondary to message text.
- Avatars have stable size, radius, placeholder, and no layout shift.
- Header is compact: back, avatar, title, status, actions.
- Sidebar/chat list is dense, calm, and fast to scan. Do not turn rows into large cards.
- Search gives instant feedback, loading, empty, results, keyboard navigation, and clear action.

## Controls

- Buttons: simple, compact, primary Telegram blue, neutral secondary, semantic danger.
- Radio: one option; selected outer circle + inner dot.
- Checkbox: multiple options; blue fill + white check.
- Switch: binary state.
- List row: title, optional description, optional value, chevron; whole row clickable.
- Do not mix radio, checkbox, and switch semantics.

## Polls and media

Poll: icon, question, optional media, options, results, metadata.

Single-choice: `○ Option`, immediate selection, no Done.

Multiple-choice: `☑ Option`, `Done (n)`.

Results: option, percentage, progress bar. Progress animation short and unobtrusive.

Poll media: image/video/animation/GIF/sticker/preview. Order: question → media → answers. Media must not break width, jump, overlap, or scroll horizontally.

Media: progressive load, placeholder, aspect ratio, dark theme, fullscreen/open. Video UI minimal: play, duration, progress, mute only when needed.

Sending media: attach menu, drag-and-drop, and paste all land in one preview strip (thumbnails, remove, caption, mute/spoiler/compressed toggles where supported).

Send is optimistic: local preview bubble with upload progress, tap progress to cancel, failed bubble retries in place, server media swaps in without layout jump. Up to 10 photos/videos form one album, order preserved. Full pattern: `references/media.md` §26–33.

## Stories

Rail: avatar, gradient ring when unseen, grey when seen, LIVE badge, "My story" tile first.

Viewer: fullscreen dark layer, segment progress on top, compact header, reply plus quick reactions at the bottom.

Timing: photo about 5s per segment; buffering pauses the segment clock; last item closes instead of looping.

Gestures: tap edges to navigate, hold to pause, swipe down to close, swipe up to reply; keyboard equivalents required (`Esc`, arrows, `Space`).

Media: placeholder until first frame, saved mute preference, HEVC/unsupported fallback over a black frame, error with retry next to the cause.

Seen state updates rail and viewer together; expired items are skipped silently. Full pattern: `references/stories.md`.

## Overlays and navigation

- Context menu: compact, fast, anchored, danger actions separated.
- Bottom sheet: quick, gesture dismissal, safe area, no system navigation overlap.
- Dialog: only for important actions; title, description, cancel, confirm.
- Settings: simple list rows, not a dashboard.
- Navigation preserves context, minimizes transitions, supports back, and does not break scroll.

## States and interaction

Check empty, loading, error, dark theme, colors, radius, shadows, hover, active, focus, touch, mobile, desktop, tablet, animation, reduced motion, scroll, virtualization.

- Hover is light: background, opacity, subtle elevation. No scale/glow.
- Active is more noticeable than hover but not a large animation.
- Focus must be visible and consistent.
- Touch targets must be large enough even when the icon is small.
- Do not block the whole UI for a component-level load.
- Show errors next to the cause, with retry when useful.

## Content and quality

Cover emoji, stickers, message actions, selection mode, reply, forward, reactions, unread, typing, badges, accessibility, performance, optimistic UI, real-time updates, and state consistency.

Use semantic controls, accessible names, keyboard navigation, focus return after modal close, and reduced motion.

Component APIs should be reusable: `RadioButton`, `Checkbox`, `Poll`, `PollOption`, `PollResult`, `MediaPreview`, `MessageBubble`, `ContextMenu`, `BottomSheet`, `Dialog`, `SettingsRow`, `StoriesRail`, `StoryViewer`.

## Final check

Telegram pattern used; existing component reused; tokens reused; light/dark; hover/active/focus/disabled/loading/error; mobile/desktop; keyboard/touch; accessibility; long text; empty state; network state; animation; reduced motion; performance.

Load `SKILL.md` only for exact patterns, polls, media, stories, overlays, or the full checklist.
