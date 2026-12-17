import { h, Fragment } from '@ton-ai/atom/jsx-runtime';
import { t, S } from '@ton-ai/gram-lang';
import { VoiceBubble } from './voice-bubble.js';
import { MessageMeta, MessageBubbleSurface } from './message-shell.js';
import type { Message, LocalMediaItem } from '../types.js';

function ItemPreview({ item }: { item: LocalMediaItem }) {
  return item.kind === 'video'
    ? <video class="local-media__preview" src={item.url} muted playsinline preload="metadata" />
    : <img class="local-media__preview" src={item.url} alt="" />;
}

function ItemCell({ m, item, compact }: { m: Message; item: LocalMediaItem; compact: boolean }) {
  const progress = Math.max(0, Math.min(100, Math.round(item.progress || 0)));
  const aspect = item.width > 0 && item.height > 0 ? item.width + ' / ' + item.height : '16 / 9';
  const onAction = () => {
    window.dispatchEvent(new CustomEvent(item.failed ? 'tg-retry-media' : 'tg-cancel-media', { detail: { id: m.id, itemId: item.id } }));
  };
  return (
    <div class={'local-media__cell' + (compact ? ' local-media__cell_compact' : '')} style={compact ? undefined : 'aspect-ratio:' + aspect}>
      <ItemPreview item={item} />
      <button type="button" class={'local-media__action' + (item.failed ? ' is-failed' : '')} aria-label={t(item.failed ? S.ATTACH_RETRY : S.ATTACH_CANCEL)} onClick={onAction}>
        {item.failed ? <span class="local-media__retry">!</span> : <span class="local-media__pct">{progress}%</span>}
      </button>
      {item.failed ? null : <div class="local-media__bar" aria-hidden="true"><span class="local-media__fill" style={'width:' + progress + '%'} /></div>}
    </div>
  );
}

export function LocalMediaContent({ m, timeStr }: { m: Message; timeStr: string }) {
  const local = m.localMedia;
  if (!local || !local.items.length) return null;
  const count = local.items.length;
  const single = count === 1;
  const grid = 'local-media local-media_grid local-media_grid_' + Math.min(4, count);
  return (
    <Fragment>
      <div class={single ? 'local-media' : grid}>
        {local.items.map((item) => <ItemCell key={item.id} m={m} item={item} compact={!single} />)}
      </div>
      <MessageMeta overlay time={timeStr} out={false} status="sent" />
    </Fragment>
  );
}

export function LocalMediaBubble({ m, timeStr, out, sameSenderPrev, sameSenderNext }: { m: Message; timeStr: string; out: boolean; sameSenderPrev?: boolean; sameSenderNext?: boolean }) {
  const local = m.localMedia;
  if (!local || !local.items.length) return null;
  const count = local.items.length;
  const single = count === 1;
  if (single && local.items[0].kind === 'voice') {
    return (
      <VoiceBubble
        m={m}
        timeStr={timeStr}
        out={out}
        sameSenderPrev={sameSenderPrev}
        sameSenderNext={sameSenderNext}
        localItem={local.items[0]}
      />
    );
  }
  return (
    <MessageBubbleSurface
      out={out}
      sameSenderPrev={sameSenderPrev}
      sameSenderNext={sameSenderNext}
      bubble={{ base: 'MessageBubble MessageBubble_media MessageBubble_local' }}
    >
      <LocalMediaContent m={m} timeStr={timeStr} />
    </MessageBubbleSurface>
  );
}
