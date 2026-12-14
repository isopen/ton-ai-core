#!/usr/bin/env node

import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createCliRegistry } from './bench-registry.mjs';
import { defaultBenchProgressFile, progressWriteKey, shouldWriteProgress, writeBenchProgress } from './bench-progress.mjs';
import { makeDetail } from '../app/bench-detail.js';

const APP_DIR = join(fileURLToPath(new URL('.', import.meta.url)), '..', 'app');
const DEFAULT_URL = 'https://app9208241906.tgcloud.ai/';
const EXPECTED_API_VERSION = 2;
const CLI_BURST_WRITES = 4;
const CLI_BURST_MS = 3000;
const CLI_STEADY_MS = 30000;
const CLI_BRIDGE_SEND = '__TGS_BENCH_CLI_SEND__';
const CLI_BRIDGE_RESOLVE = '__TGS_BENCH_CLI_RESOLVE__';
const CLI_BRIDGE_BOOTSTRAP = `(() => {
    let seq = 0;
    const waiting = new Map();
    globalThis.__TGS_BENCH_CLI_CALL__ = (payload) => new Promise((resolve, reject) => {
        const token = 'cli-' + (++seq);
        waiting.set(token, { resolve, reject });
        globalThis.__TGS_BENCH_CLI_SEND__(JSON.stringify({ token, payload }));
    });
    globalThis.__TGS_BENCH_CLI_RESOLVE__ = (token, ok, text) => {
        const entry = waiting.get(token);
        if (!entry) return;
        waiting.delete(token);
        let value = null;
        try { value = JSON.parse(text); } catch {}
        if (ok) entry.resolve(value);
        else entry.reject(new Error(value && value.message ? value.message : String(value)));
    };
})();`;

const HELP = `tgs-gallary headless benchmark

Usage:
  node scripts/bench.mjs [options]

Options:
  --url <url>          page to open (default ${DEFAULT_URL})
  --mode all|packs     corpus selection (default packs)
  --packs a,b,c        pack names, comma separated (default Top 5)
  --files a,b          benchmark only files whose path contains any of these
                       tokens (id or Pack/id), overrides --packs
  --whole-packs        use every file of each pack (default)
  --no-whole-packs     honour --per-pack instead
  --per-pack <n>       files per pack when --no-whole-packs (default 50)
  --limit <n>          cap the selected file count (0 = no cap)
  --px <n>             render size in pixels (default 64)
  --frames <n>         frames per file, 1..120 (default 12)
  --samples <n>        render repetitions per file (default 16)
  --backends a,b       subset of tgs,tgs-c,tgs-ts,tgs-ts-gl,tlottie (default all)
  --backend-order auto|default|reverse
                       execution order (default auto, rotated by run id)
  --basis engine|render
                       comparison basis (default engine = parse+render)
  --label <text>       label stored in the report
  --config <file>      JSON file with the same config fields
  --out <file>         also write the JSON report to this file
  --progress-file <file>
                       JSON progress file for live cards (default: /tmp/opencode)
  --no-progress        disable the progress file
  --compact            single-line JSON on stdout
  --timeout <ms>       benchmark timeout (default 900000)
  --chrome <path>      Chrome/Chromium executable (default google-chrome)
  --no-headless        show the browser window
  --port <n>           fixed CDP port (default: pick a free one)
  --no-registry        do not register this run in the cloud monitor
  --stress             run the C heap-leak stress instead of a speed bench
  --hold <n>           renderers held alive per stress cycle (default 40)
  --cycles <n>         stress cycles (default 10)
  --profile <file>     write a Chrome CPU profile for the run
  --print-config       print the normalized config and exit
  --help               show this help

stdout: full JSON report. stderr: progress and a one-line summary.
The run is registered in the cloud benchmark registry; open /bench-monitor
in the Mini App to watch it. Registry failures are warnings, not errors.
`;

