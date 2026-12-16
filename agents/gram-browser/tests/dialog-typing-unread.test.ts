/**
 * @jest-environment jsdom
 */
import { TextDecoder, TextEncoder } from 'node:util';
import { webcrypto } from 'node:crypto';
import { createHandleUpdate } from '../src/app/gram-updates';
import { createGramState } from '../src/app/gram-state';

(globalThis as any).TextDecoder = TextDecoder;
(globalThis as any).TextEncoder = TextEncoder;
Object.defineProperty(globalThis, 'crypto', {
  value: webcrypto,
  writable: true,
  configurable: true,
});

jest.mock('../src/utils/gram-db', () => ({
  getGramDb: () => (globalThis as any).__testGramDb,
}));
jest.mock('../src/utils/db', () => {
  const store = new Map<string, any>();
  return {
    __store: store,
    dbGet: async (key: string) => store.get(key),
    dbSet: async (key: string, value: any) => { store.set(key, value); },
    dbDel: async (key: string) => { store.delete(key); },
    dbGetMany: async () => ({}),
    dbKeys: async () => [],
    dbListAvatars: async () => [],
    dbDeleteAvatarByOpfsName: async () => undefined,
    dbCompact: async () => undefined,
    dbClearCacheKeepSession: async () => undefined,
    dbWriteFailures: () => 0,
    setEncryptionKey: async () => undefined,
  };
});

const tick = (ms = 30) => new Promise<void>((r) => setTimeout(r, ms));

function peer(id: string, name: string) {
  return { type: 'user', id, accessHash: String(1000 + Number(id)), firstName: name };
}

function dialog(id: string, overrides: Record<string, any> = {}) {
  return {
    peer: peer(id, 'User' + id),
    topMessage: Number(id) * 10,
    unreadCount: 0,
    lastMsg: 'hello ' + id,
    date: 1000 + Number(id),
    ...overrides,
  };
}

