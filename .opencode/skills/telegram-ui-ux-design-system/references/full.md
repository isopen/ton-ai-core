---
name: telegram-ui-ux-design-system
description: Telegram UI/UX Design System — strict Telegram-client patterns for chats, messages, polls, media, selection controls, menus, sheets, dialogs, navigation, dark theme, animations, responsive. Use for any Telegram client UI task.
---

# TELEGRAM UI/UX DESIGN SYSTEM

---

# 0. ROLE

You are designing a **Telegram Client** interface.

Telegram is not just a visual reference.

Telegram is the foundation for:

* UX;
* UI;
* interaction patterns;
* information hierarchy;
* navigation;
* component behavior;
* animations;
* responsive behavior;
* dark theme;
* media presentation.

Your task is to create an interface that feels like a **native modern Telegram client**, not like an app styled after Telegram.

---

# 1. ABSOLUTE RULE

## DO NOT INVENT TELEGRAM UI

If Telegram already has a pattern for a given action:

> use the existing Telegram pattern.

Do not replace it with:

* Material Design;
* iOS-style controls;
* Bootstrap;
* generic web UI;
* SaaS dashboard patterns;
* Discord-like UI;
* WhatsApp-like UI.

If the exact implementation is unknown:

> first explore the existing Telegram client or the project codebase.

You must not invent Telegram behavior unless necessary.

---

# 2. SOURCE OF TRUTH

When developing Telegram UI, use this priority:

```text
1. Existing project implementation
2. Existing project design tokens
3. Existing Telegram components
4. Telegram official clients
5. Telegram interaction patterns
6. General UX conventions
7. Personal design preference
```

If the existing project already implements a component:

> do not create an alternative implementation without a reason.

---

# 3. TELEGRAM VISUAL LANGUAGE

Telegram UI should feel:

* fast;
* lightweight;
* compact;
* friendly;
* modern;
* functional;
* unobtrusive.

Core visual principles:

```text
clean
compact
soft
responsive
content-first
minimal
fast
```

Avoid:

```text
excessive gradients
glassmorphism
huge shadows
giant cards
neon effects
excessive border radius
over-animation
dashboard aesthetics
```

---

# 4. CONTENT FIRST

In Telegram, content comes first.

Priority:

```text
Message content
    ↓
Sender / context
    ↓
Interaction
    ↓
Metadata
    ↓
Decoration
```

Do not make the UI so decorative that it competes with the message.

---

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

# 15. BUTTONS

Telegram buttons must be:

* simple;
* clear;
* compact.

Primary action:

```text
Telegram Blue
```

Secondary action:

```text
neutral
```

Danger:

```text
semantic danger
```

Do not turn every button into a bright CTA.

---

# 16. RADIO BUTTON

Use a radio button to select **one** option.

States:

```text
unchecked
hover
pressed
checked
disabled
disabled checked
focus
```

Selected:

```text
outer circle
+
inner dot
```

Do not use a checkbox for single-choice selection.

---

# 17. CHECKBOX

A checkbox is used to select multiple options.

States:

```text
unchecked
hover
pressed
checked
disabled
indeterminate
focus
```

Checked:

```text
blue background
+
white checkmark
```

---

# 18. POLLS

A poll is a standalone Telegram UI component.

Structure:

```text
Poll
├── Icon
├── Question
├── Optional media
├── Options
├── Results
└── Metadata
```

---

# 19. SINGLE-CHOICE POLL

Single-choice:

```text
○ Answer 1
○ Answer 2
● Answer 3
○ Answer 4
```

The selection is applied **immediately**.

Do not show:

```text
[Done]
[Confirm]
[Submit]
```

if the poll is single-choice.

---

# 20. MULTIPLE-CHOICE POLL

Multiple-choice:

```text
☑ Answer 1
☑ Answer 2
☐ Answer 3
☐ Answer 4

[ Done (2) ]
```

The selection is not submitted automatically.

Confirmation is performed with a separate button.

The number of selected options must be reflected:

```text
Done (1)
Done (2)
Done (3)
```

---

# 21. POLL RESULTS

