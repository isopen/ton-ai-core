import { h } from '@ton-ai/atom/jsx-runtime';
import { Image } from './image.js';
import { MediaSourceBadge } from '../components/media-source-badge.js';
import { UNKNOWN_SOURCE, mediaFormatFromUrl, resolveMediaSource } from '../components/emoji-source.js';
import type { ImageSpec } from '../types.js';

interface AvatarProps {
  url?: string;

  blurUrl?: string;
  initial: string;
  color: string;
  size?: 'small' | 'medium' | 'large';
  className?: string;
  source?: string;
}

function dimFromSize(size: string): number {
  return size === 'small' ? 40 : size === 'large' ? 56 : 48;
}

export function Avatar({ url, blurUrl, initial, color, size = 'medium', className = '', source }: AvatarProps) {
  let cls = 'Avatar Avatar_size_' + size;
  if (className) cls += ' ' + className;
  const dim = dimFromSize(size);
  const imageSpec: ImageSpec | undefined = url ? {
    id: url,
    width: dim,
    height: dim,
    original: { url, width: dim, height: dim },
  } : undefined;
  const initialCls = 'Avatar__initial' + (initial.length > 1 ? ' Avatar__initial_double' : '');
  const urlFormat = mediaFormatFromUrl(url);
  const blurFormat = mediaFormatFromUrl(blurUrl);
  const mediaFormat = urlFormat.format ? urlFormat : (blurFormat.format ? blurFormat : { format: 'jpeg', detail: 'image/jpeg' });
  return (
    <div class={cls} style={`background:${color};position:relative`}>
      <div class="Avatar__clip">
        <span class={initialCls}>{initial}</span>
        {blurUrl ? <img class="Avatar__blur" src={blurUrl} alt="" /> : null}
        {imageSpec && <Image image={imageSpec} width={dim} lazy={false} />}
      </div>
      {}
      {(url || blurUrl) ? <MediaSourceBadge source={resolveMediaSource(url || blurUrl, source || UNKNOWN_SOURCE)} variant="dot" format={mediaFormat.format || undefined} formatDetail={mediaFormat.detail || undefined} loading={mediaFormat.format ? false : undefined} /> : null}
    </div>
  );
}
