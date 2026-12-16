import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, expect, test } from '@jest/globals';
import { DurevcodePlugin } from '@ton-ai/durevengine';
import type { ChatProvider } from '@ton-ai/durevengine';
import { openEngineEventSource } from '../engine-event-source';
import { serverPartToRadarEvent } from '../session-projection';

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
        async chat(_messages, options) {
            await options.onDelta?.({ text: 'streamed ' });
            return { text: 'streamed answer', reasoning: '', calls: [], usage: { in: 1, out: 2 } };
        },
        async models() {
            return [];
        },
    };
}

async function waitFor(predicate: () => boolean | Promise<boolean>, timeoutMs = 5000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (!(await predicate())) {
        if (Date.now() >= deadline) throw new Error('condition was not met in time');
        await new Promise((resolve) => setTimeout(resolve, 20));
    }
}

describe('DurevCode and DurevEngine SSE contract', () => {
    test('consumes real plugin events, replays after reconnect and reports disabled SSE', async () => {
        const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'durev-contract-'));
        const plugin = new DurevcodePlugin();
        await plugin.initialize(context({
            chatProvider: provider(),
            engineStatePath: path.join(tmp, 'engine.json'),
            eventServerPort: 0,
            eventServerToken: 'contract-token',
        }));
        const disabled = new DurevcodePlugin();
        await disabled.initialize(context({
            chatProvider: provider(),
            engineStatePath: path.join(tmp, 'disabled.json'),
            eventServerEnabled: false,
        }));
        const events: any[] = [];
        let source: ReturnType<typeof openEngineEventSource> | null = null;
        try {
            await plugin.onActivate();
            await disabled.onActivate();
            source = openEngineEventSource(plugin, { onEvent: (event) => events.push(event) });
            expect(source.transport).toBe('sse');
            await waitFor(() => source!.status().state === 'connected');

            const session = await plugin.createSession(tmp);
            const receipt = await plugin.sendPrompt(session.id, 'hello');
            expect(receipt.admitted).toBe(true);
            await waitFor(() => events.some((event) => event.type === 'session.idle'
                && (event.properties?.sessionID === session.id || event.sessionID === session.id)));
            const part = events.find((event) => event.type === 'message.part.updated'
                && event.properties?.sessionID === session.id
                && serverPartToRadarEvent(event.properties?.part) !== null);
            expect(part).toBeTruthy();
            expect(serverPartToRadarEvent(part!.properties.part)?.event.kind).toBe('text');

            await plugin.onDeactivate();
            await waitFor(() => source!.status().state === 'reconnecting');
            await plugin.onActivate();
            expect(plugin.eventStreamUrl()).not.toBeNull();
            await waitFor(() => source!.status().state === 'connected' && source!.status().reconnects >= 1, 7000);
            const backend = plugin as unknown as { emit: (event: Record<string, unknown>) => void };
            const time = Date.now();
            backend.emit({
                type: 'message.part.updated',
                properties: {
                    sessionID: session.id,
                    part: { type: 'text', text: 'after reconnect', key: 'ev_after_1', time },
                },
                sessionID: session.id,
            });
            await waitFor(() => events.some((event) => event.properties?.part?.text === 'after reconnect'));

            const disabledSource = openEngineEventSource(disabled, { onEvent: () => undefined });
            expect(disabledSource.transport).toBe('sse');
            expect(disabledSource.status().state).toBe('disabled');
            expect(disabledSource.status().lastError).toBeTruthy();
            disabledSource.close();
        } finally {
            source?.close();
            await plugin.onDeactivate();
            await plugin.shutdown();
            await disabled.onDeactivate();
            await disabled.shutdown();
            fs.rmSync(tmp, { recursive: true, force: true });
        }
    });
});
