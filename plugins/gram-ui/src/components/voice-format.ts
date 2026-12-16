export interface PreparedVoice {
  blob: Blob;
  mimeType: string;
  extension: string;
}

const VOICE_MIME_CANDIDATES = [
  'audio/ogg;codecs=opus',
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/mp4',
];

export function pickVoiceRecorderMime(): string {
  const MR = (globalThis as any).MediaRecorder;
  if (!MR || typeof MR.isTypeSupported !== 'function') return '';
  for (const type of VOICE_MIME_CANDIDATES) {
    try {
      if (MR.isTypeSupported(type)) return type;
    } catch {}
  }
  return '';
}

function normalizeMime(type: string): string {
  return String(type || '').split(';')[0].trim().toLowerCase();
}

function extensionForMime(mime: string): string {
  if (mime === 'audio/ogg' || mime === 'audio/opus') return 'ogg';
  if (mime === 'audio/mp4' || mime === 'audio/x-m4a' || mime === 'audio/m4a') return 'm4a';
  if (mime === 'audio/mpeg' || mime === 'audio/mp3') return 'mp3';
  if (mime === 'audio/webm') return 'webm';
  return 'ogg';
}

function asciiBytes(text: string): Uint8Array {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i) & 0xff;
  return out;
}

function readAscii(data: Uint8Array, start: number, end: number): string {
  let out = '';
  for (let i = start; i < end && i < data.length; i++) out += String.fromCharCode(data[i]);
  return out;
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

interface VintResult {
  value: number;
  length: number;
  unknown: boolean;
}

function readVint(data: Uint8Array, pos: number, keepMarker: boolean): VintResult | null {
  if (pos < 0 || pos >= data.length) return null;
  const first = data[pos];
  if (first === 0) return null;
  let len = 1;
  let mask = 0x80;
  while (len <= 8 && (first & mask) === 0) {
    mask >>= 1;
    len++;
  }
  if (len > 8 || mask === 0 || pos + len > data.length) return null;
  let value = keepMarker ? first : (first & (mask - 1));
  let allOnes = !keepMarker && ((first & (mask - 1)) === (mask - 1));
  for (let i = 1; i < len; i++) {
    const b = data[pos + i];
    if (b !== 0xff) allOnes = false;
    value = value * 256 + b;
  }
  if (!keepMarker && allOnes) return { value: 0, length: len, unknown: true };
  if (!Number.isSafeInteger(value)) return null;
  return { value, length: len, unknown: false };
}

interface EbmlElement {
  id: number;
  unknownSize: boolean;
  dataStart: number;
  dataEnd: number;
}

function readElement(data: Uint8Array, pos: number): EbmlElement | null {
  const id = readVint(data, pos, true);
  if (!id) return null;
  const size = readVint(data, pos + id.length, false);
  if (!size) return null;
  const dataStart = pos + id.length + size.length;
  if (size.unknown) {
    return { id: id.value, unknownSize: true, dataStart, dataEnd: data.length };
  }
  const dataEnd = dataStart + size.value;
  if (!Number.isFinite(dataEnd) || dataEnd < dataStart || dataEnd > data.length) return null;
  return { id: id.value, unknownSize: false, dataStart, dataEnd };
}

function readUint(data: Uint8Array, start: number, end: number): number {
  let value = 0;
  for (let i = start; i < end; i++) value = value * 256 + data[i];
  return value;
}

const EBML_IDS = {
  segment: 0x18538067,
  tracks: 0x1654ae6b,
  cluster: 0x1f43b675,
  trackEntry: 0xae,
  trackNumber: 0xd7,
  trackType: 0x83,
  codecId: 0x86,
  codecPrivate: 0x63a2,
  timecode: 0xe7,
  simpleBlock: 0xa3,
  blockGroup: 0xa0,
  block: 0xa1,
};

const LEVEL1_IDS = new Set([
  0x114d9b74,
  0x1549a966,
  0x1654ae6b,
  0x1f43b675,
  0x1c53bb6b,
  0x1254c367,
  0x1043a770,
  0x1941a469,
]);

interface WebmOpusContext {
  trackNumber: number;
  codecPrivate: Uint8Array | null;
  packets: Uint8Array[];
}

function parseTrackEntry(data: Uint8Array, start: number, end: number, ctx: WebmOpusContext): void {
  let pos = start;
  let trackNumber = 0;
  let trackType = 0;
  let codecId = '';
  let codecPrivate: Uint8Array | null = null;
  while (pos < end) {
    const el = readElement(data, pos);
    if (!el || el.unknownSize || el.dataEnd > end) break;
    if (el.id === EBML_IDS.trackNumber) trackNumber = readUint(data, el.dataStart, el.dataEnd);
    else if (el.id === EBML_IDS.trackType) trackType = readUint(data, el.dataStart, el.dataEnd);
    else if (el.id === EBML_IDS.codecId) codecId = readAscii(data, el.dataStart, el.dataEnd).replace(/\0+$/, '');
    else if (el.id === EBML_IDS.codecPrivate) codecPrivate = data.slice(el.dataStart, el.dataEnd);
    pos = el.dataEnd;
  }
  if (!ctx.trackNumber && trackNumber > 0 && codecPrivate && (codecId === 'A_OPUS' || trackType === 2)) {
    ctx.trackNumber = trackNumber;
    ctx.codecPrivate = codecPrivate;
  }
}

function parseTracks(data: Uint8Array, start: number, end: number, ctx: WebmOpusContext): void {
  let pos = start;
  while (pos < end) {
    const el = readElement(data, pos);
    if (!el || el.unknownSize || el.dataEnd > end) break;
    if (el.id === EBML_IDS.trackEntry) parseTrackEntry(data, el.dataStart, el.dataEnd, ctx);
    pos = el.dataEnd;
  }
}

function readBlockPayload(data: Uint8Array, start: number, end: number, ctx: WebmOpusContext): Uint8Array[] {
  let pos = start;
  const track = readVint(data, pos, false);
  if (!track || track.unknown) return [];
  pos += track.length;
  if (track.value !== ctx.trackNumber || pos + 3 > end) return [];
  pos += 2;
  const flags = data[pos];
  pos += 1;
  const lacing = (flags >> 1) & 3;
  const rest = data.subarray(pos, end);
  if (lacing === 0) return rest.length ? [rest.slice()] : [];
  if (lacing === 1) {
    if (rest.length < 2) return [];
    const count = rest[0] + 1;
    let p = 1;
    const sizes: number[] = [];
    let sum = 0;
    for (let i = 0; i < count - 1; i++) {
      let size = 0;
      while (p < rest.length && rest[p] === 255) {
        size += 255;
        p++;
      }
      if (p >= rest.length) return [];
      size += rest[p++];
      sizes.push(size);
      sum += size;
    }
    const last = rest.length - p - sum;
    if (last < 0) return [];
    sizes.push(last);
    const out: Uint8Array[] = [];
    let off = p;
    for (const size of sizes) {
      if (size > 0) out.push(rest.slice(off, off + size));
      off += size;
    }
    return out;
  }
  if (lacing === 2) {
    if (rest.length < 2) return [];
    const count = rest[0] + 1;
    const body = rest.subarray(1);
    if (body.length % count !== 0) return [];
    const frameLen = body.length / count;
    const out: Uint8Array[] = [];
    for (let i = 0; i < count; i++) {
      const frame = body.slice(i * frameLen, (i + 1) * frameLen);
      if (frame.length) out.push(frame);
    }
    return out;
  }
  return [];
}

function parseBlockGroup(data: Uint8Array, start: number, end: number, ctx: WebmOpusContext): void {
  let pos = start;
  while (pos < end) {
    const el = readElement(data, pos);
    if (!el || el.unknownSize || el.dataEnd > end) break;
    if (el.id === EBML_IDS.block) {
      const frames = readBlockPayload(data, el.dataStart, el.dataEnd, ctx);
      for (const frame of frames) ctx.packets.push(frame);
    }
    pos = el.dataEnd;
  }
}

function parseCluster(data: Uint8Array, el: EbmlElement, parentEnd: number, ctx: WebmOpusContext): number {
  const end = el.unknownSize ? parentEnd : Math.min(el.dataEnd, parentEnd);
  let pos = el.dataStart;
  while (pos < end) {
    if (el.unknownSize) {
      const peek = readVint(data, pos, true);
      if (!peek || LEVEL1_IDS.has(peek.value)) break;
    }
    const child = readElement(data, pos);
    if (!child || child.unknownSize || child.dataEnd > end) break;
    if (child.id === EBML_IDS.simpleBlock) {
      const frames = readBlockPayload(data, child.dataStart, child.dataEnd, ctx);
      for (const frame of frames) ctx.packets.push(frame);
    } else if (child.id === EBML_IDS.blockGroup) {
      parseBlockGroup(data, child.dataStart, child.dataEnd, ctx);
    }
    pos = child.dataEnd;
  }
  return el.unknownSize ? pos : el.dataEnd;
}

function parseSegmentChildren(data: Uint8Array, start: number, end: number, ctx: WebmOpusContext): void {
  let pos = start;
  while (pos < end) {
    const el = readElement(data, pos);
    if (!el) break;
    if (el.unknownSize) {
      if (el.id === EBML_IDS.cluster) {
        pos = parseCluster(data, el, end, ctx);
        continue;
      }
      break;
    }
    if (el.dataEnd > end) break;
    if (el.id === EBML_IDS.tracks) parseTracks(data, el.dataStart, el.dataEnd, ctx);
    else if (el.id === EBML_IDS.cluster) parseCluster(data, el, end, ctx);
    pos = el.dataEnd;
  }
}

function parseWebmOpus(data: Uint8Array): { codecPrivate: Uint8Array; packets: Uint8Array[] } | null {
  let pos = 0;
  let segment: EbmlElement | null = null;
  while (pos < data.length) {
    const el = readElement(data, pos);
    if (!el) return null;
    if (el.id === EBML_IDS.segment) {
      segment = el;
      break;
    }
    if (el.unknownSize || el.dataEnd > data.length) return null;
    pos = el.dataEnd;
  }
  if (!segment) return null;
  const ctx: WebmOpusContext = { trackNumber: 0, codecPrivate: null, packets: [] };
  const segEnd = segment.unknownSize ? data.length : Math.min(segment.dataEnd, data.length);
  parseSegmentChildren(data, segment.dataStart, segEnd, ctx);
  if (!ctx.codecPrivate || ctx.packets.length === 0) return null;
  return { codecPrivate: ctx.codecPrivate, packets: ctx.packets };
}

function opusPacketSamples(packet: Uint8Array): number {
  if (!packet.length) return 0;
  const toc = packet[0];
  const config = toc >> 3;
  const code = toc & 3;
  let frameMs: number;
  if (config < 12) frameMs = [10, 20, 40, 60][config % 4];
  else if (config < 16) frameMs = [10, 20][(config - 12) % 2];
  else frameMs = [2.5, 5, 10, 20][(config - 16) % 4];
  let frames = 1;
  if (code === 1 || code === 2) frames = 2;
  else if (code === 3) frames = packet.length > 1 ? (packet[1] & 0x3f) : 1;
  if (!Number.isFinite(frames) || frames <= 0) frames = 1;
  return Math.round(frameMs * frames * 48);
}

function defaultOpusHead(): Uint8Array {
  return new Uint8Array([
    0x4f, 0x70, 0x75, 0x73, 0x48, 0x65, 0x61, 0x64,
    0x01, 0x01, 0x38, 0x01, 0x80, 0xbb, 0x00, 0x00,
    0x00, 0x00, 0x00,
  ]);
}

function buildOpusTags(): Uint8Array {
  const vendor = asciiBytes('gram-browser');
  const out = new Uint8Array(8 + 4 + vendor.length + 4);
  out.set(asciiBytes('OpusTags'), 0);
  const view = new DataView(out.buffer);
  view.setUint32(8, vendor.length, true);
  out.set(vendor, 12);
  view.setUint32(12 + vendor.length, 0, true);
  return out;
}

let oggCrcTable: Uint32Array | null = null;

function getOggCrcTable(): Uint32Array {
  if (oggCrcTable) return oggCrcTable;
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let r = (i << 24) >>> 0;
    for (let j = 0; j < 8; j++) {
      r = ((r & 0x80000000) ? ((r << 1) ^ 0x04c11db7) : (r << 1)) >>> 0;
    }
    table[i] = r >>> 0;
  }
  oggCrcTable = table;
  return table;
}

