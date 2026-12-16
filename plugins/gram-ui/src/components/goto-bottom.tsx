import { h } from '@ton-ai/atom/jsx-runtime';
import { useEffect, useRef, useState } from '@ton-ai/atom/hooks';
import { S, t, tpl } from '@ton-ai/gram-lang';
import { Badge } from '../primitives/badge.js';

function isAtBottomEl(el: HTMLElement): boolean {
  return el.scrollTop + el.clientHeight >= el.scrollHeight - 8;
}

export function listElement(): HTMLElement | null {
  return document.getElementById('tg-msg-list-content');
}

export function holdBottom(el: HTMLElement, durationMs = 800): void {
  const startedAt = Date.now();
  let lastTop = el.scrollTop;
  const pin = () => {
    if (!el.isConnected || Date.now() - startedAt > durationMs) return;
    const maxTop = Math.max(0, el.scrollHeight - el.clientHeight);
    if (el.scrollTop < lastTop) return;
    lastTop = el.scrollTop;
    if (el.scrollTop < maxTop - 2) {
      lastTop = maxTop;
      el.scrollTop = maxTop;
    }
    requestAnimationFrame(pin);
  };
  requestAnimationFrame(pin);
}

export function useShowGotoBottom(listId: string, active: boolean, onAtBottomChange?: (atBottom: boolean) => void): boolean {
  const [show, setShow] = useState(false);
  const timerRef = useRef(0);
  const atBottomFnRef = useRef(onAtBottomChange);
  atBottomFnRef.current = onAtBottomChange;
  useEffect(() => {
    if (!active) return;
    setShow(false);
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = 0;
    }
    const el = listElement();
    if (!el) return;
    const notifyAtBottom = (atBottom: boolean) => {
      atBottomFnRef.current?.(atBottom);
    };
    const scheduleShow = () => {
      if (timerRef.current) return;
      timerRef.current = window.setTimeout(() => {
        timerRef.current = 0;
        if (!el.isConnected) return;
        if (isAtBottomEl(el)) {
          notifyAtBottom(true);
          return;
        }
        setShow(true);
      }, 200);
    };
    const onScroll = () => {
      const atBottom = isAtBottomEl(el);
      notifyAtBottom(atBottom);
      if (atBottom) {
        if (timerRef.current) {
          clearTimeout(timerRef.current);
          timerRef.current = 0;
        }
        setShow((v) => (v ? false : v));
        return;
      }
      scheduleShow();
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    const initialAtBottom = isAtBottomEl(el);
    notifyAtBottom(initialAtBottom);
    if (!initialAtBottom) scheduleShow();
    return () => {
      el.removeEventListener('scroll', onScroll);
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = 0;
      }
    };
  }, [listId, active]);
  return show;
}

export function scrollListToBottom(): void {
  const el = listElement();
  if (!el) return;
  el.scrollTop = el.scrollHeight;
  holdBottom(el);
}

export function GotoBottomButton({ visible, newCount, onGo }: { visible: boolean; newCount: number; onGo: () => void }) {
  if (!visible) return null;
  const label = newCount > 0 ? tpl(S.CHAT_NEW_MESSAGES, { count: newCount }) : '';
  return (
    <div class="tgui-goto-bottom-wrap">
      {newCount > 0 ? (
        <span class="tgui-goto-bottom-count" aria-hidden="true">
          <Badge count={newCount} variant="pill" />
        </span>
      ) : null}
      <button
        type="button"
        class="tgui-goto-bottom"
        aria-label={label ? `${t(S.CHAT_SCROLL_TO_BOTTOM)}, ${label}` : t(S.CHAT_SCROLL_TO_BOTTOM)}
        onClick={onGo}
      >
        <svg class="tgui-goto-bottom-arrow" viewBox="0 0 18 10" width="18" height="10" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M1.4 1.2 9 8.6 16.6 1.2" />
        </svg>
      </button>
    </div>
  );
}
