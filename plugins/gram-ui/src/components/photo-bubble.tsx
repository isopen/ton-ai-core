import { h, Fragment } from '@ton-ai/atom/jsx-runtime';
import { useEffect, useRef } from '@ton-ai/atom/hooks';
import { t, S } from '@ton-ai/gram-lang';
import { getLogger, isEnabled } from '@ton-ai/gram-debug';
import type { ImageSpec } from '../types.js';
import { Image } from '../primitives/image.js';
import { PhotoLoader } from './photo-loader.js';
import { MediaSourceBadge } from './media-source-badge.js';
import { MediaCaption } from './media-caption.js';
import { MessageMeta, MessageBubbleSurface, type MessageDeliveryStatus } from './message-shell.js';
import { buildImageSpec } from './photo-spec.js';
import { photoAvailability, requestPhoto } from './media-source.js';
import { UNKNOWN_SOURCE, mediaFormatFromPhoto, resolveMediaSource } from './emoji-source.js';

const photoLog = getLogger('gram-ui:photo');

function toFileSize(bytes?: number): string {
  if (!bytes) return '';
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1048576) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / 1048576).toFixed(1) + ' MB';
}

export function photoBubbleWidth(m: any): number {
  const imgSpec = buildImageSpec(m);
  return imgSpec ? Math.min(imgSpec.width || 320, 320) : 0;
}

export interface PhotoContentProps {
  m: any;
  timeStr: string;
  out: boolean;
  status: MessageDeliveryStatus;
  sameSenderPrev?: boolean;
  sameSenderNext?: boolean;
  cacheSource?: string;
  entities?: any[];
  documentUrls?: Record<number, string>;
  documentSources?: Record<number | string, string>;
  onOpenPhoto?: (image: ImageSpec, index: number) => void;
  views?: number;
}

export function PhotoContent({ m, timeStr, out, status, cacheSource, entities, documentUrls, documentSources, onOpenPhoto, views }: PhotoContentProps) {
  const imgSpec = buildImageSpec(m);
  if (imgSpec) {
    const sz = (m.media?.photo?.sizes || []).map((x: any) => {
      const w = x.w || x.width || 0; const hh = x.h || x.height || 0;
      return (x.type || x._ || '?') + ':' + w + 'x' + hh + (x.url || x.src ? '+' : '');
    }).join(' ');
    photoLog.info('[PhotoBubble] spec msg=' + m.id, 'declared:', imgSpec.width + 'x' + imgSpec.height, 'sizes:', sz || '-');
  }
  if (isEnabled('gram-ui:photo')) {
    if (imgSpec) {
      photoLog.info('[PhotoBubble] render', m.id, 'sizes:', m.media?.photo?.sizes?.length, 'hasUrls:', { thumb: !!imgSpec.thumbnail?.url, medium: !!imgSpec.medium?.url, original: !!imgSpec.original?.url });
    } else {
      photoLog.info('[PhotoBubble] render', m.id, 'imgSpec: null');
    }
  }

  const imgWidth = imgSpec ? Math.min(imgSpec.width || 320, 320) : 0;
  const photoUrl = imgSpec?.original?.url || imgSpec?.medium?.url || imgSpec?.thumbnail?.url || '';
  const photoFormat = mediaFormatFromPhoto(m.media?.photo, photoUrl);

  const photoSizes = m.media?.photo?.sizes;
  const { hasAnyUrl } = photoAvailability(m.media?.photo);
  if (isEnabled('gram-ui:photo')) {
    photoLog.info('[PhotoBubble] render', m.id, 'photoSizes:', Array.isArray(photoSizes) ? photoSizes.length : photoSizes, 'hasAnyUrl:', hasAnyUrl, 'imgSpec urls:', imgSpec ? { t: !!imgSpec.thumbnail?.url, m: !!imgSpec.medium?.url, o: !!imgSpec.original?.url } : 'null');
  }

  const obsRef = useRef<IntersectionObserver | null>(null);
  useEffect(() => {
    const timer = setTimeout(() => {
      const el = document.getElementById(`msg-${m.id}`);
      if (!el) {
        photoLog.info('[PhotoBubble] NO ELEMENT msg-' + m.id);
        requestPhoto(m.media?.photo, m.id, { tag: 'PhotoBubble' });
        return;
      }
      const obs = new IntersectionObserver(([entry]) => {
        if (entry.isIntersecting) {
          requestPhoto(m.media?.photo, m.id, { tag: 'PhotoBubble' });
        }
      }, { rootMargin: '200px' });
      obsRef.current = obs;
      obs.observe(el);
    }, 0);
    return () => {
      clearTimeout(timer);
      if (obsRef.current) {
        obsRef.current.disconnect();
        obsRef.current = null;
      }
    };
  }, [m.id, hasAnyUrl]);

  const progress = m.media?.photo?.progress;
  const pct = progress !== undefined ? progress : 0;
  const fileSize = toFileSize(m.media?.photo?.size);
  const isPreloading = !hasAnyUrl;
  const failed = m.media?.photo?.failed === true;

  const retryPhoto = () => {
    requestPhoto(m.media?.photo, m.id, { tag: 'PhotoBubble', force: true });
  };

  let mediaCls = 'tgui-photo-preview';
  if (isPreloading) mediaCls += ' tgui-photo-preview_loading';

  return (
    <>
      <div class={mediaCls}>
        {imgSpec ? (
          <Image image={imgSpec} maxWidth={320} lazy={false} onOpenViewer={onOpenPhoto ? () => onOpenPhoto(imgSpec, 0) : undefined} />
        ) : (
          t(S.PHOTO_PLACEHOLDER)
        )}
        {isPreloading ? (
          failed ? (
            <div class="tgui-photo-error">
              <div class="tgui-photo-error-text">{t(S.PHOTO_LOAD_FAILED)}</div>
              <button class="tgui-photo-error-retry" type="button" onClick={retryPhoto}>{t(S.PHOTO_RETRY)}</button>
            </div>
          ) : (
            <>
              <div class="tgui-photo-scrim" />
              <PhotoLoader percent={pct} fileSize={fileSize} hidePercent={imgWidth > 0 && imgWidth < 140} />
            </>
          )
        ) : null}
        <MediaSourceBadge source={resolveMediaSource(photoUrl, cacheSource || UNKNOWN_SOURCE)} format={photoFormat.format} formatDetail={photoFormat.detail} loading={isPreloading} />
        {!m.message ? (
          <MessageMeta overlay time={timeStr} out={out} status={status} views={views} />
        ) : null}
      </div>
      <MediaCaption text={m.message} entities={entities} documentUrls={documentUrls || {}} documentSources={documentSources} timeStr={timeStr} out={out} status={status} views={views} />
    </>
  );
}

export function PhotoBubble(props: PhotoContentProps & { className?: string }) {
  const width = photoBubbleWidth(props.m);
  const bubbleCls = 'MessageBubble MessageBubble_photo';
  return (
    <MessageBubbleSurface
      out={props.out}
      sameSenderPrev={props.sameSenderPrev}
      sameSenderNext={props.sameSenderNext}
      bubble={{ base: bubbleCls, style: width ? `width:${width}px` : undefined }}
    >
      <PhotoContent {...props} />
    </MessageBubbleSurface>
  );
}
