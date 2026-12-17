import { readFileSync } from 'fs';
import { join } from 'path';

import { initHevcWasm } from '@ton-ai/hevc';
import { HevcWorkerCore } from '../dist/components/hevc-worker-core.js';

const wasmBinary = readFileSync(join(process.cwd(), 'plugins/hevc/src/rust/wasm/hevc_wasm.wasm'));
const yuv420Inter = readFileSync(join(process.cwd(), 'plugins/hevc/tests/fixtures/yuv420_x265_tiny_inter_8b.hevc'));
const openGop = readFileSync(join(process.cwd(), 'plugins/hevc/tests/fixtures/yuv420_x265_open_gop_8b.hevc'));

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

function accessUnits(data: Uint8Array): Uint8Array[] {
    const groups: Uint8Array[][] = [];
    let current: Uint8Array[] = [];
    let hasVcl = false;
    for (const nal of annexBNals(data)) {
        const vcl = ((nal[0] >> 1) & 0x3f) < 32;
        const firstSlice = vcl && nal.length > 2 && (nal[2] & 0x80) !== 0;
        if (vcl && firstSlice && hasVcl) {
            groups.push(current);
            current = [];
            hasVcl = false;
        }
        current.push(nal);
        if (vcl) hasVcl = true;
    }
    if (current.length) groups.push(current);
    return groups.map((nals) => {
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
    });
}

function u16(n: number): Uint8Array {
    const out = new Uint8Array(2);
    new DataView(out.buffer).setUint16(0, n);
    return out;
}

function u32(n: number): Uint8Array {
    const out = new Uint8Array(4);
    new DataView(out.buffer).setUint32(0, n);
    return out;
}

function fourcc(s: string): Uint8Array {
    return new Uint8Array([...s].map((c) => c.charCodeAt(0)));
}

function concat(parts: Uint8Array[]): Uint8Array {
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let off = 0;
    for (const part of parts) {
        out.set(part, off);
        off += part.length;
    }
    return out;
}

function box(type: string, ...parts: Uint8Array[]): Uint8Array {
    const body = concat(parts);
    return concat([u32(8 + body.length), fourcc(type), body]);
}

function fullBox(type: string, version: number, flags: number, ...parts: Uint8Array[]): Uint8Array {
    return box(type, new Uint8Array([version, (flags >> 16) & 0xff, (flags >> 8) & 0xff, flags & 0xff]), ...parts);
}

function hvc1Entry(width: number, height: number): Uint8Array {
    const fixed = new Uint8Array(78);
    const view = new DataView(fixed.buffer);
    view.setUint16(6, 1);
    view.setUint16(24, width);
    view.setUint16(26, height);
    view.setUint16(40, 1);
    view.setUint16(74, 0x18);
    view.setUint16(76, 0xffff);
    const record = new Uint8Array(23);
    record[0] = 1;
    record[21] = 0xfc | 3;
    return box('hvc1', fixed, box('hvcC', record));
}

function muxMp4(samples: Uint8Array[], width: number, height: number): Uint8Array {
    const timescale = 1000;
    const delta = 40;
    const ftyp = box('ftyp', fourcc('isom'), u32(0), fourcc('isom'));
    const mdat = box('mdat', concat(samples));
    const mdatOffset = ftyp.length + 8;
    const mdhd = fullBox('mdhd', 0, 0, u32(0), u32(0), u32(timescale), u32(samples.length * delta), u16(0x55c4), u16(0));
    const hdlr = fullBox('hdlr', 0, 0, u32(0), fourcc('vide'), u32(0), u32(0), u32(0), new Uint8Array([0x56, 0x69, 0x64, 0x65, 0x6f, 0x00]));
    const stsd = fullBox('stsd', 0, 0, u32(1), hvc1Entry(width, height));
    const stts = fullBox('stts', 0, 0, u32(1), u32(samples.length), u32(delta));
    const stsc = fullBox('stsc', 0, 0, u32(1), u32(1), u32(samples.length), u32(1));
    const stsz = fullBox('stsz', 0, 0, u32(0), u32(samples.length), ...samples.map((s) => u32(s.length)));
    const stco = fullBox('stco', 0, 0, u32(1), u32(mdatOffset));
    const stss = fullBox('stss', 0, 0, u32(1), u32(1));
    const stbl = box('stbl', stsd, stts, stsc, stsz, stco, stss);
    const mdia = box('mdia', mdhd, hdlr, box('minf', stbl));
    const moov = box('moov', box('trak', mdia));
    return concat([ftyp, mdat, moov]);
}

