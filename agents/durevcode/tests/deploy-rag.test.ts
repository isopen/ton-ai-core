import { mkdtempSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const setup = require('../scripts/deploy/setup-rag.cjs') as {
    mergeCodexConfig: (file: string, options: { nodePath?: string; serverPath: string; memoryFile?: string }) => string;
    mergeEnvFile: (file: string, values: Record<string, string>) => string[];
    mergeOpenCodeConfig: (file: string, options: { nodePath?: string; serverPath: string; memoryFile?: string }) => Record<string, any>;
    parseEngines: (value: string) => string[];
    setupRag: (options: Record<string, unknown>) => {
        serverPath: string;
        memoryFile: string;
        written: string[];
        env: Record<string, string>;
        engines: string[];
    };
};

describe('KVM deploy RAG setup', () => {
    test('merges OpenCode and Codex configs and keeps other settings', () => {
        const dir = mkdtempSync(join(tmpdir(), 'deploy-rag-'));
        try {
            const sourceRag = join(dir, 'source', '.opencode', 'mcp', 'rag-memory');
            mkdirSync(sourceRag, { recursive: true });
            writeFileSync(join(sourceRag, 'server.mjs'), 'export {};\n', 'utf-8');
            writeFileSync(join(sourceRag, 'rag-core.mjs'), 'export {};\n', 'utf-8');
            const project = join(dir, 'project');
            mkdirSync(join(project, '.opencode'), { recursive: true });
            writeFileSync(join(project, '.opencode', 'opencode.json'), JSON.stringify({
                $schema: 'https://opencode.ai/config.json',
                instructions: ['.opencode/skills/SKILLS_INDEX.md'],
                mcp: { other: { type: 'local', command: ['node', 'other.js'], enabled: true } },
            }, null, 2));
            const home = join(dir, 'home');
            mkdirSync(join(home, '.codex'), { recursive: true });
            writeFileSync(join(home, '.codex', 'config.toml'), [
                'model_provider = "opencode-console"',
                '[model_providers.opencode-console]',
                'name = "OpenCode Console"',
                '[mcp_servers.rag_memory]',
                'command = "/old/node"',
                'args = ["/old/server.mjs"]',
                '',
                '[tui]',
                'screen_reader_detection_done = true',
            ].join('\n'));
            const envOut = join(dir, 'runtime.env');
            writeFileSync(envOut, 'TELEGRAM_BOT_API_TOKEN=secret-token\nDUREVCODE_CHAT_ID=-1001\n', { mode: 0o600 });
            const result = setup.setupRag({
                projectDir: project,
                durevcodeDir: join(dir, 'source'),
                nodePath: '/usr/bin/node',
                homeDir: home,
                codexHome: join(home, '.codex'),
                envOut,
                engines: 'all',
            });
            expect(result.engines).toEqual(['opencode', 'claudecode', 'codex', 'dseek', 'durevengine']);
            expect(existsSync(join(project, '.opencode', 'mcp', 'rag-memory', 'server.mjs'))).toBe(true);
            expect(existsSync(result.memoryFile)).toBe(true);
            const opencode = JSON.parse(readFileSync(join(project, '.opencode', 'opencode.json'), 'utf-8'));
            expect(opencode.instructions).toEqual(['.opencode/skills/SKILLS_INDEX.md']);
            expect(opencode.mcp.other).toEqual({ type: 'local', command: ['node', 'other.js'], enabled: true });
            expect(opencode.mcp['rag-memory']).toEqual({
                type: 'local',
                command: ['/usr/bin/node', result.serverPath],
                environment: { RAG_MEMORY_FILE: result.memoryFile },
                enabled: true,
            });
            const codex = readFileSync(join(home, '.codex', 'config.toml'), 'utf-8');
            expect(codex).toContain('model_provider = "opencode-console"');
            expect(codex).toContain('[model_providers.opencode-console]');
            expect(codex).toContain('[tui]');
            expect(codex.match(/\[mcp_servers\.rag_memory\]/g)).toHaveLength(1);
            expect(codex).toContain('command = "/usr/bin/node"');
            expect(codex).toContain(`args = ["${result.serverPath}"]`);
            expect(codex).toContain(`env = { RAG_MEMORY_FILE = "${result.memoryFile}" }`);
            expect(codex).not.toContain('/old/node');
            const env = readFileSync(envOut, 'utf-8');
            expect(env).toContain('TELEGRAM_BOT_API_TOKEN=secret-token');
            expect(env).toContain('DUREVCODE_CHAT_ID=-1001');
            expect(env).toContain(`DUREVCODE_RAG_SERVER=${result.serverPath}`);
            expect(env).toContain(`DUREVCODE_RAG_MEMORY_FILE=${result.memoryFile}`);
            expect(env).toContain(`DUREVCODE_DIR=${project}`);
            expect(statSync(envOut).mode & 0o777).toBe(0o600);
            setup.setupRag({
                projectDir: project,
                durevcodeDir: join(dir, 'source'),
                nodePath: '/usr/bin/node',
                homeDir: home,
                codexHome: join(home, '.codex'),
                envOut,
                engines: 'all',
            });
            const second = readFileSync(join(home, '.codex', 'config.toml'), 'utf-8');
            expect(second.match(/\[mcp_servers\.rag_memory\]/g)).toHaveLength(1);
            const secondEnv = readFileSync(envOut, 'utf-8');
            expect(secondEnv.match(/^DUREVCODE_RAG_SERVER=/gm)).toHaveLength(1);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('writes generated config and RAG files to a runtime directory without touching the project workspace', () => {
        const dir = mkdtempSync(join(tmpdir(), 'deploy-rag-runtime-'));
        try {
            const sourceRag = join(dir, 'source', '.opencode', 'mcp', 'rag-memory');
            mkdirSync(sourceRag, { recursive: true });
            writeFileSync(join(sourceRag, 'server.mjs'), 'export {};\n', 'utf-8');
            writeFileSync(join(sourceRag, 'rag-core.mjs'), 'export {};\n', 'utf-8');
            const project = join(dir, 'project');
            mkdirSync(join(project, '.opencode'), { recursive: true });
            const originalConfig = JSON.stringify({
                $schema: 'https://opencode.ai/config.json',
                instructions: ['.opencode/skills/SKILLS_INDEX.md'],
                mcp: { other: { type: 'local', command: ['node', 'other.js'], enabled: true } },
            }, null, 2);
            writeFileSync(join(project, '.opencode', 'opencode.json'), originalConfig);
            const runtime = join(dir, 'runtime');
            const home = join(dir, 'home');
            const envOut = join(dir, 'runtime.env');
            const result = setup.setupRag({
                projectDir: project,
                runtimeDir: runtime,
                durevcodeDir: join(dir, 'source'),
                nodePath: '/usr/bin/node',
                homeDir: home,
                codexHome: join(home, '.codex'),
                envOut,
                engines: 'opencode,codex',
            });
            expect(readFileSync(join(project, '.opencode', 'opencode.json'), 'utf-8')).toBe(originalConfig);
            expect(existsSync(join(project, '.opencode', 'rag-memory.md'))).toBe(false);
            expect(existsSync(join(project, '.opencode', 'mcp', 'rag-memory'))).toBe(false);
            expect(result.written[0]).toBe(join(runtime, '.opencode', 'opencode.json'));
            expect(existsSync(join(runtime, '.opencode', 'mcp', 'rag-memory', 'server.mjs'))).toBe(true);
            expect(existsSync(join(runtime, '.opencode', 'rag-memory.md'))).toBe(true);
            const opencode = JSON.parse(readFileSync(join(runtime, '.opencode', 'opencode.json'), 'utf-8'));
            expect(opencode.instructions).toEqual(['.opencode/skills/SKILLS_INDEX.md']);
            expect(opencode.mcp.other).toEqual({ type: 'local', command: ['node', 'other.js'], enabled: true });
            expect(result.serverPath).toBe(join(project, '.opencode', 'mcp', 'rag-memory', 'server.mjs'));
            expect(result.memoryFile).toBe(join(project, '.opencode', 'rag-memory.md'));
            expect(opencode.mcp['rag-memory'].command).toEqual(['/usr/bin/node', result.serverPath]);
            expect(opencode.mcp['rag-memory'].environment.RAG_MEMORY_FILE).toBe(result.memoryFile);
            const env = readFileSync(envOut, 'utf-8');
            expect(env).toContain(`DUREVCODE_DIR=${project}`);
            expect(env).toContain(`DUREVCODE_RAG_SERVER=${result.serverPath}`);
            expect(env).toContain(`DUREVCODE_RAG_MEMORY_FILE=${result.memoryFile}`);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('validates engines and skips unselected engine configs', () => {
        const dir = mkdtempSync(join(tmpdir(), 'deploy-rag-filter-'));
        try {
            const sourceRag = join(dir, 'source', '.opencode', 'mcp', 'rag-memory');
            mkdirSync(sourceRag, { recursive: true });
            writeFileSync(join(sourceRag, 'server.mjs'), 'export {};\n', 'utf-8');
            writeFileSync(join(sourceRag, 'rag-core.mjs'), 'export {};\n', 'utf-8');
            const project = join(dir, 'project');
            mkdirSync(project, { recursive: true });
            const result = setup.setupRag({
                projectDir: project,
                durevcodeDir: join(dir, 'source'),
                nodePath: '/usr/bin/node',
                homeDir: join(dir, 'home'),
                codexHome: join(dir, 'home', '.codex'),
                engines: 'opencode,codex',
            });
            expect(result.written).toEqual([
                join(project, '.opencode', 'opencode.json'),
                join(dir, 'home', '.codex', 'config.toml'),
            ]);
            expect(existsSync(join(dir, 'home', '.codex', 'config.toml'))).toBe(true);
            expect(() => setup.parseEngines('unknown')).toThrow('unknown engine');
            expect(setup.parseEngines('all')).toEqual(['opencode', 'claudecode', 'codex', 'dseek', 'durevengine']);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});
