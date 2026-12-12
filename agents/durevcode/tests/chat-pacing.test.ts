import { strict as assert } from 'assert';
import { DurevcodeAgent, PLUGIN_NAMES } from '../agent';
import { TelegramChatPacer } from '../governor';

const SESSION = {
    id: 'ses_pacing01',
    title: 'Pacing',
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

interface PacingClock {
    now: () => number;
    sleeps: number[];
    sleep: (ms: number) => Promise<void>;
}

function pacingClock(): PacingClock {
    let now = 1_000_000;
    const sleeps: number[] = [];
    return {
        now: () => now,
        sleeps,
        sleep: async (ms: number) => {
            sleeps.push(ms);
            now += ms;
        },
    };
}

let counter = 0;

function makeAgent(): DurevcodeAgent {
    counter += 1;
    return new DurevcodeAgent({
        name: `durevcode-pacing-${counter}`,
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
            useThreads: true,
            maxSessions: 5,
            statePath: `/tmp/opencode/durevcode-pacing-${process.pid}-${counter}.json`,
            pollMs: 1000,
            idleSec: 90,
        },
    });
}

interface TelegramStub {
    telegram: Record<string, unknown>;
    sent: Array<{ method: string; params: Record<string, unknown> }>;
}

function telegramStub(sendImpl?: (params: Record<string, unknown>) => Promise<unknown>): TelegramStub {
    const sent: Array<{ method: string; params: Record<string, unknown> }> = [];
    const record = (method: string, params: Record<string, unknown>): void => {
        sent.push({ method, params });
    };
    const telegram: Record<string, unknown> = {
        sendMessage: async (params: Record<string, unknown>) => {
            record('send', params);
            if (sendImpl) return sendImpl(params);
            return { message_id: sent.length + 100 };
        },
        editMessageText: async (params: Record<string, unknown>) => {
            record('edit', params);
            return true;
        },
        editMessageReplyMarkup: async (params: Record<string, unknown>) => {
            record('markup', params);
            return true;
        },
        pinChatMessage: async (params: Record<string, unknown>) => {
            record('pin', params);
            return true;
        },
        createForumTopic: async (params: Record<string, unknown>) => {
            record('create', params);
            return { message_thread_id: 700, name: 't', icon_color: 0 };
        },
        editForumTopic: async (params: Record<string, unknown>) => {
            record('topic-edit', params);
            return true;
        },
        deleteMessage: async (params: Record<string, unknown>) => {
            record('delete', params);
            return true;
        },
        sendChatAction: async () => true,
        answerCallbackQuery: async () => true,
    };
    return { telegram, sent };
}

function withPacer(agent: DurevcodeAgent, clock: PacingClock, options: ConstructorParameters<typeof TelegramChatPacer>[2]): TelegramChatPacer {
    const pacer = new TelegramChatPacer(clock.now, clock.sleep, options);
    (agent as unknown as { chatPacer: TelegramChatPacer }).chatPacer = pacer;
    return pacer;
}

function decorate(agent: DurevcodeAgent, telegram: unknown): void {
    (agent as unknown as { decorateTelegram: (telegram: unknown) => void }).decorateTelegram(telegram);
}

