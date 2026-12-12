import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseModelsDevCatalog } from '@ton-ai/modelsdev';
import { createModelsDevProvider, readOwnedProviderSessionIds } from '../modelsdev-provider';
import type { ModelsDevProviderOptions } from '../modelsdev-provider';

const catalogPayload = {
    opencode: {
        id: 'opencode',
        models: {
            'big-pickle': { id: 'big-pickle', name: 'Big Pickle', cost: { input: 0, output: 0, cache_read: 0, cache_write: 0 } },
            'beam-free': { id: 'beam-free', name: 'Beam Free', cost: { input: 0, output: 0, cache_read: 0, cache_write: 0 } },
            'priced-native': { id: 'priced-native', name: 'Paid Native', cost: { input: 1, output: 1 } },
        },
    },
    openai: {
        id: 'openai',
        models: {
            'free-model': { id: 'free-model', name: 'OpenAI Free', cost: { input: 0, output: 0 } },
        },
    },
};

const serverModels = [
    { id: 'beam-free', providerID: 'opencode', name: 'Beam Free' },
    { id: 'big-pickle', providerID: 'opencode', name: 'Big Pickle' },
    { id: 'local-only', providerID: 'opencode', name: 'Local Only' },
    { id: 'kimi-k3', providerID: 'opencode-go', name: 'Kimi K3' },
];

interface MockPlugin {
    [key: string]: jest.Mock;
}

function mockPlugin(overrides: Partial<MockPlugin> = {}): MockPlugin {
    return {
        listModels: jest.fn(async () => serverModels.map((model) => ({ ...model }))),
        getSession: jest.fn(async (id: string) => ({ id })),
        createSession: jest.fn(async () => ({ id: 'ses_temporary' })),
        setSessionPermissions: jest.fn(async () => true),
        setModel: jest.fn(async () => true),
        readEvents: jest.fn()
            .mockResolvedValueOnce([])
            .mockResolvedValueOnce([
                { key: 'text-1', event: { kind: 'text', text: 'Готово', time: 2 } },
                { key: 'step-1', event: { kind: 'step', tokens: 12, cost: 0.02, finish: 'stop', time: 3 } },
            ]),
        sendPrompt: jest.fn(async () => ({ admitted: true, busy: false, messageId: 'msg_1' })),
        interruptSession: jest.fn(async () => true),
        deleteSession: jest.fn(async () => true),
        ...overrides,
    };
}

function mockCatalog(models = parseModelsDevCatalog(catalogPayload)): { listModels: jest.Mock } {
    return { listModels: jest.fn(async () => models) };
}

function provider(
    plugin: MockPlugin,
    catalog = mockCatalog(),
    options: ModelsDevProviderOptions = {},
): ReturnType<typeof createModelsDevProvider> {
    return createModelsDevProvider(plugin as never, catalog as never, undefined, {
        timeoutMs: 1000,
        inferenceModels: async () => [],
        ...options,
    });
}

