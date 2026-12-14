import { BaseAgent } from './vendor/ton-ai-core/agent/index.js';
import { h } from './vendor/atom/jsx-runtime.js';
import { render } from './vendor/atom/render.js';
import { useEffect, useRef, useState } from './vendor/atom/hooks.js';
import { loadBackend } from './render-backends.js';
import { getBackendInfo } from './backend-info.js';
import { getTgsTsGlStats } from './render-backends.js';
import { loadShard, loadFixture } from './fixture-loader.js';
import { Nav, PacksBench, AllBench } from './bench.js';
import { installBenchApi } from './bench-api.js';
import { resumeCandidate } from './bench-checkpoint.js';
import { createBrowserRegistry } from './bench-registry.js';
import { BenchMonitor } from './bench-monitor.js';
import { PACKS, COUNT, BYTES, EMPTY } from './fixtures/manifest.js';
import { APP_VERSION, BUILD_AT } from './version.js';
import { WASM_CACHE_KEY } from './wasm-identity.js';
import {
    FPS_MAX,
    PER_PAGE_MAX,
    PER_PAGE_MIN,
    clampInt,
    clampPage,
    createCellObserver,
    fileLabel,
    filterFiles,
    formatMetrics,
    formatRange,
    fpsLevel,
    frameRate,
    groupByPack,
    isBigCell,
    pageCount,
    pageSlice,
    parseSize,
    renderSize,
} from './gallery-core.js';

const FILES = [];
for (const [pack, items] of PACKS) {
    items.forEach(([id, sticker, fr, shard, offset, size], index) => {
        FILES.push({
            pack,
            id,
            fr,
            shard,
            offset,
            size,
            name: fileLabel(pack, sticker, index),
            file: `fixtures/${pack}/${id}.tgs`,
        });
    });
}

function detectBridge() {
    const tg = typeof window !== 'undefined' && window.Telegram && window.Telegram.WebApp
        ? window.Telegram.WebApp
        : null;
    if (tg) {
        try { tg.ready(); } catch {}
        try { tg.expand(); } catch {}
    }
    return tg;
}

class GalleryAgent extends BaseAgent {
    constructor() {
        super({ name: 'tgs-gallary' });
        this.bridge = null;
        this.manifest = null;
    }

    async onInitialize() {
        this.bridge = detectBridge();
    }

    async onStart() {
        this.manifest = { count: COUNT, bytes: BYTES, files: FILES };
        this.emit('manifest', this.manifest);
    }

    async onStop() {}

    callSkill(method, params) {
        const tg = this.bridge;
        return new Promise((resolve, reject) => {
            if (!tg || !tg.Serverless || typeof tg.Serverless.call !== 'function') {
                reject(new Error('Mini App bridge unavailable'));
                return;
            }
            try {
                tg.Serverless.call(method, params, (err, result) => {
                    if (err) reject(err);
                    else resolve(result);
                });
            } catch (e) {
                reject(e);
            }
        });
    }

    fixtureStats() {
        return this.callSkill('fixtureStats', {});
    }
}

const agent = new GalleryAgent();

const cellObserver = createCellObserver((target, visible) => {
    const notify = target.__tgsCellVisible;
    if (notify) notify(visible);
});

const OFFSCREEN_RELEASE_MS = 8000;

