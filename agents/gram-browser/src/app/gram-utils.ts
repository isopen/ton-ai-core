import { getLogger, isNoDialogsCache } from '@ton-ai/gram-debug';
import { tpl } from '@ton-ai/gram-lang';
import { buildPeerBlurThumb, requestPhoto, storiesFromAllStories } from '@ton-ai/gram-ui';
import type { Dialog, Message, PeerInfo, PeerStories, SelectedTopic } from '@ton-ai/gram-ui';
import { dbGet, dbSet, dbDel, dbGetMany, dbKeys } from '@/utils/db';
import { MESSAGE_CACHE_PREFIX, DIALOG_CACHE_KEY, STORIES_CACHE_KEY, EMOJI_PACK_MAP_KEY, ORPHANED_KEY, ORPHAN_MAX, ORPHAN_TTL_MS } from './gram-constants';
import { maxPositiveHistoryId, trimHistoryMessages, HISTORY_MAX_CACHED_PEERS } from './gram-history';
import type { GramState } from './gram-state';
import { injectCachedPhotoUrls, prefetchPhotoCaches, injectCachedDocumentSources } from './gram-events';

const log = getLogger('gram-browser');

const persistQueue = new Map<string, Promise<void>>();

export function topicCacheKey(peerKey: string, topicId?: number | null): string {
  const id = Number(topicId) || 0;
  return id > 1 ? peerKey + '|t' + id : peerKey;
}

export function activeTopicId(s: GramState, peerKey: string): number {
  const t = s.selectedTopicRef?.current;
  if (!t || t.peerKey !== peerKey) return 0;
  return Number(t.topicId) || 0;
}

export function topicIdOfRaw(msg: any): number {
  const rt = msg?.reply_to;
  if (!rt) return 0;
  const top = Number(rt.reply_to_top_id) || 0;
  if (top > 0) return top;
  if (rt.forum_topic) return Number(rt.reply_to_msg_id) || 0;
  return 0;
}

export function repliedMsgIdOfRaw(msg: any): number {
  const id = Number(msg?.reply_to?.reply_to_msg_id) || 0;
  return id > 0 ? id : 0;
}

export function messageInTopic(msgId: number, replyToMsgId: number, topicId: number): boolean {
  const tid = Number(topicId) || 0;
  if (tid <= 0) return true;
  if (tid === 1) return (Number(replyToMsgId) || 0) <= 1;
  const mid = Number(msgId) || 0;
  if (mid === tid) return true;
  return (Number(replyToMsgId) || 0) === tid;
}

export function getFirstVisibleMsgId(): number {
  const container = document.getElementById('tg-msg-list-content');
  if (!container) return 0;
  const containerRect = container.getBoundingClientRect();
  const rows = container.querySelectorAll<HTMLElement>('.tgui-msg-row[id^="msg-"]');
  let firstId = 0;
  for (const row of rows) {
    const rect = row.getBoundingClientRect();
    const top = rect.top - containerRect.top;
    const bottom = rect.bottom - containerRect.top;
    if (top < containerRect.height && bottom > 0) {
      const match = row.id.match(/^msg-(\d+)$/);
      if (match) {
        const id = parseInt(match[1], 10);
        if (id > 0 && (firstId === 0 || id < firstId)) firstId = id;
      }
    }
  }
  return firstId;
}

export function listAtBottom(): boolean {
  const el = document.getElementById('tg-msg-list-content');
  if (!el) return true;
  return el.scrollTop + el.clientHeight >= el.scrollHeight - 8;
}

export function saveScrollPosition(s: GramState, cacheKey: string): void {
  if (listAtBottom()) {
    s.scrollRestoreRef.current.delete(cacheKey);
    return;
  }
  const id = getFirstVisibleMsgId();
  if (id > 0) {
    s.scrollRestoreRef.current.set(cacheKey, id);
  } else {
    s.scrollRestoreRef.current.delete(cacheKey);
  }
}

export function addLog(s: GramState, text: string) {
  s.tgui.current?.addLog(text);
}

export function setMessageCache(s: GramState, peerKey: string, msgs: Message[]) {
  s.messagesCache.current.set(peerKey, msgs);
  const prev = persistQueue.get(peerKey) || Promise.resolve();
  const next = prev.then(() => dbSet(MESSAGE_CACHE_PREFIX + peerKey, msgs)).then(
    () => {},
    () => {},
  );
  persistQueue.set(peerKey, next);
  next.then(() => {
    if (persistQueue.get(peerKey) === next) persistQueue.delete(peerKey);
  });
}

export function deleteMessageCache(s: GramState, peerKey: string) {
  s.messagesCache.current.delete(peerKey);
  dbDel(MESSAGE_CACHE_PREFIX + peerKey).catch(() => {});
}

