import { t, S, tpl } from '@ton-ai/gram-lang';
import { collectCustomIds, storyItemFromRaw, type Message } from '@ton-ai/gram-ui';
import { dbGet, dbSet } from '@/utils/db';
import type { GramState } from './gram-state';
import {
  addLog, setMessageCache, deleteMessageCache, scheduleDialogsFlush,
  scheduleMessagesFlush, applyReadReceipt, addOrphanedDialog,
  fetchPeerInfo, dispatchAvatarDownload, resolveFwdHeader, applyUpdateMessagePoll,
  topicCacheKey, activeTopicId, topicIdOfRaw, repliedMsgIdOfRaw, messageInTopic, fetchStories,
  parseMessageReplies, hydrateMessageReplies, commentsTopicIdForMessage,
  findDialogEntry, adjustArchiveUnread, applyFolderPeersUpdate, applyDialogFilterUpdate, ARCHIVE_FOLDER_ID,
} from './gram-utils';
import { isTypingUpdate, handleTypingUpdate } from './gram-typing';
import { insertHistoryMessage, filterDeletedMessages } from './gram-history';
import { applyUpdateMessageReactions, parseServerReactions } from './gram-reactions';
import { getLogger } from '@ton-ai/gram-debug';

const updLog = getLogger('gram-browser:updates');

const UPDATE_STATE_KEY = 'updateState_v1';
const UPDATE_STATE_FLUSH_MS = 2000;
const MAX_DIFFERENCE_ROUNDS = 10;

interface UpdateState {
  pts: number;
  qts: number;
  seq: number;
  date: number;
}

let updateState: UpdateState | null = null;
let updateStateFlushTimer: ReturnType<typeof setTimeout> | null = null;
let differenceInFlight: Promise<void> | null = null;

async function loadUpdateState(): Promise<UpdateState | null> {
  if (updateState) return updateState;
  try {
    const v = await dbGet<UpdateState>(UPDATE_STATE_KEY);
    if (v && typeof v.pts === 'number' && v.pts > 0) {
      updateState = { pts: v.pts, qts: v.qts || 0, seq: v.seq || 0, date: v.date || 0 };
    }
  } catch {}
  return updateState;
}

function rememberUpdateState(next: Partial<UpdateState>): void {
  const cur = updateState || { pts: 0, qts: 0, seq: 0, date: 0 };
  updateState = {
    pts: next.pts !== undefined ? next.pts : cur.pts,
    qts: next.qts !== undefined ? next.qts : cur.qts,
    seq: next.seq !== undefined ? next.seq : cur.seq,
    date: next.date !== undefined ? next.date : cur.date,
  };
  if (updateStateFlushTimer) return;
  updateStateFlushTimer = setTimeout(() => {
    updateStateFlushTimer = null;
    if (updateState && updateState.pts > 0) {
      dbSet(UPDATE_STATE_KEY, updateState).catch(() => {});
    }
  }, UPDATE_STATE_FLUSH_MS);
}

function stateFromServer(raw: any): Partial<UpdateState> | null {
  if (!raw || raw._ !== 'updates.state') return null;
  return {
    pts: Number(raw.pts) || 0,
    qts: Number(raw.qts) || 0,
    seq: Number(raw.seq) || 0,
    date: Number(raw.date) || 0,
  };
}

export async function recoverUpdateGap(s: GramState): Promise<void> {
  if (differenceInFlight) return differenceInFlight;
  differenceInFlight = (async () => {
    try {
      const service = s.tgService.current;
      if (!service || !service.authenticated) return;
      const handle = (s as any).handleUpdate as ((id: number, data: string) => void) | undefined;
      if (!handle) return;
      let st = await loadUpdateState();
      if (!st || st.pts <= 0) {
        const state = stateFromServer(await service.callRpc('updates.getState', {}));
        if (state) rememberUpdateState(state);
        return;
      }
      for (let round = 0; round < MAX_DIFFERENCE_ROUNDS; round++) {
        const diff: any = await service.callRpc('updates.getDifference', {
          flags: 0,
          pts: st.pts,
          date: st.date,
          qts: st.qts,
        });
        if (!diff) return;
        if (diff._ === 'updates.differenceEmpty') return;
        if (diff._ === 'updates.differenceTooLong') {
          updLog.warn('[updates] differenceTooLong — resetting update state');
          rememberUpdateState({ pts: Number(diff.pts) || 0 });
          return;
        }
        const container = {
          _: 'updates',
          updates: [...(diff.new_messages || []), ...(diff.other_updates || [])],
          users: diff.users || [],
          chats: diff.chats || [],
          date: diff.state?.date || st.date,
          seq: diff.state?.seq || st.seq,
        };
        handle(0, JSON.stringify(container));
        const next = stateFromServer(diff.state);
        if (next) {
          rememberUpdateState(next);
          st = { ...updateState! };
        }
        if (diff._ === 'updates.difference') return;
      }
      updLog.warn('[updates] difference rounds exhausted');
    } catch (e: any) {
      updLog.warn('[updates] difference recovery failed: ' + (e?.message || e));
    } finally {
      differenceInFlight = null;
    }
  })();
  return differenceInFlight;
}

