import { h, Fragment } from '@ton-ai/atom/jsx-runtime';
import { useEffect, useRef, useState, useCallback, useMemo } from '@ton-ai/atom/hooks';
import { VirtualList, memo } from '@ton-ai/atom';
import { createPortal } from '@ton-ai/atom';
import { Suspense } from '@ton-ai/atom/suspense';
import { ErrorBoundary } from '@ton-ai/atom/boundary';
import type { ComponentType } from '@ton-ai/atom';
import { Spinner } from '../primitives/spinner.js';
import { GotoBottomButton, useShowGotoBottom, scrollListToBottom } from './goto-bottom.js';
import { useContentFeatures } from '../content-config.js';
import { Avatar } from '../primitives/avatar.js';
import { Flex } from '../primitives/flex.js';
import { Button } from '../primitives/button.js';
import { Text } from '../primitives/text.js';
import { AnimatedSticker } from './animated-sticker.js';
import { MessageView } from './message-view.js';
import { effectiveOut } from './message-model.js';
export { effectiveOut };
export const MessageItem = MessageView;
export { StickerBubble } from './sticker-bubble.js';
import { TypingIndicator } from './typing-indicator.js';
import type { AppState, PeerInfo } from '../types.js';
import type { Dispatch } from '../state.js';
import type { SkillDef } from '../plugin/types.js';
import type { ImageSpec } from '../types.js';
import { t, S } from '@ton-ai/gram-lang';
import { flushEmojiBatch, getEmojiDocId, matchEmojiRuns } from './emoji-store.js';
import { resetSlotMachineDone } from './slot-machine.js';
import { resetCompletedAnimations } from './tgs-player.js';
import { formatDaySeparator, getMediaType, getInitials, getPeerName, resolveAvatar, resolveDisplayPeer, peerKeyOf, findChatWallpaper, wallpaperIdentity, isPatternWallpaper, wallpaperUrlKey, wallpaperPhotoDoc, wallpaperInlineThumb, wallpaperThumbUrlKey, wallpaperThumbType, wallpaperRender, wallpaperDownloadPlan } from '../utils.js';
import { loadDefaultWallpaper } from './wallpaper-store.js';
import { MediaViewer, type MediaViewerItem } from './media-viewer.js';
import { requestDocument, requestDocumentThumb, retainPhotoBlobUrl, releasePhotoBlobUrl } from './media-source.js';
import { getLogger } from '@ton-ai/gram-debug';

const wallLog = getLogger('gram-ui:wallpaper');

const EMPTY_CHAT_MSG_ID = 'empty-chat';

const EMOJI_MEMORY_LIMIT = 200;

const EMOJI_KEEP_MARGIN = 2;

let emojiFetchTimer: ReturnType<typeof setTimeout> | null = null;
const emojiFetchAccum = new Set<string>();

function isEmojiKey(k: string): boolean {
  return k.startsWith('emojipack-') || k.startsWith('emoji-');
}

function collectRichCustomIds(node: any, out: Set<string>, seen = new WeakSet()): void {
  if (!node || typeof node !== 'object') return;
  if (seen.has(node)) return;
  seen.add(node);
  if (Array.isArray(node)) {
    for (const v of node) collectRichCustomIds(v, out, seen);
    return;
  }
  if (node._ === 'textCustomEmoji' && node.document_id != null) {
    out.add(String(node.document_id));
    return;
  }
  for (const v of Object.values(node)) {
    if (v && typeof v === 'object') collectRichCustomIds(v, out, seen);
  }
}

function collectPollCustomIds(m: any, out: string[]): void {
  const media = m?.media;
  if (!media || media._ !== 'messageMediaPoll') return;
  const q = media.poll?.question?.entities;
  if (Array.isArray(q)) {
    for (const e of q) {
      if (e?._ === 'messageEntityCustomEmoji' && e.document_id != null) out.push(String(e.document_id));
    }
  }
  const answers = media.poll?.answers;
  if (Array.isArray(answers)) {
    for (const a of answers) {
      const ents = a?.text?.entities;
      if (Array.isArray(ents)) {
        for (const e of ents) {
          if (e?._ === 'messageEntityCustomEmoji' && e.document_id != null) out.push(String(e.document_id));
        }
      }
    }
  }
}

function getAlbumGroupId(m: any): number | string | null {
  if (m == null) return null;
  const id = (m.groupedId ?? m.grouped_id) as number | string | undefined;
  return id != null ? String(id) : null;
}

interface AlbumRow {
  msgs: any[];
  key: string;
}

const rowKeyOf = (row: AlbumRow) => row.key;

