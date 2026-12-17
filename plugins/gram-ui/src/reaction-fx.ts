export interface ReactionFxDetail {
  messageId: number | string;
  key?: string;
  emoji?: string;
  documentId?: string;
  url?: string;
  x?: number;
  y?: number;
}

export function notifyReactionFx(detail: ReactionFxDetail): void {
  if (typeof window === 'undefined') return;
  if (!detail || detail.messageId == null || detail.messageId === '') return;
  const x = typeof detail.x === 'number' && Number.isFinite(detail.x) ? detail.x : undefined;
  const y = typeof detail.y === 'number' && Number.isFinite(detail.y) ? detail.y : undefined;
  try {
    window.dispatchEvent(new CustomEvent('tg-reaction-fx', {
      detail: {
        messageId: detail.messageId,
        key: detail.key || undefined,
        emoji: detail.emoji || undefined,
        documentId: detail.documentId || undefined,
        url: detail.url || undefined,
        x,
        y,
      },
    }));
  } catch {}
}
