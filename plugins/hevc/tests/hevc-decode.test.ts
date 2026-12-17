import { readFileSync } from 'fs';
import { join } from 'path';

import { getHevcWasmModule, HevcVideoDecoder, initHevcWasm, isHevcWasmActive } from '../dist/ts/index.js';

const wasmBinary = readFileSync(join(__dirname, '../src/rust/wasm/hevc_wasm.wasm'));
const yuv420Inter = readFileSync(join(__dirname, 'fixtures/yuv420_x265_tiny_inter_8b.hevc'));
const intra444 = readFileSync(join(__dirname, 'fixtures/yuv444_x265_intra_8b.hevc'));

function annexBNals(data: Uint8Array): Uint8Array[] {
    const out: Uint8Array[] = [];
    let start = -1;
    let i = 0;
    while (i + 3 <= data.length) {
        const sc4 = i + 4 <= data.length && data[i] === 0 && data[i + 1] === 0 && data[i + 2] === 0 && data[i + 3] === 1;
        const sc3 = data[i] === 0 && data[i + 1] === 0 && data[i + 2] === 1;
        if (sc4 || sc3) {
            if (start >= 0) out.push(data.subarray(start, i));
            i += sc4 ? 4 : 3;
            start = i;
        } else {
            i += 1;
        }
    }
    if (start >= 0) out.push(data.subarray(start));
    return out;
}

function lengthPrefixed(data: Uint8Array): Uint8Array {
    const nals = annexBNals(data);
    const total = nals.reduce((n, nal) => n + 4 + nal.length, 0);
    const out = new Uint8Array(total);
    const view = new DataView(out.buffer);
    let off = 0;
    for (const nal of nals) {
        view.setUint32(off, nal.length);
        off += 4;
        out.set(nal, off);
        off += nal.length;
    }
    return out;
}

function drain(dec: HevcVideoDecoder) {
    const frames = [];
    for (let frame = dec.next(); frame; frame = dec.next()) frames.push(frame);
    return frames;
}

describe('hevc wasm decoder', () => {
    beforeAll(async () => {
        expect(await initHevcWasm(wasmBinary)).toBe(true);
    });

    test('exposes the decoder wasm', () => {
        expect(isHevcWasmActive()).toBe(true);
        expect(getHevcWasmModule()).toBeInstanceOf(WebAssembly.Module);
    });

    test('decodes an Annex B stream into RGBA frames', () => {
        const dec = HevcVideoDecoder.create();
        expect(dec).not.toBeNull();
        expect(dec!.pushAnnexB(yuv420Inter)).toBe(true);
        dec!.flush();
        const frames = drain(dec!);
        dec!.free();
        expect(frames.length).toBeGreaterThan(0);
        expect(frames[0].width).toBeGreaterThan(0);
        expect(frames[0].height).toBeGreaterThan(0);
        expect(frames[0].rgba.length).toBe(frames[0].width * frames[0].height * 4);
        expect(frames[0].rgba.some((v) => v !== 0)).toBe(true);
    });

    test('decodes length-prefixed NAL units into the same frame count', () => {
        const annexB = HevcVideoDecoder.create()!;
        expect(annexB.pushAnnexB(intra444)).toBe(true);
        annexB.flush();
        const expected = drain(annexB).length;
        annexB.free();

        const boxed = HevcVideoDecoder.create()!;
        expect(boxed.pushLengthPrefixed(lengthPrefixed(intra444))).toBe(true);
        boxed.flush();
        const frames = drain(boxed);
        boxed.free();
        expect(expected).toBeGreaterThan(0);
        expect(frames.length).toBe(expected);
        expect(frames[0].rgba.some((v) => v !== 0)).toBe(true);
    });

    test('garbage input yields no frames and no crash', () => {
        const dec = HevcVideoDecoder.create()!;
        expect(dec.pushAnnexB(new Uint8Array([0, 0, 0, 1, 0xff, 0xff, 0xff, 0xff]))).toBe(false);
        dec.flush();
        expect(drain(dec)).toHaveLength(0);
        dec.free();
    });
});
