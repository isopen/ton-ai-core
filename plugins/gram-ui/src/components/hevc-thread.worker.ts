type InitMessage = {
    type: 'init';
    module: WebAssembly.Module;
    memory: WebAssembly.Memory;
    stackTop: number;
    tlsBase: number;
    threadIndex: number;
};

type ThreadExports = {
    __stack_pointer?: WebAssembly.Global;
    __wasm_init_tls?: (base: number) => void;
    hevc_thread_main?: (threadIndex: number) => void;
};

const scope = self as unknown as {
    postMessage: (msg: any) => void;
    onmessage: ((event: MessageEvent) => void) | null;
};

scope.onmessage = (event: MessageEvent) => {
    const msg = event.data as InitMessage | null;
    if (!msg || msg.type !== 'init') return;
    (async () => {
        try {
            const instance = await WebAssembly.instantiate(msg.module, { env: { memory: msg.memory } });
            const exports = instance.exports as unknown as ThreadExports;
            if (!exports.__stack_pointer || typeof exports.__stack_pointer.value !== 'number'
                || typeof exports.__wasm_init_tls !== 'function'
                || typeof exports.hevc_thread_main !== 'function') {
                scope.postMessage({ type: 'error', message: 'threaded hevc wasm exports missing' });
                return;
            }
            exports.__stack_pointer.value = msg.stackTop;
            exports.__wasm_init_tls(msg.tlsBase);
            scope.postMessage({ type: 'ready' });
            exports.hevc_thread_main(msg.threadIndex);
        } catch (e: any) {
            scope.postMessage({ type: 'error', message: String(e?.message || e).slice(0, 160) });
        }
    })();
};
