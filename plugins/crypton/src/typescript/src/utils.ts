import { Buffer } from 'buffer';

export function isNode(): boolean {
  return typeof process !== 'undefined' && process.versions?.node !== undefined;
}

type RandomBytesFn = (length: number) => Buffer;
function defaultGetRandomBytes(length: number): Buffer {
  const cryptoApi = (globalThis as { crypto?: typeof globalThis.crypto }).crypto;
  if (!cryptoApi?.getRandomValues) {
    throw new Error('Secure random number generation is not available in this environment');
  }
  const arr = new Uint8Array(length);
  for (let offset = 0; offset < length; offset += 65536) {
    cryptoApi.getRandomValues(arr.subarray(offset, Math.min(offset + 65536, length)));
  }
  return Buffer.from(arr);
}
let randomBytesImpl: RandomBytesFn = defaultGetRandomBytes;
export function setRandomBytesImplementation(fn: RandomBytesFn): void {
  randomBytesImpl = fn;
}
export function getRandomBytesImplementation(): RandomBytesFn {
  return randomBytesImpl;
}
export function getRandomBytes(length: number): Buffer {
  if (!Number.isInteger(length) || length < 0) throw new Error(`Invalid random length: ${length}`);
  if (length > (1 << 20)) throw new Error(`Random length exceeds 1 MiB limit: ${length}`);
  return randomBytesImpl(length);
}

export function bufferToBigInt(buf: Buffer): bigint {
  if (buf.length === 0) return 0n;
  return BigInt('0x' + buf.toString('hex'));
}

export function bigIntToBuffer(num: bigint, length: number): Buffer {
  if (!Number.isInteger(length) || length < 0) throw new Error(`Invalid buffer length: ${length}`);
  if (length > (1 << 20)) throw new Error(`Buffer length exceeds 1 MiB limit: ${length}`);
  if (num < 0n) {
    throw new Error(`Negative numbers are not supported (got ${num})`);
  }
  const maxVal = 1n << BigInt(length * 8);
  if (num >= maxVal) {
    throw new Error(`Number too large for ${length}-byte buffer (max 0x${(maxVal - 1n).toString(16)})`);
  }
  const hex = num.toString(16).padStart(length * 2, '0');
  return Buffer.from(hex, 'hex');
}

export function xor(a: Buffer, b: Buffer): Buffer {
  if (a.length !== b.length) {
    throw new Error('Buffers must have the same length');
  }
  const result = Buffer.alloc(a.length);
  for (let i = 0; i < a.length; i++) {
    result[i] = a[i] ^ b[i];
  }
  return result;
}

export function xorInto(out: Buffer, a: Buffer, b: Buffer): void {
  if (a.length !== b.length) {
    throw new Error('Buffers must have the same length');
  }
  if (out.length < a.length) {
    throw new Error(`Output buffer too small: got ${out.length}, need ${a.length}`);
  }
  let i = 0;
  for (; i + 4 <= a.length; i += 4) {
    out[i] = a[i] ^ b[i];
    out[i+1] = a[i+1] ^ b[i+1];
    out[i+2] = a[i+2] ^ b[i+2];
    out[i+3] = a[i+3] ^ b[i+3];
  }
  for (; i < a.length; i++) {
    out[i] = a[i] ^ b[i];
  }
}

export function constantTimeEqual(a: Buffer, b: Buffer): boolean {
    const len = a.length;
    let result = len ^ b.length;
    const minLen = len < b.length ? len : b.length;
    for (let i = 0; i < minLen; i++) {
        result |= a[i] ^ b[i];
    }
    return result === 0;
}

