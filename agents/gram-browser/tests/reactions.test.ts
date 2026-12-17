/**
 * @jest-environment jsdom
 */

import {
  parseServerReactions,
  parseChatReactions,
  applyPeerReactionConfigFromFull,
  fetchPeerReactionConfig,
  applyUpdateMessageReactions,
  extractReactionUpdate,
  handleReactionClick,
  clearPendingReactions,
} from '../src/app/gram-reactions';
import { fetchPeerWallpaper } from '../src/app/gram-callbacks';
import { playReactionFx } from '../src/app/gram-events';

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

(global as any).requestAnimationFrame = (cb: any) => setTimeout(() => cb(Date.now()), 0);
(global as any).cancelAnimationFrame = (id: any) => clearTimeout(id);
(global as any).window.requestAnimationFrame = (global as any).requestAnimationFrame;

const flush = (ms = 0) => new Promise((r) => setTimeout(r, ms));

function makeState(callRpc: (method: string, params: any) => Promise<any>, opts: { peer?: any; messages?: any[]; cacheKey?: string } = {}) {
  const peer = opts.peer || { type: 'channel', id: '10', accessHash: '77', title: 'Chan' };
  const cacheKey = opts.cacheKey || `${peer.type}_${peer.id}`;
  const actions: any[] = [];
  const errors: string[] = [];
  const cache = new Map<string, any[]>();
  if (opts.messages) cache.set(cacheKey, opts.messages);
  const ui: any = {
    state: { messages: opts.messages || [] },
    dispatch: (a: any) => {
      actions.push(a);
      if (a.type === 'SET_MESSAGE_REACTIONS') {
        ui.state.messages = (ui.state.messages || []).map((m: any) => Number(m.id) === Number(a.messageId) ? { ...m, reactions: a.reactions } : m);
      }
    },
    setError: (e: string) => errors.push(e),
  };
  const s: any = {
    selectedPeerRef: { current: peer },
    selectedTopicRef: { current: null },
    messagesCache: { current: cache },
    tgService: { current: { callRpc: (...a: any[]) => callRpc(a[0], a[1]) } },
    tgui: { current: ui },
    reactionConfigsAtRef: { current: new Map<string, number>() },
    reactionConfigsInFlightRef: { current: new Set<string>() },
    reactionResetGenRef: { current: 0 },
    messageFlushRef: { current: null },
  };
  return { s, actions, errors, cache, peer, ui };
}

const msg = (id: number, reactions?: any[]) => ({
  id, fromId: null, sender: 'u', date: 1700000000, message: 'hello', out: false, peerId: null,
  ...(reactions ? { reactions } : {}),
});

const reactionUpdate = (msgId: number, results: any[], channelId = '10') => ({
  _: 'updates',
  updates: [{
    _: 'updateMessageReactions',
    peer: { _: 'peerChannel', channel_id: channelId },
    msg_id: msgId,
    reactions: { _: 'messageReactions', results },
  }],
});

const rc = (emoticon: string, count: number, chosenOrder?: number) => ({
  _: 'reactionCount',
  reaction: { _: 'reactionEmoji', emoticon },
  count,
  ...(chosenOrder !== undefined ? { chosen_order: chosenOrder } : {}),
});

describe('server reaction parsing', () => {
  test('parses emoji, custom and paid reactions with chosen flags', () => {
    expect(parseServerReactions({
      _: 'messageReactions',
      results: [
        rc('👍', 2, 1),
        rc('🔥', 1),
        { _: 'reactionCount', reaction: { _: 'reactionCustomEmoji', document_id: '777' }, count: 3 },
        { _: 'reactionCount', reaction: { _: 'reactionPaid' }, count: 4 },
      ],
    })).toEqual([
      { emoji: '👍', count: 2, chosen: true, chosenOrder: 1 },
      { emoji: '🔥', count: 1, chosen: false },
      { emoji: '', documentId: '777', count: 3, chosen: false },
      { emoji: '⭐', count: 4, chosen: false, paid: true },
    ]);
    expect(parseServerReactions({ _: 'messageReactions', results: [] })).toEqual([]);
    expect(parseServerReactions(null)).toBeUndefined();
  });

  test('parses chat reaction sets', () => {
    expect(parseChatReactions({ _: 'chatReactionsNone' })).toEqual({ enabled: false });
    expect(parseChatReactions({ _: 'chatReactionsAll', allow_custom: true })).toEqual({ enabled: true, allowCustom: true });
    expect(parseChatReactions({
      _: 'chatReactionsSome',
      reactions: [
        { _: 'reactionEmoji', emoticon: '👍' },
        { _: 'reactionEmoji', emoticon: '❤' },
        { _: 'reactionCustomEmoji', document_id: '55' },
      ],
    })).toEqual({
      enabled: true,
      allowedEmojis: ['👍', '❤'],
      allowedCustomEmojis: ['55'],
      allowCustom: true,
    });
    expect(parseChatReactions({ _: 'chatReactionsSome', reactions: [] })).toEqual({
      enabled: true,
      allowedEmojis: [],
      allowedCustomEmojis: [],
      allowCustom: false,
    });
  });
});