function scrubSessionMedia(msgs: Message[]): Message[] {
  return msgs.map((m: any) => {
    const photo = m?.media?.photo;
    if (!photo?.sizes) return m;
    return {
      ...m,
      media: {
        ...m.media,
        photo: {
          ...photo,
          progress: undefined,
          failed: undefined,
          sizes: photo.sizes.map((s: any) =>
            s && (s.url || s.src) ? { ...s, url: undefined, src: undefined } : s
          ),
        },
      },
    };
  });
}

export async function loadMessageCache(s: GramState) {
  const keys = await dbKeys(MESSAGE_CACHE_PREFIX);
  if (keys.length === 0) return;
  const map = await dbGetMany<Message[]>(keys.slice(-HISTORY_MAX_CACHED_PEERS));
  for (const [k, msgs] of Object.entries(map)) {
    if (!Array.isArray(msgs) || msgs.length === 0) {
      if (msgs) try { await dbDel(k); } catch {}
      continue;
    }
    try {
      const peerKey = k.slice(MESSAGE_CACHE_PREFIX.length);
      const cleaned = scrubSessionMedia(msgs);
      s.messagesCache.current.set(peerKey, trimHistoryMessages(cleaned));
    } catch {
      await dbDel(k);
    }
  }
}

export function dispatchAvatarDownload(peerType: string, peerId: string, photo: any) {
  if (!photo || !photo.photo_id || typeof window === 'undefined') return;
  requestPhoto(photo, `avatar_${peerType}_${peerId}`, { sizeType: 'm', tag: 'Avatar' });
}

export function setDialogsFromServer(s: GramState, raw: any) {
  const dialogs = raw.dialogs || raw;
  const merged = mergeOrphanedDialogs(s, dialogs);

  const prevAvatars = new Map<string, { avatarUrl: string; photoId: string }>();
  for (const d of s.dialogsRef.current) {
    const key = `${d.peer.type}_${d.peer.id}`;
    if (d.peer.avatarUrl) {
      prevAvatars.set(key, { avatarUrl: d.peer.avatarUrl, photoId: String(d.peer.photo?.photo_id ?? '') });
    }
  }

  for (const d of merged) {
    if (d.peer?.photo && !d.peer.blurUrl) {
      d.peer.blurUrl = buildPeerBlurThumb(d.peer.photo) || undefined;
    }
    const key = `${d.peer.type}_${d.peer.id}`;
    const prev = prevAvatars.get(key);
    if (prev && prev.avatarUrl && String(d.peer.photo?.photo_id ?? '') === prev.photoId) {
      d.peer.avatarUrl = prev.avatarUrl;
    }
  }

  for (const d of merged) {
    const peerKey = `${d.peer.type}_${d.peer.id}`;
    const cached = s.messagesCache.current.get(peerKey);
    if (Array.isArray(cached) && cached.length > 0 && typeof d.topMessage === 'number' && d.topMessage > 0) {
      const maxCached = Math.max(...cached.map(m => Number(m.id) || 0));
      if (maxCached > 0 && d.topMessage > maxCached) {
        log.info(`[dialogs] stale history peer=${peerKey} maxCached=${maxCached} topMessage=${d.topMessage} -> invalidate`);
        s.historyInitRef.current.delete(peerKey);
        s.maxFetchedIdRef.current.delete(peerKey);
      }
    }
  }
  s.dialogsRef.current = merged;
  s.dialogsLoadedRef.current = true;
  s.tgui.current!.setDialogs(merged);
  void fetchStories(s);
  if (isNoDialogsCache()) {
    log.info('[dialog-cache] disabled via gram-debug (noDialogsCache) - skip SAVE');
  } else {
    dbSet(DIALOG_CACHE_KEY, merged).catch((e: any) => log.error('[dialog-cache] SAVE error', e?.message));
  }
  for (const d of merged) {
    if (d.peer?.photo?.photo_id && !d.peer.avatarUrl) dispatchAvatarDownload(d.peer.type, d.peer.id, d.peer.photo);
  }
}

const STORIES_SNAPSHOT_MAX_PEERS = 100;

function scrubMediaUrls(node: any): any {
  if (Array.isArray(node)) return node.map(scrubMediaUrls);
  if (!node || typeof node !== 'object') return node;
  const out: Record<string, any> = {};
  for (const [key, value] of Object.entries(node)) {
    if ((key === 'url' || key === 'src') && typeof value === 'string') continue;
    out[key] = scrubMediaUrls(value);
  }
  return out;
}

export function pruneExpiredStories(stories: PeerStories[], nowSec = Math.floor(Date.now() / 1000)): PeerStories[] {
  const out: PeerStories[] = [];
  for (const entry of stories) {
    const items = entry.stories.filter((item) => !item.expireDate || item.expireDate > nowSec);
    if (items.length === 0) continue;
    out.push(items.length === entry.stories.length ? entry : { ...entry, stories: items });
  }
  return out;
}

