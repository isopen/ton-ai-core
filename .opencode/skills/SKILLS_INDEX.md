# Skills index

Default policy: read the matching `COMPACT.md` first. Read the full `SKILL.md` only when the compact version is not enough for the task.

Do not load all skills. Read at most two topic skills. `fable-skill/COMPACT.md` is a process layer and may accompany them.

| Task | Read first | Full reference |
|---|---|---|
| Multi-step development, debugging, audit, refactor, planning | `fable-skill/COMPACT.md` | `fable-skill/SKILL.md` and `fable-skill/references/*` |
| Architecture, bug fixing, refactoring, audit, performance | `expert-engineer/COMPACT.md` | `expert-engineer/SKILL.md` |
| UI, markup, CSS, components, Telegram visual patterns | `telegram-ui-ux-design-system/COMPACT.md` and `senior-telegram-product-designer/COMPACT.md` | `telegram-ui-ux-design-system/references/*.md` or the matching `SKILL.md` |
| TGS, Lottie, stickers, animation performance | `tgs-animation-expert/COMPACT.md` | `tgs-animation-expert/references/*.md` |
| Telegram Web, protocol, synchronization, worker, virtualization | `telegram-web-engineering/COMPACT.md` | `telegram-web-engineering/references/*.md` |
| MCP server, client, bridge, tools/resources/prompts | `mcp-protocol-builder/COMPACT.md` | `mcp-protocol-builder/references/*.md` |

## Rules

- LIGHT task: one file, reversible, obvious, no debugging. Use no skill unless the task matches a topic.
- Read a full `SKILL.md` only when the compact version leaves a real decision unresolved.
- Read only the relevant section of a large full skill. Do not paste whole skills into the conversation.
- Project rules in `CLAUDE.md` and `.opencode/opencode.json` take precedence over skill guidance.
- Prefer RAG memory over a full skill when the memory already contains the decision.
- Target default skill budget: 4–8k tokens per task. Hard ceiling: 12k unless the user asks for a deep audit.
