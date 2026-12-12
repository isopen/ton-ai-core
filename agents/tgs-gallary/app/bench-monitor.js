import { h } from './vendor/atom/jsx-runtime.js';
import { useEffect, useRef, useState } from './vendor/atom/hooks.js';
import { Nav } from './bench.js';
import { comparisonPair, formatMs } from './bench-core.js';
import { createBrowserRegistry, registryMode } from './bench-registry.js';

const POLL_MS = 2000;
const TICK_MS = 150;

const SOURCE_CADENCE_MS = { cli: 30000, ui: 2000 };
const MAX_LEAD = { cli: 0.1, ui: 0.05 };
const MIN_SAMPLE_MS = 2000;
const MAX_SAMPLE_MS = 60000;

export function visualSpeed(run, prev, at, visual, total) {
    const cadence = SOURCE_CADENCE_MS[run.source] || SOURCE_CADENCE_MS.ui;
    let observed = 0;
    if (!prev.at) {
        const start = Date.parse(run.createdAt || '');
        const since = Number.isFinite(start) ? Math.max(0, at - start) : 0;
        observed = since > 0 && run.done > 0 ? (run.done * 1000) / since : 0;
    } else {
        const span = Math.min(MAX_SAMPLE_MS, Math.max(MIN_SAMPLE_MS, at - prev.at));
        observed = run.done >= prev.done ? ((run.done - prev.done) * 1000) / span : 0;
    }
    if (!Number.isFinite(observed) || observed < 0) observed = 0;
    const gapCorrection = (run.done - visual) / (cadence / 1000);
    const floor = observed > 0 ? observed * 0.5 : total > 0 ? total / 3600000 : 0;
    const next = observed + gapCorrection;
    return Number.isFinite(next) ? Math.max(floor, next) : floor;
}

function elapsed(run) {
    const end = run.finishedAt || new Date().toISOString();
    const start = Date.parse(run.createdAt || '');
    const finish = Date.parse(end);
    if (!Number.isFinite(start) || !Number.isFinite(finish)) return '—';
    const seconds = Math.max(0, Math.round((finish - start) / 1000));
    if (seconds < 60) return seconds + 's';
    return Math.floor(seconds / 60) + 'm ' + (seconds % 60) + 's';
}

function metric(value) {
    return value === null || value === undefined ? '—' : formatMs(value);
}

function pct(value) {
    if (value === null || value === undefined || !Number.isFinite(Number(value))) return '—';
    const n = Number(value);
    return (n > 0 ? '+' : '') + n.toFixed(1) + '%';
}

function configLabel(run) {
    const config = run.config || {};
    const backends = Array.isArray(config.backends) ? config.backends.join('+') : '';
    return (config.mode || 'packs') + ' · ' + (config.px || '?') + ' px'
        + ' · ' + (run.files || 0) + ' files'
        + (backends ? ' · ' + backends : '');
}

function createdCell(run) {
    const raw = run.createdAt || '';
    const date = new Date(raw);
    if (!raw || !Number.isFinite(date.getTime())) {
        return h('div', { class: 'monitor-created', title: '' }, '—');
    }
    const pad = (value) => String(value).padStart(2, '0');
    const label = pad(date.getDate()) + '.' + pad(date.getMonth() + 1)
        + ' ' + pad(date.getHours()) + ':' + pad(date.getMinutes());
    return h('div', { class: 'monitor-created', title: date.toISOString() }, label);
}

