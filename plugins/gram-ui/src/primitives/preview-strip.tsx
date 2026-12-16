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
  const dragRef = useRef<{ scroller: HTMLElement; startX: number; startLeft: number; moved: boolean; pointerId: number | undefined } | null>(null);
  const animRef = useRef<{ scroller: HTMLElement; raf: number } | null>(null);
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
    const from = scroller.scrollLeft;
    if (Math.abs(target - from) < 1) return;
    if (typeof requestAnimationFrame !== 'function') {
      scroller.scrollLeft = target;
      notifyScroll();
      return;
    }
    const duration = 400;
    const start = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const anim: { scroller: HTMLElement; raf: number } = { scroller, raf: 0 };
    animRef.current = anim;
    const step = (now: number) => {
      if (animRef.current !== anim) return;
      const progress = Math.min(1, Math.max(0, (now - start) / duration));
      scroller.scrollLeft = from + (target - from) * progress;
      notifyScroll();
      if (progress < 1) {
        anim.raf = requestAnimationFrame(step);
      } else {
        scroller.scrollLeft = target;
        animRef.current = null;
      }
    };
    anim.raf = requestAnimationFrame(step);
  };

  const scrollToChild = (child: HTMLElement | null, options: { center?: boolean; animate?: boolean } = {}) => {
    const scroller = getScroller();
    if (!scroller || !child) return;
    const sr = scroller.getBoundingClientRect();
    const cr = child.getBoundingClientRect();
    if (sr.width <= 0 || cr.width <= 0) return;
    const max = Math.max(0, scroller.scrollWidth - scroller.clientWidth);
    const target = options.center !== false
      ? scroller.scrollLeft + ((cr.left + cr.width / 2) - (sr.left + sr.width / 2))
      : scroller.scrollLeft + (cr.left - sr.left);
    const clamped = Math.max(0, Math.min(max, target));
    if (options.animate === false) {
      stopAnimation();
      scroller.scrollLeft = clamped;
      notifyScroll();
      return;
    }
    animateTo(clamped);
  };

  const reset = () => {
    stopAnimation();
    clearWheelTimer();
    const scroller = getScroller();
    if (scroller) scroller.scrollLeft = 0;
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
    dragRef.current = {
      scroller,
      startX: e.clientX || 0,
      startLeft: scroller.scrollLeft,
      moved: false,
      pointerId: e.pointerId,
    };
    tagRef.current?.classList.add('dragging');
  };

  const onWheelEvent = (e: any) => {
    if (propsRef.current.wheel === false) return;
    const scroller = getScroller();
    if (!scroller) return;
    if (scroller.scrollWidth <= scroller.clientWidth) return;
    const dx = Number(e.deltaX) || 0;
    const dy = Number(e.deltaY) || 0;
    const raw = Math.abs(dx) > Math.abs(dy) ? dx : dy;
    if (!raw) return;
    const unit = e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? scroller.clientWidth : 1;
    e.preventDefault();
    stopAnimation();
    clearWheelTimer();
    propsRef.current.onInteract?.(scroller);
    const max = Math.max(0, scroller.scrollWidth - scroller.clientWidth);
    scroller.scrollLeft = Math.max(0, Math.min(max, scroller.scrollLeft + raw * unit));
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
      const dx = (e.clientX || 0) - drag.startX;
      if (Math.abs(dx) > 4) drag.moved = true;
      const scroller = getScroller();
      if (!scroller) return;
      scroller.scrollLeft = drag.startLeft - dx;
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
