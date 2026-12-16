/** @jest-environment jsdom */

import { configure } from '@ton-ai/gram-debug';
import { GramMediaRouter } from '../src/router.js';
import { makeHost, makeTransport, flushMicrotasks } from './helpers.js';

const liveRouters: GramMediaRouter[] = [];

afterEach(() => {
    while (liveRouters.length > 0) {
        const r = liveRouters.pop();
        if (!r) continue;
        const cleanup = (r as any).host?.cleanupFns as Array<() => void> | undefined;
        for (const fn of cleanup || []) fn();
    }
});

describe('picker emoji groups', () => {
    beforeAll(() => configure({ noMediaCache: false }));

    test('fetches localized emoji groups and caches them', async () => {
        let calls = 0;
        const transport = makeTransport({
            callRpc: async (method, params: any = {}) => {
                if (method === 'messages.getEmojiGroups') {
                    calls++;
                    expect(params.hash).toBe(0);
                    return {
                        _: 'messages.emojiGroups',
                        hash: 5,
                        groups: [
                            { _: 'emojiGroup', title: 'Like', icon_emoji_id: '1001', emoticons: ['👍', '👎'] },
                            { _: 'emojiGroupGreeting', title: 'Hello', icon_emoji_id: '1002', emoticons: ['👋'] },
                            { _: 'emojiGroupPremium', title: 'Premium', icon_emoji_id: '1003' },
                        ],
                    };
                }
                return {};
            },
        });
        const { host, setTransport } = makeHost();
        const router = new GramMediaRouter(host);
        liveRouters.push(router);
        setTransport(transport);
        router.attach();
        const ready: any[] = [];
        const onReady = (e: Event) => ready.push((e as CustomEvent).detail);
        window.addEventListener('tg-emoji-groups-ready', onReady);
        try {
            window.dispatchEvent(new CustomEvent('tg-fetch-emoji-groups'));
            await flushMicrotasks();
            expect(ready).toHaveLength(1);
            expect(ready[0].groups).toEqual([
                { title: 'Like', iconEmojiId: '1001', emoticons: ['👍', '👎'] },
                { title: 'Hello', iconEmojiId: '1002', emoticons: ['👋'] },
            ]);
            expect(calls).toBe(1);

            window.dispatchEvent(new CustomEvent('tg-fetch-emoji-groups'));
            await flushMicrotasks();
            expect(calls).toBe(1);
            expect(ready).toHaveLength(2);
            expect(ready[1].groups).toHaveLength(2);
        } finally {
            window.removeEventListener('tg-emoji-groups-ready', onReady);
        }
    });

    test('emits an error when the request fails', async () => {
        const transport = makeTransport({
            callRpc: async (method) => {
                if (method === 'messages.getEmojiGroups') throw new Error('OFFLINE');
                return {};
            },
        });
        const { host, setTransport } = makeHost();
        const router = new GramMediaRouter(host);
        liveRouters.push(router);
        setTransport(transport);
        router.attach();
        const ready: any[] = [];
        const onReady = (e: Event) => ready.push((e as CustomEvent).detail);
        window.addEventListener('tg-emoji-groups-ready', onReady);
        try {
            window.dispatchEvent(new CustomEvent('tg-fetch-emoji-groups'));
            await flushMicrotasks();
            expect(ready).toHaveLength(1);
            expect(ready[0].error).toContain('OFFLINE');
            expect(ready[0].groups).toEqual([]);
        } finally {
            window.removeEventListener('tg-emoji-groups-ready', onReady);
        }
    });
});
