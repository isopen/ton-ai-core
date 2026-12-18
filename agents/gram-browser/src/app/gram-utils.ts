import { getLogger, isNoDialogsCache } from '@ton-ai/gram-debug';
import { tpl, S } from '@ton-ai/gram-lang';
import { buildPeerBlurThumb, requestPhoto, storiesFromAllStories } from '@ton-ai/gram-ui';
import type { Dialog, DialogFilterInfo, Message, MessageReplies, PeerInfo, PeerStories, SelectedTopic, ArchiveFolder } from '@ton-ai/gram-ui';
import { dbGet, dbSet, dbDel, dbGetMany, dbKeys } from '@/utils/db';
import { MESSAGE_CACHE_PREFIX, DIALOG_CACHE_KEY, STORIES_CACHE_KEY, EMOJI_PACK_MAP_KEY, ORPHANED_KEY, ORPHAN_MAX, ORPHAN_TTL_MS } from './gram-constants';
import { maxPositiveHistoryId, trimHistoryMessages, HISTORY_MAX_CACHED_PEERS } from './gram-history';
import type { DialogNextOffset, GramState } from './gram-state';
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

export function parseMessageReplies(raw: any): MessageReplies | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  if (raw._ && raw._ !== 'messageReplies' && raw.replies === undefined) return undefined;
  const channelId = raw.channel_id != null ? String(raw.channel_id) : undefined;
  const comments = raw.comments === true || raw.comments === 1 || channelId != null;
  const out: MessageReplies = {
    comments,
    count: Math.max(0, Number(raw.replies) || 0),
  };
  if (raw.replies_pts != null && Number.isFinite(Number(raw.replies_pts))) out.pts = Number(raw.replies_pts);
  if (channelId) out.channelId = channelId;
  if (raw.max_id != null && Number.isFinite(Number(raw.max_id))) out.maxId = Number(raw.max_id);
  if (raw.read_max_id != null && Number.isFinite(Number(raw.read_max_id))) out.readMaxId = Number(raw.read_max_id);
  const recent = Array.isArray(raw.recent_repliers) ? raw.recent_repliers : [];
  const recentRepliers: NonNullable<MessageReplies['recentRepliers']> = [];
  for (const peer of recent) {
    if (!peer || typeof peer !== 'object') continue;
    if (peer._ === 'peerUser' && peer.user_id != null) {
      recentRepliers.push({ type: 'user', id: String(peer.user_id) });
    } else if (peer._ === 'peerChannel' && peer.channel_id != null) {
      recentRepliers.push({ type: 'channel', id: String(peer.channel_id) });
    } else if (peer._ === 'peerChat' && peer.chat_id != null) {
      recentRepliers.push({ type: 'chat', id: String(peer.chat_id) });
    }
  }
  if (recentRepliers.length > 0) out.recentRepliers = recentRepliers;
  return out;
}

export function hydrateMessageReplies(
  replies: MessageReplies | undefined,
  users?: any[],
  chats?: any[],
): MessageReplies | undefined {
  if (!replies?.recentRepliers?.length) return replies;
  let changed = false;
  const requested = new Set<string>();
  const recentRepliers = replies.recentRepliers.map((replier) => {
    const source = replier.type === 'user'
      ? (users || []).find((u: any) => u && String(u.id) === replier.id)
      : (chats || []).find((c: any) => c && String(c.id) === replier.id);
    if (!source) return replier;
    const name = replier.type === 'user'
      ? ([source.first_name, source.last_name].filter(Boolean).join(' ') || source.username || '')
      : (source.title || source.username || '');
    const photo = source.photo;
    const blurUrl = photo ? buildPeerBlurThumb(photo) || undefined : undefined;
    if (photo?.photo_id) {
      const key = `${replier.type}_${replier.id}`;
      if (!requested.has(key)) {
        requested.add(key);
        dispatchAvatarDownload(replier.type, replier.id, photo);
      }
    }
    if ((name || '') === (replier.name || '') && (blurUrl || '') === (replier.blurUrl || '')) return replier;
    changed = true;
    return {
      ...replier,
      ...(name ? { name } : {}),
      ...(blurUrl ? { blurUrl } : {}),
    };
  });
  if (!changed) return replies;
  return { ...replies, recentRepliers };
}