function RunRow({ run, onCancel, onOpen, selected }) {
    const active = run.state === 'running';
    const total = run.total > 0 ? run.total : 0;
    const visualRef = useRef(run.done);
    const speedRef = useRef(0);
    const checkpointRef = useRef({ done: run.done, at: 0 });
    const tickRef = useRef(0);
    const [visual, setVisual] = useState(run.done);

    useEffect(() => {
        if (!active) {
            visualRef.current = run.done;
            setVisual(run.done);
            return;
        }
        const at = Date.parse(run.updatedAt || '') || Date.now();
        const prev = checkpointRef.current;
        if (prev.at && run.done === prev.done) return;
        speedRef.current = visualSpeed(run, prev, at, visualRef.current, total);
        checkpointRef.current = { done: run.done, at };
    }, [run.done, run.updatedAt, run.state, active, total, run.source]);

    useEffect(() => {
        if (!active || !total) return undefined;
        tickRef.current = Date.now();
        const timer = setInterval(() => {
            const now = Date.now();
            const dt = Math.min(1000, Math.max(0, now - tickRef.current)) / 1000;
            tickRef.current = now;
            const lead = (MAX_LEAD[run.source] || MAX_LEAD.ui) * total;
            const ceiling = Math.min(total, checkpointRef.current.done + lead);
            const next = Math.max(visualRef.current,
                Math.min(ceiling, visualRef.current + speedRef.current * dt));
            if (next !== visualRef.current) {
                visualRef.current = next;
                setVisual(next);
            }
        }, TICK_MS);
        return () => clearInterval(timer);
    }, [active, total]);

    const shownCount = Math.round(visual);
    const starting = active && total > 0 && run.done === 0;
    const complete = run.state === 'done' || (active && total > 0 && run.done >= total);
    const percent = complete ? 100
        : total > 0 ? Math.min(99.99, Math.round((visual * 10000) / total) / 100) : 0;
    const appearance = active ? 'active' : run.state === 'done' ? 'done' : 'failed';
    const classes = ['monitor-row', appearance, selected ? 'selected' : ''].filter(Boolean).join(' ');
    return h('div', {
        class: classes,
        key: run.id,
        onClick: (event) => {
            if (event && typeof event.target?.closest === 'function' && event.target.closest('button')) return;
            onOpen(run.id);
        },
    }, [
        h('div', { class: 'monitor-id' }, [
            h('button', {
                type: 'button',
                class: 'monitor-run-id link',
                title: 'Toggle the detailed report',
                'aria-expanded': selected ? 'true' : 'false',
                onClick: () => onOpen(run.id),
            }, run.id.slice(0, 8)),
            h('span', { class: 'monitor-source' }, run.source || 'ui'),
            run.label ? h('span', { class: 'muted' }, run.label) : null,
        ]),
        createdCell(run),
        h('div', { class: 'monitor-config' }, configLabel(run)),
        h('div', { class: 'monitor-progress' }, [
            h('div', { class: 'bench-progress-label' },
                active
                    ? (starting ? 'starting · ' : run.backend + ' ')
                        + (shownCount !== run.done ? '≈' : '')
                        + shownCount + '/' + run.total + ' · ' + percent + '%'
                    : run.state),
            h('div', { class: 'bench-bar' }, [
                h('div', {
                    class: 'bench-bar-fill' + (starting ? ' starting' : ''),
                    style: {
                        width: starting ? '35%' : percent + '%',
                        transitionDuration: active && !starting ? TICK_MS + 'ms' : '0ms',
                    },
                }),
            ]),
        ]),
        h('div', { class: 'monitor-time' }, elapsed(run)),
        h('div', { class: 'monitor-metrics' }, [
            h('div', { class: 'monitor-metric metric-tgs', 'data-label': runPair(run)[0] }, metric(run.tgsMs)),
            h('div', { class: 'monitor-metric metric-tlottie', 'data-label': runPair(run)[1] }, metric(run.tlottieMs)),
            h('div', { class: 'monitor-metric metric-wins', 'data-label': 'wins' },
                run.wins === null || run.wins === undefined ? '—' : run.wins + '/' + run.losses),
        ]),
        h('div', { class: 'monitor-action' }, active
            ? h('button', {
                type: 'button',
                class: 'pbtn',
                disabled: run.cancelRequested,
                onClick: () => onCancel(run.id),
            }, run.cancelRequested ? 'stopping…' : 'Cancel')
            : h('button', {
                type: 'button',
                class: 'pbtn',
                onClick: () => onOpen(run.id),
            }, selected ? 'Hide' : 'Report')),
        run.error ? h('div', { class: 'monitor-error' }, run.error.slice(0, 300)) : null,
    ]);
}

