import { chmodSync, existsSync, mkdirSync, readFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    CodexPlugin,
    codexChildEnv,
    codexEffortArg,
    codexModelArg,
    codexParseModel,
    isCodexModel,
    codexPermissionProfileArgs,
    normalizeCodexEffort,
    normalizeCodexPermissionMode,
} from '../src/index.js';

function fakeControl() {
    const rows = new Map<string, any>();
    const models = [
        { id: 'gpt-6-luna', providerID: 'opencode-go', name: 'GPT-6 Luna', variants: [{ id: 'low' }, { id: 'high' }], cost: [{ input: 1, output: 2 }] },
        { id: 'gpt-6.1-sol', providerID: 'opencode', name: 'GPT-6.1 Sol', cost: [{ input: 0, output: 0 }] },
        { id: 'claude-haiku-5-5', providerID: 'opencode-go', name: 'Claude Haiku 5.5' },
        { id: 'deepseek-v4.1-flash', providerID: 'opencode-go', name: 'DeepSeek V4.1 Flash' },
        { id: 'big-pickle', providerID: 'opencode', name: 'Big Pickle' },
    ];
    const agents = [
        { id: 'build', name: 'Build', mode: 'primary', permissions: [] },
        { id: 'plan', name: 'Plan', mode: 'primary', permissions: [{ action: 'edit', resource: '*', effect: 'deny' }] },
    ];
    const control = {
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
        listProviders: async () => [{ id: 'opencode-console', name: 'OpenCode Console' }],
        listAgents: async () => agents,
    };
    return { rows, models, agents, control: control as any };
}

function fakeContext(config: Record<string, unknown>) {
    return {
        config,
        events: { emit: () => {}, on: () => {}, off: () => {} },
        logger: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
    } as any;
}

async function waitFor(check: () => boolean | Promise<boolean>, timeoutMs = 4000): Promise<void> {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
        if (await check()) return;
        await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error('timed out waiting for fake Codex output');
}

function fakeCodex(dir: string, scenario: string, options?: { envFile?: string }) {
    const bin = join(dir, 'fake-codex.cjs');
    const argsFile = join(dir, 'args.json');
    const stdinFile = join(dir, 'stdin.txt');
    const envFile = options?.envFile ?? '';
    const script = `#!/usr/bin/env node
const fs = require('fs');
const args = process.argv.slice(2);
if (args.includes('--version')) {
  process.stdout.write('codex-cli 0.178.0\\n');
  process.exit(0);
}
fs.writeFileSync(${JSON.stringify(argsFile)}, JSON.stringify(args));
if (${JSON.stringify(envFile)}) {
  fs.writeFileSync(${JSON.stringify(envFile)}, Object.entries(process.env).map(([k, v]) => k + '=' + v).join('\\n'));
}
const send = (value) => process.stdout.write(JSON.stringify(value) + '\\n');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => { input += chunk; });
process.stdin.on('end', () => {
  fs.writeFileSync(${JSON.stringify(stdinFile)}, input);
  (async () => {
${scenario}
  })().catch((error) => {
    process.stderr.write(String(error && error.stack ? error.stack : error) + '\\n');
    process.exit(1);
  });
});
`;
    writeFileSync(bin, script, 'utf-8');
    chmodSync(bin, 0o755);
    return { bin, argsFile, stdinFile };
}


