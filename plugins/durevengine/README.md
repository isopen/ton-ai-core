# durevengine

TypeScript plugin for TON AI Core backed by the `durev-core` Rust engine. The engine is provider-agnostic: all chat and model discovery goes through an injected `ChatProvider` from provider plugins such as `@ton-ai/cloudru` or `@ton-ai/gigachat`. No provider URLs or model catalogs live here.

## Build

```text
npm run build:all -w @ton-ai/durevengine
```

`build:all` rebuilds TypeScript, the native binary and the WebAssembly core, then runs `check:artifacts`. `npm pack` also runs `check:artifacts` through `prepack`, so a tarball can never ship a stale native binary, stale WASM or stale `dist`.

Individual steps:

```text
cargo build --release --manifest-path plugins/durevengine/rust/Cargo.toml
wasm-pack build plugins/durevengine/rust --target web --out-dir ../wasm --out-name durev_wasm -- --no-default-features --features wasm
npm run build:ts -w @ton-ai/durevengine
```

Release binary lands at `plugins/durevengine/rust/target/release/durev`.

The WebAssembly build covers the pure core (diff stat and codecs). It is optional for the agent runtime but is shipped in the package, so it is rebuilt together with the native binary.

## Secret guard scope

`.env` files are protected for `read`, `write`, `edit`, `grep`, the native patch tool and the bash guard. The bash guard decodes shell escapes, `chr(...)` chains and `String.fromCharCode(...)` before matching, but it stays a text heuristic: it is not an OS sandbox and cannot stop every possible obfuscation. Treat approved `bash` as code execution with the user's privileges.

## Provider injection

The host registers a provider plugin, activates it, and passes the adapter as `chatProvider` in the engine config. Models Dev is the default provider when no provider is selected explicitly. Cloud.ru, GigaChat and Hugging Face are available as explicit alternatives.

```ts
import { DurevcodePlugin } from '@ton-ai/durevengine';

const plugin = new DurevcodePlugin({
  chatProvider,
  chatProviderName: 'cloudru',
  storePath: '~/.local/share/durev-radar/durev.db',
});

await plugin.analyze({ diffText });
await plugin.chat([{ role: 'user', content: 'hi' }]);
await plugin.createSession('/repo');
await plugin.requestPermission(session, 'write', 'notes/a.txt');
await plugin.runGatedTool('/repo', session, permId, 'write', ['notes/a.txt', 'hi']);
```

If no `ChatProvider` is injected, chat and model calls fail with `MissingChatProviderError` instead of falling back to a hardcoded HTTP client. Search endpoints are supplied by the host via `searchEndpoints`; the engine contains no search API URLs.

## Events and SSE

`subscribeEvents(handler)` delivers engine events in process. On activation the plugin also starts a local HTTP SSE endpoint and `eventStreamUrl()` returns its URL (`http://127.0.0.1:<port>/api/event` by default). Each frame carries a monotonic `id:` and `data: <JSON BackendServerEvent>`, matching the event shapes used by the in-process subscription; the stream sends periodic `: ping` comments and closes open connections on `onDeactivate()`/`shutdown()`.

The endpoint is enabled by default on `127.0.0.1` with an ephemeral port. Configure it with `eventServerEnabled`, `eventServerHost`, `eventServerPort`, `eventServerToken` and `eventServerMaxClients` in the plugin config, or `DUREVENGINE_EVENT_SERVER=0`, `DUREVENGINE_EVENT_HOST`, `DUREVENGINE_EVENT_PORT`, `DUREVENGINE_EVENT_TOKEN` and `DUREVENGINE_EVENT_MAX_CLIENTS` in the environment. A non-loopback host is refused unless a token is configured; clients authenticate with `Authorization: Bearer <token>`, `X-DurevEngine-Token` or `?token=`, and `eventStreamHeaders()` returns the bearer header for in-process callers. `GET /api/event?sessionID=<id>` filters the stream to one session, and `Last-Event-ID` (or `?lastEventID=`) replays up to 2000 missed buffered events. Event ids carry a per-server epoch prefix (`<epoch>-<seq>`), so a client reconnecting after a server restart receives a `durevengine.resync` marker instead of a mismatched replay; the response also reports `X-DurevEngine-Epoch`, `X-DurevEngine-Replay-Count` and `X-DurevEngine-Resync` (`epoch` or `gap`). New connections start live unless they send `Last-Event-ID: 0`.

