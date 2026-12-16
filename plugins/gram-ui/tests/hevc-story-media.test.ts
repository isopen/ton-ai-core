/**
 * @jest-environment jsdom
 */
import { readFileSync } from 'fs';
import { join } from 'path';
import { render } from '@ton-ai/atom';
import { initHevcWasm } from '@ton-ai/hevc';
import { HevcStoryMedia } from '../dist/components/hevc-story-media.js';

function h(type: any, props: Record<string, any> = {}, ...children: any[]): any {
    return { type, props: { ...props }, children: children.flat(), key: (props as any)?.key ?? null };
}

const settle = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const wasmBinary = readFileSync(join(process.cwd(), 'plugins/hevc/src/rust/wasm/hevc_wasm.wasm'));

describe('HevcStoryMedia', () => {
    const originalFetch = (global as any).fetch;
    const originalWorker = (global as any).Worker;

    beforeAll(async () => {
        expect(await initHevcWasm(wasmBinary)).toBe(true);
    });

    afterEach(() => {
        (global as any).fetch = originalFetch;
        (global as any).Worker = originalWorker;
        document.body.innerHTML = '';
        jest.restoreAllMocks();
    });

    test('the audio element ending reports ended to the viewer', async () => {
        (global as any).fetch = () => new Promise(() => {});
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

    test('reports hidden audio playing state changes', async () => {
        (global as any).fetch = () => new Promise(() => {});
        const states: boolean[] = [];
        const container = document.createElement('div');
        document.body.appendChild(container);
        const Probe: any = () => h(HevcStoryMedia as any, {
            url: 'blob:hevc',
            paused: true,
            videoRefCb: () => {},
            onReady: () => {},
            onUnavailable: () => {},
            onEnded: () => {},
            onDuration: () => {},
            onPlayingChange: (playing: boolean) => { states.push(playing); },
        });
        render(Probe, container);
        await settle();
        const video = container.querySelector('video');
        expect(video).not.toBeNull();
        video!.dispatchEvent(new Event('playing'));
        video!.dispatchEvent(new Event('pause'));
        video!.dispatchEvent(new Event('waiting'));
        video!.dispatchEvent(new Event('playing'));
        video!.dispatchEvent(new Event('ended'));
        expect(states).toEqual([true, false, false, true, false]);
        container.remove();
    });

    test('batches stream chunks and holds audio until the first frame is drawn', async () => {
        const chunkSize = 64 * 1024;
        const totalChunks = 8;
        const sent: any[] = [];
        class FakeWorker {
            onmessage: ((e: any) => void) | null = null;
            onerror: ((e: any) => void) | null = null;
            onmessageerror: (() => void) | null = null;
            constructor() { }
            postMessage(msg: any) { sent.push(msg); }
            terminate() { }
            emit(data: any) { this.onmessage?.({ data } as any); }
        }
        const workers: FakeWorker[] = [];
        (global as any).Worker = class extends FakeWorker {
            constructor() {
                super();
                workers.push(this);
            }
        };
        let reads = 0;
        (global as any).fetch = () => Promise.resolve({
            body: {
                getReader: () => ({
                    read: async () => {
                        if (reads >= totalChunks) return { done: true, value: undefined };
                        reads += 1;
                        return { done: false, value: new Uint8Array(chunkSize) };
                    },
                    cancel: async () => { },
                }),
            },
        });
        const play = jest.spyOn(window.HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve());
        jest.spyOn(window.HTMLMediaElement.prototype, 'pause').mockImplementation(() => { });
        jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((type: any) => {
            if (type === '2d') return { putImageData: () => { } } as any;
            return null;
        });
        (global as any).ImageData = class { constructor(public data: any, public width: number, public height: number) { } };
        let rafQueue: Array<(ts: number) => void> = [];
        jest.spyOn(window, 'requestAnimationFrame').mockImplementation((cb: any) => {
            rafQueue.push(cb);
            return rafQueue.length;
        });
        jest.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => { });

        let ready = 0;
        const container = document.createElement('div');
        document.body.appendChild(container);
        const Probe: any = () => h(HevcStoryMedia as any, {
            url: 'blob:stream',
            paused: false,
            videoRefCb: () => {},
            onReady: () => { ready += 1; },
            onUnavailable: () => {},
            onEnded: () => {},
            onDuration: () => {},
        });
        render(Probe, container);
        await settle(80);

        const chunkMessages = sent.filter((m) => m.type === 'chunk');
        expect(chunkMessages.length).toBeGreaterThan(0);
        expect(chunkMessages.length).toBeLessThan(totalChunks);
        expect(play).not.toHaveBeenCalled();
        expect(ready).toBe(0);

        const worker = workers[0];
        expect(worker).toBeTruthy();
        worker.emit({ type: 'frame', pts: 0, width: 2, height: 2, rgba: new Uint8Array(16) });
        for (let i = 0; i < 4; i += 1) {
            const queued = rafQueue;
            rafQueue = [];
            for (const cb of queued) cb(performance.now());
            await settle(10);
        }

        expect(ready).toBe(1);
        expect(play).toHaveBeenCalled();
    });
});