describe('reaction config loading', () => {
  afterEach(() => { clearPendingReactions(); });

  test('basic chat fetches messages.getFullChat and stores available reactions', async () => {
    const calls: any[] = [];
    const { s, actions } = makeState(async (method, params) => {
      calls.push([method, params]);
      return {
        _: 'messages.chatFull',
        full_chat: { _: 'chatFull', available_reactions: { _: 'chatReactionsSome', reactions: [{ _: 'reactionEmoji', emoticon: '🔥' }] } },
      };
    }, { peer: { type: 'chat', id: '3' } });
    await fetchPeerReactionConfig(s, { type: 'chat', id: '3' });
    expect(calls[0][0]).toBe('messages.getFullChat');
    expect(calls[0][1]).toEqual({ chat_id: 3n });
    expect(actions).toContainEqual({
      type: 'SET_PEER_REACTION_CONFIG',
      peerKey: 'chat_3',
      config: { enabled: true, allowedEmojis: ['🔥'], allowedCustomEmojis: [], allowCustom: false },
    });
    await fetchPeerReactionConfig(s, { type: 'chat', id: '3' });
    expect(calls).toHaveLength(1);
  });

  test('channel full info applies both available reactions and wallpaper', async () => {
    const wall = { _: 'wallPaperNoFile', id: '3', settings: { background_color: 0xFF445566 } };
    const { s, actions } = makeState(async () => ({
      _: 'messages.chatFull',
      full_chat: {
        _: 'channelFull',
        wallpaper: wall,
        available_reactions: { _: 'chatReactionsSome', reactions: [{ _: 'reactionEmoji', emoticon: '👍' }] },
      },
    }));
    await fetchPeerWallpaper(s, { type: 'channel', id: '10', accessHash: '77' });
    expect(actions).toContainEqual({ type: 'SET_PEER_WALLPAPER', peerKey: 'channel_10', wallpaper: wall });
    expect(actions).toContainEqual({
      type: 'SET_PEER_REACTION_CONFIG',
      peerKey: 'channel_10',
      config: { enabled: true, allowedEmojis: ['👍'], allowedCustomEmojis: [], allowCustom: false },
    });
  });

  test('empty available reactions leaves default all and marks loaded', async () => {
    const calls: any[] = [];
    const { s, actions } = makeState(async (method) => {
      calls.push(method);
      return { full_chat: { _: 'channelFull' } };
    });
    await fetchPeerReactionConfig(s, { type: 'channel', id: '10', accessHash: '77' });
    expect(calls).toEqual(['channels.getFullChannel']);
    expect(actions.filter((a) => a.type === 'SET_PEER_REACTION_CONFIG')).toHaveLength(0);
    await fetchPeerReactionConfig(s, { type: 'channel', id: '10', accessHash: '77' });
    expect(calls).toHaveLength(1);
  });

  test('applyPeerReactionConfigFromFull maps none and all', () => {
    const { s, actions } = makeState(async () => ({}));
    applyPeerReactionConfigFromFull(s, { type: 'channel', id: '10' } as any, { available_reactions: { _: 'chatReactionsNone' } });
    applyPeerReactionConfigFromFull(s, { type: 'channel', id: '11' } as any, { available_reactions: { _: 'chatReactionsAll', allow_custom: true } });
    expect(actions).toEqual([
      { type: 'SET_PEER_REACTION_CONFIG', peerKey: 'channel_10', config: { enabled: false } },
      { type: 'SET_PEER_REACTION_CONFIG', peerKey: 'channel_11', config: { enabled: true, allowCustom: true } },
    ]);
  });
});

