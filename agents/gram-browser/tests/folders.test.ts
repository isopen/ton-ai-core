/**
 * @jest-environment jsdom
 */
import { TextDecoder, TextEncoder } from 'node:util';
import { webcrypto } from 'node:crypto';
import { createCallbacks } from '../src/app/gram-callbacks';
import { createGramState } from '../src/app/gram-state';
import {
  applyDialogFilterUpdate,
  loadDialogFilters,
  parseDialogFilters,
  setDialogsFromServer,
} from '../src/app/gram-utils';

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
  const errors: string[] = [];
  const s = createGramState();
  const ui: any = {
    state: { messages: [], dialogs: [], archivedDialogs: [], archiveFolder: null, dialogFilters: [], selectedFolderId: 0, log: [], selfUserId: '' },
    setDialogs: (dialogs: any[]) => { ui.state.dialogs = dialogs; },
    setArchivedDialogs: (dialogs: any[]) => { ui.state.archivedDialogs = dialogs; },
    dispatch: (action: any) => {
      dispatched.push(action);
      if (action.type === 'SET_DIALOG_FILTERS') ui.state.dialogFilters = action.filters;
      if (action.type === 'SET_SELECTED_FOLDER') ui.state.selectedFolderId = action.folderId;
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

describe('dialog filter parsing', () => {
  test('maps titles, flags and peer lists while skipping default and duplicates', () => {
    const filters = parseDialogFilters({
      _: 'messages.dialogFilters',
      filters: [
        { _: 'dialogFilterDefault' },
        {
          _: 'dialogFilter',
          id: 2,
          title: { _: 'textWithEntities', text: 'Work', entities: [] },
          emoticon: '💼',
          color: 3,
          contacts: true,
          groups: true,
          exclude_muted: true,
          exclude_read: true,
          exclude_archived: true,
          pinned_peers: [{ _: 'inputPeerUser', user_id: '11', access_hash: '1' }],
          include_peers: [{ _: 'inputPeerChannel', channel_id: '22', access_hash: '2' }, { _: 'inputPeerSelf' }],
          exclude_peers: [{ _: 'inputPeerChat', chat_id: '33' }],
        },
        {
          _: 'dialogFilterChatlist',
          id: 3,
          title: 'Shared',
          include_peers: [{ _: 'inputPeerUser', user_id: '44', access_hash: '4' }],
        },
        { _: 'dialogFilter', id: 2, title: 'Duplicate' },
      ],
    }, '99');
    expect(filters).toEqual([
      {
        id: 2,
        title: 'Work',
        emoticon: '💼',
        color: 3,
        contacts: true,
        groups: true,
        excludeMuted: true,
        excludeRead: true,
        excludeArchived: true,
        pinnedPeers: ['user_11'],
        includePeers: ['channel_22', 'user_99'],
        excludePeers: ['chat_33'],
      },
      {
        id: 3,
        title: 'Shared',
        includePeers: ['user_44'],
      },
    ]);
  });
});

describe('dialog filter loading and updates', () => {
  test('loads filters once with messages.getDialogFilters and applies updates', async () => {
    const { s, ui, dispatched } = makeState();
    const calls: Array<{ method: string; params: any }> = [];
    s.tgService.current = {
      callRpc: async (method: string, params: any) => {
        calls.push({ method, params });
        if (method === 'messages.getDialogFilters') {
          return {
            _: 'messages.dialogFilters',
            filters: [
              { _: 'dialogFilter', id: 2, title: 'Work', contacts: true },
              { _: 'dialogFilter', id: 3, title: 'Friends', contacts: true },
            ],
          };
        }
        return {};
      },
      fetchDialogs: async () => ({ dialogs: [], archiveFolder: null, hasMore: false, nextOffset: null }),
    } as any;
    setDialogsFromServer(s, { dialogs: [dialog('111')], archiveFolder: null, hasMore: false, nextOffset: null });
    await tick(40);
    expect(calls.some(c => c.method === 'messages.getDialogFilters')).toBe(true);
    expect(calls.filter(c => c.method === 'messages.getDialogFilters')).toHaveLength(1);
    expect(ui.state.dialogFilters.map((f: any) => f.title)).toEqual(['Work', 'Friends']);
    expect(dispatched.some(a => a.type === 'SET_DIALOG_FILTERS')).toBe(true);

    setDialogsFromServer(s, { dialogs: [dialog('111')], archiveFolder: null, hasMore: false, nextOffset: null });
    await tick(20);
    expect(calls.filter(c => c.method === 'messages.getDialogFilters')).toHaveLength(1);

    applyDialogFilterUpdate(s, { _: 'updateDialogFilter', id: 4, filter: { _: 'dialogFilter', id: 4, title: 'New', groups: true } });
    expect(ui.state.dialogFilters.map((f: any) => f.id)).toEqual([2, 3, 4]);
    applyDialogFilterUpdate(s, { _: 'updateDialogFilter', id: 3 });
    expect(ui.state.dialogFilters.map((f: any) => f.id)).toEqual([2, 4]);
    applyDialogFilterUpdate(s, { _: 'updateDialogFilterOrder', order: [4, 2] });
    expect(ui.state.dialogFilters.map((f: any) => f.id)).toEqual([4, 2]);
    applyDialogFilterUpdate(s, { _: 'updateDialogFilters' });
    await tick(20);
    expect(calls.filter(c => c.method === 'messages.getDialogFilters')).toHaveLength(2);
  });

  test('selectFolder loads archived dialogs when the folder allows archived', async () => {
    const { s, ui } = makeState();
    const fetchCalls: any[] = [];
    s.tgService.current = {
      callRpc: async () => ({}),
      fetchDialogs: async (opts: any) => {
        fetchCalls.push(opts);
        return { dialogs: [dialog('222', { folderId: 1 })], archiveFolder: null, hasMore: false, nextOffset: null };
      },
    } as any;
    ui.state.dialogFilters = [
      { id: 2, title: 'Work', contacts: true },
      { id: 3, title: 'Local', contacts: true, excludeArchived: true },
    ];
    const cb = createCallbacks(s, () => cb as any);
    await cb.selectFolder!(3);
    expect(fetchCalls).toHaveLength(0);
    await cb.selectFolder!(2);
    expect(fetchCalls).toHaveLength(1);
    expect(fetchCalls[0].folderId).toBe(1);
    expect(s.archivedDialogsRef.current.map(d => d.peer.id)).toEqual(['222']);
  });

  test('reorderFolders saves the order and rolls back on RPC failure', async () => {
    const { s, ui, errors } = makeState();
    const filters = [
      { id: 2, title: 'Work', contacts: true },
      { id: 3, title: 'Friends', contacts: true },
      { id: 4, title: 'Groups', groups: true },
    ];
    s.dialogFiltersRef.current = [...filters];
    ui.state.dialogFilters = [...filters];
    const calls: Array<{ method: string; params: any }> = [];
    let fail = false;
    s.tgService.current = {
      callRpc: async (method: string, params: any) => {
        calls.push({ method, params });
        if (fail) throw new Error('ORDER_FAILED');
        return true;
      },
    } as any;
    const cb = createCallbacks(s, () => cb as any);
    await cb.reorderFolders!([4, 2, 3]);
    expect(calls[0].method).toBe('messages.updateDialogFiltersOrder');
    expect(calls[0].params.order).toEqual([4, 2, 3]);
    expect(s.dialogFiltersRef.current.map(f => f.id)).toEqual([4, 2, 3]);
    expect(ui.state.dialogFilters.map((f: any) => f.id)).toEqual([4, 2, 3]);

    fail = true;
    await cb.reorderFolders!([3, 4, 2]);
    expect(s.dialogFiltersRef.current.map(f => f.id)).toEqual([4, 2, 3]);
    expect(ui.state.dialogFilters.map((f: any) => f.id)).toEqual([4, 2, 3]);
    expect(errors).toEqual(['ORDER_FAILED']);
  });
});

describe('dialog metadata for folders', () => {
  test('processDialogsResult exports contact, bot, group, broadcast, muted and pinned flags', async () => {
    const raw = {
      _: 'messages.dialogsSlice',
      count: 6,
      dialogs: [
        { _: 'dialog', peer: { _: 'peerUser', user_id: 1 }, top_message: 1, pinned: true, notify_settings: { _: 'peerNotifySettings', mute_until: -1 } },
        { _: 'dialog', peer: { _: 'peerUser', user_id: 2 }, top_message: 2, notify_settings: { _: 'peerNotifySettings', mute_until: 0 } },
        { _: 'dialog', peer: { _: 'peerChannel', channel_id: 3 }, top_message: 3 },
        { _: 'dialog', peer: { _: 'peerChannel', channel_id: 4 }, top_message: 4 },
        { _: 'dialog', peer: { _: 'peerChat', chat_id: 5 }, top_message: 5 },
        { _: 'dialog', peer: { _: 'peerUser', user_id: 6 }, top_message: 6 },
      ],
      messages: [],
      users: [
        { _: 'user', id: 1, access_hash: '11', first_name: 'Contact', contact: true },
        { _: 'user', id: 2, access_hash: '22', first_name: 'Bot', bot: true },
        { _: 'user', id: 6, access_hash: '66', first_name: 'Plain' },
      ],
      chats: [
        { _: 'channel', id: 3, access_hash: '33', title: 'News', broadcast: true },
        { _: 'channel', id: 4, access_hash: '44', title: 'Group', megagroup: true },
        { _: 'chat', id: 5, title: 'Basic' },
      ],
    };
    const res = await TW.processDialogsResult(raw, { folderId: 0, limit: 100 });
    const byId = new Map(res.dialogs.map((d: any) => [d.peer.id, d]));
    expect(byId.get('1')).toMatchObject({ pinned: true, muted: true, contact: true });
    expect(byId.get('2')).toMatchObject({ bot: true });
    expect(byId.get('2').muted).toBeUndefined();
    expect(byId.get('3')).toMatchObject({ broadcast: true });
    expect(byId.get('3').group).toBeUndefined();
    expect(byId.get('4')).toMatchObject({ group: true });
    expect(byId.get('4').broadcast).toBeUndefined();
    expect(byId.get('5')).toMatchObject({ group: true });
  });
});