function EmojiCell(props) {
    const { item, size, pausedAll, backend } = props;
    const px = typeof window !== 'undefined'
        ? renderSize(size, window.devicePixelRatio)
        : size;
    const canvasRef = useRef(null);
    const metricsRef = useRef(null);
    const [paused, setPaused] = useState(false);
    const [status, setStatus] = useState('loading');
    const [error, setError] = useState('');
    const pausedRef = useRef(false);
    const pausedAllRef = useRef(false);

    pausedRef.current = paused;
    pausedAllRef.current = pausedAll;

    useEffect(() => {
        let disposed = false;
        let renderer = null;
        let raf = 0;
        let image = null;
        let ctx = null;
        let started = false;
        let animReady = false;
        let visible = !cellObserver;
        let last = 0;
        let time = 0;
        let frame = -1;
        let renderMs = 0;
        let lastMetrics = 0;
        let frames = 1;
        let srcFps = 60;
        let loadMs = 0;
        let parseMs = 0;
        let idleTimer = 0;

        const canvas = canvasRef.current;
        if (!canvas) return undefined;
        const metrics = metricsRef.current;
        const show = (text) => {
            if (metrics) metrics.textContent = text;
        };

        const loop = (now) => {
            raf = 0;
            if (disposed || !visible || !animReady) return;
            raf = requestAnimationFrame(loop);
            const dt = Math.min(0.1, (now - last) / 1000);
            last = now;
            if (!pausedRef.current && !pausedAllRef.current) time += dt;
            const want = Math.floor(time * srcFps);
            if (want === frame) return;
            frame = want;

            const t0 = performance.now();
            if (renderer.draw) {
                renderer.draw(ctx, frame % frames);
            } else {
                renderer.render(frame % frames, image.data);
                ctx.putImageData(image, 0, 0);
            }
            const cost = performance.now() - t0;
            renderMs = renderMs === 0 ? cost : renderMs * 0.85 + cost * 0.15;
            if (now - lastMetrics >= 500) {
                lastMetrics = now;
                const glStats = backend === 'tgs-ts-gl' ? getTgsTsGlStats() : null;
                show(formatMetrics(loadMs, parseMs, renderMs) + (glStats
                    ? '\ngl ' + glStats.textureCacheHits + ' hit / ' + glStats.textureCacheMisses + ' miss'
                    : ''));
            }
        };

        const start = async () => {
            if (started || disposed) return;
            started = true;
            try {
                const startedAt = performance.now();
                const [driver, json] = await Promise.all([loadBackend(backend), loadFixture(item)]);
                if (disposed) return;
                const parseStart = performance.now();
                renderer = driver.create(json, px);
                parseMs = performance.now() - parseStart;
                loadMs = performance.now() - startedAt;
                if (disposed) {
                    renderer.free();
                    renderer = null;
                    return;
                }
                frames = renderer.frames;
                srcFps = item.fr > 0 ? item.fr : 60;
                ctx = canvas.getContext('2d');
                image = ctx.createImageData(px, px);

                let hasPixels = false;
                for (let f = 0; f < Math.min(frames, 8) && !hasPixels; f++) {
                    renderer.render(f, image.data);
                    for (let i = 3; i < image.data.length; i += 4) {
                        if (image.data[i] !== 0) { hasPixels = true; break; }
                    }
                }
                if (!hasPixels) {
                    if (!disposed) {
                        show(formatMetrics(loadMs, parseMs, 0));
                        setStatus('empty');
                    }
                    return;
                }
                if (disposed) return;
                animReady = true;
                setStatus('ok');
                if (visible && !raf) {
                    last = performance.now();
                    raf = requestAnimationFrame(loop);
                } else if (!visible && !idleTimer) {
                    idleTimer = setTimeout(releaseRenderer, OFFSCREEN_RELEASE_MS);
                }
            } catch (e) {
                if (!disposed) {
                    show('load failed');
                    setStatus('error');
                    setError(e && e.message ? e.message : String(e));
                }
            }
        };

        const releaseRenderer = () => {
            idleTimer = 0;
            if (disposed || visible || !renderer) return;
            try { renderer.free(); } catch {}
            renderer = null;
            started = false;
            animReady = false;
            frame = -1;
            renderMs = 0;
            image = null;
            ctx = null;
            show(formatMetrics(loadMs, parseMs, 0));
            setStatus('loading');
        };

        const setCellVisible = (value) => {
            if (disposed) return;
            visible = value;
            if (value) {
                if (idleTimer) {
                    clearTimeout(idleTimer);
                    idleTimer = 0;
                }
                start();
                if (animReady && raf === 0) {
                    last = performance.now();
                    raf = requestAnimationFrame(loop);
                }
            } else {
                if (raf) {
                    cancelAnimationFrame(raf);
                    raf = 0;
                }
                if (renderer && !idleTimer) idleTimer = setTimeout(releaseRenderer, OFFSCREEN_RELEASE_MS);
            }
        };

        canvas.__tgsCellVisible = setCellVisible;
        if (cellObserver) cellObserver.observe(canvas);
        else setCellVisible(true);

        return () => {
            disposed = true;
            if (idleTimer) clearTimeout(idleTimer);
            if (cellObserver) cellObserver.unobserve(canvas);
            if (canvas.__tgsCellVisible === setCellVisible) delete canvas.__tgsCellVisible;
            if (raf) cancelAnimationFrame(raf);
            if (renderer) {
                try { renderer.free(); } catch {}
            }
        };
    }, [item.file, size, px, backend]);

    const classes = ['cell'];
    if (status === 'loading') classes.push('loading');
    if (status === 'error') classes.push('error');
    if (status === 'empty') classes.push('empty-cell');
    if (paused || pausedAll) classes.push('paused');
    if (isBigCell(size)) classes.push('big');

    return h('div', {
        class: classes.join(' '),
        title: item.file,
        onClick: () => {
            if (status === 'ok') setPaused(!paused);
        },
    }, [
        h('canvas', { ref: canvasRef, width: px, height: px }),
        h('div', { class: 'name' }, item.name),
        h('div', { class: 'metrics', ref: metricsRef }),
        status === 'empty' ? h('div', { class: 'note' }, 'no visible layers') : null,
        status === 'error' ? h('div', { class: 'err' }, error) : null,
    ]);
}

