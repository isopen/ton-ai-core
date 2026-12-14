/**
 * @jest-environment jsdom
 */
import { render } from '@ton-ai/atom';
import { HevcStoryMedia } from '../dist/components/hevc-story-media.js';

function h(type: any, props: Record<string, any> = {}, ...children: any[]): any {
    return { type, props: { ...props }, children: children.flat(), key: (props as any)?.key ?? null };
}

const settle = (ms = 30) => new Promise((r) => setTimeout(r, ms));

describe('HevcStoryMedia', () => {
    beforeAll(() => {
        (global as any).fetch = () => new Promise(() => {});
    });

    test('the audio element ending reports ended to the viewer', async () => {
        let ended = 0;
        const container = document.createElement('div');
        document.body.appendChild(container);
        const Probe: any = () => h(HevcStoryMedia as any, {
            url: 'blob:hevc',
            paused: true,
            videoRefCb: () => {},
            onReady: () => {},
            onUnavailable: () => {},
            onEnded: () => { ended += 1; },
            onDuration: () => {},
        });
        render(Probe, container);
        await settle();
        const video = container.querySelector('video');
        expect(video).not.toBeNull();
        video!.dispatchEvent(new Event('ended'));
        expect(ended).toBe(1);
        container.remove();
    });
});
