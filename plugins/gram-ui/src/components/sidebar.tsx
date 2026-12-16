import { h, Fragment } from '@ton-ai/atom/jsx-runtime';
import { memo, type ComponentType } from '@ton-ai/atom';
import { useEffect, useCallback, useRef, useState } from '@ton-ai/atom/hooks';
import { t, S } from '@ton-ai/gram-lang';
import { CustomScrollbar } from '../primitives/custom-scrollbar.js';
import { Spinner } from '../primitives/spinner.js';
import { IconButton } from '../primitives/icon-button.js';
import { ListItem } from '../primitives/list-item.js';
import { Text } from '../primitives/text.js';
import { Badge } from '../primitives/badge.js';
import { FloatingMenu } from '../primitives/floating-menu.js';
import { DialogItem } from './dialog-item.js';
import { StoriesRail } from './stories-rail.js';
import { dialogStoryInfo } from './stories-utils.js';
import { ConnectionIndicator } from './connection-indicator.js';
import { ActionMenu } from './action-menu.js';
import { ensureEmojiStickers } from './emoji-store.js';
import type { AppState, Dialog, PeerInfo } from '../types.js';
import type { Dispatch } from '../state.js';

function ArchiveIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M4 7l1.8-2.5h12.4L20 7v12.2a.8.8 0 0 1-.8.8H4.8a.8.8 0 0 1-.8-.8V7z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" />
      <path d="M4 7h16M9.5 11.5h5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
    </svg>
  );
}

function ArchiveRow({ collapsed, unread, title, onClick }: { collapsed: boolean; unread: number; title: string; onClick: () => void }) {
  return (
    <ListItem
      className="ArchiveItem"
      collapsed={collapsed}
      onClick={onClick}
      before={
        <div class="ArchiveItem__avatar">
          <span class="ListItem__icon ArchiveItem__icon"><ArchiveIcon /></span>
          {collapsed && unread > 0 ? <Badge key={unread} count={unread} variant="circle" /> : null}
        </div>
      }
      after={!collapsed && unread > 0 ? <div class="ArchiveItem__after"><Badge key={unread} count={unread} variant="pill" /></div> : null}
    >
      <span class="Text Text_variant_label"><span class="ArchiveItem__title">{title}</span></span>
    </ListItem>
  );
}

function ArchiveHeader({ title, unread, collapsed, onBack }: { title: string; unread: number; collapsed: boolean; onBack: () => void }) {
  return (
    <div class={'tgui-archive-header' + (collapsed ? ' tgui-archive-header-collapsed' : '')}>
      <IconButton label={t(S.ARCHIVE_BACK)} className="tgui-archive-back" onClick={(e: MouseEvent) => { e.stopPropagation(); onBack(); }}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M15 5l-7 7 7 7" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
      </IconButton>
      {!collapsed ? <span class="Text Text_variant_title tgui-archive-title">{title}</span> : null}
      {!collapsed && unread > 0 ? <Badge key={unread} count={unread} variant="pill" /> : null}
    </div>
  );
}

interface DialogMenuState {
  peerKey: string;
  peer: PeerInfo;
  archived: boolean;
}

interface DialogDragState {
  pointerId?: number;
  peerKey: string;
  peer: PeerInfo;
  archived: boolean;
  startX: number;
  startY: number;
  dx: number;
  active: boolean;
  cancelled: boolean;
  rowEl: HTMLElement | null;
  contentEl: HTMLElement | null;
  threshold: number;
  maxDrag: number;
}