let currentFps = 0;

const FPS_WINDOW_MS = 1000;
const MIN_FRAME_MS = 1000 / FPS_MAX;

function FpsMeter() {
    const boxRef = useRef(null);
    const valueRef = useRef(null);

    useEffect(() => {
        const box = boxRef.current;
        const value = valueRef.current;
        if (!box || !value) return undefined;

        value.textContent = currentFps ? String(currentFps) : '—';
        box.className = 'fps ' + fpsLevel(currentFps);

        let raf = 0;
        let frames = 0;
        let totalMs = 0;
        let lastFrame = 0;
        let windowStart = performance.now();

        const tick = (now) => {
            raf = requestAnimationFrame(tick);
            if (lastFrame > 0) {
                const delta = now - lastFrame;
                if (delta > 0 && delta <= 1000) {
                    frames += 1;
                    totalMs += Math.max(delta, MIN_FRAME_MS);
                }
            }
            lastFrame = now;
            if (now - windowStart < FPS_WINDOW_MS) return;
            if (frames > 0) {
                currentFps = frameRate(frames, totalMs);
                value.textContent = String(currentFps);
                box.className = 'fps ' + fpsLevel(currentFps);
                box.title = 'Page frame rate: ' + currentFps + ' FPS';
            }
            frames = 0;
            totalMs = 0;
            windowStart = now;
        };

        raf = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(raf);
    }, []);

    return h('div', {
        class: 'fps ' + fpsLevel(currentFps),
        ref: boxRef,
        title: currentFps ? 'Page frame rate: ' + currentFps + ' FPS' : 'Measuring page frame rate…',
    }, [
        h('span', { class: 'fps-value', ref: valueRef }),
        h('span', { class: 'fps-unit' }, 'FPS'),
    ]);
}

function Pager(props) {
    const { page, total, perPage, onPage } = props;
    const pages = pageCount(total, perPage);
    const [draft, setDraft] = useState(String(page));

    useEffect(() => {
        setDraft(String(page));
    }, [page]);

    const jump = (value) => {
        const n = parseInt(value, 10);
        onPage(Number.isFinite(n) ? clampPage(n, total, perPage) : page);
    };
    const button = (text, disabled, target) => h('button', {
        type: 'button',
        class: 'pbtn',
        disabled,
        onClick: () => onPage(target),
    }, text);

    return h('div', { class: 'pager' }, [
        button('«', page <= 1, 1),
        button('‹', page <= 1, page - 1),
        h('span', { class: 'muted' }, 'page'),
        h('input', {
            class: 'page-input',
            type: 'text',
            inputMode: 'numeric',
            value: draft,
            onChange: (e) => setDraft(e.target.value),
            onKeyDown: (e) => {
                if (e.key === 'Enter') jump(e.target.value);
            },
            onBlur: (e) => jump(e.target.value),
        }),
        h('span', { class: 'muted' }, '/ ' + pages),
        button('›', page >= pages, page + 1),
        button('»', page >= pages, pages),
        h('span', { class: 'range' }, formatRange(page, perPage, total)),
    ]);
}

