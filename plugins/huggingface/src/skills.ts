import { PluginContext } from '@ton-ai/core';
import { HuggingFaceComponents } from './components';
import {
    HuggingFaceCompletionParams,
    HuggingFaceConfig,
    HuggingFaceMessage,
    HuggingFaceModel,
    HuggingFaceRequest,
    HuggingFaceResponse,
    HuggingFaceStreamChunk,
} from './types';

export const HUGGINGFACE_DEFAULT_MODEL = 'onnx-community/Qwen2.5-0.5B-Instruct';
const DEFAULT_MAX_TOKENS = 512;
const DEFAULT_TEMPERATURE = 0.2;
const DEFAULT_TOP_P = 0.95;
const DEFAULT_TIMEOUT_MS = 120_000;

export class HuggingFaceApiError extends Error {
    readonly status: number;

    constructor(message: string, status = 0) {
        super(message);
        this.name = 'HuggingFaceApiError';
        this.status = status;
    }
}

type TextGenerationPipeline = (input: any, options?: Record<string, unknown>) => Promise<any>;

function normalizeContent(content: unknown): string {
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) {
        return content.map((part) => {
            if (typeof part === 'string') return part;
            if (part && typeof part === 'object' && typeof (part as { text?: unknown }).text === 'string') {
                return (part as { text: string }).text;
            }
            return '';
        }).join('');
    }
    if (content === null || content === undefined) return '';
    return String(content);
}

function messagesToPrompt(messages: HuggingFaceMessage[]): string {
    return messages.map((message) => {
        const role = message.role.toUpperCase();
        const name = message.name ? ` (${message.name})` : '';
        return `${role}${name}:\n${normalizeContent(message.content)}`;
    }).join('\n\n') + '\n\nASSISTANT:\n';
}

function extractGeneratedText(output: any): string {
    if (typeof output === 'string') return output;
    if (Array.isArray(output)) {
        const first = output[0];
        if (typeof first === 'string') return first;
        if (first && typeof first === 'object') {
            if (typeof first.generated_text === 'string') return first.generated_text;
            if (Array.isArray(first.generated_text)) {
                const last = first.generated_text[first.generated_text.length - 1];
                if (last && typeof last === 'object' && typeof last.content === 'string') return last.content;
                return normalizeContent(last?.content);
            }
            if (typeof first.output_text === 'string') return first.output_text;
        }
    }
    if (output && typeof output === 'object') {
        if (typeof output.generated_text === 'string') return output.generated_text;
        if (typeof output.output_text === 'string') return output.output_text;
    }
    return '';
}

function extractAssistantReply(messages: HuggingFaceMessage[], generated: string): string {
    let reply = generated;
    if (Array.isArray((generated as unknown))) return normalizeContent(generated);

    const prompt = messagesToPrompt(messages);
    if (reply.startsWith(prompt)) {
        reply = reply.slice(prompt.length);
    } else {
        const markers = ['<|im_start|>assistant\n', 'assistant\n', 'ASSISTANT:\n'];
        for (const marker of markers) {
            const idx = reply.lastIndexOf(marker);
            if (idx >= 0) {
                reply = reply.slice(idx + marker.length);
                break;
            }
        }
    }
    reply = reply.replace(/<\|im_end\|>\s*$/g, '').replace(/<\|endoftext\|>\s*$/g, '').trim();
    return reply;
}

export class HuggingFaceSkills {
    private readonly context: PluginContext;
    private readonly components: HuggingFaceComponents;
    private config: HuggingFaceConfig;
    private pipelinePromise: Promise<TextGenerationPipeline> | null = null;
    private pipelineModel: string | null = null;

    constructor(context: PluginContext, components: HuggingFaceComponents, config: HuggingFaceConfig) {
        this.context = context;
        this.components = components;
        this.config = {
            model: HUGGINGFACE_DEFAULT_MODEL,
            device: 'auto',
            dtype: 'q4',
            maxTokens: DEFAULT_MAX_TOKENS,
            temperature: DEFAULT_TEMPERATURE,
            topP: DEFAULT_TOP_P,
            timeoutMs: DEFAULT_TIMEOUT_MS,
            ...config,
        };
    }

    isReady(): boolean {
        return !!this.getDefaultModel();
    }

    updateConfig(config: Partial<HuggingFaceConfig>): void {
        const modelChanged = config.model !== undefined && config.model !== this.config.model;
        const deviceChanged = config.device !== undefined && config.device !== this.config.device;
        const dtypeChanged = config.dtype !== undefined && config.dtype !== this.config.dtype;
        this.config = { ...this.config, ...config };
        if (modelChanged || deviceChanged || dtypeChanged) {
            this.pipelinePromise = null;
            this.pipelineModel = null;
        }
    }

    getDefaultModel(): string {
        return this.config.model || HUGGINGFACE_DEFAULT_MODEL;
    }

    private async loadTransformers(): Promise<any> {
        try {
            return await import('@huggingface/transformers');
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            throw new HuggingFaceApiError(
                `@huggingface/transformers is not available: ${message}. Install dependencies in plugins/huggingface.`,
            );
        }
    }

