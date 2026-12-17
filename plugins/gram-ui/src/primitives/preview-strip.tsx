import { h } from '@ton-ai/atom/jsx-runtime';
import { useEffect, useRef } from '@ton-ai/atom/hooks';
import { CustomScrollbar } from './custom-scrollbar.js';

export interface PreviewStripHandle {
  getScroller: () => HTMLElement | null;
  scrollToChild: (child: HTMLElement | null, options?: { center?: boolean; animate?: boolean }) => void;
  reset: () => void;
  cancelDrag: () => void;
}

export interface PreviewStripProps {
  as?: 'div' | 'nav' | 'ul';
  className?: string;
  orientation?: 'horizontal' | 'vertical';
  ariaLabel?: string;
  tabIndex?: number;
  scrollbar?: boolean;
  scrollbarStyle?: any;
  wheel?: boolean;
  drag?: boolean;
  controllerRef?: { current: PreviewStripHandle | null };
  onInteract?: (scroller: HTMLElement) => void;
  onFocus?: (scroller: HTMLElement) => void;
  onCenter?: (scroller: HTMLElement) => void;
  onScroll?: (scroller: HTMLElement) => void;
  onKeyDown?: (e: any) => void;
  attrs?: Record<string, any>;
  children?: any;
}

export function PreviewStrip(props: PreviewStripProps) {
  const { as = 'div', className = '', ariaLabel, tabIndex, scrollbar = false, scrollbarStyle, controllerRef, children, wheel = true, drag = true } = props;
  const propsRef = useRef<PreviewStripProps>(props);
  propsRef.current = props;
  const tagRef = useRef<HTMLElement | null>(null);
  const dragRef = useRef<{ scroller: HTMLElement; vertical: boolean; startPos: number; startOffset: number; moved: boolean; pointerId: number | undefined } | null>(null);
  const animRef = useRef<{ scroller: HTMLElement; raf: number; vertical: boolean } | null>(null);
  const wheelTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const suppressClickRef = useRef(false);
  const suppressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handleRef = useRef<PreviewStripHandle | null>(null);
  const tagRefCallback = useRef<((el: HTMLElement | null) => void) | null>(null);

  const getScroller = () => {
    const el = tagRef.current;
    if (!el) return null;
    return propsRef.current.scrollbar ? (el.parentElement as HTMLElement | null) : el;
  };

  const isVertical = () => propsRef.current.orientation === 'vertical';
  const scrollExtent = (scroller: HTMLElement, vertical: boolean) => vertical ? scroller.scrollHeight : scroller.scrollWidth;
  const viewExtent = (scroller: HTMLElement, vertical: boolean) => vertical ? scroller.clientHeight : scroller.clientWidth;
  const scrollOffset = (scroller: HTMLElement, vertical: boolean) => vertical ? scroller.scrollTop : scroller.scrollLeft;
  const applyScrollOffset = (scroller: HTMLElement, vertical: boolean, value: number): void => {
    if (vertical) scroller.scrollTop = value;
    else scroller.scrollLeft = value;
  };

  const stopAnimation = () => {
    const anim = animRef.current;
    if (!anim) return;
    if (anim.raf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(anim.raf);
    animRef.current = null;
  };

  const clearWheelTimer = () => {
    if (!wheelTimerRef.current) return;
    clearTimeout(wheelTimerRef.current);
    wheelTimerRef.current = null;
  };

  const notifyScroll = () => {
    const scroller = getScroller();
    if (scroller) propsRef.current.onScroll?.(scroller);
  };

  const animateTo = (target: number) => {
    const scroller = getScroller();
    if (!scroller) return;
    stopAnimation();
    const vertical = isVertical();
    const from = scrollOffset(scroller, vertical);
    if (Math.abs(target - from) < 1) return;
    if (typeof requestAnimationFrame !== 'function') {
      applyScrollOffset(scroller, vertical, target);
      notifyScroll();
      return;
    }
    const duration = 400;
    const start = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const anim: { scroller: HTMLElement; raf: number; vertical: boolean } = { scroller, raf: 0, vertical };
    animRef.current = anim;
    const step = (now: number) => {
      if (animRef.current !== anim) return;
      const progress = Math.min(1, Math.max(0, (now - start) / duration));
      applyScrollOffset(scroller, vertical, from + (target - from) * progress);
      notifyScroll();
      if (progress < 1) {
        anim.raf = requestAnimationFrame(step);
      } else {
        applyScrollOffset(scroller, vertical, target);
        animRef.current = null;
      }
    };
    anim.raf = requestAnimationFrame(step);
  };

  const scrollToChild = (child: HTMLElement | null, options: { center?: boolean; animate?: boolean } = {}) => {
    const scroller = getScroller();
    if (!scroller || !child) return;
    const vertical = isVertical();
    const sr = scroller.getBoundingClientRect();
    const cr = child.getBoundingClientRect();
    if ((vertical ? sr.height : sr.width) <= 0 || (vertical ? cr.height : cr.width) <= 0) return;
    const max = Math.max(0, scrollExtent(scroller, vertical) - viewExtent(scroller, vertical));
    const current = scrollOffset(scroller, vertical);
    const target = options.center !== false
      ? current + ((vertical ? (cr.top + cr.height / 2) - (sr.top + sr.height / 2) : (cr.left + cr.width / 2) - (sr.left + sr.width / 2)))
      : current + ((vertical ? cr.top : cr.left) - (vertical ? sr.top : sr.left));
    const clamped = Math.max(0, Math.min(max, target));
    if (options.animate === false) {
      stopAnimation();
      applyScrollOffset(scroller, vertical, clamped);
      notifyScroll();
      return;
    }
    animateTo(clamped);
  };

  const reset = () => {
    stopAnimation();
    clearWheelTimer();
    const scroller = getScroller();
    if (scroller) applyScrollOffset(scroller, isVertical(), 0);
    notifyScroll();
  };

  const cancelDrag = () => {
    dragRef.current = null;
    tagRef.current?.classList.remove('dragging');
  };

  if (!handleRef.current) {
    handleRef.current = { getScroller, scrollToChild, reset, cancelDrag };
  }
  if (controllerRef) controllerRef.current = handleRef.current;

  const onPointerDown = (e: any) => {
    if (propsRef.current.drag === false) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (e.isPrimary === false) return;
    const scroller = getScroller();
    if (!scroller) return;
    suppressClickRef.current = false;
    stopAnimation();
    clearWheelTimer();
    propsRef.current.onInteract?.(scroller);
    const vertical = isVertical();
    dragRef.current = {
      scroller,
      vertical,
      startPos: (vertical ? e.clientY : e.clientX) || 0,
      startOffset: scrollOffset(scroller, vertical),
      moved: false,
      pointerId: e.pointerId,
    };
    tagRef.current?.classList.add('dragging');
  };

  const onWheelEvent = (e: any) => {
    if (propsRef.current.wheel === false) return;
    const scroller = getScroller();
    if (!scroller) return;
    const vertical = isVertical();
    if (scrollExtent(scroller, vertical) <= viewExtent(scroller, vertical)) return;
    const dx = Number(e.deltaX) || 0;
    const dy = Number(e.deltaY) || 0;
    const raw = Math.abs(dx) > Math.abs(dy) ? dx : dy;
    if (!raw) return;
    const unit = e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? viewExtent(scroller, vertical) : 1;
    e.preventDefault();
    stopAnimation();
    clearWheelTimer();
    propsRef.current.onInteract?.(scroller);
    const max = Math.max(0, scrollExtent(scroller, vertical) - viewExtent(scroller, vertical));
    applyScrollOffset(scroller, vertical, Math.max(0, Math.min(max, scrollOffset(scroller, vertical) + raw * unit)));
    notifyScroll();
    propsRef.current.onFocus?.(scroller);
    if (typeof propsRef.current.onCenter === 'function') {
      wheelTimerRef.current = setTimeout(() => {
        wheelTimerRef.current = null;
        const current = getScroller();
        if (current) propsRef.current.onCenter?.(current);
      }, 160);
    }
  };

  const onClickCapture = (e: any) => {
    if (!suppressClickRef.current) return;
    suppressClickRef.current = false;
    if (suppressTimerRef.current) {
      clearTimeout(suppressTimerRef.current);
      suppressTimerRef.current = null;
    }
    e.preventDefault();
    e.stopPropagation();
  };

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag || e.pointerId !== drag.pointerId) return;
      const delta = ((drag.vertical ? e.clientY : e.clientX) || 0) - drag.startPos;
      if (Math.abs(delta) > 4) drag.moved = true;
      const scroller = getScroller();
      if (!scroller) return;
      applyScrollOffset(scroller, drag.vertical, drag.startOffset - delta);
      notifyScroll();
      propsRef.current.onFocus?.(scroller);
    };
    const onUp = (e: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag || e.pointerId !== drag.pointerId) return;
      dragRef.current = null;
      tagRef.current?.classList.remove('dragging');
      if (drag.moved) {
        suppressClickRef.current = true;
        if (suppressTimerRef.current) clearTimeout(suppressTimerRef.current);
        suppressTimerRef.current = setTimeout(() => {
          suppressTimerRef.current = null;
          suppressClickRef.current = false;
        }, 80);
        const scroller = getScroller();
        if (scroller) propsRef.current.onCenter?.(scroller);
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      stopAnimation();
      clearWheelTimer();
      if (suppressTimerRef.current) {
        clearTimeout(suppressTimerRef.current);
        suppressTimerRef.current = null;
      }
      dragRef.current = null;
      tagRef.current?.classList.remove('dragging');
    };
  }, []);

  useEffect(() => {
    if (!controllerRef) return;
    return () => {
      if (controllerRef.current === handleRef.current) controllerRef.current = null;
    };
  }, [controllerRef]);

  if (!tagRefCallback.current) {
    tagRefCallback.current = (el: HTMLElement | null) => { tagRef.current = el; };
  }
  const Tag = as as any;
  const tagProps: Record<string, any> = {
    ref: tagRefCallback.current,
    class: className,
  };
  if (ariaLabel) tagProps['aria-label'] = ariaLabel;
  if (tabIndex !== undefined) tagProps.tabindex = tabIndex;
  if (props.attrs) Object.assign(tagProps, props.attrs);
  if (props.onKeyDown) tagProps.onKeyDown = props.onKeyDown;
  if (drag) {
    tagProps.onPointerDown = onPointerDown;
    tagProps.onDragStart = (e: any) => e.preventDefault();
    tagProps.onClick = { handle: onClickCapture, capture: true };
  }
  if (wheel) {
    tagProps.onWheel = { handle: onWheelEvent, passive: false };
  }
  tagProps.onScroll = (e: any) => {
    const scroller = e?.target as HTMLElement | undefined;
    if (scroller) propsRef.current.onScroll?.(scroller);
  };
  const content = <Tag {...tagProps}>{children}</Tag>;
  if (scrollbar) {
    return (
      <CustomScrollbar horizontal style={scrollbarStyle || { flex: '0 0 auto' }}>
        {content}
      </CustomScrollbar>
    );
  }
  return content;
}