function summaryCell(label, value, cls) {
    return h('div', { class: 'detail-summary-cell' }, [
        h('span', { class: 'muted' }, label),
        h('strong', { class: cls || '' }, String(value === null || value === undefined ? '—' : value)),
    ]);
}

function stageTable(block) {
    const source = block && typeof block === 'object' ? block : {};
    return h('div', { class: 'detail-stages' }, [
        h('div', { class: 'detail-stage-row head' }, [
            h('span', null, 'stage'),
            h('span', null, 'median'),
            h('span', null, 'p95'),
            h('span', null, 'avg'),
        ]),
        ['total', 'unpack', 'parse', 'render', 'fetch'].map((name) => {
            const stats = source[name] && typeof source[name] === 'object' ? source[name] : {};
            return h('div', { class: 'detail-stage-row' }, [
                h('span', null, name),
                h('span', null, metric(stats.median)),
                h('span', null, metric(stats.p95)),
                h('span', null, metric(stats.avg)),
            ]);
        }),
    ]);
}

function backendBlock(item) {
    return h('section', { class: 'detail-backend' }, [
        h('h4', null, String(item.name || 'backend')),
        stageTable(item),
        h('div', { class: 'detail-facts' }, [
            h('span', null, 'load ' + metric(item.loadMs)),
            h('span', null, 'frames ' + (item.frames === null || item.frames === undefined ? '—' : item.frames)),
            h('span', null, 'errors ' + (item.errors === null || item.errors === undefined ? '—' : item.errors)),
            h('span', null, 'render fps ' + (item.renderFps === null || item.renderFps === undefined ? '—' : item.renderFps)),
        ]),
    ]);
}

function runPair(run) {
    const names = run && run.config && Array.isArray(run.config.backends) ? run.config.backends : [];
    return comparisonPair(names) || ['tgs', 'tlottie'];
}

function packTable(rows, pairNames = ['tgs', 'tlottie']) {
    if (!Array.isArray(rows) || rows.length === 0) return null;
    return h('div', { class: 'detail-scroll' }, [
        h('table', { class: 'detail-table' }, [
            h('thead', null, h('tr', null, [
                h('th', null, 'pack'),
                h('th', null, 'files'),
                h('th', null, pairNames[0]),
                h('th', null, pairNames[1]),
                h('th', null, 'Δ'),
                h('th', null, 'faster'),
            ])),
            h('tbody', null, rows.map((row) => h('tr', { key: row.pack }, [
                h('td', { title: row.pack }, row.pack || '—'),
                h('td', null, row.files === null || row.files === undefined ? '—' : row.files),
                h('td', null, metric(row.tgsMs)),
                h('td', null, metric(row.tlottieMs)),
                h('td', { class: Number(row.deltaPct) < 0 ? 'bad' : 'good' }, pct(row.deltaPct)),
                h('td', null, row.faster || '—'),
            ]))),
        ]),
    ]);
}

