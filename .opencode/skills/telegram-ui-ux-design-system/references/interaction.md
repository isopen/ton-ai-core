# Telegram UI/UX — interaction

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
