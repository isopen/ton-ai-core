import initTgs, { TgsRender, getMemory } from './vendor/tgs/tgs_wasm.js';
import { WASM_CACHE_KEY, WASM_SHA256 } from './wasm-identity.js';
import { setBackendInfo } from './backend-info.js';

export function frameFor(backend, first, local) {
    return backend === 'tgs' ? first + local : local;
}

let tgsReady = null;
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
    if (typeof window === 'undefined' || typeof fetch !== 'function') return null;
    const url = new URL('./vendor/tgs/tgs_wasm_bg.wasm', import.meta.url);
    url.searchParams.set('v', WASM_CACHE_KEY);
    const res = await fetch(url.href, { credentials: 'same-origin' });
    if (!res.ok) throw new Error('tgs wasm HTTP ' + res.status);
    return res.arrayBuffer();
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
                const first = renderer.in_frame();
                return {
                    frames: Math.max(1, renderer.frame_count()),
                    render(localFrame, out) {
                        renderer.renderStraight(frameFor('tgs', first, localFrame), px, px);
                        out.set(new Uint8Array(getMemory().buffer, renderer.data_ptr(), renderer.data_len()));
                    },
                    free() {
                        renderer.free?.();
                    },
                };
            },
        };
    })();
    return tgsReady;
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
    return ensureTgs();
}
