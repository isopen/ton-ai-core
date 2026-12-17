const CACHE = 'gram-v9';
const MEDIA_PARTS_CACHE = 'gram-media-parts-v1';
const MEDIA_STREAM_PATH = '/media/stream/';
const MEDIA_PART_SIZE = 1024 * 1024;
const MEDIA_FIRST_PART_SIZE = 256 * 1024;
const MEDIA_STARTUP_PREFETCH_BYTES = 2 * 1024 * 1024;
const MEDIA_PRELOAD_WINDOW_BYTES = 20 * 1024 * 1024;
const MEDIA_PRELOAD_CONCURRENCY = 4;
const MEDIA_CACHE_MAX_BYTES = 32 * 1024 * 1024;
const MEDIA_PERSIST_MAX_BYTES = 256 * 1024 * 1024;
const MEDIA_PART_STORED_AT_HEADER = 'x-media-stored-at';
const MEDIA_TOKEN_TTL_MS = 60 * 60 * 1000;

const ISOLATION_HEADERS = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'credentialless',
};

function withIsolation(response) {
  if (!response) return response;
  try {
    const headers = new Headers(response.headers);
    for (const [name, value] of Object.entries(ISOLATION_HEADERS)) {
      if (!headers.has(name)) headers.set(name, value);
    }
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  } catch {
    return response;
  }
}

const mediaDocuments = new Map();
const mediaTokenWaiters = new Map();
const mediaParts = new Map();
const mediaDocPartInflight = new Map();
const mediaPartInflight = new Map();
const mediaPreloadScheduled = new Set();
const mediaPreloadQueue = [];
const mediaPreloadQueuedKeys = new Set();
let mediaPreloadActive = 0;
const mediaPending = new Map();
let mediaWorkerPort = null;
let mediaReqId = 0;
let mediaCachedBytes = 0;

const isDevOrigin = () => {
  return (self.location.hostname === 'localhost' || self.location.hostname === '127.0.0.1')
    && self.location.port === '8080';
};

self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data) return;
  if (data.type === 'claim-clients') {
    event.waitUntil(self.clients.claim());
    return;
  }
  if (data.type === 'media-port' && data.port) {
    if (mediaWorkerPort) {
      for (const [id, pending] of mediaPending) {
        mediaPending.delete(id);
        pending.reject(new Error('media worker port replaced'));
      }
    }
    mediaWorkerPort = data.port;
    mediaWorkerPort.onmessage = onMediaWorkerMessage;
    mediaWorkerPort.start();
    return;
  }
  if (data.type === 'media-token' && data.token && data.document) {
    const now = Date.now();
    for (const [token, entry] of mediaDocuments) {
      if (now - entry.at > MEDIA_TOKEN_TTL_MS) mediaDocuments.delete(token);
    }
    mediaDocuments.set(data.token, {
      document: data.document,
      size: Number(data.document.size) || 0,
      mime: typeof data.mime === 'string' ? data.mime : 'video/mp4',
      at: now,
    });
    const waiters = mediaTokenWaiters.get(data.token);
    if (waiters) {
      mediaTokenWaiters.delete(data.token);
      for (const wake of waiters) wake();
    }
    return;
  }
  if (data.type === 'media-close' && data.token) {
    mediaDocuments.delete(data.token);
    const prefix = data.token + '|';
    for (const key of [...mediaPreloadScheduled]) {
      if (key.startsWith(prefix)) mediaPreloadScheduled.delete(key);
    }
    for (let i = mediaPreloadQueue.length - 1; i >= 0; i--) {
      if (mediaPreloadQueue[i].key.startsWith(prefix)) {
        mediaPreloadQueuedKeys.delete(mediaPreloadQueue[i].key);
        mediaPreloadQueue.splice(i, 1);
      }
    }
    const parts = mediaParts.get(data.token);
    if (parts) {
      for (const part of parts.values()) mediaCachedBytes -= part.byteLength;
      mediaParts.delete(data.token);
    }
  }
});

function onMediaWorkerMessage(event) {
  const data = event.data || {};
  const pending = mediaPending.get(data.id);
  if (!pending) return;
  mediaPending.delete(data.id);
  if (data.error) pending.reject(new Error(String(data.error)));
  else pending.resolve(data.bytes);
}

