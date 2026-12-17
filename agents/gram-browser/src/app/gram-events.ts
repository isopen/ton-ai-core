import { getLogger, isEnabled, isNoDialogsCache } from '@ton-ai/gram-debug';
import { t, S } from '@ton-ai/gram-lang';
import { requestOnce } from '@ton-ai/atom';
import { parseEventHeader, parseEncryptionEvent } from '@ton-ai/gram-db';
import { decodeKvPayload } from '@ton-ai/tl-language';
import { dbGet, dbSet, dbDel, dbKeys, dbClearCacheKeepSession, dbDeleteAvatarByOpfsName, dbListAvatars } from '@/utils/db';
import { GramMediaRouter } from '@ton-ai/gram-media';
import type { MediaMessageLike } from '@ton-ai/gram-media';
import type { GramState } from './gram-state';
import { ANIM_SET_CACHE_KEY, EMOJI_PACK_MAP_KEY } from './gram-constants';
import { AUTH_PRESERVE_KEYS } from './gram-auth';
import { API_CREDS_PRESERVE_KEYS } from '@/utils/api-creds';
import { fetchCachedCountries, fetchLangOptions } from './gram-lang';
import type { Message } from '@ton-ai/gram-ui';
import { requestDocument, getEmojiAlt, normalizeReactionHoverEffect } from '@ton-ai/gram-ui';
import { applyUpdateMessagePoll, persistDialogsCache, resetDialogsState } from './gram-utils';
import { collectViewportEmoticons, extractEmoticons } from './gram-history';
import { recoverUpdateGap } from './gram-updates';
import { ensureStoryStreaming, storyStreamUrl } from './gram-story-stream';
import { handleReactionClick, clearPendingReactions } from './gram-reactions';

const fallbackLog = getLogger('gram-ui:fallback');

const log = getLogger('gram-browser');
const cbLog = getLogger('gram-browser:updates');
const giftStickerLog = getLogger('gram-ui:gift');

let mediaRouter: GramMediaRouter | null = null;

let emojiStickersEagerFetched = false;

const normalizeEmoticon = (s: string): string => (s || '').replace(/[\uFE00-\uFE0F\u200D]/g, '');

type EmojiAnimSet = { packs?: any[]; documents?: any[] };
let emojiAnimSet: EmojiAnimSet | null = null;
let emojiAnimSetPromise: Promise<EmojiAnimSet | null> | null = null;
let emojiAnimSetHydration: Promise<void> | null = null;
const pendingAnimDownloads = new Map<string, Promise<string>>();
const ANIM_DOWNLOAD_TIMEOUT_MS = 8000;

function isValidAnimSet(value: any): value is EmojiAnimSet {
  return !!value
    && Array.isArray(value.packs) && value.packs.length > 0
    && Array.isArray(value.documents) && value.documents.length > 0;
}

function hydrateAnimSet(): Promise<void> {
  if (!emojiAnimSetHydration) {
    emojiAnimSetHydration = (async () => {
      try {
        const cached = await dbGet<EmojiAnimSet>(ANIM_SET_CACHE_KEY);
        if (isValidAnimSet(cached) && !emojiAnimSet) {
          emojiAnimSet = cached;
          cbLog.info('[warmup] emoji anim set restored from cache');
        }
      } catch {}
    })();
  }
  return emojiAnimSetHydration;
}

async function ensureEmojiAnimSet(): Promise<EmojiAnimSet | null> {
  if (emojiAnimSet) return emojiAnimSet;
  await hydrateAnimSet();
  if (emojiAnimSet) return emojiAnimSet;
  if (!mediaRouter) return null;
  if (!emojiAnimSetPromise) {
    emojiAnimSetPromise = Promise.race([
      mediaRouter
        .fetchStickerSet('inputStickerSetAnimatedEmojiAnimations', { _: 'inputStickerSetAnimatedEmojiAnimations' })
        .then((res) => {
          if (res && Array.isArray(res.documents) && res.documents.length > 0) {
            emojiAnimSet = res as EmojiAnimSet;
            void dbSet(ANIM_SET_CACHE_KEY, emojiAnimSet).catch(() => {});
            return emojiAnimSet;
          }
          return null;
        })
        .catch((err: any) => {
          log.error('[gram-app] emoji anim set fetch error:', err?.message || err);
          return null;
        }),
      new Promise<null>((resolve) => setTimeout(() => {
        log.warn('[gram-app] emoji anim set fetch TIMEOUT (rpc hung?)');
        resolve(null);
      }, 15000)),
    ]).finally(() => { emojiAnimSetPromise = null; });
  }
  return emojiAnimSetPromise;
}

function findAnimPack(emoticon: string): any[] | null {
  const set = emojiAnimSet;
  if (!set || !Array.isArray(set.packs)) return null;
  const key = normalizeEmoticon(emoticon);
  const pack = set.packs.find((p: any) => p?.emoticon && normalizeEmoticon(p.emoticon) === key);
  return pack && Array.isArray(pack.documents) && pack.documents.length > 0 ? pack.documents : null;
}

export function pickAnimIndex(
  ids: any[],
  hasCachedUrl: (docId: string) => boolean,
  random: () => number = Math.random,
): number {
  if (!Array.isArray(ids) || ids.length === 0) return 0;
  const cached: number[] = [];
  for (let i = 0; i < ids.length; i++) {
    if (hasCachedUrl(String(ids[i]))) cached.push(i);
  }
  const pool = cached.length > 0 ? cached : ids.map((_, i) => i);
  const pick = Math.min(pool.length - 1, Math.max(0, Math.floor(random() * pool.length)));
  return pool[pick] + 1;
}

function emitPlayEmojiFx(messageId: string, url: string, key: string, x?: number, y?: number, exact = false, reactionKey?: string): void {
  log.info('[gram-app] emit tg-interaction-server-fx: msg=' + messageId + ' key=' + key + ' exact=' + exact + ' reaction=' + (reactionKey || '-') + ' url=' + url.slice(0, 60));
  try {
    const w = window as any;
    if (!w.__fxDiagHistory) w.__fxDiagHistory = [];
    w.__fxDiagHistory.push({ t: Date.now(), kind: 'server', messageId, key, url: url.slice(0, 80) });
    if (w.__fxDiagHistory.length > 60) w.__fxDiagHistory.shift();
    w.fxDiagDump = () => w.__fxDiagHistory || [];
  } catch {}
  window.dispatchEvent(new CustomEvent('tg-interaction-server-fx', {
    detail: {
      messageId, url, key, x, y, exact,
      ...(reactionKey ? { reactionKey } : {}),
    },
  }));
}

function emitFxFallback(messageId: string, x?: number, y?: number): void {
  window.dispatchEvent(new CustomEvent('tg-interaction-local', { detail: { messageId, x, y } }));
}

function downloadAnimDoc(docId: string, doc: any, priority = 1): Promise<string> {
  const fast = priority > 1;
  const key = fast ? docId + '|high' : docId;
  let p = pendingAnimDownloads.get(key);
  if (p) return p;
  const low = fast ? pendingAnimDownloads.get(docId) : undefined;
  p = requestOnce<{ docId?: string; url?: string }>('tg-download-document', 'tg-emoji-url', {
    match: (d) => String(d?.docId) === docId && !!d?.url,
    timeoutMs: ANIM_DOWNLOAD_TIMEOUT_MS,
    payload: {
      document: doc,
      messageId: 'emojipack-' + docId,
      priority,
      ctx: priority <= 1 ? 'fx-prefetch' : undefined,
    },
  }).then((d) => d.url!).finally(() => { pendingAnimDownloads.delete(key); });
  pendingAnimDownloads.set(key, p);
  return low ? Promise.race([p, low]) : p;
}

