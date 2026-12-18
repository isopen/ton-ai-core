# tgs-gallary

Telegram Serverless Mini App gallery for animated TGS emoji. The page is an
[Atom](../../plugins/atom) UI running on the `@ton-ai/core` `BaseAgent`, and it
renders every emoji with the Rust/WASM renderer from the
[tgs plugin](../../plugins/tgs) — the same bit-exact build the benchmarks use.

`npm run deploy` uploads the page **and** the emoji shards + wasm together: it
runs the npm `predeploy` hook first, which regenerates everything under `app/`
(`scripts/sync.mjs`) and verifies it is isolate-clean.

## Layout

```text
agents/tgs-gallary/
  app/index.html           # Mini App shell
  app/app.js               # Atom UI + GalleryAgent (BaseAgent) + wasm playback
  app/gallery-core.js      # pure pagination helpers (unit-tested)
  app/styles.css
  app/vendor/ton-ai-core/  # GENERATED @ton-ai/core ESM (agent framework)
  app/vendor/atom/         # GENERATED @ton-ai/atom ESM + browser logger stub
  app/vendor/tgs/          # GENERATED tgs_wasm.js + tgs_wasm_bg.wasm
  app/fixtures/            # GENERATED manifest.js + data/shard-*.bin
  tgcloud/handlers/message.js       # /start: widget card or Open button
  tgcloud/endpoints/fixtureStats.js # skill: server-side fixture inventory
  tgcloud/lib/             # GENERATED isolate tree (core + fixtures.js)
  tgcloud/lib/widget.js    # hand-written, tracked widget HTML builder
  scripts/sync.mjs         # builds the generated trees under app/ and tgcloud/lib/
  scripts/check-clean.mjs  # fails on Node/npm imports in cloud modules
  tgcloud.jsonc            # static: app/, spa
```

Sources of truth:

- agent framework — `packages/core/src`
- UI framework — `plugins/atom/src`
- renderer — `plugins/tgs/src/rust/wasm/tgs_wasm.js` + `tgs_wasm_bg.wasm`
  (build it with `plugins/tgs/src/rust/build.sh` if the file is missing)
- emoji packs — `TGS_FIXTURES_DIR` (default `~/Documents/tgs_data`), one folder
  per pack with `.tgs` files; `manifest.jsonl` there is only read for sticker
  labels and is not copied

`sync` compiles core and Atom straight from their sources to ESM, pins every
generated file with source/dist hashes, copies the wasm pair, packs every emoji
(`.tgs` only) into ~2 MiB shards under `app/fixtures/data/`, and writes
`app/fixtures/manifest.js` (+ the isolate-side `tgcloud/lib/fixtures.js`). No
JSON is written under `app/fixtures/`. Nothing under `app/vendor/`,
`app/fixtures/` or `tgcloud/lib/` is committed.

Files whose paint colors are all fully transparent are rendered frame by frame
with the same wasm build; if every frame is empty they are skipped and listed in
`EMPTY` instead of shipping blank cells. The current corpus has 10 such stubs,
all byte-identical 421 B placeholders in `EmojiStatus`.

Shards exist because tgcloud allows at most **1000 files per static version**;
the raw corpus is ~16.6k `.tgs` files. Packing keeps the deployed tree at ~209
files while the browser still loads individual emoji by offset. `BUILD` hashes
both the corpus bytes and the shard layout, so a changed packing invalidates the
`?v=` cache.

## What the page does

- loads the generated `fixtures/manifest.js` and fetches the 1–3 shards a page
  needs, caching up to 16 of them in memory;
- pagination: any `1–500` per page (default **50**), first/prev/next/last and a
  page number input, range indicator;
- cell size is a free `32–320` px number input (default **64**), playback cap 15/30/60 fps (each
  emoji plays at its own `fr`);
- search across sticker, pack name and file id, with the match count in the
  header;
- “Group by pack” turns the grid into per-folder sections on the current page;
- each cell shows a unique name (sticker character when known, otherwise
  `Pack 01`, `Pack 02`, …) with live `load` and `render` timings stacked under
  it;
