import { h, Fragment } from '@ton-ai/atom/jsx-runtime';
import { useEffect, useRef, useState, useDomEvent } from '@ton-ai/atom/hooks';
import { buildDocumentThumb } from '../utils.js';
import { MediaSourceBadge } from './media-source-badge.js';
import { MediaDownloadButton } from './media-download-button.js';
import { UNKNOWN_SOURCE, mediaFormatFromDocument, resolveMediaSource } from './emoji-source.js';
import { requestDocument } from './media-source.js';
import { VideoPlayer } from './video-player.js';
import { VideoPreview } from './video-preview.js';
import { Spinner } from '../primitives/spinner.js';
import type { MediaViewerItem } from './media-viewer.js';
import type { ImageSpec } from '../types.js';

interface GifPlayerProps {
  m: any;
  documentUrls: Record<number, string>;
  documentProgress?: Record<number, number>;
  documentSources?: Record<number, string>;
  maxWidth?: number;
  onOpenViewer?: (item: MediaViewerItem) => void;
}

export function GifPlayer(props: GifPlayerProps) {
  const { m, documentUrls, documentProgress, documentSources, maxWidth = 320, onOpenViewer } = props;
  const cacheSource = documentSources?.[m.id];
  const doc = m.media?.document;
  const url = documentUrls[m.id] || '';
  const mediaFormat = mediaFormatFromDocument(doc, url);
  const progress = documentProgress?.[m.id] ?? -1;
  const isLoading = !url && progress >= 0 && progress < 100;
  const thumb = buildDocumentThumb(doc);
  const mime = (doc?.mime_type || '').toLowerCase();
  const isVideoGif = mime.startsWith('video/');

  const attrs: any[] = doc?.attributes || [];
  const videoAttr = attrs.find((a: any) => a._ === 'documentAttributeVideo');
  const videoW = videoAttr?.w || doc?.w || 0;
  const videoH = videoAttr?.h || doc?.h || 0;
  const displayW = videoW ? Math.min(videoW, maxWidth) : 0;
  const displayH = videoH && videoW ? Math.round(videoH * (displayW / videoW)) : 0;
  const containerStyle = displayW && displayH ? `width:${displayW}px;height:${displayH}px` : displayW ? `width:${displayW}px` : '';

  const wrapRef = useRef<HTMLDivElement | null>(null);
  const obsRef = useRef<IntersectionObserver | null>(null);
  const visibleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wasPlayingRef = useRef(false);
  const playingRef = useRef(false);
  const [pausedIntent, setPausedIntent] = useState(false);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        if (wasPlayingRef.current) setPausedIntent(false);
        wasPlayingRef.current = false;
      } else if (playingRef.current) {
        wasPlayingRef.current = true;
        setPausedIntent(true);
      }
    }, { rootMargin: '150px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const onVis = () => {
    if (document.visibilityState === 'hidden') {
      if (playingRef.current) {
        wasPlayingRef.current = true;
        setPausedIntent(true);
      }
    } else if (wasPlayingRef.current) {
      wasPlayingRef.current = false;
      setPausedIntent(false);
    }
  };
  useDomEvent(document, 'visibilitychange', onVis, []);

  const triggerDownload = () => {
    if (url) return;
    requestDocument(doc, m.id, 1, { tag: 'GifPlayer' });
  };

  useEffect(() => {
    if (!doc || url) return;
    const timer = setTimeout(() => {
      const el = document.getElementById(`msg-${m.id}`);
      if (!el) { triggerDownload(); return; }
      const obs = new IntersectionObserver(([entry]) => {
        if (entry.isIntersecting) {
          if (visibleTimerRef.current) return;
          visibleTimerRef.current = setTimeout(() => {
            visibleTimerRef.current = null;
            obs.disconnect();
            triggerDownload();
          }, 200);
        } else if (visibleTimerRef.current) {
          clearTimeout(visibleTimerRef.current);
          visibleTimerRef.current = null;
        }
      }, { rootMargin: '200px' });
      obsRef.current = obs;
      obs.observe(el);
    }, 0);
    return () => {
      clearTimeout(timer);
      if (visibleTimerRef.current) {
        clearTimeout(visibleTimerRef.current);
        visibleTimerRef.current = null;
      }
      if (obsRef.current) {
        obsRef.current.disconnect();
        obsRef.current = null;
      }
    };
  }, [doc, url, m.id]);

  const handleClick = () => {
    if (onOpenViewer) {
      onOpenViewer({ kind: 'video', m, thumbUrl: thumb?.url || '' });
      return;
    }
    setPausedIntent((p) => !p);
  };

  const handleImageClick = () => {
    if (!onOpenViewer || !url) return;
    const source = { url, width: videoW || 0, height: videoH || 0 };
    const image: ImageSpec = { id: 'gif:' + String(m.id), thumbnail: source, medium: source, original: source, width: videoW || 0, height: videoH || 0, maxSizeDownloaded: true };
    onOpenViewer({ kind: 'photo', m, image });
  };

  return (
    <div ref={wrapRef} class="tgui-media-gif-wrapper" style={containerStyle}>
      {url ? (
        <>
          {isVideoGif ? (
            <VideoPlayer
              src={url}
              posterUrl={thumb?.url || undefined}
              paused={pausedIntent}
              muted
              loop
              preload="auto"
              className={'tgui-media-video tgui-media-gif' + (onOpenViewer ? ' tgui-media-gif_viewer' : '')}
              onClick={handleClick}
              onPlayingChange={(playing: boolean) => { playingRef.current = playing; }}
              onPlaybackFailed={() => setPausedIntent(true)}
            />
          ) : (
            <img
              class={'tgui-media-gif' + (onOpenViewer ? ' tgui-media-gif_viewer' : '')}
              src={url}
              alt="GIF"
              onClick={onOpenViewer ? handleImageClick : undefined}
            />
          )}
          <div class="tgui-media-controls">
            <MediaSourceBadge source={resolveMediaSource(url, cacheSource || UNKNOWN_SOURCE)} absolute={false} format={mediaFormat.format} formatDetail={mediaFormat.detail} loading={false} />
            {isVideoGif ? <MediaDownloadButton url={url} document={doc} format={mediaFormat.format} fallbackName="animation" /> : null}
          </div>
        </>
      ) : (
        <div class="tgui-media-preview tgui-media-preview_loading" style={containerStyle} onClick={isLoading ? undefined : triggerDownload}>
          <VideoPreview posterUrl={thumb?.url || undefined} showPlay={false} />
          <div class="VideoPlayer__loader" aria-hidden="true"><Spinner /></div>
        </div>
      )}
    </div>
  );
}