const FX_PREFETCH_DEBOUNCE_MS = 200;
const FX_PREFETCH_MAX_EMOTICONS = 8;
const FX_PREFETCH_MAX_DOCS_TOTAL = 160;
const FX_PREFETCH_PACK_TTL_MS = 5 * 60 * 1000;
const fxPrefetchedPacks = new Map<string, number>();
let fxPrefetchTimer: ReturnType<typeof setTimeout> | null = null;
let fxPrefetchPendingIds: number[] | null = null;

async function runFxPrefetch(s: GramState, ids: number[]): Promise<void> {
  try {
    const peer = s.selectedPeerRef.current;
    if (!peer || peer.id === '_debug_' || peer.id === '_settings_') return;
    const set = await ensureEmojiAnimSet();
    if (!set) return;
    const cache = s.messagesCache.current.get(`${peer.type}_${peer.id}`);
    if (!Array.isArray(cache) || cache.length === 0) return;
    const emoticons = collectViewportEmoticons(cache, ids, FX_PREFETCH_MAX_EMOTICONS);
    if (emoticons.length === 0) return;
    const now = Date.now();
    for (const [k, ts] of fxPrefetchedPacks) {
      if (now - ts > FX_PREFETCH_PACK_TTL_MS) fxPrefetchedPacks.delete(k);
    }
    const docsById = new Map<string, any>();
    for (const d of (emojiAnimSet?.documents || [])) {
      if (d?.id != null) docsById.set(String(d.id), d);
    }
    let queued = 0;
    for (const emo of emoticons) {
      if (queued >= FX_PREFETCH_MAX_DOCS_TOTAL) break;
      if ((fxPrefetchedPacks.get(emo) || 0) > now - FX_PREFETCH_PACK_TTL_MS) continue;
      const docIds = findAnimPack(emo);
      if (!docIds || docIds.length === 0) continue;
      for (const docId of docIds) {
        if (queued >= FX_PREFETCH_MAX_DOCS_TOTAL) break;
        const id = String(docId);
        if (mediaRouter?.getCachedEmojiUrl('emojipack-' + id)) continue;
        const doc = docsById.get(id);
        if (!doc) continue;
        queued++;
        downloadAnimDoc(id, doc).catch(() => {});
      }
      if (queued < FX_PREFETCH_MAX_DOCS_TOTAL) fxPrefetchedPacks.set(emo, now);
    }
  } catch {}
}

async function playAnimSegment(s: GramState, emoticon: string, index: number, messageId: string, seqKey: string, x?: number, y?: number, opts: { silentFallback?: boolean; exact?: boolean; reactionKey?: string } = {}): Promise<boolean> {
  const t0 = Date.now();
  const ids = findAnimPack(emoticon);
  if (!ids || index < 1 || index > ids.length) {
    log.warn('[gram-app] emoji anim segment unresolved: emoticon=' + JSON.stringify(emoticon) + ' index=' + index + ' setLoaded=' + !!emojiAnimSet);
    if (!opts.silentFallback) emitFxFallback(messageId, x, y);
    return false;
  }
  const docId = String(ids[index - 1]);
  try {
    const w = window as any;
    if (!w.__fxDiagHistory) w.__fxDiagHistory = [];
    w.__fxDiagHistory.push({ t: Date.now(), kind: 'segment', emoticon, index, docId, total: ids.length });
    if (w.__fxDiagHistory.length > 60) w.__fxDiagHistory.shift();
    w.fxDiagDump = () => w.__fxDiagHistory || [];
  } catch {}
  const doc = Array.isArray(emojiAnimSet?.documents)
    ? emojiAnimSet!.documents!.find((d: any) => d && String(d.id) === docId)
    : undefined;
  if (!doc) {
    log.warn('[gram-app] emoji anim doc not found in set documents: ' + docId);
    if (!opts.silentFallback) emitFxFallback(messageId, x, y);
    return false;
  }
  const cached = mediaRouter?.getCachedEmojiUrl('emojipack-' + docId);
  if (cached) {
    log.info('[fx] segment cached emoticon=' + JSON.stringify(emoticon) + ' doc=' + docId + ' warmup=' + (Date.now() - t0) + 'ms');
    emitPlayEmojiFx(messageId, cached, seqKey, x, y, opts.exact === true, opts.reactionKey);
    return true;
  }
  try {
    const url = await downloadAnimDoc(docId, doc, 32);
    log.info('[fx] segment ready emoticon=' + JSON.stringify(emoticon) + ' doc=' + docId + ' wait=' + (Date.now() - t0) + 'ms');
    emitPlayEmojiFx(messageId, url, seqKey, x, y, opts.exact === true, opts.reactionKey);
    return true;
  } catch (err: any) {
    log.warn('[gram-app] emoji anim download failed:', docId, err?.message || err);
    if (!opts.silentFallback) emitFxFallback(messageId, x, y);
    return false;
  }
}

export function currentPeerKey(s: GramState): string {
  const peer = s.selectedPeerRef.current;
  return peer ? `${peer.type}_${peer.id}` : '';
}

export function resolveTapEmoticon(
  glyph: string | undefined,
  docId: string | undefined,
  getAlt: (id: string) => string | undefined,
  findPack: (emoticon: string) => unknown,
  emots: string[],
  slotIndex?: number,
): string {
  if (glyph) {
    try {
      if (findPack(glyph)) return glyph;
    } catch {}
  }
  if (docId) {
    try {
      const alt = getAlt(docId);
      if (alt && findPack(alt)) return alt;
    } catch {}
  }
  if (emots.length === 0) return '';
  return slotIndex != null && slotIndex >= 0 && slotIndex < emots.length ? emots[slotIndex] : emots[0];
}

async function processLocalEmojiClick(s: GramState, messageId: string, x?: number, y?: number, slotIndex?: number, docId?: string, glyph?: string): Promise<void> {
  const set = await ensureEmojiAnimSet();
  const cache = s.messagesCache.current.get(currentPeerKey(s));
  let msg = cache?.find((m: Message) => String(m.id) === messageId);
  let text = msg?.message || '';
  if ((!msg || !text) && mediaRouter && /^\d+$/.test(messageId)) {
    try {
      const fresh = await mediaRouter.refreshMessage(Number(messageId));
      if (fresh) { msg = fresh as unknown as Message; text = fresh.message || ''; }
    } catch { }
  }

  const emots = extractEmoticons(text);
  const emoticon = resolveTapEmoticon(
    glyph,
    docId ? String(docId) : undefined,
    (id) => getEmojiAlt(id),
    (value) => findAnimPack(value),
    emots,
    slotIndex,
  );
  const ids = emoticon ? findAnimPack(emoticon) : null;
  try {
    const w = window as any;
    if (!w.__fxDiagHistory) w.__fxDiagHistory = [];
    w.__fxDiagHistory.push({ t: Date.now(), kind: 'tap', messageId, glyph, docId, slotIndex, emots, resolved: emoticon, pack: ids ? ids.length : 0 });
    if (w.__fxDiagHistory.length > 60) w.__fxDiagHistory.shift();
    w.fxDiagDump = () => w.__fxDiagHistory || [];
  } catch {}
  if (!ids) {
    log.warn('[gram-app] local emoji click unresolved: msg=' + messageId + ' emoticons=' + JSON.stringify(emots) + ' slot=' + slotIndex + ' setLoaded=' + !!set);
    emitFxFallback(messageId, x, y);
    return;
  }
  const index = pickAnimIndex(ids, (id) => !!mediaRouter?.getCachedEmojiUrl('emojipack-' + id));
  log.info('[gram-app] local emoji click: msg=' + messageId + ' emoticon=' + JSON.stringify(emoticon) + ' (' + (slotIndex != null ? slotIndex : 0) + '/' + emots.length + ')' + (glyph ? ' glyph=' + JSON.stringify(glyph) : '') + ' animIndex=' + index + '/' + ids.length);
  const fx = playAnimSegment(s, emoticon, index, messageId, 'l' + Date.now(), x, y);
  const interaction = { v: 1, a: [{ t: 0, i: index }] };
  s.tgService.current?.sendTyping(s.selectedPeerRef.current!, {
    _: 'sendMessageEmojiInteraction',
    emoticon,
    msg_id: Number(messageId),
    interaction: { _: 'dataJSON', data: JSON.stringify(interaction) },
  } as any).catch((err: any) => log.warn('[gram-app] sendEmojiInteraction failed:', err?.message || err));
  await fx;
}

