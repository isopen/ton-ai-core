/**
 * @jest-environment jsdom
 */

import { TextDecoder, TextEncoder } from 'node:util';
import { webcrypto } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

(globalThis as any).TextDecoder = TextDecoder;
(globalThis as any).TextEncoder = TextEncoder;
Object.defineProperty(globalThis, 'crypto', {
  value: webcrypto,
  writable: true,
  configurable: true,
});

jest.mock('../src/utils/gram-db', () => ({
  getGramDb: () => (globalThis as any).__testGramDb,
}));

const TW = require('../src/worker/telegram-worker') as any;

describe('photoDownloadPriority (TDLib-style 1-32 scale)', () => {
  test('explicit priority above the router default wins and is clamped to 32', () => {
    expect(TW.photoDownloadPriority('story:user_111:3', 8)).toBe(8);
    expect(TW.photoDownloadPriority('avatar_user_111', 16)).toBe(16);
    expect(TW.photoDownloadPriority(42, 99)).toBe(32);
    expect(TW.photoDownloadPriority(42, 2)).toBe(2);
  });

  test('without an explicit priority the kind decides: story highest, avatar low, other photo mid', () => {
    expect(TW.photoDownloadPriority('story:user_111:3')).toBe(32);
    expect(TW.photoDownloadPriority('avatar_user_111')).toBe(4);
    expect(TW.photoDownloadPriority(42)).toBe(16);
    expect(TW.photoDownloadPriority(undefined)).toBe(16);
  });

  test('range downloads cap parts at 256KB which the server accepts on origin and CDN', () => {
    expect(TW.rangeDownloadPartSize(512 * 1024)).toBe(256 * 1024);
    expect(TW.rangeDownloadPartSize(256 * 1024)).toBe(256 * 1024);
    expect(TW.rangeDownloadPartSize(2 * 1024 * 1024)).toBe(256 * 1024);
    expect(TW.rangeDownloadPartSize(100000)).toBe(96 * 1024);
    expect(TW.rangeDownloadPartSize(1024)).toBe(64 * 1024);
    expect(TW.rangeDownloadPartSize(0)).toBe(256 * 1024);
    expect(TW.rangeDownloadPartSize(undefined)).toBe(256 * 1024);
  });

  test('range parts complete short reads while whole-file parts keep the single-call form', () => {
    const src = readFileSync(join(__dirname, '..', 'src', 'worker', 'telegram-worker.ts'), 'utf8');
    expect(src).toContain('doCall(BigInt(partIdx * PART_SIZE), PART_SIZE, false)');
    expect(src).toContain('while (got < expectedPartSize)');
    expect(src).toContain('firstChunk.length < firstExpected');
    expect(src).toContain('alignedGetFileLimit(expectedPartSize - got)');
    expect(src).toContain('!hasRange && !fileSmall');
  });

  test('range limits stay 4KB-aligned and use precise past EOF', () => {
    const src = readFileSync(join(__dirname, '..', 'src', 'worker', 'telegram-worker.ts'), 'utf8');
    expect(src).toContain('const roundedUp = hasRange && reqLimRaw % 4096 !== 0');
    expect(src).toContain('const reqLim = roundedUp ? Math.ceil(reqLimRaw / 4096) * 4096 : reqLimRaw');
    expect(src).toContain('const preciseReq = precise || roundedUp');
    expect(src).toContain('cdnDcId > 0 && cdnFileToken && !roundedUp');
    expect(src).toContain('precise: preciseReq');
    expect(src).toContain('precise: roundedUp');
  });

  test('getFile limits are aligned up to a 4KB multiple', () => {
    expect(TW.alignedGetFileLimit(50302)).toBe(53248);
    expect(TW.alignedGetFileLimit(4096)).toBe(4096);
    expect(TW.alignedGetFileLimit(1)).toBe(4096);
    expect(TW.alignedGetFileLimit(412000)).toBe(256 * 1024);
    expect(TW.alignedGetFileLimit(512 * 1024)).toBe(256 * 1024);
    expect(TW.alignedGetFileLimit(0)).toBe(4096);
  });

  test('clampGetFileLimit never requests beyond the known file size like TDLib', () => {
    expect(TW.clampGetFileLimit(0, 262144, 500000)).toBe(262144);
    expect(TW.clampGetFileLimit(786432, 262144, 900000)).toBe(113568);
    expect(TW.clampGetFileLimit(900000, 262144, 900000)).toBe(0);
    expect(TW.clampGetFileLimit(1000000, 262144, 900000)).toBe(0);
    expect(TW.clampGetFileLimit(0, 65536, 0)).toBe(65536);
    expect(TW.clampGetFileLimit(500, 65536, 0)).toBe(65536);
  });

  test('selectPartSize follows the TDLib growth formula capped at 512KB', () => {
    const MB = 1024 * 1024;
    expect(TW.selectPartSize(0)).toBe(64 * 1024);
    expect(TW.selectPartSize(100 * MB)).toBe(64 * 1024);
    expect(TW.selectPartSize(300 * MB)).toBe(128 * 1024);
    expect(TW.selectPartSize(600 * MB)).toBe(256 * 1024);
    expect(TW.selectPartSize(3 * 1024 * MB)).toBe(512 * 1024);
  });

  test('halvedGetFileLimit steps down to the universally accepted 64KB floor', () => {
    expect(TW.halvedGetFileLimit(256 * 1024)).toBe(128 * 1024);
    expect(TW.halvedGetFileLimit(128 * 1024)).toBe(64 * 1024);
    expect(TW.halvedGetFileLimit(64 * 1024)).toBe(64 * 1024);
    expect(TW.halvedGetFileLimit(100000)).toBe(64 * 1024);
  });

  test('the router default priority 1 falls back to the kind based band', () => {
    expect(TW.photoDownloadPriority('story:user_111:3', 1)).toBe(32);
    expect(TW.photoDownloadPriority('avatar_user_111', 1)).toBe(4);
    expect(TW.photoDownloadPriority(42, 1)).toBe(16);
  });
});