describe('telegram chat pacing in the agent', () => {
    test('a newer card edit supersedes an older queued edit to the same message', async () => {
        const agent = makeAgent();
        const clock = pacingClock();
        withPacer(agent, clock, { groupLimit: 10, groupGapMs: 1000 });
        const { telegram, sent } = telegramStub();
        decorate(agent, telegram);
        const edit = (text: string): Promise<unknown> => (agent as unknown as {
            interactiveEditMessageText: (t: unknown, params: unknown) => Promise<unknown>;
        }).interactiveEditMessageText(telegram, {
            chat_id: -100,
            message_id: 5,
            text,
            parse_mode: 'HTML',
        });

        const first = edit('old card');
        const second = edit('new card');
        await Promise.all([first, second]);

        const edits = sent.filter((entry) => entry.method === 'edit');
        assert.equal(edits.length, 1, 'the two edits coalesce into one paced call');
        assert.ok(String(edits[0].params.text).includes('new card'), 'the latest content wins');
    });

    test('send and edit calls to one chat are spaced by the pacer', async () => {
        const agent = makeAgent();
        const clock = pacingClock();
        withPacer(agent, clock, { groupLimit: 10, groupGapMs: 1000 });
        const { telegram } = telegramStub();
        decorate(agent, telegram);
        const at: number[] = [];

        await (telegram.sendMessage as (p: Record<string, unknown>) => Promise<unknown>)({
            chat_id: -100,
            text: 'a',
            parse_mode: 'HTML',
        });
        at.push(clock.now());
        await (telegram.editMessageText as (p: Record<string, unknown>) => Promise<unknown>)({
            chat_id: -100,
            message_id: 1,
            text: 'b',
            parse_mode: 'HTML',
        });
        at.push(clock.now());

        assert.deepEqual(clock.sleeps, [1000], 'the edit waited for the group gap');
        assert.deepEqual(at, [1_000_000, 1_001_000]);
    });

    test('menu card edits use the interactive pacer lane', async () => {
        const agent = makeAgent();
        const clock = pacingClock();
        const pacer = withPacer(agent, clock, { groupLimit: 10, groupGapMs: 1000 });
        const { telegram, sent } = telegramStub();
        decorate(agent, telegram);
        const state = await (agent as unknown as {
            attachSession: (t: unknown, s: unknown, ...rest: unknown[]) => Promise<{ threadId: number | null }>;
        }).attachSession(telegram, SESSION, 601, undefined, undefined, false);
        const priorities: Array<string | undefined> = [];
        const originalRun = pacer.run.bind(pacer);
        pacer.run = async (chatId, priority, method, task) => {
            priorities.push(priority);
            return originalRun(chatId, priority, method, task);
        };
        sent.length = 0;
        await (agent as unknown as {
            editSettingsCard: (t: unknown, s: unknown, messageId: number | null) => Promise<void>;
        }).editSettingsCard(telegram, state, 602);
        assert.ok(priorities.includes('interactive'), 'the settings card edit uses the interactive lane');
        assert.ok(sent.some((call) => call.method === 'edit'), 'the card is edited through the decorated telegram');
    });

    test('a 429 penalty is applied to the chat that failed only', async () => {
        const agent = makeAgent();
        const clock = pacingClock();
        const pacer = withPacer(agent, clock, { groupLimit: 10, groupGapMs: 1000 });
        const { telegram } = telegramStub(async (params) => {
            if (params.chat_id === -100) {
                const error = new Error('Telegram API error: Too Many Requests: retry after 27') as Error & {
                    retryAfterSec?: number;
                };
                error.retryAfterSec = 27;
                throw error;
            }
            return { message_id: 1 };
        });
        decorate(agent, telegram);

        await assert.rejects(
            (telegram.sendMessage as (p: Record<string, unknown>) => Promise<unknown>)({
                chat_id: -100,
                text: 'x',
                parse_mode: 'HTML',
            }),
            /Too Many Requests/,
        );
        assert.equal(pacer.penaltyMsLeft(-100), 27_500, 'the failed chat waits out retry_after');

        await (telegram.sendMessage as (p: Record<string, unknown>) => Promise<unknown>)({
            chat_id: -200,
            text: 'y',
            parse_mode: 'HTML',
        });
        assert.deepEqual(clock.sleeps, [], 'a different chat keeps sending immediately');
    });

    test('a reattach during the engine switch window makes no Telegram mutations', async () => {
        const agent = makeAgent();
        const { telegram, sent } = telegramStub();
        const internals = agent as unknown as {
            persisted: Record<string, unknown>;
            attachSession: (t: unknown, s: unknown, ...rest: unknown[]) => Promise<{ threadId: number | null }>;
        };
        internals.persisted[SESSION.id] = {
            threadId: 601,
            contextMessageId: 602,
            pinnedThreadId: 601,
            engineKey: 'opencode:modelsdev',
            lastSeen: Date.now(),
        };

        const state = await internals.attachSession(telegram, SESSION, undefined, undefined, undefined, false);

        assert.equal(state.threadId, 601, 'the existing topic binding is reused');
        assert.deepEqual(sent, [], 'a reattach after an engine switch stays silent');
    });

    test('a reattach outside the switch window still repairs the pin and the keyboard', async () => {
        const agent = makeAgent();
        const { telegram, sent } = telegramStub();
        const internals = agent as unknown as {
            persisted: Record<string, unknown>;
            attachSession: (t: unknown, s: unknown, ...rest: unknown[]) => Promise<{ threadId: number | null }>;
        };
        internals.persisted[SESSION.id] = {
            threadId: 601,
            contextMessageId: 602,
            pinnedThreadId: 601,
            engineKey: 'opencode:modelsdev',
            lastSeen: Date.now(),
        };

        await internals.attachSession(telegram, SESSION);

        assert.deepEqual(sent.map((call) => call.method), ['pin', 'markup'], 'the pin and the stop keyboard are reconciled');
    });

    test('attaching several bound sessions never pans out into a mutation storm', async () => {
        const agent = makeAgent() as unknown as {
            persisted: Record<string, unknown>;
            syncSessions: () => Promise<void>;
            getPlugin: (name: string) => unknown;
            engineOrNull: () => unknown;
            watched: Map<string, unknown>;
            attachSuppressedUntil: number;
        };
        const { telegram, sent } = telegramStub();
        const rows = Array.from({ length: 5 }, (_, index) => ({ ...SESSION, id: `ses_pacing_${index}` }));
        rows.forEach((row, index) => {
            agent.persisted[row.id] = {
                threadId: 800 + index,
                contextMessageId: 900 + index,
                pinnedThreadId: 800 + index,
                engineKey: 'opencode:modelsdev',
                lastSeen: Date.now(),
            };
        });
        agent.engineOrNull = () => ({
            listSessions: async () => rows,
            getSession: async (id: string) => rows.find((row) => row.id === id) ?? null,
        });
        agent.getPlugin = (name: string) => (name === PLUGIN_NAMES.TELEGRAM ? telegram : null);
        agent.attachSuppressedUntil = Date.now() + 60_000;

        await agent.syncSessions();

        assert.equal(agent.watched.size, 5, 'every bound session was attached');
        assert.deepEqual(sent, [], 'the switch pass did not touch Telegram');
    });

    test('a burst of mutations never exceeds the chat budget inside one minute', async () => {
        const agent = makeAgent();
        let now = 1_000_000;
        const wakes: number[] = [now];
        const pacer = new TelegramChatPacer(() => now, async (ms: number) => {
            now += ms;
            wakes.push(now);
        }, { groupLimit: 5, groupGapMs: 500, windowMs: 60_000 });
        (agent as unknown as { chatPacer: TelegramChatPacer }).chatPacer = pacer;
        const sent: string[] = [];
        const telegram: Record<string, unknown> = {
            sendMessage: async () => {
                sent.push('send');
                return { message_id: sent.length };
            },
            editMessageText: async () => {
                sent.push('edit');
                return true;
            },
            editMessageReplyMarkup: async () => {
                sent.push('markup');
                return true;
            },
            pinChatMessage: async () => {
                sent.push('pin');
                return true;
            },
        };
        decorate(agent, telegram);
        const methods = ['sendMessage', 'editMessageText', 'editMessageReplyMarkup', 'pinChatMessage'];
        const calls = Array.from({ length: 30 }, (_, index) => {
            const method = methods[index % methods.length];
            const params = method === 'sendMessage'
                ? { chat_id: -100, text: `m${index}`, parse_mode: 'HTML' }
                : method === 'editMessageText'
                    ? { chat_id: -100, message_id: index + 1, text: `e${index}`, parse_mode: 'HTML' }
                    : { chat_id: -100, message_id: 1 };
            return (telegram[method] as (p: Record<string, unknown>) => Promise<unknown>)(params);
        });

        await Promise.all(calls);

        assert.equal(sent.length, 30, 'every mutation went out');
        for (const start of wakes) {
            const inWindow = wakes.filter((value) => value > start - 60_000 && value <= start).length;
            assert.ok(inWindow <= 5, `no trailing minute may exceed the budget, saw ${inWindow} at ${start}`);
        }
        for (let index = 1; index < wakes.length; index += 1) {
            assert.ok(wakes[index] - wakes[index - 1] >= 500, 'the minimum gap is kept between mutations');
        }
    });

    test('the pinned context card yields to a busy chat instead of queueing another edit', async () => {
        const agent = makeAgent();
        const clock = pacingClock();
        const pacer = withPacer(agent, clock, { groupLimit: 10, groupGapMs: 1000 });
        const { telegram, sent } = telegramStub();
        const internals = agent as unknown as {
            attachSession: (t: unknown, s: unknown, ...rest: unknown[]) => Promise<{
                session: Record<string, unknown>;
                lastContextEditAt: number;
            }>;
            updateContext: (t: unknown, s: unknown) => Promise<void>;
        };
        const state = await internals.attachSession(telegram, SESSION, 601, undefined, undefined, false);
        sent.length = 0;
        pacer.noteRateLimit(1, 10);
        state.session = { ...SESSION, tokens_input: 900 };
        state.lastContextEditAt = Date.now() - 20_000;

        await internals.updateContext(telegram, state);

        assert.equal(sent.filter((call) => call.method === 'edit').length, 0, 'the card waits for the backlog to drain');

        pacer.reset();
        await internals.updateContext(telegram, state);

        assert.equal(sent.filter((call) => call.method === 'edit').length, 1, 'the card refreshes once the chat is free');
    });

    test('a 429 in one chat does not silence another chat', async () => {
        const agent = makeAgent();
        const clock = pacingClock();
        withPacer(agent, clock, { groupLimit: 10, groupGapMs: 1000 });
        const pacer = (agent as unknown as { chatPacer: TelegramChatPacer }).chatPacer;
        const touched: number[] = [];
        const telegram: Record<string, unknown> = {
            sendMessage: async (params: Record<string, unknown>) => {
                touched.push(params.chat_id as number);
                if (params.chat_id === -100) throw new Error('Too Many Requests: retry after 20');
                return { message_id: touched.length };
            },
            editMessageText: async () => true,
            editMessageReplyMarkup: async () => true,
            pinChatMessage: async () => true,
        };
        decorate(agent, telegram);
        const send = telegram.sendMessage as (p: Record<string, unknown>) => Promise<unknown>;

        await assert.rejects(() => send({ chat_id: -100, text: 'a', parse_mode: 'HTML' }));

        assert.ok(pacer.penaltyMsLeft(-100) > 19_000, 'the flooded chat waits out retry_after');
        assert.equal(pacer.penaltyMsLeft(-200), 0, 'the other chat has no penalty');
        const before = clock.now();
        await send({ chat_id: -200, text: 'b', parse_mode: 'HTML' });
        assert.equal(clock.now(), before, 'the healthy chat is not delayed');
        assert.deepEqual(touched, [-100, -200]);
    });

    test('repeated edits of one card collapse into the latest queued update', async () => {
        const agent = makeAgent();
        const clock = pacingClock();
        withPacer(agent, clock, { groupLimit: 10, groupGapMs: 1000 });
        const { telegram, sent } = telegramStub();
        decorate(agent, telegram);
        const edit = telegram.editMessageText as (p: Record<string, unknown>) => Promise<unknown>;

        await edit({ chat_id: -100, message_id: 7, text: 'start', parse_mode: 'HTML' });
        sent.length = 0;
        const first = edit({ chat_id: -100, message_id: 7, text: 'draft one', parse_mode: 'HTML' });
        const second = edit({ chat_id: -100, message_id: 7, text: 'draft two', parse_mode: 'HTML' });
        const [a, b] = await Promise.all([first, second]);

        assert.equal(sent.filter((call) => call.method === 'edit').length, 1, 'one card edit goes out per burst');
        assert.ok(String(sent[0].params.text).includes('draft two'), 'the latest text wins the burst');
        assert.equal(a, b, 'both callers observe the same settled result');
    });

    test('edits of different messages keep their own slots', async () => {
        const agent = makeAgent();
        const clock = pacingClock();
        withPacer(agent, clock, { groupLimit: 10, groupGapMs: 1000 });
        const { telegram, sent } = telegramStub();
        decorate(agent, telegram);
        const edit = telegram.editMessageText as (p: Record<string, unknown>) => Promise<unknown>;

        await Promise.all([
            edit({ chat_id: -100, message_id: 7, text: 'a', parse_mode: 'HTML' }),
            edit({ chat_id: -100, message_id: 8, text: 'b', parse_mode: 'HTML' }),
        ]);

        assert.equal(sent.filter((call) => call.method === 'edit').length, 2, 'separate cards are not merged');
    });

    test('a hung Telegram call times out instead of blocking the caller', async () => {
        const agent = makeAgent();
        (agent as unknown as { config: { durevcode: { telegramCallTimeoutMs?: number } } })
            .config.durevcode.telegramCallTimeoutMs = 25;
        const clock = pacingClock();
        withPacer(agent, clock, { groupLimit: 10, groupGapMs: 1000 });
        let hang = true;
        const telegram: Record<string, unknown> = {
            sendMessage: async () => ({ message_id: 1 }),
            editMessageText: async () => (hang ? new Promise(() => undefined) : true),
            editMessageReplyMarkup: async () => true,
            pinChatMessage: async () => true,
        };
        decorate(agent, telegram);

        await assert.rejects(
            () => (telegram.editMessageText as (p: Record<string, unknown>) => Promise<unknown>)({
                chat_id: -100,
                message_id: 9,
                text: 'stuck',
                parse_mode: 'HTML',
            }),
            /timed out after 25ms/,
        );

        hang = false;
        await (telegram.editMessageText as (p: Record<string, unknown>) => Promise<unknown>)({
            chat_id: -100,
            message_id: 9,
            text: 'recovered',
            parse_mode: 'HTML',
        });
    });

    test('the config decides the budget the agent actually uses', async () => {        counter += 1;
        const agent = new DurevcodeAgent({
            name: `durevcode-pacing-config-${counter}`,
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
                useThreads: true,
                maxSessions: 5,
                statePath: `/tmp/opencode/durevcode-pacing-config-${process.pid}-${counter}.json`,
                pollMs: 1000,
                idleSec: 90,
                telegramPacing: { groupLimit: 2, groupGapMs: 0 },
            },
        });
        const pacer = (agent as unknown as { chatPacer: TelegramChatPacer }).chatPacer;

        await pacer.wait(-100);
        await pacer.wait(-100);

        assert.ok(pacer.delayMs(-100) > 50_000, 'the configured limit of two stops the third mutation');
        assert.ok(pacer.delayMs(-200) === 0, 'another chat keeps its own fresh budget');
    });
});
