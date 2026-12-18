import type { PeerInfo, Message, SelectedTopic, TelegramUICallbacks, CustomEmojiEntity, LocalMediaItem, DialogFilterInfo } from '@ton-ai/gram-ui';
import { wallpaperIdentity, storyItemFromRaw, storiesFromAllStories, sniffMp4VideoCodec, orderStoryVideoDocuments, encodeWaveformBytes, isVoiceMessage } from '@ton-ai/gram-ui';
import { serializePeer } from '@ton-ai/telegram/dist/types';
import { ensureHevcWasm } from './hevc-loader';
import { t, tpl, S } from '@ton-ai/gram-lang';
import type { GramState } from './gram-state';
import {
  addLog, setMessageCache, getMaxLoadedMsgId,
  applyReadReceipt, attachScrollRead, cancelScrollRead, addOrphanedDialog,
  resolveFwdHeader, saveStoriesCache, fetchStories,
  topicCacheKey, activeTopicId, topicIdOfRaw, repliedMsgIdOfRaw, messageInTopic, saveScrollPosition,
  parseMessageReplies, hydrateMessageReplies,
  findDialogEntry, findDialog, patchDialogByPeer, moveDialogFolderLocal, loadArchiveDialogs,
} from './gram-utils';
import { injectCachedPhotoUrls, prefetchPhotoCaches, injectCachedDocumentSources } from './gram-events';
import { getTypingStr } from './gram-typing';
import { mergeHistoryMessages, insertHistoryMessage, minPositiveHistoryId } from './gram-history';
import { ensureStoryStreaming, storyStreamUrl } from './gram-story-stream';
import { parseServerReactions, applyPeerReactionConfigFromFull, fetchPeerReactionConfig } from './gram-reactions';
import { openPostComments } from './gram-comments';
import { getLogger, isNoDialogsCache } from '@ton-ai/gram-debug';

const histLog = getLogger('gram-browser:history');

const storyLog = getLogger('gram-browser:stories');

function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error(label + ' timeout after ' + ms + 'ms')), ms)),
  ]);
}

function detachedPaths(value: any): string[] {
  const out: string[] = [];
  const seen = new Set<any>();
  const walk = (v: any, path: string, depth: number): void => {
    if (!v || typeof v !== 'object' || depth > 6 || seen.has(v)) return;
    seen.add(v);
    if (v instanceof ArrayBuffer) {
      if ((v as any).detached === true) out.push(path + ':ArrayBuffer');
      return;
    }
    if (ArrayBuffer.isView(v)) {
      const buf = v.buffer as ArrayBuffer;
      if ((buf as any).detached === true) out.push(path + ':' + String((v as any).constructor?.name || 'View'));
      return;
    }
    if (Array.isArray(v)) {
      v.forEach((x, i) => walk(x, path + '[' + i + ']', depth + 1));
      return;
    }
    for (const k of Object.keys(v)) walk(v[k], path + '.' + k, depth + 1);
  };
  walk(value, '$', 0);
  return out.slice(0, 12);
}

function randomLong(): bigint {
  const words = new Uint32Array(2);
  crypto.getRandomValues(words);
  return ((BigInt(words[1]) << 32n) | BigInt(words[0])) & 0x7fffffffffffffffn;
}

function videoMetaOf(file: File): Promise<{ width: number; height: number; duration: number }> {
  return new Promise((resolve, reject) => {
    const el = document.createElement('video');
    const url = URL.createObjectURL(file);
    el.preload = 'metadata';
    el.onloadedmetadata = () => {
      const meta = { width: el.videoWidth, height: el.videoHeight, duration: el.duration };
      URL.revokeObjectURL(url);
      resolve(meta);
    };
    el.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('video metadata failed'));
    };
    el.src = url;
  });
}


function newMessagesOf(data: any): any[] {
  const updates = data?.data;
  if (!updates || !Array.isArray(updates.updates)) return [];
  return updates.updates
    .filter((u: any) => u._ === 'updateNewMessage' || u._ === 'updateNewChannelMessage')
    .map((u: any) => u.message)
    .filter(Boolean);
}

function readFileBytes(file: Blob): Promise<Uint8Array> {
  const anyFile = file as any;
  if (typeof anyFile.arrayBuffer === 'function') {
    return anyFile.arrayBuffer().then((buf: ArrayBuffer) => new Uint8Array(buf));
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error || new Error('file read failed'));
    reader.readAsArrayBuffer(file);
  });
}

async function uploadBytes(svc: any, bytes: Uint8Array, onProgress?: (done: number, total: number) => boolean): Promise<{ fileId: bigint; parts: number } | null> {
  const fileId = randomLong();
  const partSize = 512 * 1024;
  const parts = Math.max(1, Math.ceil(bytes.length / partSize));
  for (let part = 0; part < parts; part += 1) {
    if (onProgress && !onProgress(part, parts)) return null;
    const chunk = bytes.subarray(part * partSize, Math.min(bytes.length, (part + 1) * partSize));
    await svc.callRpc('upload.saveFilePart', { file_id: fileId, file_part: part, bytes: chunk });
  }
  return { fileId, parts };
}

function localMediaInfoOf(file: File): Promise<{ width: number; height: number; duration?: number }> {
  const kind = (file.type || '').startsWith('video/') ? 'video' : 'photo';
  if (kind === 'video') {
    return new Promise((resolve) => {
      const el = document.createElement('video');
      const url = URL.createObjectURL(file);
      el.preload = 'metadata';
      el.onloadedmetadata = () => {
        const info = { width: el.videoWidth, height: el.videoHeight, duration: el.duration };
        URL.revokeObjectURL(url);
        resolve(info);
      };
      el.onerror = () => {
        URL.revokeObjectURL(url);
        resolve({ width: 0, height: 0 });
      };
      el.src = url;
    });
  }
  return new Promise((resolve) => {
    const el = new Image();
    const url = URL.createObjectURL(file);
    el.onload = () => {
      const info = { width: el.naturalWidth, height: el.naturalHeight };
      URL.revokeObjectURL(url);
      resolve(info);
    };
    el.onerror = () => {
      URL.revokeObjectURL(url);
      resolve({ width: 0, height: 0 });
    };
    el.src = url;
  });
}

function inputPeerOf(p: PeerInfo): Record<string, any> {
  return {
    _: p.type === 'user' ? 'inputPeerUser' : p.type === 'channel' ? 'inputPeerChannel' : 'inputPeerChat',
    ...(p.type === 'user' ? { user_id: p.id, access_hash: p.accessHash } : {}),
    ...(p.type === 'channel' ? { channel_id: p.id, access_hash: p.accessHash } : {}),
    ...(p.type === 'chat' ? { chat_id: p.id } : {}),
  };
}

function applyCachedPhotoUrls(s: GramState, msgs: Message[]): void {
  const tgui = s.tgui.current;
  if (!tgui) return;
  const { messages: injected } = injectCachedPhotoUrls(msgs);
  for (const msg of injected) {
    const photo = (msg.media as any)?.photo;
    if (!photo?.sizes) continue;
    const before = ((msgs.find((m) => m.id === msg.id)?.media as any)?.photo?.sizes) || [];
    for (const size of photo.sizes) {
      if (!size.url) continue;
      const prev = before.find((x: any) => x.type === size.type);
      if (prev?.url) continue;
      tgui.dispatch({ type: 'UPDATE_MESSAGE_PHOTO', messageId: msg.id, sizeType: size.type, url: size.url, photoId: String(photo.id ?? '') });
    }
  }
}

function docMediaOf(document: any): Record<string, any> | null {
  if (!document || document.id == null) return null;
  return { _: 'messageMediaDocument', document };
}

function docAltOf(document: any): string {
  const attrs = Array.isArray(document?.attributes) ? document.attributes : [];
  const found = attrs.find((a: any) => (a?._ === 'documentAttributeSticker' || a?._ === 'documentAttributeCustomEmoji') && typeof a.alt === 'string' && a.alt);
  return found ? String(found.alt) : '';
}


type MediaSendEntry = {
  itemId: number;
  messageId: number;
  file: File;
  peer: PeerInfo;
  topicId: number;
  caption: string;
  cancelled: boolean;
  failed: boolean;
  localUrl: string;
  info: { width: number; height: number; duration?: number };
  kind: 'photo' | 'video' | 'voice';
  waveform?: Uint8Array;
};

const pendingMediaSends = new Map<number, MediaSendEntry>();
let mediaSendListenersAttached = false;
let reloadHistory: (() => void) | null = null;

function patchLocalItem(s: GramState, messageId: number, itemId: number, patch: Record<string, any>): void {
  const tgui = s.tgui.current;
  if (!tgui) return;
  tgui.setMessages((tgui.state.messages || []).map((m) => (m.id === messageId && m.localMedia
    ? { ...m, localMedia: { ...m.localMedia, items: m.localMedia.items.map((item) => (item.id === itemId ? { ...item, ...patch } : item)) } }
    : m)));
}

function removeLocalItem(s: GramState, entry: MediaSendEntry, keepUrl = false): void {
  const tgui = s.tgui.current;
  if (!tgui) return;
  pendingMediaSends.delete(entry.itemId);
  if (!keepUrl) {
    try { URL.revokeObjectURL(entry.localUrl); } catch {}
  }
  const next = (tgui.state.messages || [])
    .map((m) => (m.id === entry.messageId && m.localMedia
      ? { ...m, localMedia: { ...m.localMedia, items: m.localMedia.items.filter((item) => item.id !== entry.itemId) } }
      : m))
    .filter((m) => !m.localMedia || m.localMedia.items.length > 0);
  tgui.setMessages(next);
}

function markLocalFailed(s: GramState, entry: MediaSendEntry): void {
  entry.failed = true;
  patchLocalItem(s, entry.messageId, entry.itemId, { failed: true, progress: 0 });
}

