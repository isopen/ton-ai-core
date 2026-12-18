import { serializePeer } from '@ton-ai/telegram/dist/types';
import { t, S } from '@ton-ai/gram-lang';
import { getLogger } from '@ton-ai/gram-debug';
import { buildPeerBlurThumb } from '@ton-ai/gram-ui';
import type { Message, MessageReplies, PeerInfo, SelectedTopic } from '@ton-ai/gram-ui';
import type { GramState } from './gram-state';
import { insertHistoryMessage } from './gram-history';
import { parseServerReactions } from './gram-reactions';
import {
  setMessageCache,
  topicCacheKey,
  repliedMsgIdOfRaw,
  resolveFwdHeader,
  dispatchAvatarDownload,
  parseMessageReplies,
  hydrateMessageReplies,
} from './gram-utils';

const commentsLog = getLogger('gram-browser:comments');
const openingComments = new Set<string>();

export interface DiscussionRootInfo {
  root: any;
  chat: any | null;
  channelId: string;
}

export function findDiscussionRoot(result: any, fallbackChannelId?: string): DiscussionRootInfo | null {
  const messages: any[] = Array.isArray(result?.messages) ? result.messages : [];
  const root = messages[messages.length - 1];
  if (!root || root.id == null) return null;
  const chats: any[] = Array.isArray(result?.chats) ? result.chats : [];
  const rootPeer = root.peer_id;
  const rootChannelId = rootPeer && rootPeer._ === 'peerChannel' && rootPeer.channel_id != null
    ? String(rootPeer.channel_id)
    : '';
  const knownChannelId = rootChannelId || (fallbackChannelId != null ? String(fallbackChannelId) : '');
  let chat = knownChannelId ? chats.find((c: any) => c && String(c.id) === knownChannelId) : undefined;
  if (!chat && !knownChannelId) {
    chat = chats.find((c: any) => c && (c._ === 'channel' || c.megagroup === true || c.access_hash != null));
  }
  const channelId = knownChannelId || (chat?.id != null ? String(chat.id) : '');
  if (!channelId) return null;
  return { root, chat: chat || null, channelId };
}

function buildDiscussionPeer(chat: any, channelId: string): PeerInfo {
  const photo = chat?.photo;
  const thumb = photo ? buildPeerBlurThumb(photo) : '';
  return {
    type: 'channel',
    id: channelId,
    group: true,
    ...(chat?.access_hash != null ? { accessHash: String(chat.access_hash) } : {}),
    ...(chat?.title ? { title: String(chat.title) } : {}),
    ...(chat?.username ? { username: String(chat.username) } : {}),
    ...(photo ? { photo } : {}),
    ...(photo?.photo_id != null ? { photoId: String(photo.photo_id) } : {}),
    ...(thumb ? { blurUrl: thumb } : {}),
    ...(chat?.forum ? { forum: true } : {}),
  };
}

function hydrateCommentContext(s: GramState, users: any[], chats: any[], discussionPeer: PeerInfo): void {
  for (const user of users) {
    if (!user || user.id == null) continue;
    const uid = String(user.id);
    const name = [user.first_name, user.last_name].filter(Boolean).join(' ') || user.username || '';
    if (name) s.userNameMap.current.set(uid, name);
    s.peerInfoMap.current.set(`user_${uid}`, {
      firstName: user.first_name,
      lastName: user.last_name,
      username: user.username,
    });
    if (user.photo?.photo_id) dispatchAvatarDownload('user', uid, user.photo);
  }
  for (const chat of chats) {
    if (!chat || chat.id == null) continue;
    const cid = String(chat.id);
    const type = chat._ === 'channel' ? 'channel' : 'chat';
    s.peerInfoMap.current.set(`${type}_${cid}`, {
      title: chat.title,
      username: chat.username,
    });
    if (type === 'channel' && chat.photo?.photo_id) dispatchAvatarDownload('channel', cid, chat.photo);
  }
  s.peerInfoMap.current.set(`channel_${discussionPeer.id}`, {
    title: discussionPeer.title,
    username: discussionPeer.username,
  });
  if (discussionPeer.photo?.photo_id) dispatchAvatarDownload('channel', discussionPeer.id, discussionPeer.photo);
}

function senderNameOf(s: GramState, raw: any, users: any[], chats: any[]): string {
  const fid = raw?.from_id;
  if (fid?._ === 'peerUser') {
    const uid = fid.user_id?.toString() || '';
    const user = users.find((x: any) => x && String(x.id) === uid);
    const name = user
      ? ([user.first_name, user.last_name].filter(Boolean).join(' ') || user.username || '')
      : '';
    return name || s.userNameMap.current.get(uid) || '';
  }
  if (fid?._ === 'peerChannel') {
    const cid = fid.channel_id?.toString() || '';
    const chat = chats.find((x: any) => x && String(x.id) === cid);
    return chat?.title || s.peerInfoMap.current.get(`channel_${cid}`)?.title || '';
  }
  if (fid?._ === 'peerChat') {
    const cid = fid.chat_id?.toString() || '';
    const chat = chats.find((x: any) => x && String(x.id) === cid);
    return chat?.title || s.peerInfoMap.current.get(`chat_${cid}`)?.title || '';
  }
  if (typeof raw?.sender === 'string' && raw.sender) return raw.sender;
  return '';
}

