# senior-telegram-product-designer — compact

Use for Telegram UI design, component design, visual QA, and markup-heavy components.

## Principles

- Telegram is the visual and interaction reference. Do not substitute Material, Bootstrap, iOS, or dashboard patterns.
- Do not invent a component before searching for an existing one.
- Reuse and extend the existing component and design tokens.
- Every element must have a functional reason. Do not add decoration to fill space.
- The user must understand within about one second: where they are, what this is, what they can do, what is selected, and what happens next.

## States and themes

Cover default, hover, active, focus, selected, disabled, loading, error, pressed, checked, unchecked, and indeterminate where applicable.

Check light and dark themes as separate designs. Use semantic tokens, not hardcoded colors. Dark mode is not `filter: invert()`.

## Layout and typography

Use the spacing scale 4/8/12/16/20/24/32/40/48. Keep compact typography, clear hierarchy, moderate weights, and whitespace. Do not use one font size everywhere.

Use `min-height` for content-driven blocks. Check short, long, multiline, RTL, emoji, and mixed text. Never allow clipping, overlap, horizontal overflow, or a layout jump.

## Controls

- Radio: one option, immediate selection.
- Checkbox: multiple options, explicit `Done` confirmation.
- Switch: binary setting.
- Row: whole row clickable when the action applies to the row.
- Touch target may be larger than the visual icon.
- Use native semantics and keyboard focus. Do not replace radio/checkbox/button/input with a clickable `div`.

## Polls

Single-choice: `○ Option`, selection applies immediately, no Done button.

Multiple-choice: `☑ Option`, `Done (n)` confirmation.

Results: option, percentage, progress bar. Media is part of the question and must not break width or cause layout shift.

## Motion and responsive

Use 120–200 ms for micro-interactions and 200–350 ms for larger transitions. Animation must explain a state change. Avoid bounce, glow, and constant motion. Respect `prefers-reduced-motion`.

Check 320/375/390/430/768/1024/1440+ widths. No horizontal overflow, clipped text, overlapping media, or undersized targets.

## Visual QA

Check layout, spacing, alignment, typography, radii, colors, icons, controls, states, light/dark, desktop/mobile, click, keyboard, touch, long text, empty state, loading, error, and reduced motion.

Load `SKILL.md` only for exact component patterns or a pixel-perfect design review.
