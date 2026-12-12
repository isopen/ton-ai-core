const CACHE = 'gram-v9';
const MEDIA_STREAM_PATH = '/media/stream/';
const MEDIA_PART_SIZE = 512 * 1024;
const MEDIA_PRELOAD_WINDOW_BYTES = 20 * 1024 * 1024;
const MEDIA_CACHE_MAX_BYTES = 32 * 1024 * 1024;
const MEDIA_TOKEN_TTL_MS = 10 * 60 * 1000;

const mediaDocuments = new Map();
const mediaTokenWaiters = new Map();
const mediaParts = new Map();
const mediaPartInflight = new Map();
const mediaPreloadScheduled = new Set();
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
  if (data.type === 'media-port' && data.port) {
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

function requestMediaPart(document, offset, limit) {
  if (!mediaWorkerPort) return Promise.reject(new Error('media worker is not ready'));
  const id = ++mediaReqId;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      mediaPending.delete(id);
      reject(new Error('media part timeout'));
    }, 60000);
    mediaPending.set(id, {
      resolve: (bytes) => { clearTimeout(timer); resolve(bytes); },
      reject: (error) => { clearTimeout(timer); reject(error); },
    });
    mediaWorkerPort.postMessage({ type: 'get-part', id, document, offset, limit });
  });
}

function cachedMediaPart(token, offset, limit) {
  const parts = mediaParts.get(token);
  const part = parts && parts.get(offset);
  return part && part.byteLength === limit ? part : null;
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
  const promise = requestMediaPart(entry.document, offset, limit).then((bytes) => {
    const part = new Uint8Array(bytes);
    storeMediaPart(token, offset, part);
    return part;
  }).finally(() => {
    mediaPartInflight.delete(key);
  });
  mediaPartInflight.set(key, promise);
  return promise;
}

function preloadMediaPart(token, entry, offset) {
  if (offset >= entry.size) return;
  const limit = Math.min(MEDIA_PART_SIZE, entry.size - offset);
  const key = token + '|' + offset + '|' + limit;
  if (mediaPreloadScheduled.has(key)) return;
  mediaPreloadScheduled.add(key);
  fetchMediaPart(token, entry, offset, limit).catch(() => {
    mediaPreloadScheduled.delete(key);
  });
}

function preloadAhead(token, entry, fromOffset) {
  const total = entry.size;
  if (!total) return;
  if (fromOffset === 0) {
    const lastOffset = Math.floor((total - 1) / MEDIA_PART_SIZE) * MEDIA_PART_SIZE;
    preloadMediaPart(token, entry, lastOffset);
  }
  const windowEnd = Math.min(fromOffset + MEDIA_PRELOAD_WINDOW_BYTES, total);
  for (let offset = fromOffset + MEDIA_PART_SIZE; offset < windowEnd; offset += MEDIA_PART_SIZE) {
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
  const entry = await waitForMediaDocument(token, 2000);
  if (!entry || !entry.size) return new Response('', { status: 404 });
  entry.at = Date.now();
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
      start = Math.min(Number(match[1]) || 0, total - 1);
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
  const stream = new ReadableStream({
    async pull(controller) {
      if (cancelled) return;
      if (offset > end) {
        controller.close();
        return;
      }
      const limit = Math.min(MEDIA_PART_SIZE, end - offset + 1);
      const partOffset = offset;
      try {
        const part = await fetchMediaPart(token, entry, offset, limit);
        if (cancelled) return;
        offset += limit;
        controller.enqueue(part);
        preloadAhead(token, entry, partOffset);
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
        keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))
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
        const cloned = response.clone();
        event.waitUntil(caches.open(CACHE).then((cache) => cache.put(event.request, cloned).catch(() => {})));
        return response;
      }).catch(() => caches.match(event.request))
    );
    return;
  }
  if (url.pathname.startsWith('/static/')) {
    event.respondWith(
      caches.open(CACHE).then((cache) => {
        return fetch(event.request).then((response) => {
          if (response.ok) event.waitUntil(cache.put(event.request, response.clone()).catch(() => {}));
          return response.ok ? response : cache.match(event.request).then((cached) => cached || response);
        }).catch(() => cache.match(event.request).then((cached) => cached || new Response('', { status: 504 })));
      })
    );
    return;
  }
  event.respondWith(
    caches.match(event.request).then((cached) => {
      if (cached) return cached;
      return fetch(event.request).then((response) => {
        if (response.ok) {
          const cloned = response.clone();
          event.waitUntil(caches.open(CACHE).then((cache) => cache.put(event.request, cloned).catch(() => {})));
        }
        return response;
      }).catch(() => new Response('', { status: 504 }));
    })
  );
});
