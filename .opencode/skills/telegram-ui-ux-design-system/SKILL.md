---
name: telegram-ui-ux-design-system
description: Telegram UI/UX Design System — strict Telegram-client patterns for chats, messages, stories, polls, media, selection controls, menus, sheets, dialogs, navigation, dark theme, animations, responsive. Use for any Telegram client UI task, including stories rail/viewer work in gram-browser.
---

# Telegram UI/UX Design System

Read `COMPACT.md` first. Use the references below only for the exact pattern you need.

## Load map

| Need | Read |
|---|---|
| Role, source of truth, visual language, content first | `references/principles.md` |
| Chat layout, messages, bubbles, metadata, avatars, header, navigation, sidebar, chat list, search | `references/chat.md` |
| Buttons, radio, checkbox, context menu, bottom sheet, dialog, settings, list rows, switch, selection list | `references/controls.md` |
| Polls, single/multiple choice, results, poll media | `references/polls.md` |
| Images, loading, video, sending photos/videos (attach, picker, preview, progress, albums) | `references/media.md` |
| Stories rail, story viewer, segments, gestures, story media/reply | `references/stories.md` |
| Empty/loading/error, dark theme, colors, radius, shadows, hover, active, focus, touch, mobile, desktop, tablet, animation, scroll, virtualization | `references/interaction.md` |
| Emoji, stickers, actions, selection, reply, forward, reactions, unread, typing, badges, accessibility, performance, optimistic UI, realtime, consistency, component API, optical alignment, text, RTL, confirmation, feedback, microcopy | `references/content.md` |
| Final design checklist and final rule | `references/checklists.md` |
| Original unsplit file | `references/full.md` |

## Core rules

- Telegram is the source of truth. If a Telegram pattern exists, use it. Do not invent a parallel component or design system.
- Source priority: existing project implementation → existing tokens → existing Telegram components → official clients → Telegram patterns → general UX → personal preference.
- Do not create `Button2`, `NewButton`, or a second component library. Search `plugins/gram-ui/src/components` and `plugins/gram-ui/src/primitives` first.
- Content first: message → sender/context → interaction → metadata → decoration.
- Visual language: fast, compact, soft, content-first, functional, unobtrusive. No excessive gradients, glassmorphism, huge shadows, giant cards, neon, or over-animation.
- Check light and dark themes as separate designs. Use semantic tokens, not hardcoded colors.
- Cover the applicable states: default, hover, active, focus, selected, disabled, loading, error, pressed, checked, unchecked, indeterminate.
- Use the spacing scale 4/8/12/16/20/24/32/40/48 and a clear typography hierarchy.
- Use `min-height` for content-driven blocks. Prevent clipping, overlap, horizontal overflow, and layout shift.
- Radio means one option and applies immediately. Checkbox means multiple options and needs `Done (n)`. Switch means a binary setting.
- Poll media is part of the question. Order: question → media → answers. Do not let media break width or jump.
- Media keeps aspect ratio, shows a placeholder, loads progressively, and supports the existing media pipeline. Do not add a second renderer.
- Sending media in chat follows Telegram: attach → picker/preview with caption → optimistic bubble with progress, tap to cancel, retry on failure; up to 10 items form an album. Use `references/media.md` §26–33.
- Stories are a fullscreen segmented viewer (rail rings, segment progress, tap/hold/swipe gestures, bottom reply), not a chat message or gallery. Use `references/stories.md` for any stories work.
- Context menus are compact and anchored; bottom sheets are mobile-first and respect safe areas; dialogs only for important actions; settings use list rows, not dashboards.
- Hover is subtle. Active is stronger than hover but not a large animation. Focus must be visible. Touch targets must be large enough.
- Use semantic elements, keyboard focus, accessible names, and reduced-motion support.
- Preserve scroll anchors, row measurements, and lifecycle cleanup in virtualized lists.
- Do not block the whole UI for a component-level load. Show errors next to their cause with retry when useful.
- Final check: Telegram pattern, existing component, tokens, light/dark, all states, mobile/desktop, keyboard/touch, accessibility, long text, empty/loading/error, animation, reduced motion, performance.
