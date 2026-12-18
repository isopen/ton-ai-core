/**
 * @jest-environment jsdom
 */

import { t, S } from '@ton-ai/gram-lang';
import { parseMessageReplies, hydrateMessageReplies, commentsTopicIdForMessage } from '../src/app/gram-utils';
import { findDiscussionRoot, openPostComments } from '../src/app/gram-comments';
import { createCallbacks } from '../src/app/gram-callbacks';

jest.mock('../src/utils/db', () => ({
  dbGet: async () => undefined,
  dbSet: async () => undefined,
  dbDel: async () => undefined,
  dbGetMany: async () => ({}),
  dbKeys: async () => [],
  dbListAvatars: async () => [],
  dbDeleteAvatarByOpfsName: async () => undefined,
  dbCompact: async () => undefined,
  dbClearCacheKeepSession: async () => undefined,
  dbWriteFailures: () => 0,
  setEncryptionKey: async () => undefined,
}));

const tick = (ms = 30) => new Promise<void>((r) => setTimeout(r, ms));

const sourcePeer = { type: 'channel' as const, id: '10', accessHash: '77', title: 'News Channel' };
const discussionPeer = { type: 'channel' as const, id: '222', accessHash: '999', title: 'Discussion', group: true };

function discussionResult(rootId = 777) {
  return {
    _: 'messages.discussionMessage',
    messages: [
      {
        _: 'message',
        id: rootId + 1,
        peer_id: { _: 'peerChannel', channel_id: '222' },
        from_id: { _: 'peerUser', user_id: '55' },
        date: 200,
        message: 'first comment',
      },
      {
        _: 'message',
        id: rootId,
        peer_id: { _: 'peerChannel', channel_id: '222' },
        from_id: { _: 'peerChannel', channel_id: '10' },
        date: 100,
        message: 'channel post',
        fwd_from: {
          _: 'messageFwdHeader',
          from_id: { _: 'peerChannel', channel_id: '10' },
          channel_post: 44,
          date: 100,
        },
        replies: { _: 'messageReplies', replies: 2, replies_pts: 7 },
      },
    ],
    chats: [
      { _: 'channel', id: '222', access_hash: '999', title: 'Discussion', megagroup: true },
      { _: 'channel', id: '10', access_hash: '77', title: 'News Channel' },
    ],
    users: [
      { _: 'user', id: '55', first_name: 'Alice', last_name: 'K', access_hash: '11' },
    ],
  };
}

function makeCommentsState(callRpc: (method: string, params: any) => Promise<any>) {
  const actions: any[] = [];
  const errors: string[] = [];
  const cache = new Map<string, any[]>();
  const ui: any = {
    dispatch: (action: any) => { actions.push(action); },
    setError: (msg: string) => { errors.push(msg); },
  };
  const s: any = {
    selectedPeerRef: { current: { ...sourcePeer } },
    selectedTopicRef: { current: null },
    tgService: { current: { callRpc } },
    tgui: { current: ui },
    messagesCache: { current: cache },
    userNameMap: { current: new Map<string, string>() },
    peerInfoMap: { current: new Map<string, any>([['channel_10', { title: 'News Channel' }]]) },
  };
  return { s, actions, errors, cache, ui };
}

