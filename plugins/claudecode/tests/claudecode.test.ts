import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { CLAUDE_PERMISSION_BRIDGE_SCRIPT, ClaudeCodePlugin, claudeChildEnv, claudeModelArg, isClaudeModel } from '../src/index.js';

function fakeControl() {
    const rows = new Map<string, any>();
    const models = [
        { id: 'claude-haiku-5-5', providerID: 'opencode-go', name: 'Claude Haiku 5.5' },
        { id: 'claude-sonnet-5-5', providerID: 'opencode', name: 'Claude Sonnet 5.5' },
        { id: 'big-pickle', providerID: 'opencode', name: 'Big Pickle' },
    ];
    return {
        rows,
        control: {
            listSessions: async () => [...rows.values()],
            getSession: async (id: string) => rows.get(id) ?? null,
            createSession: async (directory: string) => {
                const row = {
                    id: `ses_${rows.size + 1}`,
                    title: 'Session',
                    directory,
                    agent: '',
                    model: '',
                    time_created: Date.now(),
                    time_updated: Date.now(),
                    cost: 0,
                    tokens_input: 0,
                    tokens_output: 0,
                    tokens_reasoning: 0,
                };
                rows.set(row.id, row);
                return row;
            },
            renameSession: async (id: string, title: string) => {
                const row = rows.get(id);
                if (!row) return false;
                row.title = title;
                return true;
            },
            deleteSession: async (id: string) => rows.delete(id),
            listModels: async () => models,
            getModelLimit: async () => 1000000,
            getUsageLimits: async () => null,
            listSkills: async () => [],
            listProviders: async () => [],
            listAgents: async () => [],
        } as any,
    };
}

function fakeContext(config: Record<string, unknown>) {
    return {
        config,
        events: { emit: () => {}, on: () => {}, off: () => {} },
        logger: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
    } as any;
}

function fakeClaude(dir: string): { bin: string; argsFile: string } {
    const bin = join(dir, 'claude-fake.sh');
    const argsFile = join(dir, 'args.txt');
    writeFileSync(bin, [
        '#!/bin/sh',
        `printf '%s\\n' "$@" >> ${JSON.stringify(argsFile)}`,
        'cat >/dev/null',
        'printf \'%s\\n\' \'{"type":"system","subtype":"init","session_id":"claude-test-session"}\'',
        'printf \'%s\\n\' \'{"type":"assistant","message":{"content":[{"type":"text","text":"Hello from ClaudeCode"}]}}\'',
        'printf \'%s\\n\' \'{"type":"assistant","message":{"content":[{"type":"tool_use","id":"tool-1","name":"Read","input":{"file_path":"x"}}]}}\'',
        'printf \'%s\\n\' \'{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"tool-1","content":"file body"}]}}\'',
        'printf \'%s\\n\' \'{"type":"result","subtype":"success","is_error":false,"total_cost_usd":0.01,"usage":{"input_tokens":10,"output_tokens":5,"cache_read_input_tokens":2,"cache_creation_input_tokens":1},"result":"ok"}\'',
    ].join('\n'), 'utf-8');
    chmodSync(bin, 0o755);
    return { bin, argsFile };
}


async function waitFor(check: () => boolean | Promise<boolean>, timeoutMs = 4000): Promise<void> {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
        if (await check()) return;
        await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error('timed out waiting for the fake ClaudeCode output');
}

describe('ClaudeCode model helpers', () => {
    test('builds provider-qualified model arguments', () => {
        expect(claudeModelArg('opencode-go/claude-haiku-5-5')).toBe('opencode-go/claude-haiku-5-5');
        expect(claudeModelArg('{"id":"claude-haiku-5-5","providerID":"opencode-go"}')).toBe('opencode-go/claude-haiku-5-5');
        expect(claudeModelArg('{"id":"claude-sonnet-5-5","providerID":"opencode"}')).toBe('opencode/claude-sonnet-5-5');
    });

    test('filters only Claude models', () => {
        expect(isClaudeModel({ id: 'claude-haiku-5-5' })).toBe(true);
        expect(isClaudeModel({ id: 'x', name: 'Claude Sonnet' })).toBe(true);
        expect(isClaudeModel({ id: 'big-pickle', name: 'Big Pickle' })).toBe(false);
    });
});

