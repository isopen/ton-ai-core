import { h } from '@ton-ai/atom/jsx-runtime';
import { useEffect, useRef, useState } from '@ton-ai/atom/hooks';
import { createPortal } from '@ton-ai/atom';
import { t, S } from '@ton-ai/gram-lang';
import { AnimatedEmoji } from './emoji-text.js';
import { getEmojiAlt } from './emoji-store.js';
import { QUICK_REACTION_EMOJIS } from '../reaction-constants.js';
import { reactionKey } from '../reaction-utils.js';
import { notifyReactionFx } from '../reaction-fx.js';
import { resolveReactionHoverEffect, type ReactionHoverEffect } from '../reaction-effects.js';
import { useApp } from '../app-context.js';
import { ReactionPickerPanel, reactionDocUrl, type ReactionPickInfo } from './reaction-picker.js';
import type { MessageReaction } from '../types.js';

const REACTION_EXIT_MS = 380;

export interface ReactionTriggerFirst {
  key: string;
  emoji?: string;
  documentId?: string;
}

export function firstAvailableReaction(
  allowedEmojis: string[] | undefined,
  allowedCustomEmojis: string[] | undefined,
  allowCustom: boolean | undefined,
): ReactionTriggerFirst | null {
  const standard = Array.isArray(allowedEmojis) ? allowedEmojis : null;
  const custom = Array.isArray(allowedCustomEmojis) ? allowedCustomEmojis : null;
  const restricted = standard !== null || custom !== null;
  if (!restricted) {
    const emoji = QUICK_REACTION_EMOJIS[0] || '👍';
    return { key: emoji, emoji };
  }
  if (standard && standard.length > 0) {
    const emoji = standard[0];
    return { key: emoji, emoji };
  }
  if (custom && custom.length > 0) {
    const documentId = custom[0];
    const alt = getEmojiAlt(documentId) || '';
    if (allowCustom === false) return alt ? { key: alt, emoji: alt } : null;
    return { key: 'custom:' + documentId, documentId, emoji: alt };
  }
  return null;
}

function popoverReactionLists(
  allowedEmojis: string[] | undefined,
  allowedCustomEmojis: string[] | undefined,
): { emojis?: string[]; customs?: string[]; hasOptions: boolean } {
  const standard = Array.isArray(allowedEmojis) ? allowedEmojis : null;
  const custom = Array.isArray(allowedCustomEmojis) ? allowedCustomEmojis : null;
  const restricted = standard !== null || custom !== null;
  if (!restricted) return { emojis: allowedEmojis, customs: allowedCustomEmojis, hasOptions: true };
  if (standard && standard.length > 0) {
    const emojis = standard.slice(1);
    const customs = custom || [];
    return { emojis, customs, hasOptions: emojis.length + customs.length > 0 };
  }
  const customs = (custom || []).slice(1);
  return { emojis: standard || [], customs, hasOptions: customs.length > 0 };
}

