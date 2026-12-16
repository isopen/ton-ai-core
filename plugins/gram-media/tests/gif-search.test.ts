/** @jest-environment jsdom */

import { configure } from '@ton-ai/gram-debug';
import { GramMediaRouter } from '../src/router.js';
import { makeHost, makeTransport, makeDocument, flushMicrotasks } from './helpers.js';

const liveRouters: GramMediaRouter[] = [];

afterEach(() => {
    while (liveRouters.length > 0) {
        const r = liveRouters.pop();
        if (!r) continue;
        const cleanup = (r as any).host?.cleanupFns as Array<() => void> | undefined;
        for (const fn of cleanup || []) fn();
    }
    jest.useRealTimers();
});

function gifDoc(id: string, mime = 'video/mp4'): any {
    return makeDocument({
        id,
        mime_type: mime,
        attributes: [
            { _: 'documentAttributeAnimated' },
            { _: 'documentAttributeVideo', w: 320, h: 240, duration: 1 },
        ],
    });
}

function inlineResult(id: string, doc: any, type = 'gif'): any {
    return { _: 'botInlineMediaResult', id, type, document: doc };
}

describe('picker GIF search', () => {
    beforeAll(() => configure({ noMediaCache: false }));

    test('resolves config bot, pages inline results, filters non-gifs and caches bot', async () => {
        const calls: Array<{ method: string; params: any }> = [];
        const transport = makeTransport({
            callRpc: async (method, params: any = {}) => {
                calls.push({ method, params });
                if (method === 'help.getConfig') {
                    return { _: 'config', flags: 0, gif_search_username: 'gif' };
                }
                if (method === 'contacts.resolveUsername') {
                    return {
                        _: 'contacts.resolvedPeer',
                        peer: { _: 'peerUser', user_id: '555' },
                        chats: [],
                        users: [{ _: 'user', id: '555', access_hash: '777' }],
                    };
                }
                if (method === 'messages.getInlineBotResults') {
                    if (params.offset === '') {
                        return {
                            _: 'messages.botResults',
                            flags: 2,
                            query_id: '9001',
                            next_offset: 'page2',
                            cache_time: 300,
                            results: [
                                inlineResult('r1', gifDoc('11')),
                                inlineResult('r2', makeDocument({ id: '12', mime_type: 'image/webp', attributes: [] })),
                                inlineResult('r3', makeDocument({ id: '13', mime_type: 'image/jpeg', attributes: [] }), 'photo'),
                                { _: 'botInlineMediaResult', id: 'r4', type: 'gif', document: gifDoc('14'), title: 'second' },
                            ],
                        };
                    }
                    return {
                        _: 'messages.botResults',
                        query_id: '9002',
                        results: [inlineResult('r6', gifDoc('16'), 'mpeg4_gif')],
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
        window.addEventListener('tg-gif-search-ready', onReady);
        try {
            const detail = { q: 'cat', offset: '', requestId: 1 };
            window.dispatchEvent(new CustomEvent('tg-search-gifs', { detail }));
            await flushMicrotasks();

            expect(calls.map((c) => c.method)).toEqual([
                'help.getConfig',
                'contacts.resolveUsername',
                'messages.getInlineBotResults',
            ]);
            const resolve = calls[1];
            expect(resolve.params.username).toBe('gif');
            const inline = calls[2];
            expect(inline.params.bot).toEqual({ _: 'inputUser', user_id: 555n, access_hash: 777n });
            expect(inline.params.peer).toEqual({ _: 'inputPeerEmpty' });
            expect(inline.params.query).toBe('cat');
            expect(inline.params.offset).toBe('');

            expect(ready).toHaveLength(1);
            expect(ready[0].q).toBe('cat');
            expect(ready[0].offset).toBe('');
            expect(ready[0].requestId).toBe(1);
            expect(ready[0].documents.map((d: any) => d.id)).toEqual(['11', '14']);
            expect(ready[0].documents[0]._inlineQueryId).toBe('9001');
            expect(ready[0].documents[0]._inlineResultId).toBe('r1');
            expect(ready[0].documents[1]._inlineResultId).toBe('r4');
            expect(ready[0].nextOffset).toBe('page2');
            expect(ready[0].hasMore).toBe(true);

            window.dispatchEvent(new CustomEvent('tg-search-gifs', { detail: { q: 'cat', offset: 'page2', requestId: 2 } }));
            await flushMicrotasks();
            expect(calls.filter((c) => c.method === 'messages.getInlineBotResults')).toHaveLength(2);
            expect(calls.filter((c) => c.method === 'help.getConfig')).toHaveLength(1);
            expect(calls.filter((c) => c.method === 'contacts.resolveUsername')).toHaveLength(1);
            expect(ready).toHaveLength(2);
            expect(ready[1].offset).toBe('page2');
            expect(ready[1].documents.map((d: any) => d.id)).toEqual(['16']);
            expect(ready[1].documents[0]._inlineQueryId).toBe('9002');
            expect(ready[1].nextOffset).toBe('');
            expect(ready[1].hasMore).toBe(false);
        } finally {
            window.removeEventListener('tg-gif-search-ready', onReady);
        }
    });

    test('stops paging when a page has no usable gifs and emits errors', async () => {
        const transport = makeTransport({
            callRpc: async (method, params: any = {}) => {
                if (method === 'help.getConfig') return { _: 'config', gif_search_username: 'gif' };
                if (method === 'contacts.resolveUsername') {
                    return { _: 'contacts.resolvedPeer', peer: { _: 'peerUser', user_id: '5' }, users: [{ _: 'user', id: '5', access_hash: '6' }] };
                }
                if (method === 'messages.getInlineBotResults') {
                    if (params.query === 'empty') {
                        return { _: 'messages.botResults', query_id: '1', next_offset: 'next', results: [] };
                    }
                    throw new Error('BOT_RESPONSE_TIMEOUT');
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
        window.addEventListener('tg-gif-search-ready', onReady);
        try {
            window.dispatchEvent(new CustomEvent('tg-search-gifs', { detail: { q: 'empty', offset: '', requestId: 7 } }));
            await flushMicrotasks();
            expect(ready).toHaveLength(1);
            expect(ready[0].documents).toEqual([]);
            expect(ready[0].nextOffset).toBe('');
            expect(ready[0].hasMore).toBe(false);

            window.dispatchEvent(new CustomEvent('tg-search-gifs', { detail: { q: 'fail', offset: '', requestId: 8 } }));
            await flushMicrotasks();
            expect(ready).toHaveLength(2);
            expect(ready[1].error).toContain('BOT_RESPONSE_TIMEOUT');
            expect(ready[1].documents).toEqual([]);
        } finally {
            window.removeEventListener('tg-gif-search-ready', onReady);
        }
    });

    test('empty query loads trending gifs through the inline bot', async () => {
        const calls: Array<{ method: string; params: any }> = [];
        const transport = makeTransport({
            callRpc: async (method, params: any = {}) => {
                calls.push({ method, params });
                if (method === 'help.getConfig') return { _: 'config', gif_search_username: 'gif' };
                if (method === 'contacts.resolveUsername') {
                    return { _: 'contacts.resolvedPeer', peer: { _: 'peerUser', user_id: '5' }, users: [{ _: 'user', id: '5', access_hash: '6' }] };
                }
                if (method === 'messages.getInlineBotResults') {
                    return {
                        _: 'messages.botResults',
                        query_id: '77',
                        next_offset: 'trend-next',
                        results: [inlineResult('t1', gifDoc('71'))],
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
        window.addEventListener('tg-gif-search-ready', onReady);
        try {
            window.dispatchEvent(new CustomEvent('tg-search-gifs', { detail: { q: '  ', offset: '', requestId: 9 } }));
            await flushMicrotasks();
            const inline = calls.find((c) => c.method === 'messages.getInlineBotResults');
            expect(inline).toBeTruthy();
            expect(inline!.params.query).toBe('');
            expect(inline!.params.offset).toBe('');
            expect(inline!.params.peer).toEqual({ _: 'inputPeerEmpty' });
            expect(ready).toHaveLength(1);
            expect(ready[0].q).toBe('');
            expect(ready[0].documents.map((d: any) => d.id)).toEqual(['71']);
            expect(ready[0].documents[0]._inlineQueryId).toBe('77');
            expect(ready[0].documents[0]._inlineResultId).toBe('t1');
            expect(ready[0].nextOffset).toBe('trend-next');
            expect(ready[0].hasMore).toBe(true);
        } finally {
            window.removeEventListener('tg-gif-search-ready', onReady);
        }
    });
});
