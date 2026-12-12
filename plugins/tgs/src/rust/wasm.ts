import { getLogger } from '@ton-ai/gram-debug';
import type { ParsedAnimation } from '../ts/types.js';
import { LayerType } from '../ts/types.js';
import { decodeAnimation } from '../ts/bridge.js';

const log = getLogger('tgs-rust');

export type TgsWasmRender = {
    render: (frame: number, w: number, h: number) => void;
    renderStraight?: (frame: number, w: number, h: number) => void;
    frame_bytes: (frame: number, w: number, h: number) => Uint8Array;
    frame_bytes_straight?: (frame: number, w: number, h: number) => Uint8Array;
    data_ptr: () => number;
    data_len: () => number;
    in_frame: () => number;
    out_frame: () => number;
    frame_count: () => number;
    free?: () => void;
};

export type TgsWasmRenderClass = {
    new (json: string, w: number, h: number, key?: string): TgsWasmRender;
};

type TgsWasmModule = {
    parse_tgs_json: (json: string, key: string | null | undefined, cache: boolean) => string;
    parse_tgs_binary?: (json: string, key: string | null | undefined, cache: boolean) => Uint8Array;
    TgsRender?: TgsWasmRenderClass;
};

let wasmModule: TgsWasmModule | null = null;
let wasmSimd = false;
let initPromise: Promise<boolean> | null = null;
let generation = 0;
let loggingEnabled = false;

export function enableTgsWasmLogging(v: boolean): void {
    loggingEnabled = v;
}

export function deinitTgsWasm(): void {
    generation += 1;
    const mod: any = wasmModule;
    if (mod && typeof mod.invalidate === 'function') {
        try { mod.invalidate(); } catch {}
    }
    wasmModule = null;
    wasmSimd = false;
    initPromise = null;
}

export function isTgsWasmActive(): boolean {
    return wasmModule !== null;
}

export function isTgsWasmSimd(): boolean {
    return wasmModule !== null && wasmSimd;
}

const SIMD_PROBE = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 1, 123, 0]);

export function isWasmSimdSupported(): boolean {
    try {
        return WebAssembly.validate(SIMD_PROBE);
    } catch {
        return false;
    }
}

async function importTgsModule(): Promise<any> {
    const raw: any = await import('./wasm/tgs_wasm.js');
    const mod: any =
        typeof raw?.parse_tgs_json === 'function'
            ? raw
            : typeof raw?.default?.parse_tgs_json === 'function'
                ? raw.default
                : null;
    if (!mod) throw new TypeError('tgs_wasm module shape not recognized');
    let def: any = mod.default;
    let depth = 0;
    while (typeof def !== 'function' && def && typeof def === 'object' && def !== mod && depth < 3) {
        def = def.default;
        depth += 1;
    }
    const initFn: any = typeof def === 'function' ? def : (typeof mod.__wbg_init === 'function' ? mod.__wbg_init : null);
    if (typeof initFn !== 'function') throw new TypeError('tgs_wasm init export not found');
    return { mod, initFn };
}

async function activate(wasmBinary?: Uint8Array, gen = generation): Promise<boolean> {
    const { mod, initFn } = await importTgsModule();
    if (wasmBinary && wasmBinary.length > 0) {
        try {
            await initFn({ module_or_path: wasmBinary });
        } catch {
            await initFn(wasmBinary);
        }
    } else {
        await initFn();
    }
    if (gen !== generation) return false;
    wasmModule = mod;
    wasmSimd = isWasmSimdSupported();
    if (loggingEnabled) log.info('tgs-rust WASM active (parse backend, simd128)');
    else log.info('tgs-rust WASM active (per-op logs off, simd128). Enable: enableTgsWasmLogging(true)');
    return true;
}

export function initTgsWasm(wasmBinary?: Uint8Array): Promise<boolean> {
    if (wasmModule) return Promise.resolve(true);
    if (initPromise) return initPromise;
    const gen = generation;
    initPromise = (async () => {
        try {
            return await activate(wasmBinary, gen);
        } catch (e) {
            log.info('tgs-rust WASM init failed, falling back to TS parser: ' + (e instanceof Error ? e.message : String(e)).slice(0, 120));
            initPromise = null;
            return false;
        }
    })();
    return initPromise;
}

export function wasmParseTgs(json: string, key?: string, cache?: boolean): ParsedAnimation | null {
    if (!wasmModule) return null;
    try {
        if (typeof wasmModule.parse_tgs_binary === 'function') {
            const bytes = wasmModule.parse_tgs_binary(json, key ?? null, cache === true);
            const decoded = decodeAnimation(bytes);
            if (decoded) return decoded;
            log.info('tgs-rust binary decode failed, falling back to json bridge');
        }
        const raw = wasmModule.parse_tgs_json(json, key ?? null, cache === true);
        return JSON.parse(raw) as ParsedAnimation;
    } catch (e) {
        log.info('tgs-rust parse failed (' + (e instanceof Error ? e.message : String(e)).slice(0, 120) + '), retrying with TS parser');
        return null;
    }
}

export function getWasmTgsRenderClass(): TgsWasmRenderClass | null {
    const cls = wasmModule?.TgsRender;
    return typeof cls === 'function' ? cls : null;
}

export function isTgsNativeRenderActive(): boolean {
    return getWasmTgsRenderClass() !== null;
}

export function wasmCreateTgsRender(json: string, w: number, h: number, key?: string): TgsWasmRender | null {
    const Cls = getWasmTgsRenderClass();
    if (!Cls) return null;
    try {
        return new Cls(json, w, h, key);
    } catch (e) {
        log.info('tgs-rust render create failed (' + (e instanceof Error ? e.message : String(e)).slice(0, 120) + ')');
        return null;
    }
}

export function tgsWasmRenderSupports(anim: ParsedAnimation): boolean {
    const okLayers = (layers: readonly { type: number; refId?: string }[] | undefined): boolean => {
        if (!layers) return true;
        for (const l of layers) {
            if (l.type === LayerType.Text || l.type === LayerType.Image) return false;
            if (l.type === LayerType.Precomp) {
                const sub = anim.assets?.find((a) => a.id === l.refId)?.layers;
                if (sub && !okLayers(sub)) return false;
            }
        }
        return true;
    };
    try {
        return okLayers(anim.layers);
    } catch {
        return false;
    }
}

export function wasmRenderTgsFrameBytes(json: string, frame: number, w: number, h: number): Uint8Array | null {
    const inst = wasmCreateTgsRender(json, w, h);
    if (!inst) return null;
    try {
        return inst.frame_bytes(frame, w, h);
    } catch (e) {
        log.info('tgs-rust render frame failed (' + (e instanceof Error ? e.message : String(e)).slice(0, 120) + ')');
        return null;
    } finally {
        inst.free?.();
    }
}
