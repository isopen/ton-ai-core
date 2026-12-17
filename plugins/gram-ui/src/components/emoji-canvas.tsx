import { h, Fragment } from '@ton-ai/atom/jsx-runtime';
import { useCallback, useEffect, useRef, useState } from '@ton-ai/atom/hooks';
import { AnimatedSticker } from './animated-sticker.js';
import { MediaSourceBadge } from './media-source-badge.js';
import { GLYPH_SOURCE, lookupDocumentSource, resolveEmojiFormat, resolveEmojiSource, resolveMediaSource } from './emoji-source.js';
import { matchEmojiRuns, requestEmojiDownload } from './emoji-store.js';
import { messageFontPx, readMessageFontSize, MESSAGE_FONT_DEFAULT } from '../utils.js';
import { useEmojiMode } from '../content-config.js';
import { inflateTgs } from '@ton-ai/tgs';
import { getLogger, isEnabled } from '@ton-ai/gram-debug';

const log = getLogger('gram-ui:emoji-canvas');
const diagLog = getLogger('gram-ui:emoji-diag');

if (typeof window !== 'undefined') {
  (window as any).emojiDiagDump = () => (window as any).__emojiDiagLast || null;
  (window as any).emojiDiagHistory = () => (window as any).__emojiDiagHistory || [];
  (window as any).__emojiDiagHistory = [];
  (window as any).emojiDiagEnable = () => {
    try { localStorage.setItem('gram-debug:emoji-diag', '1'); } catch {}
    diagLog.info('[emoji-diag] enabled via window.emojiDiagEnable(), reload to see logs');
  };
  window.addEventListener('tg-emoji-url', (e: any) => {
    const d = e.detail || {};
    diagLog.info('[emoji-diag] tg-emoji-url doc=' + d.docId + ' kind=' + d.kind + ' url=' + String(d.url).slice(0, 60) + ' src=' + (d.cacheSource || '-'));
  });
  window.addEventListener('tg-emoji-url-kind', (e: any) => {
    const d = e.detail || {};
    diagLog.info('[emoji-diag] tg-emoji-url-kind url=' + String(d.url).slice(0, 60) + ' kind=' + d.kind);
  });
  window.addEventListener('tg-emoji-bad', (e: any) => {
    const d = e.detail || {};
    diagLog.warn('[emoji-diag] tg-emoji-bad doc=' + d.docId + ' error=' + (d.error || '-'));
  });
}

const EMOJI_GZIP_MAGIC: [number, number] = [0x1f, 0x8b];
const MISSING_EMOJI_STRIKE_LIMIT = 8;

export interface EmojiData {
  kind: 'tgs' | 'img' | 'video';
  value: string;
}

const emojiDataCache = new Map<string, EmojiData>();

const EMOJI_CACHE_MAX = 150;
const EMOJI_CACHE_MIN = 100;

const emojiDataSubs = new Map<string, Set<(data: EmojiData | undefined) => void>>();

export function getCachedEmojiData(url: string): EmojiData | undefined {
  return emojiDataCache.get(url);
}

function notifyEmojiData(url: string, data: EmojiData | undefined): void {
  const subs = emojiDataSubs.get(url);
  if (!subs || subs.size === 0) return;
  for (const cb of subs) cb(data);
}

export function subscribeEmojiData(url: string, cb: (data: EmojiData | undefined) => void): () => void {
  let subs = emojiDataSubs.get(url);
  if (!subs) {
    subs = new Set();
    emojiDataSubs.set(url, subs);
  }
  subs.add(cb);
  const cached = emojiDataCache.get(url);
  if (cached) cb(cached);
  return () => {
    subs.delete(cb);
    if (subs.size === 0) emojiDataSubs.delete(url);
  };
}

export function releaseEmojiCache(urls: string[]) {
  for (const u of urls) {
    emojiDataCache.delete(u);
    notifyEmojiData(u, undefined);
  }
}

function cacheEmojiData(url: string, data: EmojiData) {
  if (emojiDataCache.size >= EMOJI_CACHE_MAX) {
    for (const k of emojiDataCache.keys()) {
      if (k === url) continue;
      emojiDataCache.delete(k);
      notifyEmojiData(k, undefined);
      if (emojiDataCache.size < EMOJI_CACHE_MIN) break;
    }
  }
  emojiDataCache.set(url, data);
  notifyEmojiData(url, data);
}

let activeFetches = 0;
const MAX_FETCHES = 16;
const fetchWaiters: Array<() => void> = [];

function acquireFetch(): Promise<void> {
  if (activeFetches < MAX_FETCHES) {
    activeFetches++;
    return Promise.resolve();
  }
  return new Promise((resolve) => fetchWaiters.push(resolve));
}

function releaseFetch(): void {
  activeFetches = Math.max(0, activeFetches - 1);
  const next = fetchWaiters.shift();
  if (next) {
    activeFetches++;
    next();
  }
}

async function tgsFromResponse(resp: Response): Promise<EmojiData | null> {
  const ct = (resp.headers.get('content-type') || '').toLowerCase();
  if (ct.startsWith('text/') || ct.includes('json')) {
    const text = await resp.text();
    if (text.trim().startsWith('{')) return { kind: 'tgs', value: text };
    return null;
  }
  const buf = await resp.arrayBuffer();
  const u8 = new Uint8Array(buf);
  if (u8.length >= 2 && u8[0] === EMOJI_GZIP_MAGIC[0] && u8[1] === EMOJI_GZIP_MAGIC[1]) {
    const text = await inflateTgs(u8);
    if (text.trim().startsWith('{')) return { kind: 'tgs', value: text };
    return null;
  }
  const ascii = new TextDecoder('latin1').decode(u8.slice(0, Math.min(u8.length, 12)));
  if (ascii.trim().startsWith('{')) return { kind: 'tgs', value: new TextDecoder().decode(u8) };
  return null;
}