function oggCrc32(data: Uint8Array): number {
  const table = getOggCrcTable();
  let crc = 0;
  for (let i = 0; i < data.length; i++) {
    crc = ((crc << 8) ^ table[((crc >>> 24) ^ data[i]) & 0xff]) >>> 0;
  }
  return crc >>> 0;
}

function packetSegments(packet: Uint8Array): number[] {
  const out: number[] = [];
  let remaining = packet.length;
  while (remaining >= 255) {
    out.push(255);
    remaining -= 255;
  }
  out.push(remaining);
  return out;
}

function buildOggPage(packets: Uint8Array[], headerType: number, granule: number, serial: number, seq: number): Uint8Array | null {
  const lacing: number[] = [];
  for (const packet of packets) {
    for (const seg of packetSegments(packet)) lacing.push(seg);
  }
  if (lacing.length === 0 || lacing.length > 255) return null;
  const payload = concatBytes(packets);
  const page = new Uint8Array(27 + lacing.length + payload.length);
  page[0] = 0x4f;
  page[1] = 0x67;
  page[2] = 0x67;
  page[3] = 0x53;
  page[4] = 0;
  page[5] = headerType;
  const g = Math.max(0, Math.floor(granule));
  page[6] = g & 0xff;
  page[7] = Math.floor(g / 256) & 0xff;
  page[8] = Math.floor(g / 65536) & 0xff;
  page[9] = Math.floor(g / 16777216) & 0xff;
  page[10] = Math.floor(g / 4294967296) & 0xff;
  page[11] = 0;
  page[12] = 0;
  page[13] = 0;
  const view = new DataView(page.buffer);
  view.setUint32(14, serial >>> 0, true);
  view.setUint32(18, seq >>> 0, true);
  view.setUint32(22, 0, true);
  page[26] = lacing.length;
  for (let i = 0; i < lacing.length; i++) page[27 + i] = lacing[i];
  page.set(payload, 27 + lacing.length);
  view.setUint32(22, oggCrc32(page), true);
  return page;
}

