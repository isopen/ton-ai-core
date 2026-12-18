import { h } from '@ton-ai/atom/jsx-runtime';
import { useEffect, useRef } from '@ton-ai/atom/hooks';
import { t, S } from '@ton-ai/gram-lang';
import { hasTmd } from '@ton-ai/tmd';
import { requestPhoto } from './media-source.js';
import { useNearViewport } from './use-near-viewport.js';
import { MessageViews } from './message-shell.js';
import { TmdView, hasFormattingEntities } from './tmd-view.js';
import { RichMessageView } from './rich-message.js';
import { sizeDim } from './photo-spec.js';

function firstUrl(text: string): string {
  const match = /https?:\/\/[^\s<>"']+/i.exec(text || '');
  return match ? match[0].replace(/[),.;!?]+$/, '') : '';
}

function pickPreviewPhoto(photo: any): { url: string; width: number; height: number; count: number } {
  if (!photo) return { url: '', width: 0, height: 0, count: 0 };
  const sizes = Array.isArray(photo.sizes) ? photo.sizes : [];
  let url = '';
  for (const type of ['m', 'x', 'y', 'w', 'v', 'u', 's']) {
    const found = sizes.find((s: any) => s && s.type === type && (s.url || s.src));
    if (found) {
      url = found.url || found.src;
      break;
    }
  }
  if (!url) {
    const found = sizes.find((s: any) => s && (s.url || s.src));
    if (found) url = found.url || found.src;
  }
  let width = Number(photo.w || photo.width) || 0;
  let height = Number(photo.h || photo.height) || 0;
  if (!width || !height) {
    let area = 0;
    for (const size of sizes) {
      const dim = sizeDim(size);
      if (dim.w > 0 && dim.h > 0 && dim.w * dim.h > area) {
        area = dim.w * dim.h;
        width = dim.w;
        height = dim.h;
      }
    }
  }
  return { url, width, height, count: sizes.length };
}

