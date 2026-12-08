import { strict as assert } from 'assert';
import { OpencodeSkills } from '../src/skills';
import type { OpencodeConfig } from '../src/types';

function stubContext() {
    return {
        events: { on: () => undefined, once: () => undefined, off: () => undefined, emit: () => false, removeAllListeners: () => undefined },
        logger: { info: () => undefined, error: () => undefined, warn: () => undefined, debug: () => undefined },
        config: {},
    };
}

function config(): OpencodeConfig {
    return {
        baseUrl: 'http://127.0.0.1:1',
        timeoutMs: 500,
        maxRetries: 0,
        dbPath: '',
        autoServe: false,
        binPath: 'opencode-test-bin',
    };
}

function jsonBody(payload: unknown): { ok: boolean; status: number; text: () => Promise<string> } {
    return { ok: true, status: 200, text: async () => JSON.stringify(payload) };
}

describe('opencode provider catalog', () => {
    const realFetch = globalThis.fetch;

    afterEach(() => {
        globalThis.fetch = realFetch;
    });

    test('listProviders merges active providers with connectable integrations', async () => {
        const seen: string[] = [];
        globalThis.fetch = (async (url: unknown) => {
            const path = new URL(String(url)).pathname;
            seen.push(path);
            if (path === '/api/provider') {
                return jsonBody({ data: [{ id: 'opencode', name: 'OpenCode', activation: 'enabled' }] });
            }
            if (path === '/api/integration') {
                return jsonBody({
                    data: [
                        { id: 'opencode', name: 'OpenCode' },
                        { id: 'anthropic', name: 'Anthropic' },
                        { id: 'openai', name: 'OpenAI' },
                    ],
                });
            }
            throw new Error(`unexpected request ${path}`);
        }) as typeof fetch;

        const skills = new OpencodeSkills(stubContext(), config());
        const providers = await skills.listProviders();
        skills.close();

        assert.deepEqual(seen, ['/api/provider', '/api/integration']);
        assert.deepEqual(providers.map((provider) => provider.id), ['opencode', 'anthropic', 'openai']);
        assert.equal(providers[0].activation, 'enabled', 'the active provider keeps its API status');
        assert.equal(providers[1].activation, 'available', 'connectable integrations are marked as available');
        assert.equal(providers[1].name, 'Anthropic');
    });

    test('listProviders keeps the active-only list when integrations are unavailable', async () => {
        globalThis.fetch = (async (url: unknown) => {
            const path = new URL(String(url)).pathname;
            if (path === '/api/provider') {
                return jsonBody({ data: [{ id: 'opencode', name: 'OpenCode', activation: 'enabled' }] });
            }
            if (path === '/api/integration') {
                return { ok: false, status: 404, text: async () => 'not found' };
            }
            throw new Error(`unexpected request ${path}`);
        }) as typeof fetch;

        const skills = new OpencodeSkills(stubContext(), config());
        const providers = await skills.listProviders();
        skills.close();

        assert.deepEqual(providers.map((provider) => provider.id), ['opencode']);
    });
});