function messageFromUpdate(raw: any, topicId: number): Message {
  const replies = parseMessageReplies(raw.replies);
  return {
    id: raw.id,
    fromId: null,
    sender: t(S.SENDER_YOU),
    date: raw.date || Math.floor(Date.now() / 1000),
    message: raw.message || '',
    out: true,
    peerId: null,
    media: raw.media,
    entities: raw.entities,
    groupedId: raw.grouped_id,
    topicId: topicId > 1 ? topicId : undefined,
    reactions: parseServerReactions(raw.reactions),
    ...(replies ? { replies } : {}),
    views: typeof raw.views === 'number' ? raw.views : undefined,
  };
}

async function applyMediaResult(s: GramState, peer: PeerInfo, topicId: number, caption: string, data: any, sentEntries: MediaSendEntry[]): Promise<boolean> {
  const tgui = s.tgui.current;
  if (!tgui) return false;
  const updates = data?.data;
  const realMsgs = newMessagesOf(data);
  histLog.info('[send] media result ' + String(updates?._ || '?') + ' new=' + realMsgs.length + ' peer=' + peer.type + '_' + peer.id);
  let mapped: Message[] = realMsgs.map((raw: any) => messageFromUpdate(raw, topicId));
  if (!mapped.length && updates?._ === 'updateShortSentMessage') {
    mapped = [{
      id: updates.id,
      fromId: null,
      sender: t(S.SENDER_YOU),
      date: updates.date || Math.floor(Date.now() / 1000),
      message: caption,
      out: true,
      peerId: null,
      media: updates.media,
      topicId: topicId > 1 ? topicId : undefined,
    }];
  }
  const peerKey = `${peer.type}_${peer.id}`;
  if (!mapped.length) {
    histLog.warn('[send] media updates unparsed, forcing top history reload peer=' + peerKey);
    const selected = s.selectedPeerRef.current;
    if (selected && `${selected.type}_${selected.id}` === peerKey) {
      const cacheKey = topicCacheKey(peerKey, topicId);
      s.maxFetchedIdRef.current.delete(cacheKey);
      s.historyEndRef.current.delete(peerKey);
      s.historyEndRef.current.delete(cacheKey);
      s.historyInitRef.current.delete(peerKey);
      reloadHistory?.();
    }
    for (const entry of sentEntries) removeLocalItem(s, entry);
    return false;
  }
  const cacheKey = topicCacheKey(peerKey, topicId);
  const current = tgui.state.messages || [];
  tgui.setMessages([...current, ...mapped]);
  tgui.scrollChatToBottom();
  const cached = s.messagesCache.current.get(cacheKey);
  if (Array.isArray(cached)) {
    let list = cached;
    for (const real of mapped) list = insertHistoryMessage(list, real).list;
    await setMessageCache(s, cacheKey, list);
  }
  const last = mapped[mapped.length - 1];
  const lastPreview = last.message || (isVoiceMessage(last.media) ? t(S.VOICE_MESSAGE) : '');
  const updatedDialog = patchDialogByPeer(s, peerKey, (d) => ({
    ...d, topMessage: last.id, lastMsg: lastPreview || d.lastMsg, lastMsgEntities: last.entities, date: last.date, unreadCount: 0,
  }));
  if (updatedDialog) addOrphanedDialog(s, peerKey, updatedDialog);
  for (let i = 0; i < mapped.length; i += 1) {
    const real = mapped[i];
    const entry = sentEntries.length === 1 ? sentEntries[0] : sentEntries[i];
    if (!entry) continue;
    const url = entry.localUrl;
    if (real.media?.photo) {
      const sizes = Array.isArray(real.media.photo.sizes) ? real.media.photo.sizes : [];
      const best = sizes.reduce((a: any, b: any) => ((b?.w || 0) * (b?.h || 0) > (a?.w || 0) * (a?.h || 0) ? b : a), sizes[0] || null);
      if (best?.type) tgui.dispatch({ type: 'UPDATE_MESSAGE_PHOTO', messageId: real.id, sizeType: best.type, url });
    } else if (real.media?.document) {
      tgui.dispatch({ type: 'UPDATE_MESSAGE_DOCUMENT', messageId: real.id, url });
    }
    removeLocalItem(s, entry, true);
  }
  for (const entry of sentEntries.slice(mapped.length)) removeLocalItem(s, entry);
  return true;
}

async function runMediaSend(s: GramState, entries: MediaSendEntry[]): Promise<void> {
  const svc = s.tgService.current;
  const tgui = s.tgui.current;
  if (!svc || !tgui) return;
  const peer = entries[0]?.peer;
  if (!peer) return;
  const inputPeer = inputPeerOf(peer);
  const sent: Array<{ entry: MediaSendEntry; media: any }> = [];
  for (const entry of entries) {
    if (entry.cancelled) {
      removeLocalItem(s, entry);
      continue;
    }
    let bytes: Uint8Array;
    try {
      bytes = await readFileBytes(entry.file);
    } catch {
      markLocalFailed(s, entry);
      continue;
    }
    const mime = entry.file.type || 'application/octet-stream';
    let uploaded: { fileId: bigint; parts: number } | null = null;
    try {
      uploaded = await uploadBytes(svc, bytes, (done, total) => {
        if (entry.cancelled) return false;
        patchLocalItem(s, entry.messageId, entry.itemId, { progress: Math.round((done * 100) / total) });
        return true;
      });
    } catch {
      uploaded = null;
    }
    if (entry.cancelled) {
      removeLocalItem(s, entry);
      continue;
    }
    if (!uploaded) {
      markLocalFailed(s, entry);
      continue;
    }
    patchLocalItem(s, entry.messageId, entry.itemId, { progress: 100 });
    const inputFile = { _: 'inputFile', id: uploaded.fileId, parts: uploaded.parts, name: entry.file.name || 'file', md5_checksum: '' };
    const isVoice = entry.kind === 'voice' || mime.startsWith('audio/');
    const rawMedia = isVoice
      ? {
        _: 'inputMediaUploadedDocument',
        file: inputFile,
        mime_type: mime,
        attributes: [{
          _: 'documentAttributeAudio',
          flags: (1 << 10) | (entry.waveform && entry.waveform.length ? (1 << 2) : 0),
          voice: true,
          duration: Math.max(1, Math.round(entry.info.duration || 1)),
          ...(entry.waveform && entry.waveform.length ? { waveform: entry.waveform } : {}),
        }],
      }
      : mime.startsWith('video/')
      ? {
        _: 'inputMediaUploadedDocument',
        file: inputFile,
        mime_type: mime,
        attributes: [{ _: 'documentAttributeVideo', duration: Math.max(1, Math.round(entry.info.duration || 0)), w: Math.round(entry.info.width || 0), h: Math.round(entry.info.height || 0), supports_streaming: true }],
      }
      : { _: 'inputMediaUploadedPhoto', file: inputFile };
    let media: any;
    try {
      media = await svc.uploadMediaInput(inputPeer, rawMedia);
    } catch (e: any) {
      histLog.warn('[send] uploadMedia failed: ' + String(e?.message || e));
      markLocalFailed(s, entry);
      continue;
    }
    sent.push({ entry, media });
  }
  if (!sent.length) return;
  const caption = sent[0].entry.caption;
  const topicId = sent[0].entry.topicId;
  if (sent.length > 1) {
    try {
      const data = await svc.sendMultiMedia(inputPeer, sent.map((item) => item.media), caption, topicId > 1 ? topicId : undefined);
      await applyMediaResult(s, peer, topicId, caption, data, sent.map((item) => item.entry));
      return;
    } catch (e: any) {
      histLog.warn('[send] album failed (' + String(e?.message || e) + '), falling back to single sends n=' + sent.length);
    }
  }
  for (const item of sent) {
    try {
      const data = await svc.sendMediaInput(inputPeer, item.media, caption, topicId > 1 ? topicId : undefined);
      await applyMediaResult(s, peer, topicId, caption, data, [item.entry]);
    } catch (e: any) {
      histLog.warn('[send] media failed: ' + String(e?.message || e));
      markLocalFailed(s, item.entry);
      tgui.setError(String(e?.message || e));
    }
  }
}

function attachMediaSendListeners(s: GramState): void {
  if (mediaSendListenersAttached) return;
  mediaSendListenersAttached = true;
  window.addEventListener('tg-cancel-media', (e: any) => {
    const entry = pendingMediaSends.get(Number(e?.detail?.itemId));
    if (entry) entry.cancelled = true;
  });
  window.addEventListener('tg-retry-media', (e: any) => {
    const entry = pendingMediaSends.get(Number(e?.detail?.itemId));
    if (!entry || !entry.failed) return;
    entry.failed = false;
    patchLocalItem(s, entry.messageId, entry.itemId, { failed: false, progress: 0 });
    runMediaSend(s, [entry]).catch(() => {});
  });
}

function parseSentUpdates(data: any, optimisticId: number): { sentId: number; sentDate: number; sentMedia: any; newMsgUpdate: any } {  const updates = data?.data;
  let sentId = optimisticId;
  let sentDate = Math.floor(Date.now() / 1000);
  let sentMedia: any = undefined;
  let newMsgUpdate: any = null;
  if (updates?._ === 'updateShortSentMessage') {
    sentId = updates.id || optimisticId;
    sentDate = updates.date || sentDate;
    sentMedia = updates.media;
  } else if ((updates?._ === 'updates' || updates?._ === 'updatesCombined') && Array.isArray(updates.updates)) {
    newMsgUpdate = updates.updates.find((u: any) => u._ === 'updateNewMessage' || u._ === 'updateNewChannelMessage');
    if (newMsgUpdate?.message) {
      sentId = newMsgUpdate.message.id || optimisticId;
      sentDate = newMsgUpdate.message.date || sentDate;
      sentMedia = newMsgUpdate.message.media;
    }
  }
  return { sentId, sentDate, sentMedia, newMsgUpdate };
}

