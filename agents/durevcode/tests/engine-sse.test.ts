import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, test } from '@jest/globals';
import { createSseParser, subscribeEngineSse } from '../engine-sse';
import { openEngineEventSource } from '../engine-event-source';

async function waitFor(predicate: () => boolean, timeoutMs = 3000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (!predicate()) {
        if (Date.now() >= deadline) throw new Error('condition was not met in time');
        await new Promise((resolve) => setTimeout(resolve, 10));
    }
}

function listen(server: http.Server): Promise<number> {
    return new Promise((resolve) => {
        server.listen(0, '127.0.0.1', () => {
            resolve((server.address() as AddressInfo).port);
        });
    });
}

function closeServer(server: http.Server): Promise<void> {
    return new Promise((resolve) => {
        server.closeAllConnections?.();
        server.close(() => resolve());
    });
}

describe('durevcode engine SSE client', () => {
    test('parser handles comments, ids, CRLF, split chunks and multi-line data', () => {
        const events: Array<{ event: any; id?: string }> = [];
        const parser = createSseParser((event, id) => events.push({ event, id }));
        parser.push(': connected\r\n\r\nid: 41\r\nda');
        parser.push('ta: {"type":"message.part.updated",\r\n');
        parser.push('data: "properties":{"sessionID":"ses_1"}}\r\n\r\n');
        parser.push('id: 42\n');
        parser.push('data: not-json\n\n');
        parser.push('data: {"type":"session.idle","properties":{"sessionID":"ses_2"}}');
        parser.end();
        expect(events).toEqual([
            { event: { type: 'message.part.updated', properties: { sessionID: 'ses_1' } }, id: '41' },
            { event: { type: 'session.idle', properties: { sessionID: 'ses_2' } }, id: '42' },
        ]);
    });

    test('reconnects with Last-Event-ID after a failed response and after a closed stream, then stops cleanly', async () => {
        let connections = 0;
        let accept = '';
        let lastEventId = '';
        let auth = '';
        const server = http.createServer((req, res) => {
            connections += 1;
            const attempt = connections;
            accept = String(req.headers.accept ?? '');
            lastEventId = String(req.headers['last-event-id'] ?? '');
            auth = String(req.headers.authorization ?? '');
            if (attempt === 1) {
                res.statusCode = 503;
                res.end('busy');
                return;
            }
            res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
            res.write(': connected\n\n');
            res.write(`id: ${attempt}\ndata: ${JSON.stringify({
                type: 'message.part.updated',
                properties: { sessionID: `ses_${attempt}` },
            })}\n\n`);
            if (attempt === 2) res.end();
        });
        const port = await listen(server);
        const url = `http://127.0.0.1:${port}/api/event`;
        const events: any[] = [];
        const errors: unknown[] = [];
        const unsubscribe = subscribeEngineSse({
            resolveUrl: () => url,
            resolveHeaders: () => ({ Authorization: 'Bearer test-token' }),
            onEvent: (event) => events.push(event),
            onError: (error) => errors.push(error),
            retryInitialMs: 10,
            retryMaxMs: 20,
        });
        try {
            await waitFor(() => events.some((event) => event.properties?.sessionID === 'ses_3'));
            expect(accept).toContain('text/event-stream');
            expect(auth).toBe('Bearer test-token');
            expect(errors.some((error) => String((error as Error)?.message ?? error).includes('HTTP 503'))).toBe(true);
            expect(events.some((event) => event.properties?.sessionID === 'ses_2')).toBe(true);
            expect(lastEventId).toBe('2');
            unsubscribe();
            const stoppedAt = connections;
            await new Promise((resolve) => setTimeout(resolve, 60));
            expect(connections).toBe(stoppedAt);
        } finally {
            unsubscribe();
            await closeServer(server);
        }
    });

    test('unified event source reports transport, state, reconnects and last event', async () => {
        const events: any[] = [];
        const pushTarget = {
            subscribeEvents: (handler: (event: any) => void) => {
                handler({ type: 'session.idle', sessionID: 'ses_push' });
                return () => undefined;
            },
        };
        const push = openEngineEventSource(pushTarget, { onEvent: (event) => events.push(event) });
        expect(push.transport).toBe('push');
        expect(push.status().state).toBe('connected');
        expect(push.status().lastEventType).toBe('session.idle');
        expect(events).toHaveLength(1);
        push.close();
        expect(push.status().state).toBe('stopped');

        const disabled = openEngineEventSource({ eventStreamUrl: () => null }, { onEvent: () => undefined });
        expect(disabled.transport).toBe('sse');
        expect(disabled.status().state).toBe('disabled');
        expect(disabled.status().lastError).toBeTruthy();
        disabled.close();

        let attempts = 0;
        const server = http.createServer((req, res) => {
            attempts += 1;
            res.writeHead(200, {
                'Content-Type': 'text/event-stream; charset=utf-8',
                'X-DurevEngine-Epoch': 'abcd1234',
                'X-DurevEngine-Replay-Count': attempts === 2 ? '3' : '0',
                ...(attempts === 2 ? { 'X-DurevEngine-Resync': 'gap' } : {}),
            });
            res.write(': connected\n\n');
            res.write(`id: abcd1234-${attempts}\ndata: ${JSON.stringify({ type: 'session.idle', sessionID: `ses_${attempts}` })}\n\n`);
            if (attempts === 1) res.end();
        });
        const port = await listen(server);
        const url = `http://127.0.0.1:${port}/api/event`;
        const source = openEngineEventSource({ eventStreamUrl: () => url }, { onEvent: (event) => events.push(event) });
        try {
            await waitFor(() => source.status().state === 'connected' && source.status().reconnects >= 1 && events.length >= 2);
            expect(source.status().lastEventType).toBe('session.idle');
            expect(source.status().lastEventAt).toBeGreaterThan(0);
            expect(source.status().serverEpoch).toBe('abcd1234');
            expect(source.status().replayedEvents).toBe(3);
            expect(source.status().resyncs).toBe(1);
            source.close();
            expect(source.status().state).toBe('stopped');
        } finally {
            source.close();
            await closeServer(server);
        }
    });

    test('push event sources forward plugin status transitions and errors', () => {
        let emitState: ((status: Record<string, unknown>) => void) | null = null;
        const target = {
            eventStreamStatus: () => ({
                transport: 'sse' as const,
                state: 'connected' as const,
                reconnects: 0,
                replayedEvents: 0,
                resyncs: 0,
                serverEpoch: '',
                connectedAt: 100,
                lastEventAt: 0,
                lastEventType: '',
                lastError: null,
                lastErrorAt: 0,
            }),
            subscribeEvents: (handler: (event: any) => void, onState?: (status: Record<string, unknown>) => void) => {
                emitState = onState ?? null;
                onState?.({
                    transport: 'sse',
                    state: 'connected',
                    reconnects: 0,
                    connectedAt: 100,
                    lastEventAt: 0,
                    lastEventType: '',
                    lastError: null,
                    lastErrorAt: 0,
                });
                return () => undefined;
            },
        };
        const transitions: Array<{ state: string; previous: string; transport: string; reconnects: number }> = [];
        const source = openEngineEventSource(target, {
            onEvent: () => undefined,
            onStatusChange: (status, previousState) => transitions.push({
                state: status.state,
                previous: previousState,
                transport: status.transport,
                reconnects: status.reconnects,
            }),
        });
        expect(source.transport).toBe('sse');
        expect(source.status().state).toBe('connected');
        expect(source.status().transport).toBe('sse');
        emitState?.({ state: 'reconnecting', reconnects: 2, lastError: 'stream dropped', lastErrorAt: 200 });
        expect(source.status().state).toBe('reconnecting');
        expect(source.status().reconnects).toBe(2);
        expect(source.status().lastError).toBe('stream dropped');
        emitState?.({ state: 'connected', reconnects: 2, lastError: null, connectedAt: 300 });
        expect(source.status().state).toBe('connected');
        expect(transitions.some((entry) => entry.state === 'reconnecting' && entry.previous === 'connected')).toBe(true);
        expect(transitions.some((entry) => entry.state === 'connected' && entry.previous === 'reconnecting')).toBe(true);
        source.close();
        expect(source.status().state).toBe('stopped');
    });
});