function fakeCodexAppServer(dir: string, options?: { requestLog?: string }) {
    const bin = join(dir, 'fake-codex-app-server.cjs');
    const argsFile = join(dir, 'app-args.json');
    const requestLog = options?.requestLog ?? join(dir, 'app-requests.jsonl');
    const script = `#!/usr/bin/env node
const fs = require('fs');
const readline = require('readline');
fs.writeFileSync(${JSON.stringify(argsFile)}, JSON.stringify(process.argv.slice(2)));
const requests = ${JSON.stringify(requestLog)};
const log = (message) => fs.appendFileSync(requests, JSON.stringify(message) + '\\n');
const send = (value) => process.stdout.write(JSON.stringify(value) + '\\n');
let threadId = '';
let prompt = '';
let approvalId = null;
let questionId = null;
let currentTurn = 'turn-1';
const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  if (!line.trim()) return;
  const message = JSON.parse(line);
  log(message);
  if (message.method === 'initialize') {
    send({ id: message.id, result: { userAgent: 'codex-test' } });
    return;
  }
  if (message.method === 'thread/start') {
    threadId = 'thr-app-1';
    send({ id: message.id, result: { thread: { id: threadId } } });
    return;
  }
  if (message.method === 'thread/resume') {
    threadId = message.params.threadId || 'thr-app-1';
    send({ id: message.id, result: { thread: { id: threadId } } });
    return;
  }
  if (message.method === 'turn/start') {
    prompt = message.params.input?.[0]?.text || '';
    send({ id: message.id, result: { turn: { id: currentTurn } } });
    send({ method: 'turn/started', params: { threadId, turn: { id: currentTurn } } });
    if (prompt === 'ask') {
      questionId = 'srv-q-1';
      send({ id: questionId, method: 'item/tool/requestUserInput', params: { threadId, turnId: currentTurn, itemId: 'q-item', questions: [{ id: 'q1', header: 'Choice', question: 'Pick one', isOther: false, isSecret: false, options: [{ label: 'A' }, { label: 'B' }] }] } });
      return;
    }
    approvalId = 'srv-p-1';
    send({ method: 'item/started', params: { threadId, turnId: currentTurn, item: { id: 'cmd-1', type: 'commandExecution', command: 'rm -rf tmp', status: 'inProgress' } } });
    send({ id: approvalId, method: 'item/commandExecution/requestApproval', params: { threadId, turnId: currentTurn, itemId: 'cmd-1', command: 'rm -rf tmp', reason: 'needs approval', startedAtMs: 1 } });
    return;
  }
  if (approvalId !== null && message.id === approvalId) {
    log({ approvalDecision: message.result?.decision });
    send({ method: 'item/completed', params: { threadId, turnId: currentTurn, item: { id: 'cmd-1', type: 'commandExecution', command: 'rm -rf tmp', status: 'completed', aggregatedOutput: 'ok', exitCode: 0 } } });
    send({ method: 'item/completed', params: { threadId, turnId: currentTurn, item: { id: 'msg-1', type: 'agentMessage', text: 'approved answer' } } });
    send({ method: 'thread/tokenUsage/updated', params: { threadId, turnId: currentTurn, tokenUsage: { total: { totalTokens: 100, inputTokens: 60, cachedInputTokens: 10, cacheWriteInputTokens: 5, outputTokens: 20, reasoningOutputTokens: 2 }, last: { totalTokens: 100, inputTokens: 60, cachedInputTokens: 10, cacheWriteInputTokens: 5, outputTokens: 20, reasoningOutputTokens: 2 } } } });
    send({ method: 'turn/completed', params: { threadId, turn: { id: currentTurn, status: 'completed' } } });
    return;
  }
  if (questionId !== null && message.id === questionId) {
    log({ questionAnswers: message.result?.answers });
    send({ method: 'item/completed', params: { threadId, turnId: currentTurn, item: { id: 'msg-2', type: 'agentMessage', text: 'question answer' } } });
    send({ method: 'turn/completed', params: { threadId, turn: { id: currentTurn, status: 'completed' } } });
    return;
  }
});
`;
    writeFileSync(bin, script, 'utf-8');
    chmodSync(bin, 0o755);
    return { bin, argsFile, requestLog };
}

async function activatePlugin(
    dir: string,
    bin: string,
    extra: Record<string, unknown> = {},
    control: any = fakeControl().control,
): Promise<CodexPlugin> {
    const plugin = new CodexPlugin(control);
    await plugin.initialize(fakeContext({
        binPath: bin,
        model: 'opencode-go/gpt-6-luna',
        permissionMode: 'workspace-write',
        timeoutMs: 10000,
        secretGuard: false,
        approvalBridge: false,
        statePath: join(dir, 'state.json'),
        eventDir: join(dir, 'events'),
        ...extra,
    }));
    await plugin.onActivate();
    return plugin;
}

