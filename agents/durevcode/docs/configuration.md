# Configuration

| Variable | Required | Default | Description |
|---|---|---|---|
| `TELEGRAM_BOT_API_TOKEN` | yes | — | Bot token |
| `DUREVCODE_CHAT_ID` | yes | — | Integer chat id for status messages (the forum lane) |
| `DUREVCODE_BOT_CHAT_ID` | no | — | Integer chat id of a second, topic-less bot chat (DM or a plain group); the same instance serves it with its own one-session plain lane next to the forum (see «Plain chat») |
| `DUREVCODE_DB_PATH` | no | `~/.local/share/opencode/opencode.db` | Local database fallback for message content |
| `DUREVCODE_PROVIDER_SESSION_MAP` | no | `~/.local/share/durevcode/provider-sessions.json` | DurevEngine → OpenCode session map used for prompt-cache reuse (`0600`, atomic, entries expire after 7 days) |
| `DUREVCODE_ENGINE` | no | `opencode` | Default engine for new topics: `opencode`, `durevengine`, `claudecode`, `dseek` or `codex` (aliases `dsh`, `deepseek`, `deepseek-harness`, `codex-cli`) |
| `DUREVCODE_PER_TOPIC_ENGINE` | no | `0` | `1` lets every topic keep its own engine via `/engine` |
| `DUREVCODE_ENGINE_HANDOFF` | no | `1` | Carry a compact recent-conversation handoff across an engine switch (DurevEngine seeds history; `/handoff show|clear|off|on`) |
| `DUREVCODE_ENGINE_PROVIDER` | no | auto | DurevEngine provider: `cloudru`, `gigachat`, `huggingface` or `modelsdev` (`opencode` alias) |
| `DUREVCODE_ENGINE_MODEL` | no | provider default | Default model override for DurevEngine providers |
| `DUREVCODE_ENGINE_TIMEOUT_MS` | no | `180000` | Timeout in milliseconds for DurevEngine provider calls |
| `DUREVCODE_ENGINE_TOOL_MODE` | no | auto | DurevEngine tool calling mode: `auto`, `native` or `text` |
| `DUREVCODE_ENGINE_STATE_PATH` | no | `~/.local/share/durevcode/engine.json` | DurevEngine session store path |
| `DUREVCODE_PERMISSIONS_PATH` | no | `~/.local/share/durevcode/permissions.db` | DurevEngine always-allow permissions database path |
| `DUREVCODE_DEFAULT_MODEL_GO` | no | built-in Go pick | Default model for the Go section: a model id or `provider/id` |
| `DUREVCODE_DEFAULT_MODEL_FREE` | no | first free model | Default model for the Free section: a model id or `provider/id` |
| `DUREVCODE_DEFAULT_MODEL_API` | no | first paid model | Default model for the API section: a model id or `provider/id` |
| `DUREVENGINE_EVENT_SERVER` | no | `1` | Enable the DurevEngine local SSE event endpoint used by DurevCode (`0` disables it, polling still works) |
| `DUREVENGINE_EVENT_HOST` | no | `127.0.0.1` | Bind host for the DurevEngine SSE endpoint |
| `DUREVENGINE_EVENT_PORT` | no | `0` | Fixed port for the DurevEngine SSE endpoint (`0` picks an ephemeral port) |
| `DUREVENGINE_EVENT_TOKEN` | no | — | Bearer token for the DurevEngine SSE endpoint; required when the endpoint binds a non-loopback host |
| `DUREVENGINE_EVENT_MAX_CLIENTS` | no | `64` | Maximum concurrent SSE clients |
| `DUREVCODE_CLAUDECODE_BIN` | no | `claude` | Claude Code CLI binary |
| `DUREVCODE_CLAUDECODE_MODEL` | no | `opencode-go/claude-haiku-5-5` | Default Claude model for new sessions |
| `DUREVCODE_CLAUDECODE_PERMISSION_MODE` | no | `acceptEdits` | Claude Code permission mode for bot prompts |
| `DUREVCODE_CLAUDECODE_ALLOWED_TOOLS` | no | `Read,Write,Edit,Glob,Grep,Bash,Skill` | Tools the CLI may use without an interactive prompt |
| `DUREVCODE_CLAUDECODE_DISALLOWED_TOOLS` | no | — | Comma-separated Claude CLI `--disallowed-tools` deny patterns |
| `DUREVCODE_CLAUDECODE_SECRET_GUARD` | no | `1` | Add built-in Claude CLI deny rules for `.env` secrets (`0` disables them) |
| `DUREVCODE_CLAUDECODE_PERMISSION_BRIDGE` | no | `1` | Bridge ClaudeCode permission prompts into Telegram via MCP `--permission-prompt-tool` (`0` disables) |
| `DUREVCODE_CLAUDECODE_PERMISSION_TIMEOUT_MS` | no | `300000` | How long a Telegram permission card waits before auto-denying |
| `DUREVCODE_CLAUDECODE_TIMEOUT_MS` | no | `300000` | One ClaudeCode turn timeout |
| `DUREVCODE_CLAUDECODE_MAX_TURNS` | no | `30` | Claude Code tool-loop cap per prompt |
| `DUREVCODE_CLAUDECODE_STATE_PATH` | no | `~/.local/share/durevcode/claudecode.json` | ClaudeCode session/model/usage state |
| `DUREVCODE_CLAUDECODE_EVENT_DIR` | no | `~/.local/share/durevcode/claudecode-events` | ClaudeCode event log directory |
| `DUREVCODE_CLAUDECODE_SETTINGS` | no | — | Optional Claude CLI settings file path |
| `DUREVCODE_CLAUDECODE_WATCH` | no | `1` | Mirror interactive `claude` sessions from their transcripts |
| `DUREVCODE_CLAUDECODE_PROJECTS_DIR` | no | `~/.claude/projects` | Claude Code transcript root |
| `DUREVCODE_CLAUDECODE_WATCH_POLL_MS` | no | `1000` | Transcript polling interval |
| `DUREVCODE_CLAUDECODE_WATCH_ALL` | no | `0` | Mirror sessions outside `DUREVCODE_DIR` too |
| `DUREVCODE_CLAUDECODE_WATCH_BACKFILL_MIN` | no | `0` | Import recent transcript tail on startup (minutes) |
| `DUREVCODE_CLAUDECODE_CONTINUE_EXTERNAL` | no | `1` | Allow Telegram prompts to resume an idle terminal session |
| `DUREVCODE_CLAUDECODE_EXTERNAL_IDLE_MS` | no | `15000` | How long a terminal session must be quiet before Telegram may resume it |
| `DUREVCODE_DSEEK_BIN` | no | `dsh` | DeepSeek Harness CLI binary (auto-discovers a local `npx` install when `dsh` is not on `PATH`) |
| `DUREVCODE_DSH_BIN` | no | — | Alias of `DUREVCODE_DSEEK_BIN` |
| `DUREVCODE_DSEEK_PROFILE` | no | `sdk` | DeepSeek Harness profile booted with `--profile` |
| `DUREVCODE_DSEEK_MODEL` | no | `opencode-go/deepseek-v4.1-flash` | Default DeepSeek Harness model route for new sessions |
| `DUREVCODE_DSEEK_PERMISSION_MODE` | no | `workspace-write` | `DSH_PERMISSION_MODE` for Build prompts: `read-only`, `workspace-write` or `danger-full-access` |
| `DUREVCODE_DSEEK_PERMISSION_TIMEOUT_MS` | no | `300000` | How long a Telegram approval or question card waits before cancelling |
| `DUREVCODE_DSEEK_TIMEOUT_MS` | no | `300000` | One DeepSeek Harness prompt timeout |
| `DUREVCODE_DSEEK_MAX_TOKENS` | no | — | Optional `initialize.maxTokens` output cap for DeepSeek Harness runs |
| `DUREVCODE_DSEEK_STATE_PATH` | no | `~/.local/share/durevcode/dseek.json` | DeepSeek Harness session/model/usage state |
| `DUREVCODE_DSEEK_EVENT_DIR` | no | `~/.local/share/durevcode/dseek-events` | DeepSeek Harness event log directory |
| `DUREVCODE_DSEEK_HOME` | no | `$DSH_HOME` / `~/.dsh` | DeepSeek Harness home passed as `DSH_HOME` |
| `DUREVCODE_DSEEK_SECRET_GUARD` | no | `1` | Block DeepSeek Harness tool access to `.env` and `.env.*` while allowing `.env.example` (`0` disables) |
| `DUREVCODE_DSEEK_WATCH` | no | `1` | Mirror DeepSeek Harness sessions written outside DurevCode |
| `DUREVCODE_DSEEK_WATCH_POLL_MS` | no | `1000` | External DeepSeek Harness session polling interval in milliseconds |
| `DUREVCODE_DSEEK_WATCH_ALL` | no | `0` | Mirror DeepSeek Harness sessions outside `DUREVCODE_DIR` too |
| `DUREVCODE_DSEEK_WATCH_BACKFILL_MIN` | no | `0` | Import recent DeepSeek Harness session history on startup (minutes) |
| `DUREVCODE_DSEEK_SESSIONS_DIR` | no | `$DSH_HOME/sessions` / `~/.dsh/sessions` | DeepSeek Harness session log directory |
| `DUREVCODE_CODEX_BIN` | no | `codex` | Codex CLI binary (install with `npm install -g @openai/codex`; connect with `npx @opencode/console setup codex`) |
| `DUREVCODE_CODEX_MODEL` | no | `opencode-go/gpt-6-luna` | Default Codex model route; when absent from the catalog Codex auto-picks GPT-6 Luna if offered, otherwise another GPT/Codex model |
| `DUREVCODE_CODEX_EFFORT` | no | `low` | Default Codex reasoning effort (`none`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max`, `ultra`, `persistent`); a model route with `#effort` or a selected model variant overrides it |
| `DUREVCODE_CODEX_PERMISSION_MODE` | no | `workspace-write` | Codex sandbox for Build prompts: `read-only`, `workspace-write` or `danger-full-access` (Plan always uses `read-only`) |
| `DUREVCODE_CODEX_TIMEOUT_MS` | no | `300000` | Codex prompt idle timeout in milliseconds (reset on each output event) |
| `DUREVCODE_CODEX_MAX_TIMEOUT_MS` | no | off | Optional hard cap for one Codex prompt in milliseconds; also available as `DUREVCODE_CLAUDECODE_MAX_TIMEOUT_MS` and `DUREVCODE_DSEEK_MAX_TIMEOUT_MS` |
| `DUREVCODE_CODEX_SECRET_GUARD` | no | `1` | Deny reads/writes of `.env` and common `.env.*` files through a generated Codex permission profile (`0` disables, keeping `--sandbox`) |
| `DUREVCODE_CODEX_APPROVAL_BRIDGE` | no | `1` | Run Codex through `app-server --stdio` so permission cards and user questions work interactively; `0` uses non-interactive `codex exec --json` |
| `DUREVCODE_CODEX_PERMISSION_TIMEOUT_MS` | no | `300000` | Auto-decline unanswered Codex approval cards after this many milliseconds |
| `DUREVCODE_CODEX_STATE_PATH` | no | `~/.local/share/durevcode/codex.json` | Codex session/model/usage state |
| `DUREVCODE_CODEX_EVENT_DIR` | no | `~/.local/share/durevcode/codex-events` | Codex event log directory |
| `DUREVCODE_CODEX_HOME` | no | `$CODEX_HOME` / `~/.codex` | Codex home passed as `CODEX_HOME` |
| `DUREVCODE_CODEX_WATCH` | no | `1` | Mirror external Codex rollouts from `$CODEX_HOME/sessions` into DurevCode |
| `DUREVCODE_CODEX_WATCH_POLL_MS` | no | `1000` | External Codex rollout polling interval in milliseconds |
| `DUREVCODE_CODEX_WATCH_ALL` | no | `0` | Mirror external Codex rollouts outside `DUREVCODE_DIR` too |
| `DUREVCODE_CODEX_WATCH_BACKFILL_MIN` | no | `0` | Backfill recent external Codex rollout history on startup (minutes) |
| `DUREVCODE_CODEX_SESSIONS_DIR` | no | `$CODEX_HOME/sessions` | External Codex rollout directory |
| `OPENCODE_SERVER_URL` | no | `http://127.0.0.1:4096` | Local opencode server (auto-started, see Run) |
| `OPENCODE_AUTO_SERVE` | no | `1` | Start `opencode serve` when unreachable; `0` disables |
| `OPENCODE_BIN` | no | `opencode` | opencode binary for auto-start |
| `DUREVCODE_CLI_FIRST` | no | `0` | Run prompts via `opencode run` directly, skipping the server queue; server stays for status, sessions and permissions |
| `DUREVCODE_DIR` | no | cwd | Project directory filter for session auto-pick |
| `DUREVCODE_SESSION_ID` | no | latest updated | Explicit session id to watch |
| `DUREVCODE_SESSION_IDS` | no | — | Comma-separated session ids to watch (overrides auto-pick) |
| `DUREVCODE_MAX_SESSIONS` | no | `5` | Hard limit on watched sessions (auto-pick keeps the latest ones; leftover slots take any idle-but-worked persisted bindings regardless of age; empty sessions never attach; extras are unloaded per tick) |
| `DUREVCODE_USE_THREADS` | no | `1` | One forum topic per session (status + summary inside); `0` disables |
| `DUREVCODE_FORUM_ENABLED` | no | `1` | Topic rows on; `0` turns topics off for good — from startup the bot runs as a plain chat bound to one session, no topic is ever created or used |
| `DUREVCODE_BOT_ENABLED` | no | `1` | Topic-less messages open the plain chat lane (see «Plain chat»); `0` ignores them, the bot stays topics-only even in a chat without topics (both flags `0` fail the startup) |
| `DUREVCODE_TYPING` | no | `1` | Send `typing` chat action into the session topic while opencode is working; `0` disables |
| `DUREVCODE_NEW_TOPICS` | no | `1` | Create a fresh opencode session when you write in a manually created forum topic; `0` keeps unknown topics ignored |
| `DUREVCODE_STATE_PATH` | no | `~/.local/share/durevcode/state.json` | Topic/message mapping persisted across restarts |
| `DUREVCODE_LOG_LEVEL` | no | `debug` | Log level: `debug`, `info`, `warn`, `error` or `silent` |
| `DUREVCODE_SESSION_TICK_TIMEOUT_MS` | no | `120000` | Per-session tick timeout in milliseconds |
| `DUREVCODE_WHIP_DEBUG` | no | `0` | Log WHIP debug details when set to `1` |
| `DUREVCODE_PLAIN_MODE` | no | `0` | Legacy alias of `DUREVCODE_WATCH_ONLY` |
| `DUREVCODE_ALLOWED_USERS` | no | open to all | Comma-separated Telegram user ids allowed to drive sessions; empty allows everyone |
| `DUREVCODE_SUBAGENT_USERS` | no | `1` | A prompt from a different user while the session turn is busy runs as a parallel subagent (see «Parallel subagents»); `0` keeps every extra prompt in the plain queue |
| `DUREVCODE_POLL_MS` | no | `1000` | DB poll interval |
| `DUREVCODE_POLL_FANOUT` | no | `3` | Deprecated compatibility setting, ignored: every watched session now ticks independently and a slow session never blocks others |
| `TELEGRAM_REQUEST_TIMEOUT_MS` | no | `30000` | Per-request timeout for the Telegram API. A healthy call is well under a second, so a stalled gateway only costs this much |
| — (hardcoded) | — | `maxRetries: 0` | Telegram retries are off on purpose: a stalled call would otherwise burn `attempts x timeout` seconds inside one tick, while the agent already retries on the next poll and never loses queued events |
| `DUREVCODE_AUTO_FINISH` | no | `1` | Close a turn as soon as its final `stop` event lands (and hide the Stop control); `0` defers the close to the idle timeout |
| `DUREVCODE_FINISH_NOTICES` | no | `1` | Send the per-turn `Done` notice (and subagent finish notice) when a turn closes; `0` keeps the close silent |
| `DUREVCODE_IDLE_SEC` | no | `90` | Idle time before the final summary |
| `DUREVCODE_AUTO_CONTINUE_SEC` | no | `60` | Quiet stretch (seconds) after which the agent nudges the session to continue a stalled-looking turn; `0` disables the auto-continue |
| `DUREVCODE_NATIVE_QUESTIONS` | no | `0` | Post agent questions as anonymous native Telegram polls when the request fits (see «Forum control»); `0` keeps the inline option-button cards |
| `DUREVCODE_LANG` | no | `en` | Bot interface language, `en`, `ru`, `zh` or `hi` (`langs/*.ts`); the `/langs` card has a `Bot language` row that cycles it live, the override survives restarts |
| `DUREVCODE_CHAT_LANG` | no | `bot` | Baseline for the scoped `Chat language` setting: `bot` (follow `DUREVCODE_LANG`), `en`, `ru`, `zh` or `hi`; every forum topic and chat can override it from the `/langs` card, and the override applies to that scope only |
| `DUREVCODE_TWO_COLUMNS` | no | `off` | Baseline for the scoped `Two columns` setting: on renders the settings card two buttons per row, off (default) stacks one button per row; every scope can flip it from the card |
| `DUREVCODE_TG_PACE_WINDOW_MS` | no | `60000` | Rolling window (10000–600000 ms) of the per-chat mutation budget shared by sends, edits, keyboard edits and pins |
| `DUREVCODE_TG_PACE_GROUP_LIMIT` | no | `18` | Mutations allowed per window in one group chat (1–60); one Telegram flood limit applies to the whole chat, so every session topic draws from the same budget |
| `DUREVCODE_TG_PACE_PRIVATE_LIMIT` | no | `26` | Mutations allowed per window in one private chat (1–60) |
| `DUREVCODE_TG_PACE_GROUP_GAP_MS` | no | `1000` | Minimum gap between two mutations in a group chat (0–60000 ms) |
| `DUREVCODE_TG_PACE_PRIVATE_GAP_MS` | no | `600` | Minimum gap between two mutations in a private chat (0–60000 ms) |
| `DUREVCODE_TG_PACE_INTERACTIVE_RESERVE` | no | `4` | Mutations per window kept free for user-driven card edits and card sends; background streaming may use only the rest (0–12) |
| `DUREVCODE_TG_PACE_INTERACTIVE_GAP_MS` | no | `250` | Minimum gap between two user-driven mutations; `0` falls back to the group/private gap (0–60000 ms) |
| `DUREVCODE_TG_PACE_METHOD_SHARE` | no | `0.75` | Share of the window one method class (background sends or background edits) may take on its own (0.5–1); keeps a send burst from starving card edits and vice versa without raising the combined ceiling. `1` disables the class split |
| `DUREVCODE_TG_CALL_TIMEOUT_MS` | no | `10000` | Hard timeout for one Telegram API call after it leaves the pacer (1000–60000 ms); a hung request rejects instead of stalling the waiting code. Repeated edits of one card that queue up inside the same gap are coalesced to the latest text, so a burst of taps spends one mutation |

| `DUREVCODE_DUREVENGINE_QUESTION_TIMEOUT_MS` | no | `300000` | Question answer timeout passed to DurevEngine (milliseconds) |
| `DUREVCODE_DAILY_BUDGET_USD` | no | off | Show a budget percentage in `/usage` and post a once-per-day warning when estimated spend across watched sessions reaches this amount; `/usage` summarizes tokens and estimated cost per engine/session |
| `DUREVCODE_PERMISSION_REMINDER_MS` | no | `180000` | Re-post an unanswered permission card after this many milliseconds (`0` disables reminders) |
| `DUREVCODE_RAG_SERVER` | no | — | Absolute path to the `rag-memory` MCP `server.mjs`; enabling it attaches `rag-memory` tools to DurevEngine (via core `McpHub`), ClaudeCode and DeepSeek Harness, and configures the shared agent MCP hub |
| `DUREVCODE_RAG_NODE` | no | `process.execPath` | Node executable used by the `rag-memory` MCP server |
| `DUREVCODE_RAG_MEMORY_FILE` | no | `.opencode/rag-memory.md` | Shared memory file passed to the MCP server as `RAG_MEMORY_FILE` |

Numeric env vars are clamped to sane ranges (`DUREVCODE_MAX_SESSIONS` 0–128, poll 100–3600000 ms, fanout 1–64, idle/auto-continue 0–86400 s, auto-continue nudges 0–64, API timeouts 1000–300000 ms, opencode retries 0–10), so a typo cannot freeze the agent with a year-long timer.
