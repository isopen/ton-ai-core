import { h, Fragment } from '@ton-ai/atom/jsx-runtime';
import { t, S } from '@ton-ai/gram-lang';
import { useEffect, useState } from '@ton-ai/atom/hooks';
import { EmojiAutoplayContext } from './emoji-text.js';
import { resolveEmojiSource } from './emoji-source.js';
import { InlineTextAst, InlineCustomEmoji, type AstRenderContext } from './text-pipeline.js';
import { getLogger } from '@ton-ai/gram-debug';
import { hexToDataUrl, strippedToDataUrl, buttonStyleClass, isInactiveButtonData, isButtonInactive, isDisabledButtonType, decodeButtonAction } from '../utils.js';
import { Image } from '../primitives/image.js';
import { requestPhoto } from './media-source.js';
import { sizeDim } from './photo-spec.js';
import { Slideshow } from './slideshow.js';
import { VideoMessage } from './video-message.js';
import type { ImageSpec } from '../types.js';
import { safeHref } from '@ton-ai/tmd';

const log = getLogger('gram-ui:tmd');

const btnLoggedSigs = new Set<string>();

function getRichPhotoUrl(photo: any): string | null {
  if (!photo || !Array.isArray(photo.sizes)) return null;
  const prio = ['y', 'w', 'x', 'm', 's'];
  for (const t of prio) {
    const s = photo.sizes.find((x: any) => x.type === t && (x.url || x.src));
    if (s) return s.url || s.src;
  }
  for (const s of photo.sizes) if (s.url || s.src) return s.url || s.src;
  return null;
}
function getRichStrippedUrl(photo: any): string | null {
  if (!photo || !Array.isArray(photo.sizes)) return null;
  for (const s of photo.sizes) if (s._ === 'photoStrippedSize' && s.bytes) { try { return strippedToDataUrl(s.bytes as any); } catch {} }
  for (const s of photo.sizes) if (s.bytes && typeof s.bytes === 'string' && (s.bytes as string).length > 40) { try { return hexToDataUrl(s.bytes as any); } catch {} }
  return null;
}

function buildRichImageSpec(photo: any, url: string | null, stripped: string | null): ImageSpec | null {
  if (!photo) return null;
  const sizes: any[] = Array.isArray(photo.sizes) ? photo.sizes : [];
  // Honest dims: max across all sizes (incl. stripped header), photo.w/h win when present.
  let w = 0, h = 0;
  for (const s of sizes) {
    const d = sizeDim(s);
    if (d.w > w) { w = d.w; h = d.h; }
  }
  const cw = photo.w || photo.width || w;
  const ch = photo.h || photo.height || h;
  if (!cw || !ch) return null; // no trustworthy dims → caller falls back to bare <img>
  // Thumbnail: stripped JPEG preview with real dims decoded from its own header
  // (never fake ones — they would poison TguiImage's aspect calculation).
  let thumb: ImageSpec['thumbnail'];
  if (stripped) {
    const ss = sizes.find((s: any) => s._ === 'photoStrippedSize');
    const d = ss ? sizeDim(ss) : null;
    if (d && d.w && d.h) thumb = { url: stripped, width: d.w, height: d.h };
  }
  const origUrl = url || undefined;
  const spec: ImageSpec = {
    id: String(photo.id || 'rich'),
    width: cw,
    height: ch,
    maxSizeDownloaded: true,
    thumbnail: thumb,
    medium: origUrl ? { url: origUrl, width: cw, height: ch } : undefined,
    original: origUrl ? { url: origUrl, width: cw, height: ch } : undefined,
  };
  return spec;
}