export function commentsTopicIdForMessage(s: GramState, peerKey: string, raw: any): number {
  const topic = s.selectedTopicRef?.current;
  if (!topic || topic.kind !== 'comments' || topic.peerKey !== peerKey) return 0;
  const topId = Number(topic.topicId) || 0;
  if (topId <= 0) return 0;
  if (Number(raw?.id) === topId) return topId;
  const rt = raw?.reply_to;
  if (!rt) return 0;
  if (Number(rt.reply_to_top_id) === topId) return topId;
  if (Number(rt.reply_to_msg_id) === topId) return topId;
  return 0;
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

export const ARCHIVE_FOLDER_ID = 1;
export const ARCHIVE_PAGE_LIMIT = 100;

export function dialogPeerKeyOf(d: Dialog): string {
  return d?.peer ? `${d.peer.type}_${d.peer.id}` : '';
}

export function dialogFolderOf(d: Dialog | null | undefined): number {
  return Number(d?.folderId) === ARCHIVE_FOLDER_ID ? ARCHIVE_FOLDER_ID : 0;
}

export function findDialogEntry(s: GramState, peerKey: string): { dialog: Dialog; folderId: number } | null {
  const main = s.dialogsRef?.current || [];
  const mainDialog = main.find(d => dialogPeerKeyOf(d) === peerKey);
  if (mainDialog) return { dialog: mainDialog, folderId: 0 };
  const archived = s.archivedDialogsRef?.current || [];
  const archivedDialog = archived.find(d => dialogPeerKeyOf(d) === peerKey);
  if (archivedDialog) return { dialog: archivedDialog, folderId: ARCHIVE_FOLDER_ID };
  return null;
}

export function findDialog(s: GramState, peerKey: string): Dialog | undefined {
  return findDialogEntry(s, peerKey)?.dialog;
}

export function sortDialogsByDate(list: Dialog[]): Dialog[] {
  return [...list].sort((a, b) => (b.date || 0) - (a.date || 0));
}

export function setArchiveFolderState(s: GramState, folder: ArchiveFolder | null): void {
  if (s.archiveFolderRef) s.archiveFolderRef.current = folder;
  s.tgui.current?.dispatch?.({ type: 'SET_ARCHIVE_FOLDER', folder });
}

export function pushDialogLists(s: GramState): void {
  const main = [...(s.dialogsRef?.current || [])];
  const archived = [...(s.archivedDialogsRef?.current || [])];
  s.tgui.current?.setDialogs?.(main);
  s.tgui.current?.setArchivedDialogs?.(archived);
}

export function adjustArchiveUnread(s: GramState, deltaMessages: number, deltaPeers = 0): void {
  const folder = s.archiveFolderRef?.current;
  if (!folder) return;
  const nextUnread = Math.max(0, (Number(folder.unreadCount) || 0) + deltaMessages);
  const nextPeers = folder.unreadPeers != null || deltaPeers !== 0
    ? Math.max(0, (Number(folder.unreadPeers) || 0) + deltaPeers)
    : undefined;
  setArchiveFolderState(s, {
    ...folder,
    unreadCount: nextUnread,
    ...(nextPeers !== undefined ? { unreadPeers: nextPeers } : {}),
  });
}

export function persistDialogsCache(s: GramState, stripAvatars = false): void {
  if (isNoDialogsCache()) {
    log.info('[dialog-cache] disabled via gram-debug (noDialogsCache) - skip SAVE');
    return;
  }
  const clean = (list: Dialog[]) => stripAvatars
    ? list.map(d => d.peer?.avatarUrl ? { ...d, peer: { ...d.peer, avatarUrl: undefined } } : d)
    : list;
  const snapshot = {
    dialogs: clean(s.dialogsRef?.current || []),
    archivedDialogs: clean(s.archivedDialogsRef?.current || []),
    archiveFolder: s.archiveFolderRef?.current ?? null,
    archiveLoaded: s.archiveLoadedRef?.current === true,
    archiveNextOffset: s.archiveNextOffsetRef?.current ?? null,
  };
  dbSet(DIALOG_CACHE_KEY, snapshot).catch((e: any) => log.error('[dialog-cache] SAVE error', e?.message));
}

export function patchDialogByPeer(s: GramState, peerKey: string, patch: (d: Dialog) => Dialog): Dialog | null {
  const entry = findDialogEntry(s, peerKey);
  if (!entry) return null;
  const prevUnread = Number(entry.dialog.unreadCount) || 0;
  let patched: Dialog | null = null;
  const apply = (list: Dialog[]): Dialog[] => list.map(d => {
    if (dialogPeerKeyOf(d) !== peerKey) return d;
    const next = patch(d);
    patched = next;
    return next;
  });
  s.dialogsRef.current = apply(s.dialogsRef?.current || []);
  if (s.archivedDialogsRef) s.archivedDialogsRef.current = apply(s.archivedDialogsRef.current || []);
  if (patched && entry.folderId === ARCHIVE_FOLDER_ID) {
    const nextUnread = Number((patched as Dialog).unreadCount) || 0;
    if (nextUnread !== prevUnread) {
      adjustArchiveUnread(s, nextUnread - prevUnread, (nextUnread > 0 ? 1 : 0) - (prevUnread > 0 ? 1 : 0));
    }
  }
  pushDialogLists(s);
  return patched;
}

export function moveDialogFolderLocal(
  s: GramState,
  peerKey: string,
  targetFolder: number,
  opts?: { archiveFolder?: ArchiveFolder | null },
): { dialog: Dialog; prevFolder: number; changed: boolean } | null {
  const entry = findDialogEntry(s, peerKey);
  if (!entry) return null;
  const target = targetFolder === ARCHIVE_FOLDER_ID ? ARCHIVE_FOLDER_ID : 0;
  const prevFolder = entry.folderId;
  if (prevFolder === target) {
    if (opts && Object.prototype.hasOwnProperty.call(opts, 'archiveFolder')) {
      setArchiveFolderState(s, opts.archiveFolder ?? null);
      pushDialogLists(s);
    }
    return { dialog: entry.dialog, prevFolder, changed: false };
  }
  const moved: Dialog = { ...entry.dialog, folderId: target };
  const main = [...(s.dialogsRef?.current || [])];
  const archived = [...(s.archivedDialogsRef?.current || [])];
  if (prevFolder === 0) {
    const nextMain = main.filter(d => dialogPeerKeyOf(d) !== peerKey);
    const nextArchived = [...archived.filter(d => dialogPeerKeyOf(d) !== peerKey), moved];
    main.splice(0, main.length, ...sortDialogsByDate(nextMain));
    archived.splice(0, archived.length, ...sortDialogsByDate(nextArchived));
  } else {
    const nextMain = [...main.filter(d => dialogPeerKeyOf(d) !== peerKey), moved];
    const nextArchived = archived.filter(d => dialogPeerKeyOf(d) !== peerKey);
    main.splice(0, main.length, ...sortDialogsByDate(nextMain));
    archived.splice(0, archived.length, ...sortDialogsByDate(nextArchived));
  }
  s.dialogsRef.current = main;
  if (s.archivedDialogsRef) s.archivedDialogsRef.current = archived;
  let folder = s.archiveFolderRef?.current ?? null;
  if (opts && Object.prototype.hasOwnProperty.call(opts, 'archiveFolder')) {
    folder = opts.archiveFolder ?? null;
  } else {
    const unread = Math.max(0, Number(entry.dialog.unreadCount) || 0);
    const peerUnread = unread > 0 ? 1 : 0;
    if (target === ARCHIVE_FOLDER_ID) {
      if (folder) {
        const nextPeers = folder.unreadPeers == null ? undefined : Math.max(0, folder.unreadPeers + peerUnread);
        folder = {
          ...folder,
          unreadCount: Math.max(0, (Number(folder.unreadCount) || 0) + unread),
          ...(nextPeers !== undefined ? { unreadPeers: nextPeers } : {}),
        };
      }
    } else if (folder) {
      const nextUnread = Math.max(0, (Number(folder.unreadCount) || 0) - unread);
      const nextPeers = folder.unreadPeers == null ? undefined : Math.max(0, folder.unreadPeers - peerUnread);
      const remainingArchived = s.archivedDialogsRef?.current?.length || 0;
      const loaded = s.archiveLoadedRef?.current === true;
      const noMore = !s.archiveNextOffsetRef?.current;
      folder = remainingArchived === 0 && loaded && noMore
        ? null
        : { ...folder, unreadCount: nextUnread, ...(nextPeers !== undefined ? { unreadPeers: nextPeers } : {}) };
    }
  }
  pushDialogLists(s);
  setArchiveFolderState(s, folder);
  persistDialogsCache(s);
  return { dialog: moved, prevFolder, changed: true };
}

function rawPeerKey(peer: any): string {
  if (!peer || typeof peer !== 'object') return '';
  const id = String(peer.user_id ?? peer.chat_id ?? peer.channel_id ?? '');
  if (!id) return '';
  if (peer._ === 'peerUser') return `user_${id}`;
  if (peer._ === 'peerChat') return `chat_${id}`;
  if (peer._ === 'peerChannel') return `channel_${id}`;
  return '';
}

export function applyFolderPeersUpdate(s: GramState, upd: any): number {
  if (!upd || upd._ !== 'updateFolderPeers' || !Array.isArray(upd.folder_peers)) return 0;
  let moved = 0;
  for (const fp of upd.folder_peers) {
    const peerKey = rawPeerKey(fp?.peer);
    if (!peerKey) continue;
    const target = Number(fp?.folder_id) === ARCHIVE_FOLDER_ID ? ARCHIVE_FOLDER_ID : 0;
    const res = moveDialogFolderLocal(s, peerKey, target);
    if (res?.changed) {
      addOrphanedDialog(s, peerKey, res.dialog);
      moved++;
    }
  }
  return moved;
}

function inputPeerKey(peer: any, selfUserId?: string): string {
  if (!peer || typeof peer !== 'object') return '';
  const id = String(peer.user_id ?? peer.chat_id ?? peer.channel_id ?? '');
  if (peer._ === 'inputPeerUser' || peer._ === 'inputPeerUserFromMessage') return id ? `user_${id}` : '';
  if (peer._ === 'inputPeerChat') return id ? `chat_${id}` : '';
  if (peer._ === 'inputPeerChannel' || peer._ === 'inputPeerChannelFromMessage') return id ? `channel_${id}` : '';
  if (peer._ === 'inputPeerSelf') return selfUserId ? `user_${selfUserId}` : '';
  return '';
}

function inputPeerKeys(list: any, selfUserId?: string): string[] {
  if (!Array.isArray(list)) return [];
  const out: string[] = [];
  for (const peer of list) {
    const key = inputPeerKey(peer, selfUserId);
    if (key && !out.includes(key)) out.push(key);
  }
  return out;
}

export function parseDialogFilter(raw: any, selfUserId?: string): DialogFilterInfo | null {
  if (!raw || typeof raw !== 'object' || raw._ === 'dialogFilterDefault') return null;
  const id = Number(raw.id) || 0;
  if (!id) return null;
  const rawTitle = raw.title;
  const title = typeof rawTitle === 'string' ? rawTitle : String(rawTitle?.text ?? '');
  const filter: DialogFilterInfo = { id, title };
  if (raw.emoticon) filter.emoticon = String(raw.emoticon);
  if (raw.color != null) filter.color = Number(raw.color);
  if (raw.contacts) filter.contacts = true;
  if (raw.non_contacts) filter.nonContacts = true;
  if (raw.groups) filter.groups = true;
  if (raw.broadcasts) filter.broadcasts = true;
  if (raw.bots) filter.bots = true;
  if (raw.exclude_muted) filter.excludeMuted = true;
  if (raw.exclude_read) filter.excludeRead = true;
  if (raw.exclude_archived) filter.excludeArchived = true;
  const pinned = inputPeerKeys(raw.pinned_peers, selfUserId);
  const include = inputPeerKeys(raw.include_peers, selfUserId);
  const exclude = inputPeerKeys(raw.exclude_peers, selfUserId);
  if (pinned.length > 0) filter.pinnedPeers = pinned;
  if (include.length > 0) filter.includePeers = include;
  if (exclude.length > 0) filter.excludePeers = exclude;
  return filter;
}

export function parseDialogFilters(raw: any, selfUserId?: string): DialogFilterInfo[] {
  const list = Array.isArray(raw) ? raw : (Array.isArray(raw?.filters) ? raw.filters : []);
  const out: DialogFilterInfo[] = [];
  const seen = new Set<number>();
  for (const item of list) {
    const filter = parseDialogFilter(item, selfUserId);
    if (!filter || seen.has(filter.id)) continue;
    seen.add(filter.id);
    out.push(filter);
  }
  return out;
}

export function setDialogFiltersState(s: GramState, filters: DialogFilterInfo[]): void {
  if (s.dialogFiltersRef) s.dialogFiltersRef.current = filters;
  s.tgui.current?.dispatch?.({ type: 'SET_DIALOG_FILTERS', filters });
}

export async function loadDialogFilters(s: GramState, force = false): Promise<void> {
  const svc = s.tgService.current;
  if (!svc) return;
  if (!force && s.dialogFiltersLoadedRef?.current) return;
  if (s.dialogFiltersFetchRef?.current) return s.dialogFiltersFetchRef.current;
  let task: Promise<void> | null = null;
  task = (async () => {
    try {
      const raw = await svc.callRpc('messages.getDialogFilters', {});
      const filters = parseDialogFilters(raw, s.tgui.current?.state.selfUserId || '');
      if (s.dialogFiltersLoadedRef) s.dialogFiltersLoadedRef.current = true;
      setDialogFiltersState(s, filters);
      log.info('[folders] loaded=' + filters.length);
    } catch (e: any) {
      if (s.dialogFiltersLoadedRef) s.dialogFiltersLoadedRef.current = true;
      log.warn('[folders] getDialogFilters failed: ' + (e?.message || e));
    } finally {
      if (s.dialogFiltersFetchRef && s.dialogFiltersFetchRef.current === task) s.dialogFiltersFetchRef.current = null;
    }
  })();
  if (s.dialogFiltersFetchRef) s.dialogFiltersFetchRef.current = task;
  return task;
}

export function applyDialogFilterUpdate(s: GramState, upd: any): void {
  if (!upd || typeof upd !== 'object') return;
  if (upd._ === 'updateDialogFilters') {
    void loadDialogFilters(s, true);
    return;
  }
  const current = s.dialogFiltersRef?.current || s.tgui.current?.state.dialogFilters || [];
  if (upd._ === 'updateDialogFilterOrder') {
    const order = Array.isArray(upd.order) ? upd.order.map((id: any) => Number(id) || 0) : [];
    const byId = new Map(current.map(f => [f.id, f]));
    const next: DialogFilterInfo[] = [];
    for (const id of order) {
      const filter = byId.get(id);
      if (!filter) continue;
      next.push(filter);
      byId.delete(id);
    }
    for (const filter of current) {
      if (byId.has(filter.id)) next.push(filter);
    }
    setDialogFiltersState(s, next);
    return;
  }
  if (upd._ === 'updateDialogFilter') {
    const id = Number(upd.id) || 0;
    const parsed = upd.filter ? parseDialogFilter(upd.filter, s.tgui.current?.state.selfUserId || '') : null;
    const target = parsed && id && parsed.id !== id ? { ...parsed, id } : parsed;
    let next: DialogFilterInfo[];
    if (target && target.id) {
      const exists = current.some(f => f.id === target.id);
      next = exists ? current.map(f => (f.id === target.id ? target : f)) : [...current, target];
    } else {
      next = current.filter(f => f.id !== id);
    }
    setDialogFiltersState(s, next);
  }
}

export function resetDialogsState(s: GramState, opts?: { clearCache?: boolean }): void {
  if (s.dialogsRef) s.dialogsRef.current = [];
  if (s.archivedDialogsRef) s.archivedDialogsRef.current = [];
  if (s.archiveFolderRef) s.archiveFolderRef.current = null;
  if (s.archiveLoadedRef) s.archiveLoadedRef.current = false;
  if (s.archiveNextOffsetRef) s.archiveNextOffsetRef.current = null;
  if (s.archiveFetchRef) s.archiveFetchRef.current = null;
  if (s.archivePendingRef) s.archivePendingRef.current.clear();
  if (s.archiveMoveSeqRef) s.archiveMoveSeqRef.current.clear();
  if (s.dialogFiltersRef) s.dialogFiltersRef.current = [];
  if (s.dialogFiltersLoadedRef) s.dialogFiltersLoadedRef.current = false;
  if (s.dialogFiltersFetchRef) s.dialogFiltersFetchRef.current = null;
  if (s.dialogsLoadedRef) s.dialogsLoadedRef.current = false;
  if (s.orphanedDialogsRef) s.orphanedDialogsRef.current.clear();
  for (const timer of s.typingTimers.current.values()) clearTimeout(timer);
  s.typingTimers.current.clear();
  s.typingMap.current.clear();
  s.lastDialogTyping.current.clear();
  s.lastHeaderTyping.current = '';
  const ui = s.tgui.current;
  ui?.setTypingText?.('');
  ui?.setDialogs?.([]);
  ui?.setArchivedDialogs?.([]);
  ui?.dispatch?.({ type: 'SET_DIALOG_FILTERS', filters: [] });
  ui?.dispatch?.({ type: 'SET_PEER_REACTION_CONFIGS', configs: {} });
  s.reactionConfigsAtRef?.current?.clear();
  s.reactionConfigsInFlightRef?.current?.clear();
  if (s.reactionResetGenRef) s.reactionResetGenRef.current += 1;
  try {
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('tg-reactions-clear'));
  } catch {}
  ui?.dispatch?.({ type: 'SET_SELECTED_FOLDER', folderId: 0 });
  ui?.dispatch?.({ type: 'SET_ARCHIVE_FOLDER', folder: null });
  ui?.dispatch?.({ type: 'SET_ARCHIVE_OPEN', open: false });
  ui?.dispatch?.({ type: 'SET_ARCHIVE_LOADED', loaded: false });
  ui?.dispatch?.({ type: 'SET_ARCHIVE_LOADING', loading: false });
  ui?.dispatch?.({ type: 'SET_ARCHIVE_HAS_MORE', hasMore: false });
  if (opts?.clearCache) {
    dbDel(DIALOG_CACHE_KEY).catch(() => {});
    dbDel(ORPHANED_KEY).catch(() => {});
  }
}

