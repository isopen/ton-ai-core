import { getLogger } from '@ton-ai/gram-debug';

const log = getLogger('gram-ui:stories');

export type HevcThreadSlot = {
    stackTop: number;
    tlsBase: number;
};

export type HevcThreadPool = {
    module: WebAssembly.Module;
    memory: WebAssembly.Memory;
    threads: number;
    acquireDecodeSlot: () => HevcThreadSlot;
};

type ThreadLayoutExports = {
    hevc_thread_max?: () => number;
    hevc_thread_stack_top?: (index: number) => number;
    hevc_thread_tls_base?: (index: number) => number;
};

type ThreadWorkerMessage = {
    type?: string;
    message?: string;
};

const MAX_LAYOUT_SLOTS = 8;
const MAX_POOL_THREADS = 4;
const INITIAL_PAGES = 128;
const MAX_PAGES = 8192;
const REQUIRED_EXPORTS = [
    '__stack_pointer',
    '__wasm_init_tls',
    'hevc_thread_main',
    'hevc_thread_max',
    'hevc_thread_stack_top',
    'hevc_thread_tls_base',
    'hevc_set_thread_count',
];
const REQUIRED_FUNCTIONS = [
    'hevc_thread_max',
    'hevc_thread_stack_top',
    'hevc_thread_tls_base',
];

let poolPromise: Promise<HevcThreadPool | null> | null = null;

export function hevcThreadsAvailable(): boolean {
    return typeof crossOriginIsolated !== 'undefined'
        && crossOriginIsolated === true
        && typeof SharedArrayBuffer !== 'undefined'
        && typeof WebAssembly !== 'undefined'
        && typeof Worker !== 'undefined';
}

function desiredThreads(): number {
    const cores = typeof navigator !== 'undefined' && navigator.hardwareConcurrency
        ? navigator.hardwareConcurrency
        : 4;
    if (cores < 2) return 1;
    return Math.min(Math.max(Math.floor(cores / 2), 2), MAX_POOL_THREADS);
}

function initHelper(worker: Worker, message: Record<string, unknown>): Promise<void> {
    return new Promise((resolve, reject) => {
        let timer: ReturnType<typeof setTimeout> | null = null;
        const cleanup = () => {
            if (timer !== null) clearTimeout(timer);
            worker.removeEventListener('message', onMessage);
            worker.removeEventListener('error', onError);
        };
        const onMessage = (event: MessageEvent) => {
            const data = event.data as ThreadWorkerMessage | null;
            if (data?.type === 'ready') {
                cleanup();
                resolve();
            } else if (data?.type === 'error') {
                cleanup();
                reject(new Error(data.message || 'hevc thread worker error'));
            }
        };
        const onError = (event: ErrorEvent) => {
            cleanup();
            reject(new Error(event.message || 'hevc thread worker load failed'));
        };
        worker.addEventListener('message', onMessage);
        worker.addEventListener('error', onError);
        timer = setTimeout(() => {
            cleanup();
            reject(new Error('hevc thread worker init timeout'));
        }, 4000);
        worker.postMessage(message);
    });
}

async function createPool(): Promise<HevcThreadPool | null> {
    if (!hevcThreadsAvailable()) return null;
    const wanted = desiredThreads();
    if (wanted < 2) return null;
    const helpers: Worker[] = [];
    try {
        const url = new URL('../../../hevc/dist/rust/wasm/hevc_threads.wasm', import.meta.url);
        const response = await fetch(url);
        if (!response.ok) return null;
        const bytes = await response.arrayBuffer();
        const module = await WebAssembly.compile(bytes);
        const exportNames = new Set(WebAssembly.Module.exports(module).map((entry) => entry.name));
        for (const name of REQUIRED_EXPORTS) {
            if (!exportNames.has(name)) return null;
        }
        const memory = new WebAssembly.Memory({ initial: INITIAL_PAGES, maximum: MAX_PAGES, shared: true });
        const coordinator = await WebAssembly.instantiate(module, { env: { memory } });
        const layout = coordinator.exports as unknown as ThreadLayoutExports;
        for (const name of REQUIRED_FUNCTIONS) {
            if (typeof layout[name as keyof ThreadLayoutExports] !== 'function') return null;
        }
        const layoutSlots = Math.min(Number(layout.hevc_thread_max?.() ?? 0), MAX_LAYOUT_SLOTS);
        if (layoutSlots < 3) return null;
        const threads = Math.min(wanted, layoutSlots - 1, MAX_POOL_THREADS);
        const helperCount = threads - 1;
        for (let index = 1; index <= helperCount; index += 1) {
            const slot = index - 1;
            const worker = new Worker(new URL('./hevc-thread.worker.js', import.meta.url));
            helpers.push(worker);
            await initHelper(worker, {
                type: 'init',
                module,
                memory,
                stackTop: layout.hevc_thread_stack_top!(slot),
                tlsBase: layout.hevc_thread_tls_base!(slot),
                threadIndex: index,
            });
        }
        const decodeSlots: HevcThreadSlot[] = [];
        for (let slot = helperCount; slot < layoutSlots; slot += 1) {
            decodeSlots.push({
                stackTop: layout.hevc_thread_stack_top!(slot),
                tlsBase: layout.hevc_thread_tls_base!(slot),
            });
        }
        if (!decodeSlots.length) return null;
        let cursor = 0;
        return {
            module,
            memory,
            threads,
            acquireDecodeSlot: () => {
                const slot = decodeSlots[cursor % decodeSlots.length];
                cursor += 1;
                return slot;
            },
        };
    } catch (e: any) {
        for (const worker of helpers) {
            try { worker.terminate(); } catch {}
        }
        log.warn('[stories] hevc threads unavailable: ' + String(e?.message || e).slice(0, 160));
        return null;
    }
}

export function getHevcThreadPool(): Promise<HevcThreadPool | null> {
    if (!poolPromise) {
        log.info('[stories] hevc threads probe isolated=' + hevcThreadsAvailable() + ' cores=' + (typeof navigator !== 'undefined' ? navigator.hardwareConcurrency : 0));
        poolPromise = createPool().catch((e: any) => {
            log.warn('[stories] hevc threads init failed: ' + String(e?.message || e).slice(0, 160));
            return null;
        });
    }
    return poolPromise;
}
