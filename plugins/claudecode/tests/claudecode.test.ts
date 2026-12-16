import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ClaudeCodePlugin, claudeModelArg, isClaudeModel } from '../src/index.js';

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