function RichPhoto({ photo, caption, spoiler, messageId, maxWidth = 480, fluid = false, onOpenPhoto }: { photo: any; caption?: any; spoiler?: boolean; messageId: number | string; maxWidth?: number; fluid?: boolean; onOpenPhoto?: (image: ImageSpec, index: number) => void }): any {
  const stripped = getRichStrippedUrl(photo);
  // State-driven: URL and failed flag are read from photo every render.
  // They arrive via UPDATE_MESSAGE_PHOTO / UPDATE_MESSAGE_PHOTO_FAILED in state
  // (rich branch keyed by messageId + photoId) — no window-event channels here.
  const url = getRichPhotoUrl(photo);
  const failed = photo?.failed === true;
  const [viewerOpen, setViewerOpen] = useState(false);
  useEffect(() => {
    if (!photo || photo.failed === true) return;
    if (getRichPhotoUrl(photo)) return; // URL already in state — nothing to fetch
    if (messageId == null || messageId === '') return;
    try {
      const need = requestPhoto(photo, messageId, { largest: true, tag: 'RichMessage' });
      if (!need) requestPhoto(photo, messageId, { sizeType: 'x', tag: 'RichMessage' });
    } catch {}
  }, [photo, messageId]);
  const displayUrl = url || stripped;
  if (failed && !displayUrl) return <div class="rich-photo rich-photo_failed">{t(S.PHOTO_LOAD_FAILED)}</div>;
  if (!displayUrl) return <div class="rich-photo rich-photo_loading">{t(S.RICH_PHOTO_LOADING)}</div>;
  const isStripped = !url && !!stripped;
  const spec = buildRichImageSpec(photo, url, stripped);
  if (!spec) {
    return (
      <div class={`rich-photo${spoiler ? ' rich-photo_spoiler' : ''}${isStripped ? ' rich-photo_placeholder' : ''}`}>
        <img class="rich-photo-img" src={displayUrl} alt="photo" loading="lazy" style={`max-width:100%;height:auto;border-radius:8px;display:block;${isStripped ? 'filter:blur(8px);' : ''}`} />
        {caption ? <div class="rich-photo-caption"><RichText node={caption.text || caption} />{caption.credit ? <div class="rich-photo-credit"><RichText node={caption.credit} /></div> : null}</div> : null}
      </div>
    );
  }
  return (
    <div class={`rich-photo${spoiler ? ' rich-photo_spoiler' : ''}${isStripped ? ' rich-photo_placeholder' : ''}`}>
      <Image image={spec} maxWidth={maxWidth} fluid={fluid} lazy={false} rounded onOpenViewer={onOpenPhoto ? () => onOpenPhoto(spec, 0) : () => setViewerOpen(true)} />
      {caption ? <div class="rich-photo-caption"><RichText node={caption.text || caption} />{caption.credit ? <div class="rich-photo-credit"><RichText node={caption.credit} /></div> : null}</div> : null}
      {!onOpenPhoto && viewerOpen ? (
        <div class="rich-photo-viewer" style="position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,0.85);display:flex;align-items:center;justify-content:center;padding:24px" onClick={() => setViewerOpen(false)}>
          <img src={displayUrl || ''} alt="photo" style="max-width:90vw;max-height:90vh;object-fit:contain;border-radius:8px" onClick={(e: any) => e.stopPropagation()} />
          <button class="rich-photo-viewer-close" style="position:absolute;top:16px;right:16px;background:rgba(255,255,255,0.9);border:none;border-radius:50%;width:36px;height:36px;cursor:pointer" onClick={() => setViewerOpen(false)}>✕</button>
        </div>
      ) : null}
    </div>
  );
}

interface RichCtx { messageId?: number | string; onButton?: (data: string, e?: any) => void; documentUrls?: Record<number | string, string>; inactiveButtons?: Record<string, true>; inLink?: boolean }

function toBase64(data: any): string {
  if (data == null) return '';
  if (typeof data === 'string') {
    const s = data.trim();
    if (/^[0-9a-fA-F]+$/.test(s) && s.length % 2 === 0) {
      try {
        let bin = '';
        for (let i = 0; i < s.length; i += 2) bin += String.fromCharCode(parseInt(s.slice(i, i + 2), 16));
        return btoa(bin);
      } catch {}
    }
    return data;
  }
  const bytes = data instanceof Uint8Array ? data : Array.isArray(data) ? data : null;
  if (!bytes) return String(data);
  let bin = '';
  for (const byte of bytes) bin += String.fromCharCode(byte & 0xff);
  try { return btoa(bin); } catch { return ''; }
}

function toB64Utf8(raw: string): string {
  try {
    return 'b64:' + btoa(unescape(encodeURIComponent(raw)));
  } catch {}
  return raw;
}

function RichTextChildren(node: any, ctx?: RichCtx): any {
  const t = node?.text;
  if (t == null) return null;
  if (Array.isArray(t)) return <>{t.map((n: any, i: number) => <RichTextNode key={i} node={n} messageId={ctx?.messageId} onButton={ctx?.onButton} documentUrls={ctx?.documentUrls} inactiveButtons={ctx?.inactiveButtons} inLink={ctx?.inLink} />)}</>;
  if (typeof t === 'object') return <RichTextNode node={t} messageId={ctx?.messageId} onButton={ctx?.onButton} documentUrls={ctx?.documentUrls} inactiveButtons={ctx?.inactiveButtons} inLink={ctx?.inLink} />;
  return <>{t}</>;
}

function deepRichText(node: any, seen = new WeakSet()): string {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) return node.map((n) => deepRichText(n, seen)).join('');
  if (typeof node !== 'object') return '';
  if (seen.has(node)) return '';
  seen.add(node);

  if (node._ === 'textPlain' && typeof node.text === 'string') return node.text;

  if (node._ === 'textCustomEmoji') return '';

  if (Array.isArray(node.texts)) return node.texts.map((n: any) => deepRichText(n, seen)).join('');
  if (typeof node.text === 'string') return node.text;
  if (Array.isArray(node.text)) return node.text.map((n: any) => deepRichText(n, seen)).join('');
  if (node.text && typeof node.text === 'object') return deepRichText(node.text, seen);

  let out = '';
  for (const v of Object.values(node)) {
    if (v && typeof v === 'object') out += deepRichText(v, seen);
    else if (typeof v === 'string' && node._ === 'textPlain') out += v;
  }
  return out;
}