describe('server reaction updates', () => {
  afterEach(() => { clearPendingReactions(); });

  test('updateMessageReactions updates cached and visible message reactions', async () => {
    const { s, actions, cache, ui } = makeState(async () => ({}), { messages: [msg(5)] });
    ui.state.messages = [msg(5)];
    const handled = applyUpdateMessageReactions(s, {
      _: 'updateMessageReactions',
      peer: { _: 'peerChannel', channel_id: '10' },
      msg_id: 5,
      reactions: { _: 'messageReactions', results: [rc('🔥', 2, 0)] },
    });
    expect(handled).toBe(true);
    expect(cache.get('channel_10')![0].reactions).toEqual([{ emoji: '🔥', count: 2, chosen: true, chosenOrder: 0 }]);
    expect(actions).toContainEqual({
      type: 'SET_MESSAGE_REACTIONS',
      messageId: 5,
      reactions: [{ emoji: '🔥', count: 2, chosen: true, chosenOrder: 0 }],
      peerKey: 'channel_10',
    });
    expect(ui.state.messages[0].reactions).toEqual([{ emoji: '🔥', count: 2, chosen: true, chosenOrder: 0 }]);
  });

  test('update for another peer or unknown message is ignored', () => {
    const { s, cache } = makeState(async () => ({}), { messages: [msg(5)] });
    expect(applyUpdateMessageReactions(s, {
      _: 'updateMessageReactions',
      peer: { _: 'peerChannel', channel_id: '999' },
      msg_id: 5,
      reactions: { _: 'messageReactions', results: [rc('🔥', 1)] },
    })).toBe(false);
    expect(cache.get('channel_10')![0].reactions).toBeUndefined();
  });

  test('extractReactionUpdate finds nested updateMessageReactions', () => {
    const res = reactionUpdate(7, [rc('👍', 1, 0)]);
    expect(extractReactionUpdate(res, 'channel_10', 7)).toEqual([{ emoji: '👍', count: 1, chosen: true, chosenOrder: 0 }]);
    expect(extractReactionUpdate(res, 'channel_10', 8)).toBeUndefined();
  });
});