function isRefError(e: any): boolean {
  const msg = String(e?.message || e || '');
  return msg.includes('FILE_REFERENCE_EXPIRED') || msg.includes('INPUT_FETCH_ERROR');
}

async function refreshMediaDoc(s: GramState, stickerDoc: any, refresh: { setId?: string; accessHash?: string; savedGifs?: boolean }): Promise<any | null> {
  try {
    if (refresh.setId != null) {
      const res = await s.tgService.current!.callRpc('messages.getStickerSet', {
        stickerset: { _: 'inputStickerSetID', id: BigInt(refresh.setId), access_hash: BigInt(refresh.accessHash ?? '0') },
        hash: 0,
      });
      const docs = Array.isArray(res?.documents) ? res.documents : [];
      const fresh = docs.find((d: any) => d?.id != null && String(d.id) === String(stickerDoc?.id) && d.file_reference != null);
      if (fresh) {
        histLog.info('[send] refreshed sticker doc id=' + String(stickerDoc?.id));
        return fresh;
      }
      histLog.warn('[send] refresh miss in set id=' + String(stickerDoc?.id) + ' docs=' + docs.length);
    }
    if (refresh.savedGifs) {
      const res = await s.tgService.current!.callRpc('messages.getSavedGifs', { hash: BigInt(0) });
      const docs = Array.isArray(res?.gifs) ? res.gifs : [];
      const fresh = docs.find((d: any) => d?.id != null && String(d.id) === String(stickerDoc?.id) && d.file_reference != null);
      if (fresh) {
        histLog.info('[send] refreshed gif doc id=' + String(stickerDoc?.id));
        return fresh;
      }
      return null;
    }
    {
      const recent = await s.tgService.current!.callRpc('messages.getRecentStickers', { hash: BigInt(0) }).catch(() => null);
      const recentDocs = Array.isArray(recent?.stickers) ? recent.stickers : [];
      const hitRecent = recentDocs.find((d: any) => d?.id != null && String(d.id) === String(stickerDoc?.id) && d.file_reference != null);
      if (hitRecent) {
        histLog.info('[send] refreshed doc from recent id=' + String(stickerDoc?.id));
        return hitRecent;
      }
      const saved = await s.tgService.current!.callRpc('messages.getSavedGifs', { hash: BigInt(0) }).catch(() => null);
      const gifDocs = Array.isArray(saved?.gifs) ? saved.gifs : [];
      const hitGif = gifDocs.find((d: any) => d?.id != null && String(d.id) === String(stickerDoc?.id) && d.file_reference != null);
      if (hitGif) {
        histLog.info('[send] refreshed doc from saved gifs id=' + String(stickerDoc?.id));
        return hitGif;
      }
      histLog.warn('[send] refresh miss recent=' + recentDocs.length + ' gifs=' + gifDocs.length + ' id=' + String(stickerDoc?.id));
    }
  } catch (e: any) {
    histLog.warn('[send] doc refresh failed: ' + (e?.message || String(e)));
  }
  return null;
}

const peerWallpaperInflight = new Set<string>();
let accountWallpapersLoaded = false;
let accountWallpapersInflight = false;
let selfWallpaperChecked = false;
let lastSelfWallpaperKind = '-';

export function wallpaperFetchStatus(s: GramState, peer: PeerInfo): string {
  const peerKey = peer ? `${peer.type}_${peer.id}` : '';
  const st = (s.tgui.current?.state as any) || {};
  const accountN = Array.isArray(st.accountWallpapers) ? st.accountWallpapers.length : -1;
  const peerStored = peerKey && st.peerWallpapers && st.peerWallpapers[peerKey] ? String(st.peerWallpapers[peerKey]._ || '?') : '-';
  return '[wallpaper] status peer=' + peerKey + ' peerStored=' + peerStored + ' accountN=' + accountN + ' self=' + lastSelfWallpaperKind;
}

export async function fetchSelfWallpaper(s: GramState): Promise<void> {
  if (selfWallpaperChecked) return;
  selfWallpaperChecked = true;
  try {
    const res = await s.tgService.current!.callRpc('users.getFullUser', {
      id: { _: 'inputUserSelf' },
    });
    const full = res?.full_user;
    const wall = full && typeof full === 'object' ? (full as any).wallpaper : null;
    lastSelfWallpaperKind = String(wall?._ || '-');
    histLog.info('[wallpaper] self fullType=' + String(full?._ || '?') + ' hasWallpaperField=' + !!wall + ' kind=' + lastSelfWallpaperKind);
  } catch (e: any) {
    histLog.warn('[wallpaper] self full failed: ' + (e?.message || String(e)));
  }
}

export async function fetchAccountWallpapers(s: GramState): Promise<void> {
  if (accountWallpapersLoaded || accountWallpapersInflight) return;
  accountWallpapersInflight = true;
  try {
    const res = await s.tgService.current!.callRpc('account.getWallPapers', { hash: BigInt(0) });
    if (!res || res._ === 'account.wallPapersNotModified') {
      histLog.info('[wallpaper] account list empty kind=' + String(res?._ || 'null'));
      return;
    }
    const list = Array.isArray(res?.wallpapers) ? res.wallpapers : [];
    for (const w of list) {
      const st = w?.settings && typeof w.settings === 'object' ? w.settings : null;
      const colors = st ? [st.background_color, st.second_background_color, st.third_background_color, st.fourth_background_color].filter((c) => c != null).map((c) => String(c)).join(',') : '';
      histLog.info('[wallpaper] account item kind=' + String(w?._) + ' id=' + String(w?.id ?? '') + ' slug=' + String(w?.slug ?? '') + ' default=' + !!w?.default + ' pattern=' + !!w?.pattern + ' dark=' + !!w?.dark + ' doc=' + !!(w?.document && w.document._ !== 'documentEmpty') + ' colors=[' + colors + '] intensity=' + String(st?.intensity ?? '-') + ' rotation=' + String(st?.rotation ?? '-'));
    }
    histLog.info('[wallpaper] account list n=' + list.length);
    accountWallpapersLoaded = true;
    s.tgui.current?.dispatch({ type: 'SET_ACCOUNT_WALLPAPERS', wallpapers: list });
  } catch (e: any) {
    histLog.warn('[wallpaper] account list failed: ' + (e?.message || String(e)));
  } finally {
    accountWallpapersInflight = false;
  }
}

export async function fetchPeerWallpaper(s: GramState, peer: PeerInfo): Promise<void> {
  if (!peer || peer.id === '_debug_' || peer.id === '_settings_') return;
  if (peer.type !== 'user' && peer.type !== 'channel') {
    histLog.info('[wallpaper] skip peer=' + peer.type + '_' + peer.id + ' reason=basic-chat');
    return;
  }
  if (peer.accessHash == null) {
    histLog.info('[wallpaper] skip peer=' + peer.type + '_' + peer.id + ' reason=no-access-hash');
    return;
  }
  const peerKey = `${peer.type}_${peer.id}`;
  if (peerWallpaperInflight.has(peerKey)) return;
  peerWallpaperInflight.add(peerKey);
  const resetGen = s.reactionResetGenRef?.current ?? 0;
  try {
    let wallpaper: any = null;
    let fullType = '?';
    let hasWallpaperField = false;
    let fullData: any = null;
    if (peer.type === 'user') {
      const res = await s.tgService.current!.callRpc('users.getFullUser', {
        id: { _: 'inputUser', user_id: BigInt(peer.id), access_hash: BigInt(peer.accessHash) },
      });
      const full = res?.full_user;
      fullData = full;
      fullType = String(full?._ || '?');
      hasWallpaperField = !!(full && (full as any).wallpaper);
      if (full && full.wallpaper && typeof full.wallpaper === 'object') wallpaper = full.wallpaper;
    } else {
      const res = await s.tgService.current!.callRpc('channels.getFullChannel', {
        channel: { _: 'inputChannel', channel_id: BigInt(peer.id), access_hash: BigInt(peer.accessHash) },
      });
      const full = res?.full_chat;
      fullData = full;
      fullType = String(full?._ || '?');
      hasWallpaperField = !!(full && (full as any).wallpaper);
      if (full && full.wallpaper && typeof full.wallpaper === 'object') wallpaper = full.wallpaper;
    }
    if (peer.type === 'channel' && fullData && (s.reactionResetGenRef?.current ?? 0) === resetGen) applyPeerReactionConfigFromFull(s, peer, fullData);
    if (!wallpaper) {
      histLog.info('[wallpaper] empty peer=' + peerKey + ' fullType=' + fullType + ' hasWallpaperField=' + hasWallpaperField);
      return;
    }
    if (wallpaper._ !== 'wallPaper' && wallpaper._ !== 'wallPaperNoFile') {
      histLog.info('[wallpaper] skip peer=' + peerKey + ' reason=kind:' + String(wallpaper._));
      return;
    }
    const stored = (s.tgui.current?.state as any)?.peerWallpapers?.[peerKey];
    if (wallpaperIdentity(wallpaper) === wallpaperIdentity(stored || null)) {
      histLog.info('[wallpaper] same peer=' + peerKey + ' kind=' + String(wallpaper._));
      return;
    }
    histLog.info('[wallpaper] full peer=' + peerKey + ' kind=' + String(wallpaper._) + ' doc=' + !!(wallpaper.document && wallpaper.document._ !== 'documentEmpty') + ' settings=' + !!wallpaper.settings);
    s.tgui.current?.dispatch({ type: 'SET_PEER_WALLPAPER', peerKey, wallpaper });
  } catch (e: any) {
    histLog.warn('[wallpaper] full fetch failed peer=' + peerKey + ': ' + (e?.message || String(e)));
  } finally {
    peerWallpaperInflight.delete(peerKey);
  }
}