function containsCustomEmoji(node: any, seen = new WeakSet()): boolean {
  if (!node || typeof node !== 'object') return false;
  if (seen.has(node)) return false;
  seen.add(node);
  if (Array.isArray(node)) return node.some((x) => containsCustomEmoji(x, seen));
  if (node._ === 'textCustomEmoji') return true;
  for (const v of Object.values(node)) {
    if (v && typeof v === 'object' && containsCustomEmoji(v, seen)) return true;
  }
  return false;
}

export function collectCustomIds(node: any, out: Set<string>, seen = new WeakSet()): void {
  if (!node || typeof node !== 'object') return;
  if (seen.has(node)) return;
  seen.add(node);
  if (Array.isArray(node)) { for (const v of node) collectCustomIds(v, out, seen); return; }
  if (node._ === 'textCustomEmoji' && node.document_id != null) { out.add(String(node.document_id)); return; }
  for (const v of Object.values(node)) if (v && typeof v === 'object') collectCustomIds(v, out, seen);
}
export const richSourcesByMessage = new Map<number | string, Record<number | string, string>>();
const RICH_SOURCES_MAX = 200;

export function setRichSources(messageId: number | string, sources?: Record<number | string, string>): void {
  if (messageId === '' || messageId == null || !sources) return;
  if (!richSourcesByMessage.has(messageId)) {
    while (richSourcesByMessage.size >= RICH_SOURCES_MAX) {
      const oldest = richSourcesByMessage.keys().next().value;
      if (oldest === undefined) break;
      richSourcesByMessage.delete(oldest);
    }
  }
  richSourcesByMessage.set(messageId, sources);
}

function richSourceFor(messageId: number | string | undefined, docId: string): string | undefined {
  if (messageId === '' || messageId == null) return undefined;
  return resolveEmojiSource(docId, richSourcesByMessage.get(messageId));
}

function richAstCtx(documentUrls: Record<number | string, string> | undefined, messageId: number | string | undefined, emojiSize = 16, linkify = true): AstRenderContext {
  return {
    documentUrls: documentUrls || {},
    emojiSize,
    fontScaled: true,
    emojiVariant: 'rich',
    hiddenAlt: true,
    paths: false,
    linkify,
    sourceForDocId: (docId: string) => richSourceFor(messageId, docId),
  };
}

export function CustomEmojiNode({ documentId, alt, documentUrls, messageId }: { documentId: string; alt: string; documentUrls?: Record<number | string, string>; messageId?: number | string }): any {
  const ctx = richAstCtx(documentUrls, messageId, 20);
  return h(InlineCustomEmoji as any, { docId: String(documentId), alt, ctx });
}

