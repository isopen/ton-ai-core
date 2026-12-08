import { DurevcodeComponents } from '../src/components';
import { DurevcodeSkills } from '../src/skills';
import type { ChatProvider, ProviderChatMessage, ProviderChatOptions, ProviderChatResponse } from '../src/provider';

function context(): any {
    return {
        logger: { debug: () => undefined, info: () => undefined, warn: () => undefined, error: () => undefined },
        config: {},
        events: { emit: () => undefined, on: () => undefined },
    };
}

function makeSkills(provider: ChatProvider, config: Record<string, unknown> = {}): DurevcodeSkills {
    const ctx = context();
    return new DurevcodeSkills(ctx, new DurevcodeComponents(ctx), {
        fallbackOnly: true,
        chatProvider: provider,
        chatProviderName: 'cloudru',
        ...config,
    } as any);
}

describe('durevengine Cloud.ru provider routing', () => {
    test('passes a qualified model id to the injected provider unchanged', async () => {
        const calls: ProviderChatOptions[] = [];
        const provider: ChatProvider = {
            name: 'cloudru',
            async chat(_messages, options) {
                calls.push(options);
                return { text: 'done', calls: [], usage: { in: 4, out: 2 } };
            },
            async models() {
                return [];
            },
        };
        const skills = makeSkills(provider, { model: 'foundation/provider-model' });
        await expect(skills.chat([{ role: 'user', content: 'hello' }])).resolves.toBe('done');
        expect(calls[0].model).toBe('foundation/provider-model');
    });

    test('strips only an explicit cloudru routing prefix', async () => {
        let model = '';
        const provider: ChatProvider = {
            name: 'cloudru',
            async chat(_messages, options) {
                model = options.model;
                return { text: 'ok', calls: [], usage: { in: 0, out: 0 } };
            },
            async models() {
                return [];
            },
        };
        const skills = makeSkills(provider, { model: 'cloudru/foundation/provider-model' });
        await skills.chat([{ role: 'user', content: 'hello' }]);
        expect(model).toBe('foundation/provider-model');
    });

    test('feeds tool results back as role=tool with the call id', async () => {
        const fs = await import('node:fs');
        const os = await import('node:os');
        const path = await import('node:path');
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'durevengine-cloudru-'));
        fs.writeFileSync(path.join(root, 'a.txt'), 'file-bytes');
        const turns: ProviderChatMessage[][] = [];
        const provider: ChatProvider = {
            name: 'cloudru',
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
        const skills = makeSkills(provider);
        try {
            const result = await skills.runAgent('ses_cloudru_1', 'read it', { root, tools: ['read'], maxTurns: 2 });
            expect(result.text).toBe('saw it');
            expect(turns[1]).toEqual(expect.arrayContaining([
                expect.objectContaining({ role: 'assistant', tool_calls: [expect.objectContaining({ id: 'call_1', name: 'read' })] }),
                expect.objectContaining({ role: 'tool', tool_call_id: 'call_1', content: 'file-bytes' }),
            ]));
        } finally {
            fs.rmSync(root, { recursive: true, force: true });
        }
    });

    test('exposes provider models under the cloudru provider id', async () => {
        const provider: ChatProvider = {
            name: 'cloudru',
            async chat() {
                return { text: '', calls: [], usage: { in: 0, out: 0 } };
            },
            async models() {
                return [{ id: 'provider-model', name: 'Provider model' }];
            },
        };
        const skills = makeSkills(provider);
        await expect(skills.listModels()).resolves.toEqual([
            { id: 'provider-model', provider: 'cloudru', endpoint: 'chat', name: 'Provider model' },
        ]);
    });
});
