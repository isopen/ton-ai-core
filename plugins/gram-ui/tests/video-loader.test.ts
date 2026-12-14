/**
 * @jest-environment jsdom
 */
import { render } from '@ton-ai/atom';
import { VideoMessage } from '../dist/components/video-message.js';

function h(type: any, props: Record<string, any> = {}, ...children: any[]): any {
    return { type, props: { ...props }, children: children.flat(), key: (props as any)?.key ?? null };
}

function mountFresh(progress: number): HTMLElement {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const Comp: any = () => h(VideoMessage as any, {
        m: { id: 77, media: { document: { mime_type: 'video/mp4', size: 1000 } } },
        timeStr: '12:44',
        out: false,
        status: 'read',
        documentUrls: {},
        documentProgress: { 77: progress },
    });
    render(Comp, container);
    return container;
}

describe('video loader', () => {
    test('shows the ordinary spinner while the document loads', async () => {
        const c = mountFresh(30);
        await new Promise((r) => setTimeout(r, 50));
        expect(c.querySelector('.VideoPlayer__loader .Spinner')).not.toBeNull();
        c.remove();
    });

    test('spinner also shows at zero progress', async () => {
        const c = mountFresh(0);
        await new Promise((r) => setTimeout(r, 50));
        expect(c.querySelector('.VideoPlayer__loader .Spinner')).not.toBeNull();
        c.remove();
    });
});