- click an emoji to pause/resume it, plus a “Pause all” button;
- switch the whole grid between the `tgs` and `tlottie` WASM renderers; the
  tlottie binary is downloaded from a pinned upstream commit during `sync`
  and verified by its sha256;
- emoji that render no visible pixels are filtered out at build time and counted
  as `empty skipped` in the header (the live “no visible layers” state remains
  for anything that slips through);
- calls the `fixtureStats` skill inside Telegram and shows the server-side
  inventory next to the local one (silently skipped outside Telegram).

## Benchmark pages

- `/bench-packs` — pick packs (filter, All / None / Rand 5). The **Whole packs**
  toggle is active by default and renders every emoji from the selected packs;
  turn it off to apply the `per pack` cap (default **50**, max 500). Any positive
  render size in px (default **64**) and frames per file can be set, then both
  WASM backends are compared on the selected files. The metric buttons
  (`load` / `parse` / `render`) narrow the comparison to the selected phases;
  with none active the default engine basis (parse+render) is used.
- `/bench-all` — the same comparison over every emoji in the corpus.
- Both pages run directly in the browser from the deployed shards: no Node-side
  preprocessing and no prepared benchmark results.
- Per backend the page measures shard fetch, gunzip, WASM parse, total load,
  frame median/p95, render FPS (`1000 / median frame time`, capped at 240), page
  FPS from `requestAnimationFrame`, plus frame and error counts. Each file is
  timed with at least 16 render calls (cyclic over its frames) so the interval
  stays measurable even when the browser coarsens `performance.now()`; a zero
  result is shown as `0.00 ms`, and `—` is reserved for missing values.
- Results include a per-pack table and per-file win/loss counts for `tgs` vs
  `tlottie`. The shard memory cache is cleared before each backend so parse
  timings are comparable.
- A run shows progress with a working Cancel button. The **Run benchmark** button
  goes through the installed `window.__TGS_BENCH__.run()` API, so UI runs are
  registered in the same monitor as CLI runs.
- Navigation between the gallery, bench pages and Runs happens inside the app
  (`pushState`), so opening Runs mid-benchmark does not abort it: progress keeps
  updating, Cancel still works, and returning to the bench page restores the
  live progress and result. A re-mounted bench page subscribes to
  `__TGS_BENCH__.subscribe()`, so the progress bar keeps moving after the trip
  to Runs instead of freezing on the last hook state of the unmounted page.
- `/bench-monitor` — live list of active and recent runs, polled every 2 s. Each
  row shows the source, creation time, config, current backend and progress,
  elapsed time, medians, win/loss count and errors. The full creation timestamp
  is in the `title` of the creation cell. **Cancel** requests a stop;
  **Clear history** deletes every run visible in the list (own and shared CLI
  rows, including active ones) after confirmation, and never touches another
  signed-in user's runs. Below 800 px the rows become labelled cards, so a Mini
  App never needs to scroll the table sideways.
  - Opened as a Telegram Mini App: runs are mirrored to the cloud registry, so
    both UI and CLI runs appear and can be cancelled across clients.
  - Opened as a plain website: `Serverless.call` cannot work without signed
    `initData` (the platform rejects the call and the SDK throws
    `WebAppServerlessInitDataUnavailable` locally). The monitor automatically
    switches to a browser-local registry (`localStorage`), so every run started
    from this site is still listed with full progress and cancellation. Cloud
    runs become visible when the page is opened from Telegram.
  - Clicking the row, its run id or **Report** toggles the detailed report;
    clicking the same row again collapses it. It contains per-frame
    stages (median/p95/average for render, unpack, parse and fetch), frames,
    errors, load time, environment, warnings and a per-pack comparison. The
    report is created by `app/bench-detail.js`, capped at 12 KB (20 packs,
    10 warnings) and stored separately from `list()`; the endpoint exposes it
    through the `detail` action only to the run owner (CLI rows are shared).
    Runs finished before this update open with a short "no saved breakdown"
    note. The panel closes with **Close**; the run id is a focusable button
    with `aria-expanded` for keyboard users.
