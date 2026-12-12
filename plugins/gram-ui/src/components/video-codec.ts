const MAX_DEPTH = 8;

const CONTAINER_BOXES = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl']);

function fourcc(bytes: Uint8Array, at: number): string {
  if (at + 4 > bytes.length) return '';
  return String.fromCharCode(bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]);
}

function readU32(bytes: Uint8Array, at: number): number {
  if (at + 4 > bytes.length) return 0;
  return ((bytes[at] << 24) >>> 0) + (bytes[at + 1] << 16) + (bytes[at + 2] << 8) + bytes[at + 3];
}

interface Box {
  type: string;
  start: number;
  payload: number;
  end: number;
}

function readBox(bytes: Uint8Array, at: number, limit: number): Box | null {
  if (at + 8 > limit) return null;
  const size = readU32(bytes, at);
  const type = fourcc(bytes, at + 4);
  if (!type.trim()) return null;
  let header = 8;
  let end = size;
  if (size === 1) {
    if (at + 16 > limit) return null;
    const hi = readU32(bytes, at + 8);
    const lo = readU32(bytes, at + 12);
    end = hi * 0x100000000 + lo;
    header = 16;
  } else if (size === 0) {
    end = limit - at;
  }
  if (end < header || at + end > limit) return null;
  return { type, start: at, payload: at + header, end: at + end };
}

function walk(
  bytes: Uint8Array,
  start: number,
  limit: number,
  handler: string | null,
  depth: number,
  onVideoStsd: (format: string) => void,
): void {
  if (depth > MAX_DEPTH) return;
  let at = start;
  while (at < limit) {
    const box = readBox(bytes, at, limit);
    if (!box) return;
    if (box.type === 'hdlr') {
      const type = fourcc(bytes, box.payload + 8);
      if (type) handler = type;
    } else if (box.type === 'stsd' && handler === 'vide') {
      const count = readU32(bytes, box.payload + 4);
      if (count > 0 && box.payload + 16 <= box.end) {
        const format = fourcc(bytes, box.payload + 12);
        if (format) onVideoStsd(format);
      }
    } else if (CONTAINER_BOXES.has(box.type)) {
      walk(bytes, box.payload, box.end, handler, depth + 1, onVideoStsd);
    }
    at = box.end;
  }
}

export function sniffMp4VideoCodec(data: ArrayBuffer | Uint8Array | null | undefined): string {
  if (!data) return '';
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (bytes.length < 16) return '';
  let codec = '';
  walk(bytes, 0, bytes.length, null, 0, (format) => {
    if (!codec) codec = format;
  });
  return codec;
}