function RichTextNode({ node, messageId, onButton, documentUrls, inactiveButtons, inLink }: { node: any; messageId?: number | string; onButton?: (data: string, e?: any) => void; documentUrls?: Record<number | string, string>; inactiveButtons?: Record<string, true>; inLink?: boolean }): any {
  if (!node || node._ === 'textEmpty') return null;
  const ctx = { messageId, onButton, documentUrls, inLink };
  switch (node._) {
    case 'textBold': return <strong>{RichTextChildren(node, ctx)}</strong>;
    case 'textItalic': return <em>{RichTextChildren(node, ctx)}</em>;
    case 'textUnderline': return <u>{RichTextChildren(node, ctx)}</u>;
    case 'textStrike': return <s>{RichTextChildren(node, ctx)}</s>;
    case 'textCode': case 'textFixed': return <code class="md-code">{RichTextChildren(node, ctx)}</code>;
    case 'textUrl': return <a class="md-link" href={safeHref(String(node.url || '#'))} target="_blank" rel="noopener noreferrer">{RichTextChildren(node, { ...ctx, inLink: true })}</a>;
    case 'textAutoUrl': {
      const raw = deepRichText(node).trim();
      const href = raw ? safeHref(raw) : '#';
      if (href === '#') return <>{RichTextChildren(node, { ...ctx, inLink: true })}</>;
      return <a class="md-link" href={href} target="_blank" rel="noopener noreferrer">{RichTextChildren(node, { ...ctx, inLink: true })}</a>;
    }
    case 'textEmail': {
      const email = String(node.email || deepRichText(node) || node.url || '').trim();
      const href = email ? (email.toLowerCase().startsWith('mailto:') ? email : 'mailto:' + email) : '#';
      if (href === '#') return <>{RichTextChildren(node, { ...ctx, inLink: true })}</>;
      return <a class="md-link" href={safeHref(href)} target="_blank" rel="noopener noreferrer">{RichTextChildren(node, { ...ctx, inLink: true })}</a>;
    }
    case 'textAutoEmail': {
      const email = deepRichText(node).trim();
      if (!email) return <>{RichTextChildren(node, { ...ctx, inLink: true })}</>;
      return <a class="md-link" href={safeHref('mailto:' + email)} target="_blank" rel="noopener noreferrer">{RichTextChildren(node, { ...ctx, inLink: true })}</a>;
    }
    case 'textPhone':
    case 'textAutoPhone': {
      const raw = String(node.phone || deepRichText(node) || '').trim();
      if (!raw) return <>{RichTextChildren(node, { ...ctx, inLink: true })}</>;
      const tel = raw.replace(/[^0-9+]/g, '');
      return <a class="md-link" href={safeHref('tel:' + tel)} target="_blank" rel="noopener noreferrer">{RichTextChildren(node, { ...ctx, inLink: true })}</a>;
    }
    case 'textMention': {
      const raw = deepRichText(node).trim();
      const href = raw ? safeHref('https://t.me/' + raw.replace(/^@/, '')) : '#';
      if (href === '#') return <>{RichTextChildren(node, { ...ctx, inLink: true })}</>;
      return <a class="md-link" href={href} target="_blank" rel="noopener noreferrer">{RichTextChildren(node, { ...ctx, inLink: true })}</a>;
    }
    case 'textMentionName': {
      const href = node.user_id != null ? safeHref('tg://user?id=' + String(node.user_id)) : '';
      if (!href || href === '#') return <strong>{RichTextChildren(node, { ...ctx, inLink: true })}</strong>;
      return <a class="md-link" href={href} target="_blank" rel="noopener noreferrer"><strong>{RichTextChildren(node, { ...ctx, inLink: true })}</strong></a>;
    }
    case 'textSpoiler': return <span class="md-spoiler">{RichTextChildren(node, ctx)}</span>;
    case 'textSubscript': return <sub>{RichTextChildren(node, ctx)}</sub>;
    case 'textSuperscript': return <sup>{RichTextChildren(node, ctx)}</sup>;
    case 'textMarked': return <mark class="rich-mark">{RichTextChildren(node, ctx)}</mark>;
    case 'textMath': return <code class="md-code">{String(node.source || '')}</code>;
    case 'textTonAddress': return <code class="md-code rich-mono">{RichTextChildren(node, ctx)}</code>;
    case 'textConcat': {
      const parts = Array.isArray(node.texts) ? node.texts : [];
      return <>{parts.map((n: any, i: number) => <RichTextNode key={'tc' + i} node={n} messageId={messageId} onButton={onButton} documentUrls={documentUrls} inactiveButtons={inactiveButtons} inLink={inLink} />)}</>;
    }
    case 'textCustomEmoji': {
      if (node.document_id == null) {
        log.warn('[RichMessage] custom emoji without document id', String(node.alt || ''));
        return null;
      }
      return <CustomEmojiNode documentId={String(node.document_id)} alt={node.alt || ''} documentUrls={documentUrls} messageId={messageId} />;
    }
    case 'textButton': {
      const type = node.type || {};
      const isCb = type._ === 'inlineButtonTypeCallback';
      const data = toBase64(type.data);
      const inactive = isDisabledButtonType(type) || (isCb && !!data && (isInactiveButtonData(data) || isButtonInactive(inactiveButtons, messageId ?? '', data)));
      return (
        <button
          class={'rich-cell-btn' + buttonStyleClass((node as any).style) + (inactive ? ' is-inactive' : '')}
          type="button"
          disabled={inactive}
          onClick={(e: any) => {
            if (isCb && data && !inactive) onButton?.(data, e);
            else if (type.url) window.open(type.url, '_blank', 'noopener');
          }}
        >{RichTextChildren(node, ctx)}</button>
      );
    }
    default: {
      if (node._ === 'textPlain' && typeof node.text === 'string') {
        return h(InlineTextAst as any, { text: node.text, ctx: richAstCtx(documentUrls, messageId, 16, !inLink) });
      }
      const plain = deepRichText(node);
      if (plain) return h(InlineTextAst as any, { text: plain, ctx: richAstCtx(documentUrls, messageId, 16, !inLink) });
      if (node.text !== undefined) return <>{RichTextChildren(node, ctx)}</>;
      return <span class="rich-unknown">[{node._}]</span>;
    }
  }
}