function buildRootMessage(s: GramState, raw: any, users: any[], chats: any[], topicId: number): Message {
  const fwd = resolveFwdHeader(s, raw.fwd_from, users, chats);
  const sender = senderNameOf(s, raw, users, chats) || fwd.fwdName || t(S.SENDER_USER);
  const repliesRaw: MessageReplies | undefined = parseMessageReplies(raw.replies);
  const replies = hydrateMessageReplies(repliesRaw, users, chats);
  const reactions = parseServerReactions(raw.reactions);
  return {
    id: Number(raw.id) || 0,
    fromId: raw.from_id ?? null,
    sender,
    date: Number(raw.date) || 0,
    ...(raw.edit_date ? { edit_date: Number(raw.edit_date) } : {}),
    message: raw.message || '',
    out: !!raw.out,
    peerId: raw.peer_id ?? null,
    ...(raw.media ? { media: raw.media } : {}),
    ...(raw.action ? { action: raw.action } : {}),
    ...(raw.entities ? { entities: raw.entities } : {}),
    ...(repliedMsgIdOfRaw(raw) ? { replyToMsgId: repliedMsgIdOfRaw(raw) } : {}),
    ...(topicId > 1 ? { topicId } : {}),
    ...(raw.reply_markup ? { replyMarkup: raw.reply_markup } : {}),
    ...(raw.rich_message ? { richMessage: raw.rich_message } : {}),
    ...(raw.grouped_id != null ? { groupedId: raw.grouped_id } : {}),
    ...(raw.fwd_from ? { fwdFrom: raw.fwd_from } : {}),
    ...(reactions !== undefined ? { reactions } : {}),
    ...(typeof raw.views === 'number' ? { views: raw.views } : {}),
    ...(replies ? { replies } : {}),
    ...fwd,
  };
}

export async function openPostComments(s: GramState, peer: PeerInfo, messageId: number): Promise<boolean> {
  const tgui = s.tgui.current;
  const svc = s.tgService.current;
  const id = Number(messageId) || 0;
  if (!peer || peer.type !== 'channel' || id <= 0 || !tgui || !svc) return false;
  const sourceKey = `${peer.type}_${peer.id}`;
  const requestKey = `${sourceKey}:${id}`;
  if (openingComments.has(requestKey)) return false;
  openingComments.add(requestKey);
  const stillOnSource = () => {
    const cur = s.selectedPeerRef.current;
    return !!cur && cur.type === peer.type && String(cur.id) === String(peer.id);
  };
  try {
    const result = await svc.callRpc('messages.getDiscussionMessage', {
      peer: serializePeer(peer),
      msg_id: id,
    });
    if (!result || typeof result !== 'object') throw new Error('empty discussion result');
    const sourceCache = s.messagesCache.current.get(sourceKey);
    const sourceMsg = Array.isArray(sourceCache)
      ? sourceCache.find((m: Message) => Number(m.id) === id)
      : undefined;
    const resolved = findDiscussionRoot(result, sourceMsg?.replies?.channelId);
    if (!resolved) throw new Error('discussion root missing');
    if (!stillOnSource()) return false;
    const users: any[] = Array.isArray(result.users) ? result.users : [];
    const chats: any[] = Array.isArray(result.chats) ? result.chats : [];
    const discussionPeer = buildDiscussionPeer(resolved.chat, resolved.channelId);
    if (!discussionPeer.accessHash) {
      const resolvedChats = await svc.callRpc('channels.getChannels', {
        id: [{ _: 'inputChannel', channel_id: BigInt(resolved.channelId), access_hash: 0n }],
      });
      const list = Array.isArray(resolvedChats?.chats)
        ? resolvedChats.chats
        : Array.isArray(resolvedChats)
          ? resolvedChats
          : [];
      const found: any = list.find((c: any) => c && String(c.id) === String(resolved.channelId));
      if (found) {
        if (found.access_hash != null) discussionPeer.accessHash = String(found.access_hash);
        if (!discussionPeer.title && found.title) discussionPeer.title = String(found.title);
        if (!discussionPeer.username && found.username) discussionPeer.username = String(found.username);
        if (!discussionPeer.photo && found.photo) {
          discussionPeer.photo = found.photo;
          discussionPeer.blurUrl = buildPeerBlurThumb(found.photo) || discussionPeer.blurUrl;
        }
        if (found.forum) discussionPeer.forum = true;
      }
    }
    if (!discussionPeer.accessHash) throw new Error('discussion access hash missing');
    const rootId = Number(resolved.root.id) || 0;
    if (rootId <= 1) throw new Error('invalid discussion message id');
    hydrateCommentContext(s, users, chats, discussionPeer);
    const rootMessage = buildRootMessage(s, resolved.root, users, chats, rootId);
    const discussionKey = `${discussionPeer.type}_${discussionPeer.id}`;
    const cacheKey = topicCacheKey(discussionKey, rootId);
    const existing = s.messagesCache.current.get(cacheKey) || [];
    setMessageCache(s, cacheKey, insertHistoryMessage(existing, rootMessage).list);
    if (!stillOnSource()) return false;
    const topic: SelectedTopic = {
      peerKey: discussionKey,
      topicId: rootId,
      title: t(S.MESSAGE_COMMENTS),
      kind: 'comments',
      originPeer: peer,
      originMessageId: id,
    };
    commentsLog.info('[comments] open post=' + requestKey + ' channel=' + discussionPeer.id + ' root=' + rootId + ' count=' + (rootMessage.replies?.count ?? 0));
    tgui.dispatch({ type: 'SET_SELECTED_PEER', peer: discussionPeer, topic });
    return true;
  } catch (e: any) {
    commentsLog.warn('[comments] open failed post=' + requestKey + ' error=' + (e?.message || String(e)));
    tgui.setError(t(S.MESSAGE_COMMENTS_ERROR));
    return false;
  } finally {
    openingComments.delete(requestKey);
  }
}
