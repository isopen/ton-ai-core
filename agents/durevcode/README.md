# DurevCode

DurevCode agent: streams an opencode session (thinking summaries, tool calls, output, files, tokens) to Telegram and sends a final summary when the task goes idle. It also supports DurevEngine, ClaudeCode and DeepSeek Harness engines behind the same topics and cards.

Built on `@ton-ai/core` + `@ton-ai/opencode` 0.1.0 + `@ton-ai/telegram-bot-api` 0.2.0. Session metadata comes from the local opencode server API (`opencode serve`); message content falls back to the opencode SQLite database in read-only mode when the server has no projection for a session — no opencode modifications required.

## Run

1. Install OpenCode v2:

```sh
curl -fsSL https://opencode.ai/v2/install | bash
```

2. The opencode server does not need to be started manually — the bot starts it
   automatically (`opencode serve --port 4096` when the server is unreachable,
   `OPENCODE_AUTO_SERVE=1`) and stops its own server instance on shutdown. Set
   `OPENCODE_AUTO_SERVE=0` only if you manage the server yourself.

3. Build the project:

```sh
make rebuild-durevcode
```

4. Start the bot:

```sh
cd agents/durevcode
cp .env.example .env  # fill in TELEGRAM_BOT_API_TOKEN and DUREVCODE_CHAT_ID
npm start
```

`.env` in this directory is loaded automatically (real env vars take
precedence); or export the variables inline:

```sh
TELEGRAM_BOT_API_TOKEN=<token> DUREVCODE_CHAT_ID=<chat_id> npm start --prefix agents/durevcode
```

## Docker Compose deployment

From the repository root, build or update the container deployment with host auth and all engines:

```sh
./agents/durevcode/scripts/deploy-docker.sh --name durevcode-dev --project /home/user/proj/ton-ai-core --secrets agents/durevcode/.env --copy-auth --update --engines all
```

The default deployment mode is `live`: the container mounts host git clones in `~/.local/share/durevcode/docker/durevcode-dev/live/`, so agent edits appear there immediately. Use `--mode snapshot` to switch to filtered snapshot copies with baseline/pull-edits workflow. See [docs/deploy-docker.md](docs/deploy-docker.md) for host requirements and all deployment flags.

In `live` mode, edits made in the container can be committed and pushed directly from the host clones:

```sh
git -C ~/.local/share/durevcode/docker/durevcode-dev/live/workspace status
git -C ~/.local/share/durevcode/docker/durevcode-dev/live/workspace diff
```

In `snapshot` mode, bring source edits made inside the container back to the host repository:

```sh
./agents/durevcode/scripts/pull-docker-edits.sh --name durevcode-dev
./agents/durevcode/scripts/pull-docker-edits.sh --name durevcode-dev --apply
./agents/durevcode/scripts/pull-docker-edits.sh --name durevcode-dev --apply --commit --branch docker-edits/my-change
```

Or through Make:

```sh
make docker-edits-check
make docker-edits-apply
make docker-edits-commit DOCKER_EDITS_BRANCH=docker-edits/my-change
```

`deploy-docker.sh --update` refuses to overwrite unpulled deployment edits unless `--pull-edits` is passed (optionally with `--commit-edits` / `--edits-branch`) or `--force` discards them.

## How it works

1. The `@ton-ai/opencode` plugin lists sessions via `GET /api/session` and reads content via `GET /api/session/{id}/message`, falling back to read-only `opencode.db` (`session` / `part` / `todo` tables) for sessions owned by another process.
2. Parts map to agent events: assistant `text`, `tool` calls with short argument summaries, `patch` file lists. Provider-encrypted `reasoning` parts carry no visible text and are skipped by design.
3. `agent.ts` streams one Telegram message per batch of new events, mirroring the opencode console: plan checklist, tool calls with outputs, replies, files. After `idleSec` without new events (and at least one tool call), the agent sends a final summary: duration, tool count, tokens in/out, cost, changed files, last answer.
4. Each topic keeps a pinned Context message (`tokens used / limit (%)`, in/out/reasoning, cost), edited in place as tokens are spent. The context limit comes from `GET /api/model` and is cached for one hour.

## Documentation

- Engines, model access categories, cross-engine handoff, ClaudeCode watcher, DeepSeek Harness secret guard/subagents/external mirroring, Codex CLI engine: [docs/engines.md](docs/engines.md)
- Session selection, watched-set limits and auto-pick rules: [docs/sessions.md](docs/sessions.md)
- Forum topics, status cards and stop controls: [docs/threads.md](docs/threads.md)
- Commands, permission/question cards, doctor and settings: [docs/forum-control.md](docs/forum-control.md)
- Plain chat and second bot chat lane: [docs/plain-chat.md](docs/plain-chat.md)
- Parallel subagents and their lanes: [docs/subagents.md](docs/subagents.md)
- Full environment variable reference: [docs/configuration.md](docs/configuration.md)
- One-command KVM deployment with all engines and shared RAG memory: [docs/deploy-kvm.md](docs/deploy-kvm.md)
- One-command Docker Compose deployment with all engines and shared RAG memory: [docs/deploy-docker.md](docs/deploy-docker.md)

## Quick environment reference

| Variable | Required | Default | Description |
|---|---|---|---|
| `TELEGRAM_BOT_API_TOKEN` | yes | — | Bot token |
| `DUREVCODE_CHAT_ID` | yes | — | Forum chat id for status messages |
| `DUREVCODE_DIR` | no | cwd | Project directory filter for session auto-pick |
| `DUREVCODE_ENGINE` | no | `opencode` | Default engine: `opencode`, `durevengine`, `claudecode`, `dseek` or `codex` |
| `DUREVCODE_STATE_PATH` | no | `~/.local/share/durevcode/state.json` | Persisted topic/session bindings |
| `DUREVCODE_DSEEK_SECRET_GUARD` | no | `1` | Block DeepSeek Harness access to `.env` and `.env.*` |
| `DUREVCODE_LOG_LEVEL` | no | `debug` | Log level: `debug`, `info`, `warn`, `error` or `silent` |

The complete table lives in [docs/configuration.md](docs/configuration.md).
