/**
 * @jest-environment jsdom
 */
import { configure } from '@ton-ai/gram-debug';
import { GramMediaRouter } from '../src/router.js';
import {
    makeHost, makeTransport, makePhoto, makeVideoDocument, makeBytes,
    flushMicrotasks, actionsOfType,
} from './helpers.js';

async function waitFor(cond: () => boolean, timeoutMs = 10_000): Promise<void> {
    const t0 = Date.now();
    while (!cond()) {
        if (Date.now() - t0 > timeoutMs) throw new Error('waitFor timeout');
        await new Promise((r) => setTimeout(r, 5));
    }
}

describe('GramMediaRouter story media keys', () => {
    beforeAll(() => configure({ noMediaCache: false }));

    test('photo download under a story key dispatches UPDATE_MESSAGE_PHOTO with the same key', async () => {
        const transport = makeTransport({
            startPhotoDownload: async () => ({ bytes: makeBytes(64), mime: 'image/jpeg', cacheSource: 'memory' }),
        });
        const { host, actions, setTransport } = makeHost();
        const router = new GramMediaRouter(host);
        setTransport(transport);
        router.attach();

        window.dispatchEvent(new CustomEvent('tg-download-photo', {
            detail: { photo: makePhoto({ id: 'story-photo-1' }), sizeType: 'x', messageId: 'story:user_111:3', ctx: 'story' },
        }));

        await waitFor(() => actionsOfType(actions, 'UPDATE_MESSAGE_PHOTO').length > 0);
        const upd = actionsOfType(actions, 'UPDATE_MESSAGE_PHOTO').find((a) => a.messageId === 'story:user_111:3');
        expect(upd).toBeTruthy();
        expect(upd!.sizeType).toBe('x');
        expect(typeof upd!.url).toBe('string');
        expect(upd!.url.length).toBeGreaterThan(0);
        await flushMicrotasks();
    });

    test('photo queue priority is passed through to the transport', async () => {
        const seen: any[] = [];
        const transport = makeTransport({
            startPhotoDownload: async (...args: any[]) => {
                seen.push(args);
                return { bytes: makeBytes(64), mime: 'image/jpeg', cacheSource: 'memory' };
            },
        });
        const { host, actions, setTransport } = makeHost();
        const router = new GramMediaRouter(host);
        setTransport(transport);
        router.attach();

        window.dispatchEvent(new CustomEvent('tg-download-photo', {
            detail: { photo: makePhoto({ id: 'story-photo-prio' }), sizeType: 'x', messageId: 'story:user_111:3', ctx: 'story', priority: 32 },
        }));

        await waitFor(() => actionsOfType(actions, 'UPDATE_MESSAGE_PHOTO').length > 0);
        expect(seen.length).toBeGreaterThan(0);
        expect(seen[0][2]).toBe('story:user_111:3');
        expect(seen[0][4]).toBe(32);
        await flushMicrotasks();
    });

    test('video document under a story key dispatches UPDATE_MESSAGE_DOCUMENT with the same key', async () => {
        const transport = makeTransport({
            downloadFile: async () => ({ bytes: makeBytes(128), type: 'storage.fileMp4', cacheSource: 'memory' }),
            startVideoStream: async (_doc: any, onChunk: any) => {
                onChunk(makeBytes(128), true, 'storage.fileMp4');
                return {};
            },
        });
        const { host, actions, setTransport } = makeHost();
        const router = new GramMediaRouter(host);
        setTransport(transport);
        router.attach();

        window.dispatchEvent(new CustomEvent('tg-download-document', {
            detail: { document: makeVideoDocument(5000, 'story-video-1'), messageId: 'story:user_111:7', priority: 2, ctx: 'story' },
        }));

        await waitFor(() => actionsOfType(actions, 'UPDATE_MESSAGE_DOCUMENT').length > 0);
        const upd = actionsOfType(actions, 'UPDATE_MESSAGE_DOCUMENT').find((a) => a.messageId === 'story:user_111:7');
        expect(upd).toBeTruthy();
        expect(typeof upd!.url).toBe('string');
        expect(upd!.url.length).toBeGreaterThan(0);
        await flushMicrotasks();
    });
});
