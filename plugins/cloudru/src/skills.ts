import { PluginContext } from '@ton-ai/core';
import { CloudRuComponents } from './components';
import {
    CloudRuCompletionParams,
    CloudRuConfig,
    CloudRuMessage,
    CloudRuModel,
    CloudRuRequest,
    CloudRuResponse,
    CloudRuStreamChunk,
} from './types';

const DEFAULT_BASE_URL = 'https://foundation-models.api.cloud.ru/v1';
export const CLOUDRU_DEFAULT_MODEL = 'GigaChat/GigaChat-4-708B-A41';
const DEFAULT_MODEL = CLOUDRU_DEFAULT_MODEL;
const DEFAULT_MAX_TOKENS = 2500;
const DEFAULT_TEMPERATURE = 0.5;
const DEFAULT_TOP_P = 0.95;
const DEFAULT_PRESENCE_PENALTY = 0;
const DEFAULT_TIMEOUT_MS = 60_000;
const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504]);

interface FetchResult {
    status: number;
    data: any;
    text: string;
}

export class CloudRuApiError extends Error {
    readonly status: number;

    constructor(message: string, status = 0) {
        super(message);
        this.name = 'CloudRuApiError';
        this.status = status;
    }
}

function sleepAbort(ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) {
            reject(new CloudRuApiError('aborted'));
            return;
        }
        const onAbort = () => {
            clearTimeout(timer);
            reject(new CloudRuApiError('aborted'));
        };
        const timer = setTimeout(() => {
            signal?.removeEventListener('abort', onAbort);
            resolve();
        }, ms);
        signal?.addEventListener('abort', onAbort, { once: true });
    });
}

export class CloudRuSkills {
    private readonly context: PluginContext;
    private readonly components: CloudRuComponents;
    private config: CloudRuConfig;
    private maxRetries = 3;

    constructor(context: PluginContext, components: CloudRuComponents, config: CloudRuConfig) {
        this.context = context;
        this.components = components;
        this.config = {
            baseUrl: DEFAULT_BASE_URL,
            model: DEFAULT_MODEL,
            maxTokens: DEFAULT_MAX_TOKENS,
            temperature: DEFAULT_TEMPERATURE,
            topP: DEFAULT_TOP_P,
            presencePenalty: DEFAULT_PRESENCE_PENALTY,
            timeoutMs: DEFAULT_TIMEOUT_MS,
            ...config,
        };
    }

    isReady(): boolean {
        return !!this.config.apiKey;
    }

    updateConfig(config: Partial<CloudRuConfig>): void {
        this.config = { ...this.config, ...config };
    }

    getDefaultModel(): string {
        return this.config.model || DEFAULT_MODEL;
    }

    private baseUrl(): string {
        return (this.config.baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, '');
    }

    private chatUrl(): string {
        return this.config.chatUrl || `${this.baseUrl()}/chat/completions`;
    }

    private modelsUrl(): string {
        return this.config.modelsUrl || `${this.baseUrl()}/models`;
    }

    private authHeaders(accept = 'application/json'): Record<string, string> {
        if (!this.config.apiKey) throw new CloudRuApiError('Cloud.ru apiKey is missing');
        return {
            'Content-Type': 'application/json',
            Accept: accept,
            Authorization: `Bearer ${this.config.apiKey}`,
        };
    }