export async function playReactionFx(s: GramState, detail: any): Promise<void> {
  const messageId = detail?.messageId != null ? String(detail.messageId) : '';
  const rawX = Number(detail?.x);
  const rawY = Number(detail?.y);
  const hasPoint = Number.isFinite(rawX) && Number.isFinite(rawY);
  let emoji = typeof detail?.emoji === 'string' ? detail.emoji : '';
  let documentId = detail?.documentId ? String(detail.documentId) : '';
  const url = typeof detail?.url === 'string' ? detail.url : '';
  let key = typeof detail?.key === 'string' ? detail.key : '';
  if (emoji.startsWith('custom:')) {
    documentId = emoji.slice('custom:'.length);
    emoji = '';
  }
  if (documentId && !emoji) {
    try { emoji = getEmojiAlt(documentId) || ''; } catch {}
  }
  if (!key) key = documentId ? 'custom:' + documentId : emoji;
  const fallback = () => {
    try {
      window.dispatchEvent(new CustomEvent('tg-reaction-fallback', {
        detail: {
          messageId,
          key: key || undefined,
          emoji: emoji || undefined,
          documentId: documentId || undefined,
          url: url || undefined,
          x: hasPoint ? rawX : undefined,
          y: hasPoint ? rawY : undefined,
        },
      }));
    } catch {}
  };
  if (!emoji) {
    fallback();
    return;
  }
  await ensureEmojiAnimSet();
  const ids = findAnimPack(emoji);
  if (ids && ids.length > 0) {
    const index = pickAnimIndex(ids, (id) => !!mediaRouter?.getCachedEmojiUrl('emojipack-' + id));
    log.info('[gram-app] reaction emoji fx: msg=' + messageId + ' emoticon=' + JSON.stringify(emoji) + ' key=' + (key || '-') + ' animIndex=' + index + '/' + ids.length);
    const ok = await playAnimSegment(s, emoji, index, messageId, 'reaction-' + Date.now(), undefined, undefined, { silentFallback: true, reactionKey: key || emoji });
    if (ok) return;
  }
  fallback();
}

const recentInteractions = new Map<string, number>();

function isDuplicateInteraction(emoticon: string, messageId: string, index: number): boolean {
  const key = emoticon + '|' + messageId + '|' + index;
  const now = Date.now();
  if (recentInteractions.size > 200) {
    for (const [k, ts] of recentInteractions) {
      if (now - ts > 10000) recentInteractions.delete(k);
    }
  }
  const prev = recentInteractions.get(key);
  if (prev != null && now - prev < 2500) return true;
  recentInteractions.set(key, now);
  return false;
}

export interface RemoteEmojiTap {
  t: number;
  i: number;
}

export function parseRemoteEmojiTaps(data?: string): RemoteEmojiTap[] {
  if (typeof data !== 'string' || data.length === 0) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(data);
  } catch {
    return [];
  }
  const rawTaps = (parsed as { a?: unknown } | null)?.a;
  if (!Array.isArray(rawTaps)) return [];
  const taps: RemoteEmojiTap[] = [];
  for (const raw of rawTaps) {
    if (!raw || typeof raw !== 'object') continue;
    const i = Number((raw as { i?: unknown }).i);
    if (!Number.isInteger(i) || i < 1) continue;
    const t = Number((raw as { t?: unknown }).t);
    taps.push({ t: Number.isFinite(t) && t >= 0 ? t : 0, i });
  }
  return taps;
}

export async function onRemoteEmojiInteraction(s: GramState, detail: { kind?: string; emoticon?: string; messageId?: string; interaction?: string; fromUserId?: string }): Promise<void> {
  if (detail.kind !== 'interaction') return;

  const selfId = s.tgui.current?.state?.selfUserId;
  if (selfId && detail.fromUserId && String(detail.fromUserId) === String(selfId)) {
    return;
  }
  const emoticon = detail.emoticon;
  const messageId = detail.messageId;
  if (!emoticon || !messageId) return;
  const taps = parseRemoteEmojiTaps(detail.interaction);
  if (taps.length === 0) return;
  await ensureEmojiAnimSet();
  let delayMs = 0;
  for (let k = 0; k < taps.length; k++) {
    const { t, i: index } = taps[k];
    delayMs += t * 1000;
    if (isDuplicateInteraction(emoticon, messageId, index)) {
      continue;
    }
    const run = () => void playAnimSegment(s, emoticon, index, messageId, 'r' + Date.now() + '_' + k);
    if (delayMs <= 30) run();
    else setTimeout(run, delayMs);
  }
}

export async function injectCachedDocumentSources(s: GramState, msgs: Message[]): Promise<void> {
  return mediaRouter ? mediaRouter.injectCachedDocumentSources(msgs).catch(() => {}) : Promise.resolve();
}

export async function prefetchPhotoCaches(s: GramState, msgs: Message[]): Promise<void> {
  return mediaRouter?.prefetchPhotoCaches(msgs) ?? Promise.resolve();
}

export function injectCachedPhotoUrls(msgs: Message[]): { messages: Message[]; cachedIds: number[] } {
  const result = mediaRouter?.injectCachedPhotoUrls(msgs) ?? { messages: msgs as MediaMessageLike[], cachedIds: [] };
  return { messages: result.messages as Message[], cachedIds: result.cachedIds };
}

const WARMUP_CUSTOM_EMOJI_MAX = 600;
const WARMUP_RECENT_PER_PEER = 50;

function collectWarmupCustomIds(value: unknown, out: Set<string>): void {
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (const v of value) {
      if (out.size >= WARMUP_CUSTOM_EMOJI_MAX) return;
      collectWarmupCustomIds(v, out);
    }
    return;
  }
  const node = value as Record<string, unknown>;
  if (node._ === 'textCustomEmoji' && node.document_id != null) {
    out.add(String(node.document_id));
    return;
  }
  for (const v of Object.values(node)) {
    if (out.size >= WARMUP_CUSTOM_EMOJI_MAX) return;
    if (v && typeof v === 'object') collectWarmupCustomIds(v, out);
  }
}

export function warmupEmojiPipeline(s: GramState): void {
  try {
    window.dispatchEvent(new CustomEvent('tg-fetch-emoji-stickers'));
  } catch (e: any) {
    cbLog.warn('[warmup] stickers dispatch failed: ' + (e?.message || e));
  }
  try {
    void hydrateAnimSet();
    void ensureEmojiAnimSet();
  } catch (e: any) {
    cbLog.warn('[warmup] anim set prefetch failed: ' + (e?.message || e));
  }
  try {
    const ids = new Set<string>();
    for (const msgs of s.messagesCache.current.values()) {
      if (!Array.isArray(msgs)) continue;
      const recent = msgs.slice(-WARMUP_RECENT_PER_PEER);
      for (const m of recent) {
        for (const e of (m.entities || [])) {
          if (e?._ === 'messageEntityCustomEmoji' && e.document_id != null) {
            ids.add(String(e.document_id));
            if (ids.size >= WARMUP_CUSTOM_EMOJI_MAX) break;
          }
        }
        if (ids.size >= WARMUP_CUSTOM_EMOJI_MAX) break;
        if (m.richMessage) collectWarmupCustomIds(m.richMessage, ids);
        if (ids.size >= WARMUP_CUSTOM_EMOJI_MAX) break;
        if (m.replyMarkup) collectWarmupCustomIds(m.replyMarkup, ids);
        if (ids.size >= WARMUP_CUSTOM_EMOJI_MAX) break;
        for (const r of (m.reactions || [])) {
          if (r?.documentId) ids.add(String(r.documentId));
          if (ids.size >= WARMUP_CUSTOM_EMOJI_MAX) break;
        }
        if (ids.size >= WARMUP_CUSTOM_EMOJI_MAX) break;
      }
      if (ids.size >= WARMUP_CUSTOM_EMOJI_MAX) break;
    }
    if (ids.size > 0) {
      cbLog.info('[warmup] custom emoji ids=' + ids.size);
      window.dispatchEvent(new CustomEvent('tg-fetch-custom-emoji', { detail: { ids: [...ids] } }));
    }
  } catch (e: any) {
    cbLog.warn('[warmup] custom emoji collect failed: ' + (e?.message || e));
  }
}