export function MessageReactionTrigger({
  messageId,
  reactions,
  documentUrls,
  documentSources,
  allowedEmojis,
  allowedCustomEmojis,
  allowCustom,
  onReact,
}: {
  messageId: number | string;
  reactions: MessageReaction[];
  documentUrls: Record<string, string>;
  documentSources?: Record<number | string, string>;
  allowedEmojis?: string[];
  allowedCustomEmojis?: string[];
  allowCustom?: boolean;
  onReact: (emoji: string, adding: boolean) => void;
}) {
  const app = useApp();
  const [open, setOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const [anchor, setAnchor] = useState<{ right: number; bottom: number } | null>(null);
  const [activeEffect, setActiveEffect] = useState<ReactionHoverEffect>('spring');
  const rootRef = useRef<HTMLDivElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const exitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const first = firstAvailableReaction(allowedEmojis, allowedCustomEmojis, allowCustom);
  const popoverLists = popoverReactionLists(allowedEmojis, allowedCustomEmojis);
  const restricted = Array.isArray(allowedEmojis) || Array.isArray(allowedCustomEmojis);
  const openRef = useRef(open);
  const closingRef = useRef(closing);
  const restrictedRef = useRef(restricted);
  const appRef = useRef(app);
  openRef.current = open;
  closingRef.current = closing;
  restrictedRef.current = restricted;
  appRef.current = app;
  const customIds: string[] = [];
  if (first?.documentId) customIds.push(String(first.documentId));
  for (const id of (allowedCustomEmojis || [])) customIds.push(String(id));
  const customSig = [...new Set(customIds)].sort().join(',');

  const clearCloseTimer = () => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  const clearExitTimer = () => {
    if (exitTimerRef.current) {
      clearTimeout(exitTimerRef.current);
      exitTimerRef.current = null;
    }
  };

  const finishClose = () => {
    clearExitTimer();
    closingRef.current = false;
    setClosing(false);
    setOpen(false);
  };

  const requestClose = () => {
    clearCloseTimer();
    if (!openRef.current || closingRef.current) return;
    if (!restrictedRef.current || appRef.current.animationsEnabled === false) {
      finishClose();
      return;
    }
    closingRef.current = true;
    setClosing(true);
    clearExitTimer();
    exitTimerRef.current = setTimeout(() => {
      exitTimerRef.current = null;
      closingRef.current = false;
      setClosing(false);
      setOpen(false);
    }, REACTION_EXIT_MS);
  };

  const scheduleClose = () => {
    clearCloseTimer();
    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = null;
      if (popoverRef.current?.querySelector('.tgui-reaction-allowed.dragging')) {
        scheduleClose();
        return;
      }
      requestClose();
    }, 200);
  };

  const openOnHover = () => {
    clearCloseTimer();
    if (!popoverLists.hasOptions) return;
    const el = (rootRef.current?.querySelector('.tgui-reaction-trigger') as HTMLElement | null) || rootRef.current;
    if (!el || typeof window === 'undefined') return;
    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth || 0;
    const vh = window.innerHeight || 0;
    if (!openRef.current || closingRef.current) {
      clearExitTimer();
      closingRef.current = false;
      setClosing(false);
      setActiveEffect(resolveReactionHoverEffect(app.reactionHoverEffect));
    }
    setAnchor({
      right: Math.max(8, vw - rect.right),
      bottom: Math.max(8, vh - rect.top + (restricted ? 0 : 4)),
    });
    setOpen(true);
    openRef.current = true;
  };

  useEffect(() => {
    if (!customSig) return;
    try {
      window.dispatchEvent(new CustomEvent('tg-fetch-custom-emoji', { detail: { ids: customSig.split(',') } }));
    } catch {}
  }, [customSig]);

  useEffect(() => () => {
    clearCloseTimer();
    clearExitTimer();
  }, []);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent | MouseEvent) => {
      const target = e.target as Node | null;
      const root = rootRef.current;
      const pop = popoverRef.current;
      if (target && ((root && root.contains(target)) || (pop && pop.contains(target)))) return;
      requestClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        requestClose();
      }
    };
    const onScroll = (e: Event) => {
      const target = e.target as Node | null;
      const pop = popoverRef.current;
      if (target && pop && (pop === target || pop.contains(target))) return;
      requestClose();
    };
    const onResize = () => {
      requestClose();
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
    };
  }, [open]);

  if (!first) return null;

  const triggerDocUrl = first.documentId ? reactionDocUrl(documentUrls, first.documentId) : '';
  const firstLabel = first.emoji || (first.documentId ? (getEmojiAlt(first.documentId) || '') : '') || t(S.MESSAGE_ADD_REACTION);

  const handlePick = (info: ReactionPickInfo) => {
    onReact(info.key, info.adding);
    if (info.adding) {
      notifyReactionFx({
        messageId,
        key: info.key,
        emoji: info.emoji,
        documentId: info.documentId,
        url: info.url,
      });
    }
  };

  const handleTriggerClick = (e: MouseEvent) => {
    e.stopPropagation();
    clearCloseTimer();
    const existing = reactions.find((r) => reactionKey(r) === first.key);
    const adding = !existing?.chosen;
    onReact(first.key, adding);
    if (adding) {
      notifyReactionFx({
        messageId,
        key: first.key,
        emoji: first.emoji,
        documentId: first.documentId,
        url: triggerDocUrl || undefined,
      });
    }
    requestClose();
  };

  return (
    <div
      ref={rootRef}
      class={'tgui-reaction-trigger-wrap' + (open ? ' tgui-reaction-trigger-wrap_open' : '')}
      data-message-id={messageId}
      data-reaction-effect={open && restricted ? activeEffect : undefined}
      onMouseEnter={openOnHover}
      onMouseLeave={scheduleClose}
    >
      <button
        type="button"
        class="tgui-reaction-trigger"
        aria-label={firstLabel}
        aria-expanded={open ? 'true' : 'false'}
        onClick={handleTriggerClick}
      >
        {first.documentId ? (
          <AnimatedEmoji
            docId={first.documentId}
            url={triggerDocUrl}
            alt={first.emoji || ''}
            size={22}
            fontScaled={true}
            documentSources={documentSources}
          />
        ) : first.emoji}
      </button>
      {open && anchor && typeof document !== 'undefined' ? createPortal(
        <div
          ref={popoverRef}
          class={'tgui-reaction-trigger-popover' + (restricted ? ' tgui-reaction-trigger-popover_pill' : ' tgui-reaction-trigger-popover_picker') + (closing ? ' tgui-reaction-trigger-popover_closing' : '')}
          data-reaction-effect={restricted ? activeEffect : undefined}
          role="group"
          aria-label={t(S.MESSAGE_REACTIONS)}
          style={`right:${anchor.right}px;bottom:${anchor.bottom}px;`}
          onMouseEnter={clearCloseTimer}
          onMouseLeave={scheduleClose}
        >
          <ReactionPickerPanel
            reactions={reactions}
            documentUrls={documentUrls || {}}
            documentSources={documentSources}
            allowedEmojis={popoverLists.emojis}
            allowedCustomEmojis={popoverLists.customs}
            allowCustom={allowCustom}
            effect={restricted ? activeEffect : undefined}
            closing={closing}
            onPick={handlePick}
            onClose={requestClose}
          />
        </div>,
        document.body,
      ) : null}
    </div>
  );
}
