import { CloudRuComponents } from '../src/components';
import { CloudRuSkills, CloudRuApiError } from '../src/skills';
import type { CloudRuConfig } from '../src/types';

function context() {
    return {
        logger: { debug: () => undefined, info: () => undefined, warn: () => undefined, error: () => undefined },
        config: {},
        events: { emit: () => undefined, on: () => undefined },
    } as any;
}

function skills(overrides: Partial<CloudRuConfig> = {}) {
    const ctx = context();
    return new CloudRuSkills(ctx, new CloudRuComponents(), {
        apiKey: 'cloud-key',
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

describe('Cloud.ru skills (OpenAI-compatible contract)', () => {
    const originalFetch = global.fetch;
    const seen: Array<{ url: string; init: RequestInit }> = [];

    beforeEach(() => {
        seen.length = 0;
        (global as any).fetch = jest.fn(async (url: string, init: RequestInit) => {
            seen.push({ url, init });
            const target = String(url);
            if (target.endsWith('/models')) {
                return response({ object: 'list', data: [
                    { id: 'GigaChat/GigaChat-4-708B-A41', name: 'GigaChat 4', max_model_len: 32768 },
                    { id: 'openai/gpt-5-chat' },
                ] });
            }
            return response({
                id: 'chatcmpl-1',
                choices: [{
                    index: 0,
                    message: {
                        role: 'assistant',
                        content: '',
                        tool_calls: [{
                            id: 'call_1',
                            type: 'function',
                            function: { name: 'read', arguments: '{"path":"src/a.ts"}' },
                        }],
                    },
                    finish_reason: 'tool_calls',
                }],
                usage: { prompt_tokens: 10, completion_tokens: 3, total_tokens: 13 },
            });
        });
    });

    afterEach(() => {
        (global as any).fetch = originalFetch;
    });

    test('uses Bearer auth and the official foundation-models endpoint', async () => {
        const api = skills();
        const result = await api.chatCompletion({ messages: [{ role: 'user', content: 'hi' }] });
        expect(seen).toHaveLength(1);
        expect(seen[0].url).toBe('https://foundation-models.api.cloud.ru/v1/chat/completions');
        expect((seen[0].init.headers as Record<string, string>).Authorization).toBe('Bearer cloud-key');
        expect(result.choices[0].message.tool_calls?.[0].id).toBe('call_1');
        expect(api.getMetrics().tokenUsage).toEqual({ prompt: 10, completion: 3, total: 13 });
    });

    test('sends the full model id and the recommended generation defaults', async () => {
        const api = skills();
        await api.chatCompletion({ messages: [{ role: 'user', content: 'hi' }] });
        const body = JSON.parse(String(seen[0].init.body));
        expect(body).toMatchObject({
            model: 'GigaChat/GigaChat-4-708B-A41',
            max_tokens: 2500,
            temperature: 0.5,
            top_p: 0.95,
            presence_penalty: 0,
        });
    });

    test('maps tools to the OpenAI tools schema with tool_choice auto', async () => {
        const api = skills();
        await api.chatCompletion({
            messages: [{ role: 'user', content: 'read file' }],
            tools: [{
                type: 'function',
                function: { name: 'read', description: 'Read a file', parameters: { type: 'object', properties: { path: { type: 'string' } } } },
            }],
        });
        const body = JSON.parse(String(seen[0].init.body));
        expect(body.tools).toEqual([{
            type: 'function',
            function: { name: 'read', description: 'Read a file', parameters: { type: 'object', properties: { path: { type: 'string' } } } },
        }]);
        expect(body.tool_choice).toBe('auto');
    });

    test('maps tool results to role=tool with tool_call_id', async () => {
        const api = skills();
        await api.chatCompletion({
            messages: [
                { role: 'assistant', content: '', tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'read', arguments: '{}' } }] },
                { role: 'tool', tool_call_id: 'call_1', content: 'file content' },
            ],
        });
        const body = JSON.parse(String(seen[0].init.body));
        expect(body.messages[1]).toEqual({ role: 'tool', tool_call_id: 'call_1', content: 'file content' });
    });

    test('reads models from the /v1/models data array', async () => {
        const api = skills();
        const models = await api.getModels();
        expect(seen[0].url).toBe('https://foundation-models.api.cloud.ru/v1/models');
        expect(models.map((model) => model.id)).toEqual([
            'GigaChat/GigaChat-4-708B-A41',
            'openai/gpt-5-chat',
        ]);
    });

    test('supports base URL and endpoint overrides', async () => {
        const api = skills({ baseUrl: 'http://localhost:9000/v1/' });
        await api.chatCompletion({ messages: [{ role: 'user', content: 'hi' }] });
        expect(seen[0].url).toBe('http://localhost:9000/v1/chat/completions');
    });

    test('retries retryable statuses and stops on a client error', async () => {
        let attempts = 0;
        (global as any).fetch = jest.fn(async () => {
            attempts += 1;
            return attempts < 3 ? response({ message: 'busy' }, 429) : response({ choices: [] });
        });
        const api = skills();
        const result = await api.chatCompletion({ messages: [{ role: 'user', content: 'hi' }] });
        expect(attempts).toBe(3);
        expect(result.choices).toEqual([]);
    });

    test('surfaces client errors without retrying', async () => {
        let attempts = 0;
        (global as any).fetch = jest.fn(async () => {
            attempts += 1;
            return response({ message: 'bad model' }, 400);
        });
        const api = skills();
        await expect(api.chatCompletion({ messages: [{ role: 'user', content: 'hi' }] }))
            .rejects.toBeInstanceOf(CloudRuApiError);
        expect(attempts).toBe(1);
    });

    test('honors an abort signal', async () => {
        const controller = new AbortController();
        controller.abort();
        const api = skills();
        await expect(api.chatCompletion({ messages: [{ role: 'user', content: 'hi' }], signal: controller.signal }))
            .rejects.toBeInstanceOf(CloudRuApiError);
        expect(seen).toHaveLength(0);
    });

    test('streams SSE chunks and stops at [DONE]', async () => {
        const payload = 'data: {"choices":[{"index":0,"delta":{"role":"assistant","content":"hel"}}]}\n\n'
            + 'data: {"choices":[{"index":0,"delta":{"content":"lo"}}]}\n\n'
            + 'data: [DONE]\n\n';
        (global as any).fetch = jest.fn(async () => ({
            ok: true,
            body: {
                getReader() {
                    let sent = false;
                    return {
                        async read() {
                            if (sent) return { done: true, value: undefined };
                            sent = true;
                            return { done: false, value: new TextEncoder().encode(payload) };
                        },
                        releaseLock() {},
                    };
                },
            },
        }));
        const api = skills();
        const chunks: string[] = [];
        for await (const chunk of api.streamCompletion({ messages: [{ role: 'user', content: 'hi' }] })) {
            chunks.push(String(chunk.choices[0]?.delta.content || ''));
        }
        expect(chunks).toEqual(['hel', 'lo']);
    });

    test('a stalled stream times out instead of hanging the turn', async () => {
        let requestSignal: AbortSignal | undefined;
        (global as any).fetch = jest.fn(async (_url: string, init: RequestInit) => {
            requestSignal = init.signal ?? undefined;
            return {
                ok: true,
                body: {
                    getReader: () => ({
                        read: () => new Promise((_resolve, reject) => {
                            requestSignal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
                        }),
                        releaseLock() {},
                    }),
                },
            };
        });
        const api = skills({ timeoutMs: 20 });
        const consume = async () => {
            for await (const _chunk of api.streamCompletion({ messages: [{ role: 'user', content: 'hi' }] })) {
            }
        };
        await expect(consume()).rejects.toThrow(/stream timeout after 20ms/);
    });

    test('an abort signal stops a stalled stream', async () => {
        const controller = new AbortController();
        let requestSignal: AbortSignal | undefined;
        (global as any).fetch = jest.fn(async (_url: string, init: RequestInit) => {
            requestSignal = init.signal ?? undefined;
            return {
                ok: true,
                body: {
                    getReader: () => ({
                        read: () => new Promise((_resolve, reject) => {
                            requestSignal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
                        }),
                        releaseLock() {},
                    }),
                },
            };
        });
        const api = skills({ timeoutMs: 1000 });
        const stream = api.streamCompletion({ messages: [{ role: 'user', content: 'hi' }], signal: controller.signal });
        const pending = stream.next();
        await new Promise<void>((resolve) => setImmediate(resolve));
        controller.abort();
        await expect(pending).rejects.toThrow(/aborted/);
        await stream.return();
    });
});
