import { h } from '@ton-ai/atom/jsx-runtime';

export interface VideoPreviewProps {
  posterUrl?: string;
  duration?: number;
  showPlay?: boolean;
  showDuration?: boolean;
  backdropVisible?: boolean;
  className?: string;
}

function fmtPreviewDuration(s: number): string {
  const value = Math.max(0, Math.round(s || 0));
  return Math.floor(value / 60) + ':' + String(value % 60).padStart(2, '0');
}

function IconPreviewPlay() {
  return (
    <svg class="icon" width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M8 5.5v13a1 1 0 0 0 1.53.85l10.2-6.5a1 1 0 0 0 0-1.7L9.53 4.65A1 1 0 0 0 8 5.5Z" />
    </svg>
  );
}

export function VideoPreview({
  posterUrl,
  duration = 0,
  showPlay = true,
  showDuration = true,
  backdropVisible = true,
  className = '',
}: VideoPreviewProps) {
  const opacity = backdropVisible ? '1' : '0';
  return (
    <div class={'VideoPreview' + (className ? ' ' + className : '')}>
      {posterUrl ? (
        <img class="VideoPreview__backdrop" src={posterUrl} alt="" aria-hidden="true" style={'opacity:' + opacity} />
      ) : (
        <div class="VideoPreview__fallback" aria-hidden="true" style={'opacity:' + opacity} />
      )}
      {showPlay ? (
        <span class="VideoPreview__play" aria-hidden="true">
          <IconPreviewPlay />
        </span>
      ) : null}
      {showDuration && duration > 0 ? (
        <span class="VideoPreview__duration">{fmtPreviewDuration(duration)}</span>
      ) : null}
    </div>
  );
}