function estimateRowHeight(row: AlbumRow): number {
  const m = row.msgs[0];
  if (!m) return 52;
  if (row.msgs.length > 1) return 320;
  const t = getMediaType(m.media);
  if (t === 'photo') {
    const sizes = m.media?.photo?.sizes || [];
    let bw = 0;
    let bh = 0;
    for (const s of sizes) {
      const w = s.w || s.width || 0;
      const hh = s.h || s.height || 0;
      if (w > bw) { bw = w; bh = hh; }
    }
    let h = (bw > 0 && bh > 0) ? Math.min(420, Math.round(bh * Math.min(1, 320 / bw))) : 380;
    const capLen = (m.message || '').length;
    if (capLen) h += Math.min(120, 24 + Math.ceil(capLen / 60) * 22);
    return h;
  }
  if (t === 'sticker') return 220;
  if (t === 'dice') return 240;
  if (t === 'poll') {
    const poll = m.media?.poll || {};
    const answers = Array.isArray(poll.answers) ? poll.answers : [];
    let h = 150 + answers.length * 40;
    const capLen = (m.message || '').length;
    if (capLen) h += Math.min(120, 24 + Math.ceil(capLen / 60) * 22);
    for (const a of answers) {
      if (a?.media?.photo || a?.media?.document || getMediaType(a?.media) === 'geo') h += 100;
    }
    const am = m.media?.attached_media;
    if (am?.photo) {
      let bw = 0;
      let bh = 0;
      for (const s of (am.photo.sizes || [])) {
        const w = s.w || s.width || 0;
        const hh = s.h || s.height || 0;
        if (w > bw) { bw = w; bh = hh; }
      }
      h += (bw > 0 && bh > 0) ? Math.min(320, Math.round(bh * Math.min(1, 320 / bw))) : 280;
    } else if (am?.document) {
      h += 300;
    } else if (getMediaType(am) === 'geo') {
      h += 250;
    }
    const res = m.media?.results || {};
    const voted = Array.isArray(res.results) && res.results.some((r: any) => !!r?.chosen);
    if (poll.multiple_choice === true && poll.closed !== true && !voted && answers.length > 0) h += 48;
    return h;
  }
  if (t === 'video') return 340;
  if (t === 'geo') {
    let h = 250;
    if (m.media?._ === 'messageMediaVenue' && m.media?.title) h += 44;
    const capLen = (m.message || '').length;
    if (capLen) h += Math.min(120, 24 + Math.ceil(capLen / 60) * 22);
    return h;
  }
  if (t === 'document') return 80;
  if (m.media?.webpage) {
    const wp = m.media.webpage;
    let h = 30;
    const txt = (m.message || '').trim();
    if (txt && !/^https?:\/\/\S+$/i.test(txt)) {
      h += Math.min(8, Math.max(1, Math.ceil(txt.length / 38))) * 19 + 5;
    }
    if (wp && wp._ !== 'webPageEmpty') {
      h += 12;
      if (wp.site_name || wp.display_url) h += 18;
      if (wp.title) h += Math.min(2, Math.max(1, Math.ceil(String(wp.title).length / 42))) * 18;
      if (wp.description) h += Math.min(3, Math.max(1, Math.ceil(String(wp.description).length / 42))) * 18;
      const sizes = wp.photo?.sizes || [];
      let bw = 0;
      let bh = 0;
      for (const s of sizes) {
        const w = s.w || s.width || 0;
        const hh = s.h || s.height || 0;
        if (w > bw) { bw = w; bh = hh; }
      }
      h += 5 + (bw > 0 && bh > 0 ? Math.min(240, Math.round(270 * bh / bw)) : 135);
    } else {
      h += 40;
    }
    return Math.min(460, h);
  }
  const len = (m.message || '').length;
  if (!len) return 52;
  return Math.min(300, 52 + Math.ceil(len / 60) * 22);
}

function isAlbumMedia(m: any): boolean {
  const t = getMediaType(m.media);
  return t === 'photo' || t === 'video';
}

function buildAlbumRows(msgs: any[]): AlbumRow[] {
  const rows: AlbumRow[] = [];
  let i = 0;
  while (i < msgs.length) {
    const m = msgs[i];
    const gid = getAlbumGroupId(m);
    if (gid == null || !isAlbumMedia(m)) {
      rows.push({ msgs: [m], key: String(m.id) });
      i++;
      continue;
    }
    const list = [m];
    let j = i + 1;
    while (j < msgs.length) {
      const next = msgs[j];
      if (getAlbumGroupId(next) === gid && isAlbumMedia(next)) {
        list.push(next);
        j++;
      } else break;
    }
    rows.push({ msgs: list, key: String(m.id) });
    i = j;
  }
  const log = getLogger('gram-ui');
  log.debug(`[rows] n=${rows.length} stateN=${msgs.length} keys=[${rows.map(r => r.key).join(',')}]`);
  return rows;
}

function GreetingSticker({ documentUrls }: { documentUrls: Record<number, string> }) {
  const url = (documentUrls as any)[EMPTY_CHAT_MSG_ID] || '';

  useEffect(() => {
    window.dispatchEvent(new CustomEvent('tg-fetch-greeting-sticker'));
  }, []);

  if (!url) {
    return <div class="tgui-greeting-sticker-loading" />;
  }
  return <AnimatedSticker tgsUrl={url} renderId="greeting-sticker" size={180} />;
}

