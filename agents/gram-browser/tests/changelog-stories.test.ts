/**
 * @jest-environment jsdom
 */

import { TextDecoder, TextEncoder } from 'node:util';
import { webcrypto } from 'node:crypto';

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

describe('changelog hash candidates for user 777000', () => {
  test('a zero access hash is kept instead of being treated as missing', () => {
    expect(TW.changelogHashCandidates(0n)).toEqual([0n]);
    expect(TW.changelogHashCandidates(0)).toEqual([0n]);
    expect(TW.changelogHashCandidates('0')).toEqual([0n]);
  });

  test('a known hash is tried first and zero remains a fallback', () => {
    expect(TW.changelogHashCandidates(123n)).toEqual([123n, 0n]);
    expect(TW.changelogHashCandidates('456')).toEqual([456n, 0n]);
  });

  test('changelog user id parses digits and falls back to the service peer', () => {
    expect(TW.parseChangelogUserId(777000)).toBe('777000');
    expect(TW.parseChangelogUserId('12345')).toBe('12345');
    expect(TW.parseChangelogUserId(12345n)).toBe('12345');
    expect(TW.parseChangelogUserId(' 42 ')).toBe('42');
    expect(TW.parseChangelogUserId(undefined)).toBe('777000');
    expect(TW.parseChangelogUserId('abc')).toBe('777000');
    expect(TW.parseChangelogUserId('-5')).toBe('777000');
  });

  test('a missing hash falls back to zero', () => {
    expect(TW.changelogHashCandidates(undefined)).toEqual([0n]);
    expect(TW.changelogHashCandidates(null)).toEqual([0n]);
    expect(TW.changelogHashCandidates('')).toEqual([0n]);
  });
});