function App() {
    const [manifest, setManifest] = useState(null);
    const [failure, setFailure] = useState('');
    const [page, setPage] = useState(1);
    const [perPage, setPerPage] = useState(50);
    const [cellSize, setCellSize] = useState(64);
    const [query, setQuery] = useState('');
    const [grouped, setGrouped] = useState(false);
    const [pausedAll, setPausedAll] = useState(false);
    const [backend, setBackend] = useState('tgs');
    const [serverStats, setServerStats] = useState('');

    useEffect(() => {
        let alive = true;
        const onManifest = (m) => {
            if (alive) setManifest(m);
        };
        agent.on('manifest', onManifest);
        (async () => {
            try {
                await loadBackend('tgs');
                await agent.initialize();
                await agent.start();
                if (alive && agent.manifest) onManifest(agent.manifest);
                try {
                    const stats = await agent.fixtureStats();
                    if (alive && stats && typeof stats.count === 'number') {
                        setServerStats('server: ' + stats.count + ' emoji');
                    }
                } catch {}
            } catch (e) {
                if (alive) setFailure(e && e.message ? e.message : String(e));
            }
        })();
        return () => {
            alive = false;
            agent.off('manifest', onManifest);
        };
    }, []);

    const files = manifest && Array.isArray(manifest.files) ? manifest.files : [];
    const filtered = filterFiles(files, query);
    const total = filtered.length;
    const safePage = clampPage(page, total, perPage);
    const visible = pageSlice(filtered, safePage, perPage);
    const packs = new Set(filtered.map((item) => item.pack)).size;

    const cell = (item) => h(EmojiCell, {
        key: item.file,
        item,
        size: cellSize,
        pausedAll,
        backend,
    });

    let content;
    if (visible.length === 0) {
        content = h('div', { class: 'empty' },
            manifest
                ? (query ? 'nothing found for “' + query + '”' : 'no emoji')
                : 'loading…');
    } else if (grouped) {
        const totals = new Map();
        for (const item of filtered) totals.set(item.pack, (totals.get(item.pack) || 0) + 1);
        content = [];
        for (const group of groupByPack(visible)) {
            content.push(h('div', { class: 'group', key: 'group:' + group.pack }, [
                h('span', { class: 'group-name' }, group.pack),
                h('span', { class: 'group-count' }, (totals.get(group.pack) || group.items.length) + ' emoji'),
            ]));
            for (const item of group.items) content.push(cell(item));
        }
    } else {
        content = visible.map(cell);
    }

    const totalLabel = query ? total + ' / ' + files.length + ' emoji' : total + ' emoji';
    const skipped = EMPTY.length ? ' · ' + EMPTY.length + ' empty skipped' : '';
    const statsLine = manifest
        ? totalLabel + ' · ' + packs + ' packs · ' + pageCount(total, perPage) + ' pages' + skipped + (serverStats ? ' · ' + serverStats : '')
        : 'loading emoji…';

    const commitPerPage = (e) => {
        const n = clampInt(e.target.value, PER_PAGE_MIN, PER_PAGE_MAX, perPage);
        e.target.value = String(n);
        setPerPage(n);
        setPage(1);
    };
    const commitSize = (e) => {
        const n = parseSize(e.target.value, cellSize);
        e.target.value = String(n);
        setCellSize(n);
    };

    return h('div', { class: 'app' }, [
        h('header', { class: 'top' }, [
            h('div', { class: 'titles' }, [
                h('div', { class: 'title-row' }, [
                    h('h1', null, h('a', { href: '/', class: 'brand' }, 'TGS Gallary')),
                    h('span', {
                        class: 'ver',
                        title: 'Build ' + APP_VERSION + ' · ' + BUILD_AT + ' · wasm ' + WASM_CACHE_KEY,
                    }, 'v' + APP_VERSION),
                ]),
                h('div', { class: 'stats' }, failure ? 'error: ' + failure : statsLine),
            ]),
            h(Nav, { active: 'gallery' }),
            h('div', { class: 'controls' }, [
                h('input', {
                    class: 'search',
                    type: 'search',
                    placeholder: 'Search emoji…',
                    value: query,
                    onInput: (e) => {
                        setQuery(e.target.value);
                        setPage(1);
                    },
                }),
                h('label', null, [
                    'per page',
                    h('input', {
                        class: 'num',
                        type: 'number',
                        min: PER_PAGE_MIN,
                        max: PER_PAGE_MAX,
                        step: 1,
                        value: String(perPage),
                        onChange: commitPerPage,
                    }),
                ]),
                h('label', null, [
                    'size',
                    h('input', {
                        class: 'num',
                        type: 'number',
                        step: 1,
                        value: String(cellSize),
                        onChange: commitSize,
                    }),
                ]),
                h('button', {
                    type: 'button',
                    class: backend === 'tgs' ? 'pbtn active' : 'pbtn',
                    onClick: () => setBackend('tgs'),
                }, 'tgs rust-wasm'),
                h('button', {
                    type: 'button',
                    class: backend === 'tgs-c' ? 'pbtn active' : 'pbtn',
                    onClick: () => setBackend('tgs-c'),
                }, 'tgs c11-wasm'),
                h('button', {
                    type: 'button',
                    class: backend === 'tgs-ts' ? 'pbtn active' : 'pbtn',
                    onClick: () => setBackend('tgs-ts'),
                }, 'tgs ts'),
                h('button', {
                    type: 'button',
                    class: backend === 'tgs-ts-gl' ? 'pbtn active' : 'pbtn',
                    onClick: () => setBackend('tgs-ts-gl'),
                }, 'tgs ts gl'),
                h('button', {
                    type: 'button',
                    class: backend === 'tlottie' ? 'pbtn active' : 'pbtn',
                    onClick: () => setBackend('tlottie'),
                }, 'tlottie wasm'),
                h('div', { class: 'controls-group' }, [
                    h(FpsMeter),
                    h('button', {
                        type: 'button',
                        class: grouped ? 'pbtn active' : 'pbtn',
                        onClick: () => {
                            setGrouped(!grouped);
                        },
                    }, grouped ? 'Grouped by pack' : 'Group by pack'),
                    h('button', {
                        type: 'button',
                        class: 'pbtn',
                        onClick: () => setPausedAll(!pausedAll),
                    }, pausedAll ? 'Resume all' : 'Pause all'),
                ]),
            ]),
        ]),
        h(Pager, { page: safePage, total, perPage, onPage: setPage }),
        h('main', { class: 'grid', style: { '--cell': cellSize + 'px' } }, content),
        h(Pager, { page: safePage, total, perPage, onPage: setPage }),
        h('footer', { class: 'foot' },
            'Click an emoji to pause/resume. Renderer: ' + (backend === 'tgs' ? 'tgs rust-wasm' : backend === 'tgs-c' ? 'tgs c11-wasm' : backend === 'tgs-ts' ? 'tgs ts' : backend === 'tgs-ts-gl' ? 'tgs ts gl' : 'tlottie wasm')
            + (backend === 'tgs-ts-gl' && getBackendInfo()['tgs-ts-gl']?.glRenderer ? ' (' + getBackendInfo()['tgs-ts-gl'].glRenderer + ')' : '')
            + '. UI on @ton-ai/atom · v' + APP_VERSION + '.'),
    ]);
}