function ReportDetail({ run, registry, onClose }) {
    const [detail, setDetail] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const requestRef = useRef(0);
    const aliveRef = useRef(true);

    useEffect(() => {
        aliveRef.current = true;
        const ticket = ++requestRef.current;
        setDetail(null);
        setError('');
        setLoading(true);
        Promise.resolve(registry.detail(run.id)).then((value) => {
            if (!aliveRef.current || ticket !== requestRef.current) return;
            setDetail(value || null);
            setLoading(false);
        }).catch((e) => {
            if (!aliveRef.current || ticket !== requestRef.current) return;
            setError(e && e.message ? e.message : String(e));
            setLoading(false);
        });
        return () => { aliveRef.current = false; };
    }, [run.id]);

    const config = detail && detail.config && typeof detail.config === 'object' ? detail.config : (run.config || {});
    const comparison = detail && detail.comparison && typeof detail.comparison === 'object' ? detail.comparison : {};
    const pairNames = Array.isArray(comparison.backends) && comparison.backends.length === 2
        ? comparison.backends
        : comparisonPair(Array.isArray(config.backends) ? config.backends : []) || ['tgs', 'tlottie'];
    const env = detail && detail.environment && typeof detail.environment === 'object' ? detail.environment : {};
    const advantage = Number(comparison.tgsAdvantagePct) < 0 ? 'bad' : 'good';
    const wasm = env.wasm && env.wasm.tgs;
    const wasmHash = wasm && (wasm.actual || wasm.expected);
    const wasmLabel = wasmHash ? wasmHash + (wasm.match === false ? ' (MISMATCH)' : '') : 'unknown';
    return h('div', { class: 'monitor-detail' }, [
        h('div', { class: 'detail-head' }, [
            h('div', null, [
                h('strong', null, 'Report · ' + run.id.slice(0, 8)),
                h('div', { class: 'muted' }, configLabel({ ...run, config })),
            ]),
            h('button', { type: 'button', class: 'pbtn', onClick: onClose }, 'Close'),
        ]),
        loading ? h('div', { class: 'detail-empty' }, 'loading report…')
            : error ? h('div', { class: 'bench-error' }, error)
                : !detail ? h('div', { class: 'detail-empty' },
                    'No saved breakdown for this run. Reports are stored for runs finished after the monitor update.')
                    : [
                        h('div', { class: 'detail-summary' }, [
                            summaryCell('files', detail.files),
                            summaryCell('duration', elapsed({
                                createdAt: detail.startedAt,
                                finishedAt: detail.finishedAt || run.finishedAt,
                            })),
                            summaryCell('wins', comparison.wins === null || comparison.wins === undefined
                                ? '—' : comparison.wins + '/' + comparison.losses),
                            summaryCell('faster', comparison.faster || '—'),
                            summaryCell('engine advantage', pct(comparison.tgsAdvantagePct), advantage),
                            summaryCell(pairNames[0] + ' total', metric(comparison.tgsTotalMs), 'good'),
                            summaryCell(pairNames[1] + ' total', metric(comparison.tlottieTotalMs), 'bad'),
                            summaryCell('render', metric(comparison.tgsMedianMs) + ' / ' + metric(comparison.tlottieMedianMs)),
                        ]),
                        h('h4', null, 'Stages (median / p95 / average per file)'),
                        h('div', { class: 'detail-backends' }, (detail.backends || []).map(backendBlock)),
                        h('h4', null, 'By pack' + (Array.isArray(detail.perPack) && detail.perPack.length >= 20 ? ' · top 20' : '')),
                        packTable(detail.perPack, pairNames),
                        (detail.warnings || []).length
                            ? h('div', { class: 'detail-warnings' }, [
                                h('h4', null, 'Warnings (' + detail.warnings.length + ')'),
                                detail.warnings.map((text) => h('div', { class: 'detail-warning' }, text)),
                            ])
                            : null,
                        env.userAgent || env.cores || env.dpr || env.wasm
                            ? h('div', { class: 'detail-env muted' },
                                'Environment: ' + (env.cores || '?') + ' cores · DPR ' + (env.dpr || '?')
                                + ' · WASM ' + wasmLabel
                                + (env.userAgent ? ' · ' + env.userAgent : ''))
                            : null,
                        run.error ? h('div', { class: 'monitor-error' }, run.error.slice(0, 300)) : null,
                    ],
    ]);
}