function SidebarView({ state, dispatch, storyVideoStreamUrl, sendStory }: { state: AppState; dispatch: Dispatch; storyVideoStreamUrl?: (media: any, key: string, candidateIndex?: number) => string | null; sendStory?: (file: File) => Promise<void> }) {
  const collapsed = state.sidebarCollapsed;
  const [menu, setMenu] = useState<DialogMenuState | null>(null);
  const menuAnchorRef = useRef<HTMLElement | null>(null);
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressStartRef = useRef<{ x: number; y: number } | null>(null);
  const longPressTriggeredRef = useRef<string | null>(null);
  const dragRef = useRef<DialogDragState | null>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const dragSuppressedRef = useRef<string | null>(null);
  const archiveScrollArmedRef = useRef(true);

  useEffect(() => {
    ensureEmojiStickers();
  }, []);

  useEffect(() => () => {
    if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
    dragCleanupRef.current?.();
    dragCleanupRef.current = null;
    const drag = dragRef.current;
    if (drag?.contentEl) {
      drag.contentEl.style.transform = '';
      drag.contentEl.style.transition = '';
    }
    drag?.rowEl?.classList.remove('tgui-dialog-row_dragging');
    dragRef.current = null;
  }, []);

  useEffect(() => {
    if (!state.archiveLoading) archiveScrollArmedRef.current = true;
  }, [state.archiveLoading, state.archiveHasMore]);

  const onBackdropClick = useCallback(() => dispatch({ type: 'SET_SIDEBAR_COLLAPSED', v: true }), [dispatch]);

  const clickCache = useRef(new Map<string, () => void>());
  const getDialogClick = (peer: AppState['dialogs'][number]['peer']) => {
    const key = `${peer.type}_${peer.id}`;
    let fn = clickCache.current.get(key);
    if (!fn) {
      fn = () => {
        dispatch({ type: 'SET_ACTIVE_SKILL', id: null });
        dispatch({ type: 'SET_SELECTED_PEER', peer });
        if (window.innerWidth <= 768) dispatch({ type: 'SET_SIDEBAR_COLLAPSED', v: true });
      };
      clickCache.current.set(key, fn);
    }
    return fn;
  };

  const cancelLongPress = useCallback(() => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    longPressStartRef.current = null;
  }, []);

  const openDialogMenu = useCallback((anchor: HTMLElement, d: Dialog, archived: boolean) => {
    menuAnchorRef.current = anchor;
    setMenu({ peerKey: `${d.peer.type}_${d.peer.id}`, peer: d.peer, archived });
  }, []);

  const resetDragVisual = (drag: DialogDragState, animateBack: boolean) => {
    const content = drag.contentEl;
    if (content) {
      if (animateBack) {
        content.style.transition = '';
        void content.offsetWidth;
        content.style.transform = '';
      } else {
        content.style.transition = 'none';
        content.style.transform = '';
        requestAnimationFrame(() => { if (content.isConnected) content.style.transition = ''; });
      }
    }
    drag.rowEl?.classList.remove('tgui-dialog-row_dragging');
  };

  const cleanupDrag = (fire: boolean) => {
    const cleanup = dragCleanupRef.current;
    dragCleanupRef.current = null;
    if (cleanup) cleanup();
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag) return;
    const shouldFire = fire && drag.active && !drag.cancelled && drag.dx <= -drag.threshold;
    resetDragVisual(drag, fire && !shouldFire);
    if (shouldFire) {
      dragSuppressedRef.current = drag.peerKey;
      dispatch({ type: 'ARCHIVE_DIALOG', peer: drag.peer, archived: !drag.archived });
    }
  };

  const startDragTracking = (e: any, d: Dialog, archived: boolean, rowEl: HTMLElement) => {
    cleanupDrag(false);
    const contentEl = rowEl.querySelector('.tgui-dialog-swipe-content') as HTMLElement | null;
    if (!contentEl) return;
    const width = Math.max(56, rowEl.getBoundingClientRect?.().width || 280);
    const threshold = Math.min(72, Math.max(20, width * 0.28));
    const maxDrag = Math.max(threshold + 10, Math.min(120, width * 0.55));
    const drag: DialogDragState = {
      pointerId: e.pointerId,
      peerKey: `${d.peer.type}_${d.peer.id}`,
      peer: d.peer,
      archived,
      startX: Number(e.clientX) || 0,
      startY: Number(e.clientY) || 0,
      dx: 0,
      active: false,
      cancelled: false,
      rowEl,
      contentEl,
      threshold,
      maxDrag,
    };
    dragRef.current = drag;
    const samePointer = (ev: PointerEvent): boolean => drag.pointerId == null || ev.pointerId == null || drag.pointerId === ev.pointerId;
    const onMove = (ev: PointerEvent) => {
      const cur = dragRef.current;
      if (!cur || cur !== drag || !samePointer(ev)) return;
      const dx = (Number(ev.clientX) || 0) - cur.startX;
      const dy = (Number(ev.clientY) || 0) - cur.startY;
      if (!cur.active) {
        if (cur.cancelled) return;
        if (Math.hypot(dx, dy) > 10) cancelLongPress();
        if (Math.abs(dy) > 10 && Math.abs(dy) >= Math.abs(dx)) {
          cur.cancelled = true;
          return;
        }
        if (dx <= -8 && Math.abs(dx) > Math.abs(dy) * 1.15) {
          cur.active = true;
          cur.cancelled = false;
          cancelLongPress();
          cur.rowEl?.classList.add('tgui-dialog-row_dragging');
          if (cur.contentEl) cur.contentEl.style.transition = 'none';
        } else {
          return;
        }
      }
      try { ev.preventDefault?.(); } catch {}
      const clamped = Math.max(-cur.maxDrag, Math.min(0, dx));
      cur.dx = clamped;
      if (cur.contentEl) cur.contentEl.style.transform = `translate3d(${clamped}px,0,0)`;
    };
    const onUp = (ev: PointerEvent) => {
      const cur = dragRef.current;
      if (!cur || cur !== drag || !samePointer(ev)) return;
      if (ev.type === 'pointercancel') cur.cancelled = true;
      cleanupDrag(ev.type !== 'pointercancel');
    };
    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    dragCleanupRef.current = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  };

  const onRowPointerDown = (e: any, d: Dialog, archived: boolean) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (e.button !== undefined && e.button !== 0 && e.pointerType !== 'mouse') return;
    dragSuppressedRef.current = null;
    const rowEl = e.currentTarget as HTMLElement;
    startDragTracking(e, d, archived, rowEl);
    if (e.pointerType === 'mouse') return;
    cancelLongPress();
    longPressTriggeredRef.current = null;
    const key = `${d.peer.type}_${d.peer.id}`;
    longPressStartRef.current = { x: Number(e.clientX) || 0, y: Number(e.clientY) || 0 };
    longPressTimerRef.current = setTimeout(() => {
      longPressTimerRef.current = null;
      longPressTriggeredRef.current = key;
      openDialogMenu(rowEl, d, archived);
    }, 500);
  };

  const onRowPointerMove = (e: any) => {
    const start = longPressStartRef.current;
    if (!start) return;
    const dx = (Number(e.clientX) || 0) - start.x;
    const dy = (Number(e.clientY) || 0) - start.y;
    if (Math.hypot(dx, dy) > 10) cancelLongPress();
  };

  const onClickCapture = (e: MouseEvent, key: string) => {
    const suppressed = longPressTriggeredRef.current === key || dragSuppressedRef.current === key;
    if (suppressed) {
      e.preventDefault();
      e.stopPropagation();
    }
    if (longPressTriggeredRef.current === key) longPressTriggeredRef.current = null;
    if (dragSuppressedRef.current === key) dragSuppressedRef.current = null;
  };

  const onArchiveScroll = useCallback((e: Event) => {
    const target = (e.currentTarget || e.target) as HTMLElement | null;
    if (!target) return;
    const remaining = target.scrollHeight - target.scrollTop - target.clientHeight;
    const nearBottom = remaining < 160;
    if (!nearBottom) {
      archiveScrollArmedRef.current = true;
      return;
    }
    if (state.archiveHasMore && !state.archiveLoading && archiveScrollArmedRef.current) {
      archiveScrollArmedRef.current = false;
      dispatch({ type: 'LOAD_MORE_ARCHIVE_DIALOGS' });
    }
  }, [dispatch, state.archiveHasMore, state.archiveLoading]);

  const archivedDialogs = state.archivedDialogs || [];
  const mainDialogs = state.dialogs || [];
  const archiveUnread = state.archiveFolder
    ? Math.max(0, Number(state.archiveFolder.unreadCount) || 0)
    : archivedDialogs.reduce((sum, d) => sum + Math.max(0, Number(d.unreadCount) || 0), 0);
  const archiveTitle = state.archiveFolder?.title || t(S.ARCHIVE_TITLE);
  const showArchiveRow = !!state.archiveFolder || archivedDialogs.length > 0;

  const renderDialogRow = (d: Dialog, archived: boolean) => {
    const key = `${d.peer.type}_${d.peer.id}`;
    const storyInfo = dialogStoryInfo(state.stories, d.peer);
    return (
      <div
        class="tgui-dialog-row"
        key={(archived ? 'archive_' : 'main_') + key}
        data-peer-key={key}
        onContextMenu={(e: MouseEvent) => {
          e.preventDefault();
          e.stopPropagation();
          openDialogMenu(e.currentTarget as HTMLElement, d, archived);
        }}
        onPointerDown={(e: any) => onRowPointerDown(e, d, archived)}
        onPointerUp={cancelLongPress}
        onPointerCancel={cancelLongPress}
        onPointerMove={onRowPointerMove}
        onDragStart={(e: any) => e.preventDefault()}
        onClick={{ handle: (e: MouseEvent) => onClickCapture(e, key), capture: true }}
      >
        <div class="tgui-dialog-swipe-action" aria-hidden="true">
          <span class="tgui-dialog-swipe-action-icon"><ArchiveIcon /></span>
          <span class="tgui-dialog-swipe-action-label">{archived ? t(S.UNARCHIVE_ACTION) : t(S.ARCHIVE_ACTION)}</span>
        </div>
        <div class="tgui-dialog-swipe-content">
          <DialogItem
            d={d}
            selected={state.selectedPeer?.id === d.peer.id && state.selectedPeer?.type === d.peer.type}
            collapsed={collapsed}
            typingText={state.selectedPeer?.id === d.peer.id && state.selectedPeer?.type === d.peer.type ? '' : (state.typingByPeer?.[key] || '')}
            selfUserId={state.selfUserId}
            avatarSource={state.avatarSources?.[key]}
            documentUrls={state.documentUrls as Record<string, string>}
            documentSources={state.documentSources}
            onClick={getDialogClick(d.peer)}
            onAvatarClick={storyInfo ? () => {
              dispatch({ type: 'SET_STORY_VIEWER', viewer: storyInfo.viewer });
              if (window.innerWidth <= 768) dispatch({ type: 'SET_SIDEBAR_COLLAPSED', v: true });
            } : undefined}
            storyRing={storyInfo?.ring}
          />
        </div>
      </div>
    );
  };

  const menuItems = menu ? [{
    id: menu.archived ? 'unarchive' : 'archive',
    label: menu.archived ? t(S.UNARCHIVE_ACTION) : t(S.ARCHIVE_ACTION),
    icon: <ArchiveIcon />,
    onSelect: () => {
      dispatch({ type: 'ARCHIVE_DIALOG', peer: menu.peer, archived: !menu.archived });
    },
  }] : [];

  return (
    <>
      <div class={`tgui-sidebar-backdrop${collapsed ? '' : ' tgui-sidebar-backdrop--visible'}`}
        onClick={onBackdropClick}
      />
      <div class={`tgui-sidebar ${collapsed ? 'tgui-sidebar-collapsed' : 'tgui-sidebar-expanded'}`}>
        <div class={`tgui-sidebar-header ${collapsed ? 'tgui-sidebar-header-collapsed' : 'tgui-sidebar-header-expanded'}`}>
          {!collapsed ? <ConnectionIndicator status={state.connectionStatus} /> : null}
          <div class="tgui-sidebar-header-actions">
            <ActionMenu />
          </div>
        </div>
        {state.archiveOpen ? (
          <Fragment>
            <ArchiveHeader
              title={archiveTitle}
              unread={archiveUnread}
              collapsed={collapsed}
              onBack={() => dispatch({ type: 'SET_ARCHIVE_OPEN', open: false })}
            />
            <CustomScrollbar className="tgui-sidebar-list" onScroll={onArchiveScroll}>
              {archivedDialogs.length === 0
                ? (state.archiveLoading || !state.archiveLoaded
                  ? <div class="tgui-sidebar-loader"><Spinner /></div>
                  : <div class="tgui-archive-empty"><Text variant="desc">{t(S.ARCHIVE_EMPTY)}</Text></div>)
                : (
                  <Fragment>
                    {archivedDialogs.map(d => renderDialogRow(d, true))}
                    {state.archiveLoading ? <div class="tgui-archive-footer"><Spinner size="small" /></div> : null}
                  </Fragment>
                )}
            </CustomScrollbar>
          </Fragment>
        ) : (
          <Fragment>
            <StoriesRail state={state} dispatch={dispatch} storyVideoStreamUrl={storyVideoStreamUrl} sendStory={sendStory} />
            <CustomScrollbar className="tgui-sidebar-list">
              {showArchiveRow ? (
                <ArchiveRow
                  collapsed={collapsed}
                  unread={archiveUnread}
                  title={archiveTitle}
                  onClick={() => dispatch({ type: 'SET_ARCHIVE_OPEN', open: true })}
                />
              ) : null}
              {mainDialogs.length === 0
                ? (showArchiveRow ? null : <div class="tgui-sidebar-loader"><Spinner /></div>)
                : mainDialogs.map(d => renderDialogRow(d, false))}
            </CustomScrollbar>
          </Fragment>
        )}
      </div>
      <FloatingMenu
        open={!!menu}
        anchorRef={menuAnchorRef}
        items={menuItems}
        onClose={() => setMenu(null)}
        placement="bottom"
        align="start"
        width={200}
        ariaLabel={menu?.archived ? t(S.UNARCHIVE_ACTION) : t(S.ARCHIVE_ACTION)}
      />
    </>
  );
}

