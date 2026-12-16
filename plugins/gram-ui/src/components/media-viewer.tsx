import { h, Fragment } from '@ton-ai/atom/jsx-runtime';
import { t, S } from '@ton-ai/gram-lang';
import { useState, useEffect, useRef, useDomEvent } from '@ton-ai/atom/hooks';
import type { ImageSpec } from '../types.js';
import { buildImageSpec, VIEWER_PHOTO_PRIO, getPhotoQuality } from './photo-spec.js';
import { requestPhoto, requestDocument } from './media-source.js';
import { VideoPlayer } from './video-player.js';
import { VideoPreview } from './video-preview.js';
import { MediaSourceBadge } from './media-source-badge.js';
import { MediaDownloadButton } from './media-download-button.js';
import { UNKNOWN_SOURCE, mediaFormatFromDocument, mediaFormatFromPhoto, mediaFormatFromUrl, resolveMediaSource } from './emoji-source.js';
import { Spinner } from '../primitives/spinner.js';

export interface MediaViewerPhotoItem {
  kind: 'photo';
  m: any;
  image: ImageSpec;
}

export interface MediaViewerVideoItem {
  kind: 'video';
  m: any;
  thumbUrl: string;
}

export interface MediaViewerWallpaperItem {
  kind: 'wallpaper';
  content: any;
}

export type MediaViewerItem = MediaViewerPhotoItem | MediaViewerVideoItem | MediaViewerWallpaperItem;

function photoKeyOf(image: ImageSpec | null): string {
  if (!image) return '';
  return image.id + '|' +
    (image.original?.url || '') + '|' +
    (image.medium?.url || '') + '|' +
    (image.thumbnail?.url || '');
}

function preloadImage(url: string, signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new DOMException('Aborted'));
    const img = new window.Image();
    img.onload = () => resolve(url);
    img.onerror = () => reject(new Error('Failed'));
    signal.addEventListener('abort', () => {
      img.onload = null;
      img.onerror = null;
      reject(new DOMException('Aborted'));
    }, { once: true });
    img.src = url;
  });
}