- An interrupted UI run is never left as a live zombie. Every registry read
  (`status`, `list`, `cancel`, `resume`) and every in-chat widget read first
  applies a watchdog: a `running` UI row without a heartbeat for 60 s is finalized
  as `cancelled` with the sentinel error
  `interrupted: Mini App closed; reopen to resume`. A CLI row uses a separate
  15-minute budget and the sentinel `interrupted: CLI process stopped`, so a live
  CLI run is never cut off by a reader poll. The page sends a dedicated,
  coalesced `heartbeat` every 2 s (one in-flight cloud write per lane, newest
  payload wins) and repeats it immediately after SPA navigation, `pageshow` and
  `visibilitychange`: mobile WebViews can drop an in-flight `Serverless.call`
  when the route changes, which used to age the row past a 20 s budget and make
  the monitor reap a live run. The heartbeat timer is not driven by
  `requestAnimationFrame`, and only the newest samples are persisted on
  `pagehide`: Telegram WebViews fire `pagehide` even when the Mini App comes back
  from bfcache, so it must not mark a live run as interrupted. The Runs page is
  an observer only: it never auto-resumes a row, so watching progress cannot
  start a second runner.
  An explicit Cancel from the chat writes `cancelled from chat` and is never
  resumable — including when it arrives just after the watchdog. The page polls
  `status` on its own short-timeout lane, so a stop request aborts the benchmark
  even while a progress or heartbeat call is hung on a cloud outage. This is the
  same cancel path in the Mini App and in the headless CLI: the CLI only injects
  its authenticated cloud transport into the page. `finish` retries through a
  longer exponential backoff so the row does not stay `stopping…` after the
  process exits. Late heartbeats and late finishes from a reaped row are ignored;
  the runner keeps its checkpoint and resumes instead of finishing into a dead
  row. Repeated `start` calls never reset an active row, and `list`/`clear` are
  scoped to the caller (CLI rows stay public).
- Reopening the Mini App finds an interrupted UI row with a matching local
  checkpoint, shows a toast, and continues the same `runId` from the last
  completed file. Per-file samples (`fetch`, `unpack`, `parse`, `render`,
  backend init time and page FPS) are kept in `localStorage` in a compact array
  format, so the final report and comparison are rebuilt from both sessions.
  A normal finish or a user cancel clears the checkpoint. A page returning from
  bfcache resumes the same way.

## Headless benchmark CLI

The same measurements can be started from a shell. The CLI opens the deployed
app in headless Chrome, calls its browser API and writes the full JSON report to
**stdout**; progress and a one-line summary go to **stderr**.

This is the canonical way to benchmark `tgs`: run against the deployed Telegram
Cloud app via `npm run bench:tgs` (or `window.__TGS_BENCH__` from the browser).
Ad-hoc local CDP probes are not used for reported numbers. The API can be
updated and redeployed when the benchmark needs to change.

```bash
npm run bench:tgs -- --mode all --px 64

npm run bench:tgs -- --mode packs --packs PackName --backends tgs \
  --px 128 --limit 20 --out /tmp/tgs-report.json

npm run bench:tgs -- --print-config --mode all --px 128
```

Options: `--url`, `--mode all|packs`, `--packs a,b`, `--whole-packs` /
`--no-whole-packs`, `--per-pack`, `--limit`, `--px`, `--frames`, `--samples`,
`--backends tgs,tlottie`, `--label`, `--config <file.json>`, `--out`, `--compact`,
`--timeout`, `--chrome`, `--no-headless` (show the browser), `--port` (pin the
CDP port), `--no-registry` (do not register the run), `--print-config` and
`--help`.

Every CLI run is registered in the cloud table **before** Chrome starts, so it
is visible on `/bench-monitor` immediately with its `runId`. The same page that
runs the Mini App benchmark is the only progress writer in both modes: the CLI
injects its cloud transport via a CDP binding, and `bench-api.js` reports
progress, heartbeat, cancel and finish through one code path. The reporter
publishes an immediate starting snapshot and then every 3 s, so the row moves
while WASM and fixtures are still loading. The CLI transport allows four
startup writes at least 3 s apart, then one write every 30 s (`tgcloud run`
itself costs ~2.8 s, so a faster steady tick risks 429s); status reads for
cancellation are never throttled. Progress counts both engines
(`total = files × backends`); the monitor shows a travelling indeterminate bar
until the first checkpoint and jumps to 100% as soon as the last engine's last
file is reported. Open the monitor from the Telegram Mini App to watch a CLI run
and press **Cancel** — the page aborts its own benchmark on the next status poll
and the row ends in state `cancelled`. Registry failures are warnings in the
JSON report and never abort a benchmark.