function RichText({ node, messageId, onButton, documentUrls, inactiveButtons }: { node: any; messageId?: number | string; onButton?: (data: string, e?: any) => void; documentUrls?: Record<number | string, string>; inactiveButtons?: Record<string, true> }): any {
  if (!node) return null;
  if (Array.isArray(node)) return <>{node.map((n, i) => <RichTextNode key={i} node={n} messageId={messageId} onButton={onButton} documentUrls={documentUrls} inactiveButtons={inactiveButtons} />)}</>;
  return <RichTextNode node={node} messageId={messageId} onButton={onButton} documentUrls={documentUrls} inactiveButtons={inactiveButtons} />;
}

function cellCls(c: any): string {
  let cls = 'rich-cell';
  if (c.header) cls += ' rich-cell_header';
  if (c.align_center) cls += ' rich-cell_center';
  else if (c.align_right) cls += ' rich-cell_right';
  if (c.valign_middle) cls += ' rich-cell_middle';
  return cls;
}

function pressButton(btn: any, messageId: number | string, onButton?: (data: string, e?: any) => void, e?: any): void {
  if (isDisabledButtonType(btn?.type)) return;
  const data = buttonCallbackData(btn);
  if (data == null) {
    const type = btn?.type || {};
    if (type.url) window.open(type.url, '_blank', 'noopener');
    return;
  }
  if (isInactiveButtonData(data)) return;
  onButton?.(data, e);
}

function buttonCallbackData(btn: any): string | null {
  const type = btn?.type || {};
  if (type._ === 'inlineButtonTypeCallback' && type.data != null) return toBase64(type.data);
  return null;
}

function ButtonRow({ block, messageId, onButton, documentUrls, inactiveButtons }: { block: any; messageId: number | string; onButton?: (data: string, e?: any) => void; documentUrls?: Record<number | string, string>; inactiveButtons?: Record<string, true> }): any {
  const buttons = block.buttons || [];
  const btnActionOf = (b: any): string => {
    if (isDisabledButtonType((b as any)?.type)) return 'disabled';
    const d = buttonCallbackData(b);
    return d == null ? 'url' : decodeButtonAction(d) || '?';
  };
  const btnSig = messageId + '|' + buttons.map(btnActionOf).join(',');
  if (!btnLoggedSigs.has(btnSig)) {
    btnLoggedSigs.add(btnSig);
    log.info('[board-btns] msg=' + messageId + ' actions=[' + buttons.map(btnActionOf).join(' | ') + ']');
  }
  return (
    <div class="rich-buttons">
      {buttons.map((b: any, i: number) => {
        const txt = b.text;
        const rowData = buttonCallbackData(b);
        const inactive = isDisabledButtonType((b as any)?.type) || (rowData != null && (isInactiveButtonData(rowData) || isButtonInactive(inactiveButtons, messageId, rowData)));
        const debugTitle = (() => { try { return JSON.stringify(txt).slice(0,800); } catch { return ''; } })();
        return (
          <button
            key={'rb' + i}
            class={'rich-btn' + buttonStyleClass((b as any).style) + (inactive ? ' is-inactive' : '')}
            type="button"
            title={debugTitle}
            disabled={inactive}
            onClick={(e: any) => pressButton(b, messageId, onButton, e)}
            style="display:flex;align-items:center;justify-content:center;gap:6px;white-space:normal;overflow:visible;min-width:min(9em,100%);max-width:100%;text-align:center;overflow-wrap:break-word;word-break:break-word;line-height:1.3;flex:1 1 auto"
          >
            <span style="display:inline-flex;align-items:center;gap:6px;justify-content:center;white-space:normal;flex-wrap:wrap;max-width:100%;overflow-wrap:break-word"><RichText node={txt} messageId={messageId} onButton={onButton} documentUrls={documentUrls} inactiveButtons={inactiveButtons} /></span>
          </button>
        );
      })}
    </div>
  );
}

function ListItemContent({ item, messageId, onButton, documentUrls, inactiveButtons, richMessage }: { item: any; messageId: number | string; onButton?: (data: string, e?: any) => void; documentUrls?: Record<number | string, string>; inactiveButtons?: Record<string, true>; richMessage?: any }): any {
  const blocks = Array.isArray(item?.blocks) ? item.blocks : null;
  if (blocks) {
    return <>{blocks.map((b: any, i: number) => (
      <div key={'lib' + i} class="rich-block">
        <SafeBlock block={b} messageId={messageId} onButton={onButton} documentUrls={documentUrls} inactiveButtons={inactiveButtons} richMessage={richMessage} />
      </div>
    ))}</>;
  }
  return <RichText node={item?.text} messageId={messageId} onButton={onButton} documentUrls={documentUrls} inactiveButtons={inactiveButtons} />;
}

