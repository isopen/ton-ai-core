/**
 * @jest-environment jsdom
 */
import { render } from '@ton-ai/atom';
import { useState } from '@ton-ai/atom/hooks';
import { defaultState, reducer } from '../dist/state.js';
import { Sidebar } from '../dist/components/sidebar.js';
import { dialogFilterLabel, filterDialogsForFolder } from '../dist/utils.js';

if (typeof (global as any).ResizeObserver === 'undefined') {
  (global as any).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

function h(type: any, props: Record<string, any> = {}, ...children: any[]): any {
  return { type, props: { ...props }, children: children.flat(), key: (props as any)?.key ?? null };
}

const tick = (ms = 40) => new Promise<void>((r) => setTimeout(r, ms));

function dialog(id: string, overrides: Record<string, any> = {}) {
  return {
    peer: { type: 'user', id, firstName: 'User' + id },
    topMessage: Number(id),
    unreadCount: 0,
    lastMsg: 'hello ' + id,
    date: 1000 + Number(id),
    ...overrides,
  };
}

function mount(overrides: Record<string, any> = {}) {
  const actions: any[] = [];
  let setStateRef: ((updater: any) => void) | null = null;
  const initial = {
    ...defaultState(),
    connectionStatus: 'connected' as const,
    langCode: 'en',
    ...overrides,
  };
  const dispatch = (action: any) => {
    actions.push(action);
    setStateRef?.((prev: any) => reducer(prev, action));
  };
  function Probe() {
    const [state, setState] = useState(initial);
    setStateRef = setState;
    return h(Sidebar as any, { state, dispatch });
  }
  const container = document.createElement('div');
  document.body.appendChild(container);
  render(Probe, container);
  return { container, actions };
}

function fixtureState() {
  return {
    dialogs: [
      dialog('1', { contact: true, unreadCount: 2, peer: { type: 'user', id: '1', firstName: 'Anna', contact: true } }),
      dialog('2', { unreadCount: 0, peer: { type: 'user', id: '2', firstName: 'Bob' } }),
      dialog('3', { broadcast: true, unreadCount: 1, group: false, peer: { type: 'channel', id: '3', title: 'News' } }),
      dialog('4', { group: true, broadcast: false, unreadCount: 0, peer: { type: 'channel', id: '4', title: 'Team' } }),
      dialog('5', { contact: true, muted: true, unreadCount: 1, peer: { type: 'user', id: '5', firstName: 'Muted', contact: true } }),
      dialog('6', { bot: true, unreadCount: 0, peer: { type: 'user', id: '6', firstName: 'Bot' } }),
    ],
    archivedDialogs: [
      dialog('7', { folderId: 1, contact: true, unreadCount: 3, peer: { type: 'user', id: '7', firstName: 'ArchiveAnna', contact: true } }),
    ],
    dialogFilters: [
      { id: 2, title: 'Work', emoticon: '💼', contacts: true, excludeMuted: true },
      { id: 3, title: 'Groups', groups: true, excludeArchived: true },
      { id: 9, title: 'Unread', nonContacts: true, excludeRead: true, excludeArchived: true },
    ],
  };
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('dialog folder state and filtering', () => {
  test('reducer stores filters and resets a removed selected folder', () => {
    const filters = [{ id: 2, title: 'Work', groups: true }, { id: 3, title: 'Friends', contacts: true }];
    let state = reducer(defaultState(), { type: 'SET_DIALOG_FILTERS', filters });
    expect(state.dialogFilters).toEqual(filters);
    expect(state.selectedFolderId).toBe(0);
    state = reducer(state, { type: 'SET_SELECTED_FOLDER', folderId: 3 });
    expect(state.selectedFolderId).toBe(3);
    expect(state.archiveOpen).toBe(false);
    state = reducer(state, { type: 'SET_DIALOG_FILTERS', filters: [filters[0]] });
    expect(state.selectedFolderId).toBe(0);
    state = reducer(state, { type: 'SET_SELECTED_FOLDER', folderId: 2 });
    state = reducer(state, { type: 'REORDER_FOLDERS', order: [2] });
    expect(state.dialogFilters.map(f => f.id)).toEqual([2]);
    state = reducer(state, { type: 'LOGOUT' });
    expect(state.dialogFilters).toEqual([]);
    expect(state.selectedFolderId).toBe(0);
  });

  test('filter helpers match category rules, exclusions, includes and pinned order', () => {
    const dialogs = [
      dialog('1', { contact: true, unreadCount: 2, peer: { type: 'user', id: '1', firstName: 'Anna', contact: true } }),
      dialog('2', { peer: { type: 'user', id: '2', firstName: 'Bob' } }),
      dialog('3', { bot: true, peer: { type: 'user', id: '3', firstName: 'Bot', bot: true } }),
      dialog('4', { group: true, peer: { type: 'channel', id: '4', title: 'Team' } }),
      dialog('5', { broadcast: true, peer: { type: 'channel', id: '5', title: 'News' } }),
      dialog('6', { contact: true, muted: true, unreadCount: 1, peer: { type: 'user', id: '6', firstName: 'Muted', contact: true } }),
      dialog('7', { contact: true, folderId: 1, peer: { type: 'user', id: '7', firstName: 'Old', contact: true } }),
    ];
    expect(filterDialogsForFolder(dialogs, { id: 1, title: 'Contacts', contacts: true, excludeMuted: true }).map(d => d.peer.id)).toEqual(['1', '7']);
    expect(filterDialogsForFolder(dialogs, { id: 2, title: 'Contacts no archive', contacts: true, excludeArchived: true }).map(d => d.peer.id)).toEqual(['1', '6']);
    expect(filterDialogsForFolder(dialogs, { id: 3, title: 'Groups', groups: true, excludeArchived: true }).map(d => d.peer.id)).toEqual(['4']);
    expect(filterDialogsForFolder(dialogs, { id: 4, title: 'Channels', broadcasts: true }).map(d => d.peer.id)).toEqual(['5']);
    expect(filterDialogsForFolder(dialogs, { id: 5, title: 'Bots', bots: true }).map(d => d.peer.id)).toEqual(['3']);
    expect(filterDialogsForFolder(dialogs, { id: 6, title: 'Non contacts', nonContacts: true, excludeArchived: true }).map(d => d.peer.id)).toEqual(['2']);
    expect(filterDialogsForFolder(dialogs, { id: 7, title: 'Unread', contacts: true, excludeRead: true }).map(d => d.peer.id)).toEqual(['1', '6']);
    expect(filterDialogsForFolder(dialogs, { id: 8, title: 'Include', includePeers: ['user_2'], excludePeers: ['user_2'] }).map(d => d.peer.id)).toEqual([]);
    expect(filterDialogsForFolder(dialogs, { id: 9, title: 'Pinned', includePeers: ['user_2', 'channel_4'], pinnedPeers: ['channel_4', 'user_2'] }).map(d => d.peer.id)).toEqual(['4', '2']);
    expect(dialogFilterLabel({ id: 10, title: 'Work', emoticon: '💼' })).toBe('💼 Work');
    expect(dialogFilterLabel({ id: 11, title: '' })).toBe('11');
  });
});

describe('sidebar folder tabs', () => {
  test('renders folder tabs with the tabs primitive and switches folders via action', async () => {
    const { container, actions } = mount({ ...fixtureState(), stories: [{ peer: { type: 'user', id: '55', firstName: 'Story' }, maxReadId: 0, mine: false, stories: [{ id: 1, date: 100, out: false, pinned: false, closeFriends: false, media: { _: 'messageMediaPhoto', photo: { sizes: [{ type: 'x', w: 100, h: 100 }] } } }] }] });
    await tick();
    const nav = container.querySelector('.tgui-folder-tabs') as HTMLElement;
    expect(nav).not.toBeNull();
    expect(nav.getAttribute('role')).toBe('tablist');
    expect(nav.getAttribute('aria-label')).toBe('Chat folders');
    const stories = container.querySelector('.StoriesRail') as HTMLElement;
    expect(stories).not.toBeNull();
    expect(stories.compareDocumentPosition(nav) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(stories.nextElementSibling).toBe(nav);
    const tabs = Array.from(container.querySelectorAll('.tgui-folder-tab')) as HTMLElement[];
    expect(tabs.map((el) => el.querySelector('.TguiTabs__label')?.textContent)).toEqual(['All chats', '💼 Work', 'Groups', 'Unread']);
    expect(tabs[0].classList.contains('is-active')).toBe(true);
    expect(tabs[0].getAttribute('aria-selected')).toBe('true');
    expect(tabs[1].getAttribute('aria-selected')).toBe('false');
    expect(tabs[0].querySelector('.TguiTabs__badge')?.textContent).toBe('4');
    expect(tabs[1].querySelector('.TguiTabs__badge')?.textContent).toBe('5');
    tabs[2].click();
    await tick();
    expect(actions.some(a => a.type === 'SET_SELECTED_FOLDER' && a.folderId === 3)).toBe(true);
  });

  test('selected folder filters main and archived dialogs and hides archive row', async () => {
    const state = fixtureState();
    const main = mount({ ...state, selectedFolderId: 2 });
    await tick();
    const mainRows = Array.from(main.container.querySelectorAll('.tgui-dialog-row')) as HTMLElement[];
    expect(mainRows).toHaveLength(2);
    expect(main.container.textContent).toContain('Anna');
    expect(main.container.textContent).toContain('ArchiveAnna');
    expect(main.container.querySelector('.ArchiveItem')).toBeNull();
    expect(main.container.querySelector('.tgui-folder-tab.is-active .TguiTabs__label')?.textContent).toBe('💼 Work');
    main.container.remove();

    const groups = mount({ ...state, selectedFolderId: 3 });
    await tick();
    const groupRows = Array.from(groups.container.querySelectorAll('.tgui-dialog-row')) as HTMLElement[];
    expect(groupRows).toHaveLength(1);
    expect(groups.container.textContent).toContain('Team');
    groups.container.remove();

    const empty = mount({ ...state, selectedFolderId: 9 });
    await tick();
    expect(empty.container.querySelectorAll('.tgui-dialog-row')).toHaveLength(0);
    expect(empty.container.querySelector('.tgui-folder-empty')?.textContent).toContain('No chats in this folder');
  });

  test('dragging a folder tab dispatches folder reorder', async () => {
    const { container, actions } = mount(fixtureState());
    await tick();
    const tabs = Array.from(container.querySelectorAll('.tgui-folder-tab')) as HTMLElement[];
    const rects = [
      { left: 0, right: 70, width: 70 },
      { left: 80, right: 160, width: 80 },
      { left: 170, right: 250, width: 80 },
      { left: 260, right: 340, width: 80 },
    ];
    tabs.forEach((el, i) => {
      el.getBoundingClientRect = () => ({ ...rects[i], top: 0, bottom: 30, height: 30, x: rects[i].left, y: 0, toJSON: () => ({}) } as DOMRect);
    });
    const pointer = (type: string, props: Record<string, any>) => {
      const event = new Event(type, { bubbles: true, cancelable: true });
      for (const [key, value] of Object.entries(props)) Object.defineProperty(event, key, { value, configurable: true });
      return event as any;
    };
    tabs[1].dispatchEvent(pointer('pointerdown', { pointerId: 2, pointerType: 'mouse', button: 0, clientX: 100, clientY: 10 }));
    await new Promise((r) => setTimeout(r, 360));
    window.dispatchEvent(pointer('pointermove', { pointerId: 2, clientX: 230, clientY: 10 }));
    window.dispatchEvent(pointer('pointerup', { pointerId: 2, clientX: 230, clientY: 10 }));
    const action = actions.find(a => a.type === 'REORDER_FOLDERS');
    expect(action).toMatchObject({ type: 'REORDER_FOLDERS', order: [3, 2, 9] });
  });

  test('without folders there are no folder tabs and collapsed sidebar hides them', async () => {
    const plain = mount({ dialogs: [dialog('1')] });
    await tick();
    expect(plain.container.querySelector('.tgui-folder-tabs')).toBeNull();
    plain.container.remove();

    const collapsed = mount({ ...fixtureState(), sidebarCollapsed: true });
    await tick();
    expect(collapsed.container.querySelector('.tgui-folder-tabs')).toBeNull();
  });

  test('archive view hides folder tabs', async () => {
    const { container } = mount({
      ...fixtureState(),
      archiveOpen: true,
      archiveLoaded: true,
      archiveFolder: { folderId: 1, unreadCount: 0 },
    });
    await tick();
    expect(container.querySelector('.tgui-folder-tabs')).toBeNull();
    expect(container.querySelector('.tgui-archive-header')).not.toBeNull();
  });
});
