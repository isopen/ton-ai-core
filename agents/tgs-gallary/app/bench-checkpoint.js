
import { normalizeConfig } from './bench-report.js';

const STORAGE_KEY = 'tgs-bench-checkpoint-v1';
const CHECKPOINT_VERSION = 1;
const INTERRUPTED_ERROR = 'interrupted: Mini App closed; reopen to resume';

function storage() {
    try {
        if (typeof localStorage !== 'undefined') return localStorage;
    } catch {}
    return null;
}

function configKey(config) {
    try {
        return JSON.stringify(normalizeConfig(config));
    } catch {
        return '';
    }
}

function value(value) {
    return Number.isFinite(Number(value)) ? Number(value) : 0;
}

function rounded(raw) {
    return Math.round(value(raw) * 1000) / 1000;
}

function packRow(row) {
    return [
        rounded(row.fetchMs), rounded(row.unpackMs), rounded(row.parseMs), rounded(row.renderMs),
        value(row.frames), String(row.pack || ''), String(row.file || ''),
    ];
}

function unpackRow(row) {
    if (!Array.isArray(row) || row.length < 7) return null;
    return {
        fetchMs: value(row[0]),
        unpackMs: value(row[1]),
        parseMs: value(row[2]),
        renderMs: value(row[3]),
        frames: value(row[4]),
        pack: String(row[5] || ''),
        file: String(row[6] || ''),
    };
}

export function saveCheckpoint(runId, config, checkpoint) {
    const id = String(runId || '');
    if (!id) return false;
    const store = storage();
    if (!store) return false;
    const backends = {};
    const source = checkpoint && checkpoint.backends && typeof checkpoint.backends === 'object'
        ? checkpoint.backends : {};
    for (const [name, data] of Object.entries(source)) {
        if (!data || !Array.isArray(data.perFile)) continue;
        backends[name] = {
            done: Math.max(0, Math.floor(value(data.done))),
            errors: Math.max(0, Math.floor(value(data.errors))),
            initMs: value(data.initMs),
            pageFps: value(data.pageFps),
            perFile: data.perFile.map(packRow),
        };
    }
    try {
        store.setItem(STORAGE_KEY, JSON.stringify({
            v: CHECKPOINT_VERSION,
            runId: id,
            configKey: configKey(config),
            backends,
            savedAt: Date.now(),
        }));
        return true;
    } catch {
        return false;
    }
}

export function readCheckpoint(runId, config) {
    const id = String(runId || '');
    const store = storage();
    if (!id || !store) return null;
    let raw;
    try {
        raw = JSON.parse(store.getItem(STORAGE_KEY) || 'null');
    } catch {
        return null;
    }
    if (!raw || raw.v !== CHECKPOINT_VERSION || raw.runId !== id) return null;
    if (!raw.configKey || raw.configKey !== configKey(config)) return null;
    const backends = {};
    for (const [name, data] of Object.entries(raw.backends || {})) {
        if (!data || !Array.isArray(data.perFile)) continue;
        backends[name] = {
            done: Math.max(0, Math.floor(value(data.done))),
            errors: Math.max(0, Math.floor(value(data.errors))),
            initMs: value(data.initMs),
            pageFps: value(data.pageFps),
            perFile: data.perFile.map(unpackRow).filter(Boolean),
        };
    }
    return { backends };
}

export function clearCheckpoint(runId) {
    const store = storage();
    if (!store) return false;
    const id = String(runId || '');
    let raw;
    try {
        raw = JSON.parse(store.getItem(STORAGE_KEY) || 'null');
    } catch {
        return false;
    }
    if (raw && raw.runId === id) {
        store.removeItem(STORAGE_KEY);
        return true;
    }
    return false;
}

const RESUME_TTL_MS = 10 * 60 * 1000;

export function resumeCandidate(rows, now = Date.now()) {
    for (const row of (Array.isArray(rows) ? rows : [])) {
        if (!row || row.source !== 'ui' || row.cancelRequested) continue;
        const sleeping = row.state === 'running' && !row.error;
        const interrupted = row.state === 'cancelled' && row.error === INTERRUPTED_ERROR;
        if (!sleeping && !interrupted) continue;
        const updatedAt = Date.parse(row.updatedAt || row.createdAt || '');
        if (!Number.isFinite(updatedAt) || now - updatedAt > RESUME_TTL_MS) continue;
        const checkpoint = readCheckpoint(row.id, row.config);
        if (!checkpoint) continue;
        return { row, config: normalizeConfig(row.config), checkpoint };
    }
    return null;
}

export { INTERRUPTED_ERROR };
