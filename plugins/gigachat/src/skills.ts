import { PluginContext } from '@ton-ai/core';
import { GigaChatComponents } from './components';
import {
    GigaChatConfig,
    GigaChatMessage,
    GigaChatRequest,
    GigaChatResponse,
    GigaChatCompletionParams,
    GigaChatStreamChunk,
} from './types';

const DEFAULT_AUTH_URL = 'https://ngw.devices.sberbank.ru:9443/api/v2/oauth';
const DEFAULT_API_URL = 'https://api.giga.chat/v1/chat/completions';
const DEFAULT_MODELS_URL = 'https://api.giga.chat/v1/models';
export const GIGACHAT_DEFAULT_MODEL = 'GigaChat';
const DEFAULT_MODEL = GIGACHAT_DEFAULT_MODEL;
const DEFAULT_MAX_TOKENS = 2500;
const DEFAULT_TEMPERATURE = 0.5;
const DEFAULT_TOP_P = 0.95;
const DEFAULT_PRESENCE_PENALTY = 0;
const DEFAULT_SCOPE = 'GIGACHAT_API_PERS';
const DEFAULT_AUTH_SCHEME = 'Basic';
const DEFAULT_TIMEOUT_MS = 60_000;
const TOKEN_MIN_LIFETIME_MS = 10_000;

const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504]);

export class GigaChatApiError extends Error {
    readonly status: number;

    constructor(message: string, status = 0) {
        super(message);
        this.name = 'GigaChatApiError';
        this.status = status;
    }
}

interface FetchJsonResult {
    status: number;
    data: any;
    text: string;
}

function sleepAbort(ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) {
            reject(new GigaChatApiError('aborted'));
            return;
        }
        const timer = setTimeout(() => {
            signal?.removeEventListener('abort', onAbort);
            resolve();
        }, ms);
        const onAbort = () => {
            clearTimeout(timer);
            reject(new GigaChatApiError('aborted'));
        };
        signal?.addEventListener('abort', onAbort, { once: true });
    });
}

export class GigaChatSkills {
    private context: PluginContext;
    private components: GigaChatComponents;
    private config: GigaChatConfig;
    private ready = false;
    private maxRetries = 3;
    private readyWaiters: Array<() => void> = [];
    private authInflight: Promise<string> | null = null;

    constructor(context: PluginContext, components: GigaChatComponents, config: GigaChatConfig) {
        this.context = context;
        this.components = components;
        this.config = {
            authUrl: DEFAULT_AUTH_URL,
            apiUrl: DEFAULT_API_URL,
            modelsUrl: DEFAULT_MODELS_URL,
            model: DEFAULT_MODEL,
            maxTokens: DEFAULT_MAX_TOKENS,
            temperature: DEFAULT_TEMPERATURE,
            topP: DEFAULT_TOP_P,
            scope: DEFAULT_SCOPE,
            authScheme: DEFAULT_AUTH_SCHEME,
            timeoutMs: DEFAULT_TIMEOUT_MS,
            ...config,
        };
    }

    isReady(): boolean {
        return this.ready && !!this.config.apiKey;
    }

    getDefaultModel(): string {
        return this.config.model || DEFAULT_MODEL;
    }