describe('Codex model helpers', () => {
    test('parses model refs and maps arguments', () => {
        expect(codexParseModel('opencode-go/gpt-6-luna')).toEqual({
            id: 'gpt-6-luna',
            providerID: 'opencode-go',
            variant: '',
        });
        expect(codexModelArg('opencode-go/gpt-6-luna')).toBe('opencode-go/gpt-6-luna');
        expect(codexModelArg('{"id":"gpt-6-luna","providerID":"opencode-go","variant":"high"}')).toBe('opencode-go/gpt-6-luna');
        expect(codexModelArg('{"id":"gpt-6.1-sol","providerID":"opencode"}')).toBe('opencode/gpt-6.1-sol');
        expect(codexModelArg('gpt-6-luna')).toBe('gpt-6-luna');
        expect(codexModelArg('')).toBe('');
        expect(codexEffortArg('high')).toBe('high');
        expect(codexEffortArg('off')).toBe('none');
        expect(codexEffortArg('bogus')).toBeUndefined();
        expect(normalizeCodexEffort('high')).toBe('high');
        expect(normalizeCodexEffort('off')).toBe('none');
        expect(normalizeCodexEffort('bogus')).toBe('low');
        expect(normalizeCodexEffort('')).toBe('low');
        expect(normalizeCodexPermissionMode('plan')).toBe('read-only');
        expect(normalizeCodexPermissionMode('full')).toBe('danger-full-access');
        expect(normalizeCodexPermissionMode('')).toBe('workspace-write');
    });

    test('builds secret guard permission profile args', () => {
        expect(codexPermissionProfileArgs('workspace-write', false)).toEqual(['--sandbox', 'workspace-write']);
        expect(codexPermissionProfileArgs('danger-full-access', true)).toEqual(['--sandbox', 'danger-full-access']);
        const guarded = codexPermissionProfileArgs('workspace-write', true);
        expect(guarded.slice(0, 3)).toEqual(['-c', 'default_permissions="durevcode-workspace"', '-c']);
        expect(guarded[3]).toContain('extends=":workspace"');
        expect(guarded[3]).toContain('"**/.env"="deny"');
        expect(guarded[3]).toContain('"**/.env.local"="deny"');
        expect(guarded[3]).not.toContain('.env.example');
        const plan = codexPermissionProfileArgs('read-only', true);
        expect(plan[1]).toBe('default_permissions="durevcode-readonly"');
        expect(plan[3]).toContain('extends=":read-only"');
    });

    test('filters Codex models', () => {
        expect(isCodexModel({ id: 'gpt-6-luna', name: 'GPT-6 Luna' })).toBe(true);
        expect(isCodexModel({ id: 'gpt-6.1-sol' })).toBe(true);
        expect(isCodexModel({ id: 'codex-mini' })).toBe(true);
        expect(isCodexModel({ id: 'o4-mini' })).toBe(true);
        expect(isCodexModel({ id: 'claude-haiku-5-5' })).toBe(false);
        expect(isCodexModel({ id: 'deepseek-v4.1-flash' })).toBe(false);
        expect(isCodexModel({ id: 'big-pickle' })).toBe(false);
    });

    test('child environments drop bot secrets and keep Codex keys', () => {
        const source = {
            PATH: '/usr/bin',
            HOME: '/home/tester',
            TELEGRAM_BOT_API_TOKEN: 'bot-secret',
            DUREVCODE_STATE_PATH: '/tmp/state.json',
            CLOUDRU_API_KEY: 'cloudru-secret',
            OPENCODE_SERVER_PASSWORD: 'opencode-password',
            OPENCODE_API_KEY: 'opencode-allowed',
            OPENCODE_CONSOLE_TOKEN: 'console-allowed',
            OPENAI_API_KEY: 'openai-allowed',
            CODEX_API_KEY: 'codex-allowed',
            CODEX_HOME: '/home/tester/.codex',
        };
        const env = codexChildEnv(undefined, source);
        expect(env.PATH).toBe('/usr/bin');
        expect(env.OPENCODE_API_KEY).toBe('opencode-allowed');
        expect(env.OPENCODE_CONSOLE_TOKEN).toBe('console-allowed');
        expect(env.OPENAI_API_KEY).toBe('openai-allowed');
        expect(env.CODEX_API_KEY).toBe('codex-allowed');
        expect(env.CODEX_HOME).toBe('/home/tester/.codex');
        expect(env.TELEGRAM_BOT_API_TOKEN).toBeUndefined();
        expect(env.DUREVCODE_STATE_PATH).toBeUndefined();
        expect(env.CLOUDRU_API_KEY).toBeUndefined();
        expect(env.OPENCODE_SERVER_PASSWORD).toBeUndefined();
    });
});