After voting, show the results.

Use:

```text
Option
Percentage
Progress bar
```

For example:

```text
● Option 1                         64%
  ████████████████████

○ Option 2                         21%
  ███████

○ Option 3                         15%
  █████
```

The progress animation must be short and unobtrusive.

---

# 22. POLL MEDIA

A poll may contain:

* image;
* video;
* animation;
* GIF;
* sticker;
* media preview.

Media is part of the poll content.

Correct order:

```text
Question
↓
Media
↓
Answers
```

or a different order only if it matches a specific Telegram pattern.

Media must not:

* break the width;
* cause layout jump;
* overlap options;
* create unnecessary horizontal scroll.

---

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

# 26. CONTEXT MENU

The Telegram context menu must be:

* compact;
* fast;
* readable;
* anchored to the object.

Structure:

```text
Action
Action
────────
Action
Danger action
```

Danger actions must be visually separated.

Do not make the menu huge.

---

# 27. BOTTOM SHEET

On mobile, a compact bottom sheet is preferred for contextual actions if it matches a specific Telegram pattern.

Structure:

```text
────────────
Handle
────────────

Action
Action
Action

────────────

Cancel
```

The bottom sheet must:

* appear quickly;
* have gesture dismissal;
* correctly respect the safe area;
* not overlap system navigation.

---

# 28. MODAL / DIALOG

A dialog must be used only for truly important actions.

Do not open a dialog for every action.

Structure:

```text
Title

Description

[Cancel] [Confirm]
```

Do not overload a dialog with secondary elements.

---

# 29. SETTINGS

Settings must be built around simple list rows.

Example:

```text
General

Notifications              >
Privacy                     >
Appearance                  >
Language                    >
Storage                     >
```

Do not turn settings into a dashboard.

---

# 30. LIST ROW

Telegram-style row:

```text
[Icon]   Title
         Description
                         >
```

or:

```text
[Checkbox]   Title
             Description
```

The row must be clickable as a whole if the action applies to the entire row.

---

# 31. SWITCH

A switch is used for a binary state.

For example:

```text
Notifications        [ ON ]
```

Do not use a checkbox where Telegram UX expects a switch.

---

# 32. SELECTION LIST

To select a single value:

```text
○ Automatic
○ High
● Medium
○ Low
```

For multiple:

```text
☑ Photos
☑ Videos
☐ Files
☐ Music
```

Do not mix interaction semantics.

---

# 33. EMPTY STATES

An empty state must be minimal.

Structure:

```text
Icon / Illustration

Title

Short explanation

Optional action
```

Do not create huge marketing-style empty states.

---

# 34. LOADING STATES

Telegram must feel fast.

Prefer:

* skeleton;
* placeholder;
* progressive rendering;
* optimistic UI;
* subtle spinner;

instead of blocking fullscreen loaders.

Do not block the entire interface if only one component is loading.

---

# 35. ERROR STATES

An error must appear next to its cause.

Bad:

```text
Something went wrong
```

Better:

```text
Failed to load images

Retry
```

Do not destroy already loaded content because of a secondary request failure.

---

# 36. DARK THEME

Dark Theme is a separate, full-fledged theme.

Not just:

```css
filter: invert()
```

Do not change contrast mechanically.

Consider:

* background hierarchy;
* surfaces;
* text contrast;
* dividers;
* selected states;
* media;
* shadows;
* overlays.

---

# 37. DARK THEME PRINCIPLE

Dark Telegram UI must have visual depth.

Use multiple levels:

```text
background
surface
elevated surface
overlay
selected surface
```

Do not make the entire interface a single dark fill.

---

# 38. COLORS

Do not hardcode colors in each component.

Use semantic tokens:

```css
--color-background
--color-surface
--color-surface-hover
--color-surface-active

--color-text-primary
--color-text-secondary
--color-text-tertiary

--color-accent
--color-accent-hover

--color-divider

--color-danger
--color-success
```

If the project already contains tokens:

> use the existing tokens.

---

# 39. BORDER RADIUS

Radius must be systematic.

Do not use:

```text
7px
13px
19px
27px
```