const MessageItemMemo = memo(MessageView as any);

function ChatAreaView({ state, dispatch, skills = [] }: { state: AppState; dispatch: Dispatch; skills?: SkillDef[] }) {
  const peer = state.selectedPeer;
  const peerKeyForList = peer ? `${peer.type}_${peer.id}_${state.selectedTopic?.topicId ?? 0}` : '';
  const rowsRef = useRef<AlbumRow[]>([]);
  const [newBelow, setNewBelow] = useState(0);
  const contentFeatures = useContentFeatures();
  const atBottomRef = useRef(true);
  const handleAtBottomChange = useCallback((atBottom: boolean) => {
    atBottomRef.current = atBottom;
    if (atBottom) setNewBelow((prev) => (prev === 0 ? prev : 0));
  }, []);
  const arrivalRef = useRef<{ key: string; maxId: number; initialized: boolean }>({ key: '', maxId: 0, initialized: false });
  const showDownBtn = useShowGotoBottom(peerKeyForList, Array.isArray(state.messages) && state.messages.length > 0, handleAtBottomChange);
  const [visRange, setVisRange] = useState<[number, number]>([0, 0]);
  const [viewer, setViewer] = useState<{ items: MediaViewerItem[]; index: number } | null>(null);
  const openAlbum = useCallback((items: MediaViewerItem[], index: number) => setViewer({ items, index }), []);
  const latestStateRef = useRef(state);
  latestStateRef.current = state;
  const openComments = useCallback((messageId: number | string) => {
    const live = latestStateRef.current;
    const selected = live.selectedPeer;
    const id = Number(messageId);
    if (!selected || !Number.isFinite(id) || id <= 0) return;
    dispatch({ type: 'OPEN_COMMENTS', peer: selected, messageId: id });
  }, [dispatch]);
  const sabPrev = useRef<boolean | null>(null);
  const wallReqRef = useRef<Record<string, string>>({});
  const wallThumbReqRef = useRef<Record<string, string>>({});
  const wallSigRef = useRef('');

  const handlerCacheRef = useRef(new Map<string, { onReact: (emoji: string, adding: boolean) => void; onOpenPhoto: (image: ImageSpec) => void; onOpenViewer: (item: MediaViewerItem) => void; onOpenPeer: (peer: PeerInfo) => void }>());
  const handlerPeerKey = peer?.id != null ? `${peer.type}_${peer.id}` : '';
  const playbackResetPeerRef = useRef<string>('__init__');
  if (playbackResetPeerRef.current !== handlerPeerKey) {
    playbackResetPeerRef.current = handlerPeerKey;
    resetCompletedAnimations();
    resetSlotMachineDone();
    window.dispatchEvent(new CustomEvent('tg-playback-reset'));
  }
  useEffect(() => {
    handlerCacheRef.current = new Map();
  }, [handlerPeerKey]);
  const getRowHandlers = (msgId: number): { onReact: (emoji: string, adding: boolean) => void; onOpenPhoto: (image: ImageSpec) => void; onOpenViewer: (item: MediaViewerItem) => void; onOpenPeer: (peer: PeerInfo) => void } => {
    const key = handlerPeerKey + ':' + msgId;
    let h = handlerCacheRef.current.get(key);
    if (!h) {
      h = {
        onReact: (emoji, adding) => {
          dispatch({ type: 'TOGGLE_REACTION', messageId: msgId, emoji });
          window.dispatchEvent(new CustomEvent('tg-emoji-reaction', { detail: { messageId: msgId, emoji, adding, peerKey: handlerPeerKey } }));
        },
        onOpenPhoto: (image) => {
          const live = latestStateRef.current;
          const msg = (live.messages || []).find((mm: any) => mm.id === msgId) || null;
          setViewer({ items: [{ kind: 'photo', m: msg, image }], index: 0 });
        },
        onOpenViewer: (item) => setViewer({ items: [item], index: 0 }),
        onOpenPeer: (peer) => dispatch({ type: 'SET_SELECTED_PEER', peer }),
      };
      handlerCacheRef.current.set(key, h);
    }
    return h;
  };

  const handleVisibleRangeChange = useCallback((start: number, end: number) => {
    setVisRange((prev) => (prev[0] === start && prev[1] === end ? prev : [start, end]));
    const rows = rowsRef.current;
    const ids: number[] = [];
    for (let i = Math.max(0, start); i < Math.min(rows.length, end); i++) {
      const row = rows[i];
      if (!row) continue;
      for (const m of row.msgs) {
        if (m && typeof m.id === 'number') ids.push(m.id);
      }
    }
    window.dispatchEvent(new CustomEvent('tg-media-viewport', {
      detail: { peer: peer?.id != null ? String(peer.id) : '', ids },
    }));
  }, [peer?.id]);
  const handleNearTop = useCallback(() => {
    dispatch({ type: 'LOAD_MORE' });
  }, [dispatch]);

  useEffect(() => {
    setVisRange([0, 0]);
    setNewBelow(0);
    setViewer(null);
  }, [peerKeyForList]);

  useEffect(() => {
    const msgs = Array.isArray(state.messages) ? state.messages : [];
    let base = arrivalRef.current;
    if (base.key !== peerKeyForList) {
      base = { key: peerKeyForList, maxId: 0, initialized: false };
      arrivalRef.current = base;
      setNewBelow(0);
    }
    if (msgs.length === 0) {
      arrivalRef.current = { key: peerKeyForList, maxId: 0, initialized: false };
      return;
    }
    let maxId = 0;
    for (const m of msgs) {
      const id = Number(m?.id) || 0;
      if (id > maxId) maxId = id;
    }
    if (!base.initialized) {
      base.initialized = true;
      base.maxId = maxId;
      return;
    }
    if (maxId <= base.maxId) return;
    const seen = new Set<number>();
    let arrived = 0;
    for (const m of msgs) {
      const id = Number(m?.id) || 0;
      if (id <= base.maxId || id <= 0 || seen.has(id)) continue;
      seen.add(id);
      arrived++;
    }
    base.maxId = maxId;
    if (arrived > 0 && !atBottomRef.current) {
      setNewBelow((count) => count + arrived);
    }
  }, [state.messages, peerKeyForList]);

  const peerKey = peer ? peerKeyOf(peer) : '';
  const peerWallpaper = (peerKey && state.peerWallpapers?.[peerKey]) || null;
  const activeWallpaper = peerWallpaper || state.defaultWallpaper || null;
  const wallpaperKey = peerKey ? wallpaperUrlKey(peerKey) : '';
  const defaultWallpaperKey = 'wallpaper-default';
  const activeKey = peerWallpaper ? wallpaperKey : (activeWallpaper ? defaultWallpaperKey : '');
  const activeUrl = (activeKey && (state.documentUrls as any)?.[activeKey]) || '';
  const wallDoc = wallpaperPhotoDoc(activeWallpaper);
  const wallInlineThumb = activeWallpaper ? wallpaperInlineThumb(activeWallpaper) : '';
  const wallThumbKey = activeWallpaper ? wallpaperThumbUrlKey(activeWallpaper) : '';
  const wallThumbType = wallDoc && wallThumbKey ? wallpaperThumbType(wallDoc) : null;
  const wallRemoteThumb = (wallThumbKey && (state.documentUrls as any)?.[wallThumbKey]) || '';
  const wallThumbUrl = wallInlineThumb || wallRemoteThumb;

  useEffect(() => {
    let cancelled = false;
    void loadDefaultWallpaper().then((w) => {
      if (!cancelled && w) dispatch({ type: 'SET_DEFAULT_WALLPAPER', wallpaper: w });
    });
    return () => { cancelled = true; };
  }, [dispatch]);

  useEffect(() => {
    if (!peerKey || !Array.isArray(state.messages)) return;
    if ((state.peerWallpapers || {})[peerKey]) return;
    const found = findChatWallpaper(state.messages);
    if (!found) {
      wallLog.info('[wallpaper] history empty peer=' + peerKey + ' n=' + state.messages.length);
      return;
    }
    wallLog.info('[wallpaper] history peer=' + peerKey + ' kind=' + String(found._));
    dispatch({ type: 'SET_PEER_WALLPAPER', peerKey, wallpaper: found });
  }, [peerKey, state.messages, dispatch]);

  useEffect(() => {
    const plan = wallpaperDownloadPlan(wallReqRef.current, activeKey, activeWallpaper, activeUrl);
    if (plan.kind === 'request') {
      const doc = wallpaperPhotoDoc(activeWallpaper);
      wallLog.info('[wallpaper] download key=' + activeKey + ' doc=' + String(doc?.id));
      requestDocument(doc, activeKey, 1, { tag: 'ChatWallpaper' });
    } else if (plan.kind === 'gradient') {
      wallLog.info('[wallpaper] gradient key=' + activeKey + ' kind=' + String(activeWallpaper?._));
    }
  }, [activeKey, activeWallpaper, activeUrl]);

  useEffect(() => {
    if (!activeWallpaper || !wallDoc || !wallThumbKey || !wallThumbType) return;
    if (activeUrl || wallInlineThumb || wallRemoteThumb) return;
    const ident = wallpaperIdentity(activeWallpaper) + '|' + wallThumbType;
    if (wallThumbReqRef.current[wallThumbKey] === ident) return;
    wallThumbReqRef.current[wallThumbKey] = ident;
    wallLog.info('[wallpaper] thumb key=' + wallThumbKey + ' doc=' + String(wallDoc.id) + ' type=' + wallThumbType);
    requestDocumentThumb(wallDoc, wallThumbKey, wallThumbType, { tag: 'ChatWallpaper' });
  }, [activeWallpaper, activeUrl, wallDoc, wallThumbKey, wallThumbType, wallInlineThumb, wallRemoteThumb]);

  useEffect(() => {
    if (!wallThumbUrl || !wallThumbUrl.startsWith('blob:')) return;
    retainPhotoBlobUrl(wallThumbUrl);
    return () => releasePhotoBlobUrl(wallThumbUrl);
  }, [wallThumbUrl]);

  useEffect(() => {
    if (!contentFeatures.emoji) return;
    const msgs = Array.isArray(state.messages) ? state.messages : [];
    const rows = buildAlbumRows(msgs);
    const [rs, re] = visRange;
    const from = Math.max(0, rs - EMOJI_KEEP_MARGIN);
    const to = Math.min(rows.length, re + EMOJI_KEEP_MARGIN);
    const customIds: string[] = [];
    const richIds = new Set<string>();
    const customEnabled = contentFeatures.customEmoji !== false;
    const diceEnabled = contentFeatures.animatedEmoji !== false && state.animationsEnabled !== false;
    for (let i = from; i < to; i++) {
      for (const m of rows[i].msgs) {
        if (!m) continue;
        if (customEnabled) {
          for (const e of (m.entities || [])) {
            if (e?._ === 'messageEntityCustomEmoji' && e.document_id != null) customIds.push(String(e.document_id));
          }
          collectPollCustomIds(m, customIds);
          if (m.richMessage) collectRichCustomIds(m.richMessage, richIds);
          if (m.replyMarkup) collectRichCustomIds(m.replyMarkup, richIds);
          for (const r of (m.reactions || [])) if (r?.documentId) richIds.add(String(r.documentId));
        }
        const diceEmoji = m.media?.emoticon || m.media?.emoji;
        if (diceEnabled && typeof diceEmoji === 'string' && diceEmoji) {
          window.dispatchEvent(new CustomEvent('tg-request-dice-set', { detail: { emoticon: diceEmoji } }));
        }
      }
    }
    for (const id of richIds) customIds.push(id);
    if (customIds.length > 0) {
      for (const id of customIds) emojiFetchAccum.add(id);
      if (emojiFetchTimer != null) clearTimeout(emojiFetchTimer);
      emojiFetchTimer = setTimeout(() => {
        emojiFetchTimer = null;
        if (emojiFetchAccum.size > 0) {
          window.dispatchEvent(new CustomEvent('tg-fetch-custom-emoji', { detail: { ids: [...emojiFetchAccum] } }));
          emojiFetchAccum.clear();
        }
      }, 20);
    }

    if (customIds.length > 0) flushEmojiBatch();
    return flushEmojiBatch;
  }, [peer?.id, state.messages, visRange, contentFeatures.emoji, contentFeatures.customEmoji, contentFeatures.animatedEmoji, state.animationsEnabled]);

  useEffect(() => {
    if (!(state.documentUrls || {})['empty-chat']) return;
    dispatch({ type: 'CLEAR_EMOJI_DOCUMENTS', keys: ['empty-chat'] });
  }, [peer?.id]);

  useEffect(() => {
    if (!contentFeatures.emoji || contentFeatures.customEmoji === false) return;
    const all = Array.isArray(state.messages) ? state.messages : [];
    const pre = new Set<string>();
    for (const m of all) {
      for (const e of (m.entities || [])) {
        if (e?._ === 'messageEntityCustomEmoji' && e.document_id != null) pre.add(String(e.document_id));
      }
      const pollIds: string[] = [];
      collectPollCustomIds(m, pollIds);
      for (const id of pollIds) pre.add(id);
      if (m.richMessage) collectRichCustomIds(m.richMessage, pre);
      if (m.replyMarkup) collectRichCustomIds(m.replyMarkup, pre);
      for (const r of (m.reactions || [])) if (r?.documentId) pre.add(String(r.documentId));
    }
    if (pre.size > 0) {
      const ids = [...pre].filter((id) => !emojiFetchAccum.has(id));
      if (ids.length) window.dispatchEvent(new CustomEvent('tg-fetch-custom-emoji', { detail: { ids } }));

      if (ids.length) flushEmojiBatch();
    }
  }, [state.messages, contentFeatures.emoji, contentFeatures.customEmoji]);

  const msgs = Array.isArray(state.messages) ? state.messages : [];
  const rows = useMemo(() => buildAlbumRows(msgs), [state.messages]);
  rowsRef.current = rows;
  const restoreKey = state.scrollRestoreKey ?? null;
  const restoreApplicable = restoreKey != null && rows.some((r) => String(r.key) === restoreKey);

  useEffect(() => {
    const urls: Record<string, string> = (state.documentUrls || {}) as any;
    const [rs, re] = visRange;
    const keep = new Set<string>();
    const from = Math.max(0, rs - EMOJI_KEEP_MARGIN);
    const to = Math.min(rows.length, re + EMOJI_KEEP_MARGIN);
    for (let i = from; i < to; i++) {
      for (const m of rows[i].msgs) {
        if (!m) continue;
        for (const e of (m.entities || [])) {
          if (e?._ === 'messageEntityCustomEmoji' && e.document_id != null) keep.add(String(e.document_id));
        }
        const pollKeep: string[] = [];
        collectPollCustomIds(m, pollKeep);
        for (const id of pollKeep) keep.add(id);
        if (m.richMessage) {
          const s = new Set<string>();
          collectRichCustomIds(m.richMessage, s);
          for (const id of s) keep.add(id);
        }
        if (m.replyMarkup) {
          const s = new Set<string>();
          collectRichCustomIds(m.replyMarkup, s);
          for (const id of s) keep.add(id);
        }
        for (const r of (m.reactions || [])) if (r?.documentId) keep.add(String(r.documentId));
        if (m.message) {
          for (const r of matchEmojiRuns(m.message)) {
            const docId = getEmojiDocId(r.emoji);
            if (docId) keep.add(docId);
          }
        }
      }
    }
    const emojiKeys = Object.keys(urls).filter(isEmojiKey);
    if (emojiKeys.length <= EMOJI_MEMORY_LIMIT) return;
    const drop: string[] = [];
    let excess = emojiKeys.length - EMOJI_MEMORY_LIMIT;
    for (const k of emojiKeys) {
      if (excess <= 0) break;
      const docId = k.slice(k.indexOf('-') + 1);
      if (keep.has(docId)) continue;
      drop.push(k);
      excess--;
    }
    if (drop.length === 0) return;
    dispatch({ type: 'CLEAR_EMOJI_DOCUMENTS', keys: drop });
  }, [visRange, state.messages, state.documentUrls]);

  if (state.activeSkill) {
    const skill = skills.find(s => s.id === state.activeSkill);
    if (skill) {
      return (
        <div class="tgui-plugin-panel" style="flex:1;display:flex;flex-direction:column;overflow:hidden;min-height:0">
          <div class="tgui-plugin-panel-header">
            <Button variant="ghost" onClick={() => dispatch({ type: 'SET_ACTIVE_SKILL', id: null })}>
              ← Back
            </Button>
            <Text variant="title">{t(skill.label) !== skill.label ? t(skill.label) : skill.label}</Text>
          </div>
          <ErrorBoundary resetKeys={[state.activeSkill]} fallback={<div class="tgui-empty-chat">{t(S.CHAT_EMPTY)}</div>}>
            <Suspense fallback={<div class="tgui-empty-chat"><Spinner /></div>}>
              {skill.render({ state, dispatch })}
            </Suspense>
          </ErrorBoundary>
        </div>
      );
    }
  }

  if (!peer) {
    return (
      <div class="tgui-empty-chat">{t(S.CHAT_EMPTY)}</div>
    );
  }

  const p = peer as any;
  const isCommentsThread = state.selectedTopic?.kind === 'comments';
  const commentsOrigin = isCommentsThread ? state.selectedTopic?.originPeer : undefined;
  const headerPeer = commentsOrigin || peer;
  const allDialogs = [...(state.dialogs || []), ...(state.archivedDialogs || [])];
  const currentDialog = allDialogs.find(d => d.peer.id === peer.id && d.peer.type === peer.type);
  const hp = resolveDisplayPeer(allDialogs, headerPeer) as any;
  const headerAvatar = resolveAvatar(hp);
  const avatarBg = headerAvatar.url || headerAvatar.blurUrl ? 'transparent' : (hp.type === 'user' ? '#1a4d8c' : '#2d5a27');
  const initial = getInitials(hp);

  const selfPeer = state.selfUserId != null && p.id === state.selfUserId && p.type === 'user';
  const readOutboxMaxId = currentDialog?.readOutboxMaxId;

  const msgListChildren: any[] = [];
  const isGroup = (state.selectedPeer as any)?.type === 'chat' || isCommentsThread;

  const readInboxMaxId = currentDialog?.readInboxMaxId;
  const firstUnreadRowIdx = readInboxMaxId != null
    ? rows.findIndex(row => row.msgs.some(m => !m.out && Number(m.id) > readInboxMaxId))
    : -1;
  const hasUnread = firstUnreadRowIdx >= 0 && (currentDialog?.unreadCount ?? 0) > 0;
  const jumpToUnread = hasUnread && !restoreApplicable;
  if (sabPrev.current !== !hasUnread) {
    sabPrev.current = !hasUnread;
    getLogger('gram-ui').info('[pollscroll] startAtBottom=' + (!hasUnread) + ' unread=' + (currentDialog?.unreadCount ?? 0) + ' n=' + msgs.length);
  }

  const hasMessages = msgs.length > 0;

  const wallIsPattern = isPatternWallpaper(activeWallpaper);
  const wallRender = wallpaperRender(activeWallpaper, wallIsPattern ? activeUrl : '');
  const wallBlurClass = 'tgui-chat-wallblur' + (wallIsPattern && activeUrl ? ' tgui-chat-wallblur_loaded' : '');
  const wallBlurStyle = wallThumbUrl ? `background-image:url("${wallThumbUrl}");` : '';
  const wallFullClass = 'tgui-chat-wallfull' + (activeUrl ? ' tgui-chat-wallfull_loaded' : '');
  const wallFullStyle = !wallIsPattern && wallDoc && activeUrl ? `background-image:url("${activeUrl}");` : '';
  const wallFlow = wallRender.body.indexOf('var(--wall-angle') >= 0 || wallRender.pattern.indexOf('var(--wall-angle') >= 0;
  const wallSig = activeKey + '|' + (peerWallpaper ? 'peer' : (activeWallpaper ? 'default' : 'none')) + '|' + (wallFlow ? 'flow' : 'static') + '|' + (wallRender.showPattern ? 'tile' : 'notile');
  if (wallSigRef.current !== wallSig) {
    wallSigRef.current = wallSig;
    wallLog.info('[wallpaper] active ' + wallSig);
  }

  if (!hasMessages) {
    if (state.loadingMessages) {
      msgListChildren.push(
        <Flex key="loading" direction="row" justify="center" align="center" className="tgui-loading-msgs">
          <Spinner />
        </Flex>
      );
    } else {
      msgListChildren.push(
        <div key="empty" class="tgui-empty-msgs">
          <GreetingSticker documentUrls={state.documentUrls || {}} />
          <div class="tgui-empty-msgs-text">{t(S.CHAT_NO_MESSAGES)}</div>
        </div>
      );
    }
  }

  return (
    <div class={'tgui-chat-body' + (wallFlow ? ' tgui-chat-body_flow' : '')} style={wallRender.body}>
      {wallThumbUrl ? <div class={wallBlurClass} style={wallBlurStyle} aria-hidden="true" /> : null}
      {!wallIsPattern && wallDoc ? <div class={wallFullClass} style={wallFullStyle} aria-hidden="true" /> : null}
      {wallRender.showPattern ? <div class="tgui-chat-wallpattern" style={wallRender.pattern} /> : null}
      <div class="tgui-chat-header">
        {state.selectedTopic ? (
          <button
            class="tgui-topic-back"
            onClick={() => {
              if (isCommentsThread && commentsOrigin) dispatch({ type: 'SET_SELECTED_PEER', peer: commentsOrigin });
              else dispatch({ type: 'SET_SELECTED_TOPIC', topic: null });
            }}
            aria-label={t(S.ARCHIVE_BACK)}
          >←</button>
        ) : null}
        <Avatar
          url={headerAvatar.url}
          blurUrl={headerAvatar.blurUrl}
          initial={initial}
          color={avatarBg}
          size="small"
          source={state.avatarSources?.[`${headerPeer.type}_${headerPeer.id}`]}
        />
        <div class="tgui-chat-info">
          <span class="tgui-chat-name">{isCommentsThread ? t(S.MESSAGE_COMMENTS) : state.selectedTopic ? state.selectedTopic.title : (p.type === 'user' && state.selfUserId && p.id === state.selfUserId ? t(S.SAVED_MESSAGES_PEER) : getPeerName(hp))}</span>
          {state.typingText ? (
            <span class="chat-subtitle"><TypingIndicator text={state.typingText} /></span>
          ) : isCommentsThread ? (
            <span class="chat-subtitle">{getPeerName(hp, state.selfUserId)}</span>
          ) : null}
        </div>
      </div>
      {hasMessages ? (
        <VirtualList
          key={`msg-list-${peer.id}-${state.selectedTopic?.topicId ?? 0}`}
          id="tg-msg-list-content"
          className="tgui-msg-list"
          data={rows}
          estimatedItemHeight={48}
          estimateItem={estimateRowHeight}
          startAtBottom={!hasUnread}
          pinAppendToBottom
          keyExtractor={rowKeyOf}
          scrollToKey={jumpToUnread ? rows[firstUnreadRowIdx]?.key : undefined}
          initialScrollKey={restoreApplicable ? restoreKey : undefined}
          topLoader={state.loadingMessages && rows.length > 0 ? <Spinner size="small" /> : null}
          renderItem={({ item: row, index: i }: { item: AlbumRow; index: number }) => {
            const m = row.msgs[0];
            const isAlbum = row.msgs.length > 1;
            const prevRow = rows[i - 1];
            const nextRow = rows[i + 1];
            const prevM = prevRow ? prevRow.msgs[prevRow.msgs.length - 1] : undefined;
            const nextM = nextRow ? nextRow.msgs[0] : undefined;
            const sameSenderPrev = prevM && effectiveOut(prevM, selfPeer) === effectiveOut(m, selfPeer) && prevM.sender === m.sender && prevM.date - m.date < 300;
            const sameSenderNext = nextM && effectiveOut(nextM, selfPeer) === effectiveOut(m, selfPeer) && nextM.sender === m.sender && m.date - nextM.date < 300;
            const showDaySep = !!m.date && (i === 0 || !prevM?.date || new Date(m.date * 1000).toDateString() !== new Date(prevM.date * 1000).toDateString());
            const emojiUrls = state.documentUrls || {};
            const msgReactions = m.reactions;
            const { onReact, onOpenPhoto, onOpenViewer, onOpenPeer } = getRowHandlers(m.id);
            const daySep = showDaySep ? <div key={`day-${m.id}`} class="tgui-day-sep"><Text variant="caption" className="tgui-day-sep-text">{formatDaySeparator(m.date)}</Text></div> : null;
            const last = isAlbum ? row.msgs[row.msgs.length - 1] : m;
            const albumReactions = isAlbum ? last.reactions : msgReactions;
            const albumHandlers = isAlbum ? getRowHandlers(last.id) : { onReact, onOpenPhoto, onOpenViewer, onOpenPeer };
            const reactionConfig = state.peerReactionConfigs?.[handlerPeerKey];
            return (
              <div>
                {daySep}
                <MessageItemMemo m={m} album={isAlbum ? row.msgs : undefined} sameSenderPrev={sameSenderPrev} sameSenderNext={sameSenderNext} isGroup={isGroup} readOutboxMaxId={readOutboxMaxId} documentUrl={state.documentUrls?.[m.id] || ''} progress={state.documentProgress?.[m.id]} documentSource={state.documentSources?.[m.id]} photoSource={state.photoSources?.[m.id]} photoSources={state.photoSources} emojiUrls={emojiUrls} documentSources={state.documentSources} richProgress={state.documentProgress} inactiveButtons={state.inactiveButtons} buttonNotice={state.buttonNotice && String(state.buttonNotice.messageId) === String(m.id) ? state.buttonNotice : null} selfPeer={selfPeer} reactions={albumReactions} onReact={albumHandlers.onReact} reactionConfig={reactionConfig} onOpenPhoto={albumHandlers.onOpenPhoto} onOpenViewer={albumHandlers.onOpenViewer} onOpenPeer={albumHandlers.onOpenPeer} onOpenAlbum={openAlbum} onOpenComments={openComments} avatarUrls={state.avatarUrls} />
              </div>
            );
          }}
          onVisibleRangeChange={handleVisibleRangeChange}
          onNearTop={handleNearTop}
        />
      ) : msgListChildren}
      {hasMessages ? (
        <GotoBottomButton
          visible={showDownBtn}
          newCount={showDownBtn ? newBelow : 0}
          onGo={() => scrollListToBottom()}
        />
      ) : null}
      {viewer ? createPortal(
        <MediaViewer
          items={viewer.items}
          index={viewer.index}
          documentUrls={state.documentUrls || {}}
          photoSources={state.photoSources || {}}
          documentSources={state.documentSources || {}}
          getMessage={(id) => state.messages.find(mm => mm.id === id) || null}
          onClose={() => setViewer(null)}
          onNavigate={(idx) => setViewer(v => v ? { ...v, index: idx } : v)}
        />,
        typeof document !== 'undefined' ? document.body : null,
      ) : null}
    </div>
  );
}