    private async fetchJson(url: string, init: RequestInit, signal?: AbortSignal): Promise<FetchResult> {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), this.config.timeoutMs ?? DEFAULT_TIMEOUT_MS);
        const onAbort = () => controller.abort();
        if (signal) {
            if (signal.aborted) {
                clearTimeout(timer);
                throw new CloudRuApiError('aborted');
            }
            signal.addEventListener('abort', onAbort, { once: true });
        }
        try {
            const response = await fetch(url, { ...init, signal: controller.signal });
            const text = await response.text();
            let data: any = text;
            if ((response.headers.get('content-type') || '').includes('json')) {
                try {
                    data = JSON.parse(text);
                } catch {
                }
            }
            return { status: response.status, data, text };
        } catch (error) {
            if (signal?.aborted || error instanceof CloudRuApiError) throw error;
            const message = error instanceof Error ? error.message : String(error);
            throw new CloudRuApiError(message);
        } finally {
            clearTimeout(timer);
            if (signal) signal.removeEventListener('abort', onAbort);
        }
    }

    private async requestJson(url: string, init: RequestInit, signal?: AbortSignal, label = 'Cloud.ru'): Promise<any> {
        let lastError: unknown = null;
        for (let attempt = 0; attempt <= this.maxRetries; attempt += 1) {
            const result = await this.fetchJson(url, init, signal);
            if (result.status >= 200 && result.status < 300) return result.data;
            const detail = typeof result.data === 'string' ? result.data : JSON.stringify(result.data);
            lastError = new CloudRuApiError(
                `${label} failed: ${result.status}${detail ? ` ${detail.slice(0, 500)}` : ''}`,
                result.status,
            );
            if (!RETRYABLE_STATUS.has(result.status) || attempt === this.maxRetries) throw lastError;
            await sleepAbort(500 * (attempt + 1), signal);
        }
        throw lastError instanceof Error ? lastError : new CloudRuApiError(`${label} failed`);
    }

    buildRequest(params: CloudRuCompletionParams): CloudRuRequest {
        const request: CloudRuRequest = {
            model: params.model || this.config.model || DEFAULT_MODEL,
            messages: params.messages,
            max_tokens: params.maxTokens ?? this.config.maxTokens,
            temperature: params.temperature ?? this.config.temperature,
            top_p: params.topP ?? this.config.topP,
            presence_penalty: params.presencePenalty ?? this.config.presencePenalty ?? DEFAULT_PRESENCE_PENALTY,
        };
        if (params.frequencyPenalty !== undefined) request.frequency_penalty = params.frequencyPenalty;
        if (params.stream !== undefined) request.stream = params.stream;
        if (params.user) request.user = params.user;
        if (params.tools?.length) {
            request.tools = params.tools;
            request.tool_choice = params.toolChoice ?? 'auto';
        }
        return request;
    }

    async chatCompletion(params: CloudRuCompletionParams): Promise<CloudRuResponse> {
        const start = Date.now();
        return this.components.requestQueue.add(async () => {
            try {
                const request = this.buildRequest(params);
                this.context.logger.debug('Cloud.ru chat completion', {
                    model: request.model,
                    messages: request.messages.length,
                    tools: request.tools?.length || 0,
                });
                const result = await this.requestJson(
                    this.chatUrl(),
                    {
                        method: 'POST',
                        headers: this.authHeaders(),
                        body: JSON.stringify(request),
                    },
                    params.signal,
                    'Cloud.ru chat',
                ) as CloudRuResponse;
                const usage = result?.usage;
                if (usage) {
                    this.components.metrics.recordRequest(Date.now() - start, {
                        prompt: usage.prompt_tokens || 0,
                        completion: usage.completion_tokens || 0,
                    });
                } else {
                    this.components.metrics.recordRequest(Date.now() - start);
                }
                return result;
            } catch (error) {
                this.context.logger.error('Cloud.ru chat completion failed:', error);
                this.components.metrics.recordError(error instanceof Error ? error.message : String(error));
                throw error;
            }
        });
    }

    async *streamCompletion(params: CloudRuCompletionParams): AsyncGenerator<CloudRuStreamChunk, void, unknown> {
        const request = this.buildRequest({ ...params, stream: true });
        const controller = new AbortController();
        const onAbort = () => controller.abort();
        if (params.signal) {
            if (params.signal.aborted) throw new CloudRuApiError('aborted');
            params.signal.addEventListener('abort', onAbort, { once: true });
        }
        const timeoutMs = this.config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
        let timedOut = false;
        let inactivityTimer: ReturnType<typeof setTimeout> | undefined;
        const armInactivity = () => {
            if (inactivityTimer !== undefined) clearTimeout(inactivityTimer);
            inactivityTimer = setTimeout(() => {
                timedOut = true;
                controller.abort();
            }, timeoutMs);
        };
        const translate = (error: unknown): Error => {
            if (timedOut) return new CloudRuApiError(`Cloud.ru stream timeout after ${timeoutMs}ms`);
            if (params.signal?.aborted) return new CloudRuApiError('aborted');
            return error instanceof Error ? error : new CloudRuApiError(String(error));
        };
        armInactivity();
        let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
        try {
            const response = await fetch(this.chatUrl(), {
                method: 'POST',
                headers: this.authHeaders('text/event-stream'),
                body: JSON.stringify(request),
                signal: controller.signal,
            }).catch((error) => { throw translate(error); });
            if (!response.ok || !response.body) {
                const detail = await response.text().catch(() => '');
                throw new CloudRuApiError(`Cloud.ru stream failed: ${response.status} ${detail.slice(0, 500)}`, response.status);
            }
            reader = response.body.getReader();
            const decoder = new TextDecoder();
            let buffer = '';
            for (;;) {
                const { value, done } = await reader.read().catch((error) => { throw translate(error); });
                if (done) break;
                buffer += decoder.decode(value, { stream: true });
                if (buffer.length > 1024 * 1024) throw new CloudRuApiError('Cloud.ru stream buffer overflow');
                const lines = buffer.split('\n');
                buffer = lines.pop() || '';
                for (const line of lines) {
                    if (!line.startsWith('data: ')) continue;
                    const raw = line.slice(6).trim();
                    if (!raw || raw === '[DONE]') continue;
                    try {
                        yield JSON.parse(raw) as CloudRuStreamChunk;
                    } catch {
                        this.context.logger.warn('Failed to parse Cloud.ru stream chunk:', raw);
                    }
                }
                armInactivity();
            }
            buffer += decoder.decode();
            const tail = buffer.trim();
            if (tail.startsWith('data: ')) {
                const raw = tail.slice(6).trim();
                if (raw && raw !== '[DONE]') {
                    try {
                        yield JSON.parse(raw) as CloudRuStreamChunk;
                    } catch {
                        this.context.logger.warn('Failed to parse Cloud.ru stream chunk:', raw);
                    }
                }
            }
        } finally {
            if (inactivityTimer !== undefined) clearTimeout(inactivityTimer);
            reader?.releaseLock();
            if (params.signal) params.signal.removeEventListener('abort', onAbort);
        }
    }

    async getModels(): Promise<CloudRuModel[]> {
        const data = await this.requestJson(
            this.modelsUrl(),
            { method: 'GET', headers: this.authHeaders() },
            undefined,
            'Cloud.ru models',
        );
        const items = Array.isArray(data) ? data : Array.isArray(data?.data) ? data.data : [];
        return items.filter((item: unknown) => typeof (item as { id?: unknown })?.id === 'string') as CloudRuModel[];
    }

    async simpleChat(message: string, systemPrompt?: string): Promise<string> {
        const messages: CloudRuMessage[] = [];
        if (systemPrompt) messages.push({ role: 'system', content: systemPrompt });
        messages.push({ role: 'user', content: message });
        return this.chatWithHistory(messages);
    }

    async chatWithHistory(messages: CloudRuMessage[]): Promise<string> {
        const response = await this.chatCompletion({ messages });
        const content = response?.choices?.[0]?.message?.content;
        if (typeof content === 'string' && content) return content;
        throw new Error('No response from Cloud.ru');
    }

    getMetrics() {
        return this.components.metrics.getStats();
    }

    resetMetrics(): void {
        this.components.metrics.reset();
    }
}