export function scrubStoriesSnapshot(stories: PeerStories[]): PeerStories[] {
  return stories.map((entry) => ({
    ...entry,
    peer: { ...entry.peer, avatarUrl: undefined },
    stories: entry.stories.map((item) => ({ ...item, media: scrubMediaUrls(item.media) })),
  }));
}

export function saveStoriesCache(stories: PeerStories[]): void {
  const snapshot = pruneExpiredStories(scrubStoriesSnapshot(stories)).slice(0, STORIES_SNAPSHOT_MAX_PEERS);
  dbSet(STORIES_CACHE_KEY, snapshot).catch(() => {});
}

export async function loadStoriesCache(s: GramState): Promise<void> {
  try {
    const raw = await dbGet<PeerStories[]>(STORIES_CACHE_KEY);
    if (!Array.isArray(raw) || raw.length === 0) return;
    const stories = pruneExpiredStories(raw);
    if (stories.length === 0) {
      await dbDel(STORIES_CACHE_KEY).catch(() => {});
      return;
    }
    await hydratePeerAvatarsFromCache(stories.map(entry => entry.peer)).catch(() => []);
    s.tgui.current?.dispatch({ type: 'SET_STORIES', stories });
    for (const entry of stories) {
      if (entry.peer?.photo?.photo_id && !entry.peer.avatarUrl) dispatchAvatarDownload(entry.peer.type, entry.peer.id, entry.peer.photo);
    }
  } catch {}
}

export function releaseStoryMediaUrls(s: GramState): void {
  for (const url of s.storyMediaUrlsRef.current.values()) {
    try {
      URL.revokeObjectURL(url);
    } catch {}
  }
  s.storyMediaUrlsRef.current.clear();
}

const STORIES_MAX_PAGES = 10;

function peerStoriesKey(ps: any): string {
  const peer = ps?.peer;
  if (!peer) return '';
  const id = String(peer.user_id ?? peer.chat_id ?? peer.channel_id ?? '');
  return id ? peer._ + ':' + id : '';
}

