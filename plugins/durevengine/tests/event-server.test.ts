import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, expect, test } from '@jest/globals';
import { DurevcodePlugin } from '../src/index';
import type { ChatProvider } from '../src/provider';

function context(config: Record<string, unknown>): any {
    return {
        logger: { debug() {}, info() {}, warn() {}, error() {} },
        config: { fallbackOnly: true, model: 'test-model', ...config },
        events: { emit() {}, on() { return () => {}; } },
    };
}

function provider(): ChatProvider {
    return {
        name: 'local',
        nativeTools: true,
        async chat() {
            return { text: 'answer', reasoning: 'thinking', calls: [], usage: { in: 1, out: 2 } };
        },
        async models() {
            return [];
        },
    };
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(predicate: () => boolean, timeoutMs = 3000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (!predicate()) {
        if (Date.now() >= deadline) throw new Error('condition was not met in time');
        await new Promise((resolve) => setTimeout(resolve, 10));
    }
}

function readSseStream(response: Response): {
    events: any[];
    frames: Array<{ id: string | null; event: any }>;
    pump: Promise<void>;
} {
    const events: any[] = [];
    const frames: Array<{ id: string | null; event: any }> = [];
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    const pump = (async () => {
        try {
            for (;;) {
                const { done, value } = await reader.read();
                if (done) break;
                buffer += decoder.decode(value, { stream: true });
                let index = buffer.indexOf('\n\n');
                while (index >= 0) {
                    const chunk = buffer.slice(0, index);
                    buffer = buffer.slice(index + 2);
                    let id: string | null = null;
                    for (const line of chunk.split('\n')) {
                        if (line.startsWith('id:')) {
                            id = line.slice(3).trim();
                            continue;
                        }
                        if (!line.startsWith('data:')) continue;
                        try {
                            const event = JSON.parse(line.slice(5).trim());
                            events.push(event);
                            frames.push({ id, event });
                        } catch {
                        }
                    }
                    index = buffer.indexOf('\n\n');
                }
            }
        } catch {
        } finally {
            reader.releaseLock();
        }
    })();
    return { events, frames, pump };
}

describe('durevengine SSE event server', () => {
    test('streams emitted events over HTTP and keeps in-process subscriptions', async () => {
        const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'durev-events-'));
        const plugin = new DurevcodePlugin();
        await plugin.initialize(context({
            chatProvider: provider(),
            engineStatePath: path.join(tmp, 'engine.json'),
            eventServerHost: '127.0.0.1',
            eventServerPort: 0,
        }));
        const controller = new AbortController();
        try {
            await plugin.onActivate();
            const url = plugin.eventStreamUrl();
            expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/api\/event$/);

            const notFound = await fetch(url!.replace('/api/event', '/missing'));
            expect(notFound.status).toBe(404);
            const wrongMethod = await fetch(url!, { method: 'POST' });
            expect(wrongMethod.status).toBe(405);

            const response = await fetch(url!, {
                headers: { Accept: 'text/event-stream' },
                signal: controller.signal,
            });
            expect(response.status).toBe(200);
            expect(response.headers.get('content-type')).toContain('text/event-stream');
            const stream = readSseStream(response);

            const inProcess: any[] = [];
            const unsubscribe = plugin.subscribeEvents((event) => inProcess.push(event));
            const session = await plugin.createSession(tmp);
            await plugin.sendPrompt(session.id, 'hi');
            await waitFor(() => stream.events.some((event) => event.type === 'session.idle'));
            await waitFor(() => inProcess.some((event) => event.type === 'session.idle'));

            const sseTypes = stream.events.map((event) => event.type);
            const inProcessTypes = inProcess.map((event) => event.type);
            expect(sseTypes).toContain('message.part.updated');
            expect(sseTypes).toContain('session.idle');
            expect(new Set(sseTypes)).toEqual(new Set(inProcessTypes));
            const reasoning = stream.events.find(
                (event) => event.type === 'message.part.updated' && event.properties?.part?.type === 'reasoning',
            );
            expect(reasoning?.properties?.part?.text).toBe('thinking');
            unsubscribe();
        } finally {
            controller.abort();
            await plugin.onDeactivate();
            await plugin.shutdown();
            fs.rmSync(tmp, { recursive: true, force: true });
        }
    });

    test('closes open streams on deactivate and does not listen when disabled', async () => {
        const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'durev-events-'));
        const plugin = new DurevcodePlugin();
        await plugin.initialize(context({
            chatProvider: provider(),
            engineStatePath: path.join(tmp, 'engine.json'),
            eventServerPort: 0,
        }));
        const controller = new AbortController();
        try {
            await plugin.onActivate();
            const url = plugin.eventStreamUrl();
            expect(url).not.toBeNull();
            const response = await fetch(url!, {
                headers: { Accept: 'text/event-stream' },
                signal: controller.signal,
            });
            const stream = readSseStream(response);
            const reloaded = new DurevcodePlugin();
            await reloaded.initialize(context({
                fallbackOnly: true,
                chatProvider: provider(),
                engineStatePath: path.join(tmp, 'disabled.json'),
                eventServerEnabled: false,
            }));
            await reloaded.onActivate();
            expect(reloaded.eventStreamUrl()).toBeNull();
            await reloaded.onDeactivate();
            await reloaded.shutdown();

            await plugin.onDeactivate();
            expect(plugin.eventStreamUrl()).toBeNull();
            await Promise.race([
                stream.pump,
                new Promise<void>((resolve) => setTimeout(resolve, 1000)),
            ]);
            await expect(fetch(url!)).rejects.toThrow();
        } finally {
            controller.abort();
            await plugin.onDeactivate();
            await plugin.shutdown();
            fs.rmSync(tmp, { recursive: true, force: true });
        }
    });

    test('guards the endpoint with token auth, client limits, host checks and session filters', async () => {
        const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'durev-events-'));
        const unsafe = new DurevcodePlugin();
        await unsafe.initialize(context({
            fallbackOnly: true,
            engineStatePath: path.join(tmp, 'unsafe.json'),
            eventServerHost: '0.0.0.0',
            eventServerPort: 0,
            eventServerToken: '',
        }));
        const plugin = new DurevcodePlugin();
        await plugin.initialize(context({
            fallbackOnly: true,
            engineStatePath: path.join(tmp, 'engine.json'),
            eventServerHost: '127.0.0.1',
            eventServerPort: 0,
            eventServerToken: 'secret-token',
            eventServerMaxClients: 1,
        }));
        const controller = new AbortController();
        let second: AbortController | null = null;
        try {
            await unsafe.onActivate();
            expect(unsafe.eventStreamUrl()).toBeNull();
            await unsafe.onDeactivate();
            await unsafe.shutdown();

            await plugin.onActivate();
            const url = plugin.eventStreamUrl();
            expect(url).not.toBeNull();
            expect(plugin.eventStreamHeaders()).toEqual({ Authorization: 'Bearer secret-token' });
            const backend = plugin as unknown as { emit: (event: Record<string, unknown>) => void };
            backend.emit({
                type: 'message.part.updated',
                properties: { sessionID: 'ses_a', part: { type: 'text', text: 'for a', key: 'ev_1_1', time: 1 } },
                sessionID: 'ses_a',
            });
            backend.emit({
                type: 'message.part.updated',
                properties: { sessionID: 'ses_b', part: { type: 'text', text: 'for b', key: 'ev_2_1', time: 2 } },
                sessionID: 'ses_b',
            });

            expect((await fetch(url!)).status).toBe(401);
            expect((await fetch(url!, { headers: { Authorization: 'Bearer wrong' } })).status).toBe(401);
            const accepted = await fetch(`${url!}?sessionID=ses_a`, {
                headers: { Authorization: 'Bearer secret-token', 'Last-Event-ID': '0' },
                signal: controller.signal,
            });
            expect(accepted.status).toBe(200);
            const stream = readSseStream(accepted);
            backend.emit({
                type: 'message.part.updated',
                properties: { sessionID: 'ses_a', part: { type: 'text', text: 'live a', key: 'ev_3_1', time: 3 } },
                sessionID: 'ses_a',
            });
            backend.emit({
                type: 'message.part.updated',
                properties: { sessionID: 'ses_b', part: { type: 'text', text: 'live b', key: 'ev_4_1', time: 4 } },
                sessionID: 'ses_b',
            });
            await waitFor(() => stream.events.some((event) => event.properties?.part?.text === 'live a'));
            expect(stream.events.every((event) => event.properties?.sessionID === 'ses_a')).toBe(true);
            expect(stream.events.some((event) => event.properties?.part?.text === 'for a')).toBe(true);
            expect(stream.events.some((event) => event.properties?.part?.text === 'for b')).toBe(false);

            const limited = await fetch(url!, {
                headers: { 'X-DurevEngine-Token': 'secret-token' },
            });
            expect(limited.status).toBe(503);
            controller.abort();
            await Promise.race([stream.pump, wait(500)]);
            await wait(100);
            const queryAuth = await fetch(`${url!}?token=secret-token`, {
                headers: { Accept: 'text/event-stream' },
            });
            expect(queryAuth.status).toBe(200);
            second = new AbortController();
            queryAuth.body?.cancel().catch(() => undefined);
        } finally {
            controller.abort();
            second?.abort();
            await plugin.onDeactivate();
            await plugin.shutdown();
            fs.rmSync(tmp, { recursive: true, force: true });
        }
    });

    test('replays missed events from Last-Event-ID and keeps event ids monotonic', async () => {
        const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'durev-events-'));
        const plugin = new DurevcodePlugin();
        await plugin.initialize(context({
            fallbackOnly: true,
            engineStatePath: path.join(tmp, 'engine.json'),
            eventServerPort: 0,
        }));
        const controller = new AbortController();
        let replayController: AbortController | null = null;
        try {
            await plugin.onActivate();
            const url = plugin.eventStreamUrl()!;
            const backend = plugin as unknown as { emit: (event: Record<string, unknown>) => void };
            const first = await fetch(url, {
                headers: { Accept: 'text/event-stream' },
                signal: controller.signal,
            });
            const firstStream = readSseStream(first);
            backend.emit({ type: 'session.idle', properties: { sessionID: 'ses_r' }, sessionID: 'ses_r' });
            await waitFor(() => firstStream.frames.length >= 1);
            const epoch = first.headers.get('x-durevengine-epoch');
            expect(epoch).toMatch(/^[0-9a-f]{8}$/);
            const lastId = firstStream.frames[firstStream.frames.length - 1].id;
            expect(lastId).toBe(`${epoch}-1`);
            controller.abort();
            await Promise.race([firstStream.pump, wait(500)]);

            backend.emit({
                type: 'message.part.updated',
                properties: { sessionID: 'ses_r', part: { type: 'text', text: 'missed one', key: 'ev_1_1', time: 1 } },
                sessionID: 'ses_r',
            });
            backend.emit({ type: 'session.idle', properties: { sessionID: 'ses_r' }, sessionID: 'ses_r' });
            replayController = new AbortController();
            const replay = await fetch(url, {
                headers: { Accept: 'text/event-stream', 'Last-Event-ID': lastId! },
                signal: replayController.signal,
            });
            expect(replay.headers.get('x-durevengine-replay-count')).toBe('2');
            expect(replay.headers.get('x-durevengine-resync')).toBeNull();
            const replayStream = readSseStream(replay);
            await waitFor(() => replayStream.frames.length >= 2);
            expect(replayStream.frames.map((frame) => frame.id)).toEqual([`${epoch}-2`, `${epoch}-3`]);
            expect(replayStream.frames[0].event.properties?.part?.text).toBe('missed one');
            expect(replayStream.frames[1].event.type).toBe('session.idle');

            replayController.abort();
            await Promise.race([replayStream.pump, wait(500)]);
            replayController = new AbortController();
            const resync = await fetch(url, {
                headers: { Accept: 'text/event-stream', 'Last-Event-ID': 'deadbeef-5' },
                signal: replayController.signal,
            });
            expect(resync.headers.get('x-durevengine-resync')).toBe('epoch');
            const resyncStream = readSseStream(resync);
            await waitFor(() => resyncStream.frames.length >= 1);
            expect(resyncStream.frames[0].event.type).toBe('durevengine.resync');
            expect(resyncStream.frames[0].event.properties?.reason).toBe('epoch');
            expect(resyncStream.frames[0].id).toBe(`${epoch}-3`);
        } finally {
            controller.abort();
            replayController?.abort();
            await plugin.onDeactivate();
            await plugin.shutdown();
            fs.rmSync(tmp, { recursive: true, force: true });
        }
    });

    test('resyncs when the replay buffer no longer covers the client cursor', async () => {
        const { DurevEventServer } = await import('../src/event-server');
        const server = new DurevEventServer();
        const url = await server.start({ host: '127.0.0.1', port: 0, historyLimit: 2 });
        expect(url).not.toBeNull();
        const controller = new AbortController();
        let replayController: AbortController | null = null;
        try {
            const first = await fetch(url!, {
                headers: { Accept: 'text/event-stream' },
                signal: controller.signal,
            });
            const epoch = first.headers.get('x-durevengine-epoch');
            expect(epoch).toMatch(/^[0-9a-f]{8}$/);
            const firstStream = readSseStream(first);
            server.publish({ type: 'session.idle', sessionID: 'ses_g' });
            await waitFor(() => firstStream.frames.length >= 1);
            const oldId = firstStream.frames[0].id;
            controller.abort();
            await Promise.race([firstStream.pump, wait(500)]);
            for (let index = 0; index < 4; index += 1) {
                server.publish({ type: 'session.idle', sessionID: 'ses_g' });
            }
            replayController = new AbortController();
            const resync = await fetch(url!, {
                headers: { Accept: 'text/event-stream', 'Last-Event-ID': oldId! },
                signal: replayController.signal,
            });
            expect(resync.headers.get('x-durevengine-resync')).toBe('gap');
            const stream = readSseStream(resync);
            await waitFor(() => stream.frames.length >= 1);
            expect(stream.frames[0].event.type).toBe('durevengine.resync');
            expect(stream.frames[0].event.properties?.reason).toBe('gap');
            expect(stream.frames[0].id).toBe(`${epoch}-5`);
        } finally {
            controller.abort();
            replayController?.abort();
            await server.stop();
        }
    });

    test('restarting the server on the same port changes the epoch and resyncs old cursors', async () => {
        const { DurevEventServer } = await import('../src/event-server');
        const firstServer = new DurevEventServer();
        const firstUrl = await firstServer.start({ host: '127.0.0.1', port: 0 });
        expect(firstUrl).not.toBeNull();
        const port = new URL(firstUrl!).port;
        const controller = new AbortController();
        let firstStream: ReturnType<typeof readSseStream> | null = null;
        let secondStream: ReturnType<typeof readSseStream> | null = null;
        let secondServer: DurevEventServer | null = null;
        let secondController: AbortController | null = null;
        try {
            const first = await fetch(firstUrl!, {
                headers: { Accept: 'text/event-stream' },
                signal: controller.signal,
            });
            const firstEpoch = first.headers.get('x-durevengine-epoch');
            firstStream = readSseStream(first);
            firstServer.publish({ type: 'session.idle', sessionID: 'ses_restart' });
            await waitFor(() => firstStream!.frames.length >= 1);
            const oldId = firstStream!.frames[0].id!;
            controller.abort();
            await Promise.race([firstStream.pump, wait(500)]);
            await firstServer.stop();

            secondServer = new DurevEventServer();
            const secondUrl = await secondServer.start({ host: '127.0.0.1', port: Number(port) });
            expect(secondUrl).not.toBeNull();
            secondController = new AbortController();
            const second = await fetch(secondUrl!, {
                headers: { Accept: 'text/event-stream', 'Last-Event-ID': oldId },
                signal: secondController.signal,
            });
            const secondEpoch = second.headers.get('x-durevengine-epoch');
            expect(secondEpoch).toMatch(/^[0-9a-f]{8}$/);
            expect(secondEpoch).not.toBe(firstEpoch);
            expect(second.headers.get('x-durevengine-resync')).toBe('epoch');
            secondStream = readSseStream(second);
            await waitFor(() => secondStream!.frames.length >= 1);
            expect(secondStream.frames[0].event.type).toBe('durevengine.resync');
            expect(secondStream.frames[0].event.properties?.reason).toBe('epoch');
            expect(secondStream.frames[0].id).toBe(`${secondEpoch}-0`);
        } finally {
            controller.abort();
            secondController?.abort();
            if (firstStream) await Promise.race([firstStream.pump, wait(200)]);
            if (secondStream) await Promise.race([secondStream.pump, wait(200)]);
            await firstServer.stop();
            await secondServer?.stop();
        }
    });
});

