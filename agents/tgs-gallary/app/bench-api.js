import { clearCheckpoint, saveCheckpoint } from './bench-checkpoint.js';
import { makeDetail } from './bench-detail.js';
import { clearShardCache, loadFixture } from './fixture-loader.js';
import { loadBackend } from './render-backends.js';
import { createPageMeter, runBackend } from './bench-core.js';
import {
    API_VERSION,
    REPORT_SCHEMA,
    buildEnvironment,
    makeReport,
    normalizeConfig,
    progressTotals,
    selectFiles,
} from './bench-report.js';

const PROGRESS_INTERVAL_MS = 2000;
const PROGRESS_TIMER_MS = 3000;
const CANCEL_POLL_MS = 2000;
const CHECKPOINT_INTERVAL_MS = 5000;

function makeRunId() {
    const webCrypto = typeof globalThis !== 'undefined' ? globalThis.crypto : null;
    if (webCrypto && typeof webCrypto.randomUUID === 'function') return webCrypto.randomUUID();
    return 'run-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}

function errorMessage(e) {
    return e && e.message ? e.message : String(e);
}

export function resolveExecutionOrder(config, seed) {
    const list = Array.isArray(config && config.backends) ? config.backends.slice() : [];
    if (config && config.backendOrder === 'reverse') return list.reverse();
    if (config && config.backendOrder === 'default') return list;
    let hash = 0;
    for (const char of String(seed || '')) hash = (hash * 31 + char.charCodeAt(0)) | 0;
    return (hash & 1) ? list.reverse() : list;
}

export function resolveChunkOrder(executionOrder, chunkIndex) {
    const list = Array.isArray(executionOrder) ? executionOrder.slice() : [];
    return (Math.floor(Number(chunkIndex) || 0) % 2) ? list.reverse() : list;
}

export async function runBenchmark(input = {}, hooks = {}) {
    const config = normalizeConfig(input);
    const files = selectFiles(config);
    if (!files.length) throw new Error('no files selected');

    const signal = input && input.signal;
    const startedAt = new Date().toISOString();
    const start = performance.now();
    const results = {};
    let cancelled = false;
    const executionOrder = resolveExecutionOrder(config, hooks.runId);
    config.executionOrder = executionOrder.slice();
    const chunkSize = config.interleaveChunk;
    if (executionOrder.length > 1) {
        config.interleave = { chunkSize, baseOrder: executionOrder.slice() };
    }

    const load = typeof hooks.loadBackend === 'function' ? hooks.loadBackend : loadBackend;
    const states = {};
    const engineCount = Math.max(1, executionOrder.length);
    const aggregateDone = (activeBackend, activeDone) => executionOrder.reduce((sum, name) => {
        if (name === activeBackend) return sum + activeDone;
        const other = states[name];
        return sum + (other ? Math.max(0, Math.floor(Number(other.done) || 0)) : 0);
    }, 0);
    for (let index = 0; index < executionOrder.length; index++) {
        const backend = executionOrder[index];
        if (signal && signal.aborted) {
            cancelled = true;
            break;
        }
        const saved = hooks.resume && hooks.resume.backends && hooks.resume.backends[backend]
            ? hooks.resume.backends[backend]
            : null;
        const savedDone = saved ? Math.max(0, Math.floor(Number(saved.done) || 0)) : 0;
        if (hooks.onStage) hooks.onStage({
            backend,
            index,
            total: executionOrder.length,
            files: files.length,
            done: Math.min(files.length * engineCount, aggregateDone(backend, savedDone)),
            engineTotal: files.length * engineCount,
            backendDone: savedDone,
            backendTotal: files.length,
        });

        const initStart = performance.now();
        const driver = await load(backend);
        const freshInitMs = performance.now() - initStart;
        const initMs = saved && Number(saved.done) > 0 && Number.isFinite(Number(saved.initMs))
            ? Number(saved.initMs)
            : freshInitMs;
        if (signal && signal.aborted) {
            cancelled = true;
            break;
        }

        const meter = createPageMeter();
        meter.start();
        states[backend] = {
            driver,
            initMs,
            meter,
            saved,
            rows: saved && Array.isArray(saved.perFile) ? saved.perFile.slice() : [],
            done: savedDone,
            errors: saved ? Math.max(0, Math.floor(Number(saved.errors) || 0)) : 0,
            result: null,
        };
    }

    if (hooks.clearShardCache !== false) clearShardCache();
    const chunkCount = Math.ceil(files.length / chunkSize);
    outer: for (let chunk = 0; chunk < chunkCount; chunk++) {
        const base = chunk * chunkSize;
        const end = Math.min(files.length, base + chunkSize);
        const order = resolveChunkOrder(executionOrder, chunk);
        for (const backend of order) {
            const state = states[backend];
            if (!state) continue;
            if (signal && signal.aborted) {
                cancelled = true;
                break outer;
            }
            const result = await runBackend({
                driver: state.driver,
                files,
                start: base,
                end,
                px: config.px,
                frameCount: config.frames,
                sampleRenders: config.sampleRenders,
                phaseRepeats: config.phaseRepeats,
                readFixture: hooks.readFixture,
                resume: { perFile: state.rows, done: state.done, errors: state.errors },
                withSummary: end === files.length,
                reuseRows: true,
                signal,
                shouldStop: () => Boolean(signal && signal.aborted),
                onProgress: (done, total) => {
                    const aggregate = Math.min(files.length * engineCount, aggregateDone(backend, done));
                    if (hooks.onProgress) hooks.onProgress({
                        backend,
                        done: aggregate,
                        total: files.length * engineCount,
                        backendDone: done,
                        backendTotal: total,
                    });
                },
                onCheckpoint: (snapshot) => {
                    if (hooks.onCheckpoint) hooks.onCheckpoint(backend, { ...snapshot, initMs: state.initMs });
                },
            });
            state.rows = result.perFile;
            state.done = result.done;
            state.errors = result.summary ? result.summary.errors : result.errors;
            state.result = result;
            if (end === files.length && state.meter) {
                state.pageFps = state.meter.stop();
                state.meter = null;
            }
            if (signal && signal.aborted) cancelled = true;
        }
    }

    for (const backend of executionOrder) {
        const state = states[backend];
        if (!state || !state.result) continue;
        const pageFps = state.saved && Number(state.saved.done) >= files.length && Number(state.saved.pageFps) > 0
            ? Number(state.saved.pageFps)
            : (state.pageFps ?? (state.meter ? state.meter.stop() : 0));
        results[backend] = { ...state.result, initMs: state.initMs, pageFps };
        if (hooks.onBackend) hooks.onBackend(backend, results[backend]);
    }

    const finishedAt = new Date().toISOString();
    return makeReport({
        runId: hooks.runId,
        source: hooks.source,
        config,
        fileCount: files.length,
        results,
        environment: buildEnvironment(),
        startedAt,
        finishedAt,
        durationMs: performance.now() - start,
        cancelled,
        warnings: hooks.warnings || [],
    });
}

export async function runHeapStress(input = {}, hooks = {}) {
    const config = normalizeConfig(input);
    const files = selectFiles(config);
    if (!files.length) throw new Error('no files selected');
    const hold = Math.min(500, Math.max(1, Math.floor(Number(input.hold) || 40)));
    const cycles = Math.min(200, Math.max(1, Math.floor(Number(input.cycles) || 10)));
    const frames = Math.min(600, Math.max(1, Math.floor(Number(input.frames) || config.frames)));
    const px = config.px;
    const load = typeof hooks.loadBackend === 'function' ? hooks.loadBackend : loadBackend;
    const readFixture = typeof hooks.readFixture === 'function' ? hooks.readFixture : loadFixture;
    const driver = await load('tgs-c');
    if (typeof driver.heapStats !== 'function') throw new Error('heap stress requires the tgs-c backend');
    const docs = new Map();
    const out = new Uint8Array(px * px * 4);
    const rows = [];
    const startedAt = new Date().toISOString();
    const t0 = performance.now();
    const anchorJson = await readFixture(files[0]);
    docs.set(files[0].file, anchorJson);
    const anchor = driver.create(anchorJson, px);
    for (let cycle = 0; cycle < cycles; cycle++) {
        const renderers = [];
        const createStart = performance.now();
        for (let i = 0; i < hold; i++) {
            const item = files[i % files.length];
            let json = docs.get(item.file);
            if (json === undefined) {
                json = await readFixture(item);
                docs.set(item.file, json);
            }
            renderers.push(driver.create(json, px));
        }
        const createMs = performance.now() - createStart;
        const renderStart = performance.now();
        for (const renderer of renderers) {
            const wanted = Math.max(1, Math.min(frames, renderer.frames || 1));
            for (let f = 0; f < wanted; f++) renderer.render(f, out);
        }
        const renderMs = performance.now() - renderStart;
        const afterRender = driver.heapStats();
        for (const renderer of renderers) renderer.free?.();
        const afterFree = driver.heapStats();
        const hist = typeof driver.heapHist === 'function' ? driver.heapHist() : null;
        rows.push({ cycle, hold, createMs, renderMs, afterRender, afterFree, hist });
    }
    anchor.free?.();
    const live = rows.map((row) => Number(row.afterFree && row.afterFree.liveKB) || 0);
    const tail = live.length >= 4 ? live.slice(-3) : live.slice(1);
    const slope = tail.length >= 2 ? (tail[tail.length - 1] - tail[0]) / (tail.length - 1) : 0;
    const last = tail.length ? tail[tail.length - 1] : 0;
    const tolerance = Math.max(16, last * 0.01);
    return {
        schema: 'tgs-stress/1',
        config: { hold, cycles, frames, px, packs: config.packs, files: files.length },
        startedAt,
        durationMs: performance.now() - t0,
        rows,
        liveGrowthKB: live.length ? live[live.length - 1] - live[0] : 0,
        slopeKBPerCycle: slope,
        plateau: tail.length >= 2 ? Math.abs(slope) <= tolerance : null,
    };
}

export function installBenchApi(target = globalThis, registry = null) {
    if (!target) return null;
    const existing = target.__TGS_BENCH__;
    if (existing && existing.version === API_VERSION) {
        if (registry) existing.setRegistry(registry);
        return existing;
    }

    let controller = null;
    let currentRegistry = registry;
    let heartbeat = null;
    let progressTimer = null;
    let flushCheckpoint = null;
    let registered = false;
    const listeners = new Set();
    const status = {
        running: false,
        runId: '',
        source: '',
        backend: '',
        done: 0,
        total: 0,
        startedAt: null,
        finishedAt: null,
        cancelled: false,
        error: '',
        resumed: false,
    };
    Object.defineProperty(status, 'report', { value: null, writable: true, enumerable: false });

    function notify() {
        for (const listener of [...listeners]) {
            try {
                listener(status);
            } catch {
            }
        }
    }

    function emit(action, payload, warnings) {
        const reporter = currentRegistry;
        if (!reporter || typeof reporter[action] !== 'function') return Promise.resolve(null);
        const warn = (e) => {
            if (warnings.length < 10) warnings.push('registry ' + action + ': ' + errorMessage(e));
            return null;
        };
        try {
            return Promise.resolve(reporter[action](payload)).catch(warn);
        } catch (e) {
            return Promise.resolve(warn(e));
        }
    }

    const api = {
        version: API_VERSION,
        schema: REPORT_SCHEMA,
        status,
        normalizeConfig,
        selectFiles,
        stress(input = {}, hooks = {}) {
            return runHeapStress(input, hooks);
        },
        setRegistry(value) {
            currentRegistry = value || null;
            return currentRegistry;
        },
        subscribe(listener) {
            if (typeof listener !== 'function') return () => {};
            listeners.add(listener);
            try {
                listener(status);
            } catch {
            }
            return () => { listeners.delete(listener); };
        },
        presets() {
            return {
                defaults: normalizeConfig({}),
                all: normalizeConfig({ mode: 'all' }),
            };
        },
        cancel() {
            if (controller) controller.abort();
        },
        interrupt() {
            if (!status.running || typeof flushCheckpoint !== 'function') return false;
            flushCheckpoint();
            return true;
        },
        touch() {
            if (!registered || !status.running || !currentRegistry || typeof currentRegistry.heartbeat !== 'function') return false;
            try {
                Promise.resolve(currentRegistry.heartbeat({ id: status.runId })).catch(() => {});
            } catch {}
            return true;
        },
        suspend() {
            if (!status.running) return false;
            if (typeof flushCheckpoint === 'function') flushCheckpoint();
            return registered ? api.touch() : false;
        },
        async run(input = {}, hooks = {}) {
            if (status.running) throw new Error('a benchmark is already running');
            const config = normalizeConfig(input);
            const external = input && input.signal;
            const runId = (input && input.runId) || makeRunId();
            const source = input && input.source === 'cli' ? 'cli' : 'ui';
            const resume = input && input.resume && typeof input.resume === 'object' ? input.resume : null;
            const warnings = [];
            const checkpoint = { backends: {} };
            if (resume && resume.backends && typeof resume.backends === 'object') {
                for (const [name, data] of Object.entries(resume.backends)) {
                    if (data && Array.isArray(data.perFile)) checkpoint.backends[name] = data;
                }
            }
            let lastCheckpoint = 0;
            const writeCheckpoint = (force) => {
                const stamp = typeof performance !== 'undefined' ? performance.now() : Date.now();
                if (!force && stamp - lastCheckpoint < CHECKPOINT_INTERVAL_MS) return;
                lastCheckpoint = stamp;
                saveCheckpoint(runId, config, checkpoint);
            };
            flushCheckpoint = () => writeCheckpoint(true);
            const engineCount = Math.max(1, Array.isArray(config.backends) ? config.backends.length : 1);
            const savedDone = Object.values(checkpoint.backends)
                .reduce((sum, data) => sum + Math.max(0, Math.floor(Number(data.done) || 0)), 0);

            controller = new AbortController();
            const onExternalAbort = () => controller.abort();
            if (external && external.aborted) onExternalAbort();
            else if (external && external.addEventListener) external.addEventListener('abort', onExternalAbort, { once: true });

            const files = selectFiles(config);
            status.running = true;
            status.runId = runId;
            status.source = source;
            status.backend = '';
            status.done = savedDone;
            status.total = files.length * engineCount;
            status.backendDone = 0;
            status.backendTotal = files.length;
            status.startedAt = new Date().toISOString();
            status.finishedAt = null;
            status.cancelled = false;
            status.error = '';
            status.report = null;
            status.resumed = Boolean(resume);
            writeCheckpoint(true);
            notify();

            const lifecycle = resume ? 'resume' : 'start';
            registered = false;
            await emit(lifecycle, {
                id: runId,
                source,
                config,
                files: files.length,
                total: files.length * engineCount,
                label: config.label,
                startedAt: status.startedAt,
            }, warnings);
            registered = true;

            let stale = false;
            const sendProgress = (payload, warnings) => {
                if (!currentRegistry || typeof currentRegistry.progress !== 'function') return;
                try {
                    Promise.resolve(currentRegistry.progress(payload)).then((result) => {
                        if (result && result.stale) {
                            stale = true;
                            if (controller) controller.abort();
                        }
                    }).catch((e) => {
                        if (warnings.length < 10) warnings.push('registry progress: ' + errorMessage(e));
                    });
                } catch (e) {
                    if (warnings.length < 10) warnings.push('registry progress: ' + errorMessage(e));
                }
            };

            sendProgress({ id: runId, backend: '', done: status.done, total: status.total }, warnings);

            const sendHeartbeat = (warnings) => {
                if (!currentRegistry || typeof currentRegistry.heartbeat !== 'function') return;
                try {
                    Promise.resolve(currentRegistry.heartbeat({ id: runId })).then((result) => {
                        if (result && result.stale) {
                            stale = true;
                            if (controller) controller.abort();
                        }
                    }).catch((e) => {
                        if (warnings.length < 10) warnings.push('registry heartbeat: ' + errorMessage(e));
                    });
                } catch (e) {
                    if (warnings.length < 10) warnings.push('registry heartbeat: ' + errorMessage(e));
                }
            };

            let poll = null;
            if (currentRegistry && typeof currentRegistry.status === 'function') {
                poll = setInterval(async () => {
                    try {
                        const remote = await currentRegistry.status(runId);
                        if (!remote || !controller) return;
                        if (remote.cancelRequested) controller.abort();
                        else if (remote.state === 'cancelled' || remote.state === 'error') {
                            stale = true;
                            controller.abort();
                        }
                    } catch {}
                }, CANCEL_POLL_MS);
            }
            const heartbeatWarnings = [];
            heartbeat = setInterval(() => {
                if (!status.running) return;
                sendHeartbeat(heartbeatWarnings);
            }, PROGRESS_INTERVAL_MS);
            progressTimer = setInterval(() => {
                if (!status.running) return;
                sendProgress({
                    id: runId,
                    backend: status.backend,
                    done: status.done,
                    total: status.total,
                }, warnings);
            }, PROGRESS_TIMER_MS);

            let lastReport = 0;
            try {
                const report = await runBenchmark({ ...config, signal: controller.signal }, {
                    runId,
                    source,
                    resume,
                    onCheckpoint: (backend, snapshot) => {
                        checkpoint.backends[backend] = snapshot;
                        writeCheckpoint(false);
                    },
                    onBackend: (backend, result) => {
                        checkpoint.backends[backend] = {
                            done: result.done,
                            errors: result.summary.errors,
                            perFile: result.perFile,
                            initMs: result.initMs,
                            pageFps: result.pageFps,
                        };
                        writeCheckpoint(true);
                    },
                    onStage: (stage) => {
                        status.backend = stage.backend;
                        status.total = stage.engineTotal || stage.files;
                        status.done = Number(stage.done) || 0;
                        status.backendDone = stage.backendDone || 0;
                        status.backendTotal = stage.backendTotal || stage.files;
                        notify();
                        if (hooks.onStage) hooks.onStage(stage);
                    },
                    onProgress: (progress) => {
                        const { backend, done, total, backendDone, backendTotal } = progress;
                        status.backend = backend;
                        status.done = done;
                        status.total = total;
                        status.backendDone = backendDone;
                        status.backendTotal = backendTotal;
                        notify();
                        const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
                        if (done === total || now - lastReport >= PROGRESS_INTERVAL_MS) {
                            lastReport = now;
                            sendProgress({ id: runId, backend, done, total }, warnings);
                        }
                        if (hooks.onProgress) hooks.onProgress(progress);
                    },
                });
                status.cancelled = report.cancelled;
                report.warnings = (report.warnings || []).concat(warnings);
                status.report = report;
                notify();
                const finishedAll = report.files > 0 && Number.isFinite(report.completed)
                    && report.completed >= report.files;
                const progress = progressTotals(report);
                const finishResult = await emit('finish', {
                    id: runId,
                    state: report.cancelled && !finishedAll ? 'cancelled' : 'done',
                    done: progress.done,
                    total: progress.total,
                    summary: {
                        files: report.files,
                        durationMs: report.durationMs,
                        backends: Object.keys(report.backends || {}),
                        comparison: report.comparison && {
                            tgsMedianMs: report.comparison.tgsMedianMs,
                            tlottieMedianMs: report.comparison.tlottieMedianMs,
                            tgsTotalMs: report.comparison.tgsTotalMs,
                            tlottieTotalMs: report.comparison.tlottieTotalMs,
                            wins: report.comparison.wins,
                            losses: report.comparison.losses,
                            faster: report.comparison.faster,
                        },
                        detail: makeDetail(report),
                    },
                }, warnings);
                if (!stale && !(finishResult && finishResult.stale)) clearCheckpoint(runId);
                return report;
            } catch (e) {
                status.error = errorMessage(e);
                notify();
                const finishResult = await emit('finish', {
                    id: runId,
                    state: 'error',
                    error: status.error,
                    done: status.done,
                    total: status.total,
                }, warnings);
                if (!stale && !(finishResult && finishResult.stale)) clearCheckpoint(runId);
                throw e;
            } finally {
                if (poll) clearInterval(poll);
                if (heartbeat) clearInterval(heartbeat);
                if (progressTimer) clearInterval(progressTimer);
                heartbeat = null;
                progressTimer = null;
                flushCheckpoint = null;
                registered = false;
                status.running = false;
                status.finishedAt = new Date().toISOString();
                notify();
                if (external && external.removeEventListener) external.removeEventListener('abort', onExternalAbort);
                controller = null;
            }
        },
    };

    target.__TGS_BENCH__ = api;
    return api;
}
