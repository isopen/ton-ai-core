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
import { Tabs } from '../primitives/tabs.js';
import { DialogItem } from './dialog-item.js';
import { StoriesRail } from './stories-rail.js';
import { dialogStoryInfo } from './stories-utils.js';
import { ConnectionIndicator } from './connection-indicator.js';
import { ActionMenu } from './action-menu.js';
import { ensureEmojiStickers } from './emoji-store.js';
import { dialogFilterLabel, filterDialogsForFolder, getPeerName } from '../utils.js';
import type { AppState, Dialog, DialogFilterInfo, PeerInfo } from '../types.js';
import type { Dispatch } from '../state.js';

function ArchiveIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M4 7l1.8-2.5h12.4L20 7v12.2a.8.8 0 0 1-.8.8H4.8a.8.8 0 0 1-.8-.8V7z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" />
      <path d="M4 7h16M9.5 11.5h5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
    </svg>
  );
}

function ArchivePullArrowIcon() {
  return (
    <svg width="10" height="10" viewBox="0 0 12 12" fill="none" aria-hidden="true">
      <path d="M6 2.4v4.4M3.5 5.2L6 7.7l2.5-2.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
    </svg>
  );
}

function ArchiveRow({ collapsed, unread, title, subtitle, onClick }: { collapsed: boolean; unread: number; title: string; subtitle: string; onClick: () => void }) {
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
      {subtitle ? <span class="Text Text_variant_desc ArchiveItem__subtitle">{subtitle}</span> : null}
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

interface ArchivePullState {
  kind: 'pointer' | 'touch';
  pointerId?: number;
  touchId?: number;
  startX: number;
  startY: number;
  active: boolean;
  cancelled: boolean;
  pull: number;
}

const ARCHIVE_PULL_ARM = 56;
const ARCHIVE_PULL_MAX = 76;
const ARCHIVE_PULL_ROW = 72;
const ARCHIVE_MORPH_MS = 170;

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
  const listWrapRef = useRef<HTMLDivElement | null>(null);
  const archiveRevealRef = useRef<HTMLDivElement | null>(null);
  const listScrollerRef = useRef<HTMLDivElement | null>(null);
  const pullGestureRef = useRef<ArchivePullState | null>(null);
  const pullCleanupRef = useRef<(() => void) | null>(null);
  const pullResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pullSuppressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pullSuppressedRef = useRef(false);
  const pullContextRef = useRef<{ enabled: boolean; dispatch: Dispatch }>({ enabled: false, dispatch });
  const archiveRevealedRef = useRef(false);
  const archiveMorphTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const cancelLongPress = useCallback(() => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    longPressStartRef.current = null;
  }, []);

  const setListWrapRef = useCallback((el: HTMLDivElement | null) => {
    listWrapRef.current = el;
  }, []);

  const setArchiveRevealRef = useCallback((el: HTMLDivElement | null) => {
    archiveRevealRef.current = el;
  }, []);

  const clearPullResetTimer = () => {
    if (pullResetTimerRef.current) {
      clearTimeout(pullResetTimerRef.current);
      pullResetTimerRef.current = null;
    }
  };

  const clearPullSuppressTimer = () => {
    if (pullSuppressTimerRef.current) {
      clearTimeout(pullSuppressTimerRef.current);
      pullSuppressTimerRef.current = null;
    }
  };

  const clearArchiveMorphTimer = () => {
    if (archiveMorphTimerRef.current) {
      clearTimeout(archiveMorphTimerRef.current);
      archiveMorphTimerRef.current = null;
    }
  };

  const setArchiveRevealVisible = (visible: boolean) => {
    const reveal = archiveRevealRef.current;
    if (!reveal) return;
    reveal.classList.toggle('tgui-dialog-list-reveal_visible', visible);
    reveal.setAttribute('aria-hidden', visible ? 'false' : 'true');
  };

  const resetArchiveReveal = () => {
    clearArchiveMorphTimer();
    archiveRevealedRef.current = false;
    const reveal = archiveRevealRef.current;
    if (!reveal) return;
    reveal.classList.remove(
      'tgui-dialog-list-reveal_armed',
      'tgui-dialog-list-reveal_morph',
      'tgui-dialog-list-reveal_row',
    );
    reveal.style.transition = 'none';
    reveal.style.height = '0px';
    setArchiveRevealVisible(false);
  };

  const cleanupPullListeners = () => {
    const cleanup = pullCleanupRef.current;
    pullCleanupRef.current = null;
    if (cleanup) cleanup();
  };

  const resetArchivePull = () => {
    cleanupPullListeners();
    pullGestureRef.current = null;
    clearPullResetTimer();
    clearPullSuppressTimer();
    pullSuppressedRef.current = false;
    listWrapRef.current?.classList.remove('tgui-dialog-list-wrap_pulling');
    resetArchiveReveal();
  };

  const collapseArchiveRow = () => {
    if (!archiveRevealedRef.current) return;
    archiveRevealedRef.current = false;
    clearArchiveMorphTimer();
    const reveal = archiveRevealRef.current;
    if (!reveal) return;
    clearPullResetTimer();
    reveal.classList.remove(
      'tgui-dialog-list-reveal_armed',
      'tgui-dialog-list-reveal_morph',
      'tgui-dialog-list-reveal_row',
    );
    reveal.style.transition = '';
    reveal.style.height = '0px';
    pullResetTimerRef.current = setTimeout(() => {
      pullResetTimerRef.current = null;
      const el = archiveRevealRef.current;
      if (!el) return;
      el.classList.remove('tgui-dialog-list-reveal_visible');
      el.setAttribute('aria-hidden', 'true');
      el.style.transition = '';
    }, 210);
  };

  const snapBackArchiveReveal = () => {
    const reveal = archiveRevealRef.current;
    if (!reveal) return;
    clearPullResetTimer();
    reveal.classList.remove('tgui-dialog-list-reveal_armed', 'tgui-dialog-list-reveal_morph', 'tgui-dialog-list-reveal_row');
    reveal.style.transition = '';
    void reveal.offsetHeight;
    reveal.style.height = '0px';
    pullResetTimerRef.current = setTimeout(() => {
      pullResetTimerRef.current = null;
      const el = archiveRevealRef.current;
      if (!el) return;
      el.classList.remove('tgui-dialog-list-reveal_visible');
      el.setAttribute('aria-hidden', 'true');
      el.style.transition = '';
    }, 210);
  };

  const revealArchiveRow = () => {
    const reveal = archiveRevealRef.current;
    if (!reveal) return;
    clearPullResetTimer();
    clearArchiveMorphTimer();
    archiveRevealedRef.current = true;
    reveal.classList.remove('tgui-dialog-list-reveal_armed');
    reveal.classList.add('tgui-dialog-list-reveal_morph');
    reveal.classList.add('tgui-dialog-list-reveal_visible');
    reveal.setAttribute('aria-hidden', 'false');
    const currentHeight = reveal.getBoundingClientRect?.().height || parseFloat(reveal.style.height) || 0;
    reveal.style.transition = currentHeight < ARCHIVE_PULL_ROW ? 'none' : '';
    reveal.style.height = `${ARCHIVE_PULL_ROW}px`;
    if (currentHeight < ARCHIVE_PULL_ROW) {
      void reveal.offsetHeight;
      reveal.style.transition = '';
    }
    archiveMorphTimerRef.current = setTimeout(() => {
      archiveMorphTimerRef.current = null;
      const el = archiveRevealRef.current;
      if (!el) return;
      el.classList.remove('tgui-dialog-list-reveal_morph');
      el.classList.add('tgui-dialog-list-reveal_row');
    }, ARCHIVE_MORPH_MS);
  };

  const beginArchivePull = (kind: 'pointer' | 'touch', startX: number, startY: number, pointerId?: number, touchId?: number): boolean => {
    if (pullGestureRef.current) return false;
    if (archiveRevealedRef.current) return false;
    const scroller = listScrollerRef.current;
    if (!pullContextRef.current.enabled || !scroller || scroller.scrollTop > 0.5) return false;
    clearPullSuppressTimer();
    pullSuppressedRef.current = false;
    pullGestureRef.current = { kind, pointerId, touchId, startX, startY, active: false, cancelled: false, pull: 0 };
    return true;
  };

  const moveArchivePull = (clientX: number, clientY: number, ev: { preventDefault?: () => void }): boolean => {
    const g = pullGestureRef.current;
    if (!g || g.cancelled) return false;
    const dx = clientX - g.startX;
    const dy = clientY - g.startY;
    if (!g.active) {
      if (Math.abs(dx) > 6 && Math.abs(dx) >= Math.abs(dy)) {
        g.cancelled = true;
        return false;
      }
      if (dy < -4 && Math.abs(dy) >= Math.abs(dx)) {
        g.cancelled = true;
        return false;
      }
      if (dy <= 5 || dy <= Math.abs(dx) * 1.1) return false;
      const scroller = listScrollerRef.current;
      if (!pullContextRef.current.enabled || !scroller || scroller.scrollTop > 0.5) {
        g.cancelled = true;
        return false;
      }
      g.active = true;
      clearPullResetTimer();
      clearArchiveMorphTimer();
      cancelLongPress();
      listWrapRef.current?.classList.add('tgui-dialog-list-wrap_pulling');
      setArchiveRevealVisible(true);
    }
    const pull = dy <= 0 ? 0 : dy <= ARCHIVE_PULL_ARM ? dy : ARCHIVE_PULL_ARM + (dy - ARCHIVE_PULL_ARM) * 0.35;
    g.pull = Math.min(ARCHIVE_PULL_MAX, Math.max(0, pull));
    const reveal = archiveRevealRef.current;
    if (reveal) {
      reveal.style.transition = 'none';
      reveal.style.height = `${g.pull}px`;
      const armed = g.pull >= ARCHIVE_PULL_ARM;
      reveal.classList.toggle('tgui-dialog-list-reveal_armed', armed);
      reveal.classList.remove('tgui-dialog-list-reveal_morph', 'tgui-dialog-list-reveal_row');
    }
    try { ev.preventDefault?.(); } catch {}
    return true;
  };

  const finishArchivePull = (cancel: boolean, fire: boolean) => {
    const g = pullGestureRef.current;
    if (!g) return false;
    pullGestureRef.current = null;
    cleanupPullListeners();
    listWrapRef.current?.classList.remove('tgui-dialog-list-wrap_pulling');
    if (cancel) g.cancelled = true;
    const wasActive = g.active && !g.cancelled;
    const shouldReveal = fire && wasActive && g.pull >= ARCHIVE_PULL_ARM;
    if (wasActive) {
      pullSuppressedRef.current = true;
      clearPullSuppressTimer();
      pullSuppressTimerRef.current = setTimeout(() => {
        pullSuppressTimerRef.current = null;
        pullSuppressedRef.current = false;
      }, 350);
    }
    if (shouldReveal) {
      revealArchiveRow();
    } else if (g.active) {
      snapBackArchiveReveal();
    }
    return shouldReveal;
  };

  const onMainListScroll = (e: Event) => {
    const target = (e.currentTarget || e.target) as HTMLElement | null;
    if (!target || target.scrollTop <= 1) return;
    collapseArchiveRow();
  };

  const onListClickCapture = (e: MouseEvent) => {
    if (!pullSuppressedRef.current) return;
    const target = e.target as HTMLElement | null;
    if (archiveRevealedRef.current && target?.closest?.('.ArchiveItem')) return;
    pullSuppressedRef.current = false;
    clearPullSuppressTimer();
    e.preventDefault();
    e.stopPropagation();
  };

  const onListPointerDown = (e: any) => {
    if (e.pointerType === 'touch') return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (e.button !== undefined && e.button !== 0 && e.pointerType !== 'mouse') return;
    const target = e.target as HTMLElement | null;
    if (target?.closest?.('.CustomScrollbar-thumb')) return;
    if (pullGestureRef.current) finishArchivePull(true, false);
    const pointerId = e.pointerId;
    if (!beginArchivePull('pointer', Number(e.clientX) || 0, Number(e.clientY) || 0, pointerId)) return;
    const samePointer = (ev: PointerEvent) => pointerId == null || ev.pointerId == null || pointerId === ev.pointerId;
    const onMove = (ev: PointerEvent) => {
      const g = pullGestureRef.current;
      if (!g || g.kind !== 'pointer' || !samePointer(ev)) return;
      moveArchivePull(Number(ev.clientX) || 0, Number(ev.clientY) || 0, ev);
    };
    const onUp = (ev: PointerEvent) => {
      const g = pullGestureRef.current;
      if (!g || g.kind !== 'pointer' || !samePointer(ev)) return;
      finishArchivePull(ev.type === 'pointercancel', ev.type !== 'pointercancel');
    };
    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    pullCleanupRef.current = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  };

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
    resetArchivePull();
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
  const dialogFilters = state.dialogFilters || [];
  const selectedFolderId = Number(state.selectedFolderId) || 0;
  const selectedFilter = selectedFolderId > 0 ? dialogFilters.find(f => f.id === selectedFolderId) : null;
  const archiveUnread = state.archiveFolder
    ? Math.max(0, Number(state.archiveFolder.unreadCount) || 0)
    : archivedDialogs.reduce((sum, d) => sum + Math.max(0, Number(d.unreadCount) || 0), 0);
  const archiveTitle = state.archiveFolder?.title || t(S.ARCHIVE_TITLE);
  const archiveSubtitle = archivedDialogs.map(d => getPeerName(d.peer, state.selfUserId)).filter(Boolean).join(', ');
  const showArchiveRow = !!state.archiveFolder || archivedDialogs.length > 0;
  const canPullArchive = !state.archiveOpen && selectedFolderId === 0 && showArchiveRow;
  pullContextRef.current = { enabled: canPullArchive, dispatch };
  const folderDialogs = (filter: DialogFilterInfo): Dialog[] => {
    const source = filter.excludeArchived ? mainDialogs : [...mainDialogs, ...archivedDialogs];
    return filterDialogsForFolder(source, filter);
  };
  const unreadTotal = (dialogs: Dialog[]): number =>
    dialogs.reduce((sum, d) => sum + Math.max(0, Number(d.unreadCount) || 0), 0);
  const visibleDialogs = selectedFilter ? folderDialogs(selectedFilter) : mainDialogs;
  const folderTabItems = dialogFilters.length > 0 ? [
    { id: '0', label: t(S.FOLDER_ALL), badge: unreadTotal(mainDialogs) || undefined, fixed: true, attrs: { 'data-folder-id': '0' } },
    ...dialogFilters.map((filter) => ({
      id: String(filter.id),
      label: dialogFilterLabel(filter),
      badge: unreadTotal(folderDialogs(filter)) || undefined,
      attrs: { 'data-folder-id': String(filter.id) },
    })),
  ] : [];

  useEffect(() => {
    const el = listWrapRef.current;
    if (!el) return;
    const findTouch = (list: TouchList | any[], id?: number) => {
      if (id == null) return null;
      for (let i = 0; i < list.length; i += 1) {
        if (list[i].identifier === id) return list[i];
      }
      return null;
    };
    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) {
        if (pullGestureRef.current?.kind === 'touch') finishArchivePull(true, false);
        return;
      }
      const target = e.target as HTMLElement | null;
      if (target?.closest?.('.CustomScrollbar-thumb')) return;
      const touch = e.touches[0];
      beginArchivePull('touch', Number(touch.clientX) || 0, Number(touch.clientY) || 0, undefined, touch.identifier);
    };
    const onTouchMove = (e: TouchEvent) => {
      const g = pullGestureRef.current;
      if (!g || g.kind !== 'touch') return;
      const touch = findTouch(e.touches, g.touchId) || findTouch(e.changedTouches, g.touchId);
      if (!touch) return;
      const x = Number(touch.clientX) || 0;
      const y = Number(touch.clientY) || 0;
      const dx = x - g.startX;
      const dy = y - g.startY;
      if (!g.active && !g.cancelled && dy > 0 && dy > Math.abs(dx) * 1.05) {
        const scroller = listScrollerRef.current;
        if (pullContextRef.current.enabled && scroller && scroller.scrollTop <= 0.5 && e.cancelable) e.preventDefault();
      }
      const handled = moveArchivePull(x, y, e);
      if (handled && e.cancelable) e.preventDefault();
    };
    const onTouchEnd = (e: TouchEvent) => {
      const g = pullGestureRef.current;
      if (!g || g.kind !== 'touch') return;
      const touch = findTouch(e.changedTouches, g.touchId);
      if (!touch && e.touches.length > 0) return;
      if (g.active && e.cancelable) e.preventDefault();
      finishArchivePull(e.type === 'touchcancel', e.type !== 'touchcancel');
    };
    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', onTouchEnd, { passive: false });
    el.addEventListener('touchcancel', onTouchEnd, { passive: false });
    return () => {
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
      el.removeEventListener('touchcancel', onTouchEnd);
      resetArchivePull();
    };
  }, [state.archiveOpen, selectedFolderId, showArchiveRow]);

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
            {!collapsed && folderTabItems.length > 0 ? (
              <Tabs
                label={t(S.FOLDER_TABS_LABEL)}
                variant="default"
                className="tgui-folder-tabs"
                tabClassName="tgui-folder-tab"
                active={String(selectedFolderId)}
                onSelect={(id) => dispatch({ type: 'SET_SELECTED_FOLDER', folderId: Number(id) || 0 })}
                reorderable
                onReorder={(order) => dispatch({ type: 'REORDER_FOLDERS', order: order.map(Number).filter((id) => id > 0) })}
                items={folderTabItems}
              />
            ) : null}
            <div
              class="tgui-dialog-list-wrap"
              ref={setListWrapRef}
              onPointerDown={onListPointerDown}
              onClick={{ handle: onListClickCapture, capture: true }}
            >
              {showArchiveRow && selectedFolderId === 0 ? (
                <div
                  class="tgui-dialog-list-reveal"
                  ref={setArchiveRevealRef}
                  aria-hidden="true"
                  style="height:0px"
                >
                  <div class="tgui-archive-pull" aria-hidden="true">
                    <span class="tgui-archive-pull__fill" />
                    <span class="tgui-archive-pull__track" />
                    <span class="tgui-archive-pull__knob"><ArchivePullArrowIcon /></span>
                    <span class="tgui-archive-pull__hint tgui-archive-pull__hint_pull">{t(S.ARCHIVE_PULL_HINT)}</span>
                    <span class="tgui-archive-pull__hint tgui-archive-pull__hint_release">{t(S.ARCHIVE_PULL_RELEASE)}</span>
                  </div>
                  <ArchiveRow
                    collapsed={collapsed}
                    unread={archiveUnread}
                    title={archiveTitle}
                    subtitle={archiveSubtitle}
                    onClick={() => {
                      if (!archiveRevealedRef.current) return;
                      dispatch({ type: 'SET_ARCHIVE_OPEN', open: true });
                    }}
                  />
                </div>
              ) : null}
              <CustomScrollbar className="tgui-sidebar-list" contentRef={listScrollerRef} onScroll={onMainListScroll}>
                {visibleDialogs.length === 0
                  ? (selectedFolderId > 0
                    ? <div class="tgui-folder-empty"><Text variant="desc">{t(S.FOLDER_EMPTY)}</Text></div>
                    : (showArchiveRow ? null : <div class="tgui-sidebar-loader"><Spinner /></div>))
                  : visibleDialogs.map(d => renderDialogRow(d, Number(d.folderId) === 1))}
              </CustomScrollbar>
            </div>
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
  a.state.dialogFilters === b.state.dialogFilters &&
  a.state.selectedFolderId === b.state.selectedFolderId &&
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
