import { strict as assert } from 'assert';
import { writeFileSync } from 'node:fs';
import { DurevcodeAgent } from '../agent';

const SESSION = {
    id: 'ses_stamp01',
    title: 'Demo',
    directory: '/repo',
    agent: 'build',
    model: '{"id":"test-model","providerID":"openai"}',
    time_created: 900000,
    time_updated: 950000,
    cost: 0,
    tokens_input: 0,
    tokens_output: 0,
    tokens_reasoning: 0,
};

let counter = 0;

function makeAgent(): DurevcodeAgent {
    counter += 1;
    return new DurevcodeAgent({
        name: 'durevcode-stamp',
        plugins: {},
        telegram: { token: 'x' },
        opencode: {
            baseUrl: 'http://127.0.0.1:1',
            timeoutMs: 1000,
            maxRetries: 0,
            dbPath: '',
            autoServe: false,
            binPath: 'opencode-test-bin',
        },
        durevcode: {
            chatId: 1,
            directory: '/repo',
            allowedUsers: [],
            maxSessions: 3,
            useThreads: false,
            statePath: `/tmp/opencode/durevcode-stamp-state-${process.pid}-${counter}.json`,
            pollMs: 1000,
            idleSec: 90,
        } as never,
    });
}

type Call = { op: string; params: Record<string, unknown> };

function telegramStub(calls: Call[]): Record<string, unknown> {
    return {
        sendMessage: async (params: Record<string, unknown>) => {
            calls.push({ op: 'send', params });
            return { message_id: calls.length };
        },
        editMessageText: async (params: Record<string, unknown>) => {
            calls.push({ op: 'edit', params });
            return true;
        },
        editMessageReplyMarkup: async () => true,
        deleteMessage: async () => true,
        sendChatAction: async () => true,
        answerCallbackQuery: async () => true,
        pinChatMessage: async () => true,
        createForumTopic: async () => ({ message_thread_id: 9, name: 't', icon_color: 0 }),
        editForumTopic: async () => true,
        closeForumTopic: async () => true,
        reopenForumTopic: async () => true,
        downloadFile: async () => Buffer.from('x'),
    };
}

async function attach(agent: DurevcodeAgent, telegram: unknown): Promise<Record<string, unknown>> {
    const state = (await (agent as unknown as {
        attachSession: (t: unknown, s: unknown) => Promise<unknown>;
    }).attachSession(telegram, SESSION)) as Record<string, unknown>;
    (agent as unknown as { watched: Map<string, unknown> }).watched.set(SESSION.id, state);
    return state;
}

