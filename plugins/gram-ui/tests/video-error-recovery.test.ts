/**
 * @jest-environment jsdom
 */
import { render } from '@ton-ai/atom';
import { useState } from '@ton-ai/atom/hooks';
import { VideoMessage } from '../dist/components/video-message.js';

function h(type: any, props: Record<string, any> = {}, ...children: any[]): any {
    return { type, props: { ...props }, children: children.flat(), key: (props as any)?.key ?? null };
}

const doc = {
    _: 'document',
    id: 'v1',
    mime_type: 'video/mp4',
    attributes: [{ _: 'documentAttributeVideo', w: 640, h: 360, duration: 10, supports_streaming: true }],
};
const msg = { id: 77, date: 0, media: { _: 'messageMediaDocument', document: doc }, message: '' };

function mount(): HTMLElement {
    const Probe: any = () => h(VideoMessage as any, {
        m: msg,
        timeStr: '12:00',
        out: false,
        status: 'sent',
        documentUrls: { 77: '/media/stream/story:user_1:7:v1' },
    });
    const container = document.createElement('div');
    document.body.appendChild(container);
    render(Probe, container);
    return container;
}

let liveUrls: Record<number, string> = {};
let bumpLive: () => void = () => {};

function mountLive(): HTMLElement {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const Host: any = () => {
        const [tick, setTick] = useState(0);
        bumpLive = () => setTick((v: number) => v + 1);
        void tick;
        return h(VideoMessage as any, {
            m: msg,
            timeStr: '12:00',
            out: false,
            status: 'sent',
            documentUrls: liveUrls,
        });
    };
    render(Host, container);
    return container;
}

const settle = () => new Promise((r) => setTimeout(r, 30));

describe('video error recovery', () => {
    test('the poster overlay covers the video until the first frame arrives', async () => {
        const container = mount();
        await new Promise((r) => setTimeout(r, 30));
        const frame = container.querySelector('.video-message__frame')!;
        const loader = frame.querySelector('.VideoPlayer__loader');
        const video = frame.querySelector('video');
        expect(loader).not.toBeNull();
        expect(video).not.toBeNull();
        expect(video!.compareDocumentPosition(loader as Element) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        video!.dispatchEvent(new Event('loadeddata'));
        await new Promise((r) => setTimeout(r, 30));
        expect(frame.querySelector('.VideoPlayer__loader')).toBeNull();
        container.remove();
    });
    test('a transient stream error retries the stream once before blacklisting', async () => {
        const requests: any[] = [];
        const failures: any[] = [];
        const warms: any[] = [];
        const onDoc = (e: Event) => requests.push((e as CustomEvent).detail);
        const onFailed = (e: Event) => failures.push((e as CustomEvent).detail);
        const onWarm = (e: Event) => warms.push((e as CustomEvent).detail);
        window.addEventListener('tg-download-document', onDoc);
        window.addEventListener('tg-media-stream-failed', onFailed);
        window.addEventListener('tg-media-stream-warm', onWarm);
        const container = mount();
        await new Promise((r) => setTimeout(r, 30));
        const firstVideo = container.querySelector('video');
        expect(firstVideo).not.toBeNull();
        const warmBefore = warms.length;

        firstVideo!.dispatchEvent(new Event('error'));
        await new Promise((r) => setTimeout(r, 30));
        expect(failures).toHaveLength(0);
        expect(requests.filter((d) => d.messageId === 77)).toHaveLength(0);
        expect(warms.length).toBeGreaterThan(warmBefore);
        const secondVideo = container.querySelector('video');
        expect(secondVideo).not.toBeNull();
        expect(secondVideo).not.toBe(firstVideo);

        secondVideo!.dispatchEvent(new Event('error'));
        await new Promise((r) => setTimeout(r, 30));
        expect(container.querySelector('[data-action="retry"]')).not.toBeNull();
        expect(failures).toHaveLength(1);
        expect(failures[0]).toEqual({ messageId: 77, documentId: 'v1' });
        expect(requests.filter((d) => d.messageId === 77)).toHaveLength(1);

        secondVideo!.dispatchEvent(new Event('error'));
        await new Promise((r) => setTimeout(r, 30));
        expect(requests.filter((d) => d.messageId === 77)).toHaveLength(1);

        window.removeEventListener('tg-download-document', onDoc);
        window.removeEventListener('tg-media-stream-failed', onFailed);
        window.removeEventListener('tg-media-stream-warm', onWarm);
        container.remove();
    });
    test('a retry completing while playback intent is on leaves loading and resumes the player', async () => {
        const requests: any[] = [];
        const onDoc = (e: Event) => requests.push((e as CustomEvent).detail);
        window.addEventListener('tg-download-document', onDoc);

        liveUrls = { 77: 'blob:first' };
        const container = mountLive();
        await settle();
        const video = container.querySelector('video') as HTMLVideoElement;
        expect(video).not.toBeNull();

        video.dispatchEvent(new Event('playing'));
        await settle();
        video.dispatchEvent(new Event('error'));
        await settle();

        const before = requests.length;
        const button = container.querySelector('[data-action="play-toggle"]') as HTMLElement;
        expect(button).not.toBeNull();
        button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        await settle();
        expect(requests.length).toBeGreaterThan(before);

        liveUrls = { 77: 'blob:second' };
        bumpLive();
        await settle();

        expect(video.autoplay).toBe(true);
        window.removeEventListener('tg-download-document', onDoc);
        container.remove();
    });
});
