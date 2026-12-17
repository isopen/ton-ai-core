import { h } from '@ton-ai/atom/jsx-runtime';
import { useEffect, useRef, useState, useCallback } from '@ton-ai/atom/hooks';
import { t, S } from '@ton-ai/gram-lang';
import { getLogger } from '@ton-ai/gram-debug';
import { AnimatedSticker, playStickerFxOverlay } from './animated-sticker.js';
import { Checkmark } from './checkmark.js';
import { MediaSourceBadge } from './media-source-badge.js';
import { observeVisibility, useMessageFontSize } from './emoji-canvas.js';
import { isClickFxDisabled } from './emoji-burst.js';
import { MessageViews } from './message-shell.js';
import { getStickerEmoji, buildDocumentThumb, MESSAGE_FONT_DEFAULT } from '../utils.js';
import { UNKNOWN_SOURCE, mediaFormatFromDocument, resolveEmojiFormat, resolveMediaSource } from './emoji-source.js';
import { requestDocument, requestDocumentThumb } from './media-source.js';
import type { MessageDeliveryStatus } from './message-shell.js';

const fxLog = getLogger('gram-ui:sticker-fx');
const STICKER_DOWNLOAD_RETRY_MS = 2500;
const STICKER_DOWNLOAD_MAX_ATTEMPTS = 8;
const STICKER_ANIM_RETRY_MAX = 2;

let stickerFxTapSeq = 0;

