import { strict as assert } from 'assert';
import { Buffer } from 'buffer';
import { readFileSync } from 'fs';
import { join } from 'path';
import { readWasmBinary } from './wasm-binary';

const C_WASM_PATH = join(__dirname, '..', 'c', 'wasm', 'crypton_wasm_bg.wasm');
const seq = (len: number, base: number) => Buffer.from(Array.from({ length: len }, (_, i) => (base + i) & 0xff));
const buf = (data: Uint8Array) => Buffer.from(data);

describe('crypton PQ cross-backend parity', () => {
    let rust: typeof import('../rust/wasm/crypton_wasm');
    let c: typeof import('../c/wasm/crypton_wasm');

    beforeAll(async () => {
        rust = await import('../rust/wasm/crypton_wasm');
        c = await import('../c/wasm/crypton_wasm');
        await rust.__wbg_init({ module_or_path: readWasmBinary() });
        await c.__wbg_init({ module_or_path: new Uint8Array(readFileSync(C_WASM_PATH)) });
    }, 60000);

    test('C wasm passes the full native KAT', () => {
        assert.strictEqual(c.runKat(), 0);
    });

    test('ML-KEM-768 keys and ciphertexts are interchangeable across backends', () => {
        const m = seq(32, 0x40);
        const rustKp = rust.mlkem768_keygen();
        const rustEnc = rust.mlkem768_encaps(rustKp.ek, m);
        assert.ok(buf(c.mlkem768_decaps(rustKp.dk, rustEnc.ct)).equals(buf(rustEnc.ss)));
        const cKp = c.mlkem768_keygen();
        const cEnc = c.mlkem768_encaps(cKp.ek, m);
        assert.ok(buf(rust.mlkem768_decaps(cKp.dk, cEnc.ct)).equals(buf(cEnc.ss)));
        const rustOnC = rust.mlkem768_encaps(cKp.ek, m);
        assert.ok(buf(rustOnC.ct).equals(buf(cEnc.ct)));
        assert.ok(buf(rustOnC.ss).equals(buf(cEnc.ss)));
    });

    test('ML-KEM-768 implicit rejection matches across backends', () => {
        const kp = rust.mlkem768_keygen();
        const enc = rust.mlkem768_encaps(kp.ek, seq(32, 0x40));
        const bad = Buffer.from(enc.ct);
        bad[0] ^= 1;
        const rustRej = buf(rust.mlkem768_decaps(kp.dk, bad));
        const cRej = buf(c.mlkem768_decaps(kp.dk, bad));
        assert.ok(rustRej.equals(cRej));
        assert.ok(!rustRej.equals(buf(enc.ss)));
    });

    test('ML-DSA-65 keys and signatures are byte-identical across backends', () => {
        const xi = seq(32, 0);
        const rustKp = rust.mldsa65_keygen_from_seed(xi);
        const cKp = c.mldsa65_keygen_from_seed(xi);
        assert.ok(buf(rustKp.pk).equals(buf(cKp.pk)));
        assert.ok(buf(rustKp.sk).equals(buf(cKp.sk)));
        const rnd = seq(32, 0x80);
        for (const msg of [seq(1, 0x01), seq(32, 0x40), seq(100, 0x7f)]) {
            const det = rust.mldsa65_sign(rustKp.sk, msg, Buffer.alloc(32));
            assert.ok(buf(c.mldsa65_sign(cKp.sk, msg, Buffer.alloc(32))).equals(buf(det)));
            const hedged = rust.mldsa65_sign(rustKp.sk, msg, rnd);
            assert.ok(buf(c.mldsa65_sign(cKp.sk, msg, rnd)).equals(buf(hedged)));
            assert.strictEqual(c.mldsa65_verify(rustKp.pk, msg, hedged), true);
            assert.strictEqual(rust.mldsa65_verify(cKp.pk, msg, hedged), true);
            const bad = Buffer.from(hedged);
            bad[0] ^= 1;
            assert.strictEqual(c.mldsa65_verify(rustKp.pk, msg, bad), false);
        }
    });
});