export function WebPageBubble({ m, timeStr, out, status, views, footer, senderColor, documentUrls, documentSources, documentProgress, inactiveButtons, onRichButton, onOpenPhoto }: {
  m: any;
  timeStr: string;
  out: boolean;
  status: 'pending' | 'sent' | 'delivered' | 'read';
  sameSenderPrev?: boolean;
  sameSenderNext?: boolean;
  views?: number;
  footer?: any;
  senderColor?: string;
  documentUrls?: Record<number | string, string>;
  documentSources?: Record<number | string, string>;
  documentProgress?: Record<number | string, number>;
  inactiveButtons?: Record<string, true>;
  onRichButton?: (data: string, messageId: number | string, e?: any) => void;
  onOpenPhoto?: (image: any, index: number) => void;
}) {
  const wp = m.media?.webpage;
  const wpState = wp?._;
  const text = typeof m.message === 'string' ? m.message : '';
  const trimmed = text.trim();
  const explicitUrl = typeof wp?.url === 'string' ? wp.url.trim() : '';
  const url = explicitUrl || firstUrl(text) || trimmed;
  const siteName = (wp?.site_name || wp?.display_url || (() => { try { return new URL(url).hostname; } catch { return ''; } })() || '');
  const title = wp?.title || '';
  const description = wp?.description || '';
  const accent = senderColor || 'var(--accent)';
  const wpPhoto = wp?.photo;
  const photo = pickPreviewPhoto(wpPhoto);
  const imageUrl = photo.url;
  const hasImage = !!imageUrl;
  const showMediaPending = !hasImage && photo.count > 0 && wpPhoto?.failed !== true;
  const aspectStyle = photo.width > 0 && photo.height > 0 ? `aspect-ratio:${photo.width} / ${photo.height}` : '';

  const rootRef = useRef<HTMLDivElement | null>(null);
  const { visible } = useNearViewport(() => rootRef.current, m.id);
  useEffect(() => {
    if (!visible || hasImage || !wpPhoto?.sizes?.length || wpPhoto.failed === true) return;
    requestPhoto(wpPhoto, m.id, { prio: ['m', 'x', 'y'], tag: 'LinkPreview' });
  }, [visible, m.id, hasImage, wpPhoto]);

  const wpType = wp?.type || '';
  const isVideo = wpType === 'video' || wp?.embed_type === 'video' || wp?.embed_type === 'iframe';
  const duration = wp?.duration ? (() => { const mins = Math.floor(wp.duration / 60); const secs = wp.duration % 60; return mins + ':' + (secs < 10 ? '0' : '') + secs; })() : '';
  const author = wp?.author || '';

  const noPreview = !wp || !wpState || wpState === 'webPageEmpty';
  const previewState: 'loaded' | 'loading' | 'error' | 'no-preview' =
    wpState === 'webPagePending' ? 'loading'
    : noPreview && !wp ? 'no-preview'
    : wpState === 'webPageEmpty' ? 'error'
    : 'loaded';

  const urlOnlyText = /^https?:\/\/\S+$/i.test(trimmed) || (!!explicitUrl && trimmed === explicitUrl);
  const showText = !!trimmed && !urlOnlyText;
  const showCard = previewState !== 'no-preview';
  const showUrlFallback = !!url && !showText && (!showCard || previewState === 'error');
  const hasCardText = !!(siteName || title || description || author);

  function onOpenUrl() { if (url) window.open(url, '_blank', 'noopener,noreferrer'); }
  function onCopyUrl(e: Event) {
    e.stopPropagation();
    if (url && navigator.clipboard?.writeText) navigator.clipboard.writeText(url).catch(() => {});
  }
  function onRetry() {
    const el = document.querySelector(`[data-msg-id="${m.id}"] .link-preview`) as HTMLElement;
    if (el) el.dataset.state = 'loading';
    window.dispatchEvent(new CustomEvent('tg-retry-webpage', { detail: { messageId: m.id } }));
  }

  let bubbleCls = 'link-msg__bubble';
  if (out) bubbleCls += ' link-msg__bubble--mine';
  else bubbleCls += ' link-msg__bubble--theirs';

  const entities = Array.isArray(m.entities) ? m.entities : [];
  const useEntitiesOnly = !hasTmd(text) || hasFormattingEntities(entities);

  return (
    <div ref={rootRef} class="link-msg" data-msg-id={m.id}>
      <div class={bubbleCls}>
        {showText ? (
          <div class="link-msg__text">
            {m.richMessage ? (
              <RichMessageView
                richMessage={m.richMessage}
                messageId={m.id}
                documentUrls={documentUrls || {}}
                documentSources={documentSources}
                documentProgress={documentProgress}
                inactiveButtons={inactiveButtons}
                onButton={(data: string, e?: any) => onRichButton?.(data, m.id, e)}
                onOpenPhoto={onOpenPhoto}
              />
            ) : (
              <TmdView
                text={text}
                foreignEntities={entities}
                documentUrls={documentUrls || {}}
                documentSources={documentSources}
                inactiveButtons={inactiveButtons}
                messageId={m.id}
                onOpenPhoto={onOpenPhoto}
                flat
                entitiesOnly={useEntitiesOnly}
                linkify
              />
            )}
          </div>
        ) : null}

        {showUrlFallback ? (
          <a class="link-msg__url" href={url} target="_blank" rel="noopener noreferrer">{url}</a>
        ) : null}

        {showCard ? (
          <div class="link-preview" style={`--lp-accent:${accent}`} data-state={previewState}>
            <span class="link-preview__accent" />

            <div class="link-preview__inner" onClick={onOpenUrl}>
              {hasCardText ? (
                <div class="link-preview__text">
                  {siteName ? <span class="link-preview__site">{siteName}</span> : null}
                  {title ? <span class="link-preview__title">{title}</span> : null}
                  {description ? <span class="link-preview__desc">{description}</span> : null}
                  {author ? <span class="link-preview__author">{author}</span> : null}
                </div>
              ) : null}
              {hasImage ? (
                <div
                  class={`link-preview__media${aspectStyle ? ' link-preview__media--fixed' : ''}${isVideo ? ' lp-media--video' : ''}`}
                  style={aspectStyle || undefined}
                >
                  <img src={imageUrl} alt="" loading="lazy" />
                  {isVideo ? (
                    <span class="lp-play-btn">
                      <svg class="icon" viewBox="0 0 24 24" width="20" height="20">
                        <path d="M8 5v14l11-7z" fill="currentColor" />
                      </svg>
                    </span>
                  ) : null}
                  {duration ? <span class="lp-duration">{duration}</span> : null}
                </div>
              ) : showMediaPending ? (
                <div
                  class={`link-preview__media link-preview__media--pending${aspectStyle ? ' link-preview__media--fixed' : ''}`}
                  style={aspectStyle || undefined}
                  aria-hidden="true"
                />
              ) : null}
            </div>

            <div class="link-preview__skeleton">
              <div class="link-preview__skel-lines">
                <span class="skel-bar skel-bar--w50" />
                <span class="skel-bar skel-bar--w95" />
                <span class="skel-bar skel-bar--w70" />
                <span class="skel-caption">{t(S.LINK_LOADING)}</span>
              </div>
              <div class="link-preview__skel-media" />
            </div>

            <div class="link-preview__error-body" onClick={onRetry}>
              <span class="link-preview__error-icon">
                <svg class="icon" viewBox="0 0 24 24" width="19" height="19">
                  <path d="M9.5 14.5l5-5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>
                  <path d="M8 16.2l-1.6 1.6a3 3 0 01-4.2-4.2l2.8-2.8a3 3 0 014.2 0" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>
                  <path d="M16 7.8l1.6-1.6a3 3 0 014.2 4.2l-2.8 2.8a3 3 0 01-4.2 0" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>
                  <path d="M4 4l16 16" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>
                </svg>
              </span>
              <span class="link-preview__error-text">{t(S.LINK_FAILED)}</span>
              <span class="link-preview__error-retry-hint">
                <svg class="icon" viewBox="0 0 24 24" width="13" height="13">
                  <path d="M4.5 12a7.5 7.5 0 0112.7-5.4M19.5 12a7.5 7.5 0 01-12.7 5.4" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>
                  <path d="M17 4.5v3.6h-3.6M7 19.5v-3.6h3.6" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>
                </svg>
                {t(S.PHOTO_RETRY)}
              </span>
            </div>

            <div class="link-preview__actions">
              <button type="button" class="lp-action" aria-label={t(S.LINK_COPY)} onClick={onCopyUrl}>
                <svg class="icon" viewBox="0 0 24 24" width="13" height="13">
                  <rect x="8.5" y="8.5" width="11" height="11" rx="2" fill="none" stroke="currentColor" stroke-width="1.6"/>
                  <path d="M5.5 15.5V6.5a1.5 1.5 0 011.5-1.5h9" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>
                </svg>
              </button>
              <button type="button" class="lp-action" aria-label={t(S.LINK_OPEN_BROWSER)} onClick={(e: Event) => { e.stopPropagation(); onOpenUrl(); }}>
                <svg class="icon" viewBox="0 0 24 24" width="13" height="13">
                  <path d="M9 6H6.5A1.5 1.5 0 005 7.5v10A1.5 1.5 0 006.5 19h10a1.5 1.5 0 001.5-1.5V15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>
                  <path d="M13 5h6v6M19 5l-8.5 8.5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>
                </svg>
              </button>
            </div>
          </div>
        ) : null}
        {footer}
        <div class="link-msg__meta">
          <MessageViews views={views} />
          <span>{timeStr}</span>
          {out ? (
            <svg class="icon" viewBox="0 0 24 24" width="15" height="11">
              <path d="M1.5 12.8l4 4 8-9" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
              <path d="M7.5 12.8l4 4 9-10" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
            </svg>
          ) : null}
        </div>
      </div>
    </div>
  );
}