function stripGifInlineMeta(doc: any): any {
  if (!doc || (doc._inlineQueryId === undefined && doc._inlineResultId === undefined)) return doc;
  const { _inlineQueryId, _inlineResultId, ...rest } = doc;
  return rest;
}

async function sendMediaDoc(s: GramState, stickerDoc: any, sticker: boolean, refresh?: { setId?: string; accessHash?: string; savedGifs?: boolean }): Promise<void> {
  const p = s.selectedPeerRef.current;
  if (!p) return;
  const inline = stickerDoc?._inlineQueryId != null && stickerDoc?._inlineResultId != null
    ? { queryId: String(stickerDoc._inlineQueryId), resultId: String(stickerDoc._inlineResultId) }
    : null;
  const cleanDoc = stripGifInlineMeta(stickerDoc);
  if (!stickerDoc || stickerDoc.id == null || (!inline && (stickerDoc.access_hash == null || stickerDoc.file_reference == null))) {
    s.tgui.current!.setError('Document reference expired, reopen the picker');
    return;
  }
  const peerKey = `${p.type}_${p.id}`;
  const topicId = activeTopicId(s, peerKey);
  const cacheKey = topicCacheKey(peerKey, topicId);
  const alt = docAltOf(cleanDoc);
  const optimisticId = -(Date.now() % 1000000) - 1;
  const optimistic: Message = {
    id: optimisticId, fromId: null, sender: t(S.SENDER_YOU),
    date: Math.floor(Date.now() / 1000), message: alt, out: true, peerId: null,
    media: docMediaOf(cleanDoc) as any,
    topicId: topicId > 1 ? topicId : undefined,
  };
  const msgs = [...(s.tgui.current?.state.messages || []), optimistic];
  s.tgui.current!.setMessages(msgs);
  s.tgui.current!.scrollChatToBottom();

  try {
    const inputPeer = inputPeerOf(p);
    let doc = cleanDoc;
    let data: any;
    if (inline) {
      let queryId: bigint;
      try {
        queryId = BigInt(inline.queryId);
      } catch {
        throw new Error('Invalid GIF search result');
      }
      try {
        const replyTo = topicId > 1
          ? { _: 'inputReplyToMessage', flags: 0b1, reply_to_msg_id: topicId, top_msg_id: topicId }
          : undefined;
        const result = await s.tgService.current!.callRpc('messages.sendInlineBotResult', {
          flags: replyTo ? 1 : 0,
          hide_via: true,
          peer: inputPeer,
          ...(replyTo ? { reply_to: replyTo } : {}),
          random_id: randomLong(),
          query_id: queryId,
          id: inline.resultId,
        });
        data = { type: 'messageSent', data: result?.data ?? result };
      } catch (e: any) {
        if (doc.access_hash == null || doc.file_reference == null) throw e;
        histLog.warn('[send] inline gif failed, fallback to media: ' + (e?.message || String(e)));
        data = await s.tgService.current!.sendMedia(inputPeer, doc, sticker, topicId > 1 ? topicId : undefined);
      }
    } else {
      histLog.info('[send] media doc id=' + String(stickerDoc?.id) + ' ref=' + (typeof stickerDoc?.file_reference === 'string' ? 'hex:' + String(stickerDoc.file_reference.length) : 'bin:' + String(stickerDoc?.file_reference?.length ?? 0)) + ' set=' + String(refresh?.setId ?? 'none'));
      try {
        data = await s.tgService.current!.sendMedia(inputPeer, doc, sticker, topicId > 1 ? topicId : undefined);
      } catch (e: any) {
        if (!isRefError(e) || !refresh) throw e;
        histLog.warn('[send] stale file reference, refreshing doc id=' + String(stickerDoc?.id));
        const fresh = await refreshMediaDoc(s, stickerDoc, refresh);
        if (!fresh) throw e;
        doc = fresh;
        data = await s.tgService.current!.sendMedia(inputPeer, doc, sticker, topicId > 1 ? topicId : undefined);
      }
    }
    addLog(s, t(S.LOG_MESSAGE_SENT));
    const { sentId, sentDate, sentMedia, newMsgUpdate } = parseSentUpdates(data, optimisticId);
    const sentMsg = newMsgUpdate?.message;
    if (!sentMsg) histLog.warn('[send] updates without new-message, keeping optimistic id peer=', peerKey);
    const realMsg: Message = { id: sentId, fromId: null, sender: t(S.SENDER_YOU), date: sentDate, message: sentMsg?.message ?? alt, out: true, peerId: null, media: sentMedia ?? optimistic.media, entities: sentMsg?.entities, groupedId: sentMsg?.grouped_id, topicId: topicId > 1 ? topicId : undefined, reactions: parseServerReactions(sentMsg?.reactions), views: typeof sentMsg?.views === 'number' ? sentMsg.views : undefined };
    const updatedMsgs = (s.tgui.current?.state.messages || []).map(m => m.id === optimisticId ? realMsg : m);
    s.tgui.current!.setMessages(updatedMsgs);
    s.tgui.current?.scrollChatToBottom();
    try {
      const downloadDoc = inline && realMsg.media?.document && realMsg.media.document._ !== 'documentEmpty'
        ? realMsg.media.document
        : doc;
      window.dispatchEvent(new CustomEvent('tg-download-document', { detail: { document: downloadDoc, messageId: sentId, priority: 1 } }));
    } catch {}
    const cached = s.messagesCache.current.get(cacheKey);
    if (Array.isArray(cached)) {
      const filtered = cached.filter(c => c.id !== optimisticId && c.id !== sentId);
      await setMessageCache(s, cacheKey, insertHistoryMessage(filtered, realMsg).list);
    } else {
      await setMessageCache(s, cacheKey, [realMsg]);
    }
    const updatedDialog = patchDialogByPeer(s, peerKey, (d) => ({
      ...d, topMessage: sentId, lastMsg: realMsg.message, lastMsgEntities: sentMsg?.entities, date: sentDate, unreadCount: 0,
    }));
    if (updatedDialog) addOrphanedDialog(s, peerKey, updatedDialog);
  } catch (e: any) {
    const filtered = (s.tgui.current?.state.messages || []).filter(m => m.id !== optimisticId);
    s.tgui.current!.setMessages(filtered);
    s.tgui.current!.setError(e.message);
  }
}