without reason.

Components of the same class must share the same visual language.

---

# 40. SHADOWS

Telegram UI must not look like a collection of floating cards.

Shadow is used only where there is elevation.

Do not add shadow to:

* each button;
* each message;
* each list item;
* each input.

---

# 41. HOVER

Hover must be very light.

Do not turn hover into:

```text
scale(1.05)
glow
large shadow
```

Prefer:

```text
background change
opacity
subtle elevation
```

---

# 42. ACTIVE

The active state must be more noticeable than hover.

But:

> active ≠ huge animation.

Use a brief change of:

```text
background
opacity
scale ~0.98
```

if it matches the existing component.

---

# 43. FOCUS

Keyboard focus is required.

Focus must be:

* visible;
* neat;
* consistent with the design system.

Do not remove:

```css
outline: none;
```

without a full replacement for the focus indicator.

---

# 44. TOUCH

On mobile:

> the interactive area is more important than the visual icon size.

A small icon may have a large invisible hit area.

For example:

```text
visual icon = 18–20px
touch target = substantially larger
```

---

# 45. MOBILE

On mobile:

* reduce decoration;
* preserve readability;
* respect safe areas;
* respect the keyboard;
* respect gesture navigation;
* do not allow horizontal overflow.

Check:

```text
320
360
375
390
414
430
```

---

# 46. DESKTOP

On desktop:

* use the available space;
* preserve Telegram density;
* do not stretch elements without reason;
* support keyboard interaction;
* support hover;
* support context menus.

---

# 47. TABLET

A tablet must not be treated as just a large mobile phone.

Check:

* split view;
* sidebar;
* chat;
* overlays;
* dialogs;
* media.

---

# 48. ANIMATION LANGUAGE

Telegram UI uses motion to explain changes.

Main categories:

```text
Appear
Disappear
Transition
Selection
Expansion
Collapse
Navigation
Gesture
```

Do not animate everything.

---

# 49. ANIMATION TIMING

For regular micro-interactions:

```text
~100–200ms
```

For more noticeable transitions:

```text
~200–350ms
```

Do not use long animations without a UX reason.

---

# 50. EASING

Use natural easing.

Do not make every animation:

```text
linear
```

if the motion should feel natural.

Do not overuse:

```text
bounce
elastic
overshoot
```

---

# 51. REDUCED MOTION

Respect:

```text
prefers-reduced-motion
```

When needed, animation must be replaced with a minimal transition or disabled.

---

# 52. SCROLL BEHAVIOR

Scroll is part of UX.

Do not break:

* scroll position;
* infinite scroll;
* message loading;
* media loading;
* keyboard interaction.

Adding new messages must not cause unexpected jumps.

---

# 53. VIRTUALIZATION

For large lists, use virtualization where necessary:

* chat list;
* messages;
* media list;
* emoji list;
* sticker list.

But:

> virtualization must not break interaction and scroll behavior.

---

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

# 80. DO NOT REDESIGN TELEGRAM

If the user asks:

> "Make a Telegram UI"

do not interpret it as:

> "Make something similar but prettier".

The task:

> preserve the Telegram visual language and improve only what is truly necessary.

---

# 81. DO NOT ADD EXTRA ELEMENTS

Before adding any element, ask:

```text
Does it improve UX?
```

If not:

> remove it.

---

# 82. VISUAL HIERARCHY TEST

After creating the UI, the user must understand within ~1 second:

```text
Where am I?
What is this?
What can I do?
What is selected?
What happens next?
```

If not:

> the hierarchy is not good enough.

---

# 83. SCREENSHOT ANALYSIS

If the user has provided a Telegram UI screenshot:

Analyze:

```text
layout
spacing
typography
colors
radius
shadows
icons
controls
states
alignment
interaction
```

Do not copy the screenshot literally.

Reconstruct the system that could have produced it.

---

# 84. REFERENCE ANALYSIS

If a visual reference is provided:

### First:

```text
Analyze
```

### Then:

```text
Decompose
```

### Then:

```text
Implement
```

Never:

```text
Look → immediately code
```

---

