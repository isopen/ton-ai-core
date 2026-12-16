/**
 * @jest-environment jsdom
 */
import {
  buildWaveformBars,
  decodeWaveformBytes,
  encodeWaveformBytes,
  pickVoiceRecorderMime,
  prepareVoiceBlob,
  remuxWebmOpusToOgg,
} from '../dist/components/voice-format.js';

function ascii(text: string): Uint8Array {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i) & 0xff;
  return out;
}

function readBlob(blob: Blob): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error || new Error('read failed'));
    reader.readAsArrayBuffer(blob);
  });
}

function concat(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

function sizeVint(n: number): Uint8Array {
  let len = 1;
  while (len < 8 && n >= Math.pow(2, 7 * len) - 1) len++;
  const out = new Uint8Array(len);
  let value = n;
  for (let i = len - 1; i >= 1; i--) {
    out[i] = value & 0xff;
    value = Math.floor(value / 256);
  }
  const marker = 0x80 >> (len - 1);
  out[0] = marker | (value & (marker - 1));
  return out;
}

function el(id: number[], payload: Uint8Array, unknown = false): Uint8Array {
  return concat([
    Uint8Array.from(id),
    unknown ? Uint8Array.from([0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]) : sizeVint(payload.length),
    payload,
  ]);
}

function block(packet: Uint8Array, rel = 0): Uint8Array {
  const payload = new Uint8Array(4 + packet.length);
  payload[0] = 0x81;
  payload[1] = (rel >> 8) & 0xff;
  payload[2] = rel & 0xff;
  payload[3] = 0x80;
  payload.set(packet, 4);
  return el([0xa3], payload);
}

function syntheticWebm(opts: { unknownSegment?: boolean; unknownCluster?: boolean; packets?: Uint8Array[] } = {}): Uint8Array {
  const opusHead = Uint8Array.from([
    0x4f, 0x70, 0x75, 0x73, 0x48, 0x65, 0x61, 0x64,
    0x01, 0x01, 0x00, 0x00, 0x80, 0xbb, 0x00, 0x00, 0x00, 0x00, 0x00,
  ]);
  const trackEntry = el([0xae], concat([
    el([0xd7], Uint8Array.from([0x01])),
    el([0x83], Uint8Array.from([0x02])),
    el([0x86], ascii('A_OPUS')),
    el([0x63, 0xa2], opusHead),
  ]));
  const tracks = el([0x16, 0x54, 0xae, 0x6b], trackEntry);
  const info = el([0x15, 0x49, 0xa9, 0x66], el([0x2a, 0xd7, 0xb1], Uint8Array.from([0x0f, 0x42, 0x40])));
  const packets = opts.packets || [
    Uint8Array.from([0x08, 0x11, 0x22]),
    Uint8Array.from([0x08, 0x33, 0x44]),
    Uint8Array.from([0x08, 0x55, 0x66]),
  ];
  const clusterPayload = concat([
    el([0xe7], Uint8Array.from([0x00, 0x00])),
    ...packets.map((packet, i) => block(packet, i * 20)),
  ]);
  const cluster = el([0x1f, 0x43, 0xb6, 0x75], clusterPayload, !!opts.unknownCluster);
  const segment = el([0x18, 0x53, 0x80, 0x67], concat([info, tracks, cluster]), !!opts.unknownSegment);
  return concat([el([0x1a, 0x45, 0xdf, 0xa3], new Uint8Array(0)), segment]);
}

function oggPages(buf: Uint8Array) {
  const pages: Array<{ headerType: number; granule: number; payload: Uint8Array; segments: number }> = [];
  let pos = 0;
  while (pos + 27 <= buf.length) {
    expect(String.fromCharCode(buf[pos], buf[pos + 1], buf[pos + 2], buf[pos + 3])).toBe('OggS');
    const headerType = buf[pos + 5];
    const granule = buf[pos + 6] + buf[pos + 7] * 256 + buf[pos + 8] * 65536 + buf[pos + 9] * 16777216
      + buf[pos + 10] * 4294967296 + buf[pos + 11] * 1099511627776;
    const segCount = buf[pos + 26];
    const lacing = Array.from(buf.subarray(pos + 27, pos + 27 + segCount));
    const payloadLen = lacing.reduce((n, v) => n + v, 0);
    const payloadStart = pos + 27 + segCount;
    const payload = buf.subarray(payloadStart, payloadStart + payloadLen);
    pages.push({ headerType, granule, payload, segments: segCount });
    pos = payloadStart + payloadLen;
  }
  return pages;
}

describe('voice recording format', () => {
  test('picks the first supported MediaRecorder mime type', () => {
    const original = (globalThis as any).MediaRecorder;
    try {
      (globalThis as any).MediaRecorder = { isTypeSupported: (type: string) => type === 'audio/webm;codecs=opus' };
      expect(pickVoiceRecorderMime()).toBe('audio/webm;codecs=opus');
      (globalThis as any).MediaRecorder = { isTypeSupported: () => false };
      expect(pickVoiceRecorderMime()).toBe('');
    } finally {
      if (original === undefined) delete (globalThis as any).MediaRecorder;
      else (globalThis as any).MediaRecorder = original;
    }
  });

  test('remuxes WebM Opus packets into Ogg Opus with header pages and EOS granule', () => {
    const input = syntheticWebm();
    const ogg = remuxWebmOpusToOgg(input);
    expect(ogg).not.toBeNull();
    const pages = oggPages(ogg!);
    expect(pages.length).toBeGreaterThanOrEqual(3);
    expect(pages[0].headerType & 0x02).toBe(0x02);
    expect(String.fromCharCode(...pages[0].payload.subarray(0, 8))).toBe('OpusHead');
    expect(String.fromCharCode(...pages[1].payload.subarray(0, 8))).toBe('OpusTags');
    expect(pages[pages.length - 1].headerType & 0x04).toBe(0x04);
    expect(pages[pages.length - 1].granule).toBe(2880);
    const audio = concat(pages.slice(2).map((p) => p.payload));
    expect(Array.from(audio.subarray(0, 3))).toEqual([0x08, 0x11, 0x22]);
    expect(Array.from(audio.subarray(3, 6))).toEqual([0x08, 0x33, 0x44]);
    expect(Array.from(audio.subarray(6, 9))).toEqual([0x08, 0x55, 0x66]);
  });

  test('remuxes unknown-size segment and cluster variants', () => {
    const ogg = remuxWebmOpusToOgg(syntheticWebm({ unknownSegment: true, unknownCluster: true }));
    expect(ogg).not.toBeNull();
    const pages = oggPages(ogg!);
    expect(pages[pages.length - 1].granule).toBe(2880);
  });

  test('returns null for non-WebM or unsupported input', () => {
    expect(remuxWebmOpusToOgg(Uint8Array.from([1, 2, 3, 4]))).toBeNull();
  });

  test('prepareVoiceBlob converts WebM Opus blobs to audio/ogg and preserves Ogg/MP4', async () => {
    const webm = syntheticWebm();
    const prepared = await prepareVoiceBlob(new Blob([webm], { type: 'audio/webm;codecs=opus' }));
    expect(prepared.mimeType).toBe('audio/ogg');
    expect(prepared.extension).toBe('ogg');
    expect(prepared.blob.type).toBe('audio/ogg');
    const bytes = await readBlob(prepared.blob);
    expect(String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3])).toBe('OggS');

    const mp4 = await prepareVoiceBlob(new Blob([Uint8Array.from([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70])], { type: 'audio/mp4;codecs=mp4a.40.2' }));
    expect(mp4.mimeType).toBe('audio/mp4');
    expect(mp4.extension).toBe('m4a');

    const existingOgg = await prepareVoiceBlob(new Blob([Uint8Array.from([0x4f, 0x67, 0x67, 0x53, 1])], { type: 'audio/ogg;codecs=opus' }));
    expect(existingOgg.mimeType).toBe('audio/ogg');
    expect(existingOgg.extension).toBe('ogg');
  });

  test('falls back to original bytes when WebM remux fails', async () => {
    const prepared = await prepareVoiceBlob(new Blob([Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3, 0, 1])], { type: 'audio/webm' }));
    expect(prepared.mimeType).toBe('audio/webm');
    expect(prepared.extension).toBe('webm');
    expect(prepared.blob.size).toBe(6);
  });
});

describe('voice waveform helpers', () => {
  test('packs and unpacks 5-bit waveform values including hex strings', () => {
    const values = [0, 1, 2, 15, 16, 30, 31, 7];
    const bytes = encodeWaveformBytes(values);
    expect(decodeWaveformBytes(bytes)).toEqual(values);
    const hex = Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
    expect(decodeWaveformBytes(hex)).toEqual(values);
  });

  test('builds deterministic fallback bars and uses provided waveform bytes', () => {
    const a = buildWaveformBars(5, 'seed-1');
    const b = buildWaveformBars(5, 'seed-1');
    expect(a).toEqual(b);
    expect(a.length).toBeGreaterThanOrEqual(18);
    expect(a.every((h) => h >= 14 && h <= 100)).toBe(true);

    const encoded = encodeWaveformBytes([0, 31, 15, 31, 0, 10, 20, 25]);
    const fromBytes = buildWaveformBars(5, 'other', encoded);
    expect(fromBytes.length).toBe(8);
    expect(fromBytes[1]).toBe(100);
    expect(fromBytes[0]).toBe(14);
  });
});