describe('ClaudeCode plugin', () => {
    test('runs a prompt through the CLI and emits projected events', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'claudecode-test-'));
        const { bin, argsFile } = fakeClaude(dir);
        const { control } = fakeControl();
        const plugin = new ClaudeCodePlugin(control);
        try {
            await plugin.initialize(fakeContext({
                binPath: bin,
                model: 'opencode-go/claude-haiku-5-5',
                permissionMode: 'acceptEdits',
                allowedTools: 'Read,Write,Edit',
                disallowedTools: 'Bash(rm *)',
                timeoutMs: 10000,
                maxTurns: 5,
                statePath: join(dir, 'state.json'),
                eventDir: join(dir, 'events'),
                watchExternal: false,
            }));
            await plugin.onActivate();
            expect(await plugin.health()).toBe(true);
            expect((await plugin.listModels()).map((model) => model.id)).toEqual([
                'claude-haiku-5-5',
                'claude-sonnet-5-5',
            ]);

            const session = await plugin.createSession(dir);
            expect(await plugin.setModel(session.id, {
                id: 'claude-haiku-5-5',
                providerID: 'opencode-go',
                variant: 'low',
            })).toBe(true);
            const live: any[] = [];
            const unsubscribe = plugin.subscribeEvents((event) => live.push(event));
            const receipt = await plugin.sendPrompt(session.id, 'hello');
            expect(receipt.admitted).toBe(true);
            await waitFor(async () => (await plugin.readEvents(session.id)).some((entry) => entry.event.kind === 'step'));
            unsubscribe();

            const events = await plugin.readEvents(session.id);
            expect(events.some((entry) => entry.event.kind === 'text' && entry.event.text.includes('Hello'))).toBe(true);
            expect(events.some((entry) => entry.event.kind === 'tool' && entry.event.status === 'running')).toBe(true);
            expect(events.some((entry) => entry.event.kind === 'tool' && entry.event.status === 'ok')).toBe(true);
            expect(events.some((entry) => entry.event.kind === 'step' && entry.event.finish === 'stop')).toBe(true);
            const parts = live.filter((event) => event.type === 'message.part.updated');
            expect(parts.some((event) => event.properties?.part?.type === 'text'
                && event.properties?.part?.key?.startsWith('claude:'))).toBe(true);
            expect(parts.some((event) => event.properties?.part?.type === 'tool'
                && event.properties?.part?.status === 'running')).toBe(true);
            expect(parts.some((event) => event.properties?.part?.type === 'step'
                && event.properties?.part?.finish === 'stop')).toBe(true);
            const snapshot = await plugin.readContextSnapshot(session.id);
            expect(snapshot).toEqual({ input: 10, output: 5, reasoning: 0, cacheRead: 2, cacheWrite: 1 });
            expect(await plugin.hasMessage(session.id, receipt.messageId!)).toBe(true);

            const firstArgs = readFileSync(argsFile, 'utf-8');
            expect(firstArgs).toContain('--session-id');
            expect(firstArgs).toContain('opencode-go/claude-haiku-5-5');
            expect(firstArgs).toContain('--effort');
            expect(firstArgs).toContain('low');
            expect(firstArgs).toContain('--disallowed-tools');
            expect(firstArgs).toContain('Bash(rm *)');
            expect(firstArgs).toContain('Read(//**/.env)');
            expect(firstArgs).toContain('Edit(//**/.env)');
            expect(firstArgs).not.toContain('.env.example');

            await plugin.sendPrompt(session.id, 'again');
            await waitFor(async () => (await plugin.readEvents(session.id)).filter((entry) => entry.event.kind === 'step').length >= 2);
            const secondArgs = readFileSync(argsFile, 'utf-8');
            expect(secondArgs).toContain('--resume');
        } finally {
            await plugin.shutdown();
            rmSync(dir, { recursive: true, force: true });
        }
    });
});


function slowClaude(dir: string): string {
    const bin = join(dir, 'claude-slow.sh');
    const argsFile = join(dir, 'args.txt');
    writeFileSync(bin, [
        '#!/bin/sh',
        `printf '%s\\n' "$@" >> ${JSON.stringify(argsFile)}`,
        'cat >/dev/null',
        'printf \'%s\\n\' \'{"type":"system","subtype":"init","session_id":"claude-bridge-session"}\'',
        'exec sleep 10',
    ].join('\n'), 'utf-8');
    chmodSync(bin, 0o755);
    return bin;
}

