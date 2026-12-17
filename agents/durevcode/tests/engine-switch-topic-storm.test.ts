import { rmSync, writeFileSync } from 'node:fs';
import { DurevcodeAgent, PLUGIN_NAMES, sessionTagOf } from '../agent';

const SESSION = {
    id: 'ses_storm01',
    title: 'Storm',
    directory: '/repo',
    agent: 'build',
    model: '{"id":"test-model"}',
    time_created: 900000,
    time_updated: 950000,
    cost: 0,
    tokens_input: 0,
    tokens_output: 0,
    tokens_reasoning: 0,
};

interface Internals {
    config: { durevcode: { statePath: string } };
    watched: Map<string, Record<string, unknown>>;
    persisted: Record<string, Record<string, unknown>>;
    tombstonedSessions: Map<string, number>;
    topicTags: Map<string, { sessionId: string; threadId: number; at: number }>;
    goneStrikes: Map<string, number>;
    engineSwitchedAt: number;
    attachSuppressedUntil: number;
    attachSession: (
        telegram: unknown,
        session: unknown,
        threadId?: number,
        userId?: number | null,
        laneChatId?: number,
        allowCreate?: boolean,
    ) => Promise<Record<string, unknown>>;
    markTopicGoneSuspect: (telegram: unknown, state: Record<string, unknown>) => Promise<void>;
    onTopicGone: (telegram: unknown, state: Record<string, unknown>) => Promise<void>;
    rebindForeignEngineThread: (
        telegram: unknown,
        opencode: unknown,
        message: unknown,
        threadId: number,
    ) => Promise<boolean>;
    pinContextMessage: (telegram: unknown, state: Record<string, unknown>) => Promise<string>;
    sendFreshPin: (telegram: unknown, state: Record<string, unknown>) => Promise<boolean>;
    suppressMissingTopic: (sessionId: string, threadId: number | null) => void;
    resolveSessionIds: () => Promise<string[]>;
    rekeyPersistedSessionsToEngine: (target: unknown, engineKey: string) => Promise<void>;
    listModelsCached: (
        source: { listModels: () => Promise<Array<{ id: string; providerID: string }>> },
    ) => Promise<Array<{ id: string; providerID: string }>>;
    inboundPlainChat: (telegram: unknown, opencode: unknown, chatId: number, message: unknown) => Promise<void>;
    handleInbound: (telegram: unknown, opencode: unknown, message: unknown) => Promise<void>;
}

function internals(agent: DurevcodeAgent): Internals {
    return agent as unknown as Internals;
}

let counter = 0;

beforeEach(() => {
    counter += 1;
    jest.spyOn(Date, 'now').mockImplementation(() => 1_000_000);
});

afterEach(() => jest.restoreAllMocks());

function makeAgent(): DurevcodeAgent {
    return new DurevcodeAgent({
        name: `durevcode-storm-test-${counter}`,
        plugins: {},
        telegram: { token: 'x' },
        opencode: { baseUrl: 'http://127.0.0.1:1', timeoutMs: 1000, maxRetries: 0, dbPath: '', autoServe: false, binPath: 'opencode-test-bin' },
        durevcode: {
            chatId: 1,
            directory: '/repo',
            allowedUsers: [],
            useThreads: true,
            statePath: `/tmp/opencode/durevcode-storm-${process.pid}-${counter}.json`,
            pollMs: 1000,
            idleSec: 90,
        },
    });
}

function stubTelegram() {
    const creates: number[] = [];
    const telegram = {
        createForumTopic: async () => {
            creates.push(creates.length + 501);
            return { message_thread_id: creates[creates.length - 1], name: 'x', icon_color: 0 };
        },
        sendMessage: async () => ({ message_id: 1 }),
        editMessageText: async () => true,
        editMessageReplyMarkup: async () => true,
        pinChatMessage: async () => true,
        sendChatAction: async () => true,
        deleteMessage: async () => true,
        answerCallbackQuery: async () => true,
        downloadFile: async () => Buffer.from('x'),
    };
    return { telegram, creates };
}