    async waitForReady(timeout = 10_000): Promise<void> {
        if (this.isReady()) return;
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                const idx = this.readyWaiters.indexOf(onReady);
                if (idx !== -1) this.readyWaiters.splice(idx, 1);
                reject(new Error('GigaChat plugin not ready'));
            }, timeout);
            const onReady = () => {
                clearTimeout(timer);
                resolve();
            };
            this.readyWaiters.push(onReady);
        });
    }

    private notifyReady(): void {
        for (const waiter of this.readyWaiters.splice(0)) waiter();
    }

    updateConfig(config: Partial<GigaChatConfig>): void {
        this.config = { ...this.config, ...config };
    }

    private async fetchJson(url: string, init: RequestInit, signal?: AbortSignal): Promise<FetchJsonResult> {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), this.config.timeoutMs ?? DEFAULT_TIMEOUT_MS);
        const onAbort = () => controller.abort();
        if (signal) {
            if (signal.aborted) {
                clearTimeout(timer);
                throw new GigaChatApiError('aborted');
            }
            signal.addEventListener('abort', onAbort, { once: true });
        }
        try {
            const res = await fetch(url, { ...init, signal: controller.signal });
            const text = await res.text();
            let data: any = text;
            if ((res.headers.get('content-type') || '').includes('json')) {
                try {
                    data = JSON.parse(text);
                } catch {
                }
            }
            return { status: res.status, data, text };
        } catch (e) {
            if (signal?.aborted || e instanceof GigaChatApiError) throw e;
            const message = e instanceof Error ? e.message : String(e);
            if (/abort|timeout|network|fetch failed/i.test(message)) throw new GigaChatApiError(message);
            throw new GigaChatApiError(message);
        } finally {
            clearTimeout(timer);
            if (signal) signal.removeEventListener('abort', onAbort);
        }
    }

    private async requestJson(url: string, init: RequestInit, signal?: AbortSignal, label = 'GigaChat'): Promise<any> {
        let lastError: unknown = null;
        for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
            const result = await this.fetchJson(url, init, signal);
            if (result.status >= 200 && result.status < 300) return result.data;
            const detail = typeof result.data === 'string' ? result.data : JSON.stringify(result.data);
            const error = new GigaChatApiError(
                `${label} failed: ${result.status}${detail ? ` ${detail.slice(0, 500)}` : ''}`,
                result.status,
            );
            lastError = error;
            if (!RETRYABLE_STATUS.has(result.status) || attempt === this.maxRetries) throw error;
            await sleepAbort(500 * (attempt + 1), signal);
        }
        throw lastError instanceof Error ? lastError : new GigaChatApiError(`${label} failed`);
    }

    async getAccessToken(): Promise<string> {
        const cached = this.components.tokenCache.getToken();
        if (cached) return cached;
        if (this.authInflight) return this.authInflight;
        this.authInflight = this.mintToken().finally(() => {
            this.authInflight = null;
        });
        return this.authInflight;
    }

    private async mintToken(): Promise<string> {
        if (!this.config.apiKey) throw new GigaChatApiError('GigaChat apiKey is missing');
        this.context.logger.debug('Requesting new GigaChat OAuth token...');
        const data = await this.requestJson(
            this.config.authUrl || DEFAULT_AUTH_URL,
            {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/x-www-form-urlencoded',
                    Accept: 'application/json',
                    Authorization: `${this.config.authScheme || DEFAULT_AUTH_SCHEME} ${this.config.apiKey}`,
                    RqUID: this.components.generateRqUID(),
                },
                body: new URLSearchParams({ scope: this.config.scope || DEFAULT_SCOPE }).toString(),
            },
            undefined,
            'GigaChat auth',
        );
        const accessToken = data?.access_token;
        if (typeof accessToken !== 'string' || !accessToken) {
            throw new GigaChatApiError('GigaChat auth returned no access_token');
        }
        const expiresAt = Number(data?.expires_at);
        const expiresIn = Number(data?.expires_in);
        const lifetimeMs = Number.isFinite(expiresAt) && expiresAt > Date.now()
            ? expiresAt - Date.now()
            : Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn * 1000 : 1_800_000;
        this.components.tokenCache.setToken(accessToken, Math.max(lifetimeMs, TOKEN_MIN_LIFETIME_MS));
        this.ready = true;
        this.notifyReady();
        this.context.logger.info('GigaChat OAuth token obtained');
        return accessToken;
    }

    private buildRequest(params: GigaChatCompletionParams & { stream?: boolean }): GigaChatRequest {
        const functions = params.functions?.filter((f) => !!f?.name && !!f?.parameters);
        const request: GigaChatRequest = {
            messages: params.messages,
            model: params.model || this.config.model,
            max_tokens: params.maxTokens ?? this.config.maxTokens,
            temperature: params.temperature ?? this.config.temperature,
            top_p: params.topP ?? this.config.topP,
            presence_penalty: params.presencePenalty ?? this.config.presencePenalty ?? DEFAULT_PRESENCE_PENALTY,
        };
        if (params.stream) request.stream = true;
        if (functions && functions.length > 0) {
            request.functions = functions;
            request.function_call = params.functionCall ?? 'auto';
        }
        return request;
    }

    async chatCompletion(params: GigaChatCompletionParams): Promise<GigaChatResponse> {
        const start = Date.now();
        return this.components.requestQueue.add(async () => {
            try {
                const token = await this.getAccessToken();
                const request = this.buildRequest(params);
                this.context.logger.debug('Sending GigaChat chat completion', {
                    model: request.model,
                    messages: request.messages.length,
                    functions: request.functions?.length || 0,
                });
                const result = await this.requestJson(
                    this.config.apiUrl || DEFAULT_API_URL,
                    {
                        method: 'POST',
                        headers: {
                            'Content-Type': 'application/json',
                            Accept: 'application/json',
                            Authorization: `Bearer ${token}`,
                        },
                        body: JSON.stringify(request),
                    },
                    params.signal,
                    'GigaChat chat',
                ) as GigaChatResponse;
                const duration = Date.now() - start;
                if (result?.usage) {
                    this.components.metrics.recordRequest(duration, {
                        prompt: result.usage.prompt_tokens || 0,
                        completion: result.usage.completion_tokens || 0,
                    });
                } else {
                    this.components.metrics.recordRequest(duration);
                }
                return result;
            } catch (error) {
                this.context.logger.error('GigaChat chat completion failed:', error);
                this.components.metrics.recordError(`chat completion failed: ${error instanceof Error ? error.message : String(error)}`);
                throw error;
            }
        });
    }

    async *streamCompletion(params: GigaChatCompletionParams): AsyncGenerator<GigaChatStreamChunk, void, unknown> {
        const token = await this.getAccessToken();
        const request = this.buildRequest({ ...params, stream: true });
        const controller = new AbortController();
        const onAbort = () => controller.abort();
        if (params.signal) {
            if (params.signal.aborted) throw new GigaChatApiError('aborted');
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
        armInactivity();
        let response: Response;
        try {
            response = await fetch(this.config.apiUrl || DEFAULT_API_URL, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Accept: 'text/event-stream',
                    Authorization: `Bearer ${token}`,
                },
                body: JSON.stringify(request),
                signal: controller.signal,
            });
        } catch (error) {
            clearTimeout(inactivityTimer);
            if (timedOut) throw new GigaChatApiError(`GigaChat stream timeout after ${timeoutMs}ms`);
            throw error;
        }
        if (!response.ok || !response.body) {
            clearTimeout(inactivityTimer);
            const detail = await response.text().catch(() => '');
            throw new GigaChatApiError(`GigaChat stream failed: ${response.status} ${detail.slice(0, 500)}`, response.status);
        }
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        try {
            for (;;) {
                const { value, done } = await reader.read();
                if (done) break;
                armInactivity();
                buffer += decoder.decode(value, { stream: true });
                if (buffer.length > 1024 * 1024) throw new GigaChatApiError('GigaChat stream buffer overflow');
                const lines = buffer.split('\n');
                buffer = lines.pop() || '';
                for (const line of lines) {
                    if (!line.startsWith('data: ')) continue;
                    const raw = line.slice(6).trim();
                    if (!raw || raw === '[DONE]') continue;
                    try {
                        yield JSON.parse(raw) as GigaChatStreamChunk;
                    } catch (e) {
                        this.context.logger.warn('Failed to parse GigaChat stream chunk:', raw);
                    }
                }
            }
            buffer += decoder.decode();
            const tail = buffer.trim();
            if (tail.startsWith('data: ')) {
                const raw = tail.slice(6).trim();
                if (raw && raw !== '[DONE]') {
                    try {
                        yield JSON.parse(raw) as GigaChatStreamChunk;
                    } catch (e) {
                        this.context.logger.warn('Failed to parse GigaChat stream chunk:', raw);
                    }
                }
            }
        } catch (error) {
            if (timedOut) throw new GigaChatApiError(`GigaChat stream timeout after ${timeoutMs}ms`);
            throw error;
        } finally {
            if (inactivityTimer !== undefined) clearTimeout(inactivityTimer);
            reader.releaseLock();
            if (params.signal) params.signal.removeEventListener('abort', onAbort);
        }
    }

    async getModels(): Promise<any[]> {
        const token = await this.getAccessToken();
        const data = await this.requestJson(
            this.config.modelsUrl || DEFAULT_MODELS_URL,
            {
                method: 'GET',
                headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
            },
            undefined,
            'GigaChat models',
        );
        return Array.isArray(data) ? data : Array.isArray(data?.data) ? data.data : [];
    }

    async simpleChat(message: string, systemPrompt?: string): Promise<string> {
        const messages: GigaChatMessage[] = [];
        if (systemPrompt) messages.push({ role: 'system', content: systemPrompt });
        messages.push({ role: 'user', content: message });
        return this.chatWithHistory(messages);
    }

    async chatWithHistory(messages: GigaChatMessage[]): Promise<string> {
        const response = await this.chatCompletion({ messages });
        const content = response?.choices?.[0]?.message?.content;
        if (typeof content === 'string' && content) return content;
        throw new Error('No response from GigaChat');
    }

    getMetrics() {
        return this.components.metrics.getStats();
    }

    resetMetrics(): void {
        this.components.metrics.reset();
    }
}
