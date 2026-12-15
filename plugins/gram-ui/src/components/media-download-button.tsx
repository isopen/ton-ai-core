import { h } from '@ton-ai/atom/jsx-runtime';
import { t, S } from '@ton-ai/gram-lang';
import { formatFromMime, formatFromUrl, mediaDownloadFileName } from './emoji-source.js';

function IconDownload() {
  return (
    <svg class="icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M12 3.5v10.2M12 13.7l-3.6-3.6M12 13.7l3.6-3.6" />
      <path d="M5 17.5h14" />
    </svg>
  );
}

export function triggerMediaDownload(url: string, fileName: string): boolean {
  if (!url || typeof document === 'undefined' || !document.body) return false;
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.rel = 'noopener';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  return true;
}

export function MediaDownloadButton({ url, document: mediaDoc, format, fileName, fallbackName = 'video', className }: {
  url?: string;
  document?: any;
  format?: string;
  fileName?: string;
  fallbackName?: string;
  className?: string;
}) {
  const actualFormat = format || formatFromMime(mediaDoc?.mime_type) || formatFromUrl(url);
  const actualName = fileName || mediaDownloadFileName(mediaDoc, actualFormat, url, fallbackName);
  const label = t(S.MEDIA_DOWNLOAD);
  const disabled = !url;
  return (
    <button
      type="button"
      class={'tgui-media-download' + (className ? ' ' + className : '')}
      data-action="download"
      data-format={actualFormat}
      data-filename={actualName}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={(e: any) => {
        e?.stopPropagation?.();
        e?.preventDefault?.();
        if (disabled) return;
        triggerMediaDownload(url!, actualName);
      }}
    >
      <IconDownload />
    </button>
  );
}