const cliCall = typeof globalThis.__TGS_BENCH_CLI_CALL__ === 'function'
    ? globalThis.__TGS_BENCH_CLI_CALL__
    : null;
const benchRegistry = globalThis.__TGS_BENCH_NO_REGISTRY__
    ? null
    : (cliCall ? createBrowserRegistry({ source: 'cli', call: cliCall }) : createBrowserRegistry());
const benchApi = installBenchApi(globalThis, benchRegistry);

let resumePending = false;

function showResumeNotice(candidate) {
    const done = Math.max(0, ...Object.values(candidate.checkpoint.backends || {})
        .map((backend) => Number(backend && backend.done) || 0));
    const text = 'Bench resumed from checkpoint (' + done + ' files already done).';
    const tg = typeof window !== 'undefined' && window.Telegram && window.Telegram.WebApp;
    if (tg && typeof tg.showToast === 'function') {
        tg.showToast(text);
        return;
    }
    if (typeof document === 'undefined' || !document.body) return;
    const notice = document.createElement('div');
    notice.textContent = text;
    notice.style.cssText = 'position:fixed;left:12px;right:12px;bottom:12px;z-index:9999;'
        + 'padding:12px 16px;border-radius:10px;background:var(--color-surface,#1e1e1e);'
        + 'color:var(--color-text-primary,#fff);box-shadow:0 2px 12px rgba(0,0,0,.25);';
    document.body.appendChild(notice);
    setTimeout(() => notice.remove(), 5000);
}

