import { EventEmitter } from 'events';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
    editFile,
    extractDesktopAppIntent,
    fetchWeb,
    findDesktopApps,
    globFiles,
    globToRegExp,
    grepFiles,
    grepFilesAsync,
    isSecretFile,
    launchDesktopApp,
    listDirectory,
    normalizeDesktopApp,
    readBoundedResponse,
    resolveDesktopApp,
    resolveToolPath,
    safeJoin,
    stripHtml,
    webSearch,
} from '../src/tools';
import { AGENT_TOOLS, toolRuleFor } from '../src/skills';

describe('durevcode tool registry', () => {
    test('exposes an OpenCode-like practical tool set', () => {
        const names = AGENT_TOOLS.map((t) => t.name);
        expect(names).toEqual(expect.arrayContaining([
            'read', 'write', 'edit', 'list', 'glob', 'grep', 'bash', 'launch_app', 'webfetch', 'websearch', 'question', 'task',
        ]));
        for (const tool of AGENT_TOOLS) {
            expect(tool.description.length).toBeGreaterThan(20);
            expect((tool.parameters as { additionalProperties?: boolean }).additionalProperties).toBe(false);
        }
    });

    test('maps each external tool to a permission action', () => {
        expect(toolRuleFor('read')?.action).toBe('read');
        expect(toolRuleFor('grep')?.action).toBe('read');
        expect(toolRuleFor('edit')?.action).toBe('write');
        expect(toolRuleFor('bash')?.action).toBe('bash');
        expect(toolRuleFor('launch_app')?.action).toBe('app');
        expect(toolRuleFor('webfetch')?.action).toBe('external');
        expect(toolRuleFor('question')).toBeNull();
        expect(toolRuleFor('task')).toBeNull();
    });
});