export function MediaViewer({
  items,
  index,
  documentUrls,
  photoSources,
  documentSources,
  getMessage,
  onClose,
  onNavigate,
}: {
  items: MediaViewerItem[];
  index: number;
  documentUrls?: Record<number | string, string>;
  photoSources?: Record<number | string, string>;
  documentSources?: Record<number | string, string>;
  getMessage?: (messageId: number) => any | null;
  onClose: () => void;
  onNavigate?: (index: number) => void;
}) {
  const item = items[index] || null;
  const isPhoto = item?.kind === 'photo';
  const isVideo = item?.kind === 'video';
  const isWallpaper = item?.kind === 'wallpaper';
  const image = isPhoto && item ? item.image : null;
  const videoMessage = isVideo && item ? (item as MediaViewerVideoItem).m : null;
  const videoUrl = videoMessage ? (documentUrls?.[videoMessage.id] || '') : '';

  if (!(window as any).__MV_BUILD__) (window as any).__MV_BUILD__ = 'mv3-hqgate';

  const liveM = isPhoto && item && getMessage
    ? getMessage(Number(item.m?.id) || Number(item.image?.id))
    : null;
  const liveImage = liveM && liveM.media?.photo ? buildImageSpec(liveM) : image;
  const activeImage = liveImage || image;
  const activeKey = isPhoto ? photoKeyOf(activeImage) : '';

  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [videoReady, setVideoReady] = useState(false);

  const quality = getPhotoQuality();
  const hqReady = !!activeImage && activeImage.maxSizeDownloaded !== false;

  const [hqGraceExpired, setHqGraceExpired] = useState(false);
  useEffect(() => {
    setHqGraceExpired(false);
    if (hqReady || quality !== 'max') return;
    const t = setTimeout(() => setHqGraceExpired(true), 4000);
    return () => clearTimeout(t);
  }, [hqReady, quality, activeImage?.id]);
  const bestSrc = (() => {
    if (!activeImage) return '';
    const im = activeImage;
    if (quality === 'min') return im.thumbnail?.url || im.medium?.url || im.original?.url || '';
    if (quality === 'medium') return im.medium?.url || im.thumbnail?.url || im.original?.url || '';
    return im.original?.url || im.medium?.url || im.thumbnail?.url || '';
  })();
  const showFrame = quality !== 'max'
    ? !!bestSrc
    : (hqReady || (hqGraceExpired && !!bestSrc));

  const dragRef = useRef({ startX: 0, startY: 0, offX: 0, offY: 0 });
  const touchRef = useRef<{ x: number; y: number } | null>(null);

  const requestedFullRef = useRef<number>(0);
  useEffect(() => {
    if (!isPhoto || !activeImage) return;
    const pid = Number(activeImage.id);
    if (requestedFullRef.current === pid) return;
    const livePhoto = liveM?.media?.photo;
    if (!livePhoto) return;
    const need = requestPhoto(livePhoto, Number(liveM.id), { prio: VIEWER_PHOTO_PRIO, largest: true, ctx: 'viewer', force: true, tag: 'MediaViewer' });
    if (need) {
      requestedFullRef.current = pid;
    } else {
      requestedFullRef.current = pid;
    }
  }, [isPhoto, activeImage?.id, activeKey]);

  const handler = (e: KeyboardEvent) => {
    if (e.key === 'Escape') onClose();
    if (e.key === 'ArrowLeft' && index > 0 && onNavigate) onNavigate(index - 1);
    if (e.key === 'ArrowRight' && index < items.length - 1 && onNavigate) onNavigate(index + 1);
  };
  useDomEvent(window, 'keydown', handler, [index, items.length, onClose, onNavigate]);

  useEffect(() => {
    setScale(1);
    setOffset({ x: 0, y: 0 });
  }, [isPhoto ? (activeImage?.id || image?.id) : item && item.kind === 'video' ? (item as any).m?.id : undefined]);

  useEffect(() => {
    setVideoReady(false);
  }, [videoMessage?.id, videoUrl]);

  function handleWheel(e: WheelEvent) {
    if (scale <= 1) return;
    e.preventDefault();
    const delta = e.deltaY < 0 ? 0.25 : -0.25;
    setScale(s => Math.max(1, Math.min(5, s + delta)));
  }

  function handleMouseDown(e: MouseEvent) {
    if (scale <= 1) return;
    setIsDragging(true);
    dragRef.current = { startX: e.clientX, startY: e.clientY, offX: offset.x, offY: offset.y };
  }

  function handleMouseMove(e: MouseEvent) {
    if (!isDragging) return;
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    setOffset({ x: dragRef.current.offX + dx, y: dragRef.current.offY + dy });
  }

  function handleMouseUp() {
    setIsDragging(false);
  }

  function handleTouchStart(e: TouchEvent) {
    touchRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
  }

  function handleTouchEnd(e: TouchEvent) {
    if (touchRef.current == null) return;
    const dx = e.changedTouches[0].clientX - touchRef.current.x;
    const dy = e.changedTouches[0].clientY - touchRef.current.y;
    touchRef.current = null;
    if (Math.abs(dx) < 60 || Math.abs(dy) > Math.abs(dx)) return;
    if (dx < 0 && index < items.length - 1 && onNavigate) onNavigate(index + 1);
    if (dx > 0 && index > 0 && onNavigate) onNavigate(index - 1);
  }

  function handleDoubleClick(e: MouseEvent) {
    if (scale > 1) {
      setScale(1);
      setOffset({ x: 0, y: 0 });
    } else {
      setScale(2);
    }
  }

  function handleBackdropClick() {
    onClose();
  }

  if (!item) return null;

  let badgeSource = '';
  let badgeFormat = '';
  let badgeDetail = '';
  let badgeLoading: boolean | undefined;
  if (isPhoto && activeImage) {
    const photoMessage = liveM || item.m;
    const photoId = photoMessage?.id;
    const photoUrl = bestSrc || activeImage.original?.url || activeImage.medium?.url || activeImage.thumbnail?.url || '';
    const trackedSource = photoId != null ? (photoSources?.[photoId] || documentSources?.[photoId]) : undefined;
    const messageMedia = photoMessage?.media;
    const doc = messageMedia?.document || messageMedia?.attached_media?.document;
    const photo = messageMedia?.photo || messageMedia?.attached_media?.photo || item.m?.media?.photo || liveM?.media?.photo;
    const formatted = doc
      ? mediaFormatFromDocument(doc, photoUrl)
      : photo
        ? mediaFormatFromPhoto(photo, photoUrl)
        : mediaFormatFromUrl(photoUrl);
    badgeSource = resolveMediaSource(photoUrl, trackedSource, UNKNOWN_SOURCE);
    badgeFormat = formatted.format;
    badgeDetail = formatted.detail;
    badgeLoading = !(showFrame && photoUrl);
  } else if (isVideo && videoMessage) {
    const trackedSource = videoMessage.id != null ? documentSources?.[videoMessage.id] : undefined;
    const formatted = mediaFormatFromDocument(videoMessage.media?.document, videoUrl);
    badgeSource = resolveMediaSource(videoUrl, trackedSource, UNKNOWN_SOURCE);
    badgeFormat = formatted.format;
    badgeDetail = formatted.detail;
    badgeLoading = !videoUrl || !videoReady;
  }

  const canPrev = index > 0;
  const canNext = index < items.length - 1;
  const cursor = isDragging ? 'grabbing' : scale > 1 ? 'grab' : '';

  const navProps = (delta: number, disabled: boolean) =>
    disabled
      ? {}
      : { onClick: (e: MouseEvent) => { e.stopPropagation(); onNavigate?.(index + delta); } };

  return (
    <div class="MediaViewer" role="dialog" aria-modal="true" onTouchStart={handleTouchStart} onTouchEnd={handleTouchEnd}>
      <div class="MediaViewer__backdrop" onClick={handleBackdropClick} />
      <div class="MediaViewer__controls">
        {badgeSource ? (
          <MediaSourceBadge
            source={badgeSource}
            absolute={false}
            className="MediaViewer__sourceBadge"
            format={badgeFormat || undefined}
            formatDetail={badgeDetail || undefined}
            loading={badgeLoading}
          />
        ) : null}
        {isVideo && videoMessage ? (
          <MediaDownloadButton
            url={videoUrl}
            document={videoMessage.media?.document}
            format={badgeFormat || undefined}
            fallbackName="video"
            className="MediaViewer__download"
          />
        ) : null}
      </div>
      {items.length > 1 ? (
        <span class="MediaViewer__counter">{index + 1} / {items.length}</span>
      ) : null}
      {items.length > 1 ? (
        <>
          <button
            type="button"
            class={'MediaViewer__nav MediaViewer__nav_prev' + (canPrev ? '' : ' MediaViewer__nav_disabled')}
            aria-label={t(S.VIEWER_PREV)}
            {...navProps(-1, !canPrev)}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7" /></svg>
          </button>
          <button
            type="button"
            class={'MediaViewer__nav MediaViewer__nav_next' + (canNext ? '' : ' MediaViewer__nav_disabled')}
            aria-label={t(S.VIEWER_NEXT)}
            {...navProps(1, !canNext)}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 5l7 7-7 7" /></svg>
          </button>
        </>
      ) : null}
      {isPhoto ? (
        <div
          class={'MediaViewer__container' + (cursor ? ' MediaViewer__container_' + cursor : '')}
          onWheel={handleWheel}
          onMouseDown={handleMouseDown}
          onMouseMove={handleMouseMove}
          onMouseUp={handleMouseUp}
          onDblClick={handleDoubleClick}
        >
          {showFrame && bestSrc ? (
            <img
              class="MediaViewer__img MediaViewer__img_loaded"
              src={bestSrc}
              style={`transform: translate(${offset.x}px, ${offset.y}px) scale(${scale})`}
            />
          ) : (
            <div class="MediaViewer__spinner" />
          )}
        </div>
      ) : isWallpaper ? (
        <div class="MediaViewer__container">
          {(item as MediaViewerWallpaperItem).content}
        </div>
      ) : (
        <VideoViewerContent item={item as MediaViewerVideoItem} documentUrls={documentUrls} onReady={() => setVideoReady(true)} />
      )}
    </div>
  );
}

