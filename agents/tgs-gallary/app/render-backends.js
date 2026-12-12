import initTgs, { TgsRender, getMemory, recycle as recycleTgs } from './vendor/tgs/tgs_wasm.js';
import initTgsC, { TgsRender as TgsRenderC, getMemory as getMemoryC, getExports as getExportsC, recycle as recycleTgsC } from './vendor/tgs-c/tgs_wasm.js';
import { WASM_CACHE_KEY, WASM_C_CACHE_KEY, WASM_C_SHA256, WASM_SHA256 } from './wasm-identity.js';
import { setBackendInfo } from './backend-info.js';

export function frameFor(backend, first, local) {
    return backend === 'tlottie' ? local : first + local;
}

let tgsReady = null;
let tgsCReady = null;
let tgsBytesCache = null;
let tgsCBytesCache = null;
let liveRenderers = 0;
let renderersSinceRecycle = 0;
const RECYCLE_AFTER_RENDERERS = 300;

function afterRendererFree() {
    if (liveRenderers > 0) liveRenderers -= 1;
    if (liveRenderers > 0) return;
    if (renderersSinceRecycle < RECYCLE_AFTER_RENDERERS) return;
    let recycled = false;
    if (tgsReady && recycleTgs()) { tgsReady = null; recycled = true; }
    if (tgsCReady && recycleTgsC()) { tgsCReady = null; recycled = true; }
    if (recycled) renderersSinceRecycle = 0;
}
let tgsTsReady = null;
let tgsTsGlReady = null;
let tgsTsGlStats = null;

export function getTgsTsGlStats() {
    return tgsTsGlStats;
}
let tlottieReady = null;

function shortHash(value) {
    return typeof value === 'string' ? value.slice(0, 16) : null;
}

async function digest(bytes) {
    const subtle = globalThis.crypto && globalThis.crypto.subtle;
    if (!subtle || !bytes) return null;
    try {
        const out = await subtle.digest('SHA-256', bytes);
        return [...new Uint8Array(out)].map((b) => b.toString(16).padStart(2, '0')).join('');
    } catch {
        return null;
    }
}

async function fetchTgsBytes() {
    if (tgsBytesCache) return tgsBytesCache;
    if (typeof window === 'undefined' || typeof fetch !== 'function') return null;
    const url = new URL('./vendor/tgs/tgs_wasm_bg.wasm', import.meta.url);
    url.searchParams.set('v', WASM_CACHE_KEY);
    const res = await fetch(url.href, { credentials: 'same-origin' });
    if (!res.ok) throw new Error('tgs rust-wasm HTTP ' + res.status);
    tgsBytesCache = await res.arrayBuffer();
    return tgsBytesCache;
}

async function ensureTgs() {
    if (!tgsReady) tgsReady = (async () => {
        const bytes = await fetchTgsBytes();
        await initTgs(bytes === null ? undefined : bytes);
        const actual = await digest(bytes);
        const expected = shortHash(WASM_SHA256);
        setBackendInfo('tgs', {
            expected,
            actual: shortHash(actual),
            match: actual ? actual === WASM_SHA256 : null,
            cacheKey: WASM_CACHE_KEY,
            source: bytes === null ? 'node-fs' : 'network',
        });
        return {
            name: 'tgs',
            create(json, px) {
                const renderer = new TgsRender(json, px, px);
                liveRenderers += 1;
                renderersSinceRecycle += 1;
                const first = renderer.in_frame();
                let freed = false;
                return {
                    frames: Math.max(1, renderer.frame_count()),
                    render(localFrame, out) {
                        renderer.renderStraight(frameFor('tgs', first, localFrame), px, px);
                        out.set(new Uint8Array(getMemory().buffer, renderer.data_ptr() >>> 0, renderer.data_len()));
                    },
                    free() {
                        if (freed) return;
                        freed = true;
                        renderer.free?.();
                        afterRendererFree();
                    },
                };
            },
        };
    })();
    return tgsReady;
}

async function fetchTgsCBytes() {
    if (tgsCBytesCache) return tgsCBytesCache;
    if (typeof window === 'undefined' || typeof fetch !== 'function') return null;
    const url = new URL('./vendor/tgs-c/tgs_wasm_bg.wasm', import.meta.url);
    url.searchParams.set('v', WASM_C_CACHE_KEY);
    const res = await fetch(url.href, { credentials: 'same-origin' });
    if (!res.ok) throw new Error('tgs-c wasm HTTP ' + res.status);
    tgsCBytesCache = await res.arrayBuffer();
    return tgsCBytesCache;
}

