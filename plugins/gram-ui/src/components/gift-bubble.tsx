import { h } from '@ton-ai/atom/jsx-runtime';
import { useEffect, useRef, useState, useCallback } from '@ton-ai/atom/hooks';
import { t, S } from '@ton-ai/gram-lang';
import { AnimatedSticker } from './animated-sticker.js';
import { MediaSourceBadge } from './media-source-badge.js';
import { observeVisibility } from './emoji-canvas.js';
import { giftArtworkDocument, giftStickerIsEmptyRef, giftStickerIsVideo } from './gift-shared.js';
import { giftStickerResolution } from './gift-card.js';
import { buildDocumentThumb } from '../utils.js';
import { UNKNOWN_SOURCE, mediaFormatFromDocument, resolveMediaSource } from './emoji-source.js';
import { requestDocument } from './media-source.js';

export function giftLabel(action: any): string {
  switch (action?._) {
    case 'messageActionGiftPremium':
      return premiumMonthsLabel(action, t);
    case 'messageActionGiftCode':
      return t(S.GIFT_CODE);
    case 'messageActionGiftStars':
      return t(S.GIFT_STARS);
    case 'messageActionGiftTon':
      return t(S.GIFT_TON);
    case 'messageActionStarGift':
      return t(S.GIFT_STAR);
    case 'messageActionStarGiftUnique':
      return t(S.GIFT_STAR_UNIQUE);
    case 'messageActionStarGiftPurchaseOffer':
      return t(S.GIFT_STAR_OFFER);
    case 'messageActionStarGiftPurchaseOfferDeclined':
      return t(S.GIFT_STAR_OFFER_DECLINED);
    default:
      return t(S.GIFT_DEFAULT);
  }
}

export function premiumMonthsLabel(action: any, translate: (key: string) => string): string {
  const days = Number(action.days) || 0;
  const months = Math.max(1, Math.round(days / 30));
  return `${months} ${translate(S.GIFT_PREMIUM)}`;
}