function richFindVideoDoc(block: any, richMessage?: any): any {
  const inline = block.video;
  if (inline && typeof inline === 'object') return inline;
  const wants: string[] = [];
  if (typeof inline === 'string' && inline) wants.push(inline);
  if (block.video_id != null) wants.push(String(block.video_id));
  if (block.document_id != null) wants.push(String(block.document_id));
  if (!wants.length) return null;
  const docs: any[] = (richMessage as any)?.documents || [];
  for (const key of wants) {
    const found = docs.find((d: any) => String(d?.id) === key);
    if (found) return found;
  }
  return null;
}

function richVideoDuration(doc: any): string | null {
  const attrs: any[] = Array.isArray(doc?.attributes) ? doc.attributes : [];
  for (const a of attrs) {
    if (a._ === 'documentAttributeVideo' && typeof a.duration === 'number' && a.duration > 0) {
      const s = Math.round(a.duration);
      return String(Math.floor(s / 60)) + ':' + String(s % 60).padStart(2, '0');
    }
  }
  return null;
}

function RichVideo({ doc, caption, documentUrls }: { doc: any; caption?: any; documentUrls?: Record<number | string, string> }): any {
  const docId = doc?.id != null ? String(doc.id) : '';
  const dur = richVideoDuration(doc);
  if (!doc) return <div class="rich-unknown">[video]</div>;
  return (
    <figure class="rich-video">
      <VideoMessage
        m={{ id: 'rich-video-' + docId, media: { document: doc } }}
        timeStr={dur || ''}
        out={false}
        status="sent"
        documentUrls={documentUrls || {}}
        fluid
      />
      {caption ? <div class="rich-photo-caption"><RichText node={caption.text || caption} />{caption.credit ? <div class="rich-photo-credit"><RichText node={caption.credit} /></div> : null}</div> : null}
    </figure>
  );
}

