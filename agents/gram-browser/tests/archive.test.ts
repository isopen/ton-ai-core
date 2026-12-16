/**
 * @jest-environment jsdom
 */
import { TextDecoder, TextEncoder } from 'node:util';
import { webcrypto } from 'node:crypto';
import { createCallbacks } from '../src/app/gram-callbacks';
import { createHandleUpdate } from '../src/app/gram-updates';
import { createGramState } from '../src/app/gram-state';
import { applyReadReceipt, loadArchiveDialogs, loadCachedDialogs, setDialogsFromServer } from '../src/app/gram-utils';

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

const TW = require('../src/worker/telegram-worker') as any;
const dbMock = require('../src/utils/db') as any;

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

function makeArchiveState() {
  const dispatched: any[] = [];
  const errors: string[] = [];
  const s = createGramState();
  const ui: any = {
    state: { messages: [], dialogs: [], archivedDialogs: [], archiveFolder: null, log: [] },
    setDialogs: (dialogs: any[]) => {
      ui.state.dialogs = dialogs;
      dispatched.push({ type: 'SET_DIALOGS', dialogs });
    },
    setArchivedDialogs: (dialogs: any[]) => {
      ui.state.archivedDialogs = dialogs;
      dispatched.push({ type: 'SET_ARCHIVED_DIALOGS', dialogs });
    },
    dispatch: (action: any) => {
      dispatched.push(action);
      if (action.type === 'SET_ARCHIVE_FOLDER') ui.state.archiveFolder = action.folder;
      if (action.type === 'SET_ARCHIVE_LOADED') ui.state.archiveLoaded = action.loaded;
      if (action.type === 'SET_ARCHIVE_LOADING') ui.state.archiveLoading = action.loading;
      if (action.type === 'SET_ARCHIVE_HAS_MORE') ui.state.archiveHasMore = action.hasMore;
    },
    setError: (message: string) => { errors.push(message); },
    setMessages: () => {},
    setLoadingMessages: () => {},
    scrollChatToBottom: () => {},
    addLog: () => {},
  };
  s.tgui.current = ui;
  return { s, ui, dispatched, errors };
}

describe('archive dialog processing', () => {
  test('main folder response parses dialogFolder metadata and filters archived dialogs', async () => {
    const raw = {
      _: 'messages.dialogsSlice',
      count: 3,
      dialogs: [
        {
          _: 'dialogFolder',
          folder: { _: 'folder', id: 1, title: 'Archived chats' },
          peer: { _: 'peerUser', user_id: 1 },
          top_message: 55,
          unread_muted_peers_count: 1,
          unread_unmuted_peers_count: 2,
          unread_muted_messages_count: 3,
          unread_unmuted_messages_count: 4,
        },
        { _: 'dialog', peer: { _: 'peerUser', user_id: 111 }, top_message: 10, unread_count: 2, read_inbox_max_id: 8, read_outbox_max_id: 9 },
        { _: 'dialog', peer: { _: 'peerUser', user_id: 222 }, top_message: 11, unread_count: 0, folder_id: 1 },
      ],
      messages: [
        { _: 'message', id: 10, peer_id: { _: 'peerUser', user_id: 111 }, date: 1000, message: 'hello' },
      ],
      users: [
        { _: 'user', id: 111, access_hash: '4242', first_name: 'Anna' },
        { _: 'user', id: 222, access_hash: '5555', first_name: 'Bob' },
      ],
      chats: [],
    };
    const res = await TW.processDialogsResult(raw, { folderId: 0, limit: 100 });
    expect(res.dialogs).toHaveLength(1);
    expect(res.dialogs[0]).toMatchObject({
      peer: { type: 'user', id: '111', firstName: 'Anna' },
      topMessage: 10,
      unreadCount: 2,
      lastMsg: 'hello',
      date: 1000,
      readInboxMaxId: 8,
      readOutboxMaxId: 9,
    });
    expect(res.dialogs[0].folderId).toBeUndefined();
    expect(res.archiveFolder).toEqual({
      folderId: 1,
      title: 'Archived chats',
      topMessage: 55,
      unreadCount: 7,
      unreadPeers: 3,
    });
    expect(res.hasMore).toBe(false);
    expect(res.nextOffset).toBeNull();
  });

  test('archive folder response assigns folderId, computes pagination offset and hasMore', async () => {
    const raw = {
      _: 'messages.dialogsSlice',
      count: 12,
      dialogs: [
        { _: 'dialog', peer: { _: 'peerUser', user_id: 222 }, top_message: 20, unread_count: 1 },
        { _: 'dialog', peer: { _: 'peerChannel', channel_id: 333 }, top_message: 21, unread_count: 0 },
      ],
      messages: [
        { _: 'message', id: 20, peer_id: { _: 'peerUser', user_id: 222 }, date: 2000, message: 'old' },
        { _: 'message', id: 21, peer_id: { _: 'peerChannel', channel_id: 333 }, date: 2100, message: 'new' },
      ],
      users: [{ _: 'user', id: 222, access_hash: '5555', first_name: 'Bob' }],
      chats: [{ _: 'channel', id: 333, access_hash: '7777', title: 'News' }],
    };
    const res = await TW.processDialogsResult(raw, { folderId: 1, limit: 2 });
    expect(res.dialogs.map((d: any) => d.peer.id)).toEqual(['222', '333']);
    expect(res.dialogs.every((d: any) => d.folderId === 1)).toBe(true);
    expect(res.hasMore).toBe(true);
    expect(res.nextOffset).toEqual({
      offsetId: 21,
      offsetDate: 2100,
      offsetPeer: { _: 'inputPeerChannel', channel_id: '333', access_hash: '7777' },
    });
  });
});