export function createCallbacks(
  s: GramState,
  getCallbacks: () => TelegramUICallbacks,
): Partial<TelegramUICallbacks> {
  reloadHistory = () => getCallbacks().loadHistory();
  return {
    sendMessage: async (text: string, entities?: CustomEmojiEntity[]) => {
      const p = s.selectedPeerRef.current;
      if (!p) return;
      const peerKey = `${p.type}_${p.id}`;
      const topicId = activeTopicId(s, peerKey);
      const cacheKey = topicCacheKey(peerKey, topicId);
      const optimisticId = -(Date.now() % 1000000) - 1;
      const uiEntities = entities && entities.length > 0
        ? entities.map((e) => ({ ...e, _: 'messageEntityCustomEmoji' }))
        : undefined;
      const optimistic: Message = {
        id: optimisticId, fromId: null, sender: t(S.SENDER_YOU),
        date: Math.floor(Date.now() / 1000), message: text, out: true, peerId: null,
        topicId: topicId > 1 ? topicId : undefined,
        ...(uiEntities ? { entities: uiEntities } : {}),
      };
      const msgs = [...(s.tgui.current?.state.messages || []), optimistic];
      s.tgui.current!.setMessages(msgs);
      s.tgui.current!.scrollChatToBottom();

      try {
        const inputPeer = inputPeerOf(p);
        const data = await s.tgService.current!.sendMessage(text, inputPeer, entities, topicId > 1 ? topicId : undefined);
        addLog(s, t(S.LOG_MESSAGE_SENT));
        const { sentId, sentDate, sentMedia, newMsgUpdate } = parseSentUpdates(data, optimisticId);
        const sentMsg = newMsgUpdate?.message;
        if (!sentMsg) histLog.warn('[send] updates without new-message, keeping optimistic id peer=', peerKey);
        const realMsg: Message = { id: sentId, fromId: null, sender: t(S.SENDER_YOU), date: sentDate, message: text, out: true, peerId: null, media: sentMedia, entities: sentMsg?.entities ?? uiEntities, groupedId: sentMsg?.grouped_id, topicId: topicId > 1 ? topicId : undefined, reactions: parseServerReactions(sentMsg?.reactions), views: typeof sentMsg?.views === 'number' ? sentMsg.views : undefined };
        const updatedMsgs = (s.tgui.current?.state.messages || []).map(p => p.id === optimisticId ? realMsg : p);
        s.tgui.current!.setMessages(updatedMsgs);
        s.tgui.current?.scrollChatToBottom();
        try {
          const emojiIds = (realMsg.entities || []).filter((e: any) => e?._ === 'messageEntityCustomEmoji' && e.document_id != null).map((e: any) => String(e.document_id));
          if (emojiIds.length > 0) {
            window.dispatchEvent(new CustomEvent('tg-fetch-custom-emoji', { detail: { ids: emojiIds } }));
          }
        } catch {}
        const cached = s.messagesCache.current.get(cacheKey);
        if (Array.isArray(cached)) {
          const filtered = cached.filter(c => c.id !== optimisticId && c.id !== sentId);
          await setMessageCache(s, cacheKey, insertHistoryMessage(filtered, realMsg).list);
        } else {
          await setMessageCache(s, cacheKey, [realMsg]);
        }
        const updatedDialog = patchDialogByPeer(s, peerKey, (d) => ({
          ...d, topMessage: sentId, lastMsg: text, lastMsgEntities: sentMsg?.entities, date: sentDate, unreadCount: 0,
        }));
        if (updatedDialog) addOrphanedDialog(s, peerKey, updatedDialog);
      } catch (e: any) {
        const filtered = (s.tgui.current?.state.messages || []).filter(p => p.id !== optimisticId);
        s.tgui.current!.setMessages(filtered);
        s.tgui.current!.setError(e.message);
      }
    },
    sendStoryReply: async (peer: PeerInfo, storyId: number, text: string) => {
      const svc = s.tgService.current;
      if (!svc) throw new Error('not connected');
      await svc.sendMessage(text, inputPeerOf(peer), undefined, undefined, storyId);
    },
    sendStoryReaction: async (peer: PeerInfo, storyId: number, emoticon: string) => {
      const svc = s.tgService.current;
      if (!svc) throw new Error('not connected');
      await svc.callRpc('stories.sendReaction', { peer: inputPeerOf(peer), story_id: storyId, reaction: { _: 'reactionEmoji', emoticon } });
    },
    sendStory: async (file: File) => {
      const svc = s.tgService.current;
      if (!svc) throw new Error('not connected');
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (!bytes.length) throw new Error('empty file');
      const uploaded = await uploadBytes(svc, bytes);
      if (!uploaded) throw new Error('upload failed');
      const inputFile = { _: 'inputFile', id: uploaded.fileId, parts: uploaded.parts, name: file.name || 'story', md5_checksum: '' };
      const mime = file.type || 'application/octet-stream';
      let rawMedia: any;
      if (mime.startsWith('video/')) {
        const meta = await videoMetaOf(file);
        rawMedia = {
          _: 'inputMediaUploadedDocument',
          file: inputFile,
          mime_type: mime,
          attributes: [{ _: 'documentAttributeVideo', duration: Math.max(1, Math.round(meta.duration)), w: Math.round(meta.width), h: Math.round(meta.height), supports_streaming: true }],
        };
      } else {
        rawMedia = { _: 'inputMediaUploadedPhoto', file: inputFile };
      }
      const media = await svc.uploadMediaInput({ _: 'inputPeerSelf' }, rawMedia);
      await svc.callRpc('stories.sendStory', {
        peer: { _: 'inputPeerSelf' },
        media,
        privacy_rules: [{ _: 'inputPrivacyValueAllowAll' }],
        random_id: randomLong(),
        period: 86400,
      });
      await fetchStories(s, { force: true });
    },
    sendMediaFiles: async (files: File[], caption: string) => {
      const p = s.selectedPeerRef.current;
      const tgui = s.tgui.current;
      if (!p || !tgui) return;
      const list = (files || []).slice(0, 10);
      if (!list.length) return;
      const peerKey = `${p.type}_${p.id}`;
      const topicId = activeTopicId(s, peerKey);
      const messageId = -(Date.now() % 1000000) - 1;
      const entries: MediaSendEntry[] = [];
      const items: LocalMediaItem[] = [];
      try {
        for (let i = 0; i < list.length; i += 1) {
          const file = list[i];
          const info = await localMediaInfoOf(file);
          const itemId = messageId - 1 - i * 7;
          const localUrl = URL.createObjectURL(file);
          const kind: MediaSendEntry['kind'] = (file.type || '').startsWith('video/') ? 'video' : 'photo';
          const entry: MediaSendEntry = { itemId, messageId, file, peer: p, topicId, caption, cancelled: false, failed: false, localUrl, info, kind };
          entries.push(entry);
          pendingMediaSends.set(itemId, entry);
          items.push({ id: itemId, url: localUrl, kind, width: info.width, height: info.height, duration: info.duration, progress: 0 });
        }
      } catch (e: any) {
        histLog.warn('[send] media prepare failed: ' + String(e?.message || e));
        tgui.setError(String(e?.message || e));
        return;
      }
      const optimistic: Message = {
        id: messageId,
        fromId: null,
        sender: t(S.SENDER_YOU),
        date: Math.floor(Date.now() / 1000),
        message: caption,
        out: true,
        peerId: null,
        localMedia: { items },
        topicId: topicId > 1 ? topicId : undefined,
      };
      tgui.setMessages([...(tgui.state.messages || []), optimistic]);
      tgui.scrollChatToBottom();
      attachMediaSendListeners(s);
      await runMediaSend(s, entries);
    },
    sendVoice: async (voice) => {
      const p = s.selectedPeerRef.current;
      const tgui = s.tgui.current;
      if (!p || !tgui) return;
      const blob = voice?.blob;
      if (!blob || blob.size === 0) throw new Error('voice message is empty');
      const seconds = Math.max(1, Math.min(120, Math.round(Number(voice.seconds) || 1)));
      const mime = String(voice.mimeType || blob.type || 'audio/ogg').split(';')[0].trim().toLowerCase() || 'audio/ogg';
      const ext = mime.includes('ogg') ? 'ogg' : mime.includes('mp4') ? 'm4a' : mime.includes('mpeg') ? 'mp3' : mime.includes('webm') ? 'webm' : 'ogg';
      const file = new File([blob], 'voice.' + ext, { type: mime });
      const peerKey = `${p.type}_${p.id}`;
      const topicId = activeTopicId(s, peerKey);
      const messageId = -(Date.now() % 1000000) - 1;
      const itemId = messageId - 1;
      const localUrl = URL.createObjectURL(file);
      const waveform = Array.isArray(voice.waveform) && voice.waveform.length > 0 ? encodeWaveformBytes(voice.waveform) : undefined;
      const entry: MediaSendEntry = {
        itemId, messageId, file, peer: p, topicId, caption: '', cancelled: false, failed: false, localUrl,
        info: { width: 0, height: 0, duration: seconds }, kind: 'voice', waveform,
      };
      pendingMediaSends.set(itemId, entry);
      const optimistic: Message = {
        id: messageId,
        fromId: null,
        sender: t(S.SENDER_YOU),
        date: Math.floor(Date.now() / 1000),
        message: '',
        out: true,
        peerId: null,
        localMedia: { items: [{ id: itemId, url: localUrl, kind: 'voice', width: 0, height: 0, duration: seconds, progress: 0 }] },
        topicId: topicId > 1 ? topicId : undefined,
      };
      tgui.setMessages([...(tgui.state.messages || []), optimistic]);
      tgui.scrollChatToBottom();
      attachMediaSendListeners(s);
      await runMediaSend(s, [entry]);
    },
    markStoriesRead: (peer: PeerInfo, maxId: number) => {
      const svc = s.tgService.current;
      if (!svc) return;
      svc.callRpc('stories.readStories', { peer: inputPeerOf(peer), max_id: maxId }).catch((e: any) => {
        histLog.warn('[stories] readStories failed: ' + (e?.message || e));
      });
    },
    incrementStoryViews: (peer: PeerInfo, storyIds: number[]) => {
      const svc = s.tgService.current;
      if (!svc) return;
      svc.callRpc('stories.incrementStoryViews', { peer: inputPeerOf(peer), id: storyIds }).catch((e: any) => {
        histLog.warn('[stories] incrementStoryViews failed: ' + (e?.message || e));
      });
    },
    downloadStoryMedia: async (media: any, key: string) => {
      const svc = s.tgService.current;
      if (!svc) throw new Error('not connected');
      const probe = document.createElement('video');
      const canPlay = (codec: string) => probe.canPlayType(`video/mp4; codecs="${codec}"`) !== '';
      const candidates = orderStoryVideoDocuments(media, canPlay);
      const urlsMax = 12;
      const publish = (bytes: any, mime: string, cacheSource?: string) => {
        const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
        const urls = s.storyMediaUrlsRef.current;
        const prev = urls.get(key);
        if (prev) URL.revokeObjectURL(prev);
        urls.delete(key);
        urls.set(key, url);
        while (urls.size > urlsMax) {
          const oldest = urls.keys().next().value as string | undefined;
          if (oldest === undefined || oldest === key) break;
          const oldUrl = urls.get(oldest);
          urls.delete(oldest);
          if (oldUrl) URL.revokeObjectURL(oldUrl);
        }
        s.tgui.current?.dispatch({ type: 'UPDATE_MESSAGE_DOCUMENT', messageId: key, url, cacheSource });
      };
      let lastCodec = '';
      let lastError: any = null;
      let sawUnsupported = false;
      let hevcFallback: { bytes: any; mime: string; cacheSource?: string } | null = null;
      for (const doc of candidates) {
        const alreadyDetached = detachedPaths(doc);
        if (alreadyDetached.length) storyLog.warn('[stories] media document detached before download key=' + key + ' doc=' + String(doc?.id ?? '') + ' ' + alreadyDetached.join(' '));
        let result: any;
        try {
          result = await svc.downloadFile({ document: doc }, { priority: 32 });
        } catch (e: any) {
          lastError = e;
          storyLog.warn('[stories] media candidate failed key=' + key + ' doc=' + String(doc?.id ?? '') + ' err=' + String(e?.message || e) + ' detached=' + detachedPaths(doc).join(' '));
          continue;
        }
        if (!result?.bytes?.byteLength) {
          lastError = new Error('empty story media');
          continue;
        }
        const mime = String(doc?.mime_type || 'application/octet-stream');
        const codec = mime.startsWith('video/') ? sniffMp4VideoCodec(result.bytes) : '';
        const playable = !codec || canPlay(codec);
        storyLog.info('[stories] media candidate codec=' + (codec || '?') + ' playable=' + playable + ' mime=' + mime + ' key=' + key + ' doc=' + String(doc?.id ?? ''));
        if (codec) lastCodec = codec;
        if (!playable) {
          sawUnsupported = true;
          if (codec === 'hvc1' || codec === 'hev1') {
            hevcFallback = { bytes: result.bytes, mime, cacheSource: result.cacheSource };
          }
          continue;
        }
        publish(result.bytes, mime, result.cacheSource);
        return { codec };
      }
      if (hevcFallback) {
        publish(hevcFallback.bytes, hevcFallback.mime, hevcFallback.cacheSource);
        return { unsupported: true, codec: lastCodec, hevc: true };
      }
      if (sawUnsupported) return { unsupported: true, codec: lastCodec };
      throw lastError || new Error('story media download failed');
    },
    ensureHevcDecoder: () => ensureHevcWasm(),
    storyVideoStreamUrl: (media: any, key: string, candidateIndex = 0) => {
      const probe = document.createElement('video');
      const canPlay = (codec: string) => probe.canPlayType(`video/mp4; codecs="${codec}"`) !== '';
      const doc = orderStoryVideoDocuments(media, canPlay)[candidateIndex] || null;
      if (!doc) return null;
      const url = storyStreamUrl(doc, key);
      if (!url) {
        const hasSw = typeof navigator !== 'undefined' && 'serviceWorker' in navigator;
        storyLog.warn('[stories] stream url unavailable key=' + key + ' doc=' + String(doc?.id ?? '') + ' swApi=' + hasSw + ' controller=' + (hasSw ? String(!!navigator.serviceWorker.controller) : 'n/a'));
        void ensureStoryStreaming(s).catch(() => {});
      }
      return url;
    },
    ensureStoryStream: async () => {
      await ensureStoryStreaming(s, 2500);
    },
    refreshStoryMedia: async (peer: PeerInfo, storyId: number) => {
      const svc = s.tgService.current;
      if (!svc) throw new Error('not connected');
      const raw = await svc.callRpc('stories.getStoriesByID', { peer: inputPeerOf(peer), id: [storyId] });
      const rawItem = Array.isArray(raw?.stories) ? raw.stories.find((it: any) => it?.id === storyId) : null;
      const item = storyItemFromRaw(rawItem);
      if (!item) throw new Error('story media not found');
      s.tgui.current?.dispatch({ type: 'UPDATE_STORY_ITEM', peerKey: `${peer.type}_${peer.id}`, storyId, item });
    },
    refreshPeerStories: async (peer: PeerInfo) => {
      const svc = s.tgService.current;
      const tgui = s.tgui.current;
      if (!svc || !tgui) throw new Error('not connected');
      const raw = await svc.callRpc('stories.getPeerStories', { peer: inputPeerOf(peer) });
      const fresh = storiesFromAllStories(
        { _: 'stories.allStories', peer_stories: raw?.stories ? [raw.stories] : [], users: raw?.users || [], chats: raw?.chats || [] },
        tgui.state.selfUserId || '',
      );
      if (!fresh[0]) throw new Error('peer stories not found');
      const key = `${peer.type}_${peer.id}`;
      const current = tgui.state.stories || [];
      const existingEntry = current.find((entry) => `${entry.peer.type}_${entry.peer.id}` === key);
      const freshEntry = existingEntry?.hidden && !fresh[0].hidden ? { ...fresh[0], hidden: true } : fresh[0];
      const exists = !!existingEntry;
      const next = exists
        ? current.map((entry) => (`${entry.peer.type}_${entry.peer.id}` === key ? freshEntry : entry))
        : [freshEntry, ...current];
      tgui.setStories(next);
      saveStoriesCache(next);
    },
    sendSticker: async (stickerDoc: any, setId?: string, accessHash?: string) => {
      await sendMediaDoc(s, stickerDoc, true, { setId: setId != null ? String(setId) : undefined, accessHash: String(accessHash ?? '0') });
    },
    sendGif: async (gifDoc: any) => {
      await sendMediaDoc(s, gifDoc, false, { savedGifs: true });
    },
    selectFolder: async (folderId: number) => {
      const filters = s.tgui.current?.state.dialogFilters || [];
      const filter = filters.find(f => f.id === folderId);
      if (filter && !filter.excludeArchived && !s.archiveLoadedRef.current) {
        await loadArchiveDialogs(s, false);
      }
    },
    reorderFolders: async (order: number[]) => {
      const svc = s.tgService.current;
      const previous = [...(s.dialogFiltersRef?.current?.length ? s.dialogFiltersRef.current : (s.tgui.current?.state.dialogFilters || []))];
      if (previous.length === 0) return;
      const byId = new Map(previous.map(f => [f.id, f]));
      const next: DialogFilterInfo[] = [];
      for (const id of order) {
        const filter = byId.get(Number(id));
        if (!filter) continue;
        next.push(filter);
        byId.delete(filter.id);
      }
      for (const filter of previous) {
        if (byId.has(filter.id)) next.push(filter);
      }
      if (s.dialogFiltersRef) s.dialogFiltersRef.current = next;
      s.tgui.current?.dispatch?.({ type: 'SET_DIALOG_FILTERS', filters: next });
      if (!svc) return;
      try {
        await svc.callRpc('messages.updateDialogFiltersOrder', { order: next.map(f => f.id) });
      } catch (e: any) {
        if (s.dialogFiltersRef) s.dialogFiltersRef.current = previous;
        s.tgui.current?.dispatch?.({ type: 'SET_DIALOG_FILTERS', filters: previous });
        s.tgui.current?.setError(e?.message || String(e));
        histLog.warn('[folders] reorder failed: ' + (e?.message || String(e)));
      }
    },
    loadHistory: async () => {
      const p = s.selectedPeerRef.current;
      if (!p || p.id === '_debug_' || p.id === '_settings_') return;
      const peerKey = `${p.type}_${p.id}`;
      const topicId = activeTopicId(s, peerKey);
      const cacheKey = topicCacheKey(peerKey, topicId);
      if (s.loadingHistoryRef.current.has(cacheKey)) return;
      let existing: Message[] = [];
      const _cached = s.messagesCache.current.get(cacheKey);
      if (Array.isArray(_cached)) existing = _cached;
      let maxId = s.maxFetchedIdRef.current.get(cacheKey) || 0;
      let staleCache = false;
      const dialog = findDialog(s, peerKey);
      if (!p.forum && topicId === 0 && dialog && typeof dialog.topMessage === 'number' && dialog.topMessage > 0) {
        const maxCached = existing.length ? Math.max(...existing.map(m => Number(m.id) || 0)) : 0;
        if (maxCached > 0 && dialog.topMessage > maxCached) {
          histLog.info('[history] stale cache detected peer=', peerKey, 'maxCached=', maxCached, 'topMessage=', dialog.topMessage, 'forcing refresh');
          maxId = 0;
          staleCache = true;
          s.historyEndRef.current.delete(cacheKey);
          s.historyEndRef.current.delete(peerKey);
        }
      }
      if (s.historyEndRef.current.has(cacheKey)) {
        histLog.info('[history] end reached, skip fetch peer=', peerKey);
        const done = s.messagesCache.current.get(cacheKey);
        const shown = s.tgui.current?.state.messages;
        if (Array.isArray(done) && done.length > 0 && (!Array.isArray(shown) || shown.length === 0)) {
          s.tgui.current!.dispatch({ type: 'SET_MESSAGES', messages: done });
        }
        return;
      }
      s.loadingHistoryRef.current.add(cacheKey);
      histLog.info('[history] load start peer=', cacheKey, 'maxId=', maxId);
      s.tgui.current!.setLoadingMessages(true);
      try {
        const count = maxId === 0
          ? Math.ceil((document.getElementById('tg-msg-list-content')?.clientHeight || window.innerHeight) / 60) + 5
          : 50;
        const data = await withTimeout(
          s.tgService.current!.fetchHistory(p, count, maxId, topicId > 1 ? topicId : undefined),
          30000,
          'messages.getHistory',
        );
        histLog.info('[history] fetched peer=', peerKey, 'msgs=', data?.messages?.length ?? 'null');
        const mediaDcs = new Set<number>();
        for (const msg of data?.messages || []) {
          const dc = Number(msg?.media?.document?.dc_id || 0);
          if (dc > 0) mediaDcs.add(dc);
        }
        if (mediaDcs.size > 0) {
          void s.tgService.current!.warmDownloadDcs?.([...mediaDcs].slice(0, 8))?.catch(() => {});
        }
        if (data) {
          if (data.users && Array.isArray(data.users)) {
            for (const user of data.users) {
              if (user && user.id) {
                const uid = user.id.toString();
                const name = [user.first_name, user.last_name].filter(Boolean).join(' ') || user.username || '';
                if (name) s.userNameMap.current.set(uid, name);
              }
            }
          }
          if (data.chats && Array.isArray(data.chats)) {
            for (const chat of data.chats) {
              if (chat && chat.id) {
                const cid = chat.id.toString();
                const type = chat._ === 'channel' ? 'channel' : 'chat';
                s.peerInfoMap.current.set(`${type}_${cid}`, {
                  title: chat.title,
                  username: chat.username,
                });
              }
            }
          }
        }
        const resolveSenderName = (fromId: any, existingSender?: string): string => {
          if (existingSender && existingSender !== t(S.SENDER_USER)) return existingSender;
          if (fromId && typeof fromId === 'object') {
            if (fromId._ === 'peerUser') {
              const uid = fromId.user_id?.toString() || '';
              return s.userNameMap.current.get(uid) || `${t(S.SENDER_USER)} ${uid}`;
            }
            if (fromId._ === 'peerChannel') {
              const cid = fromId.channel_id?.toString() || '';
              const pinfo = s.peerInfoMap.current.get(`channel_${cid}`);
              return pinfo?.title || pinfo?.username || cid || t(S.SENDER_USER);
            }
            if (fromId._ === 'peerChat') {
              const cid = fromId.chat_id?.toString() || '';
              const pinfo = s.peerInfoMap.current.get(`chat_${cid}`);
              return pinfo?.title || cid || t(S.SENDER_USER);
            }
            const fallbackId = fromId.user_id?.toString() || fromId.channel_id?.toString() || fromId.chat_id?.toString() || '';
            return s.userNameMap.current.get(fallbackId) || `${t(S.SENDER_USER)} ${fallbackId}`;
          }
          if (fromId) return s.userNameMap.current.get(String(fromId)) || `${t(S.SENDER_USER)} ${fromId}`;
          return t(S.SENDER_USER);
        };
        if (data?.messages) {
          for (const raw of data.messages) {
            if (!(raw.message || '').length) {
              histLog.debug('[hist-dbg] empty-text msg id=' + raw.id, JSON.stringify(raw).slice(0, 12000));
            }
          }
          const commentThreadId = topicId > 1
            && s.selectedTopicRef.current?.kind === 'comments'
            && s.selectedTopicRef.current.peerKey === peerKey
            ? topicId
            : 0;
          const msgs = data.messages.map((m: any) => {
            const mappedTopic = topicIdOfRaw(m) || (commentThreadId > 1 ? commentThreadId : 0);
            const parsedReplies = parseMessageReplies(m.replies);
            const replies = parsedReplies ? hydrateMessageReplies(parsedReplies, data.users, data.chats) : undefined;
            return {
              id: m.id || 0, fromId: m.from_id,
              sender: resolveSenderName(m.from_id, m.sender),
              date: m.date || 0, message: m.message || '',
              out: !!m.out, peerId: null, media: m.media, action: m.action, entities: m.entities,
              replyToMsgId: repliedMsgIdOfRaw(m) || undefined,
              topicId: mappedTopic || undefined,
              replyMarkup: (m as any).reply_markup,
              richMessage: (m as any).rich_message,
              groupedId: m.grouped_id, fwdFrom: m.fwd_from,
              reactions: parseServerReactions(m.reactions),
              ...(replies ? { replies } : {}),
              views: typeof m.views === 'number' ? m.views : undefined,
              ...resolveFwdHeader(s, m.fwd_from, data.users, data.chats),
            };
          }).reverse();
          const freshThreadMsgs = commentThreadId > 1
            ? msgs.filter((m: Message) => Number(m.id) !== commentThreadId)
            : msgs;
          let result: Message[];
          const live = s.messagesCache.current.get(cacheKey);
          const liveList: Message[] = Array.isArray(live) ? live : [];
          const freshMaxId = msgs.reduce((mx: number, m: Message) => Math.max(mx, Number(m.id) || 0), 0);
          const current: Message[] = staleCache && msgs.length > 0
            ? liveList.filter(m => (Number(m.id) || 0) > freshMaxId)
            : liveList;
          const currentIds = new Set(current.map(m => Number(m.id) || 0));
          const addedFresh = freshThreadMsgs.filter((m: Message) => !currentIds.has(Number(m.id) || 0)).length;
          if (freshThreadMsgs.length === 0 || (maxId > 0 && addedFresh === 0)) {
            s.historyEndRef.current.add(cacheKey);
          }
          if (freshThreadMsgs.length === 0 && maxId === 0) {
            if (current.length === 0) {
              await setMessageCache(s, cacheKey, []);
              s.maxFetchedIdRef.current.delete(cacheKey);
            }
            result = current;
          } else {
            const merged = mergeHistoryMessages(msgs, current).map(m => {
              const name = resolveSenderName(m.fromId, m.sender);
              return name === m.sender ? m : { ...m, sender: name };
            });
            await setMessageCache(s, cacheKey, merged);
            const pagingMsgs = commentThreadId > 1
              ? merged.filter((m: Message) => Number(m.id) !== commentThreadId)
              : merged;
            const minId = minPositiveHistoryId(pagingMsgs);
            if (minId > 0) {
              s.maxFetchedIdRef.current.set(cacheKey, minId);
            } else {
              s.maxFetchedIdRef.current.delete(cacheKey);
            }
            result = merged;
            const uniqIds = new Set(merged.map(m => Number(m.id))).size;
            const log = getLogger('gram-browser');
            log.debug(`[msgs] merged ${peerKey} n=${merged.length} uniq=${uniqIds} ids=[${merged.map(m => m.id).join(',')}]`);
            log.debug(`[msgs] texts ${peerKey} ` + merged.map(m => `${m.id}:len=${m.message?.length ?? 0}:${JSON.stringify(String(m.message || '').slice(0, 24))}`).join(' | '));
          }
          if (s.selectedPeerRef.current?.id === p.id && s.selectedPeerRef.current?.type === p.type && activeTopicId(s, peerKey) === topicId) {
            injectCachedDocumentSources(s, result);
            const { messages: injectedMsgs, cachedIds } = injectCachedPhotoUrls(result);
            const cachedSources: Record<number, string> = {};
            for (const msgId of cachedIds) cachedSources[msgId] = 'memory';
            s.tgui.current!.dispatch({ type: 'SET_MESSAGES', messages: injectedMsgs, photoSources: cachedSources });
            try {
              s.tgui.current!.dispatch({ type: 'CLEAR_BUTTON_INACTIVE', messageIds: result.map(m => m.id) });
            } catch {}
            void prefetchPhotoCaches(s, result).then(() => {
              if (s.selectedPeerRef.current?.id === p.id && s.selectedPeerRef.current?.type === p.type && activeTopicId(s, peerKey) === topicId) {
                applyCachedPhotoUrls(s, result);
              }
            }).catch(() => {});
          }
        } else if (!data) {
          addLog(s, tpl(S.LOG_HISTORY_NO_DATA, { peerKey }));
        } else {
          addLog(s, tpl(S.LOG_HISTORY_NO_MSGS, { peerKey }));
        }
        if (!s.historyInitRef.current.has(cacheKey)) {
          s.historyInitRef.current.add(cacheKey);
        }
      } catch (e: any) {
        histLog.error('[history] FAILED peer=', peerKey, 'error=', e?.message || e);
        addLog(s, tpl(S.LOG_HISTORY_FAILED, { error: e?.message ?? String(e), peerKey }));
      } finally {
        s.loadingHistoryRef.current.delete(cacheKey);
        const curPeer = s.selectedPeerRef.current;
        if (curPeer?.id === p.id && curPeer?.type === p.type && activeTopicId(s, peerKey) === topicId) {
          s.tgui.current!.setLoadingMessages(false);
          attachScrollRead(s);
          requestAnimationFrame(() => {
            const nowPeer = s.selectedPeerRef.current;
            if (!nowPeer || nowPeer.id !== p.id || nowPeer.type !== p.type || activeTopicId(s, peerKey) !== topicId) return;
            const maxId = getMaxLoadedMsgId(s);
            if (maxId > 0 && topicId > 1) {
              const prev = s.readTopicMap?.current.get(cacheKey) || 0;
              if (maxId > prev) {
                s.readTopicMap?.current.set(cacheKey, maxId);
                s.tgService.current?.readDiscussion(nowPeer, topicId, maxId).catch(() => {});
              }
            } else if (maxId > 0) {
              const prev = s.readInboxMap.current.get(peerKey) || 0;
              applyReadReceipt(s, peerKey, maxId);
              if (maxId > prev) s.tgService.current?.readHistory(nowPeer, maxId).catch(() => {});
            }
          });
        }
      }
    },
    selectPeer: (peer: PeerInfo, topic?: SelectedTopic | null) => {
      cancelScrollRead(s);
      const prevPeer = s.selectedPeerRef.current;
      if (prevPeer) {
        const prevKey = `${prevPeer.type}_${prevPeer.id}`;
        saveScrollPosition(s, topicCacheKey(prevKey, activeTopicId(s, prevKey)));
      }
      const noCache = isNoDialogsCache();
      s.tgService.current?.cancelPhotoDownloads().catch(() => {});
      s.cancelDocumentDownloads();
      try {
        s.tgui.current?.dispatch({ type: 'CLEAR_BUTTON_INACTIVE' });
      } catch {}
      const peerKey = `${peer.type}_${peer.id}`;
      const thread = topic && topic.peerKey === peerKey ? topic : null;
      s.selectedPeerRef.current = peer;
      s.selectedTopicRef.current = thread;
      const typingNow = getTypingStr(peerKey, peer.type, s.typingMap?.current || new Map());
      s.lastHeaderTyping.current = typingNow;
      s.tgui.current?.setTypingText(typingNow);
      if (thread) {
        const threadKey = topicCacheKey(peerKey, thread.topicId);
        const savedThreadRestore = s.scrollRestoreRef.current.get(threadKey);
        s.tgui.current?.setScrollRestore(savedThreadRestore != null ? String(savedThreadRestore) : null);
        void fetchPeerWallpaper(s, peer);
        if (peer.type === 'chat') void fetchPeerReactionConfig(s, peer);
        void fetchAccountWallpapers(s);
        void fetchSelfWallpaper(s);
        const cached = noCache ? null : s.messagesCache.current.get(threadKey);
        const rawMsgs = Array.isArray(cached) ? cached : [];
        prefetchPhotoCaches(s, rawMsgs).catch(() => {});
        injectCachedDocumentSources(s, rawMsgs);
        const { messages: cachedMsgs, cachedIds } = injectCachedPhotoUrls(rawMsgs);
        const cachedSources: Record<number, string> = {};
        for (const msgId of cachedIds) cachedSources[msgId] = 'memory';
        s.tgui.current!.dispatch({ type: 'SET_MESSAGES', messages: cachedMsgs, photoSources: cachedSources });
        if (!s.historyEndRef.current.has(threadKey)) {
          s.tgui.current!.setLoadingMessages(true);
          getCallbacks().loadHistory();
        } else {
          s.tgui.current!.setLoadingMessages(false);
        }
        requestAnimationFrame(() => attachScrollRead(s));
        return;
      }
      const savedRestore = s.scrollRestoreRef.current.get(topicCacheKey(peerKey, 0));
      s.tgui.current?.setScrollRestore(savedRestore != null ? String(savedRestore) : null);
      if (peer.forum) {
        void s.tgui.current?.setTopicsLoading(true);
        const loadTopics = async (): Promise<any[]> => {
          const pageSize = 100;
          const maxTopics = 500;
          let all: any[] = [];
          let offsetTopic = 0;
          for (let page = 0; page < 5; page += 1) {
            const pageTopics = await s.tgService.current!.getForumTopics(peer, pageSize, offsetTopic);
            all = all.concat(pageTopics);
            if (pageTopics.length < pageSize || all.length >= maxTopics) break;
            offsetTopic = pageTopics[pageTopics.length - 1].id;
          }
          return all;
        };
        loadTopics()
          .then((topics) => {
            if (s.selectedPeerRef.current?.id !== peer.id || s.selectedPeerRef.current?.type !== peer.type) return;
            s.topicsCacheRef.current.set(peerKey, topics);
            s.tgui.current?.setTopics(topics);
            s.tgui.current?.setTopicsLoading(false);
          })
          .catch(() => {
            if (s.selectedPeerRef.current?.id !== peer.id || s.selectedPeerRef.current?.type !== peer.type) return;
            s.tgui.current?.setTopics([]);
            s.tgui.current?.setTopicsLoading(false);
          });
      }
      void fetchPeerWallpaper(s, peer);
      if (peer.type === 'chat') void fetchPeerReactionConfig(s, peer);
      void fetchAccountWallpapers(s);
      void fetchSelfWallpaper(s);
      histLog.info(wallpaperFetchStatus(s, peer));
      if (peer.forum) {
        s.tgui.current!.dispatch({ type: 'SET_MESSAGES', messages: [] });
        s.tgui.current!.setLoadingMessages(false);
        const cachedTopics = s.topicsCacheRef.current.get(peerKey);
        if (Array.isArray(cachedTopics) && cachedTopics.length > 0) {
          s.tgui.current?.setTopics(cachedTopics);
          s.tgui.current?.setTopicsLoading(false);
          return;
        }
      }
      const cached = noCache ? null : s.messagesCache.current.get(peerKey);
      const rawMsgs = Array.isArray(cached) ? cached : [];
      prefetchPhotoCaches(s, rawMsgs).catch(() => {});
      injectCachedDocumentSources(s, rawMsgs);
      const { messages: cachedMsgs, cachedIds } = injectCachedPhotoUrls(rawMsgs);
      const cachedSources: Record<number, string> = {};
      for (const msgId of cachedIds) cachedSources[msgId] = 'memory';
      s.tgui.current!.dispatch({ type: 'SET_MESSAGES', messages: cachedMsgs, photoSources: cachedSources });
      const dialog = findDialog(s, peerKey);
      const maxCachedId = rawMsgs.length ? Math.max(...rawMsgs.map(m => Number(m.id) || 0)) : 0;
      const isStale = !noCache && !peer.forum && dialog && typeof dialog.topMessage === 'number' && dialog.topMessage > 0 && maxCachedId > 0 && dialog.topMessage > maxCachedId;
      if (!s.historyInitRef.current.has(peerKey) || noCache || isStale) {
        if (noCache) {
          s.historyInitRef.current.delete(peerKey);
          s.maxFetchedIdRef.current.delete(peerKey);
          s.historyEndRef.current.delete(peerKey);
          s.messagesCache.current.delete(peerKey);
        }
        if (isStale) {
          histLog.info('[history] stale on selectPeer peer=', peerKey, 'maxCached=', maxCachedId, 'topMessage=', dialog?.topMessage, 'forcing refresh');
          s.historyInitRef.current.delete(peerKey);
          s.maxFetchedIdRef.current.delete(peerKey);
          s.historyEndRef.current.delete(peerKey);
        }
        s.tgui.current!.setLoadingMessages(true);
        getCallbacks().loadHistory();
      } else {
        s.tgui.current!.setLoadingMessages(false);
      }
      if (peer.id !== '_debug_' && peer.id !== '_settings_') {
        requestAnimationFrame(() => {
          attachScrollRead(s);
          const tryApplyRead = () => {
            const cur = s.selectedPeerRef.current;
            if (!cur || cur.id !== peer.id || cur.type !== peer.type) return;
            const maxId = getMaxLoadedMsgId(s);
            if (maxId > 0) {
              applyReadReceipt(s, peerKey, maxId);
              s.tgService.current?.readHistory(cur, maxId).catch(() => {});
            }
          };
          tryApplyRead();
          for (const t of s.readRetryTimersRef.current) clearTimeout(t);
          s.readRetryTimersRef.current = [
            setTimeout(tryApplyRead, 350),
            setTimeout(tryApplyRead, 1200),
          ];
        });
      }
    },
    selectTopic: (topic) => {
      const p = s.selectedPeerRef.current;
      if (!p) return;
      cancelScrollRead(s);
      const peerKey = `${p.type}_${p.id}`;
      saveScrollPosition(s, topicCacheKey(peerKey, activeTopicId(s, peerKey)));
      s.selectedTopicRef.current = topic && topic.peerKey === peerKey ? topic : null;
      const nextKey = topicCacheKey(peerKey, topic ? topic.topicId : 0);
      const savedTopicRestore = s.scrollRestoreRef.current.get(nextKey);
      s.tgui.current?.setScrollRestore(savedTopicRestore != null ? String(savedTopicRestore) : null);
      const key = topicCacheKey(peerKey, topic ? topic.topicId : 0);
      const rawMsgs = s.messagesCache.current.get(key);
      if (Array.isArray(rawMsgs) && rawMsgs.length > 0) {
        prefetchPhotoCaches(s, rawMsgs).catch(() => {});
        injectCachedDocumentSources(s, rawMsgs);
        const { messages: cachedMsgs, cachedIds } = injectCachedPhotoUrls(rawMsgs);
        const cachedSources: Record<number, string> = {};
        for (const msgId of cachedIds) cachedSources[msgId] = 'memory';
        s.tgui.current!.dispatch({ type: 'SET_MESSAGES', messages: cachedMsgs, photoSources: cachedSources });
      } else {
        s.tgui.current?.dispatch({ type: 'SET_MESSAGES', messages: [] });
      }
      getCallbacks().loadHistory();
    },
    openComments: (peer: PeerInfo, messageId: number) => { void openPostComments(s, peer, messageId); },
    sendTyping: () => {
      const p = s.selectedPeerRef.current;
      if (!p) return;
      s.tgService.current?.sendTyping(p).catch(() => {});
    },
    sendTypingCancel: () => {
      const p = s.selectedPeerRef.current;
      if (!p) return;
      s.tgService.current?.sendTypingCancel(p).catch(() => {});
    },
    fetchWallpapers: () => {
      void fetchAccountWallpapers(s);
      void fetchSelfWallpaper(s);
    },
    loadArchive: () => {
      void loadArchiveDialogs(s, false);
    },
    loadMoreArchive: () => {
      void loadArchiveDialogs(s, true);
    },
    setDialogArchived: async (peer: PeerInfo, archived: boolean) => {
      const peerKey = `${peer.type}_${peer.id}`;
      const targetFolder = archived ? 1 : 0;
      const entry = findDialogEntry(s, peerKey);
      if (!entry || entry.folderId === targetFolder) return;
      const seqMap = s.archiveMoveSeqRef?.current;
      const seq = (seqMap?.get(peerKey) || 0) + 1;
      if (seqMap) seqMap.set(peerKey, seq);
      if (s.archivePendingRef) s.archivePendingRef.current.set(peerKey, targetFolder);
      const prevFolder = entry.folderId;
      const prevArchiveFolder = s.archiveFolderRef?.current ?? null;
      const moved = moveDialogFolderLocal(s, peerKey, targetFolder);
      if (!moved?.changed) {
        if (seqMap?.get(peerKey) === seq) seqMap.delete(peerKey);
        if (s.archivePendingRef && s.archivePendingRef.current.get(peerKey) === targetFolder) s.archivePendingRef.current.delete(peerKey);
        return;
      }
      const svc = s.tgService.current;
      if (!svc) {
        moveDialogFolderLocal(s, peerKey, prevFolder, { archiveFolder: prevArchiveFolder });
        if (seqMap?.get(peerKey) === seq) seqMap.delete(peerKey);
        if (s.archivePendingRef && s.archivePendingRef.current.get(peerKey) === targetFolder) s.archivePendingRef.current.delete(peerKey);
        s.tgui.current?.setError?.('not connected');
        return;
      }
      try {
        await svc.callRpc('folders.editPeerFolders', {
          folder_peers: [{
            _: 'inputFolderPeer',
            peer: serializePeer(peer),
            folder_id: targetFolder,
          }],
        });
      } catch (e: any) {
        if (seqMap?.get(peerKey) === seq) {
          const cur = findDialogEntry(s, peerKey);
          if (cur && cur.folderId === targetFolder) {
            moveDialogFolderLocal(s, peerKey, prevFolder, { archiveFolder: prevArchiveFolder });
          }
          s.tgui.current?.setError?.(String(e?.message || e));
        }
      } finally {
        if (seqMap?.get(peerKey) === seq) seqMap.delete(peerKey);
        if (s.archivePendingRef && s.archivePendingRef.current.get(peerKey) === targetFolder) s.archivePendingRef.current.delete(peerKey);
      }
    },
  };
}