The server caps concurrent clients (default 64) and drops slow clients whose write buffer exceeds 4 MB. If the server cannot listen, activation continues without SSE and callers fall back to polling. DurevCode consumes this stream with reconnect backoff and resumes from the last event id while its polling loop stays active for reconciliation as the fallback.

## Agent mode with any model

`runAgent()` is the full agent loop: it sends tool schemas to the provider, executes calls, feeds results back and continues until the model finishes. Two tool transports are supported:

- **Native** (`tool_calls` / `function_call`) for providers that implement them, e.g. Cloud.ru and GigaChat.
- **Text protocol** for models/providers that ignore `tools` (local Hugging Face pipelines and plain OpenAI-compatible endpoints). A provider declares `nativeTools: false`, or the host sets `toolMode: 'text'`; DurevEngine then injects tool schemas and an explicit `<tool>{"name":"...","arguments":{...}}</tool>` protocol into the system prompt, parses calls from the reply and returns results as `<tool_result id="..." name="...">...</tool_result>`. Tool markup is stripped from user-visible text and from streamed deltas.

`toolMode` accepts `auto` (default: native unless the provider says otherwise, but still parses text calls as a fallback), `native` and `text`. Override it per run through `AgentRunOpts.toolMode` or globally through `DurevcodeConfig.toolMode`. No model-specific prompt hacking is required.

## Stores

Two backends, same CLI output. The extension decides:

- flat file (any other extension): `S/E/P/Q/T` tab-separated lines
- SQLite (`.db`, `.sqlite`, `.sqlite3`): WAL mode, indexed tables

Gated permission consumption (`tool-run`) requires SQLite. When the plugin is configured with a flat-file `storePath`, permissions, questions and todos use the in-process implementation; sessions and events still use the flat store. Use `.db` if you need approvals that are consumed exactly once across processes.

The TypeScript `EngineStore` uses SQLite (`node:sqlite`) in WAL mode at the configured state path (`engine.json`), with `sessions` and `events` tables indexed per session and a `meta` table for the id counter. Event appends are coalesced until the debounce flush or shutdown, table compaction keeps the last 1200 events per session when the count reaches twice that limit, and periodic WAL checkpoints copy the database to `engine.json.bak`. Legacy JSON snapshots plus `<state>.events/<session>.jsonl` journals are migrated automatically on first open (corrupt/truncated journal lines are skipped and counted, and live journal files can rebuild sessions if the legacy JSON is unreadable); a damaged SQLite main file falls back to the `.bak` copy and quarantines the corrupt file. `storeInfo().recovery` / `recoveryInfo()` expose migration, recovery, corrupt-file and skipped-line diagnostics for `/doctor`.

## CLI

```text
durev --version
durev session-create <store> <dir> [model]
durev session-list <store>
durev event-append <store> <session> <kind> <text>
durev event-read <store> <session> [limit]
durev perm-request <store> <session> <action> <resource>
durev perm-list <store> <session>
durev perm-reply <store> <session> <id> <once|deny>
durev perm-consume <store> <id>
durev perm-drop <store> <session> <id>
durev question-ask <store> <session> <question> <opt1,opt2> [multiple 0|1]
durev question-list <store> <session>
durev question-reply <store> <session> <id> <label1,label2>
durev question-drop <store> <session> <id>
durev todo-put <store> <session> <content...>
durev todo-list <store> <session>
durev todo-done <store> <session> <position>
durev tool-read <root> <path> [limit]
durev tool-write <root> <path> <content>
durev tool-bash <root> <timeout_ms> <cmd> [args...]
durev tool-patch <root> <patchfile>
durev tool-run <store.db> <root> <session> <permid> <read|write|bash> [args...]
```

`tool-run` consumes a resolved `once` permission exactly one time and exits `4` on deny or reuse. All tool paths are confined to `<root>`.

Patch file blocks are separated by `===` lines:

```text
ADD notes/a.txt
line1
===
UPDATE notes/a.txt
line1
---
LINE1
===
DELETE notes/old.txt
===
```

Without `storePath` or without the native binary the plugin falls back to equivalent in-memory TypeScript implementations.

`agents/durevcode` embeds this plugin as a chat engine and does not pass `storePath` or `fallbackOnly`, so the Rust store, its permissions database, and the native `tool-run` gate are inactive there; the agent uses the TypeScript paths and its own OpenCode session permissions instead.

## Tests

```text
cargo test --manifest-path plugins/durevengine/rust/Cargo.toml
npx jest plugins/durevengine/tests
```

## Telegram companion agent

The Telegram companion agent lives in `agents/durevcode`; this plugin remains the durable store for chat sessions.
