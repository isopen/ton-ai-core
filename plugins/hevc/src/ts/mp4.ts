export type Mp4Sample = {
    offset: number;
    size: number;
    dtsMs: number;
    ptsMs: number;
    key: boolean;
};

export type Mp4VideoTrack = {
    codec: string;
    timescale: number;
    durationMs: number;
    width: number;
    height: number;
    nalLengthSize: number;
    parameterSets: Uint8Array[];
    samples: Mp4Sample[];
    fragmented?: boolean;
};

type Box = {
    type: string;
    start: number;
    body: number;
    end: number;
};

function fourccAt(bytes: Uint8Array, off: number): string {
    if (off + 4 > bytes.length) return '';
    return String.fromCharCode(bytes[off], bytes[off + 1], bytes[off + 2], bytes[off + 3]);
}

function u16(view: DataView, off: number): number {
    return view.getUint16(off, false);
}

function u32(view: DataView, off: number): number {
    return view.getUint32(off, false);
}

function u64(view: DataView, off: number): number {
    return u32(view, off) * 0x100000000 + u32(view, off + 4);
}

function i32(view: DataView, off: number): number {
    return view.getInt32(off, false);
}

function viewOf(bytes: Uint8Array): DataView {
    return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function readBoxes(bytes: Uint8Array, view: DataView, start: number, end: number): Box[] {
    const out: Box[] = [];
    let off = start;
    while (off + 8 <= end) {
        let size = u32(view, off);
        const type = fourccAt(bytes, off + 4);
        let body = off + 8;
        if (size === 1) {
            if (off + 16 > end) break;
            size = u64(view, off + 8);
            body = off + 16;
        } else if (size === 0) {
            size = end - off;
        }
        if (size < 8 || off + size > end) break;
        out.push({ type, start: off, body, end: off + size });
        off += size;
    }
    return out;
}

function findBox(list: Box[], type: string): Box | null {
    return list.find((b) => b.type === type) ?? null;
}

function childBoxes(bytes: Uint8Array, view: DataView, parent: Box): Box[] {
    return readBoxes(bytes, view, parent.body, parent.end);
}

function childBox(bytes: Uint8Array, view: DataView, parent: Box, type: string): Box | null {
    return findBox(childBoxes(bytes, view, parent), type);
}

function handlerType(bytes: Uint8Array, view: DataView, hdlr: Box): string {
    if (hdlr.body + 12 > hdlr.end) return '';
    return fourccAt(bytes, hdlr.body + 8);
}

function parseStsd(bytes: Uint8Array, view: DataView, stsd: Box): { codec: string; width: number; height: number; nalLengthSize: number; parameterSets: Uint8Array[] } | null {
    if (stsd.body + 8 > stsd.end) return null;
    const count = u32(view, stsd.body + 4);
    let off = stsd.body + 8;
    for (let i = 0; i < count && off + 8 <= stsd.end; i += 1) {
        const size = u32(view, off);
        if (size < 8 || off + size > stsd.end) return null;
        const codec = fourccAt(bytes, off + 4);
        const entryEnd = off + size;
        let width = 0;
        let height = 0;
        let nalLengthSize = 4;
        const parameterSets: Uint8Array[] = [];
        if (off + 86 <= entryEnd) {
            width = u16(view, off + 32);
            height = u16(view, off + 34);
            const inner = readBoxes(bytes, view, off + 86, entryEnd);
            const hvcC = findBox(inner, 'hvcC');
            const avcC = findBox(inner, 'avcC');
            if (hvcC && hvcC.body + 22 <= hvcC.end) {
                nalLengthSize = (bytes[hvcC.body + 21] & 3) + 1;
                let pos = hvcC.body + 22;
                const arrays = bytes[pos];
                pos += 1;
                for (let a = 0; a < arrays && pos + 3 <= hvcC.end; a += 1) {
                    pos += 1;
                    const numNalus = u16(view, pos);
                    pos += 2;
                    for (let n = 0; n < numNalus && pos + 2 <= hvcC.end; n += 1) {
                        const len = u16(view, pos);
                        pos += 2;
                        if (pos + len > hvcC.end) break;
                        parameterSets.push(bytes.slice(pos, pos + len));
                        pos += len;
                    }
                }
            } else if (avcC && avcC.body + 5 <= avcC.end) {
                nalLengthSize = (bytes[avcC.body + 4] & 3) + 1;
            }
        }
        return { codec, width, height, nalLengthSize, parameterSets };
    }
    return null;
}

function parseStts(view: DataView, stts: Box, count: number): number[] {
    const deltas: number[] = new Array(count).fill(0);
    if (stts.body + 8 > stts.end) return deltas;
    const entries = u32(view, stts.body + 4);
    let off = stts.body + 8;
    let index = 0;
    for (let i = 0; i < entries && off + 8 <= stts.end && index < count; i += 1) {
        const n = u32(view, off);
        const delta = u32(view, off + 4);
        for (let j = 0; j < n && index < count; j += 1) deltas[index++] = delta;
        off += 8;
    }
    return deltas;
}

function parseCtts(view: DataView, ctts: Box, count: number, version: number): number[] {
    const offsets: number[] = new Array(count).fill(0);
    if (ctts.body + 8 > ctts.end) return offsets;
    const entries = u32(view, ctts.body + 4);
    let off = ctts.body + 8;
    let index = 0;
    for (let i = 0; i < entries && off + 8 <= ctts.end && index < count; i += 1) {
        const n = u32(view, off);
        const value = version === 1 ? i32(view, off + 4) : u32(view, off + 4);
        for (let j = 0; j < n && index < count; j += 1) offsets[index++] = value;
        off += 8;
    }
    return offsets;
}

function parseStsz(view: DataView, stsz: Box): number[] {
    if (stsz.body + 12 > stsz.end) return [];
    const fixed = u32(view, stsz.body + 4);
    const count = u32(view, stsz.body + 8);
    const sizes: number[] = new Array(count).fill(fixed);
    if (fixed !== 0) return sizes;
    let off = stsz.body + 12;
    for (let i = 0; i < count && off + 4 <= stsz.end; i += 1) {
        sizes[i] = u32(view, off);
        off += 4;
    }
    return sizes;
}

function parseStco(view: DataView, box: Box, wide: boolean): number[] {
    if (box.body + 8 > box.end) return [];
    const count = u32(view, box.body + 4);
    const out: number[] = [];
    let off = box.body + 8;
    for (let i = 0; i < count && off + (wide ? 8 : 4) <= box.end; i += 1) {
        out.push(wide ? u64(view, off) : u32(view, off));
        off += wide ? 8 : 4;
    }
    return out;
}

function parseStsc(view: DataView, stsc: Box): Array<{ firstChunk: number; samplesPerChunk: number }> {
    if (stsc.body + 8 > stsc.end) return [];
    const entries = u32(view, stsc.body + 4);
    const out: Array<{ firstChunk: number; samplesPerChunk: number }> = [];
    let off = stsc.body + 8;
    for (let i = 0; i < entries && off + 12 <= stsc.end; i += 1) {
        out.push({ firstChunk: u32(view, off), samplesPerChunk: u32(view, off + 4) });
        off += 12;
    }
    return out;
}

function parseStss(view: DataView, stss: Box): Set<number> {
    const out = new Set<number>();
    if (stss.body + 8 > stss.end) return out;
    const count = u32(view, stss.body + 4);
    let off = stss.body + 8;
    for (let i = 0; i < count && off + 4 <= stss.end; i += 1) {
        out.add(u32(view, off));
        off += 4;
    }
    return out;
}

function parseTrak(bytes: Uint8Array, view: DataView, trak: Box): { track: Mp4VideoTrack; trackId: number } | null {
    const mdia = childBox(bytes, view, trak, 'mdia');
    if (!mdia) return null;
    const hdlr = childBox(bytes, view, mdia, 'hdlr');
    if (!hdlr || handlerType(bytes, view, hdlr) !== 'vide') return null;
    const mdhd = childBox(bytes, view, mdia, 'mdhd');
    if (!mdhd || mdhd.body + 20 > mdhd.end) return null;
    const mdhdVersion = u32(view, mdhd.body) >>> 24;
    const timescale = mdhdVersion === 1 ? u32(view, mdhd.body + 20) : u32(view, mdhd.body + 12);
    const mediaDuration = mdhdVersion === 1 ? u64(view, mdhd.body + 24) : u32(view, mdhd.body + 16);
    if (!timescale) return null;

    const minf = childBox(bytes, view, mdia, 'minf');
    const stbl = minf ? childBox(bytes, view, minf, 'stbl') : null;
    if (!stbl) return null;
    const stsd = childBox(bytes, view, stbl, 'stsd');
    const stts = childBox(bytes, view, stbl, 'stts');
    const stsc = childBox(bytes, view, stbl, 'stsc');
    const stsz = childBox(bytes, view, stbl, 'stsz');
    const stco = childBox(bytes, view, stbl, 'stco');
    const co64 = childBox(bytes, view, stbl, 'co64');
    if (!stsd) return null;

    const desc = parseStsd(bytes, view, stsd);
    if (!desc) return null;

    const sizes = stsz ? parseStsz(view, stsz) : [];
    const count = sizes.length;
    const deltas = stts ? parseStts(view, stts, count) : new Array(count).fill(0);
    const ctts = childBox(bytes, view, stbl, 'ctts');
    const cttsVersion = ctts ? u32(view, ctts.body) >>> 24 : 0;
    const offsets = ctts ? parseCtts(view, ctts, count, cttsVersion) : new Array(count).fill(0);
    const chunks = stco || co64 ? parseStco(view, (stco ?? co64) as Box, !stco) : [];
    const runs = stsc ? parseStsc(view, stsc) : [];
    const stss = childBox(bytes, view, stbl, 'stss');
    const keys = stss ? parseStss(view, stss) : null;

    const dtsTicks: number[] = new Array(count);
    const ptsTicks: number[] = new Array(count);
    let acc = 0;
    for (let i = 0; i < count; i += 1) {
        dtsTicks[i] = acc;
        ptsTicks[i] = acc + offsets[i];
        acc += deltas[i];
    }

    const toMs = (ticks: number) => (ticks * 1000) / timescale;
    const samples: Mp4Sample[] = [];
    let sampleIndex = 0;
    for (let chunk = 0; chunk < chunks.length && sampleIndex < count; chunk += 1) {
        let run = runs[0];
        for (const r of runs) if (r.firstChunk <= chunk + 1) run = r;
        let offset = chunks[chunk];
        for (let j = 0; j < run.samplesPerChunk && sampleIndex < count; j += 1) {
            const size = sizes[sampleIndex];
            if (size > 0 && offset + size <= bytes.length) {
                samples.push({
                    offset,
                    size,
                    dtsMs: toMs(dtsTicks[sampleIndex]),
                    ptsMs: toMs(ptsTicks[sampleIndex]),
                    key: keys ? keys.has(sampleIndex + 1) : true,
                });
            }
            offset += size;
            sampleIndex += 1;
        }
    }
    const last = samples[samples.length - 1];
    return {
        trackId: trackIdOf(bytes, view, trak),
        track: {
            codec: desc.codec,
            timescale,
            durationMs: mediaDuration > 0 ? toMs(mediaDuration) : last ? last.dtsMs : 0,
            width: desc.width,
            height: desc.height,
            nalLengthSize: desc.nalLengthSize,
            parameterSets: desc.parameterSets,
            samples,
        },
    };
}

function trackIdOf(bytes: Uint8Array, view: DataView, trak: Box): number {
    const tkhd = childBox(bytes, view, trak, 'tkhd');
    if (!tkhd || tkhd.body + 4 > tkhd.end) return 0;
    const version = u32(view, tkhd.body) >>> 24;
    const off = tkhd.body + (version === 1 ? 4 + 8 + 8 : 4 + 4 + 4);
    if (off + 4 > tkhd.end) return 0;
    return u32(view, off);
}

function trexDefaults(bytes: Uint8Array, view: DataView, moov: Box, trackId: number): { duration: number; size: number; flags: number } {
    const none = { duration: 0, size: 0, flags: 0 };
    if (!trackId) return none;
    const mvex = childBox(bytes, view, moov, 'mvex');
    if (!mvex) return none;
    for (const box of childBoxes(bytes, view, mvex)) {
        if (box.type !== 'trex' || box.body + 24 > box.end) continue;
        if (u32(view, box.body + 4) !== trackId) continue;
        return { duration: u32(view, box.body + 12), size: u32(view, box.body + 16), flags: u32(view, box.body + 20) };
    }
    return none;
}

function parseFragments(bytes: Uint8Array, view: DataView, trackId: number, timescale: number, trex: { duration: number; size: number; flags: number }): Mp4Sample[] {
    const out: Mp4Sample[] = [];
    if (!trackId || !timescale) return out;
    const toMs = (ticks: number) => (ticks * 1000) / timescale;
    let decodeTicks = 0;
    for (const moof of readBoxes(bytes, view, 0, bytes.length)) {
        if (moof.type !== 'moof') continue;
        for (const traf of childBoxes(bytes, view, moof)) {
            if (traf.type !== 'traf') continue;
            const tfhd = childBox(bytes, view, traf, 'tfhd');
            if (!tfhd || tfhd.body + 8 > tfhd.end) continue;
            const tfFlags = u32(view, tfhd.body) & 0xffffff;
            if (u32(view, tfhd.body + 4) !== trackId) continue;
            let off = tfhd.body + 8;
            let baseData = moof.start;
            if (tfFlags & 0x000001) {
                if (off + 8 > tfhd.end) continue;
                baseData = u64(view, off);
                off += 8;
            }
            if (tfFlags & 0x000002) off += 4;
            let defDuration = trex.duration;
            if (tfFlags & 0x000008) { defDuration = u32(view, off); off += 4; }
            let defSize = trex.size;
            if (tfFlags & 0x000010) { defSize = u32(view, off); off += 4; }
            let defFlags = trex.flags;
            if (tfFlags & 0x000020) { defFlags = u32(view, off); off += 4; }
            const tfdt = childBox(bytes, view, traf, 'tfdt');
            if (tfdt && tfdt.body + 4 <= tfdt.end) {
                const version = u32(view, tfdt.body) >>> 24;
                decodeTicks = version === 1 ? u64(view, tfdt.body + 4) : u32(view, tfdt.body + 4);
            }
            for (const trun of childBoxes(bytes, view, traf)) {
                if (trun.type !== 'trun' || trun.body + 8 > trun.end) continue;
                const trFlags = u32(view, trun.body) & 0xffffff;
                const trVersion = u32(view, trun.body) >>> 24;
                const count = u32(view, trun.body + 4);
                let o = trun.body + 8;
                let dataPos = baseData;
                if (trFlags & 0x000001) { dataPos = baseData + i32(view, o); o += 4; }
                let firstFlags: number | null = null;
                if (trFlags & 0x000004) { firstFlags = u32(view, o); o += 4; }
                for (let i = 0; i < count; i += 1) {
                    let duration = defDuration;
                    let size = defSize;
                    let flags = defFlags;
                    let cts = 0;
                    if (trFlags & 0x000100) { duration = u32(view, o); o += 4; }
                    if (trFlags & 0x000200) { size = u32(view, o); o += 4; }
                    if (trFlags & 0x000400) { flags = u32(view, o); o += 4; }
                    if (trFlags & 0x000800) { cts = trVersion === 1 ? i32(view, o) : u32(view, o); o += 4; }
                    if (i === 0 && firstFlags !== null) flags = firstFlags;
                    if (size > 0 && dataPos + size <= bytes.length) {
                        out.push({
                            offset: dataPos,
                            size,
                            dtsMs: toMs(decodeTicks),
                            ptsMs: toMs(decodeTicks + cts),
                            key: (flags & 0x00010000) === 0,
                        });
                    }
                    dataPos += size;
                    decodeTicks += duration;
                }
            }
        }
    }
    return out;
}

export function demuxMp4Video(bytes: Uint8Array, allowEmpty = false): Mp4VideoTrack | null {
    if (bytes.length < 16) return null;
    const view = viewOf(bytes);
    const top = readBoxes(bytes, view, 0, bytes.length);
    const moov = findBox(top, 'moov');
    if (!moov) return null;
    const fragmented = top.some((b) => b.type === 'moof');
    for (const trak of childBoxes(bytes, view, moov)) {
        if (trak.type !== 'trak') continue;
        const parsed = parseTrak(bytes, view, trak);
        if (!parsed) continue;
        let samples = parsed.track.samples;
        if (!samples.length && fragmented) {
            samples = parseFragments(bytes, view, parsed.trackId, parsed.track.timescale, trexDefaults(bytes, view, moov, parsed.trackId));
        }
        if (!samples.length && !allowEmpty) continue;
        const last = samples[samples.length - 1];
        return { ...parsed.track, samples, fragmented, durationMs: parsed.track.durationMs > 0 ? parsed.track.durationMs : last ? last.dtsMs : 0 };
    }
    return null;
}

export function describeMp4(bytes: Uint8Array): string {
    if (bytes.length < 16) return 'size=' + bytes.length + ' short';
    const view = viewOf(bytes);
    const top = readBoxes(bytes, view, 0, bytes.length);
    const parts = top.map((b) => b.type + ':' + (b.end - b.start));
    const moov = findBox(top, 'moov');
    const traks: string[] = [];
    if (moov) {
        for (const trak of childBoxes(bytes, view, moov)) {
            if (trak.type !== 'trak') continue;
            const mdia = childBox(bytes, view, trak, 'mdia');
            const hdlr = mdia ? childBox(bytes, view, mdia, 'hdlr') : null;
            const handler = hdlr ? handlerType(bytes, view, hdlr) : '?';
            const minf = mdia ? childBox(bytes, view, mdia, 'minf') : null;
            const stbl = minf ? childBox(bytes, view, minf, 'stbl') : null;
            const stsd = stbl ? childBox(bytes, view, stbl, 'stsd') : null;
            const desc = stsd ? parseStsd(bytes, view, stsd) : null;
            const parsed = parseTrak(bytes, view, trak);
            traks.push(handler + '/' + (desc ? desc.codec + ' ' + desc.width + 'x' + desc.height : 'no-stsd') + (parsed ? ' samples=' + parsed.track.samples.length : ' unparsed'));
        }
    }
    return 'size=' + bytes.length + ' head=' + Array.from(bytes.subarray(0, 24), (x) => x.toString(16).padStart(2, '0')).join('') + ' top=' + parts.join(',') + ' traks=[' + traks.join(' ') + ']';
}
