import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export interface BenchProgress {
    state: string;
    done: number;
    total: number;
    backend: string;
    updatedAt: number;
    elapsedMs: number;
    etaMs: number;
    error: string;
}

function numberValue(value: unknown): number {
    return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : 0;
}

export function sharedBenchProgressPath(): string {
    return join(tmpdir(), 'opencode', 'tgs-bench-progress.json');
}

export function benchProgressPaths(sessionId: string, env: NodeJS.ProcessEnv = process.env): string[] {
    const paths: string[] = [];
    const explicit = String(env.TGS_BENCH_PROGRESS_FILE || '').trim();
    if (explicit) paths.push(explicit);
    const dir = join(tmpdir(), 'opencode');
    const safe = String(sessionId || '').replace(/[^A-Za-z0-9_.-]/g, '_');
    if (safe) paths.push(join(dir, `tgs-bench-progress-${safe}.json`));
    paths.push(sharedBenchProgressPath());
    return [...new Set(paths)];
}

export function parseBenchProgress(raw: unknown): BenchProgress | null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const record = raw as Record<string, unknown>;
    const state = typeof record.state === 'string' ? record.state : '';
    if (!state) return null;
    return {
        state,
        done: Math.floor(numberValue(record.done)),
        total: Math.floor(numberValue(record.total)),
        backend: typeof record.backend === 'string' ? record.backend : '',
        updatedAt: numberValue(record.updatedAt),
        elapsedMs: numberValue(record.elapsedMs),
        etaMs: numberValue(record.etaMs),
        error: typeof record.error === 'string' ? record.error : '',
    };
}

function duration(ms: number): string {
    const total = Math.max(0, Math.round(ms / 1000));
    const minutes = Math.floor(total / 60);
    const seconds = total % 60;
    if (minutes > 0) return `${minutes}m ${seconds}s`;
    return `${seconds}s`;
}

export function formatBenchProgress(data: BenchProgress): string {
    const total = data.total;
    const done = Math.min(data.done, total > 0 ? total : data.done);
    const percent = total > 0 ? Math.min(100, Math.max(0, Math.round(done * 100 / total))) : 0;
    const filled = Math.round(percent / 10);
    const bar = `${'█'.repeat(filled)}${'░'.repeat(10 - filled)}`;
    const parts = [`Bench ${bar} ${done}/${total} (${percent}%)`];
    if (data.backend) parts.push(data.backend);
    if (data.state === 'running') {
        if (data.etaMs > 0) {
            const etaMs = Math.max(10_000, Math.round(data.etaMs / 10_000) * 10_000);
            parts.push(`ETA ${duration(etaMs)}`);
        }
    } else {
        parts.push(data.state);
        if (data.elapsedMs > 0) parts.push(duration(data.elapsedMs));
    }
    if (data.error) parts.push(`error: ${data.error.slice(0, 80)}`);
    return parts.join(' · ');
}

export function benchProgressKey(data: BenchProgress): string {
    return `${data.state}|${data.backend}|${data.done}/${data.total}|${data.error.slice(0, 40)}`;
}

export async function readBenchProgress(paths: string[], since: number): Promise<BenchProgress | null> {
    let best: BenchProgress | null = null;
    for (const path of paths) {
        try {
            const raw = JSON.parse(await fs.readFile(path, 'utf8')) as unknown;
            const parsed = parseBenchProgress(raw);
            if (!parsed || parsed.updatedAt < since) continue;
            if (!best || parsed.updatedAt > best.updatedAt) best = parsed;
        } catch {
        }
    }
    return best;
}
