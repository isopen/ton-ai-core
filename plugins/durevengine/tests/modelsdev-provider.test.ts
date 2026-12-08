import { DurevcodeComponents } from '../src/components';
import { DurevcodeSkills } from '../src/skills';
import type { ChatProvider, ProviderChatOptions } from '../src/provider';

function context(): any {
    return {
        logger: { debug: () => undefined, info: () => undefined, warn: () => undefined, error: () => undefined },
        config: {},
        events: { emit: () => undefined, on: () => undefined },
    };
}

function skillsWith(provider: ChatProvider, config: Record<string, unknown> = {}): DurevcodeSkills {
    const ctx = context();
    return new DurevcodeSkills(ctx, new DurevcodeComponents(ctx), {
        fallbackOnly: true,
        chatProvider: provider,
        ...config,
    } as any);
}

function providerOn(seen: string[]): ChatProvider {
    return {
        name: 'modelsdev',
        nativeTools: false,
        defaultModel: 'modelsdev/default-model',
        async chat(_messages, options: ProviderChatOptions) {
            seen.push(options.model);
            return { text: 'ok', calls: [], usage: { in: 1, out: 1 } };
        },
        async models() {
            return [
                { id: 'openai/gpt-5-chat', name: 'GPT-5 Chat' },
                { id: 'big-pickle', name: 'Big Pickle' },
            ];
        },
    };
}

describe('durevengine modelsdev provider', () => {
    test('publishes Models Dev in the static provider catalog', () => {
        const skills = skillsWith(providerOn([]));
        expect(skills.listProviders()).toContainEqual({ id: 'modelsdev', name: 'Models Dev' });
    });

    test('uses modelsdev when the provider name is only supplied by the adapter', async () => {
        const seen: string[] = [];
        const skills = skillsWith(providerOn(seen), { model: 'modelsdev/big-pickle' });
        await skills.chat([{ role: 'user', content: 'hello' }]);
        expect(seen).toEqual(['big-pickle']);
    });

    test('strips only the modelsdev/ prefix for qualified catalog models', async () => {
        const seen: string[] = [];
        const skills = skillsWith(providerOn(seen), {
            chatProviderName: 'modelsdev',
            model: 'openai/gpt-5-chat',
        });
        await skills.chat([{ role: 'user', content: 'hello' }]);
        expect(seen).toEqual(['openai/gpt-5-chat']);
    });

    test('lists qualified model refs under the modelsdev provider', async () => {
        const skills = skillsWith(providerOn([]), { chatProviderName: 'modelsdev' });
        expect(await skills.listModels()).toEqual([
            { id: 'openai/gpt-5-chat', provider: 'modelsdev', endpoint: 'chat', name: 'GPT-5 Chat' },
            { id: 'big-pickle', provider: 'modelsdev', endpoint: 'chat', name: 'Big Pickle' },
        ]);
    });

    test('forwards the host session id to the provider so no new topic session is needed', async () => {
        const sessions: Array<string | undefined> = [];
        const provider = providerOn([]);
        provider.chat = async (_messages, options) => {
            sessions.push(options.sessionId);
            return { text: 'ok', calls: [], usage: { in: 1, out: 1 } };
        };
        const skills = skillsWith(provider, { chatProviderName: 'modelsdev', model: 'modelsdev/big-pickle' });
        await skills.runAgent('ses_existing', 'hello', {
            tools: ['read'],
            toolMode: 'text',
            history: [{ role: 'user', content: 'hello' }],
        });
        expect(sessions).toContain('ses_existing');
    });
});