function onMonitorRoute() {
    return typeof location !== 'undefined' && location.pathname.indexOf('/bench-monitor') === 0;
}

async function resumeInterruptedBench() {
    if (onMonitorRoute()) return;
    if (typeof document !== 'undefined' && document.hidden) return;
    if (!benchApi || !benchRegistry || resumePending || benchApi.status.running) return;
    resumePending = true;
    try {
        const candidate = resumeCandidate(await benchRegistry.list());
        if (!candidate || benchApi.status.running) return;
        showResumeNotice(candidate);
        benchApi.run({
            ...candidate.config,
            runId: candidate.row.id,
            source: 'ui',
            resume: candidate.checkpoint,
        }).catch((e) => console.warn('benchmark resume failed:', e && e.message ? e.message : e));
    } catch (e) {
        console.warn('benchmark resume lookup failed:', e && e.message ? e.message : e);
    } finally {
        resumePending = false;
    }
}
resumeInterruptedBench();

if (typeof window !== 'undefined' && benchApi) {
    window.addEventListener('pagehide', () => { benchApi.suspend(); });
    window.addEventListener('pageshow', () => {
        benchApi.touch();
        resumeInterruptedBench();
    });
    if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', () => {
            if (document.hidden) {
                benchApi.suspend();
                return;
            }
            benchApi.touch();
            resumeInterruptedBench();
        });
    }
}

function routeFor(path) {
    if (path.indexOf('/bench-packs') === 0) return PacksBench;
    if (path.indexOf('/bench-all') === 0) return AllBench;
    if (path.indexOf('/bench-monitor') === 0) return BenchMonitor;
    return App;
}

const container = document.getElementById('root');
function renderRoute() {
    if (!container || typeof location === 'undefined') return;
    render(routeFor(location.pathname), container);
}
if (container) {
    renderRoute();
    if (typeof window !== 'undefined') {
        window.addEventListener('popstate', () => {
            renderRoute();
            if (benchApi) benchApi.touch();
        });
        document.addEventListener('click', (event) => {
            if (event.defaultPrevented || event.button !== 0) return;
            if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
            const target = event.target;
            const link = target && target.closest ? target.closest('a[href]') : null;
            if (!link || link.target || link.hasAttribute('download')) return;
            const url = new URL(link.href, location.href);
            if (url.origin !== location.origin) return;
            if (url.pathname !== '/' && url.pathname.indexOf('/bench') !== 0) return;
            if (url.pathname === location.pathname) {
                event.preventDefault();
                return;
            }
            event.preventDefault();
            history.pushState({}, '', url.pathname + url.search);
            renderRoute();
            if (benchApi) benchApi.touch();
        });
    }
}
