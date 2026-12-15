import { getLogger } from '@ton-ai/gram-debug';

const log = getLogger('hevc');

export type HevcWasmExports = {
    memory: WebAssembly.Memory;
    hevc_alloc: (len: number) => number;
    hevc_free: (ptr: number, len: number) => void;
    hevc_decoder_new: () => number;
    hevc_decoder_free: (handle: number) => void;
    hevc_push: (handle: number, ptr: number, len: number, mode: number, pts: bigint) => number;
    hevc_flush: (handle: number) => void;
    hevc_next: (handle: number) => number;
    hevc_width: (handle: number) => number;
    hevc_height: (handle: number) => number;
    hevc_frame_pts: (handle: number) => bigint;
    hevc_rgba_ptr: (handle: number) => number;
    hevc_rgba_len: (handle: number) => number;
    hevc_set_output: (handle: number, mode: number) => void;
    hevc_yuv_ptr: (handle: number) => number;
    hevc_yuv_len: (handle: number) => number;
    hevc_chroma_width: (handle: number) => number;
    hevc_chroma_height: (handle: number) => number;
};

export type HevcFrame = {
    width: number;
    height: number;
    pts: number;
    rgba?: Uint8Array;
    yuv?: Uint8Array;
    chromaWidth?: number;
    chromaHeight?: number;
};

export type HevcOutput = 'rgba' | 'yuv';

const PUSH_ANNEX_B = 0;
const PUSH_LENGTH_PREFIXED = 1;

let wasm: HevcWasmExports | null = null;
let initPromise: Promise<boolean> | null = null;
let wasmBinary: Uint8Array | null = null;

export function deinitHevcWasm(): void {
    wasm = null;
    initPromise = null;
}

export function isHevcWasmActive(): boolean {
    return wasm !== null;
}

export function getHevcWasmBinary(): Uint8Array | null {
    return wasmBinary ? wasmBinary.slice() : null;
}

export function initHevcWasm(binary?: Uint8Array): Promise<boolean> {
    if (wasm) return Promise.resolve(true);
    if (initPromise) return initPromise;
    initPromise = (async () => {
        try {
            if (!binary || binary.length === 0) throw new TypeError('hevc wasm binary is required');
            const source = binary as unknown as BufferSource;
            const { instance } = await WebAssembly.instantiate(source, {});
            wasm = instance.exports as unknown as HevcWasmExports;
            wasmBinary = new Uint8Array(binary);
            return true;
        } catch (e) {
            log.info('hevc wasm init failed: ' + (e instanceof Error ? e.message : String(e)).slice(0, 120));
            initPromise = null;
            return false;
        }
    })();
    return initPromise;
}

export class HevcVideoDecoder {
    private handle: number;
    private freed = false;
    private output: HevcOutput = 'rgba';

    private constructor(handle: number) {
        this.handle = handle;
    }

    static create(): HevcVideoDecoder | null {
        if (!wasm) return null;
        const handle = wasm.hevc_decoder_new();
        return handle ? new HevcVideoDecoder(handle) : null;
    }

    setOutput(mode: HevcOutput): void {
        this.output = mode;
        if (!wasm || this.freed) return;
        if (typeof wasm.hevc_set_output !== 'function') {
            this.output = 'rgba';
            return;
        }
        wasm.hevc_set_output(this.handle, mode === 'yuv' ? 1 : 0);
    }

    pushAnnexB(data: Uint8Array, ptsMs?: number): boolean {
        return this.push(data, PUSH_ANNEX_B, ptsMs);
    }

    pushLengthPrefixed(data: Uint8Array, ptsMs?: number): boolean {
        return this.push(data, PUSH_LENGTH_PREFIXED, ptsMs);
    }

    private push(data: Uint8Array, mode: number, ptsMs?: number): boolean {
        const w = wasm;
        if (!w || this.freed || data.length === 0) return false;
        const ptr = w.hevc_alloc(data.length);
        if (!ptr) return false;
        new Uint8Array(w.memory.buffer, ptr, data.length).set(data);
        const pts = typeof ptsMs === 'number' && Number.isFinite(ptsMs) ? BigInt(Math.round(ptsMs)) : -1n;
        const rc = w.hevc_push(this.handle, ptr, data.length, mode, pts);
        w.hevc_free(ptr, data.length);
        return rc === 0;
    }

    flush(): void {
        if (wasm && !this.freed) wasm.hevc_flush(this.handle);
    }

    next(): HevcFrame | null {
        const w = wasm;
        if (!w || this.freed) return null;
        if (w.hevc_next(this.handle) !== 1) return null;
        const width = w.hevc_width(this.handle);
        const height = w.hevc_height(this.handle);
        const pts = Number(w.hevc_frame_pts(this.handle));
        if (this.output === 'yuv' && typeof w.hevc_yuv_ptr === 'function') {
            const ptr = w.hevc_yuv_ptr(this.handle);
            const len = w.hevc_yuv_len(this.handle);
            return {
                width,
                height,
                pts,
                yuv: new Uint8Array(w.memory.buffer, ptr, len).slice(),
                chromaWidth: w.hevc_chroma_width(this.handle),
                chromaHeight: w.hevc_chroma_height(this.handle),
            };
        }
        const ptr = w.hevc_rgba_ptr(this.handle);
        const len = w.hevc_rgba_len(this.handle);
        return { width, height, pts, rgba: new Uint8Array(w.memory.buffer, ptr, len).slice() };
    }

    free(): void {
        if (this.freed) return;
        this.freed = true;
        wasm?.hevc_decoder_free(this.handle);
    }
}