async function ensureTgsC() {
    if (!tgsCReady) tgsCReady = (async () => {
        const bytes = await fetchTgsCBytes();
        await initTgsC(bytes === null ? undefined : bytes);
        const actual = await digest(bytes);
        setBackendInfo('tgs-c', {
            expected: shortHash(WASM_C_SHA256),
            actual: shortHash(actual),
            match: actual ? actual === WASM_C_SHA256 : null,
            cacheKey: WASM_C_CACHE_KEY,
            source: bytes === null ? 'node-fs' : 'network',
        });
        return {
            name: 'tgs-c',
            heapStats() {
                const ex = getExportsC();
                if (!ex || typeof ex.tgs_diag_heap !== 'function') return null;
                const v = ex.tgs_diag_heap();
                const ptr = Number(v & 0xffffffffn);
                const out = new Uint32Array(getMemoryC().buffer, ptr, 8);
                const cv = ex.tgs_diag_calls();
                const cp = Number(cv & 0xffffffffn);
                const calls = new Uint32Array(getMemoryC().buffer, cp, 6);
                return {
                    liveKB: out[6],
                    peakKB: out[7],
                    freeKB: out[4],
                    largestKB: out[5],
                    blocks: out[2],
                    freeBlocks: out[3],
                    allocs: out[1],
                    scratchBlocks: calls[4],
                    scratchDepth: calls[5],
                    memoryMB: Math.round(getMemoryC().buffer.byteLength / 1048576 * 10) / 10,
                };
            },
            heapHist() {
                const ex = getExportsC();
                if (!ex || typeof ex.tgs_diag_hist !== 'function') return null;
                const v = ex.tgs_diag_hist();
                const ptr = Number(v & 0xffffffffn);
                const raw = new Uint32Array(getMemoryC().buffer, ptr, 48);
                const out = [];
                for (let cls = 0; cls < 24; cls++) {
                    if (!raw[cls * 2]) continue;
                    out.push({ cls, count: raw[cls * 2], kb: raw[cls * 2 + 1] });
                }
                return out;
            },
            create(json, px) {
                const renderer = new TgsRenderC(json, px, px);
                liveRenderers += 1;
                renderersSinceRecycle += 1;
                const first = renderer.in_frame();
                let freed = false;
                return {
                    frames: Math.max(1, renderer.frame_count()),
                    render(localFrame, out) {
                        renderer.renderStraight(frameFor('tgs-c', first, localFrame), px, px);
                        out.set(new Uint8Array(getMemoryC().buffer, renderer.data_ptr() >>> 0, renderer.data_len()));
                    },
                    free() {
                        if (freed) return;
                        freed = true;
                        renderer.free?.();
                        afterRendererFree();
                    },
                };
            },
        };
    })();
    return tgsCReady;
}

async function ensureTgsTs() {
    if (!tgsTsReady) tgsTsReady = (async () => {
        const [{ parseTgs }, { renderFrameCached }] = await Promise.all([
            import('./vendor/tgs-ts/ts/parser.js'),
            import('./vendor/tgs-ts/ts/renderer.js'),
        ]);
        setBackendInfo('tgs-ts', { source: 'vendor' });
        return {
            name: 'tgs-ts',
            create(json, px) {
                const anim = parseTgs(json);
                const canvas = document.createElement('canvas');
                canvas.width = px;
                canvas.height = px;
                const ctx = canvas.getContext('2d', { willReadFrequently: true });
                if (!ctx) throw new Error('tgs-ts: no 2d context');
                const first = anim.inFrame;
                return {
                    frames: Math.max(1, Math.ceil(anim.outFrame - anim.inFrame)),
                    render(localFrame, out) {
                        const image = renderFrameCached(canvas, anim, frameFor('tgs-ts', first, localFrame), 1, px, px);
                        if (image) out.set(image.data);
                        else out.set(ctx.getImageData(0, 0, px, px).data);
                    },
                    free() {},
                };
            },
        };
    })();
    return tgsTsReady;
}

const tgsTsGlCanvases = new Map();
let glImageData = null;

