import { GigaChatComponents } from '../src/components';
import { GigaChatSkills, GigaChatApiError } from '../src/skills';
import type { GigaChatConfig } from '../src/types';

function context() {
    return {
        logger: { debug: () => undefined, info: () => undefined, warn: () => undefined, error: () => undefined },
        config: {},
        events: { emit: () => undefined, on: () => undefined },
    } as any;
}

function skills(overrides: Partial<GigaChatConfig> = {}) {
    const ctx = context();
    return new GigaChatSkills(ctx, new GigaChatComponents(ctx), {
        apiKey: 'key-1',
        timeoutMs: 1000,
        ...overrides,
    });
}

function response(body: unknown, status = 200, contentType = 'application/json') {
    return {
        ok: status >= 200 && status < 300,
        status,
        headers: { get: (name: string) => name.toLowerCase() === 'content-type' ? contentType : null },
        text: async () => JSON.stringify(body),
    } as any;
}

describe('GigaChat skills (official API contract)', () => {
    const originalFetch = global.fetch;
    const seen: Array<{ url: string; init: RequestInit }> = [];

    beforeEach(() => {
        seen.length = 0;
        (global as any).fetch = jest.fn(async (url: string, init: RequestInit) => {
            seen.push({ url, init });
            const u = String(url);
            if (u.endsWith('/oauth')) {
                return response({ access_token: 'token-1', expires_at: Date.now() + 1_800_000 });
            }
            if (u.endsWith('/models')) {
                return response({ data: [{ id: 'GigaChat' }, { id: 'GigaChat-2-Pro', name: 'Pro' }] });
            }
            return response({
                choices: [{
                    index: 0,
                    finish_reason: 'function_call',
                    message: {
                        role: 'assistant',
                        content: '',
                        function_call: { name: 'read', arguments: '{"path":"src/a.ts"}' },
                    },
                }],
                usage: { prompt_tokens: 10, completion_tokens: 3, total_tokens: 13 },
            });
        });
    });

    afterEach(() => {
        (global as any).fetch = originalFetch;
    });

    test('OAuth uses Basic, RqUID and expires_at, and caches the token', async () => {
        const api = skills();
        const first = await api.getAccessToken();
        const second = await api.getAccessToken();
        expect(first).toBe('token-1');
        expect(second).toBe('token-1');
        expect(seen).toHaveLength(1);
        expect(seen[0].url).toBe('https://ngw.devices.sberbank.ru:9443/api/v2/oauth');
        const headers = seen[0].init.headers as Record<string, string>;
        expect(headers.Authorization).toBe('Basic key-1');
        expect(headers.RqUID).toMatch(/^[0-9a-f-]{36}$/i);
        expect(seen[0].init.body).toBe('scope=GIGACHAT_API_PERS');
        expect(api.isReady()).toBe(true);
    });

    test('chatCompletion sends GigaChat V1 functions and parses function_call', async () => {
        const api = skills();
        const result = await api.chatCompletion({
            messages: [{ role: 'user', content: 'read a.ts' }],
            functions: [{ name: 'read', description: 'Read a file', parameters: { type: 'object' } }],
        });
        const chat = seen.find((call) => call.url.includes('/chat/completions'));
        expect(chat).toBeDefined();
        const headers = chat!.init.headers as Record<string, string>;
        expect(headers.Authorization).toBe('Bearer token-1');
        const body = JSON.parse(chat!.init.body as string);
        expect(body.model).toBe('GigaChat');
        expect(body.function_call).toBe('auto');
        expect(body.functions[0].name).toBe('read');
        expect(result.choices[0].message.function_call?.name).toBe('read');
        expect(result.usage?.total_tokens).toBe(13);
    });

    test('uses the recommended generation defaults', async () => {
        const api = skills();
        await api.chatCompletion({ messages: [{ role: 'user', content: 'hi' }] });
        const chat = seen.find((call) => call.url.includes('/chat/completions'));
        const body = JSON.parse(chat!.init.body as string);
        expect(body).toMatchObject({ max_tokens: 2500, temperature: 0.5, top_p: 0.95, presence_penalty: 0 });
    });

    test('function result messages with role=function are passed through', async () => {
        const api = skills();
        await api.chatCompletion({
            messages: [
                { role: 'user', content: 'read a.ts' },
                { role: 'function', name: 'read', content: 'const a = 1;' },
            ],
        });
        const chat = seen.find((call) => call.url.includes('/chat/completions'));
        const body = JSON.parse(chat!.init.body as string);
        expect(body.messages[1]).toEqual({ role: 'function', name: 'read', content: 'const a = 1;' });
    });

    test('models are parsed from the data array', async () => {
        const api = skills();
        const models = await api.getModels();
        expect(models.map((m: { id: string }) => m.id)).toEqual(['GigaChat', 'GigaChat-2-Pro']);
        expect(seen.some((call) => call.url === 'https://api.giga.chat/v1/models')).toBe(true);
    });

    test('a non-retryable auth error fails after one request', async () => {
        (global as any).fetch = jest.fn(async () => response({ error: 'bad key' }, 401));
        const api = skills();
        await expect(api.getAccessToken()).rejects.toBeInstanceOf(GigaChatApiError);
        expect((global.fetch as jest.Mock).mock.calls).toHaveLength(1);
    });
});
