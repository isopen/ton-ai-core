import { initHevcWasm } from '@ton-ai/hevc';
import { HevcWorkerCore } from './hevc-worker-core.js';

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

const schedulePump = () => {
    if (pumpScheduled) return;
    pumpScheduled = true;
    setTimeout(() => {
        pumpScheduled = false;
        core.setClock(latestClock);
    }, 0);
};

scope.onmessage = (event: MessageEvent) => {
    const msg = event.data;
    if (!msg) return;
    if (msg.type === 'open') {
        if (!wasmReady) wasmReady = initHevcWasm(new Uint8Array(msg.wasm));
        wasmReady.then((ok) => {
            if (!ok) {
                scope.postMessage({ type: 'failed' });
                return;
            }
            ready = true;
            core.openStream(msg.output === 'yuv' ? 'yuv' : 'rgba');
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
        wasmReady = null;
        ready = false;
        queued = [];
        endQueued = false;
    }
};