const emojiDataInflight = new Map<string, Promise<EmojiData>>();

const tgsGramDbMem = new Map<string, string>();
async function loadTgsFromGramDb(url: string): Promise<string | null> {
  if (tgsGramDbMem.has(url)) return tgsGramDbMem.get(url)!;
  try {
    const raw = localStorage.getItem('gram-db:tgs:' + url);
    if (raw) { tgsGramDbMem.set(url, raw); return raw; }
  } catch {}
  try {
    const mod: any = await import('@ton-ai/gram-db');
    const db = mod.getGramDb?.() || (typeof mod.createStandaloneGramDb === 'function' ? mod.createStandaloneGramDb() : undefined);
    if (db?.getTgsJson) {
      const v = await db.getTgsJson(url);
      if (v) { tgsGramDbMem.set(url, v); return v; }
    }
  } catch {}
  return null;
}
async function saveTgsToGramDb(url: string, json: string): Promise<void> {
  tgsGramDbMem.set(url, json);
  try { localStorage.setItem('gram-db:tgs:' + url, json); } catch {}
  try {
    const mod: any = await import('@ton-ai/gram-db');
    const db = mod.getGramDb?.() || (typeof mod.createStandaloneGramDb === 'function' ? mod.createStandaloneGramDb() : undefined);
    if (db?.saveTgsJson) await db.saveTgsJson(url, json);
  } catch {}
}

export function fetchEmojiData(url: string): Promise<EmojiData> {
  const cached = emojiDataCache.get(url);
  if (cached) return Promise.resolve(cached);
  const inflight = emojiDataInflight.get(url);
  if (inflight) return inflight;
  const p = fetchEmojiDataInner(url).finally(() => emojiDataInflight.delete(url));
  emojiDataInflight.set(url, p);
  return p;
}

async function fetchEmojiDataInner(url: string): Promise<EmojiData> {
  const knownKind = urlKinds.get(url);
  if (knownKind === 'video') {
    const data: EmojiData = { kind: 'video', value: url };
    emojiDataCache.delete(url);
    cacheEmojiData(url, data);
    return data;
  }
  if (knownKind === 'img') {
    const data: EmojiData = { kind: 'img', value: url };
    emojiDataCache.delete(url);
    cacheEmojiData(url, data);
    return data;
  }
  if (knownKind === 'tgs') {
    const cachedTgs = await loadTgsFromGramDb(url);
    if (cachedTgs) {
      const data: EmojiData = { kind: 'tgs', value: cachedTgs };
      cacheEmojiData(url, data);
      return data;
    }
    await acquireFetch();
    try {
      const resp = await fetch(url);
      const tgs = await tgsFromResponse(resp);
      const data: EmojiData = tgs ?? { kind: 'img', value: url };
      if (data.kind === 'tgs') void saveTgsToGramDb(url, data.value);
      emojiDataCache.delete(url);
      cacheEmojiData(url, data);
      return data;
    } finally {
      releaseFetch();
    }
  }
  {
    const cachedTgs = await loadTgsFromGramDb(url);
    if (cachedTgs) {
      const data: EmojiData = { kind: 'tgs', value: cachedTgs };
      cacheEmojiData(url, data);
      return data;
    }
  }
  await acquireFetch();
  try {
    const resp = await fetch(url);
    const ct = (resp.headers.get('content-type') || '').toLowerCase();
    if (ct.startsWith('video/')) {
      const data: EmojiData = { kind: 'video', value: url };
      emojiDataCache.delete(url);
      cacheEmojiData(url, data);
      return data;
    }
    if (ct.startsWith('text/') || ct.includes('json')) {
      const text = await resp.text();
      const data: EmojiData = text.trim().startsWith('{') ? { kind: 'tgs', value: text } : { kind: 'img', value: url };
      if (data.kind === 'tgs') void saveTgsToGramDb(url, data.value);
      emojiDataCache.delete(url);
      cacheEmojiData(url, data);
      return data;
    }
    const buf = await resp.arrayBuffer();
    const u8 = new Uint8Array(buf);
    if (u8.length >= 2 && u8[0] === EMOJI_GZIP_MAGIC[0] && u8[1] === EMOJI_GZIP_MAGIC[1]) {
      const text = await inflateTgs(u8);
      const data: EmojiData = text.trim().startsWith('{') ? { kind: 'tgs', value: text } : { kind: 'img', value: url };
      if (data.kind === 'tgs') void saveTgsToGramDb(url, data.value);
      emojiDataCache.delete(url);
      cacheEmojiData(url, data);
      return data;
    }
    const ascii = new TextDecoder('latin1').decode(u8.slice(0, Math.min(u8.length, 12)));
    if (ascii.trim().startsWith('{')) {
      const data: EmojiData = { kind: 'tgs', value: new TextDecoder().decode(u8) };
      void saveTgsToGramDb(url, data.value);
      emojiDataCache.delete(url);
      cacheEmojiData(url, data);
      return data;
    }
    const brand = ascii.slice(4, 8);
    if (brand === 'ftyp' || brand === 'moov' || brand === 'mdat') {
      const data: EmojiData = { kind: 'video', value: url };
      emojiDataCache.delete(url);
      cacheEmojiData(url, data);
      return data;
    }
    const data: EmojiData = { kind: 'img', value: url };
    emojiDataCache.delete(url);
    cacheEmojiData(url, data);
    return data;
  } finally {
    releaseFetch();
  }
}