describe('message replies parsing', () => {
  test('parses channel comment metadata', () => {
    expect(parseMessageReplies({
      _: 'messageReplies',
      comments: true,
      replies: 5,
      replies_pts: 91,
      channel_id: '222',
      max_id: 710,
      read_max_id: 700,
      recent_repliers: [{ _: 'peerUser', user_id: '5' }],
    })).toEqual({
      comments: true,
      count: 5,
      pts: 91,
      channelId: '222',
      maxId: 710,
      readMaxId: 700,
      recentRepliers: [{ type: 'user', id: '5' }],
    });
  });

  test('parses simple group threads without comments flag', () => {
    expect(parseMessageReplies({ _: 'messageReplies', replies: 1, replies_pts: 3 })).toEqual({
      comments: false,
      count: 1,
      pts: 3,
    });
  });

  test('ignores missing or unrelated values', () => {
    expect(parseMessageReplies(null)).toBeUndefined();
    expect(parseMessageReplies(undefined)).toBeUndefined();
    expect(parseMessageReplies({ _: 'messageReactions', results: [] })).toBeUndefined();
  });

  test('hydrates recent replier names and blur avatars from history users', () => {
    const parsed = parseMessageReplies({
      _: 'messageReplies',
      comments: true,
      replies: 2,
      channel_id: '222',
      recent_repliers: [{ _: 'peerUser', user_id: '5' }],
    });
    const hydrated = hydrateMessageReplies(parsed, [{
      _: 'user',
      id: '5',
      first_name: 'Alice',
      last_name: 'K',
      photo: { _: 'userProfilePhoto', photo_id: '99', sizes: [] },
    }], []);
    expect(hydrated!.recentRepliers).toEqual([{ type: 'user', id: '5', name: 'Alice K' }]);
    expect(hydrateMessageReplies(parsed, [], [])).toBe(parsed);
  });
});

describe('discussion resolution', () => {
  test('finds the discussion chat and root message from the last message', () => {
    const resolved = findDiscussionRoot(discussionResult(777));
    expect(resolved).not.toBeNull();
    expect(resolved!.channelId).toBe('222');
    expect(resolved!.root.id).toBe(777);
    expect(resolved!.chat.title).toBe('Discussion');
  });

  test('uses fallback channel when root peer is absent', () => {
    const resolved = findDiscussionRoot({
      messages: [{ id: 777, message: 'root' }],
      chats: [{ _: 'channel', id: '222', access_hash: '999', title: 'Discussion', megagroup: true }],
    }, '222');
    expect(resolved!.channelId).toBe('222');
    expect(resolved!.chat.id).toBe('222');
  });

  test('maps comments topic by direct and nested replies', () => {
    const base: any = {
      selectedTopicRef: {
        current: {
          peerKey: 'channel_222',
          topicId: 777,
          title: 'Comments',
          kind: 'comments',
          originPeer: sourcePeer,
        },
      },
    };
    expect(commentsTopicIdForMessage(base, 'channel_222', { id: 777 })).toBe(777);
    expect(commentsTopicIdForMessage(base, 'channel_222', {
      id: 800,
      reply_to: { _: 'messageReplyHeader', reply_to_msg_id: 777 },
    })).toBe(777);
    expect(commentsTopicIdForMessage(base, 'channel_222', {
      id: 801,
      reply_to: { _: 'messageReplyHeader', reply_to_msg_id: 800, reply_to_top_id: 777 },
    })).toBe(777);
    expect(commentsTopicIdForMessage(base, 'channel_222', { id: 802 })).toBe(0);
    expect(commentsTopicIdForMessage(base, 'channel_333', {
      id: 803,
      reply_to: { _: 'messageReplyHeader', reply_to_msg_id: 777 },
    })).toBe(0);
  });
});

