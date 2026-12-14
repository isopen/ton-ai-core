import { strict as assert } from 'assert';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const APP = join(__dirname, '..', 'app');
const TG = join(__dirname, '..', 'tgcloud');
const CORE = pathToFileURL(join(APP, 'bench-core.js')).href;
const CHECKPOINT = pathToFileURL(join(APP, 'bench-checkpoint.js')).href;
const BENCH_API = pathToFileURL(join(APP, 'bench-api.js')).href;
const LOCAL_REGISTRY = pathToFileURL(join(APP, 'bench-registry-local.js')).href;

function runModule(lines: string[]): string {
    return execFileSync(process.execPath, ['--input-type=module', '-e', lines.join('\n')], {
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
    }).trim();
}

function read(path: string): string {
    return readFileSync(path, 'utf8');
}

const STORE = `
const values = new Map();
globalThis.localStorage = {
  getItem(k) { return values.has(k) ? values.get(k) : null; },
  setItem(k, v) { values.set(k, String(v)); },
  removeItem(k) { values.delete(k); },
};
`;

describe('interrupted benchmark resume', () => {
    test('a checkpoint is bound to the run id and config, and can be cleared', () => {
        const stdout = runModule([
            STORE,
            `import { clearCheckpoint, readCheckpoint, saveCheckpoint } from ${JSON.stringify(CHECKPOINT)};`,
            'const config = { mode: "all", px: 96, frames: 4, backends: ["tgs"], limit: 12 };',
            'const data = { backends: { tgs: { done: 2, errors: 1, initMs: 7, pageFps: 60, perFile: [{ file: "f.tgs", pack: "P", fetchMs: 1, unpackMs: 2, parseMs: 3, renderMs: 4, frames: 2 }] } } };',
            'const saved = saveCheckpoint("run-1", config, data);',
            'const restored = readCheckpoint("run-1", config);',
            'const wrongId = readCheckpoint("run-2", config);',
            'const wrongConfig = readCheckpoint("run-1", { ...config, px: 128 });',
            'const cleared = clearCheckpoint("run-1");',
            'const after = readCheckpoint("run-1", config);',
            'console.log(JSON.stringify({ saved, restored, wrongId, wrongConfig, cleared, after }));',
        ]);
        const result = JSON.parse(stdout);
        assert.equal(result.saved, true);
        assert.deepEqual(result.restored.backends.tgs.perFile[0], {
            fetchMs: 1, unpackMs: 2, parseMs: 3, renderMs: 4, frames: 2, pack: 'P', file: 'f.tgs',
        });
        assert.equal(result.wrongId, null);
        assert.equal(result.wrongConfig, null);
        assert.equal(result.cleared, true);
        assert.equal(result.after, null);
    });

    test('only an interrupted UI row with a matching checkpoint is resumable', () => {
        const stdout = runModule([
            STORE,
            `import { INTERRUPTED_ERROR, resumeCandidate, saveCheckpoint } from ${JSON.stringify(CHECKPOINT)};`,
            'const config = { mode: "all", px: 64, frames: 2, backends: ["tgs"], limit: 4 };',
            'saveCheckpoint("mine", config, { backends: { tgs: { done: 1, errors: 0, perFile: [{ file: "f", pack: "P", renderMs: 1 }] } } });',
            'const at = new Date().toISOString();',
            'const rows = [',
            '  { id: "cli", source: "cli", state: "cancelled", error: INTERRUPTED_ERROR, config, updatedAt: at },',
            '  { id: "user-cancel", source: "ui", state: "cancelled", error: "cancelled from chat", config, updatedAt: at },',
            '  { id: "other", source: "ui", state: "cancelled", error: INTERRUPTED_ERROR, config: { ...config, px: 128 }, updatedAt: at },',
            '  { id: "mine", source: "ui", state: "cancelled", error: INTERRUPTED_ERROR, config, updatedAt: at },',
            '];',
            'const found = resumeCandidate(rows);',
            'console.log(JSON.stringify({ found: found && { id: found.row.id, done: found.checkpoint.backends.tgs.done, px: found.config.px }, none: resumeCandidate(rows.slice(0, 3)) }));',
        ]);
        const result = JSON.parse(stdout);
        assert.deepEqual(result.found, { id: 'mine', done: 1, px: 64 });
        assert.equal(result.none, null);
    });

    test('a UI row left running by a dark screen resumes from its checkpoint', () => {
        const stdout = runModule([
            STORE,
            `import { resumeCandidate, saveCheckpoint } from ${JSON.stringify(CHECKPOINT)};`,
            'const config = { mode: "all", px: 64, frames: 2, backends: ["tgs"], limit: 4 };',
            'saveCheckpoint("sleeping", config, { backends: { tgs: { done: 1, errors: 0, perFile: [{ file: "f", pack: "P", renderMs: 1 }] } } });',
            'const at = new Date().toISOString();',
            'const rows = [',
            '  { id: "sleeping", source: "ui", state: "running", error: "", cancelRequested: false, config, updatedAt: at },',
            '  { id: "chat-cancel", source: "ui", state: "running", error: "cancelled from chat", cancelRequested: true, config, updatedAt: at },',
            '];',
            'const found = resumeCandidate(rows);',
            'console.log(JSON.stringify({ found: found && { id: found.row.id, done: found.checkpoint.backends.tgs.done } }));',
        ]);
        const result = JSON.parse(stdout);
        assert.deepEqual(result.found, { id: 'sleeping', done: 1 });
    });

    test('a stale interrupted row is not resumed', () => {
        const stdout = runModule([
            STORE,
            `import { resumeCandidate, saveCheckpoint } from ${JSON.stringify(CHECKPOINT)};`,
            'const config = { mode: "all", px: 64, frames: 2, backends: ["tgs"], limit: 4 };',
            'saveCheckpoint("old", config, { backends: { tgs: { done: 1, errors: 0, perFile: [{ file: "f", pack: "P", renderMs: 1 }] } } });',
            'const rows = [{ id: "old", source: "ui", state: "running", error: "", config, updatedAt: "2020-01-01T00:00:00.000Z" }];',
            'console.log(String(resumeCandidate(rows)));',
        ]);
        assert.equal(stdout.trim(), 'null');
    });

    test('runBackend resumes at the saved file and rebuilds the summary from both sessions', () => {
        const stdout = runModule([
            `import { runBackend } from ${JSON.stringify(CORE)};`,
            'let clock = 0;',
            'const now = () => { clock += 0.5; return clock; };',
            'const files = [',
            '  { shard: "a", offset: 0, size: 1, pack: "P", file: "f1.tgs" },',
            '  { shard: "a", offset: 1, size: 1, pack: "P", file: "f2.tgs" },',
            '  { shard: "b", offset: 0, size: 1, pack: "P", file: "f3.tgs" },',
            '];',
            'let reads = 0;',
            'const readFixture = async () => { reads++; return { json: "{}", fetchMs: 1, unpackMs: 2 }; };',
            'const driver = { create: () => ({ frames: 2, render: () => {}, free: () => {} }) };',
            'const resume = { done: 1, errors: 0, perFile: [{ file: "f1.tgs", pack: "P", fetchMs: 1, unpackMs: 2, parseMs: 0.5, renderMs: 0.1, frames: 2 }] };',
            'const checkpoints = [];',
            'const result = await runBackend({ driver, files, px: 4, frameCount: 3, readFixture, yieldNow: async () => {}, now, resume,',
            '  onCheckpoint: (s) => checkpoints.push(s.done) });',
            'console.log(JSON.stringify({ done: result.done, reads, perFile: result.perFile.length,',
            '  frames: result.summary.frames, fetch: result.summary.fetch.median,',
            '  total: result.summary.total.median,',
            '  first: result.perFile[0], last: result.perFile[2].file, checkpoints }));',
        ]);
        const result = JSON.parse(stdout);
        assert.equal(result.reads, 2, 'only the remaining files are measured again');
        assert.equal(result.perFile, 3);
        assert.equal(result.frames, 6);
        assert.equal(result.fetch, 1);
        assert.equal(result.total, 2.53125, 'legacy checkpoint rows still contribute their phases to the total');
        assert.equal(result.first.renderMs, 0.1, 'the saved sample survives the resume');
        assert.equal(result.last, 'f3.tgs');
        assert.ok(result.checkpoints.every((done: number) => done >= 1));
    });

    test('the runner keeps the checkpoint on interrupt and clears it after a normal finish', () => {
        const endpoint = read(join(TG, 'endpoints', 'benchRegistry.js'));
        const snapshot = read(join(TG, 'lib', 'bench-snapshot.js'));
        const runs = read(join(TG, 'lib', 'bench-runs.js'));
        const api = read(join(APP, 'bench-api.js'));
        const registry = read(join(APP, 'bench-registry.js'));
        const local = read(join(APP, 'bench-registry-local.js'));
        const app = read(join(APP, 'app.js'));

        assert.ok(runs.includes('STALE_MS = 60000'));
        assert.ok(runs.includes('cancel_requested = 1 AND updated_at < :uiCutoff'),
            'only an explicit chat cancel may reap a stale UI row');
        assert.ok(runs.includes("if (row.state === 'running') return row.error ? null : row;"),
            'a running row from a dark screen can be claimed again');
        assert.ok(runs.includes('interrupted: Mini App closed; reopen to resume'));
        assert.ok(runs.includes('reapStaleRuns') && runs.includes('resumeRun'));
        assert.ok(endpoint.includes('reapStaleRuns()'), 'reads still reap dead reporters and chat cancels');
        assert.ok(endpoint.includes("action === 'resume'"));
        assert.ok(endpoint.includes("eq(benchRuns.state, 'running')"), 'late heartbeats cannot resurrect a reaped row');
        assert.ok(endpoint.includes('CHAT_CANCEL_ERROR'), 'chat cancel is not resumable');
        assert.ok(snapshot.includes('reapStaleRuns()') && snapshot.includes('CHAT_CANCEL_ERROR'));
        assert.ok(api.includes('onCheckpoint') && api.includes('saveCheckpoint(runId, config, checkpoint)'));
        assert.ok(api.includes("const lifecycle = resume ? 'resume' : 'start'"));
        assert.ok(api.includes('flushCheckpoint = () => writeCheckpoint(true)'));
        assert.ok(api.includes('clearCheckpoint(runId)'));
        assert.ok(!api.includes("emit('start',"), 'a resume must not restart the registry row');
        assert.ok(registry.includes("async resume(run)"));
        assert.ok(registry.includes('cloudResult && cloudResult.stale'), 'cloud reaping is surfaced to the runner');
        assert.ok(local.includes('resume(run)'));
        assert.ok(app.includes('resumeCandidate(await benchRegistry.list())'));
        assert.ok(app.includes("window.addEventListener('pagehide'"));
        assert.ok(app.includes('if (document.hidden)'), 'screen-off is handled explicitly');
        assert.ok(app.includes('benchApi.suspend()'), 'hidden and pagehide only checkpoint and ping');
        assert.ok(api.includes('suspend() {'), 'the runner exposes the screen-off hook');
        assert.ok(api.includes('heartbeat = setInterval('), 'heartbeats are driven by a timer');
        assert.ok(!/pagehide[\s\S]{0,300}INTERRUPTED_ERROR/.test(api + app), 'pagehide must not publish the sentinel');
    });

    test('pagehide only flushes a checkpoint; a stale registry row stops without a finish', () => {
        const source = read(join(APP, 'bench-api.js'));
        const core = read(join(APP, 'bench-core.js'));
        const from = source.indexOf('interrupt() {');
        const body = source.slice(from, source.indexOf('async run(input', from));
        assert.ok(body.includes('flushCheckpoint();'));
        assert.ok(!body.includes("emit('finish'"), 'a hidden page must not finalize its own row');
        assert.ok(source.includes('stale = true;'), 'a reaped row aborts the local runner');
        assert.ok(source.includes("await emit('finish'"), 'finish is awaited before its verdict is used');
        assert.ok(source.includes('finishResult && finishResult.stale'),
            'the checkpoint is cleared only when the finish was not stale');
        const nextFrame = core.slice(core.indexOf('export function nextFrame'), core.indexOf('export function createPageMeter'));
        assert.ok(nextFrame.includes('setTimeout(resolve, 0)'), 'a hidden page yields through a timer');
        assert.ok(!nextFrame.includes('requestAnimationFrame('), 'a hidden page cannot rely on rAF');

        const stdout = runModule([
            `import { installBenchApi } from ${JSON.stringify(BENCH_API)};`,
            'const calls = [];',
            'let releaseStart = null;',
            'const registry = {',
            '  start() { return new Promise((resolve) => { releaseStart = () => resolve({ ok: true }); }); },',
            '  progress() { return Promise.resolve({ ok: true }); },',
            '  finish() { return Promise.resolve({ ok: true }); },',
            '  status() { return Promise.resolve({ ok: true, state: "running", cancelRequested: false }); },',
            '  heartbeat: (run) => { calls.push(run); return Promise.resolve({ ok: true }); } };',
            'const api = installBenchApi({}, registry);',
            'const idle = { sent: api.interrupt(), calls: calls.length };',
            'const controller = new AbortController();',
            'const pending = api.run({ mode: "all", limit: 1, backends: ["tgs"], signal: controller.signal });',
            'const before = { sent: api.suspend(), calls: calls.length };',
            'releaseStart();',
            'await Promise.resolve(); await Promise.resolve(); await Promise.resolve();',
            'const id = api.status.runId;',
            'const suspended = api.suspend();',
            'controller.abort();',
            'await pending.catch(() => {});',
            'console.log(JSON.stringify({ idle, before, suspended, calls, id }));',
        ]);
        const result = JSON.parse(stdout);
        assert.equal(result.idle.sent, false, 'no active run means nothing to flush');
        assert.equal(result.idle.calls, 0);
        assert.equal(result.before.sent, false, 'screen-off before registration must not ping a missing row');
        assert.equal(result.before.calls, 0);
        assert.equal(result.suspended, true, 'a dark screen must not finish the run');
        assert.deepEqual(result.calls, [{ id: result.id }], 'suspend only refreshes liveness');
    });

    test('the local registry can reopen an interrupted row but ignores late heartbeats', () => {
        const stdout = runModule([
            `import { createLocalRegistry } from ${JSON.stringify(LOCAL_REGISTRY)};`,
            'const registry = createLocalRegistry("ui");',
            'await registry.start({ id: "r", source: "ui", files: 4, total: 4 });',
            'await registry.finish({ id: "r", state: "cancelled", error: "interrupted: Mini App closed; reopen to resume" });',
            'const late = await registry.progress({ id: "r", done: 2, total: 4 });',
            'const reopened = await registry.resume({ id: "r" });',
            'const after = await registry.status("r");',
            'console.log(JSON.stringify({ late, reopened: reopened.ok, after }));',
        ]);
        const result = JSON.parse(stdout);
        assert.equal(result.late.stale, true);
        assert.equal(result.reopened, true);
        assert.equal(result.after.state, 'running');
        assert.equal(result.after.cancelRequested, false);
    });
});
