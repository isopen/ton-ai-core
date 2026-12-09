# Telegram UI/UX — content

# 54. EMOJI

Emoji must render quickly.

With a large number of emoji:

* use virtualization;
* lazy loading;
* caching;
* sprite/optimized assets;
* the existing rendering infrastructure of the project.

Do not load thousands of images at once.

---

# 55. STICKERS

Sticker UI must support:

* preview;
* loading;
* animation;
* caching;
* selection;
* recent stickers.

Animated stickers must play efficiently.

Do not create a separate rendering engine if the project already has a suitable one.

---

# 56. CHAT ACTIONS

For message actions, follow Telegram patterns:

```text
Reply
Forward
Copy
Edit
Delete
Select
Save
React
```

The set of actions depends on the message type.

Do not show the user actions that cannot be performed.

---

# 57. MESSAGE SELECTION

Selection mode must look visually different from the normal mode.

For example:

```text
[✓] Message
[ ] Message
[✓] Message
```

The header must switch to selection state.

Show:

```text
Selected: 2
```

and the available actions.

---

# 58. REPLY

The reply preview must be compact.

Structure:

```text
┌─────────────────────────────┐
│ Replying to User            │
│ Original message preview    │
└─────────────────────────────┘
```

Do not let the reply preview take up half the screen.

---

# 59. FORWARD

A forwarded message must have a clear visual hierarchy.

The user must immediately understand:

> this is forwarded content.

Do not mix forwarded metadata with the original sender information.

---

# 60. REACTIONS

Reaction UI must be:

* compact;
* fast;
* touch-friendly;
* visually secondary.

Do not turn reactions into huge emoji buttons.

---

# 61. UNREAD

The unread state must be noticeable but not loud.

Use:

* badge;
* typography;
* subtle background;
* unread divider;

depending on the context.

---

# 62. TYPING

The typing indicator must be lightweight.

Do not create a large animation.

Use a short micro-animation.

---

# 63. NOTIFICATIONS / BADGES

Badges:

* compact;
* readable;
* do not overlap the avatar;
* scale correctly.

For large numbers:

```text
99+
```

if it matches the current UI pattern.

---

# 64. ACCESSIBILITY

Telegram UI must be accessible.

Support:

* keyboard navigation;
* focus;
* aria labels;
* semantic controls;
* screen readers;
* reduced motion;
* sufficient contrast.

Do not build interactive elements solely with:

```html
<div onclick="">
```

if a suitable semantic element exists.

---

# 65. PERFORMANCE

Telegram is a real-time application.

The UI must be designed for:

* thousands of messages;
* large chat lists;
* large numbers of emoji;
* large amounts of media;
* fast updates;
* frequent state changes.

Do not cause unnecessary re-renders.

Do not recreate heavy components unnecessarily.

---

# 66. OPTIMISTIC UI

If an action should feel instant:

```text
User action
↓
Immediate visual response
↓
Network operation
↓
Server confirmation
```

Do not make the user wait for a network response for an obvious local state if the protocol architecture allows optimistic behavior.

---

# 67. REAL-TIME UPDATES

Telegram UI must correctly handle:

* new message;
* edited message;
* deleted message;
* reaction update;
* read state;
* typing;
* online status;
* media availability;
* poll updates.

The UI must not require a full page reload.

---

# 68. STATE CONSISTENCY

One object must not have different visual states in different places without reason.

For example:

```text
selected poll option
```

must be equally clear in:

* the poll;
* the result;
* the summary;
* the confirmation state.

---

# 69. COMPONENT API

Components must be reusable.

For example:

```text
<RadioButton />
<Checkbox />
<Poll />
<PollOption />
<PollResult />
<MediaPreview />
<MessageBubble />
<ContextMenu />
<BottomSheet />
<Dialog />
<SettingsRow />
```

Do not copy markup for each specific screen.

---

# 70. POLL API EXAMPLE

Conceptually:

```text
Poll
{
    question,
    media,
    type: single | multiple,
    options,
    selectedOptions,
    results,
    totalVotes,
    isAnonymous
}
```

Single:

```text
type = single
```

Multiple:

```text
type = multiple
```

UI behavior must depend on the poll type.

---

# 71. COMPONENT STATES

Each component must explicitly account for:

```text
default
hover
active
focus
disabled
loading
selected
error
success
```

Not all states necessarily exist visually for every component.

But you must check:

> which states are actually possible for this component?

---

# 72. DESIGN CONSISTENCY

If two components perform a similar function:

> they must look and behave consistently.

For example:

```text
RadioButton
Checkbox
Switch
Button
ListRow
```

must not look as if they belong to different apps.

---

# 73. OPTICAL ALIGNMENT

Do not rely only on mathematical centering.

Check:

* icons;
* text baseline;
* radio dot;
* checkbox checkmark;
* avatar;
* badges.

If a mathematically centered element looks visually misaligned:

> use optical correction.

---

# 74. TEXT

Do not allow:

* unexpected line breaks;
* clipping;
* overlapping;
* loss of important parts of the text.

Check:

```text
short
medium
long
very long
multiline
RTL
emoji
mixed text
```

---

# 75. RTL

If the client architecture supports RTL:

> the UI must mirror correctly.

Especially:

* arrows;
* navigation;
* message alignment;
* swipe gestures;
* icons;
* padding;
* list hierarchy.

---

# 76. ERROR PREVENTION

Good Telegram UI must prevent errors.

For example:

If an action is dangerous:

```text
Delete
```

use confirmation where it is really necessary.

If an action is reversible:

> do not create an unnecessary confirmation dialog.

---

# 77. CONFIRMATION RULE

Do not ask the user:

> "Are you sure?"

for every action.

Confirmation is needed for:

* destructive actions;
* irreversible actions;
* expensive actions;

if Telegram UX requires it.

---

# 78. FEEDBACK

Every action must have feedback:

```text
click
selection
loading
success
error
```

But feedback must not be excessive.

---

# 79. MICROCOPY

Interface text must be:

* short;
* clear;
* natural;
* without officialese.

Bad:

```text
Perform confirmation of the selected action
```

Good:

```text
Done
```

---