export const areChatAreaPropsEqual = (a: any, b: any): boolean =>
  a.dispatch === b.dispatch &&
  a.skills === b.skills &&
  a.state.messages === b.state.messages &&
  a.state.documentUrls === b.state.documentUrls &&
  a.state.inactiveButtons === b.state.inactiveButtons &&
  a.state.buttonNotice === b.state.buttonNotice &&
  a.state.selfUserId === b.state.selfUserId &&
  a.state.typingText === b.state.typingText &&
  a.state.selectedPeer === b.state.selectedPeer &&
  a.state.selectedTopic === b.state.selectedTopic &&
  a.state.scrollRestoreKey === b.state.scrollRestoreKey &&
  a.state.photoSources === b.state.photoSources &&
  a.state.loadingMessages === b.state.loadingMessages &&
  a.state.documentSources === b.state.documentSources &&
  a.state.activeSkill === b.state.activeSkill &&
  a.state.reactions === b.state.reactions &&
  a.state.peerReactionConfigs === b.state.peerReactionConfigs &&
  a.state.documentProgress === b.state.documentProgress &&
  a.state.dialogs === b.state.dialogs &&
  a.state.archivedDialogs === b.state.archivedDialogs &&
  a.state.avatarSources === b.state.avatarSources &&
  a.state.avatarUrls === b.state.avatarUrls &&
  a.state.langCode === b.state.langCode &&
  a.state.log === b.state.log &&
  a.state.sessionId === b.state.sessionId &&
  a.state.imageQuality === b.state.imageQuality &&
  a.state.contentFeatures === b.state.contentFeatures &&
  a.state.mapProvider === b.state.mapProvider &&
  a.state.messageFontSize === b.state.messageFontSize &&
  a.state.messageFontFractional === b.state.messageFontFractional &&
  a.state.animationsEnabled === b.state.animationsEnabled &&
  a.state.reactionHoverEffect === b.state.reactionHoverEffect &&
  a.state.peerWallpapers === b.state.peerWallpapers &&
  a.state.defaultWallpaper === b.state.defaultWallpaper;

export const ChatArea = memo(ChatAreaView as ComponentType, areChatAreaPropsEqual);