describe('archive callbacks', () => {
  test('archive optimistically moves dialog and calls folders.editPeerFolders', async () => {
    const { s, ui, errors } = makeArchiveState();
    const input = peer('111', 'Anna');
    s.dialogsRef.current = [dialog('111', { peer: input, unreadCount: 2 })];
    s.archiveFolderRef.current = { folderId: 1, unreadCount: 0, unreadPeers: 0 };
    const calls: Array<{ method: string; params: any }> = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    s.tgService.current = {
      callRpc: (method: string, params: any) => {
        calls.push({ method, params });
        return gate;
      },
    } as any;
    const cb = createCallbacks(s, () => cb as any);
    const pending = cb.setDialogArchived!(input, true);
    expect(s.dialogsRef.current).toHaveLength(0);
    expect(s.archivedDialogsRef.current).toHaveLength(1);
    expect(s.archivedDialogsRef.current[0].folderId).toBe(1);
    expect(s.archiveFolderRef.current?.unreadCount).toBe(2);
    expect(ui.state.archivedDialogs).toHaveLength(1);
    expect(calls).toHaveLength(1);
    expect(calls[0].method).toBe('folders.editPeerFolders');
    expect(calls[0].params.folder_peers).toEqual([{
      _: 'inputFolderPeer',
      peer: { _: 'inputPeerUser', user_id: 111n, access_hash: 1111n },
      folder_id: 1,
    }]);
    release();
    await pending;
    expect(errors).toEqual([]);
    expect(s.archivedDialogsRef.current).toHaveLength(1);
  });

  test('unarchive failure rolls the dialog and archive counts back', async () => {
    const { s, errors } = makeArchiveState();
    const input = peer('222', 'Bob');
    s.archivedDialogsRef.current = [dialog('222', { peer: input, unreadCount: 3, folderId: 1 })];
    s.archiveFolderRef.current = { folderId: 1, unreadCount: 3, unreadPeers: 1 };
    s.archiveLoadedRef.current = true;
    s.archiveNextOffsetRef.current = null;
    s.tgService.current = {
      callRpc: async () => { throw new Error('PEER_ID_INVALID'); },
    } as any;
    const cb = createCallbacks(s, () => cb as any);
    await cb.setDialogArchived!(input, false);
    expect(s.archivedDialogsRef.current).toHaveLength(1);
    expect(s.archivedDialogsRef.current[0].peer.id).toBe('222');
    expect(s.archiveFolderRef.current).toEqual({ folderId: 1, unreadCount: 3, unreadPeers: 1 });
    expect(errors).toEqual(['PEER_ID_INVALID']);
  });

  test('unarchiving the last archived chat clears the archive row metadata', async () => {
    const { s } = makeArchiveState();
    const input = peer('222', 'Bob');
    s.archivedDialogsRef.current = [dialog('222', { peer: input, unreadCount: 0, folderId: 1 })];
    s.archiveFolderRef.current = { folderId: 1, unreadCount: 0, unreadPeers: 0 };
    s.archiveLoadedRef.current = true;
    s.archiveNextOffsetRef.current = null;
    s.tgService.current = { callRpc: async () => ({}) } as any;
    const cb = createCallbacks(s, () => cb as any);
    await cb.setDialogArchived!(input, false);
    expect(s.archivedDialogsRef.current).toHaveLength(0);
    expect(s.dialogsRef.current.map(d => d.peer.id)).toEqual(['222']);
    expect(s.archiveFolderRef.current).toBeNull();
  });

  test('a stale first failure does not roll back a newer archive operation', async () => {
    const { s, errors } = makeArchiveState();
    const input = peer('333', 'Cara');
    s.dialogsRef.current = [dialog('333', { peer: input, unreadCount: 0 })];
    const gates: Array<{ resolve: (v: any) => void; reject: (e: Error) => void }> = [];
    s.tgService.current = {
      callRpc: () => new Promise((resolve, reject) => { gates.push({ resolve, reject }); }),
    } as any;
    const cb = createCallbacks(s, () => cb as any);
    const first = cb.setDialogArchived!(input, true);
    const second = cb.setDialogArchived!(input, false);
    expect(gates).toHaveLength(2);
    expect(s.dialogsRef.current.map(d => d.peer.id)).toEqual(['333']);
    expect(s.archivedDialogsRef.current).toHaveLength(0);
    gates[0].reject(new Error('old request failed'));
    await first;
    expect(s.dialogsRef.current.map(d => d.peer.id)).toEqual(['333']);
    expect(s.archivedDialogsRef.current).toHaveLength(0);
    expect(errors).toEqual([]);
    gates[1].resolve({});
    await second;
    expect(s.dialogsRef.current.map(d => d.peer.id)).toEqual(['333']);
  });
});

