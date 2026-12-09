import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const moduleUrl = pathToFileURL(join(__dirname, '..', 'scripts', 'bench-progress.mjs')).href;

function runNode(code: string): string {
    return execFileSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8' }).trim();
}

describe('tgs-gallary bench progress file', () => {
    test('uses the session id and honours the explicit path', () => {
        const out = runNode(`
            import { defaultBenchProgressFile } from ${JSON.stringify(moduleUrl)};
            console.log(JSON.stringify([
                defaultBenchProgressFile({ OPENCODE_SESSION_ID: 'ses_a/b' }),
                defaultBenchProgressFile({}),
                defaultBenchProgressFile({ TGS_BENCH_PROGRESS_FILE: '/tmp/bench-progress.json' })
            ]));
        `);
        const paths = JSON.parse(out) as string[];
        expect(paths[0]).toContain('tgs-bench-progress-ses_a_b.json');
        expect(paths[1]).toContain('tgs-bench-progress.json');
        expect(paths[2]).toBe('/tmp/bench-progress.json');
    });

    test('writes the payload atomically', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'tgs-bench-progress-'));
        try {
            const path = join(dir, 'progress.json');
            const out = runNode(`
                import { writeBenchProgress } from ${JSON.stringify(moduleUrl)};
                const ok = await writeBenchProgress(${JSON.stringify(path)}, {
                    runId: 'run-1',
                    state: 'running',
                    backend: 'tgs',
                    done: 4,
                    total: 10
                });
                console.log(JSON.stringify({ ok }));
            `);
            expect(JSON.parse(out)).toEqual({ ok: true });
            const body = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>;
            expect(body).toMatchObject({ v: 1, runId: 'run-1', state: 'running', backend: 'tgs', done: 4, total: 10 });
            expect(typeof body.updatedAt).toBe('number');
            expect((await readdir(dir)).filter((file) => file.endsWith('.tmp'))).toEqual([]);
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });

    test('wires the progress file into the bench CLI', () => {
        const source = readFileSync(join(__dirname, '..', 'scripts', 'bench.mjs'), 'utf8');
        expect(source).toContain('--progress-file');
        expect(source).toContain("action === 'progress'");
        expect(source).toContain("action === 'finish'");
        expect(source).toContain('await writeProgress({');
        expect(source).toContain('registry || opts.progressFile');
    });

    test('throttles running writes and always writes completion', () => {
        const out = runNode(`
            import { progressWriteKey, shouldWriteProgress } from ${JSON.stringify(moduleUrl)};
            const first = { state: 'running', backend: 'tgs', done: 0, total: 10 };
            const key = progressWriteKey(first);
            console.log(JSON.stringify([
                shouldWriteProgress('', 0, first, 1000),
                shouldWriteProgress(key, 1000, first, 1500),
                shouldWriteProgress(key, 1000, { ...first, done: 2 }, 1500),
                shouldWriteProgress(key, 1000, { ...first, done: 2 }, 2100),
                shouldWriteProgress(key, 1000, { ...first, done: 10 }, 1500)
            ]));
        `);
        expect(JSON.parse(out)).toEqual([true, false, false, true, true]);
    });
});
