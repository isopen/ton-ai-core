import { extractReasoning } from '@ton-ai/durevengine';
import type { ChatProvider, ProviderChatMessage, ProviderChatOptions, ProviderChatResponse, ProviderModel } from '@ton-ai/durevengine';
import type { GigaChatCompletionParams, GigaChatFunctionSpec, GigaChatMessage, GigaChatPlugin } from '@ton-ai/gigachat';
import { readProviderUsage } from './provider-usage';
import type { ProviderUsage } from './provider-usage';
import { parseToolArguments as parseArguments } from './provider-args';

interface GigaChatStreamDelta {
    content?: unknown;
    function_call?: { name?: unknown; arguments?: unknown } | null;
    tool_calls?: Array<{ id?: unknown; index?: unknown; function?: { name?: unknown; arguments?: unknown } }>;
}

interface GigaChatStreamPayload {
    choices?: Array<{ index?: number; delta?: GigaChatStreamDelta; message?: GigaChatStreamDelta }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number };
    functions_state_id?: string;
}


function toGigaChatMessage(message: ProviderChatMessage): GigaChatMessage {
    if (message.role === 'function' || message.role === 'tool') {
        return {
            role: 'function',
            name: message.name || message.tool_call_id || 'tool',
            content: message.content,
        };
    }
    const result: GigaChatMessage = { role: message.role, content: message.content };
    if (message.name) result.name = message.name;
    const call = message.role === 'assistant' ? message.tool_calls?.[0] : undefined;
    if (call) {
        result.function_call = {
            name: call.name,
            arguments: JSON.stringify(call.args || {}),
        };
    }
    return result;
}

function shortModel(model: string): string | undefined {
    const trimmed = model.trim();
    if (!trimmed) return undefined;
    return trimmed.startsWith('gigachat/') ? trimmed.slice('gigachat/'.length) : trimmed;
}

function resolveDefaultModel(plugin: GigaChatPlugin, fallbackModel?: string): string | undefined {
    if (fallbackModel) return fallbackModel;
    const getter = (plugin as { getDefaultModel?: () => string }).getDefaultModel;
    return typeof getter === 'function' ? getter.call(plugin) : undefined;
}

export function createGigaChatProvider(plugin: GigaChatPlugin, fallbackModel?: string): ChatProvider {
    return {
        name: 'gigachat',
        get defaultModel() {
            return resolveDefaultModel(plugin, fallbackModel);
        },

        async chat(messages: ProviderChatMessage[], options: ProviderChatOptions): Promise<ProviderChatResponse> {
            const functions: GigaChatFunctionSpec[] | undefined = options.tools?.length
                ? options.tools.map((tool) => ({
                    name: tool.name,
                    description: tool.description,
                    parameters: tool.parameters,
                }))
                : undefined;
            const request = {
                messages: messages.map(toGigaChatMessage),
                model: shortModel(options.model || '') || shortModel(resolveDefaultModel(plugin, fallbackModel) || ''),
                functions,
                functionCall: functions?.length ? 'auto' : undefined,
                signal: options.signal,
            } as const;

            if (options.onDelta && typeof plugin.streamCompletion === 'function') {
                let text = '';
                let reasoning = '';
                const calls: Array<{ id: string; name: string; args: Record<string, string>; slot?: string; __rawArgs?: string }> = [];
                let usage: ProviderUsage = { in: 0, out: 0 };
                let functionsStateId: string | undefined;
                for await (const rawChunk of await plugin.streamCompletion(request as GigaChatCompletionParams)) {
                    const chunk = rawChunk as unknown as GigaChatStreamPayload;
                    const choice = chunk.choices?.[0];
                    const delta = choice?.delta || choice?.message;
                    if (chunk.usage) usage = readProviderUsage(chunk.usage, usage);
                    if (typeof chunk?.functions_state_id === 'string') functionsStateId = chunk.functions_state_id;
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
                    const fn = delta.function_call;
                    if (fn) {
                        const slot = `fn:${choice?.index ?? 0}`;
                        let call = calls.find((c) => c.slot === slot);
                        if (!call) {
                            call = { id: `giga-${choice?.index ?? 0}`, name: '', args: {}, slot };
                            calls.push(call);
                        }
                        if (typeof fn.name === 'string' && fn.name) {
                            call.name = fn.name;
                            call.id = `giga-${choice?.index ?? 0}-${fn.name}`;
                        }
                        if (typeof fn.arguments === 'string') {
                            call.__rawArgs = (call.__rawArgs || '') + fn.arguments;
                            const parsed = parseArguments(call.__rawArgs);
                            if (Object.keys(parsed).length > 0) call.args = parsed;
                        } else if (fn.arguments && typeof fn.arguments === 'object') {
                            call.args = parseArguments(fn.arguments);
                        }
                    }
                    const toolCalls = Array.isArray(delta.tool_calls) ? delta.tool_calls : [];
                    for (const [index, call] of toolCalls.entries()) {
                        const key = String(call?.index ?? index);
                        const id = String(call?.id || `giga-tool-${key}`);
                        let target = calls.find((c) => c.slot === `tc:${key}`);
                        if (!target) {
                            target = { id, name: '', args: {}, slot: `tc:${key}` };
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
                    ...(functionsStateId ? { functionsStateId } : {}),
                };
            }

            const response = await plugin.chatCompletion(request as GigaChatCompletionParams);
            const message = response?.choices?.[0]?.message;
            const calls = [];
            if (message?.function_call?.name) {
                calls.push({
                    id: `giga-${response?.choices?.[0]?.index ?? 0}-${message.function_call.name}`,
                    name: message.function_call.name,
                    args: parseArguments(message.function_call.arguments),
                });
            }
            for (const [index, call] of (message?.tool_calls || []).entries()) {
                const name = call.function?.name;
                if (!name) continue;
                calls.push({
                    id: String(call.id || `giga-tool-${index}`),
                    name,
                    args: parseArguments(call.function?.arguments),
                });
            }
            return {
                text: typeof message?.content === 'string' ? message.content : '',
                reasoning: extractReasoning(response),
                calls,
                usage: readProviderUsage(response?.usage),
                functionsStateId: response?.functions_state_id,
            };
        },

        async models(_options = {}): Promise<ProviderModel[]> {
            const raw = await plugin.getModels();
            if (!Array.isArray(raw)) return [];
            const result: ProviderModel[] = [];
            for (const item of raw) {
                const id = typeof item?.id === 'string' ? item.id : typeof item?.name === 'string' ? item.name : '';
                if (!id) continue;
                result.push({ id, name: typeof item?.name === 'string' ? item.name : id, providerID: 'gigachat' });
            }
            return result;
        },
    };
}
