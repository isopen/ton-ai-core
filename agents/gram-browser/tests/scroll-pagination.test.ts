/**
 * @jest-environment jsdom
 */
import { createCallbacks } from '../src/app/gram-callbacks';
import { attachScrollRead } from '../src/app/gram-utils';

const tick = (ms = 30) => new Promise<void>((r) => setTimeout(r, ms));

function makeState() {
  const loadingCalls: boolean[] = [];
  const peer = { type: 'user', id: '7', accessHash: '9' };
  const ui: any = {
    state: { messages: [] as any[], documentUrls: {}, documentSources: {}, photoSources: {} },
    setMessages: (m: any[]) => { ui.state.messages = m; },
    setLoadingMessages: (v: boolean) => { loadingCalls.push(v); },
    setTopics: () => {},
    setTopicsLoading: () => {},
    scrollChatToBottom: () => {},
    setDialogs: () => {},
    setArchivedDialogs: () => {},
    setError: () => {},
    addLog: () => {},
    dispatch: (a: any) => {
      if (a.type === 'SET_MESSAGES') ui.state.messages = a.messages;
    },
  };
  const s: any = {
    selectedPeerRef: { current: peer },
    selectedTopicRef: { current: null },
    topicsCacheRef: { current: new Map() },
    scrollRestoreRef: { current: new Map() },
    tgui: { current: ui },
    tgService: {
      current: {
        fetchHistory: async () => ({ messages: [] }),
        readHistory: async () => {},
        readDiscussion: async () => {},
        getForumTopics: async () => [],
        cancelPhotoDownloads: async () => {},
        callRpc: async () => ({}),
      },
    },
    messagesCache: { current: new Map() },
    dialogsRef: { current: [] },
    archivedDialogsRef: { current: [] },
    userNameMap: { current: new Map() },
    peerInfoMap: { current: new Map() },
    readOutboxMap: { current: new Map() },
    readInboxMap: { current: new Map() },
    readTopicMap: { current: new Map() },
    loadingHistoryRef: { current: new Set() },
    historyInitRef: { current: new Set() },
    maxFetchedIdRef: { current: new Map() },
    historyEndRef: { current: new Set() },
    cancelDocumentDownloads: () => {},
    lastHeaderTyping: { current: '' },
    scrollReadElRef: { current: null },
    scrollReadHandlerRef: { current: null },
    scrollReadRef: { current: null },
    readRetryTimersRef: { current: [] },
    dialogsFlushRef: { current: null },
    messageFlushRef: { current: null },
  };
  return { s, ui, loadingCalls, peer };
}

function rawMsg(id: number, message = 'm' + id) {
  return { id, from_id: null, date: 1700000000 + id, message, out: false };
}

function mountList(rows: Array<{ id: number; top: number; bottom: number }>, clientHeight: number, scrollHeight: number) {
  document.body.innerHTML = '';
  const list = document.createElement('div');
  list.id = 'tg-msg-list-content';
  let st = 0;
  Object.defineProperty(list, 'scrollTop', { configurable: true, get: () => st, set: (v: number) => { st = v; } });
  Object.defineProperty(list, 'clientHeight', { configurable: true, get: () => clientHeight });
  Object.defineProperty(list, 'scrollHeight', { configurable: true, get: () => scrollHeight });
  list.getBoundingClientRect = () => ({ top: 0, bottom: clientHeight, height: clientHeight, left: 0, right: 300, width: 300, x: 0, y: 0, toJSON: () => ({}) } as any);
  for (const r of rows) {
    const row = document.createElement('div');
    row.className = 'tgui-msg-row';
    row.id = 'msg-' + r.id;
    row.getBoundingClientRect = () => ({ top: r.top, bottom: r.bottom, height: r.bottom - r.top, left: 0, right: 300, width: 300, x: 0, y: r.top, toJSON: () => ({}) } as any);
    list.appendChild(row);
  }
  document.body.appendChild(list);
  return list;
}

