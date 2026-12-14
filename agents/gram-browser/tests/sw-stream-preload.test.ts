import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';

const SW_PATH = join(__dirname, '..', 'public', 'sw.js');
const TOTAL = 3 * 1024 * 1024;
const PART = 1024 * 1024;
const FIRST_PART = 256 * 1024;
const LAST_PART_OFFSET = FIRST_PART + Math.floor((TOTAL - 1 - FIRST_PART) / PART) * PART;

function createSW(sharedStores?: Map<string, Map<string, any>>, options?: { respond?: boolean; shortFirstPart?: boolean; noPort?: boolean; noToken?: boolean; throwPortOnce?: boolean }) {
  const respond = options?.respond !== false;
  let shorted = false;
  let threwPort = false;
  const cacheStores = sharedStores || new Map<string, Map<string, any>>();
  const listeners: Record<string, any> = {};
  const requests: Array<{ id: number; offset: number; limit: number }> = [];
  const fakePort: any = {
    onmessage: null,
    start() {},
    postMessage(message: any) {
      if (options?.throwPortOnce && !threwPort) {
        threwPort = true;
        throw new Error('port is gone');
      }
      if (message.type !== 'get-part') return;
      requests.push({ id: message.id, offset: message.offset, limit: message.limit });
      if (options?.shortFirstPart && message.offset === 0 && !shorted) {
        shorted = true;
        const shortBytes = new Uint8Array(Math.floor(message.limit / 2));
        setTimeout(() => {
          fakePort.onmessage?.({ data: { id: message.id, bytes: shortBytes.buffer } });
        }, 0);
        return;
      }
      const bytes = new Uint8Array(message.limit);
      bytes.fill(Math.floor(message.offset / PART) % 256);
      if (!respond) return;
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
      keys: async () => [...cacheStores.keys()],
      delete: async (name: string) => cacheStores.delete(name),
      open: async (name: string) => {
        if (!cacheStores.has(name)) cacheStores.set(name, new Map());
        const store = cacheStores.get(name) as Map<string, any>;
        return {
          put: async (key: string, response: any) => { store.set(String(key), response); },
          match: async (key: any) => {
            const found = store.get(typeof key === 'string' ? key : key.url);
            return found ? found.clone() : undefined;
          },
          keys: async () => [...store.keys()].map((url) => ({ url })),
          delete: async (key: any) => store.delete(typeof key === 'string' ? key : key.url),
        };
      },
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
  if (!options?.noPort) listeners.message({ data: { type: 'media-port', port: fakePort } });
  if (!options?.noToken) listeners.message({ data: { type: 'media-token', token: 'tok1', document: { id: 99, size: TOTAL }, mime: 'video/mp4' } });
  return { listeners, requests, fakePort };
}

async function fetchRange(listeners: Record<string, any>, range: string, token = 'tok1'): Promise<any> {
  let responsePromise: Promise<any> | null = null;
  listeners.fetch({
    request: {
      url: 'http://localhost:8080/media/stream/' + encodeURIComponent(token),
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
    const response = await fetchRange(listeners, 'bytes=0-2097151');
    expect(response.status).toBe(206);
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
    }
    const body = chunks.reduce((acc, c) => acc + c.byteLength, 0);
    expect(body).toBe(2 * 1024 * 1024);
    expect(chunks[0][0]).toBe(0);
    await tick(120);
    const offsets = requests.map((r) => r.offset);
    expect(offsets).toContain(0);
    expect(offsets).toContain(FIRST_PART);
    expect(offsets).toContain(LAST_PART_OFFSET);
    expect(requests.find((r) => r.offset === 0)?.limit).toBe(FIRST_PART);
    const counts = new Map<number, number>();
    for (const offset of offsets) counts.set(offset, (counts.get(offset) || 0) + 1);
    for (const [offset, count] of counts) {
      expect({ offset, count }).toEqual({ offset, count: 1 });
    }
  });

  test('a repeated range is served from the warmed cache without new part requests', async () => {
    const { listeners, requests } = createSW();
    const first = await fetchRange(listeners, 'bytes=0-1048575');
    const firstReader = first.body.getReader();
    while (!(await firstReader.read()).done) {}
    await tick(120);
    const before = requests.length;
    const second = await fetchRange(listeners, 'bytes=0-1048575');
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

  test('a misaligned range is served from the aligned cached part without new requests', async () => {
    const { listeners, requests } = createSW();
    const first = await fetchRange(listeners, 'bytes=0-2097151');
    const firstReader = first.body.getReader();
    while (!(await firstReader.read()).done) {}
    await tick(120);
    const before = requests.length;
    const second = await fetchRange(listeners, 'bytes=1500000-1800000');
    const secondReader = second.body.getReader();
    let totalBytes = 0;
    let allOne = true;
    for (;;) {
      const { done, value } = await secondReader.read();
      if (done) break;
      totalBytes += value.byteLength;
      for (const byte of value) if (byte !== 1) allOne = false;
    }
    expect(totalBytes).toBe(300001);
    expect(allOne).toBe(true);
    await tick(30);
    expect(requests.length).toBe(before);
  });

  test('two surfaces for the same document share one part download', async () => {
    const { listeners, requests } = createSW();
    listeners.message({ data: { type: 'media-token', token: 'chat:42', document: { id: 99, size: TOTAL }, mime: 'video/mp4' } });
    listeners.message({ data: { type: 'media-token', token: 'story:7', document: { id: 99, size: TOTAL }, mime: 'video/mp4' } });
    const first = await fetchRange(listeners, 'bytes=0-1048575', 'chat:42');
    const second = await fetchRange(listeners, 'bytes=0-1048575', 'story:7');
    const firstReader = first.body.getReader();
    const secondReader = second.body.getReader();
    while (!(await firstReader.read()).done) {}
    while (!(await secondReader.read()).done) {}
    const sameOffsetRequests = requests.filter((r) => r.offset === 0);
    expect(sameOffsetRequests.length).toBe(1);
  });

  test('persisted parts survive a service worker restart without new part requests', async () => {
    const shared = new Map<string, Map<string, any>>();
    const first = createSW(shared);
    const firstResponse = await fetchRange(first.listeners, 'bytes=0-1048575');
    const firstReader = firstResponse.body.getReader();
    while (!(await firstReader.read()).done) {}
    await tick(120);
    const second = createSW(shared);
    const secondResponse = await fetchRange(second.listeners, 'bytes=0-1048575');
    const secondReader = secondResponse.body.getReader();
    let totalBytes = 0;
    for (;;) {
      const { done, value } = await secondReader.read();
      if (done) break;
      totalBytes += value.byteLength;
    }
    expect(totalBytes).toBe(PART);
    await tick(30);
    expect(second.requests.length).toBe(0);
  });

  test('a range starting past the end is rejected with 416', async () => {
    const { listeners } = createSW();
    const response = await fetchRange(listeners, 'bytes=999999999-');
    expect(response.status).toBe(416);
  });

  test('persisted parts are pruned to the cache budget', async () => {
    const shared = new Map<string, Map<string, any>>();
    const store = new Map<string, any>();
    shared.set('gram-media-parts-v1', store);
    const oldParts = 270;
    for (let i = 0; i < oldParts; i++) {
      const key = 'https://media-part.local/old' + i + '?offset=' + (i * PART) + '&limit=' + PART;
      store.set(key, new Response(new Uint8Array(16), { headers: { 'x-media-stored-at': String(1000 + i) } }));
    }
    const { listeners } = createSW(shared);
    const response = await fetchRange(listeners, 'bytes=0-262143');
    const reader = response.body.getReader();
    while (!(await reader.read()).done) {}
    await tick(200);
    const remainingOld = [...store.keys()].filter((k) => k.includes('/old'));
    expect(remainingOld.length).toBeLessThan(oldParts);
    expect(store.has('https://media-part.local/old0?offset=0&limit=' + PART)).toBe(false);
    expect(store.has('https://media-part.local/old69?offset=' + (69 * PART) + '&limit=' + PART)).toBe(true);
    expect(store.has('https://media-part.local/old269?offset=' + (269 * PART) + '&limit=' + PART)).toBe(true);
  });

  test('a short part read is completed from the next offset instead of leaving a hole', async () => {
    const { listeners, requests } = createSW(undefined, { shortFirstPart: true });
    const response = await fetchRange(listeners, 'bytes=0-1048575');
    const reader = response.body.getReader();
    let totalBytes = 0;
    let firstByte = -1;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (firstByte < 0) firstByte = value[0];
      totalBytes += value.byteLength;
    }
    expect(totalBytes).toBe(PART);
    expect(firstByte).toBe(0);
    const offsets = requests.map((r) => r.offset);
    expect(offsets).toContain(128 * 1024);
  });

  test('replacing the media port rejects in-flight part requests instead of hanging', async () => {
    const { listeners, requests } = createSW(undefined, { respond: false });
    const response = await fetchRange(listeners, 'bytes=0-1048575');
    const reader = response.body.getReader();
    const firstRead = reader.read();
    await tick(20);
    expect(requests.length).toBeGreaterThan(0);
    const silentPort: any = { onmessage: null, start() {}, postMessage() {} };
    listeners.message({ data: { type: 'media-port', port: silentPort } });
    await expect(firstRead).rejects.toThrow('media worker port replaced');
  });

  test('a port arriving after the stream starts still serves parts', async () => {
    const { listeners, requests, fakePort } = createSW(undefined, { noPort: true });
    const response = await fetchRange(listeners, 'bytes=0-1048575');
    const reader = response.body.getReader();
    const firstRead = reader.read();
    await tick(300);
    listeners.message({ data: { type: 'media-port', port: fakePort } });
    const first = await firstRead;
    expect(first.done).toBe(false);
    expect(first.value.byteLength).toBeGreaterThan(0);
    while (!(await reader.read()).done) {}
    expect(requests.length).toBeGreaterThan(0);
  });

  test('a lost port retries after re-attach instead of timing out the stream', async () => {
    const { listeners, fakePort } = createSW(undefined, { throwPortOnce: true });
    const response = await fetchRange(listeners, 'bytes=0-1048575');
    const reader = response.body.getReader();
    const firstRead = reader.read();
    await tick(300);
    listeners.message({ data: { type: 'media-port', port: fakePort } });
    const first = await firstRead;
    expect(first.done).toBe(false);
    expect(first.value.byteLength).toBeGreaterThan(0);
    while (!(await reader.read()).done) {}
  });

  test('a token arriving after the first wait still serves the range', async () => {
    const { listeners } = createSW(undefined, { noToken: true });
    const responsePromise = fetchRange(listeners, 'bytes=0-1048575');
    await tick(2300);
    listeners.message({ data: { type: 'media-token', token: 'tok1', document: { id: 99, size: TOTAL }, mime: 'video/mp4' } });
    const response = await responsePromise;
    expect(response.status).toBe(206);
    const reader = response.body.getReader();
    let totalBytes = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
    }
    expect(totalBytes).toBe(PART);
  });
});