type HmacSha256Fn = (key: Buffer, data: Uint8Array) => Promise<Buffer>;
async function defaultHmacSha256(key: Buffer, data: Uint8Array): Promise<Buffer> {
  const cryptoApi = (globalThis as { crypto?: typeof globalThis.crypto }).crypto;
  if (!cryptoApi?.subtle) {
    throw new Error('WebCrypto HMAC-SHA256 is not available in this environment');
  }
  const keyMaterial = await cryptoApi.subtle.importKey(
    'raw', new Uint8Array(key),
    { name: 'HMAC', hash: 'SHA-256' },
    false, ['sign']
  );
  const sig = await cryptoApi.subtle.sign('HMAC', keyMaterial, data);
  return Buffer.from(new Uint8Array(sig));
}
let hmacSha256Impl: HmacSha256Fn = defaultHmacSha256;
export function setHmacSha256Implementation(fn: HmacSha256Fn): void {
  hmacSha256Impl = fn;
}
export function getHmacSha256Implementation(): HmacSha256Fn {
  return hmacSha256Impl;
}
export async function hmacSha256(key: Buffer, data: Uint8Array): Promise<Buffer> {
  return hmacSha256Impl(key, data);
}

type HmacSha512Fn = (key: Buffer, data: Uint8Array) => Promise<Buffer>;
async function defaultHmacSha512(key: Buffer, data: Uint8Array): Promise<Buffer> {
  const cryptoApi = (globalThis as { crypto?: typeof globalThis.crypto }).crypto;
  if (!cryptoApi?.subtle) {
    throw new Error('WebCrypto HMAC-SHA512 is not available in this environment');
  }
  const keyMaterial = await cryptoApi.subtle.importKey(
    'raw', new Uint8Array(key),
    { name: 'HMAC', hash: 'SHA-512' },
    false, ['sign']
  );
  const sig = await cryptoApi.subtle.sign('HMAC', keyMaterial, data);
  return Buffer.from(new Uint8Array(sig));
}
let hmacSha512Impl: HmacSha512Fn = defaultHmacSha512;
export function setHmacSha512Implementation(fn: HmacSha512Fn): void {
  hmacSha512Impl = fn;
}
export function getHmacSha512Implementation(): HmacSha512Fn {
  return hmacSha512Impl;
}
export async function hmacSha512(key: Buffer, data: Uint8Array): Promise<Buffer> {
  return hmacSha512Impl(key, data);
}

const HEX_STRING = /^[0-9a-fA-F]*$/;

export function bytesToHex(bytes: Uint8Array): string {
  return Buffer.isBuffer(bytes) ? bytes.toString('hex') : Buffer.from(bytes).toString('hex');
}

export function hexToBytes(hex: string): Uint8Array {
  if (hex.length % 2 !== 0) {
    throw new Error('Hex string must have an even length');
  }
  if (hex.length === 0) return new Uint8Array(0);
  if (!HEX_STRING.test(hex)) {
    for (let i = 0; i < hex.length; i += 2) {
      const chunk = hex.substring(i, i + 2);
      if (!/^[0-9a-fA-F]{2}$/.test(chunk)) {
        throw new Error(`Invalid hex byte at position ${i}: "${chunk}"`);
      }
    }
  }
  return new Uint8Array(Buffer.from(hex, 'hex'));
}

type ModPowFn = (base: bigint, exponent: bigint, modulus: bigint) => bigint;
let modPowImpl: ModPowFn = jsModPow;
export function setModPowImplementation(fn: ModPowFn): void {
  modPowImpl = fn;
}
export function getModPowImplementation(): ModPowFn {
  return modPowImpl;
}

export function checkModPowArgs(b: bigint, e: bigint, m: bigint): void {
  if (m <= 0n) throw new Error('Modulus must be positive');
  if (b < 0n) throw new Error('Negative base is not supported');
  if (e < 0n) throw new Error('Negative exponent is not supported');
}

export function modPow(base: bigint, exponent: bigint, modulus: bigint): bigint {
  checkModPowArgs(base, exponent, modulus);
  return modPowImpl(base, exponent, modulus);
}

