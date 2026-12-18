import { h, Fragment } from '@ton-ai/atom/jsx-runtime';
import { t, tpl, S } from '@ton-ai/gram-lang';
import { Reactions } from './reactions.js';
import { MessageReactionTrigger } from './reaction-trigger.js';
import { Avatar } from '../primitives/avatar.js';
import { useContentFeatures } from '../content-config.js';
import { senderColor } from '../utils.js';
import type { MessageInteractions } from './message-shell.js';

function replierInitials(name: string): string {
  const parts = (name || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

function CommentChevron() {
  return (
    <span class="tgui-message-comments__chevron" aria-hidden="true">
      <svg viewBox="0 0 24 24" width="24" height="24" fill="none">
        <path d="M9 5l7 7-7 7" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" />
      </svg>
    </span>
  );
}

export function MessageFooter({ messageId, interactions }: { messageId: number | string; interactions?: MessageInteractions | null }) {
  const features = useContentFeatures();
  if (!interactions) return null;
  const cfg = interactions.reactionConfig;
  const reactionsEnabled = features.reactions !== false && cfg?.enabled !== false;
  const reactionList = interactions.reactions || [];
  const reactionsNode = interactions.onReact && reactionsEnabled && reactionList.length > 0
    ? h(Reactions as any, {
        reactions: reactionList,
        documentUrls: interactions.reactionUrls || {},
        documentSources: interactions.documentSources,
        allowedCustomEmojis: cfg?.allowedCustomEmojis,
        allowedEmojis: cfg?.allowedEmojis,
        messageId,
        onToggle: (emoji: string, adding?: boolean) => interactions.onReact!(emoji, adding !== false),
      })
    : null;
  const comments = interactions.comments;
  const commentLabel = comments?.count != null && comments.count > 0
    ? tpl(S.MESSAGE_COMMENTS_COUNT, { count: comments.count })
    : t(S.MESSAGE_LEAVE_COMMENT);
  const repliers = Array.isArray(comments?.recentRepliers) ? comments!.recentRepliers.slice(0, 3) : [];
  const avatarsNode = repliers.length > 0
    ? h('span', { class: 'tgui-message-comments__avatars' },
        repliers.map((replier, index) => {
          const key = `${replier.type}_${replier.id}`;
          const name = replier.name || replier.id;
          return h(Avatar as any, {
            key,
            url: comments?.avatarUrls?.[key] || '',
            blurUrl: replier.blurUrl || '',
            initial: replierInitials(name),
            color: senderColor(name || key),
            size: 'small',
            className: 'tgui-comment-avatar' + (index === 0 ? ' tgui-comment-avatar_first' : ''),
          });
        }),
      )
    : null;
  const commentsNode = comments?.onOpen
    ? h('button', {
        type: 'button',
        class: 'tgui-message-comments',
        onClick: comments.onOpen,
        'aria-label': commentLabel,
      },
        avatarsNode,
        h('span', { class: 'tgui-message-comments__label' }, commentLabel),
        h(CommentChevron, null),
      )
    : null;
  const hasFooterContent = !!(reactionsNode || interactions.extra);
  const footerNode = hasFooterContent
    ? h('div', { class: 'tgui-message-footer' },
        interactions.extra || null,
        reactionsNode,
      )
    : null;
  const triggerNode = interactions.onReact && reactionsEnabled
    ? h(MessageReactionTrigger as any, {
        messageId,
        reactions: reactionList,
        documentUrls: interactions.reactionUrls || {},
        documentSources: interactions.documentSources,
        allowedEmojis: cfg?.allowedEmojis,
        allowedCustomEmojis: cfg?.allowedCustomEmojis,
        allowCustom: cfg?.allowCustom,
        onReact: (emoji: string, adding: boolean) => interactions.onReact!(emoji, adding),
      })
    : null;
  if (!footerNode && !commentsNode && !triggerNode) return null;
  return h(Fragment, null, footerNode, triggerNode, commentsNode);
}