let mediaLastNotifyAt = 0;

async function notifyMediaClients() {
  const now = Date.now();
  if (now - mediaLastNotifyAt < 2000) return;
  mediaLastNotifyAt = now;
  try {
    const clients = await self.clients.matchAll({ includeUncontrolled: true });
    for (const client of clients) client.postMessage({ type: 'media-need-port' });
  } catch {}
}

async function ensureMediaPort() {
  if (mediaWorkerPort) return true;
  notifyMediaClients();
  for (let i = 0; i < 12; i++) {
    await new Promise((resolve) => setTimeout(resolve, 250));
    if (mediaWorkerPort) return true;
  }
  return !!mediaWorkerPort;
}

async function requestMediaPart(document, offset, limit) {
  for (let attempt = 0; attempt < 2; attempt++) {
    if (!(await ensureMediaPort())) throw new Error('media worker is not ready');
    try {
      const id = ++mediaReqId;
      return await new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          mediaPending.delete(id);
          reject(new Error('media part timeout'));
        }, 60000);
        mediaPending.set(id, {
          resolve: (bytes) => { clearTimeout(timer); resolve(bytes); },
          reject: (error) => { clearTimeout(timer); reject(error); },
        });
        try {
          mediaWorkerPort.postMessage({ type: 'get-part', id, document, offset, limit });
        } catch (error) {
          mediaPending.delete(id);
          clearTimeout(timer);
          reject(new Error('media worker port lost'));
        }
      });
    } catch (error) {
      const message = String(error?.message || error);
      if (attempt === 0 && (message.includes('port lost') || message.includes('not ready'))) {
        mediaWorkerPort = null;
        continue;
      }
      throw error;
    }
  }
  throw new Error('media worker is not ready');
}

function cachedMediaPart(token, offset, limit) {
  const parts = mediaParts.get(token);
  const part = parts && parts.get(offset);
  return part && part.byteLength === limit ? part : null;
}

let mediaPartsCachePromise = null;
function mediaPartsCache() {
  if (!mediaPartsCachePromise) {
    mediaPartsCachePromise = caches.open(MEDIA_PARTS_CACHE).catch(() => null);
  }
  return mediaPartsCachePromise;
}

function mediaPartCacheKey(entry, token, offset, limit) {
  const docId = entry?.document?.id != null ? String(entry.document.id) : String(token);
  const size = Number(entry?.size) || 0;
  return 'https://media-part.local/doc-' + encodeURIComponent(docId) + '-' + size + '?offset=' + offset + '&limit=' + limit;
}

async function readPersistedMediaPart(entry, token, offset, limit) {
  try {
    const cache = await mediaPartsCache();
    if (!cache) return null;
    const res = await cache.match(mediaPartCacheKey(entry, token, offset, limit));
    if (!res) return null;
    const buf = await res.arrayBuffer();
    return buf.byteLength === limit ? new Uint8Array(buf) : null;
  } catch {
    return null;
  }
}

function persistMediaPart(entry, token, offset, limit, part) {
  mediaPartsCache().then(async (cache) => {
    if (!cache || typeof cache.keys !== 'function' || typeof cache.delete !== 'function') return;
    await loadMediaPersistIndex(cache);
    const key = mediaPartCacheKey(entry, token, offset, limit);
    if (mediaPersistIndex.has(key)) return;
    const at = Date.now();
    const headers = {};
    headers[MEDIA_PART_STORED_AT_HEADER] = String(at);
    await cache.put(key, new Response(part.slice(), { headers }));
    mediaPersistIndex.set(key, { size: part.byteLength, at });
    mediaPersistBytes += part.byteLength;
    while (mediaPersistBytes > MEDIA_PERSIST_MAX_BYTES && mediaPersistIndex.size > 0) {
      let victimKey = null;
      let victim = null;
      for (const [candidateKey, meta] of mediaPersistIndex) {
        if (!victim || meta.at < victim.at) {
          victim = meta;
          victimKey = candidateKey;
        }
      }
      if (!victimKey || !victim) break;
      mediaPersistIndex.delete(victimKey);
      mediaPersistBytes -= victim.size;
      await cache.delete(victimKey).catch(() => {});
    }
  }).catch(() => {});
}