describe('engine-switch topic storm guards', () => {
    test('a runtime engine switch resets stale runtime guards', async () => {
        const agent = makeAgent() as any;
        agent.activeEngine = 'opencode';
        agent.activeProvider = 'modelsdev';
        agent.runtimeStarted = true;
        agent.enginesInitialized = true;
        agent.engineProviders = new Map([['modelsdev', { name: 'modelsdev' }]]);
        agent.getPlugin = jest.fn(() => null);
        agent.activatePlugin = jest.fn(async () => undefined);
        agent.bindEngineEvents = jest.fn();
        agent.savePersisted = jest.fn();
        agent.carrySessionsIntoEngine = jest.fn(async () => undefined);

        await agent.activateEngine('durevengine', 'modelsdev');

        expect(agent.activeEngine).toBe('durevengine');
        expect(agent.engineEpoch).toBe(1);
        expect(agent.engineSwitchedAt).toBe(1_000_000);
        expect(agent.attachSuppressedUntil).toBeGreaterThan(1_000_000);
    });

    test('startup initializes both engines and prefetches both session lists', async () => {
        const agent = makeAgent() as any;
        agent.activeEngine = 'opencode';
        agent.activeProvider = 'modelsdev';
        const opencodeList = jest.fn(async () => []);
        const durevList = jest.fn(async () => []);
        const opencode = {
            listSessions: opencodeList,
            isSuspended: () => false,
            resume: jest.fn(async () => true),
            subscribeEvents: jest.fn(() => () => undefined),
        };
        const durevengine = {
            listSessions: durevList,
            subscribeEvents: jest.fn(() => () => undefined),
        };
        const modelsdev = { listModels: jest.fn(async () => []) };
        agent.getPlugin = jest.fn((name: string) => {
            if (name === PLUGIN_NAMES.OPENCODE) return opencode;
            if (name === PLUGIN_NAMES.DUREVENGINE) return durevengine;
            if (name === PLUGIN_NAMES.MODELSDEV) return modelsdev;
            return null;
        });
        agent.activatePlugin = jest.fn(async () => undefined);
        agent.deactivatePlugin = jest.fn(async () => undefined);

        await agent.initializeEngines();
        await agent.prefetchEngineSessionLists();

        expect(agent.enginesInitialized).toBe(true);
        expect(agent.engineProviders.has('modelsdev')).toBe(true);
        expect(agent.activatePlugin).toHaveBeenCalledWith(PLUGIN_NAMES.OPENCODE, expect.anything());
        expect(agent.activatePlugin).toHaveBeenCalledWith(PLUGIN_NAMES.MODELSDEV, expect.anything());
        expect(agent.activatePlugin).toHaveBeenCalledWith(PLUGIN_NAMES.DUREVENGINE, expect.anything());
        expect(agent.deactivatePlugin).not.toHaveBeenCalled();
        expect(opencodeList).toHaveBeenCalledTimes(1);
        expect(durevList).toHaveBeenCalledTimes(1);
    });

    test('background attach does not create a topic during the switch window', async () => {
        const agent = makeAgent();
        internals(agent).attachSuppressedUntil = 1_000_000 + 60_000;
        const { telegram, creates } = stubTelegram();

        const state = await internals(agent).attachSession(telegram, SESSION, undefined, undefined, undefined, false);

        expect(state.threadId).toBeNull();
        expect(creates).toHaveLength(0);
    });

    test('an inbound message in an unknown topic cannot start a new session during the switch window', async () => {
        const agent = makeAgent() as any;
        internals(agent).attachSuppressedUntil = 1_000_000 + 60_000;
        const createSession = jest.fn(async () => ({ ...SESSION, id: 'ses_new_task' }));
        const getSession = jest.fn(async () => null);
        const opencode = { createSession, getSession, sendPrompt: jest.fn(), listModels: jest.fn(async () => []) };
        const { telegram } = stubTelegram();

        await internals(agent).handleInbound(
            telegram,
            opencode,
            {
                message_id: 900,
                from: { id: 7, is_bot: false },
                chat: { id: agent.config.durevcode.chatId },
                message_thread_id: 777,
                text: 'привет',
            },
        );

        expect(createSession).not.toHaveBeenCalled();
    });

    test('switching to DurevEngine with Models Dev never creates a session or suspends OpenCode', async () => {
        const agent = makeAgent() as any;
        agent.activeEngine = 'opencode';
        agent.activeProvider = 'modelsdev';
        const createSession = jest.fn(async () => {
            throw new Error('must not create a new session');
        });
        const opencode = {
            createSession,
            getSession: jest.fn(async () => ({ ...SESSION })),
            isSuspended: () => false,
            listModels: jest.fn(async () => []),
        };
        const modelsdev = {
            listModels: jest.fn(async () => []),
        };
        agent.getPlugin = jest.fn((name: string) => {
            if (name === PLUGIN_NAMES.OPENCODE) return opencode;
            if (name === PLUGIN_NAMES.MODELSDEV) return modelsdev;
            return null;
        });
        agent.isPluginActive = jest.fn((name: string) => name === PLUGIN_NAMES.OPENCODE);
        agent.activatePlugin = jest.fn(async () => undefined);
        agent.deactivatePlugin = jest.fn(async () => undefined);
        agent.enginesInitialized = true;
        agent.engineProviders = new Map([['modelsdev', { name: 'modelsdev' }]]);
        agent.sessionsToCarryOver = jest.fn(async () => []);
        agent.carrySessionsToEngine = jest.fn(async () => undefined);
        agent.rekeyPersistedSessionsToEngine = jest.fn(async () => undefined);
        agent.resetEngineRuntimeState = jest.fn();
        agent.bindEngineEvents = jest.fn();
        agent.savePersisted = jest.fn();

        await agent.activateEngine('durevengine', 'modelsdev');

        expect(agent.activeEngine).toBe('durevengine');
        expect(agent.activeProvider).toBe('modelsdev');
        expect(agent.activatePlugin).not.toHaveBeenCalled();
        expect(agent.deactivatePlugin).not.toHaveBeenCalled();
        expect(createSession).not.toHaveBeenCalled();
    });

    test('startup prefetch makes engine switching avoid session reloads and topic churn', async () => {
        const agent = makeAgent() as any;
        agent.activeEngine = 'opencode';
        agent.activeProvider = 'modelsdev';
        agent.config.durevcode.maxSessions = 5;
        const sessionId = 'ses_switch_once';
        const row = { ...SESSION, id: sessionId, title: 'Switch once' };
        agent.persisted[sessionId] = {
            threadId: 701,
            contextMessageId: 702,
            pinnedThreadId: 701,
            engineKey: 'opencode:modelsdev',
            lastSeen: 1_000_000,
            userNamed: true,
        };
        const { telegram, creates } = stubTelegram();
        const edits: unknown[] = [];
        (telegram as unknown as { editForumTopic: unknown }).editForumTopic = jest.fn(async (params: unknown) => {
            edits.push(params);
            return true;
        });
        const opencodeList = jest.fn(async () => [row]);
        const durevList = jest.fn(async () => [row]);
        const opencode = {
            listSessions: opencodeList,
            getSession: jest.fn(async (id: string) => (id === sessionId ? row : null)),
            isSuspended: () => false,
            listModels: jest.fn(async () => []),
        };
        const durevengine = {
            listSessions: durevList,
            getSession: jest.fn(async (id: string) => (id === sessionId ? row : null)),
            importSessions: jest.fn(() => 1),
            listModels: jest.fn(async () => []),
        };
        const modelsdev = { listModels: jest.fn(async () => []) };
        agent.getPlugin = jest.fn((name: string) => {
            if (name === PLUGIN_NAMES.TELEGRAM) return telegram;
            if (name === PLUGIN_NAMES.OPENCODE) return opencode;
            if (name === PLUGIN_NAMES.DUREVENGINE) return durevengine;
            if (name === PLUGIN_NAMES.MODELSDEV) return modelsdev;
            return null;
        });
        agent.isPluginActive = jest.fn((name: string) => name === PLUGIN_NAMES.OPENCODE);
        agent.activatePlugin = jest.fn(async () => undefined);
        agent.deactivatePlugin = jest.fn(async () => undefined);
        agent.bindEngineEvents = jest.fn();
        agent.savePersisted = jest.fn();

        await agent.prefetchEngineSessionLists();
        expect(opencodeList).toHaveBeenCalledTimes(1);
        expect(durevList).toHaveBeenCalledTimes(1);

        agent.enginesInitialized = true;
        agent.engineProviders = new Map([['modelsdev', { name: 'modelsdev' }]]);
        agent.activatePlugin = jest.fn(async () => undefined);
        await agent.activateEngine('durevengine', 'modelsdev');
        await agent.syncSessions();
        await agent.syncSessions();

        expect(opencodeList).toHaveBeenCalledTimes(1);
        expect(durevList).toHaveBeenCalledTimes(1);
        expect(agent.activatePlugin).not.toHaveBeenCalled();
        expect(agent.engineSwitchedAt).toBe(0);
        expect(agent.attachSuppressedUntil).toBe(0);
        expect(agent.pruneSuppressedUntil).toBe(0);
        expect(agent.engineReplayFloorAt).toBe(1_000_000);
        expect(creates).toHaveLength(0);
        expect(edits).toHaveLength(0);
        expect(agent.watched.has(sessionId)).toBe(true);
        expect(agent.persisted[sessionId].engineKey).toBe('durevengine:modelsdev');

        await agent.activateEngine('opencode');
        await agent.syncSessions();

        expect(opencodeList).toHaveBeenCalledTimes(1);
        expect(durevList).toHaveBeenCalledTimes(1);
        expect(agent.activatePlugin).not.toHaveBeenCalled();
        expect(creates).toHaveLength(0);
        expect(edits).toHaveLength(0);
        expect(agent.watched.has(sessionId)).toBe(true);
        expect(agent.persisted[sessionId].engineKey).toBe('opencode:modelsdev');
    });

    test('engine carry-over imports existing OpenCode sessions into DurevEngine', async () => {
        const agent = makeAgent() as any;
        const rows = [
            {
                id: 'ses_e1f9156a4ffeJzdMOiVLbmiUjg',
                title: 'Topic A', directory: '/repo', agent: 'build', model: 'cloudru/model',
                time_created: 1, time_updated: 2, cost: 0, tokens_input: 1, tokens_output: 1, tokens_reasoning: 0,
            },
            {
                id: 'ses_e13bce9e0ffez9tM2VaLlT5CC9',
                title: 'Topic B', directory: '/repo', agent: 'build', model: 'cloudru/model',
                time_created: 3, time_updated: 4, cost: 0, tokens_input: 1, tokens_output: 1, tokens_reasoning: 0,
            },
        ];
        const imported: string[] = [];
        const target = {
            getSession: jest.fn(async (id: string) => rows.find((row) => row.id === id) ?? null),
            importSessions: jest.fn((incoming: typeof rows) => {
                imported.push(...incoming.map((row) => row.id));
                return incoming.length;
            }),
        };
        agent.persisted[rows[0].id] = { threadId: 101, engineKey: 'opencode:undefined', contextMessageId: 1, pinnedThreadId: 101, lastSeen: 1_000_000 };
        agent.persisted[rows[1].id] = { threadId: 102, engineKey: 'durevengine:cloudru', contextMessageId: 2, pinnedThreadId: 102, lastSeen: 1_000_000 };

        const carried = await agent.carrySessionsToEngine(target, rows, 'durevengine:cloudru');

        expect(imported).toEqual(rows.map((row) => row.id));
        expect(carried.has(rows[0].id)).toBe(true);
        expect(carried.has(rows[1].id)).toBe(true);
        expect(agent.persisted[rows[0].id].engineKey).toBe('durevengine:cloudru');
    });

    test('the same attach creates a topic once the window is over', async () => {
        const agent = makeAgent();
        internals(agent).attachSuppressedUntil = 0;
        const { telegram, creates } = stubTelegram();

        const state = await internals(agent).attachSession(telegram, SESSION, undefined, undefined, undefined, true);

        expect(state.threadId).not.toBeNull();
        expect(creates).toHaveLength(1);
    });

    test('engine rebind reuses a session ID that already exists in the target engine', async () => {
        const agent = makeAgent() as any;
        const oldId = 'ses_e1f9156a4ffeJzdMOiVLbmiUjg';
        agent.activeEngine = 'durevengine';
        agent.activeProvider = 'cloudru';
        agent.persisted[oldId] = {
            threadId: 501,
            contextMessageId: 502,
            pinnedThreadId: 501,
            engineKey: 'opencode:undefined',
            lastSeen: 1_000_000,
        };
        agent.topicTags.set(sessionTagOf(oldId), { sessionId: oldId, threadId: 501, at: 1_000_000 });
        const createSession = jest.fn(async () => {
            throw new Error('must not create a new session');
        });
        const opencode = {
            createSession,
            getSession: jest.fn(async () => ({ ...SESSION, id: oldId })),
            sendPrompt: jest.fn(),
            listModels: jest.fn(async () => []),
            replyPermission: jest.fn(),
            replyQuestion: jest.fn(),
            renameSession: jest.fn(),
        };
        const { telegram } = stubTelegram();
        agent.attachSession = jest.fn(async () => ({ ...SESSION, id: oldId, threadId: 501 }));
        agent.drainCreatingThread = jest.fn(async () => undefined);

        const handled = await internals(agent).rebindForeignEngineThread(
            telegram,
            opencode,
            { from: { id: 7, is_bot: false }, message_id: 10, text: '' },
            501,
        );

        expect(handled).toBe(true);
        expect(createSession).not.toHaveBeenCalled();
        expect(agent.persisted[oldId].engineKey).toBe('durevengine:cloudru');
        expect(agent.topicTags.get(sessionTagOf(oldId))?.sessionId).toBe(oldId);
    });

    test('a permanent thread-not-found attach error pauses retries instead of looping', async () => {
        const agent = makeAgent() as any;
        internals(agent).persisted[SESSION.id] = {
            threadId: 77,
            contextMessageId: 78,
            pinnedThreadId: 77,
            engineKey: 'durevengine:cloudru',
            lastSeen: 1_000_000,
        };
        agent.config.durevcode.maxSessions = 1;
        agent.getPlugin = jest.fn(() => stubTelegram().telegram);
        agent.engineOrNull = () => ({
            listSessions: jest.fn(async () => [SESSION]),
            getSession: jest.fn(async () => SESSION),
        });
        agent.attachSession = jest.fn(async () => {
            throw new Error('Bad Request: message thread not found');
        });
        const debug = jest.spyOn(console, 'debug').mockImplementation(() => undefined);

        await agent.syncSessions();
        expect(debug.mock.calls.some((call: unknown[]) =>
            String(call[0]).includes('attach paused'),
        )).toBe(true);
        expect(internals(agent).persisted[SESSION.id].contextMessageId).toBeNull();
        expect(internals(agent).persisted[SESSION.id].pinnedThreadId).toBeNull();

        await agent.syncSessions();
        expect(agent.attachSession).toHaveBeenCalledTimes(1);
    });

    test('DurevEngine resolves only sessions bound to existing topics', async () => {
        const agent = makeAgent() as any;
        agent.activeEngine = 'durevengine';
        agent.activeProvider = 'cloudru';
        agent.config.durevcode.maxSessions = 5;
        const bound = 'ses_bound_topic';
        const unbound = 'ses_1795834775907_2017';
        const fresh = 'ses_never_seen';
        const rows = [bound, unbound, fresh].map((id) => ({ ...SESSION, id }));
        agent.persisted[bound] = {
            threadId: 777, contextMessageId: 1, pinnedThreadId: 777,
            engineKey: 'durevengine:cloudru', lastSeen: 1_000_000,
        };
        agent.persisted[unbound] = {
            threadId: null, contextMessageId: null, pinnedThreadId: null,
            engineKey: 'durevengine:cloudru', lastSeen: 1_000_000,
        };
        agent.engineOrNull = () => ({
            listSessions: jest.fn(async () => rows),
            getSession: jest.fn(async (id: string) => rows.find((row) => row.id === id) ?? null),
        });

        const ids = await internals(agent).resolveSessionIds();

        expect(ids).toContain(bound);
        expect(ids).not.toContain(unbound);
        expect(ids).not.toContain(fresh);
    });

    test('activation rekeys persisted bindings that already exist in the target engine', async () => {
        const agent = makeAgent() as any;
        const id = 'ses_1795834775907_2017';
        agent.persisted[id] = {
            threadId: 501, contextMessageId: 1, pinnedThreadId: 501,
            engineKey: 'opencode:undefined', lastSeen: 1_000_000,
        };
        const target = { getSession: jest.fn(async (sessionId: string) => ({ ...SESSION, id: sessionId })) };

        await internals(agent).rekeyPersistedSessionsToEngine(target, 'durevengine:cloudru');

        expect(agent.persisted[id].engineKey).toBe('durevengine:cloudru');
    });

    test('foreign-engine topic without a matching session gets a fresh session', async () => {
        const agent = makeAgent() as any;
        const oldId = 'ses_1795834775907_2017';
        const fresh = { ...SESSION, id: 'ses_fresh_foreign' };
        agent.activeEngine = 'durevengine';
        agent.activeProvider = 'cloudru';
        agent.persisted[oldId] = {
            threadId: 501, contextMessageId: 502, pinnedThreadId: 501,
            engineKey: 'opencode:undefined', lastSeen: 1_000_000,
        };
        agent.topicTags.set(sessionTagOf(oldId), { sessionId: oldId, threadId: 501, at: 1_000_000 });
        const createSession = jest.fn(async () => fresh);
        const opencode = {
            createSession,
            getSession: jest.fn(async () => null),
            sendPrompt: jest.fn(),
            listModels: jest.fn(async () => []),
            replyPermission: jest.fn(),
            replyQuestion: jest.fn(),
            renameSession: jest.fn(),
        };
        const { telegram } = stubTelegram();

        const handled = await internals(agent).rebindForeignEngineThread(
            telegram,
            opencode,
            { from: { id: 7, is_bot: false }, message_id: 11, text: '' },
            501,
        );

        expect(handled).toBe(true);
        expect(createSession).toHaveBeenCalledTimes(1);
        expect(agent.persisted[oldId]).toBeUndefined();
        expect(agent.persisted[fresh.id].engineKey).toBe('durevengine:cloudru');
        expect(agent.persisted[fresh.id].threadId).toBe(501);
        expect(agent.watched.has(fresh.id)).toBe(true);
    });

    test('DurevEngine ignores no-topic forum messages instead of switching to the bot lane', async () => {
        const agent = makeAgent() as any;
        agent.activeEngine = 'durevengine';
        agent.activeProvider = 'cloudru';
        const createSession = jest.fn(async () => ({ ...SESSION, id: 'ses_must_not_exist' }));
        const opencode = { createSession, getSession: jest.fn(async () => null) };
        const { telegram } = stubTelegram();

        await internals(agent).inboundPlainChat(
            telegram,
            opencode,
            agent.config.durevcode.chatId,
            { message_id: 900, from: { id: 7, is_bot: false }, text: 'hello' },
        );

        expect(createSession).not.toHaveBeenCalled();
        expect(agent.plainChatMode).toBe(false);
        expect(agent.plainLanes.size).toBe(0);
    });

    test('a confirmed missing topic blocks fresh pin resends for that topic', async () => {
        const agent = makeAgent() as any;
        const id = 'ses_pin_gone';
        agent.persisted[id] = {
            threadId: 601,
            contextMessageId: 602,
            pinnedThreadId: 601,
            engineKey: 'durevengine:cloudru',
            lastSeen: 1_000_000,
        };
        const state = {
            session: { ...SESSION, id },
            threadId: 601,
            contextMessageId: 602,
            pinnedThreadId: 601,
            pinSending: false,
        };
        const telegram = {
            pinChatMessage: jest.fn(async () => {
                throw new Error('Bad Request: message to pin not found');
            }),
        };

        expect(await internals(agent).pinContextMessage(telegram, state)).toBe('gone');
        internals(agent).suppressMissingTopic(id, 601);
        expect(await internals(agent).sendFreshPin(telegram, state)).toBe(false);
    });

    test('false gone signals during a switch do not accumulate strikes', async () => {
        const agent = makeAgent();
        const m = internals(agent);
        m.engineSwitchedAt = 1_000_000;
        m.attachSuppressedUntil = 1_000_000 + 60_000;
        const state = { session: { ...SESSION }, threadId: 777 };
        const telegram = stubTelegram().telegram;

        await m.markTopicGoneSuspect(telegram, state);
        await m.markTopicGoneSuspect(telegram, state);

        expect(m.goneStrikes.has(SESSION.id)).toBe(false);
    });

    test('completion notices are suppressed during the engine switch window', async () => {
        const agent = makeAgent();
        const m = internals(agent);
        m.engineSwitchedAt = Date.now();
        const state = await m.attachSession(stubTelegram().telegram, SESSION, undefined, undefined, undefined, false);
        const sends: string[] = [];
        const telegram = {
            ...stubTelegram().telegram,
            sendMessage: jest.fn(async (params: { text?: string }) => {
                sends.push(String(params.text ?? ''));
                return { message_id: 1 };
            }),
        };
        await (agent as unknown as {
            finishNotice: (tg: unknown, st: unknown, at: number) => Promise<void>;
        }).finishNotice(telegram, state, Date.now());
        expect(sends).toHaveLength(0);
    });

    test('switching engines does not replay an old task into a new Stop control', async () => {
        const agent = makeAgent() as any;
        agent.activeEngine = 'durevengine';
        agent.activeProvider = 'modelsdev';
        agent.config.durevcode.maxSessions = 5;
        const sessionId = 'ses_switch_stop';
        const row = { ...SESSION, id: sessionId };
        agent.persisted[sessionId] = {
            threadId: 777,
            contextMessageId: 778,
            pinnedThreadId: 777,
            engineKey: 'durevengine:modelsdev',
            lastSeen: 1_000_000,
        };

        const sent: Array<{ reply_markup?: unknown }> = [];
        let nextId = 900;
        const telegram = {
            ...stubTelegram().telegram,
            sendMessage: jest.fn(async (params: { reply_markup?: unknown }) => {
                sent.push(params);
                return { message_id: nextId += 1 };
            }),
            editMessageText: jest.fn(async () => true),
            editMessageReplyMarkup: jest.fn(async () => true),
            answerCallbackQuery: jest.fn(async () => true),
            getChatMember: jest.fn(async () => ({ status: 'creator' })),
        };
        const durevengine = {
            listSessions: jest.fn(async () => [row]),
            getSession: jest.fn(async () => row),
        };
        const opencode = {
            listSessions: jest.fn(async () => [row]),
            getSession: jest.fn(async () => row),
            readEvents: jest.fn(async () => [
                { key: 'ev_old_answer', event: { kind: 'text', text: 'old task answer', time: 999_000 } },
            ]),
            readTodos: jest.fn(async () => []),
            readContextSnapshot: jest.fn(async () => null),
            listAgents: jest.fn(async () => []),
            listModels: jest.fn(async () => []),
            replyPermission: jest.fn(async () => undefined),
            replyQuestion: jest.fn(async () => undefined),
            sendPrompt: jest.fn(async () => ({ messageId: 'm1' })),
            renameSession: jest.fn(async () => true),
            setAgent: jest.fn(async () => true),
            getModelLimit: jest.fn(async () => null),
            subscribeEvents: jest.fn(() => () => undefined),
        };
        agent.getPlugin = jest.fn((name: string) => {
            if (name === PLUGIN_NAMES.TELEGRAM) return telegram;
            if (name === PLUGIN_NAMES.OPENCODE) return opencode;
            if (name === PLUGIN_NAMES.DUREVENGINE) return durevengine;
            return null;
        });
        agent.isPluginActive = jest.fn((name: string) => name === PLUGIN_NAMES.DUREVENGINE);
        agent.activatePlugin = jest.fn(async () => undefined);
        agent.deactivatePlugin = jest.fn(async () => undefined);

        await agent.handleCallback(telegram, opencode, {
            id: 'cb-switch-stop',
            from: { id: 7, is_bot: false },
            chat_instance: 'test',
            message: {
                message_id: 500,
                chat: { id: agent.config.durevcode.chatId },
                message_thread_id: 777,
            },
            data: 'engine:opencode',
        });
        expect(agent.activeEngine).toBe('opencode');

        jest.spyOn(Date, 'now').mockImplementation(() => 1_004_000);
        await agent.syncSessions();
        const state = agent.watched.get(sessionId);
        expect(state).toBeDefined();
        await agent.runSessionTick(telegram, opencode, state);

        const stopPosts = sent.filter((params) => JSON.stringify(params.reply_markup ?? '').includes('stop:'));
        expect(stopPosts).toHaveLength(0);
        expect(opencode.sendPrompt).not.toHaveBeenCalled();

        opencode.readEvents.mockResolvedValue([
            { key: 'ev_old_answer', event: { kind: 'text', text: 'old task answer', time: 999_000 } },
            { key: 'ev_new_answer', event: { kind: 'text', text: 'new task answer', time: 1_004_500 } },
        ]);
        await agent.runSessionTick(telegram, opencode, state);
        expect(sent.filter((params) => JSON.stringify(params.reply_markup ?? '').includes('stop:'))).toHaveLength(1);
    });

    test('carry-over reuses listed sessions instead of refetching every id', async () => {
        const agent = makeAgent() as any;
        agent.config.durevcode.maxSessions = 3;
        agent.watched = new Map();
        agent.persisted = {
            [SESSION.id]: { threadId: 7, engineKey: 'opencode:undefined', lastSeen: 1 },
        };
        agent.tombstonedSessions = new Map();
        const listed = [{ ...SESSION }];
        const getSession = jest.fn(async () => {
            throw new Error('listed sessions must not be fetched again');
        });
        const rows = await agent.sessionsToCarryOver(
            { listSessions: jest.fn(), getSession },
            'opencode:undefined',
            listed,
        );

        expect(rows.map((row: { id: string }) => row.id)).toEqual([SESSION.id]);
        expect(getSession).not.toHaveBeenCalled();
    });

    test('rekey uses one listed snapshot instead of per-session reads', async () => {
        const agent = makeAgent() as any;
        agent.persisted = {
            [SESSION.id]: { threadId: 7, engineKey: 'opencode:undefined', lastSeen: 1 },
        };
        agent.tombstonedSessions = new Map();
        const getSession = jest.fn(async () => null);
        await agent.rekeyPersistedSessionsToEngine(
            { listSessions: jest.fn(), getSession },
            'durevengine:cloudru',
            [{ ...SESSION }],
        );

        expect(agent.persisted[SESSION.id].engineKey).toBe('durevengine:cloudru');
        expect(getSession).not.toHaveBeenCalled();
    });

    test('carry uses the target snapshot instead of per-session reads', async () => {
        const agent = makeAgent() as any;
        agent.persisted = {
            [SESSION.id]: { threadId: 7, engineKey: 'durevengine:cloudru', lastSeen: 1 },
        };
        const getSession = jest.fn(async () => null);
        const target = { getSession };
        const carried = await agent.carrySessionsToEngine(
            target,
            [{ ...SESSION }],
            'opencode:modelsdev',
            [{ ...SESSION }],
        );

        expect(carried.has(SESSION.id)).toBe(true);
        expect(getSession).not.toHaveBeenCalled();
        expect(agent.persisted[SESSION.id].engineKey).toBe('opencode:modelsdev');
    });

    test('model catalog is reused until the cache expires or the engine changes', async () => {
        const agent = makeAgent() as any;
        agent.activeEngine = 'opencode';
        agent.activeProvider = 'modelsdev';
        const models = [{ id: 'm1', providerID: 'p1' }];
        const listModels = jest.fn(async () => models);

        const first = await agent.listModelsCached({ listModels });
        const second = await agent.listModelsCached({ listModels });
        agent.activeProvider = 'huggingface';
        const third = await agent.listModelsCached({ listModels });

        expect(first).toBe(models);
        expect(second).toBe(models);
        expect(third).toBe(models);
        expect(listModels).toHaveBeenCalledTimes(2);
    });

    test('switching engine applies the first catalog model to inherited sessions', async () => {
        const agent = makeAgent() as any;
        agent.activeEngine = 'durevengine';
        agent.activeProvider = 'cloudru';
        const staleModel = JSON.stringify({ id: 'old-provider-model', providerID: 'opencode' });
        const state = { session: { ...SESSION, model: staleModel } };
        agent.watched = new Map([[SESSION.id, state]]);
        const rows = [{ ...SESSION, model: staleModel }];
        const setModel = jest.fn(async () => true);
        const listModels = jest.fn(async () => [{ id: 'cloudru-default', providerID: 'cloudru' }]);

        await agent.applyEngineModels({ listModels, setModel }, rows);

        const applied = JSON.stringify({ id: 'cloudru-default', providerID: 'cloudru' });
        expect(rows[0].model).toBe(applied);
        expect(state.session.model).toBe(applied);
        expect(setModel).toHaveBeenCalledWith(SESSION.id, { id: 'cloudru-default', providerID: 'cloudru' });
    });

    test('an available model is kept instead of being replaced by the default', () => {
        const agent = makeAgent() as any;
        const models = [
            { id: 'first', providerID: 'cloudru' },
            { id: 'kept', providerID: 'cloudru' },
        ];

        expect(agent.normalizeModelForEngine(JSON.stringify({ id: 'kept', providerID: 'cloudru' }), models)).toBeNull();
        expect(agent.normalizeModelForEngine('cloudru/kept', models)).toBeNull();
        expect(agent.normalizeModelForEngine('{"id":"missing","providerID":"cloudru"}', models)).toBe(
            JSON.stringify({ id: 'first', providerID: 'cloudru' }),
        );
    });

    test('concurrent model catalog reads share one request', async () => {
        const agent = makeAgent() as any;
        agent.activeEngine = 'opencode';
        agent.activeProvider = 'modelsdev';
        const models = [{ id: 'm1', providerID: 'p1' }];
        let resolveList: (value: unknown) => void = () => undefined;
        const listModels = jest.fn(() => new Promise((resolve) => { resolveList = resolve; }));

        const first = agent.listModelsCached({ listModels });
        const second = agent.listModelsCached({ listModels });
        expect(listModels).toHaveBeenCalledTimes(1);
        resolveList(models);
        await expect(Promise.all([first, second])).resolves.toEqual([models, models]);
    });

    test('provider catalog is reused until the cache expires or the engine changes', async () => {
        const agent = makeAgent() as any;
        agent.activeEngine = 'durevengine';
        agent.activeProvider = 'cloudru';
        const providers = [{ id: 'cloudru', name: 'Cloud.ru' }];
        const listProviders = jest.fn(async () => providers);

        const first = await agent.listProvidersCached({ listProviders });
        const second = await agent.listProvidersCached({ listProviders });
        agent.activeProvider = 'gigachat';
        const third = await agent.listProvidersCached({ listProviders });

        expect(first).toBe(providers);
        expect(second).toBe(providers);
        expect(third).toBe(providers);
        expect(listProviders).toHaveBeenCalledTimes(2);
    });

    test('concurrent provider catalog reads share one request', async () => {
        const agent = makeAgent() as any;
        agent.activeEngine = 'durevengine';
        agent.activeProvider = 'cloudru';
        const providers = [{ id: 'cloudru', name: 'Cloud.ru' }];
        let resolveList: (value: unknown) => void = () => undefined;
        const listProviders = jest.fn(() => new Promise((resolve) => { resolveList = resolve; }));

        const first = agent.listProvidersCached({ listProviders });
        const second = agent.listProvidersCached({ listProviders });
        expect(listProviders).toHaveBeenCalledTimes(1);
        resolveList(providers);
        await expect(Promise.all([first, second])).resolves.toEqual([providers, providers]);
    });
});

