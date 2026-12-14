import { getLogger } from '@ton-ai/gram-debug';
import { initHevcWasm, isHevcWasmActive } from '@ton-ai/hevc';
import hevcWasmUrl from '@ton-ai/hevc/dist/rust/wasm/hevc_wasm.wasm';

const log = getLogger('hevc');

let pending: Promise<boolean> | null = null;

export function ensureHevcWasm(): Promise<boolean> {
    if (isHevcWasmActive()) return Promise.resolve(true);
    if (!pending) {
        pending = fetch(hevcWasmUrl)
            .then((response) => response.arrayBuffer())
            .then((bytes) => initHevcWasm(new Uint8Array(bytes)))
            .then((ok) => {
                log.info('[hevc] wasm ' + (ok ? 'active' : 'unavailable'));
                return ok;
            })
            .catch((e: any) => {
                log.warn('[hevc] wasm load failed: ' + String(e?.message || e).slice(0, 120));
                return false;
            });
    }
    return pending;
}
