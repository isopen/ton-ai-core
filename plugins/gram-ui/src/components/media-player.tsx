import { getLogger } from '@ton-ai/gram-debug';
import { h, Fragment } from '@ton-ai/atom/jsx-runtime';
import { Checkmark } from './checkmark.js';
import { buildDocumentThumb, isAnimatedMedia } from '../utils.js';
import { GifPlayer } from './gif-player.js';
import { MediaCaption } from './media-caption.js';
import { MediaSourceBadge } from './media-source-badge.js';
import { MediaDownloadButton } from './media-download-button.js';
import { UNKNOWN_SOURCE, mediaFormatFromDocument, resolveMediaSource } from './emoji-source.js';
import { requestDocument } from './media-source.js';
import { VideoPlayer } from './video-player.js';
import { Spinner } from '../primitives/spinner.js';
import type { MediaViewerItem } from './media-viewer.js';

const log = getLogger('gram-ui');

interface MediaPlayerProps {
  m: any;
  timeStr: string;
  out: boolean;
  status: 'pending' | 'sent' | 'delivered' | 'read';
  documentUrls: Record<number, string>;
  documentProgress?: Record<number, number>;
  documentSources?: Record<number, string>;
  sameSenderPrev?: boolean;
  sameSenderNext?: boolean;
  maxWidth?: number;
  onOpenViewer?: (item: MediaViewerItem) => void;
}

export function MediaPlayer(props: MediaPlayerProps) {
  const { m, timeStr, out, status, documentUrls, documentProgress, documentSources, sameSenderPrev, sameSenderNext, maxWidth = 320, onOpenViewer } = props;
  const doc = m.media?.document;
  const url = documentUrls[m.id] || '';
  const progress = documentProgress?.[m.id] ?? -1;
  const isLoading = !url && progress >= 0 && progress < 100;
  const animated = isAnimatedMedia(m.media);

  if (animated && doc) {
    const cls = 'MessageBubble MessageBubble_media'
      + (out ? ' MessageBubble_out' : ' MessageBubble_in')
      + (sameSenderPrev ? ' MessageBubble_group_prev' : '')
      + (sameSenderNext ? ' MessageBubble_group_next' : '');
    const attrs: any[] = doc.attributes || [];
    const videoAttr = attrs.find((a: any) => a._ === 'documentAttributeVideo');
    const videoW = videoAttr?.w || doc.w || 0;
    const videoH = videoAttr?.h || doc.h || 0;
    const displayW = videoW ? Math.min(videoW, maxWidth) : 0;
    const displayH = videoH && videoW ? Math.round(videoH * (displayW / videoW)) : 0;
    const containerStyle = displayW && displayH ? `width:${displayW}px;height:${displayH}px` : displayW ? `width:${displayW}px` : '';
    const captionStyle = displayW ? `width:${displayW}px` : '';
    return (
      <div class={cls}>
        <div class="tgui-media-container" style={containerStyle}>
          <GifPlayer m={m} documentUrls={documentUrls} documentProgress={documentProgress} documentSources={documentSources} maxWidth={maxWidth} onOpenViewer={onOpenViewer} />
          {!m.message ? (
            <div class="MessageBubble__meta MessageBubble__meta_overlay">
              <span class="MessageBubble__time">{timeStr}</span>
              {out ? <Checkmark status={status} className="MessageBubble__status" /> : null}
            </div>
          ) : null}
        </div>
        <div style={captionStyle}>
          <MediaCaption text={m.message} entities={m.entities} documentUrls={documentUrls} documentSources={documentSources} timeStr={timeStr} out={out} status={status} />
        </div>
      </div>
    );
  }

  const attrs: any[] = doc?.attributes || [];
  const videoAttr = attrs.find((a: any) => a._ === 'documentAttributeVideo');
  const thumb = buildDocumentThumb(doc);
  const videoW = videoAttr?.w || doc?.w || 0;
  const videoH = videoAttr?.h || doc?.h || 0;
  const displayW = videoW ? Math.min(videoW, 320) : 0;
  const displayH = videoH && videoW ? Math.round(videoH * (displayW / videoW)) : 0;

  const triggerDownload = () => {
    if (url) return;
    requestDocument(doc, m.id, 1, { tag: 'MediaPlayer' });
  };

  let cls = 'MessageBubble MessageBubble_media';
  cls += out ? ' MessageBubble_out' : ' MessageBubble_in';
  if (sameSenderPrev) cls += ' MessageBubble_group_prev';
  if (sameSenderNext) cls += ' MessageBubble_group_next';

  if (!doc) {
    return (
      <div class={cls}>
        <div class="tgui-media-placeholder">{m.message || ''}</div>
      </div>
    );
  }

  const containerStyle = displayW && displayH ? `width:${displayW}px;height:${displayH}px` : displayW ? `width:${displayW}px` : '';

  const cacheSource = documentSources?.[m.id];
  const mediaFormat = mediaFormatFromDocument(doc, url);

  return (
    <div class={cls} style={containerStyle}>
      <div class="tgui-media-container" style={containerStyle}>
        {url ? (
          <>
          <VideoPlayer variant="chat"
            src={url}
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
            {thumb?.url ? (
              <img class="tgui-media-thumb" src={thumb.url} alt="" />
            ) : (
              <div class="tgui-media-placeholder">
                <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <polygon points="23 7 16 12 23 17 23 7"/><rect x="1" y="5" width="15" height="14" rx="2" ry="2"/>
                </svg>
              </div>
            )}
            {isLoading ? (
              <div class="VideoPlayer__loader" aria-hidden="true"><Spinner /></div>
            ) : (
              <div class="tgui-media-play-overlay">
                <svg width="48" height="48" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M8 5v14l11-7z"/>
                </svg>
              </div>
            )}
          </div>
        )}
        <div class="MessageBubble__meta MessageBubble__meta_overlay">
          <span class="MessageBubble__time">{timeStr}</span>
          {out ? <Checkmark status={status} className="MessageBubble__status" /> : null}
        </div>
      </div>
      <MediaCaption text={m.message} entities={m.entities} documentUrls={documentUrls} documentSources={documentSources} timeStr={timeStr} out={out} status={status} />
    </div>
  );
}