const mediaPersistIndex = new Map();
let mediaPersistBytes = 0;
let mediaPersistIndexPromise = null;

function loadMediaPersistIndex(cache) {
  if (mediaPersistIndexPromise) return mediaPersistIndexPromise;
  mediaPersistIndexPromise = (async () => {
    try {
      const requests = await cache.keys();
      for (const request of requests) {
        const key = request.url;
        let size = 0;
        let at = 0;
        try {
          size = Number(new URL(key).searchParams.get('limit')) || 0;
        } catch {}
        try {
          const response = await cache.match(request);
          at = Number(response?.headers?.get(MEDIA_PART_STORED_AT_HEADER)) || 0;
        } catch {}
        mediaPersistIndex.set(key, { size, at });
        mediaPersistBytes += size;
      }
    } catch {}
  })();
  return mediaPersistIndexPromise;
}

function storeMediaPart(token, offset, part) {
  let parts = mediaParts.get(token);
  if (!parts) {
    parts = new Map();
    mediaParts.set(token, parts);
  }
  if (parts.has(offset)) return;
  parts.set(offset, part);
  mediaCachedBytes += part.byteLength;
  while (mediaCachedBytes > MEDIA_CACHE_MAX_BYTES) {
    let victimToken = null;
    let victimOffset = -1;
    let victim = null;
    for (const [tokenKey, map] of mediaParts) {
      for (const [offsetKey, value] of map) {
        victimToken = tokenKey;
        victimOffset = offsetKey;
        victim = value;
        break;
      }
      if (victim) break;
    }
    if (!victim) break;
    mediaParts.get(victimToken).delete(victimOffset);
    if (mediaParts.get(victimToken).size === 0) mediaParts.delete(victimToken);
    mediaCachedBytes -= victim.byteLength;
  }
}

function fetchMediaPart(token, entry, offset, limit) {
  const cached = cachedMediaPart(token, offset, limit);
  if (cached) return Promise.resolve(cached);
  const key = token + '|' + offset + '|' + limit;
  const existing = mediaPartInflight.get(key);
  if (existing) return existing;
  const docKey = String(entry?.document?.id ?? token) + '|' + String(entry?.size || 0) + '|' + offset + '|' + limit;
  const docExisting = mediaDocPartInflight.get(docKey);
  if (docExisting) {
    return docExisting.then((part) => {
      storeMediaPart(token, offset, part);
      return part;
    });
  }
  if (mediaPreloadQueuedKeys.has(key)) {
    const queuedIndex = mediaPreloadQueue.findIndex((job) => job.key === key);
    if (queuedIndex >= 0) mediaPreloadQueue.splice(queuedIndex, 1);
    mediaPreloadQueuedKeys.delete(key);
  }
  const promise = (async () => {
    const persisted = await readPersistedMediaPart(entry, token, offset, limit);
    if (persisted) {
      storeMediaPart(token, offset, persisted);
      return persisted;
    }
    const bytes = await requestMediaPart(entry.document, offset, limit);
    let part = new Uint8Array(bytes);
    if (part.byteLength < limit) {
      const chunks = [part];
      let received = part.byteLength;
      while (received < limit) {
        const rest = await requestMediaPart(entry.document, offset + received, limit - received);
        const restPart = new Uint8Array(rest);
        if (!restPart.byteLength) break;
        chunks.push(restPart);
        received += restPart.byteLength;
      }
      if (received < limit) throw new Error('media part short read ' + received + '/' + limit);
      const joined = new Uint8Array(received);
      let joinedOffset = 0;
      for (const chunk of chunks) {
        joined.set(chunk, joinedOffset);
        joinedOffset += chunk.byteLength;
      }
      part = joined;
    }
    storeMediaPart(token, offset, part);
    persistMediaPart(entry, token, offset, limit, part);
    return part;
  })().finally(() => {
    mediaPartInflight.delete(key);
  });
  mediaPartInflight.set(key, promise);
  mediaDocPartInflight.set(docKey, promise);
  return promise.finally(() => {
    if (mediaDocPartInflight.get(docKey) === promise) mediaDocPartInflight.delete(docKey);
  });
}

