/**
 * @jest-environment jsdom
 */
import { render } from '@ton-ai/atom';
import { VideoPlayer } from '../dist/components/video-player.js';

function h(type: any, props: Record<string, any> = {}, ...children: any[]): any {
    return { type, props: { ...props }, children: children.flat(), key: (props as any)?.key ?? null };
}

function mountPlayer(extra: Record<string, any> = {}): HTMLElement {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const Probe: any = () => h(VideoPlayer as any, {
        src: '/media/stream/test-video',
        posterUrl: 'blob:poster',
        className: 'VideoPlayer_test',
        ...extra,
    });
    render(Probe, container);
    return container;
}

describe('VideoPlayer', () => {
    test('blurred preview hides play while loading, then shows it and fades after playback starts', async () => {
        const c = mountPlayer();
        await new Promise((r) => setTimeout(r, 30));
        const loader = c.querySelector('.VideoPlayer__loader');
        const poster = c.querySelector('img.VideoPreview__backdrop');
        const video = c.querySelector('video') as HTMLVideoElement | null;
        expect(video).not.toBeNull();
        expect(loader).not.toBeNull();
        expect(loader!.querySelector('.Spinner')).not.toBeNull();
        expect(poster).not.toBeNull();
        expect(c.querySelector('.VideoPreview__play')).toBeNull();
        expect(c.querySelector('button.VideoPlayer__poster')).toBeNull();
        expect(poster!.getAttribute('style') || '').toContain('opacity:1');
        video!.dispatchEvent(new Event('loadeddata'));
        await new Promise((r) => setTimeout(r, 30));
        expect(c.querySelector('.VideoPlayer__loader')).toBeNull();
        expect(poster!.getAttribute('style') || '').toContain('opacity:1');
        expect(c.querySelector('.VideoPreview__play')).not.toBeNull();
        const posterBtn = c.querySelector('button.VideoPlayer__poster') as HTMLButtonElement | null;
        expect(posterBtn).not.toBeNull();
        posterBtn!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        await new Promise((r) => setTimeout(r, 30));
        expect(poster!.getAttribute('style') || '').toContain('opacity:0');
        expect(c.querySelector('.VideoPreview__play')).toBeNull();
        c.remove();
    });

    test('loader hides play button during waiting and while paused after start', async () => {
        const c = mountPlayer({ paused: false, durationHint: 100 });
        await new Promise((r) => setTimeout(r, 30));
        const video = c.querySelector('video') as HTMLVideoElement;
        video.dispatchEvent(new Event('loadeddata'));
        video.dispatchEvent(new Event('playing'));
        await new Promise((r) => setTimeout(r, 30));
        expect(c.querySelector('.VideoPlayer__loader')).toBeNull();
        video.dispatchEvent(new Event('waiting'));
        await new Promise((r) => setTimeout(r, 30));
        expect(c.querySelector('.VideoPlayer__loader')).not.toBeNull();
        expect(c.querySelector('.VideoPreview__play')).toBeNull();
        expect(c.querySelector('button.VideoPlayer__centerBtn')).toBeNull();
        c.remove();
    });

    test('captures the first video frame as blurred backdrop when no poster exists', async () => {
        const proto = HTMLCanvasElement.prototype as any;
        const originalGetContext = proto.getContext;
        const originalToDataURL = proto.toDataURL;
        proto.getContext = jest.fn(() => ({ drawImage: jest.fn() }));
        proto.toDataURL = jest.fn(() => 'data:image/jpeg;base64,frame');
        try {
            const c = mountPlayer({ posterUrl: undefined });
            await new Promise((r) => setTimeout(r, 30));
            expect(c.querySelector('.VideoPreview__fallback')).not.toBeNull();
            const video = c.querySelector('video') as HTMLVideoElement;
            Object.defineProperty(video, 'videoWidth', { value: 640, configurable: true });
            Object.defineProperty(video, 'videoHeight', { value: 360, configurable: true });
            video.dispatchEvent(new Event('loadeddata'));
            await new Promise((r) => setTimeout(r, 30));
            const poster = c.querySelector('img.VideoPreview__backdrop') as HTMLImageElement | null;
            expect(poster).not.toBeNull();
            expect(poster!.getAttribute('src')).toBe('data:image/jpeg;base64,frame');
            expect(poster!.getAttribute('style') || '').toContain('opacity:1');
            expect(proto.toDataURL).toHaveBeenCalled();
            c.remove();
        } finally {
            proto.getContext = originalGetContext;
            proto.toDataURL = originalToDataURL;
        }
    });

    test('error is reported once per source', async () => {
        let errors = 0;
        const c = mountPlayer({ onError: () => { errors++; } });
        await new Promise((r) => setTimeout(r, 30));
        const video = c.querySelector('video') as HTMLVideoElement;
        video.dispatchEvent(new Event('error'));
        video.dispatchEvent(new Event('error'));
        await new Promise((r) => setTimeout(r, 30));
        expect(errors).toBe(1);
        c.remove();
    });

    test('playing without a presented frame reports no-frame once', async () => {
        jest.useFakeTimers();
        const proto = HTMLVideoElement.prototype as any;
        const originalFrame = proto.requestVideoFrameCallback;
        const originalCancel = proto.cancelVideoFrameCallback;
        proto.requestVideoFrameCallback = () => 1;
        proto.cancelVideoFrameCallback = () => {};
        let noFrames = 0;
        try {
            const c = mountPlayer({ paused: false, onNoFrame: () => { noFrames++; } });
            jest.advanceTimersByTime(50);
            const video = c.querySelector('video') as HTMLVideoElement;
            expect(video).not.toBeNull();
            Object.defineProperty(video, 'paused', { value: false, configurable: true });
            Object.defineProperty(video, 'currentTime', { value: 1, configurable: true });
            jest.advanceTimersByTime(2600);
            expect(noFrames).toBe(1);
            jest.advanceTimersByTime(2600);
            expect(noFrames).toBe(1);
            c.remove();
        } finally {
            if (originalFrame === undefined) delete proto.requestVideoFrameCallback;
            else proto.requestVideoFrameCallback = originalFrame;
            if (originalCancel === undefined) delete proto.cancelVideoFrameCallback;
            else proto.cancelVideoFrameCallback = originalCancel;
            jest.useRealTimers();
        }
    });

    test('a stalled playback reports failure once', async () => {
        jest.useFakeTimers();
        let failures: string[] = [];
        try {
            const c = mountPlayer({ paused: false, stallTimeoutMs: 3000, onPlaybackFailed: (r: string) => { failures.push(r); } });
            jest.advanceTimersByTime(50);
            const video = c.querySelector('video') as HTMLVideoElement;
            expect(video).not.toBeNull();
            Object.defineProperty(video, 'paused', { value: false, configurable: true });
            Object.defineProperty(video, 'currentTime', { value: 0, configurable: true });
            video.dispatchEvent(new Event('loadeddata'));
            Object.defineProperty(video, 'currentTime', { value: 1, configurable: true });
            video.dispatchEvent(new Event('timeupdate'));
            jest.advanceTimersByTime(4200);
            expect(failures).toEqual(['stall']);
            jest.advanceTimersByTime(4200);
            expect(failures).toEqual(['stall']);
            c.remove();
        } finally {
            jest.useRealTimers();
        }
    });

    test('story variant never renders the initial play poster or loading overlay', async () => {
        const c = mountPlayer({ variant: 'story', paused: false });
        await new Promise((r) => setTimeout(r, 30));
        const video = c.querySelector('video') as HTMLVideoElement;
        expect(video).not.toBeNull();
        expect(c.querySelector('button.VideoPlayer__poster')).toBeNull();
        expect(c.querySelector('.VideoPlayer__loader')).toBeNull();
        expect(c.querySelector('button.VideoPlayer__centerBtn')).toBeNull();
        video.dispatchEvent(new Event('loadeddata'));
        video.dispatchEvent(new Event('playing'));
        await new Promise((r) => setTimeout(r, 30));
        expect(c.querySelector('button.VideoPlayer__poster')).toBeNull();
        expect(c.querySelector('.VideoPlayer__loader')).toBeNull();
        expect(c.querySelector('button.VideoPlayer__centerBtn')).toBeNull();
        c.remove();
    });

    test('unified chrome toggles play, seeks and reports mute', async () => {
        let toggles = 0;
        let seeks: number[] = [];
        let mutes: boolean[] = [];
        const c = mountPlayer({
            paused: true,
            showControls: true,
            showVolume: true,
            durationHint: 100,
            onTogglePlay: () => { toggles++; },
            onSeek: (t: number) => { seeks.push(t); },
            onMutedChange: (m: boolean) => { mutes.push(m); },
        });
        await new Promise((r) => setTimeout(r, 30));
        expect(c.querySelector('button.VideoPlayer__poster')).toBeNull();
        (c.querySelector('video') as HTMLVideoElement).dispatchEvent(new Event('loadeddata'));
        await new Promise((r) => setTimeout(r, 30));
        const poster = c.querySelector('button.VideoPlayer__poster') as HTMLButtonElement | null;
        expect(poster).not.toBeNull();
        poster!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        expect(toggles).toBe(1);

        const barBtn = c.querySelector('button[data-action="play-toggle"]') as HTMLButtonElement | null;
        expect(barBtn).not.toBeNull();
        barBtn!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        expect(toggles).toBe(2);

        const seek = c.querySelector('.VideoPlayer__seek') as HTMLElement | null;
        expect(seek).not.toBeNull();
        seek!.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 16, right: 200, bottom: 16, x: 0, y: 0, toJSON: () => ({}) } as DOMRect);
        seek!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 100 }));
        expect(seeks.length).toBe(1);
        expect(seeks[0]).toBeCloseTo(50);

        const muteBtn = c.querySelector('button[data-action="mute"]') as HTMLButtonElement | null;
        expect(muteBtn).not.toBeNull();
        muteBtn!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        expect(mutes).toEqual([true]);
        c.remove();
    });
});
