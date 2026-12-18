import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { zstdCompressSync } from 'node:zlib';
import {
    DSEEK_SECRET_GUARD_PLUGIN_ID,
    DseekPlugin,
    dseekChildEnv,
    dseekModelRoute,
    dseekParseModel,
    dseekReasoningEffort,
    dseekReasoningPatchRow,
    dseekSecretGuardPatchRow,
    dseekSecretGuardPluginSource,
    dseekRagPatchRow,
} from '../src/index.js';
import { decodeDseekSessionFile } from '../src/watcher.js';

function writeZstdSession(dir: string, sessionId: string, lines: string[], compressed = true): string {
    const sessionDir = join(dir, sessionId);
    mkdirSync(sessionDir, { recursive: true });
    const file = join(sessionDir, compressed ? 'session.v4.jsonl.zstd' : 'session.v4.jsonl');
    const payload = Buffer.from(`${lines.join('\n')}\n`, 'utf-8');
    if (!compressed) {
        writeFileSync(file, payload);
        return file;
    }
    const chunks: Buffer[] = [];
    for (let index = 0; index < lines.length; index += 20) {
        chunks.push(zstdCompressSync(Buffer.from(`${lines.slice(index, index + 20).join('\n')}\n`, 'utf-8')));
    }
    writeFileSync(file, Buffer.concat(chunks));
    return file;
}