describe('Codex plugin', () => {
    test('runs prompts through codex exec --json and projects events', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'codex-test-'));
        const envFile = join(dir, 'env.txt');
        const { bin, argsFile, stdinFile } = fakeCodex(dir, `
  if (input === 'follow up') {
    send({ type: 'turn.started' });
    send({ type: 'item.completed', item: { id: 'm2', type: 'agent_message', text: 'Second answer' } });
    send({ type: 'turn.completed', usage: { input_tokens: 10, cached_input_tokens: 0, output_tokens: 5, reasoning_output_tokens: 0 } });
    return;
  }
  send({ type: 'thread.started', thread_id: 'thr-test-1' });
  send({ type: 'turn.started' });
  send({ type: 'item.started', item: { id: 'cmd1', type: 'command_execution', command: 'ls', aggregated_output: '', exit_code: null, status: 'in_progress' } });
  send({ type: 'item.completed', item: { id: 'cmd1', type: 'command_execution', command: 'ls', aggregated_output: 'a\\nb', exit_code: 0, status: 'completed' } });
  send({ type: 'item.completed', item: { id: 'todos', type: 'todo_list', items: [{ text: 'one', completed: true }, { text: 'two', completed: false }] } });
  send({ type: 'item.completed', item: { id: 'reason', type: 'reasoning', text: 'thinking' } });
  send({ type: 'item.completed', item: { id: 'msg1', type: 'agent_message', text: 'Hello from Codex' } });
  send({ type: 'item.completed', item: { id: 'file1', type: 'file_change', changes: [{ path: 'a.ts', kind: 'update' }], status: 'completed' } });
  send({ type: 'item.completed', item: { id: 'mcp1', type: 'mcp_tool_call', server: 'srv', tool: 'search', arguments: { q: 'x' }, result: { content: [{ type: 'text', text: 'ok' }] }, status: 'completed' } });
  send({ type: 'item.completed', item: { id: 'ws1', type: 'web_search', query: 'codex', results: [{ title: 'r' }] } });
  send({ type: 'turn.completed', usage: { input_tokens: 100, cached_input_tokens: 40, cache_write_input_tokens: 10, output_tokens: 20, reasoning_output_tokens: 5 } });
`, { envFile });
        const saved = {
            token: process.env.TELEGRAM_BOT_API_TOKEN,
            openai: process.env.OPENAI_API_KEY,
        };
        process.env.TELEGRAM_BOT_API_TOKEN = 'do-not-leak';
        process.env.OPENAI_API_KEY = 'openai-ok';
        const { control, rows } = fakeControl();
        const plugin = await activatePlugin(dir, bin, {}, control);
        try {
            expect(await plugin.health()).toBe(true);
            const models = await plugin.listModels();
            expect(models.map((model) => model.id)).toEqual(['gpt-6-luna', 'gpt-6.1-sol']);
            expect(await plugin.listProviders()).toEqual([{ id: 'opencode-console', name: 'OpenCode Console' }]);
            expect(await plugin.getModelLimit('gpt-6-luna')).toBe(1000000);

            const session = await plugin.createSession(dir);
            expect(session.id).toBe('ses_1');
            expect(await plugin.renameSession(session.id, 'Renamed')).toBe(true);
            expect((rows.get(session.id) as { title: string }).title).toBe('Renamed');
            expect(await plugin.setModel(session.id, { id: 'claude-haiku-5-5', providerID: 'opencode-go' })).toBe(false);
            expect(await plugin.setModel(session.id, { id: 'gpt-6-luna', providerID: 'opencode-go', variant: 'high' })).toBe(true);

            const live: any[] = [];
            const unsubscribe = plugin.subscribeEvents((event) => live.push(event));
            const receipt = await plugin.sendPrompt(session.id, 'hello');
            expect(receipt.admitted).toBe(true);
            expect(receipt.busy).toBe(false);
            expect(receipt.messageId).toBeTruthy();
            await waitFor(async () => (await plugin.readEvents(session.id)).some((entry) => entry.event.kind === 'step'));
            await waitFor(() => (plugin as unknown as { children: Map<string, unknown> }).children.size === 0);
            unsubscribe();

            const args = JSON.parse(readFileSync(argsFile, 'utf-8')) as string[];
            expect(args[0]).toBe('exec');
            expect(args).toContain('--json');
            expect(args.slice(args.indexOf('--model'), args.indexOf('--model') + 2)).toEqual(['--model', 'opencode-go/gpt-6-luna']);
            expect(args.slice(args.indexOf('--sandbox'), args.indexOf('--sandbox') + 2)).toEqual(['--sandbox', 'workspace-write']);
            expect(args).toContain('--skip-git-repo-check');
            expect(args.slice(args.indexOf('--color'), args.indexOf('--color') + 2)).toEqual(['--color', 'never']);
            expect(args.slice(args.indexOf('-C'), args.indexOf('-C') + 2)).toEqual(['-C', dir]);
            const approvalIndex = args.findIndex((arg, index) => arg === '-c' && args[index + 1] === 'approval_policy="never"');
            expect(approvalIndex).toBeGreaterThan(0);
            const effortIndex = args.findIndex((arg, index) => arg === '-c' && args[index + 1] === 'model_reasoning_effort="high"');
            expect(effortIndex).toBeGreaterThan(0);
            expect(args.includes('--effort')).toBe(false);
            expect(args.includes('resume')).toBe(false);
            expect(args.at(-1)).toBe('-');
            expect(readFileSync(stdinFile, 'utf-8')).toBe('hello');

            const envDump = readFileSync(envFile, 'utf-8');
            expect(envDump).toContain('OPENAI_API_KEY=openai-ok');
            expect(envDump).not.toContain('do-not-leak');

            const events = await plugin.readEvents(session.id);
            expect(events.some((entry) => entry.event.kind === 'text' && entry.event.text === 'Hello from Codex')).toBe(true);
            expect(events.some((entry) => entry.event.kind === 'reasoning' && entry.event.text === 'thinking')).toBe(true);
            expect(events.some((entry) => entry.event.kind === 'tool' && entry.event.tool === 'bash' && entry.event.status === 'running')).toBe(true);
            expect(events.some((entry) => entry.event.kind === 'tool' && entry.event.tool === 'bash' && entry.event.status === 'completed' && entry.event.output === 'a\nb')).toBe(true);
            expect(events.some((entry) => entry.event.kind === 'tool' && entry.event.tool === 'apply_patch' && entry.event.status === 'completed')).toBe(true);
            expect(events.some((entry) => entry.event.kind === 'files' && entry.event.files.includes('a.ts'))).toBe(true);
            expect(events.some((entry) => entry.event.kind === 'tool' && entry.event.tool === 'mcp__srv__search' && entry.event.output.includes('ok'))).toBe(true);
            expect(events.some((entry) => entry.event.kind === 'tool' && entry.event.tool === 'web_search' && entry.event.summary === 'codex')).toBe(true);
            const step = events.find((entry) => entry.event.kind === 'step');
            expect(step?.event).toMatchObject({ kind: 'step', finish: 'stop', tokensIn: 100, tokensOut: 20, tokens: 120 });
            expect(await plugin.readContextSnapshot(session.id)).toEqual({
                input: 50,
                output: 20,
                reasoning: 5,
                cacheRead: 40,
                cacheWrite: 10,
            });
            expect(await plugin.readTodos(session.id)).toEqual([
                { content: 'one', status: 'completed', priority: 'medium', position: 0 },
                { content: 'two', status: 'pending', priority: 'medium', position: 1 },
            ]);
            expect(await plugin.hasMessage(session.id, receipt.messageId!)).toBe(true);
            expect(plugin.eventStreamStatus()).toMatchObject({ transport: 'push', state: 'connected', lastEventType: 'message.part.updated' });
            expect(live.some((event) =>
                event.type === 'message.part.updated'
                && event.properties?.part?.type === 'text'
                && event.properties?.part?.text === 'Hello from Codex')).toBe(true);

            const second = await plugin.sendPrompt(session.id, 'follow up');
            expect(second.admitted).toBe(true);
            await waitFor(async () => (await plugin.readEvents(session.id)).filter((entry) => entry.event.kind === 'step').length >= 2);
            await waitFor(() => (plugin as unknown as { children: Map<string, unknown> }).children.size === 0);
            const secondArgs = JSON.parse(readFileSync(argsFile, 'utf-8')) as string[];
            expect(secondArgs.findIndex((arg, index) => arg === '-c' && secondArgs[index + 1] === 'approval_policy="never"')).toBeGreaterThan(0);
            const resumeIndex = secondArgs.indexOf('resume');
            expect(resumeIndex).toBeGreaterThan(0);
            expect(secondArgs.slice(resumeIndex, resumeIndex + 3)).toEqual(['resume', 'thr-test-1', '-']);
            expect(readFileSync(stdinFile, 'utf-8')).toBe('follow up');

            expect(await plugin.deleteSession(session.id)).toBe(true);
            expect(await plugin.getSession(session.id)).toBeNull();
            expect(await plugin.readEvents(session.id)).toEqual([]);
        } finally {
            await plugin.shutdown();
            for (const [key, value] of [
                ['TELEGRAM_BOT_API_TOKEN', saved.token],
                ['OPENAI_API_KEY', saved.openai],
            ] as Array<[string, string | undefined]>) {
                if (value === undefined) delete process.env[key];
                else process.env[key] = value;
            }
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('maps plan mode to read-only sandbox and persists state', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'codex-plan-'));
        const { bin, argsFile } = fakeCodex(dir, `
  send({ type: 'thread.started', thread_id: 'thr-plan-1' });
  send({ type: 'turn.started' });
  send({ type: 'item.completed', item: { id: 'm', type: 'agent_message', text: 'planned' } });
  send({ type: 'turn.completed', usage: { input_tokens: 5, cached_input_tokens: 0, output_tokens: 2, reasoning_output_tokens: 0 } });
`);
        const { control } = fakeControl();
        const plugin = await activatePlugin(dir, bin, {}, control);
        try {
            const session = await plugin.createSession(dir);
            expect(await plugin.setAgent(session.id, 'plan')).toBe(true);
            expect(await plugin.sendPrompt(session.id, 'plan task')).toMatchObject({ admitted: true });
            await waitFor(async () => (await plugin.readEvents(session.id)).some((entry) => entry.event.kind === 'step'));
            await waitFor(() => (plugin as unknown as { children: Map<string, unknown> }).children.size === 0);
            const args = JSON.parse(readFileSync(argsFile, 'utf-8')) as string[];
            expect(args.slice(args.indexOf('--sandbox'), args.indexOf('--sandbox') + 2)).toEqual(['--sandbox', 'read-only']);
            expect(args.findIndex((arg, index) => arg === '-c' && args[index + 1] === 'model_reasoning_effort="low"')).toBeGreaterThan(0);

            await plugin.shutdown();
            const reloaded = await activatePlugin(dir, bin, {}, control);
            try {
                const row = await reloaded.getSession(session.id);
                expect(row?.model).toBe('opencode-go/gpt-6-luna');
                expect(await reloaded.readEvents(session.id)).toHaveLength(2);
                expect(await reloaded.readContextSnapshot(session.id)).toEqual({
                    input: 5,
                    output: 2,
                    reasoning: 0,
                    cacheRead: 0,
                    cacheWrite: 0,
                });
            } finally {
                await reloaded.shutdown();
            }
        } finally {
            await plugin.shutdown();
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('uses configured default effort and lets a selected variant override it', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'codex-effort-'));
        const { bin, argsFile } = fakeCodex(dir, `
  send({ type: 'thread.started', thread_id: 'thr-effort-1' });
  send({ type: 'turn.started' });
  send({ type: 'item.completed', item: { id: 'm', type: 'agent_message', text: 'ok' } });
  send({ type: 'turn.completed', usage: { input_tokens: 5, cached_input_tokens: 0, output_tokens: 2, reasoning_output_tokens: 0 } });
`);
        const { control } = fakeControl();
        const plugin = await activatePlugin(dir, bin, { effort: 'medium' }, control);
        try {
            const session = await plugin.createSession(dir);
            expect(await plugin.sendPrompt(session.id, 'first')).toMatchObject({ admitted: true });
            await waitFor(async () => (await plugin.readEvents(session.id)).some((entry) => entry.event.kind === 'step'));
            await waitFor(() => (plugin as unknown as { children: Map<string, unknown> }).children.size === 0);
            const firstArgs = JSON.parse(readFileSync(argsFile, 'utf-8')) as string[];
            expect(firstArgs.findIndex((arg, index) => arg === '-c' && firstArgs[index + 1] === 'model_reasoning_effort="medium"')).toBeGreaterThan(0);

            expect(await plugin.setModel(session.id, { id: 'gpt-6-luna', providerID: 'opencode-go', variant: 'high' })).toBe(true);
            expect(await plugin.sendPrompt(session.id, 'second')).toMatchObject({ admitted: true });
            await waitFor(async () => (await plugin.readEvents(session.id)).filter((entry) => entry.event.kind === 'step').length >= 2);
            await waitFor(() => (plugin as unknown as { children: Map<string, unknown> }).children.size === 0);
            const secondArgs = JSON.parse(readFileSync(argsFile, 'utf-8')) as string[];
            expect(secondArgs.findIndex((arg, index) => arg === '-c' && secondArgs[index + 1] === 'model_reasoning_effort="high"')).toBeGreaterThan(0);
        } finally {
            await plugin.shutdown();
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('reports runtime status for doctor monitoring and records corrupt state', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'codex-monitor-'));
        try {
            const statePath = join(dir, 'state.json');
            const eventDir = join(dir, 'events');
            const codexHome = join(dir, 'codex-home');
            writeFileSync(statePath, '{broken', 'utf-8');
            const { bin } = fakeCodex(dir, `
  send({ type: 'thread.started', thread_id: 'thr-monitor-1' });
  send({ type: 'turn.started' });
  send({ type: 'turn.completed', usage: { input_tokens: 1, cached_input_tokens: 0, output_tokens: 1, reasoning_output_tokens: 0 } });
`);
            const { control } = fakeControl();
            const plugin = await activatePlugin(dir, bin, { statePath, eventDir, codexHome }, control);
            try {
                const corrupt = plugin.runtimeStatus();
                expect(corrupt.stateError).toBeTruthy();
                expect(corrupt.statePath).toBe(statePath);
                expect(corrupt.eventDir).toBe(eventDir);
                expect(corrupt.codexHome).toBe(codexHome);
                expect(corrupt.sessions).toBe(0);
                expect(corrupt.activeRuns).toBe(0);
                const session = await plugin.createSession(dir);
                const receipt = await plugin.sendPrompt(session.id, 'hello');
                expect(receipt.admitted).toBe(true);
                await waitFor(() => {
                    const status = plugin.runtimeStatus();
                    return status.activeRuns === 0 && status.eventStream.lastEventAt > 0;
                });
                const status = plugin.runtimeStatus();
                expect(status.stateError).toBeNull();
                expect(status.lastError).toBeNull();
                expect(status.sessions).toBe(1);
                expect(status.eventStream.transport).toBe('push');
                expect(status.eventStream.state).toBe('connected');
                expect(status.lastActivity).toBeGreaterThan(0);
            } finally {
                await plugin.shutdown();
            }
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('reports turn failures, timeouts and interrupts', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'codex-errors-'));
        const { bin } = fakeCodex(dir, `
  if (input === 'fail') {
    send({ type: 'thread.started', thread_id: 'thr-err-1' });
    send({ type: 'turn.started' });
    send({ type: 'error', message: 'reconnecting' });
    send({ type: 'turn.failed', error: { message: 'quota exceeded' } });
    return;
  }
  send({ type: 'thread.started', thread_id: 'thr-err-2' });
  send({ type: 'turn.started' });
  send({ type: 'item.completed', item: { id: 'm', type: 'agent_message', text: 'working' } });
  await sleep(10000);
`);
        const { control } = fakeControl();
        const plugin = await activatePlugin(dir, bin, { timeoutMs: 3000 }, control);
        try {
            const session = await plugin.createSession(dir);
            const live: any[] = [];
            plugin.subscribeEvents((event) => live.push(event));
            const receipt = await plugin.sendPrompt(session.id, 'fail');
            expect(receipt.admitted).toBe(true);
            await waitFor(async () => (await plugin.readEvents(session.id)).some((entry) => entry.event.kind === 'step'));
            await waitFor(() => (plugin as unknown as { children: Map<string, unknown> }).children.size === 0);
            expect(live.some((event) => event.type === 'session.error' && String(event.properties?.error?.message).includes('quota exceeded'))).toBe(true);
            const failed = await plugin.readEvents(session.id);
            expect(failed.some((entry) => entry.event.kind === 'step' && entry.event.finish === 'error')).toBe(true);

            const hangReceipt = await plugin.sendPrompt(session.id, 'hang');
            expect(hangReceipt.admitted).toBe(true);
            await waitFor(async () => (await plugin.readEvents(session.id)).some((entry) => entry.event.kind === 'text' && entry.event.text === 'working'));
            expect(await plugin.interruptSession(session.id)).toBe(true);
            expect(await plugin.interruptSession(session.id)).toBe(false);
            await waitFor(() => (plugin as unknown as { children: Map<string, unknown> }).children.size === 0);

            const timeoutReceipt = await plugin.sendPrompt(session.id, 'hang again');
            expect(timeoutReceipt.admitted).toBe(true);
            await waitFor(async () => (await plugin.readEvents(session.id)).filter((entry) => entry.event.kind === 'step' && entry.event.finish === 'error').length >= 3, 6000);
            await waitFor(() => (plugin as unknown as { children: Map<string, unknown> }).children.size === 0, 6000);
            expect(live.some((event) => event.type === 'session.error' && String(event.properties?.error?.message).includes('timed out'))).toBe(true);
        } finally {
            await plugin.shutdown();
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('bridges approvals and questions through codex app-server', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'codex-app-server-'));
        const { bin, argsFile, requestLog } = fakeCodexAppServer(dir);
        const { control } = fakeControl();
        const plugin = await activatePlugin(dir, bin, { approvalBridge: true, secretGuard: true }, control);
        try {
            const session = await plugin.createSession(dir);
            const receipt = await plugin.sendPrompt(session.id, 'run command');
            expect(receipt.admitted).toBe(true);
            await waitFor(async () => (await plugin.listPermissions(session.id)).length === 1);
            const pending = (await plugin.listPermissions(session.id))[0];
            expect(pending.action).toBe('bash');
            expect(pending.resources).toEqual(['rm -rf tmp']);
            expect(await plugin.replyPermission(session.id, pending.id, 'always')).toBe(true);
            expect(await plugin.replyPermission(session.id, pending.id, 'once')).toBe(false);
            await waitFor(async () => (await plugin.readEvents(session.id)).some((entry) => entry.event.kind === 'text' && entry.event.text === 'approved answer'));
            await waitFor(() => (plugin as unknown as { children: Map<string, unknown> }).children.size === 0);
            const events = await plugin.readEvents(session.id);
            expect(events.some((entry) => entry.event.kind === 'tool' && entry.event.tool === 'bash' && entry.event.status === 'completed' && entry.event.output === 'ok')).toBe(true);
            const step = events.find((entry) => entry.event.kind === 'step');
            expect(step?.event).toMatchObject({ finish: 'stop', tokensIn: 60, tokensOut: 20 });
            expect(await plugin.readContextSnapshot(session.id)).toEqual({
                input: 45,
                output: 20,
                reasoning: 2,
                cacheRead: 10,
                cacheWrite: 5,
            });
            const spawnArgs = JSON.parse(readFileSync(argsFile, 'utf-8')) as string[];
            expect(spawnArgs[0]).toBe('app-server');
            expect(spawnArgs).toContain('default_permissions="durevcode-workspace"');
            expect(spawnArgs[1]).toBe('--stdio');
            const logged = readFileSync(requestLog, 'utf-8').trim().split('\n').map((line) => JSON.parse(line));
            const threadStart = logged.find((entry) => entry.method === 'thread/start');
            expect(threadStart.params.sandbox).toBeUndefined();
            expect(threadStart.params.approvalPolicy).toBe('on-request');
            const turnStart = logged.find((entry) => entry.method === 'turn/start');
            expect(turnStart.params.input[0]).toEqual({ type: 'text', text: 'run command', text_elements: [] });
            expect(logged.some((entry) => entry.approvalDecision === 'acceptForSession')).toBe(true);

            const questionReceipt = await plugin.sendPrompt(session.id, 'ask');
            expect(questionReceipt.admitted).toBe(true);
            await waitFor(async () => (await plugin.listQuestions(session.id)).length === 1);
            const question = (await plugin.listQuestions(session.id))[0];
            expect(question.questions[0].question).toBe('Pick one');
            expect(question.questions[0].options.map((option) => option.label)).toEqual(['A', 'B']);
            expect(await plugin.replyQuestion(session.id, question.id, [['B']])).toBe(true);
            await waitFor(async () => (await plugin.readEvents(session.id)).some((entry) => entry.event.kind === 'text' && entry.event.text === 'question answer'));
            await waitFor(() => (plugin as unknown as { children: Map<string, unknown> }).children.size === 0);
            const after = readFileSync(requestLog, 'utf-8').trim().split('\n').map((line) => JSON.parse(line));
            expect(after.some((entry) => entry.method === 'thread/resume' && entry.params.threadId === 'thr-app-1')).toBe(true);
            expect(after.some((entry) => entry.questionAnswers?.q1?.answers?.[0] === 'B')).toBe(true);
        } finally {
            await plugin.shutdown();
            rmSync(dir, { recursive: true, force: true });
        }
    });


    test('mirrors external Codex rollouts and subagent transcripts', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'codex-watch-'));
        const sessionsDir = join(dir, 'sessions', '2026', '12', '17');
        mkdirSync(sessionsDir, { recursive: true });
        const { bin } = fakeCodex(dir, 'return;');
        const { control } = fakeControl();
        const plugin = await activatePlugin(dir, bin, {
            watchExternal: true,
            sessionsDir: join(dir, 'sessions'),
            watchRoot: dir,
            watchPollMs: 150,
            watchBackfillMinutes: 0,
        }, control);
        try {
            const sessionId = '01a284a0-aaaa-7bbb-8ccc-1234567890ab';
            const rollout = join(sessionsDir, 'rollout-external.jsonl');
            const lines = [
                { timestamp: new Date().toISOString(), ordinal: 0, type: 'session_meta', payload: { id: sessionId, session_id: sessionId, cwd: dir, originator: 'codex_cli_rs', source: 'cli', model: 'opencode-go/gpt-6-luna' } },
                { timestamp: new Date().toISOString(), ordinal: 1, type: 'event_msg', payload: { type: 'task_started', turn_id: 't1' } },
                { timestamp: new Date().toISOString(), ordinal: 2, type: 'event_msg', payload: { type: 'item_completed', item: { type: 'UserMessage', id: 'u1', content: [{ type: 'text', text: 'fix the bug' }] } } },
                { timestamp: new Date().toISOString(), ordinal: 3, type: 'event_msg', payload: { type: 'item_completed', item: { type: 'CommandExecution', id: 'c1', command: ['/bin/bash', '-lc', 'ls'], aggregated_output: 'a.txt\n', exit_code: 0, status: 'completed' } } },
                { timestamp: new Date().toISOString(), ordinal: 4, type: 'event_msg', payload: { type: 'item_completed', item: { type: 'AgentMessage', id: 'm1', content: [{ type: 'Text', text: 'fixed' }] } } },
                { timestamp: new Date().toISOString(), ordinal: 5, type: 'event_msg', payload: { type: 'token_count', info: { last_token_usage: { input_tokens: 100, cached_input_tokens: 20, cache_write_input_tokens: 5, output_tokens: 10, reasoning_output_tokens: 1 } } } },
                { timestamp: new Date().toISOString(), ordinal: 6, type: 'event_msg', payload: { type: 'task_complete', turn_id: 't1' } },
            ];
            writeFileSync(rollout, lines.map((line) => JSON.stringify(line)).join('\n') + '\n', 'utf-8');
            await waitFor(async () => (await plugin.readEvents(sessionId)).some((entry) => entry.event.kind === 'text' && entry.event.text === 'fixed'));
            const events = await plugin.readEvents(sessionId);
            expect(events.some((entry) => entry.event.kind === 'user' && entry.event.text === 'fix the bug')).toBe(true);
            expect(events.some((entry) => entry.event.kind === 'tool' && entry.event.tool === 'bash' && entry.event.status === 'completed' && entry.event.output === 'a.txt\n')).toBe(true);
            expect(events.some((entry) => entry.event.kind === 'step' && entry.event.finish === 'stop')).toBe(true);
            expect(await plugin.readContextSnapshot(sessionId)).toEqual({ input: 75, output: 10, reasoning: 1, cacheRead: 20, cacheWrite: 5 });
            const rows = await plugin.listSessions(dir, 10);
            const external = rows.find((row) => row.id === sessionId);
            expect(external?.external).toBe(true);
            expect((await plugin.getSession(sessionId))?.external).toBe(true);
            expect(plugin.watcherStatus()?.files).toBe(1);

            const ownSessionId = '01a284a0-ffff-7bbb-8ccc-abcdefabcdef';
            writeFileSync(join(sessionsDir, 'rollout-own.jsonl'), JSON.stringify({ timestamp: new Date().toISOString(), ordinal: 0, type: 'session_meta', payload: { id: ownSessionId, session_id: ownSessionId, cwd: dir, originator: 'durevcode' } }) + '\n' + JSON.stringify({ timestamp: new Date().toISOString(), ordinal: 1, type: 'event_msg', payload: { type: 'item_completed', item: { type: 'AgentMessage', id: 'm2', content: [{ type: 'Text', text: 'own' }] } } }) + '\n', 'utf-8');
            await new Promise((resolve) => setTimeout(resolve, 400));
            expect(await plugin.readEvents(ownSessionId)).toEqual([]);

            const childId = '01a284a0-cccc-7bbb-8ccc-000000000001';
            const childRollout = join(sessionsDir, 'rollout-child.jsonl');
            writeFileSync(childRollout, JSON.stringify({ timestamp: new Date().toISOString(), ordinal: 0, type: 'session_meta', payload: { id: childId, session_id: childId, cwd: dir, originator: 'codex_cli_rs', parent_thread_id: sessionId, thread_source: 'subagent' } }) + '\n' + JSON.stringify({ timestamp: new Date().toISOString(), ordinal: 1, type: 'event_msg', payload: { type: 'item_completed', item: { type: 'AgentMessage', id: 'm3', content: [{ type: 'Text', text: 'child result' }] } } }) + '\n', 'utf-8');
            await waitFor(async () => (await plugin.readEvents(childId)).some((entry) => entry.event.kind === 'text' && entry.event.text === 'child result'));
            const childRow = await plugin.getSession(childId);
            expect(childRow).toMatchObject({ id: childId, parent_id: sessionId, external: true });
            expect(await plugin.deleteSession(sessionId)).toBe(true);
        } finally {
            await plugin.shutdown();
            rmSync(dir, { recursive: true, force: true });
        }
    });

});