export function remuxWebmOpusToOgg(data: Uint8Array): Uint8Array | null {
  const parsed = parseWebmOpus(data);
  if (!parsed) return null;
  const head = parsed.codecPrivate.length >= 19 && readAscii(parsed.codecPrivate, 0, 8) === 'OpusHead'
    ? parsed.codecPrivate.slice()
    : defaultOpusHead();
  const preSkip = head.length >= 12 ? (head[10] | (head[11] << 8)) : 0;
  const serial = ((data.length * 2654435761) ^ 0x9e3779b9) >>> 0;
  const pages: Uint8Array[] = [];
  const headPage = buildOggPage([head], 0x02, 0, serial, 0);
  const tagsPage = buildOggPage([buildOpusTags()], 0, 0, serial, 1);
  if (!headPage || !tagsPage) return null;
  pages.push(headPage, tagsPage);
  const groups: Array<{ packets: Uint8Array[]; granule: number }> = [];
  let current: Uint8Array[] = [];
  let currentSegments = 0;
  let currentSamples = 0;
  let cumulativeSamples = 0;
  const flush = () => {
    if (!current.length) return;
    cumulativeSamples += currentSamples;
    groups.push({ packets: current, granule: preSkip + cumulativeSamples });
    current = [];
    currentSegments = 0;
    currentSamples = 0;
  };
  for (const packet of parsed.packets) {
    if (!packet.length) continue;
    const segCount = packetSegments(packet).length;
    if (segCount > 255) return null;
    const samples = opusPacketSamples(packet);
    if (current.length && (currentSegments + segCount > 255 || currentSamples >= 48000 || current.length >= 48)) flush();
    current.push(packet);
    currentSegments += segCount;
    currentSamples += samples;
  }
  flush();
  if (!groups.length) return null;
  for (let i = 0; i < groups.length; i++) {
    const group = groups[i];
    const isLast = i === groups.length - 1;
    const page = buildOggPage(group.packets, isLast ? 0x04 : 0, group.granule, serial, 2 + i);
    if (!page) return null;
    pages.push(page);
  }
  return concatBytes(pages);
}