export interface EmojiSegment {
  type: 'text' | 'emoji';
  value?: string;
  docId?: string;
  custom?: boolean;
}

export function useMessageFontSize(): number {
  const [font, setFont] = useState(() => readMessageFontSize());
  useEffect(() => {
    const onFont = () => setFont(readMessageFontSize());
    window.addEventListener('tg-message-font-size-changed', onFont);
    return () => window.removeEventListener('tg-message-font-size-changed', onFont);
  }, []);
  return font;
}

export function scaledEmojiSize(base: number): number {
  return Math.round(base * readMessageFontSize() / MESSAGE_FONT_DEFAULT);
}

export interface EmojiMediaState {
  url: string;
  kind: 'video' | 'tgs' | 'img' | null;
}

export function useEmojiMedia(docId?: string): EmojiMediaState {
  const id = docId != null ? String(docId) : '';
  const [state, setState] = useState<EmojiMediaState>(() => ({
    url: id ? getEmojiDocUrl(id) || '' : '',
    kind: id ? getEmojiDocKind(id) : null,
  }));
  useEffect(() => {
    if (!id) {
      setState((prev) => (!prev.url && !prev.kind ? prev : { url: '', kind: null }));
      return;
    }
    const initialUrl = getEmojiDocUrl(id) || '';
    const initialKind = getEmojiDocKind(id);
    setState((prev) => (prev.url === initialUrl && prev.kind === initialKind ? prev : { url: initialUrl, kind: initialKind }));
    const onUrl = (e: Event) => {
      const d = (e as CustomEvent).detail || {};
      if (String(d.docId ?? '') !== id || !d.url) return;
      const k = (d.kind === 'video' || d.kind === 'img' || d.kind === 'tgs') ? d.kind : getEmojiDocKind(id);
      setState((prev) => (prev.url === String(d.url) && prev.kind === k ? prev : { url: String(d.url), kind: k }));
    };
    const onRevoked = (e: Event) => {
      const d = (e as CustomEvent).detail || {};
      if (!d.url) return;
      setState((prev) => (prev.url === String(d.url) ? { url: '', kind: null } : prev));
    };
    window.addEventListener('tg-emoji-url', onUrl);
    window.addEventListener('tg-emoji-url-revoked', onRevoked);
    return () => {
      window.removeEventListener('tg-emoji-url', onUrl);
      window.removeEventListener('tg-emoji-url-revoked', onRevoked);
    };
  }, [id]);
  return state;
}

export function useEmojiUrl(docId?: string): string {
  return useEmojiMedia(docId).url;
}

export function GlyphEmoji({ value, size, fontScaled = false, className = '' }: { value: string; size: number; fontScaled?: boolean; className?: string }) {
  const emojiMode = useEmojiMode();
  if (!emojiMode.enabled || !emojiMode.standard) {
    return className ? <span class={className}>{value}</span> : <>{value}</>;
  }
  const box = fontScaled ? messageFontPx(size) : size + 'px';
  return (
    <span class={'tgui-emoji-static-wrap' + (className ? ' ' + className : '')} style={`position:relative;display:inline-block;width:${box};height:${box};vertical-align:-0.06em`}>
      <span class="tgui-emoji-static" data-emoji={value} style={`display:block;min-width:${box};height:${box};line-height:${box};text-align:center;vertical-align:-0.06em;overflow:hidden;cursor:pointer`}>{value}</span>
      <MediaSourceBadge source={GLYPH_SOURCE} variant="dot" />
    </span>
  );
}

export function StaticEmojiText({ value, size, fontScaled = false }: { value: string; size: number; fontScaled?: boolean }) {
  const emojiMode = useEmojiMode();
  if (!emojiMode.enabled || !emojiMode.standard) return <>{value}</>;
  const runs = matchEmojiRuns(value);
  if (runs.length === 0) return <>{value}</>;
  const parts: any[] = [];
  let pos = 0;
  let key = 0;
  for (const r of runs) {
    if (r.start > pos) parts.push(<span key={'t' + key++}>{value.slice(pos, r.start)}</span>);
    parts.push(<GlyphEmoji key={'e' + key++} value={r.emoji} size={size} fontScaled={fontScaled} />);
    pos = r.end;
  }
  if (pos < value.length) parts.push(<span key={'t' + key++}>{value.slice(pos)}</span>);
  return <>{parts}</>;
}

interface SlotPos {
  x: number;
  y: number;
  w: number;
  h: number;
}

const SHARED_MIN = 3;

const observersByMargin = new Map<number, IntersectionObserver>();
const ioTargets = new Map<IntersectionObserver, Map<Element, (isIntersecting: boolean) => void>>();

function getSharedObserver(margin: number): IntersectionObserver {
  let io = observersByMargin.get(margin);
  if (!io) {
    io = new IntersectionObserver((entries) => {
      const map = ioTargets.get(io!);
      if (!map) return;
      for (const entry of entries) {
        map.get(entry.target)?.(entry.isIntersecting);
      }
    }, { rootMargin: margin + 'px' });
    ioTargets.set(io, new Map());
    observersByMargin.set(margin, io);
  }
  return io;
}

export function observeVisibility(el: Element, margin: number, cb: (isIntersecting: boolean) => void): () => void {
  const io = getSharedObserver(margin);
  const map = ioTargets.get(io)!;
  map.set(el, cb);
  io.observe(el);
  return () => {
    io.unobserve(el);
    map.delete(el);
  };
}

const urlKinds = new Map<string, 'video' | 'tgs' | 'img'>();