async function runStoriesFetch(s: GramState, force: boolean): Promise<void> {
  const svc = s.tgService.current;
  const tgui = s.tgui.current;
  if (!svc || !tgui) return;
  const ref = s.storiesFetchRef.current;
  ref.inFlight = true;
  ref.lastAt = Date.now();
  ref.pendingForce = false;
  log.info('[stories] fetch start force=' + force);
  try {
    const first = await svc.getAllStories();
    if (!first || first._ === 'stories.allStoriesNotModified') return;
    const byPeer = new Map<string, any>();
    const usersById = new Map<string, any>();
    const chatsById = new Map<string, any>();
    const collect = (page: any, hidden = false): void => {
      for (const u of page?.users || []) {
        if (u?.id != null && !usersById.has(String(u.id))) usersById.set(String(u.id), u);
      }
      for (const c of page?.chats || []) {
        if (c?.id != null && !chatsById.has(String(c.id))) chatsById.set(String(c.id), c);
      }
      for (const ps of page?.peer_stories || []) {
        const key = peerStoriesKey(ps);
        if (!key) continue;
        const existing = byPeer.get(key);
        if (!existing) {
          byPeer.set(key, { ...ps, ...(hidden ? { hidden: true } : {}), stories: [...(ps.stories || [])] });
          continue;
        }
        const known = new Set((existing.stories || []).map((item: any) => item?.id));
        for (const item of ps.stories || []) {
          if (item?.id != null && !known.has(item.id)) existing.stories.push(item);
        }
        if (typeof ps.max_read_id === 'number') {
          existing.max_read_id = Math.max(Number(existing.max_read_id) || 0, ps.max_read_id);
        }
      }
    };
    collect(first);
    log.info('[stories] page=1 peers=' + byPeer.size + ' has_more=' + !!first.has_more);
    const warmedStoryDcs = new Set<number>();
    const warmStoryDcs = (entries: PeerStories[]): void => {
      const fresh: number[] = [];
      for (const entry of entries) {
        for (const item of entry.stories) {
          const dc = Number(item.media?.document?.dc_id ?? item.media?.photo?.dc_id ?? 0);
          if (dc > 0 && !warmedStoryDcs.has(dc)) {
            warmedStoryDcs.add(dc);
            fresh.push(dc);
          }
        }
      }
      if (fresh.length > 0) void svc.warmDownloadDcs?.(fresh.slice(0, 8))?.catch(() => {});
    };
    const publishStories = (): void => {
      const snapshotRaw = {
        _: 'stories.allStories',
        peer_stories: [...byPeer.values()],
        users: [...usersById.values()],
        chats: [...chatsById.values()],
      };
      const published = storiesFromAllStories(snapshotRaw, tgui.state.selfUserId || '');
      tgui.setStories(published);
      warmStoryDcs(published);
      for (const entry of published) {
        if (entry.peer?.photo?.photo_id && !entry.peer.avatarUrl) dispatchAvatarDownload(entry.peer.type, entry.peer.id, entry.peer.photo);
      }
    };
    if (first.has_more) publishStories();
    let pages = 0;
    const collectPages = async (hidden: boolean, firstPage: any): Promise<number> => {
      let count = 1;
      let stateCursor = typeof firstPage.state === 'string' ? firstPage.state : '';
      let hasMore = !!firstPage.has_more;
      while (hasMore && count <= STORIES_MAX_PAGES) {
        let nextRaw: any;
        try {
          nextRaw = await svc.getAllStories(hidden ? { hidden: true, next: true, state: stateCursor } : { next: true, state: stateCursor });
        } catch (e: any) {
          log.warn('[stories] page fetch failed hidden=' + hidden + ', keeping collected peers=' + byPeer.size + ' err=' + (e?.message || e));
          break;
        }
        if (!nextRaw || nextRaw._ === 'stories.allStoriesNotModified') break;
        collect(nextRaw, hidden);
        count++;
        const nextState = typeof nextRaw.state === 'string' ? nextRaw.state : '';
        if (!nextState || nextState === stateCursor) break;
        stateCursor = nextState;
        hasMore = !!nextRaw.has_more;
        log.info('[stories] page=' + count + ' hidden=' + hidden + ' peers=' + byPeer.size + ' has_more=' + hasMore);
      }
      return count;
    };
    const changelogIdPromise = (async (): Promise<string> => {
      try {
        const cfg: any = await svc.callRpc?.('help.getAppConfig', {});
        const fromList = Array.isArray(cfg?.config) ? cfg.config.find((o: any) => o?.key === 'stories_changelog_user_id')?.value?.value : undefined;
        const rawChangelogId = cfg?.stories_changelog_user_id ?? fromList;
        if (rawChangelogId != null && /^\d+$/.test(String(rawChangelogId))) return String(rawChangelogId);
      } catch {}
      return '777000';
    })();
    pages += await collectPages(false, first);
    if (pages > 1) publishStories();
    const peersBeforeHidden = byPeer.size;
    try {
      const hiddenFirst = await svc.getAllStories({ hidden: true });
      if (hiddenFirst && hiddenFirst._ !== 'stories.allStoriesNotModified') {
        collect(hiddenFirst, true);
        pages += await collectPages(true, hiddenFirst);
      }
    } catch (e: any) {
      log.warn('[stories] hidden stories fetch failed, keeping main list err=' + (e?.message || e));
    }
    const hiddenPeers = byPeer.size - peersBeforeHidden;
    const changelogUserId = await changelogIdPromise;
    const changelogExisting = byPeer.get('peerUser:' + changelogUserId);
    const hasChangelogStories = Array.isArray(changelogExisting?.stories) && changelogExisting.stories.some((item: any) => item?._ === 'storyItem');
    if (!hasChangelogStories) {
      const peersBeforeChangelog = byPeer.size;
      try {
        const rawPeer: any = await svc.getChangelogStories?.(changelogUserId);
        if (rawPeer?.stories) {
          collect({ peer_stories: [rawPeer.stories], users: rawPeer.users || [], chats: rawPeer.chats || [] });
        }
      } catch (e: any) {
        log.warn('[stories] changelog fetch failed err=' + (e?.message || e));
      }
      log.info('[stories] changelog merged=' + (byPeer.size > peersBeforeChangelog ? 1 : 0));
    }
    const mergedRaw = {
      _: 'stories.allStories',
      peer_stories: [...byPeer.values()],
      users: [...usersById.values()],
      chats: [...chatsById.values()],
    };
    const stories = storiesFromAllStories(mergedRaw, tgui.state.selfUserId || '');
    await hydratePeerAvatarsFromCache(stories.map((entry) => entry.peer)).catch(() => []);
    tgui.setStories(stories);
    warmStoryDcs(stories);
    saveStoriesCache(stories);
    const mediaSample = (Array.isArray(mergedRaw.peer_stories) ? mergedRaw.peer_stories : [])
      .flatMap((ps: any) => (Array.isArray(ps?.stories) ? ps.stories : []))
      .slice(0, 3)
      .map((it: any) => ({
        min: !!it?.min,
        media: it?.media?._ || 'none',
        photoSizes: it?.media?.photo?.sizes?.length || 0,
        photoRef: !!it?.media?.photo?.file_reference,
        docRef: !!it?.media?.document?.file_reference,
        docMime: it?.media?.document?.mime_type || '',
      }));
    log.info('[stories] loaded peers=' + stories.length + ' pages=' + pages + ' hiddenPeers=' + hiddenPeers + ' mediaSample=' + JSON.stringify(mediaSample));
    for (const entry of stories) {
      if (entry.peer?.photo?.photo_id && !entry.peer.avatarUrl) dispatchAvatarDownload(entry.peer.type, entry.peer.id, entry.peer.photo);
    }
  } catch (e: any) {
    log.warn('[stories] getAllStories failed: ' + (e?.message || e));
  } finally {
    ref.inFlight = false;
    if (ref.pendingForce) {
      ref.pendingForce = false;
      void runStoriesFetch(s, true);
    }
  }
}

