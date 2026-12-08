import { strict as assert } from 'assert';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const APP = join(__dirname, '..', 'app');
const ROOT = join(APP, '..', '..');
const read = (name: string) => readFileSync(join(APP, name), 'utf8');
const CORE = pathToFileURL(join(APP, 'bench-core.js')).href;

function runModule(lines: string[]): string {
    return execFileSync(process.execPath, ['--input-type=module', '-e', lines.join('\n')], {
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
    }).trim();
}

describe('gallery benchmark pages', () => {
    test('both pages are routed from the single SPA entry point', () => {
        const app = read('app.js');
        const html = read('index.html');
        assert.ok(html.includes('src="./app.js"'), 'the SPA entry point must load app.js');
        assert.ok(app.includes("from './bench.js'"), 'must import the benchmark pages');
        assert.ok(app.includes('path.indexOf(\'/bench-packs\')'), 'packs benchmark route');
        assert.ok(app.includes('path.indexOf(\'/bench-all\')'), 'all-files benchmark route');
        assert.ok(app.includes('path.indexOf(\'/bench-monitor\')'), 'run monitor route');
        assert.ok(app.includes("render(routeFor(location.pathname), container)"), 'renders the active route');
        assert.ok(app.includes("return PacksBench;"), 'packs route');
        assert.ok(app.includes("return AllBench;"), 'all-files route');
        assert.ok(app.includes("return BenchMonitor;"), 'monitor route');
        assert.ok(app.includes("history.pushState({}, '', url.pathname + url.search)"), 'internal navigation keeps benchmarks alive');
        assert.ok(app.includes("addEventListener('popstate'") && app.includes('renderRoute();'),
            'back navigation re-renders and re-asserts liveness');
        assert.ok(app.includes("from './fixture-loader.js'"), 'shares the browser fixture loader');
    });

    test('the UI exposes pack selection, cancellation and both metric groups', () => {
        const text = read('bench.js');
        assert.ok(text.includes('export function PacksBench'));
        assert.ok(text.includes('export function AllBench'));
        assert.ok(text.includes('PackPicker'));
        assert.ok(text.includes('Run benchmark'));
        assert.ok(text.includes('Cancel'));
        assert.ok(text.includes('render fps'));
        assert.ok(text.includes('page fps'));
        assert.ok(text.includes('gunzip'));
        assert.ok(text.includes('parse'));
        assert.ok(text.includes('ResultTable'));
        assert.ok(text.includes('return runBenchmark;'), 'the raw runner is the isolated fallback');
        assert.ok(text.includes('benchRunner()'), 'UI runs go through the installed API');
        assert.ok(text.includes('globalThis.__TGS_BENCH__'), 'the API is discovered at runtime');
        assert.ok(text.includes('live.report'), 'returning to a bench page restores the live result');
        assert.ok(text.includes("typeof api.cancel === 'function'"), 'Cancel works after leaving the bench page');
        assert.ok(read('bench-api.js').includes('hooks.onStage')
            && read('bench-api.js').includes('hooks.onProgress'), 'the API forwards UI progress hooks');
        assert.ok(text.includes('onProgress: ({ backend, done, total })'));
        assert.ok(read('app.js').includes('installBenchApi(globalThis,'),
            'browser API is installed on every route');
        assert.ok(read('app.js').includes('__TGS_BENCH_NO_REGISTRY__'),
            'the CLI can disable the in-page reporter');
        assert.ok(text.includes("label: 'size', value: px, min: 1"), 'size is a free positive number');
        assert.ok(!text.includes('BENCH_SIZES'), 'size presets must not limit the input');
        assert.ok(text.includes("label: 'per pack', value: perPack, min: 1, max: 500,"));
        assert.ok(text.includes('useState(true)'), 'whole-pack mode is active by default');
        assert.ok(text.includes("'Whole packs'"), 'exposes the whole-pack toggle');
        assert.ok(text.includes('isPacks && !wholePack ? perPack : 0'), 'whole-pack mode lifts the per-pack cap');
        assert.ok(!text.includes('FPS_OPTIONS'), 'FPS is measured, not configured');
    });

    test('UI and CLI use the same five phase repeats from one config', () => {
        const stdout = runModule([
            `import { PHASE_REPEATS } from ${JSON.stringify(CORE)};`,
            `import { normalizeConfig } from ${JSON.stringify(pathToFileURL(join(APP, 'bench-report.js')).href)};`,
            'console.log(JSON.stringify({ shared: PHASE_REPEATS, cli: normalizeConfig({}).phaseRepeats }));',
        ]);
        const values = JSON.parse(stdout);
        assert.equal(values.shared, 5, 'both runners use five repeats');
        assert.equal(values.cli, values.shared, 'CLI normalisation has no separate default');
        assert.ok(!read('bench-core.js').includes('UI_PHASE_REPEATS'),
            'the UI-specific constant must not survive');
        assert.ok(!read('bench.js').includes('UI_PHASE_REPEATS')
            && read('bench.js').includes('phaseRepeats: PHASE_REPEATS'),
        'the UI passes the shared repeat count');
    });

    test('benchmark and loader code stay browser-only', () => {
        for (const file of ['bench.js', 'bench-core.js', 'bench-api.js', 'bench-report.js', 'bench-registry.js', 'bench-registry-local.js', 'bench-monitor.js', 'fixture-loader.js']) {
            const text = read(file);
            for (const bad of [/node:/, /require\s*\(/, /\bprocess\./, /\bBuffer\b/, /from\s+['"]@/, /from\s+['"]node/]) {
                assert.ok(!bad.test(text), `${file} must be browser-safe: ${bad}`);
            }
        }
        assert.ok(read('render-backends.js').includes("new URL('./vendor/tlottie/tlottie.wasm', import.meta.url)"),
            'tlottie wasm must resolve from the module, not the routed URL');
    });

    test('fixtures are inflated synchronously instead of via a stream task', () => {
        const loader = read('fixture-loader.js');
        assert.ok(loader.includes("from './vendor/fflate/fflate.js'"), 'sync inflate is vendored into the app');
        assert.ok(loader.includes('gunzipSync('), 'the hot path uses a sync inflate');
        assert.ok(!loader.includes('new DecompressionStream('), 'no per-file async stream boundary');
        const vendor = readFileSync(join(APP, 'vendor', 'fflate', 'fflate.js'), 'utf8');
        assert.ok(vendor.includes('fflate 0.8.3'), 'vendored version is recorded for audits');

        const json = '{"v":"5.7.4","layers":[]}';
        const stdout = runModule([
            'import { gzipSync } from "node:zlib";',
            `import { decodeFixture } from ${JSON.stringify(pathToFileURL(join(APP, 'fixture-loader.js')).href)};`,
            `const json = ${JSON.stringify(json)};`,
            'const value = decodeFixture(gzipSync(Buffer.from(json)));',
            'console.log(JSON.stringify({ type: typeof value, value, thenable: Boolean(value && value.then) }));',
        ]);
        assert.deepEqual(JSON.parse(stdout), { type: 'string', value: json, thenable: false });
    });

    test('both pages render in a DOM without touching Node APIs', () => {
        const stdout = runModule([
            'import { createRequire } from "node:module";',
            `const require = createRequire(${JSON.stringify(join(ROOT, 'probe.cjs'))});`,
            'const { JSDOM } = require("jsdom");',
            'const dom = new JSDOM(\'<div id="packs"></div><div id="all"></div><div id="monitor"></div>\');',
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
            `const { render } = await import(${JSON.stringify(pathToFileURL(join(APP, 'vendor', 'atom', 'render.js')).href)});`,
            `const { PacksBench, AllBench } = await import(${JSON.stringify(pathToFileURL(join(APP, 'bench.js')).href)});`,
            `const { BenchMonitor } = await import(${JSON.stringify(pathToFileURL(join(APP, 'bench-monitor.js')).href)});`,
            'render(PacksBench, document.getElementById("packs"));',
            'render(AllBench, document.getElementById("all"));',
            'render(BenchMonitor, document.getElementById("monitor"));',
            'await new Promise((r) => setTimeout(r, 30));',
            'const packs = document.getElementById("packs");',
            'const all = document.getElementById("all");',
            'const monitor = document.getElementById("monitor");',
            'const probe = {',
            '  packsTitle: packs.textContent.includes("Bench · packs"),',
            '  picker: packs.querySelectorAll(".pack-row").length,',
            '  run: packs.textContent.includes("Run benchmark"),',
            '  whole: [...packs.querySelectorAll("button")].find((b) => b.textContent === "Whole packs")?.className,',
            '  perPackDisabled: [...packs.querySelectorAll("input")].find((i) => i.parentElement?.textContent?.includes("per pack"))?.disabled,',
            '  stats: packs.querySelector(".stats")?.textContent,',
            '  allTitle: all.textContent.includes("Bench · all"),',
            '  allPicker: all.querySelectorAll(".pack-row").length,',
            '  monitorTitle: monitor.textContent.includes("Bench · runs"),',
            '  monitorControls: monitor.querySelectorAll("button").length,',
            '  nav: document.querySelectorAll(".nav-link").length',
            '};',
            'process.stdout.write(JSON.stringify(probe) + "\\n", () => process.exit(0));',
        ]);
        const result = JSON.parse(stdout);
        assert.equal(result.packsTitle, true);
        assert.equal(result.run, true);
        assert.ok(result.picker > 0);
        assert.equal(result.whole, 'pbtn primary');
        assert.equal(result.perPackDisabled, true);
        assert.ok(/5 packs · \d+ files/.test(result.stats), result.stats);
        assert.equal(result.allTitle, true);
        assert.equal(result.allPicker, 0);
        assert.equal(result.monitorTitle, true);
        assert.ok(result.monitorControls >= 3, 'monitor offers refresh, auto and clear controls');
        assert.equal(result.nav, 12, 'three pages share the four-link navigation');
    });

    test('the first Run click after Cancel is not rejected while the runner is still finishing', () => {
        const stdout = runModule([
            'import { createRequire } from "node:module";',
            `const require = createRequire(${JSON.stringify(join(ROOT, 'probe.cjs'))});`,
            'const { JSDOM } = require("jsdom");',
            'const dom = new JSDOM(\'<div id="all"></div>\');',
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
            `const { render } = await import(${JSON.stringify(pathToFileURL(join(APP, 'vendor', 'atom', 'render.js')).href)});`,
            `const { AllBench } = await import(${JSON.stringify(pathToFileURL(join(APP, 'bench.js')).href)});`,
            'const listeners = new Set();',
            'const calls = [];',
            'const status = { running: false, done: 0, total: 0, backend: "", report: null, error: "", resumed: false };',
            'let release = null;',
            'globalThis.__TGS_BENCH__ = {',
            '  status,',
            '  subscribe(fn) { listeners.add(fn); fn(status); return () => listeners.delete(fn); },',
            '  async run() {',
            '    if (status.running) throw new Error("a benchmark is already running");',
            '    calls.push(1);',
            '    status.running = true;',
            '    status.done = 0;',
            '    status.total = 10;',
            '    for (const fn of listeners) fn(status);',
            '    await new Promise((resolve) => { release = resolve; });',
            '    status.running = false;',
            '    for (const fn of listeners) fn(status);',
            '  },',
            '  cancel() { if (release) release(); },',
            '};',
            'render(AllBench, document.getElementById("all"));',
            'await new Promise((r) => setTimeout(r, 20));',
            'const byText = (text) => [...document.querySelectorAll("button")].find((b) => b.textContent === text);',
            'const click = (text) => byText(text).dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));',
            'click("Run benchmark");',
            'await new Promise((r) => setTimeout(r, 20));',
            'click("Cancel");',
            'click("Run benchmark");',
            'await new Promise((r) => setTimeout(r, 20));',
            'const during = { calls: calls.length, disabled: byText("Run benchmark").disabled,',
            '  error: document.querySelector(".bench-error")?.textContent || "" };',
            'if (release) release();',
            'await new Promise((r) => setTimeout(r, 20));',
            'const after = { calls: calls.length, disabled: byText("Run benchmark").disabled,',
            '  error: document.querySelector(".bench-error")?.textContent || "" };',
            'click("Run benchmark");',
            'await new Promise((r) => setTimeout(r, 20));',
            'const restarted = { calls: calls.length, running: status.running };',
            'if (release) release();',
            'process.stdout.write(JSON.stringify({ during, after, restarted }) + "\\n", () => process.exit(0));',
        ]);
        const result = JSON.parse(stdout);
        assert.deepEqual(result.during, { calls: 1, disabled: true, error: '' },
            'a click in the Cancel window must neither start a second run nor show a stale error');
        assert.deepEqual(result.after, { calls: 1, disabled: false, error: '' },
            'the button becomes usable once the runner actually finishes');
        assert.deepEqual(result.restarted, { calls: 2, running: true },
            'the next real click starts the benchmark');
    });
});
