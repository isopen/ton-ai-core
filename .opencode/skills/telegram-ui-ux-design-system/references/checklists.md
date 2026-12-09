# Telegram UI/UX — checklists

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