describe('history pagination audit', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  test('stale main history refresh replaces the outdated cache without leaving a gap', async () => {
    const { s, peer } = makeState();
    const peerKey = 'user_7';
    s.dialogsRef.current = [{ peer, unreadCount: 0, topMessage: 100, readInboxMaxId: 0 }];
    s.messagesCache.current.set(peerKey, Array.from({ length: 10 }, (_, i) => ({ id: i + 1, fromId: null, sender: 'u', date: 1700000000 + i, message: 'old' + (i + 1), out: false, peerId: null })));
    s.maxFetchedIdRef.current.set(peerKey, 1);
    s.historyEndRef.current.add(peerKey);
    s.historyInitRef.current.add(peerKey);
    const fetchHistory = jest.fn(async () => ({
      messages: Array.from({ length: 20 }, (_, i) => rawMsg(100 - i)),
    }));
    s.tgService.current.fetchHistory = fetchHistory;
    const cb = createCallbacks(s, () => cb as any);
    await cb.loadHistory!();
    await tick();
    const ids = (s.messagesCache.current.get(peerKey) || []).map((m: any) => m.id);
    expect(ids[0]).toBe(81);
    expect(ids[ids.length - 1]).toBe(100);
    expect(ids.length).toBe(20);
    expect(ids).not.toContain(1);
    expect(s.maxFetchedIdRef.current.get(peerKey)).toBe(81);
    expect(s.historyEndRef.current.has(peerKey)).toBe(false);
    expect(fetchHistory).toHaveBeenCalledWith(expect.anything(), expect.any(Number), 0, undefined);
  });

  test('known end of history skips the request without toggling the loading spinner', async () => {
    const { s, loadingCalls } = makeState();
    const peerKey = 'user_7';
    s.maxFetchedIdRef.current.set(peerKey, 50);
    s.historyEndRef.current.add(peerKey);
    const fetchHistory = jest.fn(async () => ({ messages: [rawMsg(1)] }));
    s.tgService.current.fetchHistory = fetchHistory;
    const cb = createCallbacks(s, () => cb as any);
    await cb.loadHistory!();
    expect(fetchHistory).not.toHaveBeenCalled();
    expect(loadingCalls).toEqual([]);
  });

  test('loading older messages in a topic keeps paginating even when the channel dialog has newer messages', async () => {
    const { s } = makeState();
    const peer = { type: 'channel', id: '1', accessHash: '11', forum: true };
    s.selectedPeerRef.current = peer;
    s.selectedTopicRef.current = { peerKey: 'channel_1', topicId: 42, title: 'T' };
    s.dialogsRef.current = [{ peer, unreadCount: 0, topMessage: 500, readInboxMaxId: 0 }];
    const key = 'channel_1|t42';
    s.messagesCache.current.set(key, [
      { id: 90, fromId: null, sender: 'u', date: 90, message: 'm90', out: false, peerId: null, topicId: 42 },
      { id: 91, fromId: null, sender: 'u', date: 91, message: 'm91', out: false, peerId: null, topicId: 42 },
    ]);
    s.maxFetchedIdRef.current.set(key, 90);
    const fetchHistory = jest.fn(async () => ({
      messages: [rawMsg(80), { ...rawMsg(81), reply_to: { reply_to_msg_id: 42, forum_topic: true } }],
    }));
    s.tgService.current.fetchHistory = fetchHistory;
    const cb = createCallbacks(s, () => cb as any);
    await cb.loadHistory!();
    await tick();
    expect(fetchHistory).toHaveBeenCalledWith(expect.anything(), 50, 90, 42);
    const ids = (s.messagesCache.current.get(key) || []).map((m: any) => m.id);
    expect(ids).toContain(80);
    expect(ids).toContain(81);
    expect(ids).toContain(90);
    expect(s.maxFetchedIdRef.current.get(key)).toBe(80);
  });
});

describe('scroll read audit', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  test('scrolling inside a topic sends readDiscussion and does not repeat older receipts', async () => {
    const { s, peer } = makeState();
    peer.type = 'channel';
    peer.id = '1';
    s.selectedTopicRef.current = { peerKey: 'channel_1', topicId: 42, title: 'T' };
    const readHistory = jest.fn(async () => {});
    const readDiscussion = jest.fn(async () => {});
    s.tgService.current.readHistory = readHistory;
    s.tgService.current.readDiscussion = readDiscussion;
    const rows = [90, 91, 92, 93, 94, 95].map((id, i) => ({ id, top: i * 60, bottom: i * 60 + 60 }));
    const list = mountList(rows, 400, 600);
    attachScrollRead(s);
    list.dispatchEvent(new Event('scroll'));
    await tick(750);
    expect(readDiscussion).toHaveBeenCalledTimes(1);
    expect(readDiscussion).toHaveBeenCalledWith(peer, 42, 95);
    expect(readHistory).not.toHaveBeenCalled();
    list.dispatchEvent(new Event('scroll'));
    await tick(750);
    expect(readDiscussion).toHaveBeenCalledTimes(1);
  });

  test('scrolling up through read messages does not resend an older read receipt', async () => {
    const { s, peer } = makeState();
    const readHistory = jest.fn(async () => {});
    s.tgService.current.readHistory = readHistory;
    s.readInboxMap.current.set('user_7', 20);
    const rows = [10, 11, 12].map((id, i) => ({ id, top: i * 60, bottom: i * 60 + 60 }));
    const list = mountList(rows, 400, 600);
    attachScrollRead(s);
    list.dispatchEvent(new Event('scroll'));
    await tick(750);
    expect(readHistory).not.toHaveBeenCalled();
    expect(peer.id).toBe('7');
  });
});