function fakeControl() {
    const rows = new Map<string, any>();
    const models = [
        { id: 'deepseek-v4.1-flash', providerID: 'opencode-go', name: 'DeepSeek V4.1 Flash', variants: [{ id: 'max' }], cost: [{ input: 1, output: 2 }] },
        { id: 'deepseek-v4.1-flash-free', providerID: 'opencode', name: 'DeepSeek Free', variants: [{ id: 'low' }], cost: [{ input: 0, output: 0 }] },
        { id: 'claude-haiku-5-5', providerID: 'opencode-go', name: 'Claude Haiku 5.5' },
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
    throw new Error('timed out waiting for fake DeepSeek Harness output');
}

function fakeDsh(
    dir: string,
    scenario: string,
    options?: { envFile?: string; logFile?: string; argsFile?: string },
) {
    const bin = join(dir, 'fake-dsh.cjs');
    const logFile = options?.logFile ?? join(dir, 'rpc.jsonl');
    const envFile = options?.envFile ?? '';
    const argsFile = options?.argsFile ?? '';
    const script = `#!/usr/bin/env node
const fs = require('fs');
if (process.argv.includes('--version')) {
  process.stdout.write('0.2.2-fake\\n');
  process.exit(0);
}
if (${JSON.stringify(argsFile)}) {
  fs.writeFileSync(${JSON.stringify(argsFile)}, JSON.stringify(process.argv.slice(2)));
}
if (${JSON.stringify(envFile)}) {
  fs.writeFileSync(${JSON.stringify(envFile)}, Object.entries(process.env).map(([k, v]) => k + '=' + v).join('\\n'));
}
const LOG = ${JSON.stringify(logFile)};
function log(value) { fs.appendFileSync(LOG, JSON.stringify(value) + '\\n'); }
function send(value) { process.stdout.write(JSON.stringify(value) + '\\n'); }
let buffer = '';
function emit(sessionId, type, data, seq, time) {
  send({
    jsonrpc: '2.0',
    method: 'session.event',
    params: {
      sessionId,
      event: { type, seq, time: time === undefined ? Date.now() : time, data },
    },
  });
}
function notify(method, params) {
  send({ jsonrpc: '2.0', method, params });
}
const serverPending = new Map();
let serverNextId = 1000;
function serverRequest(method, params) {
  const id = serverNextId++;
  return new Promise((resolve) => {
    serverPending.set(id, resolve);
    send({ jsonrpc: '2.0', id, method, params });
  });
}
let waitResolve = null;
let waiting = false;
function completeWait() {
  if (waitResolve) {
    const resolve = waitResolve;
    waitResolve = null;
    resolve();
  } else {
    waiting = true;
  }
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function scenario(msg, promptText, sid) {
${scenario}
}
async function handle(frame) {
  log(frame);
  if (frame.id !== undefined && frame.method === undefined) {
    const resolver = serverPending.get(frame.id);
    if (resolver) {
      serverPending.delete(frame.id);
      resolver(frame.result);
    }
    return;
  }
  if (frame.method === 'initialize') {
    send({ jsonrpc: '2.0', id: frame.id, result: { serverInfo: { name: 'deepseek-harness-sdk-runtime', version: '0.0.1' } } });
    return;
  }
  if (frame.method === 'session/resume') {
    send({ jsonrpc: '2.0', id: frame.id, result: {} });
    return;
  }
  if (frame.method === 'session/prompt') {
    const block = (frame.params.contentBlocks || []).find((item) => item.type === 'text');
    const sid = frame.params.sessionId;
    send({ jsonrpc: '2.0', id: frame.id, result: { messageId: 'msg_' + frame.id } });
    setTimeout(() => {
      Promise.resolve(scenario(frame, block ? block.text : '', sid)).catch((error) => {
        process.stderr.write(String(error && error.stack ? error.stack : error) + '\\n');
        process.exit(1);
      });
    }, 10);
    return;
  }
  if (frame.method === 'session/wait') {
    if (waiting) {
      waiting = false;
      send({ jsonrpc: '2.0', id: frame.id, result: {} });
    } else {
      waitResolve = () => send({ jsonrpc: '2.0', id: frame.id, result: {} });
    }
    return;
  }
  if (frame.method === 'shutdown') {
    send({ jsonrpc: '2.0', id: frame.id, result: {} });
    setTimeout(() => process.exit(0), 10);
    return;
  }
  send({ jsonrpc: '2.0', id: frame.id, error: { code: -32601, message: 'unknown method' } });
}
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  let index;
  while ((index = buffer.indexOf('\\n')) >= 0) {
    const line = buffer.slice(0, index).trim();
    buffer = buffer.slice(index + 1);
    if (!line) continue;
    try {
      void handle(JSON.parse(line));
    } catch (error) {
      process.stderr.write(String(error) + '\\n');
    }
  }
});
`;
    writeFileSync(bin, script, 'utf-8');
    chmodSync(bin, 0o755);
    return { bin, logFile };
}

function readRpc(logFile: string): Array<Record<string, any>> {
    if (!existsSync(logFile)) return [];
    return readFileSync(logFile, 'utf-8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
}

async function activatePlugin(
    dir: string,
    bin: string,
    extra: Record<string, unknown> = {},
    control: any = fakeControl().control,
): Promise<DseekPlugin> {
    const plugin = new DseekPlugin(control);
    await plugin.initialize(fakeContext({
        binPath: bin,
        profile: 'sdk',
        model: 'opencode-go/deepseek-v4.1-flash',
        permissionMode: 'workspace-write',
        timeoutMs: 10000,
        permissionTimeoutMs: 10000,
        statePath: join(dir, 'state.json'),
        eventDir: join(dir, 'events'),
        dshHome: join(dir, 'dsh-home'),
        ...extra,
    }));
    await plugin.onActivate();
    return plugin;
}

describe('DeepSeek Harness model helpers', () => {
    test('maps models to DeepSeek Harness routes', () => {
        expect(dseekParseModel('opencode-go/deepseek-v4.1-flash')).toEqual({
            id: 'deepseek-v4.1-flash',
            providerID: 'opencode-go',
            variant: '',
        });
        expect(dseekModelRoute('opencode-go/deepseek-v4.1-flash')).toEqual({
            provider: 'opencode-go',
            model: 'opencode-go/deepseek-v4.1-flash',
        });
        expect(dseekModelRoute('{"id":"deepseek-v4.1-flash","providerID":"opencode-go","variant":"max"}')).toEqual({
            provider: 'opencode-go',
            model: 'opencode-go/deepseek-v4.1-flash',
        });
        expect(dseekModelRoute('{"id":"deepseek-v4.1-flash-free","providerID":"opencode"}')).toEqual({
            provider: 'opencode',
            model: 'deepseek-v4.1-flash-free',
        });
        expect(dseekModelRoute('opencode/deepseek-v4.1-flash-free')).toEqual({
            provider: 'opencode',
            model: 'deepseek-v4.1-flash-free',
        });
        expect(dseekModelRoute('')).toBeNull();
        expect(dseekReasoningEffort('max')).toBe('max');
        expect(dseekReasoningEffort('none')).toBe('off');
        expect(dseekReasoningEffort('bogus')).toBeUndefined();
    });

    test('adds reasoning efforts to the OpenCode Console DSH route patch', () => {
        const homePatch = [
            '# opencode-console:start',
            '- {"insert":[{"id":"opencode-console","name":"plugin.js"}]}',
            `- ${JSON.stringify({
                id: 'llm-pi-ai',
                name: '@deepseek-ai/dsh-llm-pi-ai',
                config: {
                    providers: {
                        'opencode-go': {
                            displayName: 'OpenCode Go',
                            api: 'anthropic-messages',
                            baseURL: 'https://opencode.ai/inference/anthropic',
                            models: [
                                { id: 'opencode-go/deepseek-v4.1-flash', name: 'DeepSeek V4.1 Flash' },
                                { id: 'opencode-go/claude-haiku-5-5', name: 'Claude Haiku 5.5' },
                                { id: 'opencode-go/custom', name: 'Custom', reasoningEfforts: { high: 'high' } },
                            ],
                        },
                    },
                },
            })}`,
            '# opencode-console:end',
        ].join('\n');
        const row = dseekReasoningPatchRow(homePatch, [
            {
                id: 'deepseek-v4.1-flash',
                providerID: 'opencode-go',
                variants: [{ id: 'none' }, { id: 'low' }, { id: 'high' }, { id: 'max' }],
            },
            { id: 'claude-haiku-5-5', providerID: 'opencode-go', variants: [{ id: 'low' }, { id: 'high' }] },
            { id: 'custom', providerID: 'opencode-go', variants: [{ id: 'max' }] },
        ]);
        expect(row).toMatchObject({
            id: 'llm-pi-ai',
            config: {
                providers: {
                    'opencode-go': {
                        models: [
                            { reasoningEfforts: { off: null, low: 'low', high: 'high', max: 'max' } },
                            { reasoningEfforts: { low: 'low', high: 'high' } },
                            { reasoningEfforts: { high: 'high' } },
                        ],
                    },
                },
            },
        });
        expect(dseekReasoningPatchRow('[]', [{ id: 'deepseek-v4.1-flash', providerID: 'opencode-go', variants: [{ id: 'max' }] }])).toBeNull();
    });

    test('child environments drop bot secrets and keep DeepSeek Harness keys', () => {
        const source = {
            PATH: '/usr/bin',
            HOME: '/home/tester',
            TELEGRAM_BOT_API_TOKEN: 'bot-secret',
            DUREVCODE_STATE_PATH: '/tmp/state.json',
            CLOUDRU_API_KEY: 'cloudru-secret',
            GIGACHAT_API_KEY: 'gigachat-secret',
            HUGGINGFACE_API_KEY: 'hf-secret',
            OPENAI_API_KEY: 'openai-secret',
            OPENCODE_SERVER_PASSWORD: 'opencode-password',
            OPENCODE_API_KEY: 'opencode-allowed',
            OPENCODE_CONSOLE_TOKEN: 'console-allowed',
            DEEPSEEK_API_KEY: 'deepseek-allowed',
            DSH_HOME: '/home/tester/.dsh',
            DSH_PERMISSION_MODE: 'read-only',
            FAKE_DSH_FLAG: 'kept',
        };
        const env = dseekChildEnv(undefined, source);
        expect(env.PATH).toBe('/usr/bin');
        expect(env.DSH_HOME).toBe('/home/tester/.dsh');
        expect(env.DSH_PERMISSION_MODE).toBe('read-only');
        expect(env.OPENCODE_CONSOLE_TOKEN).toBe('console-allowed');
        expect(env.OPENCODE_API_KEY).toBe('opencode-allowed');
        expect(env.DEEPSEEK_API_KEY).toBe('deepseek-allowed');
        expect(env.FAKE_DSH_FLAG).toBe('kept');
        expect(env.TELEGRAM_BOT_API_TOKEN).toBeUndefined();
        expect(env.DUREVCODE_STATE_PATH).toBeUndefined();
        expect(env.CLOUDRU_API_KEY).toBeUndefined();
        expect(env.GIGACHAT_API_KEY).toBeUndefined();
        expect(env.HUGGINGFACE_API_KEY).toBeUndefined();
        expect(env.OPENAI_API_KEY).toBeUndefined();
        expect(env.OPENCODE_SERVER_PASSWORD).toBeUndefined();
    });
});

describe('DeepSeek Harness plugin', () => {
    test('runs prompts through the SDK runtime and projects events', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'dseek-test-'));
        const envFile = join(dir, 'env.txt');
        const argsFile = join(dir, 'argv.json');
        const dshHome = join(dir, 'dsh-home');
        mkdirSync(dshHome, { recursive: true });
        writeFileSync(join(dshHome, 'cordis.patch.yml'), `- ${JSON.stringify({
            id: 'llm-pi-ai',
            name: '@deepseek-ai/dsh-llm-pi-ai',
            config: {
                providers: {
                    'opencode-go': {
                        api: 'anthropic-messages',
                        models: [{ id: 'opencode-go/deepseek-v4.1-flash', name: 'DeepSeek V4.1 Flash' }],
                    },
                },
            },
        })}\n`, 'utf-8');
        const { bin, logFile } = fakeDsh(dir, `
  if (promptText === 'again') {
    emit(sid, 'assistant/message', {
      turn: 2,
      step: 1,
      message: { id: 'a2', role: 'assistant', content: [{ type: 'text', text: 'Second answer' }], source: { kind: 'model', provider: 'opencode-go', model: 'opencode-go/deepseek-v4.1-flash' } },
      stream: [],
    }, 20);
    emit(sid, 'turn/end', { turn: 2, reason: { kind: 'completed' } }, 21);
    completeWait();
    return;
  }
  emit(sid, 'user/message', {
    id: 'u1',
    role: 'user',
    content: [{ type: 'text', text: 'hello' }],
    source: { kind: 'user' },
  }, 1);
  emit(sid, 'user/message', {
    id: 'ctx1',
    role: 'user',
    content: [{ type: 'text', text: 'injected context' }],
    source: { kind: 'context' },
  }, 2);
  emit(sid, 'assistant/message', {
    turn: 1,
    step: 1,
    message: {
      id: 'a1',
      role: 'assistant',
      content: [
        { type: 'reasoning', text: 'thinking hard' },
        { type: 'text', text: 'Hello from DSH' },
        { type: 'tool-call', id: 'c1', name: 'read', arguments: '{"path":"x"}' },
      ],
      source: { kind: 'model', provider: 'opencode-go', model: 'opencode-go/deepseek-v4.1-flash' },
    },
    stream: [],
    usage: { inputTokens: 10, outputTokens: 5, reasoningTokens: 2, cacheReadTokens: 3, cacheWriteTokens: 1 },
  }, 3);
  emit(sid, 'tool/call', { turn: 1, step: 1, callId: 'c1', name: 'read', arguments: '{"path":"x"}' }, 4);
  emit(sid, 'tool/result', {
    turn: 1,
    step: 1,
    message: { id: 't1', role: 'tool', toolCallId: 'c1', content: [{ type: 'text', text: 'file body' }] },
  }, 5);
  emit(sid, 'tool/call', { turn: 1, step: 1, callId: 'c2', name: 'bash', arguments: '{"command":"false"}' }, 6);
  emit(sid, 'tool/result', {
    turn: 1,
    step: 1,
    message: { id: 't2', role: 'tool', toolCallId: 'c2', isError: true, content: [{ type: 'text', text: 'boom' }] },
    error: { name: 'ToolError', code: 'FAILED', reason: 'boom' },
  }, 7);
  emit(sid, 'turn/end', { turn: 1, reason: { kind: 'completed' } }, 8);
  completeWait();
`, { envFile, argsFile });
        const saved = {
            token: process.env.TELEGRAM_BOT_API_TOKEN,
            consoleToken: process.env.OPENCODE_CONSOLE_TOKEN,
            password: process.env.OPENCODE_SERVER_PASSWORD,
        };
        process.env.TELEGRAM_BOT_API_TOKEN = 'do-not-leak';
        process.env.OPENCODE_CONSOLE_TOKEN = 'console-ok';
        process.env.OPENCODE_SERVER_PASSWORD = 'pw-secret';
        const { control, rows } = fakeControl();
        const plugin = await activatePlugin(dir, bin, {}, control);
        try {
            expect(await plugin.health()).toBe(true);
            const models = await plugin.listModels();
            expect(models.map((model) => model.id)).toEqual([
                'deepseek-v4.1-flash',
                'deepseek-v4.1-flash-free',
                'claude-haiku-5-5',
            ]);
            expect(models.map((model) => model.variants)).toEqual([
                [{ id: 'max' }],
                [{ id: 'low' }],
                undefined,
            ]);
            expect(await plugin.listProviders()).toEqual([{ id: 'opencode-console', name: 'OpenCode Console' }]);
            expect(await plugin.getModelLimit('deepseek-v4.1-flash')).toBe(1000000);

            const session = await plugin.createSession(dir);
            expect(session.id).toBe('ses_1');
            expect(await plugin.renameSession(session.id, 'Renamed')).toBe(true);
            expect((rows.get(session.id) as { title: string }).title).toBe('Renamed');
            expect(await plugin.setModel(session.id, {
                id: 'claude-haiku-5-5',
                providerID: 'opencode-go',
                variant: 'low',
            })).toBe(true);
            expect(await plugin.setModel(session.id, {
                id: 'deepseek-v4.1-flash',
                providerID: 'opencode-go',
                variant: 'max',
            })).toBe(true);

            const live: any[] = [];
            const unsubscribe = plugin.subscribeEvents((event) => live.push(event));
            const receipt = await plugin.sendPrompt(session.id, 'hello');
            expect(receipt.admitted).toBe(true);
            expect(receipt.busy).toBe(false);
            expect(receipt.messageId).toBeTruthy();
            await waitFor(async () => (await plugin.readEvents(session.id)).some((entry) => entry.event.kind === 'step'));
            await waitFor(() => (plugin as unknown as { runs: Map<string, unknown> }).runs.size === 0);
            unsubscribe();

            const first = readRpc(logFile);
            const initialize = first.find((frame) => frame.method === 'initialize');
            expect(initialize?.params).toMatchObject({
                cwd: dir,
                provider: 'opencode-go',
                model: 'opencode-go/deepseek-v4.1-flash',
                reasoningEffort: 'max',
                approvalRequests: true,
                capabilities: { userQuestions: true },
            });
            const argv = JSON.parse(readFileSync(argsFile, 'utf-8')) as string[];
            const patchIndex = argv.indexOf('--patch');
            expect(patchIndex).toBeGreaterThan(0);
            const patchRows = JSON.parse(readFileSync(argv[patchIndex + 1], 'utf-8')) as Array<Record<string, any>>;
            const patch = patchRows.find((row) => row.id === 'llm-pi-ai');
            expect(patch?.id).toBe('llm-pi-ai');
            expect(patch?.config.providers['opencode-go'].models[0].reasoningEfforts).toEqual({ max: 'max' });
            const guardRow = patchRows.find((row) => Array.isArray(row.insert));
            expect(guardRow?.insert[0]).toMatchObject({ id: DSEEK_SECRET_GUARD_PLUGIN_ID });
            const guardPath = guardRow?.insert[0].name as string;
            expect(existsSync(guardPath)).toBe(true);
            expect(readFileSync(guardPath, 'utf-8')).toBe(dseekSecretGuardPluginSource());
            expect(readFileSync(guardPath, 'utf-8')).toContain('.env.example');
            expect(readFileSync(guardPath, 'utf-8')).toContain('tools/pre-execute');
            const promptFrame = first.find((frame) => frame.method === 'session/prompt');
            expect(promptFrame?.params).toEqual({
                sessionId: expect.any(String),
                contentBlocks: [{ type: 'text', text: 'hello' }],
            });
            expect(first.some((frame) => frame.method === 'session/resume')).toBe(false);
            expect(first.some((frame) => frame.method === 'session/wait')).toBe(true);
            expect(first.some((frame) => frame.method === 'shutdown')).toBe(true);

            const envDump = readFileSync(envFile, 'utf-8');
            expect(envDump).toContain('OPENCODE_CONSOLE_TOKEN=console-ok');
            expect(envDump).not.toContain('do-not-leak');
            expect(envDump).not.toContain('pw-secret');
            expect(envDump).toContain('DSH_PERMISSION_MODE=workspace-write');

            const events = await plugin.readEvents(session.id);
            const users = events.filter((entry) => entry.event.kind === 'user');
            expect(users).toHaveLength(1);
            expect(users[0].event).toMatchObject({ kind: 'user', text: 'hello' });
            expect(events.some((entry) => entry.event.kind === 'reasoning' && entry.event.text === 'thinking hard')).toBe(true);
            expect(events.some((entry) => entry.event.kind === 'text' && entry.event.text === 'Hello from DSH')).toBe(true);
            const tools = events.filter((entry) => entry.event.kind === 'tool');
            expect(tools.some((entry) => entry.event.kind === 'tool' && entry.event.tool === 'read' && entry.event.status === 'running')).toBe(true);
            expect(tools.some((entry) => entry.event.kind === 'tool' && entry.event.tool === 'read' && entry.event.status === 'completed' && entry.event.output === 'file body')).toBe(true);
            expect(tools.some((entry) => entry.event.kind === 'tool' && entry.event.tool === 'bash' && entry.event.status === 'error')).toBe(true);
            const step = events.find((entry) => entry.event.kind === 'step');
            expect(step?.event).toMatchObject({ kind: 'step', finish: 'stop', tokensIn: 14, tokensOut: 5, tokens: 19 });
            const parts = live.filter((event) => event.type === 'message.part.updated');
            expect(parts.some((event) => event.properties.part.type === 'text')).toBe(true);
            expect(parts.some((event) => event.properties.part.type === 'reasoning')).toBe(true);
            expect(parts.some((event) => event.properties.part.type === 'tool' && event.properties.part.status === 'running')).toBe(true);
            expect(parts.some((event) => event.properties.part.type === 'step' && event.properties.part.finish === 'stop')).toBe(true);
            expect(await plugin.readContextSnapshot(session.id)).toEqual({
                input: 10,
                output: 5,
                reasoning: 2,
                cacheRead: 3,
                cacheWrite: 1,
            });
            expect(await plugin.hasMessage(session.id, receipt.messageId!)).toBe(true);

            const second = await plugin.sendPrompt(session.id, 'again');
            expect(second.admitted).toBe(true);
            await waitFor(async () => (await plugin.readEvents(session.id)).filter((entry) => entry.event.kind === 'step').length >= 2);
            await waitFor(() => (plugin as unknown as { runs: Map<string, unknown> }).runs.size === 0);
            const rpc = readRpc(logFile);
            const resumes = rpc.filter((frame) => frame.method === 'session/resume');
            expect(resumes).toHaveLength(1);
            const prompts = rpc.filter((frame) => frame.method === 'session/prompt');
            expect(resumes[0].params.sessionId).toBe(prompts[1].params.sessionId);

            expect(await plugin.deleteSession(session.id)).toBe(true);
            expect(await plugin.getSession(session.id)).toBeNull();
            expect(await plugin.readEvents(session.id)).toEqual([]);
        } finally {
            await plugin.shutdown();
            for (const [key, value] of [
                ['TELEGRAM_BOT_API_TOKEN', saved.token],
                ['OPENCODE_CONSOLE_TOKEN', saved.consoleToken],
                ['OPENCODE_SERVER_PASSWORD', saved.password],
            ] as Array<[string, string | undefined]>) {
                if (value === undefined) delete process.env[key];
                else process.env[key] = value;
            }
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('bridges approvals, always-allow and user questions', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'dseek-bridge-'));
        const { bin, logFile } = fakeDsh(dir, `
  if (promptText === 'reject') {
    const rejected = await serverRequest('approval/request', {
      sessionId: sid,
      toolName: 'bash',
      callId: 'call_r',
      reason: 'run shell',
    });
    emit(sid, 'tool/call', { turn: 1, step: 1, callId: 'call_r', name: 'bash', arguments: '{}' }, 30);
    emit(sid, 'tool/result', { turn: 1, step: 1, message: { id: 'tr', role: 'tool', toolCallId: 'call_r', isError: true, content: [{ type: 'text', text: rejected.outcome }] } }, 31);
    emit(sid, 'turn/end', { turn: 1, reason: { kind: 'completed' } }, 32);
    completeWait();
    return;
  }
  const first = await serverRequest('approval/request', {
    sessionId: sid,
    toolName: 'write',
    callId: 'call_1',
    reason: 'edit a file',
  });
  const second = await serverRequest('approval/request', {
    sessionId: sid,
    toolName: 'write',
    callId: 'call_2',
    reason: 'edit another file',
  });
  emit(sid, 'tool/call', { turn: 1, step: 1, callId: 'call_1', name: 'write', arguments: '{}' }, 10);
  emit(sid, 'tool/result', { turn: 1, step: 1, message: { id: 't1', role: 'tool', toolCallId: 'call_1', content: [{ type: 'text', text: first.outcome + ',' + second.outcome }] } }, 11);
  const answer = await serverRequest('user-question/ask', {
    requestId: 'q_1',
    sessionId: sid,
    questions: [{
      id: 'scope',
      header: 'Scope',
      question: 'Which files?',
      detail: 'Pick one or more',
      options: [{ label: 'src' }, { label: 'tests' }],
      multiSelect: true,
    }],
  });
  emit(sid, 'tool/call', { turn: 1, step: 2, callId: 'call_2', name: 'ask_user_question', arguments: '{}' }, 12);
  emit(sid, 'tool/result', { turn: 1, step: 2, message: { id: 't2', role: 'tool', toolCallId: 'call_2', content: [{ type: 'text', text: JSON.stringify(answer) }] } }, 13);
  emit(sid, 'turn/end', { turn: 1, reason: { kind: 'completed' } }, 14);
  completeWait();
`);
        const plugin = await activatePlugin(dir, bin, { permissionTimeoutMs: 5000 });
        try {
            const session = await plugin.createSession(dir);
            const receipt = await plugin.sendPrompt(session.id, 'approve');
            expect(receipt.admitted).toBe(true);
            await waitFor(async () => (await plugin.listPermissions(session.id)).length === 1);
            const pending = (await plugin.listPermissions(session.id))[0];
            expect(pending).toMatchObject({
                sessionID: session.id,
                action: 'write',
                resources: ['call_1'],
                message: 'edit a file',
            });
            expect(await plugin.listPermissions('other-session')).toEqual([]);
            expect(await plugin.replyPermission('other-session', pending.id, 'once')).toBe(false);
            expect(await plugin.replyPermission(session.id, pending.id, 'always')).toBe(true);
            expect(await plugin.replyPermission(session.id, pending.id, 'once')).toBe(false);
            await waitFor(async () => (await plugin.listQuestions(session.id)).length === 1);
            const question = (await plugin.listQuestions(session.id))[0];
            expect(question.id).toBe('q_1');
            expect(question.questions[0]).toMatchObject({
                header: 'Scope',
                multiple: true,
                options: [{ label: 'src' }, { label: 'tests' }],
            });
            expect(question.questions[0].question).toContain('Which files?');
            expect(question.questions[0].question).toContain('Pick one or more');
            expect(await plugin.replyQuestion('other-session', 'q_1', [['src']])).toBe(false);
            expect(await plugin.replyQuestion(session.id, 'q_1', [['src', 'tests']])).toBe(true);
            expect(await plugin.replyQuestion(session.id, 'q_1', [['src']])).toBe(false);
            await waitFor(async () => (await plugin.readEvents(session.id)).filter((entry) => entry.event.kind === 'step').length >= 1);
            await waitFor(() => (plugin as unknown as { runs: Map<string, unknown> }).runs.size === 0);

            const rpc = readRpc(logFile);
            const approvalResponses = rpc.filter((frame) => frame.id === 1000 || frame.id === 1001);
            expect(approvalResponses.map((frame) => frame.result)).toEqual([
                { outcome: 'allowed-once' },
                { outcome: 'allowed-once' },
            ]);
            const questionResponse = rpc.find((frame) => frame.id === 1002);
            expect(questionResponse?.result).toEqual({
                answers: [{ id: 'scope', selected: ['src', 'tests'] }],
            });
            const events = await plugin.readEvents(session.id);
            const finalTool = events.filter((entry) => entry.key === 'dseek:tool:call_1').at(-1);
            expect(finalTool?.event).toMatchObject({ status: 'completed', output: 'allowed-once,allowed-once' });

            const rejectReceipt = await plugin.sendPrompt(session.id, 'reject');
            expect(rejectReceipt.admitted).toBe(true);
            await waitFor(async () => (await plugin.listPermissions(session.id)).length === 1);
            const rejectPending = (await plugin.listPermissions(session.id))[0];
            expect(rejectPending.action).toBe('bash');
            expect(await plugin.replyPermission(session.id, rejectPending.id, 'reject')).toBe(true);
            await waitFor(async () => (await plugin.readEvents(session.id)).filter((entry) => entry.event.kind === 'step').length >= 2);
            await waitFor(() => (plugin as unknown as { runs: Map<string, unknown> }).runs.size === 0);
            const rejectRpc = readRpc(logFile);
            expect(rejectRpc.some((frame) => frame.result && frame.result.outcome === 'rejected')).toBe(true);
        } finally {
            await plugin.shutdown();
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('interrupts, times out and reports runtime errors', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'dseek-control-'));
        const { bin, logFile } = fakeDsh(dir, `
  if (promptText === 'slow') {
    emit(sid, 'assistant/message', {
      turn: 1,
      step: 1,
      message: { id: 'a1', role: 'assistant', content: [{ type: 'text', text: 'working' }], source: { kind: 'model', provider: 'opencode-go', model: 'opencode-go/deepseek-v4.1-flash' } },
      stream: [],
    }, 1);
    await sleep(10000);
    completeWait();
    return;
  }
  if (promptText === 'hang') {
    emit(sid, 'assistant/message', {
      turn: 1,
      step: 1,
      message: { id: 'a2', role: 'assistant', content: [{ type: 'text', text: 'still going' }], source: { kind: 'model', provider: 'opencode-go', model: 'opencode-go/deepseek-v4.1-flash' } },
      stream: [],
    }, 2);
    await sleep(10000);
    completeWait();
    return;
  }
  if (promptText === 'error') {
    emit(sid, 'turn/end', {
      turn: 1,
      reason: { kind: 'error', error: { message: 'quota exceeded', code: 'RATE' } },
    }, 3);
    completeWait();
    return;
  }
  emit(sid, 'turn/end', { turn: 1, reason: { kind: 'completed' } }, 4);
  completeWait();
`);
        const { control } = fakeControl();
        const savedAgents = control.listAgents;
        const plugin = await activatePlugin(dir, bin, { timeoutMs: 1500, permissionTimeoutMs: 500 }, control);
        try {
            const session = await plugin.createSession(dir);
            const live: any[] = [];
            plugin.subscribeEvents((event) => live.push(event));
            const receipt = await plugin.sendPrompt(session.id, 'slow');
            expect(receipt.admitted).toBe(true);
            await waitFor(async () => (await plugin.readEvents(session.id)).some((entry) => entry.event.kind === 'text'));
            expect(await plugin.interruptSession(session.id)).toBe(true);
            expect(await plugin.interruptSession(session.id)).toBe(false);
            await waitFor(() => (plugin as unknown as { runs: Map<string, unknown> }).runs.size === 0);
            expect((plugin as unknown as { state: { sessions: Record<string, { lastError?: string }> } }).state.sessions[session.id].lastError)
                .toBeUndefined();

            const timedOut = await plugin.sendPrompt(session.id, 'hang');
            expect(timedOut.admitted).toBe(true);
            await waitFor(async () => (await plugin.readEvents(session.id)).filter((entry) => entry.event.kind === 'step').length >= 1);
            const timeoutEvents = await plugin.readEvents(session.id);
            expect(timeoutEvents.some((entry) => entry.event.kind === 'step' && entry.event.finish === 'error')).toBe(true);
            expect(live.some((event) => event.type === 'session.error'
                && String(event.properties?.error?.message).includes('timed out'))).toBe(true);
            await waitFor(() => (plugin as unknown as { runs: Map<string, unknown> }).runs.size === 0);

            const errored = await plugin.sendPrompt(session.id, 'error');
            expect(errored.admitted).toBe(true);
            await waitFor(async () => (await plugin.readEvents(session.id)).filter((entry) => entry.event.kind === 'step').length >= 2);
            await waitFor(() => live.some((event) => event.type === 'session.error'
                && String(event.properties?.error?.message).includes('quota exceeded')));
            await waitFor(() => (plugin as unknown as { runs: Map<string, unknown> }).runs.size === 0);
            expect((plugin as unknown as { state: { sessions: Record<string, { lastError?: string }> } }).state.sessions[session.id].lastError)
                .toBe('quota exceeded');

            control.listAgents = savedAgents;
            const requestCount = readRpc(logFile).filter((frame) => frame.method === 'session/prompt').length;
            expect(requestCount).toBeGreaterThanOrEqual(3);
        } finally {
            await plugin.shutdown();
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('maps plan mode to read-only permission env and persists session state', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'dseek-plan-'));
        const envFile = join(dir, 'env.txt');
        const { bin, logFile } = fakeDsh(dir, `
  emit(sid, 'turn/end', { turn: 1, reason: { kind: 'completed' } }, 1);
  completeWait();
`, { envFile });
        const { control } = fakeControl();
        const plugin = await activatePlugin(dir, bin, {}, control);
        try {
            const session = await plugin.createSession(dir);
            expect(await plugin.setAgent(session.id, 'plan')).toBe(true);
            expect(await plugin.sendPrompt(session.id, 'plan task')).toMatchObject({ admitted: true });
            await waitFor(async () => (await plugin.readEvents(session.id)).some((entry) => entry.event.kind === 'step'));
            await waitFor(() => (plugin as unknown as { runs: Map<string, unknown> }).runs.size === 0);
            expect(readFileSync(envFile, 'utf-8')).toContain('DSH_PERMISSION_MODE=read-only');
            const firstPromptId = readRpc(logFile).find((frame) => frame.method === 'session/prompt')?.params.sessionId;

            expect(await plugin.setAgent(session.id, 'build')).toBe(true);
            expect(await plugin.sendPrompt(session.id, 'build task')).toMatchObject({ admitted: true });
            await waitFor(async () => (await plugin.readEvents(session.id)).filter((entry) => entry.event.kind === 'step').length >= 2);
            await waitFor(() => (plugin as unknown as { runs: Map<string, unknown> }).runs.size === 0);
            expect(readFileSync(envFile, 'utf-8')).toContain('DSH_PERMISSION_MODE=workspace-write');
            const prompts = readRpc(logFile).filter((frame) => frame.method === 'session/prompt');
            expect(prompts).toHaveLength(2);
            expect(prompts[1].params.sessionId).toBe(firstPromptId);

            await plugin.shutdown();
            const reloaded = await activatePlugin(dir, bin, {}, control);
            try {
                const row = await reloaded.getSession(session.id);
                expect(row?.model).toBe('opencode-go/deepseek-v4.1-flash');
                expect(await reloaded.readEvents(session.id)).toHaveLength(2);
            } finally {
                await reloaded.shutdown();
            }
        } finally {
            await plugin.shutdown();
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('builds the DeepSeek Harness secret guard plugin and skips it when disabled', async () => {
        const source = dseekSecretGuardPluginSource();
        expect(source).toContain(`export const name = "${DSEEK_SECRET_GUARD_PLUGIN_ID}"`);
        expect(source).toContain('.env.example');
        expect(source).toContain('tools/pre-execute');
        expect(source).toContain('apply_patch');
        expect(source).not.toMatch(/\/\/|\/\*/);
        expect(dseekSecretGuardPatchRow('/tmp/guard.mjs')).toEqual({
            insert: [{ id: DSEEK_SECRET_GUARD_PLUGIN_ID, name: '/tmp/guard.mjs' }],
        });
        const stripped = source
            .replace(/export const /g, 'const ')
            .replace(/export function /g, 'function ');
        const factory = new Function(`${stripped}; return { apply, name };`) as () => {
            name: string;
            apply: (ctx: { on: (name: string, fn: (...args: any[]) => Promise<any>, prepend?: boolean) => void }) => void;
        };
        const mod = factory();
        expect(mod.name).toBe(DSEEK_SECRET_GUARD_PLUGIN_ID);
        const listeners: Array<{ name: string; fn: (...args: any[]) => Promise<any>; prepend?: boolean }> = [];
        mod.apply({
            on: (name, fn, prepend) => {
                listeners.push({ name, fn, prepend });
            },
        });
        expect(listeners[0]).toMatchObject({ name: 'tools/pre-execute', prepend: true });
        const pre = listeners[0].fn;
        const decide = (name: string, args: Record<string, unknown>) =>
            pre({ name, arguments: args }, async () => ({ kind: 'allow' })) as Promise<{ kind: string }>;
        expect(await decide('read', { file_path: '/repo/.env' })).toMatchObject({ kind: 'deny' });
        expect(await decide('read', { file_path: '/repo/sub/.env.local' })).toMatchObject({ kind: 'deny' });
        expect(await decide('read', { file_path: '/repo/.env.example' })).toEqual({ kind: 'allow' });
        expect(await decide('edit', { file_path: '.env' })).toMatchObject({ kind: 'deny' });
        expect(await decide('write', { file_path: '/repo/src/a.ts' })).toEqual({ kind: 'allow' });
        expect(await decide('apply_patch', { input: '*** Begin Patch\n*** Update File: config/.env.production\n*** End Patch' }))
            .toMatchObject({ kind: 'deny' });
        expect(await decide('apply_patch', { input: '*** Begin Patch\n*** Update File: src/a.ts\n*** End Patch' }))
            .toEqual({ kind: 'allow' });
        expect(await decide('bash', { command: 'cat .env' })).toEqual({ kind: 'allow' });
        expect(await decide('grep', { pattern: 'SECRET', path: '.env' })).toMatchObject({ kind: 'deny' });

        const dir = mkdtempSync(join(tmpdir(), 'dseek-guard-off-'));
        const argsFile = join(dir, 'argv.json');
        const { bin } = fakeDsh(dir, `
  emit(sid, 'turn/end', { turn: 1, reason: { kind: 'completed' } }, 1);
  completeWait();
`, { argsFile });
        const plugin = await activatePlugin(dir, bin, { secretGuard: false });
        try {
            const session = await plugin.createSession(dir);
            expect(await plugin.sendPrompt(session.id, 'hello')).toMatchObject({ admitted: true });
            await waitFor(async () => (await plugin.readEvents(session.id)).some((entry) => entry.event.kind === 'step'));
            await waitFor(() => (plugin as unknown as { runs: Map<string, unknown> }).runs.size === 0);
            const argv = JSON.parse(readFileSync(argsFile, 'utf-8')) as string[];
            expect(argv.includes('--patch')).toBe(false);
            expect(existsSync(join(dir, 'dsh-secret-guard.mjs'))).toBe(false);
        } finally {
            await plugin.shutdown();
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('streams DeepSeek Harness subagent child sessions and finishes them', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'dseek-subagent-'));
        const childId = 'session-child-0001';
        const { bin } = fakeDsh(dir, `
  notify('subagent.started', { parentSessionId: sid, childSessionId: ${JSON.stringify(childId)} });
  notify('session.event', {
    sessionId: ${JSON.stringify(childId)},
    event: {
      type: 'assistant/message',
      seq: 1,
      time: Date.now(),
      data: {
        message: {
          id: 'child-a1',
          role: 'assistant',
          content: [{ type: 'text', text: 'child answer' }],
          source: { kind: 'model', provider: 'opencode-go', model: 'opencode-go/deepseek-v4.1-flash' },
        },
        usage: { inputTokens: 4, outputTokens: 2, reasoningTokens: 0 },
      },
    },
  });
  notify('session.event', {
    sessionId: ${JSON.stringify(childId)},
    event: { type: 'tool/call', seq: 2, time: Date.now(), data: { callId: 'cc1', name: 'read', arguments: '{}' } },
  });
  notify('session.event', {
    sessionId: ${JSON.stringify(childId)},
    event: {
      type: 'tool/result',
      seq: 3,
      time: Date.now(),
      data: { message: { role: 'tool', toolCallId: 'cc1', content: [{ type: 'text', text: 'child tool output' }] } },
    },
  });
  notify('subagent.finished', {
    parentSessionId: sid,
    childSessionId: ${JSON.stringify(childId)},
    agentId: ${JSON.stringify(childId)},
    provider: 'local',
    status: 'ok',
    stopReason: 'completed',
  });
  emit(sid, 'turn/end', { turn: 1, reason: { kind: 'completed' } }, 10);
  completeWait();
`);
        const plugin = await activatePlugin(dir, bin);
        try {
            const session = await plugin.createSession(dir);
            const live: any[] = [];
            plugin.subscribeEvents((event) => live.push(event));
            expect(await plugin.sendPrompt(session.id, 'delegate')).toMatchObject({ admitted: true });
            await waitFor(async () => (await plugin.readEvents(session.id)).some((entry) => entry.event.kind === 'step'));
            await waitFor(async () => (await plugin.readEvents(childId)).some((entry) => entry.event.kind === 'step'));
            await waitFor(() => (plugin as unknown as { runs: Map<string, unknown> }).runs.size === 0);
            const childRow = await plugin.getSession(childId);
            expect(childRow).toMatchObject({ id: childId, parent_id: session.id });
            expect(childRow?.title).toContain('Subagent');
            const childEvents = await plugin.readEvents(childId);
            expect(childEvents.some((entry) => entry.event.kind === 'text' && entry.event.text === 'child answer')).toBe(true);
            expect(childEvents.some((entry) => entry.event.kind === 'tool' && entry.event.status === 'completed')).toBe(true);
            expect(childEvents.some((entry) => entry.event.kind === 'step' && entry.event.finish === 'stop')).toBe(true);
            expect(await plugin.readContextSnapshot(childId)).toMatchObject({ input: 4, output: 2 });
            const rows = await plugin.listSessions(dir);
            expect(rows.some((row) => row.id === childId && row.parent_id === session.id)).toBe(true);
            expect(live.some((event) =>
                event.type === 'message.part.updated'
                && event.properties?.sessionID === childId
                && event.properties?.part?.type === 'text')).toBe(true);
        } finally {
            await plugin.shutdown();
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('mirrors external DeepSeek Harness zstd session logs and skips owned sessions', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'dseek-watch-'));
        const dshHome = join(dir, 'dsh-home');
        const sessionsRoot = join(dshHome, 'sessions');
        const projectDir = join(sessionsRoot, '--project--');
        const now = Date.now();
        const externalId = 'session-external-0001';
        const externalLines = [
            JSON.stringify({ type: 'session', version: 4, id: externalId, createdAt: now - 5000, cwd: dir }),
            JSON.stringify({ type: 'user/message', seq: 1, time: now - 3000, data: { content: [{ type: 'text', text: 'from terminal' }], source: { kind: 'user' } } }),
            JSON.stringify({
                type: 'assistant/message',
                seq: 2,
                time: now - 2000,
                data: {
                    message: {
                        role: 'assistant',
                        content: [{ type: 'reasoning', text: 'ext reasoning' }, { type: 'text', text: 'external answer' }],
                        source: { kind: 'model', provider: 'opencode-go', model: 'opencode-go/deepseek-v4.1-flash' },
                    },
                    usage: { inputTokens: 7, outputTokens: 3, reasoningTokens: 1 },
                },
            }),
            JSON.stringify({ type: 'session/title', seq: 3, time: now - 1500, data: { title: 'External terminal' } }),
            JSON.stringify({ type: 'turn/end', seq: 4, time: now - 1000, data: { reason: { kind: 'completed' } } }),
        ];
        const file = writeZstdSession(projectDir, externalId, externalLines, true);
        const decoded = decodeDseekSessionFile(readFileSync(file), true);
        expect(decoded?.toString('utf-8')).toContain('external answer');
        expect(decoded?.toString('utf-8')).toContain('turn/end');
        expect(decodeDseekSessionFile(Buffer.from('not-zstd'), true)).toBeNull();

        const { bin } = fakeDsh(dir, `
  emit(sid, 'turn/end', { turn: 1, reason: { kind: 'completed' } }, 1);
  completeWait();
`);
        const plugin = await activatePlugin(dir, bin, {
            dshHome,
            sessionsDir: sessionsRoot,
            watchRoot: dir,
            watchPollMs: 250,
            watchBackfillMinutes: 5,
        });
        try {
            await waitFor(async () => (await plugin.readEvents(externalId)).some((entry) => entry.event.kind === 'text'));
            const events = await plugin.readEvents(externalId);
            expect(events.some((entry) => entry.event.kind === 'user' && entry.event.text === 'from terminal')).toBe(true);
            expect(events.some((entry) => entry.event.kind === 'text' && entry.event.text === 'external answer')).toBe(true);
            expect(events.some((entry) => entry.event.kind === 'reasoning' && entry.event.text === 'ext reasoning')).toBe(true);
            expect(events.some((entry) => entry.event.kind === 'step' && entry.event.finish === 'stop')).toBe(true);
            const row = await plugin.getSession(externalId);
            expect(row).toMatchObject({ id: externalId, title: 'External terminal', external: true });
            expect(row?.model).toContain('deepseek-v4.1-flash');
            expect(await plugin.readContextSnapshot(externalId)).toMatchObject({ input: 7, output: 3, reasoning: 1 });
            expect((await plugin.listSessions(dir)).some((item) => item.id === externalId)).toBe(true);

            const session = await plugin.createSession(dir);
            const ownId = (plugin as unknown as { state: { sessions: Record<string, { dshSessionId: string }> } })
                .state.sessions[session.id].dshSessionId;
            writeZstdSession(projectDir, ownId, [
                JSON.stringify({ type: 'session', version: 4, id: ownId, createdAt: now, cwd: dir }),
                JSON.stringify({ type: 'user/message', seq: 1, time: now, data: { content: [{ type: 'text', text: 'own' }], source: { kind: 'user' } } }),
            ], true);
            await new Promise((resolve) => setTimeout(resolve, 400));
            expect(await plugin.readEvents(ownId)).toEqual([]);
            expect(await plugin.getSession(ownId)).toBeNull();
        } finally {
            await plugin.shutdown();
            rmSync(dir, { recursive: true, force: true });
        }
    });

describe('DeepSeek Harness RAG MCP patch', () => {
    test('inserts the dsh-mcp-client row for rag-memory', () => {
        expect(dseekRagPatchRow('/srv/project/.opencode/mcp/rag-memory/server.mjs', '/usr/bin/node', '/srv/project/.opencode/rag-memory.md')).toEqual({
            insert: [{
                id: 'durevcode-rag-memory',
                name: '@deepseek-ai/dsh-mcp-client',
                config: {
                    serverName: 'rag-memory',
                    transport: 'stdio',
                    command: '/usr/bin/node',
                    args: ['/srv/project/.opencode/mcp/rag-memory/server.mjs'],
                    env: { RAG_MEMORY_FILE: '/srv/project/.opencode/rag-memory.md' },
                },
            }],
        });
        const bare = dseekRagPatchRow('/x/server.mjs');
        expect(bare.insert[0].config).toMatchObject({ command: 'node', args: ['/x/server.mjs'] });
        expect(bare.insert[0].config.env).toBeUndefined();
    });
});

});
