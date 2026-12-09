import { readFileSync } from 'fs';
import { join } from 'path';
import { describePqApi } from './pq-api-suite';

const C_WASM_PATH = join(__dirname, '..', 'c', 'wasm', 'crypton_wasm_bg.wasm');

describePqApi('C', async () => {
    const { crypton, initWasmCrypton, deinitWasmCrypton, getWasmCallStats, resetWasmCallStats } = await import('../index');
    await initWasmCrypton({ wasmBinary: new Uint8Array(readFileSync(C_WASM_PATH)), implementation: 'c' });
    return { crypton, getWasmCallStats, resetWasmCallStats, deinit: deinitWasmCrypton };
});
