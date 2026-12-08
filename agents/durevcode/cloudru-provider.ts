import { extractReasoning } from '@ton-ai/durevengine';
import type { ChatProvider, ProviderChatMessage, ProviderChatOptions, ProviderChatResponse, ProviderModel } from '@ton-ai/durevengine';
import { readProviderUsage } from './provider-usage';
import type { ProviderUsage } from './provider-usage';
import type { CloudRuCompletionParams, CloudRuMessage, CloudRuPlugin, CloudRuTool, CloudRuToolCall } from '@ton-ai/cloudru';
import { parseToolArguments as parseArguments } from './provider-args';


function toCloudRuMessage(message: ProviderChatMessage): CloudRuMessage {
    if (message.role === 'tool' || message.role === 'function') {
        const result: CloudRuMessage = {
            role: 'tool',
            tool_call_id: message.tool_call_id || message.name || 'tool',
            content: message.content,
        };
        if (message.name) result.name = message.name;
        return result;
    }
    const result: CloudRuMessage = { role: message.role, content: message.content };
    if (message.name) result.name = message.name;
    if (message.role === 'assistant' && message.tool_calls?.length) {
        result.tool_calls = message.tool_calls.map((call, index) => ({
            id: call.id || `cloudru-tool-${index}`,
            type: 'function',
            function: {
                name: call.name,
                arguments: JSON.stringify(call.args || {}),
            },
        }));
    }
    return result;
}

function resolveDefaultModel(plugin: CloudRuPlugin, fallbackModel?: string): string | undefined {
    if (fallbackModel) return fallbackModel;
    const getter = (plugin as { getDefaultModel?: () => string }).getDefaultModel;
    return typeof getter === 'function' ? getter.call(plugin) : undefined;
}

export function createCloudRuProvider(plugin: CloudRuPlugin, fallbackModel?: string): ChatProvider {
    return {
        name: 'cloudru',
        get defaultModel() {
            return resolveDefaultModel(plugin, fallbackModel);
        },

        async chat(messages: ProviderChatMessage[], options: ProviderChatOptions): Promise<ProviderChatResponse> {
            const tools: CloudRuTool[] | undefined = options.tools?.length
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
                messages: messages.map(toCloudRuMessage),
                model: options.model || resolveDefaultModel(plugin, fallbackModel),
                tools,
                toolChoice: tools?.length ? 'auto' : undefined,
                signal: options.signal,
                user: options.userId,
            } as const;

            if (options.onDelta) {
                let text = '';
                let reasoning = '';
                const calls: Array<{ id: string; name: string; args: Record<string, string>; __rawArgs?: string }> = [];
                const callIndexByKey = new Map<string, number>();
                let usage: ProviderUsage = { in: 0, out: 0 };

                const ensureCall = (key: string, fallbackId: string): number => {
                    const existing = callIndexByKey.get(key);
                    if (existing !== undefined) return existing;
                    const idx = calls.length;
                    callIndexByKey.set(key, idx);
                    calls.push({ id: fallbackId, name: '', args: {} });
                    return idx;
                };

                for await (const chunk of await plugin.streamCompletion(request as CloudRuCompletionParams)) {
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

                    const toolCalls: Array<CloudRuToolCall & { index?: number }> = Array.isArray(delta.tool_calls) ? delta.tool_calls : [];
                    for (const [index, call] of toolCalls.entries()) {
                        const key = String(call?.index ?? call?.id ?? index);
                        const idx = ensureCall(key, String(call?.id || `cloudru-tool-${index}`));
                        if (call?.id) calls[idx].id = String(call.id);
                        const name = call?.function?.name;
                        if (typeof name === 'string' && name) calls[idx].name = name;
                        const rawArgs = call?.function?.arguments;
                        if (typeof rawArgs === 'string' && rawArgs) {
                            calls[idx].__rawArgs = (calls[idx].__rawArgs || '') + rawArgs;
                            const parsed = parseArguments(calls[idx].__rawArgs);
                            if (Object.keys(parsed).length > 0) calls[idx].args = parsed;
                        } else if (rawArgs && typeof rawArgs === 'object') {
                            calls[idx].args = parseArguments(rawArgs);
                        }
                    }

                    const fn = delta.function_call;
                    if (fn?.name) {
                        const idx = ensureCall('function_call', `cloudru-fn-${choice?.index ?? 0}`);
                        calls[idx].name = String(fn.name);
                        if (typeof fn.arguments === 'string') {
                            calls[idx].__rawArgs = (calls[idx].__rawArgs || '') + fn.arguments;
                            const parsed = parseArguments(calls[idx].__rawArgs);
                            if (Object.keys(parsed).length > 0) calls[idx].args = parsed;
                        } else if (fn.arguments && typeof fn.arguments === 'object') {
                            calls[idx].args = parseArguments(fn.arguments);
                        }
                    }

                    if (deltaText || deltaReasoning) {
                        await options.onDelta({
                            ...(deltaText ? { text: deltaText } : {}),
                            ...(deltaReasoning ? { reasoning: deltaReasoning } : {}),
                        });
                    }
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
                    calls: calls.filter((c) => c.name),
                    usage,
                };
            }

            const response = await plugin.chatCompletion(request as CloudRuCompletionParams);
            const message = response?.choices?.[0]?.message;
            const calls = [];
            for (const [index, call] of (message?.tool_calls || []).entries()) {
                const name = call?.function?.name;
                if (!name) continue;
                calls.push({
                    id: String(call.id || `cloudru-tool-${index}`),
                    name,
                    args: parseArguments(call.function?.arguments),
                });
            }
            if (calls.length === 0 && message?.function_call?.name) {
                calls.push({
                    id: `cloudru-${response?.choices?.[0]?.index ?? 0}`,
                    name: message.function_call.name,
                    args: parseArguments(message.function_call.arguments),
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
            return raw.map((item) => ({
                id: item.id,
                name: item.name || item.id,
                providerID: 'cloudru',
                ...(typeof item.max_model_len === 'number' && item.max_model_len > 0
                    ? { limit: { context: item.max_model_len } }
                    : {}),
            }));
        },
    };
}
