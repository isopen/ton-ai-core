import { getLogger } from '@ton-ai/gram-debug';

const log = getLogger('hevc');

export type HevcWasmExports = {
    memory?: WebAssembly.Memory;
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
    hevc_pending_count?: (handle: number) => number;
    hevc_pending_pts?: (handle: number) => bigint;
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

type ThreadedExports = HevcWasmExports & {
    __stack_pointer?: WebAssembly.Global;
    __wasm_init_tls?: (base: number) => void;
    hevc_set_thread_count?: (count: number) => void;
    hevc_thread_main?: (index: number) => void;
};

let wasm: HevcWasmExports | null = null;
let wasmMemory: WebAssembly.Memory | null = null;
let initPromise: Promise<boolean> | null = null;
let wasmBinary: Uint8Array | null = null;
let wasmModule: WebAssembly.Module | null = null;

export function deinitHevcWasm(): void {
    wasm = null;
    wasmMemory = null;
    initPromise = null;
    wasmBinary = null;
    wasmModule = null;
}

export function isHevcWasmActive(): boolean {
    return wasm !== null;
}

export function getHevcWasmBinary(): Uint8Array | null {
    return wasmBinary ? wasmBinary.slice() : null;
}

export function getHevcWasmModule(): WebAssembly.Module | null {
    return wasmModule;
}

async function instantiateModule(module: WebAssembly.Module): Promise<boolean> {
    const instance = await WebAssembly.instantiate(module, {});
    const exports = instance.exports as unknown as HevcWasmExports;
    wasm = exports;
    wasmMemory = exports.memory ?? null;
    wasmModule = module;
    return true;
}

export function initHevcWasmThreaded(
    module: WebAssembly.Module,
    memory: WebAssembly.Memory,
    stackTop: number,
    tlsBase: number,
    threads: number,
): Promise<boolean> {
    if (wasm) return Promise.resolve(true);
    if (initPromise) return initPromise;
    initPromise = (async () => {
        try {
            if (!(module instanceof WebAssembly.Module)) throw new TypeError('hevc wasm module is required');
            const instance = await WebAssembly.instantiate(module, { env: { memory } });
            const exports = instance.exports as unknown as ThreadedExports;
            if (!exports.__stack_pointer || typeof exports.__stack_pointer.value !== 'number') {
                throw new TypeError('threaded hevc wasm stack pointer missing');
            }
            exports.__stack_pointer.value = stackTop;
            if (typeof exports.__wasm_init_tls !== 'function') {
                throw new TypeError('threaded hevc wasm tls init missing');
            }
            exports.__wasm_init_tls(tlsBase);
            wasm = exports;
            wasmMemory = memory;
            wasmModule = module;
            if (typeof exports.hevc_set_thread_count === 'function') {
                exports.hevc_set_thread_count(threads);
            }
            return true;
        } catch (e) {
            log.info('hevc wasm threads init failed: ' + (e instanceof Error ? e.message : String(e)).slice(0, 120));
            wasm = null;
            wasmMemory = null;
            wasmModule = null;
            initPromise = null;
            return false;
        }
    })();
    return initPromise;
}

export function initHevcWasmModule(module: WebAssembly.Module): Promise<boolean> {
    if (wasm) return Promise.resolve(true);
    if (initPromise) return initPromise;
    initPromise = (async () => {
        try {
            if (!(module instanceof WebAssembly.Module)) throw new TypeError('hevc wasm module is required');
            return await instantiateModule(module);
        } catch (e) {
            log.info('hevc wasm init failed: ' + (e instanceof Error ? e.message : String(e)).slice(0, 120));
            initPromise = null;
            return false;
        }
    })();
    return initPromise;
}

export function initHevcWasm(binary?: Uint8Array): Promise<boolean> {
    if (wasm) return Promise.resolve(true);
    if (initPromise) return initPromise;
    initPromise = (async () => {
        try {
            if (wasmModule) return await instantiateModule(wasmModule);
            if (!binary || binary.length === 0) throw new TypeError('hevc wasm binary is required');
            wasmBinary = new Uint8Array(binary);
            const source = binary as unknown as BufferSource;
            const module = await WebAssembly.compile(source);
            return await instantiateModule(module);
        } catch (e) {
            log.info('hevc wasm init failed: ' + (e instanceof Error ? e.message : String(e)).slice(0, 120));
            initPromise = null;
            wasmBinary = null;
            wasmModule = null;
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
        const memory = wasmMemory;
        if (!w || !memory || this.freed || data.length === 0) return false;
        const ptr = w.hevc_alloc(data.length);
        if (!ptr) return false;
        new Uint8Array(memory.buffer, ptr, data.length).set(data);
        const pts = typeof ptsMs === 'number' && Number.isFinite(ptsMs) ? BigInt(Math.round(ptsMs)) : -1n;
        const rc = w.hevc_push(this.handle, ptr, data.length, mode, pts);
        w.hevc_free(ptr, data.length);
        return rc === 0;
    }

    flush(): void {
        if (wasm && !this.freed) wasm.hevc_flush(this.handle);
    }

    pendingCount(): number {
        const w = wasm;
        if (!w || this.freed || typeof w.hevc_pending_count !== 'function') return -1;
        return w.hevc_pending_count(this.handle);
    }

    pendingPts(): number {
        const w = wasm;
        if (!w || this.freed || typeof w.hevc_pending_pts !== 'function') return -1;
        return Number(w.hevc_pending_pts(this.handle));
    }

    supportsPendingView(): boolean {
        const w = wasm;
        return !!w && !this.freed && typeof w.hevc_pending_count === 'function' && typeof w.hevc_pending_pts === 'function';
    }

    nextView(): HevcFrame | null {
        const w = wasm;
        const memory = wasmMemory;
        if (!w || !memory || this.freed) return null;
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
                yuv: new Uint8Array(memory.buffer, ptr, len),
                chromaWidth: w.hevc_chroma_width(this.handle),
                chromaHeight: w.hevc_chroma_height(this.handle),
            };
        }
        const ptr = w.hevc_rgba_ptr(this.handle);
        const len = w.hevc_rgba_len(this.handle);
        return { width, height, pts, rgba: new Uint8Array(memory.buffer, ptr, len) };
    }

    next(): HevcFrame | null {
        const frame = this.nextView();
        if (!frame) return null;
        if (frame.yuv) return { ...frame, yuv: frame.yuv.slice() };
        if (frame.rgba) return { ...frame, rgba: frame.rgba.slice() };
        return frame;
    }

    free(): void {
        if (this.freed) return;
        this.freed = true;
        wasm?.hevc_decoder_free(this.handle);
    }
}
