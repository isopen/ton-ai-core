# Telegram UI/UX — polls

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
