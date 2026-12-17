import { getLogger } from '@ton-ai/gram-debug';
import { h, Fragment } from '@ton-ai/atom/jsx-runtime';
import { buildDocumentThumb, isAnimatedMedia } from '../utils.js';
import { GifPlayer } from './gif-player.js';
import { MediaCaption } from './media-caption.js';
import { MediaSourceBadge } from './media-source-badge.js';
import { MediaDownloadButton } from './media-download-button.js';
import { UNKNOWN_SOURCE, mediaFormatFromDocument, resolveMediaSource } from './emoji-source.js';
import { requestDocument } from './media-source.js';
import { VideoPlayer } from './video-player.js';
import { VideoPreview } from './video-preview.js';
import { Spinner } from '../primitives/spinner.js';
import { MessageMeta, MessageBubbleSurface, type MessageDeliveryStatus } from './message-shell.js';
import type { MediaViewerItem } from './media-viewer.js';

const log = getLogger('gram-ui');

interface MediaPlayerProps {
  m: any;
  timeStr: string;
  out: boolean;
  status: MessageDeliveryStatus;
  documentUrls: Record<number, string>;
  documentProgress?: Record<number, number>;
  documentSources?: Record<number | string, string>;
  sameSenderPrev?: boolean;
  sameSenderNext?: boolean;
  maxWidth?: number;
  onOpenViewer?: (item: MediaViewerItem) => void;
  views?: number;
}

function mediaPlayerDims(m: any, maxWidth: number): { displayW: number; displayH: number; containerStyle: string } {
  const doc = m.media?.document;
  const attrs: any[] = doc?.attributes || [];
  const videoAttr = attrs.find((a: any) => a._ === 'documentAttributeVideo');
  const videoW = videoAttr?.w || doc?.w || 0;
  const videoH = videoAttr?.h || doc?.h || 0;
  const displayW = videoW ? Math.min(videoW, maxWidth) : 0;
  const displayH = videoH && videoW ? Math.round(videoH * (displayW / videoW)) : 0;
  const containerStyle = displayW && displayH ? `width:${displayW}px;height:${displayH}px` : displayW ? `width:${displayW}px` : '';
  return { displayW, displayH, containerStyle };
}

export function mediaPlayerBubbleStyle(m: any, maxWidth = 320): string | undefined {
  if (isAnimatedMedia(m.media)) return undefined;
  const doc = m.media?.document;
  if (!doc) return undefined;
  const { containerStyle } = mediaPlayerDims(m, maxWidth);
  return containerStyle || undefined;
}

export function MediaPlayerBody(props: MediaPlayerProps) {
  const { m, timeStr, out, status, documentUrls, documentProgress, documentSources, maxWidth = 320, onOpenViewer, views } = props;
  const doc = m.media?.document;
  const url = documentUrls[m.id] || '';
  const progress = documentProgress?.[m.id] ?? -1;
  const isLoading = !url && progress >= 0 && progress < 100;
  const animated = isAnimatedMedia(m.media);

  if (animated && doc) {
    const attrs: any[] = doc.attributes || [];
    const videoAttr = attrs.find((a: any) => a._ === 'documentAttributeVideo');
    const videoW = videoAttr?.w || doc.w || 0;
    const videoH = videoAttr?.h || doc.h || 0;
    const displayW = videoW ? Math.min(videoW, maxWidth) : 0;
    const displayH = videoH && videoW ? Math.round(videoH * (displayW / videoW)) : 0;
    const containerStyle = displayW && displayH ? `width:${displayW}px;height:${displayH}px` : displayW ? `width:${displayW}px` : '';
    const captionStyle = displayW ? `width:${displayW}px` : '';
    return (
      <Fragment>
        <div class="tgui-media-container" style={containerStyle}>
          <GifPlayer m={m} documentUrls={documentUrls} documentProgress={documentProgress} documentSources={documentSources} maxWidth={maxWidth} onOpenViewer={onOpenViewer} />
          {!m.message ? (
            <MessageMeta overlay time={timeStr} out={out} status={status} views={views} />
          ) : null}
        </div>
        <div style={captionStyle}>
          <MediaCaption text={m.message} entities={m.entities} documentUrls={documentUrls} documentSources={documentSources} timeStr={timeStr} out={out} status={status} views={views} />
        </div>
      </Fragment>
    );
  }

  const triggerDownload = () => {
    if (url) return;
    requestDocument(doc, m.id, 1, { tag: 'MediaPlayer' });
  };

  if (!doc) {
    return <div class="tgui-media-placeholder">{m.message || ''}</div>;
  }

  const { containerStyle } = mediaPlayerDims(m, 320);
  const cacheSource = documentSources?.[m.id];
  const mediaFormat = mediaFormatFromDocument(doc, url);
  const thumb = buildDocumentThumb(doc);
  const attrs: any[] = doc?.attributes || [];
  const videoAttr = attrs.find((a: any) => a._ === 'documentAttributeVideo');

  return (
    <Fragment>
      <div class="tgui-media-container" style={containerStyle}>
        {url ? (
          <>
            <VideoPlayer variant="chat"
              src={url}
              posterUrl={thumb?.url || undefined}
              allowMutedFallback
              preload="auto"
              showControls
              showVolume
              className="tgui-media-video"
              onPlaybackFailed={(reason: string) => {
                log.error('[MediaPlayer] video failed reason=' + reason + ' messageId=' + m.id + ' src=' + String(url).slice(0, 60));
                try { window.dispatchEvent(new CustomEvent('tg-media-stream-failed', { detail: { messageId: m.id, documentId: doc?.id } })); } catch {}
                requestDocument(doc, m.id, 2, { tag: 'MediaPlayer' });
              }}
            />
            <div class="tgui-media-controls">
              <MediaSourceBadge source={resolveMediaSource(url, cacheSource || UNKNOWN_SOURCE)} absolute={false} format={mediaFormat.format} formatDetail={mediaFormat.detail} loading={false} />
              <MediaDownloadButton url={url} document={doc} format={mediaFormat.format} fallbackName="video" />
            </div>
          </>
        ) : (
          <div class="tgui-media-preview" style={containerStyle} onClick={isLoading ? undefined : triggerDownload}>
            <VideoPreview
              posterUrl={thumb?.url || undefined}
              duration={videoAttr?.duration || doc?.duration || 0}
              showPlay={!isLoading}
              className="tgui-media-preview__video"
            />
            {isLoading ? (
              <div class="VideoPlayer__loader" aria-hidden="true"><Spinner /></div>
            ) : null}
          </div>
        )}
        <MessageMeta overlay time={timeStr} out={out} status={status} views={views} />
      </div>
      <MediaCaption text={m.message} entities={m.entities} documentUrls={documentUrls} documentSources={documentSources} timeStr={timeStr} out={out} status={status} views={views} />
    </Fragment>
  );
}

export function MediaPlayer(props: MediaPlayerProps) {
  const { m, out, sameSenderPrev, sameSenderNext, maxWidth = 320 } = props;
  return (
    <MessageBubbleSurface
      out={out}
      sameSenderPrev={sameSenderPrev}
      sameSenderNext={sameSenderNext}
      bubble={{ base: 'MessageBubble MessageBubble_media', style: mediaPlayerBubbleStyle(m, maxWidth) }}
    >
      <MediaPlayerBody {...props} />
    </MessageBubbleSurface>
  );
}