function jsModPow(base: bigint, exponent: bigint, modulus: bigint): bigint {
  if (modulus <= 0n) throw new Error('Modulus must be positive');
  if (base < 0n) throw new Error('Negative base is not supported');
  if (exponent < 0n) throw new Error('Negative exponent is not supported');
  if (modulus === 1n) return 0n;
  let result = 1n;
  let b = base % modulus;
  let e = exponent;
  while (e > 0n) {
    if (e & 1n) result = (result * b) % modulus;
    b = (b * b) % modulus;
    e >>= 1n;
  }
  return result;
}

export function modPowBranchless(base: bigint, exponent: bigint, modulus: bigint, bitLength?: number): bigint {
  if (modulus <= 0n) throw new Error('Modulus must be positive');
  if (base < 0n) throw new Error('Negative base is not supported');
  if (exponent < 0n) throw new Error('Negative exponent is not supported');
  if (modulus === 1n) return 0n;
  const required = exponent === 0n ? 1 : exponent.toString(2).length;
  const bits = bitLength ?? required;
  if (!Number.isInteger(bits) || bits <= 0) throw new Error('bitLength must be a positive integer');
  if (bits < required) throw new Error(`bitLength ${bits} too small for exponent (${required} bits)`);
  if (bits > (1 << 20)) throw new Error(`bitLength exceeds ${(1 << 20)} limit: ${bits}`);

  let result = 1n;
  let b = ((base % modulus) + modulus) % modulus;

  for (let i = 0; i < bits; i++) {
    const bit = (exponent >> BigInt(i)) & 1n;
    const temp = (result * b) % modulus;
    result = (temp * bit + result * (1n - bit)) % modulus;
    b = (b * b) % modulus;
  }

  return result;
}

export const modPowConstantTime = modPowBranchless;

const primeCache = new Map<string, boolean>();
const PRIME_CACHE_MAX = 32;

type IsPrimeFn = (n: bigint, k: number) => boolean;
let isPrimeImpl: IsPrimeFn = (n, k) => isProbablyPrimeUncached(n, k);
export function setIsProbablyPrimeImplementation(fn: IsPrimeFn): void {
  isPrimeImpl = fn;
  primeCache.clear();
}
export function getIsProbablyPrimeImplementation(): IsPrimeFn {
  return isPrimeImpl;
}

export function clearPrimeCache(): void {
  primeCache.clear();
}

export function isProbablyPrime(n: bigint, k: number = 40): boolean {
  if (!Number.isInteger(k) || k <= 0) throw new Error(`Invalid Miller-Rabin rounds: ${k}`);
  const bits = n > 0n ? n.toString(2).length : 1;
  const maxRounds = bits <= 2048 ? 200 : bits <= 4096 ? 40 : 4;
  if (k > maxRounds) throw new Error(`Miller-Rabin rounds ${k} exceed the limit of ${maxRounds} for ${bits}-bit operands`);
  const rounds = k;
  const cacheKey = n.toString(16) + ':' + rounds;
  const cached = primeCache.get(cacheKey);
  if (cached !== undefined) return cached;
  const result = isPrimeImpl(n, rounds);
  if (primeCache.size >= PRIME_CACHE_MAX) {
    const oldest = primeCache.keys().next().value;
    if (oldest !== undefined) primeCache.delete(oldest);
  }
  primeCache.set(cacheKey, result);
  return result;
}

function isProbablyPrimeUncached(n: bigint, k: number): boolean {
  if (n < 2n) return false;
  if (n === 2n || n === 3n) return true;
  if (n % 2n === 0n) return false;

  let d = n - 1n;
  let r = 0;
  while (d % 2n === 0n) {
    d /= 2n;
    r++;
  }

  function getRandomBase(max: bigint): bigint {
    if (max <= 2n) return 2n;
    const byteLength = Math.max(1, Math.ceil(max.toString(16).length / 2));
    let candidate: bigint;
    let attempts = 0;
    do {
      if (++attempts > 1000) throw new Error('Failed to generate random base');
      const bytes = getRandomBytes(byteLength);
      candidate = bufferToBigInt(bytes);
      bytes.fill(0);
    } while (candidate >= max);
    return candidate + 2n;
  }

  for (let i = 0; i < k; i++) {
    const a = getRandomBase(n - 3n);
    let x = jsModPow(a, d, n);
    if (x === 1n || x === n - 1n) continue;
    let continueOuter = false;
    for (let j = 0; j < r - 1; j++) {
      x = (x * x) % n;
      if (x === n - 1n) {
        continueOuter = true;
        break;
      }
    }
    if (continueOuter) continue;
    return false;
  }
  return true;
}

