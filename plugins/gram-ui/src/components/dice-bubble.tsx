import { h, Fragment } from '@ton-ai/atom/jsx-runtime';
import { useEffect, useState } from '@ton-ai/atom/hooks';
import { getDiceDocId, normalizeEmoji, requestEmojiDownload, subscribeDiceSets, ensureEmojiStickers, flushEmojiBatch } from './emoji-store.js';
import { SlotMachineSticker } from './slot-machine.js';
import { AnimatedEmoji } from './emoji-text.js';
import { useEmojiMode } from '../content-config.js';
import { MessageMeta, MessageBubbleSurface, type MessageDeliveryStatus } from './message-shell.js';

const DICE_SIZE = 208;

function DiceSticker({ emoticon, value, msgId, documentSources }: { emoticon: string; value: number | null; msgId: number | string; documentSources?: Record<number | string, string> }) {
  const emojiMode = useEmojiMode();
  if (!emojiMode.enabled || !emojiMode.animated) {
    return <span class="tgui-sticker-emoji">{normalizeEmoji(emoticon) === '🎰' ? '🎰' : emoticon}</span>;
  }
  return <DiceStickerAnimated emoticon={emoticon} value={value} msgId={msgId} documentSources={documentSources} />;
}

function DiceStickerAnimated({ emoticon, value, msgId, documentSources }: { emoticon: string; value: number | null; msgId: number | string; documentSources?: Record<number | string, string> }) {
  const isSlot = normalizeEmoji(emoticon) === '🎰';
  if (isSlot) {
    return <SlotMachineSticker value={value} size={DICE_SIZE} playKey={'slot-' + msgId} shouldPlay={value == null} />;
  }
  const [docId, setDocId] = useState<string | undefined>(undefined);
  const [url, setUrl] = useState<string | undefined>(undefined);

  useEffect(() => {
    ensureEmojiStickers();
    window.dispatchEvent(new CustomEvent('tg-request-dice-set', { detail: { emoticon } }));
    setDocId(getDiceDocId(emoticon, value));
    return subscribeDiceSets(() => setDocId(getDiceDocId(emoticon, value)));
  }, [emoticon, value]);

  useEffect(() => {
    if (!docId) return;
    let cancelled = false;
    let retries = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const request = () => {
      requestEmojiDownload(docId, undefined, 2, 'dice');
      flushEmojiBatch();
    };
    const onUrl = (e: Event) => {
      const d = (e as CustomEvent).detail;
      if (d && d.docId != null && String(d.docId) === docId && d.url) {
        setUrl(String(d.url));
        cleanup();
      }
    };
    const onBad = (e: Event) => {
      const d = (e as CustomEvent).detail;
      if (d && String(d.docId) === docId && retries < 3) {
        retries++;
        timer = setTimeout(() => {
          if (!cancelled) request();
        }, 1500 * retries);
      }
    };
    const cleanup = () => {
      cancelled = true;
      window.removeEventListener('tg-emoji-url', onUrl);
      window.removeEventListener('tg-emoji-bad', onBad);
      if (timer) clearTimeout(timer);
    };
    window.addEventListener('tg-emoji-url', onUrl);
    window.addEventListener('tg-emoji-bad', onBad);
    request();
    return cleanup;
  }, [docId]);

  if (!docId || !url) {
    return <span class="tgui-dice-loading" style={{ display: 'inline-block', width: DICE_SIZE + 'px', height: DICE_SIZE + 'px' }} />;
  }
  return <AnimatedEmoji docId={docId} url={url} alt="" size={DICE_SIZE} autoplay={value == null} loop={value == null} playKey={'dice-' + msgId} showLastFrame={value != null} documentSources={documentSources} />;
}

export function DiceContent({ m, timeStr, out, status, documentSources, views }: { m: any; timeStr: string; out: boolean; status: MessageDeliveryStatus; documentSources?: Record<number | string, string>; views?: number }) {
  const diceEmoji = m.media?.emoticon || m.media?.emoji || '🎲';
  const diceValue = typeof m.media?.value === 'number' ? m.media.value : null;
  return (
    <>
      <div class="MessageBubble__text">
        <DiceSticker emoticon={diceEmoji} value={diceValue} msgId={m.id} documentSources={documentSources} />
      </div>
      <MessageMeta time={timeStr} out={out} status={status} views={views} />
    </>
  );
}

export function DiceBubble({ m, timeStr, out, status, documentSources, views }: { m: any; timeStr: string; out: boolean; status: MessageDeliveryStatus; documentSources?: Record<number | string, string>; views?: number }) {
  return (
    <MessageBubbleSurface out={out} bubble={{ base: 'MessageBubble', modifiers: ['MessageBubble_emojiOnly'], align: false, group: false }}>
      <DiceContent m={m} timeStr={timeStr} out={out} status={status} documentSources={documentSources} views={views} />
    </MessageBubbleSurface>
  );
}
