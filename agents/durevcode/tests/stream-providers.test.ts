import { describe, expect, test } from '@jest/globals';
import { createCloudRuProvider } from '../cloudru-provider';
import { createHuggingFaceProvider } from '../huggingface-provider';
import { createGigaChatProvider } from '../gigachat-provider';
import { readProviderUsage } from '../provider-usage';
import { parseToolArguments } from '../provider-args';

function stream(chunks: unknown[]) {
    return async function* (): AsyncGenerator<unknown> {
        for (const chunk of chunks) yield chunk;
    };
}

describe('streamed tool call accumulation', () => {
    test('huggingface keys chunks by index when the id is missing', async () => {
        const plugin = {
            streamCompletion: stream([
                { choices: [{ delta: { tool_calls: [{ index: 0, function: { name: 'read', arguments: '{"pa' } }] } }] },
                { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: 'th":"a.ts"}' } }] } }] },
            ]),
        };
        const provider = createHuggingFaceProvider(plugin as never, 'test-model');
        const response = await provider.chat([{ role: 'user', content: 'read a.ts' }], {
            onDelta: async () => {},
        });
        expect(response.calls).toEqual([{ id: 'hf-tool-0', name: 'read', args: { path: 'a.ts' } }]);
    });

    test('gigachat keeps one function call when only the first chunk names it', async () => {
        const plugin = {
            streamCompletion: stream([
                { choices: [{ index: 0, delta: { function_call: { name: 'read', arguments: '{"pa' } } }] },
                { choices: [{ index: 0, delta: { function_call: { arguments: 'th":"a.ts"}' } } }] },
            ]),
        };
        const provider = createGigaChatProvider(plugin as never, 'test-model');
        const response = await provider.chat([{ role: 'user', content: 'read a.ts' }], {
            onDelta: async () => {},
        });
        expect(response.calls).toEqual([{ id: 'giga-0-read', name: 'read', args: { path: 'a.ts' } }]);
    });

    test('gigachat keys tool_calls chunks by index when the id is missing', async () => {
        const plugin = {
            streamCompletion: stream([
                { choices: [{ delta: { tool_calls: [{ index: 1, function: { name: 'write', arguments: '{"pa' } }] } }] },
                { choices: [{ delta: { tool_calls: [{ index: 1, function: { arguments: 'th":"b.ts"}' } }] } }] },
            ]),
        };
        const provider = createGigaChatProvider(plugin as never, 'test-model');
        const response = await provider.chat([{ role: 'user', content: 'write b.ts' }], {
            onDelta: async () => {},
        });
        expect(response.calls).toEqual([{ id: 'giga-tool-1', name: 'write', args: { path: 'b.ts' } }]);
    });
});

describe('gigachat request history', () => {
    test('sends the assistant function_call that produced a tool result', async () => {
        let captured: { messages: unknown[] } | null = null;
        const plugin = {
            chatCompletion: async (request: { messages: unknown[] }) => {
                captured = request;
                return { choices: [{ message: { content: 'ok' } }] };
            },
        };
        const provider = createGigaChatProvider(plugin as never, 'test-model');
        await provider.chat([
            { role: 'user', content: 'read a' },
            { role: 'assistant', content: '', tool_calls: [{ id: 'c1', name: 'read', args: { path: 'a.ts' } }] },
            { role: 'function', name: 'read', tool_call_id: 'c1', content: 'file' },
        ], {});

        expect(captured).not.toBeNull();
        expect(captured!.messages[1]).toEqual({
            role: 'assistant',
            content: '',
            function_call: { name: 'read', arguments: '{"path":"a.ts"}' },
        });
    });
});

describe('streamed reasoning deltas', () => {    test('gigachat accumulates delta reasoning instead of replacing it', async () => {        const plugin = {
            streamCompletion: stream([
                { choices: [{ delta: { reasoning_content: 'first ' } }] },
                { choices: [{ delta: { reasoning_content: 'second' } }] },
                { choices: [{ delta: { content: 'answer' } }] },
            ]),
        };
        const provider = createGigaChatProvider(plugin as never, 'test-model');
        const deltas: string[] = [];
        const response = await provider.chat([{ role: 'user', content: 'hi' }], {
            onDelta: async (delta: { reasoning?: string }) => {
                if (delta.reasoning) deltas.push(delta.reasoning);
            },
        });
        expect(response.reasoning).toBe('first second');
        expect(deltas).toEqual(['first ', 'second']);
    });

    test('huggingface accepts cumulative reasoning snapshots', async () => {
        const plugin = {
            streamCompletion: stream([
                { choices: [{ delta: { reasoning_content: 'step' } }] },
                { choices: [{ delta: { reasoning_content: 'step two' } }] },
                { choices: [{ delta: { content: 'done' } }] },
            ]),
        };
        const provider = createHuggingFaceProvider(plugin as never, 'test-model');
        const deltas: string[] = [];
        const response = await provider.chat([{ role: 'user', content: 'hi' }], {
            onDelta: async (delta: { reasoning?: string }) => {
                if (delta.reasoning) deltas.push(delta.reasoning);
            },
        });
        expect(response.reasoning).toBe('step two');
        expect(deltas).toEqual(['step', ' two']);
    });
});