export async function fetchStories(s: GramState, opts?: { force?: boolean }): Promise<void> {
  const svc = s.tgService.current;
  const tgui = s.tgui.current;
  if (!svc || !tgui) return;
  const ref = s.storiesFetchRef.current;
  if (ref.inFlight) {
    if (opts?.force) ref.pendingForce = true;
    return;
  }
  const now = Date.now();
  const minGap = opts?.force ? 1200 : 30000;
  if (now - ref.lastAt < minGap) {
    if (opts?.force && !ref.pendingTimer) {
      ref.pendingForce = true;
      ref.pendingTimer = setTimeout(() => {
        ref.pendingTimer = null;
        void fetchStories(s, { force: true });
      }, Math.max(0, minGap - (now - ref.lastAt)));
    }
    return;
  }
  await runStoriesFetch(s, !!opts?.force);
}

interface AvatarPeerLike { type: string; id: string; photo?: any; avatarUrl?: string }

async function hydratePeerAvatarsFromCache(peers: AvatarPeerLike[]): Promise<Array<AvatarPeerLike & { avatarUrl: string }>> {
  const byCacheKey = new Map<string, AvatarPeerLike>();
  for (const peer of peers) {
    const pid = peer?.photo?.photo_id;
    if (!pid || peer.avatarUrl) continue;
    const sizes = Array.isArray(peer.photo?.sizes) ? peer.photo.sizes : [];
    const types = new Set<string>(['m']);
    for (const size of sizes) {
      if (size?.type) types.add(String(size.type));
    }
    for (const type of types) byCacheKey.set(`dlcache:v2:${pid}_thumb_${type}`, peer);
  }
  if (byCacheKey.size === 0) return [];
  const entries = await dbGetMany<{ type?: string; bytes?: string }>([...byCacheKey.keys()]);
  const hydrated: Array<AvatarPeerLike & { avatarUrl: string }> = [];
  for (const [cacheKey, entry] of Object.entries(entries)) {
    const peer = byCacheKey.get(cacheKey);
    if (!peer || !entry?.bytes || peer.avatarUrl) continue;
    const avatarUrl = 'data:image/jpeg;base64,' + entry.bytes;
    peer.avatarUrl = avatarUrl;
    hydrated.push({ ...peer, avatarUrl });
  }
  return hydrated;
}

export async function loadCachedDialogs(s: GramState) {
  if (s.dialogsLoadedRef.current) { log.info('[cache] loadCachedDialogs skipped - already loaded'); return; }
  if (isNoDialogsCache()) { log.info('[cache] loadCachedDialogs skipped - noDialogsCache (always from Telegram)'); return; }
  const cached = await dbGet<Dialog[]>(DIALOG_CACHE_KEY);
  if (!cached) { log.info('[cache] loadCachedDialogs - no cached dialogs'); return; }
  try {
    if (cached.length > 0) {
      const merged = mergeOrphanedDialogs(s, cached);
      if (s.dialogsLoadedRef.current) { log.info('[cache] loadCachedDialogs skipped - race'); return; }
      for (const d of merged) {
        if (d.peer?.photo && !d.peer.blurUrl) {
          d.peer.blurUrl = buildPeerBlurThumb(d.peer.photo) || undefined;
        }
      }
      let hydrated = 0;
      try {
        const hydratedPeers = await hydratePeerAvatarsFromCache(merged.map(d => d.peer));
        for (const peer of hydratedPeers) {
          hydrated++;
          s.tgui.current?.dispatch({
            type: 'UPDATE_DIALOG_AVATAR',
            peerType: peer.type,
            peerId: peer.id,
            url: peer.avatarUrl,
            cacheSource: 'persisted',
          });
        }
      } catch (e: any) {
        log.warn('[dialog-cache] avatar hydrate failed: ' + (e?.message || e));
      }
      log.info(`[cache] loadCachedDialogs: ${merged.length} dialogs, avatars hydrated=${hydrated}`);
      s.dialogsRef.current = merged;
      s.tgui.current?.setDialogs(merged);
    }
  } catch (e: any) {
    log.error('[dialog-cache] LOAD error', e?.message);
    await dbDel(DIALOG_CACHE_KEY);
  }
}

export async function loadEmojiPackMap() {
  try {
    const snap = await dbGet<{ docs?: Record<string, any> }>(EMOJI_PACK_MAP_KEY);
    const docs = snap?.docs;
    if (!docs || typeof docs !== 'object') return;
    const keys = Object.keys(docs);
    if (keys.length === 0) return;
    window.dispatchEvent(new CustomEvent('tg-emoji-map-hydrate', { detail: { docs } }));
  } catch {}
}