export function bigIntToBufferLE(value: bigint, length: number): Buffer {
  if (!Number.isInteger(length) || length < 0) throw new Error(`Invalid buffer length: ${length}`);
  if (length > (1 << 20)) throw new Error(`Buffer length exceeds 1 MiB limit: ${length}`);
  if (value < 0n) {
    throw new Error(`Negative numbers are not supported (got ${value})`);
  }
  const maxVal = 1n << BigInt(length * 8);
  if (value >= maxVal) {
    throw new Error(`Number too large for ${length}-byte buffer`);
  }
  const hex = value.toString(16).padStart(length * 2, '0');
  const bytes = Buffer.from(hex, 'hex');
  return Buffer.from(bytes.reverse());
}

export async function hkdfExtract(salt: Buffer, ikm: Buffer): Promise<Buffer> {
  return hmacSha512(salt, ikm);
}

export async function hkdfExpand(prk: Buffer, info: Buffer, length: number): Promise<Buffer> {
  if (!Number.isInteger(length) || length < 0) throw new Error(`Invalid HKDF length: ${length}`);
  const hashLen = 64;
  const n = Math.ceil(length / hashLen);
  if (n > 255) throw new Error('HKDF-Expand: length too large');

  const chunks: Buffer[] = [];
  let prev: Buffer = Buffer.alloc(0);

  for (let i = 1; i <= n; i++) {
    const h = await hmacSha512(prk, Buffer.concat([prev, info, Buffer.from([i])]));
    const block = Buffer.from(h);
    h.fill(0);
    prev.fill(0);
    prev = block;
    chunks.push(Buffer.from(block));
  }

  const result = Buffer.concat(chunks).subarray(0, length);
  for (const c of chunks) c.fill(0);
  prev.fill(0);
  return result;
}

export async function hkdfSha512(
  salt: Buffer,
  ikm: Buffer,
  info: Buffer,
  length: number
): Promise<Buffer> {
  const prk = await hkdfExtract(salt, ikm);
  try {
    return await hkdfExpand(prk, info, length);
  } finally {
    prk.fill(0);
  }
}

export async function pbkdf2Sha256(
  password: Buffer,
  salt: Uint8Array,
  iterations: number,
  keyLen: number,
): Promise<Buffer> {
  if (!Number.isInteger(iterations) || iterations <= 0) throw new Error(`Invalid PBKDF2 iterations: ${iterations}`);
  if (iterations > 1000000) throw new Error(`PBKDF2 iterations exceed 1000000 limit: ${iterations}`);
  if (!Number.isInteger(keyLen) || keyLen <= 0) throw new Error(`Invalid PBKDF2 key length: ${keyLen}`);
  if (keyLen > 255 * 64) throw new Error(`PBKDF2 key length exceeds ${255 * 64} bytes: ${keyLen}`);
  const gCrypto = globalThis.crypto;
  if (!gCrypto?.subtle || typeof gCrypto.subtle.importKey !== 'function') {
    throw new Error('WebCrypto PBKDF2-SHA256 is not available in this environment');
  }
  const key = await gCrypto.subtle.importKey('raw', password, 'PBKDF2', false, ['deriveBits']);
  const bits = await gCrypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    key, keyLen * 8,
  );
  return Buffer.from(new Uint8Array(bits));
}