function VideoViewerContent({ item, documentUrls, onReady }: { item: MediaViewerVideoItem; documentUrls?: Record<number | string, string>; onReady?: () => void }) {
  const m = item.m;
  const url = documentUrls?.[m.id] || '';
  const requestedRef = useRef(false);
  const [broken, setBroken] = useState(false);

  useEffect(() => {
    setBroken(false);
  }, [url]);

  useEffect(() => {
    if (!url && !requestedRef.current) {
      requestedRef.current = true;
      requestDocument(m.media?.document, m.id, 0, { ctx: 'viewer', tag: 'MediaViewer' });
    }
  }, [url, m]);

  const fail = () => {
    setBroken(true);
    try { window.dispatchEvent(new CustomEvent('tg-media-stream-failed', { detail: { messageId: m.id, documentId: m.media?.document?.id } })); } catch {}
    requestDocument(m.media?.document, m.id, 2, { tag: 'MediaViewer' });
  };

  return (
    <div class="MediaViewer__container">
      {!url && item.thumbUrl ? (
        <VideoPreview posterUrl={item.thumbUrl} showPlay={false} className="MediaViewer__preview" />
      ) : null}
      {url && !broken ? (
        <VideoPlayer variant="fullscreen"
          src={url}
          posterUrl={item.thumbUrl || undefined}
          allowMutedFallback
          loop
          preload="auto"
          showControls
          showVolume
          className="MediaViewer__video"
          onReady={onReady}
          onPlaybackFailed={fail}
        />
      ) : (
        <Spinner />
      )}
    </div>
  );
}
