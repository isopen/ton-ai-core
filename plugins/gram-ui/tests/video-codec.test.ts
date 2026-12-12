/**
 * @jest-environment jsdom
 */
import { sniffMp4VideoCodec } from '../dist/components/video-codec.js';

function u32(n: number): number[] {
  return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
}

function ascii(s: string): number[] {
  return [...s].map((c) => c.charCodeAt(0));
}

function box(type: string, payload: number[]): number[] {
  return [...u32(8 + payload.length), ...ascii(type), ...payload];
}

function sampleEntry(format: string): number[] {
  return box(format, new Array(8).fill(0));
}

function stsd(formats: string[]): number[] {
  return box('stsd', [0, 0, 0, 0, ...u32(formats.length), ...formats.flatMap(sampleEntry)]);
}

function hdlr(handler: string): number[] {
  return box('hdlr', [0, 0, 0, 0, ...u32(0), ...ascii(handler), ...new Array(13).fill(0)]);
}

function trak(handler: string, formats: string[]): number[] {
  return box('trak', box('mdia', [...hdlr(handler), ...box('minf', box('stbl', stsd(formats)))]));
}

function moov(...traks: number[][]): number[] {
  return box('moov', traks.flat());
}

function toBuffer(bytes: number[]): Uint8Array {
  return new Uint8Array(bytes);
}

describe('sniffMp4VideoCodec', () => {
  test('reads the video sample entry fourcc (hvc1)', () => {
    expect(sniffMp4VideoCodec(toBuffer(moov(trak('vide', ['hvc1']))))).toBe('hvc1');
  });

  test('skips audio tracks and returns the video codec (avc1)', () => {
    expect(sniffMp4VideoCodec(toBuffer(moov(trak('soun', ['mp4a']), trak('vide', ['avc1']))))).toBe('avc1');
  });

  test('returns empty string when only audio tracks exist', () => {
    expect(sniffMp4VideoCodec(toBuffer(moov(trak('soun', ['mp4a']))))).toBe('');
  });

  test('returns empty string for garbage, empty and truncated input', () => {
    expect(sniffMp4VideoCodec(null)).toBe('');
    expect(sniffMp4VideoCodec(new Uint8Array(0))).toBe('');
    const good = toBuffer(moov(trak('vide', ['avc1'])));
    expect(sniffMp4VideoCodec(good.slice(0, 12))).toBe('');
    expect(sniffMp4VideoCodec(toBuffer([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]))).toBe('');
  });

  test('handles a box claiming a size larger than the buffer', () => {
    const bytes = [...u32(1000), ...ascii('moov'), ...u32(8), ...ascii('trak')];
    expect(sniffMp4VideoCodec(toBuffer(bytes))).toBe('');
  });
});