function makeState() {
  const dispatched: any[] = [];
  const s = createGramState();
  const ui: any = {
    state: {
      messages: [],
      dialogs: [],
      archivedDialogs: [],
      archiveFolder: null,
      typingText: '',
      typingByPeer: {},
      log: [],
      selfUserId: '',
    },
    setDialogs: (dialogs: any[]) => {
      ui.state.dialogs = dialogs;
      dispatched.push({ type: 'SET_DIALOGS', dialogs });
    },
    setArchivedDialogs: (dialogs: any[]) => {
      ui.state.archivedDialogs = dialogs;
      dispatched.push({ type: 'SET_ARCHIVED_DIALOGS', dialogs });
    },
    setTypingText: (text: string) => {
      ui.state.typingText = text;
      dispatched.push({ type: 'SET_TYPING_TEXT', text });
    },
    setDialogTyping: (peerKey: string, text: string) => {
      ui.state.typingByPeer = { ...ui.state.typingByPeer, [peerKey]: text };
      dispatched.push({ type: 'SET_DIALOG_TYPING', peerKey, text });
    },
    dispatch: (action: any) => {
      dispatched.push(action);
      if (action.type === 'SET_ARCHIVE_FOLDER') ui.state.archiveFolder = action.folder;
    },
    setError: () => {},
    setMessages: () => {},
    setLoadingMessages: () => {},
    scrollChatToBottom: () => {},
    addLog: () => {},
  };
  s.tgui.current = ui;
  return { s, ui, dispatched };
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('dialog typing status', () => {
  test('top-level typing update fills the dialog and header, then cancel clears both', async () => {
    const { s, ui } = makeState();
    s.userNameMap.current.set('111', 'Anna');
    s.selectedPeerRef.current = peer('111', 'Anna');
    const handle = createHandleUpdate(s);
    handle(0, JSON.stringify({
      _: 'updateUserTyping',
      user_id: 111,
      action: { _: 'sendMessageTypingAction' },
    }));
    await tick();
    expect(ui.state.typingByPeer['user_111']).toBeTruthy();
    expect(ui.state.typingText).toBe(ui.state.typingByPeer['user_111']);
    handle(0, JSON.stringify({
      _: 'updateUserTyping',
      user_id: 111,
      action: { _: 'sendMessageCancelAction' },
    }));
    await tick();
    expect(ui.state.typingByPeer['user_111']).toBe('');
    expect(ui.state.typingText).toBe('');
  });

  test('typing update wrapped in updateShort works for group chats', async () => {
    const { s, ui } = makeState();
    s.userNameMap.current.set('222', 'Bob');
    s.selectedPeerRef.current = { type: 'chat', id: '10', title: 'Team' };
    const handle = createHandleUpdate(s);
    handle(0, JSON.stringify({
      _: 'updateShort',
      update: {
        _: 'updateChatUserTyping',
        chat_id: 10,
        from_id: { _: 'peerUser', user_id: 222 },
        action: { _: 'sendMessageTypingAction' },
      },
    }));
    await tick();
    expect(ui.state.typingByPeer['chat_10']).toContain('Bob');
    expect(ui.state.typingText).toBe(ui.state.typingByPeer['chat_10']);
  });
});

describe('dialog unread counters', () => {
  test('read inbox update applies still_unread_count even without a message cache', async () => {
    const { s } = makeState();
    s.dialogsRef.current = [dialog('111', { unreadCount: 5, topMessage: 50 })];
    const handle = createHandleUpdate(s);
    handle(0, JSON.stringify({
      _: 'updateReadHistoryInbox',
      peer: { _: 'peerUser', user_id: 111 },
      max_id: 40,
      still_unread_count: 2,
    }));
    expect(s.dialogsRef.current[0].unreadCount).toBe(2);
    expect(s.dialogsRef.current[0].readInboxMaxId).toBe(40);
    handle(0, JSON.stringify({
      _: 'updateShort',
      update: {
        _: 'updateReadHistoryInbox',
        peer: { _: 'peerUser', user_id: 111 },
        max_id: 50,
        still_unread_count: 0,
      },
    }));
    expect(s.dialogsRef.current[0].unreadCount).toBe(0);
    expect(s.dialogsRef.current[0].readInboxMaxId).toBe(50);
  });

  test('read channel inbox updates dialog unread and archive counter', () => {
    const { s } = makeState();
    s.archivedDialogsRef.current = [{
      ...dialog('333', { unreadCount: 4, topMessage: 40 }),
      peer: { type: 'channel', id: '333', title: 'News' },
      folderId: 1,
    }];
    s.archiveFolderRef.current = { folderId: 1, unreadCount: 4, unreadPeers: 1 };
    const handle = createHandleUpdate(s);
    handle(0, JSON.stringify({
      _: 'updateReadChannelInbox',
      channel_id: 333,
      max_id: 38,
      still_unread_count: 1,
    }));
    expect(s.archivedDialogsRef.current[0].unreadCount).toBe(1);
    expect(s.archivedDialogsRef.current[0].readInboxMaxId).toBe(38);
    expect(s.archiveFolderRef.current?.unreadCount).toBe(1);
    expect(s.archiveFolderRef.current?.unreadPeers).toBe(1);
  });

  test('outbox read updates do not clear cached history or inbox unread', () => {
    const { s } = makeState();
    s.dialogsRef.current = [dialog('111', { unreadCount: 3, topMessage: 50 })];
    s.messagesCache.current.set('user_111', [
      { id: 49, fromId: null, sender: 'u', date: 1, message: 'a', out: false, peerId: null },
      { id: 50, fromId: null, sender: 'u', date: 2, message: 'b', out: false, peerId: null },
    ]);
    const handle = createHandleUpdate(s);
    handle(0, JSON.stringify({
      _: 'updateReadHistoryOutbox',
      peer: { _: 'peerUser', user_id: 111 },
      max_id: 0,
    }));
    expect(s.messagesCache.current.get('user_111')).toHaveLength(2);
    expect(s.dialogsRef.current[0].topMessage).toBe(50);
    expect(s.dialogsRef.current[0].unreadCount).toBe(3);
    expect(s.dialogsRef.current[0].readOutboxMaxId).toBe(0);
    s.dialogsRef.current = [{ ...dialog('444', { unreadCount: 1, topMessage: 20 }), peer: { type: 'channel', id: '444', title: 'Ch' } }];
    handle(0, JSON.stringify({
      _: 'updateShort',
      update: {
        _: 'updateReadChannelOutbox',
        channel_id: 444,
        max_id: 17,
      },
    }));
    expect(s.dialogsRef.current[0].readOutboxMaxId).toBe(17);
  });

  test('deleting unread messages decrements the dialog and archive unread counters', () => {
    const { s } = makeState();
    s.selectedPeerRef.current = peer('111', 'User111');
    s.archivedDialogsRef.current = [{ ...dialog('111', { unreadCount: 3, topMessage: 30, readInboxMaxId: 27, folderId: 1 }) }];
    s.archiveFolderRef.current = { folderId: 1, unreadCount: 3, unreadPeers: 1 };
    s.messagesCache.current.set('user_111', [
      { id: 28, fromId: null, sender: 'u', date: 1, message: 'a', out: false, peerId: null },
      { id: 29, fromId: null, sender: 'u', date: 2, message: 'b', out: false, peerId: null },
      { id: 30, fromId: null, sender: 'u', date: 3, message: 'c', out: false, peerId: null },
    ]);
    const handle = createHandleUpdate(s);
    handle(0, JSON.stringify({
      _: 'updates',
      updates: [{
        _: 'updateDeleteMessages',
        messages: [29, 30],
      }],
    }));
    expect(s.archivedDialogsRef.current[0].unreadCount).toBe(1);
    expect(s.archiveFolderRef.current?.unreadCount).toBe(1);
  });

  test('outgoing updates keep existing unread messages', () => {
    const { s } = makeState();
    s.dialogsRef.current = [dialog('111', { unreadCount: 3, topMessage: 10 })];
    const handle = createHandleUpdate(s);
    handle(0, JSON.stringify({
      _: 'updateShortMessage',
      id: 11,
      user_id: 111,
      date: 1100,
      message: 'sent elsewhere',
      out: true,
    }));
    expect(s.dialogsRef.current[0].unreadCount).toBe(3);
  });
});
