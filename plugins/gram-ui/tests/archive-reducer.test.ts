import { defaultState, reducer } from '../dist/state.js';

function dialog(id: string, overrides: Record<string, any> = {}) {
  return {
    peer: { type: 'user', id, firstName: 'User' + id },
    topMessage: 1,
    unreadCount: 0,
    lastMsg: 'hello',
    date: 100,
    ...overrides,
  };
}

describe('archive reducer state', () => {
  test('default state has closed, unloaded archive', () => {
    const state = defaultState();
    expect(state.archivedDialogs).toEqual([]);
    expect(state.archiveFolder).toBeNull();
    expect(state.archiveOpen).toBe(false);
    expect(state.archiveLoaded).toBe(false);
    expect(state.archiveLoading).toBe(false);
    expect(state.archiveHasMore).toBe(false);
  });

  test('archive list, folder, open, loaded, loading and hasMore actions update state', () => {
    const archived = [dialog('2', { folderId: 1 })];
    const folder = { folderId: 1, title: 'Archived chats', unreadCount: 4, unreadPeers: 2 };
    let state = reducer(defaultState(), { type: 'SET_ARCHIVED_DIALOGS', dialogs: archived });
    state = reducer(state, { type: 'SET_ARCHIVE_FOLDER', folder });
    state = reducer(state, { type: 'SET_ARCHIVE_OPEN', open: true });
    state = reducer(state, { type: 'SET_ARCHIVE_LOADED', loaded: true });
    state = reducer(state, { type: 'SET_ARCHIVE_LOADING', loading: true });
    state = reducer(state, { type: 'SET_ARCHIVE_HAS_MORE', hasMore: true });
    expect(state.archivedDialogs).toBe(archived);
    expect(state.archiveFolder).toEqual(folder);
    expect(state.archiveOpen).toBe(true);
    expect(state.archiveLoaded).toBe(true);
    expect(state.archiveLoading).toBe(true);
    expect(state.archiveHasMore).toBe(true);
    state = reducer(state, { type: 'SET_ARCHIVE_FOLDER', folder: null });
    expect(state.archiveFolder).toBeNull();
  });

  test('avatar updates reach both main and archived dialogs', () => {
    const state = {
      ...defaultState(),
      dialogs: [dialog('1')],
      archivedDialogs: [dialog('2', { folderId: 1 })],
    };
    const next = reducer(state, { type: 'UPDATE_DIALOG_AVATAR', peerType: 'user', peerId: '2', url: 'blob:avatar' });
    expect(next.archivedDialogs[0].peer.avatarUrl).toBe('blob:avatar');
    expect(next.dialogs[0].peer.avatarUrl).toBeUndefined();
    const photo = reducer(state, {
      type: 'UPDATE_MESSAGE_PHOTO',
      messageId: 'avatar_user_1',
      sizeType: 'm',
      url: 'blob:one',
    });
    expect(photo.dialogs[0].peer.avatarUrl).toBe('blob:one');
    expect(photo.archivedDialogs[0].peer.avatarUrl).toBeUndefined();
    const archivedPhoto = reducer(state, {
      type: 'UPDATE_MESSAGE_PHOTO',
      messageId: 'avatar_user_2',
      sizeType: 'm',
      url: 'blob:two',
    });
    expect(archivedPhoto.archivedDialogs[0].peer.avatarUrl).toBe('blob:two');
  });

  test('logout clears archive view, folder, list and flags', () => {
    const state = {
      ...defaultState(),
      archivedDialogs: [dialog('2', { folderId: 1 })],
      archiveFolder: { folderId: 1, unreadCount: 2 },
      archiveOpen: true,
      archiveLoaded: true,
      archiveLoading: true,
      archiveHasMore: true,
    };
    const next = reducer(state, { type: 'LOGOUT' });
    expect(next.archivedDialogs).toEqual([]);
    expect(next.archiveFolder).toBeNull();
    expect(next.archiveOpen).toBe(false);
    expect(next.archiveLoaded).toBe(false);
    expect(next.archiveLoading).toBe(false);
    expect(next.archiveHasMore).toBe(false);
  });
});
