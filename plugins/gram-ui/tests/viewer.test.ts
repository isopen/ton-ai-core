/**
 * @jest-environment jsdom
 */

import { render } from '@ton-ai/atom';
import { setScope } from '@ton-ai/gram-debug';
import { MediaViewer } from '../dist/components/media-viewer.js';

function h(type: any, props: Record<string, any> = {}, ...children: any[]): any {
    return { type, props: { ...props }, children: [], key: (props as any)?.key ?? null };
}

function mount(node: any): HTMLElement {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const Comp: any = () => node;
    render(Comp, container);
    return container;
}

const photoItem = {
    kind: 'photo',
    m: null,
    image: {
        id: 'v1', width: 800, height: 600,
        thumbnail: { url: '' },
        medium: { url: 'https://x/m.jpg' },
        original: { url: 'https://x/o.jpg' },
    },
};

describe('MediaViewer fullscreen exits', () => {
    test('no close button, backdrop click closes, content click keeps open', async () => {
        const seen: string[] = [];
        const c = mount(h(MediaViewer as any, { items: [photoItem], index: 0, onClose: () => { seen.push('close'); } }));
        await new Promise((r) => setTimeout(r, 30));
        expect(c.querySelector('.MediaViewer__close')).toBeNull();
        expect(c.querySelector('.MediaViewer__backdrop')).toBeTruthy();
        (c.querySelector('.MediaViewer__container') as HTMLElement).click();
        await new Promise((r) => setTimeout(r, 30));
        expect(seen).toEqual([]);
        (c.querySelector('.MediaViewer__backdrop') as HTMLElement).click();
        await new Promise((r) => setTimeout(r, 30));
        expect(seen).toEqual(['close']);
    });

    test('escape closes', async () => {
        const seen: string[] = [];
        mount(h(MediaViewer as any, { items: [photoItem], index: 0, onClose: () => { seen.push('close'); } }));
        await new Promise((r) => setTimeout(r, 30));
        window.dispatchEvent(new (window as any).KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        await new Promise((r) => setTimeout(r, 30));
        expect(seen).toEqual(['close']);
    });
});

describe('MediaViewer fullscreen source indicator', () => {
    beforeAll(() => setScope('gram-ui:media-source-badge', { enabled: true }));

    function mountLive(props: Record<string, any>): HTMLElement {
        const container = document.createElement('div');
        document.body.appendChild(container);
        const Comp: any = () => h(MediaViewer as any, props);
        render(Comp, container);
        return container;
    }

    test('fullscreen photo shows source, format and loaded detail', async () => {
        const m = {
            id: 501,
            media: {
                _: 'messageMediaPhoto',
                photo: {
                    id: 'p501',
                    sizes: [{ _: 'photoSize', type: 'x', w: 800, h: 600, url: 'blob:photo501', size: 2048 }],
                },
            },
        };
        const url = 'blob:photo501';
        const item = {
            kind: 'photo',
            m,
            image: {
                id: 'p501', width: 800, height: 600,
                thumbnail: { url }, medium: { url }, original: { url },
                maxSizeDownloaded: true,
            },
        };
        const c = mountLive({
            items: [item], index: 0, photoSources: { 501: 'memory' }, documentSources: {}, onClose: () => { },
        });
        await new Promise((r) => setTimeout(r, 30));
        const badge = c.querySelector('.MediaViewer__sourceBadge') as HTMLElement | null;
        expect(badge).not.toBeNull();
        expect(badge!.getAttribute('data-source')).toBe('memory');
        expect(badge!.textContent).toBe('in-memory · jpeg');
        expect(badge!.getAttribute('title')).toContain('image/jpeg');
        expect(badge!.getAttribute('title')).toContain('800×600');
        expect(badge!.getAttribute('title')).toContain('loaded');
        c.remove();
    });

    test('fullscreen video shows stream badge and codec detail until ready', async () => {
        const m = {
            id: 502,
            media: {
                _: 'messageMediaDocument',
                document: {
                    _: 'document', id: 'v502', mime_type: 'video/mp4', size: 5242880,
                    attributes: [{ _: 'documentAttributeVideo', w: 720, h: 1280, duration: 12, video_codec: 'hevc' }],
                },
            },
        };
        const c = mountLive({
            items: [{ kind: 'video', m, thumbUrl: '' }],
            index: 0,
            documentUrls: { 502: '/media/stream/token' },
            photoSources: {},
            documentSources: {},
            onClose: () => { },
        });
        await new Promise((r) => setTimeout(r, 30));
        const badge = c.querySelector('.MediaViewer__sourceBadge') as HTMLElement | null;
        expect(badge).not.toBeNull();
        expect(badge!.getAttribute('data-source')).toBe('stream');
        expect(badge!.textContent).toBe('stream · mp4');
        expect(badge!.getAttribute('title')).toContain('hvc1/mp4');
        expect(badge!.getAttribute('title')).toContain('loading');
        const video = c.querySelector('video') as HTMLVideoElement | null;
        expect(video).not.toBeNull();
        video!.dispatchEvent(new Event('canplay'));
        await new Promise((r) => setTimeout(r, 40));
        const readyBadge = c.querySelector('.MediaViewer__sourceBadge') as HTMLElement | null;
        expect(readyBadge!.getAttribute('title')).toContain('loaded');
        expect(readyBadge!.getAttribute('title')).not.toContain('loading');
        c.remove();
    });
});

describe('MediaViewer fullscreen video download', () => {
    beforeAll(() => setScope('gram-ui:media-source-badge', { enabled: true }));

    function mountLive(props: Record<string, any>): HTMLElement {
        const container = document.createElement('div');
        document.body.appendChild(container);
        const Comp: any = () => h(MediaViewer as any, props);
        render(Comp, container);
        return container;
    }

    test('video download sits next to the badge and downloads the playing stream', async () => {
        const clicks: Array<{ href: string | null; download: string | null }> = [];
        const spy = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
            clicks.push({ href: this.getAttribute('href'), download: this.getAttribute('download') });
        });
        try {
            const m = {
                id: 503,
                media: {
                    _: 'messageMediaDocument',
                    document: {
                        _: 'document', id: 'v503', mime_type: 'video/mp4', size: 1048576,
                        attributes: [
                            { _: 'documentAttributeFilename', file_name: 'Holiday.mov' },
                            { _: 'documentAttributeVideo', w: 720, h: 1280, duration: 12 },
                        ],
                    },
                },
            };
            const c = mountLive({
                items: [{ kind: 'video', m, thumbUrl: '' }],
                index: 0,
                documentUrls: { 503: '/media/stream/token' },
                photoSources: {},
                documentSources: {},
                onClose: () => { },
            });
            await new Promise((r) => setTimeout(r, 30));
            const controls = c.querySelector('.MediaViewer__controls') as HTMLElement;
            const badge = controls.querySelector('.MediaViewer__sourceBadge');
            const button = controls.querySelector('.MediaViewer__download') as HTMLButtonElement;
            expect(badge).not.toBeNull();
            expect(button).not.toBeNull();
            expect(button.previousElementSibling).toBe(badge);
            expect(button.disabled).toBe(false);
            expect(button.getAttribute('data-format')).toBe('mp4');
            expect(button.getAttribute('data-filename')).toBe('Holiday.mp4');
            button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
            expect(clicks).toEqual([{ href: '/media/stream/token', download: 'Holiday.mp4' }]);
            c.remove();
        } finally {
            spy.mockRestore();
        }
    });

    test('photo viewer has no video download button', async () => {
        const c = mountLive({ items: [photoItem], index: 0, onClose: () => { } });
        await new Promise((r) => setTimeout(r, 30));
        expect(c.querySelector('.MediaViewer__download')).toBeNull();
        c.remove();
    });
});