export function scheduleDialogsFlush(s: GramState) {
  if (s.dialogsFlushRef.current !== null) cancelAnimationFrame(s.dialogsFlushRef.current);
  s.dialogsFlushRef.current = requestAnimationFrame(() => {
    s.dialogsFlushRef.current = null;
    s.dialogsRef.current = [...s.dialogsRef.current].sort((a, b) => (b.date || 0) - (a.date || 0));
    s.tgui.current?.setDialogs([...s.dialogsRef.current]);
  });
}

export function scheduleMessagesFlush(s: GramState) {
  const baseKey = s.selectedPeerRef.current ? `${s.selectedPeerRef.current.type}_${s.selectedPeerRef.current.id}` : '';
  const flushKey = topicCacheKey(baseKey, activeTopicId(s, baseKey));
  log.debug('[flush] scheduleMessagesFlush for', baseKey || '(none)', 'cacheSize', baseKey ? (s.messagesCache.current.get(flushKey)?.length || 0) : 0);
  if (s.messageFlushRef.current !== null) cancelAnimationFrame(s.messageFlushRef.current);
  s.messageFlushRef.current = requestAnimationFrame(() => {
    s.messageFlushRef.current = null;
    const key = s.selectedPeerRef.current ? `${s.selectedPeerRef.current.type}_${s.selectedPeerRef.current.id}` : '';
    const resolved = topicCacheKey(key, activeTopicId(s, key));
    const cached = resolved ? s.messagesCache.current.get(resolved) : undefined;
    if (Array.isArray(cached)) {
      prefetchPhotoCaches(s, cached).catch(() => {});
      injectCachedDocumentSources(s, cached);
      const { messages: cachedMsgs, cachedIds } = injectCachedPhotoUrls(cached);
      log.debug('[flush] dispatch SET_MESSAGES n=' + cachedMsgs.length + ' cachedIds=' + cachedIds.length);
      if (cachedMsgs !== cached || (cachedIds.length > 0)) {
        const cachedSources: Record<number, string> = {};
        for (const msgId of cachedIds) cachedSources[msgId] = 'memory';
        s.tgui.current?.dispatch({ type: 'SET_MESSAGES', messages: cachedMsgs, photoSources: cachedSources });
      } else {
        s.tgui.current?.dispatch({ type: 'SET_MESSAGES', messages: [...cachedMsgs], photoSources: {} });
        log.debug('[flush] forced dispatch for rich_message update');
      }
    }
  });
}

export async function fetchPeerInfo(s: GramState, peerType: string, peerId: string): Promise<void> {
  const key = `${peerType}_${peerId}`;
  if (s.peerInfoMap.current.has(key) && s.dialogsRef.current.some(d => d.peer.id === peerId && d.peer.type === peerType && d.peer.avatarUrl)) return;
  try {
    const svc = s.tgService.current;
    if (!svc) return;
    let result: any;
    if (peerType === 'user') {
      result = await svc.callRpc('users.getUsers', { id: [{ _: 'inputUser', user_id: parseInt(peerId, 10), access_hash: 0n }] });
    } else {
      result = await svc.callRpc('channels.getChannels', { id: [{ _: 'inputChannel', channel_id: parseInt(peerId, 10), access_hash: 0n }] });
    }
    addLog(s, tpl('fetchPeerInfo {key} result={r}', { key, r: JSON.stringify(result).slice(0, 200) }));
    if (result) {
      const items = Array.isArray(result) ? result : (result.items || [result]);
      for (const item of items) {
        if (!item || !item.id) continue;
        const id = item.id.toString();
        if (item._ === 'user' || peerType === 'user') {
          const name = [item.first_name, item.last_name].filter(Boolean).join(' ') || item.username || '';
          if (name) s.userNameMap.current.set(id, name);
          s.peerInfoMap.current.set(`user_${id}`, {
            firstName: item.first_name,
            lastName: item.last_name,
            username: item.username,
          });
          if (item.photo?.photo_id) {
            dispatchAvatarDownload('user', id, item.photo);
          }
        } else {
          s.peerInfoMap.current.set(`${peerType}_${id}`, {
            title: item.title,
            username: item.username,
          });
          if (item.photo?.photo_id) {
            dispatchAvatarDownload(peerType, id, item.photo);
          }
        }
      }
    }
  } catch (e: any) {
    addLog(s, tpl('fetchPeerInfo {key} error={err}', { key, err: e.message }));
  }
}