export function dispatchAvatarDownload(peerType: string, peerId: string, photo: any) {
  if (!photo || !photo.photo_id || typeof window === 'undefined') return;
  requestPhoto(photo, `avatar_${peerType}_${peerId}`, { sizeType: 'm', tag: 'Avatar' });
}

export function setDialogsFromServer(s: GramState, raw: any) {
  const isProcessed = !!raw && !Array.isArray(raw) && typeof raw === 'object' && 'dialogs' in raw;
  const dialogs = isProcessed ? (raw.dialogs || []) : (raw?.dialogs || raw);
  const mainSource = (Array.isArray(dialogs) ? dialogs : []).filter((d: any) => dialogFolderOf(d) !== ARCHIVE_FOLDER_ID);
  const merged = mergeOrphanedDialogs(s, mainSource, 0);

  const prevAvatars = new Map<string, { avatarUrl: string; photoId: string }>();
  for (const d of [...(s.dialogsRef.current || []), ...(s.archivedDialogsRef?.current || [])]) {
    const key = dialogPeerKeyOf(d);
    if (d.peer.avatarUrl) {
      prevAvatars.set(key, { avatarUrl: d.peer.avatarUrl, photoId: String(d.peer.photo?.photo_id ?? '') });
    }
  }

  for (const d of merged) {
    if (d.peer?.photo && !d.peer.blurUrl) {
      d.peer.blurUrl = buildPeerBlurThumb(d.peer.photo) || undefined;
    }
    const key = dialogPeerKeyOf(d);
    const prev = prevAvatars.get(key);
    if (prev && prev.avatarUrl && String(d.peer.photo?.photo_id ?? '') === prev.photoId) {
      d.peer.avatarUrl = prev.avatarUrl;
    }
  }

  for (const d of merged) {
    const peerKey = dialogPeerKeyOf(d);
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
  if (isProcessed && Object.prototype.hasOwnProperty.call(raw, 'archiveFolder')) {
    const folder = raw.archiveFolder || null;
    if (folder) {
      setArchiveFolderState(s, folder);
    } else {
      const pendingArchive = (s.archivedDialogsRef?.current || [])
        .filter(d => s.archivePendingRef?.current.get(dialogPeerKeyOf(d)) === ARCHIVE_FOLDER_ID);
      if (pendingArchive.length > 0) {
        if (s.archivedDialogsRef) s.archivedDialogsRef.current = pendingArchive;
        const unread = pendingArchive.reduce((sum, d) => sum + (Number(d.unreadCount) || 0), 0);
        setArchiveFolderState(s, s.archiveFolderRef?.current ?? {
          folderId: ARCHIVE_FOLDER_ID,
          unreadCount: unread,
          unreadPeers: pendingArchive.filter(d => (Number(d.unreadCount) || 0) > 0).length,
        });
        s.tgui.current?.setArchivedDialogs?.(pendingArchive);
      } else {
        s.archiveLoadedRef.current = false;
        if (s.archiveNextOffsetRef) s.archiveNextOffsetRef.current = null;
        setArchiveFolderState(s, null);
        s.tgui.current?.dispatch?.({ type: 'SET_ARCHIVE_LOADED', loaded: false });
        s.tgui.current?.dispatch?.({ type: 'SET_ARCHIVE_HAS_MORE', hasMore: false });
        if (s.tgService?.current) void loadArchiveDialogs(s, false);
      }
    }
  }
  void fetchStories(s);
  void loadDialogFilters(s);
  persistDialogsCache(s);
  for (const d of merged) {
    if (d.peer?.photo?.photo_id && !d.peer.avatarUrl) dispatchAvatarDownload(d.peer.type, d.peer.id, d.peer.photo);
  }
}

export async function loadArchiveDialogs(s: GramState, more = false): Promise<void> {
  const svc = s.tgService.current;
  const tgui = s.tgui.current;
  if (!svc || !tgui) return;
  if (s.archiveFetchRef?.current) return s.archiveFetchRef.current;
  if (!more && s.archiveLoadedRef?.current) return;
  if (more && !s.archiveNextOffsetRef?.current) return;
  let task: Promise<void> | null = null;
  task = (async () => {
    tgui.dispatch?.({ type: 'SET_ARCHIVE_LOADING', loading: true });
    try {
      const offset = more ? s.archiveNextOffsetRef?.current : null;
      if (more && !offset) return;
      const resp = await svc.fetchDialogs({
        folderId: ARCHIVE_FOLDER_ID,
        limit: ARCHIVE_PAGE_LIMIT,
        offsetId: offset?.offsetId || 0,
        offsetDate: offset?.offsetDate || 0,
        offsetPeer: offset?.offsetPeer,
      });
      if (s.tgService.current !== svc) return;
      const rawList = Array.isArray(resp) ? resp : (Array.isArray(resp?.dialogs) ? resp.dialogs : []);
      const fetched: Dialog[] = rawList
        .filter((d: any) => d?.peer?.type && d?.peer?.id)
        .map((d: any) => ({ ...d, folderId: ARCHIVE_FOLDER_ID }));
      const existing = s.archivedDialogsRef?.current || [];
      const prevAvatars = new Map<string, { avatarUrl: string; photoId: string }>();
      for (const d of existing) {
        if (d.peer?.avatarUrl) prevAvatars.set(dialogPeerKeyOf(d), { avatarUrl: d.peer.avatarUrl, photoId: String(d.peer.photo?.photo_id ?? '') });
      }
      for (const d of fetched) {
        if (d.peer?.photo && !d.peer.blurUrl) d.peer.blurUrl = buildPeerBlurThumb(d.peer.photo) || undefined;
        const key = dialogPeerKeyOf(d);
        const prev = prevAvatars.get(key);
        if (prev && prev.avatarUrl && String(d.peer.photo?.photo_id ?? '') === prev.photoId) d.peer.avatarUrl = prev.avatarUrl;
      }
      let next: Dialog[];
      if (more) {
        const known = new Set(existing.map(dialogPeerKeyOf));
        next = [...existing, ...fetched.filter(d => !known.has(dialogPeerKeyOf(d)))];
      } else {
        const fetchedKeys = new Set(fetched.map(dialogPeerKeyOf));
        const pending = s.archivePendingRef?.current || new Map<string, number>();
        const pendingUnarchive = new Set([...pending.entries()].filter(([, target]) => target === 0).map(([key]) => key));
        const pendingArchive = existing.filter(d => !fetchedKeys.has(dialogPeerKeyOf(d)) && pending.get(dialogPeerKeyOf(d)) === ARCHIVE_FOLDER_ID);
        next = [...fetched.filter(d => !pendingUnarchive.has(dialogPeerKeyOf(d))), ...pendingArchive];
      }
      next = sortDialogsByDate(next);
      if (!more && resp && !Array.isArray(resp) && resp.archiveFolder) {
        setArchiveFolderState(s, resp.archiveFolder);
      } else if (next.length > 0 && !s.archiveFolderRef?.current) {
        const unread = next.reduce((sum, d) => sum + (Number(d.unreadCount) || 0), 0);
        setArchiveFolderState(s, {
          folderId: ARCHIVE_FOLDER_ID,
          unreadCount: unread,
          unreadPeers: next.filter(d => (Number(d.unreadCount) || 0) > 0).length,
        });
      } else if (!more && next.length === 0 && !(resp && !Array.isArray(resp) && resp.archiveFolder)) {
        setArchiveFolderState(s, null);
      }
      s.archivedDialogsRef.current = next;
      s.archiveLoadedRef.current = true;
      const nextOffset = resp && typeof resp === 'object' && !Array.isArray(resp) ? (resp.nextOffset ?? null) : null;
      if (s.archiveNextOffsetRef) s.archiveNextOffsetRef.current = nextOffset;
      tgui.setArchivedDialogs?.(next);
      tgui.dispatch?.({ type: 'SET_ARCHIVE_LOADED', loaded: true });
      tgui.dispatch?.({ type: 'SET_ARCHIVE_HAS_MORE', hasMore: !!nextOffset });
      for (const d of fetched) {
        if (d.peer?.photo?.photo_id && !d.peer.avatarUrl) dispatchAvatarDownload(d.peer.type, d.peer.id, d.peer.photo);
      }
      persistDialogsCache(s);
    } catch (e: any) {
      log.warn('[archive] fetch failed more=' + more + ' err=' + (e?.message || e));
      addLog(s, tpl(S.LOG_GET_DIALOGS_ERROR, { error: String(e?.message || e) }));
    } finally {
      tgui.dispatch?.({ type: 'SET_ARCHIVE_LOADING', loading: false });
      if (s.archiveFetchRef && s.archiveFetchRef.current === task) s.archiveFetchRef.current = null;
    }
  })();
  if (s.archiveFetchRef) s.archiveFetchRef.current = task;
  return task;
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
  const raw = await dbGet<any>(DIALOG_CACHE_KEY);
  const snapshot = Array.isArray(raw) ? { dialogs: raw } : raw;
  const cachedMainRaw = Array.isArray(snapshot?.dialogs) ? snapshot.dialogs : [];
  const cachedArchivedRaw = Array.isArray(snapshot?.archivedDialogs) ? snapshot.archivedDialogs : [];
  if (!Array.isArray(snapshot?.dialogs) && cachedArchivedRaw.length === 0) {
    log.info('[cache] loadCachedDialogs - no cached dialogs');
    return;
  }
  if (cachedMainRaw.length === 0 && cachedArchivedRaw.length === 0) return;
  try {
    const cachedMain = cachedMainRaw.filter((d: any) => dialogFolderOf(d) !== ARCHIVE_FOLDER_ID);
    const merged = mergeOrphanedDialogs(s, cachedMain, 0);
    const archivedMerged = mergeOrphanedDialogs(s, cachedArchivedRaw.filter((d: any) => d?.peer?.type && d?.peer?.id), ARCHIVE_FOLDER_ID);
    if (s.dialogsLoadedRef.current) { log.info('[cache] loadCachedDialogs skipped - race'); return; }
    for (const d of [...merged, ...archivedMerged]) {
      if (d.peer?.photo && !d.peer.blurUrl) {
        d.peer.blurUrl = buildPeerBlurThumb(d.peer.photo) || undefined;
      }
    }
    let hydrated = 0;
    try {
      const hydratedPeers = await hydratePeerAvatarsFromCache([...merged, ...archivedMerged].map(d => d.peer));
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
    log.info(`[cache] loadCachedDialogs: ${merged.length} dialogs, archived=${archivedMerged.length}, avatars hydrated=${hydrated}`);
    s.dialogsRef.current = merged;
    if (s.archivedDialogsRef) s.archivedDialogsRef.current = archivedMerged;
    s.tgui.current?.setDialogs(merged);
    s.tgui.current?.setArchivedDialogs?.(archivedMerged);
    setArchiveFolderState(s, snapshot?.archiveFolder ?? null);
    if (s.archiveLoadedRef) s.archiveLoadedRef.current = snapshot?.archiveLoaded === true;
    if (s.archiveNextOffsetRef) s.archiveNextOffsetRef.current = snapshot?.archiveNextOffset ?? null;
    s.tgui.current?.dispatch?.({ type: 'SET_ARCHIVE_LOADED', loaded: snapshot?.archiveLoaded === true });
    s.tgui.current?.dispatch?.({ type: 'SET_ARCHIVE_HAS_MORE', hasMore: !!snapshot?.archiveNextOffset });
    s.tgui.current?.dispatch?.({ type: 'SET_ARCHIVE_OPEN', open: false });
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
    s.dialogsRef.current = sortDialogsByDate(s.dialogsRef.current || []);
    if (s.archivedDialogsRef) s.archivedDialogsRef.current = sortDialogsByDate(s.archivedDialogsRef.current || []);
    pushDialogLists(s);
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

export function applyReadReceipt(s: GramState, peerKey: string, maxId: number, stillUnread?: number) {
  const prevMax = s.readInboxMap.current.get(peerKey) || 0;
  const stillValue = typeof stillUnread === 'number' && Number.isFinite(stillUnread) ? stillUnread : null;
  const nextMax = Math.max(prevMax, maxId);
  if (maxId <= prevMax && stillValue === null) return;
  if (nextMax > prevMax) s.readInboxMap.current.set(peerKey, nextMax);
  const entry = findDialogEntry(s, peerKey);
  if (entry) {
    const d = entry.dialog;
    const prevUnread = Number(d.unreadCount) || 0;
    if (maxId > 0) d.readInboxMaxId = Math.max(Number(d.readInboxMaxId) || 0, maxId);
    if (stillValue !== null) {
      d.unreadCount = Math.max(0, Math.floor(stillValue));
    } else if (maxId > prevMax) {
      const cached = s.messagesCache.current.get(peerKey);
      if (Array.isArray(cached)) {
        const top = typeof d.topMessage === 'number' ? d.topMessage : 0;
        const maxCached = maxPositiveHistoryId(cached);
        if (top <= 0 || maxCached <= 0 || maxCached >= top) {
          const remaining = cached.filter(m => !m.out && m.id > maxId).length;
          d.unreadCount = Math.max(0, remaining);
        }
      }
    }
    if (entry.folderId === ARCHIVE_FOLDER_ID) {
      const nextUnread = Number(d.unreadCount) || 0;
      if (nextUnread !== prevUnread) {
        adjustArchiveUnread(s, nextUnread - prevUnread, (nextUnread > 0 ? 1 : 0) - (prevUnread > 0 ? 1 : 0));
      }
    }
    scheduleDialogsFlush(s);
  }
}

export function cancelScrollRead(s: GramState) {
  if (!s.scrollReadRef?.current) return;
  clearTimeout(s.scrollReadRef.current);
  s.scrollReadRef.current = null;
}

function scrollReadHandler(s: GramState) {
  cancelScrollRead(s);
  s.scrollReadRef.current = setTimeout(() => {
    s.scrollReadRef.current = null;
    const peer = s.selectedPeerRef.current;
    if (!peer || peer.id === '_debug_' || peer.id === '_settings_') return;
    const peerKey = `${peer.type}_${peer.id}`;
    const topicId = activeTopicId(s, peerKey);
    saveScrollPosition(s, topicCacheKey(peerKey, topicId));
    const maxId = getLastVisibleMsgId();
    if (maxId <= 0) return;
    if (topicId > 1) {
      const key = topicCacheKey(peerKey, topicId);
      const prev = s.readTopicMap?.current.get(key) || 0;
      if (maxId <= prev) return;
      s.readTopicMap?.current.set(key, maxId);
      s.tgService.current?.readDiscussion(peer, topicId, maxId).catch(() => {});
      return;
    }
    const prev = s.readInboxMap.current.get(peerKey) || 0;
    if (maxId <= prev) return;
    applyReadReceipt(s, peerKey, maxId);
    s.tgService.current?.readHistory(peer, maxId).catch(() => {});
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

function mergeOrphanedDialogs(s: GramState, serverDialogs: Dialog[], folderId = 0): Dialog[] {
  const targetFolder = folderId === ARCHIVE_FOLDER_ID ? ARCHIVE_FOLDER_ID : 0;
  const merged = [...serverDialogs]
    .filter(d => d?.peer?.type && d?.peer?.id)
    .map(d => targetFolder === ARCHIVE_FOLDER_ID ? { ...d, folderId: ARCHIVE_FOLDER_ID } : d);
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
    if (dialogFolderOf(dialog) !== targetFolder) continue;
    const peer = dialog.peer?.avatarUrl ? { ...dialog.peer, avatarUrl: undefined } : dialog.peer;
    merged.push({ ...dialog, peer, ...(targetFolder === ARCHIVE_FOLDER_ID ? { folderId: ARCHIVE_FOLDER_ID } : {}) });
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