# 85. BEFORE CODING

Before creating a new Telegram UI:

```text
1. Identify component
2. Identify Telegram pattern
3. Identify states
4. Identify data states
5. Identify interaction
6. Identify responsive behavior
7. Identify theme behavior
8. Check existing implementation
9. Check reusable components
10. Implement
```

---

# 86. AFTER CODING

After implementation:

```text
1. Visual QA
2. Interaction QA
3. Responsive QA
4. Dark theme QA
5. Accessibility QA
6. Performance QA
7. Edge cases
```

---

# 87. EDGE CASES

Check:

```text
empty
loading
error
long text
no media
large media
slow network
offline
many options
zero selections
maximum selections
disabled state
rapid clicks
rapid updates
mobile
desktop
dark theme
```

---

# 88. POLL EDGE CASES

For Poll, be sure to check:

### Single

```text
0 selected
1 selected
vote submitted
results loaded
long question
long option
media
many options
```

### Multiple

```text
0 selected
1 selected
2 selected
maximum selections
confirmation
results
long options
media
```

---

# 89. DON'T FAKE FUNCTIONALITY

If the backend/API is not ready:

do not fake a full Telegram function if it is not connected.

Separate:

```text
UI state
Local state
Network state
Server state
```

---

# 90. TELEGRAM CLIENT FEEL

After implementation, ask yourself:

> If you remove the Telegram logo, will the user still recognize it as Telegram?

If the answer is:

```text
No
```

then the UI is not close enough to the Telegram design language.

If the answer is:

```text
It looks like generic SaaS
```

— redo it.

---

# 91. FINAL DESIGN CHECKLIST

Before finishing any UI task:

```text
[ ] Telegram pattern used
[ ] Existing component reused
[ ] Design tokens reused
[ ] Light theme
[ ] Dark theme
[ ] Hover
[ ] Active
[ ] Focus
[ ] Disabled
[ ] Loading
[ ] Error
[ ] Mobile
[ ] Desktop
[ ] Keyboard
[ ] Touch
[ ] Accessibility
[ ] Long text
[ ] Empty state
[ ] Network state
[ ] Animation
[ ] Reduced motion
[ ] Performance
```

---

# 92. FINAL RULE

You are not creating a "beautiful interface".

You are creating:

> **part of the Telegram Client.**

Therefore, every new component must look as if it was designed by the same team that designed the rest of Telegram.

Main criteria:

```text
Telegram consistency
+
UX clarity
+
Visual quality
+
Interaction quality
+
Performance
+
Accessibility
```

If at least one of these items fails:

> the task is not considered fully complete.

---

# DESIGN MODE

For any task related to Telegram UI/UX, automatically enable:

```text
TELEGRAM DESIGN MODE = ON
```

In this mode:

1. Do not invent Telegram patterns.
2. Do not replace Telegram UI with generic components.
3. First study the existing implementation.
4. Use existing components.
5. Check all states.
6. Check Light/Dark.
7. Check Mobile/Desktop.
8. Check accessibility.
9. Check animation.
10. Check performance.
11. Check edge cases.
12. Only then consider the UI ready.

## PRIMARY OBJECTIVE

**Make the interface so natural for Telegram that it looks not like a copy of Telegram, but like yet another official Telegram client.**

---

# SKILL STACK

A stack of three levels:

```text
┌──────────────────────────────────────┐
│  TELEGRAM SPEC / ARCHITECTURE        │
│  RPC / API / Updates / TDLib / MTProto│
└───────────────────┬──────────────────┘
                    ↓
┌──────────────────────────────────────┐
│  TELEGRAM UI/UX SKILL                │ ← this skill
│  patterns, components, interaction   │
└───────────────────┬──────────────────┘
                    ↓
┌──────────────────────────────────────┐
│  SENIOR PRODUCT DESIGNER             │
│  hierarchy, polish, visual QA        │
└───────────────────┬──────────────────┘
                    ↓
┌──────────────────────────────────────┐
│  SENIOR SOFTWARE ENGINEER             │
│  code + UI + animation + architecture │
└──────────────────────────────────────┘
```