export async function fetchSelfUserId(s: GramState) {
  if (s.selfUserIdFetchedRef.current) return;
  try {
    const svc = s.tgService.current;
    if (!svc) return;
    const result = await svc.callRpc('users.getUsers', { id: [{ _: 'inputUserSelf' }] });
    if (result) {
      const raw = result as any;
      const items = Array.isArray(raw) ? raw : (raw.items || raw.users || [raw]);
      const selfUser = items.find((u: any) => u && u.id);
      if (selfUser) {
        s.selfUserIdFetchedRef.current = true;
        s.tgui.current!.setSelfUserId(String(selfUser.id));
        addLog(s, `Self user ID: ${selfUser.id}`);
      }
    }
  } catch (e: any) {
    addLog(s, `fetchSelfUserId error: ${e.message}`);
  }
}

function getLastVisibleMsgId(): number {
  const container = document.getElementById('tg-msg-list-content');
  if (!container) return 0;
  const containerRect = container.getBoundingClientRect();
  const rows = container.querySelectorAll<HTMLElement>('.tgui-msg-row[id^="msg-"]');
  let lastId = 0;
  for (const row of rows) {
    const rect = row.getBoundingClientRect();
    const top = rect.top - containerRect.top;
    const bottom = rect.bottom - containerRect.top;
    if (top < containerRect.height && bottom > 0) {
      const match = row.id.match(/^msg-(\d+)$/);
      if (match) {
        lastId = Math.max(lastId, parseInt(match[1], 10));
      }
    }
  }
  return lastId;
}

export function getMaxLoadedMsgId(s: GramState): number {
  const msgs = s.tgui.current?.state.messages;
  if (!Array.isArray(msgs)) return 0;
  let maxId = 0;
  for (const m of msgs) {
    const id = Number(m.id) || 0;
    if (id > maxId) maxId = id;
  }
  return maxId;
}

export function applyReadReceipt(s: GramState, peerKey: string, maxId: number) {
  const prevMax = s.readInboxMap.current.get(peerKey) || 0;
  if (maxId <= prevMax) return;
  s.readInboxMap.current.set(peerKey, maxId);
  const d = s.dialogsRef.current.find(d => {
    const k = `${d.peer.type}_${d.peer.id}`;
    return k === peerKey;
  });
  if (d) {
    d.readInboxMaxId = maxId;
    const cached = s.messagesCache.current.get(peerKey);
    if (Array.isArray(cached)) {
      const top = typeof d.topMessage === 'number' ? d.topMessage : 0;
      const maxCached = maxPositiveHistoryId(cached);
      if (top <= 0 || maxCached <= 0 || maxCached >= top) {
        const remaining = cached.filter(m => !m.out && m.id > maxId).length;
        d.unreadCount = Math.max(0, remaining);
      }
    }
    scheduleDialogsFlush(s);
  }
}

function scrollReadHandler(s: GramState) {
  if (s.scrollReadRef.current) clearTimeout(s.scrollReadRef.current);
  s.scrollReadRef.current = setTimeout(() => {
    const peer = s.selectedPeerRef.current;
    if (!peer || peer.id === '_debug_' || peer.id === '_settings_') return;
    const peerKey = `${peer.type}_${peer.id}`;
    saveScrollPosition(s, topicCacheKey(peerKey, activeTopicId(s, peerKey)));
    const maxId = getLastVisibleMsgId();
    if (maxId > 0) {
      applyReadReceipt(s, peerKey, maxId);
      s.tgService.current?.readHistory(peer, maxId).catch(() => {});
    }
  }, 600);
}

export function attachScrollRead(s: GramState) {
  const el = document.getElementById('tg-msg-list-content');
  if (!el || s.scrollReadElRef.current === el) return;
  if (s.scrollReadElRef.current && s.scrollReadHandlerRef.current) {
    s.scrollReadElRef.current.removeEventListener('scroll', s.scrollReadHandlerRef.current);
  }
  s.scrollReadHandlerRef.current = () => scrollReadHandler(s);
  s.scrollReadElRef.current = el;
  el.addEventListener('scroll', s.scrollReadHandlerRef.current, { passive: true });
}

export async function loadOrphanedDialogs(s: GramState) {
  try {
    const entries = await dbGet(ORPHANED_KEY);
    if (Array.isArray(entries)) {
      const now = Date.now();
      const kept: Array<[string, { dialog: Dialog; ts: number }]> = [];
      for (const e of entries) {
        const key = e?.[0];
        const dialog = e?.[1];
        if (typeof key !== 'string' || !dialog?.peer) continue;
        const ts = typeof e?.[2] === 'number' ? e[2] : now;
        if (now - ts > ORPHAN_TTL_MS) continue;
        kept.push([key, { dialog, ts }]);
      }
      s.orphanedDialogsRef.current = new Map(kept.slice(-ORPHAN_MAX));
    }
  } catch {}
}

function persistOrphanedDialogs(s: GramState) {
  const clean = Array.from(s.orphanedDialogsRef.current.entries()).map(([key, v]: [string, { dialog: Dialog; ts: number }]) => [
    key,
    v?.dialog?.peer?.avatarUrl ? { ...v.dialog, peer: { ...v.dialog.peer, avatarUrl: undefined } } : v.dialog,
    v.ts,
  ]);
  dbSet(ORPHANED_KEY, clean).catch(() => {});
}