function mediaPartLimit(offset, total) {
  const start = alignedPartOffset(offset);
  const base = start === 0 ? MEDIA_FIRST_PART_SIZE : MEDIA_PART_SIZE;
  return Math.min(base, total - start);
}

function alignedPartOffset(offset) {
  if (offset <= 0) return 0;
  if (offset < MEDIA_FIRST_PART_SIZE) return 0;
  return MEDIA_FIRST_PART_SIZE + Math.floor((offset - MEDIA_FIRST_PART_SIZE) / MEDIA_PART_SIZE) * MEDIA_PART_SIZE;
}

function nextMediaPartOffset(offset, total) {
  return alignedPartOffset(offset) + mediaPartLimit(offset, total);
}

function fetchAlignedPart(token, entry, alignedOffset) {
  return fetchMediaPart(token, entry, alignedOffset, mediaPartLimit(alignedOffset, entry.size));
}

function pumpPreload() {
  while (mediaPreloadActive < MEDIA_PRELOAD_CONCURRENCY && mediaPreloadQueue.length > 0) {
    const job = mediaPreloadQueue.shift();
    mediaPreloadQueuedKeys.delete(job.key);
    mediaPreloadActive++;
    fetchMediaPart(job.token, job.entry, job.offset, job.limit).catch(() => {
      mediaPreloadScheduled.delete(job.key);
    }).finally(() => {
      mediaPreloadActive--;
      pumpPreload();
    });
  }
}

function preloadMediaPart(token, entry, offset) {
  if (offset >= entry.size) return;
  const limit = mediaPartLimit(offset, entry.size);
  const key = token + '|' + offset + '|' + limit;
  if (mediaPreloadScheduled.has(key)) return;
  mediaPreloadScheduled.add(key);
  mediaPreloadQueue.push({ token, entry, offset, limit, key });
  mediaPreloadQueuedKeys.add(key);
  pumpPreload();
}

function preloadAhead(token, entry, fromOffset) {
  const total = entry.size;
  if (!total) return;
  if (fromOffset === 0) {
    const lastOffset = alignedPartOffset(total - 1);
    preloadMediaPart(token, entry, lastOffset);
  }
  const window = fromOffset === 0 ? MEDIA_STARTUP_PREFETCH_BYTES : MEDIA_PRELOAD_WINDOW_BYTES;
  const windowEnd = Math.min(fromOffset + window, total);
  let offset = alignedPartOffset(fromOffset);
  while (offset < windowEnd && offset < total) {
    offset = nextMediaPartOffset(offset, total);
    if (offset >= total) break;
    preloadMediaPart(token, entry, offset);
  }
}

function waitForMediaDocument(token, timeoutMs) {
  const found = mediaDocuments.get(token);
  if (found) return Promise.resolve(found);
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      const waiters = mediaTokenWaiters.get(token);
      if (waiters) {
        const index = waiters.indexOf(wake);
        if (index >= 0) waiters.splice(index, 1);
        if (waiters.length === 0) mediaTokenWaiters.delete(token);
      }
      resolve(mediaDocuments.get(token) || null);
    }, timeoutMs);
    const wake = () => {
      clearTimeout(timer);
      resolve(mediaDocuments.get(token) || null);
    };
    const waiters = mediaTokenWaiters.get(token) || [];
    waiters.push(wake);
    mediaTokenWaiters.set(token, waiters);
  });
}

