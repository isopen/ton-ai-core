# Telegram UI/UX — chat

# 5. CHAT LAYOUT

The main client structure:

```text
┌──────────────────────────────────────┐
│ Header                               │
├──────────────────────────────────────┤
│                                      │
│ Chat content                         │
│                                      │
│ Message                              │
│                                      │
│        Message                       │
│                                      │
│ Message                              │
│                                      │
├──────────────────────────────────────┤
│ Attachment / reply / editing area   │
├──────────────────────────────────────┤
│ Message input                        │
└──────────────────────────────────────┘
```

Chat content must be:

* scrollable;
* virtualized when necessary;
* responsive;
* stable during media loading;
* resilient to dynamic message heights.

---

# 6. MESSAGE BUBBLES

A message bubble must not be a huge card.

Follow:

* compact padding;
* natural width;
* maximum width limit;
* correct wrapping;
* timestamp;
* status indicators;
* media layout;
* reply layout.

Do not use the same width for all messages.

A message should take up only as much space as its content needs.

---

# 7. MESSAGE WIDTH

On desktop, messages must not occupy the full width of the chat area without reason.

Use a reasonable width limit.

On mobile:

> message width must adapt to the available space.

Check:

```text
short message
long message
long word
URL
emoji-only message
multiple lines
media
poll
reply
forward
```

---

# 8. MESSAGE METADATA

Metadata must be visually secondary.

Examples:

```text
12:42
✓
✓✓
edited
views
replies
```

Do not make metadata visually stronger than the message text.

The timestamp must be easy to read but not distracting.

---

# 9. AVATARS

An avatar must:

* have a stable size;
* have a correct radius;
* load correctly;
* have a placeholder;
* not jump after the image loads.

Do not allow layout shift.

---

# 10. CHAT HEADER

The header must be compact.

Typical structure:

```text
[Back] [Avatar] [Title]
                 [Status]

                         [Actions]
```

Do not turn the chat header into a huge hero section.

---

# 11. NAVIGATION

Telegram uses simple and fast navigation.

Navigation must:

* preserve context;
* minimize unnecessary transitions;
* be predictable;
* support back navigation;
* not break scroll position.

Do not create complex SPA navigation where Telegram uses a simple transition.

---

# 12. SIDEBAR

Desktop Telegram:

```text
┌───────────────┬───────────────────────┐
│ Chat list     │ Active chat           │
│               │                       │
│ Search        │                       │
│               │                       │
│ Chat          │                       │
│ Chat          │                       │
│ Chat          │                       │
│               │                       │
└───────────────┴───────────────────────┘
```

The chat list must be:

* dense;
* easy to scan;
* fast to scroll;
* visually calm.

Do not turn the chat list into cards with huge gaps.

---

# 13. CHAT LIST ITEM

Structure:

```text
[Avatar] [Title]
         [Last message]
         [metadata]
```

If needed:

```text
[unread badge]
[pinned]
[muted]
[verified]
[typing]
```

States:

```text
default
hover
active
selected
unread
muted
pinned
```

---

# 14. SEARCH

Search must feel like a built-in part of Telegram.

Do not make search a separate SaaS panel.

Support:

* instant feedback;
* loading;
* empty state;
* result state;
* keyboard navigation;
* clear action.

---