describe('archive cache', () => {
  test('dialog cache stores both folders with archive metadata and restores them', async () => {
    dbMock.__store.clear();
    const { s } = makeArchiveState();
    const main = dialog('111');
    const archived = dialog('222', { folderId: 1, unreadCount: 2 });
    s.archivedDialogsRef.current = [archived];
    setDialogsFromServer(s, {
      dialogs: [main],
      archiveFolder: { folderId: 1, title: 'Archived chats', unreadCount: 2, unreadPeers: 1 },
      hasMore: false,
      nextOffset: null,
    });
    const snapshot = dbMock.__store.get('dialogs:v2');
    expect(snapshot.dialogs.map((d: any) => d.peer.id)).toEqual(['111']);
    expect(snapshot.archivedDialogs.map((d: any) => d.peer.id)).toEqual(['222']);
    expect(snapshot.archiveFolder).toEqual({ folderId: 1, title: 'Archived chats', unreadCount: 2, unreadPeers: 1 });
    expect(snapshot.archiveLoaded).toBe(false);

    const restored = makeArchiveState();
    await loadCachedDialogs(restored.s);
    expect(restored.s.dialogsRef.current.map(d => d.peer.id)).toEqual(['111']);
    expect(restored.s.archivedDialogsRef.current.map(d => d.peer.id)).toEqual(['222']);
    expect(restored.s.archivedDialogsRef.current[0].folderId).toBe(1);
    expect(restored.s.archiveFolderRef.current).toEqual({ folderId: 1, title: 'Archived chats', unreadCount: 2, unreadPeers: 1 });
    expect(restored.dispatched.some(a => a.type === 'SET_ARCHIVE_OPEN' && a.open === false)).toBe(true);
  });
});

describe('archive detection fallback', () => {
  test('main response without dialogFolder probes the archive folder and exposes its chats', async () => {
    const { s, ui } = makeArchiveState();
    const calls: any[] = [];
    s.tgService.current = {
      fetchDialogs: async (opts: any) => {
        calls.push(opts);
        return {
          dialogs: [dialog('222', { folderId: 1, unreadCount: 2 })],
          archiveFolder: null,
          hasMore: false,
          nextOffset: null,
        };
      },
    } as any;
    setDialogsFromServer(s, {
      dialogs: [dialog('111')],
      archiveFolder: null,
      hasMore: false,
      nextOffset: null,
    });
    await tick(50);
    expect(calls).toHaveLength(1);
    expect(calls[0].folderId).toBe(1);
    expect(s.archivedDialogsRef.current.map(d => d.peer.id)).toEqual(['222']);
    expect(s.archiveFolderRef.current?.unreadCount).toBe(2);
    expect(ui.state.archivedDialogs).toHaveLength(1);
  });
});

describe('archive lazy loading', () => {
  test('loads the archive once, preserves the cursor for pagination and appends the next page', async () => {
    const { s, ui, dispatched } = makeArchiveState();
    const calls: any[] = [];
    s.tgService.current = {
      fetchDialogs: async (opts: any) => {
        calls.push(opts);
        if (calls.length === 1) {
          return {
            dialogs: [dialog('11', { folderId: 1 }), dialog('12', { folderId: 1 })],
            archiveFolder: null,
            hasMore: true,
            nextOffset: { offsetId: 120, offsetDate: 1012, offsetPeer: { _: 'inputPeerUser', user_id: '12', access_hash: '1012' } },
          };
        }
        return {
          dialogs: [dialog('13', { folderId: 1 })],
          archiveFolder: null,
          hasMore: false,
          nextOffset: null,
        };
      },
    } as any;
    await loadArchiveDialogs(s, false);
    expect(calls[0]).toMatchObject({ folderId: 1, limit: 100, offsetId: 0, offsetDate: 0 });
    expect(s.archivedDialogsRef.current.map(d => d.peer.id)).toEqual(['12', '11']);
    expect(s.archiveLoadedRef.current).toBe(true);
    expect(s.archiveNextOffsetRef.current?.offsetId).toBe(120);
    expect(ui.state.archiveHasMore).toBe(true);
    expect(dispatched.some(a => a.type === 'SET_ARCHIVE_LOADED' && a.loaded === true)).toBe(true);
    await loadArchiveDialogs(s, false);
    expect(calls).toHaveLength(1);
    await loadArchiveDialogs(s, true);
    expect(calls[1]).toMatchObject({
      folderId: 1,
      offsetId: 120,
      offsetDate: 1012,
      offsetPeer: { _: 'inputPeerUser', user_id: '12', access_hash: '1012' },
    });
    expect(s.archivedDialogsRef.current.map(d => d.peer.id)).toEqual(['13', '12', '11']);
    expect(s.archiveNextOffsetRef.current).toBeNull();
    expect(ui.state.archiveHasMore).toBe(false);
  });
});