describe('engine switch session carry-over and pick floor', () => {
    function statePathFor(name: string, id: number): string {
        return `/tmp/opencode/durevcode-storm-${name}-${process.pid}-${id}.json`;
    }

    test('switching to DurevEngine imports the watched OpenCode sessions', async () => {
        const agent = makeAgent() as any;
        agent.activeEngine = 'opencode';
        agent.activeProvider = 'modelsdev';
        agent.enginesInitialized = true;
        agent.config.durevcode.maxSessions = 5;
        agent.engineProviders = new Map([['modelsdev', { defaultModel: 'test-model' }]]);
        const bound = { ...SESSION, id: 'ses_bound01' };
        const newer = { ...SESSION, id: 'ses_newer01', time_created: 1_200_000, time_updated: 1_200_000 };
        agent.persisted = {
            ses_bound01: {
                threadId: 601,
                contextMessageId: 602,
                pinnedThreadId: 601,
                engineKey: 'opencode:modelsdev',
                lastSeen: 1_000_000,
            },
        };
        agent.watched = new Map();
        agent.tombstonedSessions = new Map();
        const importSessions = jest.fn((rows: Array<{ id: string }>) => rows.length);
        const setModel = jest.fn(async () => true);
        const durevengine = {
            listSessions: jest.fn(async () => []),
            getSession: jest.fn(async () => null),
            importSessions,
            listModels: jest.fn(async () => [{ id: 'modelsdev-default', providerID: 'modelsdev' }]),
            setModel,
            subscribeEvents: jest.fn(() => () => undefined),
        };
        const opencode = {
            listSessions: jest.fn(async () => [bound, newer]),
            getSession: jest.fn(async (id: string) => [bound, newer].find((row) => row.id === id) ?? null),
            subscribeEvents: jest.fn(() => () => undefined),
        };
        agent.getPlugin = jest.fn((name: string) => {
            if (name === PLUGIN_NAMES.OPENCODE) return opencode;
            if (name === PLUGIN_NAMES.DUREVENGINE) return durevengine;
            return null;
        });

        await agent.activateEngine('durevengine', 'modelsdev');

        expect(importSessions).toHaveBeenCalledTimes(1);
        expect(importSessions.mock.calls[0][0].map((row: { id: string }) => row.id)).toEqual([
            'ses_bound01',
            'ses_newer01',
        ]);
        expect(agent.activeEngine).toBe('durevengine');
        expect(agent.persisted.ses_bound01.engineKey).toBe('durevengine:modelsdev');
        expect(agent.persisted.ses_bound01.threadId).toBe(601);
        expect(setModel).toHaveBeenCalledTimes(2);
        expect(setModel).toHaveBeenCalledWith('ses_bound01', { id: 'modelsdev-default', providerID: 'modelsdev' });
        expect(bound.model).toBe(JSON.stringify({ id: 'modelsdev-default', providerID: 'modelsdev' }));
    });

    test('switching to DurevEngine carries the session bound to a plain lane', async () => {
        const agent = makeAgent() as any;
        agent.activeEngine = 'opencode';
        agent.activeProvider = 'modelsdev';
        agent.enginesInitialized = true;
        agent.config.durevcode.maxSessions = 1;
        agent.engineProviders = new Map([['modelsdev', { defaultModel: 'test-model' }]]);
        const laneSession = { ...SESSION, id: 'ses_lane01' };
        const other = { ...SESSION, id: 'ses_other01' };
        const plainChat = 4242;
        agent.persisted = {
            ses_lane01: {
                threadId: null,
                contextMessageId: null,
                pinnedThreadId: null,
                engineKey: 'opencode:modelsdev',
                lastSeen: 1_000_000,
            },
        };
        agent.plainLanes = new Map([[plainChat, 'ses_lane01']]);
        agent.watched = new Map();
        agent.tombstonedSessions = new Map();
        const importSessions = jest.fn((rows: Array<{ id: string }>) => rows.length);
        const durevengine = {
            listSessions: jest.fn(async () => []),
            getSession: jest.fn(async () => null),
            importSessions,
            listModels: jest.fn(async () => []),
            setModel: jest.fn(async () => true),
            subscribeEvents: jest.fn(() => () => undefined),
        };
        const opencode = {
            listSessions: jest.fn(async () => [other]),
            getSession: jest.fn(async (id: string) => (id === laneSession.id ? laneSession : null)),
            isSuspended: () => false,
            listModels: jest.fn(async () => []),
            subscribeEvents: jest.fn(() => () => undefined),
        };
        agent.getPlugin = jest.fn((name: string) => {
            if (name === PLUGIN_NAMES.DUREVENGINE) return durevengine;
            if (name === PLUGIN_NAMES.OPENCODE) return opencode;
            return null;
        });
        agent.activatePlugin = jest.fn(async () => undefined);
        agent.bindEngineEvents = jest.fn();
        agent.savePersisted = jest.fn();

        await agent.activateEngine('durevengine', 'modelsdev');

        expect(importSessions).toHaveBeenCalledTimes(1);
        expect(importSessions.mock.calls[0][0].map((row: { id: string }) => row.id).sort()).toEqual([
            'ses_lane01',
            'ses_other01',
        ]);
        expect(agent.activeEngine).toBe('durevengine');
        expect(agent.plainLanes.get(plainChat)).toBe('ses_lane01');
    });

    test('switching to OpenCode reuses bound topics and never opens one for an unbound older session', async () => {
        const agent = makeAgent() as any;
        const { telegram, creates } = stubTelegram();
        agent.activeEngine = 'opencode';
        agent.activeProvider = 'modelsdev';
        agent.config.durevcode.maxSessions = 5;
        agent.enginePickFloorAt = Date.now();
        const bound = { ...SESSION, id: 'ses_bound02', time_created: 900_000, time_updated: 950_000 };
        const stray = { ...SESSION, id: 'ses_stray02', time_created: 900_000, time_updated: 940_000 };
        agent.persisted = {
            ses_bound02: {
                threadId: 701,
                contextMessageId: 702,
                pinnedThreadId: 701,
                engineKey: 'durevengine:modelsdev',
                lastSeen: 1_000_000,
            },
        };
        agent.watched = new Map();
        agent.tombstonedSessions = new Map();
        const opencode = {
            listSessions: jest.fn(async () => [bound, stray]),
            getSession: jest.fn(async (id: string) => [bound, stray].find((row) => row.id === id) ?? null),
        };
        agent.getPlugin = jest.fn((name: string) => {
            if (name === PLUGIN_NAMES.TELEGRAM) return telegram;
            if (name === PLUGIN_NAMES.OPENCODE) return opencode;
            return null;
        });
        const attached: string[] = [];
        agent.attachSession = jest.fn(async (_tg: unknown, session: { id: string }) => {
            attached.push(session.id);
            return {
                session,
                threadId: 701,
                laneChatId: null,
                finalized: true,
                finalizedAt: 0,
                lastPromptAt: 0,
            };
        });

        await agent.syncSessions();

        expect(attached).toEqual(['ses_bound02']);
        expect(creates).toEqual([]);
        expect(agent.watched.has('ses_stray02')).toBe(false);
        expect(agent.watched.has('ses_bound02')).toBe(true);
        expect(agent.persisted.ses_bound02.threadId).toBe(701);
    });

    test('a session predating the engine switch is logged once across sync passes', async () => {
        const agent = makeAgent() as any;
        const { telegram } = stubTelegram();
        agent.activeEngine = 'opencode';
        agent.activeProvider = 'modelsdev';
        agent.config.durevcode.maxSessions = 5;
        agent.enginePickFloorAt = Date.now();
        const stray = { ...SESSION, id: 'ses_stray_log', time_created: 900_000, time_updated: 940_000 };
        agent.persisted = {};
        agent.watched = new Map();
        agent.tombstonedSessions = new Map();
        const opencode = {
            listSessions: jest.fn(async () => [stray]),
            getSession: jest.fn(async () => stray),
        };
        agent.getPlugin = jest.fn((name: string) => {
            if (name === PLUGIN_NAMES.TELEGRAM) return telegram;
            if (name === PLUGIN_NAMES.OPENCODE) return opencode;
            return null;
        });
        const debug = jest.spyOn(console, 'debug').mockImplementation(() => undefined);
        const skippedLogs = () => debug.mock.calls.filter((call) =>
            String(call[0]).includes('predates the engine switch'),
        );

        await agent.syncSessions();
        await agent.syncSessions();

        expect(skippedLogs()).toHaveLength(1);
        expect(agent.watched.has('ses_stray_log')).toBe(false);
    });

    test('a fresh OpenCode session created after the switch still attaches', async () => {
        const agent = makeAgent() as any;
        const { telegram, creates } = stubTelegram();
        agent.activeEngine = 'opencode';
        agent.activeProvider = 'modelsdev';
        agent.config.durevcode.maxSessions = 5;
        agent.enginePickFloorAt = Date.now();
        const fresh = {
            ...SESSION,
            id: 'ses_fresh02',
            time_created: 1_005_000,
            time_updated: 1_005_000,
            tokens_input: 12,
            tokens_output: 3,
        };
        agent.persisted = {};
        agent.watched = new Map();
        agent.tombstonedSessions = new Map();
        const opencode = {
            listSessions: jest.fn(async () => [fresh]),
            getSession: jest.fn(async () => fresh),
        };
        agent.getPlugin = jest.fn((name: string) => {
            if (name === PLUGIN_NAMES.TELEGRAM) return telegram;
            if (name === PLUGIN_NAMES.OPENCODE) return opencode;
            return null;
        });
        const attached: string[] = [];
        agent.attachSession = jest.fn(async (_tg: unknown, session: { id: string }) => {
            attached.push(session.id);
            return {
                session,
                threadId: 801,
                laneChatId: null,
                finalized: true,
                finalizedAt: 0,
                lastPromptAt: 0,
            };
        });

        await agent.syncSessions();

        expect(attached).toEqual(['ses_fresh02']);
        expect(creates).toEqual([]);
    });

    test('rebinding a topic keeps the engine key instead of dropping it', () => {
        const agent = makeAgent() as any;
        agent.activeEngine = 'durevengine';
        agent.activeProvider = 'modelsdev';
        agent.persisted = {
            ses_keep: {
                threadId: 601,
                contextMessageId: null,
                pinnedThreadId: null,
                engineKey: 'durevengine:modelsdev',
                lastSeen: 1,
            },
        };

        agent.persistThreadBinding('ses_keep', 602);
        agent.persistThreadBinding('ses_added', 603);

        expect(agent.persisted.ses_keep.engineKey).toBe('durevengine:modelsdev');
        expect(agent.persisted.ses_added.engineKey).toBe('durevengine:modelsdev');
        expect(agent.persisted.ses_keep.threadId).toBe(602);
    });

    test('a state file with bindings adopts a pick floor and an explicit floor is kept', () => {
        const legacyPath = statePathFor('floor-legacy', counter);
        const explicitPath = statePathFor('floor-explicit', counter);
        const sessions = {
            ses_legacy: { threadId: 7, contextMessageId: null, pinnedThreadId: null, lastSeen: 1_000_000 },
        };
        writeFileSync(legacyPath, JSON.stringify({ version: 1, engine: 'opencode', sessions }));
        writeFileSync(
            explicitPath,
            JSON.stringify({ version: 1, engine: 'opencode', enginePickFloorAt: 424_242, sessions }),
        );
        try {
            const legacy = makeAgent() as any;
            legacy.config.durevcode.statePath = legacyPath;
            legacy.loadPersisted();
            expect(legacy.enginePickFloorAt).toBe(Date.now());

            const explicit = makeAgent() as any;
            explicit.config.durevcode.statePath = explicitPath;
            explicit.loadPersisted();
            expect(explicit.enginePickFloorAt).toBe(424_242);
        } finally {
            rmSync(legacyPath, { force: true });
            rmSync(explicitPath, { force: true });
        }
    });

    test('a stale engine catalog load never leaks into the active engine cache', async () => {
        const agent = makeAgent() as any;
        const opencodeModels = [{ id: 'oc-model', providerID: 'opencode' }];
        const durevModels = [{ id: 'dv-model', providerID: 'modelsdev' }];
        let release: ((value: Array<{ id: string; providerID: string }>) => void) | null = null;
        const opencode = {
            listModels: jest.fn(() => new Promise<Array<{ id: string; providerID: string }>>((resolve) => {
                release = resolve;
            })),
        };
        const durevengine = { listModels: jest.fn(async () => durevModels) };
        agent.activeEngine = 'opencode';
        agent.activeProvider = 'modelsdev';
        agent.engineOrNull = () => opencode;

        const stale = internals(agent).listModelsCached(opencode);
        agent.activeEngine = 'durevengine';
        agent.engineOrNull = () => durevengine;
        release?.(opencodeModels);

        expect(await stale).toEqual(opencodeModels);
        expect(await internals(agent).listModelsCached(durevengine)).toEqual(durevModels);
        expect(agent.modelCatalogCache.get('durevengine:modelsdev').models).toEqual(durevModels);
        expect(await internals(agent).listModelsCached(durevengine)).toEqual(durevModels);
        expect(durevengine.listModels).toHaveBeenCalledTimes(1);
        expect(opencode.listModels).toHaveBeenCalledTimes(1);
    });

    test('a provider switch inside DurevEngine does not reuse the previous provider catalog', async () => {
        const agent = makeAgent() as any;
        const durevengine = { listModels: jest.fn(async () => [{ id: 'm', providerID: 'x' }]) };
        agent.activeEngine = 'durevengine';
        agent.activeProvider = 'modelsdev';
        agent.engineOrNull = () => durevengine;

        await internals(agent).listModelsCached(durevengine);
        agent.activeProvider = 'cloudru';
        await internals(agent).listModelsCached(durevengine);

        expect(durevengine.listModels).toHaveBeenCalledTimes(2);
        expect([...agent.modelCatalogCache.keys()].sort()).toEqual([
            'durevengine:cloudru',
            'durevengine:modelsdev',
        ]);
    });

    test('a catalog read that started before a provider reset is not cached', async () => {
        const agent = makeAgent() as any;
        agent.activeEngine = 'durevengine';
        agent.activeProvider = 'modelsdev';
        const models = [{ id: 'old', providerID: 'modelsdev' }];
        let resolveList: ((value: Array<{ id: string; providerID: string }>) => void) | null = null;
        const listModels = jest.fn(() => new Promise<Array<{ id: string; providerID: string }>>((resolve) => {
            resolveList = resolve;
        }));

        const pending = internals(agent).listModelsCached({ listModels });
        agent.catalogEpoch += 1;
        agent.modelCatalogCache.clear();
        agent.modelCatalogInFlight.clear();
        resolveList?.(models);

        await expect(pending).resolves.toEqual(models);
        expect(agent.modelCatalogCache.size).toBe(0);
    });
});
