import { h } from '@ton-ai/atom/jsx-runtime';
import { useEffect, useRef, useState } from '@ton-ai/atom/hooks';
import { PreviewStrip, type PreviewStripHandle } from './preview-strip.js';

export type TabsVariant = 'default' | 'underline' | 'segmented' | 'subtab';

export interface TabsItem {
  id: string;
  label?: string;
  icon?: any;
  ariaLabel?: string;
  badge?: string | number;
  disabled?: boolean;
  fixed?: boolean;
  attrs?: Record<string, any>;
}

export interface TabsProps {
  label: string;
  items: TabsItem[];
  active: string;
  onSelect: (id: string) => void;
  className?: string;
  variant?: TabsVariant;
  tabClassName?: string;
  activeClassName?: string;
  indicator?: boolean;
  scrollable?: boolean;
  reorderable?: boolean;
  onReorder?: (order: string[]) => void;
}

export function Tabs({
  label,
  items,
  active,
  onSelect,
  className,
  variant = 'default',
  tabClassName,
  activeClassName = 'is-active',
  indicator,
  scrollable = true,
  reorderable = false,
  onReorder,
}: TabsProps) {
  const stripRef = useRef<PreviewStripHandle | null>(null);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [indicatorPos, setIndicatorPos] = useState({ left: 0, width: 0 });
  const [reorderState, setReorderState] = useState<{ fromIndex: number; targetIndex: number } | null>(null);
  const reorderTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reorderCleanupRef = useRef<(() => void) | null>(null);
  const suppressClickRef = useRef(false);
  const suppressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showIndicator = indicator ?? variant === 'underline';
  const itemsKey = items.map((item) => item.id + ':' + String(item.label ?? '') + ':' + String(item.badge ?? '')).join('|');

  const measureIndicator = () => {
    const scroller = stripRef.current?.getScroller();
    const index = items.findIndex((item) => item.id === active);
    const el = index >= 0 ? tabRefs.current[index] : null;
    if (!scroller || !el) return;
    let next = { left: 0, width: 0 };
    try {
      if (typeof document.createRange === 'function') {
        const range = document.createRange();
        range.selectNodeContents(el);
        const rect = range.getBoundingClientRect();
        const navRect = scroller.getBoundingClientRect();
        if (rect.width > 0) next = { left: rect.left - navRect.left + scroller.scrollLeft, width: rect.width };
      }
    } catch {}
    if (!next.width) next = { left: el.offsetLeft, width: el.offsetWidth };
    setIndicatorPos((prev) => (prev.left === next.left && prev.width === next.width ? prev : next));
  };

  useEffect(() => {
    if (!showIndicator) return;
    measureIndicator();
    window.addEventListener('resize', measureIndicator);
    return () => window.removeEventListener('resize', measureIndicator);
  }, [active, showIndicator, itemsKey]);

  useEffect(() => () => {
    if (reorderTimerRef.current) {
      clearTimeout(reorderTimerRef.current);
      reorderTimerRef.current = null;
    }
    reorderCleanupRef.current?.();
    reorderCleanupRef.current = null;
    if (suppressTimerRef.current) {
      clearTimeout(suppressTimerRef.current);
      suppressTimerRef.current = null;
    }
  }, []);

  const onKeyDown = (e: any) => {
    const key = e?.key;
    if (key !== 'ArrowRight' && key !== 'ArrowLeft' && key !== 'ArrowDown' && key !== 'ArrowUp' && key !== 'Home' && key !== 'End') return;
    const enabled = items.map((item, index) => ({ item, index })).filter(({ item }) => !item.disabled);
    if (enabled.length === 0) return;
    e.preventDefault();
    let pos = enabled.findIndex(({ item }) => item.id === active);
    if (pos < 0) pos = 0;
    if (key === 'Home') pos = 0;
    else if (key === 'End') pos = enabled.length - 1;
    else if (key === 'ArrowRight' || key === 'ArrowDown') pos = (pos + 1) % enabled.length;
    else pos = (pos - 1 + enabled.length) % enabled.length;
    const target = enabled[pos];
    onSelect(target.item.id);
    tabRefs.current[target.index]?.focus();
  };

  const onTabPointerDown = (e: any, index: number, item: TabsItem) => {
    if (!reorderable || item.fixed || item.disabled) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (e.isPrimary === false) return;
    reorderCleanupRef.current?.();
    const pointerId = e.pointerId;
    const startX = e.clientX || 0;
    const startY = e.clientY || 0;
    let activeReorder = false;
    const movable = items.filter((it) => !it.fixed && !it.disabled);
    const computeOrder = (clientX: number): string[] => {
      const fromItem = items[index];
      if (!fromItem) return items.map((it) => it.id);
      const otherIds = movable.filter((it) => it.id !== fromItem.id).map((it) => it.id);
      let insertAt = otherIds.length;
      for (let k = 0; k < otherIds.length; k += 1) {
        const itemIndex = items.findIndex((it) => it.id === otherIds[k]);
        const el = tabRefs.current[itemIndex];
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        if (clientX < rect.left + rect.width / 2) {
          insertAt = k;
          break;
        }
      }
      const nextMovable = [...otherIds];
      nextMovable.splice(insertAt, 0, fromItem.id);
      let movableIndex = 0;
      return items.map((it) => {
        if (it.fixed || it.disabled) return it.id;
        return nextMovable[movableIndex++];
      });
    };
    const autoScroll = (clientX: number) => {
      const scroller = stripRef.current?.getScroller();
      if (!scroller) return;
      const rect = scroller.getBoundingClientRect();
      if (rect.width <= 0) return;
      const edge = 28;
      const delta = clientX < rect.left + edge ? -12 : clientX > rect.right - edge ? 12 : 0;
      if (!delta) return;
      const max = Math.max(0, scroller.scrollWidth - scroller.clientWidth);
      scroller.scrollLeft = Math.max(0, Math.min(max, scroller.scrollLeft + delta));
    };
    const cleanup = (resetState = true) => {
      if (reorderTimerRef.current) {
        clearTimeout(reorderTimerRef.current);
        reorderTimerRef.current = null;
      }
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      if (reorderCleanupRef.current === cleanupRef) reorderCleanupRef.current = null;
      if (resetState) setReorderState(null);
    };
    const cleanupRef = () => cleanup(false);
    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      if (!activeReorder) {
        if (Math.hypot((ev.clientX || 0) - startX, (ev.clientY || 0) - startY) > 8) cleanup();
        return;
      }
      ev.preventDefault();
      const clientX = ev.clientX || 0;
      const next = computeOrder(clientX);
      const nextTarget = next.indexOf(item.id);
      if (nextTarget >= 0) {
        setReorderState((prev) => (prev && prev.fromIndex === index && prev.targetIndex === nextTarget ? prev : { fromIndex: index, targetIndex: nextTarget }));
      }
      autoScroll(clientX);
    };
    const onUp = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      if (activeReorder) {
        ev.preventDefault();
        const next = computeOrder(ev.clientX || 0);
        const currentOrder = items.map((it) => it.id);
        if (next.join('|') !== currentOrder.join('|')) onReorder?.(next);
        suppressClickRef.current = true;
        if (suppressTimerRef.current) clearTimeout(suppressTimerRef.current);
        suppressTimerRef.current = setTimeout(() => {
          suppressClickRef.current = false;
          suppressTimerRef.current = null;
        }, 120);
      }
      cleanup();
    };
    const onCancel = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      cleanup();
    };
    reorderCleanupRef.current = cleanupRef;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    reorderTimerRef.current = setTimeout(() => {
      reorderTimerRef.current = null;
      activeReorder = true;
      stripRef.current?.cancelDrag();
      setReorderState({ fromIndex: index, targetIndex: index });
    }, 320);
  };

  const navClass = 'TguiTabs TguiTabs_variant_' + variant
    + (className ? ' ' + className : '')
    + (reorderState ? ' TguiTabs_reordering' : '');

  return (
    <PreviewStrip
      as="nav"
      className={navClass}
      ariaLabel={label}
      controllerRef={stripRef}
      drag={scrollable}
      wheel={scrollable}
      onKeyDown={onKeyDown}
      onScroll={showIndicator ? measureIndicator : undefined}
      attrs={{ role: 'tablist', 'data-variant': variant }}
    >
      {items.map((item, index) => {
        const isActive = item.id === active;
        const tabClass = 'TguiTabs__tab'
          + (tabClassName ? ' ' + tabClassName : '')
          + (isActive && activeClassName ? ' ' + activeClassName : '')
          + (reorderState && reorderState.fromIndex === index ? ' is-dragging' : '')
          + (reorderState && reorderState.targetIndex === index && reorderState.fromIndex !== index ? ' is-drop-target' : '');
        return (
          <button
            key={item.id}
            {...(item.attrs || {})}
            type="button"
            role="tab"
            aria-selected={isActive ? 'true' : 'false'}
            aria-label={item.ariaLabel}
            disabled={item.disabled ? true : undefined}
            tabindex={isActive ? 0 : -1}
            class={tabClass}
            ref={(el: HTMLButtonElement | null) => { tabRefs.current[index] = el; }}
            onPointerDown={(e: any) => onTabPointerDown(e, index, item)}
            onContextMenu={(e: any) => { if (reorderable) e.preventDefault(); }}
            onClick={() => {
              if (suppressClickRef.current) {
                suppressClickRef.current = false;
                return;
              }
              if (!item.disabled) onSelect(item.id);
            }}
          >
            {item.icon ? <span class="TguiTabs__icon">{item.icon}</span> : null}
            {item.label != null ? <span class="TguiTabs__label">{item.label}</span> : null}
            {item.badge != null ? <span class="TguiTabs__badge">{item.badge}</span> : null}
          </button>
        );
      })}
      {showIndicator ? (
        <span class="tab-underline TguiTabs__indicator" style={'left:' + indicatorPos.left + 'px;width:' + indicatorPos.width + 'px'} />
      ) : null}
    </PreviewStrip>
  );
}
