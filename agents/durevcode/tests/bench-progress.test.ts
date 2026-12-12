import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    benchProgressKey,
    benchProgressPaths,
    formatBenchProgress,
    parseBenchProgress,
    readBenchProgress,
    sharedBenchProgressPath,
} from '../bench-progress';

describe('durevcode bench progress', () => {
    test('builds the session path and honours the explicit env path', () => {
        const paths = benchProgressPaths('ses_a/b', { TGS_BENCH_PROGRESS_FILE: '/tmp/explicit.json' } as NodeJS.ProcessEnv);
        expect(paths[0]).toBe('/tmp/explicit.json');
        expect(paths.some((path) => path.endsWith('tgs-bench-progress-ses_a_b.json'))).toBe(true);
        expect(paths.some((path) => path.endsWith('tgs-bench-progress.json'))).toBe(true);
        expect(paths[1]).toContain('tgs-bench-progress-ses_a_b.json');
        expect(paths[2]).toBe(sharedBenchProgressPath());
        expect(new Set(paths).size).toBe(paths.length);
        expect(benchProgressPaths('', {} as NodeJS.ProcessEnv).some((path) => path.endsWith('tgs-bench-progress.json'))).toBe(true);
    });

    test('parses only numeric progress fields', () => {
        expect(parseBenchProgress({
            state: 'running',
            backend: 'tgs',
            done: 4,
            total: 10,
            etaMs: 2000,
            elapsedMs: 8000,
            updatedAt: 100,
        })).toEqual({
            state: 'running',
            backend: 'tgs',
            done: 4,
            total: 10,
            etaMs: 2000,
            elapsedMs: 8000,
            updatedAt: 100,
            error: '',
        });
        expect(parseBenchProgress({ state: 'running', done: '4', total: null })).toMatchObject({ done: 0, total: 0 });
        expect(parseBenchProgress({})).toBeNull();
        expect(parseBenchProgress(null)).toBeNull();
    });

    test('formats a running bar with backend and ETA', () => {
        const text = formatBenchProgress(parseBenchProgress({
            state: 'running',
            backend: 'tgs',
            done: 4,
            total: 10,
            etaMs: 9000,
            elapsedMs: 3000,
            updatedAt: 1,
        })!);
        expect(text).toContain('████░░░░░░ 4/10 (40%)');
        expect(text).toContain('tgs');
        expect(text).toContain('ETA 10s');
    });

    test('changes the key on state, backend, progress or error changes', () => {
        const base = parseBenchProgress({ state: 'running', backend: 'tgs', done: 4, total: 10, etaMs: 9000, updatedAt: 1 })!;
        const same = parseBenchProgress({ state: 'running', backend: 'tgs', done: 4, total: 10, etaMs: 60000, updatedAt: 2 })!;
        const percent = parseBenchProgress({ state: 'running', backend: 'tgs', done: 5, total: 10, updatedAt: 3 })!;
        const backend = parseBenchProgress({ state: 'running', backend: 'tlottie', done: 4, total: 10, updatedAt: 4 })!;
        const fineGrain = parseBenchProgress({ state: 'running', backend: 'tgs', done: 50, total: 1000, updatedAt: 5 })!;
        const fineGrainNext = parseBenchProgress({ state: 'running', backend: 'tgs', done: 51, total: 1000, updatedAt: 6 })!;
        expect(benchProgressKey(same)).toBe(benchProgressKey(base));
        expect(benchProgressKey(percent)).not.toBe(benchProgressKey(base));
        expect(benchProgressKey(backend)).not.toBe(benchProgressKey(base));
        expect(benchProgressKey(fineGrainNext)).not.toBe(benchProgressKey(fineGrain));
    });

    test('formats terminal states and errors', () => {
        const done = formatBenchProgress(parseBenchProgress({
            state: 'done',
            done: 10,
            total: 10,
            elapsedMs: 61000,
            updatedAt: 1,
        })!);
        expect(done).toContain('██████████ 10/10 (100%)');
        expect(done).toContain('done');
        expect(done).toContain('1m 1s');
        const error = formatBenchProgress(parseBenchProgress({
            state: 'error',
            done: 3,
            total: 10,
            error: 'chrome crashed',
            updatedAt: 1,
        })!);
        expect(error).toContain('error');
        expect(error).toContain('chrome crashed');
    });

    test('reads the newest fresh progress file', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'durev-bench-progress-'));
        try {
            const older = join(dir, 'older.json');
            const newer = join(dir, 'newer.json');
            await writeFile(older, JSON.stringify({ state: 'running', done: 1, total: 10, updatedAt: 100 }));
            await writeFile(newer, JSON.stringify({ state: 'running', done: 7, total: 10, updatedAt: 200 }));
            expect(await readBenchProgress([older, newer], 150)).toMatchObject({ done: 7 });
            expect(await readBenchProgress([older], 150)).toBeNull();
            expect(await readBenchProgress([join(dir, 'missing.json')], 0)).toBeNull();
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });
});
