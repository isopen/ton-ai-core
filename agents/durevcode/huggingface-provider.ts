import { extractReasoning } from '@ton-ai/durevengine';
import type { ChatProvider, ProviderChatMessage, ProviderChatOptions, ProviderChatResponse, ProviderModel } from '@ton-ai/durevengine';
import type { HuggingFaceCompletionParams, HuggingFaceMessage, HuggingFacePlugin, HuggingFaceTool, HuggingFaceToolCall } from '@ton-ai/huggingface';
import { readProviderUsage } from './provider-usage';
import type { ProviderUsage } from './provider-usage';
import { parseToolArguments as parseArguments } from './provider-args';


function toHfMessage(message: ProviderChatMessage): HuggingFaceMessage {
    if (message.role === 'tool' || message.role === 'function') {
        const result: HuggingFaceMessage = {
            role: 'tool',
            tool_call_id: message.tool_call_id || message.name || 'tool',
            content: message.content,
        };
        if (message.name) result.name = message.name;
        return result;
    }
    const result: HuggingFaceMessage = { role: message.role, content: message.content };
    if (message.name) result.name = message.name;
    if (message.role === 'assistant' && message.tool_calls?.length) {
        result.tool_calls = message.tool_calls.map((call, index) => ({
            id: call.id || `hf-tool-${index}`,
            type: 'function',
            function: {
                name: call.name,
                arguments: JSON.stringify(call.args || {}),
            },
        }));
    }
    return result;
}

function resolveDefaultModel(plugin: HuggingFacePlugin, fallbackModel?: string): string | undefined {
    if (fallbackModel) return fallbackModel;
    const getter = (plugin as { getDefaultModel?: () => string }).getDefaultModel;
    return typeof getter === 'function' ? getter.call(plugin) : undefined;
}

export function createHuggingFaceProvider(plugin: HuggingFacePlugin, fallbackModel?: string): ChatProvider {
    return {
        name: 'huggingface',
        nativeTools: false,
        get defaultModel() {
            return resolveDefaultModel(plugin, fallbackModel);
        },

        async chat(messages: ProviderChatMessage[], options: ProviderChatOptions): Promise<ProviderChatResponse> {
            const tools: HuggingFaceTool[] | undefined = options.tools?.length
                ? options.tools.map((tool) => ({
                    type: 'function' as const,
                    function: {
                        name: tool.name,
                        description: tool.description,
                        parameters: tool.parameters,
                    },
                }))
                : undefined;
            const request = {
                messages: messages.map(toHfMessage),
                model: options.model || resolveDefaultModel(plugin, fallbackModel),
                tools,
                toolChoice: tools?.length ? 'auto' : undefined,
                signal: options.signal,
            } as const;

            if (options.onDelta) {
                let text = '';
                let reasoning = '';
                const calls: Array<{ id: string; name: string; args: Record<string, string>; slot?: string; __rawArgs?: string }> = [];
                let usage: ProviderUsage = { in: 0, out: 0 };

                for await (const chunk of await plugin.streamCompletion(request as HuggingFaceCompletionParams)) {
                    const choice = chunk?.choices?.[0];
                    const delta = choice?.delta;
                    if (chunk?.usage) usage = readProviderUsage(chunk.usage, usage);
                    if (!delta) continue;
                    let deltaText = '';
                    let deltaReasoning = '';
                    if (typeof delta.content === 'string' && delta.content) {
                        text += delta.content;
                        deltaText = delta.content;
                    }
                    const chunkReasoning = extractReasoning(chunk);
                    if (chunkReasoning) {
                        const cumulative = chunkReasoning.startsWith(reasoning);
                        deltaReasoning = cumulative ? chunkReasoning.slice(reasoning.length) : chunkReasoning;
                        reasoning = cumulative ? chunkReasoning : `${reasoning}${chunkReasoning}`;
                    }
                    const toolCalls: Array<HuggingFaceToolCall & { index?: number }> = Array.isArray(delta.tool_calls) ? delta.tool_calls : [];
                    for (const [index, call] of toolCalls.entries()) {
                        const key = String(call?.index ?? index);
                        const id = String(call?.id || `hf-tool-${key}`);
                        let target = calls.find((c) => c.slot === key);
                        if (!target) {
                            target = { id, name: '', args: {}, slot: key };
                            calls.push(target);
                        }
                        if (call?.id) target.id = String(call.id);
                        const name = call?.function?.name;
                        if (typeof name === 'string' && name) target.name = name;
                        const rawArgs = call?.function?.arguments;
                        if (typeof rawArgs === 'string') {
                            target.__rawArgs = (target.__rawArgs || '') + rawArgs;
                            const parsed = parseArguments(target.__rawArgs);
                            if (Object.keys(parsed).length > 0) target.args = parsed;
                        } else if (rawArgs && typeof rawArgs === 'object') {
                            target.args = parseArguments(rawArgs);
                        }
                    }
                    if (deltaText || deltaReasoning) await options.onDelta({ ...(deltaText ? { text: deltaText } : {}), ...(deltaReasoning ? { reasoning: deltaReasoning } : {}) });
                }

                for (const call of calls) {
                    if (call.__rawArgs) {
                        const parsed = parseArguments(call.__rawArgs);
                        if (Object.keys(parsed).length > 0) call.args = parsed;
                    }
                    delete call.__rawArgs;
                }
                return {
                    text,
                    reasoning,
                    calls: calls
                        .filter((c) => c.name)
                        .map((c) => ({ id: c.id, name: c.name, args: c.args })),
                    usage,
                };
            }

            const response = await plugin.chatCompletion(request as HuggingFaceCompletionParams);
            const message = response?.choices?.[0]?.message;
            const calls = [];
            for (const [index, call] of (message?.tool_calls || []).entries()) {
                const name = call?.function?.name;
                if (!name) continue;
                calls.push({
                    id: String(call.id || `hf-tool-${index}`),
                    name,
                    args: parseArguments(call.function?.arguments),
                });
            }
            return {
                text: typeof message?.content === 'string' ? message.content : '',
                reasoning: extractReasoning(response),
                calls,
                usage: readProviderUsage(response?.usage),
            };
        },

        async models(_options = {}): Promise<ProviderModel[]> {
            const raw = await plugin.getModels();
            if (!Array.isArray(raw)) return [];
            return raw.map((item) => ({ id: item.id, name: item.name || item.id, providerID: 'huggingface' }));
        },
    };
}