export function applyPeerWallpaper(s: GramState, upd: any): void {
  if (!upd || upd._ !== 'updatePeerWallpaper' || !upd.peer) return;
  try {
    const peerType = upd.peer._ === 'peerUser' ? 'user' : upd.peer._ === 'peerChat' ? 'chat' : 'channel';
    const peerId = upd.peer.user_id?.toString() || upd.peer.chat_id?.toString() || upd.peer.channel_id?.toString();
    if (!peerId) return;
    const peerKey = `${peerType}_${peerId}`;
    const wallpaper = upd.wallpaper_overridden ? upd.wallpaper : null;
    updLog.info('[wallpaper] peer=' + peerKey + ' overridden=' + !!upd.wallpaper_overridden);
    s.tgui.current?.dispatch({ type: 'SET_PEER_WALLPAPER', peerKey, wallpaper });
  } catch {}
}

export function applyStoryUpdate(s: GramState, upd: any): void {
  if (!upd || !upd.peer) return;
  const peer = upd.peer;
  const peerKey = peer._ === 'peerUser' ? `user_${peer.user_id}`
    : peer._ === 'peerChat' ? `chat_${peer.chat_id}`
    : peer._ === 'peerChannel' ? `channel_${peer.channel_id}`
    : '';
  if (!peerKey) return;
  const tgui = s.tgui.current;
  if (!tgui) return;
  if (upd._ === 'updateStory') {
    const rawStory = upd.story;
    if (rawStory?._ === 'storyItemSkipped') return;
    const storyId = typeof rawStory?.id === 'number' ? rawStory.id : undefined;
    if (typeof storyId !== 'number') return;
    const deleted = rawStory?._ === 'storyItemDeleted';
    const item = deleted ? null : storyItemFromRaw(rawStory);
    const stateStories = (tgui as any).state?.stories;
    const existing = Array.isArray(stateStories)
      ? stateStories.find((e: any) => `${e.peer?.type}_${e.peer?.id}` === peerKey)
      : undefined;
    let peer: any = existing?.peer || null;
    if (!peer) {
      const dialogs = (s as any).dialogsRef?.current;
      const dialog = Array.isArray(dialogs) ? dialogs.find((d: any) => `${d.peer?.type}_${d.peer?.id}` === peerKey) : undefined;
      if (dialog?.peer) peer = dialog.peer;
    }
    if (!peer) {
      const sep = peerKey.indexOf('_');
      peer = { type: peerKey.slice(0, sep), id: peerKey.slice(sep + 1) };
    }
    const selfUserId = (tgui as any).state?.selfUserId;
    const mine = !!existing?.mine || !!item?.out || (!!selfUserId && peer.type === 'user' && String(peer.id) === String(selfUserId));
    tgui.dispatch({ type: 'UPDATE_STORY_ITEM', peerKey, storyId, item, peer, mine, hidden: existing?.hidden });
    updLog.debug('[stories] updateStory peer=' + peerKey + ' story=' + storyId + ' deleted=' + deleted + ' known=' + !!existing);
    if (!deleted && peer?.photo?.photo_id && !peer.avatarUrl) dispatchAvatarDownload(peer.type, peer.id, peer.photo);
    return;
  }
  if (upd._ === 'updateReadStories') {
    if (typeof upd.max_id !== 'number') return;
    updLog.debug('[stories] read peer=' + peerKey + ' max=' + upd.max_id);
    tgui.dispatch({ type: 'MARK_STORIES_READ', peerKey, maxId: upd.max_id });
    return;
  }
  if (upd._ === 'updateSentStoryReaction') {
    if (typeof upd.story_id !== 'number') return;
    const reaction = upd.reaction;
    const emoticon = reaction?._ === 'reactionEmoji' && typeof reaction.emoticon === 'string' ? reaction.emoticon : undefined;
    updLog.debug('[stories] reaction peer=' + peerKey + ' story=' + upd.story_id + ' emoji=' + (emoticon || '-'));
    tgui.dispatch({ type: 'SET_STORY_REACTION', peerKey, storyId: upd.story_id, emoticon });
  }
}

function dialogPreviewText(m: any): { text: string; entities: any[] | undefined } {
  const plain = (m.message || '').trim();
  const hasRich = !!(m.richMessage && Array.isArray(m.richMessage.blocks) && m.richMessage.blocks.length > 0);
  if (hasRich) {
    const firstBlock = m.richMessage.blocks[0];
    const isMarkdownFirst = firstBlock && /Header|Title|Heading|Paragraph|Block/i.test(firstBlock._ || '');

    if (!plain || isMarkdownFirst) {
      const sender = (m as any).sender || '';
      if (sender) return { text: sender.slice(0, 100), entities: undefined };
      const deep = (node: any, seen = new WeakSet()): string => {
        if (!node || typeof node !== 'object' || seen.has(node)) return '';
        seen.add(node);
        if (node._ === 'textPlain' && typeof node.text === 'string') return node.text;
        if (typeof node.text === 'string') return node.text;
        if (Array.isArray(node.texts)) return node.texts.map((n: any) => deep(n, seen)).join('');
        if (Array.isArray(node.text)) return node.text.map((n: any) => deep(n, seen)).join('');
        if (node.text && typeof node.text === 'object') return deep(node.text, seen);
        let out = '';
        for (const v of Object.values(node)) if (v && typeof v === 'object') out += deep(v as any, seen);
        return out;
      };
      const rp = deep(firstBlock).trim().slice(0, 100);
      if (rp) return { text: rp, entities: undefined };
      return { text: sender || 'Bot', entities: undefined };
    }
  }
  if (plain) {
    const t = plain.length > 100 ? plain.slice(0, 100) + '...' : plain;
    const ents = Array.isArray(m.entities) ? m.entities.filter((e: any) => e.offset + e.length <= 100) : undefined;
    return { text: t, entities: ents && ents.length ? ents : undefined };
  }
  return { text: '', entities: undefined };
}

