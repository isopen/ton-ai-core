# ton-ai-core — working agreement

## Read before editing

- Before new edits, call the `rag-memory` MCP `memory_search` with task keywords, paths, error text, and known tags.
- Read `.opencode/skills/SKILLS_INDEX.md` before choosing a skill.
- Read `.opencode/opencode.json` only when the task touches project rules, build commands, plugins, or configuration.
- Default is the matching `COMPACT.md`, not the full `SKILL.md`.
- Read at most two topic compacts. `fable-skill/COMPACT.md` is a process layer and may accompany them.
- Read the full `SKILL.md` only when the compact version leaves a real decision unresolved or the task needs deep implementation detail.
- For large full skills, read only the relevant section. Do not paste the whole file into the conversation.
- For multi-step development, debugging, audit, refactor, or planning, read `.opencode/skills/fable-skill/COMPACT.md` first.
- Skip all skills for LIGHT tasks: one file, reversible, obvious, no debugging.
- After each completed step, call `memory_save` with a compact summary: goal, decisions, files changed, tests run, result, open questions.
- Use `tags`, `kind`, `scope`, and `key` when they apply. A newer entry with the same `key` supersedes older entries.
- Store artifact paths and short excerpts, not raw logs or full transcripts.
- Never store secrets, tokens, passwords, private message content, or signed URLs.

## Skill routing

| Task | Read first | Full only when |
|---|---|---|
| Multi-step development, debugging, audit, refactor, planning | `.opencode/skills/fable-skill/COMPACT.md` plus one topic compact | The task needs a full workflow reference |
| UI, markup, CSS, components, Telegram visual patterns | `.opencode/skills/telegram-ui-ux-design-system/COMPACT.md` and `.opencode/skills/senior-telegram-product-designer/COMPACT.md` | `.opencode/skills/telegram-ui-ux-design-system/references/*.md` for the exact pattern, or the full design checklist |
| TGS, Lottie, sticker animation, animation performance | `.opencode/skills/tgs-animation-expert/COMPACT.md` | `.opencode/skills/tgs-animation-expert/references/*.md` for renderer, parity, or benchmark work |
| Architecture, bug fixing, refactoring, audit, performance | `.opencode/skills/expert-engineer/COMPACT.md` | Deep subsystem audit or large refactor |
| Telegram Web, protocol, synchronization, worker, virtualization | `.opencode/skills/telegram-web-engineering/COMPACT.md` | `.opencode/skills/telegram-web-engineering/references/*.md` for deep protocol, Atom, media pipeline, or performance work |
| MCP server, client, bridge, tools/resources/prompts | `.opencode/skills/mcp-protocol-builder/COMPACT.md` | `.opencode/skills/mcp-protocol-builder/references/*.md` for implementation, migration, or security review |
| General code change with no UI, TGS, protocol, or MCP focus | `.opencode/skills/expert-engineer/COMPACT.md` | The task needs a full audit procedure |

- Do not read `expert-engineer` for a pure CSS or markup fix.
- Do not read the Telegram design-system skills for a backend-only task.
- Do not read `tgs-animation-expert` unless the task touches TGS, Lottie, stickers, or animation rendering.
- Do not read `telegram-web-engineering` unless the task touches Telegram protocol, sync, worker, auth, media pipeline, or virtualization.
- Do not read `mcp-protocol-builder` unless the task touches MCP.
- `COMPACT.md` is process guidance. Project-specific rules in this file and `.opencode/opencode.json` take precedence.
- Do not restate compact rules in every response. Apply them silently.
- Prefer the relevant RAG memory over loading a full skill when the memory already contains the decision.

## Absolute rules

- Do not add comments to code.
- Code identifiers, log messages, test names, and developer-facing strings are English.
- User-facing text goes through `gram-lang` keys and locale files. Do not hardcode UI copy.
- New diagnostics go through `gram-debug`. Do not add raw `console.log` logging.
- Use our plugins: `gram-browser`, `tl-language`, `gram-db`, `gram-ui`, `gram-media`, `tgs`, `tmd`, `mtproto`, `gram-debug`, `telegram`, `atom`, `zlib`, `gram-lang`.
- Do not replace our plugins with third-party UI, storage, media, animation, protocol, or logging libraries.
- Do not do unrelated mass migrations. Improve the plugin you are working in and keep the change local.
- Do not run the application. The user runs it.
- Build and test your changes yourself.
- Do not commit unless the user explicitly asks. The user reviews the code first.
- When the user asks for a commit, use a short title with the same style and approximate length as the latest pushed commit.