async function handleMediaStream(request) {
  const url = new URL(request.url);
  const token = decodeURIComponent(url.pathname.slice(MEDIA_STREAM_PATH.length));
  let entry = await waitForMediaDocument(token, 2000);
  if (!entry) {
    notifyMediaClients();
    entry = await waitForMediaDocument(token, 4000);
  }
  if (!entry || !entry.size) return new Response('', { status: 404 });
  entry.at = Date.now();
  if (!mediaWorkerPort) notifyMediaClients();
  const total = entry.size;
  const rangeHeader = request.headers.get('range');
  let start = 0;
  let end = total - 1;
  if (rangeHeader) {
    const match = /bytes=(\d*)-(\d*)/.exec(rangeHeader);
    if (!match || (!match[1] && !match[2])) return new Response('', { status: 416, headers: { 'Content-Range': 'bytes */' + total } });
    if (!match[1]) {
      start = Math.max(0, total - (Number(match[2]) || 0));
      end = total - 1;
    } else {
      start = Number(match[1]) || 0;
      if (start >= total) return new Response('', { status: 416, headers: { 'Content-Range': 'bytes */' + total } });
      if (match[2]) end = Math.min(Number(match[2]), total - 1);
    }
  }
  if (end < start) return new Response('', { status: 416, headers: { 'Content-Range': 'bytes */' + total } });
  const headers = {
    'Content-Type': entry.mime,
    'Accept-Ranges': 'bytes',
    'Content-Length': String(end - start + 1),
    'Cache-Control': 'no-store',
  };
  if (rangeHeader) headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + total;
  if (request.method === 'HEAD') {
    return new Response(null, { status: rangeHeader ? 206 : 200, headers });
  }
  let offset = start;
  let cancelled = false;
  let partBuffer = null;
  const stream = new ReadableStream({
    async pull(controller) {
      if (cancelled) return;
      if (offset > end) {
        controller.close();
        return;
      }
      try {
        if (!partBuffer || offset < partBuffer.offset || offset >= partBuffer.offset + partBuffer.bytes.byteLength) {
          const aligned = alignedPartOffset(offset);
          const bytes = await fetchAlignedPart(token, entry, aligned);
          partBuffer = { offset: aligned, bytes };
        }
        if (cancelled) return;
        const partEnd = partBuffer.offset + partBuffer.bytes.byteLength;
        const sliceEnd = Math.min(end + 1, partEnd);
        const from = offset - partBuffer.offset;
        const slice = partBuffer.bytes.subarray(from, sliceEnd - partBuffer.offset);
        if (!slice.byteLength) {
          controller.error(new Error('media part empty'));
          return;
        }
        offset += slice.byteLength;
        controller.enqueue(slice);
        preloadAhead(token, entry, partBuffer.offset);
        if (offset > end) controller.close();
      } catch (error) {
        controller.error(error);
      }
    },
    cancel() {
      cancelled = true;
    },
  });
  return new Response(stream, { status: rangeHeader ? 206 : 200, headers });
}

self.addEventListener('install', (event) => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.filter((k) => k !== CACHE && k !== MEDIA_PARTS_CACHE).map((k) => caches.delete(k))
      );
    }).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);

  if (url.pathname.startsWith(MEDIA_STREAM_PATH)) {
    event.respondWith(handleMediaStream(event.request));
    return;
  }

  if (isDevOrigin()) return;

  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request).then((response) => {
        const isolated = withIsolation(response);
        const cloned = isolated.clone();
        event.waitUntil(caches.open(CACHE).then((cache) => cache.put(event.request, cloned).catch(() => {})));
        return isolated;
      }).catch(() => caches.match(event.request).then((cached) => withIsolation(cached)))
    );
    return;
  }
  if (url.pathname.startsWith('/static/')) {
    event.respondWith(
      caches.open(CACHE).then((cache) => {
        return fetch(event.request).then((response) => {
          const isolated = withIsolation(response);
          if (isolated.ok) event.waitUntil(cache.put(event.request, isolated.clone()).catch(() => {}));
          return isolated.ok ? isolated : cache.match(event.request).then((cached) => withIsolation(cached || response));
        }).catch(() => cache.match(event.request).then((cached) => withIsolation(cached || new Response('', { status: 504 }))));
      })
    );
    return;
  }
  event.respondWith(
    caches.match(event.request).then((cached) => {
      if (cached) return withIsolation(cached);
      return fetch(event.request).then((response) => {
        const isolated = withIsolation(response);
        if (isolated.ok) {
          const cloned = isolated.clone();
          event.waitUntil(caches.open(CACHE).then((cache) => cache.put(event.request, cloned).catch(() => {})));
        }
        return isolated;
      }).catch(() => new Response('', { status: 504 }));
    })
  );
});
