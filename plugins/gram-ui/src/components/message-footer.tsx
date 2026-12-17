import { h, Fragment } from '@ton-ai/atom/jsx-runtime';
import { t, tpl, S } from '@ton-ai/gram-lang';
import { Reactions } from './reactions.js';
import { MessageReactionTrigger } from './reaction-trigger.js';
import { useContentFeatures } from '../content-config.js';
import type { MessageInteractions } from './message-shell.js';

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
  const commentsNode = interactions.comments?.onOpen
    ? h('button', {
        type: 'button',
        class: 'tgui-message-comments',
        onClick: interactions.comments.onOpen,
      }, interactions.comments.count != null && interactions.comments.count > 0
        ? tpl(S.MESSAGE_COMMENTS_COUNT, { count: interactions.comments.count })
        : t(S.MESSAGE_COMMENTS))
    : null;
  const hasFooterContent = !!(reactionsNode || commentsNode || interactions.extra);
  const footerNode = hasFooterContent
    ? h('div', { class: 'tgui-message-footer' },
        interactions.extra || null,
        reactionsNode,
        commentsNode,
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
  if (!footerNode && !triggerNode) return null;
  return h(Fragment, null, footerNode, triggerNode);
}
