import { initHevcWasm, initHevcWasmModule, initHevcWasmThreaded } from '@ton-ai/hevc';
import type { HevcFrame, HevcOutput } from '@ton-ai/hevc';
import { HevcWorkerCore } from './hevc-worker-core.js';
import { YuvCanvasRenderer } from './yuv-canvas.js';

const scope = self as unknown as {
    postMessage: (msg: any, transfer?: Transferable[]) => void;
    onmessage: ((event: MessageEvent) => void) | null;
};

const core = new HevcWorkerCore((msg, transfer) => scope.postMessage(msg, transfer || []));
let wasmReady: Promise<boolean> | null = null;
let ready = false;
let queued: ArrayBuffer[] = [];
let endQueued = false;
let latestClock = 0;
let pumpScheduled = false;
let canvasTarget: OffscreenCanvas | null = null;
let canvasRenderer: YuvCanvasRenderer | null = null;
let canvasContext: OffscreenCanvasRenderingContext2D | null = null;
let canvasOutput: HevcOutput | null = null;

const drawToCanvas = (frame: HevcFrame): void => {
    if (canvasRenderer && frame.yuv && frame.chromaWidth && frame.chromaHeight) {
        if (canvasTarget && (canvasTarget.width !== frame.width || canvasTarget.height !== frame.height)) {
            canvasTarget.width = frame.width;
            canvasTarget.height = frame.height;
        }
        canvasRenderer.draw({
            width: frame.width,
            height: frame.height,
            yuv: frame.yuv,
            chromaWidth: frame.chromaWidth,
            chromaHeight: frame.chromaHeight,
        });
        return;
    }
    if (!canvasContext || !frame.rgba) return;
    const canvas = canvasContext.canvas;
    if (canvas.width !== frame.width || canvas.height !== frame.height) {
        canvas.width = frame.width;
        canvas.height = frame.height;
    }
    const buffer = frame.rgba.buffer;
    let pixels: Uint8ClampedArray<ArrayBuffer>;
    if (buffer instanceof ArrayBuffer) {
        pixels = new Uint8ClampedArray(buffer, frame.rgba.byteOffset, frame.rgba.byteLength);
    } else {
        pixels = new Uint8ClampedArray(new ArrayBuffer(frame.rgba.byteLength));
        pixels.set(frame.rgba);
    }
    canvasContext.putImageData(new ImageData(pixels, frame.width, frame.height), 0, 0);
};

const releaseCanvas = (): void => {
    canvasRenderer?.dispose();
    canvasTarget = null;
    canvasRenderer = null;
    canvasContext = null;
    canvasOutput = null;
    core.setPresenter(null);
};

const schedulePump = () => {
    if (pumpScheduled) return;
    pumpScheduled = true;
    setTimeout(() => {
        pumpScheduled = false;
        core.setClock(latestClock);
    }, 0);
};

const openCanvas = (canvas: OffscreenCanvas): boolean => {
    canvasTarget = canvas;
    canvasRenderer = YuvCanvasRenderer.create(canvas);
    if (!canvasRenderer) {
        try {
            canvasContext = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D | null;
        } catch {
            canvasContext = null;
        }
    }
    if (!canvasRenderer && !canvasContext) {
        canvasOutput = null;
        return false;
    }
    canvasOutput = canvasRenderer ? 'yuv' : 'rgba';
    core.setPresenter(drawToCanvas);
    scope.postMessage({ type: 'render', mode: canvasRenderer ? 'webgl-yuv' : '2d-rgba' });
    return true;
};

scope.onmessage = (event: MessageEvent) => {
    const msg = event.data;
    if (!msg) return;
    if (msg.type === 'open') {
        let output: HevcOutput = msg.output === 'yuv' ? 'yuv' : 'rgba';
        if (msg.canvas) {
            if (!openCanvas(msg.canvas)) {
                scope.postMessage({ type: 'failed' });
                return;
            }
            output = canvasOutput || 'rgba';
        }
        if (!wasmReady) {
            const source = msg.wasm;
            if (msg.wasmMemory) {
                wasmReady = initHevcWasmThreaded(
                    source as WebAssembly.Module,
                    msg.wasmMemory as WebAssembly.Memory,
                    Number(msg.stackTop) || 0,
                    Number(msg.tlsBase) || 0,
                    Number(msg.threads) || 1,
                );
            } else if (source instanceof WebAssembly.Module) {
                wasmReady = initHevcWasmModule(source);
            } else if (source instanceof ArrayBuffer) {
                wasmReady = initHevcWasm(new Uint8Array(source));
            } else {
                wasmReady = Promise.resolve(false);
            }
        }
        wasmReady.then((ok) => {
            if (!ok) {
                scope.postMessage({ type: 'failed' });
                return;
            }
            ready = true;
            core.openStream(output);
            for (const bytes of queued) core.append(new Uint8Array(bytes));
            queued = [];
            if (endQueued) {
                endQueued = false;
                core.end();
            }
        });
    } else if (msg.type === 'chunk') {
        if (!ready) {
            queued.push(msg.bytes);
            return;
        }
        core.append(new Uint8Array(msg.bytes));
    } else if (msg.type === 'end') {
        if (!ready) {
            endQueued = true;
            return;
        }
        core.end();
    } else if (msg.type === 'clock') {
        latestClock = msg.ms;
        schedulePump();
    } else if (msg.type === 'playing') {
        core.setPlaying(!!msg.value);
    } else if (msg.type === 'seek') {
        core.seek(msg.ms);
    } else if (msg.type === 'close') {
        core.close();
        releaseCanvas();
        wasmReady = null;
        ready = false;
        queued = [];
        endQueued = false;
        scope.postMessage({ type: 'closed' });
    }
};