async function activatePlugin(dir: string, bin: string): Promise<ClaudeCodePlugin> {
    const plugin = new ClaudeCodePlugin(fakeControl().control);
    await plugin.initialize(fakeContext({
        binPath: bin,
        model: 'opencode-go/claude-haiku-5-5',
        permissionMode: 'acceptEdits',
        allowedTools: 'Read,Write,Edit,Bash',
        timeoutMs: 10000,
        maxTurns: 5,
        statePath: join(dir, 'state.json'),
        eventDir: join(dir, 'events'),
        watchExternal: false,
    }));
    await plugin.onActivate();
    return plugin;
}

describe('ClaudeCode environment sanitization and permission bridge', () => {
    test('child environments drop bot secrets and unrelated provider keys', () => {
        const source = {
            PATH: '/usr/bin',
            HOME: '/home/tester',
            TELEGRAM_BOT_API_TOKEN: 'bot-secret',
            DUREVCODE_STATE_PATH: '/tmp/state.json',
            CLOUDRU_API_KEY: 'cloudru-secret',
            GIGACHAT_API_KEY: 'gigachat-secret',
            HUGGINGFACE_API_KEY: 'hf-secret',
            OPENAI_API_KEY: 'openai-secret',
            ANTHROPIC_API_KEY: 'anthropic-ok',
            CLAUDE_CODE_OAUTH_TOKEN: 'claude-ok',
            AWS_ACCESS_KEY_ID: 'aws-ok',
        };
        const claude = claudeChildEnv(undefined, source);
        expect(claude.PATH).toBe('/usr/bin');
        expect(claude.HOME).toBe('/home/tester');
        expect(claude.ANTHROPIC_API_KEY).toBe('anthropic-ok');
        expect(claude.CLAUDE_CODE_OAUTH_TOKEN).toBe('claude-ok');
        expect(claude.AWS_ACCESS_KEY_ID).toBe('aws-ok');
        expect(claude.TELEGRAM_BOT_API_TOKEN).toBeUndefined();
        expect(claude.DUREVCODE_STATE_PATH).toBeUndefined();
        expect(claude.CLOUDRU_API_KEY).toBeUndefined();
        expect(claude.GIGACHAT_API_KEY).toBeUndefined();
        expect(claude.HUGGINGFACE_API_KEY).toBeUndefined();
        expect(claude.OPENAI_API_KEY).toBeUndefined();
    });

    test('spawned claude CLI actually receives the sanitized environment', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'claudecode-env-'));
        const envFile = join(dir, 'env.txt');
        const bin = join(dir, 'claude-env.sh');
        writeFileSync(bin, [
            '#!/bin/sh',
            `env > ${JSON.stringify(envFile)}`,
            'cat >/dev/null',
            'printf \'%s\\n\' \'{"type":"system","subtype":"init","session_id":"claude-env-session"}\'',
            'printf \'%s\\n\' \'{"type":"result","subtype":"success","is_error":false,"usage":{"input_tokens":1,"output_tokens":1},"result":"ok"}\'',
        ].join('\n'), 'utf-8');
        chmodSync(bin, 0o755);
        const saved = {
            token: process.env.TELEGRAM_BOT_API_TOKEN,
            secret: process.env.CLOUDRU_API_KEY,
            anthropic: process.env.ANTHROPIC_API_KEY,
        };
        process.env.TELEGRAM_BOT_API_TOKEN = 'do-not-leak';
        process.env.CLOUDRU_API_KEY = 'cloudru-do-not-leak';
        process.env.ANTHROPIC_API_KEY = 'anthropic-allowed';
        const plugin = await activatePlugin(dir, bin);
        try {
            const session = await plugin.createSession(dir);
            await plugin.sendPrompt(session.id, 'hello');
            await waitFor(() => existsSync(envFile) && readFileSync(envFile, 'utf-8').includes('ANTHROPIC_API_KEY'));
            const dump = readFileSync(envFile, 'utf-8');
            expect(dump).toContain('ANTHROPIC_API_KEY=anthropic-allowed');
            expect(dump).not.toContain('do-not-leak');
            expect(dump).not.toContain('cloudru-do-not-leak');
        } finally {
            await plugin.shutdown();
            for (const [key, value] of [
                ['TELEGRAM_BOT_API_TOKEN', saved.token],
                ['CLOUDRU_API_KEY', saved.secret],
                ['ANTHROPIC_API_KEY', saved.anthropic],
            ] as Array<[string, string | undefined]>) {
                if (value === undefined) delete process.env[key];
                else process.env[key] = value;
            }
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('permission bridge forwards ClaudeCode approvals, denials and always-allow', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'claudecode-bridge-'));
        const bin = slowClaude(dir);
        const plugin = await activatePlugin(dir, bin);
        try {
            const session = await plugin.createSession(dir);
            const receipt = await plugin.sendPrompt(session.id, 'needs approval');
            expect(receipt.admitted).toBe(true);
            const bridge = plugin as unknown as {
                permissionBridgeUrl: string;
                permissionBridgeToken: string;
            };
            expect(bridge.permissionBridgeUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
            await waitFor(() => existsSync(join(dir, 'args.txt')));
            expect(readFileSync(join(dir, 'args.txt'), 'utf-8')).toContain('--permission-prompt-tool');
            const call = (body: Record<string, unknown>, token = bridge.permissionBridgeToken) => fetch(`${bridge.permissionBridgeUrl}/permission`, {
                method: 'POST',
                headers: {
                    'content-type': 'application/json',
                    'x-durevcode-token': token,
                    'x-durevcode-session': session.id,
                },
                body: JSON.stringify(body),
            });
            expect((await call({ tool_name: 'Bash', input: { command: 'echo hi' } }, 'wrong')).status).toBe(401);

            const oncePromise = call({ tool_name: 'Bash', input: { command: 'rm -rf build' }, tool_use_id: 't1' });
            await waitFor(async () => (await plugin.listPermissions()).length === 1);
            const pending = (await plugin.listPermissions())[0];
            expect(pending.action).toBe('Bash');
            expect(pending.resources).toEqual(['rm -rf build']);
            expect(await plugin.replyPermission('other-session', pending.id, 'once')).toBe(false);
            expect(await plugin.replyPermission(session.id, pending.id, 'once')).toBe(true);
            expect(await (await oncePromise).json()).toEqual({ behavior: 'allow' });

            const rejectPromise = call({ tool_name: 'Edit', input: { file_path: '/repo/a.ts' } });
            await waitFor(async () => (await plugin.listPermissions()).length === 1);
            const rejectPending = (await plugin.listPermissions())[0];
            expect(await plugin.replyPermission(session.id, rejectPending.id, 'reject')).toBe(true);
            expect(await (await rejectPromise).json()).toEqual({ behavior: 'deny', message: 'Denied by user in Telegram' });

            expect(await plugin.replyPermission(session.id, rejectPending.id, 'once')).toBe(false);

            const alwaysPromise = call({ tool_name: 'Bash', input: { command: 'rm -rf build' } });
            await waitFor(async () => (await plugin.listPermissions()).length === 1);
            const alwaysPending = (await plugin.listPermissions())[0];
            expect(await plugin.replyPermission(session.id, alwaysPending.id, 'always')).toBe(true);
            expect(await (await alwaysPromise).json()).toEqual({ behavior: 'allow' });
            const auto = await call({ tool_name: 'Bash', input: { command: 'rm -rf build' } });
            expect(await auto.json()).toEqual({ behavior: 'allow' });
            expect(await plugin.listPermissions()).toEqual([]);
            await plugin.interruptSession(session.id);
        } finally {
            await plugin.shutdown();
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('MCP permission bridge script speaks JSON-RPC and returns the host decision', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'claudecode-mcp-'));
        const bin = slowClaude(dir);
        const plugin = await activatePlugin(dir, bin);
        let bridgeProcess: ReturnType<typeof spawn> | null = null;
        try {
            const session = await plugin.createSession(dir);
            await plugin.sendPrompt(session.id, 'bridge protocol');
            const bridge = plugin as unknown as {
                permissionBridgeUrl: string;
                permissionBridgeToken: string;
            };
            bridgeProcess = spawn(process.execPath, ['-e', CLAUDE_PERMISSION_BRIDGE_SCRIPT], {
                env: claudeChildEnv({
                    DUREVCODE_PERMISSION_BRIDGE_URL: bridge.permissionBridgeUrl,
                    DUREVCODE_PERMISSION_BRIDGE_TOKEN: bridge.permissionBridgeToken,
                    DUREVCODE_PERMISSION_BRIDGE_SESSION: session.id,
                }),
                stdio: ['pipe', 'pipe', 'pipe'],
            });
            const lines = createInterface({ input: bridgeProcess.stdout! });
            const iterator = lines[Symbol.asyncIterator]();
            const nextMessage = async (): Promise<Record<string, unknown>> => {
                const result = await iterator.next();
                if (result.done) throw new Error('bridge closed');
                return JSON.parse(result.value) as Record<string, unknown>;
            };
            const sendMessage = (message: Record<string, unknown>): void => {
                bridgeProcess!.stdin!.write(`${JSON.stringify(message)}\n`);
            };
            sendMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } });
            const init = await nextMessage();
            expect((init.result as Record<string, unknown>).serverInfo).toEqual({ name: 'durevcode', version: '0.1.0' });
            sendMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
            const tools = await nextMessage();
            expect((tools.result as { tools: Array<{ name: string }> }).tools[0].name).toBe('approve');
            sendMessage({
                jsonrpc: '2.0',
                id: 3,
                method: 'tools/call',
                params: { name: 'approve', arguments: { tool_name: 'Bash', input: { command: 'echo ok' }, tool_use_id: 't-1' } },
            });
            await waitFor(async () => (await plugin.listPermissions()).length === 1);
            const pending = (await plugin.listPermissions())[0];
            expect(await plugin.replyPermission(session.id, pending.id, 'once')).toBe(true);
            const result = await nextMessage();
            const content = (result.result as { content: Array<{ text: string }> }).content;
            expect(JSON.parse(content[0].text)).toEqual({ behavior: 'allow' });
            expect(readFileSync(join(dir, 'args.txt'), 'utf-8')).toContain('mcp__durevcode__approve');
        } finally {
            bridgeProcess?.kill('SIGTERM');
            await plugin.shutdown();
            rmSync(dir, { recursive: true, force: true });
        }
    });