export function addOrphanedDialog(s: GramState, key: string, dialog: Dialog) {
  s.orphanedDialogsRef.current.delete(key);
  s.orphanedDialogsRef.current.set(key, { dialog: { ...dialog }, ts: Date.now() });
  while (s.orphanedDialogsRef.current.size > ORPHAN_MAX) {
    const oldest = s.orphanedDialogsRef.current.keys().next().value;
    if (oldest === undefined) break;
    s.orphanedDialogsRef.current.delete(oldest);
  }
  persistOrphanedDialogs(s);
}

export function removeOrphanedDialog(s: GramState, key: string) {
  if (s.orphanedDialogsRef.current.delete(key)) persistOrphanedDialogs(s);
}

function mergeOrphanedDialogs(s: GramState, serverDialogs: Dialog[]): Dialog[] {
  const merged = [...serverDialogs].filter(d => d?.peer?.type && d?.peer?.id);
  const existingKeys = new Set(merged.map(d => `${d.peer.type}_${d.peer.id}`));
  let pruned = false;
  for (const [key, v] of s.orphanedDialogsRef.current.entries()) {
    if (existingKeys.has(key)) {
      s.orphanedDialogsRef.current.delete(key);
      pruned = true;
      continue;
    }
    const dialog = v?.dialog;
    if (!dialog) continue;
    const peer = dialog.peer?.avatarUrl ? { ...dialog.peer, avatarUrl: undefined } : dialog.peer;
    merged.push({ ...dialog, peer });
  }
  if (pruned) persistOrphanedDialogs(s);
  merged.sort((a, b) => (b.date || 0) - (a.date || 0));
  return merged;
}

export function resolveFwdHeader(
  s: GramState,
  fwd: any,
  users?: any[],
  chats?: any[],
): { fwdName: string; fwdPeer: PeerInfo | null } {
  if (!fwd) return { fwdName: '', fwdPeer: null };
  const fid = fwd.from_id;
  const uid = fid?.user_id?.toString() || '';
  const chId = fid?.channel_id?.toString() || '';
  const chatId = fid?.chat_id?.toString() || '';
  let name = '';
  let peer: PeerInfo | null = null;
  if (fid?._ === 'peerUser' && uid) {
    const u = users?.find((x: any) => x && String(x.id) === uid);
    const nm = u ? ([u.first_name, u.last_name].filter(Boolean).join(' ') || u.username || '') : (s.userNameMap.current.get(uid) || '');
    if (nm) name = nm;
    if (u && u.access_hash != null) {
      peer = { type: 'user', id: uid, accessHash: String(u.access_hash), firstName: u.first_name, lastName: u.last_name, username: u.username };
      if (!name) name = nm || uid;
    }
  } else if (fid?._ === 'peerChannel' && chId) {
    const c = chats?.find((x: any) => x && String(x.id) === chId);
    const pinfo = s.peerInfoMap.current.get(`channel_${chId}`);
    const nm = c?.title || pinfo?.title || pinfo?.username || '';
    if (nm) name = nm;
    if (c && c.access_hash != null) {
      peer = { type: 'channel', id: chId, accessHash: String(c.access_hash), title: c.title, username: c.username };
      if (!name) name = c.title || c.username || chId;
    }
  } else if (fid?._ === 'peerChat' && chatId) {
    const c = chats?.find((x: any) => x && String(x.id) === chatId);
    const pinfo = s.peerInfoMap.current.get(`chat_${chatId}`);
    const nm = c?.title || pinfo?.title || '';
    if (nm) name = nm;
    peer = { type: 'chat', id: chatId, title: nm };
    if (!name) name = chatId;
  }
  if (!name) name = String(fwd.from_name || fwd.post_author || '');
  return { fwdName: name, fwdPeer: peer };
}

export function applyUpdateMessagePoll(s: GramState, upd: any): boolean {
  if (!upd || upd._ !== 'updateMessagePoll') return false;
  const p = s.selectedPeerRef.current;
  if (!p) return false;
  const key = `${p.type}_${p.id}`;
  const msgs = s.messagesCache.current.get(key);
  if (!Array.isArray(msgs)) return false;
  let changed = false;
  const next = msgs.map((mm) => {
    if (mm.media?._ !== 'messageMediaPoll') return mm;
    if (String(mm.media?.poll?.id || '') !== String(upd.poll_id ?? '')) return mm;
    changed = true;
    return {
      ...mm,
      media: {
        ...mm.media,
        ...(upd.poll ? { poll: upd.poll } : {}),
        ...(upd.results ? { results: upd.results } : {}),
      },
    };
  });
  if (!changed) return false;
  setMessageCache(s, key, next as Message[]);
  scheduleMessagesFlush(s);
  return true;
}