function parseArgs(argv) {
    const opts = {
        url: DEFAULT_URL,
        chrome: process.env.CHROME_PATH || 'google-chrome',
        headless: true,
        port: 0,
        timeout: 900000,
        loadTimeout: 60000,
        pretty: true,
        out: '',
        progressFile: defaultBenchProgressFile(),
        configFile: '',
        printConfig: false,
        help: false,
        registry: true,
        stress: false,
        hold: 40,
        cycles: 10,
        profile: '',
        config: {},
    };
    const known = new Set([
        'url', 'mode', 'packs', 'files', 'whole-packs', 'per-pack', 'limit', 'px', 'frames',
        'samples', 'backends', 'backend-order', 'basis', 'label', 'config', 'out', 'progress-file', 'timeout', 'chrome', 'port',
        'stress', 'hold', 'cycles', 'profile',
    ]);

    for (let i = 0; i < argv.length; i++) {
        const raw = argv[i];
        if (raw === '--help' || raw === '-h') {
            opts.help = true;
            continue;
        }
        if (raw === '--print-config') {
            opts.printConfig = true;
            continue;
        }
        if (raw === '--compact') {
            opts.pretty = false;
            continue;
        }
        if (raw === '--no-headless') {
            opts.headless = false;
            continue;
        }
        if (raw === '--no-registry') {
            opts.registry = false;
            continue;
        }
        if (raw === '--no-progress') {
            opts.progressFile = '';
            continue;
        }
        if (raw === '--stress') {
            opts.stress = true;
            opts.progressFile = '';
            continue;
        }
        if (raw === '--whole-packs') {
            opts.config.wholePacks = true;
            continue;
        }
        if (raw === '--no-whole-packs') {
            opts.config.wholePacks = false;
            continue;
        }
        if (!raw.startsWith('--')) throw new Error('unexpected argument: ' + raw);
        const eq = raw.indexOf('=');
        const name = eq > 0 ? raw.slice(2, eq) : raw.slice(2);
        const value = eq > 0 ? raw.slice(eq + 1) : argv[++i];
        if (!known.has(name)) throw new Error('unknown option: --' + name);
        if (value === undefined) throw new Error('--' + name + ' needs a value');

        switch (name) {
            case 'url': opts.url = value; break;
            case 'config': opts.configFile = value; break;
            case 'out': opts.out = value; break;
            case 'progress-file': opts.progressFile = value; break;
            case 'chrome': opts.chrome = value; break;
            case 'timeout': opts.timeout = Math.max(1000, Number(value) || 900000); break;
            case 'port': opts.port = Math.max(0, Math.floor(Number(value)) || 0); break;
            case 'mode': opts.config.mode = value; break;
            case 'packs': opts.config.packs = value.split(',').map((s) => s.trim()).filter(Boolean); break;
            case 'files': opts.config.files = value.split(',').map((s) => s.trim()).filter(Boolean); break;
            case 'backends': opts.config.backends = value.split(',').map((s) => s.trim()).filter(Boolean); break;
            case 'backend-order': opts.config.backendOrder = value; break;
            case 'basis': opts.config.basis = value; break;
            case 'label': opts.config.label = value; break;
            case 'whole-packs': opts.config.wholePacks = value !== 'false'; break;
            case 'per-pack': opts.config.perPack = Number(value); break;
            case 'limit': opts.config.limit = Number(value); break;
            case 'px': opts.config.px = Number(value); break;
            case 'frames': opts.config.frames = Number(value); break;
            case 'samples': opts.config.sampleRenders = Number(value); break;
            case 'hold': opts.hold = Number(value); break;
            case 'cycles': opts.cycles = Number(value); break;
            case 'profile': opts.profile = value; break;
            default: break;
        }
    }
    return opts;
}

async function loadConfig(opts) {
    if (!opts.configFile) return opts.config;
    const text = await readFile(opts.configFile, 'utf8');
    const fromFile = JSON.parse(text);
    if (!fromFile || typeof fromFile !== 'object' || Array.isArray(fromFile)) {
        throw new Error('--config must contain a JSON object');
    }
    return { ...fromFile, ...opts.config };
}