## gram-browser

### Ownership

- `agents/gram-browser/src/app` contains application state, updates, callbacks, auth, history, language, typing, and event wiring.
- `agents/gram-browser/src/worker` contains the Telegram service worker and protocol-side lifecycle.
- `agents/gram-browser/src/loader` contains startup and loading flow.
- `agents/gram-browser/src/utils` contains browser utilities.
- `plugins/gram-ui/src/components` contains Telegram client components.
- `plugins/gram-ui/src/primitives` contains reusable low-level controls.
- `plugins/atom` is the UI framework. Use Atom, not React, Vue, or direct DOM rendering.

### UI and markup

- The UI must look and behave like a Telegram client, not a generic web dashboard.
- Before creating a component, search for an existing component or primitive in `plugins/gram-ui`.
- Extend an existing component instead of creating `Button2`, `NewButton`, or a parallel design system.
- Keep markup and CSS inside the component that owns the state. Do not duplicate markup across screens.
- Check every component in light and dark themes.
- Cover the states that apply: default, hover, active, focus, selected, disabled, loading, error, empty.
- Use design tokens and existing CSS variables. Do not hardcode colors, radii, or spacing without a reason.
- Preserve the existing spacing scale, typography hierarchy, border radii, and icon set.
- Check desktop, tablet, mobile, narrow mobile, and safe areas.
- Check long questions, long messages, long names, URLs, emoji, mixed scripts, and RTL where the component supports it.
- Prevent horizontal overflow, clipped text, overlapping media, layout jumps, and touch targets that are too small.
- Use `min-height` for content-driven blocks instead of fixed heights.
- Do not use hover effects that scale or glow. Use subtle background, opacity, or elevation changes.
- Do not add decorative animation without a state-change reason. Respect reduced motion.
- Use semantic elements and keyboard focus. Do not replace native radio, checkbox, button, or input semantics with plain clickable divs.
- For virtualized lists, preserve the scroll anchor, row measurements, and lifecycle cleanup.
- Media must keep its aspect ratio, show a placeholder, and avoid layout shift.
- Use `gram-media`, `tgs`, `tmd`, `zlib`, and `tl-language` for their respective concerns. Do not add another media or animation renderer.

### Data and protocol

- Application state belongs in `gram-db`. Do not add localStorage, sessionStorage, cookies, or ad-hoc persistence for app state.
- Telegram protocol work belongs in `mtproto` and `telegram`.
- TL schema work belongs in `tl-language`.
- Rich message work belongs in `tmd`.
- Compression work belongs in `zlib`.
- Prefer normalized state and narrow subscriptions. Do not re-render the whole app for a single message or row.
- Check async lifecycle: success, error, timeout, cancellation, duplicate call, stale response, unmount, and account switch.

### Build and verification

- After every gram-browser change run:
  ```bash
  make rebuild-gram-browser
  ```
- Typecheck the touched packages, for example:
  ```bash
  npx tsc --noEmit -p agents/gram-browser
  npx tsc --noEmit -p plugins/gram-ui
  npx tsc --noEmit -p plugins/atom
  ```
- Run relevant tests:
  ```bash
  npx jest agents/gram-browser/tests plugins/gram-ui/tests plugins/atom/tests
  ```
- Add regression tests for fixed behavior when practical.
- For markup-heavy components, verify the final diff and the component states, not only the TypeScript result.
- Do not claim the app works if you did not run the build and tests.

## durevcode

- The agent lives in `agents/durevcode`.
- Before edits, read the OpenCode config, the relevant skills, and RAG memory.
- Do not add code comments. Code strings are English.
- Do not add raw console logging. Use `gram-debug` where the agent integrates with it.
- Use the existing OpenCode and DurevEngine plugins; do not add parallel model, provider, session, or transport logic.
- After every change run:
  ```bash
  make rebuild-durevcode
  ```
- Typecheck and test:
  ```bash
  npx tsc --noEmit -p agents/durevcode
  npx jest agents/durevcode
  ```
- The user runs the bot. Do not start it yourself.
- Do not commit without an explicit command.

## Verification

- RAG server tests:
  ```bash
  node --test .opencode/mcp/rag-memory/test.mjs
  ```
- If a check cannot be run, say exactly what was not run.

## Commit policy

- No commit without the user's explicit command.
- The user reviews the code before committing.
- Commit titles must be short and match the style and length of the latest pushed commit.
