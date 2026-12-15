import { h } from '@ton-ai/atom/jsx-runtime';
import { useState } from '@ton-ai/atom/hooks';
import type { MessageReaction } from '../types.js';
import { EmojiPicker } from './emoji-picker.js';
import { MediaSourceBadge } from './media-source-badge.js';
import { getEmojiDocKind } from './emoji-canvas.js';
import { resolveEmojiFormat, resolveEmojiSource, resolveMediaSource } from './emoji-source.js';
import { getEmojiDocId } from './emoji-store.js';

export type { MessageReaction };

export function Reactions({ reactions, documentUrls, documentSources, onToggle }: {
  reactions: MessageReaction[];
  documentUrls: Record<string, string>;
  documentSources?: Record<number | string, string>;
  onToggle: (emoji: string) => void;
}) {
  const [showAdd, setShowAdd] = useState(false);

  const handlePick = (emoji: string) => {
    onToggle(emoji);
    setShowAdd(false);
  };

  return (
    <div class="tgui-reactions">
      {reactions.map((r) => {
        const docId = getEmojiDocId(r.emoji);
        const url = docId ? (documentUrls['emojipack-' + docId] || documentUrls['emoji-' + docId] || documentUrls[docId] || '') : '';
        const mediaFormat = resolveEmojiFormat(docId, url, docId ? getEmojiDocKind(docId) : null);
        return (
          <span
            key={r.emoji}
            class={'tgui-reaction' + (r.chosen ? ' tgui-reaction_chosen' : '')}
            onClick={() => onToggle(r.emoji)}
          >
            <span class="tgui-reaction__emoji">
              {r.emoji}
              {}
              <MediaSourceBadge source={resolveMediaSource(url, resolveEmojiSource(docId, documentSources))} variant="dot" format={mediaFormat.format || undefined} formatDetail={mediaFormat.detail || undefined} loading={mediaFormat.format ? (url ? false : true) : undefined} />
            </span>
            <span class="tgui-reaction__count">{r.count}</span>
          </span>
        );
      })}
      <span class="tgui-reaction tgui-reaction-add" onClick={() => setShowAdd((v) => !v)}>
        <span class="tgui-reaction__emoji">+</span>
      </span>
      {showAdd ? (
        <div class="tgui-reactions-popover">
          <EmojiPicker
            documentUrls={documentUrls}
            documentSources={documentSources}
            onPick={handlePick}
            onClose={() => setShowAdd(false)}
            className="tgui-emoji-picker_popover"
          />
        </div>
      ) : null}
    </div>
  );
}