describe('durevcode workspace tools', () => {
    let root = '';

    beforeEach(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'durev-tools-'));
        fs.mkdirSync(path.join(root, 'src', 'nested'), { recursive: true });
        fs.writeFileSync(path.join(root, 'src', 'a.ts'), 'const answer = (42);\n');
        fs.writeFileSync(path.join(root, 'src', 'nested', 'b.ts'), 'const answer = 7;\n');
        fs.writeFileSync(path.join(root, '.env'), 'SECRET=1\n');
    });

    afterEach(() => {
        fs.rmSync(root, { recursive: true, force: true });
    });

    test('safeJoin keeps paths inside root', () => {
        expect(safeJoin(root, '../evil')).toBeNull();
        expect(safeJoin(root, '/etc/passwd')).toBeNull();
        expect(safeJoin(root, 'src/a.ts')).toBe(path.join(root, 'src/a.ts'));
    });

    test('list and glob find files but skip hidden, secret, and vendor directories', () => {
        expect(listDirectory(root, '.')).toContain('dir src');
        expect(listDirectory(root, '.')).not.toContain('file .env');
        const hits = globFiles(root, 'src/**/*.ts');
        expect(hits).toContain('src/a.ts');
        expect(hits).toContain('src/nested/b.ts');
        expect(globFiles(root, '**/*')).not.toContain('.env');
        expect(globToRegExp('src/**/*.ts').test('src/nested/b.ts')).toBe(true);
    });

    test('async grep yields and returns the same matches', async () => {
        await expect(grepFilesAsync(root, 'answer = \\(42\\)', 'src/**/*.ts')).resolves.toBe('src/a.ts:1: const answer = (42);');
        await expect(grepFilesAsync(root, 'SECRET', '**/*')).resolves.toBe('(no matches)');
    });

    test('grep returns file and line with a literal fallback', () => {
        const hits = grepFiles(root, 'answer = \\(42\\)', 'src/**/*.ts');
        expect(hits).toContain('src/a.ts:1:');
        expect(hits).not.toContain('src/nested/b.ts');
        expect(grepFiles(root, '(42', 'src/**/*.ts')).toContain('src/a.ts:1:');
        expect(grepFiles(root, 'SECRET', '**/*')).not.toContain('SECRET');
    });

    test('grep treats catastrophic regex patterns as literals', () => {
        fs.writeFileSync(path.join(root, 'src', 'a.ts'), `${'a'.repeat(30000)}b\n`);
        const start = Date.now();
        expect(grepFiles(root, '(a+)+$', 'src/**/*.ts')).toBe('(no matches)');
        expect(Date.now() - start).toBeLessThan(1000);
    });

    test('grep keeps lazy quantifiers working', () => {
        fs.writeFileSync(path.join(root, 'src', 'lazy.ts'), 'axxb\ncolor\ncolour\nzz\n');
        expect(grepFiles(root, 'a.*?b', 'src/lazy.ts')).toBe('src/lazy.ts:1: axxb');
        expect(grepFiles(root, 'colou?r', 'src/lazy.ts')).toBe('src/lazy.ts:2: color\nsrc/lazy.ts:3: colour');
        expect(grepFiles(root, 'z{2}?', 'src/lazy.ts')).toBe('src/lazy.ts:4: zz');
    });

    test('grep rejects nested and adjacent quantifiers instead of backtracking', () => {
        fs.writeFileSync(path.join(root, 'src', 'a.ts'), `${'a'.repeat(30000)}b\n`);
        for (const pattern of ['((a+))+$', 'a+a+$', '(?:a+)+$', '(a|a)+$', 'a+.*a+$']) {
            const start = Date.now();
            expect(grepFiles(root, pattern, 'src/**/*.ts')).toBe('(no matches)');
            expect(Date.now() - start).toBeLessThan(1000);
        }
    });

    test('symlinks outside the workspace are reported as external real targets', () => {
        const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'durev-outside-'));
        try {
            const target = path.join(outside, 'bashrc');
            fs.writeFileSync(target, 'ORIGINAL\n');
            fs.symlinkSync(target, path.join(root, 'alias.txt'));
            fs.symlinkSync(path.join(root, '.env'), path.join(root, 'secret-link.txt'));
            const alias = resolveToolPath(root, 'alias.txt');
            expect(alias?.outsidePrimary).toBe(true);
            expect(alias?.real).toBe(fs.realpathSync(target));
            const secret = resolveToolPath(root, 'secret-link.txt');
            expect(secret?.outsidePrimary).toBe(false);
            expect(isSecretFile(secret?.real || '')).toBe(true);
        } finally {
            fs.rmSync(outside, { recursive: true, force: true });
        }
    });

    test('webfetch blocks loopback and private network targets', async () => {
        expect(await fetchWeb('http://127.0.0.1:4097/health', 1000, 1000)).toMatch(/private addresses/);
        expect(await fetchWeb('http://localhost:4097/health', 1000, 1000)).toMatch(/private addresses/);
        expect(await fetchWeb('http://192.168.1.1/', 1000, 1000)).toMatch(/private addresses/);
        expect(await fetchWeb('http://[::1]:4097/', 1000, 1000)).toMatch(/private addresses/);
    });

    test('webfetch blocks IPv4-mapped IPv6 loopback targets', async () => {
        expect(await fetchWeb('http://[::ffff:127.0.0.1]:4097/health', 1000, 1000)).toMatch(/private addresses/);
        expect(await fetchWeb('http://[::ffff:7f00:1]:4097/health', 1000, 1000)).toMatch(/private addresses/);
    });

    test('webfetch blocks benchmark and reserved address ranges', async () => {
        for (const url of [
            'http://198.18.0.1/',
            'http://198.19.255.255/',
            'http://192.0.0.1/',
            'http://240.0.0.1/',
            'http://255.255.255.255/',
            'http://[ff02::1]/',
            'http://[2001:db8::1]/',
        ]) {
            expect(await fetchWeb(url, 1000, 1000)).toMatch(/private addresses/);
        }
    });

    test('webfetch refuses hostnames that resolve to private addresses', async () => {
        const dns = require('dns') as typeof import('dns');
        const spy = jest.spyOn(dns.promises, 'lookup').mockResolvedValue([
            { address: '127.0.0.1', family: 4 },
        ] as never);
        try {
            expect(await fetchWeb('http://example.com/', 1000, 1000)).toMatch(/private addresses/);
        } finally {
            spy.mockRestore();
        }
    });

    test('bounded response reader stops oversized bodies', async () => {
        let reads = 0;
        const reader = {
            read: async () => {
                reads += 1;
                return { done: false, value: new Uint8Array(64) };
            },
            cancel: async () => undefined,
        };
        const response = { headers: { get: () => null }, body: { getReader: () => reader } };
        await expect(readBoundedResponse(response as any, 32)).rejects.toThrow(/too large/);
        expect(reads).toBe(1);
        const declared = { headers: { get: (name: string) => name === 'content-length' ? '100' : null }, body: null };
        await expect(readBoundedResponse(declared as any, 32)).rejects.toThrow(/too large/);
    });

    test('edit and list helpers reject outside paths unless the caller opted in', () => {
        const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'durev-outside-helper-'));
        try {
            const target = path.join(outside, 'a.txt');
            fs.writeFileSync(target, 'x');
            expect(editFile(root, target, 'x', 'y')).toBe('outside root');
            expect(listDirectory(root, outside)).toBe('outside root');
            expect(fs.readFileSync(target, 'utf8')).toBe('x');
            expect(editFile(root, target, 'x', 'y', false, true)).toContain('replaced');
        } finally {
            fs.rmSync(outside, { recursive: true, force: true });
        }
    });

    test('edit replaces exact text and rejects a missing fragment', () => {
        expect(editFile(root, 'src/a.ts', '42', '43')).toBe('replaced 1 of 1 occurrence(s)');
        expect(fs.readFileSync(path.join(root, 'src/a.ts'), 'utf8')).toContain('answer = (43)');
        expect(editFile(root, 'src/a.ts', 'missing', 'x')).toMatch(/not found/);
    });

    test('edit refuses an ambiguous fragment and leaves the file untouched', () => {
        const file = path.join(root, 'src', 'twice.txt');
        fs.writeFileSync(file, 'value\nvalue\n');
        const before = fs.readdirSync(path.join(root, 'src')).sort();
        expect(editFile(root, 'src/twice.txt', 'value', 'next')).toMatch(/matches 2 places/);
        expect(fs.readFileSync(file, 'utf8')).toBe('value\nvalue\n');
        expect(fs.readdirSync(path.join(root, 'src')).sort()).toEqual(before);
        expect(editFile(root, 'src/twice.txt', 'value', 'next', true)).toBe('replaced 2 of 2 occurrence(s)');
        expect(fs.readFileSync(file, 'utf8')).toBe('next\nnext\n');
        expect(fs.readdirSync(path.join(root, 'src')).sort()).toEqual(before);
    });

    test('webfetch rejects unsafe schemes and strips markup', async () => {
        expect(stripHtml('<script>evil()</script><p>hello &amp; world</p>')).toBe('hello & world');
        expect(await fetchWeb('file:///etc/passwd', 1000, 1000)).toMatch(/unsupported scheme/);
    });

    test('websearch is honest when no API key is configured', async () => {
        const saved = [process.env.BRAVE_SEARCH_API_KEY, process.env.TAVILY_API_KEY, process.env.SERPER_API_KEY];
        delete process.env.BRAVE_SEARCH_API_KEY;
        delete process.env.TAVILY_API_KEY;
        delete process.env.SERPER_API_KEY;
        try {
            expect(await webSearch('test', 3, 1000)).toMatch(/unavailable/);
        } finally {
            const keys = ['BRAVE_SEARCH_API_KEY', 'TAVILY_API_KEY', 'SERPER_API_KEY'] as const;
            for (let i = 0; i < keys.length; i++) {
                if (saved[i] === undefined) delete process.env[keys[i]];
                else process.env[keys[i]] = saved[i];
            }
        }
    });
});