describe('runtime stamp', () => {
    test('decorated Telegram calls carry one footer on send and edit', async () => {
        const agent = makeAgent();
        const calls: Call[] = [];
        const telegram = telegramStub(calls);
        (agent as unknown as { activeEngine: string }).activeEngine = 'opencode';
        (agent as unknown as { lastStampProvider: string }).lastStampProvider = 'openai';
        (agent as unknown as { lastStampModel: string }).lastStampModel = 'gpt-5';
        (agent as unknown as { decorateTelegram: (t: unknown) => void }).decorateTelegram(telegram);

        await (telegram.sendMessage as (p: Record<string, unknown>) => Promise<unknown>)({
            chat_id: 1,
            text: 'Hello',
            parse_mode: 'HTML',
        });
        await (telegram.editMessageText as (p: Record<string, unknown>) => Promise<unknown>)({
            chat_id: 1,
            message_id: 2,
            text: 'Edit',
        });
        await (telegram.sendMessage as (p: Record<string, unknown>) => Promise<unknown>)({
            chat_id: 1,
            text: 'Hello\n\n<i>OpenCode, openai, gpt-5</i>',
            parse_mode: 'HTML',
        });

        assert.equal(calls.length, 3);
        const html = String(calls[0].params.text);
        const plain = String(calls[1].params.text);
        const repeated = String(calls[2].params.text);
        assert.match(html, /^Hello\n\n<i>OpenCode, openai, gpt-5<\/i>$/);
        assert.match(plain, /^Edit\n\nOpenCode, openai, gpt-5$/);
        assert.equal(repeated.match(/OpenCode,/g)?.length, 1);
    });

    test('a message edit keeps the model of its own topic', async () => {
        const agent = makeAgent();
        const calls: Call[] = [];
        const telegram = telegramStub(calls);
        (agent as unknown as { decorateTelegram: (t: unknown) => void }).decorateTelegram(telegram);
        const first = await attach(agent, telegram);
        (first as { threadId: number | null }).threadId = 11;
        (first as { session: Record<string, unknown> }).session = {
            ...(first.session as Record<string, unknown>),
            model: JSON.stringify({ id: 'muse-ember-1.0', providerID: 'opencode' }),
        };
        const second = {
            ...first,
            threadId: 22,
            session: { ...(first.session as Record<string, unknown>), id: 'ses_stamp02', model: JSON.stringify({ id: 'big-pickle', providerID: 'opencode' }) },
        };
        (agent as unknown as { watched: Map<string, unknown> }).watched.set('ses_stamp02', second);
        const internals = agent as unknown as {
            rememberStampState: (state: unknown) => void;
            deliverMessage: (t: unknown, s: unknown, text: string) => Promise<number>;
        };

        const firstId = await internals.deliverMessage(telegram, first, 'first answer');
        await internals.deliverMessage(telegram, second, 'second answer');
        internals.rememberStampState(second);
        await (telegram.editMessageText as (p: Record<string, unknown>) => Promise<unknown>)({
            chat_id: 1,
            message_id: firstId,
            text: 'edited first answer',
        });

        const edit = calls.filter((call) => call.op === 'edit').at(-1);
        
        assert.ok(edit);
        assert.match(String(edit.params.text), /OpenCode, OpenCode API, muse-ember-1\.0/);
        assert.doesNotMatch(String(edit.params.text), /big-pickle/);
    });

    test('a free model from another provider is not stamped as OpenCode API', async () => {
        const agent = makeAgent();
        const calls: Call[] = [];
        const telegram = telegramStub(calls);
        (agent as unknown as { activeEngine: string }).activeEngine = 'opencode';
        const state = await attach(agent, telegram);
        (state as { session: Record<string, unknown> }).session = {
            ...(state.session as Record<string, unknown>),
            model: JSON.stringify({ id: 'community-small', providerID: 'community' }),
        };
        (agent as unknown as { decorateTelegram: (t: unknown) => void }).decorateTelegram(telegram);
        await (agent as unknown as {
            deliverMessage: (t: unknown, s: unknown, text: string) => Promise<number>;
        }).deliverMessage(telegram, state, 'free answer');

        const sent = calls.filter((call) => call.op === 'send' && String(call.params.text).includes('free answer')).at(-1);
        assert.ok(sent);
        assert.match(String(sent.params.text), /OpenCode, community, community-small/);
        assert.doesNotMatch(String(sent.params.text), /OpenCode API/);
    });

    test('a free opencode model is stamped as OpenCode Free', async () => {
        const agent = makeAgent();
        const calls: Call[] = [];
        const telegram = telegramStub(calls);
        const plugin = {};
        const internals = agent as unknown as {
            getPlugin: () => unknown;
            engineOrNull: (state: unknown) => unknown;
            cacheKey: (source: object) => string;
            catalogEpoch: number;
            modelCatalogCache: Map<string, { at: number; epoch: number; models: Array<{ id: string; providerID: string; cost: Array<{ input: number; output: number }> }> }>;
            stampForState: (state: unknown) => { provider: string; model: string };
        };
        internals.getPlugin = () => plugin;
        const state = await attach(agent, telegram);
        (state as { session: Record<string, unknown> }).session = {
            ...(state.session as Record<string, unknown>),
            model: JSON.stringify({ id: 'free-opencode', providerID: 'opencode' }),
        };
        internals.engineOrNull(state);
        internals.modelCatalogCache.set(internals.cacheKey(plugin), {
            at: Date.now(),
            epoch: internals.catalogEpoch,
            models: [{ id: 'free-opencode', providerID: 'opencode', cost: [{ input: 0, output: 0 }] }],
        });

        const info = internals.stampForState(state);
        assert.equal(info.provider, 'OpenCode Free');
        assert.doesNotMatch(info.provider, /API/);
    });

    test('long answers are split with a footer on every part', async () => {
        const agent = makeAgent();
        const calls: Call[] = [];
        const telegram = telegramStub(calls);
        (agent as unknown as { decorateTelegram: (t: unknown) => void }).decorateTelegram(telegram);
        const state = await attach(agent, telegram);
        await (agent as unknown as {
            deliverMessage: (t: unknown, s: unknown, text: string) => Promise<number | null>;
        }).deliverMessage(telegram, state, 'word '.repeat(1800));

        const sent = calls.filter((call) => call.op === 'send');
        assert.ok(sent.length > 1);
        for (const call of sent) {
            const text = String(call.params.text);
            assert.ok(text.length <= 4096);
            assert.match(text, /\n\n<i>OpenCode, openai, test-model<\/i>$/);
        }
    });

    test('DurevEngine footer follows the model selected in the session', async () => {
        const agent = makeAgent();
        const internals = agent as unknown as {
            activeEngine: string;
            activeProvider: string;
            engineProvider: { defaultModel: string } | null;
            decorateTelegram: (t: unknown) => void;
            deliverMessage: (t: unknown, s: unknown, text: string) => Promise<number | null>;
        };
        internals.activeEngine = 'durevengine';
        internals.activeProvider = 'cloudru';
        (agent.config as { engineModel?: string }).engineModel = 'openai/gpt-5-chat';
        internals.engineProvider = { defaultModel: 'GigaChat/GigaChat-4-708B-A41' };
        const calls: Call[] = [];
        const telegram = telegramStub(calls);
        internals.decorateTelegram(telegram);
        const state = await attach(agent, telegram);
        (state.session as { model: string }).model = JSON.stringify({
            id: 'GigaChat/GigaChat-4-708B-A41',
            providerID: 'cloudru',
        });

        await internals.deliverMessage(telegram, state, 'answer');

        const sent = calls.filter((call) => call.op === 'send').at(-1);
        assert.ok(sent, 'answer was sent');
        assert.match(
            String(sent.params.text),
            /\n\n<i>DurevEngine, Cloud.ru, GigaChat\/GigaChat-4-708B-A41<\/i>$/,
        );
    });

    test('switching back to OpenCode restores its own stamp instead of the DurevEngine model', async () => {
        const agent = makeAgent();
        const internals = agent as unknown as {
            activeEngine: string;
            activeProvider: string;
            lastStampProvider: string;
            lastStampModel: string;
            stampModelByEngine: Map<string, string>;
            getPlugin: (name: string) => unknown;
            isPluginActive: (name: string) => boolean;
            activatePlugin: (...args: unknown[]) => Promise<void>;
            listSessionsForSwitch: (...args: unknown[]) => Promise<unknown[]>;
            applyEngineModels: (...args: unknown[]) => Promise<void>;
            carrySessionsToEngine: (...args: unknown[]) => Promise<void>;
            rekeyPersistedSessionsToEngine: (...args: unknown[]) => Promise<void>;
            bindEngineEvents: () => void;
            resetEngineRuntimeState: (...args: unknown[]) => void;
            activateEngine: (kind: string) => Promise<void>;
            runtimeStamp: (html: boolean) => string;
        };
        internals.activeEngine = 'durevengine';
        internals.activeProvider = 'cloudru';
        internals.lastStampProvider = 'cloudru';
        internals.lastStampModel = 'GigaChat/GigaChat-4-708B-A41';
        internals.stampModelByEngine.set('opencode', 'big-pickle');
        const fakeEngine = { subscribeEvents: () => () => {} };
        internals.getPlugin = (name: string) =>
            name === 'durevcode' || name === 'opencode' ? fakeEngine : null;
        internals.isPluginActive = () => false;
        internals.activatePlugin = async () => {};
        internals.listSessionsForSwitch = async () => [];
        internals.applyEngineModels = async () => {};
        internals.carrySessionsToEngine = async () => {};
        internals.rekeyPersistedSessionsToEngine = async () => {};
        internals.bindEngineEvents = () => {};
        internals.resetEngineRuntimeState = () => {};

        await internals.activateEngine('opencode');

        assert.equal(internals.runtimeStamp(false), 'OpenCode, big-pickle');
    });

    test('an engine switch with no remembered OpenCode model stays honest', async () => {
        const agent = makeAgent();
        const internals = agent as unknown as {
            activeEngine: string;
            activeProvider: string;
            lastStampProvider: string;
            lastStampModel: string;
            getPlugin: (name: string) => unknown;
            isPluginActive: (name: string) => boolean;
            activatePlugin: (...args: unknown[]) => Promise<void>;
            listSessionsForSwitch: (...args: unknown[]) => Promise<unknown[]>;
            applyEngineModels: (...args: unknown[]) => Promise<void>;
            carrySessionsToEngine: (...args: unknown[]) => Promise<void>;
            rekeyPersistedSessionsToEngine: (...args: unknown[]) => Promise<void>;
            bindEngineEvents: () => void;
            resetEngineRuntimeState: (...args: unknown[]) => void;
            activateEngine: (kind: string) => Promise<void>;
            runtimeStamp: (html: boolean) => string;
        };
        internals.activeEngine = 'durevengine';
        internals.activeProvider = 'cloudru';
        internals.lastStampProvider = 'cloudru';
        internals.lastStampModel = 'GigaChat/GigaChat-4-708B-A41';
        const fakeEngine = { subscribeEvents: () => () => {} };
        internals.getPlugin = (name: string) =>
            name === 'durevcode' || name === 'opencode' ? fakeEngine : null;
        internals.isPluginActive = () => false;
        internals.activatePlugin = async () => {};
        internals.listSessionsForSwitch = async () => [];
        internals.applyEngineModels = async () => {};
        internals.carrySessionsToEngine = async () => {};
        internals.rekeyPersistedSessionsToEngine = async () => {};
        internals.bindEngineEvents = () => {};
        internals.resetEngineRuntimeState = () => {};

        await internals.activateEngine('opencode');

        assert.equal(internals.runtimeStamp(false), 'OpenCode');
    });

    test('the OpenCode model survives a restart through the state file', () => {
        const agent = makeAgent();
        const internals = agent as unknown as {
            activeEngine: string;
            config: { durevcode: { statePath: string } };
            loadPersisted: () => void;
            runtimeStamp: (html: boolean) => string;
        };
        writeFileSync(internals.config.durevcode.statePath, JSON.stringify({
            version: 1,
            engine: 'opencode',
            stampModels: { opencode: 'big-pickle' },
            sessions: {},
        }));
        internals.activeEngine = 'opencode';
        internals.loadPersisted();
        assert.equal(internals.runtimeStamp(false), 'OpenCode, big-pickle');
    });

    test('the pinned context card footer follows the current model', async () => {
        const agent = makeAgent();
        const calls: Call[] = [];
        const telegram = telegramStub(calls);
        const internals = agent as unknown as {
            activeEngine: string;
            decorateTelegram: (t: unknown) => void;
            sendFreshPin: (t: unknown, s: unknown) => Promise<boolean>;
            refreshContext: (t: unknown, s: unknown) => Promise<void>;
        };
        internals.activeEngine = 'opencode';
        internals.decorateTelegram(telegram);
        const state = await attach(agent, telegram);
        (state.session as { model: string }).model = JSON.stringify({ id: 'model-a', providerID: 'openai' });
        assert.equal(await internals.sendFreshPin(telegram, state), true);

        (state.session as { model: string }).model = JSON.stringify({ id: 'model-b', providerID: 'opencode-go' });
        await internals.refreshContext(telegram, state);

        const edit = calls.filter((call) => call.op === 'edit').at(-1);
        assert.ok(edit, 'the pinned card is edited');
        assert.match(String(edit.params.text), /<i>OpenCode, OpenCode Go, model-b<\/i>$/);
        assert.doesNotMatch(String(edit.params.text), /model-a/);
    });

    test('the footer can be switched off from the env flag', async () => {
        const agent = makeAgent();
        (agent.config.durevcode as { runtimeStamp?: boolean }).runtimeStamp = false;
        const calls: Call[] = [];
        const telegram = telegramStub(calls);
        const internals = agent as unknown as {
            activeEngine: string;
            decorateTelegram: (t: unknown) => void;
            deliverMessage: (t: unknown, s: unknown, text: string) => Promise<number>;
        };
        internals.activeEngine = 'opencode';
        internals.decorateTelegram(telegram);
        const state = await attach(agent, telegram);
        await internals.deliverMessage(telegram, state, 'answer');
        const sent = calls.filter((call) => call.op === 'send').at(-1);
        assert.ok(sent, 'answer was sent');
        assert.equal(String(sent.params.text), 'answer');
    });

    test('the footer never invents a provider or model it does not know', () => {
        const agent = makeAgent();
        const internals = agent as unknown as {
            activeEngine: string;
            lastStampModel: string;
            lastStampProvider: string;
            runtimeStamp: (html: boolean) => string;
        };
        internals.activeEngine = 'opencode';
        internals.lastStampModel = '';
        internals.lastStampProvider = '';
        assert.equal(internals.runtimeStamp(false), 'OpenCode');
        assert.doesNotMatch(internals.runtimeStamp(false), /unknown/);
    });
});