describe('DurevEngine Models Dev provider adapter', () => {
    const lockDir = join(tmpdir(), `durev-turn-locks-${process.pid}-${Date.now()}`);
    const sessionMapDir = join(tmpdir(), `durev-provider-sessions-${process.pid}-${Date.now()}`);
    const sessionMapPath = join(sessionMapDir, 'provider-sessions.json');
    const markerPath = (sessionId: string): string => join(lockDir, `${sessionId.replace(/[^A-Za-z0-9_.-]/g, '_')}.json`);

    beforeAll(async () => {
        process.env.DUREVCODE_TURN_LOCK_DIR = lockDir;
        process.env.DUREVCODE_PROVIDER_SESSION_MAP = sessionMapPath;
        await fs.mkdir(lockDir, { recursive: true });
        await fs.mkdir(sessionMapDir, { recursive: true });
    });

    afterAll(async () => {
        delete process.env.DUREVCODE_TURN_LOCK_DIR;
        delete process.env.DUREVCODE_PROVIDER_SESSION_MAP;
        await fs.rm(lockDir, { recursive: true, force: true });
        await fs.rm(sessionMapDir, { recursive: true, force: true });
    });

    test('publishes free and subscription models shown by OpenCode, in OpenCode order', async () => {
        const plugin = mockPlugin();
        const instance = provider(plugin);
        const models = await instance.models();

        expect(instance.name).toBe('modelsdev');
        expect(instance.nativeTools).toBe(true);
        expect(models.map((model) => model.id)).toEqual([
            'beam-free',
            'big-pickle',
            'local-only',
            'opencode-go/kimi-k3',
        ]);
        expect(models.some((model) => model.id === 'opencode-go/kimi-k3')).toBe(true);
    });

    test('merges every enabled Console model into the published catalog', async () => {
        const plugin = mockPlugin();
        const instance = provider(plugin, mockCatalog(), {
            inferenceModels: async () => [
                {
                    id: 'cabinet-paid',
                    providerID: 'opencode',
                    name: 'Cabinet Paid',
                    cost: [{ input: 3, output: 15 }],
                    enabled: true,
                },
                {
                    id: 'beam-free',
                    providerID: 'opencode',
                    name: 'Beam Free',
                    cost: [{ input: 0, output: 0 }],
                    enabled: true,
                },
            ],
        });
        const models = await instance.models();
        expect(models.map((model) => model.id)).toEqual([
            'beam-free',
            'big-pickle',
            'local-only',
            'opencode-go/kimi-k3',
            'cabinet-paid',
        ]);
        expect(models.find((model) => model.id === 'cabinet-paid')?.cost).toEqual([{ input: 3, output: 15 }]);
    });

    test('falls back to the native free catalog when OpenCode exposes no models', async () => {
        const plugin = mockPlugin({ listModels: jest.fn(async () => []) });
        const instance = provider(plugin);

        expect((await instance.models()).map((model) => model.id)).toEqual([
            'big-pickle',
            'beam-free',
        ]);
    });

    test('switches a topic to a subscription model without stripping its provider', async () => {
        const plugin = mockPlugin();
        const instance = provider(plugin);

        await instance.chat([{ role: 'user', content: 'hi' }], {
            model: 'opencode-go/kimi-k3',
            sessionId: 'ses_existing_topic',
        });

        expect(plugin.setModel).toHaveBeenCalledWith('ses_existing_topic', {
            id: 'kimi-k3',
            providerID: 'opencode-go',
        });
    });

    test('passes the variant suffix through to the OpenCode session', async () => {
        const plugin = mockPlugin();
        const instance = provider(plugin);

        await instance.chat([{ role: 'user', content: 'hi' }], {
            model: 'opencode-go/kimi-k3#high',
            sessionId: 'ses_existing_topic',
        });

        expect(plugin.setModel).toHaveBeenCalledWith('ses_existing_topic', {
            id: 'kimi-k3',
            providerID: 'opencode-go',
            variant: 'high',
        });
    });

    test('reuses the topic session and restores OpenCode permissions after a proxied prompt', async () => {
        const plugin = mockPlugin();
        const instance = provider(plugin);
        const deltas: string[] = [];

        const response = await instance.chat(
            [{ role: 'user', content: 'привет' }],
            {
                model: 'big-pickle',
                sessionId: 'ses_existing_topic',
                onDelta: (delta) => { if (delta.text) deltas.push(delta.text); },
            },
        );

        expect(response.text).toBe('Готово');
        expect(deltas).toEqual(['Готово']);
        expect(plugin.getSession).toHaveBeenCalledWith('ses_existing_topic');
        expect(plugin.createSession).not.toHaveBeenCalled();
        expect(plugin.deleteSession).not.toHaveBeenCalled();
        expect(plugin.setModel).toHaveBeenCalledWith('ses_existing_topic', {
            id: 'big-pickle',
            providerID: 'opencode',
        });
        const prompt = (plugin.sendPrompt as jest.Mock).mock.calls[0][1] as string;
        expect(prompt).toContain('[USER]\nпривет');
        expect(prompt).toContain('tools are executed by DurevEngine, never by OpenCode');
        expect(plugin.setSessionPermissions).toHaveBeenCalledTimes(0);
    });

    test('restores the session permission snapshot taken before the deny override', async () => {
        const snapshot = [
            { permission: 'bash', pattern: '*', action: 'deny' as const },
            { permission: 'read', pattern: 'src/**', action: 'allow' as const },
        ];
        const plugin = mockPlugin({ getSessionPermissions: jest.fn(async () => snapshot.map((rule) => ({ ...rule }))) });
        const instance = provider(plugin);

        await instance.chat([{ role: 'user', content: 'hi' }], {
            model: 'big-pickle',
            sessionId: 'ses_existing_topic',
        });

        expect(plugin.setSessionPermissions).toHaveBeenNthCalledWith(1, 'ses_existing_topic', [
            { permission: '*', pattern: '*', action: 'deny' },
        ]);
        expect(plugin.setSessionPermissions).toHaveBeenNthCalledWith(2, 'ses_existing_topic', snapshot);
    });

    test('restores the permission snapshot even when the turn is aborted', async () => {
        const controller = new AbortController();
        const snapshot = [{ permission: 'bash', pattern: '*', action: 'deny' as const }];
        const plugin = mockPlugin({
            getSessionPermissions: jest.fn(async () => snapshot.map((rule) => ({ ...rule }))),
            sendPrompt: jest.fn(async () => {
                controller.abort();
                return { admitted: true, busy: false };
            }),
        });
        const instance = provider(plugin);

        await expect(instance.chat([{ role: 'user', content: 'hi' }], {
            model: 'big-pickle',
            sessionId: 'ses_existing_topic',
            signal: controller.signal,
        })).rejects.toThrow(/aborted/);
        expect(plugin.setSessionPermissions).toHaveBeenLastCalledWith('ses_existing_topic', snapshot);
    });

    test('applies in-place text part updates instead of truncating the reply', async () => {
        const plugin = mockPlugin({
            readEvents: jest.fn()
                .mockResolvedValueOnce([])
                .mockResolvedValueOnce([
                    { key: 'db:p1', event: { kind: 'text', text: 'Hel', time: 2 } },
                ])
                .mockResolvedValueOnce([
                    { key: 'db:p1', event: { kind: 'text', text: 'Hello', time: 3 } },
                    { key: 'db:s1', event: { kind: 'step', tokens: 1, cost: 0, finish: 'stop', time: 4 } },
                ]),
        });
        const deltas: string[] = [];

        const response = await provider(plugin).chat(
            [{ role: 'user', content: 'hi' }],
            {
                sessionId: 'ses_update',
                onDelta: (delta) => { if (delta.text) deltas.push(delta.text); },
            },
        );

        expect(response.text).toBe('Hello');
        expect(deltas).toEqual(['Hel', 'lo']);
    });

    test('pre-existing text parts are not replayed into the reply', async () => {
        const plugin = mockPlugin({
            readEvents: jest.fn()
                .mockResolvedValueOnce([
                    { key: 'db:old', event: { kind: 'text', text: 'old answer', time: 1 } },
                ])
                .mockResolvedValueOnce([
                    { key: 'db:old', event: { kind: 'text', text: 'old answer extended', time: 2 } },
                    { key: 'db:new', event: { kind: 'text', text: 'fresh', time: 3 } },
                    { key: 'step-1', event: { kind: 'step', tokens: 1, cost: 0, finish: 'stop', time: 4 } },
                ]),
        });
        const instance = provider(plugin);

        const response = await instance.chat([{ role: 'user', content: 'hi' }], { sessionId: 'ses_pre' });

        expect(response.text).toBe('fresh');
    });

    test('a timed-out turn interrupts the session and restores the permission snapshot', async () => {
        const snapshot = [{ permission: 'bash', pattern: '*', action: 'allow' as const }];
        const plugin = mockPlugin({
            readEvents: jest.fn(async () => []),
            getSessionPermissions: jest.fn(async () => snapshot),
        });
        const instance = provider(plugin, mockCatalog(), { timeoutMs: 60, inferenceModels: async () => [] });

        await expect(instance.chat([{ role: 'user', content: 'hi' }], { sessionId: 'ses_timeout' }))
            .rejects.toThrow(/timeout/);
        expect(plugin.interruptSession).toHaveBeenCalledWith('ses_timeout');
        expect(plugin.setSessionPermissions).toHaveBeenLastCalledWith('ses_timeout', snapshot);
    });

    test('a timed-out turn that cannot be interrupted drops the provider session', async () => {
        const snapshot = [{ permission: 'bash', pattern: '*', action: 'allow' as const }];
        const plugin = mockPlugin({
            getSession: jest.fn(async () => null),
            readEvents: jest.fn(async () => []),
            getSessionPermissions: jest.fn(async () => snapshot),
            interruptSession: jest.fn(async () => false),
            deleteSession: jest.fn(async () => true),
        });
        const instance = provider(plugin, mockCatalog(), { timeoutMs: 60, inferenceModels: async () => [] });

        await expect(instance.chat([{ role: 'user', content: 'hi' }], { sessionId: 'ses_timeout_hard' }))
            .rejects.toThrow(/timeout/);
        expect(plugin.deleteSession).toHaveBeenCalledWith('ses_temporary');
        expect(plugin.setSessionPermissions).toHaveBeenLastCalledWith('ses_temporary', [
            { permission: '*', pattern: '*', action: 'deny' },
        ]);
    });

    test('a carried session keeps its original rules after a failed interrupt', async () => {
        const snapshot = [{ permission: 'bash', pattern: '*', action: 'allow' as const }];
        const deny = [{ permission: '*', pattern: '*', action: 'deny' as const }];
        let sends = 0;
        const plugin = mockPlugin({
            readEvents: jest.fn(async () => (sends >= 2
                ? [
                    { key: 'text-2', event: { kind: 'text', text: 'ok', time: 5 } },
                    { key: 'step-2', event: { kind: 'step', tokens: 1, cost: 0, finish: 'stop', time: 6 } },
                ]
                : [])),
            sendPrompt: jest.fn(async () => {
                sends += 1;
                return { admitted: true, busy: false, messageId: `msg_${sends}` };
            }),
            getSessionPermissions: jest.fn()
                .mockResolvedValueOnce(snapshot)
                .mockResolvedValue(deny),
            interruptSession: jest.fn(async () => false),
        });
        const instance = provider(plugin, mockCatalog(), { timeoutMs: 60, inferenceModels: async () => [] });

        await expect(instance.chat([{ role: 'user', content: 'hi' }], { sessionId: 'ses_carried' }))
            .rejects.toThrow(/timeout/);
        const reply = await instance.chat([{ role: 'user', content: 'hi again' }], { sessionId: 'ses_carried' });

        expect(reply.text).toBe('ok');
        expect(plugin.setSessionPermissions).toHaveBeenLastCalledWith('ses_carried', snapshot);
    });

    test('a missing session fails before the prompt instead of using a stale model', async () => {
        const plugin = mockPlugin({ setModel: jest.fn(async () => false) });
        const instance = provider(plugin);

        await expect(instance.chat([{ role: 'user', content: 'hi' }], { sessionId: 'ses_missing' }))
            .rejects.toThrow(/session is gone/);
        expect(plugin.sendPrompt).not.toHaveBeenCalled();
    });

    test('a finished turn with reasoning but no text returns the reasoning instead of timing out', async () => {
        const plugin = mockPlugin({
            readEvents: jest.fn()
                .mockResolvedValueOnce([])
                .mockResolvedValueOnce([
                    { key: 'reason-1', event: { kind: 'reasoning', text: 'думаю над ответом', time: 2 } },
                    { key: 'step-1', event: { kind: 'step', tokens: 5, cost: 0, finish: 'stop', time: 3 } },
                ])
                .mockResolvedValue([]),
        });
        const instance = provider(plugin);
        const deltas: string[] = [];

        const response = await instance.chat(
            [{ role: 'user', content: 'привет' }],
            {
                model: 'big-pickle',
                sessionId: 'ses_existing_topic',
                onDelta: (delta) => { if (delta.reasoning) deltas.push(delta.reasoning); },
            },
        );

        expect(response.text).toBe('');
        expect(response.reasoning).toBe('думаю над ответом');
        expect(deltas).toEqual(['думаю над ответом']);
    });

    test('cumulative reasoning snapshots are forwarded once as incremental deltas', async () => {
        const plugin = mockPlugin({
            readEvents: jest.fn()
                .mockResolvedValueOnce([])
                .mockResolvedValueOnce([
                    { key: 'reason-1', event: { kind: 'reasoning', text: 'дум', time: 2 } },
                    { key: 'reason-2', event: { kind: 'reasoning', text: 'думаю', time: 3 } },
                    { key: 'reason-3', event: { kind: 'reasoning', text: 'думаю над', time: 4 } },
                    { key: 'step-1', event: { kind: 'step', tokens: 5, cost: 0, finish: 'stop', time: 5 } },
                ])
                .mockResolvedValue([]),
        });
        const instance = provider(plugin);
        const deltas: string[] = [];

        const response = await instance.chat(
            [{ role: 'user', content: 'привет' }],
            {
                model: 'big-pickle',
                sessionId: 'ses_existing_topic',
                onDelta: (delta) => { if (delta.reasoning) deltas.push(delta.reasoning); },
            },
        );

        expect(response.reasoning).toBe('думаю над');
        expect(deltas).toEqual(['дум', 'аю', ' над']);
    });

    test('delta reasoning events are concatenated into the final reasoning text', async () => {
        const plugin = mockPlugin({
            readEvents: jest.fn()
                .mockResolvedValueOnce([])
                .mockResolvedValueOnce([
                    { key: 'reason-1', event: { kind: 'reasoning', text: 'дум', delta: true, time: 2 } },
                    { key: 'reason-2', event: { kind: 'reasoning', text: 'аю', delta: true, time: 3 } },
                    { key: 'step-1', event: { kind: 'step', tokensIn: 4, tokensOut: 1, tokens: 5, cost: 0, finish: 'stop', time: 4 } },
                ])
                .mockResolvedValue([]),
        });
        const instance = provider(plugin);
        const deltas: string[] = [];

        const response = await instance.chat(
            [{ role: 'user', content: 'привет' }],
            {
                model: 'big-pickle',
                sessionId: 'ses_existing_topic',
                onDelta: (delta) => { if (delta.reasoning) deltas.push(delta.reasoning); },
            },
        );

        expect(response.reasoning).toBe('думаю');
        expect(deltas).toEqual(['дум', 'аю']);
        expect(response.usage).toEqual({ in: 4, out: 1 });
    });

    test('creates and keeps an owned session when the topic session is gone', async () => {
        const plugin = mockPlugin({ getSession: jest.fn(async () => null) });
        const instance = provider(plugin);

        const response = await instance.chat([{ role: 'user', content: 'hi' }], {
            model: 'big-pickle',
            sessionId: 'ses_deleted',
        });

        expect(response.text).toBe('Готово');
        expect(plugin.createSession).toHaveBeenCalledTimes(1);
        expect(plugin.setModel).toHaveBeenCalledWith('ses_temporary', {
            id: 'big-pickle',
            providerID: 'opencode',
        });
        expect(plugin.deleteSession).not.toHaveBeenCalled();
        expect(plugin.setSessionPermissions).toHaveBeenCalledTimes(0);
    });

    test('keeps one OpenCode session per DurevEngine session and sends only new messages', async () => {
        let promptCount = 0;
        let awaiting = false;
        let step = 0;
        const created: string[] = [];
        const plugin = mockPlugin({
            getSession: jest.fn(async (id: string) => (created.includes(id) ? { id } : null)),
            createSession: jest.fn(async () => {
                const id = `ses_owned_${created.length + 1}`;
                created.push(id);
                return { id };
            }),
            sendPrompt: jest.fn(async () => {
                promptCount += 1;
                awaiting = true;
                return { admitted: true, busy: false, messageId: `msg_${promptCount}` };
            }),
            readEvents: jest.fn(async () => {
                if (!awaiting) return [];
                awaiting = false;
                step += 1;
                return [
                    { key: `text-${step}`, event: { kind: 'text', text: 'ok', time: step } },
                    { key: `step-${step}`, event: { kind: 'step', tokens: 4, cost: 0, finish: 'stop', time: step } },
                ];
            }),
        });
        const instance = provider(plugin);

        await instance.chat([{ role: 'user', content: 'first task' }], {
            model: 'big-pickle',
            sessionId: 'ses_engine_reuse',
        });
        await instance.chat(
            [
                { role: 'user', content: 'first task' },
                { role: 'assistant', content: 'ok' },
                { role: 'user', content: 'second task' },
            ],
            { model: 'big-pickle', sessionId: 'ses_engine_reuse' },
        );

        const prompts = (plugin.sendPrompt as jest.Mock).mock.calls.map((call) => call[1] as string);
        expect(prompts[0]).toContain('[USER]\nfirst task');
        expect(prompts[1]).toContain('[USER]\nsecond task');
        expect(prompts[1]).not.toContain('[USER]\nfirst task');
        expect(plugin.createSession).toHaveBeenCalledTimes(1);
        expect(plugin.deleteSession).not.toHaveBeenCalled();
    });

    test('sends only the new tool transcript tail within a running turn', async () => {
        let awaiting = false;
        let step = 0;
        const created: string[] = [];
        const plugin = mockPlugin({
            getSession: jest.fn(async (id: string) => (created.includes(id) ? { id } : null)),
            createSession: jest.fn(async () => {
                const id = `ses_midturn_${created.length + 1}`;
                created.push(id);
                return { id };
            }),
            sendPrompt: jest.fn(async () => {
                awaiting = true;
                return { admitted: true, busy: false, messageId: `msg_${step}` };
            }),
            readEvents: jest.fn(async () => {
                if (!awaiting) return [];
                awaiting = false;
                step += 1;
                return [
                    { key: `text-${step}`, event: { kind: 'text', text: 'ok', time: step } },
                    { key: `step-${step}`, event: { kind: 'step', tokens: 4, cost: 0, finish: 'stop', time: step } },
                ];
            }),
        });
        const instance = provider(plugin);

        await instance.chat([{ role: 'user', content: 'first task' }], {
            model: 'big-pickle',
            sessionId: 'ses_engine_midturn',
        });
        await instance.chat(
            [
                { role: 'user', content: 'first task' },
                { role: 'assistant', content: '', tool_calls: [{ id: 'c1', name: 'read', args: { path: 'a.ts' } }] },
                { role: 'tool', name: 'read', tool_call_id: 'c1', content: 'file body' },
            ],
            { model: 'big-pickle', sessionId: 'ses_engine_midturn' },
        );

        const prompts = (plugin.sendPrompt as jest.Mock).mock.calls.map((call) => call[1] as string);
        expect(prompts[1]).toContain('[TOOL read]\nfile body');
        expect(prompts[1]).not.toContain('[USER]\nfirst task');
        expect(plugin.createSession).toHaveBeenCalledTimes(1);
        expect(plugin.deleteSession).not.toHaveBeenCalled();
    });

    test('reuses the stored OpenCode session after a provider restart', async () => {
        let awaiting = false;
        let step = 0;
        const created: string[] = [];
        const plugin = mockPlugin({
            getSession: jest.fn(async (id: string) => (created.includes(id) ? { id } : null)),
            createSession: jest.fn(async () => {
                const id = `ses_persisted_${created.length + 1}`;
                created.push(id);
                return { id };
            }),
            sendPrompt: jest.fn(async () => {
                awaiting = true;
                return { admitted: true, busy: false, messageId: `msg_${step}` };
            }),
            readEvents: jest.fn(async () => {
                if (!awaiting) return [];
                awaiting = false;
                step += 1;
                return [
                    { key: `text-${step}`, event: { kind: 'text', text: 'ok', time: step } },
                    { key: `step-${step}`, event: { kind: 'step', tokens: 4, cost: 0, finish: 'stop', time: step } },
                ];
            }),
        });

        await provider(plugin).chat([{ role: 'user', content: 'first task' }], {
            model: 'big-pickle',
            sessionId: 'ses_engine_restart',
        });
        await provider(plugin).chat(
            [
                { role: 'user', content: 'first task' },
                { role: 'assistant', content: 'ok' },
                { role: 'user', content: 'second task' },
            ],
            { model: 'big-pickle', sessionId: 'ses_engine_restart' },
        );

        const prompts = (plugin.sendPrompt as jest.Mock).mock.calls.map((call) => call[1] as string);
        expect(prompts[1]).toContain('[USER]\nsecond task');
        expect(prompts[1]).not.toContain('[USER]\nfirst task');
        expect(plugin.createSession).toHaveBeenCalledTimes(1);
        expect(plugin.deleteSession).not.toHaveBeenCalled();
    });

    test('recreates the OpenCode session when the engine history was rewritten', async () => {
        let awaiting = false;
        let step = 0;
        const created: string[] = [];
        const plugin = mockPlugin({
            getSession: jest.fn(async (id: string) => (created.includes(id) ? { id } : null)),
            createSession: jest.fn(async () => {
                const id = `ses_rewrite_${created.length + 1}`;
                created.push(id);
                return { id };
            }),
            sendPrompt: jest.fn(async () => {
                awaiting = true;
                return { admitted: true, busy: false, messageId: `msg_${step}` };
            }),
            readEvents: jest.fn(async () => {
                if (!awaiting) return [];
                awaiting = false;
                step += 1;
                return [
                    { key: `text-${step}`, event: { kind: 'text', text: 'ok', time: step } },
                    { key: `step-${step}`, event: { kind: 'step', tokens: 4, cost: 0, finish: 'stop', time: step } },
                ];
            }),
        });
        const instance = provider(plugin);

        await instance.chat([{ role: 'user', content: 'old task' }], {
            model: 'big-pickle',
            sessionId: 'ses_engine_rewrite',
        });
        await instance.chat(
            [
                { role: 'system', content: 'rules' },
                { role: 'user', content: 'trimmed task' },
            ],
            { model: 'big-pickle', sessionId: 'ses_engine_rewrite' },
        );

        const prompts = (plugin.sendPrompt as jest.Mock).mock.calls.map((call) => call[1] as string);
        expect(prompts[1]).toContain('[SYSTEM]\nrules');
        expect(prompts[1]).toContain('[USER]\ntrimmed task');
        expect(plugin.createSession).toHaveBeenCalledTimes(2);
        expect(plugin.deleteSession).toHaveBeenCalledWith('ses_rewrite_1');
    });

    test('exposes provider-owned sessions so the agent can hide them from auto-pick', async () => {
        const plugin = mockPlugin({ getSession: jest.fn(async () => null) });
        const instance = provider(plugin);

        await instance.chat([{ role: 'user', content: 'hi' }], {
            model: 'big-pickle',
            sessionId: 'ses_engine_owned',
        });

        const owned = await readOwnedProviderSessionIds();
        expect(owned.has('ses_temporary')).toBe(true);
        expect(owned.has('ses_engine_owned')).toBe(false);
    });

    test('recreates the session when the engine store dropped the oldest turns', async () => {
        let awaiting = false;
        let step = 0;
        const created: string[] = [];
        const plugin = mockPlugin({
            getSession: jest.fn(async (id: string) => (created.includes(id) ? { id } : null)),
            createSession: jest.fn(async () => {
                const id = `ses_pruned_${created.length + 1}`;
                created.push(id);
                return { id };
            }),
            sendPrompt: jest.fn(async () => {
                awaiting = true;
                return { admitted: true, busy: false, messageId: `msg_${step}` };
            }),
            readEvents: jest.fn(async () => {
                if (!awaiting) return [];
                awaiting = false;
                step += 1;
                return [
                    { key: `text-${step}`, event: { kind: 'text', text: 'ok', time: step } },
                    { key: `step-${step}`, event: { kind: 'step', tokens: 4, cost: 0, finish: 'stop', time: step } },
                ];
            }),
        });
        const instance = provider(plugin);

        await instance.chat([{ role: 'user', content: 'very old task' }], {
            model: 'big-pickle',
            sessionId: 'ses_engine_pruned',
        });
        await instance.chat(
            [
                { role: 'user', content: 'recent task' },
                { role: 'assistant', content: 'done' },
                { role: 'user', content: 'new task' },
            ],
            { model: 'big-pickle', sessionId: 'ses_engine_pruned' },
        );

        const prompts = (plugin.sendPrompt as jest.Mock).mock.calls.map((call) => call[1] as string);
        expect(prompts[1]).toContain('[USER]\nrecent task');
        expect(prompts[1]).toContain('[USER]\nnew task');
        expect(plugin.createSession).toHaveBeenCalledTimes(2);
        expect(plugin.deleteSession).toHaveBeenCalledWith('ses_pruned_1');
    });

    test('picks the first OpenCode model when no model is stored yet', async () => {
        const plugin = mockPlugin();
        const instance = provider(plugin);

        await instance.chat([{ role: 'user', content: 'hi' }], {
            model: '',
            sessionId: 'ses_existing_topic',
        });

        expect(plugin.setModel).toHaveBeenCalledWith('ses_existing_topic', {
            id: 'beam-free',
            providerID: 'opencode',
        });
    });

    test('reports a busy OpenCode session as a retryable chat error and cleans up', async () => {
        const plugin = mockPlugin({
            getSession: jest.fn(async () => null),
            sendPrompt: jest.fn(async () => ({ admitted: false, busy: true })),
        });
        const instance = provider(plugin);

        await expect(instance.chat([{ role: 'user', content: 'hi' }], {
            model: 'big-pickle',
        })).rejects.toThrow(/chat failed: 429/);
        expect(plugin.deleteSession).toHaveBeenCalledWith('ses_temporary');
    });

    test('interrupts the session on abort', async () => {
        const controller = new AbortController();
        const plugin = mockPlugin({
            getSession: jest.fn(async () => null),
            sendPrompt: jest.fn(async () => {
                controller.abort();
                return { admitted: true, busy: false };
            }),
        });
        const instance = provider(plugin);

        await expect(instance.chat([{ role: 'user', content: 'hi' }], {
            model: 'big-pickle',
            signal: controller.signal,
        })).rejects.toThrow(/aborted/);
        expect(plugin.interruptSession).toHaveBeenCalledWith('ses_temporary');
        expect(plugin.deleteSession).toHaveBeenCalledWith('ses_temporary');
    });

    test('returns DurevEngine-owned tool calls captured from the model transport', async () => {
        const dir = await fs.mkdtemp(join(tmpdir(), 'durev-bridge-'));
        const previous = process.env.DUREVCODE_TOOL_BRIDGE_DIR;
        process.env.DUREVCODE_TOOL_BRIDGE_DIR = dir;
        try {
            const plugin = mockPlugin({
                sendPrompt: jest.fn(async (sessionId: string) => {
                    const configPath = join(dir, `${sessionId}.config.json`);
                    const config = JSON.parse(await fs.readFile(configPath, 'utf8')) as {
                        turnId: string;
                        tools: Array<{ name: string }>;
                    };
                    expect(config.tools.map((tool) => tool.name)).toContain('read');
                    await fs.appendFile(
                        join(dir, `${sessionId}.calls.jsonl`),
                        `${JSON.stringify({ turnId: config.turnId, id: 'call_1', name: 'read', args: { path: 'package.json' } })}\n` +
                            `${JSON.stringify({ turnId: config.turnId, done: true })}\n`,
                        'utf8',
                    );
                    return { admitted: true, busy: false, messageId: 'msg_tool' };
                }),
            });
            const instance = provider(plugin);

            const response = await instance.chat(
                [{ role: 'user', content: 'read package.json' }],
                {
                    model: 'big-pickle',
                    sessionId: 'ses_bridge',
                    tools: [{
                        name: 'read',
                        description: 'Read a file',
                        parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
                    }],
                },
            );

            expect(response.calls).toEqual([{ id: 'call_1', name: 'read', args: { path: 'package.json' } }]);
            await expect(fs.readFile(join(dir, 'ses_bridge.config.json'), 'utf8')).rejects.toThrow();
        } finally {
            if (previous === undefined) delete process.env.DUREVCODE_TOOL_BRIDGE_DIR;
            else process.env.DUREVCODE_TOOL_BRIDGE_DIR = previous;
            await fs.rm(dir, { recursive: true, force: true });
        }
    });

    test('text mode keeps the text protocol and never creates a native bridge', async () => {
        const dir = await fs.mkdtemp(join(tmpdir(), 'durev-text-'));
        const previous = process.env.DUREVCODE_TOOL_BRIDGE_DIR;
        process.env.DUREVCODE_TOOL_BRIDGE_DIR = dir;
        try {
            const plugin = mockPlugin({
                sendPrompt: jest.fn(async (sessionId: string, prompt: string) => {
                    expect(prompt).toContain('DUREVENGINE TEXT TOOL MODE');
                    expect(prompt).toContain('[SYSTEM]\nTOOL CALLING');
                    expect(prompt).not.toContain('DUREVENGINE TOOL MODE: tools are executed');
                    expect(prompt).not.toContain('FALLBACK TOOL CALLING');
                    await expect(fs.readFile(join(dir, `${sessionId}.config.json`), 'utf8')).rejects.toThrow();
                    return { admitted: true, busy: false, messageId: 'msg_text' };
                }),
            });
            const instance = provider(plugin, mockCatalog(), { toolMode: 'text' });
            expect(instance.nativeTools).toBe(false);

            const response = await instance.chat(
                [
                    { role: 'system', content: 'TOOL CALLING (this chat API has no native tool calls)' },
                    { role: 'user', content: 'read package.json' },
                ],
                {
                    model: 'big-pickle',
                    sessionId: 'ses_text',
                    tools: [{
                        name: 'read',
                        description: 'Read a file',
                        parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
                    }],
                },
            );

            expect(response.calls).toEqual([]);
            await expect(fs.readFile(join(dir, 'ses_text.config.json'), 'utf8')).rejects.toThrow();
        } finally {
            if (previous === undefined) delete process.env.DUREVCODE_TOOL_BRIDGE_DIR;
            else process.env.DUREVCODE_TOOL_BRIDGE_DIR = previous;
            await fs.rm(dir, { recursive: true, force: true });
        }
    });

    test('auto mode falls back to text tool blocks when no native call was captured', async () => {
        const plugin = mockPlugin({
            readEvents: jest.fn()
                .mockResolvedValueOnce([])
                .mockResolvedValueOnce([
                    {
                        key: 'text-1',
                        event: {
                            kind: 'text',
                            text: 'Читаю <tool>{"name":"read","arguments":{"path":"package.json"}}</tool>',
                            time: 2,
                        },
                    },
                    { key: 'step-1', event: { kind: 'step', tokens: 4, cost: 0, finish: 'stop', time: 3 } },
                ])
                .mockResolvedValue([]),
        });
        const prompts: string[] = [];
        plugin.sendPrompt.mockImplementation(async (_sessionId: string, prompt: string) => {
            prompts.push(prompt);
            return { admitted: true, busy: false, messageId: 'msg_auto' };
        });
        const deltas: string[] = [];
        const instance = provider(plugin, mockCatalog(), { toolMode: 'auto' });

        const response = await instance.chat([{ role: 'user', content: 'read package.json' }], {
            model: 'big-pickle',
            sessionId: 'ses_auto',
            tools: [{
                name: 'read',
                description: 'Read a file',
                parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
            }],
            onDelta: (delta) => { if (delta.text) deltas.push(delta.text); },
        });

        expect(instance.nativeTools).toBe(true);
        expect(prompts[0]).toContain('FALLBACK TOOL CALLING');
        expect(response.calls).toEqual([{ id: 'text-tool-1', name: 'read', args: { path: 'package.json' } }]);
        expect(response.text).toBe('Читаю');
        expect(deltas).toEqual(['Читаю ']);
    });

    test('an assistant turn that ends with tool calls but no text does not time out', async () => {
        const plugin = mockPlugin({
            readEvents: jest.fn()
                .mockResolvedValueOnce([])
                .mockResolvedValueOnce([
                    { key: 'step-tool-only', event: { kind: 'step', tokens: 9, cost: 0, finish: 'tool-calls', time: 2 } },
                ])
                .mockResolvedValue([]),
        });
        const instance = provider(plugin);

        const response = await instance.chat([{ role: 'user', content: 'read package.json' }], {
            model: 'big-pickle',
            sessionId: 'ses_tool_only',
        });

        expect(response.text).toBe('');
        expect(response.calls).toEqual([]);
        expect(plugin.sendPrompt).toHaveBeenCalledTimes(1);
    });

    test('a length-limited turn finishes instead of waiting for the timeout', async () => {
        const plugin = mockPlugin({
            readEvents: jest.fn()
                .mockResolvedValueOnce([])
                .mockResolvedValueOnce([
                    { key: 'text-1', event: { kind: 'text', text: 'частичный ответ', time: 2 } },
                    { key: 'step-1', event: { kind: 'step', tokens: 5, cost: 0, finish: 'length', time: 3 } },
                ])
                .mockResolvedValue([]),
        });
        const instance = provider(plugin);
        const started = Date.now();

        const response = await instance.chat([{ role: 'user', content: 'hi' }], {
            model: 'big-pickle',
            sessionId: 'ses_length',
        });

        expect(response.text).toBe('частичный ответ');
        expect(response.finish).toBe('length');
        expect(Date.now() - started).toBeLessThan(900);
    });

    test('a lock left by a crashed turn is repaired before the next prompt', async () => {
        const snapshot = [{ permission: 'bash', pattern: '*', action: 'deny' as const }];
        await fs.writeFile(
            markerPath('ses_crashed'),
            JSON.stringify({ sessionId: 'ses_crashed', pid: 2147483646, at: Date.now(), rules: snapshot }),
            'utf8',
        );
        const plugin = mockPlugin();
        const instance = provider(plugin);

        await instance.chat([{ role: 'user', content: 'hi' }], {
            model: 'big-pickle',
            sessionId: 'ses_existing_topic',
        });

        expect(plugin.setSessionPermissions).toHaveBeenCalledWith('ses_crashed', snapshot);
        await expect(fs.readFile(markerPath('ses_crashed'), 'utf8')).rejects.toThrow();
    });

    test('leaves unrelated json files in the turn lock directory alone', async () => {
        const unrelated = join(lockDir, 'provider-sessions.json');
        await fs.writeFile(unrelated, JSON.stringify({ version: 1, sessions: { other: { sessionId: 'ses_x' } } }), 'utf8');
        const plugin = mockPlugin();
        const instance = provider(plugin);

        await instance.chat([{ role: 'user', content: 'hi' }], {
            model: 'big-pickle',
            sessionId: 'ses_existing_topic',
        });

        const raw = await fs.readFile(unrelated, 'utf8');
        expect(JSON.parse(raw)).toEqual({ version: 1, sessions: { other: { sessionId: 'ses_x' } } });
        await fs.rm(unrelated, { force: true });
    });

    test('a live turn lock is left alone and the marker is removed after the turn', async () => {
        await fs.writeFile(
            markerPath('ses_live_other'),
            JSON.stringify({ sessionId: 'ses_live_other', pid: process.pid, at: Date.now(), rules: null }),
            'utf8',
        );
        const seenMarker: boolean[] = [];
        const plugin = mockPlugin({
            sendPrompt: jest.fn(async () => {
                try {
                    await fs.readFile(markerPath('ses_existing_topic'), 'utf8');
                    seenMarker.push(true);
                } catch {
                    seenMarker.push(false);
                }
                return { admitted: true, busy: false, messageId: 'msg_lock' };
            }),
        });
        const instance = provider(plugin);

        await instance.chat([{ role: 'user', content: 'hi' }], {
            model: 'big-pickle',
            sessionId: 'ses_existing_topic',
        });

        expect(seenMarker).toEqual([true]);
        expect(plugin.setSessionPermissions).not.toHaveBeenCalledWith('ses_live_other', expect.anything());
        await expect(fs.readFile(markerPath('ses_existing_topic'), 'utf8')).rejects.toThrow();
    });

    test('reports provider cache tokens from the proxied session snapshot', async () => {
        const plugin = mockPlugin({
            readContextSnapshot: jest.fn(async () => ({
                input: 10,
                output: 2,
                reasoning: 15,
                cacheRead: 120,
                cacheWrite: 8,
            })),
        });
        const instance = provider(plugin);

        const response = await instance.chat([{ role: 'user', content: 'hi' }], {
            model: 'big-pickle',
            sessionId: 'ses_cache',
        });

        expect(plugin.readContextSnapshot).toHaveBeenCalledWith('ses_cache');
        expect(response.usage).toEqual({ in: 12, out: 0, reasoning: 15, cacheRead: 120, cacheWrite: 8 });
    });

    test('native mode does not parse text tool blocks as calls', async () => {
        const plugin = mockPlugin({
            readEvents: jest.fn()
                .mockResolvedValueOnce([])
                .mockResolvedValueOnce([
                    {
                        key: 'text-1',
                        event: {
                            kind: 'text',
                            text: '<tool>{"name":"read","arguments":{"path":"package.json"}}</tool>',
                            time: 2,
                        },
                    },
                    { key: 'step-1', event: { kind: 'step', tokens: 4, cost: 0, finish: 'stop', time: 3 } },
                ])
                .mockResolvedValue([]),
        });
        const prompts: string[] = [];
        plugin.sendPrompt.mockImplementation(async (_sessionId: string, prompt: string) => {
            prompts.push(prompt);
            return { admitted: true, busy: false, messageId: 'msg_native' };
        });
        const deltas: string[] = [];
        const instance = provider(plugin, mockCatalog(), { toolMode: 'native' });

        const response = await instance.chat([{ role: 'user', content: 'read package.json' }], {
            model: 'big-pickle',
            sessionId: 'ses_native',
            tools: [{
                name: 'read',
                description: 'Read a file',
                parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
            }],
            onDelta: (delta) => { if (delta.text) deltas.push(delta.text); },
        });

        expect(prompts[0]).not.toContain('FALLBACK TOOL CALLING');
        expect(response.calls).toEqual([]);
        expect(deltas.join('')).toContain('<tool>');
    });

    test('native mode uses the text protocol for a catalog model without tool support', async () => {
        const noToolsCatalog = parseModelsDevCatalog({
            opencode: {
                id: 'opencode',
                models: {
                    'no-tools': {
                        id: 'no-tools',
                        name: 'No Tools',
                        cost: { input: 0, output: 0 },
                        tool_call: false,
                        capabilities: { tools: false },
                    },
                },
            },
        });
        const plugin = mockPlugin({
            listModels: jest.fn(async () => [{ id: 'no-tools', providerID: 'opencode', name: 'No Tools', tool_call: false }]),
            readEvents: jest.fn()
                .mockResolvedValueOnce([])
                .mockResolvedValueOnce([
                    {
                        key: 'text-1',
                        event: {
                            kind: 'text',
                            text: 'Читаю <tool>{"name":"read","arguments":{"path":"package.json"}}</tool>',
                            time: 2,
                        },
                    },
                    { key: 'step-1', event: { kind: 'step', tokens: 4, cost: 0, finish: 'stop', time: 3 } },
                ])
                .mockResolvedValue([]),
        });
        const prompts: string[] = [];
        plugin.sendPrompt.mockImplementation(async (_sessionId: string, prompt: string) => {
            prompts.push(prompt);
            return { admitted: true, busy: false, messageId: 'msg_no_tools' };
        });
        const instance = provider(plugin, mockCatalog(noToolsCatalog), { toolMode: 'native' });

        const response = await instance.chat([{ role: 'user', content: 'read package.json' }], {
            model: 'no-tools',
            sessionId: 'ses_no_tools',
            tools: [{
                name: 'read',
                description: 'Read a file',
                parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
            }],
        });

        expect(prompts[0]).toContain('FALLBACK TOOL CALLING');
        expect(response.calls).toEqual([{ id: 'text-tool-1', name: 'read', args: { path: 'package.json' } }]);
        expect(response.text).toBe('Читаю');
    });
});
