import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

jest.setTimeout(120000);

const repoRoot = resolve(__dirname, '../..');
const autoVersionScript = join(repoRoot, 'scripts', 'auto-version.mjs');

function git(root: string, args: string[]): string {
    const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
    if (result.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${result.stderr}`);
    return result.stdout.trim();
}

function runAuto(root: string, args: string[], env: Record<string, string> = {}) {
    return spawnSync(process.execPath, [autoVersionScript, ...args], {
        encoding: 'utf8',
        env: { ...process.env, TON_AI_AUTO_VERSION_ROOT: root, ...env },
    });
}

function writeJson(file: string, data: unknown) {
    writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
}

function replaceText(file: string, from: string, to: string) {
    const text = readFileSync(file, 'utf8');
    if (!text.includes(from)) throw new Error(`missing text in ${file}: ${from}`);
    writeFileSync(file, text.replace(from, to));
}

function appendLines(file: string, count: number, prefix = 'const internal') {
    let text = readFileSync(file, 'utf8');
    for (let i = 0; i < count; i += 1) text += `${prefix}${i} = ${i};\n`;
    writeFileSync(file, text);
}

function appendText(file: string, text: string) {
    writeFileSync(file, `${readFileSync(file, 'utf8')}${text}`);
}

function fixture() {
    const dir = mkdtempSync(join(tmpdir(), 'ton-ai-auto-version-'));
    mkdirSync(join(dir, 'packages', 'core', 'src'), { recursive: true });
    mkdirSync(join(dir, 'plugins', 'foo', 'src'), { recursive: true });
    mkdirSync(join(dir, 'plugins', 'plain'), { recursive: true });
    mkdirSync(join(dir, 'agents', 'demo'), { recursive: true });
    mkdirSync(join(dir, 'mcp', 'srv', 'src'), { recursive: true });
    mkdirSync(join(dir, 'configs'), { recursive: true });
    mkdirSync(join(dir, 'agents', 'other'), { recursive: true });
    writeJson(join(dir, 'versioning.config.json'), {
        workspaces: ['packages/*', 'plugins/*', 'agents/*', 'mcp/*'],
        thresholds: { minorLines: 50, majorLines: 500 },
        exclude: ['plugins/foo/generated.js'],
    });
    writeJson(join(dir, 'package.json'), { name: 'ton-ai-core', version: '0.2.0', private: true });
    writeJson(join(dir, 'packages', 'core', 'package.json'), {
        name: '@ton-ai/core',
        version: '0.2.0',
        scripts: { build: 'tsc', postbuild: 'node ../../scripts/auto-version.mjs' },
    });
    writeFileSync(
        join(dir, 'packages', 'core', 'src', 'index.ts'),
        'export function coreValue(): number {\n    return 1;\n}\nconst internal = 1;\n',
    );
    writeJson(join(dir, 'plugins', 'foo', 'package.json'), {
        name: '@ton-ai/foo',
        version: '0.1.0',
        main: 'dist/index.js',
        scripts: { build: 'tsc', postbuild: 'node ../../scripts/auto-version.mjs' },
    });
    writeFileSync(
        join(dir, 'plugins', 'foo', 'src', 'index.ts'),
        'export function calc(x: number): number {\n    return x + 1;\n}\n',
    );
    writeFileSync(join(dir, 'plugins', 'foo', 'generated.js'), 'export const generated = 1;\n');
    writeJson(join(dir, 'plugins', 'plain', 'package.json'), { name: '@ton-ai/plain', version: '0.1.0' });
    writeFileSync(join(dir, 'plugins', 'plain', 'notes.txt'), 'notes\n');
    writeJson(join(dir, 'agents', 'demo', 'package.json'), {
        name: '@ton-ai/demo-agent',
        version: '0.1.0',
        scripts: { prestart: 'node ../../scripts/auto-version.mjs', start: 'npx ts-node index.ts' },
    });
    writeFileSync(join(dir, 'agents', 'demo', 'index.ts'), 'const demo = 1;\n');
    writeJson(join(dir, 'mcp', 'srv', 'package.json'), {
        name: '@ton-ai/mcp-srv',
        version: '0.1.0',
        scripts: { build: 'tsc', postbuild: 'node ../../scripts/auto-version.mjs' },
    });
    writeFileSync(
        join(dir, 'mcp', 'srv', 'src', 'index.ts'),
        'export function serve(port: number): number {\n    return port;\n}\n',
    );
    writeJson(join(dir, 'configs', 'durevcode.json'), {
        name: 'ton-ai-durevcode',
        version: '0.1.0',
        scripts: {
            'copy-packages':
                'cp packages/core/ton-ai-core-0.2.0.tgz agents/demo/ && cp plugins/foo/ton-ai-foo-0.1.0.tgz agents/demo/ && cp mcp/srv/ton-ai-mcp-srv-0.1.0.tgz agents/demo/',
        },
    });
    writeJson(join(dir, 'configs', 'ton-ai-core.json'), { name: 'ton-ai-core', version: '0.2.0', scripts: {} });
    writeJson(join(dir, 'configs', 'demo.json'), { name: 'ton-ai-demo', version: '0.1.0', scripts: {} });
    writeJson(join(dir, 'package-lock.json'), {
        name: 'ton-ai-core',
        version: '0.2.0',
        lockfileVersion: 3,
        packages: {
            '': { name: 'ton-ai-core', version: '0.2.0' },
            'packages/core': { name: '@ton-ai/core', version: '0.2.0' },
            'plugins/foo': { name: '@ton-ai/foo', version: '0.1.0' },
            'plugins/plain': { name: '@ton-ai/plain', version: '0.1.0' },
            'agents/demo': { name: '@ton-ai/demo-agent', version: '0.1.0' },
            'mcp/srv': { name: '@ton-ai/mcp-srv', version: '0.1.0' },
            'node_modules/@ton-ai/core': { version: '0.2.0', resolved: 'file:packages/core/ton-ai-core-0.2.0.tgz' },
            'node_modules/@ton-ai/foo': { version: '0.1.0', resolved: 'file:plugins/foo/ton-ai-foo-0.1.0.tgz' },
            'node_modules/@ton-ai/mcp-srv': { version: '0.1.0', resolved: 'file:mcp/srv/ton-ai-mcp-srv-0.1.0.tgz' },
        },
    });
    writeJson(join(dir, 'agents', 'other', 'package-lock.json'), {
        name: 'other',
        version: '0.1.0',
        lockfileVersion: 3,
        packages: {
            '': { name: 'other', version: '0.1.0' },
            'node_modules/@ton-ai/core': {
                version: '0.2.0',
                resolved: 'file:../../packages/core/ton-ai-core-0.2.0.tgz',
            },
            'node_modules/@ton-ai/foo': {
                version: '0.1.0',
                resolved: 'file:../../plugins/foo/ton-ai-foo-0.1.0.tgz',
            },
        },
    });
    git(dir, ['init', '-q']);
    git(dir, ['add', '-A']);
    git(dir, ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-qm', 'init']);
    return dir;
}

function apiFixture(initialSource = 'export function calc(x: number): number {\n    return x;\n}\n', extraFiles: Record<string, string> = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'ton-ai-auto-api-'));
    mkdirSync(join(dir, 'plugins', 'foo', 'src'), { recursive: true });
    writeJson(join(dir, 'versioning.config.json'), {
        workspaces: ['plugins/*'],
        thresholds: { minorLines: 50, majorLines: 500 },
    });
    writeJson(join(dir, 'plugins', 'foo', 'package.json'), {
        name: '@ton-ai/foo',
        version: '0.1.0',
        main: 'dist/index.js',
    });
    writeFileSync(join(dir, 'plugins', 'foo', 'src', 'index.ts'), initialSource);
    for (const [relativePath, content] of Object.entries(extraFiles)) {
        const file = join(dir, relativePath);
        mkdirSync(join(file, '..'), { recursive: true });
        writeFileSync(file, content);
    }
    git(dir, ['init', '-q']);
    git(dir, ['add', '-A']);
    git(dir, ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-qm', 'init']);
    return dir;
}

function expectApiBump(dir: string, from: string, to: string, level: string, detail?: string) {
    const result = runAuto(dir, ['plugins/foo']);
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect(result.stdout).toContain(`@ton-ai/foo ${from} -> ${to} (${level},`);
    if (detail) expect(result.stdout).toContain(detail);
    expect(JSON.parse(readFileSync(join(dir, 'plugins', 'foo', 'package.json'), 'utf8')).version).toBe(to);
}

describe('global workspace auto-versioning', () => {
    test('classifies patch, minor and major by public API diff and updates locks/configs', () => {
        const dir = fixture();
        try {
            const fooPkg = join(dir, 'plugins', 'foo', 'package.json');
            const fooSrc = join(dir, 'plugins', 'foo', 'src', 'index.ts');
            replaceText(fooSrc, 'return x + 1;', 'return x + 2;');
            const patch = runAuto(dir, ['plugins/foo']);
            expect(patch.status).toBe(0);
            expect(patch.stdout).toContain('@ton-ai/foo 0.1.0 -> 0.1.1 (patch, internal');
            expect(JSON.parse(readFileSync(fooPkg, 'utf8')).version).toBe('0.1.1');
            expect(readFileSync(join(dir, 'configs', 'durevcode.json'), 'utf8')).toContain('ton-ai-foo-0.1.1.tgz');
            expect(readFileSync(join(dir, 'configs', 'durevcode.json'), 'utf8')).toContain('ton-ai-core-0.2.0.tgz');
            let rootLock = JSON.parse(readFileSync(join(dir, 'package-lock.json'), 'utf8'));
            expect(rootLock.packages['plugins/foo'].version).toBe('0.1.1');
            expect(rootLock.packages['node_modules/@ton-ai/foo'].version).toBe('0.1.1');
            expect(rootLock.packages['node_modules/@ton-ai/foo'].resolved).toContain('ton-ai-foo-0.1.1.tgz');
            const agentLock = JSON.parse(readFileSync(join(dir, 'agents', 'other', 'package-lock.json'), 'utf8'));
            expect(agentLock.packages['node_modules/@ton-ai/foo'].version).toBe('0.1.1');
            expect(agentLock.packages['node_modules/@ton-ai/foo'].resolved).toContain('ton-ai-foo-0.1.1.tgz');

            const repeat = runAuto(dir, ['plugins/foo']);
            expect(repeat.status).toBe(0);
            expect(repeat.stdout).toBe('');
            expect(JSON.parse(readFileSync(fooPkg, 'utf8')).version).toBe('0.1.1');

            appendText(fooSrc, '\nexport function extra(y: number): number {\n    return y;\n}\n');
            const minor = runAuto(dir, ['plugins/foo']);
            expect(minor.status).toBe(0);
            expect(minor.stdout).toContain('@ton-ai/foo 0.1.1 -> 0.2.0 (minor, api:');
            expect(minor.stdout).toContain('added export extra');
            expect(JSON.parse(readFileSync(fooPkg, 'utf8')).version).toBe('0.2.0');
            expect(readFileSync(join(dir, 'configs', 'durevcode.json'), 'utf8')).toContain('ton-ai-foo-0.2.0.tgz');
            rootLock = JSON.parse(readFileSync(join(dir, 'package-lock.json'), 'utf8'));
            expect(rootLock.packages['node_modules/@ton-ai/foo'].resolved).toContain('ton-ai-foo-0.2.0.tgz');

            replaceText(fooSrc, 'export function calc(x: number): number', 'export function calc(x: string): number');
            replaceText(fooSrc, 'return x + 2;', 'return x.length + 2;');
            const major = runAuto(dir, ['plugins/foo']);
            expect(major.status).toBe(0);
            expect(major.stdout).toContain('@ton-ai/foo 0.2.0 -> 1.0.0 (major, api:');
            expect(major.stdout).toContain('export calc: changed parameter type');
            expect(JSON.parse(readFileSync(fooPkg, 'utf8')).version).toBe('1.0.0');
            expect(readFileSync(join(dir, 'configs', 'durevcode.json'), 'utf8')).toContain('ton-ai-foo-1.0.0.tgz');
            rootLock = JSON.parse(readFileSync(join(dir, 'package-lock.json'), 'utf8'));
            expect(rootLock.packages['node_modules/@ton-ai/foo'].resolved).toContain('ton-ai-foo-1.0.0.tgz');

            replaceText(
                join(dir, 'plugins', 'foo', 'package.json'),
                '"main": "dist/index.js"',
                '"main": "dist/next.js"',
            );
            const entryChange = runAuto(dir, ['plugins/foo']);
            expect(entryChange.status).toBe(0);
            expect(entryChange.stdout).toContain('@ton-ai/foo 1.0.0 -> 2.0.0 (major, api:');
            expect(entryChange.stdout).toContain('package.json main changed');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('bumps core, agents and mcp workspaces with their metadata', () => {
        const dir = fixture();
        try {
            replaceText(join(dir, 'packages', 'core', 'src', 'index.ts'), 'const internal = 1;', 'const internal = 2;');
            const core = runAuto(dir, ['packages/core']);
            expect(core.status).toBe(0);
            expect(core.stdout).toContain('@ton-ai/core 0.2.0 -> 0.2.1 (patch, internal');
            expect(JSON.parse(readFileSync(join(dir, 'packages', 'core', 'package.json'), 'utf8')).version).toBe('0.2.1');
            expect(JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).version).toBe('0.2.1');
            expect(JSON.parse(readFileSync(join(dir, 'configs', 'ton-ai-core.json'), 'utf8')).version).toBe('0.2.1');
            expect(readFileSync(join(dir, 'configs', 'durevcode.json'), 'utf8')).toContain('ton-ai-core-0.2.1.tgz');
            const rootLock = JSON.parse(readFileSync(join(dir, 'package-lock.json'), 'utf8'));
            expect(rootLock.version).toBe('0.2.1');
            expect(rootLock.packages[''].version).toBe('0.2.1');
            expect(rootLock.packages['packages/core'].version).toBe('0.2.1');
            expect(rootLock.packages['node_modules/@ton-ai/core'].version).toBe('0.2.1');
            expect(rootLock.packages['node_modules/@ton-ai/core'].resolved).toContain('ton-ai-core-0.2.1.tgz');
            const agentLock = JSON.parse(readFileSync(join(dir, 'agents', 'other', 'package-lock.json'), 'utf8'));
            expect(agentLock.packages['node_modules/@ton-ai/core'].version).toBe('0.2.1');
            expect(agentLock.packages['node_modules/@ton-ai/core'].resolved).toContain('ton-ai-core-0.2.1.tgz');

            replaceText(join(dir, 'agents', 'demo', 'index.ts'), 'const demo = 1;', 'const demo = 2;');
            const agent = runAuto(dir, ['agents/demo']);
            expect(agent.status).toBe(0);
            expect(agent.stdout).toContain('@ton-ai/demo-agent 0.1.0 -> 0.1.1 (patch, internal');
            expect(JSON.parse(readFileSync(join(dir, 'agents', 'demo', 'package.json'), 'utf8')).version).toBe('0.1.1');
            expect(JSON.parse(readFileSync(join(dir, 'configs', 'demo.json'), 'utf8')).version).toBe('0.1.1');
            const updatedRootLock = JSON.parse(readFileSync(join(dir, 'package-lock.json'), 'utf8'));
            expect(updatedRootLock.packages['agents/demo'].version).toBe('0.1.1');

            appendText(
                join(dir, 'mcp', 'srv', 'src', 'index.ts'),
                '\nexport function status(): string {\n    return "ok";\n}\n',
            );
            const mcp = runAuto(dir, ['mcp/srv']);
            expect(mcp.status).toBe(0);
            expect(mcp.stdout).toContain('@ton-ai/mcp-srv 0.1.0 -> 0.2.0 (minor, api:');
            expect(mcp.stdout).toContain('added export status');
            expect(JSON.parse(readFileSync(join(dir, 'mcp', 'srv', 'package.json'), 'utf8')).version).toBe('0.2.0');
            expect(readFileSync(join(dir, 'configs', 'durevcode.json'), 'utf8')).toContain('ton-ai-mcp-srv-0.2.0.tgz');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('supports explicit bumps, dry-run, cwd detection, excluded files, volume fallback and baseline sync', () => {
        const dir = fixture();
        try {
            const fooPkg = join(dir, 'plugins', 'foo', 'package.json');
            const fooSrc = join(dir, 'plugins', 'foo', 'src', 'index.ts');
            const plainNotes = join(dir, 'plugins', 'plain', 'notes.txt');
            appendLines(join(dir, 'plugins', 'foo', 'generated.js'), 500, 'export const g');
            const excludedOnly = runAuto(dir, ['plugins/foo', '--dry-run']);
            expect(excludedOnly.status).toBe(0);
            expect(excludedOnly.stdout).toBe('');

            replaceText(fooSrc, 'return x + 1;', 'return x + 2;');
            const majorDry = runAuto(dir, ['plugins/foo', '--dry-run', '--major']);
            expect(majorDry.status).toBe(0);
            expect(majorDry.stdout).toContain('@ton-ai/foo 0.1.0 -> 1.0.0 (major, explicit');
            expect(majorDry.stdout).toContain('would bump');
            expect(JSON.parse(readFileSync(fooPkg, 'utf8')).version).toBe('0.1.0');
            expect(existsSync(join(dir, '.git', 'ton-ai-version-baseline.json'))).toBe(false);

            const explicit = runAuto(dir, ['plugins/foo'], { TON_AI_VERSION_BUMP: 'minor' });
            expect(explicit.status).toBe(0);
            expect(explicit.stdout).toContain('@ton-ai/foo 0.1.0 -> 0.2.0 (minor, explicit');
            expect(JSON.parse(readFileSync(fooPkg, 'utf8')).version).toBe('0.2.0');

            replaceText(fooSrc, 'return x + 2;', 'return x + 3;');
            const detected = spawnSync(process.execPath, [autoVersionScript], {
                cwd: join(dir, 'plugins', 'foo'),
                encoding: 'utf8',
                env: { ...process.env, TON_AI_AUTO_VERSION_ROOT: dir },
            });
            expect(detected.status).toBe(0);
            expect(detected.stdout).toContain('@ton-ai/foo 0.2.0 -> 0.2.1 (patch, internal');
            expect(JSON.parse(readFileSync(fooPkg, 'utf8')).version).toBe('0.2.1');

            appendLines(plainNotes, 10, 'note');
            const plainPatch = runAuto(dir, ['plugins/plain']);
            expect(plainPatch.status).toBe(0);
            expect(plainPatch.stdout).toContain('@ton-ai/plain 0.1.0 -> 0.1.1 (patch, volume-fallback');
            expect(JSON.parse(readFileSync(join(dir, 'plugins', 'plain', 'package.json'), 'utf8')).version).toBe('0.1.1');
            appendLines(plainNotes, 60, 'note');
            const plainMinor = runAuto(dir, ['plugins/plain']);
            expect(plainMinor.status).toBe(0);
            expect(plainMinor.stdout).toContain('@ton-ai/plain 0.1.1 -> 0.2.0 (minor, volume-fallback');
            appendLines(plainNotes, 5, 'note');
            const envThreshold = runAuto(dir, ['plugins/plain', '--dry-run'], { TON_AI_VERSION_MINOR_LINES: '5' });
            expect(envThreshold.status).toBe(0);
            expect(envThreshold.stdout).toContain('@ton-ai/plain 0.2.0 -> 0.3.0 (minor, volume-fallback');

            const pkg = JSON.parse(readFileSync(fooPkg, 'utf8'));
            pkg.version = '2.5.0';
            writeFileSync(fooPkg, `${JSON.stringify(pkg, null, 2)}\n`);
            replaceText(fooSrc, 'return x + 3;', 'return x + 4;');
            const manual = runAuto(dir, ['plugins/foo']);
            expect(manual.status).toBe(0);
            expect(manual.stdout).toContain('baseline reset');
            expect(JSON.parse(readFileSync(fooPkg, 'utf8')).version).toBe('2.5.0');

            rmSync(join(dir, '.git', 'ton-ai-version-baseline.json'));
            const sync = runAuto(dir, ['--sync-baselines']);
            expect(sync.status).toBe(0);
            expect(sync.stdout).toContain('baselines synced for 5 packages');
            expect(existsSync(join(dir, '.git', 'ton-ai-version-baseline.json'))).toBe(true);
            const noChange = runAuto(dir, ['plugins/foo']);
            expect(noChange.status).toBe(0);
            expect(noChange.stdout).toBe('');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('skips versioning outside a git repository', () => {
        const dir = mkdtempSync(join(tmpdir(), 'ton-ai-auto-version-nogit-'));
        try {
            mkdirSync(join(dir, 'plugins', 'foo', 'src'), { recursive: true });
            writeJson(join(dir, 'versioning.config.json'), {
                workspaces: ['plugins/*'],
                thresholds: { minorLines: 50, majorLines: 500 },
            });
            writeJson(join(dir, 'plugins', 'foo', 'package.json'), { name: '@ton-ai/foo', version: '0.1.0' });
            writeFileSync(join(dir, 'plugins', 'foo', 'src', 'index.ts'), 'export const x = 1;\n');
            const result = runAuto(dir, ['plugins/foo']);
            expect(result.status).toBe(0);
            expect(result.stdout).toBe('');
            expect(JSON.parse(readFileSync(join(dir, 'plugins', 'foo', 'package.json'), 'utf8')).version).toBe('0.1.0');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('detects extended TypeScript API variants automatically', () => {
        const dir = apiFixture();
        try {
            const src = join(dir, 'plugins', 'foo', 'src', 'index.ts');
            replaceText(src, 'export function calc(x: number): number', 'export function calc(x: number, y?: number): number');
            expectApiBump(dir, '0.1.0', '0.2.0', 'minor', 'added optional parameter');
            replaceText(src, 'y?: number', 'y: number');
            expectApiBump(dir, '0.2.0', '1.0.0', 'major', 'parameter became required');

            appendText(src, '\nexport interface Options {\n    a: string;\n}\n');
            expectApiBump(dir, '1.0.0', '1.1.0', 'minor', 'added export Options');
            replaceText(src, 'a: string;\n}', 'a: string;\n    b?: number;\n}');
            expectApiBump(dir, '1.1.0', '1.2.0', 'minor', 'added optional property');
            replaceText(src, 'b?: number;', 'b: number;');
            expectApiBump(dir, '1.2.0', '2.0.0', 'major', 'changed property optionality');
            replaceText(src, 'b: number;', 'b: number;\n    c: boolean;');
            expectApiBump(dir, '2.0.0', '3.0.0', 'major', 'added required property');

            appendText(src, '\nexport class Box {\n    value(): number {\n        return 1;\n    }\n}\n');
            expectApiBump(dir, '3.0.0', '3.1.0', 'minor', 'added export Box');
            replaceText(src, 'return 1;', 'return 2;');
            expectApiBump(dir, '3.1.0', '3.1.1', 'patch', 'internal');
            replaceText(src, 'return 2;\n    }\n}', 'return 2;\n    }\n    get(flag?: boolean): number {\n        return 3;\n    }\n}');
            expectApiBump(dir, '3.1.1', '3.2.0', 'minor', 'added member');
            replaceText(src, 'value(): number', 'value(x: number): number');
            expectApiBump(dir, '3.2.0', '4.0.0', 'major', 'added required parameter');

            appendText(src, "\nexport enum Color {\n    Red = 'red',\n    Blue = 'blue',\n}\n");
            expectApiBump(dir, '4.0.0', '4.1.0', 'minor', 'added export Color');
            replaceText(src, "Blue = 'blue',", "Blue = 'blue',\n    Green = 'green',");
            expectApiBump(dir, '4.1.0', '4.2.0', 'minor', 'added enum member Green');
            replaceText(src, "    Red = 'red',\n", '');
            expectApiBump(dir, '4.2.0', '5.0.0', 'major', 'removed enum member Red');

            appendText(src, "\nexport type Mode = 'a' | 'b';\n");
            expectApiBump(dir, '5.0.0', '5.1.0', 'minor', 'added export Mode');
            replaceText(src, "'a' | 'b'", "'a' | 'b' | 'c'");
            expectApiBump(dir, '5.1.0', '5.2.0', 'minor', 'added union member');
            replaceText(src, "'a' | 'b' | 'c'", "'b' | 'c'");
            expectApiBump(dir, '5.2.0', '6.0.0', 'major', 'removed union member');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('detects arrow functions, literals, object shapes, overloads, re-exports and package exports', () => {
        const dir = apiFixture();
        try {
            const src = join(dir, 'plugins', 'foo', 'src', 'index.ts');
            const pkgFile = join(dir, 'plugins', 'foo', 'package.json');
            appendText(src, '\nexport const fn = (x: number): number => x;\n');
            expectApiBump(dir, '0.1.0', '0.2.0', 'minor', 'added export fn');
            replaceText(src, 'export const fn = (x: number): number => x;', 'export const fn = (x: string): number => x.length;');
            expectApiBump(dir, '0.2.0', '1.0.0', 'major', 'changed parameter type');

            appendText(src, '\nexport const V = 1;\n');
            expectApiBump(dir, '1.0.0', '1.1.0', 'minor', 'added export V');
            replaceText(src, 'export const V = 1;', "export const V = '1';");
            expectApiBump(dir, '1.1.0', '2.0.0', 'major', 'changed literal type');

            appendText(src, "\nexport const config = {\n    retries: 1,\n    label: 'x',\n};\n");
            expectApiBump(dir, '2.0.0', '2.1.0', 'minor', 'added export config');
            replaceText(src, 'retries: 1,', 'retries: 1,\n    timeout: 5,');
            expectApiBump(dir, '2.1.0', '2.2.0', 'minor', 'added property timeout');
            replaceText(src, 'retries: 1,', "retries: '1',");
            expectApiBump(dir, '2.2.0', '3.0.0', 'major', 'changed literal type');

            appendText(src, '\nexport function parse(x: number): number;\nexport function parse(x: string): string;\nexport function parse(x: any): any {\n    return x;\n}\n');
            expectApiBump(dir, '3.0.0', '3.1.0', 'minor', 'added export parse');
            replaceText(
                src,
                'export function parse(x: number): number;',
                'export function parse(x: boolean): boolean;\nexport function parse(x: number): number;',
            );
            expectApiBump(dir, '3.1.0', '3.2.0', 'minor', 'added function overload');
            replaceText(
                src,
                'export function parse(x: boolean): boolean;\nexport function parse(x: number): number;',
                'export function parse(x: number): number;',
            );
            expectApiBump(dir, '3.2.0', '4.0.0', 'major', 'overload');

            appendText(src, '\nfunction helper(x: number): number {\n    return x;\n}\nexport { helper };\n');
            expectApiBump(dir, '4.0.0', '4.1.0', 'minor', 'added export helper');
            replaceText(src, 'function helper(x: number): number', 'function helper(x: string): number');
            expectApiBump(dir, '4.1.0', '5.0.0', 'major', 'changed parameter type');

            const pkg = JSON.parse(readFileSync(pkgFile, 'utf8'));
            pkg.exports = { '.': './dist/index.js' };
            writeJson(pkgFile, pkg);
            expectApiBump(dir, '5.0.0', '5.1.0', 'minor', 'package.json exports added');
            const updatedPkg = JSON.parse(readFileSync(pkgFile, 'utf8'));
            updatedPkg.exports = { '.': './dist/other.js' };
            writeJson(pkgFile, updatedPkg);
            expectApiBump(dir, '5.1.0', '6.0.0', 'major', 'package.json exports');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('detects Rust public API changes and ignores body-only edits', () => {
        const dir = apiFixture('export function calc(x: number): number {\n    return x;\n}\n', {
            'plugins/foo/src/lib.rs': 'pub fn init(x: u32) -> u32 {\n    x\n}\n',
        });
        try {
            const rustFile = join(dir, 'plugins', 'foo', 'src', 'lib.rs');
            replaceText(rustFile, '    x\n', '    x + 1\n');
            expectApiBump(dir, '0.1.0', '0.1.1', 'patch', 'internal');
            replaceText(rustFile, 'pub fn init(x: u32) -> u32', 'pub fn init(x: u32) -> u64');
            expectApiBump(dir, '0.1.1', '1.0.0', 'major', 'changed raw API signature');
            appendText(rustFile, '\npub fn extra() -> u32 {\n    1\n}\n');
            expectApiBump(dir, '1.0.0', '1.1.0', 'minor', 'added export extra');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('global config and workspace hooks cover the whole ton-ai-core repository', () => {
        const config = JSON.parse(readFileSync(join(repoRoot, 'versioning.config.json'), 'utf8'));
        expect(config.workspaces).toEqual(['packages/*', 'plugins/*', 'agents/*', 'mcp/*']);
        expect(config.thresholds).toEqual({ minorLines: 50, majorLines: 500 });
        expect(config.exclude).toEqual([
            'agents/tgs-gallary/app/version.js',
            'agents/tgs-gallary/app/wasm-identity.js',
        ]);
        const readme = readFileSync(join(repoRoot, 'README.md'), 'utf8');
        expect(readme).toContain('versioning.config.json');
        expect(readme).toContain('MAJOR');
        expect(readme).toContain('MINOR');
        expect(readme).toContain('PATCH');
        expect(readme).toContain('TON_AI_VERSION_BUMP');
        expect(readme).toContain('--major');
        expect(readme).not.toContain('DUREVCODE_VERSION_');
        let seen = 0;
        for (const group of ['packages', 'plugins', 'agents', 'mcp']) {
            const base = join(repoRoot, group);
            if (!existsSync(base)) continue;
            for (const entry of readdirSync(base, { withFileTypes: true })) {
                if (!entry.isDirectory()) continue;
                const pkgPath = join(base, entry.name, 'package.json');
                if (!existsSync(pkgPath)) continue;
                seen += 1;
                const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
                const scripts = pkg.scripts || {};
                if (scripts.build) expect(scripts.postbuild).toBe('node ../../scripts/auto-version.mjs');
                if (scripts.start) expect(scripts.prestart).toBe('node ../../scripts/auto-version.mjs');
                if (scripts.predeploy) expect(scripts.predeploy).toContain('node ../../scripts/auto-version.mjs');
            }
        }
        expect(seen).toBeGreaterThanOrEqual(55);
    });
});