window.addEventListener('tg-emoji-url-kind', (e) => {
  const { url, kind } = (e as CustomEvent).detail || {};
  if (url && (kind === 'video' || kind === 'tgs' || kind === 'img')) urlKinds.set(url, kind);
});

const resolvedKinds = new Map<string, 'video' | 'tgs' | 'img'>();
const RESOLVED_KINDS_MAX = 512;

window.addEventListener('tg-emoji-url', (e) => {
  const { docId, url, kind, json } = (e as CustomEvent).detail || {};
  if (!docId || !url) return;
  const did = String(docId);
  revokedUrls.delete(url);
  const k = (kind === 'video' || kind === 'img' || kind === 'tgs') ? kind : 'img';
  urlKinds.set(url, k);
  const knownJson = typeof json === 'string' && json.trim().startsWith('{');
  if (!emojiDataCache.has(url)) {
    const data: EmojiData | null = k === 'tgs'
      ? (knownJson ? { kind: 'tgs', value: json } : null)
      : { kind: k, value: url };
    if (data) cacheEmojiData(url, data);
  }
  if (!resolvedKinds.has(did)) {
    resolvedKinds.set(did, k);
    while (resolvedKinds.size > RESOLVED_KINDS_MAX) {
      const oldest = resolvedKinds.keys().next().value;
      if (oldest === undefined) break;
      resolvedKinds.delete(oldest);
    }
  }
  trackLastUrl(did, url);
});

window.addEventListener('tg-emoji-kind', (e) => {
  const { docId, kind } = (e as CustomEvent).detail || {};
  if (!docId) return;
  const did = String(docId);
  if (!(kind === 'video' || kind === 'tgs' || kind === 'img')) return;
  if (resolvedKinds.has(did)) return;
  resolvedKinds.set(did, kind);
  while (resolvedKinds.size > RESOLVED_KINDS_MAX) {
    const oldest = resolvedKinds.keys().next().value;
    if (oldest === undefined) break;
    resolvedKinds.delete(oldest);
  }
});

export function getEmojiDocKind(docId?: string): 'video' | 'tgs' | 'img' | null {
  const id = docId != null ? String(docId) : '';
  if (!id) return null;
  return resolvedKinds.get(id) || null;
}

const revokedUrls = new Set<string>();
const REVOKED_URLS_MAX = 2048;

export function isEmojiUrlRevoked(url: string): boolean {
  return !!url && revokedUrls.has(url);
}

window.addEventListener('tg-emoji-url-revoked', (e) => {
  const { url } = (e as CustomEvent).detail || {};
  if (!url || !url.startsWith('blob:')) return;
  revokedUrls.add(url);
  while (revokedUrls.size > REVOKED_URLS_MAX) {
    const oldest = revokedUrls.values().next().value;
    if (oldest === undefined) break;
    revokedUrls.delete(oldest);
  }
});

const everShownCache = new Set<string>();

const lastUrlByDoc = new Map<string, string>();
const LAST_URL_BY_DOC_MAX = 2048;

const trackLastUrl = (docId: string, url: string) => {
  lastUrlByDoc.set(docId, url);
  while (lastUrlByDoc.size > LAST_URL_BY_DOC_MAX) {
    const oldest = lastUrlByDoc.keys().next().value;
    if (oldest === undefined) break;
    lastUrlByDoc.delete(oldest);
  }
};

export function getEmojiDocUrl(docId: string): string | undefined {
  const url = lastUrlByDoc.get(String(docId));
  return url && !revokedUrls.has(url) ? url : undefined;
}

const kindInFlight = new Map<string, Promise<'video' | 'tgs' | 'img' | null>>();

export function checkEmojiKind(url: string): Promise<'video' | 'tgs' | 'img' | null> {
  if (url.startsWith('blob:')) {
    return Promise.resolve(urlKinds.get(url) || 'img');
  }
  const dm = /^data:([^;,]+)/i.exec(url);
  if (dm) {
    const ct = dm[1].toLowerCase();
    if (ct.startsWith('video/')) return Promise.resolve('video');
    if (ct === 'application/x-tgsticker' || ct.includes('json')) return Promise.resolve('tgs');
    if (ct.startsWith('image/')) return Promise.resolve('img');
    return Promise.resolve('img');
  }
  const inFlight = kindInFlight.get(url);
  if (inFlight) return inFlight;
  const p = (async () => {
    try {
      const resp = await fetch(url, { method: 'HEAD' });
      const ct = (resp.headers.get('content-type') || '').toLowerCase();
      if (ct.startsWith('video/')) return 'video' as const;
      if (ct.startsWith('image/')) return 'img' as const;
      return 'tgs' as const;
    } catch {
      return null;
    } finally {
      kindInFlight.delete(url);
    }
  })();
  kindInFlight.set(url, p);
  return p;
}

function renderIdFor(docId: string, size: number): string {
  return 'emojipack-' + docId + ':' + size;
}

const everPaintedDocs = new Set<string>();

export function VideoSlot({ url, size, playing, onError }: { url: string; size: number; playing: boolean; onError?: () => void }) {
  const ref = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    if (playing) {
      try {
        const p = v.play() as unknown as Promise<void> | undefined;
        if (p && typeof p.catch === 'function') p.catch(() => {});
      } catch {}
    } else {
      try { v.pause(); } catch {}
    }
  }, [playing, url]);
  return (
    <video
      ref={(el: HTMLVideoElement | null) => { ref.current = el; }}
      src={url}
      width={size}
      height={size}
      style="display:block;width:100%;height:100%"
      loop
      muted
      playsinline
      preload="auto"
      autoplay={playing}
      onError={onError}
    />
  );
}

