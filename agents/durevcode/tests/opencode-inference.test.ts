import {
    mergeInferenceModels,
    normalizeInferenceCost,
    normalizeInferenceModel,
    parseInferenceModels,
    tokenFromAuthPayload,
} from '../opencode-inference';

describe('OpenCode inference catalog', () => {
    test('normalizes the nested Console cost shape', () => {
        expect(normalizeInferenceCost({
            text: {
                input: { price: 0, cache: { read: 0, write: 0 } },
                output: { price: 0 },
            },
        })).toEqual({ input: 0, output: 0, cache: { read: 0, write: 0 } });
        expect(normalizeInferenceCost({
            text: {
                input: { price: 3, cache: { read: 0.3, write: 3.75 } },
                output: { price: 15 },
            },
        })).toEqual({ input: 3, output: 15, cache: { read: 0.3, write: 3.75 } });
        expect(normalizeInferenceCost({ input: 1, output: 2 })).toEqual({
            input: 1,
            output: 2,
            cache: { read: 0, write: 0 },
        });
        expect(normalizeInferenceCost(undefined)).toBeUndefined();
    });

    test('keeps chat models and drops other types or deprecated entries', () => {
        const payload = {
            data: [
                {
                    id: 'cabinet-paid',
                    type: 'chat',
                    name: 'Cabinet Paid',
                    status: 'active',
                    limit: { context: 200000, output: 32000 },
                    capabilities: { tools: { supported: true }, reasoning: { supported: true, effort: ['low', 'max', 'low'] } },
                    cost: { text: { input: { price: 3 }, output: { price: 15 } } },
                },
                { id: 'embed', type: 'embedding', name: 'Embed' },
                { id: 'old', type: 'chat', status: 'deprecated' },
            ],
        };
        const models = parseInferenceModels(payload, 'opencode');
        expect(models).toHaveLength(1);
        expect(models[0]).toMatchObject({
            id: 'cabinet-paid',
            providerID: 'opencode',
            name: 'Cabinet Paid',
            enabled: true,
            cost: { input: 3, output: 15 },
            limit: { context: 200000, output: 32000 },
            variants: [{ id: 'low' }, { id: 'max' }],
            capabilities: { tools: true },
        });
        expect(normalizeInferenceModel({ id: 'embed', type: 'embedding' }, 'opencode')).toBeNull();
        expect(normalizeInferenceModel({ id: 'old', type: 'chat', status: 'deprecated' }, 'opencode')).toBeNull();
    });

    test('reads a token from the known auth payload shapes', () => {
        expect(tokenFromAuthPayload({ opencode: { access: 'access-token' } })).toBe('access-token');
        expect(tokenFromAuthPayload({ providers: { opencode: { key: 'api-key' } } })).toBe('api-key');
        expect(tokenFromAuthPayload({ opencode: { type: 'oauth' } })).toBe('');
        expect(tokenFromAuthPayload({})).toBe('');
        expect(tokenFromAuthPayload({ anthropic: { key: 'sk-ant-secret' } })).toBe('');
        expect(tokenFromAuthPayload({ providers: { openai: { access: 'sk-openai-secret' } } })).toBe('');
    });

    test('merges inference models over local ones and keeps local-only models', () => {
        const merged = mergeInferenceModels(
            [
                { id: 'local-only', providerID: 'opencode', name: 'Local Only' },
                { id: 'big-pickle', providerID: 'opencode', name: 'Big Pickle' },
            ],
            [
                { id: 'big-pickle', providerID: 'opencode', name: 'Big Pickle', cost: [{ input: 0, output: 0 }] },
                { id: 'cabinet-paid', providerID: 'opencode', name: 'Cabinet Paid', cost: [{ input: 3, output: 15 }] },
            ],
        );
        expect(merged.map((model) => model.id)).toEqual(['local-only', 'big-pickle', 'cabinet-paid']);
        expect(merged.find((model) => model.id === 'big-pickle')?.cost).toEqual([{ input: 0, output: 0 }]);
        expect(merged.find((model) => model.id === 'cabinet-paid')?.cost).toEqual([{ input: 3, output: 15 }]);
    });

    test('keeps bare Go ids while deduplicating against the local catalog', () => {
        const merged = mergeInferenceModels(
            [{ id: 'deepseek-v4.1-flash', providerID: 'opencode-go', name: 'DeepSeek V4.1 Flash 1017', cost: [{ input: 1, output: 2 }] }],
            [
                { id: 'deepseek-v4.1-flash', providerID: 'opencode-go', name: 'DeepSeek V4.1 Flash 1017', cost: [{ input: 1.2, output: 4.8 }] },
                { id: 'deepseek-v4.1-flash', providerID: 'opencode', name: 'DeepSeek V4.1 Flash Free', cost: [{ input: 0, output: 0 }] },
            ],
        );
        expect(merged).toHaveLength(2);
        expect(merged.find((model) => model.providerID === 'opencode-go')).toMatchObject({
            id: 'deepseek-v4.1-flash',
            name: 'DeepSeek V4.1 Flash 1017',
            cost: [{ input: 1.2, output: 4.8 }],
        });
        expect(merged.find((model) => model.providerID === 'opencode')).toMatchObject({
            id: 'deepseek-v4.1-flash',
            name: 'DeepSeek V4.1 Flash Free',
        });
    });
});