describe('archive updates', () => {
  test('updateFolderPeers moves dialogs between folders and updates archive unread', () => {
    const { s } = makeArchiveState();
    s.dialogsRef.current = [dialog('111', { unreadCount: 2 })];
    s.archivedDialogsRef.current = [dialog('222', { unreadCount: 3, folderId: 1 })];
    s.archiveFolderRef.current = { folderId: 1, unreadCount: 3, unreadPeers: 1 };
    const handle = createHandleUpdate(s);
    handle(0, JSON.stringify({
      _: 'updates',
      updates: [{
        _: 'updateFolderPeers',
        folder_peers: [
          { _: 'folderPeer', peer: { _: 'peerUser', user_id: 111 }, folder_id: 1 },
          { _: 'folderPeer', peer: { _: 'peerUser', user_id: 222 }, folder_id: 0 },
        ],
      }],
    }));
    expect(s.dialogsRef.current.map(d => d.peer.id)).toEqual(['222']);
    expect(s.archivedDialogsRef.current.map(d => d.peer.id)).toEqual(['111']);
    expect(s.archivedDialogsRef.current[0].folderId).toBe(1);
    expect(s.archiveFolderRef.current?.unreadCount).toBe(2);
  });

  test('incoming message in an archived chat increments its unread and archive counter', async () => {
    const { s } = makeArchiveState();
    s.archivedDialogsRef.current = [dialog('222', { unreadCount: 3, folderId: 1, topMessage: 20 })];
    s.archiveFolderRef.current = { folderId: 1, unreadCount: 3, unreadPeers: 1 };
    const handle = createHandleUpdate(s);
    handle(0, JSON.stringify({
      _: 'updateShortMessage',
      id: 25,
      user_id: 222,
      date: 2500,
      message: 'ping',
      out: false,
    }));
    expect(s.archivedDialogsRef.current[0].unreadCount).toBe(4);
    expect(s.archivedDialogsRef.current[0].lastMsg).toBe('ping');
    expect(s.archiveFolderRef.current?.unreadCount).toBe(4);
    expect(s.dialogsRef.current).toHaveLength(0);
    await tick(50);
  });

  test('read receipt updates archived unread and archive counter', () => {
    const { s } = makeArchiveState();
    s.archivedDialogsRef.current = [dialog('222', { unreadCount: 3, folderId: 1, topMessage: 22 })];
    s.archiveFolderRef.current = { folderId: 1, unreadCount: 3, unreadPeers: 1 };
    s.messagesCache.current.set('user_222', [
      { id: 21, fromId: null, sender: 'u', date: 1, message: 'a', out: false, peerId: null },
      { id: 22, fromId: null, sender: 'u', date: 2, message: 'b', out: false, peerId: null },
    ]);
    applyReadReceipt(s, 'user_222', 22);
    expect(s.archivedDialogsRef.current[0].readInboxMaxId).toBe(22);
    expect(s.archivedDialogsRef.current[0].unreadCount).toBe(0);
    expect(s.archiveFolderRef.current?.unreadCount).toBe(0);
    expect(s.archiveFolderRef.current?.unreadPeers).toBe(0);
  });

  test('updateFolderPeers is processed inside updateShort', () => {
    const { s } = makeArchiveState();
    s.dialogsRef.current = [dialog('444', { unreadCount: 0 })];
    const handle = createHandleUpdate(s);
    handle(0, JSON.stringify({
      _: 'updateShort',
      update: {
        _: 'updateFolderPeers',
        folder_peers: [{ _: 'folderPeer', peer: { _: 'peerUser', user_id: 444 }, folder_id: 1 }],
      },
    }));
    expect(s.dialogsRef.current).toHaveLength(0);
    expect(s.archivedDialogsRef.current.map(d => d.peer.id)).toEqual(['444']);
  });
});