describe('desktop app discovery and launcher', () => {
    function fakeInstall(): { bin: string; apps: string } {
        const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'durev-app-bin-'));
        const apps = fs.mkdtempSync(path.join(os.tmpdir(), 'durev-app-entries-'));
        for (const name of ['gnome-calculator', 'libreoffice', 'soffice', 'my-editor']) {
            const binary = path.join(bin, name);
            fs.writeFileSync(binary, '#!/bin/sh\nexit 0\n');
            fs.chmodSync(binary, 0o755);
        }
        const entries: Record<string, string[]> = {
            'org.gnome.Calculator.desktop': [
                '[Desktop Entry]', 'Type=Application', 'Name=Calculator', 'Exec=gnome-calculator %U', '',
            ],
            'libreoffice-startcenter.desktop': [
                '[Desktop Entry]', 'Type=Application', 'Name=LibreOffice', 'Name[ru]=Лиibreоффис', 'Exec=libreoffice %U', '',
            ],
            'libreoffice-writer.desktop': [
                '[Desktop Entry]', 'Type=Application', 'Name=LibreOffice Writer', 'Exec=libreoffice --writer %U', '',
            ],
            'my-editor.desktop': [
                '[Desktop Entry]', 'Type=Application', 'Name=My Editor', 'Name[ru]=Мой редактор', 'Exec=my-editor %U', '',
            ],
        };
        for (const [name, lines] of Object.entries(entries)) {
            fs.writeFileSync(path.join(apps, name), lines.join('\n'));
        }
        return { bin, apps };
    }

    function optionsFor(install: { bin: string; apps: string }): Record<string, unknown> {
        return {
            env: { DISPLAY: ':0', PATH: install.bin } as NodeJS.ProcessEnv,
            platform: 'linux',
            pathEnv: install.bin,
            desktopDirs: [install.apps],
        };
    }

    function fakeSpawn(pid: number): jest.Mock {
        return jest.fn(() => {
            const child = new EventEmitter() as EventEmitter & { pid: number; unref: jest.Mock };
            child.pid = pid;
            child.unref = jest.fn();
            process.nextTick(() => child.emit('spawn'));
            return child;
        });
    }

    test('extracts app phrases from direct launch requests', () => {
        expect(extractDesktopAppIntent('Можешь запустить лиibreоффис?')).toBe('лиibreоффис');
        expect(extractDesktopAppIntent('Запусти libreoffice')).toBe('libreoffice');
        expect(extractDesktopAppIntent('запустить калькулятор в системе')).toBe('калькулятор');
        expect(extractDesktopAppIntent('Could you open Google Chrome, please?')).toBe('Google Chrome');
        expect(extractDesktopAppIntent('Что можешь рассказать про DurevCode')).toBeNull();
    });

    test('does not treat files, shell tasks, or dev commands as desktop apps', () => {
        for (const prompt of [
            'open package.json',
            'open deploy.sh',
            'open .env',
            'open ./src/index.ts',
            'run tests',
            'запусти тесты',
            'run the build',
            'start the server',
            'open the file README',
            'open https://example.com',
        ]) {
            expect(extractDesktopAppIntent(prompt)).toBeNull();
        }
        expect(extractDesktopAppIntent('открой файловый менеджер')).toBe('файловый менеджер');
        expect(extractDesktopAppIntent('open calculator')).toBe('calculator');
        expect(extractDesktopAppIntent('запусти калькулятор')).toBe('калькулятор');
    });

    test('discovers installed programs by localized and mistyped names', () => {
        const install = fakeInstall();
        try {
            const opts = optionsFor(install);
            expect(normalizeDesktopApp('калькулятор', opts)).toBe('org.gnome.Calculator');
            expect(normalizeDesktopApp('GNOME Calculator', opts)).toBe('gnome-calculator');
            expect(normalizeDesktopApp('gnome-calculator', opts)).toBe('gnome-calculator');
            expect(normalizeDesktopApp('лиibreоффис', opts)).toBe('libreoffice-startcenter');
            expect(normalizeDesktopApp('LibreOffice Writer', opts)).toBe('libreoffice-writer');
            expect(normalizeDesktopApp('unsupported-app', opts)).toBeNull();
            expect(resolveDesktopApp('package.json', opts)).toBeNull();
            expect(resolveDesktopApp('deploy.sh', opts)).toBeNull();
            expect(resolveDesktopApp('tests', opts)).toBeNull();
            expect(resolveDesktopApp('запусти тесты', opts)).toBeNull();
            const matches = findDesktopApps('редактор', opts, 5);
            expect(matches.length).toBeGreaterThan(0);
            expect(matches.map((app) => app.id)).toContain('my-editor');
        } finally {
            fs.rmSync(install.apps, { recursive: true, force: true });
            fs.rmSync(install.bin, { recursive: true, force: true });
        }
    });

    test('prefers the main suite entry over component apps and keeps the Russian display name', () => {
        const install = fakeInstall();
        try {
            const opts = optionsFor(install);
            const resolved = resolveDesktopApp('Запусти лиibreоффис', opts);
            expect(resolved?.id).toBe('libreoffice-startcenter');
            expect(resolved?.args).toEqual([]);
            expect(resolved?.name).toBe('Лиibreоффис');
        } finally {
            fs.rmSync(install.apps, { recursive: true, force: true });
            fs.rmSync(install.bin, { recursive: true, force: true });
        }
    });

    test('launches a discovered application detached from the agent process', async () => {
        const install = fakeInstall();
        const binary = path.join(install.bin, 'gnome-calculator');
        const spawnFn = fakeSpawn(4242);
        try {
            const result = await launchDesktopApp('калькулятор', {
                ...optionsFor(install),
                spawnFn: spawnFn as never,
            });
            expect(result.toLowerCase()).toContain('launched calculator');
            expect(result).toContain('4242');
            expect(spawnFn).toHaveBeenCalledWith(
                binary,
                [],
                expect.objectContaining({ detached: true, stdio: 'ignore' }),
            );
        } finally {
            fs.rmSync(install.apps, { recursive: true, force: true });
            fs.rmSync(install.bin, { recursive: true, force: true });
        }
    });

    test('launches a localized desktop entry with its Exec arguments', async () => {
        const install = fakeInstall();
        const binary = path.join(install.bin, 'libreoffice');
        const spawnFn = fakeSpawn(5252);
        try {
            const options = { ...optionsFor(install), spawnFn: spawnFn as never };
            const resolved = resolveDesktopApp('Лиibreоффис Writer', options);
            expect(resolved?.id).toBe('libreoffice-writer');
            const result = await launchDesktopApp('запусти LibreOffice Writer', options);
            expect(result).toContain('launched LibreOffice Writer');
            expect(spawnFn).toHaveBeenCalledWith(
                binary,
                ['--writer'],
                expect.objectContaining({ detached: true, stdio: 'ignore' }),
            );
        } finally {
            fs.rmSync(install.apps, { recursive: true, force: true });
            fs.rmSync(install.bin, { recursive: true, force: true });
        }
    });

    test('launches an arbitrary installed desktop entry', async () => {
        const install = fakeInstall();
        const binary = path.join(install.bin, 'my-editor');
        const spawnFn = fakeSpawn(6262);
        try {
            const options = { ...optionsFor(install), spawnFn: spawnFn as never };
            const resolved = resolveDesktopApp('Мой редактор', options);
            expect(resolved?.id).toBe('my-editor');
            expect(resolved?.command).toBe(binary);
            const result = await launchDesktopApp('запусти Мой редактор', options);
            expect(result).toContain('launched Мой редактор');
            expect(spawnFn).toHaveBeenCalledWith(
                binary,
                [],
                expect.objectContaining({ detached: true, stdio: 'ignore' }),
            );
        } finally {
            fs.rmSync(install.apps, { recursive: true, force: true });
            fs.rmSync(install.bin, { recursive: true, force: true });
        }
    });
});