async function launchChrome(opts) {
    const profile = await mkdtemp(join(tmpdir(), 'tgs-bench-chrome-'));
    const args = [
        ...(opts.headless ? ['--headless=new'] : []),
        '--no-sandbox',
        '--disable-gpu',
        '--disable-background-timer-throttling',
        '--disable-renderer-backgrounding',
        '--disable-backgrounding-occluded-windows',
        '--disable-features=CalculateNativeWinOcclusion',
        '--disable-dev-shm-usage',
        '--remote-allow-origins=*',
        `--remote-debugging-port=${opts.port}`,
        `--user-data-dir=${profile}`,
        '--window-size=1280,900',
        'about:blank',
    ];
    const child = spawn(opts.chrome, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let chromeLog = '';
    child.stderr.on('data', (chunk) => {
        chromeLog = (chromeLog + chunk.toString()).slice(-4000);
    });
    const spawnError = new Promise((_, reject) => child.once('error', reject));

    try {
        let port = opts.port;
        const portFile = join(profile, 'DevToolsActivePort');
        for (let i = 0; i < 100 && !port; i++) {
            try {
                const first = (await readFile(portFile, 'utf8')).split('\n')[0].trim();
                if (Number(first) > 0) port = Number(first);
            } catch {}
            if (child.exitCode !== null) break;
            await Promise.race([delay(100), spawnError]);
        }
        if (!port) throw new Error('Chrome did not open a debugging port' + (chromeLog ? ': ' + chromeLog.slice(-300) : ''));

        let targets = [];
        for (let i = 0; i < 50; i++) {
            try {
                targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
                if (targets.some((t) => t.type === 'page')) break;
            } catch {}
            await delay(100);
        }
        const page = targets.find((t) => t.type === 'page');
        if (!page) throw new Error('Chrome has no page target');
        return { child, profile, page };
    } catch (e) {
        child.kill('SIGKILL');
        await rm(profile, { recursive: true, force: true }).catch(() => {});
        throw e;
    }
}

function connect(page) {
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    const diagnostics = [];
    const bindings = new Map();
    let seq = 0;
    const pending = new Map();

    const ready = new Promise((resolve, reject) => {
        ws.addEventListener('open', resolve, { once: true });
        ws.addEventListener('error', () => reject(new Error('CDP websocket connection failed')), { once: true });
    });

    ws.addEventListener('message', (event) => {
        let msg;
        try {
            msg = JSON.parse(String(event.data));
        } catch {
            return;
        }
        if (msg.method === 'Runtime.bindingCalled') {
            const handler = bindings.get(msg.params?.name);
            if (handler) handler(msg.params.payload);
            return;
        }
        const waiter = pending.get(msg.id);
        if (waiter) {
            pending.delete(msg.id);
            clearTimeout(waiter.timer);
            if (msg.error) waiter.reject(new Error(msg.error.message || 'CDP error'));
            else waiter.resolve(msg);
            return;
        }
        if (msg.method === 'Runtime.exceptionThrown') {
            const detail = msg.params?.exceptionDetails;
            diagnostics.push({ type: 'exception', text: String(detail?.text || 'exception') });
        } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
            const text = (msg.params.args || []).map((a) => a.value ?? a.description ?? '').join(' ');
            if (!text.includes('Serverless endpoints need initData')) diagnostics.push({ type: 'console', text });
        } else if (msg.method === 'Log.entryAdded' && msg.params?.entry?.level === 'error') {
            const entry = msg.params.entry;
            if (!String(entry.url || '').endsWith('/favicon.ico')) {
                diagnostics.push({ type: 'log', text: String(entry.text || ''), url: entry.url || '' });
            }
        }
    });

    const send = (method, params = {}, timeout = 30000) => new Promise((resolve, reject) => {
        const id = ++seq;
        const timer = setTimeout(() => {
            pending.delete(id);
            reject(new Error('CDP timeout: ' + method));
        }, timeout);
        pending.set(id, { resolve, reject, timer });
        ws.send(JSON.stringify({ id, method, params }));
    });

    const evaluate = async (expression, options = {}) => {
        const reply = await send('Runtime.evaluate', {
            expression,
            awaitPromise: Boolean(options.awaitPromise),
            returnByValue: true,
        }, options.timeout || 30000);
        const details = reply.result?.exceptionDetails;
        if (details) {
            const error = details.exception?.description || details.text || 'evaluation failed';
            throw new Error(error);
        }
        return reply.result?.result?.value;
    };

    return {
        ws,
        ready,
        send,
        evaluate,
        diagnostics,
        onBinding(name, handler) { bindings.set(name, handler); },
    };
}

