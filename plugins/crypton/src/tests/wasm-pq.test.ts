import { readWasmBinary } from './wasm-binary';
import { describePqApi } from './pq-api-suite';

describePqApi('Rust', async () => {
    const { crypton, initWasmCrypton, deinitWasmCrypton, getWasmCallStats, resetWasmCallStats } = await import('../index');
    await initWasmCrypton({ wasmBinary: readWasmBinary() });
    return { crypton, getWasmCallStats, resetWasmCallStats, deinit: deinitWasmCrypton };
});
