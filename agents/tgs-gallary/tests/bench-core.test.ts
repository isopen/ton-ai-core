import { strict as assert } from 'assert';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const APP_DIR = join(__dirname, '..', 'app');
const CORE = pathToFileURL(join(APP_DIR, 'bench-core.js')).href;

function runModule(lines: string[]): string {
    return execFileSync(process.execPath, ['--input-type=module', '-e', lines.join('\n')], {
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
    }).trim();
}

describe('browser benchmark core', () => {
    test('selects packs with a per-pack cap in shard order', () => {
        const stdout = runModule([
            `import { DEFAULT_PER_PACK, DEFAULT_SIZE, buildFiles, defaultPacks, packOptions } from ${JSON.stringify(CORE)};`,
            'const options = packOptions();',
            'const chosen = options.slice(0, 2).map((o) => o.pack);',
            'const files = buildFiles(chosen, 3);',
            'let ordered = true;',
            'for (let i = 1; i < files.length; i++) {',
            '  const a = files[i - 1], b = files[i];',
            '  if (a.shard > b.shard || (a.shard === b.shard && a.offset > b.offset)) ordered = false;',
            '}',
            'console.log(JSON.stringify({ packs: options.length, chosen: files.length, ordered, defaults: defaultPacks().length, perPack: DEFAULT_PER_PACK, size: DEFAULT_SIZE }));',
        ]);
        assert.deepEqual(JSON.parse(stdout), {
            packs: 347,
            chosen: 6,
            ordered: true,
            defaults: 5,
            perPack: 50,
            size: 64,
        });
    });

    test('an empty pack selection selects nothing, not the whole corpus', () => {
        const stdout = runModule([
            `import { buildFiles } from ${JSON.stringify(CORE)};`,
            'const none = buildFiles([], 0);',
            'const all = buildFiles(null, 0);',
            'console.log(JSON.stringify({ none: none.length, all: all.length }));',
        ]);
        const result = JSON.parse(stdout);
        assert.equal(result.none, 0);
        assert.ok(result.all > 1000);
    });

    test('statistics, summary and formatting', () => {
        const stdout = runModule([
            `import { stat, summarize, formatMs, formatFps } from ${JSON.stringify(CORE)};`,
            'const s = stat([4, 1, 3, 2]);',
            'const sum = summarize({ fetch: [1], unpack: [2], parse: [3], render: [4] }, 12, 0);',
            'console.log(JSON.stringify({ s, sum, formats: [formatMs(0), formatMs(1.234), formatMs(12.3), formatFps(0), formatFps(59.6), formatMs(NaN)] }));',
        ]);
        const result = JSON.parse(stdout);
        assert.deepEqual(result.s, { median: 2, p95: 4, avg: 2.5, min: 1, max: 4 });
        assert.equal(result.sum.loadMs, 5);
        assert.equal(result.sum.renderFps, 240);
        assert.equal(result.sum.frames, 12);
        assert.deepEqual(result.formats, ['0.00 ms', '1.23 ms', '12.3 ms', '—', '60', '—']);
    });

    test('runBackend measures load, frames, per-pack rows and honours cancellation', () => {
        const stdout = runModule([
            `import { runBackend, countWins } from ${JSON.stringify(CORE)};`,
            'let clock = 0;',
            'const now = () => { clock += 0.5; return clock; };',
            'const files = [',
            '  { shard: "a", offset: 0, size: 1, pack: "P1", file: "f1.tgs" },',
            '  { shard: "a", offset: 1, size: 1, pack: "P1", file: "f2.tgs" },',
            '  { shard: "b", offset: 0, size: 1, pack: "P2", file: "f3.tgs" },',
            '];',
            'const readFixture = async () => ({ json: "{}", fetchMs: 1, unpackMs: 2 });',
            'const driver = { create: () => ({ frames: 2, render: () => {}, free: () => {} }) };',
            'const progress = [];',
            'const result = await runBackend({ driver, files, px: 4, frameCount: 3, readFixture, yieldNow: async () => {}, now, onProgress: (done, total) => progress.push([done, total]) });',
            'let checks = 0;',
            'const cancelled = await runBackend({ driver, files, px: 4, frameCount: 3, readFixture, yieldNow: async () => {}, now, shouldStop: () => ++checks > 1 });',
            'const wins = countWins([{ file: "f1.tgs", renderMs: 1 }, { file: "f2.tgs", renderMs: 3 }], [{ file: "f1.tgs", renderMs: 2 }, { file: "f2.tgs", renderMs: 2 }]);',
            'console.log(JSON.stringify({',
            '  done: result.done, frames: result.summary.frames, errors: result.summary.errors,',
            '  fetch: result.summary.fetch.median, unpack: result.summary.unpack.median,',
            '  parse: result.summary.parse.median, render: result.summary.render.median,',
            '  loadMs: result.summary.loadMs, perFile: result.perFile.length,',
            '  perPack: result.perPack.map((r) => r.pack), progress,',
            '  cancelled: cancelled.done, wins',
            '}));',
        ]);
        const result = JSON.parse(stdout);
        assert.equal(result.done, 3);
        assert.equal(result.frames, 6);
        assert.equal(result.errors, 0);
        assert.equal(result.fetch, 1);
        assert.equal(result.unpack, 2);
        assert.equal(result.parse, 0.5);
        assert.equal(result.render, 0.03125);
        assert.equal(result.loadMs, 2.5);
        assert.equal(result.perFile, 3);
        assert.deepEqual(result.perPack, ['P1', 'P2']);
        assert.ok(result.progress.some((row) => row[0] === 3 && row[1] === 3));
        assert.equal(result.cancelled, 1);
        assert.deepEqual(result.wins, { wins: 1, losses: 1 });
    });

    test('phase repeats are plumbed through and chunk ranges keep global indices', () => {
        const stdout = runModule([
            `import { runBackend } from ${JSON.stringify(CORE)};`,
            'let clock = 0;',
            'const now = () => { clock += 0.1; return clock; };',
            'const files = Array.from({ length: 4 }, (_, i) => ({ shard: "s", offset: i, size: 1, pack: "P", file: "f" + i }));',
            'let creates = 0;',
            'const driver = { create: () => { creates++; return { frames: 1, render: () => {}, free: () => {} }; } };',
            'const repeats = [];',
            'const readFixture = async (item, clock, signal, count) => { repeats.push(count); return { json: "{}", fetchMs: 0, unpackMs: 1 }; };',
            'const progress = [];',
            'const r = await runBackend({ driver, files, px: 2, frameCount: 1, sampleRenders: 1, warmupRenders: 0,',
            '  phaseRepeats: 3, start: 2, end: 4, readFixture, yieldNow: async () => {}, now,',
            '  onProgress: (done, total) => progress.push([done, total]) });',
            'console.log(JSON.stringify({ creates, repeats, done: r.done, rows: r.perFile.map((x) => x.file), progress }));',
        ]);
        const result = JSON.parse(stdout);
        assert.equal(result.creates, 6, 'three parses per file in the two-file window');
        assert.deepEqual(result.repeats, [3, 3], 'the repeat count reaches the fixture loader');
        assert.equal(result.done, 4, 'progress stays on global file indices');
        assert.deepEqual(result.rows, ['f2', 'f3']);
        assert.deepEqual(result.progress.at(-1), [4, 4]);
    });

    test('interleaved chunks skip aggregation but keep growing the caller-owned rows', () => {
        const stdout = runModule([
            `import { runBackend } from ${JSON.stringify(CORE)};`,
            'let clock = 0;',
            'const now = () => { clock += 0.1; return clock; };',
            'const files = Array.from({ length: 3 }, (_, i) => ({ shard: "s", offset: i, size: 1, pack: "P", file: "f" + i }));',
            'const driver = { create: () => ({ frames: 1, render: () => {}, free: () => {} }) };',
            'const readFixture = async () => ({ json: "{}", fetchMs: 0, unpackMs: 1 });',
            'const resume = { done: 1, errors: 0, perFile: [{ file: "f0", pack: "P", fetchMs: 0, unpackMs: 1, parseMs: 1, renderMs: 0.5, frames: 1 }] };',
            'const r = await runBackend({ driver, files, px: 2, frameCount: 1, sampleRenders: 1, warmupRenders: 0,',
            '  phaseRepeats: 1, start: 1, end: 3, readFixture, yieldNow: async () => {}, now,',
            '  resume, withSummary: false, reuseRows: true });',
            'const controller = new AbortController(); controller.abort();',
            'const stopped = await runBackend({ driver, files, px: 2, frameCount: 1, sampleRenders: 1, warmupRenders: 0,',
            '  phaseRepeats: 1, start: 1, end: 3, readFixture, yieldNow: async () => {}, now,',
            '  resume, withSummary: false, reuseRows: true, signal: controller.signal });',
            'console.log(JSON.stringify({ skipped: r.summary === null, packs: r.perPack.length,',
            '  rows: r.perFile.map((x) => x.file), shared: r.perFile === resume.perFile, done: r.done,',
            '  stoppedHasSummary: stopped.summary !== null }));',
        ]);
        const result = JSON.parse(stdout);
        assert.equal(result.skipped, true, 'an intermediate chunk must not rebuild the full summary');
        assert.equal(result.packs, 0, 'per-pack statistics are computed once at the end');
        assert.deepEqual(result.rows, ['f0', 'f1', 'f2'], 'saved and new rows stay in one array');
        assert.equal(result.shared, true, 'the caller-owned array is reused instead of cloned');
        assert.equal(result.done, 3);
        assert.equal(result.stoppedHasSummary, true, 'cancellation still produces a partial report');
    });

    test('abort interrupts the run while a fixture load is still pending', () => {
        const stdout = runModule([
            `import { runBackend } from ${JSON.stringify(CORE)};`,
            'const files = Array.from({ length: 5 }, (_, i) => ({ shard: "a", offset: i, size: 1, pack: "P", file: "f" + i }));',
            'const driver = { create: () => ({ frames: 1, render: () => {}, free: () => {} }) };',
            'const controller = new AbortController();',
            'let reads = 0;',
            'const readFixture = (item, now, signal) => new Promise((resolve, reject) => {',
            '  reads++;',
            '  if (signal) signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });',
            '});',
            'const started = Date.now();',
            'const pending = runBackend({ driver, files, px: 2, frameCount: 1, readFixture, yieldNow: async () => {}, now: () => 0, signal: controller.signal, shouldStop: () => controller.signal.aborted });',
            'await new Promise((r) => setTimeout(r, 10));',
            'controller.abort();',
            'const result = await pending;',
            'console.log(JSON.stringify({ reads, done: result.done, ms: Date.now() - started }));',
        ]);
        const result = JSON.parse(stdout);
        assert.equal(result.reads, 1, 'no further fixture is requested after abort');
        assert.equal(result.done, 0, 'the pending file is not counted');
        assert.ok(result.ms < 1000, 'cancel does not wait for a hanging load');
    });

    test('frame timing survives a coarse timer by batching renders', () => {
        const stdout = runModule([
            `import { SAMPLE_RENDERS, formatMs, runBackend } from ${JSON.stringify(CORE)};`,
            'let clock = 0;',
            'const now = () => Math.floor(clock);',
            'const files = [{ shard: "a", offset: 0, size: 1, pack: "P", file: "f.tgs" }];',
            'const readFixture = async () => ({ json: "{}", fetchMs: 1, unpackMs: 1 });',
            'const driver = { create: () => ({ frames: 12, render: () => { clock += 0.5; }, free: () => {} }) };',
            'const result = await runBackend({ driver, files, px: 4, frameCount: 12, readFixture, yieldNow: async () => {}, now });',
            'console.log(JSON.stringify({ batch: SAMPLE_RENDERS, renderMs: result.summary.render.median, formatted: formatMs(result.summary.render.median), frames: result.summary.frames }));',
        ]);
        const result = JSON.parse(stdout);
        assert.equal(result.batch, 16);
        assert.equal(result.renderMs, 0.5);
        assert.equal(result.formatted, '0.50 ms');
        assert.equal(result.frames, 12);
    });

    test('sampleRenders can raise the timing batch without changing defaults', () => {
        const stdout = runModule([
            `import { runBackend } from ${JSON.stringify(CORE)};`,
            'let clock = 0;',
            'let calls = 0;',
            'const files = [{ shard: "a", offset: 0, size: 1, pack: "P", file: "f.tgs" }];',
            'const readFixture = async () => ({ json: "{}", fetchMs: 0, unpackMs: 0 });',
            'const driver = { create: () => ({ frames: 12, render: () => { calls++; clock += 0.25; }, free: () => {} }) };',
            'const r = await runBackend({ driver, files, px: 4, frameCount: 12, sampleRenders: 40, readFixture, yieldNow: async () => {}, now: () => clock });',
            'console.log(JSON.stringify({ calls, renderMs: r.summary.render.median }));',
        ]);
        const result = JSON.parse(stdout);
        assert.equal(result.calls, 41);
        assert.equal(result.renderMs, 0.25);
    });

    test('warmup renders are executed but never counted in render time', () => {
        const stdout = runModule([
            `import { runBackend } from ${JSON.stringify(CORE)};`,
            'const files = [{ shard: "a", offset: 0, size: 1, pack: "P", file: "f.tgs" }];',
            'const readFixture = async () => ({ json: "{}", fetchMs: 0, unpackMs: 1 });',
            'const measure = async (warmupRenders) => {',
            '  let calls = 0;',
            '  let clock = 0;',
            '  const driver = { create: () => ({ frames: 1, render: () => { calls++; clock += 2; }, free: () => {} }) };',
            '  const r = await runBackend({ driver, files, px: 2, frameCount: 1, sampleRenders: 4, warmupRenders, readFixture, yieldNow: async () => {}, now: () => clock });',
            '  return { calls, renderMs: r.summary.render.median, totalMs: r.summary.total.median };',
            '};',
            'console.log(JSON.stringify({ withWarmup: await measure(1), without: await measure(0) }));',
        ]);
        const result = JSON.parse(stdout);
        assert.equal(result.without.calls, 4);
        assert.equal(result.withWarmup.calls, 5, 'exactly one warmup render runs');
        assert.equal(result.withWarmup.renderMs, result.without.renderMs, 'warmup does not enter the measured batch');
        assert.equal(result.withWarmup.totalMs, 1 + result.withWarmup.renderMs, 'total = unpack + parse + render');
    });

    test('per-file wins ignore the shared unpack cost', () => {
        const stdout = runModule([
            `import { countWins, engineFileCost } from ${JSON.stringify(CORE)};`,
            'const a = [{ file: "f", unpackMs: 9, parseMs: 1, renderMs: 0.2, totalMs: 10.2 }];',
            'const b = [{ file: "f", unpackMs: 0, parseMs: 1, renderMs: 0.3, totalMs: 1.3 }];',
            'const legacy = [{ file: "f", renderMs: 0.2 }];',
            'const legacyOther = [{ file: "f", renderMs: 0.3 }];',
            'const totalOnly = [{ file: "f", totalMs: 4 }];',
            'const totalOther = [{ file: "f", totalMs: 3 }];',
            'console.log(JSON.stringify({',
            '  engine: countWins(a, b), legacy: countWins(legacy, legacyOther),',
            '  totalOnly: countWins(totalOnly, totalOther),',
            '  cost: [engineFileCost(a[0]), engineFileCost(b[0])] }));',
        ]);
        const result = JSON.parse(stdout);
        assert.deepEqual(result.engine, { wins: 1, losses: 0 }, 'unpack must not reverse an engine win');
        assert.deepEqual(result.legacy, { wins: 1, losses: 0 }, 'old rows still compare renders');
        assert.deepEqual(result.totalOnly, { wins: 0, losses: 1 }, 'total-only rows keep the legacy fallback');
        assert.deepEqual(result.cost, [1.2, 1.3]);
    });

    test('single-frame files are timed by repeating the frame', () => {
        const stdout = runModule([
            `import { formatMs, runBackend } from ${JSON.stringify(CORE)};`,
            'let clock = 0;',
            'const now = () => Math.floor(clock);',
            'const files = [{ shard: "a", offset: 0, size: 1, pack: "StaticEmoji", file: "f.tgs" }];',
            'const readFixture = async () => ({ json: "{}", fetchMs: 1, unpackMs: 1 });',
            'const driver = { create: () => ({ frames: 1, render: () => { clock += 0.5; }, free: () => {} }) };',
            'const result = await runBackend({ driver, files, px: 4, frameCount: 12, readFixture, yieldNow: async () => {}, now });',
            'console.log(JSON.stringify({ renderMs: result.summary.render.median, formatted: formatMs(result.summary.render.median), frames: result.summary.frames }));',
        ]);
        const result = JSON.parse(stdout);
        assert.equal(result.renderMs, 0.5);
        assert.equal(result.formatted, '0.50 ms');
        assert.equal(result.frames, 1);
    });

    test('page FPS meter counts animation frames', () => {
        const stdout = runModule([
            `import { createPageMeter } from ${JSON.stringify(CORE)};`,
            'const callbacks = new Map();',
            'let next = 0;',
            'let clock = 0;',
            'globalThis.requestAnimationFrame = (cb) => { const id = ++next; callbacks.set(id, cb); return id; };',
            'globalThis.cancelAnimationFrame = (id) => callbacks.delete(id);',
            'const meter = createPageMeter(() => clock);',
            'meter.start();',
            'for (const time of [16, 32, 48, 64, 80]) {',
            '  const [id, cb] = [...callbacks.entries()].pop();',
            '  callbacks.delete(id);',
            '  cb(time);',
            '}',
            'clock = 100;',
            'console.log(JSON.stringify({ fps: meter.stop(), pending: callbacks.size }));',
        ]);
        assert.deepEqual(JSON.parse(stdout), { fps: 40, pending: 0 });
    });
});
