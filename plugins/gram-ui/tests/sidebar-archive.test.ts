/**
 * @jest-environment jsdom
 */
import { render } from '@ton-ai/atom';
import { useState } from '@ton-ai/atom/hooks';
import { defaultState, reducer } from '../dist/state.js';
import { Sidebar } from '../dist/components/sidebar.js';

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
    topMessage: 1,
    unreadCount: 0,
    lastMsg: 'hello ' + id,
    date: 1000,
    ...overrides,
  };
}

function pointerEvent(type: string, props: Record<string, any>) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  for (const [key, value] of Object.entries(props)) {
    Object.defineProperty(event, key, { value, configurable: true });
  }
  return event as any;
}

function storyEntry() {
  return {
    peer: { type: 'user', id: '111', firstName: 'Anna' },
    maxReadId: 0,
    mine: false,
    stories: [{
      id: 1,
      date: 100,
      out: false,
      pinned: false,
      closeFriends: false,
      media: { _: 'messageMediaPhoto', photo: { sizes: [{ type: 'x', w: 100, h: 100 }] } },
    }],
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

afterEach(() => {
  document.body.innerHTML = '';
});

describe('sidebar archive UI', () => {
  test('main list hides archive row until pulling dialogs down reveals it', async () => {
    const { container, actions } = mount({
      dialogs: [dialog('111')],
      archivedDialogs: [dialog('222', { folderId: 1 })],
      archiveFolder: { folderId: 1, title: 'Archived chats', unreadCount: 4, unreadPeers: 1 },
      archiveLoaded: true,
    });
    await tick();
    const reveal = container.querySelector('.tgui-dialog-list-reveal') as HTMLElement;
    expect(reveal).not.toBeNull();
    expect(reveal.getAttribute('aria-hidden')).toBe('true');
    expect(reveal.classList.contains('tgui-dialog-list-reveal_visible')).toBe(false);
    expect(reveal.style.height).toBe('0px');
    const archiveRow = reveal.querySelector('.ArchiveItem') as HTMLElement;
    expect(archiveRow.textContent).toContain('Archived chats');
    expect(archiveRow.querySelector('.ArchiveItem__subtitle')?.textContent).toBe('User222');
    expect(archiveRow.querySelector('.ArchiveItem__after .Badge')?.textContent).toBe('4');
    expect(reveal.querySelector('.tgui-archive-pull__hint_pull')?.textContent).toBe('Pull to show archive');
    expect(reveal.querySelector('.tgui-archive-pull__hint_release')?.textContent).toBe('Release to show archive');
    expect(container.querySelectorAll('.tgui-dialog-row')).toHaveLength(1);
    const row = container.querySelector('.tgui-dialog-row') as HTMLElement;
    row.dispatchEvent(pointerEvent('pointerdown', { pointerId: 7, pointerType: 'mouse', button: 0, clientX: 160, clientY: 80 }));
    window.dispatchEvent(pointerEvent('pointermove', { pointerId: 7, clientX: 160, clientY: 120 }));
    expect(reveal.classList.contains('tgui-dialog-list-reveal_visible')).toBe(true);
    expect(reveal.classList.contains('tgui-dialog-list-reveal_armed')).toBe(false);
    expect(reveal.getAttribute('aria-hidden')).toBe('false');
    expect(reveal.style.height).toBe('40px');
    window.dispatchEvent(pointerEvent('pointerup', { pointerId: 7, clientX: 160, clientY: 120 }));
    expect(reveal.style.height).toBe('0px');
    expect(actions.some(a => a.type === 'SET_ARCHIVE_OPEN')).toBe(false);
    (row.querySelector('.ListItem') as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(actions.some(a => a.type === 'SET_SELECTED_PEER')).toBe(false);
    (row.querySelector('.ListItem') as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(actions.some(a => a.type === 'SET_SELECTED_PEER')).toBe(true);
    const freshRow = container.querySelector('.tgui-dialog-row') as HTMLElement;
    freshRow.dispatchEvent(pointerEvent('pointerdown', { pointerId: 8, pointerType: 'mouse', button: 0, clientX: 160, clientY: 80 }));
    window.dispatchEvent(pointerEvent('pointermove', { pointerId: 8, clientX: 160, clientY: 150 }));
    expect(reveal.style.height).toBe('60.9px');
    expect(reveal.classList.contains('tgui-dialog-list-reveal_armed')).toBe(true);
    window.dispatchEvent(pointerEvent('pointerup', { pointerId: 8, clientX: 160, clientY: 150 }));
    expect(actions.some(a => a.type === 'SET_ARCHIVE_OPEN')).toBe(false);
    expect(reveal.style.height).toBe('72px');
    expect(reveal.classList.contains('tgui-dialog-list-reveal_morph')).toBe(true);
    await tick(200);
    expect(reveal.classList.contains('tgui-dialog-list-reveal_row')).toBe(true);
    expect(reveal.classList.contains('tgui-dialog-list-reveal_morph')).toBe(false);
    archiveRow.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(actions.some(a => a.type === 'SET_ARCHIVE_OPEN' && a.open === true)).toBe(true);
    await tick();
    expect(container.querySelector('.tgui-archive-header')).not.toBeNull();
  });

  test('touch pulling reveals archive row after armed release and opens archive on row tap', async () => {
    const { container, actions } = mount({
      dialogs: [dialog('111')],
      archivedDialogs: [dialog('222', { folderId: 1 })],
      archiveFolder: { folderId: 1, unreadCount: 2 },
      archiveLoaded: true,
    });
    await tick();
    const reveal = container.querySelector('.tgui-dialog-list-reveal') as HTMLElement;
    const row = container.querySelector('.tgui-dialog-row') as HTMLElement;
    const point = (identifier: number, clientX: number, clientY: number) => ({ identifier, clientX, clientY });
    const touchEvent = (type: string, touches: any[], changedTouches: any[]) => {
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'touches', { value: touches, configurable: true });
      Object.defineProperty(event, 'changedTouches', { value: changedTouches, configurable: true });
      return event;
    };
    row.dispatchEvent(touchEvent('touchstart', [point(1, 160, 80)], [point(1, 160, 80)]));
    const move = touchEvent('touchmove', [point(1, 160, 140)], [point(1, 160, 140)]);
    row.dispatchEvent(move);
    expect(move.defaultPrevented).toBe(true);
    expect(reveal.style.height).toBe('57.4px');
    expect(reveal.classList.contains('tgui-dialog-list-reveal_armed')).toBe(true);
    expect(reveal.getAttribute('aria-hidden')).toBe('false');
    row.dispatchEvent(touchEvent('touchend', [], [point(1, 160, 140)]));
    expect(actions.some(a => a.type === 'SET_ARCHIVE_OPEN')).toBe(false);
    expect(reveal.style.height).toBe('72px');
    await tick(200);
    expect(reveal.classList.contains('tgui-dialog-list-reveal_row')).toBe(true);
    (reveal.querySelector('.ArchiveItem') as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(actions.some(a => a.type === 'SET_ARCHIVE_OPEN' && a.open === true)).toBe(true);
  });

  test('revealed archive row collapses when the dialog list scrolls and stays hidden at the top', async () => {
    const { container } = mount({
      dialogs: [dialog('111')],
      archivedDialogs: [dialog('222', { folderId: 1 }), dialog('333', { folderId: 1 })],
      archiveFolder: { folderId: 1, unreadCount: 0 },
      archiveLoaded: true,
    });
    await tick();
    const reveal = container.querySelector('.tgui-dialog-list-reveal') as HTMLElement;
    const archiveRow = reveal.querySelector('.ArchiveItem') as HTMLElement;
    expect(archiveRow.querySelector('.ArchiveItem__subtitle')?.textContent).toBe('User222, User333');
    const row = container.querySelector('.tgui-dialog-row') as HTMLElement;
    row.dispatchEvent(pointerEvent('pointerdown', { pointerId: 9, pointerType: 'mouse', button: 0, clientX: 160, clientY: 80 }));
    window.dispatchEvent(pointerEvent('pointermove', { pointerId: 9, clientX: 160, clientY: 160 }));
    window.dispatchEvent(pointerEvent('pointerup', { pointerId: 9, clientX: 160, clientY: 160 }));
    await tick(200);
    expect(reveal.classList.contains('tgui-dialog-list-reveal_row')).toBe(true);
    const scroller = container.querySelector('.CustomScrollbar.tgui-sidebar-list')?.firstElementChild as HTMLElement;
    Object.defineProperty(scroller, 'scrollTop', { value: 40, writable: true, configurable: true });
    scroller.dispatchEvent(new Event('scroll'));
    expect(reveal.style.height).toBe('0px');
    expect(reveal.classList.contains('tgui-dialog-list-reveal_row')).toBe(false);
    await tick(230);
    expect(reveal.classList.contains('tgui-dialog-list-reveal_visible')).toBe(false);
    expect(reveal.getAttribute('aria-hidden')).toBe('true');
    scroller.scrollTop = 0;
    scroller.dispatchEvent(new Event('scroll'));
    expect(reveal.style.height).toBe('0px');
    expect(reveal.classList.contains('tgui-dialog-list-reveal_visible')).toBe(false);
  });

  test('pulling does not start when the list is scrolled or inside a custom folder', async () => {
    const scrolled = mount({
      dialogs: [dialog('111')],
      archivedDialogs: [dialog('222', { folderId: 1 })],
      archiveFolder: { folderId: 1, unreadCount: 1 },
      archiveLoaded: true,
    });
    await tick();
    const scroller = scrolled.container.querySelector('.CustomScrollbar.tgui-sidebar-list')?.firstElementChild as HTMLElement;
    Object.defineProperty(scroller, 'scrollTop', { value: 40, writable: true, configurable: true });
    const row = scrolled.container.querySelector('.tgui-dialog-row') as HTMLElement;
    row.dispatchEvent(pointerEvent('pointerdown', { pointerId: 4, pointerType: 'mouse', button: 0, clientX: 160, clientY: 80 }));
    window.dispatchEvent(pointerEvent('pointermove', { pointerId: 4, clientX: 160, clientY: 160 }));
    window.dispatchEvent(pointerEvent('pointerup', { pointerId: 4, clientX: 160, clientY: 160 }));
    expect(scrolled.actions.some(a => a.type === 'SET_ARCHIVE_OPEN')).toBe(false);
    expect((scrolled.container.querySelector('.tgui-dialog-list-reveal') as HTMLElement).style.height).toBe('0px');
    scrolled.container.remove();

    const folder = mount({
      dialogs: [dialog('111', { contact: true })],
      archivedDialogs: [dialog('222', { folderId: 1, contact: true })],
      dialogFilters: [{ id: 2, title: 'Work', contacts: true }],
      selectedFolderId: 2,
      archiveFolder: { folderId: 1, unreadCount: 1 },
      archiveLoaded: true,
    });
    await tick();
    expect(folder.container.querySelector('.tgui-dialog-list-reveal')).toBeNull();
    const folderRow = folder.container.querySelector('.tgui-dialog-row') as HTMLElement;
    folderRow.dispatchEvent(pointerEvent('pointerdown', { pointerId: 5, pointerType: 'mouse', button: 0, clientX: 160, clientY: 80 }));
    window.dispatchEvent(pointerEvent('pointermove', { pointerId: 5, clientX: 160, clientY: 160 }));
    window.dispatchEvent(pointerEvent('pointerup', { pointerId: 5, clientX: 160, clientY: 160 }));
    expect(folder.actions.some(a => a.type === 'SET_ARCHIVE_OPEN')).toBe(false);
  });

  test('archive view hides stories rail, shows back/title and archived dialogs', async () => {
    const { container, actions } = mount({
      stories: [storyEntry()],
      dialogs: [dialog('111')],
      archivedDialogs: [dialog('222', { firstName: 'Bob', folderId: 1, peer: { type: 'user', id: '222', firstName: 'Bob' } })],
      archiveFolder: { folderId: 1, unreadCount: 0 },
      archiveOpen: true,
      archiveLoaded: true,
    });
    await tick();
    expect(container.querySelector('.StoriesRail')).toBeNull();
    const header = container.querySelector('.tgui-archive-header') as HTMLElement;
    expect(header).not.toBeNull();
    expect(header.querySelector('.tgui-archive-title')?.textContent).toBe('Archived chats');
    expect(header.querySelector('.tgui-archive-back')?.getAttribute('aria-label')).toBe('Back');
    const rows = container.querySelectorAll('.tgui-dialog-row');
    expect(rows).toHaveLength(1);
    expect(container.textContent).toContain('Bob');
    (header.querySelector('.tgui-archive-back') as HTMLElement).click();
    await tick();
    expect(actions.some(a => a.type === 'SET_ARCHIVE_OPEN' && a.open === false)).toBe(true);
    expect(container.querySelector('.StoriesRail')).not.toBeNull();
  });

  test('archive empty and loading states render distinct placeholders', async () => {
    const empty = mount({ archiveOpen: true, archiveLoaded: true, archiveFolder: { folderId: 1, unreadCount: 0 } });
    await tick();
    expect(empty.container.querySelector('.tgui-archive-empty')?.textContent).toContain('No archived chats');
    empty.container.remove();
    const loading = mount({ archiveOpen: true, archiveLoaded: false, archiveLoading: true });
    await tick();
    expect(loading.container.querySelector('.tgui-sidebar-loader')).not.toBeNull();
    expect(loading.container.querySelector('.tgui-archive-empty')).toBeNull();
  });

  test('collapsed sidebar keeps archive hidden until pull reveals compact icon and row tap opens archive', async () => {
    const { container, actions } = mount({
      sidebarCollapsed: true,
      dialogs: [dialog('111')],
      archivedDialogs: [dialog('222', { folderId: 1 })],
      archiveFolder: { folderId: 1, unreadCount: 5 },
      archiveLoaded: true,
    });
    await tick();
    const reveal = container.querySelector('.tgui-dialog-list-reveal') as HTMLElement;
    expect(reveal.getAttribute('aria-hidden')).toBe('true');
    const archiveRow = reveal.querySelector('.ArchiveItem') as HTMLElement;
    expect(archiveRow.querySelector('.ArchiveItem__avatar .Badge')?.textContent).toBe('5');
    expect(archiveRow.querySelector('.ArchiveItem__title')).toBeNull();
    expect(archiveRow.querySelector('.ArchiveItem__subtitle')).toBeNull();
    const row = container.querySelector('.tgui-dialog-row') as HTMLElement;
    row.dispatchEvent(pointerEvent('pointerdown', { pointerId: 6, pointerType: 'mouse', button: 0, clientX: 20, clientY: 80 }));
    window.dispatchEvent(pointerEvent('pointermove', { pointerId: 6, clientX: 20, clientY: 140 }));
    expect(reveal.classList.contains('tgui-dialog-list-reveal_visible')).toBe(true);
    expect(reveal.classList.contains('tgui-dialog-list-reveal_armed')).toBe(true);
    expect(reveal.style.height).toBe('57.4px');
    window.dispatchEvent(pointerEvent('pointerup', { pointerId: 6, clientX: 20, clientY: 140 }));
    expect(actions.some(a => a.type === 'SET_ARCHIVE_OPEN')).toBe(false);
    expect(reveal.style.height).toBe('72px');
    await tick(200);
    expect(reveal.classList.contains('tgui-dialog-list-reveal_row')).toBe(true);
    archiveRow.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(actions.some(a => a.type === 'SET_ARCHIVE_OPEN' && a.open === true)).toBe(true);
    await tick();
    expect(container.querySelector('.tgui-archive-header-collapsed .tgui-archive-back')).not.toBeNull();
    expect(container.querySelector('.tgui-archive-title')).toBeNull();
  });

  test('context menu archives a main dialog and unarchives an archived dialog', async () => {
    const main = dialog('111');
    const first = mount({ dialogs: [main], archiveFolder: { folderId: 1, unreadCount: 0 } });
    await tick();
    const mainRow = first.container.querySelector('.tgui-dialog-row') as HTMLElement;
    mainRow.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    await tick();
    const menu = first.container.querySelector('.FloatingMenu') as HTMLElement;
    expect(menu).not.toBeNull();
    expect(menu.textContent).toContain('Archive');
    (menu.querySelector('.FloatingMenu__item') as HTMLElement).click();
    await tick();
    const archiveAction = first.actions.find(a => a.type === 'ARCHIVE_DIALOG');
    expect(archiveAction).toMatchObject({ type: 'ARCHIVE_DIALOG', archived: true, peer: { type: 'user', id: '111' } });
    first.container.remove();

    const archived = dialog('222', { folderId: 1 });
    const second = mount({ archiveOpen: true, archiveLoaded: true, archivedDialogs: [archived], archiveFolder: { folderId: 1, unreadCount: 0 } });
    await tick();
    const archivedRow = second.container.querySelector('.tgui-dialog-row') as HTMLElement;
    archivedRow.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    await tick();
    const unarchiveMenu = second.container.querySelector('.FloatingMenu') as HTMLElement;
    expect(unarchiveMenu).not.toBeNull();
    expect(unarchiveMenu.textContent).toContain('Unarchive');
    (unarchiveMenu.querySelector('.FloatingMenu__item') as HTMLElement).click();
    await tick();
    const unarchiveAction = second.actions.find(a => a.type === 'ARCHIVE_DIALOG');
    expect(unarchiveAction).toMatchObject({ type: 'ARCHIVE_DIALOG', archived: false, peer: { type: 'user', id: '222' } });
  });

  test('dragging a main chat left past threshold archives it and suppresses click', async () => {
    const { container, actions } = mount({
      dialogs: [dialog('111')],
      archiveFolder: { folderId: 1, unreadCount: 0 },
    });
    await tick();
    const row = container.querySelector('.tgui-dialog-row') as HTMLElement;
    const content = row.querySelector('.tgui-dialog-swipe-content') as HTMLElement;
    expect(row.querySelector('.tgui-dialog-swipe-action-label')?.textContent).toBe('Archive');
    row.dispatchEvent(pointerEvent('pointerdown', { pointerId: 1, pointerType: 'touch', button: 0, clientX: 220, clientY: 40 }));
    window.dispatchEvent(pointerEvent('pointermove', { pointerId: 1, clientX: 120, clientY: 42 }));
    expect(row.classList.contains('tgui-dialog-row_dragging')).toBe(true);
    expect(content.style.transform).toContain('translate3d(-100px');
    window.dispatchEvent(pointerEvent('pointerup', { pointerId: 1, clientX: 120, clientY: 42 }));
    const action = actions.find(a => a.type === 'ARCHIVE_DIALOG');
    expect(action).toMatchObject({ type: 'ARCHIVE_DIALOG', archived: true, peer: { type: 'user', id: '111' } });
    const before = actions.length;
    (row.querySelector('.ListItem') as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(actions.length).toBe(before);
    expect(actions.some(a => a.type === 'SET_SELECTED_PEER')).toBe(false);
    (row.querySelector('.ListItem') as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(actions.some(a => a.type === 'SET_SELECTED_PEER')).toBe(true);
  });

  test('dragging an archived chat left past threshold unarchives it', async () => {
    const { container, actions } = mount({
      archiveOpen: true,
      archiveLoaded: true,
      archivedDialogs: [dialog('222', { folderId: 1 })],
      archiveFolder: { folderId: 1, unreadCount: 0 },
    });
    await tick();
    const row = container.querySelector('.tgui-dialog-row') as HTMLElement;
    expect(row.querySelector('.tgui-dialog-swipe-action-label')?.textContent).toBe('Unarchive');
    row.dispatchEvent(pointerEvent('pointerdown', { pointerId: 1, pointerType: 'touch', button: 0, clientX: 220, clientY: 40 }));
    window.dispatchEvent(pointerEvent('pointermove', { pointerId: 1, clientX: 110, clientY: 40 }));
    window.dispatchEvent(pointerEvent('pointerup', { pointerId: 1, clientX: 110, clientY: 40 }));
    const action = actions.find(a => a.type === 'ARCHIVE_DIALOG');
    expect(action).toMatchObject({ type: 'ARCHIVE_DIALOG', archived: false, peer: { type: 'user', id: '222' } });
  });

  test('vertical scrolling gesture cancels the archive drag', async () => {
    const { container, actions } = mount({
      dialogs: [dialog('111')],
      archiveFolder: { folderId: 1, unreadCount: 0 },
    });
    await tick();
    const row = container.querySelector('.tgui-dialog-row') as HTMLElement;
    const content = row.querySelector('.tgui-dialog-swipe-content') as HTMLElement;
    row.dispatchEvent(pointerEvent('pointerdown', { pointerId: 3, pointerType: 'touch', button: 0, clientX: 220, clientY: 40 }));
    window.dispatchEvent(pointerEvent('pointermove', { pointerId: 3, clientX: 205, clientY: 100 }));
    expect(content.style.transform).toBe('');
    window.dispatchEvent(pointerEvent('pointerup', { pointerId: 3, clientX: 205, clientY: 100 }));
    expect(actions.some(a => a.type === 'ARCHIVE_DIALOG')).toBe(false);
  });

  test('scrolling archive near bottom requests the next page', async () => {
    const { container, actions } = mount({
      archiveOpen: true,
      archiveLoaded: true,
      archiveHasMore: true,
      archiveLoading: false,
      archivedDialogs: [dialog('222', { folderId: 1 })],
      archiveFolder: { folderId: 1, unreadCount: 0 },
    });
    await tick();
    const scroller = container.querySelector('.CustomScrollbar.tgui-sidebar-list')?.firstElementChild as HTMLElement;
    expect(scroller).not.toBeNull();
    Object.defineProperty(scroller, 'scrollHeight', { value: 1000, configurable: true });
    Object.defineProperty(scroller, 'clientHeight', { value: 400, configurable: true });
    Object.defineProperty(scroller, 'scrollTop', { value: 500, writable: true, configurable: true });
    scroller.dispatchEvent(new Event('scroll'));
    await tick();
    expect(actions.some(a => a.type === 'LOAD_MORE_ARCHIVE_DIALOGS')).toBe(true);
  });
});
