import { strict as assert } from 'assert';
import { DurevcodeAgent, DurevcodeConfig } from '../agent';
import { markdownToTelegramHtml } from '../formatter';

function makeAgent(over: Record<string, unknown> = {}): DurevcodeAgent {
    const config = {
        name: 'durevcode-audit',
        plugins: {},
        telegram: { token: 'test' },
        opencode: { baseUrl: 'http://127.0.0.1:4096' },
        durevcode: {
            chatId: 1,
            directory: '/tmp',
            allowedUsers: [],
            maxSessions: 3,
            useThreads: true,
            statePath: '/tmp/durevcode-audit-state.json',
            pollMs: 1000,
            idleSec: 90,
            ...over,
        },
    } as unknown as DurevcodeConfig;
    return new DurevcodeAgent(config);
}

describe('durevcode audit fixes', () => {
    test('multi-part delivery resumes instead of re-sending delivered parts', async () => {
        const agent = makeAgent();
        (agent as unknown as { threadsEnabled: boolean }).threadsEnabled = true;
        const sentTexts: string[] = [];
        let failed = false;
        const telegram = {
            sendMessage: async (params: { text: string }) => {
                if (sentTexts.length === 1 && !failed) {
                    failed = true;
                    throw new Error('Too Many Requests: retry after 1');
                }
                sentTexts.push(params.text);
                return { message_id: 100 + sentTexts.length };
            },
        } as any;
        const state = { session: { id: 'ses' }, threadId: 7 } as any;
        const text = 'x'.repeat(5000);

        const first = (agent as unknown as {
            deliverMessage(tg: unknown, st: unknown, text: string): Promise<number>;
        }).deliverMessage(telegram, state, text);
        await assert.rejects(first, /Too Many Requests/);
        assert.equal(sentTexts.length, 1, 'exactly one part landed before the failure');
        const part0 = sentTexts[0];

        (agent as unknown as { chatPacer: { reset(): void } }).chatPacer.reset();
        const firstId = await (agent as unknown as {
            deliverMessage(tg: unknown, st: unknown, text: string): Promise<number>;
        }).deliverMessage(telegram, state, text);

        assert.equal(sentTexts.length, 2, 'only the remaining part is sent on resume');
        assert.notEqual(sentTexts[1], part0, 'the delivered part is not re-sent');
        assert.equal(firstId, 101, 'the first delivered message id is preserved');
    });

    test('a native child waiting on a permission stays active', async () => {
        const agent = makeAgent() as unknown as {
            nativeSubagentRunning: (opencode: unknown, row: unknown) => Promise<boolean>;
        };
        const old = Date.now() - 31 * 60 * 1000;
        const row = { id: 'ses_child', parent_id: 'ses_parent', time_updated: old };
        const pending = {
            readEvents: async () => [{
                key: 'p1',
                event: { kind: 'tool', tool: 'bash', status: 'pending', summary: 'make rebuild', output: '', time: old },
            }],
        };
        assert.equal(await agent.nativeSubagentRunning(pending, row), true, 'a pending tool is still an active child');
        const stopped = {
            readEvents: async () => [{
                key: 's1',
                event: { kind: 'step', tokens: 1, cost: 0, finish: 'stop', time: old },
            }],
        };
        assert.equal(await agent.nativeSubagentRunning(stopped, row), false, 'a stop step ends the child');
        const textOnly = {
            readEvents: async () => [{
                key: 't1',
                event: { kind: 'text', text: 'finished long ago', time: old },
            }],
        };
        assert.equal(await agent.nativeSubagentRunning(textOnly, row), false, 'a stale text event must not keep the child active');
        const toolCalls = {
            readEvents: async () => [{
                key: 's2',
                event: { kind: 'step', tokens: 1, cost: 0, finish: 'tool-calls', time: old },
            }],
        };
        assert.equal(await agent.nativeSubagentRunning(toolCalls, row), false, 'a stale tool-calls step must not hold the parent');
        const completedTool = {
            readEvents: async () => [{
                key: 'p2',
                event: { kind: 'tool', tool: 'bash', status: 'completed', summary: 'jest', output: 'ok', time: old },
            }],
        };
        assert.equal(await agent.nativeSubagentRunning(completedTool, row), false, 'a stale completed tool is not active');
        const ancient = Date.now() - 3 * 60 * 60 * 1000;
        const staleRow = { id: 'ses_child', parent_id: 'ses_parent', time_updated: ancient };
        const stalePending = {
            readEvents: async () => [{
                key: 'p1',
                event: { kind: 'tool', tool: 'bash', status: 'pending', summary: 'make rebuild', output: '', time: ancient },
            }],
        };
        assert.equal(await agent.nativeSubagentRunning(stalePending, staleRow), false, 'a child stuck past the watchdog must release the parent');
    });

    test('markdownToTelegramHtml strips private-use placeholder injection', () => {
        const html = markdownToTelegramHtml('A\uE000C99\uE000B\uE000Z');
        assert.equal(html.includes('<code>'), false, 'no injected code tag');
        assert.equal(html, 'AC99BZ', 'marker chars stripped, text preserved');
    });

    test('a member of a bot-chat group is not an administrator', async () => {
        const agent = makeAgent({ botChatId: -1001234567890 }) as unknown as {
            isForumAdmin: (tg: unknown, id: number) => Promise<boolean>;
        };
        const telegram = {
            getChatMember: async () => ({ status: 'member', user: { id: 42 } }),
            getChat: async () => ({ id: -1001234567890, type: 'supergroup' }),
        };
        assert.equal(await agent.isForumAdmin(telegram, 42), false, 'group membership must not grant admin');
    });
});
