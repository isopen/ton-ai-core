import type { OpencodeServerEvent } from '@ton-ai/opencode';

export const SSE_RETRY_INITIAL_MS = 1000;
export const SSE_RETRY_MAX_MS = 30000;
export const ENGINE_RESYNC_EVENT = 'durevengine.resync';

export interface EngineSseMeta {
    replayCount: number;
    epoch: string;
    resync: string | null;
}

export interface SseEventParser {
    push(chunk: string): void;
    end(): void;
}

export function createSseParser(handler: (event: OpencodeServerEvent, id?: string) => void): SseEventParser {
    let buffer = '';
    let dataLines: string[] = [];
    let currentId: string | undefined;
    let pendingId: string | undefined;
    let hasPendingId = false;
    const dispatch = (): void => {
        if (hasPendingId) {
            currentId = pendingId;
            pendingId = undefined;
            hasPendingId = false;
        }
        if (dataLines.length === 0) return;
        const text = dataLines.join('\n').trim();
        dataLines = [];
        if (!text) return;
        let parsed: unknown;
        try {
            parsed = JSON.parse(text);
        } catch {
            return;
        }
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)
            && typeof (parsed as { type?: unknown }).type === 'string') {
            handler(parsed as OpencodeServerEvent, currentId);
        }
    };
    const processLine = (raw: string): void => {
        const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
        if (line === '') {
            dispatch();
            return;
        }
        if (line.startsWith(':')) return;
        if (line.startsWith('id:')) {
            let value = line.slice(3);
            if (value.startsWith(' ')) value = value.slice(1);
            pendingId = value;
            hasPendingId = true;
            return;
        }
        if (!line.startsWith('data:')) return;
        let value = line.slice(5);
        if (value.startsWith(' ')) value = value.slice(1);
        dataLines.push(value);
    };
    return {
        push(chunk: string): void {
            buffer += chunk;
            let index = buffer.indexOf('\n');
            while (index >= 0) {
                processLine(buffer.slice(0, index));
                buffer = buffer.slice(index + 1);
                index = buffer.indexOf('\n');
            }
        },
        end(): void {
            if (buffer.length > 0) {
                processLine(buffer);
                buffer = '';
            }
            dispatch();
        },
    };
}

export type EngineSseState = 'connecting' | 'connected' | 'reconnecting' | 'stopped';

export interface EngineSseOptions {
    resolveUrl: () => string | null;
    resolveHeaders?: () => Record<string, string> | null | undefined;
    onEvent: (event: OpencodeServerEvent) => void;
    onError?: (error: unknown) => void;
    onState?: (state: EngineSseState) => void;
    onMeta?: (meta: EngineSseMeta) => void;
    fetchImpl?: typeof fetch;
    retryInitialMs?: number;
    retryMaxMs?: number;
}

export function subscribeEngineSse(options: EngineSseOptions): () => void {
    const controller = new AbortController();
    const fetchImpl = options.fetchImpl ?? fetch;
    const initial = Math.max(1, Math.floor(options.retryInitialMs ?? SSE_RETRY_INITIAL_MS));
    const maximum = Math.max(initial, Math.floor(options.retryMaxMs ?? SSE_RETRY_MAX_MS));
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const wait = (ms: number): Promise<boolean> => new Promise((resolve) => {
        if (stopped) {
            resolve(false);
            return;
        }
        const onAbort = (): void => {
            if (timer !== null) {
                clearTimeout(timer);
                timer = null;
            }
            resolve(false);
        };
        timer = setTimeout(() => {
            timer = null;
            controller.signal.removeEventListener('abort', onAbort);
            resolve(!stopped);
        }, ms);
        timer.unref?.();
        controller.signal.addEventListener('abort', onAbort, { once: true });
    });

    const run = async (): Promise<void> => {
        let delay = initial;
        let lastUrl = '';
        let lastEventId = '';
        while (!stopped) {
            const url = options.resolveUrl();
            if (!url) {
                if (!(await wait(delay))) return;
                delay = Math.min(maximum, delay * 2);
                continue;
            }
            if (url !== lastUrl) {
                lastUrl = url;
                lastEventId = '';
            }
            let connected = false;
            try {
                options.onState?.('connecting');
                const extraHeaders = options.resolveHeaders?.() ?? {};
                const headers: Record<string, string> = { Accept: 'text/event-stream', ...extraHeaders };
                if (lastEventId) headers['Last-Event-ID'] = lastEventId;
                const response = await fetchImpl(url, {
                    headers,
                    signal: controller.signal,
                });
                if (!response.ok || !response.body) {
                    const status = response.status;
                    await response.body?.cancel().catch(() => undefined);
                    throw new Error(`durevengine event stream failed: HTTP ${status}`);
                }
                connected = true;
                delay = initial;
                const replayCount = Number(response.headers.get('x-durevengine-replay-count') ?? '0');
                const resyncHeader = response.headers.get('x-durevengine-resync');
                options.onMeta?.({
                    replayCount: Number.isFinite(replayCount) && replayCount > 0 ? Math.floor(replayCount) : 0,
                    epoch: response.headers.get('x-durevengine-epoch') ?? '',
                    resync: resyncHeader && resyncHeader.trim() ? resyncHeader.trim() : null,
                });
                options.onState?.('connected');
                const reader = response.body.getReader();
                const decoder = new TextDecoder();
                const parser = createSseParser((event, id) => {
                    if (typeof id === 'string' && id.length > 0) lastEventId = id;
                    options.onEvent(event);
                });
                try {
                    while (!stopped) {
                        const { done, value } = await reader.read();
                        if (done) break;
                        parser.push(decoder.decode(value, { stream: true }));
                    }
                    if (!stopped) {
                        parser.push(decoder.decode());
                        parser.end();
                        options.onState?.('reconnecting');
                    }
                } finally {
                    reader.releaseLock();
                }
            } catch (error) {
                if (stopped || controller.signal.aborted) return;
                options.onState?.('reconnecting');
                options.onError?.(error);
                if (!(await wait(delay))) return;
                delay = connected ? initial : Math.min(maximum, delay * 2);
                continue;
            }
            if (!(await wait(connected ? initial : delay))) return;
            delay = connected ? initial : Math.min(maximum, delay * 2);
        }
    };

    void run().catch((error) => {
        if (!stopped) {
            options.onState?.('reconnecting');
            options.onError?.(error);
        }
    });

    return () => {
        stopped = true;
        controller.abort();
        if (timer !== null) {
            clearTimeout(timer);
            timer = null;
        }
        options.onState?.('stopped');
    };
}