export function StickerBubble({ m, timeStr, out, status, documentUrls, documentProgress, documentSource, views, footer }: { m: any; timeStr: string; out: boolean; status: MessageDeliveryStatus; documentUrls: Record<number, string>; documentProgress?: Record<number, number>; documentSource?: string; views?: number; footer?: any }) {
  const doc = m.media?.document;
  const emoji = getStickerEmoji(doc);
  const mimeLc = (doc?.mime_type || '').toLowerCase();
  const isTgs = mimeLc === 'application/x-tgsticker';
  const isVideoSticker = mimeLc.startsWith('video/');
  const url = documentUrls[m.id] || (doc?.id != null ? (documentUrls as Record<string, string>)['sticker-' + String(doc.id)] || '' : '');
  const progress = documentProgress?.[m.id] ?? -1;
  const isLoading = !url && progress >= 0 && progress < 100;
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [animFailed, setAnimFailed] = useState(false);
  const [animRetries, setAnimRetries] = useState(0);
  const [downloadAttempts, setDownloadAttempts] = useState(0);
  const [attachTick, setAttachTick] = useState(0);

  const handleRef = useCallback((el: HTMLDivElement | null) => {
    if (rootRef.current === el) return;
    rootRef.current = el;
    setAttachTick((t) => t + 1);
  }, []);

  useEffect(() => {
    const el = rootRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    return observeVisibility(el, 80, (v) => setPlaying(v));
  }, [attachTick]);

  useEffect(() => {
    if (visible) return;
    const el = rootRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        setVisible(true);
        observer.disconnect();
      }
    }, { rootMargin: '100px' });
    observer.observe(el);
    return () => { observer.disconnect(); };
  }, [visible, attachTick]);

  useEffect(() => {
    if (!visible) return;
    if (url) return;
    requestDocument(doc, m.id, 1, { tag: 'StickerBubble' });
    const timer = setTimeout(() => {
      setDownloadAttempts((a) => a + 1);
    }, STICKER_DOWNLOAD_RETRY_MS);
    return () => clearTimeout(timer);
  }, [visible, url, doc, m.id, downloadAttempts, documentProgress]);

  useEffect(() => {
    setAnimFailed(false);
    setAnimRetries(0);
  }, [url]);

  useEffect(() => {
    setDownloadAttempts(0);
  }, [m.id]);

  useEffect(() => {
    if (!animFailed || animRetries >= STICKER_ANIM_RETRY_MAX) return;
    const timer = setTimeout(() => {
      setAnimFailed(false);
      setAnimRetries((r) => r + 1);
    }, 600);
    return () => clearTimeout(timer);
  }, [animFailed, animRetries]);

  const liveFont = useMessageFontSize();
  const stickerSize = Math.round(150 * liveFont / MESSAGE_FONT_DEFAULT);
  const renderId = 'sticker-' + String(doc?.id || m.id) + '-' + stickerSize;
  const showTgs = isTgs && !!url && !animFailed;
  const showImg = !isTgs && !!url;

  const staticThumb = buildDocumentThumb(doc);
  const downloadFailed = downloadAttempts >= STICKER_DOWNLOAD_MAX_ATTEMPTS;
  const docFormat = mediaFormatFromDocument(doc, url);
  const mediaFormat = docFormat.format
    ? docFormat
    : resolveEmojiFormat(doc?.id, url, isTgs ? 'tgs' : isVideoSticker ? 'video' : 'img');

  const effectVt = doc?.video_thumbs?.find((v: any) => v.type === 'f');
  const effectUrl = effectVt?.url || '';
  const fxUrlRef = useRef('');
  useEffect(() => { fxUrlRef.current = effectUrl; }, [effectUrl]);

  useEffect(() => {
    const onInteraction = (e: Event) => {
      const detail = (e as CustomEvent).detail || {};
      const mid = detail.messageId;
      const match = mid === m.id || String(mid) === String(m.id);
      if (!match || detail.mediaType !== 'sticker' || !rootRef.current) return;
      if (fxUrlRef.current) {
        if (!isClickFxDisabled()) {
          fxLog.info('[gram-app] sticker-fx overlay for msg=' + m.id + ' (interaction server fx)');
          stickerFxTapSeq = (stickerFxTapSeq + 1) % 1000000;
          playStickerFxOverlay('fx' + m.id + '_' + Date.now() + '_' + stickerFxTapSeq, fxUrlRef.current, rootRef.current, rootRef.current.getBoundingClientRect());
        }
      } else if (!detail.hasCanvasFx) {
        window.dispatchEvent(new CustomEvent('tg-interaction-local', { detail: { messageId: String(mid), x: detail.x, y: detail.y } }));
      }
    };
    window.addEventListener('tg-interaction-request', onInteraction);
    return () => window.removeEventListener('tg-interaction-request', onInteraction);
  }, [m.id]);

  useEffect(() => {
    if (!visible) return;
    if (!effectVt || effectVt.url) return;
    if (!doc?.id || m.id == null) return;
    requestDocumentThumb(doc, m.id, 'f', { tag: 'StickerBubble' });
  }, [visible, effectVt?.url, doc?.id, m.id]);

  const downloadStickerSource = useCallback(async (e: MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    if (!url || !isTgs) return;
    try {
      const res = await fetch(url);
      const text = await res.text();
      const blob = new Blob([text], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      const base = String(doc?.file_name || doc?.id || m.id).replace(/\.tgs$/i, '');
      a.download = base + '.tgs.json';
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    } catch {}
  }, [url, isTgs, doc?.file_name, doc?.id, m.id]);

  return (
    <div class="tgui-sticker" ref={handleRef} style="position:relative" data-server-fx={effectUrl ? '1' : undefined}>
      <div class="tgui-sticker-preview" style={{ position: 'relative' }}>
        <div class="tgui-sticker-media">
          {staticThumb?.url ? (
            <img class="tgui-sticker-thumb" src={staticThumb.url} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain' }} />
          ) : null}
          {isTgs && url ? (
            <button class="tgui-sticker-dl" type="button" title={t(S.DEBUG_DOWNLOAD_TGS)} onClick={downloadStickerSource}>⤓</button>
          ) : null}
          {showTgs
            ? <AnimatedSticker tgsUrl={url} renderId={renderId} size={stickerSize} noPlay={!playing} onError={() => setAnimFailed(true)} />
            : showImg && isVideoSticker
              ? <video src={url} autoplay loop muted playsinline preload="metadata" style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
              : showImg
                ? <img src={url} style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
                : isLoading
                  ? <div style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center">
                      <div style={`width:${progress}%;height:4px;background:#fff;border-radius:2px`} />
                    </div>
                  : downloadFailed && !staticThumb?.url
                    ? <span class="tgui-sticker-emoji">{emoji || t(S.STICKER_FALLBACK)}</span>
                    : null
          }
        </div>
        {}
        <MediaSourceBadge source={resolveMediaSource(url, documentSource || UNKNOWN_SOURCE)} variant="dot" format={mediaFormat.format} formatDetail={mediaFormat.detail} loading={false} />
      </div>
      {footer}
      <div class="tgui-sticker-meta">
        <MessageViews views={views} />
        <span class="MessageBubble__time">{timeStr}</span>
        {out ? <Checkmark status={status} className="MessageBubble__status" /> : null}
      </div>
    </div>
  );
}