describe('ClaudeCode RAG MCP config', () => {
    test('passes rag-memory alongside the permission bridge config', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'claudecode-rag-'));
        const { bin, argsFile } = fakeClaude(dir);
        const plugin = new ClaudeCodePlugin(fakeControl().control);
        await plugin.initialize(fakeContext({
            binPath: bin,
            model: 'opencode-go/claude-haiku-5-5',
            permissionMode: 'acceptEdits',
            allowedTools: 'Read,Write,Edit,Bash',
            timeoutMs: 10000,
            maxTurns: 5,
            statePath: join(dir, 'state.json'),
            eventDir: join(dir, 'events'),
            watchExternal: false,
            ragServer: '/srv/project/.opencode/mcp/rag-memory/server.mjs',
            ragNode: '/usr/bin/node',
            ragMemoryFile: '/srv/project/.opencode/rag-memory.md',
        }));
        await plugin.onActivate();
        try {
            const session = await plugin.createSession(dir);
            await plugin.sendPrompt(session.id, 'hello');
            await waitFor(() => existsSync(argsFile));
            const lines = readFileSync(argsFile, 'utf-8').trim().split('\n');
            const configIndex = lines.indexOf('--mcp-config');
            expect(configIndex).toBeGreaterThan(0);
            const config = JSON.parse(lines[configIndex + 1]) as { mcpServers: Record<string, any> };
            expect(config.mcpServers['rag-memory']).toEqual({
                command: '/usr/bin/node',
                args: ['/srv/project/.opencode/mcp/rag-memory/server.mjs'],
                env: { RAG_MEMORY_FILE: '/srv/project/.opencode/rag-memory.md' },
            });
            expect(config.mcpServers.durevcode).toBeTruthy();
            expect(lines).toContain('mcp__durevcode__approve');
        } finally {
            await plugin.shutdown();
            rmSync(dir, { recursive: true, force: true });
        }
    });
});

});
