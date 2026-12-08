
const STORAGE_KEY = 'tgs-bench-runs-v1';
const MAX_ROWS = 80;
const STALE_MS = 3600000;

function storage() {
    try {
        if (typeof localStorage !== 'undefined') return localStorage;
    } catch {}
    return null;
}

let memoryRows = null;

function readRows() {
    const store = storage();
    if (!store) return memoryRows || (memoryRows = []);
    try {
        const value = JSON.parse(store.getItem(STORAGE_KEY) || '[]');
        return Array.isArray(value) ? value : [];
    } catch {
        return [];
    }
}

function writeRows(rows) {
    const trimmed = rows.slice(0, MAX_ROWS);
    const store = storage();
    if (!store) {
        memoryRows = trimmed;
        return;
    }
    try {
        store.setItem(STORAGE_KEY, JSON.stringify(trimmed));
    } catch {}
}

function find(rows, id) {
    return rows.find((row) => row && row.id === id) || null;
}

function now() {
    return new Date().toISOString();
}

function numberOr(value, fallback = 0) {
    const n = Math.floor(Number(value));
    return Number.isFinite(n) ? n : fallback;
}

function isoOr(value, fallback) {
    const n = Date.parse(value || '');
    return Number.isFinite(n) ? new Date(n).toISOString() : fallback;
}

function copy(row) {
    return JSON.parse(JSON.stringify(row));
}

export function createLocalRegistry(source = 'ui') {
    return {
        source,
        start(run) {
            const id = String(run.id || '');
            if (!id) return Promise.reject(new Error('local registry: missing run id'));
            const stamp = isoOr(run.startedAt, now());
            const row = {
                id,
                source: run.source || source,
                state: 'running',
                label: run.label || '',
                config: run.config || {},
                files: numberOr(run.files),
                backend: '',
                done: 0,
                total: numberOr(run.total),
                elapsedMs: 0,
                tgsMs: null,
                tlottieMs: null,
                wins: null,
                losses: null,
                faster: '',
                error: '',
                cancelRequested: false,
                createdAt: stamp,
                updatedAt: stamp,
                finishedAt: null,
            };
            const rows = readRows().filter((item) => item.id !== id);
            rows.unshift(row);
            writeRows(rows);
            return Promise.resolve({ ok: true, run: copy(row) });
        },
        progress(run) {
            const id = String(run.id || '');
            const rows = readRows();
            const row = find(rows, id);
            if (!row) return Promise.resolve({ ok: false, cancelRequested: false });
            if (row.state !== 'running') return Promise.resolve({ ok: false, cancelRequested: false, stale: true });
            row.backend = typeof run.backend === 'string' ? run.backend.slice(0, 40) : '';
            row.done = numberOr(run.done);
            row.total = numberOr(run.total, row.total);
            row.elapsedMs = numberOr(run.elapsedMs, row.elapsedMs);
            row.updatedAt = now();
            writeRows(rows);
            return Promise.resolve({ ok: true, cancelRequested: Boolean(row.cancelRequested) });
        },
        resume(run) {
            const rows = readRows();
            const row = find(rows, String(run && run.id || ''));
            if (!row) return Promise.resolve({ ok: false });
            row.state = 'running';
            row.cancelRequested = false;
            row.error = '';
            row.finishedAt = null;
            row.updatedAt = now();
            writeRows(rows);
            return Promise.resolve({ ok: true, run: copy(row) });
        },
        status(id) {
            const row = find(readRows(), String(id || ''));
            return Promise.resolve({
                ok: true,
                state: row ? row.state : '',
                cancelRequested: Boolean(row && row.cancelRequested),
            });
        },
        finish(run) {
            const rows = readRows();
            const row = find(rows, String(run.id || ''));
            if (!row) return Promise.resolve({ ok: false });
            if (row.state !== 'running') return Promise.resolve({ ok: false, stale: true });
            const state = ['done', 'cancelled', 'error'].includes(run.state) ? run.state : 'done';
            const summary = run.summary && typeof run.summary === 'object' ? run.summary : {};
            const comparison = summary.comparison && typeof summary.comparison === 'object' ? summary.comparison : {};
            row.state = state;
            row.error = typeof run.error === 'string' ? run.error.slice(0, 2000) : '';
            row.files = numberOr(summary.files, row.files);
            row.elapsedMs = numberOr(summary.durationMs, row.elapsedMs);
            const median = (value) => {
                const n = Number(value);
                return Number.isFinite(n) ? n : null;
            };
            row.tgsMs = median(comparison.tgsMedianMs);
            row.tlottieMs = median(comparison.tlottieMedianMs);
            row.wins = comparison.wins === undefined || comparison.wins === null ? null : numberOr(comparison.wins);
            row.losses = comparison.losses === undefined || comparison.losses === null ? null : numberOr(comparison.losses);
            row.faster = typeof comparison.faster === 'string' ? comparison.faster.slice(0, 20) : '';
            row.detail = summary.detail && typeof summary.detail === 'object' ? summary.detail : null;
            if (run.done !== undefined) row.done = numberOr(run.done, row.done);
            if (run.total !== undefined) row.total = numberOr(run.total, row.total);
            row.updatedAt = now();
            row.finishedAt = now();
            writeRows(rows);
            return Promise.resolve({ ok: true, state });
        },
        list() {
            const rows = readRows().slice().sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
            return Promise.resolve(rows.slice(0, MAX_ROWS));
        },
        detail(id) {
            const row = find(readRows(), String(id || ''));
            return Promise.resolve(row && row.detail && typeof row.detail === 'object' ? row.detail : null);
        },
        cancel(id) {
            const rows = readRows();
            const row = find(rows, String(id || ''));
            const changed = Boolean(row && row.state === 'running' && !row.cancelRequested);
            if (changed) {
                row.cancelRequested = true;
                row.updatedAt = now();
                writeRows(rows);
            }
            return Promise.resolve({ ok: true, changed });
        },
        clear(options) {
            if (options && options.all === true) {
                writeRows([]);
                return Promise.resolve({ ok: true, deleted: -1 });
            }
            const cutoff = Date.now() - STALE_MS;
            const kept = readRows().filter((row) => row.state === 'running' && Date.parse(row.updatedAt || '') >= cutoff);
            writeRows(kept);
            return Promise.resolve({ ok: true, deleted: -1 });
        },
    };
}
