import { h, Fragment } from '@ton-ai/atom/jsx-runtime';
import { tpl, S } from '@ton-ai/gram-lang';
import { Checkmark } from './checkmark.js';
import type { MessageReaction, MessageReplyPeer } from '../types.js';

export type MessageDeliveryStatus = 'pending' | 'sent' | 'delivered' | 'read';

export interface MessageShellLayout {
  timeStr: string;
  out: boolean;
  status: MessageDeliveryStatus;
  sameSenderPrev: boolean;
  sameSenderNext: boolean;
  isGroup: boolean;
  sender: string;
  senderColor: string;
  fwdLabel?: string;
  fwdPeerLink?: boolean;
  onOpenPeer?: () => void;
  marginBottom?: number;
  views?: number;
}

export interface MessageShellBubbleOptions {
  base?: string;
  modifiers?: string[];
  align?: boolean;
  group?: boolean;
  style?: string;
  attrs?: Record<string, any>;
}

export interface MessageShellProps {
  id: number | string;
  layout: MessageShellLayout;
  variant?: 'bubble' | 'bare' | 'service';
  bubble?: MessageShellBubbleOptions;
  hideSender?: boolean;
  hideForward?: boolean;
  footer?: any;
  children?: any;
}

export function messageBubbleClass(opts: MessageShellBubbleOptions & {
  out?: boolean;
  sameSenderPrev?: boolean;
  sameSenderNext?: boolean;
} = {}): string {
  const base = opts.base || 'MessageBubble';
  let cls = base;
  const align = opts.align !== false;
  const group = opts.group !== false;
  if (align && opts.out !== undefined) cls += opts.out ? ' MessageBubble_out' : ' MessageBubble_in';
  if (group) {
    if (opts.sameSenderPrev) cls += ' MessageBubble_group_prev';
    if (opts.sameSenderNext) cls += ' MessageBubble_group_next';
  }
  for (const m of (opts.modifiers || [])) {
    if (m) cls += ' ' + m;
  }
  return cls;
}

export function formatViewsCount(views: number): string {
  if (!Number.isFinite(views) || views <= 0) return '';
  if (views >= 1000000) {
    const value = views >= 10000000 ? Math.round(views / 1000000) : Math.round(views / 100000) / 10;
    return String(value) + 'M';
  }
  if (views >= 1000) {
    const value = views >= 10000 ? Math.round(views / 1000) : Math.round(views / 100) / 10;
    return String(value) + 'K';
  }
  return String(Math.round(views));
}

export function MessageViews({ views }: { views?: number }) {
  if (typeof views !== 'number' || !Number.isFinite(views) || views <= 0) return null;
  const text = formatViewsCount(views);
  const label = tpl(S.MESSAGE_VIEWS, { count: text });
  return (
    <span class="MessageBubble__views" title={label} aria-label={label}>
      <svg viewBox="0 0 24 16" width="12" height="8" aria-hidden="true">
        <path d="M1.5 8S5.5 2 12 2s10.5 6 10.5 6-4 6-10.5 6S1.5 8 1.5 8z" fill="none" stroke="currentColor" stroke-width="1.8" />
        <circle cx="12" cy="8" r="2.8" fill="currentColor" />
      </svg>
      <span>{text}</span>
    </span>
  );
}

export function MessageMeta({ time, out, status, overlay = false, className = '', children, views }: {
  time: string;
  out: boolean;
  status: MessageDeliveryStatus;
  overlay?: boolean;
  className?: string;
  children?: any;
  views?: number;
}) {
  let cls = 'MessageBubble__meta';
  if (overlay) cls += ' MessageBubble__meta_overlay';
  if (className) cls += ' ' + className;
  return (
    <div class={cls}>
      {children}
      <MessageViews views={views} />
      <span class="MessageBubble__time">{time}</span>
      {out ? <Checkmark status={status} className="MessageBubble__status" /> : null}
    </div>
  );
}

export function MessageBubbleSurface({ out, sameSenderPrev, sameSenderNext, bubble, children }: {
  out: boolean;
  sameSenderPrev?: boolean;
  sameSenderNext?: boolean;
  bubble?: MessageShellBubbleOptions;
  children?: any;
}) {
  const cls = messageBubbleClass({
    ...(bubble || {}),
    out,
    sameSenderPrev: !!sameSenderPrev,
    sameSenderNext: !!sameSenderNext,
  });
  return (
    <div class={cls} style={bubble?.style} {...(bubble?.attrs || {})}>
      {children}
    </div>
  );
}

export function MessageShell({
  id,
  layout,
  variant = 'bubble',
  bubble,
  hideSender = false,
  hideForward = false,
  footer,
  children,
}: MessageShellProps) {
  const service = variant === 'service';
  const rowCls = service
    ? 'tgui-msg-row tgui-msg-row-service'
    : `tgui-msg-row ${layout.out ? 'tgui-msg-row-out' : 'tgui-msg-row-in'}`;
  const marginBottom = layout.marginBottom ?? 8;
  const showSender = !hideSender && !service && layout.isGroup && !layout.out && !layout.sameSenderPrev;
  const showForward = !hideForward && !service && !!layout.fwdLabel;
  const body = variant === 'bubble'
    ? (
      <MessageBubbleSurface out={layout.out} sameSenderPrev={layout.sameSenderPrev} sameSenderNext={layout.sameSenderNext} bubble={bubble}>
        {children}
        {footer}
      </MessageBubbleSurface>
    )
    : (
      <>
        {children}
        {footer}
      </>
    );
  return (
    <div id={`msg-${id}`} class={rowCls} style={`margin-bottom:${marginBottom}px`}>
      {showSender ? <div class="tgui-msg-sender" style={`color:${layout.senderColor}`}>{layout.sender}</div> : null}
      {showForward ? (
        <div
          class={layout.fwdPeerLink ? 'tgui-fwd-header tgui-fwd-header_link' : 'tgui-fwd-header'}
          onClick={layout.fwdPeerLink && layout.onOpenPeer ? layout.onOpenPeer : undefined}
        >{tpl(S.FORWARD_FROM, { user: layout.fwdLabel! })}</div>
      ) : null}
      {body}
    </div>
  );
}

export interface MessageReactionConfig {
  enabled?: boolean;
  allowedEmojis?: string[];
  allowedCustomEmojis?: string[];
  allowCustom?: boolean;
}

export interface MessageCommentsConfig {
  count?: number;
  onOpen?: () => void;
  recentRepliers?: MessageReplyPeer[];
  avatarUrls?: Record<string, string>;
}

export interface MessageInteractions {
  reactions?: MessageReaction[];
  reactionUrls?: Record<string, string>;
  documentSources?: Record<number | string, string>;
  onReact?: (emoji: string, adding: boolean) => void;
  reactionConfig?: MessageReactionConfig;
  comments?: MessageCommentsConfig;
  extra?: any;
}