async function main() {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) {
        process.stdout.write(HELP);
        return;
    }
    const reportModule = await import(pathToFileURL(join(APP_DIR, 'bench-report.js')).href);
    const config = reportModule.normalizeConfig(await loadConfig(opts));
    if (opts.printConfig) {
        process.stdout.write(JSON.stringify(config, null, 2) + '\n');
        return;
    }

    const runId = randomUUID();
    const registry = opts.registry ? createCliRegistry() : null;
    const registryWarnings = [];
    const fileCount = reportModule.selectFiles(config).length;
    const engineCount = Math.max(1, Array.isArray(config.backends) ? config.backends.length : 1);
    const totalWork = opts.stress ? opts.hold * opts.cycles : fileCount * engineCount;
    const registryConfig = opts.stress
        ? { ...config, backends: ['tgs-c'], stress: { hold: opts.hold, cycles: opts.cycles } }
        : config;
    let progressStartedAt = Date.now();
    let lastProgressFileKey = '';
    let lastProgressFileAt = 0;
    const etaOf = (done, total, elapsed) => done > 0 && total > done && elapsed > 0
        ? Math.round(elapsed * (total - done) / done)
        : 0;
    const writeProgress = async (data) => {
        if (!opts.progressFile) return false;
        return writeBenchProgress(opts.progressFile, {
            runId,
            source: 'cli',
            label: config.label,
            files: fileCount,
            ...data,
        });
    };
    const writeRunningProgress = async (data) => {
        const now = Date.now();
        if (!shouldWriteProgress(lastProgressFileKey, lastProgressFileAt, data, now)) return false;
        const ok = await writeProgress(data);
        if (ok) {
            lastProgressFileKey = progressWriteKey(data);
            lastProgressFileAt = now;
        }
        return ok;
    };
    const startProgress = {
        state: 'running',
        backend: '',
        done: 0,
        total: totalWork,
        elapsedMs: 0,
        etaMs: 0,
    };
    await writeProgress(startProgress);
    lastProgressFileKey = progressWriteKey(startProgress);
    lastProgressFileAt = Date.now();
    const emit = async (action, payload) => {
        if (!registry || typeof registry[action] !== 'function') return null;
        try {
            return await registry[action](payload);
        } catch (e) {
            const message = 'registry ' + action + ': ' + (e && e.message ? e.message : String(e));
            if (registryWarnings.length < 10) registryWarnings.push(message);
            process.stderr.write('[bench] ' + message + '\n');
            return null;
        }
    };
    const emitWithRetry = async (action, payload, attempts = 6) => {
        for (let i = 0; i < attempts; i++) {
            const result = await emit(action, payload);
            if (result !== null) return result;
            if (i + 1 < attempts) await delay(Math.min(1000 * (2 ** i), 16000));
        }
        return null;
    };

    process.stderr.write('[bench] run ' + runId + '\n');
    const bridgeStart = Date.now();
    await emit('start', {
        id: runId,
        source: 'cli',
        config: registryConfig,
        files: fileCount,
        total: totalWork,
        label: config.label || (opts.stress ? 'C heap stress' : ''),
        startedAt: new Date().toISOString(),
    });
    process.stderr.write('[bench] opening ' + opts.url + '\n');
    let chrome = null;
    let cdp = null;
    let report = null;
    let failure = '';
    let progressWrites = 0;
    let lastProgressAt = 0;
    let lastHeartbeatAt = 0;
    let lastLogged = '';
    const lastResults = new Map();
    let finishPayload = null;
    let finishLanded = false;
    const callRegistryAction = async (action, payload) => {
        if (action === 'progress') {
            const done = Math.max(0, Math.floor(Number(payload.done) || 0));
            const total = Math.max(0, Math.floor(Number(payload.total) || 0));
            const elapsed = Date.now() - progressStartedAt;
            await writeRunningProgress({
                state: 'running',
                backend: String(payload.backend || ''),
                done,
                total,
                elapsedMs: elapsed,
                etaMs: etaOf(done, total, elapsed),
            });
        }
        if (action === 'finish') {
            await writeProgress({
                state: String(payload.state || 'done'),
                done: Math.max(0, Math.floor(Number(payload.done) || 0)),
                total: Math.max(0, Math.floor(Number(payload.total) || 0)),
                error: String(payload.error || ''),
                elapsedMs: Date.now() - progressStartedAt,
                etaMs: 0,
            });
        }
        if (!registry) return { ok: true };
        if (typeof registry[action] !== 'function') throw new Error('registry action ' + action + ' unavailable');
        const throttled = action === 'progress' || action === 'heartbeat';
        let allowed = true;
        if (throttled) {
            const now = Date.now();
            if (action === 'progress') {
                const done = Number(payload.done);
                const total = Number(payload.total);
                const complete = Number.isFinite(done) && Number.isFinite(total) && total > 0 && done >= total;
                const burst = progressWrites < CLI_BURST_WRITES && now - lastProgressAt >= CLI_BURST_MS;
                allowed = complete || burst
                    || (progressWrites > 0 && now - lastProgressAt >= CLI_STEADY_MS);
                if (allowed) {
                    progressWrites += 1;
                    lastProgressAt = now;
                }
            } else {
                allowed = now - lastHeartbeatAt >= CLI_STEADY_MS;
                if (allowed) lastHeartbeatAt = now;
            }
            if (!allowed) return lastResults.get(action) || { ok: true };
        }
        if (process.env.TGS_BENCH_DEBUG_BRIDGE && throttled) {
            process.stderr.write('[bench bridge] +' + ((Date.now() - bridgeStart) / 1000).toFixed(1)
                + 's ' + action + ' done=' + payload.done + '/' + payload.total
                + ' backend=' + (payload.backend || '') + ' allowed=' + allowed + '\n');
        }
        const result = await registry[action](payload);
        if (throttled && result) lastResults.set(action, result);
        if (action === 'progress' && payload.backend) {
            const key = String(payload.backend) + ':' + payload.done + '/' + payload.total;
            if (key !== lastLogged) {
                lastLogged = key;
                process.stderr.write('[bench] ' + payload.backend + ' ' + payload.done + '/' + payload.total + '\n');
            }
        }
        return result;
    };
    const handleBridge = async (raw) => {
        let message;
        try { message = JSON.parse(String(raw)); } catch { return; }
        const token = message && message.token;
        const payload = (message && message.payload) || {};
        let ok = true;
        let result = null;
        try {
            result = await callRegistryAction(String(payload.action || ''), payload);
            if (result === null) result = { ok: true };
            if (result && result.ok === false) ok = false;
        } catch (e) {
            ok = false;
            result = { message: e && e.message ? e.message : String(e) };
            if (registryWarnings.length < 10) {
                registryWarnings.push('registry ' + String(payload.action || '') + ': ' + result.message);
            }
        }
        if (payload.action === 'finish') {
            finishPayload = payload;
            if (ok) finishLanded = true;
        }
        if (!token || !cdp) return;
        const expression = 'globalThis.__TGS_BENCH_CLI_RESOLVE__('
            + JSON.stringify(token) + ',' + (ok ? 'true' : 'false') + ','
            + JSON.stringify(JSON.stringify(result)) + ')';
        try { await cdp.evaluate(expression); } catch {}
    };
    try {
        chrome = await launchChrome(opts);
        cdp = connect(chrome.page);
        await cdp.ready;
        await cdp.send('Runtime.enable');
        await cdp.send('Log.enable');
        await cdp.send('Page.enable');
        if (registry || opts.progressFile) {
            await cdp.send('Runtime.addBinding', { name: CLI_BRIDGE_SEND });
            cdp.onBinding(CLI_BRIDGE_SEND, (payload) => { void handleBridge(payload); });
            await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: CLI_BRIDGE_BOOTSTRAP });
        }
        await cdp.send('Page.navigate', { url: opts.url });

        let version = null;
        for (let i = 0; i < opts.loadTimeout / 200; i++) {
            try {
                version = await cdp.evaluate('globalThis.__TGS_BENCH__?.version ?? null', { timeout: 5000 });
            } catch {}
            if (version === EXPECTED_API_VERSION) break;
            if (version && version !== EXPECTED_API_VERSION) {
                throw new Error('browser API version ' + version + ' != ' + EXPECTED_API_VERSION + '; redeploy the app');
            }
            await delay(200);
        }
        if (version !== EXPECTED_API_VERSION) {
            const detail = cdp.diagnostics.length
                ? ' Browser diagnostics: ' + JSON.stringify(cdp.diagnostics.slice(0, 5)) : '';
            throw new Error('browser benchmark API not found at ' + opts.url
                + ' — deploy the updated app (npm run deploy) first.' + detail);
        }

        if (opts.stress) {
            report = await cdp.evaluate(
                'globalThis.__TGS_BENCH__.stress(' + JSON.stringify({ ...config, hold: opts.hold, cycles: opts.cycles }) + ')',
                { awaitPromise: true, timeout: opts.timeout + 30000 },
            );
            if (!report || report.schema !== 'tgs-stress/1') throw new Error('the page returned an invalid stress report');
            const json = JSON.stringify(report, null, opts.pretty ? 2 : 0);
            process.stderr.write('[stress] hold ' + report.config.hold + ' · cycles ' + report.config.cycles
                + ' · live growth ' + report.liveGrowthKB.toFixed(1) + ' KB'
                + ' · slope ' + report.slopeKBPerCycle.toFixed(1) + ' KB/cycle'
                + ' · plateau ' + (report.plateau === null ? 'n/a' : report.plateau ? 'yes' : 'no') + '\n');
            const rendered = report.rows.reduce((n, row) => n + report.config.hold * report.config.frames, 0);
            const renderMs = report.rows.reduce((sum, row) => sum + (Number(row.renderMs) || 0), 0);
            const avgFrameMs = rendered > 0 ? renderMs / rendered : 0;
            const comparison = {
                backends: ['tgs-c', 'tgs-c'],
                wins: 0,
                losses: 0,
                faster: 'tgs-c',
                comparisonBasis: 'render',
                tgsMedianMs: avgFrameMs,
                tlottieMedianMs: avgFrameMs,
                tgsTotalMs: avgFrameMs,
                tlottieTotalMs: avgFrameMs,
                tgsAdvantagePct: 0,
            };
            const synthetic = {
                config: registryConfig,
                files: report.config.files,
                durationMs: report.durationMs,
                startedAt: report.startedAt,
                finishedAt: new Date().toISOString(),
                backends: {
                    'tgs-c': {
                        summary: {
                            render: { median: avgFrameMs },
                            parse: { median: 0 },
                            unpack: { median: 0 },
                            total: { median: avgFrameMs },
                            frames: rendered,
                            errors: 0,
                        },
                    },
                },
                comparison,
                warnings: [],
            };
            const finishResult = await emitWithRetry('finish', {
                id: runId,
                state: 'done',
                error: '',
                done: report.rows.length,
                total: report.rows.length,
                summary: {
                    files: report.config.files,
                    durationMs: report.durationMs,
                    comparison,
                    detail: makeDetail(synthetic),
                    stress: {
                        hold: report.config.hold,
                        cycles: report.config.cycles,
                        liveGrowthKB: report.liveGrowthKB,
                        slopeKBPerCycle: report.slopeKBPerCycle,
                        plateau: report.plateau,
                    },
                },
            }, 4);
            if (finishResult !== null) finishLanded = true;
            if (opts.out) {
                await writeFile(opts.out, json + '\n', 'utf8');
                process.stderr.write('[stress] report written to ' + opts.out + '\n');
            }
            process.stdout.write(json + '\n');
            return;
        }
        let profilerOn = false;
        if (opts.profile) {
            await cdp.send('Profiler.enable');
            await cdp.send('Profiler.setSamplingInterval', { interval: 100 });
            await cdp.send('Profiler.start');
            profilerOn = true;
        }
        try {
            report = await cdp.evaluate('globalThis.__TGS_BENCH__.run(' + JSON.stringify({ ...config, runId, source: 'cli' }) + ')', {
                awaitPromise: true,
                timeout: opts.timeout + 30000,
            });
        } finally {
            if (profilerOn) {
                const stopped = await cdp.send('Profiler.stop', {}, 60000);
                const profile = stopped && stopped.result ? stopped.result.profile : null;
                if (profile) {
                    await writeFile(opts.profile, JSON.stringify(profile), 'utf8');
                    process.stderr.write('[bench] cpu profile written to ' + opts.profile + '\n');
                }
            }
        }
        if (!report || report.schema !== 'tgs-bench/2') throw new Error('the page returned an invalid benchmark report');
        const warnings = (report.warnings || []).concat(registryWarnings, cdp.diagnostics);
        let pageStats = null;
        try {
            pageStats = await cdp.evaluate('globalThis.__TGS_BENCH_STATS__ ?? null', { timeout: 5000 });
        } catch {}
        const clean = { ...report, warnings, ...(pageStats ? { stats: pageStats } : {}) };
        const json = JSON.stringify(clean, null, opts.pretty ? 2 : 0);
        process.stderr.write('[bench] ' + reportModule.formatReportSummary(clean) + '\n');
        process.stderr.write('[bench] duration ' + Math.round(clean.durationMs) + ' ms\n');
        if (opts.out) {
            await writeFile(opts.out, json + '\n', 'utf8');
            process.stderr.write('[bench] report written to ' + opts.out + '\n');
        }
        process.stdout.write(json + '\n');
    } catch (e) {
        failure = e && e.message ? e.message : String(e);
        throw e;
    } finally {
        if (registry && typeof registry.seal === 'function') registry.seal();
        if (registry && (!report || failure || !finishLanded)) {
            const comparison = report && report.comparison ? report.comparison : {};
            const progress = report ? reportModule.progressTotals(report) : { done: 0, total: 0 };
            const finishedAll = report && report.files > 0 && Number.isFinite(report.completed)
                && report.completed >= report.files;
            const fallback = {
                id: runId,
                state: (!report || failure) ? 'error' : (report.cancelled && !finishedAll ? 'cancelled' : 'done'),
                error: (!report || failure) ? (failure || 'benchmark did not produce a report') : '',
                done: progress.done,
                total: progress.total,
                summary: report ? {
                    files: report.files,
                    durationMs: report.durationMs,
                    comparison: {
                        tgsMedianMs: comparison.tgsMedianMs,
                        tlottieMedianMs: comparison.tlottieMedianMs,
                        tgsTotalMs: comparison.tgsTotalMs,
                        tlottieTotalMs: comparison.tlottieTotalMs,
                        wins: comparison.wins,
                        losses: comparison.losses,
                        faster: comparison.faster,
                    },
                    detail: makeDetail(report),
                } : {},
            };
            await emitWithRetry('finish', (!failure && finishPayload) ? finishPayload : fallback, 4);
        }
        const finalProgress = report ? reportModule.progressTotals(report) : { done: 0, total: totalWork };
        const finalFinishedAll = report && report.files > 0 && Number.isFinite(report.completed)
            && report.completed >= report.files;
        await writeProgress({
            state: (!report || failure) ? 'error' : (report.cancelled && !finalFinishedAll ? 'cancelled' : 'done'),
            error: (!report || failure) ? (failure || 'benchmark did not produce a report') : '',
            done: finalProgress.done,
            total: finalProgress.total,
            elapsedMs: Date.now() - progressStartedAt,
            etaMs: 0,
            ...(report ? { durationMs: report.durationMs, files: report.files } : {}),
        });
        try { cdp?.ws.close(); } catch {}
        if (chrome) {
            chrome.child.kill('SIGKILL');
            await rm(chrome.profile, { recursive: true, force: true }).catch(() => {});
        }
    }
}

main().catch((e) => {
    process.stderr.write('[bench] error: ' + (e && e.message ? e.message : String(e)) + '\n');
    process.stdout.write(JSON.stringify({ error: e && e.message ? e.message : String(e) }) + '\n');
    process.exitCode = 1;
});