export function EmojiCanvas({ segments, documentUrls, documentSources, size = 30, singleLine = false, vAlign = 'top', fontScaled = false }: { segments: EmojiSegment[]; documentUrls: Record<string, string>; documentSources?: Record<string, string>; size?: number; singleLine?: boolean; vAlign?: 'top' | 'middle'; fontScaled?: boolean }) {
  const emojiSegs: Array<{ docId: string; value?: string; custom?: boolean }> = [];
  for (const s of segments) {
    if (s.type === 'emoji' && s.docId) emojiSegs.push({ docId: s.docId, value: s.value, custom: s.custom });
  }
  const hasEmoji = emojiSegs.length > 0;
  const shared = hasEmoji && emojiSegs.length >= SHARED_MIN;
  const liveFont = useMessageFontSize();
  const effSize = fontScaled ? Math.round(size * liveFont / MESSAGE_FONT_DEFAULT) : size;

  const [live, setLive] = useState<Record<string, { url: string; kind: 'video' | 'tgs' | 'img' }>>({});
  const pendingUrlRef = useRef<Record<string, { url: string; kind: 'video' | 'tgs' | 'img' }>>({});
  const urlFlushRef = useRef(0);
  const flushPendingUrls = () => {
    urlFlushRef.current = 0;
    const batch = pendingUrlRef.current;
    pendingUrlRef.current = {};
    const ids = Object.keys(batch);
    if (ids.length === 0) return;
    setFailedDocs((prev) => {
      let next = prev;
      for (const did of ids) {
        if (next[did]) {
          if (next === prev) next = { ...prev };
          next[did] = false;
        }
      }
      return next;
    });
    setKinds((prev) => {
      let next = prev;
      for (const did of ids) {
        const k = batch[did].kind;
        if (next[did] !== k) {
          if (next === prev) next = { ...prev };
          next[did] = k;
        }
      }
      return next;
    });
    setLive((prev) => {
      let next = prev;
      for (const did of ids) {
        const cur = next[did];
        const b = batch[did];
        if (!cur || cur.url !== b.url) {
          if (next === prev) next = { ...prev };
          next[did] = { url: b.url, kind: b.kind };
        }
      }
      return next;
    });
  };
  const scheduleUrlFlush = () => {
    if (urlFlushRef.current) return;
    if (typeof requestAnimationFrame === 'function') {
      urlFlushRef.current = requestAnimationFrame(() => flushPendingUrls());
    } else {
      urlFlushRef.current = 1;
      queueMicrotask(() => flushPendingUrls());
    }
  };
  useEffect(() => {
    const on = (e: Event) => {
      const { docId, url, kind } = (e as CustomEvent).detail || {};
      if (!docId || !url) return;
      const did = String(docId);
      const k = (kind === 'video' || kind === 'img' || kind === 'tgs') ? kind : 'img';
      urlKinds.set(url, k);
      resolvedKinds.set(did, k);
      trackLastUrl(did, url);
      if (revokedUrls.has(url)) log.info('[gram-app] emoji-received-revoked-url doc=' + did);
      const prev = pendingUrlRef.current[did];
      if (!prev || prev.url !== url) pendingUrlRef.current[did] = { url, kind: k };
      scheduleUrlFlush();
    };
    window.addEventListener('tg-emoji-url', on);
    return () => {
      window.removeEventListener('tg-emoji-url', on);
      if (urlFlushRef.current) {
        if (typeof cancelAnimationFrame === 'function' && urlFlushRef.current !== 1) {
          try { cancelAnimationFrame(urlFlushRef.current); } catch {}
        }
        urlFlushRef.current = 0;
      }
      pendingUrlRef.current = {};
    };
  }, []);

  const urlFor = (docId: string) => {
    const url = live[docId]?.url || documentUrls['emojipack-' + docId] || lastUrlByDoc.get(docId) || '';
    return url && !revokedUrls.has(url) ? url : '';
  };

  const slotsKey = emojiSegs.map((s) => s.docId + ':' + (s.value || '')).join(',');
  const urlsKey = emojiSegs.map((s) => urlFor(s.docId)).join(',');

  const wrapRef = useRef<HTMLDivElement | null>(null);
  const sharedCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [sharedCanvasNode, setSharedCanvasNode] = useState<HTMLCanvasElement | null>(null);
  const handleSharedCanvasRef = useCallback((el: HTMLCanvasElement | null) => {
    if (sharedCanvasRef.current !== el) {
      sharedCanvasRef.current = el;
      setSharedCanvasNode(el);
    }
  }, []);
  const [inView, setInView] = useState(false);
  const [everShown, setEverShown] = useState(() => everShownCache.has(slotsKey));
  const [playing, setPlaying] = useState(false);
  const [positions, setPositions] = useState<Record<number, SlotPos>>({});
  const [failedDocs, setFailedDocs] = useState<Record<string, boolean>>({});
  const [kinds, setKinds] = useState<Record<string, 'video' | 'tgs' | 'img'>>(() => {
    const init: Record<string, 'video' | 'tgs' | 'img'> = {};
    for (const s of emojiSegs) {
      const cached = resolvedKinds.get(s.docId);
      if (cached) init[s.docId] = cached;
    }
    return init;
  });

  const positionsRef = useRef<Record<number, SlotPos>>({});
  positionsRef.current = positions;
  useEffect(() => {
    if (inView) {
      setEverShown(true);
      everShownCache.add(slotsKey);
    }
  }, [inView]);

  useEffect(() => {
    setFailedDocs({});
  }, [urlsKey]);

  const [loadedDocs, setLoadedDocs] = useState<Record<string, boolean>>({});
  const [stuckDocs, setStuckDocs] = useState<Record<string, boolean>>({});
  const firstPaintAt = useRef<Record<string, number>>({});
  const stuckAt = useRef<Record<string, number>>({});
  useEffect(() => {
    setLoadedDocs({});
    setStuckDocs({});
    firstPaintAt.current = {};
    stuckAt.current = {};
  }, [urlsKey]);
  useEffect(() => {
    if (!hasEmoji) return;
    const timer = window.setInterval(() => {
      const now = Date.now();
      let next: Record<string, boolean> | undefined;
      const markStuck = (docId: string) => {
        if (next === undefined) next = { ...stuckDocs };
        next[docId] = true;
        stuckAt.current[docId] = now;
      };
      const unstick = (docId: string) => {
        if (stuckDocs[docId]) {
          if (next === undefined) next = { ...stuckDocs };
          delete next[docId];
        }
        delete firstPaintAt.current[docId];
        delete stuckAt.current[docId];
      };
      for (let i = 0; i < emojiSegs.length; i++) {
        const docId = emojiSegs[i].docId;
        if (kinds[docId] !== 'tgs' || failedDocs[docId] || loadedDocs[docId]) {
          delete firstPaintAt.current[docId];
          continue;
        }
        if (!urlFor(docId)) continue;
        const armed = (inView || everShown) && (shared ? positions[i] !== undefined : true);
        if (!armed) {
          delete firstPaintAt.current[docId];
          continue;
        }
        const at = firstPaintAt.current[docId];
        if (at === undefined) {
          firstPaintAt.current[docId] = now;
          continue;
        }
        if (stuckDocs[docId]) {
          const since = stuckAt.current[docId] ?? at;
          if (now - since > 4000) unstick(docId);
        } else if (now - at > 8000) {
          markStuck(docId);
        }
      }
      if (next) setStuckDocs(next);
    }, 700);
    return () => window.clearInterval(timer);
  }, [slotsKey, urlsKey, kinds, failedDocs, loadedDocs, stuckDocs, inView, everShown, positions, shared]);
  const pendingPaintedRef = useRef<Record<string, boolean>>({});
  const paintedFlushRef = useRef(0);
  const flushPaintedDocs = () => {
    paintedFlushRef.current = 0;
    const batch = pendingPaintedRef.current;
    pendingPaintedRef.current = {};
    const ids = Object.keys(batch);
    if (ids.length === 0) return;
    setLoadedDocs((prev) => {
      let next = prev;
      for (const did of ids) {
        if (!next[did]) {
          if (next === prev) next = { ...prev };
          next[did] = true;
        }
      }
      return next;
    });
    setStuckDocs((prev) => {
      let next = prev;
      for (const did of ids) {
        if (next[did]) {
          if (next === prev) next = { ...prev };
          next[did] = false;
        }
      }
      return next;
    });
  };
  const onSlotLoaded = (docId: string) => {
    everPaintedDocs.add(docId);
    pendingPaintedRef.current[docId] = true;
    if (paintedFlushRef.current) return;
    if (typeof requestAnimationFrame === 'function') {
      paintedFlushRef.current = requestAnimationFrame(() => flushPaintedDocs());
    } else {
      paintedFlushRef.current = 1;
      queueMicrotask(() => flushPaintedDocs());
    }
  };
  const tgsPaintable = (docId: string) => loadedDocs[docId] || !stuckDocs[docId];

  useEffect(() => {
    if (!hasEmoji) return;

    const shouldLog = isEnabled('gram-ui:emoji-diag') || isEnabled('gram-ui:emoji-canvas') || emojiSegs.length >= 12;
    if (!shouldLog) return;
    const rows = emojiSegs.map((s) => {
      const did = s.docId;
      const url = urlFor(did);
      const k = kinds[did] || '-';
      const src = lookupDocumentSource(did, documentSources) || '-';
      return {
        docId: did,
        u: url ? 'y' : 'n',
        k,
        src,
        fail: !!failedDocs[did],
        stuck: !!stuckDocs[did],
        ld: !!loadedDocs[did],
        vis: (inView || everShown) ? 'y' : 'n',
        paint: k === 'tgs' && !!url && !failedDocs[did] && (loadedDocs[did] || !stuckDocs[did]),
        slots: emojiSegs.length,
        shared,
        pos: !!positions[emojiSegs.indexOf(s)],
      };
    });
    diagLog.info('[emoji-diag] slots=' + emojiSegs.length + ' key=' + slotsKey.slice(0, 80) + ' inView=' + inView + ' everShown=' + everShown + ' shared=' + shared + ' urlsKey=' + (urlsKey ? urlsKey.slice(0, 60) : '-') + ' rows:', rows);
    (window as any).__emojiDiagLast = rows;
    try {
      const hist = (window as any).__emojiDiagHistory as any[];
      const sig = slotsKey + '|' + urlsKey;
      if (hist.length === 0 || hist[hist.length - 1].sig !== sig) {
        hist.push({
          t: Date.now(),
          sig,
          docs: emojiSegs.map((s) => s.docId),
          urls: emojiSegs.map((s) => (urlFor(s.docId) || '').slice(0, 48)),
        });
        if (hist.length > 60) hist.shift();
      }
    } catch {}
  }, [slotsKey, urlsKey, kinds, failedDocs, stuckDocs, loadedDocs, inView, everShown, shared, size, hasEmoji, positions, documentSources]);

  const missingStrikes = useRef<Record<string, number>>({});
  const missingLastAt = useRef<Record<string, number>>({});
  const missingCooldownUntil = useRef<Record<string, number>>({});

  useEffect(() => {
    if (!hasEmoji) return;
    let timer = 0;
    const requestMissing = () => {
      const missing = emojiSegs.filter((s) => !urlFor(s.docId));
      if (missing.length > 0) diagLog.info('[emoji-diag] requestMissing slots=' + emojiSegs.length + ' missing=' + missing.length + ' ids=' + missing.map(s => s.docId).join(',').slice(0, 200) + ' strikes=' + JSON.stringify(missingStrikes.current).slice(0, 200) + ' inView=' + inView);
      const strikes = missingStrikes.current;
      const lastAt = missingLastAt.current;
      const cooldownUntil = missingCooldownUntil.current;
      const stillMissing = new Set(missing.map((s) => s.docId));
      for (const docId of Object.keys(strikes)) {
        if (!stillMissing.has(docId)) {
          delete strikes[docId];
          delete lastAt[docId];
          delete cooldownUntil[docId];
        }
      }
      if (!inView && !everShown) return false;

      const now = Date.now();
      const customIds: string[] = [];
      for (const s of missing) {
        const did = s.docId;
        if ((cooldownUntil[did] || 0) > now) continue;
        const n = strikes[did] || 0;
        const gap = Math.min(30000, 1500 * Math.pow(2, Math.min(n, 4)));
        if (now - (lastAt[did] || 0) < gap) continue;
        lastAt[did] = now;
        const nn = n + 1;
        strikes[did] = nn;
        if (nn > MISSING_EMOJI_STRIKE_LIMIT) {
          diagLog.info('[emoji-diag] strike limit exceeded doc=' + did + ' strikes=' + nn);
          cooldownUntil[did] = now + 60000;
          delete strikes[did];
          continue;
        }
        requestEmojiDownload(did, s.value, 1, undefined, !!s.custom);
        if (s.custom) customIds.push(did);
      }
      if (customIds.length > 0) {
        diagLog.info('[emoji-diag] tg-fetch-custom-emoji ids=' + customIds.join(',').slice(0, 300));
        window.dispatchEvent(new CustomEvent('tg-fetch-custom-emoji', { detail: { ids: [...new Set(customIds)] } }));
      }
      return missing.length > 0;
    };
    if (requestMissing()) {
      timer = window.setInterval(requestMissing, 1500);
    }
    return () => {
      if (timer) window.clearInterval(timer);
    };
  }, [slotsKey, urlsKey, inView, everShown, hasEmoji]);

  useEffect(() => {
    if (!hasEmoji || !playing) return;
    const missing = emojiSegs.filter((s) => !urlFor(s.docId));
    if (missing.length === 0) return;
    for (const s of missing) {
      requestEmojiDownload(s.docId, s.value, 2, undefined, !!s.custom);
    }
  }, [playing, slotsKey, urlsKey]);

  useEffect(() => {
    if (!hasEmoji) return;
    let cancelled = false;
    const seen = new Set<string>();
    for (const s of emojiSegs) {
      if (seen.has(s.docId)) continue;
      seen.add(s.docId);
      const url = urlFor(s.docId);
      if (!url) continue;
      const cachedKind = resolvedKinds.get(s.docId);
      if (cachedKind) {
        setKinds((prev) => (prev[s.docId] === cachedKind ? prev : { ...prev, [s.docId]: cachedKind }));
        continue;
      }
      (async () => {
        const kind = await checkEmojiKind(url);
        if (!kind) return;
        resolvedKinds.set(s.docId, kind);
        while (resolvedKinds.size > RESOLVED_KINDS_MAX) {
          const oldest = resolvedKinds.keys().next().value;
          if (oldest === undefined) break;
          resolvedKinds.delete(oldest);
        }

        if (cancelled) return;
        setKinds((prev) => (prev[s.docId] === kind ? prev : { ...prev, [s.docId]: kind }));
      })();
    }
    return () => { cancelled = true; };
  }, [slotsKey, urlsKey]);

  useEffect(() => {
    if (!hasEmoji) return;
    const el = wrapRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return;
    }
    return observeVisibility(el, 80, (v) => setInView(v));
  }, [slotsKey]);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    return observeVisibility(el, 120, (v) => setPlaying(v));
  }, [slotsKey]);

  useEffect(() => {
    if (!shared) {
      setPositions({});
      return;
    }
    const wrap = wrapRef.current;
    const canvas = sharedCanvasRef.current;
    if (!wrap || !canvas) return;
    const cache = { cw: 0, ch: 0, count: -1 };
    const measure = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const cw = Math.max(1, wrap.clientWidth);
      const ch = Math.max(1, wrap.clientHeight);
      const count = wrap.querySelectorAll('.tgui-emoji-slot').length;

      if (cache.cw === cw && cache.ch === ch && cache.count === count
        && Object.keys(positionsRef.current).length === count) return;
      cache.cw = cw;
      cache.ch = ch;
      cache.count = count;
      const bw = Math.round(cw * dpr);
      const bh = Math.round(ch * dpr);
      if (canvas.width !== bw) canvas.width = bw;
      if (canvas.height !== bh) canvas.height = bh;
      canvas.style.width = cw + 'px';
      canvas.style.height = ch + 'px';
      const wr = wrap.getBoundingClientRect();
      const next: Record<number, SlotPos> = {};
      let idx = 0;
      for (const el of Array.from(wrap.querySelectorAll('.tgui-emoji-slot'))) {
        const r = el.getBoundingClientRect();
        next[idx++] = { x: (r.left - wr.left) / cw, y: (r.top - wr.top) / ch, w: r.width, h: r.height };
      }
      const prev = positionsRef.current;
      if (Object.keys(prev).length !== Object.keys(next).length) {
        setPositions(next);
        return;
      }
      for (const k of Object.keys(next)) {
        const pk = prev[Number(k)];
        const nk = next[Number(k)];
        if (!pk || Math.abs(pk.x - nk.x) > 0.001 || Math.abs(pk.y - nk.y) > 0.001) {
          setPositions(next);
          return;
        }
      }
    };
    const raf = requestAnimationFrame(measure);
    const t = setTimeout(measure, 80);
    measure();
    const ro = new ResizeObserver(() => {
      measure();
    });
    ro.observe(wrap);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(t);
      ro.disconnect();
    };
  }, [slotsKey, shared, sharedCanvasNode, urlsKey, inView]);

  if (!hasEmoji) {
    return <>{segments.map((s: EmojiSegment, i: number) => s.type === 'emoji'
      ? <span key={s.type + ':' + (s.docId || s.value) + ':' + i}>{s.value}</span>
      : <StaticEmojiText key={s.type + ':' + (s.docId || s.value) + ':' + i} value={s.value || ''} size={size} fontScaled={fontScaled} />)}</>;
  }

  const box = fontScaled ? messageFontPx(size) : size + 'px';

  const slotStyle = `display:inline-block;width:${box};height:${box};vertical-align:-0.06em;position:relative`;
  let emojiIdx = -1;
  const align = vAlign === 'middle' ? 'middle' : 'top';

  return (
    <div ref={wrapRef} class="tgui-emoji-canvas-wrap" style={singleLine ? `position:relative;display:inline-block;max-width:none;white-space:nowrap;vertical-align:${align}` : `position:relative;display:inline-block;max-width:100%;vertical-align:${align}`}>
      {segments.map((s: EmojiSegment, i: number) => {
        if (s.type === 'text') return <StaticEmojiText key={s.type + ':' + s.value + ':' + i} value={s.value || ''} size={size} fontScaled={fontScaled} />;
        emojiIdx++;
        const idx = emojiIdx;
        const docId = s.docId!;
        const url = urlFor(docId);
        const kind = kinds[docId];
        const pos = positions[idx];
        const renderId = renderIdFor(docId, effSize);
        const failed = !!failedDocs[docId];
        const onError = () => {
          const hadPainted = everPaintedDocs.has(docId);

          log.info('[gram-app] emoji-slot-error doc=' + docId + ' keptFrame=' + hadPainted);
          if (!hadPainted) setFailedDocs((prev) => (prev[docId] ? prev : { ...prev, [docId]: true }));
          requestEmojiDownload(docId, s.value, 2, undefined, !!s.custom);
        };
        const tgsActive = kind === 'tgs' && url && !failed && tgsPaintable(docId);
        const slotSource = resolveMediaSource(url, resolveEmojiSource(docId, documentSources));
        const slotFormat = resolveEmojiFormat(docId, url, kind);
        return (
          <span key={s.type + ':' + (s.docId || s.value) + ':' + i} class="tgui-emoji-slot" data-doc={docId} style={slotStyle}>

            <span class="tgui-emoji-slot-media">{kind === 'video' && url && !failed ? (
                (inView || everShown) ? (
                  <VideoSlot url={url} size={effSize} playing={playing} onError={onError} />
                ) : (
                  <span style="display:block;width:100%;height:100%" />
                )
              ) : kind === 'img' && url && !failed ? (
                <img
                  src={url}
                  width={effSize}
                  height={effSize}
                  style="display:block;width:100%;height:100%;object-fit:contain"
                  loading="eager"
                  decoding="async"
                  onError={onError}
                />
              ) : tgsActive ? (
                shared ? (
                  (inView || everShown) && pos ? (
                    <span style="position:relative;display:block;width:100%;height:100%">
                      <AnimatedSticker
                        key={'stk-' + renderId + ':' + idx}
                        tgsUrl={url}
                        renderId={renderId}
                        size={effSize}
                        sharedCanvas={sharedCanvasNode}
                        coords={{ x: pos.x, y: pos.y }}
                        isLowPriority
                        noPlay={!playing}
                        onLoad={() => onSlotLoaded(docId)}
                        onError={onError}
                      />
                    </span>
                  ) : (inView || everShown) ? (
                    <span style="position:relative;display:block;width:100%;height:100%">
                      <AnimatedSticker
                        key={'stk-fallback-' + renderId + ':' + idx}
                        tgsUrl={url}
                        renderId={renderId}
                        size={effSize}
                        isLowPriority
                        noPlay={!playing}
                        onLoad={() => onSlotLoaded(docId)}
                        onError={onError}
                      />
                    </span>
                  ) : (
                    <span style="display:block;width:100%;height:100%" />
                  )
                ) : (inView || everShown) ? (
                  <span style="position:relative;display:block;width:100%;height:100%">
                    <AnimatedSticker
                      key={'stk-' + renderId + ':' + idx}
                      tgsUrl={url}
                      renderId={renderId}
                      size={effSize}
                      isLowPriority
                      noPlay={!playing}
                      onLoad={() => onSlotLoaded(docId)}
                      onError={onError}
                    />
                  </span>
                ) : (
                  <span style="display:block;width:100%;height:100%" />
                )
              ) : (
                <span style="display:block;width:100%;height:100%;overflow:hidden" />
              )}</span>
            {}
            <MediaSourceBadge source={slotSource} variant="dot" format={slotFormat.format || undefined} formatDetail={slotFormat.detail || undefined} loading={slotFormat.format ? (url ? false : true) : undefined} />
          </span>
        );
      })}
      {shared && <canvas ref={handleSharedCanvasRef} class="tgui-emoji-shared-canvas" style="position:absolute;left:0;top:0;pointer-events:none" />}
    </div>
  );
}
