import { describe, expect, test } from '@jest/globals';
import { DurevcodePlugin } from '../src/index';

function context(extra: Record<string, unknown> = {}): any {
    return {
        config: { fallbackOnly: true, model: 'test-model', ...extra },
        logger: { debug() {}, info() {}, warn() {}, error() {} },
        events: { emit() {}, on() { return () => {}; } },
    };
}

describe('engine session model target', () => {
    test('stores the provider and variant with the model id', async () => {
        const plugin = new DurevcodePlugin();
        await plugin.initialize(context());
        const session = await plugin.createSession(process.cwd());

        expect(await plugin.setModel(session.id, { id: 'kimi-k3', providerID: 'opencode-go', variant: 'high' })).toBe(true);
        expect((await plugin.getSession(session.id))?.model).toBe('opencode-go/kimi-k3#high');

        await plugin.setModel(session.id, { id: 'kimi-k3', providerID: 'opencode-go' });
        expect((await plugin.getSession(session.id))?.model).toBe('opencode-go/kimi-k3');
        await plugin.shutdown();
    });

    test('keeps the upstream provider id in the model list', async () => {
        const provider = {
            name: 'modelsdev',
            nativeTools: true,
            async chat() {
                return { text: 'ok', calls: [], usage: { in: 1, out: 1 } };
            },
            async models() {
                return [
                    { id: 'opencode-go/kimi-k3', name: 'Kimi K3', providerID: 'opencode-go' },
                    { id: 'opencode/big-pickle', name: 'Big Pickle', providerID: 'opencode' },
                ];
            },
        };
        const plugin = new DurevcodePlugin();
        await plugin.initialize(context({ chatProvider: provider }));

        const models = await plugin.listModels();
        expect(models.map((model) => [model.id, model.providerID])).toEqual([
            ['opencode-go/kimi-k3', 'opencode-go'],
            ['opencode/big-pickle', 'opencode'],
        ]);
        await plugin.shutdown();
    });
});