export function BenchMonitor() {
    const registryRef = useRef(null);
    if (!registryRef.current) registryRef.current = createBrowserRegistry();
    const requestRef = useRef(0);
    const aliveRef = useRef(true);
    const [rows, setRows] = useState([]);
    const [error, setError] = useState('');
    const [auto, setAuto] = useState(true);
    const [loading, setLoading] = useState(true);
    const [lastUpdate, setLastUpdate] = useState('');
    const [selectedId, setSelectedId] = useState('');

    const refresh = async () => {
        const ticket = ++requestRef.current;
        try {
            const next = await registryRef.current.list();
            if (!aliveRef.current || ticket !== requestRef.current) return;
            setRows(next);
            setError('');
            setLoading(false);
            setLastUpdate(new Date().toLocaleTimeString());
        } catch (e) {
            if (!aliveRef.current || ticket !== requestRef.current) return;
            setError(e && e.message ? e.message : String(e));
            setLoading(false);
        }
    };

    useEffect(() => {
        aliveRef.current = true;
        if (typeof document !== 'undefined') document.title = 'TGS Bench · runs';
        refresh();
        return () => { aliveRef.current = false; };
    }, []);

    useEffect(() => {
        if (!auto) return undefined;
        const timer = setInterval(refresh, POLL_MS);
        return () => clearInterval(timer);
    }, [auto]);

    const active = rows.filter((run) => run.state === 'running').length;
    const cancel = async (id) => {
        try {
            await registryRef.current.cancel(id);
            await refresh();
        } catch (e) {
            setError(e && e.message ? e.message : String(e));
        }
    };
    const clear = async () => {
        if (typeof window !== 'undefined' && typeof window.confirm === 'function'
            && !window.confirm('Delete all runs shown in this monitor?')) return;
        try {
            await registryRef.current.clear({ all: true });
            if (selectedId) setSelectedId('');
            await refresh();
        } catch (e) {
            setError(e && e.message ? e.message : String(e));
        }
    };

    const toggleReport = (id) => setSelectedId((current) => (current === id ? '' : id));

    return h('div', { class: 'app bench monitor' }, [
        h('header', { class: 'top' }, [
            h('div', { class: 'titles' }, [
                h('h1', null, 'Bench · runs'),
                h('div', { class: 'stats' }, active + ' active · ' + rows.length + ' recent'
                    + (lastUpdate ? ' · updated ' + lastUpdate : '')),
            ]),
            h(Nav, { active: 'monitor' }),
        ]),
        h('section', { class: 'bench-controls' }, [
            h('button', {
                type: 'button',
                class: auto ? 'pbtn primary' : 'pbtn',
                onClick: () => setAuto(!auto),
            }, auto ? 'Auto · on' : 'Auto · off'),
            h('button', { type: 'button', class: 'pbtn', onClick: refresh }, 'Refresh'),
            h('button', { type: 'button', class: 'pbtn', onClick: clear }, 'Clear history'),
            h('span', { class: 'muted' }, registryMode() === 'cloud'
                ? 'cloud registry'
                : 'local browser registry · open from Telegram to sync cloud runs'),
        ]),
        error ? h('div', { class: 'bench-error' }, error) : null,
        loading ? h('div', { class: 'empty' }, 'loading runs…')
            : rows.length === 0
                ? h('div', { class: 'empty' }, 'no runs yet — start a benchmark from a bench page or the CLI')
                : h('div', { class: 'monitor-table' }, [
                    h('div', { class: 'monitor-head' }, [
                        h('span', null, 'run'),
                        h('span', null, 'created'),
                        h('span', null, 'config'),
                        h('span', null, 'progress'),
                        h('span', null, 'time'),
                        h('span', null, 'tgs'),
                        h('span', null, 'tlottie'),
                        h('span', null, 'wins'),
                        h('span', null, ''),
                    ]),
                    rows.map((run) => h('div', { class: 'monitor-entry', key: run.id }, [
                        h(RunRow, {
                            key: run.id,
                            run,
                            selected: run.id === selectedId,
                            onCancel: cancel,
                            onOpen: toggleReport,
                        }),
                        run.id === selectedId
                            ? h(ReportDetail, {
                                key: 'detail-' + run.id,
                                run,
                                registry: registryRef.current,
                                onClose: () => setSelectedId(''),
                            })
                            : null,
                    ])),
                ]),
        h('footer', { class: 'foot' }, 'Click a run to toggle its full report. Active runs are read every 2 s; bars glide between checkpoints. Cancel marks a run for the benchmark to stop.'),
    ]);
}
