import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const repoRoot = resolve(__dirname, '../../..');
const script = join(repoRoot, 'agents', 'durevcode', 'scripts', 'pull-docker-edits.sh');
const baselineLib = join(repoRoot, 'agents', 'durevcode', 'scripts', 'deploy', 'edit-baseline-lib.sh');

function write(file: string, content: string): void {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
}

function git(cwd: string, args: string[]): string {
    const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
    expect(result.status).toBe(0);
    return result.stdout.trim();
}

function initRepo(root: string): void {
    git(root, ['init', '-q']);
    git(root, ['config', 'user.email', 'test@example.com']);
    git(root, ['config', 'user.name', 'Test User']);
}

function copySource(source: string, target: string): void {
    mkdirSync(target, { recursive: true });
    const result = spawnSync('rsync', ['-a', '--exclude', '.git/', `${source}/`, `${target}/`], { encoding: 'utf8' });
    expect(result.status).toBe(0);
}

function snapshot(state: string): void {
    const result = spawnSync('bash', ['-c', 'source "$1"; edit_snapshot_state "$2"', 'bash', baselineLib, state], { encoding: 'utf8' });
    expect(result.status).toBe(0);
}

describe('pull-docker-edits.sh', () => {
    test('dry-runs and applies safe changes while ignoring generated and secret files', () => {
        const dir = mkdtempSync(join(tmpdir(), 'pull-docker-edits-'));
        try {
            const repo = join(dir, 'repo');
            mkdirSync(repo);
            write(join(repo, 'README.md'), 'base\n');
            write(join(repo, 'src', 'a.ts'), 'old\n');
            write(join(repo, 'old', 'deleted.ts'), 'delete me\n');
            initRepo(repo);
            git(repo, ['add', '-A']);
            git(repo, ['commit', '-qm', 'baseline']);

            const state = join(dir, 'state');
            const stateSource = join(state, 'durevcode');
            copySource(repo, stateSource);
            write(join(stateSource, 'node_modules', 'x.js'), 'excluded old\n');
            write(join(stateSource, 'dist', 'built.js'), 'built old\n');
            write(join(stateSource, 'plugins', 'tgs', 'src', 'target', 'debug', 'built.bin'), 'target old\n');
            write(join(stateSource, 'agents', 'tgs-gallary', 'app', 'fixtures', 'shard.bin'), 'fixture old\n');
            write(join(stateSource, '.env'), 'SECRET=old\n');
            write(join(stateSource, '.opencode', 'rag-memory.md'), 'rag old\n');
            write(join(stateSource, '.opencode', 'plugins', 'durevengine-tools.js'), 'plugin old\n');
            snapshot(state);

            write(join(stateSource, 'src', 'a.ts'), 'new\n');
            write(join(stateSource, 'new', 'added.ts'), 'added\n');
            rmSync(join(stateSource, 'old', 'deleted.ts'));
            write(join(stateSource, 'node_modules', 'x.js'), 'excluded new\n');
            write(join(stateSource, 'dist', 'extra.js'), 'built extra\n');
            write(join(stateSource, 'plugins', 'tgs', 'src', 'target', 'debug', 'built.bin'), 'target new\n');
            write(join(stateSource, 'agents', 'tgs-gallary', 'app', 'fixtures', 'shard.bin'), 'fixture new\n');
            write(join(stateSource, '.env'), 'SECRET=new\n');
            write(join(stateSource, '.opencode', 'rag-memory.md'), 'rag new\n');

            const dryRun = spawnSync('bash', [script, '--state-dir', state, '--repo', repo], { encoding: 'utf8' });
            expect(dryRun.status).toBe(0);
            expect(dryRun.stdout).toContain('M src/a.ts');
            expect(dryRun.stdout).toContain('A new/added.ts');
            expect(dryRun.stdout).toContain('D old/deleted.ts');
            expect(dryRun.stdout).toContain('+new');
            expect(dryRun.stdout).toContain('-old');
            expect(dryRun.stdout).toContain('Dry run: 3 change(s)');
            expect(dryRun.stdout).not.toContain('node_modules');
            expect(dryRun.stdout).not.toContain('dist/');
            expect(dryRun.stdout).not.toContain('target');
            expect(dryRun.stdout).not.toContain('fixtures');
            expect(dryRun.stdout).not.toContain('.env');
            expect(dryRun.stdout).not.toContain('rag-memory');
            expect(readFileSync(join(repo, 'src', 'a.ts'), 'utf8')).toBe('old\n');

            const check = spawnSync('bash', [script, '--state-dir', state, '--repo', repo, '--check'], { encoding: 'utf8' });
            expect(check.status).toBe(10);
            expect(check.stdout).toBe('');

            const apply = spawnSync('bash', [script, '--state-dir', state, '--repo', repo, '--apply'], { encoding: 'utf8' });
            expect(apply.status).toBe(0);
            expect(apply.stdout).toContain('Applied 3 change(s)');
            const checkClean = spawnSync('bash', [script, '--state-dir', state, '--repo', repo, '--check'], { encoding: 'utf8' });
            expect(checkClean.status).toBe(0);
            expect(checkClean.stdout).toBe('');
            expect(readFileSync(join(repo, 'src', 'a.ts'), 'utf8')).toBe('new\n');
            expect(readFileSync(join(repo, 'new', 'added.ts'), 'utf8')).toBe('added\n');
            expect(existsSync(join(repo, 'old', 'deleted.ts'))).toBe(false);
            expect(existsSync(join(repo, 'node_modules'))).toBe(false);
            expect(existsSync(join(repo, 'dist'))).toBe(false);
            expect(existsSync(join(repo, 'plugins', 'tgs', 'src', 'target'))).toBe(false);
            expect(existsSync(join(repo, 'agents', 'tgs-gallary', 'app', 'fixtures'))).toBe(false);
            expect(existsSync(join(repo, '.env'))).toBe(false);
            expect(existsSync(join(repo, '.opencode', 'rag-memory.md'))).toBe(false);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('reports conflicts without overwriting host edits', () => {
        const dir = mkdtempSync(join(tmpdir(), 'pull-docker-edits-conflict-'));
        try {
            const repo = join(dir, 'repo');
            mkdirSync(repo);
            write(join(repo, 'shared.ts'), 'base\n');
            initRepo(repo);
            git(repo, ['add', '-A']);
            git(repo, ['commit', '-qm', 'baseline']);

            const state = join(dir, 'state');
            const stateSource = join(state, 'durevcode');
            copySource(repo, stateSource);
            snapshot(state);

            write(join(repo, 'shared.ts'), 'host edit\n');
            write(join(stateSource, 'shared.ts'), 'container edit\n');
            write(join(stateSource, 'safe.ts'), 'safe\n');

            const result = spawnSync('bash', [script, '--state-dir', state, '--repo', repo, '--apply'], { encoding: 'utf8' });
            expect(result.status).toBe(1);
            expect(result.stderr).toContain('conflict: file changed in both deployment and repository: shared.ts');
            expect(result.stderr).toContain('Found 1 conflict');
            expect(result.stdout).toContain('Applied 1 change(s)');
            expect(readFileSync(join(repo, 'shared.ts'), 'utf8')).toBe('host edit\n');
            expect(readFileSync(join(repo, 'safe.ts'), 'utf8')).toBe('safe\n');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('commits only applied changes on a new branch', () => {
        const dir = mkdtempSync(join(tmpdir(), 'pull-docker-edits-commit-'));
        try {
            const repo = join(dir, 'repo');
            mkdirSync(repo);
            write(join(repo, 'README.md'), 'base\n');
            initRepo(repo);
            git(repo, ['add', '-A']);
            git(repo, ['commit', '-qm', 'baseline']);
            write(join(repo, 'untracked.txt'), 'leave me\n');

            const state = join(dir, 'state');
            const stateSource = join(state, 'durevcode');
            copySource(repo, stateSource);
            snapshot(state);

            write(join(stateSource, 'src', 'feature.ts'), 'export const feature = true;\n');
            write(join(stateSource, 'README.md'), 'changed\n');

            const result = spawnSync('bash', [
                script,
                '--state-dir', state,
                '--repo', repo,
                '--apply',
                '--commit',
                '--branch', 'docker-test',
                '--message', 'Test docker edits',
            ], { encoding: 'utf8' });
            expect(result.status).toBe(0);
            expect(result.stdout).toContain('Committed');
            expect(result.stdout).toContain('on branch docker-test');
            expect(git(repo, ['branch', '--show-current'])).toBe('docker-test');
            expect(git(repo, ['log', '-1', '--format=%s'])).toBe('Test docker edits');
            expect(git(repo, ['show', '--name-only', '--format=', 'HEAD']).split('\n').sort()).toEqual(['README.md', 'src/feature.ts']);
            expect(git(repo, ['status', '--porcelain'])).toBe('?? untracked.txt');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('pulls workspace copy edits when --source workspace is selected', () => {
        const dir = mkdtempSync(join(tmpdir(), 'pull-docker-edits-workspace-'));
        try {
            const repo = join(dir, 'repo');
            mkdirSync(repo);
            write(join(repo, 'app.ts'), 'old\n');
            initRepo(repo);
            git(repo, ['add', '-A']);
            git(repo, ['commit', '-qm', 'baseline']);

            const state = join(dir, 'state');
            const stateWorkspace = join(state, 'workspace');
            copySource(repo, stateWorkspace);
            snapshot(state);
            write(join(stateWorkspace, 'app.ts'), 'new\n');

            const result = spawnSync('bash', [script, '--state-dir', state, '--repo', repo, '--source', 'workspace', '--apply'], { encoding: 'utf8' });
            expect(result.status).toBe(0);
            expect(result.stdout).toContain('M app.ts');
            expect(readFileSync(join(repo, 'app.ts'), 'utf8')).toBe('new\n');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('reports live mode without requiring a snapshot baseline', () => {
        const dir = mkdtempSync(join(tmpdir(), 'pull-docker-edits-live-'));
        try {
            const repo = join(dir, 'repo');
            mkdirSync(repo);
            const state = join(dir, 'state');
            mkdirSync(state, { recursive: true });
            writeFileSync(join(state, 'mode'), 'live\n');
            const result = spawnSync('bash', [script, '--state-dir', state, '--repo', repo], { encoding: 'utf8' });
            expect(result.status).toBe(0);
            expect(result.stdout).toContain('is in live mode');
            const check = spawnSync('bash', [script, '--state-dir', state, '--repo', repo, '--check'], { encoding: 'utf8' });
            expect(check.status).toBe(0);
            expect(check.stdout).toBe('');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('fails clearly when the deployment baseline is missing', () => {
        const dir = mkdtempSync(join(tmpdir(), 'pull-docker-edits-nobase-'));
        try {
            const repo = join(dir, 'repo');
            mkdirSync(repo);
            write(join(repo, 'README.md'), 'base\n');
            const state = join(dir, 'state');
            mkdirSync(join(state, 'durevcode'), { recursive: true });
            write(join(state, 'durevcode', 'README.md'), 'base\n');
            const result = spawnSync('bash', [script, '--state-dir', state, '--repo', repo], { encoding: 'utf8' });
            expect(result.status).not.toBe(0);
            expect(result.stderr).toContain('edit baseline is missing');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});