function tgsTsGlCanvas(px) {
    let canvas = tgsTsGlCanvases.get(px);
    if (!canvas) {
        canvas = document.createElement('canvas');
        canvas.width = px;
        canvas.height = px;
        tgsTsGlCanvases.set(px, canvas);
    }
    return canvas;
}

async function ensureTgsTsGl() {
    if (!tgsTsGlReady) tgsTsGlReady = (async () => {
        const [{ parseTgs }, { getGlRendererInfo, getGlRenderStats, renderFrameGLCached }] = await Promise.all([
            import('./vendor/tgs-ts/ts/parser.js'),
            import('./vendor/tgs-ts/ts/gl-renderer.js'),
        ]);
        setBackendInfo('tgs-ts-gl', { source: 'vendor' });
        return {
            name: 'tgs-ts-gl',
            create(json, px) {
                const anim = parseTgs(json);
                const canvas = tgsTsGlCanvas(px);
                const first = anim.inFrame;
                return {
                    frames: Math.max(1, Math.ceil(anim.outFrame - anim.inFrame)),
                    render(localFrame, out) {
                        const pixels = renderFrameGLCached(canvas, anim, frameFor('tgs-ts-gl', first, localFrame), 1, px, px);
                        tgsTsGlStats = getGlRenderStats();
                        globalThis.__TGS_BENCH_STATS__ = tgsTsGlStats;
                        setBackendInfo('tgs-ts-gl', { source: 'vendor', glRenderer: getGlRendererInfo() });
                        if (pixels) out.set(pixels);
                    },
                    draw(ctx, localFrame) {
                        const pixels = renderFrameGLCached(canvas, anim, frameFor('tgs-ts-gl', first, localFrame), 1, px, px);
                        tgsTsGlStats = getGlRenderStats();
                        if (!pixels) {
                            ctx.clearRect(0, 0, px, px);
                            ctx.drawImage(canvas, 0, 0);
                            return;
                        }
                        if (!glImageData || glImageData.width !== px) glImageData = ctx.createImageData(px, px);
                        glImageData.data.set(pixels);
                        ctx.putImageData(glImageData, 0, 0);
                    },
                    free() {},
                };
            },
        };
    })();
    return tgsTsGlReady;
}

async function ensureTlottie() {
    if (!tlottieReady) {
        tlottieReady = fetch(new URL('./vendor/tlottie/tlottie.wasm', import.meta.url), { cache: 'force-cache' })
            .then((res) => {
                if (!res.ok) throw new Error('tlottie wasm HTTP ' + res.status);
                return res.arrayBuffer();
            })
            .then(async (bytes) => {
                setBackendInfo('tlottie', {
                    actual: shortHash(await digest(bytes)),
                    source: 'network',
                });
                const { instance } = await WebAssembly.instantiate(bytes, {});
                const ex = instance.exports;
                return {
                    name: 'tlottie',
                    create(json, px) {
                        const bytes = new TextEncoder().encode(json);
                        const ptr = ex.tlottie_alloc(bytes.length);
                        if (!ptr) throw new Error('tlottie alloc failed');
                        new Uint8Array(ex.memory.buffer).set(bytes, ptr);
                        const handle = ex.tlottie_new_with_options(ptr, bytes.length, 0, 0, 0);
                        ex.tlottie_free(ptr, bytes.length);
                        if (!handle) throw new Error('tlottie load failed');
                        return {
                            frames: Math.max(1, ex.tlottie_frame_count(handle)),
                            render(localFrame, out) {
                                const ptr = ex.tlottie_render_with_options(handle, frameFor('tlottie', 0, localFrame), px, px, 1, 0.3);
                                if (!ptr) throw new Error('tlottie render failed');
                                out.set(new Uint8Array(ex.memory.buffer, ptr, out.length));
                            },
                            free() {
                                ex.tlottie_drop(handle);
                            },
                        };
                    },
                };
            });
    }
    return tlottieReady;
}

export { BACKENDS } from './bench-core.js';

export function loadBackend(name) {
    if (name === 'tlottie') return ensureTlottie();
    if (name === 'tgs-c') return ensureTgsC();
    if (name === 'tgs-ts') return ensureTgsTs();
    if (name === 'tgs-ts-gl') return ensureTgsTsGl();
    return ensureTgs();
}
