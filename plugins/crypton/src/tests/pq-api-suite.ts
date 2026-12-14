import { strict as assert } from 'assert';
import { Buffer } from 'buffer';
import { createHash } from 'crypto';

export interface PqApi {
    crypton: typeof import('../index').crypton;
    getWasmCallStats: typeof import('../index').getWasmCallStats;
    resetWasmCallStats: typeof import('../index').resetWasmCallStats;
    deinit: () => void;
}

const MLDSA_PK_SHA256 = 'd666806e11cee19a7c989f7445f90dd419cf4d2d51db8c0fdb4c0f0a542238c9';
const MLDSA_SK_SHA256 = '9f1e24f47795fe50040384e3d6183988047170fa2d866406b70fe0a3f8216063';
const MLDSA_SIG_SHA256 = 'caf99c8dfb13154dc3e917534897139f7adb5b620770152d11120621d3d45310';
const MLDSA_HEDGED_SIG_SHA256 = 'c69dab9806e116df5aeb3a2ab507599d776bb9b0ec33a1bd6d5cbe48cdd1b583';

const sha256Hex = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');
const seq = (len: number, base: number) => Buffer.from(Array.from({ length: len }, (_, i) => (base + i) & 0xff));

export function describePqApi(label: string, setup: () => Promise<PqApi>): void {
    describe(`crypton PQ WASM exports (${label} backend)`, () => {
        let crypton: PqApi['crypton'];
        let getWasmCallStats: PqApi['getWasmCallStats'];
        let resetWasmCallStats: PqApi['resetWasmCallStats'];
        let deinit: (() => void) | null = null;

        beforeAll(async () => {
            const api = await setup();
            crypton = api.crypton;
            getWasmCallStats = api.getWasmCallStats;
            resetWasmCallStats = api.resetWasmCallStats;
            deinit = api.deinit;
        }, 60000);

        afterAll(() => { deinit?.(); });

        test('ML-KEM-768 keygen/encaps/decaps roundtrip routes through WASM', () => {
            resetWasmCallStats();
            const kp = crypton.mlkem768Keygen();
            assert.ok(Buffer.isBuffer(kp.ek) && Buffer.isBuffer(kp.dk));
            assert.strictEqual(kp.ek.length, 1184);
            assert.strictEqual(kp.dk.length, 2400);
            const enc = crypton.mlkem768EncapsDerand(kp.ek, seq(32, 0x40));
            assert.strictEqual(enc.ct.length, 1088);
            assert.strictEqual(enc.ss.length, 32);
            const ss = crypton.mlkem768Decaps(kp.dk, enc.ct);
            assert.ok(ss.equals(enc.ss), 'decaps must recover the encapsulated secret');
            const stats = getWasmCallStats();
            for (const op of ['mlkem768_keygen', 'mlkem768_encaps', 'mlkem768_decaps']) {
                assert.ok((stats[op] ?? 0) >= 1, `${op} did not route to WASM: ${JSON.stringify(stats)}`);
            }
        });

        test('ML-KEM-768 decaps of a corrupted ciphertext yields a different secret', () => {
            const kp = crypton.mlkem768Keygen();
            const enc = crypton.mlkem768EncapsDerand(kp.ek, seq(32, 0x40));
            const bad = Buffer.from(enc.ct);
            bad[0] ^= 1;
            const ss = crypton.mlkem768Decaps(kp.dk, bad);
            assert.strictEqual(ss.length, 32);
            assert.ok(!ss.equals(enc.ss), 'implicit rejection must not return the real secret');
        });

        test('ML-DSA-65 matches the pinned KAT and rejects tampering', () => {
            resetWasmCallStats();
            const xi = seq(32, 0);
            const msg = seq(32, 0x40);
            const kp = crypton.mldsa65KeygenFromSeed(xi);
            assert.strictEqual(kp.pk.length, 1952);
            assert.strictEqual(kp.sk.length, 4032);
            assert.strictEqual(sha256Hex(kp.pk), MLDSA_PK_SHA256);
            assert.strictEqual(sha256Hex(kp.sk), MLDSA_SK_SHA256);
            const sig = crypton.mldsa65Sign(kp.sk, msg, Buffer.alloc(32));
            assert.strictEqual(sig.length, 3309);
            assert.strictEqual(sha256Hex(sig), MLDSA_SIG_SHA256);
            assert.strictEqual(crypton.mldsa65Verify(kp.pk, msg, sig), true);
            const hedged = crypton.mldsa65Sign(kp.sk, msg, seq(32, 0x80));
            assert.strictEqual(sha256Hex(hedged), MLDSA_HEDGED_SIG_SHA256);
            assert.ok(!hedged.equals(sig), 'hedged signature must differ from the deterministic one');
            assert.strictEqual(crypton.mldsa65Verify(kp.pk, msg, hedged), true);
            const bad = Buffer.from(sig);
            bad[0] ^= 1;
            assert.strictEqual(crypton.mldsa65Verify(kp.pk, msg, bad), false);
            assert.strictEqual(crypton.mldsa65Verify(kp.pk, msg.subarray(1), sig), false);
            const other = crypton.mldsa65KeygenFromSeed(seq(32, 1));
            assert.strictEqual(crypton.mldsa65Verify(other.pk, msg, sig), false);
            const stats = getWasmCallStats();
            for (const op of ['mldsa65_keygen_from_seed', 'mldsa65_sign', 'mldsa65_verify']) {
                assert.ok((stats[op] ?? 0) >= 1, `${op} did not route to WASM: ${JSON.stringify(stats)}`);
            }
        });

        test('PQ inputs are validated by the WASM layer', () => {
            assert.throws(() => crypton.mlkem768Encaps(Buffer.alloc(1)));
            assert.throws(() => crypton.mlkem768EncapsDerand(Buffer.alloc(1), Buffer.alloc(32)));
            assert.throws(() => crypton.mlkem768EncapsDerand(Buffer.alloc(1184), Buffer.alloc(31)));
            assert.throws(() => crypton.mlkem768Decaps(Buffer.alloc(1), Buffer.alloc(1088)));
            assert.throws(() => crypton.mlkem768Decaps(Buffer.alloc(2400), Buffer.alloc(1)));
            assert.throws(() => crypton.mldsa65KeygenFromSeed(Buffer.alloc(1)));
            assert.throws(() => crypton.mldsa65Sign(Buffer.alloc(1), Buffer.alloc(0), Buffer.alloc(32)));
            assert.throws(() => crypton.mldsa65Sign(Buffer.alloc(4032), Buffer.alloc(0), Buffer.alloc(31)));
            assert.throws(() => crypton.mldsa65Verify(Buffer.alloc(1), Buffer.alloc(0), Buffer.alloc(3309)));
            assert.throws(() => crypton.mldsa65Verify(Buffer.alloc(1952), Buffer.alloc(0), Buffer.alloc(1)));
        });
    });
}
