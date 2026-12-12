import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';

const SW_PATH = join(__dirname, '..', 'public', 'sw.js');
const TOTAL = 3 * 1024 * 1024;
const PART = 512 * 1024;

function createSW() {
  const listeners: Record<string, any> = {};
  const requests: Array<{ id: number; offset: number; limit: number }> = [];
  const fakePort: any = {
    onmessage: null,
    start() {},
    postMessage(message: any) {
      if (message.type !== 'get-part') return;
      requests.push({ id: message.id, offset: message.offset, limit: message.limit });
      const bytes = new Uint8Array(message.limit);
      bytes.fill(Math.floor(message.offset / PART) % 256);
      setTimeout(() => {
        fakePort.onmessage?.({ data: { id: message.id, bytes: bytes.buffer } });
      }, 0);
    },
  };
  const sandbox: any = {
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    URL,
    Response,
    ReadableStream,
    Headers,
    Uint8Array,
    ArrayBuffer,
    caches: {
      keys: async () => [],
      delete: async () => true,
      open: async () => ({ put: async () => {}, match: async () => undefined }),
      match: async () => undefined,
    },
    fetch: async () => { throw new Error('network fetch must not be used for media stream'); },
  };
  sandbox.self = {
    addEventListener: (type: string, fn: any) => { listeners[type] = fn; },
    location: { hostname: 'localhost', port: '8080' },
    skipWaiting: async () => {},
    clients: { claim: async () => {} },
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(readFileSync(SW_PATH, 'utf8'), sandbox, { filename: 'sw.js' });
  listeners.message({ data: { type: 'media-port', port: fakePort } });
  listeners.message({ data: { type: 'media-token', token: 'tok1', document: { id: 99, size: TOTAL }, mime: 'video/mp4' } });
  return { listeners, requests, fakePort };
}

async function fetchRange(listeners: Record<string, any>, range: string): Promise<any> {
  let responsePromise: Promise<any> | null = null;
  listeners.fetch({
    request: {
      url: 'http://localhost:8080/media/stream/tok1',
      method: 'GET',
      mode: 'cors',
      headers: { get: (name: string) => (name.toLowerCase() === 'range' ? range : null) },
    },
    respondWith: (promise: Promise<any>) => { responsePromise = promise; },
    waitUntil: () => {},
  });
  return responsePromise;
}

const tick = (ms = 60) => new Promise((r) => setTimeout(r, ms));

describe('sw media stream preload', () => {
  test('serves the requested range and preloads ahead including the last chunk, without duplicate part requests', async () => {
    const { listeners, requests } = createSW();
    const response = await fetchRange(listeners, 'bytes=0-1048575');
    expect(response.status).toBe(206);
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
    }
    const body = chunks.reduce((acc, c) => acc + c.byteLength, 0);
    expect(body).toBe(1024 * 1024);
    expect(chunks[0][0]).toBe(0);
    await tick(120);
    const offsets = requests.map((r) => r.offset);
    expect(offsets).toContain(0);
    expect(offsets).toContain(PART);
    expect(offsets).toContain(TOTAL - PART);
    const counts = new Map<number, number>();
    for (const offset of offsets) counts.set(offset, (counts.get(offset) || 0) + 1);
    for (const [offset, count] of counts) {
      expect({ offset, count }).toEqual({ offset, count: 1 });
    }
  });

  test('a repeated range is served from the warmed cache without new part requests', async () => {
    const { listeners, requests } = createSW();
    const first = await fetchRange(listeners, 'bytes=0-524287');
    const firstReader = first.body.getReader();
    while (!(await firstReader.read()).done) {}
    await tick(120);
    const before = requests.length;
    const second = await fetchRange(listeners, 'bytes=0-524287');
    const secondReader = second.body.getReader();
    let totalBytes = 0;
    for (;;) {
      const { done, value } = await secondReader.read();
      if (done) break;
      totalBytes += value.byteLength;
    }
    expect(totalBytes).toBe(PART);
    await tick(30);
    expect(requests.length).toBe(before);
  });
});
