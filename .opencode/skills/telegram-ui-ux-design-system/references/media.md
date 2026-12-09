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
