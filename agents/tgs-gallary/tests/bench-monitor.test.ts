import { strict as assert } from 'assert';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const APP = join(__dirname, '..', 'app');
const ROOT = join(APP, '..');
const TG = join(ROOT, 'tgcloud');
const REGISTRY = pathToFileURL(join(APP, 'bench-registry.js')).href;
const REPORT = pathToFileURL(join(APP, 'bench-report.js')).href;
const CLI = join(ROOT, 'scripts', 'bench.mjs');

function runModule(lines: string[]): string {
    return execFileSync(process.execPath, ['--input-type=module', '-e', lines.join('\n')], {
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
    }).trim();
}

function read(path: string): string {
    return readFileSync(path, 'utf8');
}

describe('cloud benchmark monitor', () => {
    test('the cloud registry is wired from schema to endpoint, UI and CLI', () => {
        const schema = read(join(TG, 'schema.js'));
        const endpoint = read(join(TG, 'endpoints', 'benchRegistry.js'));
        const api = read(join(APP, 'bench-api.js'));
        const cli = read(CLI);
        const bridge = read(join(ROOT, 'scripts', 'bench-registry.mjs'));
        const local = read(join(APP, 'bench-registry-local.js'));

        assert.ok(schema.includes("table('bench_runs'"), 'runs are persisted in a cloud table');
        assert.ok(schema.includes('cancelRequested'), 'cancel requests survive between promises and polls');
        for (const action of ['start', 'resume', 'progress', 'status', 'finish', 'detail', 'cancel', 'list', 'clear']) {
            assert.ok(endpoint.includes("'" + action + "'"), 'endpoint supports ' + action);
        }
        assert.ok(endpoint.includes('initData required'), 'browser calls require verified init data');
        assert.ok(endpoint.includes('ctx.cli'), 'CLI calls are marked through tgcloud run --ctx');
        assert.ok(api.includes('CANCEL_POLL_MS'), 'the browser runner polls for remote cancellation');
        assert.ok(api.includes("const lifecycle = resume ? 'resume' : 'start'") && api.includes("emit('finish'"),
            'runner reports its lifecycle, including a resumed start');
        assert.ok(api.includes("sendProgress({ id: runId, backend: '', done: status.done, total: status.total }, warnings)"),
            'the shared reporter publishes starting totals before the first file');
        assert.ok(api.includes('const PROGRESS_TIMER_MS = 3000;') && api.includes('progressTimer = setInterval('),
            'the shared reporter refreshes progress while WASM and fixtures load');
        assert.ok(cli.includes('--no-registry'), 'CLI can opt out of the registry');
        assert.ok(cli.includes("Runtime.addBinding") && cli.includes('CLI_BRIDGE_SEND')
            && cli.includes('__TGS_BENCH_CLI_CALL__'),
        'CLI injects its registry transport into the page instead of running a second reporter');
        assert.ok(!cli.includes('__TGS_BENCH_NO_REGISTRY__ = true'),
            'the in-page reporter is no longer disabled for CLI runs');
        assert.ok(/emit(?:WithRetry)?\('finish'/.test(cli), 'CLI closes its run even on failure');
        assert.ok(schema.includes("detail: json('detail')"), 'the bounded report has its own column');
        assert.ok(endpoint.includes("action === 'detail'"), 'the endpoint serves reports on demand');
        assert.ok(endpoint.includes('detailOf(summary.detail)'), 'the endpoint re-checks an incoming report');
        assert.ok(cli.includes('detail: makeDetail(report)'), 'CLI stores a report with every finish');
        assert.ok(api.includes('detail: makeDetail(report)'), 'UI stores a report with every finish');
        assert.ok(local.includes('row.detail = summary.detail'), 'the local mirror persists reports too');
        assert.ok(bridge.includes('endpoints/benchRegistry'), 'CLI uses the same endpoint as the Mini App');
        assert.ok(!/from\s+['"]ws['"]/.test(bridge), 'no new runtime dependency for the bridge');
    });

    test('finished runs can be delivered to a configured webhook', () => {
        const schema = read(join(TG, 'schema.js'));
        const endpoint = read(join(TG, 'endpoints', 'benchRegistry.js'));
        const hook = read(join(TG, 'lib', 'bench-webhook.js'));
        const snapshot = read(join(TG, 'lib', 'bench-snapshot.js'));
        const message = read(join(TG, 'handlers', 'message.js'));

        assert.ok(schema.includes("table('bench_webhooks'"), 'webhook settings are persisted');
        assert.ok(schema.includes("table('bench_webhook_outbox'"), 'failed deliveries are retried from a durable outbox');
        assert.ok(hook.includes("parsed.protocol !== 'https:'"), 'only https receivers are accepted');
        assert.ok(hook.includes('isPrivateHost'), 'private addresses are rejected');
        assert.ok(hook.includes('RETRY_DELAYS_MS'), 'delivery uses bounded exponential backoff');
        assert.ok(hook.includes("'X-TGS-Bench-Run'"), 'receivers can identify the run');
        assert.ok(endpoint.includes('enqueueWebhook({'), 'finish snapshots a report for delivery');
        assert.ok(endpoint.includes('await drainWebhooks()'), 'endpoint traffic drives retries');
        assert.ok(snapshot.includes('await drainWebhooks()'), 'chat traffic drives retries too');
        assert.ok(message.includes("'/bench_hook'"), 'the bot exposes a webhook command');
        assert.ok(message.includes("arg === 'test'"), 'delivery can be verified from the chat');
        assert.ok(endpoint.includes("'attachDetail'"), 'older CLI reports can be attached after the fact');
    });

    test('browser registry sends actions through Telegram.Serverless.call', () => {
        const stdout = runModule([
            `import { callRegistry, createBrowserRegistry, registryAvailable } from ${JSON.stringify(REGISTRY)};`,
            'const calls = [];',
            'globalThis.window = { Telegram: { WebApp: { initData: "test-init-data", Serverless: { call(name, payload, cb) { calls.push({ name, payload }); cb(null, { ok: true, rows: [{ id: "r1" }] }); } } } } };',
            'const available = registryAvailable();',
            'const registry = createBrowserRegistry();',
            'await registry.start({ id: "r1", source: "ui" });',
            'await registry.progress({ id: "r1", done: 3, total: 10 });',
            'const status = await registry.status("r1");',
            'const rows = await registry.list();',
            'await registry.cancel("r1");',
            'await registry.clear();',
            'console.log(JSON.stringify({ available, calls, rows: rows.length }));',
        ]);
        const result = JSON.parse(stdout);
        assert.equal(result.available, true);
        assert.deepEqual(result.calls, [
            { name: 'benchRegistry', payload: { action: 'start', id: 'r1', source: 'ui' } },
            { name: 'benchRegistry', payload: { action: 'progress', id: 'r1', done: 3, total: 10, source: 'ui' } },
            { name: 'benchRegistry', payload: { action: 'status', id: 'r1', source: 'ui' } },
            { name: 'benchRegistry', payload: { action: 'list', source: 'ui' } },
            { name: 'benchRegistry', payload: { action: 'cancel', id: 'r1', source: 'ui' } },
            { name: 'benchRegistry', payload: { action: 'clear', source: 'ui' } },
        ]);
        assert.equal(result.rows, 1);
    });

    test('the CLI transport uses the same registry with a cli source and no init data', () => {
        const stdout = runModule([
            `import { createBrowserRegistry } from ${JSON.stringify(REGISTRY)};`,
            'const calls = [];',
            'const call = (payload) => {',
            '  calls.push(payload);',
            '  return Promise.resolve({ ok: true, state: "running" });',
            '};',
            'const registry = createBrowserRegistry({ source: "cli", call });',
            'await registry.start({ id: "r1", source: "cli" });',
            'await registry.progress({ id: "r1", done: 3, total: 10 });',
            'const status = await registry.status("r1");',
            'console.log(JSON.stringify({ source: registry.source, calls, state: status.state }));',
        ]);
        const result = JSON.parse(stdout);
        assert.equal(result.source, 'cli');
        assert.equal(result.state, 'running');
        assert.deepEqual(result.calls, [
            { action: 'start', id: 'r1', source: 'cli' },
            { action: 'progress', id: 'r1', done: 3, total: 10, source: 'cli' },
            { action: 'status', id: 'r1', source: 'cli' },
        ]);
    });

    test('UI runs are kept locally when the site is opened without Telegram init data', () => {
        const stdout = runModule([
            'import { createRequire } from "node:module";',
            `const require = createRequire(${JSON.stringify(join(ROOT, 'probe.cjs'))});`,
            'const { JSDOM } = require("jsdom");',
            'const dom = new JSDOM("<div></div>", { url: "https://app9208241906.tgcloud.ai/" });',
            'globalThis.window = dom.window;',
            'globalThis.localStorage = dom.window.localStorage;',
            'let calls = 0;',
            'window.Telegram = { WebApp: { initData: "", Serverless: { call() { calls++; throw new Error("WebAppServerlessInitDataUnavailable"); } } } };',
            `const { createBrowserRegistry, registryMode } = await import(${JSON.stringify(REGISTRY)});`,
            'const mode = registryMode();',
            'const registry = createBrowserRegistry();',
            'await registry.start({ id: "local-1", source: "ui", config: { mode: "packs", px: 64 }, files: 4, total: 4 });',
            'await registry.progress({ id: "local-1", backend: "tgs", done: 2, total: 4 });',
            'const before = await registry.status("local-1");',
            'await registry.cancel("local-1");',
            'const after = await registry.status("local-1");',
            'await registry.finish({ id: "local-1", state: "done", summary: { files: 4, durationMs: 900, comparison: { tgsMedianMs: 0.3, tlottieMedianMs: 0.5, wins: 3, losses: 1, faster: "tgs" } } });',
            'const rows = await registry.list();',
            'console.log(JSON.stringify({ mode, calls, before, after, rows, stored: (localStorage.getItem("tgs-bench-runs-v1") || "").length }));',
        ]);
        const result = JSON.parse(stdout);
        assert.equal(result.mode, 'local');
        assert.equal(result.calls, 0, 'no Serverless call must be attempted without init data');
        assert.equal(result.before.cancelRequested, false);
        assert.equal(result.after.cancelRequested, true);
        assert.equal(result.rows.length, 1);
        assert.equal(result.rows[0].state, 'done');
        assert.equal(result.rows[0].done, 2);
        assert.equal(result.rows[0].tgsMs, 0.3);
        assert.ok(result.stored > 0, 'the run is persisted in the browser');
    });

    test('reports carry the run id and source used by the monitor', () => {
        const stdout = runModule([
            `import { makeReport } from ${JSON.stringify(REPORT)};`,
            'const report = makeReport({ runId: "run-1", source: "cli", config: { label: "x" }, fileCount: 2, results: {}, environment: {}, startedAt: "a", finishedAt: "b", durationMs: 3 });',
            'console.log(JSON.stringify({ runId: report.runId, source: report.source, schema: report.schema }));',
        ]);
        assert.deepEqual(JSON.parse(stdout), { runId: 'run-1', source: 'cli', schema: 'tgs-bench/2' });
    });

    test('the monitor renders a live row and can request cancellation', () => {
        const stdout = runModule([
            'import { createRequire } from "node:module";',
            `const require = createRequire(${JSON.stringify(join(ROOT, 'probe.cjs'))});`,
            'const { JSDOM } = require("jsdom");',
            'const dom = new JSDOM(\'<div id="monitor"></div>\');',
            'globalThis.window = dom.window;',
            'globalThis.document = dom.window.document;',
            'globalThis.Element = dom.window.Element;',
            'globalThis.HTMLElement = dom.window.HTMLElement;',
            'globalThis.Node = dom.window.Node;',
            'globalThis.Text = dom.window.Text;',
            'globalThis.Comment = dom.window.Comment;',
            'globalThis.SVGElement = dom.window.SVGElement;',
            'globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0);',
            'globalThis.cancelAnimationFrame = (id) => clearTimeout(id);',
            'const calls = [];',
            'window.confirm = () => true;',
            'window.Telegram = { WebApp: { initData: "test-init-data", Serverless: { call(name, payload, cb) {',
            '  calls.push(payload);',
            '  const running = { id: "abcdef12-3456", source: "cli", state: "running", config: { mode: "all", px: 64, backends: ["tgs"] }, files: 12, backend: "tgs", done: 6, total: 12, tgsMs: null, tlottieMs: null, wins: null, losses: null, createdAt: "2026-11-23T09:13:44.439Z" };',
            '  const finished = { ...running, id: "fedcba65-4321", state: "done", done: 0, total: 6, files: 6, finishedAt: new Date().toISOString(), tgsMs: 0.35, tlottieMs: 0.57, wins: 4, losses: 2 };',
            '  if (payload.action === "list") cb(null, { ok: true, rows: [running, finished] });',
            '  else cb(null, { ok: true });',
            '} } } };',
            `const { render } = await import(${JSON.stringify(pathToFileURL(join(APP, 'vendor', 'atom', 'render.js')).href)});`,
            `const { BenchMonitor } = await import(${JSON.stringify(pathToFileURL(join(APP, 'bench-monitor.js')).href)});`,
            'render(BenchMonitor, document.getElementById("monitor"));',
            'await new Promise((r) => setTimeout(r, 30));',
            'const row = document.querySelector(".monitor-row");',
            'const created = row ? row.querySelector(".monitor-created") : null;',
            'const button = row && [...row.querySelectorAll("button")].find((b) => b.textContent === "Cancel");',
            'if (button) button.click();',
            'await new Promise((r) => setTimeout(r, 10));',
            'const clear = [...document.querySelectorAll("button")].find((b) => b.textContent === "Clear history");',
            'if (clear) clear.click();',
            'await new Promise((r) => setTimeout(r, 20));',
            'const probe = {',
            '  title: document.title,',
            '  rows: document.querySelectorAll(".monitor-row").length,',
            '  config: row ? row.textContent.includes("64 px") && row.textContent.includes("12 files") : false,',
            '  progress: row ? row.textContent.includes("6/12") : false,',
            '  metricLabels: [...document.querySelectorAll(".monitor-metric")].map((el) => el.getAttribute("data-label")).join(","),',
            '  metricWrapper: Boolean(row && row.querySelector(".monitor-metrics")),',
            '  runningBar: row ? row.querySelector(".bench-bar-fill")?.style.width : "",',
            '  doneBar: document.querySelectorAll(".monitor-row")[1]?.querySelector(".bench-bar-fill")?.style.width,',
            '  createdLabel: created ? created.textContent : "",',
            '  createdTitle: created ? created.title : "",',
            '  cancelCalls: calls.filter((p) => p.action === "cancel").length,',
            '  clearAll: (calls.find((p) => p.action === "clear") || {}).all === true,',
            '};',
            'process.stdout.write(JSON.stringify(probe) + "\\n", () => process.exit(0));',
        ]);
        const result = JSON.parse(stdout);
        assert.equal(result.title, 'TGS Bench · runs');
        assert.equal(result.rows, 2);
        assert.equal(result.config, true);
        assert.equal(result.progress, true);
        assert.equal(result.runningBar, '50%');
        assert.equal(result.doneBar, '100%', 'a completed run must not show an empty progress bar');
        assert.equal(result.cancelCalls, 1);
        assert.equal(result.metricLabels, 'tgs,tlottie,wins,tgs,tlottie,wins');
        assert.equal(result.metricWrapper, true);
        assert.match(result.createdLabel, /^\d{2}\.\d{2} \d{2}:\d{2}$/, 'creation time is shown in the row');
        assert.equal(result.createdTitle, '2026-11-23T09:13:44.439Z', 'full creation timestamp is kept in the title');
        assert.equal(result.clearAll, true, 'Clear history requests a full clear');
    });

    test('clicking a run opens a detailed report and can be closed', () => {
        const stdout = runModule([
            'import { createRequire } from "node:module";',
            `const require = createRequire(${JSON.stringify(join(ROOT, 'probe.cjs'))});`,
            'const { JSDOM } = require("jsdom");',
            'const dom = new JSDOM(\'<div id="monitor"></div>\');',
            'globalThis.window = dom.window;',
            'globalThis.document = dom.window.document;',
            'for (const key of ["Element", "HTMLElement", "Node", "Text", "Comment", "SVGElement"]) globalThis[key] = dom.window[key];',
            'globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0);',
            'globalThis.cancelAnimationFrame = (id) => clearTimeout(id);',
            'const calls = [];',
            'const detail = { v: 1, config: { mode: "all", px: 64, backends: ["tgs", "tlottie"] }, files: 100, durationMs: 42000,',
            '  startedAt: new Date(Date.now() - 42000).toISOString(), finishedAt: new Date().toISOString(),',
            '  backends: [{ name: "tgs", render: { median: 0.25, p95: 0.6, avg: 0.3 }, unpack: { median: 5 }, parse: {}, fetch: {}, frames: 100, errors: 0, loadMs: 6 },',
            '    { name: "tlottie", render: { median: 0.31, p95: 0.7, avg: 0.4 }, unpack: {}, parse: {}, fetch: {}, frames: 100, errors: 0, loadMs: 7 }],',
            '  comparison: { wins: 60, losses: 40, tgsMedianMs: 0.25, tlottieMedianMs: 0.31, tgsAdvantagePct: 24, faster: "tgs" },',
            '  perPack: [{ pack: "MadEmoji", files: 50, tgsMs: 0.1, tlottieMs: 0.2, deltaPct: 100, faster: "tgs" }],',
            '  warnings: ["registry hiccup"], environment: { cores: 4, dpr: 2, userAgent: "Chrome" } };',
            'window.Telegram = { WebApp: { initData: "signed", Serverless: { call(name, payload, cb) {',
            '  calls.push(payload.action);',
            '  const run = { id: "abcdef12-3456", source: "cli", state: "done", config: { mode: "all", px: 64 }, files: 100, backend: "",',
            '    done: 100, total: 100, tgsMs: 0.25, tlottieMs: 0.31, wins: 60, losses: 40, finishedAt: new Date().toISOString() };',
            '  if (payload.action === "list") cb(null, { ok: true, rows: [run] });',
            '  else if (payload.action === "detail") cb(null, { ok: true, detail });',
            '  else cb(null, { ok: true });',
            '} } } };',
            `const { render } = await import(${JSON.stringify(pathToFileURL(join(APP, 'vendor', 'atom', 'render.js')).href)});`,
            `const { BenchMonitor } = await import(${JSON.stringify(pathToFileURL(join(APP, 'bench-monitor.js')).href)});`,
            'render(BenchMonitor, document.getElementById("monitor"));',
            'await new Promise((r) => setTimeout(r, 40));',
            'const before = document.querySelector(".monitor-detail") ? 1 : 0;',
            'const report = [...document.querySelectorAll("button")].find((b) => b.textContent === "Report");',
            'report.click();',
            'await new Promise((r) => setTimeout(r, 60));',
            'const panel = document.querySelector(".monitor-detail");',
            'const opened = {',
            '  before,',
            '  detailCalls: calls.filter((a) => a === "detail").length,',
            '  hasPanel: Boolean(panel),',
            '  text: panel ? panel.textContent : "",',
            '  selected: Boolean(document.querySelector(".monitor-row.selected")),',
            '  expanded: document.querySelector(".monitor-run-id")?.getAttribute("aria-expanded"),',
            '  tables: document.querySelectorAll(".detail-table").length,',
            '};',
            'document.querySelector(".monitor-row").click();',
            'await new Promise((r) => setTimeout(r, 40));',
            'opened.afterRowClick = document.querySelector(".monitor-detail") ? 1 : 0;',
            'opened.expandedAfterRow = document.querySelector(".monitor-run-id")?.getAttribute("aria-expanded");',
            'const reopen = [...document.querySelectorAll("button")].find((b) => b.textContent === "Report");',
            'if (reopen) reopen.click();',
            'await new Promise((r) => setTimeout(r, 60));',
            'opened.reopened = document.querySelector(".monitor-detail") ? 1 : 0;',
            'opened.detailCallsAfterReopen = calls.filter((a) => a === "detail").length;',
            'const panel2 = document.querySelector(".monitor-detail");',
            'const close = [...panel2.querySelectorAll("button")].find((b) => b.textContent === "Close");',
            'close.click();',
            'await new Promise((r) => setTimeout(r, 40));',
            'opened.afterClose = document.querySelector(".monitor-detail") ? 1 : 0;',
            'process.stdout.write(JSON.stringify(opened) + "\\n", () => process.exit(0));',
        ]);
        const result = JSON.parse(stdout);
        assert.equal(result.before, 0, 'the report stays collapsed until clicked');
        assert.equal(result.detailCalls, 1, 'the report is fetched once per click');
        assert.equal(result.hasPanel, true);
        assert.equal(result.selected, true);
        assert.equal(result.expanded, 'true');
        assert.equal(result.tables, 1);
        assert.ok(result.text.includes('0.25 ms'), 'median render time is visible');
        assert.ok(result.text.includes('60/40'), 'wins and losses are visible');
        assert.ok(result.text.includes('MadEmoji'), 'per-pack rows are visible');
        assert.ok(result.text.includes('registry hiccup'), 'warnings are visible');
        assert.equal(result.afterRowClick, 0, 'clicking the same row again collapses the report');
        assert.equal(result.expandedAfterRow, 'false');
        assert.equal(result.reopened, 1, 'the row can be expanded again');
        assert.equal(result.detailCallsAfterReopen, 2, 'each expansion loads the report again');
        assert.equal(result.afterClose, 0, 'Close collapses the report');
    });

    test('a missing report degrades to a short note', () => {
        const stdout = runModule([
            'import { createRequire } from "node:module";',
            `const require = createRequire(${JSON.stringify(join(ROOT, 'probe.cjs'))});`,
            'const { JSDOM } = require("jsdom");',
            'const dom = new JSDOM(\'<div id="monitor"></div>\');',
            'globalThis.window = dom.window;',
            'globalThis.document = dom.window.document;',
            'for (const key of ["Element", "HTMLElement", "Node", "Text", "Comment", "SVGElement"]) globalThis[key] = dom.window[key];',
            'globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0);',
            'globalThis.cancelAnimationFrame = (id) => clearTimeout(id);',
            'window.Telegram = { WebApp: { initData: "signed", Serverless: { call(name, payload, cb) {',
            '  if (payload.action === "list") cb(null, { ok: true, rows: [{ id: "old-run-1", source: "cli", state: "done", done: 4, total: 4, finishedAt: new Date().toISOString() }] });',
            '  else cb(null, { ok: true, detail: null });',
            '} } } };',
            `const { render } = await import(${JSON.stringify(pathToFileURL(join(APP, 'vendor', 'atom', 'render.js')).href)});`,
            `const { BenchMonitor } = await import(${JSON.stringify(pathToFileURL(join(APP, 'bench-monitor.js')).href)});`,
            'render(BenchMonitor, document.getElementById("monitor"));',
            'await new Promise((r) => setTimeout(r, 40));',
            'document.querySelector(".monitor-run-id").click();',
            'await new Promise((r) => setTimeout(r, 50));',
            'process.stdout.write(JSON.stringify({ text: document.querySelector(".monitor-detail")?.textContent || "" }) + "\\n", () => process.exit(0));',
        ]);
        const result = JSON.parse(stdout);
        assert.ok(result.text.includes('No saved breakdown'), 'old runs still open without a fake report');
    });

    test('the monitor glides the bar between cloud checkpoints', () => {
        const stdout = runModule([
            'import { createRequire } from "node:module";',
            `const require = createRequire(${JSON.stringify(join(ROOT, 'probe.cjs'))});`,
            'const { JSDOM } = require("jsdom");',
            'const dom = new JSDOM(\'<div id="monitor"></div>\');',
            'globalThis.window = dom.window;',
            'globalThis.document = dom.window.document;',
            'for (const key of ["Element", "HTMLElement", "Node", "Text", "Comment", "SVGElement"]) globalThis[key] = dom.window[key];',
            'globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0);',
            'globalThis.cancelAnimationFrame = (id) => clearTimeout(id);',
            'let lists = 0;',
            'window.Telegram = { WebApp: { initData: "signed", Serverless: {',
            '  call(name, payload, cb) {',
            '    if (payload.action !== "list") { cb(null, { ok: true }); return; }',
            '    lists++;',
            '    const now = new Date().toISOString();',
            '    cb(null, { ok: true, rows: [{',
            '      id: "abcdef12-3456", source: "cli", state: "running",',
            '      config: { mode: "all", px: 64 }, files: 100, backend: "tgs",',
            '      done: lists === 1 ? 1 : 2, total: 100,',
            '      createdAt: now, updatedAt: now,',
            '    }] });',
            '  },',
            '} } };',
            `const { render } = await import(${JSON.stringify(pathToFileURL(join(APP, 'vendor', 'atom', 'render.js')).href)});`,
            `const { BenchMonitor } = await import(${JSON.stringify(pathToFileURL(join(APP, 'bench-monitor.js')).href)});`,
            'render(BenchMonitor, document.getElementById("monitor"));',
            'await new Promise((r) => setTimeout(r, 30));',
            'const bar = () => document.querySelector(".monitor-row .bench-bar-fill");',
            'const first = bar()?.style.transitionDuration || "";',
            'const refresh = [...document.querySelectorAll("button")].find((b) => b.textContent === "Refresh");',
            'refresh.click();',
            'await new Promise((r) => setTimeout(r, 30));',
            'const immediate = bar()?.style.width || "";',
            'await new Promise((r) => setTimeout(r, 2200));',
            'process.stdout.write(JSON.stringify({',
            '  first, second: bar()?.style.transitionDuration || "",',
            '  immediate, width: bar()?.style.width || "",',
            '  label: document.querySelector(".bench-progress-label")?.textContent || "",',
            '}) + "\\n", () => process.exit(0));',
        ]);
        const result = JSON.parse(stdout);
        assert.equal(result.first, '150ms', 'bar steps use the same 150 ms cadence as the bench page');
        assert.equal(result.second, '150ms');
        assert.equal(result.immediate, '1%', 'a checkpoint must not teleport the bar to the new value');
        assert.ok(parseFloat(result.width) > 1.5,
            'the bar keeps advancing between checkpoints, got ' + result.width);
        assert.ok(/\/100/.test(result.label), 'the running count is still visible, got ' + result.label);
    });

    test('the bar shows startup motion and completes before the finish write', () => {
        const stdout = runModule([
            'import { createRequire } from "node:module";',
            `const require = createRequire(${JSON.stringify(join(ROOT, 'probe.cjs'))});`,
            'const { JSDOM } = require("jsdom");',
            'const dom = new JSDOM(\'<div id="monitor"></div>\');',
            'globalThis.window = dom.window;',
            'globalThis.document = dom.window.document;',
            'for (const key of ["Element", "HTMLElement", "Node", "Text", "Comment", "SVGElement"]) globalThis[key] = dom.window[key];',
            'globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0);',
            'globalThis.cancelAnimationFrame = (id) => clearTimeout(id);',
            'let lists = 0;',
            'window.Telegram = { WebApp: { initData: "signed", Serverless: {',
            '  call(name, payload, cb) {',
            '    if (payload.action !== "list") { cb(null, { ok: true }); return; }',
            '    lists++;',
            '    const now = new Date().toISOString();',
            '    cb(null, { ok: true, rows: [{',
            '      id: "abcdef12-3456", source: "cli", state: "running",',
            '      config: { mode: "all", px: 64, backends: ["tgs", "tlottie"] },',
            '      files: 50, backend: "tgs", done: lists === 1 ? 0 : 100, total: 100,',
            '      createdAt: now, updatedAt: now,',
            '    }] });',
            '  },',
            '} } };',
            `const { render } = await import(${JSON.stringify(pathToFileURL(join(APP, 'vendor', 'atom', 'render.js')).href)});`,
            `const { BenchMonitor } = await import(${JSON.stringify(pathToFileURL(join(APP, 'bench-monitor.js')).href)});`,
            'render(BenchMonitor, document.getElementById("monitor"));',
            'await new Promise((r) => setTimeout(r, 30));',
            'const fill = () => document.querySelector(".monitor-row .bench-bar-fill");',
            'const first = { starting: fill()?.classList.contains("starting"), width: fill()?.style.width,',
            '  label: document.querySelector(".bench-progress-label")?.textContent || "" };',
            'const refresh = [...document.querySelectorAll("button")].find((b) => b.textContent === "Refresh");',
            'refresh.click();',
            'await new Promise((r) => setTimeout(r, 30));',
            'process.stdout.write(JSON.stringify({ first, second: { starting: fill()?.classList.contains("starting"),',
            '  width: fill()?.style.width, label: document.querySelector(".bench-progress-label")?.textContent || "" } })',
            '  + "\\n", () => process.exit(0));',
        ]);
        const result = JSON.parse(stdout);
        assert.equal(result.first.starting, true, 'a run with no checkpoint yet shows an indeterminate bar');
        assert.equal(result.first.width, '35%', 'the starting bar has a visible travelling highlight');
        assert.ok(result.first.label.includes('starting'), 'the label explains the wait, got ' + result.first.label);
        assert.equal(result.second.starting, false, 'a real checkpoint replaces the indeterminate bar');
        assert.equal(result.second.width, '100%', 'both engines finishing shows 100% before `finish`');
        assert.ok(result.second.label.includes('100%'), 'the label shows the completed fraction');
    });

    test('a late checkpoint cannot extrapolate the bar to 99%', () => {
        const stdout = runModule([
            'import { createRequire } from "node:module";',
            `const require = createRequire(${JSON.stringify(join(ROOT, 'probe.cjs'))});`,
            'const { JSDOM } = require("jsdom");',
            'const dom = new JSDOM(\'<div id="monitor"></div>\');',
            'globalThis.window = dom.window;',
            'globalThis.document = dom.window.document;',
            'for (const key of ["Element", "HTMLElement", "Node", "Text", "Comment", "SVGElement"]) globalThis[key] = dom.window[key];',
            'globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0);',
            'globalThis.cancelAnimationFrame = (id) => clearTimeout(id);',
            'let lists = 0;',
            'const stamp = "2026-01-01T00:00:00.000Z";',
            'window.Telegram = { WebApp: { initData: "signed", Serverless: {',
            '  call(name, payload, cb) {',
            '    if (payload.action !== "list") { cb(null, { ok: true }); return; }',
            '    lists++;',
            '    const done = lists === 1 ? 100 : lists === 2 ? 500 : 600;',
            '    const at = Date.parse(stamp) + (lists >= 3 ? 2000 : 0);',
            '    cb(null, { ok: true, rows: [{',
            '      id: "abcdef12-3456", source: "ui", state: "running",',
            '      config: { mode: "all", px: 64 }, files: 100, backend: "tgs",',
            '      done, total: 1000, createdAt: stamp, updatedAt: new Date(at).toISOString(),',
            '    }] });',
            '  },',
            '} } };',
            `const { render } = await import(${JSON.stringify(pathToFileURL(join(APP, 'vendor', 'atom', 'render.js')).href)});`,
            `const { BenchMonitor } = await import(${JSON.stringify(pathToFileURL(join(APP, 'bench-monitor.js')).href)});`,
            'render(BenchMonitor, document.getElementById("monitor"));',
            'await new Promise((r) => setTimeout(r, 30));',
            'const refresh = [...document.querySelectorAll("button")].find((b) => b.textContent === "Refresh");',
            'const snap = () => ({',
            '  width: document.querySelector(".monitor-row .bench-bar-fill")?.style.width || "",',
            '  label: document.querySelector(".bench-progress-label")?.textContent || "",',
            '});',
            'refresh.click();',
            'await new Promise((r) => setTimeout(r, 2500));',
            'const jumped = snap();',
            'refresh.click();',
            'await new Promise((r) => setTimeout(r, 500));',
            'const resumed = snap();',
            'process.stdout.write(JSON.stringify({ lists, jumped, resumed }) + "\\n", () => process.exit(0));',
        ]);
        const result = JSON.parse(stdout);
        assert.ok(parseFloat(result.jumped.width) < 70,
            'one late checkpoint must not teleport the bar to 99%, got ' + result.jumped.width);
        assert.ok(parseFloat(result.resumed.width) > parseFloat(result.jumped.width),
            'the next real checkpoint must keep the bar moving without a page reload');
        assert.ok(result.resumed.label.includes('/1000'));
    });

    test('monitor interpolation uses the real CLI checkpoint cadence', () => {
        const source = readFileSync(join(APP, 'bench-monitor.js'), 'utf8');
        assert.ok(source.includes('SOURCE_CADENCE_MS = { cli: 30000, ui: 2000 }'),
            'the 30 s CLI cadence must be reflected in the monitor speed estimate');
    });

    test('the bar never stops when its estimate is ahead of the cloud', () => {
        const stdout = runModule([
            `import { visualSpeed } from ${JSON.stringify(pathToFileURL(join(APP, 'bench-monitor.js')).href)};`,
            'const now = 1_700_000_100_000;',
            'const run = { source: "cli", done: 100, total: 1000, createdAt: new Date(now - 90000).toISOString() };',
            'const prev = { done: 90, at: now - 15000 };',
            'const ahead = visualSpeed(run, prev, now, 120, 1000);',
            'const behind = visualSpeed(run, prev, now, 60, 1000);',
            'process.stdout.write(JSON.stringify({ ahead, behind }) + "\\n");',
        ]);
        const { ahead, behind } = JSON.parse(stdout);
        assert.ok(ahead > 0, 'an over-advanced bar must still creep, not freeze');
        assert.ok(ahead < behind, 'a lagging bar catches up faster than a leading one');
    });

    test('reduced motion turns off monitor interpolation', () => {
        const css = read(join(APP, 'styles.css'));
        assert.ok(css.includes('prefers-reduced-motion'), 'a reduced-motion media query exists');
        assert.ok(css.includes('.monitor-row .bench-bar-fill'), 'it targets monitor bars specifically');
        assert.ok(css.includes('transition-duration: 0ms !important'), 'inline durations are overridden');
        assert.ok(css.includes('.monitor-row .bench-bar-fill.starting'), 'the startup animation is covered too');
        assert.ok(css.includes('animation: none;'), 'reduced motion disables the startup animation');
    });

    test('the report panel uses semantic controls and stays readable on mobile', () => {
        const css = read(join(APP, 'styles.css'));
        const view = read(join(APP, 'bench-monitor.js'));
        assert.ok(css.includes('.monitor-run-id.link'), 'the run id is a real button');
        assert.ok(css.includes('.monitor-run-id.link:focus-visible'), 'it has a visible focus ring');
        assert.ok(css.includes('.detail-scroll'), 'wide pack tables scroll instead of overflowing the page');
        assert.ok(css.includes('.detail-backends {'), 'backend breakdowns wrap on narrow screens');
        assert.ok(css.includes('repeat(auto-fit, minmax('), 'summary cells reflow without a breakpoint');
        assert.ok(view.includes('type: \'button\''), 'the report trigger is a button');
        assert.ok(view.includes("'aria-expanded'"), 'the trigger exposes its state');
    });

    test('monitor rows reflow into labelled cards on narrow screens', () => {
        const css = read(join(APP, 'styles.css'));
        const view = read(join(APP, 'bench-monitor.js'));
        assert.ok(css.includes('@media (max-width: 800px)'), 'a mobile breakpoint exists');
        assert.ok(css.includes('"id time action"'), 'a card row keeps the id, time and action on one line');
        assert.ok(css.includes('.monitor-metrics {'), 'metrics are grouped for small screens');
        assert.ok(css.includes('display: contents'), 'the desktop table keeps its columns');
        assert.ok(css.includes('content: attr(data-label)'), 'metric cells carry their own labels in a card');
        assert.ok(css.includes('min-height: 36px'), 'the cancel control keeps a touch-sized target');
        assert.ok(css.includes('.monitor .nav {'), 'the header navigation wraps instead of overflowing');
        assert.ok(view.includes("class: 'monitor-metrics'"));
        assert.ok(view.includes("'data-label': runPair(run)[0]"), 'first engine has a mobile label');
        assert.ok(view.includes("'data-label': runPair(run)[1]"), 'second engine has a mobile label');
        assert.ok(view.includes("'data-label': 'wins'"), 'wins has a mobile label');
    });

    test('the monitor shows local runs without the init-data error in a plain browser', () => {
        const stdout = runModule([
            'import { createRequire } from "node:module";',
            `const require = createRequire(${JSON.stringify(join(ROOT, 'probe.cjs'))});`,
            'const { JSDOM } = require("jsdom");',
            'const dom = new JSDOM(\'<div id="monitor"></div>\', { url: "https://app9208241906.tgcloud.ai/" });',
            'globalThis.window = dom.window;',
            'globalThis.document = dom.window.document;',
            'globalThis.localStorage = dom.window.localStorage;',
            'for (const key of ["Element", "HTMLElement", "Node", "Text", "Comment", "SVGElement"]) globalThis[key] = dom.window[key];',
            'globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0);',
            'globalThis.cancelAnimationFrame = (id) => clearTimeout(id);',
            'let calls = 0;',
            'window.Telegram = { WebApp: { initData: "", Serverless: { call() { calls++; throw new Error("WebAppServerlessInitDataUnavailable"); } } } };',
            'localStorage.setItem("tgs-bench-runs-v1", JSON.stringify([{ id: "local-ui-1", source: "ui", state: "done", config: { mode: "all", px: 64, backends: ["tgs", "tlottie"] }, files: 8, backend: "", done: 8, total: 8, tgsMs: 0.3, tlottieMs: 0.5, wins: 5, losses: 3, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), finishedAt: new Date().toISOString() }]));',
            `const { render } = await import(${JSON.stringify(pathToFileURL(join(APP, 'vendor', 'atom', 'render.js')).href)});`,
            `const { BenchMonitor } = await import(${JSON.stringify(pathToFileURL(join(APP, 'bench-monitor.js')).href)});`,
            'render(BenchMonitor, document.getElementById("monitor"));',
            'await new Promise((r) => setTimeout(r, 50));',
            'const probe = {',
            '  error: document.querySelector(".bench-error")?.textContent || "",',
            '  rows: document.querySelectorAll(".monitor-row").length,',
            '  label: document.querySelector(".bench-controls")?.textContent || "",',
            '  bar: document.querySelector(".monitor-row .bench-bar-fill")?.style.width || "",',
            '  calls,',
            '};',
            'process.stdout.write(JSON.stringify(probe) + "\\n", () => process.exit(0));',
        ]);
        const result = JSON.parse(stdout);
        assert.equal(result.error, '', 'no init-data error may leak into the monitor');
        assert.equal(result.rows, 1, 'a UI run must still be listed');
        assert.ok(result.label.includes('local browser registry'));
        assert.equal(result.bar, '100%');
        assert.equal(result.calls, 0);
    });

    test('CLI help advertises the monitor and opt-out', () => {
        const help = execFileSync(process.execPath, [CLI, '--help'], { encoding: 'utf8' });
        assert.ok(help.includes('/bench-monitor'));
        assert.ok(help.includes('--no-registry'));
        assert.ok(read(join(ROOT, 'scripts', 'bench-registry.mjs')).includes('function decodeLiteral'),
            'the CLI bridge parses tgcloud JSON5 without a runtime dependency');
    });
});