function bytesBlob(bytes: Uint8Array, type: string): Blob {
  const copy = bytes.slice();
  return new Blob([copy.buffer as ArrayBuffer], { type });
}

function readBlobBytes(blob: Blob): Promise<Uint8Array> {
  const anyBlob = blob as any;
  if (typeof anyBlob.arrayBuffer === 'function') {
    return anyBlob.arrayBuffer().then((buf: ArrayBuffer) => new Uint8Array(buf));
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error || new Error('blob read failed'));
    reader.readAsArrayBuffer(blob);
  });
}

export async function prepareVoiceBlob(blob: Blob): Promise<PreparedVoice> {
  const rawType = normalizeMime(blob.type);
  const bytes = await readBlobBytes(blob);
  if (bytes.length >= 4 && bytes[0] === 0x4f && bytes[1] === 0x67 && bytes[2] === 0x67 && bytes[3] === 0x53) {
    return { blob: bytesBlob(bytes, 'audio/ogg'), mimeType: 'audio/ogg', extension: 'ogg' };
  }
  const isMp4 = rawType === 'audio/mp4' || rawType === 'audio/x-m4a' || rawType === 'audio/m4a'
    || (bytes.length >= 8 && readAscii(bytes, 4, 8) === 'ftyp');
  if (isMp4) {
    return { blob: bytesBlob(bytes, 'audio/mp4'), mimeType: 'audio/mp4', extension: 'm4a' };
  }
  const isWebm = rawType.includes('webm') || (bytes.length >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3);
  if (isWebm) {
    try {
      const ogg = remuxWebmOpusToOgg(bytes);
      if (ogg && ogg.length > 0) {
        return { blob: bytesBlob(ogg, 'audio/ogg'), mimeType: 'audio/ogg', extension: 'ogg' };
      }
    } catch {}
    const fallbackMime = rawType || 'audio/webm';
    return { blob: bytesBlob(bytes, fallbackMime), mimeType: fallbackMime, extension: extensionForMime(fallbackMime) };
  }
  const mime = rawType || 'audio/webm';
  return { blob: bytesBlob(bytes, mime), mimeType: mime, extension: extensionForMime(mime) };
}