The default `--url` is the deployed app. The CLI requires the browser API
described below, so deploy the updated app (`npm run deploy`) before using it
against Telegram Cloud; an older deployment fails with an explicit hint.

## Browser measurement API

`app/bench-api.js` installs `window.__TGS_BENCH__` on every route. Both the
benchmark pages and the CLI use it, so the measurement code has one source of
truth.

```js
const api = window.__TGS_BENCH__;
const config = api.normalizeConfig({ mode: 'all', px: 64 });
const files = api.selectFiles(config);
const report = await api.run({ mode: 'all', px: 64, frames: 12 });

api.status;
api.cancel();
```

`run()` resolves to a JSON-serializable report with `schema`, `version`,
`runId`, `source`, `config`, `environment`, `startedAt`, `finishedAt`,
`durationMs`, `cancelled`, `files`, `backends` (per-file and per-pack samples for
each backend), `comparison` (wins/losses, median advantage, per-pack rows) and
`warnings`. `run(input, hooks)` also accepts `onStage`, `onProgress`,
`onCheckpoint`, `onBackend`, `clearShardCache` and `warnings` for embedded
callers. Passing an `AbortSignal` as `input.signal` cancels the run. `api.cancel()`
is a user cancel; `api.interrupt()` is the internal `pagehide` path: it only
flushes the newest checkpoint and leaves the watchdog to decide whether the page
is really gone. `run({ ...config,
runId, source: 'ui', resume: checkpoint })` continues an interrupted run.

`installBenchApi(target, registry)` accepts a reporter with `start`, `resume`,
`progress`, `status`, `finish`, `list`, `cancel` and `clear`. The app installs the Telegram
implementation from `app/bench-registry.js`; the CLI uses the same endpoint via
`tgcloud run endpoints/benchRegistry`. The cloud schema lives in
`tgcloud/schema.js` (`bench_runs`) and the endpoint in
`tgcloud/endpoints/benchRegistry.js`; after changing the schema run
`npx tgcloud migrate --yes` in this directory.

### Report webhook

Every finished run can also be POSTed to an external receiver. In a private
chat with the bot:

```
/bench_hook https://hooks.example.com/tgs-bench [bearer-secret]
/bench_hook                 show the current receiver and last delivery status
/bench_hook test            send a bench.ping event
/bench_hook off             disable delivery
```

The receiver gets `application/json` with `event: bench.finished`, the run id,
label, source, state, headline comparison and the same bounded report as the
monitor's **Report** panel. `Authorization: Bearer <secret>`,
`X-TGS-Bench-Event` and `X-TGS-Bench-Run` headers are set when a secret was
configured. Only https URLs without credentials or private/local addresses are
accepted (`tgcloud/lib/bench-webhook.js`); the URL is the trust anchor because
the SDK follows redirects. The hook is global (`ownerId = 0`) so CLI runs are
delivered too.

Delivery never blocks the benchmark: `finish` writes a row into
`bench_webhook_outbox`, and the next endpoint or handler invocation drains due
rows through `sdk.fetch`, with retries at 1 s / 5 s / 30 s / 2 min / 10 min and
a final `failed` state. Successful rows are deleted; `/bench_hook` reports the
last HTTP status or error. The new `bench_webhooks` and `bench_webhook_outbox`
tables require `npx tgcloud migrate --yes`.

Reports saved before this feature can be attached to an existing CLI row with
the CLI-only `attachDetail` action of `benchRegistry`; the payload goes through
the same 12 KB bound as a live `finish`, and browser callers cannot write it.

## Telegram widget

