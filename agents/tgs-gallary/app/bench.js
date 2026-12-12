import { h } from './vendor/atom/jsx-runtime.js';
import { useEffect, useRef, useState } from './vendor/atom/hooks.js';
import { BACKENDS } from './render-backends.js';
import { runBenchmark } from './bench-api.js';
import {
    DEFAULT_SIZE,
    DEFAULT_FRAMES,
    DEFAULT_PER_PACK,
    PHASE_REPEATS,
    buildFiles,
    defaultPacks,
    formatFps,
    formatMs,
    packOptions,
} from './bench-core.js';

function benchRunner() {
    const api = typeof globalThis !== 'undefined' ? globalThis.__TGS_BENCH__ : null;
    if (api && typeof api.run === 'function') return (config, hooks) => api.run(config, hooks);
    return runBenchmark;
}

let themeMode = (() => {
    try {
        const v = globalThis.localStorage && globalThis.localStorage.getItem('tgs-theme');
        return v === 'light' || v === 'dark' ? v : 'auto';
    } catch {
        return 'auto';
    }
})();

function effectiveTheme() {
    if (themeMode !== 'auto') return themeMode;
    const tg = globalThis.Telegram && globalThis.Telegram.WebApp && globalThis.Telegram.WebApp.colorScheme;
    if (tg === 'light' || tg === 'dark') return tg;
    return globalThis.matchMedia && globalThis.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

function applyTheme() {
    if (typeof document === 'undefined') return;
    const el = document.documentElement;
    if (themeMode === 'auto') delete el.dataset.theme;
    else el.dataset.theme = themeMode;
}

applyTheme();

export function ThemeToggle() {
    const [mode, setMode] = useState(themeMode);
    const btnRef = useRef(null);
    useEffect(() => {
        themeMode = mode;
        applyTheme();
        try {
            if (globalThis.localStorage) globalThis.localStorage.setItem('tgs-theme', mode);
        } catch {}
    }, [mode]);
    const current = mode !== 'auto' ? mode : effectiveTheme();
    const next = current === 'dark' ? 'light' : 'dark';
    const switchTheme = () => {
        const doc = typeof document !== 'undefined' ? document : null;
        if (doc && typeof doc.startViewTransition === 'function') {
            const el = btnRef.current;
            const rect = el
                ? el.getBoundingClientRect()
                : { left: globalThis.innerWidth / 2, top: 0, width: 0, height: 0 };
            const x = rect.left + rect.width / 2;
            const y = rect.top + rect.height / 2;
            const r = Math.hypot(
                Math.max(x, globalThis.innerWidth - x),
                Math.max(y, globalThis.innerHeight - y),
            );
            const root = doc.documentElement;
            root.style.setProperty('--theme-x', x + 'px');
            root.style.setProperty('--theme-y', y + 'px');
            root.style.setProperty('--theme-r', Math.ceil(r) + 'px');
            doc.startViewTransition(() => {
                themeMode = next;
                applyTheme();
                setMode(next);
            });
            return;
        }
        setMode(next);
    };
    return h('button', {
        type: 'button',
        class: 'pbtn theme-toggle ' + current,
        title: next === 'light' ? 'Light theme' : 'Dark theme',
        'aria-label': next === 'light' ? 'Switch to light theme' : 'Switch to dark theme',
        ref: btnRef,
        onClick: switchTheme,
    }, h('span', { class: 'ico' }));
}

export function Nav({ active }) {
    const link = (href, label, key) => h('a', {
        href,
        class: active === key ? 'nav-link active' : 'nav-link',
    }, label);
    return h('nav', { class: 'nav' }, [
        link('/', 'Gallery', 'gallery'),
        link('/bench-packs', 'Bench packs', 'packs'),
        link('/bench-monitor', 'Runs', 'monitor'),
        h(ThemeToggle),
    ]);
}

function NumberField(props) {
    const { label, value, min, max, onChange } = props;
    return h('label', null, [
        label,
        h('input', {
            class: 'num',
            type: 'number',
            min,
            max: Number.isFinite(max) ? max : undefined,
            step: 1,
            value: String(value),
            disabled: props.disabled,
            onChange: (e) => {
                const n = Math.floor(Number(e.target.value));
                if (!Number.isFinite(n)) return;
                const next = Math.max(min, n);
                onChange(Number.isFinite(max) ? Math.min(max, next) : next);
            },
        }),
    ]);
}

function randomPacks(options, count) {
    const pool = options.map((item) => item.pack);
    for (let i = pool.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    return pool.slice(0, Math.min(count, pool.length));
}

function PackPicker({ selected, onChange, disabled }) {
    const [filter, setFilter] = useState('');
    const options = packOptions();
    const needle = filter.trim().toLowerCase();
    const shown = needle ? options.filter((item) => item.pack.toLowerCase().includes(needle)) : options;
    const toggle = (pack) => {
        const next = selected.includes(pack) ? selected.filter((p) => p !== pack) : selected.concat(pack);
        onChange(next);
    };
    return h('div', { class: 'bench-picker' }, [
        h('div', { class: 'bench-picker-top' }, [
            h('input', {
                class: 'search',
                type: 'search',
                placeholder: 'Filter packs…',
                value: filter,
                disabled,
                onInput: (e) => setFilter(e.target.value),
            }),
            h('button', {
                type: 'button',
                class: 'pbtn',
                disabled,
                onClick: () => onChange(options.map((item) => item.pack)),
            }, 'All'),
            h('button', {
                type: 'button',
                class: 'pbtn',
                disabled,
                onClick: () => onChange([]),
            }, 'None'),
            h('button', {
                type: 'button',
                class: 'pbtn',
                disabled,
                onClick: () => onChange(randomPacks(options, 5)),
            }, 'Rand 5'),
            h('span', { class: 'muted' }, selected.length + ' / ' + options.length + ' packs'),
        ]),
        h('div', { class: 'pack-list' }, shown.map((item) => h('label', {
            class: 'pack-row',
            key: item.pack,
        }, [
            h('input', {
                type: 'checkbox',
                checked: selected.includes(item.pack),
                disabled,
                onChange: () => toggle(item.pack),
            }),
            h('span', { class: 'pack-name' }, item.pack),
            h('span', { class: 'muted' }, String(item.count)),
        ]))),
    ]);
}

function backendTitle(name) {
    if (name === 'tgs') return 'tgs rust-wasm';
    if (name === 'tgs-c') return 'tgs c11-wasm';
    if (name === 'tgs-ts') return 'tgs ts';
    if (name === 'tgs-ts-gl') return 'tgs ts gl';
    return 'tlottie wasm';
}

function BackendCard({ name, result }) {
    if (!result) return h('div', { class: 'bench-card idle' }, [
        h('div', { class: 'bench-card-title' }, backendTitle(name)),
        h('div', { class: 'muted' }, 'waiting…'),
    ]);
    const s = result.summary;
    const row = (label, value) => h('div', { class: 'bench-row' }, [
        h('span', { class: 'muted' }, label),
        h('span', null, value),
    ]);
    return h('div', { class: 'bench-card' }, [
        h('div', { class: 'bench-card-title' }, backendTitle(name)),
        row('WASM init', formatMs(result.initMs)),
        row('shard fetch', formatMs(s.fetch.median)),
        row('gunzip', formatMs(s.unpack.median)),
        row('parse', formatMs(s.parse.median)),
        row('load total', formatMs(s.loadMs)),
        row('render median', formatMs(s.render.median)),
        row('render p95', formatMs(s.render.p95)),
        row('render fps', formatFps(s.renderFps)),
        row('page fps', formatFps(result.pageFps)),
        row('frames', String(s.frames)),
        row('errors', String(s.errors)),
    ]);
}

function ResultTable({ results }) {
    if (!results || !results.tgs || !results.tlottie) return null;
    const tgs = new Map(results.tgs.perPack.map((row) => [row.pack, row]));
    const tl = new Map(results.tlottie.perPack.map((row) => [row.pack, row]));
    const rows = [];
    for (const item of results.tgs.perPack) {
        const other = tl.get(item.pack);
        if (!other) continue;
        const tgsCost = item.parse.median + item.render.median;
        const tlCost = other.parse.median + other.render.median;
        rows.push(h('tr', { key: item.pack }, [
            h('td', null, item.pack),
            h('td', null, String(item.files)),
            h('td', null, formatMs(item.parse.median)),
            h('td', null, formatMs(other.parse.median)),
            h('td', null, formatMs(item.render.median)),
            h('td', null, formatMs(other.render.median)),
            h('td', { class: tgsCost <= tlCost ? 'good' : 'bad' },
                tgsCost <= tlCost ? 'tgs' : 'tlottie'),
        ]));
    }
    return h('div', { class: 'bench-table-wrap' }, [
        h('table', { class: 'bench-table' }, [
            h('thead', null, h('tr', null, [
                h('th', null, 'pack'),
                h('th', null, 'files'),
                h('th', null, 'tgs parse'),
                h('th', null, 'tl parse'),
                h('th', null, 'tgs frame'),
                h('th', null, 'tl frame'),
                h('th', null, 'faster'),
            ])),
            h('tbody', null, rows),
        ]),
    ]);
}

function Comparison({ comparison }) {
    if (!comparison) return null;
    if (comparison.faster === null || comparison.faster === undefined) {
        return h('div', { class: 'bench-compare' },
            'not enough data · wins ' + comparison.wins + '/' + comparison.losses);
    }
    const pairNames = Array.isArray(comparison.backends) && comparison.backends.length === 2
        ? comparison.backends
        : ['tgs', 'tlottie'];
    const pct = Number.isFinite(comparison.tgsAdvantagePct)
        ? (comparison.tgsAdvantagePct >= 0 ? '+' : '') + comparison.tgsAdvantagePct.toFixed(1) + '%'
        : '—';
    const text = pairNames[0] + ' engine ' + pct + ' vs ' + pairNames[1] + ' (' + (comparison.comparisonBasis || 'parse+render') + ')'
        + ' · wins ' + comparison.wins + '/' + comparison.losses
        + (comparison.faster === 'tie' ? ' · tie' : ' · faster ' + comparison.faster);
    return h('div', { class: 'bench-compare' }, text);
}

export function BenchPage({ mode }) {
    const isPacks = mode === 'packs';
    const api = typeof globalThis !== 'undefined' ? globalThis.__TGS_BENCH__ : null;
    const live = api && api.status ? api.status : null;
    const resumed = Boolean(live && live.running);
    const [px, setPx] = useState(DEFAULT_SIZE);
    const [frames, setFrames] = useState(DEFAULT_FRAMES);
    const [perPack, setPerPack] = useState(DEFAULT_PER_PACK);
    const [wholePack, setWholePack] = useState(true);
    const [metrics, setMetrics] = useState([]);
    const [engines, setEngines] = useState(BACKENDS.slice());
    const [selected, setSelected] = useState(defaultPacks);
    const [running, setRunning] = useState(resumed);
    const [progress, setProgress] = useState(resumed
        ? { done: live.done, total: live.total, backend: live.backend }
        : { done: 0, total: 0, backend: '' });
    const [report, setReport] = useState(live && live.report ? live.report : null);
    const [error, setError] = useState(live && live.error ? live.error : '');
    const active = useRef(resumed);
    const controllerRef = useRef(null);

    useEffect(() => {
        const title = isPacks ? 'TGS Bench · packs' : 'TGS Bench · all';
        if (typeof document !== 'undefined') document.title = title;
        return () => {
            active.current = false;
        };
    }, [isPacks]);

    useEffect(() => {
        if (!api || typeof api.subscribe !== 'function') return undefined;
        return api.subscribe((next) => {
            if (!next.running) active.current = false;
            setRunning(Boolean(next.running));
            setProgress({ done: next.done || 0, total: next.total || 0, backend: next.backend || '' });
            setReport(next.report || null);
            setError(next.error || '');
        });
    }, [api]);

    const run = async () => {
        if (active.current || (api && api.status && api.status.running)) return;
        const files = buildFiles(isPacks ? selected : null, isPacks && !wholePack ? perPack : 0);
        if (!files.length) {
            setError('select at least one pack');
            return;
        }
        active.current = true;
        const controller = new AbortController();
        controllerRef.current = controller;
        setRunning(true);
        setError('');
        setReport(null);
        setProgress({ done: 0, total: files.length, backend: 'tgs' });
        try {
            const next = await benchRunner()({
                mode: isPacks ? 'packs' : 'all',
                packs: selected,
                wholePacks: wholePack,
                perPack,
                px,
                frames,
                metrics,
                phaseRepeats: PHASE_REPEATS,
                backends: engines,
                label: isPacks ? 'packs' : 'all',
                signal: controller.signal,
            }, {
                onStage: ({ backend, files: total }) => {
                    if (active.current) setProgress({ done: 0, total, backend });
                },
                onProgress: ({ backend, done, total }) => {
                    if (active.current) setProgress({ done, total, backend });
                },
            });
            if (active.current) setReport(next);
        } catch (e) {
            if (api && api.status && api.status.running) return;
            if (active.current) setError(e && e.message ? e.message : String(e));
        } finally {
            active.current = false;
            controllerRef.current = null;
            if (!api || !api.status || !api.status.running) setRunning(false);
        }
    };

    const percent = progress.total > 0 ? Math.round((progress.done * 100) / progress.total) : 0;
    const packCounts = new Map(packOptions().map((item) => [item.pack, item.count]));
    const picked = isPacks
        ? selected.reduce((sum, pack) => sum + (wholePack ? (packCounts.get(pack) || 0) : Math.min(perPack, packCounts.get(pack) || 0)), 0)
        : 0;
    const totalLabel = isPacks
        ? selected.length + ' packs · ' + picked + ' files'
        : 'all files';
    const results = report ? report.backends : null;

    return h('div', { class: 'app bench' }, [
        h('header', { class: 'top' }, [
            h('div', { class: 'titles' }, [
                h('h1', null, isPacks ? 'Bench · packs' : 'Bench · all'),
                h('div', { class: 'stats' }, totalLabel + ' · ' + px + ' px · ' + frames + ' frames/file'),
            ]),
            h(Nav, { active: isPacks ? 'packs' : 'all' }),
        ]),
        h('section', { class: 'bench-controls' }, [
            h(NumberField, {
                label: 'size', value: px, min: 1, disabled: running, onChange: setPx,
            }),
            h(NumberField, {
                label: 'frames', value: frames, min: 1, max: 120, disabled: running, onChange: setFrames,
            }),
            isPacks ? h('button', {
                type: 'button',
                class: wholePack ? 'pbtn primary' : 'pbtn',
                disabled: running,
                onClick: () => setWholePack(!wholePack),
            }, 'Whole packs') : null,
            isPacks ? h(NumberField, {
                label: 'per pack', value: perPack, min: 1, max: 500,
                disabled: running || wholePack, onChange: setPerPack,
            }) : null,
            h('span', { class: 'muted' }, 'engines'),
            BACKENDS.map((name) => h('button', {
                type: 'button',
                class: engines.includes(name) ? 'pbtn primary' : 'pbtn',
                disabled: running,
                onClick: () => setEngines((current) => (
                    current.includes(name)
                        ? (current.length > 1 ? current.filter((n) => n !== name) : current)
                        : current.concat(name)
                )),
            }, backendTitle(name))),
            isPacks ? h('span', { class: 'muted' }, 'metrics') : null,
            isPacks ? ['load', 'parse', 'render'].map((metric) => h('button', {
                type: 'button',
                class: metrics.includes(metric) ? 'pbtn primary' : 'pbtn',
                disabled: running,
                onClick: () => setMetrics((current) => (
                    current.includes(metric) ? current.filter((m) => m !== metric) : current.concat(metric)
                )),
            }, metric)) : null,
            h('button', {
                type: 'button',
                class: running ? 'pbtn run active' : 'pbtn run',
                disabled: running,
                onClick: run,
            }, 'Run benchmark'),
            h('button', {
                type: 'button',
                class: 'pbtn',
                disabled: !running,
                onClick: () => {
                    if (controllerRef.current) controllerRef.current.abort();
                    else if (api && typeof api.cancel === 'function') api.cancel();
                },
            }, 'Cancel'),
        ]),
        isPacks ? h(PackPicker, { selected, onChange: setSelected, disabled: running }) : null,
        running ? h('div', { class: 'bench-progress' }, [
            h('div', { class: 'bench-progress-label' },
                (live && live.resumed ? 'resumed · ' : '')
                    + (progress.backend || 'tgs') + ' · ' + progress.done + ' / ' + progress.total + ' files · ' + percent + '%'),
            h('div', { class: 'bench-bar' }, h('div', {
                class: 'bench-bar-fill',
                style: { width: percent + '%' },
            })),
        ]) : null,
        error ? h('div', { class: 'bench-error' }, 'error: ' + error) : null,
        h('div', { class: 'bench-cards' }, BACKENDS.filter((name) => engines.includes(name)).map((name) => h(BackendCard, {
            key: name,
            name,
            result: results ? results[name] : null,
        }))),
        h(Comparison, { comparison: report ? report.comparison : null }),
        h(ResultTable, { results }),
        h('footer', { class: 'foot' },
            'Load = shard fetch + gunzip + WASM parse. Render FPS comes from measured frame time; page FPS from requestAnimationFrame.'),
    ]);
}

export function PacksBench() {
    return h(BenchPage, { mode: 'packs' });
}

export function AllBench() {
    return h(BenchPage, { mode: 'all' });
}