export function GiftBubble({ m, documentUrl, documentProgress, documentSource }: {
  m: any;
  documentUrl?: string;
  documentProgress?: number;
  documentSource?: string;
}) {
  const action = m.action;
  const rawGiftDoc = giftArtworkDocument(action?.gift);
  const giftRefUnresolved = giftStickerIsEmptyRef(rawGiftDoc);

  const [resolvedGiftDoc, setResolvedGiftDoc] = useState<any>(null);
  useEffect(() => {
    if (!giftRefUnresolved) { setResolvedGiftDoc(null); return; }
    const onSticker = (e: Event) => {
      const detail = (e as CustomEvent).detail || {};
      if (String(detail.messageId) !== String(m.id)) return;
      if (detail.document && detail.document._ !== 'documentEmpty') setResolvedGiftDoc(detail.document);
    };
    window.addEventListener('tg-gift-sticker', onSticker);
    return () => window.removeEventListener('tg-gift-sticker', onSticker);
  }, [giftRefUnresolved, m.id]);

  const stickerDoc = giftRefUnresolved ? resolvedGiftDoc : rawGiftDoc;
  const isPremiumGift = action?._ === 'messageActionGiftPremium';
  const premiumDays = isPremiumGift ? Number(action.days) || 0 : 0;

  const wantsVisual = !!rawGiftDoc || isPremiumGift;

  const isTgs = isPremiumGift || (!!stickerDoc && (stickerDoc.mime_type || '').toLowerCase() === 'application/x-tgsticker');

  const rootRef = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [attachTick, setAttachTick] = useState(0);
  const premiumRequested = useRef(false);
  const askedGiftSticker = useRef('');
  const giftVideoRef = useRef<HTMLVideoElement | null>(null);

  const url = documentUrl || '';
  const progress = documentProgress ?? -1;
  const isLoading = wantsVisual && !url && progress >= 0 && progress < 100;
  const label = giftLabel(action);

  const handleRef = useCallback((el: HTMLDivElement | null) => {
    if (rootRef.current === el) return;
    rootRef.current = el;
    setAttachTick((t) => t + 1);
  }, []);

  useEffect(() => {
    if (!wantsVisual) return;
    const el = rootRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    return observeVisibility(el, 80, (v) => setPlaying(v));
  }, [attachTick, wantsVisual]);

  useEffect(() => {
    if (!wantsVisual || visible) return;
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
  }, [visible, attachTick, wantsVisual]);

  useEffect(() => {
    if (!visible || !wantsVisual || url) return;
    if (isPremiumGift) {
      if (premiumRequested.current) return;
      premiumRequested.current = true;
      window.dispatchEvent(new CustomEvent('tg-fetch-premium-gift', {
        detail: { messageId: m.id, days: premiumDays },
      }));
      return;
    }
    if (!stickerDoc) return;
    if (giftStickerIsEmptyRef(stickerDoc)) return;
    requestDocument(stickerDoc, m.id, 1, { tag: 'GiftBubble' });
  }, [visible, url, wantsVisual, isPremiumGift, premiumDays, stickerDoc, m.id]);

  const giftResolution = giftStickerResolution(m, action?.gift);
  useEffect(() => {
    if (!visible || !giftResolution) return;
    const key = giftResolution.slug + '/' + giftResolution.giftId;
    if (askedGiftSticker.current === key) return;
    askedGiftSticker.current = key;
    window.dispatchEvent(new CustomEvent('tg-fetch-gift-sticker', {
      detail: { messageId: m.id, slug: giftResolution.slug, giftId: giftResolution.giftId, documentId: giftResolution.documentId },
    }));
  }, [visible, giftResolution, m.id]);

  useEffect(() => {
    const video = giftVideoRef.current;
    if (!video) return;
    if (!playing) { video.pause(); return; }
    let retry: any = null;
    const start = () => {
      const p = video.play();
      if (p && typeof p.catch === 'function') p.catch(() => {
        if (retry == null) retry = setTimeout(start, 250);
      });
    };
    start();
    return () => { if (retry != null) clearTimeout(retry); };
  }, [playing, url]);

  const giftRenderId = 'gift-' + String(stickerDoc?.id || m.id);
  const giftFormat = mediaFormatFromDocument(stickerDoc, url);

  const isVideoSticker = !isTgs && !isPremiumGift && giftStickerIsVideo(stickerDoc);
  const giftThumb = buildDocumentThumb(stickerDoc);

  let visual: any;
  if (isTgs && url) {
    visual = <AnimatedSticker tgsUrl={url} renderId={giftRenderId} size={100} noPlay={!playing} />;
  } else if (!isTgs && url && isVideoSticker) {
    visual = <video ref={giftVideoRef} src={url} loop muted playsinline preload="auto" style={{ width: 100, height: 100, objectFit: 'contain' }} />;
  } else if (!isTgs && url) {
    visual = <img src={url} style={{ width: 100, height: 100, objectFit: 'contain' }} />;
  } else if (giftThumb?.url) {
    visual = <img src={giftThumb.url} style={{ width: 100, height: 100, objectFit: 'contain' }} />;
  } else if (isLoading) {
    visual = <span>🎁 {t(S.GIFT_LOADING)}</span>;
  } else {
    visual = <span>🎁 {label}</span>;
  }

  return (
    <div class="tgui-service-msg" ref={handleRef}>
      {visual}
      {}
      {stickerDoc ? <MediaSourceBadge source={resolveMediaSource(url, documentSource || UNKNOWN_SOURCE)} variant="dot" format={giftFormat.format} formatDetail={giftFormat.detail} loading={false} /> : null}
      {wantsVisual && isTgs && url ? <span class="tgui-gift-label">🎁 {label}</span> : null}
    </div>
  );
}