In a private chat `/start` first tries a [Telegram widget](https://core.telegram.org/bots/widgets)
(Bot API 10.4 `sendWidget`): a card with the corpus stats, a few pack chips and
an **Open gallery** button. The widget is built in `tgcloud/lib/widget.js`; its
HTML is self-contained (inline CSS/JS, no network, well under the 32 KB / 4 KB
compressed limits), so it can only preview the gallery. The button calls
`TelegramWidget.openLink(APP_URL)` and opens the Mini App in the in-app browser.

Telegram disabled widgets for general bots in production on 2026-11-13, so
`sendWidget` currently fails with `INPUT_MEDIA_WIDGET_NOT_ALLOWED`
([telegram-bot-api#947](https://github.com/tdlib/telegram-bot-api/issues/947)).
The handler then sends the HTML teaser from `galleryTeaser()` with the same
numbers and an **Open gallery** button, and remembers the failure for the
lifetime of the isolate so it does not probe on every `/start`. When Telegram
restores access, the widget path starts working again without a code change.

Groups, and bots on an older Bot API, get the same teaser message with a URL
button. The widget path is guarded by `message.chat.type === 'private'` because
production widgets are only allowed in the bot's private chat.

## In-chat bench monitor

`/bench` in a private chat sends a second, interactive widget built in
`tgcloud/lib/bench-widget.js`. It shows up to four recent runs from the same
`bench_runs` table as `/bench-monitor`: CLI rows (`ownerId = 0`) are visible to
everyone, Mini App rows only to the user who opened the chat. Running rows show
`done / total` and a progress bar; finished rows show both medians and
wins/losses. The buttons are **Refresh**, **Next**, **Cancel** (only for a
running row) and **Runs**, which opens `/bench-monitor`.

The compact state is kept in `chat_data` and in the answer to every
`TelegramWidget.request()` (`handlers/widget_query.js`), so a widget redraws
immediately and still has its state after a reload. The data commands are
`refresh:<id>`, `next:<id>` and `cancel:<id>`; all are treated as untrusted and
validated against the rows this user may see. Cancel sets the same
`cancel_requested` flag as the Mini App, so the running benchmark stops through
its normal progress poll. Query answers use `answerWidgetQuery` and state is
pushed with `editMessageWidgetData` (Bot API 10.4).

Because `sendWidget` is blocked for general bots in production, `/bench` falls
back to an HTML message with an inline keyboard (`handlers/callback_query.js`).
The fallback uses the same state and commands, so progress, Next, Cancel and the
Runs link work there too. In groups the `web_app` link degrades to a normal URL.
The widget is never auto-created: send `/bench` explicitly.

## Local checks

```text
npm run sync -w @ton-ai/tgs-gallary     # regenerate app/vendor, app/fixtures, tgcloud/lib
npm run check -w @ton-ai/tgs-gallary    # isolate-clean scan
npx jest agents/tgs-gallary/tests/
```

If the emoji packs live somewhere else:

```text
TGS_FIXTURES_DIR=/path/to/tgs_data npm run sync -w @ton-ai/tgs-gallary
```

Local preview without deploying (static server, no cloud):

```text
cd agents/tgs-gallary
npx http-server app -p 8080     # or: python3 -m http.server 8080 -d app
```

## Deploy

```text
cd agents/tgs-gallary
npx tgcloud login        # once, token prompt
npm run deploy           # predeploy: auto-version + sync + check, then tgcloud push app/ (emoji packs included)
```

`npm run deploy` is the supported path: plain `npx tgcloud push` skips the npm
lifecycle, so run `npm run sync` yourself first if you use it directly.

The first push prints the Mini App URL. Put it into `APP_URL` in
`tgcloud/handlers/message.js`, deploy again so `/start` carries the Open button,
and set the same URL as the Mini App URL in BotFather.

> One bot hosts one serverless app. Log in with a token for a bot that is not
> already serving another `tgcloud` project, otherwise this push replaces that
> project's modules and static site.

Emoji shards are part of the static `app/` tree, so every push re-uploads only
the files whose hashes changed. The deployed tree is ~209 files / ~296 MB across
170 shards — under the 1000-file limit — so the first push still takes a while;
adding a pack folder to the source and running `npm run sync` is enough to
publish it on the next push.