describe('opening comments from a channel post', () => {
  test('resolves the discussion peer, seeds the root post and navigates to the thread', async () => {
    const calls: any[] = [];
    const { s, actions, cache } = makeCommentsState(async (method, params) => {
      calls.push({ method, params });
      if (method === 'messages.getDiscussionMessage') return discussionResult(777);
      return {};
    });
    cache.set('channel_10', [{ id: 44, replies: { comments: true, count: 2, channelId: '222' } }]);
    const ok = await openPostComments(s, sourcePeer, 44);
    expect(ok).toBe(true);
    expect(calls.length).toBe(1);
    expect(calls[0].method).toBe('messages.getDiscussionMessage');
    expect(String(calls[0].params.msg_id)).toBe('44');
    expect(String(calls[0].params.peer._)).toBe('inputPeerChannel');
    expect(calls[0].params.peer.channel_id).toBe(10n);
    expect(actions.length).toBe(1);
    expect(actions[0].type).toBe('SET_SELECTED_PEER');
    expect(actions[0].peer).toMatchObject({
      type: 'channel',
      id: '222',
      accessHash: '999',
      title: 'Discussion',
      group: true,
    });
    expect(actions[0].topic).toMatchObject({
      peerKey: 'channel_222',
      topicId: 777,
      kind: 'comments',
      originPeer: sourcePeer,
      originMessageId: 44,
      title: t(S.MESSAGE_COMMENTS),
    });
    const seeded = cache.get('channel_222|t777');
    expect(Array.isArray(seeded)).toBe(true);
    expect(seeded![seeded!.length - 1].id).toBe(777);
    expect(seeded![seeded!.length - 1].sender).toBe('News Channel');
    expect(seeded![seeded!.length - 1].fwdName).toBe('News Channel');
    expect(seeded![seeded!.length - 1].replies).toEqual({ comments: false, count: 2, pts: 7 });
  });

  test('resolves the access hash through channels.getChannels when chats lack it', async () => {
    const calls: string[] = [];
    const { s, actions } = makeCommentsState(async (method) => {
      calls.push(method);
      if (method === 'messages.getDiscussionMessage') {
        const result = discussionResult(777);
        result.chats = [{ _: 'channel', id: '222', title: 'Discussion', megagroup: true }, result.chats[1]];
        return result;
      }
      if (method === 'channels.getChannels') {
        return { chats: [{ _: 'channel', id: '222', access_hash: '999', title: 'Discussion' }] };
      }
      return {};
    });
    const ok = await openPostComments(s, sourcePeer, 44);
    expect(ok).toBe(true);
    expect(calls).toEqual(['messages.getDiscussionMessage', 'channels.getChannels']);
    expect(actions[0].peer).toMatchObject({ id: '222', accessHash: '999', title: 'Discussion', group: true });
  });

  test('deduplicates repeated clicks while resolution is in flight', async () => {
    let resolveRpc!: (v: any) => void;
    let rpcCount = 0;
    const { s, actions } = makeCommentsState((method) => {
      rpcCount++;
      return new Promise((resolve) => { resolveRpc = resolve; });
    });
    const first = openPostComments(s, sourcePeer, 44);
    const second = await openPostComments(s, sourcePeer, 44);
    expect(second).toBe(false);
    expect(rpcCount).toBe(1);
    resolveRpc(discussionResult(777));
    expect(await first).toBe(true);
    expect(actions.length).toBe(1);
  });

  test('drops a stale resolution after the user switched chats', async () => {
    let resolveRpc!: (v: any) => void;
    const { s, actions } = makeCommentsState(() => new Promise((resolve) => { resolveRpc = resolve; }));
    const pending = openPostComments(s, sourcePeer, 44);
    s.selectedPeerRef.current = { type: 'channel', id: '333', accessHash: '55', title: 'Other' };
    resolveRpc(discussionResult(777));
    expect(await pending).toBe(false);
    expect(actions).toEqual([]);
  });

  test('shows a localized error when comments cannot be opened', async () => {
    const { s, actions, errors } = makeCommentsState(async () => {
      throw new Error('CHANNEL_PRIVATE');
    });
    const ok = await openPostComments(s, sourcePeer, 44);
    expect(ok).toBe(false);
    expect(actions).toEqual([]);
    expect(errors).toEqual([t(S.MESSAGE_COMMENTS_ERROR)]);
  });
});

