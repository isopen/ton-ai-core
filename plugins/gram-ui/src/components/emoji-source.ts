export type MediaSourceMap = Record<number | string, string> | undefined;

export const GLYPH_SOURCE = 'glyph';

export const UNKNOWN_SOURCE = 'unknown';

export const STREAM_SOURCE = 'stream';

export const DOC_SOURCE_PREFIXES = ['emojipack-', 'emoji-'];

export function resolveKeyedSource(key: string, sources: MediaSourceMap, fallback: string = UNKNOWN_SOURCE): string | undefined {
  if (!key) return fallback;
  return sources?.[key] || fallback;
}

export function lookupDocumentSource(docId: string | number | undefined, sources: MediaSourceMap, prefixes: readonly string[] = DOC_SOURCE_PREFIXES): string | undefined {
  if (docId == null || docId === '') return undefined;
  const id = String(docId);
  for (const prefix of prefixes) {
    const found = sources?.[prefix + id];
    if (found) return found;
  }
  return sources?.[id];
}

export function resolveEmojiSource(docId: string | number | undefined, sources: MediaSourceMap, prefixes?: readonly string[]): string {
  if (docId == null || docId === '') return GLYPH_SOURCE;
  return lookupDocumentSource(docId, sources, prefixes) || UNKNOWN_SOURCE;
}

export function resolveStickerSource(key: string, sources: MediaSourceMap): string {
  return resolveKeyedSource(key, sources, UNKNOWN_SOURCE) as string;
}


export function isStreamMediaUrl(url?: string): boolean {
  if (!url) return false;
  if (url.startsWith('/media/stream/')) return true;
  return /^(?:[a-z][a-z0-9+.-]*:)?\/\/[^/]+\/media\/stream\//i.test(url);
}

export function resolveMediaSource(url: string | undefined, source?: string, fallback: string = UNKNOWN_SOURCE): string {
  if (isStreamMediaUrl(url) || source === STREAM_SOURCE) return STREAM_SOURCE;
  return source || fallback;
}


export interface MediaFormatInfo {
  format: string;
  detail: string;
}

const MIME_FORMATS: Array<[RegExp, string]> = [
  [/^application\/x-tgsticker$/i, 'tgs'],
  [/^video\/mp4$/i, 'mp4'],
  [/^video\/webm$/i, 'webm'],
  [/^video\/quicktime$/i, 'mov'],
  [/^image\/webp$/i, 'webp'],
  [/^image\/jpeg$/i, 'jpeg'],
  [/^image\/jpg$/i, 'jpeg'],
  [/^image\/png$/i, 'png'],
  [/^image\/gif$/i, 'gif'],
  [/^image\/svg\+xml$/i, 'svg'],
  [/^application\/json$/i, 'json'],
];

export function formatFromMime(mime?: string): string {
  const value = String(mime || '').trim().toLowerCase().split(';')[0].trim();
  if (!value) return '';
  for (const [re, format] of MIME_FORMATS) if (re.test(value)) return format;
  const slash = value.indexOf('/');
  return slash >= 0 ? value.slice(slash + 1) : value;
}

