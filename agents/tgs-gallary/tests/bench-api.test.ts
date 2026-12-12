import { strict as assert } from 'assert';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const APP = join(__dirname, '..', 'app');
const ROOT = join(APP, '..');
const REPORT = pathToFileURL(join(APP, 'bench-report.js')).href;
const BENCH_API = pathToFileURL(join(APP, 'bench-api.js')).href;
const BACKEND_INFO = pathToFileURL(join(APP, 'backend-info.js')).href;
const CLI = join(ROOT, 'scripts', 'bench.mjs');

function runModule(lines: string[]): string {
    return execFileSync(process.execPath, ['--input-type=module', '-e', lines.join('\n')], {
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
    }).trim();
}

function runCli(args: string[]): string {
    return execFileSync(process.execPath, [CLI, ...args], {
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
    }).trim();
}

describe('programmatic benchmark API', () => {
    test('normalizes the config and rejects unknown backends', () => {
        const stdout = runModule([
            `import { API_VERSION, normalizeConfig } from ${JSON.stringify(REPORT)};`,
            'const defaults = normalizeConfig();',
            'const custom = normalizeConfig({ mode: "all", px: 128, frames: 4, backends: ["tgs"], packs: [], limit: 7 });',
            'let rejected = false;',
            'try { normalizeConfig({ backends: ["nope"] }); } catch { rejected = true; }',
            'console.log(JSON.stringify({ version: API_VERSION, defaults, custom, rejected }));',
        ]);
        const result = JSON.parse(stdout);
        assert.equal(result.version, 2);
        assert.deepEqual(result.defaults, {
            mode: 'packs',
            packs: result.defaults.packs,
            wholePacks: true,
            perPack: 50,
            limit: 0,
            px: 64,
            frames: 12,
            sampleRenders: 16,
            interleaveChunk: 64,
            phaseRepeats: 5,
            backends: ['tgs', 'tgs-c', 'tgs-ts', 'tgs-ts-gl', 'tlottie'],
            backendOrder: 'auto',
            files: [],
            metrics: [],
            basis: 'engine',
            label: '',
        });
        assert.equal(result.defaults.packs.length, 5);
        assert.deepEqual(result.custom, {
            mode: 'all',
            packs: [],
            wholePacks: true,
            perPack: 50,
            limit: 7,
            px: 128,
            frames: 4,
            sampleRenders: 16,
            interleaveChunk: 64,
            phaseRepeats: 5,
            backends: ['tgs'],
            backendOrder: 'auto',
            files: [],
            metrics: [],
            basis: 'engine',
            label: '',
        });
        assert.equal(result.rejected, true);
    });

    test('environment records which WASM bytes were actually instantiated', () => {
        const stdout = runModule([
            `import { buildEnvironment } from ${JSON.stringify(REPORT)};`,
            `import { setBackendInfo, resetBackendInfo, getBackendInfo } from ${JSON.stringify(BACKEND_INFO)};`,
            'resetBackendInfo();',
            'const empty = buildEnvironment().wasm;',
            'setBackendInfo("tgs", { expected: "9afb7e49e0501590", actual: "9afb7e49e0501590", match: true, cacheKey: "9afb7e49e050", source: "network" });',
            'const filled = buildEnvironment().wasm;',
            'const isolated = getBackendInfo();',
            'isolated.tgs.actual = "tampered";',
            'console.log(JSON.stringify({ empty, filled, untouched: buildEnvironment().wasm.tgs.actual }));',
        ]);
        const result = JSON.parse(stdout);
        assert.deepEqual(result.empty, { tgs: null, 'tgs-c': null, 'tgs-ts': null, 'tgs-ts-gl': null, tlottie: null });
        assert.equal(result.filled.tgs.actual, '9afb7e49e0501590');
        assert.equal(result.filled.tgs.match, true);
        assert.equal(result.untouched, '9afb7e49e0501590', 'callers cannot mutate the stored identity');
    });

    test('execution order alternates by run id and can be forced', () => {
        const stdout = runModule([
            `import { resolveExecutionOrder } from ${JSON.stringify(BENCH_API)};`,
            'const config = { backends: ["tgs", "tlottie"] };',
            'const a = resolveExecutionOrder({ ...config, backendOrder: "auto" }, "run-a");',
            'const b = resolveExecutionOrder({ ...config, backendOrder: "auto" }, "run-b");',
            'const forward = resolveExecutionOrder({ ...config, backendOrder: "default" }, "run-a");',
            'const reverse = resolveExecutionOrder({ ...config, backendOrder: "reverse" }, "run-b");',
            'console.log(JSON.stringify({ a, b, forward, reverse, stable: JSON.stringify(a) === JSON.stringify(resolveExecutionOrder({ ...config, backendOrder: "auto" }, "run-a")) }));',
        ]);
        const result = JSON.parse(stdout);
        assert.deepEqual(result.a, result.b.slice().reverse(), 'two run ids exercise both directions');
        assert.deepEqual(result.forward, ['tgs', 'tlottie']);
        assert.deepEqual(result.reverse, ['tlottie', 'tgs']);
        assert.equal(result.stable, true, 'the same run id always yields the same order');
    });

    test('chunk order alternates so both backends share device conditions', () => {
        const stdout = runModule([
            `import { resolveChunkOrder } from ${JSON.stringify(BENCH_API)};`,
            'const base = ["tgs", "tlottie"];',
            'console.log(JSON.stringify({',
            '  zero: resolveChunkOrder(base, 0),',
            '  one: resolveChunkOrder(base, 1),',
            '  two: resolveChunkOrder(base, 2),',
            '  three: resolveChunkOrder(base, 3),',
            '  sourceIntact: base,',
            '}));',
        ]);
        const result = JSON.parse(stdout);
        assert.deepEqual(result.zero, ['tgs', 'tlottie']);
        assert.deepEqual(result.one, ['tlottie', 'tgs']);
        assert.deepEqual(result.two, ['tgs', 'tlottie']);
        assert.deepEqual(result.three, ['tlottie', 'tgs']);
        assert.deepEqual(result.sourceIntact, ['tgs', 'tlottie'], 'the base order is not mutated');
    });

    test('runBenchmark alternates backends per chunk and keeps one summary per engine', () => {
        const stdout = runModule([
            `import { runBenchmark } from ${JSON.stringify(BENCH_API)};`,
            'const events = [];',
            'const driver = () => ({ create: () => ({ frames: 1, render: () => {}, free: () => {} }) });',
            'const report = await runBenchmark(',
            '  { mode: "all", limit: 5, px: 4, frames: 1, sampleRenders: 1, phaseRepeats: 1, interleaveChunk: 2,',
            '    backends: ["tgs", "tlottie"], backendOrder: "default" },',
            '  { runId: "test", clearShardCache: false, loadBackend: async () => driver(),',
            '    readFixture: async () => ({ json: "{}", fetchMs: 1, unpackMs: 2 }),',
            '    onProgress: ({ backend, backendDone }) => { events.push([backend, backendDone]); } });',
            'const bounds = [2, 4, 5];',
            'const perChunk = bounds.map((end, i) => {',
            '  const lo = i === 0 ? 0 : bounds[i - 1];',
            '  return [...new Set(events.filter(([, done]) => done > lo && done <= end).map(([backend]) => backend))];',
            '});',
            'console.log(JSON.stringify({ perChunk, chunk: report.config.interleaveChunk, repeats: report.config.phaseRepeats,',
            '  interleave: report.config.interleave, files: report.files, completed: report.completed,',
            '  engines: Object.keys(report.backends), rows: report.backends.tgs.perFile.length }));',
        ]);
        const result = JSON.parse(stdout);
        assert.deepEqual(result.perChunk, [
            ['tgs', 'tlottie'],
            ['tlottie', 'tgs'],
            ['tgs', 'tlottie'],
        ], 'the second chunk swaps the base order');
        assert.equal(result.chunk, 2);
        assert.equal(result.repeats, 1);
        assert.deepEqual(result.interleave, { chunkSize: 2, baseOrder: ['tgs', 'tlottie'] });
        assert.equal(result.files, 5);
        assert.equal(result.completed, 5);
        assert.deepEqual(result.engines, ['tgs', 'tlottie']);
        assert.equal(result.rows, 5, 'rows from all chunks are merged into one backend summary');
    });

    test('the live report is reachable for UI re-mounts but absent from CLI status polls', () => {
        const stdout = runModule([
            `import { installBenchApi } from ${JSON.stringify(BENCH_API)};`,
            'const api = installBenchApi({});',
            'api.status.report = { huge: "x".repeat(1000) };',
            'console.log(JSON.stringify({',
            '  hasReport: "report" in api.status,',
            '  serializedHasReport: JSON.stringify(api.status).includes("huge"),',
            '  length: api.status.report.huge.length,',
            '}));',
        ]);
        assert.deepEqual(JSON.parse(stdout), { hasReport: true, serializedHasReport: false, length: 1000 });
    });

    test('subscribers receive the live status once and can unsubscribe', () => {
        const stdout = runModule([
            `import { installBenchApi } from ${JSON.stringify(BENCH_API)};`,
            'const api = installBenchApi({});',
            'const calls = [];',
            'const off = api.subscribe((status) => calls.push([status.running, status.done, status.total]));',
            'off();',
            'api.subscribe(() => { throw new Error("broken view"); });',
            'console.log(JSON.stringify({ calls, off: typeof off, brokenListenerSurvived: true }));',
        ]);
        assert.deepEqual(JSON.parse(stdout), {
            calls: [[false, 0, 0]],
            off: 'function',
            brokenListenerSurvived: true,
        });
    });

    test('the bench page follows API progress after returning from Runs', () => {
        const view = readFileSync(join(APP, 'bench.js'), 'utf8');
        const api = readFileSync(join(APP, 'bench-api.js'), 'utf8');
        assert.ok(api.includes('const listeners = new Set();'), 'the API tracks page subscribers');
        assert.ok(api.includes('subscribe(listener)'), 'the API exposes a subscription');
        assert.ok(api.includes('listener(status);'), 'a remounted page gets the current status immediately');
        assert.ok(api.includes('notify();'), 'status changes notify subscribers');
        const notify = api.slice(api.indexOf('function notify()'), api.indexOf('function emit(action'));
        assert.ok(notify.includes('for (const listener of [...listeners])'), 'every subscriber is notified');
        assert.ok(/try\s*\{[\s\S]*listener\(status\);[\s\S]*\}\s*catch\s*\{/.test(notify),
            'one broken view cannot abort the benchmark');
        assert.ok(view.includes('api.subscribe('), 'the bench page subscribes on mount');
        assert.ok(view.includes('setProgress({ done: next.done'), 'progress comes from the API status');
        assert.ok(view.includes('if (!next.running) active.current = false;'),
            'a run finished on another page can be followed by a new one');
    });

    test('selectFiles honours mode, empty selections and the limit', () => {
        const stdout = runModule([
            `import { selectFiles } from ${JSON.stringify(REPORT)};`,
            'const none = selectFiles({ mode: "packs", packs: [] });',
            'const all = selectFiles({ mode: "all", packs: ["ignored"], limit: 5 });',
            'const pack = selectFiles({ mode: "packs", packs: ["nonexistent-pack"] });',
            'console.log(JSON.stringify({ none: none.length, all: all.length, pack: pack.length }));',
        ]);
        assert.deepEqual(JSON.parse(stdout), { none: 0, all: 5, pack: 0 });
    });

    test('report carries per-file wins, per-pack rows and a human summary', () => {
        const stdout = runModule([
            `import { buildComparison, formatReportSummary, makeReport } from ${JSON.stringify(REPORT)};`,
            'const results = {',
            '  tgs: { done: 2, summary: { render: { median: 1 }, parse: { median: 1 }, unpack: { median: 9 }, total: { median: 11 } }, perFile: [{ file: "a", pack: "P", unpackMs: 9, parseMs: 1, renderMs: 1, totalMs: 11 }, { file: "b", pack: "P", unpackMs: 9, parseMs: 1, renderMs: 1, totalMs: 11 }], perPack: [{ pack: "P", files: 2, parse: { median: 1 }, render: { median: 1 }, unpack: { median: 9 }, total: { median: 11 } }] },',
            '  tlottie: { done: 2, summary: { render: { median: 2 }, parse: { median: 1 }, unpack: { median: 1 }, total: { median: 4 } }, perFile: [{ file: "a", pack: "P", unpackMs: 1, parseMs: 1, renderMs: 2, totalMs: 4 }, { file: "b", pack: "P", unpackMs: 1, parseMs: 1, renderMs: 2, totalMs: 4 }], perPack: [{ pack: "P", files: 2, parse: { median: 1 }, render: { median: 2 }, unpack: { median: 1 }, total: { median: 4 } }] },',
            '};',
            'const config = { mode: "packs", px: 64, frames: 12, backends: ["tgs", "tlottie"], label: "" };',
            'const report = makeReport({ config, fileCount: 2, results, environment: {}, startedAt: "a", finishedAt: "b", durationMs: 5 });',
            'const partialResults = { tgs: results.tgs, tlottie: { ...results.tlottie, done: 1 } };',
            'const partial = makeReport({ config, fileCount: 2, cancelled: true, results: partialResults, environment: {}, startedAt: "a", finishedAt: "b", durationMs: 5 });',
            'console.log(JSON.stringify({ schema: report.schema, version: report.version, cancelled: report.cancelled,',
            '  completed: report.completed, partialCompleted: partial.completed, partialFiles: partial.files,',
            '  wins: report.comparison.wins, losses: report.comparison.losses, faster: report.comparison.faster,',
            '  pct: report.comparison.tgsAdvantagePct, renderPct: report.comparison.renderAdvantagePct,',
            '  total: [report.comparison.tgsTotalMs, report.comparison.tlottieTotalMs],',
            '  basis: report.comparison.comparisonBasis, paired: report.comparison.paired, unpack: report.comparison.unpack,',
            '  row: report.comparison.perPack[0], summary: formatReportSummary(report) }));',
        ]);
        const result = JSON.parse(stdout);
        assert.equal(result.schema, 'tgs-bench/2');
        assert.equal(result.version, 2);
        assert.equal(result.cancelled, false);
        assert.equal(result.completed, 2);
        assert.equal(result.partialCompleted, 1, 'a cancelled run reports the real per-backend minimum');
        assert.equal(result.partialFiles, 2, 'files stays the requested corpus size');
        assert.equal(result.wins, 2);
        assert.equal(result.losses, 0);
        assert.equal(result.faster, 'tgs');
        assert.ok(Math.abs(result.pct - 100 / 3) < 1e-9);
        assert.ok(Math.abs(result.renderPct - 100) < 1e-9);
        assert.deepEqual(result.total, [2, 3]);
        assert.equal(result.basis, 'parse+render');
        assert.equal(result.paired.filesCompared, 2);
        assert.deepEqual([result.paired.tgsMs, result.paired.tlottieMs], [2, 3]);
        assert.equal(result.unpack.tgsMs, 9);
        assert.equal(result.unpack.tlottieMs, 1);
        assert.equal(result.row.pack, 'P');
        assert.equal(result.row.faster, 'tgs');
        assert.equal(result.row.pairedDeltaMs, -1);
        assert.equal(result.row.winRate, 1);
        assert.ok(result.summary.includes('tgs +33.3% vs tlottie (parse+render)'));
        assert.ok(result.summary.includes('wins 2/0'));
        assert.ok(result.summary.includes('render'));
    });

    test('compares the two selected engines when tlottie is not part of the run', () => {
        const stdout = runModule([
            `import { formatReportSummary, makeReport } from ${JSON.stringify(REPORT)};`,
            'const row = (file, ms) => ({ file, pack: "P", unpackMs: 1, parseMs: 1, renderMs: ms, totalMs: 1 + ms });',
            'const mk = (ms) => ({ done: 2, summary: { render: { median: ms }, parse: { median: 1 }, unpack: { median: 1 }, total: { median: 1 + ms } }, perFile: [row("a", ms), row("b", ms)], perPack: [{ pack: "P", files: 2, parse: { median: 1 }, render: { median: ms }, unpack: { median: 1 }, total: { median: 1 + ms } }] });',
            'const results = { tgs: mk(1), "tgs-c": mk(2) };',
            'const config = { mode: "packs", px: 64, frames: 12, backends: ["tgs", "tgs-c"], basis: "render", label: "" };',
            'const report = makeReport({ config, fileCount: 2, results, environment: {}, startedAt: "a", finishedAt: "b", durationMs: 5 });',
            'console.log(JSON.stringify({ pair: report.comparison.backends, faster: report.comparison.faster, row: report.comparison.perPack[0].faster, summary: formatReportSummary(report) }));',
        ]);
        const result = JSON.parse(stdout);
        assert.deepEqual(result.pair, ['tgs', 'tgs-c']);
        assert.equal(result.faster, 'tgs');
        assert.equal(result.row, 'tgs');
        assert.ok(result.summary.includes('tgs +50.0% vs tgs-c (render)'), result.summary);
    });

    test('a single-backend summary shows the total and keeps render separate', () => {
        const stdout = runModule([
            `import { formatReportSummary, makeReport } from ${JSON.stringify(REPORT)};`,
            'const report = makeReport({ config: { mode: "packs", px: 64, frames: 12, backends: ["tgs"] },',
            '  fileCount: 1, results: { tgs: { done: 1, summary: { render: { median: 0.1 }, total: { median: 3.2 } } } },',
            '  environment: {}, startedAt: "a", finishedAt: "b", durationMs: 5 });',
            'console.log(formatReportSummary(report));',
        ]);
        assert.ok(stdout.includes('tgs 3.20 ms (render 0.10 ms)'), stdout);
    });

    test('CLI prints the normalized config without launching a browser', () => {
        const config = JSON.parse(runCli([
            '--print-config', '--mode', 'all', '--px=96', '--backends', 'tgs', '--limit', '3',
        ]));
        assert.deepEqual(config, {
            mode: 'all',
            packs: [],
            wholePacks: true,
            perPack: 50,
            limit: 3,
            px: 96,
            frames: 12,
            sampleRenders: 16,
            interleaveChunk: 64,
            phaseRepeats: 5,
            backends: ['tgs'],
            backendOrder: 'auto',
            files: [],
            metrics: [],
            basis: 'engine',
            label: '',
        });
    });

    test('CLI config files are overridden by explicit flags', () => {
        const dir = mkdtempSync(join(tmpdir(), 'tgs-bench-config-'));
        try {
            const file = join(dir, 'config.json');
            writeFileSync(file, JSON.stringify({ mode: 'all', px: 200, label: 'from file', frames: 30 }));
            const config = JSON.parse(runCli(['--print-config', '--config', file, '--px', '64']));
            assert.equal(config.mode, 'all');
            assert.equal(config.px, 64);
            assert.equal(config.frames, 30);
            assert.equal(config.label, 'from file');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('CLI calls the browser API and maps the expected version', () => {
        const cli = readFileSync(CLI, 'utf8');
        assert.ok(cli.includes('EXPECTED_API_VERSION = 2'), 'CLI must pin the browser API version');
        assert.ok(cli.includes('globalThis.__TGS_BENCH__.run('));
        assert.ok(cli.includes('globalThis.__TGS_BENCH__?.version'));
        assert.ok(cli.includes('tgs-bench/2'));
        assert.ok(cli.includes("--out <file>"));
        assert.ok(cli.includes('node:url'), 'CDP uses built-in WebSocket, no extra npm dependency');
        assert.ok(!/from\s+['"]ws['"]/.test(cli));
        const help = runCli(['--help']);
        assert.ok(help.includes('--whole-packs'));
        assert.ok(help.includes('--print-config'));

        const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
        assert.equal(pkg.scripts.bench, 'node scripts/bench.mjs');
    });

    test('progress sums both engines and reaches full only after the last one', () => {
        const stdout = runModule([
            `import { runBenchmark } from ${JSON.stringify(BENCH_API)};`,
            'const base = { mode: "all", limit: 4, px: 4, frames: 1, sampleRenders: 1,',
            '  phaseRepeats: 1, interleaveChunk: 2, backendOrder: "default",',
            '  backends: ["tgs", "tlottie"] };',
            'const hooks = { runId: "progress-test", clearShardCache: false,',
            '  loadBackend: async () => ({ create: () => ({ frames: 1, render: () => {}, free: () => {} }) }),',
            '  readFixture: async () => ({ json: "{}", fetchMs: 1, unpackMs: 2 }) };',
            'const first = await runBenchmark(base, hooks);',
            'const resume = { backends: { tlottie: { done: 4, errors: 0, initMs: 1,',
            '  perFile: first.backends.tlottie.perFile } } };',
            'const events = [];',
            'await runBenchmark(base, { ...hooks, resume,',
            '  onProgress: (p) => events.push(p) });',
            'const tgs = events.filter((p) => p.backend === "tgs");',
            'const aggregate = events.map((p) => p.done);',
            'console.log(JSON.stringify({',
            '  firstBackendDone: tgs[0].backendDone, lastBackendDone: tgs.at(-1).backendDone,',
            '  total: events[0].total, first: aggregate[0], last: aggregate.at(-1),',
            '  monotonic: aggregate.every((v, i) => i === 0 || v >= aggregate[i - 1]),',
            '}));',
        ]);
        const result = JSON.parse(stdout);
        assert.ok(result.firstBackendDone < 4,
            'the still-running backend must not report the finished backend\'s total, got ' + result.firstBackendDone);
        assert.equal(result.lastBackendDone, 4, 'the running backend still reaches the end');
        assert.equal(result.total, 8, 'two engines of four files each');
        assert.ok(result.first >= 4 && result.first < 8, 'the resumed engine is already counted');
        assert.equal(result.last, 8, '100% only after both engines finish');
        assert.ok(result.monotonic, 'progress must never go back when the active engine changes');
    });
});
