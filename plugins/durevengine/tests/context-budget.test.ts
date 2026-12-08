import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { describe, expect, test } from '@jest/globals';
import { DurevcodePlugin } from '../src/index';
import type { ChatProvider, ProviderChatMessage } from '../src/provider';

function context(extra: Record<string, unknown> = {}): any {
    return {
        config: { fallbackOnly: true, model: 'test-model', ...extra },
        logger: { debug() {}, info() {}, warn() {}, error() {} },
        events: { emit() {}, on() { return () => {}; } },
    };
}

function joined(messages: ProviderChatMessage[]): string {
    return messages.map((message) => `${message.role}:${message.content}`).join('\n');
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('durevengine queue and context', () => {
    test('a second prompt is admitted while a turn is running and reaches the model', async () => {
        let release: () => void = () => undefined;
        const gate = new Promise<void>((resolve) => {
            release = resolve;
        });
        const seen: string[] = [];
        const provider: ChatProvider = {
            name: 'local',
            nativeTools: true,
            async chat(messages) {
                const prompt = messages.filter((message) => message.role === 'user').pop()?.content || '';
                if (seen.length === 0) await gate;
                seen.push(prompt);
                return { text: `answer ${seen.length}`, calls: [], usage: { in: 1, out: 1 } };
            },
            async models() {
                return [];
            },
        };
        const plugin = new DurevcodePlugin();
        await plugin.initialize(context({ chatProvider: provider }));
        const session = await plugin.createSession(process.cwd());
        const skills = (plugin as any).skills;
        try {
            const first = await plugin.sendPrompt(session.id, 'first task');
            const second = await plugin.sendPrompt(session.id, 'second task');
            expect(first).toMatchObject({ admitted: true, busy: false });
            expect(second).toMatchObject({ admitted: true, busy: false });
            release();
            const deadline = Date.now() + 3000;
            while (skills.agentBusy(session.id) && Date.now() < deadline) await wait(20);
            expect(seen.length).toBeGreaterThanOrEqual(1);
            expect(seen[seen.length - 1]).toBe('second task');
            const history = (plugin as any).store.history(session.id).map((m: any) => m.content);
            expect(history).toEqual(expect.arrayContaining(['first task', 'second task']));
        } finally {
            release();
            await plugin.shutdown();
        }
    });

    test('a prompt sent during a running turn is injected into that turn', async () => {
        let release: () => void = () => undefined;
        const gate = new Promise<void>((resolve) => {
            release = resolve;
        });
        const seen: ProviderChatMessage[][] = [];
        const provider: ChatProvider = {
            name: 'local',
            nativeTools: true,
            async chat(messages) {
                seen.push(messages.map((message) => ({ ...message })));
                if (seen.length === 1) await gate;
                return { text: seen.length === 1 ? 'first part' : 'done', calls: [], usage: { in: 1, out: 1 } };
            },
            async models() {
                return [];
            },
        };
        const plugin = new DurevcodePlugin();
        await plugin.initialize(context({ chatProvider: provider }));
        const session = await plugin.createSession(process.cwd());
        try {
            await plugin.sendPrompt(session.id, 'first task');
            const started = Date.now() + 2000;
            while (seen.length < 1 && Date.now() < started) await wait(10);
            expect(seen.length).toBe(1);

            const injected = await plugin.sendPrompt(session.id, 'extra task');
            expect(injected).toMatchObject({ admitted: true, busy: false });
            expect((plugin as any).skills.agentBusy(session.id)).toBe(true);

            release();
            const deadline = Date.now() + 3000;
            while ((plugin as any).skills.agentBusy(session.id) && Date.now() < deadline) await wait(10);

            expect(seen.length).toBeGreaterThanOrEqual(2);
            expect(seen[1].some((message) => message.role === 'user' && message.content === 'extra task')).toBe(true);
            expect((plugin as any).store.history(session.id).map((m: any) => m.content)).toContain('extra task');
        } finally {
            release();
            await plugin.shutdown();
        }
    });

    test('prompts sent during a run are still answered', async () => {
        let calls = 0;
        const provider: ChatProvider = {
            name: 'local',
            nativeTools: true,
            async chat() {
                calls += 1;
                await wait(30);
                return { text: `answer ${calls}`, calls: [], usage: { in: 1, out: 1 } };
            },
            async models() {
                return [];
            },
        };
        const plugin = new DurevcodePlugin();
        await plugin.initialize(context({ chatProvider: provider }));
        const session = await plugin.createSession(process.cwd());
        await plugin.sendPrompt(session.id, 'first task');
        await plugin.sendPrompt(session.id, 'second task');
        const deadline = Date.now() + 3000;
        while ((plugin as any).skills.agentBusy(session.id) && Date.now() < deadline) await wait(20);
        expect(calls).toBeGreaterThanOrEqual(1);
        const history = (plugin as any).store.history(session.id).map((m: any) => m.content);
        expect(history).toEqual(expect.arrayContaining(['first task', 'second task']));
        await plugin.shutdown();
    });

    test('read skips lines with the offset argument', async () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'durev-offset-'));
        try {
            fs.writeFileSync(path.join(dir, 'lines.txt'), 'one\ntwo\nthree\nfour\nfive\n');
            const turns: ProviderChatMessage[][] = [];
            const provider: ChatProvider = {
                name: 'local',
                nativeTools: false,
                async chat(messages) {
                    turns.push(messages);
                    if (turns.length === 1) {
                        return {
                            text: '<tool>\n{"name":"read","arguments":{"path":"lines.txt","offset":"2","limit":"2"}}\n</tool>',
                            calls: [],
                            usage: { in: 1, out: 1 },
                        };
                    }
                    return { text: 'read done', calls: [], usage: { in: 1, out: 1 } };
                },
                async models() {
                    return [];
                },
            };
            const plugin = new DurevcodePlugin();
            await plugin.initialize(context({ chatProvider: provider }));
            const skills = (plugin as any).skills;
            const result = await skills.runAgent('ses_offset', 'read lines', {
                root: dir,
                tools: ['read'],
                maxTurns: 3,
            });
            expect(result.text).toBe('read done');
            const toolResult = joined(turns[1]);
            expect(toolResult).toContain('three');
            expect(toolResult).toContain('four');
            expect(toolResult).not.toContain('one\n');
            await plugin.shutdown();
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    test('the context snapshot reports the last request, not the lifetime sum', async () => {
        const provider: ChatProvider = {
            name: 'local',
            nativeTools: true,
            async chat() {
                return { text: 'ok', calls: [], usage: { in: 42, out: 7 } };
            },
            async models() {
                return [{ id: 'model-a', limit: { context: 1000 } }];
            },
        };
        const plugin = new DurevcodePlugin();
        await plugin.initialize(context({ chatProvider: provider }));
        const session = await plugin.createSession(process.cwd());
        await plugin.sendPrompt(session.id, 'hello');
        const deadline = Date.now() + 3000;
        let snapshot = await plugin.readContextSnapshot(session.id);
        while (!snapshot && Date.now() < deadline) {
            await wait(20);
            snapshot = await plugin.readContextSnapshot(session.id);
        }
        expect(snapshot).toEqual({ input: 42, output: 7, reasoning: 0, cacheRead: 0, cacheWrite: 0 });
        expect(await plugin.getModelLimit('model-a')).toBe(1000);
        expect(await plugin.getModelLimit('unknown')).toBeNull();
        await plugin.shutdown();
    });

    test('the context snapshot reports provider cache tokens', async () => {
        const provider: ChatProvider = {
            name: 'local',
            nativeTools: true,
            async chat() {
                return { text: 'ok', calls: [], usage: { in: 10, out: 2, reasoning: 5, cacheRead: 300, cacheWrite: 4 } };
            },
            async models() {
                return [];
            },
        };
        const plugin = new DurevcodePlugin();
        await plugin.initialize(context({ chatProvider: provider }));
        const session = await plugin.createSession(process.cwd());
        await plugin.sendPrompt(session.id, 'hello');
        const deadline = Date.now() + 3000;
        let snapshot = await plugin.readContextSnapshot(session.id);
        while (!snapshot && Date.now() < deadline) {
            await wait(20);
            snapshot = await plugin.readContextSnapshot(session.id);
        }
        expect(snapshot).toEqual({ input: 10, output: 2, reasoning: 5, cacheRead: 300, cacheWrite: 4 });
        const row = (await plugin.listSessions()).find((item) => item.id === session.id);
        expect(row?.tokens_reasoning).toBe(5);
        await plugin.shutdown();
    });

    test('the first provider call also gets a trimmed history', async () => {
        const history: ProviderChatMessage[] = [{ role: 'system', content: 'sys' }];
        for (let i = 0; i < 20; i += 1) {
            history.push({ role: 'user', content: `turn ${i} ${'x'.repeat(4000)}` });
            history.push({ role: 'assistant', content: 'ok' });
        }
        let first: ProviderChatMessage[] = [];
        const provider: ChatProvider = {
            name: 'local',
            nativeTools: true,
            async chat(messages) {
                if (first.length === 0) first = messages.map((message) => ({ ...message }));
                return { text: 'done', calls: [], usage: { in: 1, out: 1 } };
            },
            async models() {
                return [];
            },
        };
        const plugin = new DurevcodePlugin();
        await plugin.initialize(context({ chatProvider: provider }));
        try {
            await (plugin as any).skills.runAgent('ses_trim_first', 'next task', {
                root: process.cwd(),
                tools: [],
                history,
                contextLimit: 1000,
                maxTurns: 1,
            });
            expect(first.length).toBeGreaterThan(0);
            expect(first.filter((message) => message.role === 'user').length).toBeLessThanOrEqual(4);
            expect(first.length).toBeLessThan(history.length);
        } finally {
            await plugin.shutdown();
        }
    });

    test('history is trimmed to the last user turns when the window is full', async () => {
        const plugin = new DurevcodePlugin();
        await plugin.initialize(context());
        const skills = (plugin as any).skills;
        const history: ProviderChatMessage[] = [
            { role: 'system', content: 'sys' },
            { role: 'user', content: 'turn one' },
            { role: 'assistant', content: 'answer one' },
            { role: 'user', content: 'turn two' },
            { role: 'assistant', content: 'answer two' },
            { role: 'user', content: 'turn three' },
            { role: 'assistant', content: 'answer three' },
            { role: 'user', content: 'turn four' },
            { role: 'assistant', content: 'answer four' },
            { role: 'user', content: 'turn five' },
        ];
        expect(skills.trimContextHistory(history, 100, 10 ** 9, 95)).toBe(true);
        expect(history[0]).toEqual({ role: 'system', content: 'sys' });
        expect(history[1]).toEqual({ role: 'user', content: 'turn two' });
        expect(history.some((message) => message.content === 'turn one')).toBe(false);
        expect(skills.trimContextHistory(history, 100, 10 ** 9, 10)).toBe(false);
        await plugin.shutdown();
    });
});
