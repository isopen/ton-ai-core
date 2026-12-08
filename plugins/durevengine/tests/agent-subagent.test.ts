import * as path from 'path';
import { DurevcodeComponents } from '../src/components';
import { DurevcodeSkills } from '../src/skills';
import type { ChatProvider, ProviderChatMessage, ProviderChatOptions } from '../src/provider';

function context(): any {
    return {
        logger: { debug: () => undefined, info: () => undefined, warn: () => undefined, error: () => undefined },
        config: {},
        events: { emit: () => undefined, on: () => undefined },
    };
}

function engine(provider: ChatProvider): DurevcodeSkills {
    const ctx = context();
    return new DurevcodeSkills(ctx, new DurevcodeComponents(ctx), {
        fallbackOnly: true,
        chatProvider: provider,
        toolMode: 'native',
    } as any);
}

function joined(messages: ProviderChatMessage[]): string {
    return messages.map((message) => message.content).join('\n');
}

describe('durevengine subagent wiring', () => {
    test('subagent approvals appear in the parent session and tool events are forwarded', async () => {
        const provider: ChatProvider = {
            name: 'local',
            nativeTools: true,
            async chat(messages: ProviderChatMessage[], _options: ProviderChatOptions) {
                const text = joined(messages);
                if (text.includes('SUBAGENT-TASK')) {
                    if (messages.some((message) => message.role === 'tool' && message.name === 'write')) {
                        return { text: 'sub done', calls: [], usage: { in: 1, out: 1 } };
                    }
                    return {
                        text: '',
                        calls: [{ id: 'write_1', name: 'write', args: { path: 'notes.txt', content: 'x' } }],
                        usage: { in: 1, out: 1 },
                    };
                }
                if (messages.some((message) => message.role === 'tool' && message.name === 'task')) {
                    return { text: 'final', calls: [], usage: { in: 1, out: 1 } };
                }
                return {
                    text: '',
                    calls: [{ id: 'task_1', name: 'task', args: { task: 'SUBAGENT-TASK' } }],
                    usage: { in: 1, out: 1 },
                };
            },
            async models() {
                return [];
            },
        };
        const skills = engine(provider);
        const requests: Array<{ session: string; action: string; resource: string }> = [];
        jest.spyOn(skills as any, 'requestToolApproval').mockImplementation(async (session: string, action: string, resource: string) => {
            requests.push({ session, action, resource });
            return { id: 'per_missing' };
        });
        const events: Array<{ kind: string; tool?: string; status?: string }> = [];
        const result = await skills.runAgent('ses_parent', 'delegate please', {
            root: process.cwd(),
            tools: ['task', 'write'],
            maxTurns: 4,
            onEvent: (event) => events.push(event),
        });
        expect(result.text).toBe('final');
        expect(requests).toEqual([{ session: 'ses_parent', action: 'write', resource: path.join(process.cwd(), 'notes.txt') }]);
        expect(events.some((event) => event.kind === 'tool' && event.tool === 'task')).toBe(true);
        expect(events.some((event) => event.kind === 'tool' && event.tool === 'write')).toBe(true);
    });

    test('aborting the parent signal interrupts a running subagent', async () => {
        let started = false;
        const provider: ChatProvider = {
            name: 'local',
            nativeTools: true,
            chat(_messages: ProviderChatMessage[], options: ProviderChatOptions) {
                started = true;
                return new Promise((resolve, reject) => {
                    const timer = setTimeout(() => resolve({ text: 'late', calls: [], usage: { in: 1, out: 1 } }), 5000);
                    options.signal?.addEventListener('abort', () => {
                        clearTimeout(timer);
                        reject(new Error('aborted'));
                    }, { once: true });
                });
            },
            async models() {
                return [];
            },
        };
        const skills = engine(provider);
        const ctrl = new AbortController();
        const pending = skills.runAgent('ses_child_signal', 'work', {
            root: process.cwd(),
            parentSignal: ctrl.signal,
            maxTurns: 2,
        });
        const deadline = Date.now() + 2000;
        while (!started && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 10));
        expect(started).toBe(true);
        ctrl.abort();
        const result = await pending;
        expect(result.interrupted).toBe(true);
    });
});