export function createHandleUpdate(s: GramState) {
  return (constructorId: number, data: string) => {
    try {
      const u = JSON.parse(data);
      if (u && u._) {
        if (u._ === 'updates' || u._ === 'updatesCombined') {
          if (typeof u.seq === 'number') rememberUpdateState({ seq: u.seq, date: typeof u.date === 'number' ? u.date : undefined });
        } else if (u._ === 'updateShort') {
          if (typeof u.date === 'number') rememberUpdateState({ date: u.date });
          if (typeof u.seq === 'number') rememberUpdateState({ seq: u.seq });
          if (u.update && typeof u.update.pts === 'number') rememberUpdateState({ pts: u.update.pts + (u.update.pts_count || 0) });
        } else if (u._ === 'updateShortMessage' || u._ === 'updateShortChatMessage' || u._ === 'updateShortSentMessage') {
          if (typeof u.pts === 'number') rememberUpdateState({ pts: u.pts + (u.pts_count || 0), date: typeof u.date === 'number' ? u.date : undefined });
        } else if (typeof u.pts === 'number') {
          rememberUpdateState({ pts: u.pts + (u.pts_count || 0) });
        }
        const clean = JSON.stringify(u).replace(/"data:image\/[^"]+base64,[^"]{20,}"/g, (m) => `"[base64:${m.length - 2} bytes]"`);
        addLog(s, '← [' + constructorId + '] ' + clean.slice(0, 500));
        if (u.users && Array.isArray(u.users)) {
          for (const user of u.users) {
            if (user && user.id) {
              const uid = user.id.toString();
              const name = [user.first_name, user.last_name].filter(Boolean).join(' ') || user.username || '';
              if (name) s.userNameMap.current.set(uid, name);
              s.peerInfoMap.current.set(`user_${uid}`, {
                firstName: user.first_name,
                lastName: user.last_name,
                username: user.username,
              });
              if (user.photo?.photo_id) dispatchAvatarDownload('user', uid, user.photo);
            }
          }
        }
        if (u.chats && Array.isArray(u.chats)) {
          for (const chat of u.chats) {
            if (chat && chat.id) {
              const cid = chat.id.toString();
              const type = chat._ === 'channel' ? 'channel' : 'chat';
              s.peerInfoMap.current.set(`${type}_${cid}`, {
                title: chat.title,
                username: chat.username,
              });
              if (chat.photo?.photo_id) dispatchAvatarDownload(type, cid, chat.photo);
            }
          }
        }
        const processNewMsg = (msg: any) => {
          if (!msg) return;
          const peerType = msg.peer_id?._ === 'peerUser' ? 'user' : msg.peer_id?._ === 'peerChat' ? 'chat' : 'channel';
          const peerId = msg.peer_id?.user_id?.toString() || msg.peer_id?.chat_id?.toString() || msg.peer_id?.channel_id?.toString();
          const cacheKey = peerId ? `${peerType}_${peerId}` : '';
          const fromType = msg.from_id?._;
          const uid = msg.from_id?.user_id?.toString() || '';
          const cid = msg.from_id?.channel_id?.toString() || msg.from_id?.chat_id?.toString() || '';
          let sender: string;
          if (fromType === 'peerUser') {
            sender = s.userNameMap.current.get(uid) || uid || t(S.SENDER_USER);
          } else if (fromType === 'peerChannel') {
            const pinfo = s.peerInfoMap.current.get(`channel_${cid}`);
            sender = pinfo?.title || pinfo?.username || cid || t(S.SENDER_USER);
          } else if (fromType === 'peerChat') {
            const pinfo = s.peerInfoMap.current.get(`chat_${cid}`);
            sender = pinfo?.title || cid || t(S.SENDER_USER);
          } else {
            sender = s.userNameMap.current.get(uid || cid) || uid || cid || t(S.SENDER_USER);
          }
          const richDbg = (msg as any).rich_message ? JSON.stringify((msg as any).rich_message).slice(0,2000) : '-';
          updLog.debug('[upd-dbg] processNewMsg id=', msg.id, 'len=', (msg.message || '').length, 'rm=', !!(msg as any).reply_markup, 'media=', msg.media?._ || '-', 'keys=', Object.keys(msg).join(','), 'rich=', richDbg);
          if ((msg as any).rich_message?.blocks) {
            try {
              const blocks = (msg as any).rich_message.blocks;
              updLog.debug('[blocks-dbg] total', blocks.length, 'types', blocks.map((b:any)=> b._).join(','));
              for (let bi=0; bi<blocks.length; bi++) {
                const b = blocks[bi];
                const txt = b.text ? JSON.stringify(b.text).slice(0,4000) : 'no-text';
                const cap = b.caption ? JSON.stringify(b.caption).slice(0,2000) : 'no-cap';
                updLog.debug('[blocks-dbg] block', bi, b._, 'text', txt, 'cap', cap, 'hasRows', !!b.rows);
                if (b.text?.texts) {
                  updLog.debug('[blocks-dbg] block', bi, 'textsLen', b.text.texts.length);
                  for (let i=0;i<b.text.texts.length;i++) {
                    const t = b.text.texts[i];
                    updLog.debug('[blocks-dbg] texts['+i+']', t._ , JSON.stringify(t).slice(0,1000));
                  }
                }
                if (b.blocks) {
                  updLog.debug('[blocks-dbg] block', bi, 'inner blocks', b.blocks.length, b.blocks.map((x:any)=> x._).join(','));
                  for (let j=0;j<b.blocks.length;j++) {
                    const ib = b.blocks[j];
                    updLog.debug('[blocks-dbg] inner', j, ib._ , JSON.stringify(ib.text || ib).slice(0,1000));
                  }
                }
              }
              const qBlocks = blocks.filter((b:any)=> b._==='pageBlockBlockquote' || b._==='pageBlockBlockquoteBlocks');
              for (const qb of qBlocks) {
                const txt = qb.text ? JSON.stringify(qb.text).slice(0,8000) : 'no-text';
                const cap = qb.caption ? JSON.stringify(qb.caption).slice(0,2000) : 'no-cap';
                const textsLen = qb.text?.texts?.length || 0;
                updLog.debug('[quote-dbg] raw block', qb._ , 'textsLen', textsLen, 'text', txt, 'cap', cap);
              }
            } catch {}
          }
          if ((msg as any).rich_message?.blocks?.[0]?.rows) {
            try {
              const rows = (msg as any).rich_message.blocks[0].rows;
              const sample = rows.slice(1,3).map((r:any)=> r.cells.slice(1,4).map((c:any)=> c.text?._ + ':' + (c.text?.text?.alt || c.text?.text || '').slice(0,5) + ':' + String(c.text?.type?.data || '').slice(0,20)).join('|')).join(' // ');
              updLog.debug('[upd-dbg] board sample rows1-2:', sample.slice(0,800));
              const allCells: any[] = [];
              for (const row of rows) for (const cell of (row.cells||[])) if (cell?.text?.type?.data) allCells.push({sq: (cell.text?.text?.alt || ''), data: String(cell.text.type.data).slice(0,30)});
              updLog.info('[upd-dbg] board cells with data:', JSON.stringify(allCells).slice(0,1200));

              const boardDump = rows.map((row:any, ri:number)=> {
                const rank = row.cells?.[0]?.text?.text || '?';
                const cells = (row.cells||[]).slice(1,9).map((c:any)=> {
                  const alt = c.text?.text?.alt || c.text?.alt || c.text?.text || '?';
                  const doc = c.text?.document_id || c.text?.text?.document_id || '';
                  const d = String(c.text?.type?.data || '').slice(0,20);
                  return `${alt}(${String(doc).slice(-4)}):${d.slice(0,10)}`;
                }).join(' ');
                return `r${ri}:${rank}|${cells}`;
              }).join(' // ');
              updLog.debug('[upd-dbg] board dump:', boardDump.slice(0,2000));
              try {
                const pos = rows.map((row: any) => {
                  const rankCell = row.cells?.[0]?.text;
                  const rank = (rankCell?.text && typeof rankCell.text === 'string' ? rankCell.text : rankCell?.text?.alt) || '?';
                  const cells = (row.cells || []).slice(1, 9).map((c: any) => {
                    const inner = c?.text?.text && typeof c.text.text === 'object' ? c.text.text : null;
                    const alts: string[] = [];
                    let doc = '';
                    if (inner && inner._ === 'textCustomEmoji' && inner.alt) { alts.push(inner.alt); doc = String(inner.document_id ?? ''); }
                    else if (inner && inner._ === 'textConcat' && Array.isArray(inner.texts)) {
                      for (const x of inner.texts) if (x && x._ === 'textCustomEmoji' && x.alt) { alts.push(x.alt); if (!doc) doc = String(x.document_id ?? ''); }
                    }
                    else if (typeof c?.text?.text === 'string') alts.push(c.text.text);
                    else if (typeof inner === 'string') alts.push(inner);
                    const label = alts.length ? alts.join('+') : '·';
                    return doc ? `${label}(${doc.slice(-4)})` : label;
                  }).join(',');
                  return `${rank}:${cells}`;
                }).join(' | ');
                updLog.info('[upd-dbg] board pos msg=' + msg.id + ' edit=' + ((msg as any).edit_date || 0) + ' ' + pos.slice(0, 1500));
              } catch {}
            } catch {}
          }
          const parsedReactions = parseServerReactions(msg.reactions);
          const parsedRepliesRaw = parseMessageReplies(msg.replies);
          const parsedReplies = parsedRepliesRaw
            ? hydrateMessageReplies(parsedRepliesRaw, u.users, u.chats)
            : undefined;
          const rawTopic = topicIdOfRaw(msg);
          const msgTopic = rawTopic || commentsTopicIdForMessage(s, cacheKey, msg);
          const m: Message = {
            id: msg.id || 0, fromId: msg.from_id,
            sender,
            date: msg.date || 0, edit_date: (msg as any).edit_date || 0, message: msg.message || '',
            out: !!msg.out, peerId: msg.peer_id, media: msg.media, action: msg.action, entities: msg.entities,
            replyToMsgId: repliedMsgIdOfRaw(msg) || undefined,
            topicId: msgTopic || undefined,
            replyMarkup: (msg as any).reply_markup,
            richMessage: (msg as any).rich_message,
            groupedId: msg.grouped_id, fwdFrom: msg.fwd_from,
            ...(parsedReactions !== undefined ? { reactions: parsedReactions } : {}),
            ...(parsedReplies ? { replies: parsedReplies } : {}),
            views: typeof msg.views === 'number' ? msg.views : undefined,
            ...resolveFwdHeader(s, msg.fwd_from, u.users, u.chats),
          };
          if (fromType === 'peerUser' && uid && !s.userNameMap.current.has(uid)) {
            fetchPeerInfo(s, 'user', uid);
          }
          try {
            const richIds = new Set<string>();
            if ((m as any).richMessage) collectCustomIds((m as any).richMessage, richIds);
            if ((m as any).replyMarkup) collectCustomIds((m as any).replyMarkup, richIds);
            if (richIds.size > 0 && typeof window !== 'undefined') {
              window.dispatchEvent(new CustomEvent('tg-fetch-custom-emoji', { detail: { ids: [...richIds] } }));
              try {
                const urls = (s.tgui.current?.state as any)?.documentUrls || {};
                const missing: string[] = [];
                for (const id of richIds) {
                  if (!urls['emojipack-' + id] && !urls['emoji-' + id] && !urls[id]) missing.push(id);
                }
                if (missing.length > 0) {
                  window.dispatchEvent(new CustomEvent('tg-fetch-custom-emoji', { detail: { ids: missing, force: true } }));
                }
              } catch {}
            }
          } catch {}
          let isNew = false;
          let updated: Message[] = [];
          const targetKey = topicCacheKey(cacheKey, msgTopic);
          if (cacheKey) {
            const prevList = s.messagesCache.current.get(targetKey);
            const base = Array.isArray(prevList) ? prevList : [];
            const prevMsg = base.find(c => Number(c.id) === Number(m.id));
            if (parsedReactions === undefined && prevMsg?.reactions !== undefined) m.reactions = prevMsg.reactions;
            const prevEdit = prevMsg?.edit_date || 0;
            const nextEdit = m.edit_date || 0;
            if (prevMsg && prevEdit > 0 && nextEdit > 0 && nextEdit < prevEdit) {
              updLog.info('[upd-dbg] stale edit dropped id=', m.id, 'incoming edit=', m.edit_date, 'cached edit=', prevMsg.edit_date);
              return;
            }
            const insertResult = insertHistoryMessage(base, m);
            updated = insertResult.list;
            isNew = insertResult.isNew;
            if (!isNew) {
              try {
                s.tgui.current?.dispatch({ type: 'CLEAR_BUTTON_INACTIVE', messageId: m.id });
              } catch {}
            }
            const log = getLogger('gram-browser');
            log.debug(`[msgs] new ${cacheKey} id=${m.id} out=${m.out} text=${(m.message || '').slice(0, 20)} cacheN=${updated.length} ${isNew ? 'APPEND' : 'REPLACED'}`);
            setMessageCache(s, targetKey, updated);
            if (msgTopic > 1) {
              const cachedTopics = s.topicsCacheRef.current.get(cacheKey);
              if (cachedTopics && !cachedTopics.some((t: any) => t.id === msgTopic)) {
                s.topicsCacheRef.current.delete(cacheKey);
              }
            }
            const activeKey = s.selectedPeerRef.current ? `${s.selectedPeerRef.current.type}_${s.selectedPeerRef.current.id}` : '';
            const viewingTopic = activeTopicId(s, activeKey);
            const visibleNow = !!activeKey && activeKey === cacheKey && (viewingTopic <= 0 || messageInTopic(m.id, msgTopic, viewingTopic));
            if (visibleNow) {
              scheduleMessagesFlush(s);
              if (!m.out && m.id && viewingTopic > 1) {
                s.tgService.current?.readDiscussion(s.selectedPeerRef.current!, viewingTopic, m.id).catch(() => {});
              } else if (!m.out && m.id && viewingTopic <= 1) {
                applyReadReceipt(s, targetKey, m.id);
                s.tgService.current?.readHistory(s.selectedPeerRef.current!, m.id).catch(() => {});
              }
            }
          }
          const dialogEntry = cacheKey ? findDialogEntry(s, cacheKey) : null;
          if (dialogEntry) {
            const listRef = dialogEntry.folderId === ARCHIVE_FOLDER_ID ? s.archivedDialogsRef : s.dialogsRef;
            const currentList = listRef?.current || (dialogEntry.folderId === ARCHIVE_FOLDER_ID ? [] : s.dialogsRef.current);
            const dialogIdx = currentList.findIndex(d => d.peer.id === peerId && d.peer.type === peerType);
            if (dialogIdx >= 0) {
              const dialogs = [...currentList];
              const isActiveChat = s.selectedPeerRef.current && `${s.selectedPeerRef.current.type}_${s.selectedPeerRef.current.id}` === cacheKey;
              const prev = dialogs[dialogIdx];
              const prevUnread = Number(prev.unreadCount) || 0;
              const prevTop = prev.topMessage || 0;
              const advance = (m.id || 0) > 0 && (m.id || 0) >= prevTop;
              const preview = m.message ? { text: m.message, entities: m.entities } : dialogPreviewText(m);
              const lastMsg = advance ? (preview.text || prev.lastMsg) : prev.lastMsg;
              const lastMsgEntities = advance ? (preview.text ? preview.entities : prev.lastMsgEntities) : prev.lastMsgEntities;
              const nextUnread = m.out ? prevUnread : (isActiveChat ? prev.unreadCount : (isNew ? prevUnread + 1 : prevUnread));
              dialogs[dialogIdx] = {
                ...prev, topMessage: advance ? (m.id || prev.topMessage) : prev.topMessage,
                lastMsg,
                lastMsgEntities,
                date: advance ? (m.date || prev.date) : prev.date,
                unreadCount: nextUnread,
              };
              if (listRef) listRef.current = dialogs;
              else s.dialogsRef.current = dialogs;
              if (dialogEntry.folderId === ARCHIVE_FOLDER_ID && nextUnread !== prevUnread) {
                adjustArchiveUnread(s, nextUnread - prevUnread, (nextUnread > 0 ? 1 : 0) - (prevUnread > 0 ? 1 : 0));
              }
              scheduleDialogsFlush(s);
              addOrphanedDialog(s, cacheKey, dialogs[dialogIdx]);
            }
          } else if (!m.out && peerId) {
            const pinfo = s.peerInfoMap.current.get(cacheKey) || {};
            const hasName = pinfo.firstName || pinfo.lastName || pinfo.username || pinfo.title;
            const preview = dialogPreviewText(m);
            s.dialogsRef.current = [{
              peer: { type: peerType as any, id: peerId, ...pinfo },
              topMessage: m.id, unreadCount: 1, lastMsg: preview.text || m.message, lastMsgEntities: preview.entities || m.entities, date: m.date
            }, ...s.dialogsRef.current];
            scheduleDialogsFlush(s);
            if (!hasName) {
              fetchPeerInfo(s, peerType, peerId).then(() => {
                const updated = s.peerInfoMap.current.get(cacheKey);
                if (updated) {
                  s.dialogsRef.current = s.dialogsRef.current.map(d =>
                    d.peer.id === peerId && d.peer.type === peerType
                      ? { ...d, peer: { ...d.peer, ...updated } }
                      : d
                  );
                  scheduleDialogsFlush(s);
                }
              });
            }
          }
        };
        updLog.debug('[upd-dbg] update', u._, 'msgLen=', (u.message || '').length, 'inner=', u.update?._ || '-', 'msgs=', Array.isArray(u.updates) ? u.updates.map((x: any) => x._).join(',') : '-');
        const pushMsg = u.message || (u.messages?.[0]);
        if (pushMsg) {
          processNewMsg(pushMsg);
        }
        if (u._ === 'updateShort' && u.update?._ === 'updateMessagePoll') applyUpdateMessagePoll(s, u.update);
        if (u._ === 'updateMessageReactions') applyUpdateMessageReactions(s, u);
        if (u._ === 'updateShort' && u.update?._ === 'updateMessageReactions') applyUpdateMessageReactions(s, u.update);
        if (u._ === 'updateShort' && u.update?._ === 'updateStory') void fetchStories(s, { force: true });
        if (u._ === 'updateStory') { void fetchStories(s, { force: true }); applyStoryUpdate(s, u); }
        if (u._ === 'updateShort' && u.update) applyStoryUpdate(s, u.update);
        if (u._ === 'updateShort' && u.update?._ === 'updateNewMessage') processNewMsg(u.update.message);
        if (u._ === 'updateShort' && u.update?._ === 'updateNewChannelMessage') processNewMsg(u.update.message);
        if (u._ === 'updateShort' && u.update?._ === 'updateEditMessage') processNewMsg(u.update.message);
        if (u._ === 'updateShort' && u.update?._ === 'updateEditChannelMessage') processNewMsg(u.update.message);
        if (isTypingUpdate(u)) handleTypingUpdate(u, {
          typingMap: s.typingMap.current,
          typingTimers: s.typingTimers.current,
          lastDialogTyping: s.lastDialogTyping.current,
          lastHeaderTyping: s.lastHeaderTyping,
          selectedPeerRef: s.selectedPeerRef,
          tgui: s.tgui,
          userNameMap: s.userNameMap.current,
        });
        if (u._ === 'updateShort' && isTypingUpdate(u.update)) handleTypingUpdate(u.update, {
          typingMap: s.typingMap.current,
          typingTimers: s.typingTimers.current,
          lastDialogTyping: s.lastDialogTyping.current,
          lastHeaderTyping: s.lastHeaderTyping,
          selectedPeerRef: s.selectedPeerRef,
          tgui: s.tgui,
          userNameMap: s.userNameMap.current,
        });
        if (u._ === 'updateLoginToken' || (u._ === 'updateShort' && u.update?._ === 'updateLoginToken')) {
          try {
            if (typeof window !== 'undefined' && s.tgui.current?.state.page === 'auth') {
              addLog(s, 'Login token update observed, QR poll will adopt it');
            }
          } catch {}
        }
        if (u._ === 'updateNewAuthorization' || (u._ === 'updateShort' && u.update?._ === 'updateNewAuthorization')) {
          try {
            const au = u._ === 'updateShort' ? u.update : u;
            addLog(s, 'New authorization hash=' + String(au?.hash || ''));
          } catch {}
        }
        if (u._ === 'updateShortMessage') {
          processNewMsg({ id: u.id, from_id: { _: 'peerUser', user_id: u.user_id }, peer_id: { _: 'peerUser', user_id: u.user_id }, date: u.date, message: u.message, out: !!u.out, media: u.media, entities: u.entities, replyMarkup: (u as any).reply_markup, richMessage: (u as any).rich_message });
        }
        if (u._ === 'updateShortChatMessage') {
          processNewMsg({ id: u.id, from_id: { _: 'peerUser', user_id: u.from_id }, peer_id: { _: 'peerChat', chat_id: u.chat_id }, date: u.date, message: u.message, out: !!u.out, media: u.media, entities: u.entities, replyMarkup: (u as any).reply_markup, richMessage: (u as any).rich_message });
        }
        const handleReadHistoryInbox = (upd: any) => {
          if (upd._ === 'updateReadChannelInbox' || (upd.channel_id != null && !upd.peer)) {
            const cid = upd.channel_id?.toString();
            if (!cid) return;
            const still = typeof upd.still_unread_count === 'number' ? upd.still_unread_count : undefined;
            applyReadReceipt(s, `channel_${cid}`, Number(upd.max_id) || 0, still);
            return;
          }
          const key = upd.peer?.user_id?.toString() || upd.peer?.chat_id?.toString() || upd.peer?.channel_id?.toString();
          if (!key) return;
          const type = upd.peer?._ === 'peerUser' ? 'user' : upd.peer?._ === 'peerChat' ? 'chat' : 'channel';
          const k = `${type}_${key}`;
          if (upd.max_id === 0) {
            deleteMessageCache(s, k);
            s.historyInitRef.current.delete(k);
            s.maxFetchedIdRef.current.delete(k);
            s.historyEndRef.current.delete(k);
            const entry = findDialogEntry(s, k);
            const dialog = entry?.dialog;
            if (dialog) {
              const prevUnread = Number(dialog.unreadCount) || 0;
              dialog.lastMsg = t(S.HISTORY_CLEARED);
              dialog.topMessage = 0;
              dialog.unreadCount = 0;
              dialog.readInboxMaxId = 0;
              if (entry!.folderId === ARCHIVE_FOLDER_ID && prevUnread !== 0) {
                adjustArchiveUnread(s, -prevUnread, (prevUnread > 0 ? -1 : 0));
              }
              addOrphanedDialog(s, k, dialog);
              scheduleDialogsFlush(s);
              if (s.selectedPeerRef.current && `${s.selectedPeerRef.current.type}_${s.selectedPeerRef.current.id}` === k) {
                s.tgui.current!.setMessages([]);
                try { s.reloadHistoryRef.current?.(); } catch {}
              }
            }
            return;
          }
          const still = typeof upd.still_unread_count === 'number' ? upd.still_unread_count : undefined;
          applyReadReceipt(s, k, Number(upd.max_id) || 0, still);
        };
        const handleReadHistoryOutbox = (upd: any) => {
          let k = '';
          if (upd._ === 'updateReadChannelOutbox' || (upd.channel_id != null && !upd.peer)) {
            const cid = upd.channel_id?.toString();
            if (!cid) return;
            k = `channel_${cid}`;
          } else {
            const key = upd.peer?.user_id?.toString() || upd.peer?.chat_id?.toString() || upd.peer?.channel_id?.toString();
            if (!key) return;
            const type = upd.peer?._ === 'peerUser' ? 'user' : upd.peer?._ === 'peerChat' ? 'chat' : 'channel';
            k = `${type}_${key}`;
          }
          const maxId = Number(upd.max_id) || 0;
          s.readOutboxMap.current.set(k, maxId);
          const entry = findDialogEntry(s, k);
          const d = entry?.dialog;
          if (d && Number(d.readOutboxMaxId) !== maxId) {
            d.readOutboxMaxId = maxId;
            scheduleDialogsFlush(s);
          }
        };
        if (u._ === 'updateReadHistoryInbox' || u._ === 'updateReadChannelInbox') handleReadHistoryInbox(u);
        if (u._ === 'updateReadHistoryOutbox' || u._ === 'updateReadChannelOutbox') handleReadHistoryOutbox(u);
        if (u._ === 'updateShort' && u.update) {
          if (u.update._ === 'updateReadHistoryInbox' || u.update._ === 'updateReadChannelInbox') handleReadHistoryInbox(u.update);
          if (u.update._ === 'updateReadHistoryOutbox' || u.update._ === 'updateReadChannelOutbox') handleReadHistoryOutbox(u.update);
        }
        if (u._ === 'updatePeerWallpaper') { applyPeerWallpaper(s, u); }
        if (u._ === 'updateShort' && u.update?._ === 'updatePeerWallpaper') { applyPeerWallpaper(s, u.update); }
        if (u._ === 'updateFolderPeers') applyFolderPeersUpdate(s, u);
        if (u._ === 'updateShort' && u.update?._ === 'updateFolderPeers') applyFolderPeersUpdate(s, u.update);
        if (u._ === 'updateDialogFilter' || u._ === 'updateDialogFilterOrder' || u._ === 'updateDialogFilters') applyDialogFilterUpdate(s, u);
        if (u._ === 'updateShort' && u.update && (u.update._ === 'updateDialogFilter' || u.update._ === 'updateDialogFilterOrder' || u.update._ === 'updateDialogFilters')) applyDialogFilterUpdate(s, u.update);
        if ((u._ === 'updates' || u._ === 'updatesCombined') && Array.isArray(u.updates)) {
          for (const upd of u.updates) {
            if (typeof upd.pts === 'number') rememberUpdateState({ pts: upd.pts + (upd.pts_count || 0) });
            if (upd._ === 'updateMessagePoll') applyUpdateMessagePoll(s, upd);
            if (upd._ === 'updateMessageReactions') applyUpdateMessageReactions(s, upd);
            if (upd._ === 'updateStory') void fetchStories(s, { force: true });
            applyStoryUpdate(s, upd);
            if (upd._ === 'updatePeerWallpaper') applyPeerWallpaper(s, upd);
            if (upd._ === 'updateFolderPeers') applyFolderPeersUpdate(s, upd);
            if (upd._ === 'updateDialogFilter' || upd._ === 'updateDialogFilterOrder' || upd._ === 'updateDialogFilters') applyDialogFilterUpdate(s, upd);
            if (upd._ === 'updateNewMessage' || upd._ === 'updateNewChannelMessage') processNewMsg(upd.message);
            if (upd._ === 'updateEditMessage' || upd._ === 'updateEditChannelMessage') processNewMsg(upd.message);
            const applyMsgDeletions = (peerKey: string, deletedIds: Set<number>, deleteIncoming: boolean): boolean => {
              const cached = s.messagesCache.current.get(peerKey);
              if (!Array.isArray(cached)) return false;
              const before = cached.length;
              const filtered = filterDeletedMessages(cached, deletedIds, deleteIncoming);
              if (filtered.length === before) return false;
              setMessageCache(s, peerKey, filtered);
              const entry = findDialogEntry(s, peerKey);
              const dialog = entry?.dialog;
              if (dialog) {
                const prevUnread = Number(dialog.unreadCount) || 0;
                const readMax = Number(dialog.readInboxMaxId) || 0;
                const deletedUnread = cached.reduce((count, m: any) => (!m.out && deletedIds.has(Number(m.id)) && Number(m.id) > readMax ? count + 1 : count), 0);
                if (filtered.length > 0) {
                  const last = filtered[filtered.length - 1];
                  const preview = dialogPreviewText(last as any);
                  dialog.lastMsg = preview.text || t(S.API_NON_TEXT_MSG);
                  dialog.lastMsgEntities = preview.entities;
                  dialog.topMessage = last.id;
                  if (deletedUnread > 0 && prevUnread > 0) {
                    dialog.unreadCount = Math.max(0, prevUnread - deletedUnread);
                    if (entry!.folderId === ARCHIVE_FOLDER_ID) {
                      const nextUnread = dialog.unreadCount;
                      adjustArchiveUnread(s, nextUnread - prevUnread, (nextUnread > 0 ? 1 : 0) - (prevUnread > 0 ? 1 : 0));
                    }
                  }
                } else {
                  dialog.lastMsg = t(S.HISTORY_CLEARED);
                  dialog.topMessage = 0;
                  dialog.unreadCount = 0;
                  if (entry!.folderId === ARCHIVE_FOLDER_ID && prevUnread !== 0) {
                    adjustArchiveUnread(s, -prevUnread, (prevUnread > 0 ? -1 : 0));
                  }
                  addOrphanedDialog(s, peerKey, dialog);
                }
                scheduleDialogsFlush(s);
              }
              return true;
            };
            if (upd._ === 'updateDeleteMessages') {
              const deletedIds: Set<number> = new Set((upd.messages || []).map((id: any) => Number(id)));
              if (deletedIds.size > 0) {
                const sk = s.selectedPeerRef.current ? `${s.selectedPeerRef.current.type}_${s.selectedPeerRef.current.id}` : '';
                let anyChanged = false;
                for (const [k] of s.messagesCache.current.entries()) {
                  if (applyMsgDeletions(k, deletedIds, k === sk)) anyChanged = true;
                }
                if (anyChanged && s.selectedPeerRef.current) {
                  const sk = `${s.selectedPeerRef.current.type}_${s.selectedPeerRef.current.id}`;
                  if (s.messagesCache.current.has(sk)) scheduleMessagesFlush(s);
                }
              }
            }
            if (upd._ === 'updateDeleteChannelMessages') {
              const channelId = upd.channel_id?.toString();
              if (channelId) {
                const deletedIds: Set<number> = new Set((upd.messages || []).map((id: any) => Number(id)));
                const k = `channel_${channelId}`;
                if (applyMsgDeletions(k, deletedIds, true) && s.selectedPeerRef.current?.type === 'channel' && s.selectedPeerRef.current?.id === channelId) {
                  scheduleMessagesFlush(s);
                }
              }
            }
            if (upd._ === 'updateReadHistoryOutbox' || upd._ === 'updateReadChannelOutbox') handleReadHistoryOutbox(upd);
            if (upd._ === 'updateReadHistoryInbox' || upd._ === 'updateReadChannelInbox') handleReadHistoryInbox(upd);
            if (upd._ === 'updateLoginToken') {
              try {
                if (typeof window !== 'undefined' && s.tgui.current?.state.page === 'auth') {
                  addLog(s, 'Login token update observed, QR poll will adopt it');
                }
              } catch {}
            }
            if (upd._ === 'updateNewAuthorization') {
              try {
                addLog(s, 'New authorization hash=' + String(upd?.hash || ''));
              } catch {}
            }
            if (isTypingUpdate(upd)) {
              handleTypingUpdate(upd, {
                typingMap: s.typingMap.current,
                typingTimers: s.typingTimers.current,
                lastDialogTyping: s.lastDialogTyping.current,
                lastHeaderTyping: s.lastHeaderTyping,
                selectedPeerRef: s.selectedPeerRef,
                tgui: s.tgui,
                userNameMap: s.userNameMap.current,
              });
            }
          }
        }
      }
    } catch (e: any) {
      addLog(s, tpl(S.LOG_UPDATE_PARSE_ERROR, { error: e.message }));
    }
  };
}
