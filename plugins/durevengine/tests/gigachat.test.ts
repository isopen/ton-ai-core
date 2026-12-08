import { DurevcodeComponents } from '../src/components';
import { DurevcodeSkills } from '../src/skills';
import { MissingChatProviderError } from '../src/provider';
import type { ChatProvider, ProviderChatMessage, ProviderChatOptions, ProviderChatResponse } from '../src/provider';

function context(): any {
    return {
        logger: { debug: () => undefined, info: () => undefined, warn: () => undefined, error: () => undefined },
        config: {},
        events: { emit: () => undefined, on: () => undefined },
    };
}

function makeSkills(provider?: ChatProvider, config: Record<string, unknown> = {}): DurevcodeSkills {
    const ctx = context();
    return new DurevcodeSkills(ctx, new DurevcodeComponents(ctx), {
        fallbackOnly: true,
        ...(provider ? { chatProvider: provider } : {}),
        ...config,
    } as any);
}

describe('durevengine GigaChat provider port', () => {
    test('uses the injected provider without importing a GigaChat client', async () => {
        const calls: Array<{ messages: ProviderChatMessage[]; options: ProviderChatOptions }> = [];
        const provider: ChatProvider = {
            name: 'gigachat',
            async chat(messages, options) {
                calls.push({ messages, options });
                return { text: 'done', calls: [], usage: { in: 7, out: 2 } };
            },
            async models() {
                return [{ id: 'provider-model', name: 'Provider model' }];
            },
        };
        const skills = makeSkills(provider, { model: 'gigachat/provider-model', chatProviderName: 'gigachat' });
        await expect(skills.chat([{ role: 'user', content: 'hello' }])).resolves.toBe('done');
        expect(calls).toHaveLength(1);
        expect(calls[0].options.model).toBe('provider-model');
        expect(calls[0].options.tools).toBeUndefined();
    });

    test('missing provider fails instead of falling back to a hardcoded URL', async () => {
        const skills = makeSkills(undefined, { model: 'provider-model', chatProviderName: 'gigachat' });
        await expect(skills.chat([{ role: 'user', content: 'hello' }])).rejects.toBeInstanceOf(MissingChatProviderError);
    });

    test('returns provider models as ordinary refs under the selected provider', async () => {
        const provider: ChatProvider = {
            name: 'gigachat',
            async chat() {
                return { text: '', calls: [], usage: { in: 0, out: 0 } };
            },
            async models() {
                return [{ id: 'provider-model', name: 'Provider model' }];
            },
        };
        const skills = makeSkills(provider, { chatProviderName: 'gigachat' });
        await expect(skills.listModels()).resolves.toEqual([
            { id: 'provider-model', provider: 'gigachat', endpoint: 'chat', name: 'Provider model' },
        ]);
    });

    test('feeds tool results back as role=function for GigaChat', async () => {
        const fs = await import('node:fs');
        const os = await import('node:os');
        const path = await import('node:path');
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'durevengine-giga-'));
        fs.writeFileSync(path.join(root, 'a.txt'), 'file-bytes');
        const turns: ProviderChatMessage[][] = [];
        const provider: ChatProvider = {
            name: 'gigachat',
            async chat(messages): Promise<ProviderChatResponse> {
                turns.push(messages);
                if (turns.length === 1) {
                    return {
                        text: '',
                        calls: [{ id: 'call_1', name: 'read', args: { path: 'a.txt' } }],
                        usage: { in: 1, out: 1 },
                    };
                }
                return { text: 'saw it', calls: [], usage: { in: 1, out: 1 } };
            },
            async models() {
                return [];
            },
        };
        const skills = makeSkills(provider, { chatProviderName: 'gigachat' });
        try {
            const result = await skills.runAgent('ses_giga_1', 'read it', { root, tools: ['read'], maxTurns: 2 });
            expect(result.text).toBe('saw it');
            expect(turns[1]).toEqual(expect.arrayContaining([
                expect.objectContaining({ role: 'function', name: 'read', content: 'file-bytes' }),
            ]));
        } finally {
            fs.rmSync(root, { recursive: true, force: true });
        }
    });
});
