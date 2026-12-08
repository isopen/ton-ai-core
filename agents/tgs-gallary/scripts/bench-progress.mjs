import { mkdir, rename, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

export const BENCH_PROGRESS_VERSION = 1;

export function defaultBenchProgressFile(env = process.env) {
    const explicit = String(env.TGS_BENCH_PROGRESS_FILE || '').trim();
    if (explicit) return explicit;
    const session = String(env.OPENCODE_SESSION_ID || '').trim();
    const name = session
        ? 'tgs-bench-progress-' + session.replace(/[^A-Za-z0-9_.-]/g, '_') + '.json'
        : 'tgs-bench-progress.json';
    return join(tmpdir(), 'opencode', name);
}

export async function writeBenchProgress(path, data) {
    if (!path) return false;
    const payload = {
        v: BENCH_PROGRESS_VERSION,
        updatedAt: Date.now(),
        ...data,
    };
    const temp = path + '.' + process.pid + '.tmp';
    try {
        await mkdir(dirname(path), { recursive: true });
        await writeFile(temp, JSON.stringify(payload), 'utf8');
        await rename(temp, path);
        return true;
    } catch {
        return false;
    }
}

export function progressWriteKey(data) {
    const done = Math.max(0, Math.floor(Number(data && data.done) || 0));
    const total = Math.max(0, Math.floor(Number(data && data.total) || 0));
    return [String((data && data.state) || ''), String((data && data.backend) || ''), done, total].join('|');
}

export function shouldWriteProgress(previousKey, previousAt, data, now = Date.now(), minMs = 1000) {
    if (!previousKey) return true;
    const key = progressWriteKey(data);
    if (key === previousKey) return false;
    const done = Math.max(0, Math.floor(Number(data && data.done) || 0));
    const total = Math.max(0, Math.floor(Number(data && data.total) || 0));
    if (total > 0 && done >= total) return true;
    return !previousAt || now - previousAt >= minMs;
}
