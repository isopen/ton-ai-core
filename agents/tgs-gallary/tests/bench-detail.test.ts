import { strict as assert } from 'assert';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = join(__dirname, '..');
const APP = join(ROOT, 'app');
const DETAIL = pathToFileURL(join(APP, 'bench-detail.js')).href;

function runModule(lines: string[]): string {
    return execFileSync(process.execPath, ['--input-type=module', '-e', lines.join('\n')], {
        encoding: 'utf8',
        maxBuffer: 8 * 1024 * 1024,
    }).trim();
}

function report(packCount = 3) {
    return {
        config: { mode: 'all', px: 64, frames: 12, backends: ['tgs', 'tlottie'] },
        files: 16636,
        durationMs: 449285,
        startedAt: '2026-11-23T06:01:10.960Z',
        finishedAt: '2026-11-23T06:08:40.245Z',
        cancelled: false,
        backends: {
            tgs: {
                summary: {
                    render: { median: 0.25, p95: 0.67, avg: 0.28, min: 0, max: 2.25 },
                    unpack: { median: 5.5, p95: 11.6, avg: 4.5, min: 0.2, max: 174 },
                    parse: { median: 1.4, p95: 4.3, avg: 1.7, min: 0, max: 28.5 },
                    fetch: { median: 0, p95: 0.1, avg: 2.5, min: 0, max: 1187.4 },
                    loadMs: 6.9,
                    renderFps: 240,
                    frames: 175167,
                    errors: 0,
                },
                initMs: 12,
                pageFps: 60,
                done: 16636,
            },
            tlottie: {
                summary: {
                    render: { median: 0.24, p95: 0.62, avg: 0.27, min: 0, max: 2.1 },
                    unlock: 1,
                    unpack: { median: 5.1, p95: 10.6, avg: 4.2, min: 0.2, max: 170 },
                    parse: { median: 1.1, p95: 3.9, avg: 1.5, min: 0, max: 24 },
                    fetch: { median: 0, p95: 0.1, avg: 2.1, min: 0, max: 1100 },
                    loadMs: 6.4,
                    renderFps: 240,
                    frames: 174000,
                    errors: 1,
                },
                done: 16636,
            },
        },
        comparison: {
            wins: 7089,
            losses: 8366,
            comparisonBasis: 'parse+render',
            tgsTotalMs: 6.9,
            tlottieTotalMs: 6.4,
            tgsMedianMs: 0.25,
            tlottieMedianMs: 0.24,
            renderAdvantagePct: -4.17,
            tgsAdvantagePct: -7.81,
            paired: { pairedDeltaMs: 0.12, winRate: 0.48, significant: false },
            unpack: { tgsMs: 5.5, tlottieMs: 5.1, advantagePct: -7.5 },
            faster: 'tlottie',
            perPack: Array.from({ length: packCount }, (_, i) => ({
                pack: 'Pack' + i,
                files: 20,
                tgsMs: 0.9,
                tlottieMs: 0.8,
                filesCompared: 20,
                pairedDeltaMs: 0.1,
                winRate: 0.45,
                significant: false,
                tgsAdvantagePct: -12.5,
                faster: 'tlottie',
            })),
        },
        warnings: ['a warning', 'another warning'],
        environment: {
            userAgent: 'Mozilla/5.0'.repeat(30),
            href: 'https://app9208241906.tgcloud.ai/',
            devicePixelRatio: 2,
            hardwareConcurrency: 4,
            wasm: {
                tgs: { expected: '9afb7e49e0501590', actual: '9afb7e49e0501590', match: true, cacheKey: '9afb7e49e050', source: 'network' },
                tlottie: { actual: '06b84879a0db5a6e', source: 'network' },
            },
        },
    };
}

function build(packCount = 3, max?: number): any {
    const stdout = runModule([
        `import { makeDetail, DETAIL_MAX_CHARS, DETAIL_MAX_PACKS } from ${JSON.stringify(DETAIL)};`,
        `const report = ${JSON.stringify(report(packCount))};`,
        `const detail = makeDetail(report${max === undefined ? '' : ', ' + max});`,
        'process.stdout.write(JSON.stringify({ detail, limit: DETAIL_MAX_CHARS, packLimit: DETAIL_MAX_PACKS }) + "\\n");',
    ]);
    return JSON.parse(stdout);
}