    private async getPipeline(model: string): Promise<TextGenerationPipeline> {
        if (this.pipelinePromise && this.pipelineModel === model) return this.pipelinePromise;
        this.pipelineModel = model;
        this.pipelinePromise = (async () => {
            const transformers = await this.loadTransformers();
            const { pipeline, env } = transformers;
            if (this.config.cacheDir) env.cacheDir = this.config.cacheDir;
            if (typeof this.config.localFilesOnly === 'boolean') env.allowLocalModels = true;
            if (typeof this.config.localFilesOnly === 'boolean') env.allowRemoteModels = !this.config.localFilesOnly;

            const options: Record<string, unknown> = {};
            if (this.config.dtype) options.dtype = this.config.dtype;
            if (this.config.device && this.config.device !== 'auto') options.device = this.config.device;

            this.context.logger.info(`Loading Hugging Face model ${model}`, options);
            const generator = await pipeline('text-generation', model, options);
            this.context.logger.info(`Hugging Face model loaded: ${model}`);
            return generator as TextGenerationPipeline;
        })().catch((error) => {
            this.pipelinePromise = null;
            this.pipelineModel = null;
            throw error;
        });
        return this.pipelinePromise;
    }

    buildRequest(params: HuggingFaceCompletionParams): HuggingFaceRequest {
        return {
            model: params.model || this.getDefaultModel(),
            messages: params.messages,
            max_tokens: params.maxTokens ?? this.config.maxTokens ?? DEFAULT_MAX_TOKENS,
            temperature: params.temperature ?? this.config.temperature ?? DEFAULT_TEMPERATURE,
            top_p: params.topP ?? this.config.topP ?? DEFAULT_TOP_P,
            stream: params.stream,
            tools: params.tools,
            tool_choice: params.toolChoice,
        };
    }

    private withTimeout<T>(promise: Promise<T>, ms: number, signal?: AbortSignal): Promise<T> {
        return new Promise<T>((resolve, reject) => {
            const finish = () => {
                clearTimeout(timer);
                signal?.removeEventListener('abort', onAbort);
            };
            const timer = setTimeout(() => {
                finish();
                reject(new HuggingFaceApiError(`Hugging Face timeout after ${ms}ms`));
            }, ms);
            const onAbort = () => {
                finish();
                reject(new HuggingFaceApiError('aborted'));
            };
            if (signal) {
                if (signal.aborted) return onAbort();
                signal.addEventListener('abort', onAbort, { once: true });
            }
            promise.then((value) => {
                clearTimeout(timer);
                signal?.removeEventListener('abort', onAbort);
                resolve(value);
            }, (error) => {
                clearTimeout(timer);
                signal?.removeEventListener('abort', onAbort);
                reject(error);
            });
        });
    }

    async chatCompletion(params: HuggingFaceCompletionParams): Promise<HuggingFaceResponse> {
        const start = Date.now();
        return this.components.requestQueue.add(async () => {
            const request = this.buildRequest(params);
            try {
                const generator = await this.getPipeline(request.model);
                const promptMessages = request.messages.map((m) => ({ role: m.role, content: normalizeContent(m.content) }));
                const generationOptions: Record<string, unknown> = {
                    max_new_tokens: request.max_tokens ?? DEFAULT_MAX_TOKENS,
                    temperature: request.temperature ?? DEFAULT_TEMPERATURE,
                    top_p: request.top_p ?? DEFAULT_TOP_P,
                    do_sample: (request.temperature ?? DEFAULT_TEMPERATURE) > 0,
                    return_full_text: false,
                };

                let output: any;
                try {
                    output = await this.withTimeout(
                        Promise.resolve(generator(promptMessages, generationOptions)),
                        this.config.timeoutMs ?? DEFAULT_TIMEOUT_MS,
                        params.signal,
                    );
                } catch (error) {
                    if (params.signal?.aborted || error instanceof HuggingFaceApiError) throw error;
                    output = await this.withTimeout(
                        Promise.resolve(generator(messagesToPrompt(request.messages), generationOptions)),
                        this.config.timeoutMs ?? DEFAULT_TIMEOUT_MS,
                        params.signal,
                    );
                }

                const generated = extractGeneratedText(output);
                const text = extractAssistantReply(request.messages, generated);
                const elapsed = Date.now() - start;
                this.components.metrics.recordRequest(elapsed);
                return {
                    id: `hf-${Date.now()}`,
                    object: 'chat.completion',
                    created: Math.floor(Date.now() / 1000),
                    model: request.model,
                    choices: [{
                        index: 0,
                        finish_reason: 'stop',
                        message: { role: 'assistant', content: text },
                    }],
                    usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
                } satisfies HuggingFaceResponse;
            } catch (error) {
                this.context.logger.error('Hugging Face chat completion failed:', error);
                this.components.metrics.recordError(error instanceof Error ? error.message : String(error));
                throw error;
            }
        });
    }

    async *streamCompletion(params: HuggingFaceCompletionParams): AsyncGenerator<HuggingFaceStreamChunk, void, unknown> {
        const response = await this.chatCompletion({ ...params, stream: false });
        const text = response.choices?.[0]?.message?.content || '';
        if (text) {
            yield {
                id: response.id,
                choices: [{ index: 0, delta: { role: 'assistant', content: text }, finish_reason: 'stop' }],
                usage: response.usage,
            };
        }
    }

    async simpleChat(message: string, systemPrompt?: string): Promise<string> {
        const messages: HuggingFaceMessage[] = [];
        if (systemPrompt) messages.push({ role: 'system', content: systemPrompt });
        messages.push({ role: 'user', content: message });
        return this.chatWithHistory(messages);
    }

    async chatWithHistory(messages: HuggingFaceMessage[]): Promise<string> {
        const response = await this.chatCompletion({ messages });
        const content = response?.choices?.[0]?.message?.content;
        if (typeof content === 'string') return content;
        throw new Error('No response from Hugging Face');
    }

    async getModels(): Promise<HuggingFaceModel[]> {
        const model = this.getDefaultModel();
        return [{ id: model, name: model, local: true }];
    }

    getMetrics() {
        return this.components.metrics.getStats();
    }

    resetMetrics(): void {
        this.components.metrics.reset();
    }
}