function Block({ block, messageId, onButton, documentUrls, inactiveButtons, richMessage, photoMaxWidth = 480, photoFluid = false, onOpenPhoto }: { block: any; messageId: number | string; onButton?: (data: string, e?: any) => void; documentUrls?: Record<number | string, string>; inactiveButtons?: Record<string, true>; richMessage?: any; photoMaxWidth?: number; photoFluid?: boolean; onOpenPhoto?: (image: ImageSpec, index: number) => void }): any {
  switch (block._) {
    case 'pageBlockPhoto': {
      const pid = block.photo_id != null ? String(block.photo_id) : (block as any).photo?.id ? String((block as any).photo.id) : '';
      const photos: any[] = (richMessage as any)?.photos || (richMessage as any)?.photos || [];
      let photo = photos.find((p: any) => String(p.id) === pid);
      if (!photo && (block as any).photo) photo = (block as any).photo;

      if (!photo) {
        log.warn('[RichMessage] pageBlockPhoto photo not found', pid, 'photos', photos.length);
        return <div class="rich-unknown">[photo {pid}]</div>;
      }
      return <RichPhoto photo={photo} caption={block.caption} spoiler={!!block.spoiler} messageId={messageId} maxWidth={photoMaxWidth} fluid onOpenPhoto={onOpenPhoto} />;
    }
    case 'pageBlockVideo': {
      const vid = richFindVideoDoc(block, richMessage);
      if (!vid) {
        log.warn('[RichMessage] pageBlockVideo doc not found', block.video_id != null ? String(block.video_id) : String(block.video ?? ''));
        return <div class="rich-unknown">[video]</div>;
      }
      return <RichVideo doc={vid} caption={(block as any).caption} documentUrls={documentUrls} />;
    }
    case 'pageBlockSlideshow':
    case 'pageBlockCollage': {
      const items = Array.isArray(block.items) ? block.items : [];
      const cap = block.caption;
      return (
        <div>
          <Slideshow
            count={items.length}
            nav="edges"
            renderItem={(i: number) => <SafeBlock block={items[i]} messageId={messageId} onButton={onButton} documentUrls={documentUrls} inactiveButtons={inactiveButtons} richMessage={richMessage} photoMaxWidth={480} photoFluid onOpenPhoto={onOpenPhoto} />}
          />
          {cap ? <div class="rich-photo-caption"><RichText node={cap.text || cap} messageId={messageId} onButton={onButton} documentUrls={documentUrls} inactiveButtons={inactiveButtons} />{cap.credit ? <div class="rich-photo-credit"><RichText node={cap.credit} messageId={messageId} onButton={onButton} documentUrls={documentUrls} inactiveButtons={inactiveButtons} /></div> : null}</div> : null}
        </div>
      );
    }
    case 'pageBlockTable': {
      const rows = block.rows || [];
      const cellAction = (c: any): { kind: string; data: string; url: string } | null => {
        const t = c?.text;
        if (!t) return null;
        if (t._ === 'textButton') {
          const ty = t.type || {};
          if (isDisabledButtonType(ty)) return { kind: 'disabled', data: '', url: '' };
          if (ty._ === 'inlineButtonTypeCallback' && ty.data != null) return { kind: 'callback', data: toBase64(ty.data), url: '' };
          if (typeof ty.url === 'string' && ty.url) return { kind: 'url', data: '', url: ty.url };
          if (typeof ty._ === 'string' && ty._.toLowerCase().includes('url') && typeof ty.url === 'string') return { kind: 'url', data: '', url: ty.url };
          return null;
        }
        if (t._ === 'textAnchor' && typeof t.name === 'string' && t.name) return { kind: 'callback', data: toB64Utf8(t.name), url: '' };
        return null;
      };
      const handleCell = (e: any, c: any) => {
        try {
          const target = e?.target as HTMLElement | null;
          if (target && typeof (target as any).closest === 'function' && (target as any).closest('.rich-cell-btn,.rich-btn')) return;
        } catch {}
        const act = cellAction(c);
        if (!act) return;
        if (act.kind === 'callback' && act.data && (isInactiveButtonData(act.data) || isButtonInactive(inactiveButtons, messageId, act.data))) return;
        if (act.kind === 'callback' && act.data) onButton?.(act.data, e);
        else if (act.kind === 'url' && act.url) window.open(act.url, '_blank', 'noopener');
      };
      return (
        <EmojiAutoplayContext.Provider value={false}>
        <table class={'rich-table' + (block.compact ? ' rich-table_compact' : '')}>
          <tbody>
            {rows.map((row: any, ri: number) => (
              <tr key={'rtr' + ri}>
                {(row.cells || []).map((c: any, ci: number) => {
                  const isHeaderCell = c.header;
                  const act = cellAction(c);
                  const inactive = !!act && (act.kind === 'disabled' || (act.kind === 'callback' && !!act.data && (isInactiveButtonData(act.data) || isButtonInactive(inactiveButtons, messageId, act.data))));
                  const clickable = !!act && !inactive;
                  const cls = cellCls({ ...c, header: !!isHeaderCell }) + (clickable ? ' rich-cell_clickable' : '') + (inactive ? ' rich-cell_inactive' : '');
                  const content = <RichText node={c.text} messageId={messageId} onButton={onButton} documentUrls={documentUrls} inactiveButtons={inactiveButtons} />;
                  return isHeaderCell
                    ? <th key={'rtc' + ci} class={cls} onClick={clickable ? (e: any) => handleCell(e, c) : undefined} style={clickable ? 'cursor:pointer' : undefined}>{content}</th>
                    : <td key={'rtc' + ci} class={cls} onClick={clickable ? (e: any) => handleCell(e, c) : undefined} style={clickable ? 'cursor:pointer' : undefined}>{content}</td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
        </EmojiAutoplayContext.Provider>
      );
    }
    case 'pageBlockButtonRow':
      return <ButtonRow block={block} messageId={messageId} onButton={onButton} documentUrls={documentUrls} inactiveButtons={inactiveButtons} />;
    case 'pageBlockDivider':
      return <hr class="md-hr" />;
    case 'pageBlockParagraph':
    case 'pageBlockAuthorDate':
      return <p class="rich-p"><RichText node={block.text} messageId={messageId} onButton={onButton} documentUrls={documentUrls} inactiveButtons={inactiveButtons} /></p>;
    case 'pageBlockBlockquote':
      return <blockquote class="rich-quote"><RichText node={block.text} messageId={messageId} onButton={onButton} documentUrls={documentUrls} inactiveButtons={inactiveButtons} /></blockquote>;
    case 'pageBlockBlockquoteBlocks': {
      const bqb = block as any;
      return (
        <blockquote class="rich-quote">
          {(bqb.blocks || []).map((sub: any, i: number) => (
            <div key={'bqb' + i} class="rich-block">
              <SafeBlock block={sub} messageId={messageId} onButton={onButton} documentUrls={documentUrls} inactiveButtons={inactiveButtons} richMessage={richMessage} photoMaxWidth={photoMaxWidth} photoFluid={photoFluid} onOpenPhoto={onOpenPhoto} />
            </div>
          ))}
          {bqb.caption ? <div class="rich-quote-caption"><RichText node={bqb.caption} messageId={messageId} onButton={onButton} documentUrls={documentUrls} inactiveButtons={inactiveButtons} /></div> : null}
        </blockquote>
      );
    }
    case 'pageBlockTitle':
    case 'pageBlockHeader':
    case 'pageBlockHeading':
    case 'pageBlockHeading1':
    case 'pageBlockHeading2':
    case 'pageBlockHeading3':
    case 'pageBlockHeading4':
    case 'pageBlockHeading5':
    case 'pageBlockHeading6':
    case 'pageBlockSubheader':
    case 'pageBlockKicker':
      return <h3 class="rich-h"><RichText node={block.text} messageId={messageId} onButton={onButton} documentUrls={documentUrls} inactiveButtons={inactiveButtons} /></h3>;
    case 'pageBlockSubtitle':
    case 'pageBlockFooter':
      return <p class="rich-footer"><RichText node={block.text} messageId={messageId} onButton={onButton} documentUrls={documentUrls} inactiveButtons={inactiveButtons} /></p>;
    case 'pageBlockDetails': {
      const det = block as any;
      return (
        <details class="rich-details" open={!!det.open}>
          <summary class="rich-details-title"><RichText node={det.title} messageId={messageId} onButton={onButton} documentUrls={documentUrls} inactiveButtons={inactiveButtons} /></summary>
          <div class="rich-details-body">
            {(det.blocks || []).map((b: any, i: number) => (
              <div key={'det' + i} class="rich-block">
                <SafeBlock block={b} messageId={messageId} onButton={onButton} documentUrls={documentUrls} inactiveButtons={inactiveButtons} richMessage={richMessage} photoMaxWidth={photoMaxWidth} photoFluid={photoFluid} onOpenPhoto={onOpenPhoto} />
              </div>
            ))}
          </div>
        </details>
      );
    }
    case 'pageBlockList': {
      const lst = block as any;
      return (
        <ul class="rich-list">
          {(lst.items || []).map((it: any, i: number) => (
            <li key={'li' + i} class="rich-list-item"><ListItemContent item={it} messageId={messageId} onButton={onButton} documentUrls={documentUrls} inactiveButtons={inactiveButtons} richMessage={richMessage} /></li>
          ))}
        </ul>
      );
    }
    case 'pageBlockOrderedList': {
      const lst = block as any;
      return (
        <ol class="rich-list rich-list_ordered">
          {(lst.items || []).map((it: any, i: number) => (
            <li key={'oli' + i} class="rich-list-item"><ListItemContent item={it} messageId={messageId} onButton={onButton} documentUrls={documentUrls} inactiveButtons={inactiveButtons} richMessage={richMessage} /></li>
          ))}
        </ol>
      );
    }
    case 'pageBlockPreformatted':
      return <pre class="rich-pre"><RichText node={(block as any).text} messageId={messageId} onButton={onButton} documentUrls={documentUrls} inactiveButtons={inactiveButtons} /></pre>;
    default: {
      if (block.text) return <p class="rich-p"><RichText node={block.text} messageId={messageId} onButton={onButton} documentUrls={documentUrls} inactiveButtons={inactiveButtons} /></p>;
      log.info('[RichMessage] unhandled block', block._);
      return <div class="rich-unknown">[block: {block._}]</div>;
    }
  }
}

export function RichMessageView({ richMessage, messageId, onButton, documentUrls, documentSources, inactiveButtons, className = '', onOpenPhoto }: {
  richMessage: any;
  messageId: number | string;
  onButton?: (data: string, e?: any) => void;
  documentUrls?: Record<number | string, string>;
  documentSources?: Record<number | string, string>;
  documentProgress?: Record<number | string, number>;
  inactiveButtons?: Record<string, true>;
  className?: string;
  onOpenPhoto?: (image: ImageSpec, index: number) => void;
}) {
  const blocks = richMessage?.blocks || [];
  if (blocks.length === 0) return null;
  setRichSources(messageId, documentSources);
  try {
    return (
      <div class={'rich-body' + (className ? ' ' + className : '')}>
        {blocks.map((b: any, i: number) => (
          <div key={'rblk' + i} class="rich-block">
            <SafeBlock block={b} messageId={messageId} onButton={onButton} documentUrls={documentUrls} inactiveButtons={inactiveButtons} richMessage={richMessage} onOpenPhoto={onOpenPhoto} />
          </div>
        ))}
      </div>
    );
  } catch (e: any) {
    log.error('[RichMessage] render failed', e);
    return <div class="rich-error">RichMessage render error: {String(e?.message || e)}</div>;
  }
}

function SafeBlock({ block, messageId, onButton, documentUrls, inactiveButtons, richMessage, photoMaxWidth = 480, photoFluid = false, onOpenPhoto }: { block: any; messageId: number | string; onButton?: (data: string, e?: any) => void; documentUrls?: Record<number | string, string>; inactiveButtons?: Record<string, true>; richMessage?: any; photoMaxWidth?: number; photoFluid?: boolean; onOpenPhoto?: (image: ImageSpec, index: number) => void }): any {
  try {
    return <Block block={block} messageId={messageId} onButton={onButton} documentUrls={documentUrls} inactiveButtons={inactiveButtons} richMessage={richMessage} photoMaxWidth={photoMaxWidth} photoFluid={photoFluid} onOpenPhoto={onOpenPhoto} />;
  } catch (e: any) {
    log.error('[RichMessage] block render failed', block?._ || '?', e);
    return <div class="rich-error">block error: {block?._ || '?'} — {String(e?.message || e)}</div>;
  }
}
