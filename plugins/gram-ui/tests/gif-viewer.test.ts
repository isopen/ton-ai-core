/**
 * @jest-environment jsdom
 */
import { render } from '@ton-ai/atom';
import { GifPlayer } from '../dist/components/gif-player.js';
import { setScope } from '@ton-ai/gram-debug';

function h(type: any, props: Record<string, any> = {}, ...children: any[]): any {
    return { type, props: { ...props }, children: children.flat(), key: (props as any)?.key ?? null };
}

const videoDoc = {
    _: 'document',
    id: 'g1',
    mime_type: 'video/mp4',
    attributes: [{ _: 'documentAttributeAnimated' }, { _: 'documentAttributeVideo', w: 320, h: 240 }],
};
const videoMsg = { id: 101, media: { _: 'messageMediaDocument', document: videoDoc } };

const imgDoc = {
    _: 'document',
    id: 'g2',
    mime_type: 'image/gif',
    attributes: [{ _: 'documentAttributeAnimated' }],
};
const imgMsg = { id: 102, media: { _: 'messageMediaDocument', document: imgDoc } };

describe('gif fullscreen', () => {
    test('video gif click opens viewer video item', async () => {
        const seen: any[] = [];
        const Probe: any = () => h(GifPlayer as any, {
            m: videoMsg,
            documentUrls: { 101: 'blob:gif1' },
            onOpenViewer: (item: any) => { seen.push(item); },
        });
        const container = document.createElement('div');
        document.body.appendChild(container);
        render(Probe, container);
        await new Promise((r) => setTimeout(r, 30));
        const video = container.querySelector('video') as HTMLVideoElement | null;
        expect(video).not.toBeNull();
        video!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        await new Promise((r) => setTimeout(r, 20));
        expect(seen.length).toBe(1);
        expect(seen[0].kind).toBe('video');
        expect(seen[0].m).toBe(videoMsg);
        document.body.removeChild(container);
    });

    test('static gif click opens viewer photo item', async () => {
        const seen: any[] = [];
        const Probe: any = () => h(GifPlayer as any, {
            m: imgMsg,
            documentUrls: { 102: 'blob:gif2' },
            onOpenViewer: (item: any) => { seen.push(item); },
        });
        const container = document.createElement('div');
        document.body.appendChild(container);
        render(Probe, container);
        await new Promise((r) => setTimeout(r, 30));
        const img = container.querySelector('img.tgui-media-gif') as HTMLImageElement | null;
        expect(img).not.toBeNull();
        img!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        await new Promise((r) => setTimeout(r, 20));
        expect(seen.length).toBe(1);
        expect(seen[0].kind).toBe('photo');
        expect(seen[0].image.original.url).toBe('blob:gif2');
        document.body.removeChild(container);
    });

    test('streamed gif shows the red stream label badge', async () => {
        setScope('gram-ui:media-source-badge', { enabled: true });
        const Probe: any = () => h(GifPlayer as any, {
            m: videoMsg,
            documentUrls: { 101: '/media/stream/gif-token' },
            documentSources: { 101: 'home-server' },
        });
        const container = document.createElement('div');
        document.body.appendChild(container);
        render(Probe, container);
        await new Promise((r) => setTimeout(r, 30));
        const badge = container.querySelector('.tgui-media-source-badge') as HTMLElement;
        expect(badge).not.toBeNull();
        expect(badge.textContent).toBe('stream · mp4');
        expect(badge.getAttribute('style') || '').toContain('background:#ef4444');
        expect(badge.getAttribute('title')).toBe('stream · video/mp4 · 320×240 · loaded');
        document.body.removeChild(container);
    });

    test('no handler keeps play toggle without viewer', async () => {
        const Probe: any = () => h(GifPlayer as any, { m: videoMsg, documentUrls: { 101: 'blob:gif1' } });
        const container = document.createElement('div');
        document.body.appendChild(container);
        render(Probe, container);
        await new Promise((r) => setTimeout(r, 30));
        const video = container.querySelector('video') as HTMLVideoElement | null;
        expect(video).not.toBeNull();
        expect(() => video!.dispatchEvent(new MouseEvent('click', { bubbles: true }))).not.toThrow();
        document.body.removeChild(container);
    });
});

describe('gif video download', () => {
    beforeAll(() => setScope('gram-ui:media-source-badge', { enabled: true }));

    test('video gif shows download next to the badge and uses the playing stream', async () => {
        const clicks: Array<{ href: string | null; download: string | null }> = [];
        const spy = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
            clicks.push({ href: this.getAttribute('href'), download: this.getAttribute('download') });
        });
        try {
            const Probe: any = () => h(GifPlayer as any, {
                m: videoMsg,
                documentUrls: { 101: '/media/stream/gif-token' },
                documentSources: { 101: 'home-server' },
            });
            const container = document.createElement('div');
            document.body.appendChild(container);
            render(Probe, container);
            await new Promise((r) => setTimeout(r, 30));
            const controls = container.querySelector('.tgui-media-controls') as HTMLElement;
            const badge = controls.querySelector('.tgui-media-source-badge');
            const button = controls.querySelector('.tgui-media-download') as HTMLButtonElement;
            expect(badge).not.toBeNull();
            expect(button).not.toBeNull();
            expect(button.previousElementSibling).toBe(badge);
            expect(button.getAttribute('data-format')).toBe('mp4');
            expect(button.getAttribute('data-filename')).toBe('animation.mp4');
            button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
            expect(clicks).toEqual([{ href: '/media/stream/gif-token', download: 'animation.mp4' }]);
            document.body.removeChild(container);
        } finally {
            spy.mockRestore();
        }
    });

    test('static image gif has no video download button', async () => {
        const Probe: any = () => h(GifPlayer as any, {
            m: imgMsg,
            documentUrls: { 102: 'blob:gif2' },
        });
        const container = document.createElement('div');
        document.body.appendChild(container);
        render(Probe, container);
        await new Promise((r) => setTimeout(r, 30));
        expect(container.querySelector('.tgui-media-download')).toBeNull();
        document.body.removeChild(container);
    });
});