describe('bounded monitor report', () => {
    test('keeps comparison, per-stage timings and per-pack rows', () => {
        const { detail } = build();
        assert.equal(detail.v, 1);
        assert.equal(detail.files, 16636);
        assert.equal(detail.durationMs, 449285);
        assert.deepEqual(detail.comparison, {
            backends: [],
            wins: 7089,
            losses: 8366,
            basis: 'parse+render',
            tgsTotalMs: 6.9,
            tlottieTotalMs: 6.4,
            tgsMedianMs: 0.25,
            tlottieMedianMs: 0.24,
            renderAdvantagePct: -4.17,
            tgsAdvantagePct: -7.81,
            paired: { deltaMs: 0.12, winRate: 0.48, significant: false },
            unpack: { tgsMs: 5.5, tlottieMs: 5.1, advantagePct: -7.5 },
            faster: 'tlottie',
        });
        assert.equal(detail.backends.length, 2);
        const tgs = detail.backends.find((item: any) => item.name === 'tgs');
        assert.deepEqual(tgs.render, { median: 0.25, p95: 0.67, avg: 0.28, min: 0, max: 2.25 });
        assert.equal(tgs.frames, 175167);
        assert.equal(tgs.initMs, 12);
        assert.equal(detail.perPack.length, 3);
        assert.equal(detail.perPack[0].deltaPct, -12.5);
        assert.deepEqual(
            [detail.perPack[0].pairedMs, detail.perPack[0].winRate, detail.perPack[0].significant],
            [0.1, 0.45, false],
        );
        assert.equal(detail.environment.cores, 4);
        assert.equal(detail.environment.wasm.tgs.actual, '9afb7e49e0501590');
        assert.equal(detail.environment.wasm.tgs.match, true);
        assert.equal(detail.environment.wasm.tlottie.actual, '06b84879a0db5a6e');
        assert.equal(tgs.total.median, 7.15, 'old reports derive a total from their phases');
        assert.equal(detail.backends.length, 2);
    });

    test('drops untrusted or oversized sections before writing to the cloud', () => {
        const big = build(400);
        assert.equal(big.detail.perPack.length, big.packLimit, 'pack rows are capped');
        assert.ok(big.detail.environment.userAgent.length <= 160, 'user agent is truncated');
        const small = build(3, 700);
        assert.ok(JSON.stringify(small.detail).length <= 700, 'the blob respects the byte budget');
        assert.equal(small.detail.perPack.length, 0, 'pack rows are trimmed first');
        assert.equal(small.detail.comparison.wins, 7089, 'headline metrics survive trimming');
        assert.equal(small.detail.backends.length, 2, 'stage timings survive trimming');
    });

    test('the browser mirror keeps reports for runs outside Telegram', () => {
        const stdout = runModule([
            'import { createRequire } from "node:module";',
            `const require = createRequire(${JSON.stringify(join(ROOT, 'probe.cjs'))});`,
            'const { JSDOM } = require("jsdom");',
            'const dom = new JSDOM("<div></div>", { url: "https://app9208241906.tgcloud.ai/" });',
            'globalThis.window = dom.window;',
            'globalThis.localStorage = dom.window.localStorage;',
            'window.Telegram = { WebApp: { initData: "", Serverless: { call() { throw new Error("no init data"); } } } };',
            `const { createBrowserRegistry } = await import(${JSON.stringify(pathToFileURL(join(APP, 'bench-registry.js')).href)});`,
            `const { makeDetail } = await import(${JSON.stringify(DETAIL)});`,
            'const registry = createBrowserRegistry();',
            'await registry.start({ id: "local-1", source: "ui", total: 2 });',
            'const report = ' + JSON.stringify(report()) + ';',
            'await registry.finish({ id: "local-1", state: "done", done: 2, total: 2, summary: { files: 2, durationMs: 100, comparison: {}, detail: makeDetail(report) } });',
            'const detail = await registry.detail("local-1");',
            'const missing = await registry.detail("nope");',
            'process.stdout.write(JSON.stringify({ detail, missing }) + "\\n");',
        ]);
        const { detail, missing } = JSON.parse(stdout);
        assert.equal(detail.comparison.faster, 'tlottie');
        assert.equal(detail.backends.length, 2);
        assert.equal(missing, null);
    });

    test('returns null for an empty report', () => {
        const stdout = runModule([
            `import { makeDetail } from ${JSON.stringify(DETAIL)};`,
            'process.stdout.write(JSON.stringify([makeDetail(null), makeDetail({}), makeDetail({ backends: {} })]) + "\\n");',
        ]);
        assert.deepEqual(JSON.parse(stdout), [null, null, null]);
    });
});