export const Sidebar = memo(SidebarView as ComponentType, (a, b) =>
  a.dispatch === b.dispatch &&
  a.storyVideoStreamUrl === b.storyVideoStreamUrl &&
  a.sendStory === b.sendStory &&
  a.state.sidebarCollapsed === b.state.sidebarCollapsed &&
  a.state.connectionStatus === b.state.connectionStatus &&
  a.state.dialogs === b.state.dialogs &&
  a.state.archivedDialogs === b.state.archivedDialogs &&
  a.state.archiveFolder === b.state.archiveFolder &&
  a.state.archiveOpen === b.state.archiveOpen &&
  a.state.archiveLoaded === b.state.archiveLoaded &&
  a.state.archiveLoading === b.state.archiveLoading &&
  a.state.archiveHasMore === b.state.archiveHasMore &&
  a.state.stories === b.state.stories &&
  a.state.storyViewer === b.state.storyViewer &&
  a.state.storyMediaPending === b.state.storyMediaPending &&
  a.state.selectedPeer === b.state.selectedPeer &&
  a.state.typingByPeer === b.state.typingByPeer &&
  a.state.selfUserId === b.state.selfUserId &&
  a.state.avatarSources === b.state.avatarSources &&
  a.state.documentUrls === b.state.documentUrls &&
  a.state.documentSources === b.state.documentSources &&
  a.state.langCode === b.state.langCode &&
  a.state.activeSkill === b.state.activeSkill &&
  a.state.pluginSkills === b.state.pluginSkills,
);
