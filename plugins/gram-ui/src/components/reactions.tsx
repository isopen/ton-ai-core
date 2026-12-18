import { h, Fragment } from '@ton-ai/atom/jsx-runtime';
import { useEffect } from '@ton-ai/atom/hooks';
import type { MessageReaction } from '../types.js';
import { MediaSourceBadge } from './media-source-badge.js';
import { AnimatedEmoji } from './emoji-text.js';
import { getEmojiDocKind } from './emoji-canvas.js';
import { resolveEmojiFormat, resolveEmojiSource, resolveMediaSource } from './emoji-source.js';
import { getEmojiAlt, getEmojiDocId } from './emoji-store.js';
import { t, S } from '@ton-ai/gram-lang';
import { reactionKey } from '../reaction-utils.js';
import { notifyReactionFx } from '../reaction-fx.js';
import { reactionDocUrl } from './reaction-picker.js';

export type { MessageReaction };

export function Reactions({ reactions, documentUrls, documentSources, onToggle, allowedCustomEmojis, messageId }: {
  reactions: MessageReaction[];
  documentUrls: Record<string, string>;
  documentSources?: Record<number | string, string>;
  onToggle: (emoji: string, adding?: boolean) => void;
  allowedCustomEmojis?: string[];
  messageId?: number | string;
}) {
  const allowedCustom = Array.isArray(allowedCustomEmojis) ? allowedCustomEmojis : null;

  const customDocIds: string[] = [];
  for (const r of reactions) if (r.documentId) customDocIds.push(String(r.documentId));
  for (const id of (allowedCustom || [])) customDocIds.push(String(id));
  const customSig = [...new Set(customDocIds)].sort().join(',');
  useEffect(() => {
    if (!customSig) return;
    try {
      window.dispatchEvent(new CustomEvent('tg-fetch-custom-emoji', { detail: { ids: customSig.split(',') } }));
    } catch {}
  }, [customSig]);

  const notifyFx = (key: string, info: { emoji?: string; documentId?: string; url?: string }) => {
    if (messageId == null || messageId === '') return;
    notifyReactionFx({
      messageId,
      key,
      emoji: info.emoji,
      documentId: info.documentId,
      url: info.url,
    });
  };

  return (
    <div class={'tgui-reactions' + (reactions.length === 0 ? ' tgui-reactions_empty' : '')} role="group" aria-label={t(S.MESSAGE_REACTIONS)}>
      {reactions.map((r) => {
        const key = reactionKey(r);
        const docId = r.documentId || getEmojiDocId(r.emoji);
        const url = docId ? reactionDocUrl(documentUrls, docId) : '';
        const mediaFormat = resolveEmojiFormat(docId, url, docId ? getEmojiDocKind(docId) : null);
        const alt = r.emoji || (r.documentId ? (getEmojiAlt(r.documentId) || '') : '');
        return (
          <button
            key={key}
            type="button"
            data-reaction-key={key}
            class={'tgui-reaction' + (r.chosen ? ' tgui-reaction_chosen' : '') + (r.paid ? ' tgui-reaction_paid' : '')}
            disabled={!!r.paid}
            onClick={r.paid ? undefined : () => {
              const adding = !r.chosen;
              onToggle(key, adding);
              if (adding) {
                notifyFx(key, { emoji: r.emoji || (r.documentId ? getEmojiAlt(r.documentId) || '' : ''), documentId: r.documentId, url });
              }
            }}
          >
            <span class="tgui-reaction__emoji">
              {r.documentId ? (
                <AnimatedEmoji
                  docId={r.documentId}
                  url={url}
                  alt={alt}
                  size={22}
                  fontScaled={true}
                  documentSources={documentSources}
                />
              ) : (
                <>
                  {r.emoji}
                  {}
                  <MediaSourceBadge source={resolveMediaSource(url, resolveEmojiSource(docId, documentSources))} variant="dot" format={mediaFormat.format || undefined} formatDetail={mediaFormat.detail || undefined} loading={mediaFormat.format ? (url ? false : true) : undefined} />
                </>
              )}
            </span>
            {r.paid ? null : <span class="tgui-reaction__count">{r.count}</span>}
          </button>
        );
      })}
    </div>
  );
}