describe('sending message reactions', () => {
  afterEach(() => { clearPendingReactions(); });

  test('adds a reaction optimistically and applies the server result', async () => {
    let resolveRpc: (v: any) => void = () => { };
    const calls: any[] = [];
    const { s, cache } = makeState((method, params) => {
      calls.push([method, params]);
      return new Promise((resolve) => { resolveRpc = resolve; });
    }, { messages: [msg(5, [{ emoji: '👍', count: 2, chosen: false }])] });
    expect(handleReactionClick(s, { messageId: 5, emoji: '🔥', peerKey: 'channel_10' })).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0][0]).toBe('messages.sendReaction');
    expect(calls[0][1].peer).toEqual({ _: 'inputPeerChannel', channel_id: 10n, access_hash: 77n });
    expect(calls[0][1].msg_id).toBe(5);
    expect(calls[0][1].reaction).toEqual([{ _: 'reactionEmoji', emoticon: '🔥' }]);
    expect(cache.get('channel_10')![0].reactions).toEqual([
      { emoji: '👍', count: 2, chosen: false },
      { emoji: '🔥', count: 1, chosen: true, chosenOrder: 0 },
    ]);
    resolveRpc(reactionUpdate(5, [rc('👍', 2), rc('🔥', 1, 0)]));
    await flush();
    expect(cache.get('channel_10')![0].reactions).toEqual([
      { emoji: '👍', count: 2, chosen: false },
      { emoji: '🔥', count: 1, chosen: true, chosenOrder: 0 },
    ]);
  });

  test('removing the last chosen reaction sends sendReaction without a reaction vector', async () => {
    let resolveRpc: (v: any) => void = () => { };
    const calls: any[] = [];
    const { s, cache } = makeState((method, params) => {
      calls.push([method, params]);
      return new Promise((resolve) => { resolveRpc = resolve; });
    }, { messages: [msg(6, [{ emoji: '🔥', count: 1, chosen: true }])] });
    expect(handleReactionClick(s, { messageId: 6, emoji: '🔥', peerKey: 'channel_10' })).toBe(true);
    expect(calls[0][1]).not.toHaveProperty('reaction');
    expect(cache.get('channel_10')![0].reactions).toEqual([]);
    resolveRpc(reactionUpdate(6, []));
    await flush();
    expect(cache.get('channel_10')![0].reactions).toEqual([]);
  });

  test('rapid toggles coalesce to the latest desired state', async () => {
    const pending: Array<(v: any) => void> = [];
    const calls: any[] = [];
    const { s, cache } = makeState((method, params) => {
      calls.push([method, params]);
      return new Promise((resolve) => { pending.push(resolve); });
    }, { messages: [msg(7)] });
    handleReactionClick(s, { messageId: 7, emoji: '🔥', peerKey: 'channel_10' });
    handleReactionClick(s, { messageId: 7, emoji: '🔥', peerKey: 'channel_10' });
    expect(calls).toHaveLength(1);
    expect(cache.get('channel_10')![0].reactions).toEqual([]);
    pending[0](reactionUpdate(7, [rc('🔥', 1, 0)]));
    await flush(5);
    expect(calls).toHaveLength(2);
    expect(calls[1][1]).not.toHaveProperty('reaction');
    pending[1](reactionUpdate(7, []));
    await flush(5);
    expect(cache.get('channel_10')![0].reactions).toEqual([]);
  });

  test('failed send rolls back optimistic reactions and reports the error', async () => {
    const { s, cache, actions, errors } = makeState(async () => {
      throw new Error('RPC Error 400: REACTION_INVALID');
    }, { messages: [msg(8, [{ emoji: '👍', count: 1, chosen: false }])] });
    handleReactionClick(s, { messageId: 8, emoji: '❤', peerKey: 'channel_10' });
    expect(cache.get('channel_10')![0].reactions).toEqual([
      { emoji: '👍', count: 1, chosen: false },
      { emoji: '❤', count: 1, chosen: true, chosenOrder: 0 },
    ]);
    await flush(5);
    expect(cache.get('channel_10')![0].reactions).toEqual([{ emoji: '👍', count: 1, chosen: false }]);
    expect(errors).toEqual(['RPC Error 400: REACTION_INVALID']);
    const last = actions.filter((a) => a.type === 'SET_MESSAGE_REACTIONS').slice(-1)[0];
    expect(last.reactions).toEqual([{ emoji: '👍', count: 1, chosen: false }]);
  });

  test('custom emoji reaction uses reactionCustomEmoji and document id', async () => {
    const calls: any[] = [];
    let resolveRpc: (v: any) => void = () => { };
    const { s, cache } = makeState((method, params) => {
      calls.push([method, params]);
      return new Promise((resolve) => { resolveRpc = resolve; });
    }, { messages: [msg(9)] });
    expect(handleReactionClick(s, { messageId: 9, emoji: 'custom:777', peerKey: 'channel_10' })).toBe(true);
    expect(calls[0][1].reaction).toEqual([{ _: 'reactionCustomEmoji', document_id: 777n }]);
    expect(cache.get('channel_10')![0].reactions).toEqual([{ emoji: '', documentId: '777', count: 1, chosen: true, chosenOrder: 0 }]);
    resolveRpc(reactionUpdate(9, [{ _: 'reactionCount', reaction: { _: 'reactionCustomEmoji', document_id: '777' }, count: 1, chosen_order: 0 }]));
    await flush();
    expect(cache.get('channel_10')![0].reactions).toEqual([{ emoji: '', documentId: '777', count: 1, chosen: true, chosenOrder: 0 }]);
  });

  test('falls back to messages.getMessagesReactions when the send response has no update', async () => {
    const calls: any[] = [];
    const { s, cache } = makeState(async (method, params) => {
      calls.push([method, params]);
      if (method === 'messages.sendReaction') return { _: 'updates', updates: [] };
      if (method === 'messages.getMessagesReactions') return reactionUpdate(11, [rc('🔥', 3, 0)]);
      return {};
    }, { messages: [msg(11)] });
    handleReactionClick(s, { messageId: 11, emoji: '🔥', peerKey: 'channel_10' });
    await flush(5);
    expect(calls.map((c) => c[0])).toEqual(['messages.sendReaction', 'messages.getMessagesReactions']);
    expect(cache.get('channel_10')![0].reactions).toEqual([{ emoji: '🔥', count: 3, chosen: true, chosenOrder: 0 }]);
  });

  test('ignores clicks when the peer reaction config disables reactions', () => {
    const calls: any[] = [];
    const { s, ui } = makeState(async (method, params) => {
      calls.push([method, params]);
      return reactionUpdate(13, [rc('👍', 1, 0)]);
    }, { messages: [msg(13)] });
    ui.state.peerReactionConfigs = { channel_10: { enabled: false } };
    expect(handleReactionClick(s, { messageId: 13, emoji: '👍', peerKey: 'channel_10' })).toBe(false);
    expect(calls).toHaveLength(0);
  });

  test('does not apply in-flight reaction completions or config after a reset', async () => {
    let resolveSend: (v: any) => void = () => { };
    let resolveConfig: (v: any) => void = () => { };
    const { s, actions, cache } = makeState((method) => {
      if (method === 'messages.sendReaction') {
        return new Promise((resolve) => { resolveSend = resolve; });
      }
      if (method === 'messages.chatFull' || method === 'messages.getFullChat') {
        return new Promise((resolve) => { resolveConfig = resolve; });
      }
      return new Promise((resolve) => { resolveConfig = resolve; });
    }, { messages: [msg(14)] });
    const configPeer = { type: 'chat', id: '3' } as any;
    const configPromise = fetchPeerReactionConfig(s, configPeer);
    handleReactionClick(s, { messageId: 14, emoji: '🔥', peerKey: 'channel_10' });
    s.reactionResetGenRef.current += 1;
    resolveSend(reactionUpdate(14, [rc('🔥', 5, 0)]));
    resolveConfig({ full_chat: { _: 'chatFull', available_reactions: { _: 'chatReactionsNone' } } });
    await configPromise;
    await flush(5);
    expect(cache.get('channel_10')![0].reactions).toEqual([{ emoji: '🔥', count: 1, chosen: true, chosenOrder: 0 }]);
    expect(actions.filter((a) => a.type === 'SET_MESSAGE_REACTIONS')).toHaveLength(1);
    expect(actions.filter((a) => a.type === 'SET_PEER_REACTION_CONFIG')).toHaveLength(0);
  });

  test('reaction fx falls back to a burst event when no emoji animation pack is loaded', async () => {
    const events: any[] = [];
    const onFallback = (e: Event) => events.push((e as CustomEvent).detail);
    window.addEventListener('tg-reaction-fallback', onFallback);
    try {
      await playReactionFx({} as any, { messageId: 15, key: '🔥', emoji: '🔥' });
    } finally {
      window.removeEventListener('tg-reaction-fallback', onFallback);
    }
    expect(events).toHaveLength(1);
    expect(events[0].messageId).toBe('15');
    expect(events[0].key).toBe('🔥');
    expect(events[0].emoji).toBe('🔥');
    expect(events[0].x).toBeUndefined();
    expect(events[0].y).toBeUndefined();
  });

  test('ignores clicks for a stale peer and supports album/topic cache keys', async () => {
    const { s, cache } = makeState(async () => reactionUpdate(12, [rc('👍', 1, 0)]), { cacheKey: 'channel_10|t42', messages: [msg(12)] });
    expect(handleReactionClick(s, { messageId: 12, emoji: '👍', peerKey: 'channel_other' })).toBe(false);
    s.selectedTopicRef.current = { topicId: 42, peerKey: 'channel_10', title: 'Topic' };
    expect(handleReactionClick(s, { messageId: 12, emoji: '👍', peerKey: 'channel_10' })).toBe(true);
    await flush(5);
    expect(cache.get('channel_10|t42')![0].reactions).toEqual([{ emoji: '👍', count: 1, chosen: true, chosenOrder: 0 }]);
  });
});
