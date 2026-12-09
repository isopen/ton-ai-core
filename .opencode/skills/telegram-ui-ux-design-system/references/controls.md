# Telegram UI/UX — controls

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