describe('comments thread loading and back navigation', () => {
  function makeCallbackState() {
    const historyCalls: any[] = [];
    const ui: any = {
      state: { messages: [] as any[] },
      setMessages: (m: any[]) => { ui.state.messages = m; },
      setLoadingMessages: () => {},
      setTopics: () => {},
      setTopicsLoading: () => {},
      scrollChatToBottom: () => {},
      setDialogs: () => {},
      setError: () => {},
      setScrollRestore: (k: string | null) => { ui.restoreKey = k; },
      addLog: () => {},
      setTypingText: () => {},
      dispatch: (a: any) => {
        if (a.type === 'SET_MESSAGES') ui.state.messages = a.messages;
      },
    };
    const s: any = {
      selectedPeerRef: { current: { ...sourcePeer } },
      selectedTopicRef: { current: null },
      topicsCacheRef: { current: new Map() },
      scrollRestoreRef: { current: new Map() },
      tgui: { current: ui },
      tgService: {
        current: {
          authenticated: true,
          callRpc: async () => ({}),
          fetchHistory: async (peer: any, count: number, maxId: number, topMsgId?: number) => {
            historyCalls.push({ peer, count, maxId, topMsgId });
            if (topMsgId) {
              return {
                messages: [
                  { id: 778, peer_id: { _: 'peerChannel', channel_id: '222' }, from_id: { _: 'peerUser', user_id: '55' }, date: 200, message: 'c1', reply_to: { _: 'messageReplyHeader', reply_to_msg_id: 777 } },
                  { id: 779, peer_id: { _: 'peerChannel', channel_id: '222' }, from_id: { _: 'peerUser', user_id: '55' }, date: 300, message: 'c2', reply_to: { _: 'messageReplyHeader', reply_to_msg_id: 777 } },
                ],
                users: [],
                chats: [],
              };
            }
            return { messages: [], users: [], chats: [] };
          },
          readDiscussion: async () => {},
          readHistory: async () => {},
          cancelPhotoDownloads: async () => {},
          getForumTopics: async () => [],
        },
      },
      messagesCache: { current: new Map<string, any[]>([['channel_222|t777', [{ id: 777, fromId: null, sender: 'News Channel', date: 100, message: 'post', out: false, peerId: null }]]]) },
      dialogsRef: { current: [] },
      archivedDialogsRef: { current: [] },
      userNameMap: { current: new Map<string, string>() },
      peerInfoMap: { current: new Map<string, any>() },
      readOutboxMap: { current: new Map() },
      readInboxMap: { current: new Map() },
      readTopicMap: { current: new Map() },
      loadingHistoryRef: { current: new Set() },
      historyInitRef: { current: new Set() },
      maxFetchedIdRef: { current: new Map() },
      historyEndRef: { current: new Set() },
      cancelDocumentDownloads: () => {},
      readRetryTimersRef: { current: [] },
      scrollReadElRef: { current: null },
      scrollReadHandlerRef: { current: null },
      readTopicMap: { current: new Map() },
      lastHeaderTyping: { current: '' },
      loadStringsRef: { current: async () => {} },
    };
    const cb = createCallbacks(s, () => cb as any);
    return { s, ui, cb, historyCalls };
  }

  test('selectPeer with a comments topic loads replies under the thread key and keeps root pagination separate', async () => {
    const { s, ui, cb, historyCalls } = makeCallbackState();
    const topic = {
      peerKey: 'channel_222',
      topicId: 777,
      title: 'Comments',
      kind: 'comments' as const,
      originPeer: sourcePeer,
      originMessageId: 44,
    };
    cb.selectPeer!(discussionPeer, topic);
    await tick();
    expect(s.selectedPeerRef.current).toBe(discussionPeer);
    expect(s.selectedTopicRef.current).toBe(topic);
    expect(historyCalls[0]).toMatchObject({ topMsgId: 777, maxId: 0 });
    expect(ui.state.messages.map((m: any) => m.id)).toEqual([777, 778, 779]);
    expect(s.maxFetchedIdRef.current.get('channel_222|t777')).toBe(778);
    expect(s.historyInitRef.current.has('channel_222|t777')).toBe(true);
  });

  test('selectPeer back to the source channel clears the comments topic', async () => {
    const { s, ui, cb } = makeCallbackState();
    const topic = {
      peerKey: 'channel_222',
      topicId: 777,
      title: 'Comments',
      kind: 'comments' as const,
      originPeer: sourcePeer,
      originMessageId: 44,
    };
    cb.selectPeer!(discussionPeer, topic);
    await tick();
    cb.selectPeer!(sourcePeer);
    await tick();
    expect(s.selectedPeerRef.current).toBe(sourcePeer);
    expect(s.selectedTopicRef.current).toBeNull();
    expect(ui.state.messages).toEqual([]);
  });
});