export const WAKE_RELOAD_AFTER_MS = 60_000;

export function handleWakeVisible(s: GramState, hiddenMs: number): void {
  if (hiddenMs < WAKE_RELOAD_AFTER_MS) return;
  cbLog.info('[wake] long absence, revalidating connection and history');
  try {
    const p = s.tgService.current?.connect(2);
    if (p) void p.then(() => recoverUpdateGap(s)).catch(() => {});
  } catch {}
  try {
    if (s.selectedPeerRef.current) s.reloadHistoryRef.current?.();
  } catch {}
  void recoverUpdateGap(s);
}

export function setupEventListeners(s: GramState): void {
  const onSetLang = (e: Event) => {
    const detail = (e as CustomEvent).detail;
    if (detail?.langCode) {
      dbSet('langCode', detail.langCode);
      s.loadStringsRef.current(detail.langCode);
    }
  };
  const onSetStep = (e: Event) => {
    const detail = (e as CustomEvent).detail;
    if (detail?.step) {
      s.tgui.current?.setAuthStep(detail.step);
      if (detail.step === 'main' && !emojiStickersEagerFetched) {
        emojiStickersEagerFetched = true;
        setTimeout(() => {
          window.dispatchEvent(new CustomEvent('tg-fetch-emoji-stickers'));
        }, 4000);
      }
    }
  };
  window.addEventListener('tg-auth-set-lang', onSetLang);
  window.addEventListener('tg-auth-set-step', onSetStep);
  let countriesRefreshAt = 0;
  let countriesInFlight = false;
  const onRefreshCountries = async () => {
    if (countriesInFlight) return;
    if (Date.now() - countriesRefreshAt < 5000) return;
    countriesRefreshAt = Date.now();
    countriesInFlight = true;
    try {
      const countries = await fetchCachedCountries({ tgui: s.tgui, tgService: s.tgService });
      if (countries.length > 0) {
        s.tgui.current?.dispatch({ type: 'SET_COUNTRIES', countries });
        if (!s.tgui.current?.state.countryIso2) {
          const browserLang = (typeof navigator !== 'undefined' ? navigator.language : 'en').split('-')[0].toLowerCase();
          const preferred = countries.find(c => c.iso2 === browserLang.toUpperCase())
            || countries.find(c => c.phoneCode === '1')
            || countries[0];
          if (preferred) s.tgui.current?.dispatch({ type: 'SET_COUNTRY_ISO2', countryIso2: preferred.iso2 });
        }
      }
    } catch {} finally {
      countriesInFlight = false;
    }
  };
  window.addEventListener('tg-refresh-countries', onRefreshCountries);
  let langsRefreshAt = 0;
  let langsInFlight = false;
  const onRefreshLangs = async () => {
    if (langsInFlight) return;
    if (Date.now() - langsRefreshAt < 5000) return;
    langsRefreshAt = Date.now();
    langsInFlight = true;
    try {
      const opts = await fetchLangOptions({ tgui: s.tgui, tgService: s.tgService });
      if (opts.length > 0) {
        s.tgui.current?.setLangOptions(opts);
      }
    } catch {} finally {
      langsInFlight = false;
    }
  };
  window.addEventListener('tg-refresh-langs', onRefreshLangs);
  const onAuthInvalidated = () => {
    clearPendingReactions();
    const wasDialogs = s.tgui.current?.state?.page === 'dialogs';
    const curStep = s.tgui.current?.state?.authStep;
    resetDialogsState(s);
    s.tgui.current?.setConnectionStatus('disconnected');
    s.tgui.current?.setPage('auth');
    if (curStep !== 'qr_login' && wasDialogs) {
      s.tgui.current?.setAuthStep('phone');
    }
    if (wasDialogs && curStep !== 'qr_login') {
      s.tgui.current?.setError(t(S.AUTH_SESSION_TERMINATED));
    } else if (!s.tgui.current?.state?.error) {
      s.tgui.current?.setError('');
    }
  };
  window.addEventListener('tg-auth-invalidated', onAuthInvalidated);
  const onClearCache = () => {
    const preserveKeys = [
      'authenticated',
      'authInvalidated',
      'theme',
      'langCode',
      'imageQuality',
      'animationsEnabled',
      'contentFeatures',
      'reactionHoverEffect',
      'mapProvider',
      'messageFontSize',
      'messageFontFractional',
      'messageBubbleRadius',
      'avatarRadius',
      ...AUTH_PRESERVE_KEYS,
      ...API_CREDS_PRESERVE_KEYS,
    ];
    cbLog.info('[clear-cache] preserve=' + preserveKeys.length + ' keys=' + preserveKeys.join(','));
    dbClearCacheKeepSession(preserveKeys).then(() => {
      window.location.reload();
    }).catch(() => {
      window.location.reload();
    });
  };
  window.addEventListener('tg-clear-cache', onClearCache);
  const hexToBuf = (hex: string): Buffer => {
    const out = new Uint8Array(Math.floor(hex.length / 2));
    for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    return Buffer.from(out);
  };
  const onSendPollVote = async (ev: Event) => {
    const d: any = (ev as CustomEvent).detail || {};
    const p = s.selectedPeerRef.current;
    if (!p || !d.messageId || !Array.isArray(d.options) || d.options.length === 0) return;
    try {
      const inputPeer = p.type === 'user'
        ? { _: 'inputPeerUser', user_id: BigInt(p.id), access_hash: BigInt(p.accessHash || '0') }
        : p.type === 'channel'
          ? { _: 'inputPeerChannel', channel_id: BigInt(p.id), access_hash: BigInt(p.accessHash || '0') }
          : { _: 'inputPeerChat', chat_id: BigInt(p.id) };
      const res: any = await s.tgService.current?.callRpc('messages.sendVote', {
        peer: inputPeer,
        msg_id: Number(d.messageId),
        options: (d.options as string[]).map(hexToBuf),
      });
      if (Array.isArray(res?.updates)) {
        for (const u of res.updates) applyUpdateMessagePoll(s, u);
      }
    } catch (e: any) {
      log.error('[poll] sendVote error:', e?.message);
    }
  };
  window.addEventListener('tg-send-poll-vote', onSendPollVote);
  const onEmojiReaction = (ev: Event) => {
    const d: any = (ev as CustomEvent).detail || {};
    try {
      handleReactionClick(s, d);
    } catch (e: any) {
      log.warn('[reactions] click failed: ' + (e?.message || String(e)));
    }
  };
  window.addEventListener('tg-emoji-reaction', onEmojiReaction);
  const onReactionFx = (ev: Event) => {
    const d: any = (ev as CustomEvent).detail || {};
    try {
      void playReactionFx(s, d);
    } catch (e: any) {
      log.warn('[reactions] fx failed: ' + (e?.message || String(e)));
    }
  };
  window.addEventListener('tg-reaction-fx', onReactionFx);
  const onReactionsClear = () => clearPendingReactions();
  window.addEventListener('tg-reactions-clear', onReactionsClear);
  const onInspectCache = async () => {
    let entries: Array<{ key: string; value: string }> = [];
    try {
      const keys = await dbKeys('');
      for (const key of keys) {
        try {
          const val = await dbGet(key);
          if (val !== undefined) entries.push({ key, value: JSON.stringify(val, null, 2) });
        } catch {}
      }
    } catch (e) {
      log.error('[gram-app] inspect cache: db section error:', e);
    }
    const opfsRoot: Array<{ name: string; size: number }> = [];
    try {
      const dir0 = await navigator.storage.getDirectory();
      for await (const [name] of (dir0 as any).entries()) {
        try {
          const h = await dir0.getFileHandle(name);
          const f = await h.getFile();
          opfsRoot.push({ name, size: f.size });
        } catch {}
      }
    } catch (e) {
      log.error('[gram-app] inspect cache: opfs root section error:', e);
    }
    let opfs7a: Array<{ name: string; size: number }> = [];
    try {
      const dir = await navigator.storage.getDirectory();
      const d7a = await dir.getDirectoryHandle('_7a');
      for await (const [name] of (d7a as any).entries()) {
        try {
          const h = await d7a.getFileHandle(name);
          const f = await h.getFile();
          opfs7a.push({ name, size: f.size });
        } catch {}
      }
    } catch {}
    let binlogInfo: { size: number; exists: boolean; events?: any[] } = { size: 0, exists: false };
    try {
      const dir = await navigator.storage.getDirectory();
      const bh = await dir.getFileHandle('binlog');
      const bf = await bh.getFile();
      const raw = new Uint8Array(await bf.arrayBuffer());
      const events: any[] = [];
      let off = 0;
      const EVENT_HEADER_SIZE = 28;
      const EVENT_TAIL_SIZE = 4;
      const EVENT_MIN_SIZE = EVENT_HEADER_SIZE + EVENT_TAIL_SIZE;
      while (off + EVENT_MIN_SIZE <= raw.length) {
        const hdr = parseEventHeader(raw, off);
        if (!hdr) break;
        const payload = raw.subarray(off + EVENT_HEADER_SIZE, off + hdr.size - EVENT_TAIL_SIZE);
        let key: string | undefined;
        let value: string | undefined;
        if (hdr.type > 0) {
          const kv = decodeKvPayload(hdr.type, payload);
          if (kv) { key = kv.key; if (kv.value !== undefined) value = kv.value; }
        } else if (hdr.type === -3) {
          const enc = parseEncryptionEvent(payload);
          if (enc) key = 'keyHash=' + Array.from(enc.keyHash.slice(0, 8)).map(b => b.toString(16).padStart(2, '0')).join('');
        }
        events.push({
          off, size: hdr.size, type: hdr.type, id: hdr.id.toString(), flags: hdr.flags,
          typeName: ({ 1: 'SET', 2: 'DEL', [-1]: 'HEADER', [-2]: 'EMPTY', [-3]: 'AES_CTR', [-4]: 'NO_ENCR' } as any)[hdr.type] ?? 'UNKNOWN',
          key, value,
        });
        off += hdr.size;
      }
      binlogInfo = { size: raw.length, exists: true, events };
    } catch {}
    let avatars: Array<{ opfsName: string; dataUri: string }> = [];
    try {
      avatars = await dbListAvatars() || [];
    } catch (e) {
      log.error('[gram-app] inspect cache: avatars section error:', e);
    }
    window.dispatchEvent(new CustomEvent('tg-inspect-cache-data', {
      detail: { dbKeys: entries, opfsRoot, opfs7a, binlogInfo, avatars },
    }));
  };
  window.addEventListener('tg-inspect-cache', onInspectCache);
  const onReadBinlog = async () => {
    try {
      const dir = await navigator.storage.getDirectory();
      const bh = await dir.getFileHandle('binlog');
      const bf = await bh.getFile();
      const buf = await bf.arrayBuffer();
      const bytes = new Uint8Array(buf);
      let hex = '';
      const max = 4096;
      const len = Math.min(bytes.length, max);
      for (let i = 0; i < len; i++) {
        hex += bytes[i].toString(16).padStart(2, '0');
        if ((i + 1) % 32 === 0) hex += '\n';
        else if ((i + 1) % 4 === 0) hex += ' ';
      }
      if (bytes.length > max) hex += '\n... (' + bytes.length + ' bytes total)';
      window.dispatchEvent(new CustomEvent('tg-cache-binlog-raw', { detail: { hex } }));
    } catch (e) {
      log.error('[gram-app] read binlog error:', e);
    }
  };
  window.addEventListener('tg-cache-read-binlog', onReadBinlog);
  const onDeleteKey = async (e: Event) => {
    const key = (e as CustomEvent).detail?.key;
    if (!key) return;
    try { await dbDel(key); } catch (err) { log.error('[gram-app] delete key error:', err); }
  };
  window.addEventListener('tg-cache-delete-key', onDeleteKey);
  const onDeleteBinlogFiles = async (e: Event) => {
    const target = (e as CustomEvent).detail?.target;
    try {
      const dir = await navigator.storage.getDirectory();
      if (target === 'binlog' || target === 'all') {
        await dir.removeEntry('binlog').catch(() => {});
      }
    } catch {}
  };
  window.addEventListener('tg-cache-delete-binlog', onDeleteBinlogFiles);
  const onDeleteAvatar = async (e: Event) => {
    const { opfsName } = (e as CustomEvent).detail || {};
    if (!opfsName) return;
    try {
      await dbDeleteAvatarByOpfsName(opfsName);
    } catch (err) { log.error('[gram-app] delete avatar error:', err); }
    window.location.reload();
  };
  window.addEventListener('tg-cache-delete-avatar', onDeleteAvatar);
  const onDeleteAllAvatars = async (e: Event) => {
    const { names } = (e as CustomEvent).detail || {};
    if (!names?.length) return;
    try {
      await Promise.all(names.map((n: string) => dbDeleteAvatarByOpfsName(n)));
    } catch (err) { log.error('[gram-app] delete all avatars error:', err); }
    window.location.reload();
  };
  window.addEventListener('tg-cache-delete-all-avatars', onDeleteAllAvatars);
  const onDeleteOpfsFile = async (e: Event) => {
    const { dir, name } = (e as CustomEvent).detail || {};
    if (!name) return;
    try {
      const root = await navigator.storage.getDirectory();
      if (dir === '_7a') {
        const d7a = await root.getDirectoryHandle('_7a');
        await d7a.removeEntry(name).catch(() => {});
      } else {
        await root.removeEntry(name).catch(() => {});
      }
    } catch {}
  };
  window.addEventListener('tg-cache-delete-opfs-file', onDeleteOpfsFile);
  const onThemeChanged = (e: Event) => {
    const theme = (e as CustomEvent).detail?.theme;
    if (theme) {
      dbSet('theme', theme).catch(() => {});
    }
  };
  window.addEventListener('tg-theme-changed', onThemeChanged);
  const onImageQualityChanged = (e: Event) => {
    const quality = (e as CustomEvent).detail?.quality;
    if (quality === 'min' || quality === 'medium' || quality === 'max') {
      dbSet('imageQuality', quality).catch(() => {});
    }
  };
  window.addEventListener('tg-image-quality-changed', onImageQualityChanged);
  const onAnimationsChanged = (e: Event) => {
    const enabled = (e as CustomEvent).detail?.enabled;
    if (typeof enabled === 'boolean') {
      dbSet('animationsEnabled', enabled).catch(() => {});
    }
  };
  window.addEventListener('tg-animations-changed', onAnimationsChanged);
  const onContentFeaturesChanged = (e: Event) => {
    const features = (e as CustomEvent).detail?.features;
    if (features && typeof features === 'object') {
      dbSet('contentFeatures', features).catch(() => {});
    }
  };
  window.addEventListener('tg-content-features-changed', onContentFeaturesChanged);
  const onReactionHoverEffectChanged = (e: Event) => {
    const effect = (e as CustomEvent).detail?.effect;
    if (typeof effect === 'string') {
      dbSet('reactionHoverEffect', normalizeReactionHoverEffect(effect)).catch(() => {});
    }
  };
  window.addEventListener('tg-reaction-hover-effect-changed', onReactionHoverEffectChanged);
  const onMapProviderChanged = (e: Event) => {
    const provider = (e as CustomEvent).detail?.provider;
    if (provider === 'google' || provider === 'yandex' || provider === 'dgis') {
      dbSet('mapProvider', provider).catch(() => {});
    }
  };
  window.addEventListener('tg-map-provider-changed', onMapProviderChanged);
  const onMessageFontSizeChanged = (e: Event) => {
    const size = (e as CustomEvent).detail?.size;
    if (typeof size === 'number' && Number.isFinite(size)) {
      dbSet('messageFontSize', Math.min(30, Math.max(12, size))).catch(() => {});
    }
  };
  window.addEventListener('tg-message-font-size-changed', onMessageFontSizeChanged);
  const onMessageFontFractionalChanged = (e: Event) => {
    const fractional = (e as CustomEvent).detail?.fractional;
    if (typeof fractional === 'boolean') {
      dbSet('messageFontFractional', fractional).catch(() => {});
    }
  };
  window.addEventListener('tg-message-font-fractional-changed', onMessageFontFractionalChanged);
  const onMessageBubbleRadiusChanged = (e: Event) => {
    const radius = (e as CustomEvent).detail?.radius;
    if (typeof radius === 'number' && Number.isFinite(radius)) {
      dbSet('messageBubbleRadius', Math.min(24, Math.max(0, Math.round(radius)))).catch(() => {});
    }
  };
  window.addEventListener('tg-message-bubble-radius-changed', onMessageBubbleRadiusChanged);
  const onAvatarRadiusChanged = (e: Event) => {
    const radius = (e as CustomEvent).detail?.radius;
    if (typeof radius === 'number' && Number.isFinite(radius)) {
      dbSet('avatarRadius', Math.min(28, Math.max(0, Math.round(radius)))).catch(() => {});
    }
  };
  window.addEventListener('tg-avatar-radius-changed', onAvatarRadiusChanged);
  const onEmojiMapSnapshot = (e: Event) => {
    const docs = (e as CustomEvent).detail?.docs;
    if (!docs || typeof docs !== 'object') return;
    dbSet(EMOJI_PACK_MAP_KEY, { docs }).catch(() => {});
  };
  window.addEventListener('tg-emoji-map-snapshot', onEmojiMapSnapshot);
  let hiddenAt = 0;
  const onVisibilityWake = () => {
    if (document.hidden) {
      hiddenAt = Date.now();
      return;
    }
    const away = hiddenAt > 0 ? Date.now() - hiddenAt : 0;
    hiddenAt = 0;
    handleWakeVisible(s, away);
  };
  const onOnlineWake = () => {
    handleWakeVisible(s, WAKE_RELOAD_AFTER_MS);
  };
  window.addEventListener('online', onOnlineWake);
  document.addEventListener('visibilitychange', onVisibilityWake);
  s.cleanupFns.push(() => {
    window.removeEventListener('online', onOnlineWake);
    document.removeEventListener('visibilitychange', onVisibilityWake);
  });

  mediaRouter = new GramMediaRouter({
    tgService: s.tgService,
    dispatch: (action: any) => {
      if (action?.type === 'UPDATE_MESSAGE_PHOTO' && typeof action.messageId === 'number') {
        fallbackLog.info('[photo-upd] msg=' + action.messageId + ' sizeType=' + action.sizeType + ' url=' + (action.url ? 'len' + String(action.url).length : 'EMPTY') + (action.failed ? ' FAILED' : ''));
      }
      if (action?.type === 'UPDATE_MESSAGE_PHOTO' && typeof action.messageId === 'string' && action.messageId.startsWith('avatar_') && action.url) {
        const m = /^avatar_(user|chat|channel)_(\d+)$/.exec(action.messageId);
        if (m) {
          const peerType = m[1];
          const peerId = m[2];
          s.dialogsRef.current = s.dialogsRef.current.map(d =>
            d.peer.id === peerId && d.peer.type === peerType
              ? { ...d, peer: { ...d.peer, avatarUrl: action.url } }
              : d
          );
          if (s.archivedDialogsRef) {
            s.archivedDialogsRef.current = s.archivedDialogsRef.current.map(d =>
              d.peer.id === peerId && d.peer.type === peerType
                ? { ...d, peer: { ...d.peer, avatarUrl: action.url } }
                : d
            );
          }
          persistDialogsCache(s, true);
        }
      }
      s.tgui.current?.dispatch(action);
    },
    selectedPeerRef: s.selectedPeerRef,
    cleanupFns: s.cleanupFns,
    debug: isEnabled('gram-browser'),
    streamUrl: (document: any, key: string) => {
      const url = storyStreamUrl(document, key);
      if (!url) void ensureStoryStreaming(s).catch(() => {});
      return url;
    },
  });
  mediaRouter.attach();

  (window as any).__gramMediaRouter = mediaRouter;

  try { window.dispatchEvent(new CustomEvent('tg-media-router-ready')); } catch {}
  s.cancelDocumentDownloads = () => mediaRouter?.cancelDocumentDownloads();

  let premiumGiftDocs: any[] | null = null;
  const onFetchPremiumGift = async (e: Event) => {
    const { messageId, days } = (e as CustomEvent).detail || {};
    if (messageId == null || days == null || days <= 0) return;
    if (!mediaRouter) return;
    try {
      if (!premiumGiftDocs) {
        const res = await mediaRouter.fetchStickerSet('premium-gifts', { _: 'inputStickerSetPremiumGifts' });
        premiumGiftDocs = Array.isArray(res?.documents) ? res.documents : [];
      }
      const giftDocs = premiumGiftDocs || [];
      if (giftDocs.length === 0) {
        log.error('[gram-app] premium gifts sticker set is empty');
        return;
      }

      const months = Math.max(1, Math.round(days / 30));
      const index = months === 1 ? 0 : months === 3 ? 1 : months === 6 ? 2 : months === 12 ? 3 : -1;
      const doc = (index >= 0 ? giftDocs[index] : undefined) ?? giftDocs[0];
      if (!doc) return;
      requestDocument(doc, messageId, 0, { tag: 'PremiumGift' });
    } catch (err: any) {
      log.error('[gram-app] tg-fetch-premium-gift error:', err?.message || err, messageId);
    }
  };
  window.addEventListener('tg-fetch-premium-gift', onFetchPremiumGift);

  const uniqueGiftCache = new Map<string, any>();
  const uniqueGiftInflight = new Map<string, Promise<any>>();
  const fetchUniqueGift = (slug: string): Promise<any> => {
    if (!slug) return Promise.resolve(null);
    const hit = uniqueGiftCache.get(slug);
    if (hit) return Promise.resolve(hit);
    const running = uniqueGiftInflight.get(slug);
    if (running) return running;
    const p = (async () => {
      try {
        const res: any = await s.tgService.current?.callRpc?.('payments.getUniqueStarGift', { slug });

        const value: any = await s.tgService.current?.callRpc?.('payments.getUniqueStarGiftValueInfo', { slug })
          .catch((err: any) => {
            giftStickerLog.warn('[gift] getUniqueStarGiftValueInfo failed slug=' + slug, err?.message || err);
            return null;
          });

        if (res?.gift) uniqueGiftCache.set(slug, { ...res, value });

        window.dispatchEvent(new CustomEvent('tg-gift-details', {
          detail: { slug, gift: res?.gift || null, chats: res?.chats, users: res?.users, value },
        }));
        return { ...res, value };
      } catch (err: any) {
        giftStickerLog.warn('[gift] getUniqueStarGift failed slug=' + slug, err?.message || err);
        return null;
      } finally {
        uniqueGiftInflight.delete(slug);
      }
    })();
    uniqueGiftInflight.set(slug, p);
    return p;
  };

  const onFetchGiftDetails = async (e: Event) => {
    const { slug } = (e as CustomEvent).detail || {};
    if (!slug) return;

    const cached = uniqueGiftCache.get(slug);
    const res: any = cached || await fetchUniqueGift(slug);
    window.dispatchEvent(new CustomEvent('tg-gift-details', {
      detail: { slug, gift: res?.gift, chats: res?.chats, users: res?.users, value: res?.value },
    }));
  };
  window.addEventListener('tg-fetch-gift-details', onFetchGiftDetails);

  let starGiftDocs: Promise<any[]> | null = null;
  const giftDocById = async (giftId: string): Promise<any | undefined> => {
    const callRpc = s.tgService.current?.callRpc?.bind(s.tgService.current);
    if (!callRpc || !giftId) return undefined;
    if (!starGiftDocs) {
      starGiftDocs = callRpc('payments.getStarGifts', { hash: BigInt(0) })
        .then((res: any) => (Array.isArray(res?.gifts) ? res.gifts : []))
        .catch((err: any) => {
          log.error('[gram-app] payments.getStarGifts failed:', err?.message || err);
          return [];
        });
    }
    const gifts = await starGiftDocs;
    return gifts.find((g: any) => String(g?.id) === giftId)?.sticker;
  };

  const giftStickerSets: Array<{ _: string }> = [
    { _: 'inputStickerSetPremiumGifts' },
    { _: 'inputStickerSetTonGifts' },
  ];
  let giftSetDocs: Promise<any[]> | null = null;
  const docByIdInGiftSets = async (documentId: string): Promise<any | undefined> => {
    const callRpc = s.tgService.current?.callRpc?.bind(s.tgService.current);
    if (!callRpc || !documentId) return undefined;
    if (!giftSetDocs) {
      giftSetDocs = Promise.all(giftStickerSets.map((set) => mediaRouter?.fetchStickerSet('gift-' + set._, set).catch(() => null)))
        .then((results) => results.flatMap((r: any) => (Array.isArray(r?.documents) ? r.documents : [])));
    }
    const docs = await giftSetDocs;
    return docs.find((d: any) => String(d?.id) === documentId);
  };

  const onFetchGiftSticker = async (e: Event) => {
    const { messageId, slug, giftId, documentId } = (e as CustomEvent).detail || {};
    if (messageId == null || !mediaRouter) return;
    if (!slug && !giftId) return;
    try {
      let doc: any;
      if (slug) doc = (await fetchUniqueGift(slug))?.gift?.sticker;

      if (!doc || doc._ === 'documentEmpty') doc = await giftDocById(String(giftId || ''));
      if (!doc || doc._ === 'documentEmpty') {
        doc = await docByIdInGiftSets(String(documentId || ''));
        if (doc) giftStickerLog.info('[gift] sticker recovered from a gift set msg=' + messageId + ' docId=' + documentId);
      }

      if (!doc || doc._ === 'documentEmpty') {
        giftStickerLog.info('[gift] no downloadable sticker msg=' + messageId + ' slug=' + (slug || '-') + ' giftId=' + (giftId || '-') + ' docId=' + (documentId || '-'));
        return;
      }

      giftStickerLog.info('[gift] resolved sticker msg=' + messageId + ' mime=' + doc.mime_type + ' id=' + doc.id);
      window.dispatchEvent(new CustomEvent('tg-gift-sticker', { detail: { messageId, slug, document: doc } }));
      requestDocument(doc, messageId, 0, { tag: 'GiftSticker' });
    } catch (err: any) {
      giftStickerLog.warn('[gift] tg-fetch-gift-sticker failed msg=' + messageId, err?.message || err);
    }
  };
  window.addEventListener('tg-fetch-gift-sticker', onFetchGiftSticker);

  let greetingStickerDocs: any[] | null = null;
  const onFetchGreetingSticker = async () => {
    if (!mediaRouter) return;
    try {
      if (mediaRouter.lastEmptyChatUrlValue) {
        mediaRouter.revokeBlobUrl(mediaRouter.lastEmptyChatUrlValue);
        mediaRouter.clearLastEmptyChatUrl();
        log.info('[gram-app] greeting sticker: revoked previous blob url');
      }
      s.tgui.current?.dispatch({ type: 'CLEAR_EMPTY_CHAT_DOCUMENT' });
      if (!greetingStickerDocs) {
        const res = await s.tgService.current?.callRpc('messages.getStickers', {
          emoticon: '👋⭐️',
          hash: 0,
        });
        const docs = Array.isArray(res?.stickers) ? res.stickers : [];
        const tgsDocs = docs.filter((d: any) => (d?.mime_type || '').toLowerCase() === 'application/x-tgsticker');
        greetingStickerDocs = tgsDocs.length > 0 ? tgsDocs : docs;
      }
      const stickerDocs = greetingStickerDocs || [];
      if (stickerDocs.length === 0) {
        log.error('[gram-app] greeting stickers empty');
        return;
      }
      const doc = stickerDocs[Math.floor(Math.random() * stickerDocs.length)];
      requestDocument(doc, 'empty-chat', 0, { tag: 'GreetingSticker' });
    } catch (err: any) {
      log.error('[gram-app] tg-fetch-greeting-sticker error:', err?.message || err);
    }
  };
  window.addEventListener('tg-fetch-greeting-sticker', onFetchGreetingSticker);

  const onEmojiInteraction = (e: Event) => {
    void onRemoteEmojiInteraction(s, ((e as CustomEvent).detail || {}) as any);
  };
  window.addEventListener('tg-emoji-interaction', onEmojiInteraction);
  const onLocalEmojiClick = (e: Event) => {
    const detail = ((e as CustomEvent).detail || {}) as { messageId?: string; mediaType?: string; x?: number; y?: number; slotIndex?: number; docId?: string; glyph?: string };
    if (detail.mediaType !== 'emoji') return;
    log.info('[gram-app] tg-interaction-request received: messageId=' + detail?.messageId);
    if (detail.messageId == null || !s.selectedPeerRef.current) {
      log.warn('[gram-app] tg-interaction-request dropped: messageId=' + detail?.messageId + ' peer=' + JSON.stringify(s.selectedPeerRef.current));
      return;
    }
    void processLocalEmojiClick(s, String(detail.messageId), detail.x, detail.y, detail.slotIndex, detail.docId, detail.glyph);
  };
  const pendingBotCb = new Map<string, true>();

  const onBotCallback = (e: Event) => {
    const detail = ((e as CustomEvent).detail || {}) as { messageId?: number | string; data?: string; text?: string; rel?: { x: number; y: number; w: number; h: number } | null };
    const peer = s.selectedPeerRef.current;
    if (!peer || !detail.data) {
      cbLog.warn('[bot-cb] dropped msg=' + detail.messageId + ' peer=' + (peer ? peer.type + '_' + peer.id : 'none') + ' hasData=' + !!detail.data);
      return;
    }
    if (detail.messageId != null) {
      try {
        const marked = (s.tgui.current?.state as any)?.inactiveButtons as Record<string, true> | undefined;
        const key = String(detail.messageId) + '\n' + String(detail.data);
        if (marked && marked[key] === true) {
          cbLog.info('[bot-cb] inactive skipped msg=' + detail.messageId);
          return;
        }
      } catch {}
    }
    cbLog.info('[bot-cb] click msg=' + detail.messageId + ' data=' + String(detail.data).slice(0, 120));
    const svc = s.tgService.current;
    if (!svc) {
      cbLog.warn('[bot-cb] no service msg=' + detail.messageId);
      return;
    }
    const flightKey = String(detail.messageId) + '|' + String(detail.data);
    if (pendingBotCb.has(flightKey)) {
      cbLog.warn('[bot-cb] duplicate in-flight skipped msg=' + detail.messageId);
      return;
    }
    pendingBotCb.set(flightKey, true);
    const clearFlight = () => { pendingBotCb.delete(flightKey); };
    svc.getBotCallbackAnswer(peer, Number(detail.messageId) || 0, detail.data)
      .then((res: any) => {
        clearFlight();
        const payload = res?.result && typeof res.result === 'object' ? res.result : res;
        cbLog.info('[bot-cb] ok msg=' + detail.messageId + ' res=' + JSON.stringify(payload).slice(0, 1200));
        const answerMessage = typeof payload?.message === 'string' ? payload.message : '';
        const answerUrl = typeof payload?.url === 'string' ? payload.url : '';
        if (answerUrl) {
          try {
            window.open(answerUrl, '_blank', 'noopener');
          } catch {}
        }
        if (answerMessage) {
          try {
            if (detail.messageId != null) {
              s.tgui.current?.dispatch({ type: 'SET_BUTTON_NOTICE', messageId: detail.messageId, text: answerMessage, rel: detail.rel ?? null });
            } else {
              s.tgui.current?.setError(answerMessage);
            }
          } catch {}
        }
        const upd = payload?.updates || res?.updates || res?.update;
        if (upd && s.tgService.current) {
          const h = (s as any).handleUpdate as ((id: number, data: string) => void) | undefined;
          try {
            if (Array.isArray(upd)) {
              for (const u of upd) {
                if (u._ && u._.startsWith('update')) {
                  const d = JSON.stringify(u);
                  const id = 0;
                  if (h) h(id, d);
                }
              }
            } else if (typeof upd === 'object') {
              const d = JSON.stringify(upd);
              if (h) h(0, d);
            }
          } catch {}
        }
        const hasUpdates = upd != null && (!Array.isArray(upd) || upd.length > 0);
        if (detail.messageId != null && detail.data && hasUpdates) {
          try {
            s.tgui.current?.dispatch({ type: 'CLEAR_BUTTON_INACTIVE', messageId: detail.messageId });
          } catch {}
        }
      })
      .catch((err: any) => {
        clearFlight();
        const errText = String(err?.message || err);
        cbLog.error('[bot-cb] failed msg=' + detail.messageId + ' err=' + errText);
        try {
          if (detail.messageId != null) {
            s.tgui.current?.dispatch({ type: 'SET_BUTTON_NOTICE', messageId: detail.messageId, text: errText, rel: detail.rel ?? null });
          } else {
            s.tgui.current?.setError(errText);
          }
        } catch {}
      });
  };
  const onRichEmojiDoc = async (e: Event) => {
    const detail = ((e as CustomEvent).detail || {}) as { documentId?: string };
    const docId = detail.documentId;
    if (!docId || !s.tgService.current) return;
    try {
      let docs: any[] = await s.tgService.current.getCustomEmojiDocuments(docId);
      let doc = docs.find((d: any) => d && String(d.id) === String(docId)) || docs[0];
      if (!doc) {
        try {
          const altRes: any = await (s.tgService.current as any).callRpc?.('messages.getCustomEmojiDocuments', { document_id: [BigInt(docId)] });
          const aDocs = Array.isArray(altRes) ? altRes : altRes?.documents || [];
          doc = aDocs.find((d: any) => String(d.id) === String(docId)) || aDocs[0];
          docs = aDocs;
        } catch {}
      }
      if (!doc) { log.warn('[gram-app] rich emoji doc not found: ' + docId); return; }
      requestDocument(doc, 'emojipack-' + docId, 1, { tag: 'EmojiPack' });
    } catch (err: any) {
      log.warn('[gram-app] rich emoji doc fetch failed:', err?.message || err);
    }
  };
  window.addEventListener('tg-fetch-rich-emoji-doc', onRichEmojiDoc);
  window.addEventListener('tg-bot-callback', onBotCallback);
  window.addEventListener('tg-interaction-request', onLocalEmojiClick);
  const onMediaViewport = (e: Event) => {
    const detail = ((e as CustomEvent).detail || {}) as { peer?: string; ids?: number[] };
    const ids = Array.isArray(detail.ids) ? detail.ids : [];
    if (ids.length === 0) return;
    const peer = s.selectedPeerRef.current;
    if (!peer || String(detail.peer) !== String(peer.id)) return;
    fxPrefetchPendingIds = ids.map(Number).filter(id => Number.isFinite(id));
    if (fxPrefetchTimer != null) return;
    fxPrefetchTimer = setTimeout(() => {
      fxPrefetchTimer = null;
      const batch = fxPrefetchPendingIds;
      fxPrefetchPendingIds = null;
      if (batch && batch.length > 0) void runFxPrefetch(s, batch);
    }, FX_PREFETCH_DEBOUNCE_MS);
  };
  window.addEventListener('tg-media-viewport', onMediaViewport);

  s.cleanupFns.push(() => {
    window.removeEventListener('tg-auth-set-lang', onSetLang);
    window.removeEventListener('tg-auth-set-step', onSetStep);
    window.removeEventListener('tg-auth-invalidated', onAuthInvalidated);
    window.removeEventListener('tg-clear-cache', onClearCache);
    window.removeEventListener('tg-inspect-cache', onInspectCache);
    window.removeEventListener('tg-cache-read-binlog', onReadBinlog);
    window.removeEventListener('tg-cache-delete-key', onDeleteKey);
    window.removeEventListener('tg-cache-delete-binlog', onDeleteBinlogFiles);
    window.removeEventListener('tg-cache-delete-opfs-file', onDeleteOpfsFile);
    window.removeEventListener('tg-cache-delete-avatar', onDeleteAvatar);
    window.removeEventListener('tg-cache-delete-all-avatars', onDeleteAllAvatars);
    window.removeEventListener('tg-theme-changed', onThemeChanged);
    window.removeEventListener('tg-image-quality-changed', onImageQualityChanged);
    window.removeEventListener('tg-animations-changed', onAnimationsChanged);
    window.removeEventListener('tg-content-features-changed', onContentFeaturesChanged);
    window.removeEventListener('tg-reaction-hover-effect-changed', onReactionHoverEffectChanged);
    window.removeEventListener('tg-fetch-premium-gift', onFetchPremiumGift);
    window.removeEventListener('tg-fetch-gift-sticker', onFetchGiftSticker);
    window.removeEventListener('tg-fetch-gift-details', onFetchGiftDetails);
    window.removeEventListener('tg-fetch-greeting-sticker', onFetchGreetingSticker);
    window.removeEventListener('tg-emoji-interaction', onEmojiInteraction);
    window.removeEventListener('tg-bot-callback', onBotCallback);
    window.removeEventListener('tg-fetch-rich-emoji-doc', onRichEmojiDoc);
    window.removeEventListener('tg-interaction-request', onLocalEmojiClick);
    window.removeEventListener('tg-media-viewport', onMediaViewport);
    window.removeEventListener('tg-emoji-reaction', onEmojiReaction);
    window.removeEventListener('tg-reaction-fx', onReactionFx);
    window.removeEventListener('tg-reactions-clear', onReactionsClear);
    clearPendingReactions();
    if (fxPrefetchTimer != null) {
      clearTimeout(fxPrefetchTimer);
      fxPrefetchTimer = null;
    }
    fxPrefetchPendingIds = null;
  });
}
