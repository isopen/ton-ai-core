import { describe, expect, test } from '@jest/globals';
import { DurevcodePlugin } from '../src/index';
import type { ChatProvider } from '../src/provider';

function context(extra: Record<string, unknown> = {}): any {
    return {
        config: { fallbackOnly: true, model: 'test-model', ...extra },
        logger: { debug() {}, info() {}, warn() {}, error() {} },
        events: { emit() {}, on() { return () => {}; } },
    };
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('engine reasoning events', () => {
    test('a reasoning part carries the key of the stored delta it summarises', async () => {
        const events: any[] = [];
        const provider: ChatProvider = {
            name: 'local',
            nativeTools: true,
            async chat() {
                return { text: 'ok', reasoning: 'thinking text', calls: [], usage: { in: 1, out: 1 } };
            },
            async models() {
                return [];
            },
        };
        const plugin = new DurevcodePlugin();
        await plugin.initialize(context({ chatProvider: provider }));
        const unsubscribe = plugin.subscribeEvents((event) => events.push(event));
        const session = await plugin.createSession(process.cwd());
        await plugin.sendPrompt(session.id, 'hi');

        const deadline = Date.now() + 3000;
        let part: Record<string, unknown> | null = null;
        while (!part && Date.now() < deadline) {
            await wait(20);
            for (const event of events) {
                const candidate = event?.properties?.part;
                if (candidate && candidate.type === 'reasoning' && typeof candidate.seq === 'string') {
                    part = candidate;
                    break;
                }
            }
        }

        expect(part).not.toBeNull();
        const stored = await plugin.readEvents(session.id);
        expect(stored.some((entry) => entry.key === part?.seq && entry.event.kind === 'reasoning')).toBe(true);
        unsubscribe();
        await plugin.shutdown();
    });
});
