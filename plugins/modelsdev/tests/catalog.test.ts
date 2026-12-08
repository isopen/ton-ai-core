import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    MODELS_DEV_API_URL,
    MODELS_DEV_MODEL_SCHEMA_URL,
    fetchModelsDevCatalog,
    isFreeCost,
    mergeModelCatalog,
    mergeOpenCodeFreeModels,
    parseModelRef,
    parseModelsDevCatalog,
    qualifyModelRef,
} from '../src/catalog';

function sourceFiles(dir: string, out: string[] = []): string[] {
    let entries: ReturnType<typeof readdirSync>;
    try {
        entries = readdirSync(dir, { withFileTypes: true });
    } catch {
        return out;
    }
    for (const entry of entries) {
        if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === 'tests') continue;
        const full = join(dir, entry.name);
        if (entry.isDirectory()) sourceFiles(full, out);
        else if (entry.name.endsWith('.ts')) out.push(full);
    }
    return out;
}

const catalogPayload = {
    opencode: {
        id: 'opencode',
        name: 'OpenCode',
        models: {
            'big-pickle': {
                id: 'big-pickle',
                name: 'Big Pickle',
                cost: { input: 0, output: 0, cache_read: 0, cache_write: 0 },
                tool_call: true,
                limit: { context: 200000 },
            },
        },
    },
    openai: {
        id: 'openai',
        name: 'OpenAI',
        models: {
            'free-model': {
                id: 'free-model',
                name: 'Free Model',
                cost: { input: 0, output: 0 },
                reasoning_options: [{ type: 'effort', values: ['low', 'high'] }],
            },
            'paid-model': {
                id: 'paid-model',
                name: 'Paid Model',
                cost: { input: 0.1, output: 0.2 },
            },
            'cached-model': {
                id: 'cached-model',
                cost: { input: 0, output: 0, cache_read: 0.05 },
            },
            'unknown-cost': { id: 'unknown-cost', name: 'Unknown Cost' },
            'old-model': { id: 'old-model', cost: { input: 0, output: 0 }, status: 'deprecated' },
            'bad id': { id: 'bad id', cost: { input: 0, output: 0 } },
        },
    },
};

describe('modelsdev catalog', () => {
    test('owns every models.dev URL and no external source duplicates them', () => {
        expect(MODELS_DEV_API_URL).toBe('https://models.dev/api.json');
        expect(MODELS_DEV_MODEL_SCHEMA_URL).toBe('https://models.dev/model-schema.json');

        const root = join(__dirname, '..', '..', '..');
        const foreignSources = [
            ...sourceFiles(join(root, 'plugins', 'opencode', 'src')),
            ...sourceFiles(join(root, 'plugins', 'durevengine', 'src')),
            ...sourceFiles(join(root, 'agents', 'durevcode')),
        ];
        expect(foreignSources.length).toBeGreaterThan(0);
        for (const file of foreignSources) {
            const source = readFileSync(file, 'utf8');
            expect({ file, match: source.includes('models.dev') }).toEqual({ file, match: false });
            expect({ file, match: source.includes('MODELS_DEV_API_URL') }).toEqual({ file, match: false });
        }
    });

    test('loads only free models.dev entries by default, including Big Pickle', () => {
        const models = parseModelsDevCatalog(catalogPayload);
        expect(models.map((model) => model.id)).toEqual(['big-pickle', 'openai/free-model']);
        expect(models[0]).toMatchObject({
            providerID: 'opencode',
            name: 'Big Pickle',
            tool_call: true,
            limit: { context: 200000 },
        });
        expect(models[1].variants).toEqual([{ id: 'low' }, { id: 'high' }]);

        const all = parseModelsDevCatalog(catalogPayload, { freeOnly: false });
        expect(all.map((model) => model.id)).toContain('openai/paid-model');
    });

    test('recognizes zero cost only when the cost object is present and fully zero', () => {
        expect(isFreeCost({ input: 0, output: 0, cache_read: 0 })).toBe(true);
        expect(isFreeCost({ input: 0, output: 0, cache_read: 0.05 })).toBe(false);
        expect(isFreeCost({ input: '0', output: 0 })).toBe(false);
        expect(isFreeCost(undefined)).toBe(false);
    });

    test('keeps native OpenCode ids bare and splits nested provider/model refs correctly', () => {
        expect(qualifyModelRef('opencode', 'big-pickle')).toBe('big-pickle');
        expect(qualifyModelRef('openai', 'gpt-5-chat')).toBe('openai/gpt-5-chat');
        expect(qualifyModelRef('poe', 'fireworks-ai/kimi-k2.5-fw')).toBe('fireworks-ai/kimi-k2.5-fw');
        expect(parseModelRef('huggingface/onnx-community/Qwen2.5')).toEqual({
            providerID: 'huggingface',
            id: 'onnx-community/Qwen2.5',
        });
        expect(parseModelRef('big-pickle')).toEqual({ id: 'big-pickle' });
    });

    test('fetches from the owned URL and honors an injected test URL', async () => {
        const previousFetch = global.fetch;
        const seen: string[] = [];
        (global as unknown as { fetch: typeof fetch }).fetch = async (input) => {
            seen.push(String(input));
            return {
                ok: true,
                json: async () => catalogPayload,
            } as Response;
        };
        try {
            const models = await fetchModelsDevCatalog({ url: 'https://example.test/api.json' });
            expect(models.map((model) => model.id)).toEqual(['big-pickle', 'openai/free-model']);
        } finally {
            (global as unknown as { fetch: typeof fetch }).fetch = previousFetch;
        }
        expect(seen).toEqual(['https://example.test/api.json']);
    });

    test('matches only native free models exposed by OpenCode, in server order', () => {
        const catalog = parseModelsDevCatalog(catalogPayload);
        const merged = mergeOpenCodeFreeModels(catalog, [
            { id: 'priced-native', providerID: 'opencode', name: 'Paid Native' },
            { id: 'big-pickle', providerID: 'opencode', name: 'Server Big Pickle' },
            { id: 'local-only', providerID: 'opencode', name: 'Local Only' },
        ]);
        expect(merged.map((model) => model.id)).toEqual(['big-pickle']);
        expect(merged[0].name).toBe('Server Big Pickle');

        const fallback = mergeOpenCodeFreeModels(catalog, []);
        expect(fallback.map((model) => model.id)).toEqual(['big-pickle']);
    });

    test('does not append unpriced local-only models to the free catalog', () => {
        const catalog = parseModelsDevCatalog(catalogPayload);
        const merged = mergeModelCatalog(catalog, [
            { id: 'big-pickle', providerID: 'opencode', name: 'Local Big Pickle' },
            { id: 'local-only', providerID: 'opencode' },
        ]);
        expect(merged.map((model) => model.id)).toEqual(['big-pickle', 'openai/free-model']);
        expect(merged[0].name).toBe('Local Big Pickle');

        const withLocal = mergeModelCatalog(catalog, [{ id: 'local-only', providerID: 'opencode' }], {
            appendLocal: true,
        });
        expect(withLocal.map((model) => model.id)).toEqual(['big-pickle', 'openai/free-model', 'local-only']);
    });
});