describe('HevcWorkerCore', () => {
    beforeAll(async () => {
        expect(await initHevcWasm(wasmBinary)).toBe(true);
    });

    test('posts ready, decoded frames with transferred buffers and bounded pts', () => {
        const posted: Array<{ msg: any; transfer?: Transferable[] }> = [];
        const core = new HevcWorkerCore((msg, transfer) => posted.push({ msg, transfer }));
        expect(core.open(muxMp4(accessUnits(yuv420Inter), 64, 48))).toBe(true);
        expect(posted[0].msg.type).toBe('ready');
        expect(posted[0].msg.width).toBe(64);

        core.setPlaying(true);
        for (let t = 0; t <= 400; t += 40) core.setClock(t);
        core.close();

        const frames = posted.filter((p) => p.msg.type === 'frame');
        expect(frames.length).toBeGreaterThan(1);
        expect(new Set(frames.map((p) => p.msg.pts)).size).toBeGreaterThan(1);
        expect(frames[0].msg.height).toBe(48);
        expect(frames[0].msg.rgba).toBeInstanceOf(Uint8Array);
        expect(frames[0].transfer).toEqual([frames[0].msg.rgba.buffer]);
        expect(frames[0].msg.pts).toBeGreaterThanOrEqual(0);
    });

    test('yuv output posts planes with chroma dimensions', () => {
        const posted: any[] = [];
        const core = new HevcWorkerCore((msg) => posted.push(msg));
        expect(core.open(muxMp4(accessUnits(yuv420Inter), 64, 48), 'yuv')).toBe(true);
        core.setPlaying(true);
        for (let t = 0; t <= 400 && !posted.some((m) => m.type === 'frame'); t += 40) core.setClock(t);
        core.close();
        const frame = posted.find((m) => m.type === 'frame');
        expect(frame).toBeTruthy();
        expect(frame.yuv).toBeInstanceOf(Uint8Array);
        expect(frame.chromaWidth).toBe(32);
        expect(frame.chromaHeight).toBe(24);
        expect(frame.rgba).toBeUndefined();
    });

    test('streaming append batches decode after the file completes', () => {
        const posted: any[] = [];
        const core = new HevcWorkerCore((msg) => posted.push(msg));
        const mp4 = muxMp4(accessUnits(yuv420Inter), 64, 48);
        core.openStream('rgba');
        core.setPlaying(true);
        for (let off = 0; off < mp4.length; off += 17) core.append(mp4.subarray(off, Math.min(mp4.length, off + 17)));
        core.end();
        for (let t = 0; t <= 400 && !posted.some((m) => m.type === 'frame'); t += 40) core.setClock(t);
        const ready = posted.find((m) => m.type === 'ready');
        expect(ready).toBeTruthy();
        expect(ready.width).toBe(64);
        const frame = posted.find((m) => m.type === 'frame');
        expect(frame).toBeTruthy();
        expect(frame.rgba).toBeInstanceOf(Uint8Array);
        core.close();
    });

    test('paused seek decodes and posts a frame for the scrub position', () => {
        const posted: any[] = [];
        const core = new HevcWorkerCore((msg) => posted.push(msg));
        expect(core.open(muxMp4(accessUnits(yuv420Inter), 64, 48))).toBe(true);
        core.setPlaying(false);
        expect(posted.some((m) => m.type === 'frame')).toBe(false);
        core.seek(180);
        core.close();
        const frames = posted.filter((m) => m.type === 'frame');
        expect(frames.length).toBe(1);
        expect(frames[0].pts).toBeLessThanOrEqual(180);
        expect(frames[0].pts).toBeGreaterThanOrEqual(120);
    });

    test('presenter draws due frames without posting buffers and reports drawn', () => {
        const posted: Array<{ msg: any; transfer?: Transferable[] }> = [];
        const core = new HevcWorkerCore((msg, transfer) => posted.push({ msg, transfer }));
        const drawn: Array<{ pts: number; length: number }> = [];
        core.setPresenter((frame) => drawn.push({ pts: frame.pts, length: frame.yuv ? frame.yuv.length : frame.rgba ? frame.rgba.length : 0 }));
        expect(core.open(muxMp4(accessUnits(yuv420Inter), 64, 48), 'yuv')).toBe(true);
        core.setPlaying(true);
        for (let t = 0; t <= 400 && drawn.length < 3; t += 40) core.setClock(t);
        core.close();
        expect(posted.filter((p) => p.msg.type === 'frame')).toHaveLength(0);
        expect(drawn.length).toBeGreaterThan(1);
        expect(drawn[0].length).toBe(64 * 48 + 32 * 24 * 2);
        const drawnMessages = posted.filter((p) => p.msg.type === 'drawn');
        expect(drawnMessages.length).toBe(drawn.length);
        expect(drawnMessages[drawnMessages.length - 1].msg.pts).toBe(drawn[drawn.length - 1].pts);
        expect(drawnMessages.every((p) => !p.transfer || p.transfer.length === 0)).toBe(true);
    });

    test('presenter receives a frame on a paused seek without transfers', () => {
        const posted: Array<{ msg: any; transfer?: Transferable[] }> = [];
        const core = new HevcWorkerCore((msg, transfer) => posted.push({ msg, transfer }));
        const drawn: number[] = [];
        core.setPresenter((frame) => drawn.push(frame.pts));
        expect(core.open(muxMp4(accessUnits(yuv420Inter), 64, 48), 'yuv')).toBe(true);
        core.setPlaying(false);
        core.seek(180);
        core.close();
        expect(drawn.length).toBeGreaterThan(0);
        expect(drawn[drawn.length - 1]).toBeLessThanOrEqual(180);
        expect(drawn[drawn.length - 1]).toBeGreaterThanOrEqual(120);
        expect(posted.filter((p) => p.msg.type === 'frame')).toHaveLength(0);
        expect(posted.filter((p) => p.msg.type === 'drawn').length).toBe(drawn.length);
    });

    test('presenter decodes the reordered open gop in display order without buffered frames', () => {
        const posted: any[] = [];
        const core = new HevcWorkerCore((msg) => posted.push(msg));
        const drawn: number[] = [];
        core.setPresenter((frame) => drawn.push(frame.pts));
        expect(core.open(muxMp4(accessUnits(openGop), 64, 48), 'yuv')).toBe(true);
        core.setPlaying(true);
        for (let t = 0; t <= 600 && drawn.length < 12; t += 40) core.setClock(t);
        core.close();
        expect(drawn.length).toBe(12);
        for (let i = 1; i < drawn.length; i += 1) expect(drawn[i]).toBeGreaterThanOrEqual(drawn[i - 1]);
        expect(posted.filter((msg) => msg.type === 'frame')).toHaveLength(0);
        expect(posted.filter((msg) => msg.type === 'drawn').length).toBe(12);
    });

    test('reports failed for bytes that are not an HEVC mp4', () => {
        const posted: any[] = [];
        const core = new HevcWorkerCore((msg) => posted.push(msg));
        expect(core.open(new Uint8Array(64))).toBe(false);
        core.end();
        expect(posted.some((msg) => msg.type === 'failed')).toBe(true);
        core.close();
    });
});