describe('provider cache token accounting', () => {
    test('gigachat reports precached prompt tokens as cache reads', async () => {
        const plugin = {
            streamCompletion: stream([
                {
                    choices: [{ delta: { content: 'answer' } }],
                    usage: { prompt_tokens: 100, completion_tokens: 10, precached_prompt_tokens: 60 },
                },
            ]),
        };
        const provider = createGigaChatProvider(plugin as never, 'test-model');
        const response = await provider.chat([{ role: 'user', content: 'hi' }], {
            onDelta: async () => {},
        });
        expect(response.usage).toEqual({ in: 40, out: 10, cacheRead: 60 });
    });

    test('huggingface reads prompt_tokens_details.cached_tokens', async () => {
        const plugin = {
            chatCompletion: async () => ({
                choices: [{ message: { content: 'ok' } }],
                usage: {
                    prompt_tokens: 50,
                    completion_tokens: 5,
                    prompt_tokens_details: { cached_tokens: 30 },
                },
            }),
        };
        const provider = createHuggingFaceProvider(plugin as never, 'test-model');
        const response = await provider.chat([{ role: 'user', content: 'hi' }], {});
        expect(response.usage).toEqual({ in: 20, out: 5, cacheRead: 30 });
    });

    test('reasoning tokens are split out of completion counts', async () => {
        const plugin = {
            streamCompletion: stream([
                {
                    choices: [{ delta: { content: 'answer' } }],
                    usage: {
                        prompt_tokens: 40,
                        completion_tokens: 12,
                        completion_tokens_details: { reasoning_tokens: 7 },
                    },
                },
            ]),
        };
        const provider = createGigaChatProvider(plugin as never, 'test-model');
        const response = await provider.chat([{ role: 'user', content: 'hi' }], {
            onDelta: async () => {},
        });
        expect(response.usage).toEqual({ in: 40, out: 5, reasoning: 7 });
    });

    test('a bare reasoning_tokens field keeps the reported output count', () => {
        expect(readProviderUsage({ prompt_tokens: 40, completion_tokens: 12, reasoning_tokens: 7 }))
            .toEqual({ in: 40, out: 12, reasoning: 7 });
    });

    test('cloudru merges partial cache usage chunks without dropping earlier counts', async () => {
        const plugin = {
            streamCompletion: stream([
                {
                    choices: [{ delta: { content: 'a' } }],
                    usage: {
                        prompt_tokens: 100,
                        completion_tokens: 0,
                        prompt_tokens_details: { cached_tokens: 80 },
                    },
                },
                {
                    choices: [{ delta: { content: 'b' } }],
                    usage: { completion_tokens: 7 },
                },
            ]),
        };
        const provider = createCloudRuProvider(plugin as never, 'test-model');
        const response = await provider.chat([{ role: 'user', content: 'hi' }], {
            onDelta: async () => {},
        });
        expect(response.usage).toEqual({ in: 20, out: 7, cacheRead: 80 });
    });

    test('anthropic style cache fields are recognised and not subtracted twice', () => {
        expect(readProviderUsage({
            input_tokens: 12,
            output_tokens: 3,
            cache_read_input_tokens: 40,
            cache_creation_input_tokens: 8,
        })).toEqual({ in: 12, out: 3, cacheRead: 40, cacheWrite: 8 });
        expect(readProviderUsage({ prompt_tokens: 6, completion_tokens: 1 }))
            .toEqual({ in: 6, out: 1 });
    });

    test('tool arguments are normalised from objects and JSON strings', () => {
        expect(parseToolArguments('{"path":"a.ts","limit":5}')).toEqual({ path: 'a.ts', limit: '5' });
        expect(parseToolArguments({ path: 'a.ts', nested: { deep: true } }))
            .toEqual({ path: 'a.ts', nested: '{"deep":true}' });
        expect(parseToolArguments('not json')).toEqual({});
        expect(parseToolArguments(null)).toEqual({});
    });
});
