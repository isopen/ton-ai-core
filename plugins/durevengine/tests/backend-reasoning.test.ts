import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { DurevcodePlugin } from '../src';
import type { ChatProvider, ProviderChatOptions } from '../src/provider';

function context(config: Record<string, unknown>): any {
    return {
        logger: { debug: () => undefined, info: () => undefined, warn: () => undefined, error: () => undefined },
        config,
        events: { emit: () => undefined, on: () => undefined },
    };
}

describe('durevengine reasoning events', () => {
    test('a provider reasoning step reaches both the event stream and stored events', async () => {
        const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'durev-reasoning-'));
        const provider: ChatProvider = {
            name: 'local',
            async chat(_messages, options: ProviderChatOptions) {
                if (options.onDelta) await options.onDelta({ reasoning: 'first part' });
                return { text: 'answer', reasoning: 'first part second part', calls: [], usage: { in: 1, out: 2 } };
            },
            async models() {
                return [];
            },
        };
        const plugin = new DurevcodePlugin();
        await plugin.initialize(context({
            fallbackOnly: true,
            chatProvider: provider,
            engineStatePath: path.join(tmp, 'engine.json'),
        }));
        const session = await plugin.createSession(tmp);
        const seen: any[] = [];
        const unsub = plugin.subscribeEvents((event) => seen.push(event));
        try {
            const receipt = await plugin.sendPrompt(session.id, 'task');
            expect(receipt.admitted).toBe(true);
            const deadline = Date.now() + 3000;
            while (!seen.some((e) => e.type === 'session.idle') && Date.now() < deadline) {
                await new Promise((resolve) => setTimeout(resolve, 25));
            }
            const parts = seen.filter((e) => e.type === 'message.part.updated' && e.properties?.part?.type === 'reasoning');
            expect(parts.length).toBeGreaterThanOrEqual(2);
            expect(parts.map((e) => e.properties.part.text)).toEqual(['first part', 'first part second part']);
            const stored = await plugin.readEvents(session.id, 200);
            const storedReasoning = stored
                .filter((pair) => pair.event.kind === 'reasoning')
                .map((pair) => (pair.event as { text?: string }).text);
            expect(storedReasoning).toEqual(['first part', ' second part']);
            expect(stored
                .filter((pair) => pair.event.kind === 'reasoning')
                .every((pair) => (pair.event as { delta?: boolean }).delta === true)).toBe(true);
        } finally {
            unsub();
            await plugin.shutdown();
            fs.rmSync(tmp, { recursive: true, force: true });
        }
    });

    test('a reasoning-only provider step is accepted instead of failing as empty', async () => {
        const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'durev-reasoning-only-'));
        const provider: ChatProvider = {
            name: 'local',
            async chat(_messages, options: ProviderChatOptions) {
                if (options.onDelta) await options.onDelta({ reasoning: 'only thoughts' });
                return { text: '', reasoning: 'only thoughts', calls: [], usage: { in: 1, out: 2 } };
            },
            async models() {
                return [];
            },
        };
        const plugin = new DurevcodePlugin();
        await plugin.initialize(context({
            fallbackOnly: true,
            chatProvider: provider,
            engineStatePath: path.join(tmp, 'engine.json'),
        }));
        const session = await plugin.createSession(tmp);
        const seen: any[] = [];
        const unsub = plugin.subscribeEvents((event) => seen.push(event));
        try {
            const receipt = await plugin.sendPrompt(session.id, 'task');
            expect(receipt.admitted).toBe(true);
            const deadline = Date.now() + 3000;
            while (!seen.some((e) => e.type === 'session.idle') && Date.now() < deadline) {
                await new Promise((resolve) => setTimeout(resolve, 25));
            }
            expect(seen.some((e) => e.type === 'session.error')).toBe(false);
            const parts = seen.filter((e) => e.type === 'message.part.updated' && e.properties?.part?.type === 'reasoning');
            expect(parts.map((e) => e.properties.part.text)).toEqual(['only thoughts']);
            const stored = await plugin.readEvents(session.id, 200);
            expect(stored
                .filter((pair) => pair.event.kind === 'reasoning')
                .map((pair) => (pair.event as { text?: string }).text)).toEqual(['only thoughts']);        } finally {
            unsub();
            await plugin.shutdown();
            fs.rmSync(tmp, { recursive: true, force: true });
        }
    });
});