export function formatFromUrl(url?: string): string {
  if (!url) return '';
  if (url.startsWith('data:')) {
    const m = /^data:([^;,]+)/i.exec(url);
    return formatFromMime(m ? m[1] : '');
  }
  const clean = url.split(/[?#]/)[0];
  const m = /\.([a-z0-9]{2,6})$/i.exec(clean);
  if (!m) return '';
  const ext = m[1].toLowerCase();
  if (ext === 'jpg' || ext === 'jpeg') return 'jpeg';
  if (ext === 'tgs') return 'tgs';
  if (ext === 'tgsticker') return 'tgs';
  if (ext === 'mp4' || ext === 'm4v') return 'mp4';
  if (ext === 'webm' || ext === 'webp' || ext === 'png' || ext === 'gif' || ext === 'svg') return ext;
  return ext;
}

function videoCodecName(doc: any): string {
  const attrs = Array.isArray(doc?.attributes) ? doc.attributes : [];
  const attr = attrs.find((a: any) => a?._ === 'documentAttributeVideo');
  const raw = String(attr?.video_codec || '').toLowerCase();
  if (!raw) return '';
  if (raw.includes('hvc') || raw.includes('hev') || raw.includes('h265')) return 'hvc1';
  if (raw.includes('avc') || raw.includes('h264')) return 'avc1';
  if (raw.includes('vp9') || raw.includes('vp09')) return 'vp9';
  if (raw.includes('av1') || raw.includes('av01')) return 'av1';
  return raw;
}

function formatBytes(size?: number): string {
  const n = Number(size);
  if (!Number.isFinite(n) || n <= 0) return '';
  if (n >= 1024 * 1024) return (n / (1024 * 1024)).toFixed(1) + ' MB';
  if (n >= 1024) return Math.round(n / 1024) + ' KB';
  return n + ' B';
}

function dimensionsOf(doc: any): string {
  const attrs = Array.isArray(doc?.attributes) ? doc.attributes : [];
  const video = attrs.find((a: any) => a?._ === 'documentAttributeVideo');
  const image = attrs.find((a: any) => a?._ === 'documentAttributeImageSize');
  const w = Number(video?.w || image?.w || doc?.w || 0);
  const h = Number(video?.h || image?.h || doc?.h || 0);
  return w > 0 && h > 0 ? w + '×' + h : '';
}

export function mediaFormatFromDocument(doc: any, url?: string): MediaFormatInfo {
  const mime = String(doc?.mime_type || '').trim().toLowerCase();
  const format = formatFromMime(mime) || formatFromUrl(url) || formatFromUrl(doc?.file_name);
  if (!format) return { format: '', detail: '' };
  const codec = videoCodecName(doc);
  const parts: string[] = [];
  if (codec) parts.push(codec + '/' + format);
  else if (mime) parts.push(mime);
  else if (format && format !== 'file') parts.push(format);
  const dims = dimensionsOf(doc);
  if (dims) parts.push(dims);
  const size = formatBytes(doc?.size);
  if (size) parts.push(size);
  return { format, detail: parts.join(' · ') };
}

export function mediaFormatFromUrl(url?: string): MediaFormatInfo {
  if (!url) return { format: '', detail: '' };
  const format = formatFromUrl(url);
  if (!format) return { format: '', detail: '' };
  if (url.startsWith('data:')) {
    const m = /^data:([^;,]+)/i.exec(url);
    return { format, detail: m ? m[1].toLowerCase() : format };
  }
  return { format, detail: format };
}

function extensionForFormat(format?: string): string {
  const value = String(format || '').trim().toLowerCase().split('/').pop() || '';
  if (value === 'jpeg' || value === 'jpg') return 'jpg';
  if (value === 'quicktime') return 'mov';
  if (value === 'x-matroska') return 'mkv';
  if (value === 'svg+xml') return 'svg';
  const clean = value.replace(/[^a-z0-9]+/g, '');
  return clean;
}

export function mediaDownloadFileName(doc: any, format?: string, url?: string, fallback = 'video'): string {
  const attrs = Array.isArray(doc?.attributes) ? doc.attributes : [];
  const fnAttr = attrs.find((a: any) => a?._ === 'documentAttributeFilename' && a?.file_name);
  const rawName = String(fnAttr?.file_name || doc?.file_name || fallback || 'video').trim().replace(/\\/g, '/').split('/').pop() || fallback || 'video';
  const ext = extensionForFormat(format || formatFromMime(doc?.mime_type) || formatFromUrl(url) || formatFromUrl(rawName));
  const dot = rawName.lastIndexOf('.');
  const hasExt = dot > 0 && dot < rawName.length - 1;
  if (ext) return (hasExt ? rawName.slice(0, dot) : rawName) + '.' + ext;
  if (hasExt) return rawName;
  return rawName + '.mp4';
}

export function mediaFormatFromPhoto(photo: any, url?: string): MediaFormatInfo {
  const mime = String(photo?.mime_type || '').trim().toLowerCase();
  const format = formatFromMime(mime) || formatFromUrl(url) || 'jpeg';
  const sizes = Array.isArray(photo?.sizes) ? photo.sizes : [];
  const matched = sizes.find((s: any) => s && (s.url === url || s.src === url));
  const selected = matched || sizes.slice().sort((a: any, b: any) => (Number(b?.w || 0) * Number(b?.h || 0)) - (Number(a?.w || 0) * Number(a?.h || 0)))[0];
  const parts: string[] = [mime || 'image/' + format];
  const w = Number(selected?.w || 0);
  const h = Number(selected?.h || 0);
  if (w > 0 && h > 0) parts.push(w + '×' + h);
  const size = formatBytes(selected?.size);
  if (size) parts.push(size);
  return { format, detail: parts.join(' · ') };
}

const docMediaFormats = new Map<string, MediaFormatInfo>();
const DOC_MEDIA_FORMATS_MAX = 2048;

function rememberDocFormat(docId: string | number | null | undefined, info: MediaFormatInfo): void {
  const id = docId == null ? '' : String(docId);
  if (!id || !info.format) return;
  const prev = docMediaFormats.get(id);
  if (prev && prev.format === info.format && prev.detail.length >= info.detail.length) return;
  docMediaFormats.delete(id);
  docMediaFormats.set(id, info);
  while (docMediaFormats.size > DOC_MEDIA_FORMATS_MAX) {
    const oldest = docMediaFormats.keys().next().value;
    if (oldest === undefined) break;
    docMediaFormats.delete(oldest);
  }
}

export function rememberMediaDocument(doc: any): void {
  if (!doc?.id) return;
  const info = mediaFormatFromDocument(doc);
  if (info.format) rememberDocFormat(doc.id, info);
}

function formatFromEmojiKind(kind?: string | null): MediaFormatInfo {
  if (kind === 'tgs') return { format: 'tgs', detail: 'application/x-tgsticker' };
  if (kind === 'video') return { format: 'webm', detail: 'video/webm' };
  if (kind === 'img') return { format: 'webp', detail: 'image/webp' };
  return { format: '', detail: '' };
}

export function resolveEmojiFormat(docId?: string | number | null, url?: string, kind?: string | null): MediaFormatInfo {
  const id = docId == null ? '' : String(docId);
  const known = id ? docMediaFormats.get(id) : undefined;
  if (known) return known;
  const byUrl = mediaFormatFromUrl(url);
  if (byUrl.format) return byUrl;
  return formatFromEmojiKind(kind);
}

function rememberEmojiKind(docId: string | number | null | undefined, kind: unknown): void {
  if (docId == null) return;
  const id = String(docId);
  if (!id || docMediaFormats.has(id)) return;
  const info = formatFromEmojiKind(typeof kind === 'string' ? kind : '');
  if (info.format) rememberDocFormat(id, info);
}

if (typeof window !== 'undefined') {
  window.addEventListener('tg-emoji-url', (e: Event) => {
    const detail = (e as CustomEvent).detail || {};
    if (detail.docId == null || !detail.url) return;
    const mime = String(detail.mime || '').trim().toLowerCase();
    const info = mime && mime !== 'application/octet-stream'
      ? mediaFormatFromDocument({ mime_type: mime }, String(detail.url))
      : { format: '', detail: '' };
    if (info.format) rememberDocFormat(detail.docId, info);
    else rememberEmojiKind(detail.docId, detail.kind);
  });
  window.addEventListener('tg-emoji-kind', (e: Event) => {
    const detail = (e as CustomEvent).detail || {};
    rememberEmojiKind(detail.docId, detail.kind);
  });
  window.addEventListener('tg-emoji-docs-ready', (e: Event) => {
    const entries = (e as CustomEvent).detail?.entries;
    if (!Array.isArray(entries)) return;
    for (const entry of entries) {
      if (!entry?.docId || !entry?.mime) continue;
      const info = mediaFormatFromDocument({ mime_type: entry.mime });
      if (info.format) rememberDocFormat(entry.docId, info);
    }
  });
  const onDocList = (e: Event) => {
    const documents = (e as CustomEvent).detail?.documents;
    if (!Array.isArray(documents)) return;
    for (const doc of documents) rememberMediaDocument(doc);
  };
  for (const eventName of ['tg-sticker-pack-ready', 'tg-sticker-recent-ready', 'tg-sticker-search-ready', 'tg-saved-gifs-ready']) {
    window.addEventListener(eventName, onDocList);
  }
}