export function encodeWaveformBytes(values: number[]): Uint8Array {
  const out: number[] = [];
  let acc = 0;
  let bits = 0;
  for (const raw of values) {
    const v = Math.max(0, Math.min(31, Math.round(Number(raw) || 0)));
    acc |= (v & 31) << bits;
    bits += 5;
    while (bits >= 8) {
      out.push(acc & 0xff);
      acc >>>= 8;
      bits -= 8;
    }
  }
  if (bits > 0) out.push(acc & 0xff);
  return new Uint8Array(out);
}

export function decodeWaveformBytes(raw: unknown): number[] {
  if (raw == null) return [];
  let bytes: Uint8Array | null = null;
  if (raw instanceof Uint8Array) bytes = raw;
  else if (raw instanceof ArrayBuffer) bytes = new Uint8Array(raw);
  else if (Array.isArray(raw)) {
    bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = Number(raw[i]) & 0xff;
  } else if (typeof raw === 'string') {
    const s = raw.trim();
    if (!s) return [];
    const hex = s.length % 2 === 0 && /^[0-9a-fA-F]+$/.test(s);
    if (hex) {
      bytes = new Uint8Array(s.length / 2);
      for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(s.slice(i * 2, i * 2 + 2), 16);
    } else if (typeof atob === 'function') {
      try {
        const bin = atob(s);
        bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      } catch {}
    }
  }
  if (!bytes || bytes.length === 0) return [];
  const out: number[] = [];
  let acc = 0;
  let bits = 0;
  for (const byte of bytes) {
    acc |= byte << bits;
    bits += 8;
    while (bits >= 5) {
      out.push(acc & 31);
      acc >>>= 5;
      bits -= 5;
    }
  }
  return out;
}

function hashSeed(seed: string | number | undefined): number {
  const text = String(seed ?? 'voice');
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) || 1;
}

function resample(values: number[], count: number): number[] {
  if (values.length === count) return values;
  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    const pos = (i * (values.length - 1)) / Math.max(1, count - 1);
    const a = Math.floor(pos);
    const b = Math.min(values.length - 1, a + 1);
    const k = pos - a;
    out.push(values[a] * (1 - k) + values[b] * k);
  }
  return out;
}

export function buildWaveformBars(duration: number, seed?: string | number, raw?: unknown): number[] {
  const decoded = decodeWaveformBytes(raw);
  let values: number[];
  if (decoded.length >= 6) {
    values = decoded.length > 48 ? resample(decoded, 48) : decoded;
  } else {
    const count = Math.max(18, Math.min(44, Math.round(Math.max(1, duration) * 3) + 12));
    const s = hashSeed(seed ?? String(duration));
    values = [];
    let state = s;
    for (let i = 0; i < count; i++) {
      state = (state * 9301 + 49297) % 233280;
      values.push(Math.round((state / 233280) * 31));
    }
  }
  return values.map((v) => {
    const ratio = Math.max(0, Math.min(1, Number(v) / 31));
    return Math.round(14 + ratio * 86);
  });
}
