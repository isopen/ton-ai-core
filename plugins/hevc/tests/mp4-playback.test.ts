import { readFileSync } from 'fs';
import { join } from 'path';

import { demuxMp4Video, HevcPlayback, initHevcWasm } from '../dist/ts/index.js';

const wasmBinary = readFileSync(join(__dirname, '../src/rust/wasm/hevc_wasm.wasm'));

function drive(playback: HevcPlayback, ms: number, tries = 40) {
    let frame = null;
    for (let i = 0; i < tries && !frame; i += 1) frame = playback.frameAt(ms);
    return frame;
}
const yuv420Inter = readFileSync(join(__dirname, 'fixtures/yuv420_x265_tiny_inter_8b.hevc'));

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

function accessUnits(data: Uint8Array, skip?: (nal: Uint8Array) => boolean): Uint8Array[] {
    const groups: Uint8Array[][] = [];
    let current: Uint8Array[] = [];
    let hasVcl = false;
    for (const nal of annexBNals(data)) {
        if (skip && skip(nal)) continue;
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
    const vf = new Uint8Array(4);
    vf[0] = version;
    vf[1] = (flags >> 16) & 0xff;
    vf[2] = (flags >> 8) & 0xff;
    vf[3] = flags & 0xff;
    return box(type, vf, ...parts);
}

function hvc1Entry(width: number, height: number, parameterSets: Uint8Array[] = []): Uint8Array {
    const fixed = new Uint8Array(78);
    const view = new DataView(fixed.buffer);
    view.setUint16(6, 1);
    view.setUint16(24, width);
    view.setUint16(26, height);
    view.setUint32(28, 0x00480000);
    view.setUint32(32, 0x00480000);
    view.setUint16(40, 1);
    view.setUint16(74, 0x18);
    view.setUint16(76, 0xffff);
    const prefix = new Uint8Array(22);
    prefix[0] = 1;
    prefix[21] = 0xfc | 3;
    const arrays: Uint8Array[] = [new Uint8Array([parameterSets.length])];
    for (const ps of parameterSets) {
        arrays.push(new Uint8Array([(ps[0] >> 1) & 0x3f]), u16(1), u16(ps.length), ps);
    }
    return box('hvc1', fixed, box('hvcC', concat([prefix, ...arrays])));
}

function parameterSetsOf(data: Uint8Array): Uint8Array[] {
    return annexBNals(data)
        .filter((nal) => {
            const type = (nal[0] >> 1) & 0x3f;
            return type === 32 || type === 33 || type === 34;
        })
        .map((nal) => new Uint8Array(nal));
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
    const ctts = fullBox('ctts', 0, 0, u32(samples.length), ...samples.flatMap(() => [u32(1), u32(0)]));
    const stsc = fullBox('stsc', 0, 0, u32(1), u32(1), u32(samples.length), u32(1));
    const stsz = fullBox('stsz', 0, 0, u32(0), u32(samples.length), ...samples.map((s) => u32(s.length)));
    const stco = fullBox('stco', 0, 0, u32(1), u32(mdatOffset));
    const stss = fullBox('stss', 0, 0, u32(1), u32(1));
    const stbl = box('stbl', stsd, stts, ctts, stsc, stsz, stco, stss);
    const minf = box('minf', stbl);
    const mdia = box('mdia', mdhd, hdlr, minf);
    const trak = box('trak', mdia);
    const moov = box('moov', trak);
    return concat([ftyp, mdat, moov]);
}

describe('mp4 demux and hevc playback', () => {
    beforeAll(async () => {
        expect(await initHevcWasm(wasmBinary)).toBe(true);
    });

    test('demuxes the video track tables from an MP4 container', () => {
        const mp4 = muxMp4(accessUnits(yuv420Inter), 64, 48);
        const track = demuxMp4Video(mp4);
        expect(track).not.toBeNull();
        expect(track!.codec).toBe('hvc1');
        expect(track!.nalLengthSize).toBe(4);
        expect(track!.width).toBe(64);
        expect(track!.height).toBe(48);
        expect(track!.samples.length).toBe(12);
        expect(track!.samples[0].key).toBe(true);
        expect(track!.samples[0].ptsMs).toBe(0);
        expect(track!.samples[1].ptsMs).toBe(40);
        expect(track!.durationMs).toBe(480);
    });

    test('playback decodes frames along the timeline', () => {
        const mp4 = muxMp4(accessUnits(yuv420Inter), 64, 48);
        const playback = HevcPlayback.create(mp4);
        expect(playback).not.toBeNull();
        expect(playback!.width).toBe(64);
        const seen: number[] = [];
        for (let t = 0; t <= 400; t += 20) {
            const frame = playback!.frameAt(t);
            if (frame) {
                seen.push(frame.pts);
                expect(frame.width).toBe(64);
                expect(frame.height).toBe(48);
                expect(frame.rgba.length).toBe(64 * 48 * 4);
            }
        }
        playback!.dispose();
        expect(seen.length).toBeGreaterThan(3);
    });

    test('seek rewinds to the keyframe and decodes again', () => {
        const mp4 = muxMp4(accessUnits(yuv420Inter), 64, 48);
        const playback = HevcPlayback.create(mp4)!;
        expect(drive(playback, 200)).not.toBeNull();
        playback.seek(0);
        expect(drive(playback, 120)).not.toBeNull();
        playback.dispose();
    });

    test('garbage bytes are rejected', () => {
        expect(demuxMp4Video(new Uint8Array([0, 1, 2, 3]))).toBeNull();
        expect(HevcPlayback.create(new Uint8Array(32))).toBeNull();
    });
});

function fragment(trackId: number, sample: Uint8Array, baseTime: number): Uint8Array {
    const tfhd = fullBox('tfhd', 0, 0x020000, u32(trackId));
    const tfdt = fullBox('tfdt', 0, 0, u32(baseTime));
    const buildTrun = (dataOffset: number) => fullBox('trun', 0, 0x000201, u32(1), u32(dataOffset), u32(sample.length));
    const buildMoof = (dataOffset: number) => box('moof', box('traf', tfhd, tfdt, buildTrun(dataOffset)));
    const dataOffset = buildMoof(0).length + 8;
    return concat([buildMoof(dataOffset), box('mdat', sample)]);
}

function muxFragmentedMp4(samples: Uint8Array[], width: number, height: number, parameterSets: Uint8Array[] = []): Uint8Array {
    const timescale = 1000;
    const delta = 40;
    const trackId = 1;
    const ftyp = box('ftyp', fourcc('isom'), u32(0), fourcc('isom'));
    const mdhd = fullBox('mdhd', 0, 0, u32(0), u32(0), u32(timescale), u32(0), u16(0x55c4), u16(0));
    const hdlr = fullBox('hdlr', 0, 0, u32(0), fourcc('vide'), u32(0), u32(0), u32(0), new Uint8Array([0x56, 0x69, 0x64, 0x65, 0x6f, 0x00]));
    const stsd = fullBox('stsd', 0, 0, u32(1), hvc1Entry(width, height, parameterSets));
    const stts = fullBox('stts', 0, 0, u32(0));
    const stsc = fullBox('stsc', 0, 0, u32(0));
    const stsz = fullBox('stsz', 0, 0, u32(0), u32(0));
    const stco = fullBox('stco', 0, 0, u32(0));
    const stbl = box('stbl', stsd, stts, stsc, stsz, stco);
    const minf = box('minf', stbl);
    const mdia = box('mdia', mdhd, hdlr, minf);
    const tkhd = fullBox('tkhd', 0, 0, u32(0), u32(0), u32(trackId));
    const trak = box('trak', tkhd, mdia);
    const trex = fullBox('trex', 0, 0, u32(trackId), u32(1), u32(delta), u32(0), u32(0));
    const moov = box('moov', trak, box('mvex', trex));
    const parts = [ftyp, moov];
    let time = 0;
    for (const sample of samples) {
        parts.push(fragment(trackId, sample, time));
        time += delta;
    }
    return concat(parts);
}

describe('fragmented mp4', () => {
    beforeAll(async () => {
        expect(await initHevcWasm(wasmBinary)).toBe(true);
    });

    test('demuxes and plays samples from moof/trun fragments', () => {
        const sets = parameterSetsOf(yuv420Inter);
        const isParameterSet = (nal: Uint8Array) => {
            const type = (nal[0] >> 1) & 0x3f;
            return type === 32 || type === 33 || type === 34;
        };
        const mp4 = muxFragmentedMp4(accessUnits(yuv420Inter, isParameterSet), 64, 48, sets);
        const track = demuxMp4Video(mp4);
        expect(track).not.toBeNull();
        expect(track!.codec).toBe('hvc1');
        expect(track!.parameterSets.length).toBe(sets.length);
        expect(track!.samples.length).toBe(12);
        expect(track!.samples[0].ptsMs).toBe(0);
        expect(track!.samples[1].ptsMs).toBe(40);
        const playback = HevcPlayback.create(mp4);
        expect(playback).not.toBeNull();
        expect(drive(playback!, 120)).not.toBeNull();
        playback!.dispose();
    });
});

describe('fragmented mp4 streaming', () => {
    beforeAll(async () => {
        expect(await initHevcWasm(wasmBinary)).toBe(true);
    });

    test('decodes frames before the whole file has arrived', () => {
        const sets = parameterSetsOf(yuv420Inter);
        const isParameterSet = (nal: Uint8Array) => {
            const type = (nal[0] >> 1) & 0x3f;
            return type === 32 || type === 33 || type === 34;
        };
        const mp4 = muxFragmentedMp4(accessUnits(yuv420Inter, isParameterSet), 64, 48, sets);
        let acc = new Uint8Array(0);
        let playback: HevcPlayback | null = null;
        let firstFrameAt = -1;
        for (let off = 0; off < mp4.length; off += 512) {
            const chunk = mp4.subarray(off, Math.min(mp4.length, off + 512));
            if (!playback) {
                acc = concat([acc, chunk]);
                playback = HevcPlayback.createStream(acc);
            } else {
                playback.appendBytes(chunk);
            }
            if (playback && firstFrameAt < 0) {
                const frame = drive(playback, 200, 8);
                if (frame) firstFrameAt = off + chunk.length;
            }
        }
        expect(playback).not.toBeNull();
        expect(firstFrameAt).toBeGreaterThan(0);
        expect(firstFrameAt).toBeLessThan(mp4.length);
        playback!.dispose();
    });
});
