# Telegram UI/UX — principles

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
