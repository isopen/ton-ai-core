import { h, Fragment } from '@ton-ai/atom/jsx-runtime';
import { memo, type ComponentType, VirtualList } from '@ton-ai/atom';
import { useEffect, useRef, useState, useCallback } from '@ton-ai/atom/hooks';
import { checkEmojiKind, observeVisibility, EmojiCanvas, getEmojiDocKind, useMessageFontSize } from './emoji-canvas.js';
import { usePickerDocUrl, usePickerDocKind, usePickerVisibility, type PickerMediaKind } from './picker-media.js';
import { AnimatedSticker } from './animated-sticker.js';
import { ensureEmojiStickers, getEmojiDocId, requestEmojiDownload, subscribeEmojiMap, ensureEmojiPicker, subscribeEmojiPicker, searchServerEmojis } from './emoji-store.js';
import { ensureStickerSets, ensureStickerPack, loadMoreStickerPack, searchStickers, subscribeStickers, getStickerSets, getStickerPack, getStickerRecent, findStickerSetForDoc, findDocById, getStickerSearch, ensureSavedGifs, subscribeGifs, getSavedGifs, getGifSearch, searchGifs, loadMoreGifs, ensureEmojiSets, subscribeEmojiSets, getEmojiSets, ensureFeaturedStickers, ensureFeaturedEmojiSets, getFeaturedStickers, getFeaturedEmojiSets, resolveDocGlyph, loadPickerRecent, savePickerRecent, PICKER_SETS_PAGE, type StickerPackState, type RecentEmoji } from './picker-store.js';
import { EmojiMoodStrip, type EmojiMoodEntry, type EmojiMoodStripHandle } from './emoji-mood-strip.js';
import { requestDocument, cancelDocumentDownload } from './media-source.js';
import { MediaSourceBadge } from './media-source-badge.js';
import { mediaFormatFromDocument, resolveEmojiFormat, resolveEmojiSource, resolveKeyedSource, resolveMediaSource } from './emoji-source.js';
import { EmojiPickerSettings } from './emoji-picker-settings.js';
import { STATIC_SKIN_TONE_BASES, getSupportedStaticCategories } from './static-emoji.js';
import { POPULAR_REACTION_EMOJIS, QUICK_REACTION_EMOJIS } from '../reaction-constants.js';
import { beginHeavyAnimation } from '../utils/heavy-animation.js';
import { clampMessageFontSize, readMessageFontSize, MESSAGE_FONT_DEFAULT, messageFontPx } from '../utils.js';
import { PreviewStrip, type PreviewStripHandle } from '../primitives/preview-strip.js';
import { Tabs } from '../primitives/tabs.js';
import { getLogger } from '@ton-ai/gram-debug';
import { t, S } from '@ton-ai/gram-lang';
import type { Dispatch } from '../state.js';

const pickerLog = getLogger('gram-ui:picker');

const ITEM_SIZE = 40;
const GAP = 2;
const HEADER_H = 24;

export function pickerCellSize(fontSize?: number): number {
  const f = clampMessageFontSize(fontSize ?? readMessageFontSize(), MESSAGE_FONT_DEFAULT);
  return Math.round(ITEM_SIZE * f / MESSAGE_FONT_DEFAULT);
}
const RECENT_MAX = 40;
const RECENT_KEY = 'tg-recent-emoji';

type PickerTab = 'emoji' | 'stickers' | 'gif';

export interface EmojiCategory {
  name: string;
  emojis: string[];
}

interface SlotPos {
  x: number;
  y: number;
  w: number;
  h: number;
}

function PickerCellImpl({ emoji, docId, size, url, coords, sharedCanvas, onPlayingChange, onPick, source }: {
  emoji: string;
  docId?: string;
  size: number;
  url: string;
  coords?: SlotPos;
  sharedCanvas?: HTMLCanvasElement | null;
  onPlayingChange: (playing: boolean) => void;
  onPick: (e: string) => void;
  source?: string;
}) {
  const ref = useRef<HTMLSpanElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [shown, setShown] = useState(false);
  const [kind, setKind] = useState<'video' | 'tgs' | 'img' | null>(null);
  const liveFont = useMessageFontSize();
  const esize = Math.round(size * liveFont / MESSAGE_FONT_DEFAULT);
  const playingRef = useRef(false);
  playingRef.current = playing;

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    return observeVisibility(el, 110, (v) => setShown(v));
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    return observeVisibility(el, 0, (v) => setPlaying(v));
  }, []);

  useEffect(() => {
    if (!shown) return;
    if (docId) requestEmojiDownload(docId, emoji, 1);
  }, [shown, docId, emoji]);

  useEffect(() => {
    if (!playing || !docId || url) return;
    requestEmojiDownload(docId, emoji, 2);
  }, [playing, shown, docId, url, emoji]);

  useEffect(() => {
    if (!shown || !docId || url) return;
    const timer = window.setInterval(() => {
      requestEmojiDownload(docId, emoji, 2);
    }, 4000);
    return () => window.clearInterval(timer);
  }, [shown, docId, emoji, url]);

  useEffect(() => {
    if (!shown || !docId || !url) return;
    let cancelled = false;
    checkEmojiKind(url).then((k) => { if (!cancelled && k) setKind(k); });
    return () => { cancelled = true; };
  }, [shown, docId, url]);

  useEffect(() => {
    onPlayingChange(playing && !!url);
  }, [playing, url]);

  const animate = !!docId && !!url && kind === 'tgs' && !!coords && !!sharedCanvas;
  const mediaFormat = resolveEmojiFormat(docId, url, kind || (docId ? getEmojiDocKind(docId) : null));
  const box = messageFontPx(size);
  return (
    <span
      ref={ref}
      class="tgui-emoji-cell"
      style={`width:${box};height:${box};position:relative`}
      onClick={() => onPick(emoji)}
    >
      {}
      <span class="tgui-emoji-cell-media">
      {animate ? (
        <AnimatedSticker
          tgsUrl={url}
          renderId={'emojipack-' + docId + ':' + esize}
          size={esize}
          sharedCanvas={sharedCanvas}
          coords={{ x: coords.x, y: coords.y }}
          noPlay={!playing}
        />
      ) : !!docId && !!url && kind === 'tgs' ? (
        <AnimatedSticker
          tgsUrl={url}
          renderId={'emojipack-' + docId + ':' + esize}
          size={esize}
          noPlay={!playing}
        />
      ) : playing && kind === 'video' ? (
        <video src={url} width={size} height={size} style={`width:${box};height:${box}`} loop muted playsinline autoplay />
      ) : playing && kind === 'img' ? (
        <img src={url} width={size} height={size} style={`width:${box};height:${box};object-fit:contain`} loading="lazy" decoding="async" />
      ) : (
        <span class="tgui-emoji-cell-glyph">{emoji}</span>
      )}
      </span>
      {url ? <MediaSourceBadge source={resolveMediaSource(url, source)} variant="dot" format={mediaFormat.format || undefined} formatDetail={mediaFormat.detail || undefined} loading={mediaFormat.format ? false : undefined} /> : null}
    </span>
  );
}

const PickerCell = memo(PickerCellImpl as unknown as ComponentType);

function CategorySection({ cat, index, mounted, limit, columns, documentUrls, documentSources, onPick, onNeedMore }: {
  cat: EmojiCategory;
  index: number;
  mounted: boolean;
  limit?: number;
  columns: number;
  documentUrls: Record<string, string>;
  documentSources?: Record<number | string, string>;
  onPick: (e: string) => void;
  onNeedMore?: (index: number) => void;
}) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const moreRef = useRef<HTMLDivElement | null>(null);
  const [playingMap, setPlayingMap] = useState<Record<number, boolean>>({});
  const [coords, setCoords] = useState<Record<number, SlotPos>>({});
  const coordsRef = useRef<Record<number, SlotPos>>({});
  coordsRef.current = coords;

  const totalItems = cat.emojis.length;
  const visibleCount = Math.min(limit ?? totalItems, totalItems);
  const hasMore = visibleCount < totalItems;
  const cell = pickerCellSize();
  const rows = Math.max(1, Math.ceil(visibleCount / columns));
  const reservedH = HEADER_H + rows * (cell + GAP) + (hasMore ? cell + GAP : 0) - GAP;

  const setCellPlaying = useCallback((i: number) => (p: boolean) => {
    setPlayingMap((prev) => (prev[i] === p ? prev : { ...prev, [i]: p }));
  }, []);

  useEffect(() => {
    if (!mounted || !hasMore || !onNeedMore) return;
    const el = moreRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) onNeedMore(index);
    }, { rootMargin: '160px' });
    io.observe(el);
    return () => io.disconnect();
  }, [mounted, hasMore, visibleCount, onNeedMore, index]);

  useEffect(() => {
    if (!mounted) {
      setPlayingMap((prev) => (Object.keys(prev).length === 0 ? prev : {}));
      return;
    }
    const grid = gridRef.current;
    const canvas = canvasRef.current;
    if (!grid || !canvas) return;
    const cache = { cw: 0, ch: 0, count: -1 };
    const measure = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const cw = Math.max(1, grid.clientWidth);
      const ch = Math.max(1, grid.clientHeight);
      const count = grid.querySelectorAll('.tgui-emoji-cell').length;
      if (cache.cw === cw && cache.ch === ch && cache.count === count
        && Object.keys(coordsRef.current).length === count) return;
      cache.cw = cw;
      cache.ch = ch;
      cache.count = count;
      const bw = Math.round(cw * dpr);
      const bh = Math.round(ch * dpr);
      if (canvas.width !== bw) canvas.width = bw;
      if (canvas.height !== bh) canvas.height = bh;
      canvas.style.width = cw + 'px';
      canvas.style.height = ch + 'px';
      const gr = grid.getBoundingClientRect();
      if (gr.width < 1 || gr.height < 1) return;
      const next: Record<number, SlotPos> = {};
      let idx = 0;
      let laidOut = 0;
      for (const el of Array.from(grid.querySelectorAll('.tgui-emoji-cell'))) {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) laidOut++;
        next[idx++] = { x: (r.left - gr.left) / cw, y: (r.top - gr.top) / ch, w: r.width, h: r.height };
      }
      if (laidOut === 0) return;
      const prev = coordsRef.current;
      if (Object.keys(prev).length !== Object.keys(next).length) {
        setCoords(next);
        return;
      }
      for (const k of Object.keys(next)) {
        const pk = prev[Number(k)];
        const nk = next[Number(k)];
        if (!pk || Math.abs(pk.x - nk.x) > 0.001 || Math.abs(pk.y - nk.y) > 0.001) {
          setCoords(next);
          return;
        }
      }
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(grid);
    return () => ro.disconnect();
  }, [mounted, columns]);

  const cells: any[] = [];
  for (let i = 0; i < visibleCount; i++) {
    const e = cat.emojis[i];
    const docId = getEmojiDocId(e);
    const url = docId ? (documentUrls['emojipack-' + docId] || '') : '';
    cells.push(
      <PickerCell
        key={docId || e}
        emoji={e}
        docId={docId}
        size={ITEM_SIZE}
        url={url}
        coords={coords[i]}
        sharedCanvas={canvasRef.current}
        onPlayingChange={setCellPlaying(i)}
        onPick={onPick}
        source={resolveEmojiSource(docId, documentSources)}
      />,
    );
  }

  return (
    <div class="tgui-emoji-cat" style={`height:${reservedH}px`}>
      <div class="tgui-emoji-cat-header">{cat.name}</div>
      {mounted ? (
        <div ref={gridRef} class="tgui-emoji-grid" style={`position:relative;grid-template-columns:repeat(${columns}, minmax(0, 1fr))`}>
          {cells}
          {hasMore && (
            <div ref={moreRef} class="tgui-emoji-cat-more" style="width:100%" />
          )}
          <canvas ref={canvasRef} class="tgui-emoji-shared-canvas" style="position:absolute;left:0;top:0;pointer-events:none" />
        </div>
      ) : null}
    </div>
  );
}

const STATIC_SEARCH_LIMIT = 200;

function emojiGlyphKey(glyph: string): string {
  return glyph.replace(/[\uFE0E\uFE0F]/g, '');
}

let staticGlyphMap: Map<string, { glyph: string; name: string }> | null = null;

function getStaticGlyphMap(): Map<string, { glyph: string; name: string }> {
  if (staticGlyphMap) return staticGlyphMap;
  const map = new Map<string, { glyph: string; name: string }>();
  for (const cat of getSupportedStaticCategories()) {
    for (const [glyph, name] of cat.emojis) {
      const key = emojiGlyphKey(glyph);
      if (!map.has(key)) map.set(key, { glyph, name });
    }
  }
  staticGlyphMap = map;
  return map;
}

function searchStaticEmojis(query: string): Array<{ glyph: string; name: string }> {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const out: Array<{ glyph: string; name: string }> = [];
  for (const cat of getSupportedStaticCategories()) {
    for (const [glyph, name] of cat.emojis) {
      if (name.toLowerCase().includes(q)) {
        out.push({ glyph, name });
        if (out.length >= STATIC_SEARCH_LIMIT) return out;
      }
    }
  }
  return out;
}

function searchStaticEmojisByEmoticons(emoticons: string[]): Array<{ glyph: string; name: string }> {
  const map = getStaticGlyphMap();
  const seen = new Set<string>();
  const out: Array<{ glyph: string; name: string }> = [];
  for (const raw of emoticons) {
    const key = emojiGlyphKey(String(raw || ''));
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const hit = map.get(key);
    if (hit) out.push(hit);
  }
  return out;
}

const SKIN_TONES = ['', '🏻', '🏼', '🏽', '🏾', '🏿'];
const SKIN_TONE_BASES = new Set<string>(STATIC_SKIN_TONE_BASES);

function applySkinTone(glyph: string, tone: string): string {
  if (!tone || !SKIN_TONE_BASES.has(glyph)) return glyph;
  const cps = [...glyph];
  if (cps[cps.length - 1] === '\uFE0F') cps.pop();
  cps.splice(1, 0, tone);
  return cps.join('');
}

function SkinToneButton({ tone, onTone }: { tone: string; onTone: (tone: string) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div class="skin-wrap">
      <button type="button" class="skin-btn" aria-haspopup="true" aria-expanded={open ? 'true' : 'false'} aria-label={t(S.PICKER_SKIN_TONE)} title={t(S.PICKER_SKIN_TONE)} onClick={() => setOpen((v) => !v)}>{'👋' + tone}</button>
      {open ? (
        <div class="skin-pop">
          <div class="skin-options">
            {SKIN_TONES.map((value) => (
              <button key={value || 'default'} type="button" class={'skin-opt' + (value === tone ? ' active' : '')} aria-label={t(S.PICKER_SKIN_TONE) + (value ? ' ' + value : '')} aria-pressed={value === tone ? 'true' : 'false'} onClick={() => { onTone(value); setOpen(false); }}>{'👋' + value}</button>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}



type EmojiListRow =
  | { kind: 'header'; key: string; catKey: string; title: string; variant: 'section' | 'pack'; skin?: boolean }
  | { kind: 'glyphs'; key: string; catKey: string; items: Array<readonly [string, string]> }
  | { kind: 'docs'; key: string; catKey: string; packId: string; docs: any[]; placeholder?: number }
  | { kind: 'recent'; key: string; catKey: string; entries: RecentEmoji[] }
  | { kind: 'searchDocs'; key: string; catKey: string }
  | { kind: 'note'; key: string; catKey: string; text: string };

type StickerListRow =
  | { kind: 'stickers'; key: string; packId?: string; packAccessHash?: string; docs: any[]; premium?: boolean }
  | { kind: 'header'; key: string; title: string; count?: number }
  | { kind: 'note'; key: string; text: string };

type GifListRow =
  | { kind: 'gifs'; key: string; docs: any[]; ratioSum: number; widthPercent: number }
  | { kind: 'header'; key: string; title: string }
  | { kind: 'note'; key: string; text: string };

const GIF_ROW_TARGET_RATIO = 3.4;
const GIF_MIN_RATIO = 0.5;
const GIF_MAX_RATIO = 2.8;

function gifAspectRatio(doc: any): number {
  const attrs = Array.isArray(doc?.attributes) ? doc.attributes : [];
  const videoAttr = attrs.find((a: any) => a?._ === 'documentAttributeVideo');
  const w = Number(videoAttr?.w || 0);
  const h = Number(videoAttr?.h || 0);
  const raw = w > 0 && h > 0 ? w / h : 4 / 3;
  const safe = Number.isFinite(raw) && raw > 0 ? raw : 4 / 3;
  return Number(Math.max(GIF_MIN_RATIO, Math.min(GIF_MAX_RATIO, safe)).toFixed(4));
}

function buildGifRows(docs: any[], prefix = 'gif'): GifListRow[] {
  const groups: Array<{ docs: any[]; sum: number }> = [];
  let current: any[] = [];
  let sum = 0;
  for (const doc of docs) {
    current.push(doc);
    sum += gifAspectRatio(doc);
    if (sum >= GIF_ROW_TARGET_RATIO) {
      groups.push({ docs: current, sum });
      current = [];
      sum = 0;
    }
  }
  if (current.length) groups.push({ docs: current, sum });
  return groups.map((group, index) => {
    const isShortTail = index === groups.length - 1 && group.sum < GIF_ROW_TARGET_RATIO;
    const widthPercent = isShortTail
      ? Number(Math.min(100, (group.sum / GIF_ROW_TARGET_RATIO) * 100).toFixed(2))
      : 100;
    return { kind: 'gifs', key: prefix + '-r' + index, docs: group.docs, ratioSum: group.sum, widthPercent };
  });
}

function chunkIntoRows<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  const step = Math.max(1, size);
  for (let i = 0; i < arr.length; i += step) out.push(arr.slice(i, i + step));
  return out;
}

function docKeyId(prefix: string, doc: any): string {
  return prefix + String(doc?.id ?? '');
}

function readTopVisibleRowKey(vl: HTMLElement): string {
  const rows = Array.from(vl.children) as HTMLElement[];
  const vr = vl.getBoundingClientRect();
  const top = vr.top + 16;
  if (vl.scrollHeight > vl.clientHeight + 2 && vl.scrollTop + vl.clientHeight >= vl.scrollHeight - 2) {
    for (let i = rows.length - 1; i >= 0; i -= 1) {
      const k = rows[i].getAttribute('data-vl-key');
      if (k && k !== 'bottom-spacer') return k;
    }
  }
  let first = '';
  for (const el of rows) {
    const k = el.getAttribute('data-vl-key');
    if (!k || k === 'bottom-spacer') continue;
    if (!first) first = k;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 && r.height <= 0) continue;
    if (r.bottom > top) return k;
  }
  return first;
}

function StickerCellImpl({ doc, documentUrls, documentSources, size = 72, premium, setId, accessHash, onPick }: { doc: any; documentUrls: Record<string, string>; documentSources?: Record<number | string, string>; size?: number; premium?: boolean; setId?: string; accessHash?: string; onPick: (doc: any, setId?: string, accessHash?: string) => void }) {
  const ref = useRef<HTMLButtonElement | null>(null);
  const key = docKeyId('sticker-', doc);
  const docId = doc?.id != null ? String(doc.id) : '';
  const url = usePickerDocUrl(docId, (documentUrls as any)[key] || '');
  const storeKind = usePickerDocKind(docId, url);
  const visible = usePickerVisibility(ref, 60);
  const mime = String(doc?.mime_type || '').toLowerCase();
  const kind: PickerMediaKind = mime === 'application/x-tgsticker' ? 'tgs' : mime.startsWith('video/') ? 'video' : mime ? 'img' : (storeKind || 'img');
  const showMedia = !!url && (kind !== 'video' || visible);
  const source = resolveMediaSource(url, resolveKeyedSource(key, documentSources));
  const docFormat = mediaFormatFromDocument(doc, url);
  const mediaFormat = docFormat.format ? docFormat : resolveEmojiFormat(docId, url, kind);
  const requestedRef = useRef(false);
  const urlRef = useRef(url);
  urlRef.current = url;
  useEffect(() => {
    if (!visible || url || !doc?.id) return;
    requestedRef.current = true;
    requestDocument(doc, key, 1, { tag: 'PickerSticker' });
  }, [visible, url, key]);
  useEffect(() => {
    if (!requestedRef.current) return;
    if (!visible && !url) {
      requestedRef.current = false;
      cancelDocumentDownload(key);
    }
  }, [visible, url, key]);
  useEffect(() => () => {
    if (requestedRef.current && !urlRef.current) cancelDocumentDownload(key);
  }, [key]);
  return (
    <button ref={ref} type="button" class="sticker" onClick={() => onPick(doc, setId, accessHash)} aria-label="Sticker">
      {premium ? <span class="sticker-premium" aria-hidden="true"><svg width={12} height={12} viewBox="0 0 24 24"><path d="M12 2l2.9 6.3 6.9.8-5.1 4.7 1.4 6.8L12 17.3 5.9 20.6l1.4-6.8L2.2 9.1l6.9-.8z" fill="currentColor" /></svg></span> : null}
      {!url || !showMedia ? <span class="picker-sk" /> : kind === 'tgs' ? (
        <AnimatedSticker tgsUrl={url} renderId={key + ':' + size} size={size} />
      ) : kind === 'video' ? (
        <video src={url} width={size} height={size} style={`width:${size}px;height:${size}px;object-fit:contain`} loop muted playsinline autoplay />
      ) : (
        <img src={url} width={size} height={size} style={`width:${size}px;height:${size}px;object-fit:contain`} loading="lazy" decoding="async" />
      )}
      {showMedia ? <MediaSourceBadge source={source} variant="dot" format={mediaFormat.format} formatDetail={mediaFormat.detail} loading={false} /> : null}
    </button>
  );
}

const StickerCell = memo(StickerCellImpl as unknown as ComponentType);

export function EmojiDocCell({ docId, glyph, documentUrls, documentSources, onPick, doc }: { docId: string; glyph: string; documentUrls: Record<string, string>; documentSources?: Record<number | string, string>; onPick: () => void; doc?: any }) {
  const ref = useRef<HTMLButtonElement | null>(null);
  const liveFont = useMessageFontSize();
  const esize = Math.round(ITEM_SIZE * liveFont / MESSAGE_FONT_DEFAULT);
  const box = messageFontPx(ITEM_SIZE);
  const key = 'emojipack-' + docId;
  const propUrl = docId ? documentUrls[key] || '' : '';
  const emojiUrl = usePickerDocUrl(docId, propUrl);
  const storeKind = usePickerDocKind(docId, emojiUrl);
  const visible = usePickerVisibility(ref, 60);
  const mime = String(doc?.mime_type || '').toLowerCase();
  const [fallbackKind, setFallbackKind] = useState<'video' | 'tgs' | 'img' | null>(null);
  useEffect(() => {
    if (!emojiUrl || mime || storeKind) {
      setFallbackKind(null);
      return;
    }
    let cancelled = false;
    checkEmojiKind(emojiUrl).then((k) => {
      if (!cancelled) setFallbackKind(k || 'img');
    });
    return () => { cancelled = true; };
  }, [emojiUrl, mime, storeKind]);
  const kind: 'video' | 'tgs' | 'img' | null = mime === 'application/x-tgsticker'
    ? 'tgs'
    : mime.startsWith('video/')
      ? 'video'
      : mime
        ? 'img'
        : storeKind || fallbackKind;
  const showMedia = !!emojiUrl && !!kind && (kind !== 'video' || visible);
  const source = resolveMediaSource(emojiUrl, resolveEmojiSource(docId, documentSources));
  const docFormat = mediaFormatFromDocument(doc, emojiUrl);
  const mediaFormat = docFormat.format ? docFormat : resolveEmojiFormat(docId, emojiUrl, kind);
  useEffect(() => {
    if (emojiUrl) pickerLog.info('[cell] url doc=' + docId + ' len=' + emojiUrl.length);
  }, [emojiUrl, docId]);
  const requestedRef = useRef(false);
  const urlRef = useRef(emojiUrl);
  urlRef.current = emojiUrl;
  useEffect(() => {
    if (!visible || !docId || emojiUrl) return;
    requestedRef.current = true;
    pickerLog.info('[cell] request doc=' + docId + ' visible=' + visible + ' mime=' + mime);
    if (doc?.id) requestDocument(doc, key, 1, { tag: 'PickerEmoji' });
    else requestEmojiDownload(docId, glyph, 1, undefined, true);
  }, [visible, docId, emojiUrl, doc, key, glyph, mime]);
  useEffect(() => {
    if (!requestedRef.current) return;
    if (!visible && !emojiUrl) {
      requestedRef.current = false;
      cancelDocumentDownload(key);
    }
  }, [visible, emojiUrl, key]);
  useEffect(() => () => {
    if (requestedRef.current && !urlRef.current) cancelDocumentDownload(key);
  }, [key]);
  return (
    <button ref={ref} type="button" class="emoji-doc" onClick={onPick} aria-label="Emoji">
      <span class="emoji-doc-media" style={`width:${box};height:${box}`}>
        {!showMedia ? <span class="picker-sk" /> : kind === 'tgs' ? (
          <AnimatedSticker tgsUrl={emojiUrl} renderId={key + ':' + esize} size={esize} />
        ) : kind === 'video' ? (
          <video src={emojiUrl} width={esize} height={esize} style={`width:${esize}px;height:${esize}px;object-fit:contain`} loop muted playsinline autoplay />
        ) : (
          <img src={emojiUrl} width={esize} height={esize} style={`width:${esize}px;height:${esize}px;object-fit:contain`} loading="lazy" decoding="async" />
        )}
      </span>
      {showMedia ? <MediaSourceBadge source={source} variant="dot" format={mediaFormat.format} formatDetail={mediaFormat.detail} loading={false} /> : null}
    </button>
  );
}

function GifCellImpl({ doc, documentUrls, documentSources, onPick, ratioSum }: { doc: any; documentUrls: Record<string, string>; documentSources?: Record<number | string, string>; onPick: (doc: any) => void; ratioSum?: number }) {
  const ref = useRef<HTMLButtonElement | null>(null);
  const key = docKeyId('gif-', doc);
  const docId = doc?.id != null ? String(doc.id) : '';
  const url = usePickerDocUrl(docId, (documentUrls as any)[key] || '');
  const storeKind = usePickerDocKind(docId, url);
  const visible = usePickerVisibility(ref, 0);
  const mime = String(doc?.mime_type || '').toLowerCase();
  const isVideo = mime.startsWith('video/') || storeKind === 'video';
  const ratio = gifAspectRatio(doc);
  const grow = ratioSum && ratioSum > 0 ? Number((ratio / ratioSum).toFixed(5)) : ratio;
  const aspectStyle = `flex:${grow} 1 0;aspect-ratio:${ratio}`;
  const requestedRef = useRef(false);
  const urlRef = useRef(url);
  urlRef.current = url;
  useEffect(() => {
    if (url) pickerLog.info('[gif] url key=' + key + ' len=' + url.length);
  }, [url, key]);
  useEffect(() => {
    if (!visible || url || !doc?.id) return;
    pickerLog.info('[gif] request key=' + key + ' visible=' + visible + ' mime=' + String(doc?.mime_type || ''));
    requestedRef.current = true;
    requestDocument(doc, key, 1, { tag: 'PickerGif' });
  }, [visible, url, key]);
  useEffect(() => {
    if (!requestedRef.current) return;
    if (!visible && !url) {
      requestedRef.current = false;
      cancelDocumentDownload(key);
    }
  }, [visible, url, key]);
  useEffect(() => () => {
    if (requestedRef.current && !urlRef.current) cancelDocumentDownload(key);
  }, [key]);
  const showMedia = !!url && (!isVideo || visible);
  const source = resolveMediaSource(url, resolveKeyedSource(key, documentSources));
  const docFormat = mediaFormatFromDocument(doc, url);
  const mediaFormat = docFormat.format ? docFormat : resolveEmojiFormat(docId, url, isVideo ? 'video' : 'img');
  return (
    <button ref={ref} type="button" class="gif" style={aspectStyle} onClick={() => onPick(doc)} aria-label="GIF">
      {!showMedia ? <span class="picker-sk" /> : isVideo ? (
        <video src={url} style="width:100%;height:100%;object-fit:cover" loop muted playsinline autoplay />
      ) : (
        <img src={url} style="width:100%;height:100%;object-fit:cover" loading="lazy" decoding="async" />
      )}
      {showMedia ? <MediaSourceBadge source={source} variant="dot" format={mediaFormat.format} formatDetail={mediaFormat.detail} loading={false} /> : null}
    </button>
  );
}

const GifCell = memo(GifCellImpl as unknown as ComponentType);

function StickerPackSectionImpl({ s, documentUrls, documentSources, onPick }: { s: { id: string; title: string; accessHash: string }; documentUrls: Record<string, string>; documentSources?: Record<number | string, string>; onPick: (doc: any, setId?: string, accessHash?: string) => void }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [mounted, setMounted] = useState(false);
  const pack = getStickerPack(s.id);
  const docs = pack?.documents || [];
  const total = pack?.total || docs.length;
  const reservedH = Math.ceil(Math.max(total, docs.length) / 3) * 106;

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setMounted(true);
      return;
    }
    const io = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        setMounted(true);
        io.disconnect();
      }
    }, { rootMargin: '400px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  return (
    <div ref={ref} id={'pack-' + s.id} style={mounted ? undefined : `min-height:${reservedH}px`}>
      {mounted ? (
        <div class="sticker-grid">
          {docs.map((d: any) => (
            <StickerCell key={String(d?.id)} doc={d} documentUrls={documentUrls} documentSources={documentSources} premium={!!pack?.premium} setId={s.id} accessHash={s.accessHash} onPick={onPick} />
          ))}
        </div>
      ) : null}
    </div>
  );
}

const StickerPackSection = memo(StickerPackSectionImpl as unknown as ComponentType);



function PackPreviewImpl({ set, kind, documentUrls, documentSources }: { set: { id: string; title: string; thumb?: any; accessHash?: string }; kind: 'emoji' | 'stickers'; documentUrls: Record<string, string>; documentSources?: Record<number | string, string> }) {
  const wrapRef = useRef<HTMLSpanElement | null>(null);
  const visible = usePickerVisibility(wrapRef, 60);
  const pack = getStickerPack(set.id);
  const doc = pack?.documents?.[0] || set.thumb;
  const docId = doc?.id != null ? String(doc.id) : '';
  const mediaKey = docId ? (kind === 'emoji' ? 'emojipack-' : 'sticker-') + docId : '';
  const propUrl = mediaKey ? documentUrls[mediaKey] || '' : '';
  const mediaUrl = usePickerDocUrl(docId, propUrl);
  const storeKind = usePickerDocKind(docId, mediaUrl);
  useEffect(() => {
    if (!visible || !set.id) return;
    ensureStickerPack(set.id, set.accessHash || '0');
  }, [visible, set.id, set.accessHash]);
  useEffect(() => {
    if (mediaUrl) pickerLog.info('[preview] url key=' + mediaKey + ' len=' + mediaUrl.length);
  }, [mediaUrl, mediaKey]);
  const requestedRef = useRef(false);
  const urlRef = useRef(mediaUrl);
  urlRef.current = mediaUrl;
  useEffect(() => {
    if (!visible || !doc || !docId || mediaUrl) {
      if (!visible && requestedRef.current && !mediaUrl) {
        requestedRef.current = false;
        cancelDocumentDownload(mediaKey);
      }
      return;
    }
    requestedRef.current = true;
    pickerLog.info('[preview] request key=' + mediaKey + ' kind=' + kind + ' mime=' + String(doc?.mime_type || '') + ' docId=' + docId);
    requestDocument(doc, mediaKey, 1, { tag: 'PickerPackIcon' });
  }, [visible, doc, docId, mediaUrl, mediaKey, kind]);
  useEffect(() => () => {
    if (requestedRef.current && !urlRef.current) cancelDocumentDownload(mediaKey);
  }, [mediaKey]);

  const mime = String(doc?.mime_type || '').toLowerCase();
  const mediaType: PickerMediaKind | null = mime === 'application/x-tgsticker'
    ? 'tgs'
    : mime.startsWith('video/')
      ? 'video'
      : mime
        ? 'img'
        : storeKind;
  const showMedia = !!doc && !!mediaUrl && !!mediaType && (mediaType !== 'video' || visible);
  const source = mediaKey ? resolveMediaSource(mediaUrl, resolveKeyedSource(mediaKey, documentSources)) : undefined;
  const docFormat = mediaFormatFromDocument(doc, mediaUrl);
  const mediaFormat = docFormat.format ? docFormat : resolveEmojiFormat(docId, mediaUrl, mediaType);
  let content: any;
  if (!showMedia) {
    content = <span class="picker-sk" />;
  } else if (mediaType === 'tgs') {
    content = <AnimatedSticker tgsUrl={mediaUrl} renderId={mediaKey + ':28'} size={28} />;
  } else if (mediaType === 'video') {
    content = <video src={mediaUrl} width={28} height={28} style="width:28px;height:28px;object-fit:contain" loop muted playsinline autoplay />;
  } else {
    content = <img src={mediaUrl} width={28} height={28} style="width:28px;height:28px;object-fit:contain" loading="lazy" decoding="async" />;
  }
  return <span ref={wrapRef} class="pack-preview">{content}{showMedia ? <MediaSourceBadge source={source} variant="dot" format={mediaFormat.format} formatDetail={mediaFormat.detail} loading={false} /> : null}</span>;
}

const PackPreview = PackPreviewImpl;

function PickerIcon({ name }: { name: string }) {
  const size = 22;
  if (name === 'search') return <svg width={20} height={20} viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.7" fill="none" stroke="currentColor" stroke-width="1.8" /><path d="M16 16l5 5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" /></svg>;
  if (name === 'clock') return <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="1.8" /><path d="M12 7v5l3.2 2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" /></svg>;
  if (name === 'smile') return <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="1.8" /><circle cx="9" cy="10" r="1" fill="currentColor" /><circle cx="15" cy="10" r="1" fill="currentColor" /><path d="M8.5 14c1 1.6 2.2 2.2 3.5 2.2s2.5-.6 3.5-2.2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" /></svg>;
  if (name === 'sticker') return <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4.5h14A1.5 1.5 0 0120.5 6v9.5L15 20H6A1.5 1.5 0 014.5 18.5V6A1.5 1.5 0 016 4.5z" fill="none" stroke="currentColor" stroke-width="1.7" /><path d="M15 20v-4a1 1 0 011-1h4" fill="none" stroke="currentColor" stroke-width="1.7" /></svg>;
  if (name === 'gif') return <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5.5" width="17" height="13" rx="2" fill="none" stroke="currentColor" stroke-width="1.7" /><path d="M7 10.5h3v3H8v-1M13 10.5h3M13 13.5v-3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" /></svg>;
  if (name === 'gift') return <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true"><path d="M4 10h16v10H4zM3 7.5h18v3H3zM12 7.5V20M12 7.5C8 7.5 7 6 7 4.7S8 3 9.2 3c1.8 0 2.8 2.7 2.8 4.5zm0 0c4 0 5-1.5 5-2.8S16 3 14.8 3C13 3 12 5.7 12 7.5z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" /></svg>;
  if (name === 'gear') return <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true"><path d="M19.14 12.94c.04-.3.06-.61.06-.94 0-.32-.02-.64-.07-.94l2.03-1.58a.49.49 0 0 0 .12-.61l-1.92-3.32a.49.49 0 0 0-.59-.22l-2.39.96c-.5-.38-1.03-.7-1.62-.94l-.36-2.54a.48.48 0 0 0-.48-.41h-3.84c-.24 0-.43.17-.47.41l-.36 2.54c-.59.24-1.13.57-1.62.94l-2.39-.96c-.22-.08-.47 0-.59.22L2.74 8.87c-.12.21-.08.47.12.61l2.03 1.58c-.05.3-.09.63-.09.94s.02.64.07.94l-2.03 1.58a.49.49 0 0 0-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .44-.17.47-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32c.12-.22.07-.47-.12-.61l-2.01-1.58zM12 15.6c-1.98 0-3.6-1.62-3.6-3.6s1.62-3.6 3.6-3.6 3.6 1.62 3.6 3.6-1.62 3.6-3.6 3.6z" fill="currentColor" /></svg>;
  if (name === 'back') return <svg width={20} height={20} viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11H7.8l4.6-4.6a1 1 0 0 0-1.4-1.4L4.6 11.4a1 1 0 0 0 0 1.4L11 19.2a1 1 0 0 0 1.4-1.4L7.8 13H20a1 1 0 0 0 0-2Z" fill="currentColor" /></svg>;
  return <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.4" fill="currentColor" /><circle cx="12" cy="12" r="1.4" fill="currentColor" /><circle cx="19" cy="12" r="1.4" fill="currentColor" /></svg>;
}

export function EmojiPicker({ dispatch, documentUrls, documentSources, onPick, onClose, className = '', mode = 'default', recentKey }: { dispatch?: Dispatch; documentUrls: Record<string, string>; documentSources?: Record<number | string, string>; onPick?: (emoji: string, docId?: string) => void; onClose?: () => void; className?: string; mode?: 'default' | 'reaction'; recentKey?: string }) {
  const reactionMode = mode === 'reaction';
  const recentStoreKey = recentKey || RECENT_KEY;
  const inputId = reactionMode ? 'reactionPickerSearch' : 'pickerSearch';
  const cell = pickerCellSize();
  const [tab, setTab] = useState<PickerTab>('emoji');
  const [recent, setRecent] = useState<RecentEmoji[]>([]);
  const [columns, setColumns] = useState(8);
  const [query, setQuery] = useState('');
  const [, setMapVersion] = useState(0);
  const [, setStoreVersion] = useState(0);
  const [visibleSets, setVisibleSets] = useState(PICKER_SETS_PAGE);
  const [visibleFeaturedStickerSets, setVisibleFeaturedStickerSets] = useState(PICKER_SETS_PAGE);
  const [visibleEmojiSets, setVisibleEmojiSets] = useState(PICKER_SETS_PAGE);
  const [visibleFeaturedEmojiSets, setVisibleFeaturedEmojiSets] = useState(PICKER_SETS_PAGE);
  const [emojiJumpKey, setEmojiJumpKey] = useState<string | undefined>(undefined);
  const [emojiJumpNonce, setEmojiJumpNonce] = useState(0);
  const [stickerJumpKey, setStickerJumpKey] = useState<string | undefined>(undefined);
  const [stickerJumpNonce, setStickerJumpNonce] = useState(0);
  const [skinTone, setSkinTone] = useState('');
  const [activeMood, setActiveMood] = useState('');
  const [emojiMood, setEmojiMood] = useState<{ key: string; title: string; emoticons: string[] } | null>(null);
  const [searchFocused, setSearchFocused] = useState(false);
  const [moodScrolled, setMoodScrolled] = useState(false);
  const moodStripRef = useRef<EmojiMoodStripHandle | null>(null);
  const [activeCat, setActiveCat] = useState(0);
  const [activePackId, setActivePackId] = useState('');
  const activeCatRef = useRef(0);
  const activePackIdRef = useRef('');
  const stripDriveRef = useRef('');
  const catStripRef = useRef<PreviewStripHandle | null>(null);
  const packStripRef = useRef<PreviewStripHandle | null>(null);
  const emojiRowsRef = useRef<EmojiListRow[]>([]);
  const catEntriesRef = useRef<Array<{ key: string }>>([]);
  const stickerRowsRef = useRef<StickerListRow[]>([]);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const skipFocusCloseRef = useRef(false);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const recentRef = useRef<RecentEmoji[]>(recent);
  recentRef.current = recent;

  const emojiQuery = query.trim();
  const emojiMoodActive = tab === 'emoji' ? emojiMood : null;
  const staticSearch = tab === 'emoji'
    ? (emojiQuery ? searchStaticEmojis(emojiQuery) : (emojiMoodActive ? searchStaticEmojisByEmoticons(emojiMoodActive.emoticons) : null))
    : null;
  const searchResults = tab === 'emoji'
    ? (emojiQuery ? searchServerEmojis(emojiQuery) : (emojiMoodActive ? [] : null))
    : null;
  const stickerSearchState = getStickerSearch();
  const stickerSets = getStickerSets();
  const emojiSetsList = getEmojiSets();
  const featuredStickerList = getFeaturedStickers();
  const featuredEmojiList = getFeaturedEmojiSets() || [];
  const savedGifs = getSavedGifs();
  const gifSearch = getGifSearch();
  const stickerRecent = getStickerRecent();

  const clearStripDrive = useCallback(() => {
    stripDriveRef.current = '';
  }, []);

  const onPanelUserInput = useCallback((e: any) => {
    const target = e?.target as Element | null;
    if (target && typeof target.closest === 'function' && target.closest('.cat-row')) return;
    stripDriveRef.current = '';
  }, []);

  const ensureCatPreviewFocused = useCallback((key: string) => {
    const strip = catStripRef.current;
    const scroller = strip?.getScroller();
    if (!strip || !scroller) return;
    const child = Array.from(scroller.children).find((el) => el.getAttribute('data-cat-key') === key) as HTMLElement | undefined;
    strip.scrollToChild(child || null);
  }, []);

  const ensurePackPreviewFocused = useCallback((id: string) => {
    const strip = packStripRef.current;
    const scroller = strip?.getScroller();
    if (!strip || !scroller) return;
    const child = Array.from(scroller.children).find((el) => el.getAttribute('data-pack-id') === id) as HTMLElement | undefined;
    strip.scrollToChild(child || null);
  }, []);

  useEffect(() => {
    void loadPickerRecent(recentStoreKey, RECENT_MAX).then((list) => {
      if (list.length > 0) {
        recentRef.current = list;
        setRecent(list);
      }
    });
    const stopHeavy = beginHeavyAnimation(350);
    ensureEmojiStickers();
    ensureEmojiPicker();
    const unsubMap = subscribeEmojiMap(() => setMapVersion((v) => v + 1));
    const unsubPicker = subscribeEmojiPicker(() => setStoreVersion((v) => v + 1));
    const unsubStickers = subscribeStickers(() => setStoreVersion((v) => v + 1));
    const unsubEmojiSets = subscribeEmojiSets(() => setStoreVersion((v) => v + 1));
    const unsubGifs = subscribeGifs(() => setStoreVersion((v) => v + 1));
    return () => {
      stopHeavy();
      unsubMap();
      unsubPicker();
      unsubStickers();
      unsubEmojiSets();
      unsubGifs();
        savePickerRecent(recentStoreKey, recentRef.current, RECENT_MAX);
    };
  }, [recentStoreKey]);

  useEffect(() => {
    const onPointer = (e: PointerEvent | MouseEvent) => {
      const close = closeRef.current;
      if (!close) return;
      const target = e.target as Element | null;
      if (!target || typeof (target as Element).closest !== 'function') return;
      const root = rootRef.current;
      if (root && (root === target || root.contains(target as Node))) return;
      if ((target as Element).closest('#tg-emoji-btn')) return;
      if ((target as Element).closest('.tgui-reaction-add')) return;
      pickerLog.info('[picker] outside close');
      close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeRef.current?.();
    };
    const onFocusIn = (e: FocusEvent) => {
      if (skipFocusCloseRef.current) {
        skipFocusCloseRef.current = false;
        return;
      }
      const close = closeRef.current;
      if (!close) return;
      const target = e.target as Element | null;
      if (!target || typeof (target as Element).closest !== 'function') return;
      const root = rootRef.current;
      if (root && (root === target || root.contains(target as Node))) return;
      if ((target as Element).closest('#tg-emoji-btn')) return;
      if ((target as Element).closest('.tgui-reaction-add')) return;
      pickerLog.info('[picker] focus outside close');
      close();
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    document.addEventListener('focusin', onFocusIn);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('focusin', onFocusIn);
    };
  }, []);

  useEffect(() => {
    if (tab === 'emoji' && !query.trim()) {
      ensureEmojiSets();
      ensureFeaturedEmojiSets();
    }
    if (tab === 'stickers') {
      ensureStickerSets();
      ensureFeaturedStickers();
      searchStickers(query);
    }
    if (tab === 'gif') ensureSavedGifs();
  }, [tab]);

  useEffect(() => {
    if (tab !== 'stickers') return;
    searchStickers(query);
  }, [query, tab]);

  useEffect(() => {
    if (tab !== 'gif') return;
    searchGifs(query);
  }, [query, tab]);

  useEffect(() => {
    setVisibleSets(PICKER_SETS_PAGE);
    setVisibleFeaturedStickerSets(PICKER_SETS_PAGE);
    setVisibleEmojiSets(PICKER_SETS_PAGE);
    setVisibleFeaturedEmojiSets(PICKER_SETS_PAGE);
    activeCatRef.current = -1;
    setActiveCat(-1);
    activePackIdRef.current = '';
    setActivePackId('');
    stripDriveRef.current = '';
    packStripRef.current?.reset();
  }, [tab]);

  useEffect(() => {
    if (tab !== 'emoji') return;
    const key = catEntriesRef.current[activeCatRef.current]?.key;
    if (!key || stripDriveRef.current === 'cat:' + key) return;
    ensureCatPreviewFocused(key);
  }, [activeCat, tab, ensureCatPreviewFocused]);

  useEffect(() => {
    if (tab === 'gif' || !activePackId) return;
    if (stripDriveRef.current === 'pack:' + activePackId) return;
    ensurePackPreviewFocused(activePackId);
  }, [activePackId, tab, ensurePackPreviewFocused]);

  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    let raf = 0;
    const measure = () => {
      const width = el.clientWidth;
      if (width <= 0) return;
      const next = Math.max(1, Math.floor((width - 24 + GAP) / (cell + GAP)));
      setColumns((prev) => (prev === next ? prev : next));
    };
    const onResize = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(measure);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return () => {
      cancelAnimationFrame(raf);
    };
    const ro = new ResizeObserver(onResize);
    ro.observe(el);
    return () => {
      ro.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [cell]);



  useEffect(() => {
    if (tab !== 'emoji' || query.trim()) return;
    const sets = getEmojiSets() || [];
    for (const s of sets.slice(0, visibleEmojiSets)) ensureStickerPack(s.id, s.accessHash);
    for (const s of (getFeaturedEmojiSets() || []).slice(0, visibleFeaturedEmojiSets)) ensureStickerPack(s.id, s.accessHash);
  }, [tab, visibleEmojiSets, visibleFeaturedEmojiSets, emojiSetsList, featuredEmojiList]);

  useEffect(() => {
    if (tab !== 'stickers' || query.trim()) return;
    const sets = getStickerSets() || [];
    for (const s of sets.slice(0, visibleSets)) ensureStickerPack(s.id, s.accessHash);
    const featured = getFeaturedStickers() || [];
    for (const s of featured.slice(0, visibleFeaturedStickerSets)) ensureStickerPack(s.id, s.accessHash);
  }, [tab, visibleSets, visibleFeaturedStickerSets, stickerSets, featuredStickerList]);

  const pushRecent = useCallback((entry: RecentEmoji) => {
    recentRef.current = [entry, ...recentRef.current.filter((x) => entry.d ? x.d !== entry.d : (x.d || x.g !== entry.g))].slice(0, RECENT_MAX);
    setRecent(recentRef.current);
    savePickerRecent(recentStoreKey, recentRef.current, RECENT_MAX);
  }, [recentStoreKey]);

  const guardFocusClose = useCallback(() => {
    skipFocusCloseRef.current = true;
    window.setTimeout(() => { skipFocusCloseRef.current = false; }, 0);
  }, []);

  const pickGlyph = useCallback((e: string) => {
    pushRecent({ g: e });
    pickerLog.info('[picker] emoji pick len=' + e.length);
    if (onPick) {
      onPick(e);
      onClose?.();
      return;
    }
    guardFocusClose();
    const docId = getEmojiDocId(e);
    if (docId) {
      window.dispatchEvent(new CustomEvent('tg-insert-emoji', { detail: { docId, alt: e } }));
    } else {
      window.dispatchEvent(new CustomEvent('tg-insert-text', { detail: { text: e } }));
    }
  }, [onPick, onClose, pushRecent, guardFocusClose]);

  const onPickEmoji = useCallback((e: string) => pickGlyph(e), [pickGlyph]);

  const insertEmojiDoc = useCallback((docId: string, glyph: string) => {
    pushRecent({ g: glyph, d: docId });
    guardFocusClose();
    window.dispatchEvent(new CustomEvent('tg-insert-emoji', { detail: { docId, alt: glyph } }));
  }, [pushRecent, guardFocusClose]);

  const onPickRecent = useCallback((entry: RecentEmoji) => {
    if (onPick) {
      onPick(entry.g, entry.d || undefined);
      onClose?.();
      return;
    }
    if (entry.d) {
      insertEmojiDoc(entry.d, entry.g);
      return;
    }
    pickGlyph(entry.g);
  }, [onPick, onClose, insertEmojiDoc, pickGlyph]);

  const onPickEmojiDoc = useCallback((doc: any, pack?: StickerPackState) => {
    const glyph = resolveDocGlyph(doc, pack);
    if (!glyph) {
      pickerLog.warn('[picker] emoji doc without glyph id=' + String(doc?.id ?? ''));
      return;
    }
    const docId = String(doc?.id ?? '');
    if (onPick) {
      onPick(glyph, docId || undefined);
      onClose?.();
      return;
    }
    insertEmojiDoc(docId, glyph);
  }, [onPick, onClose, insertEmojiDoc]);

  const onPickSticker = useCallback((doc: any, setId?: string, accessHash?: string) => {
    pickerLog.info('[picker] sticker pick id=' + String(doc?.id ?? ''));
    let sid = setId;
    let ah = accessHash;
    if (sid == null) {
      const found = findStickerSetForDoc(doc?.id);
      if (found) {
        sid = found.setId;
        ah = found.accessHash;
      }
    }
    try {
      window.dispatchEvent(new CustomEvent('tg-send-sticker', { detail: { document: doc, setId: sid, accessHash: ah } }));
    } catch {}
    onClose?.();
  }, [onClose]);

  const onPickGif = useCallback((doc: any) => {
    pickerLog.info('[picker] gif pick id=' + String(doc?.id ?? ''));
    try {
      window.dispatchEvent(new CustomEvent('tg-send-gif', { detail: { document: doc } }));
    } catch {}
    onClose?.();
  }, [onClose]);


  const activate = useCallback((next: PickerTab) => {
    setTab(next);
    setQuery('');
    setActiveMood('');
    setEmojiMood(null);
    setMoodScrolled(false);
    moodStripRef.current?.reset();
    pickerLog.info('[picker] tab=' + next);
  }, []);

  const activeMoodKey = tab === 'emoji' ? (emojiMood?.key || activeMood) : activeMood;

  const applyMood = (entry: EmojiMoodEntry, active: boolean): void => {
    if (tab === 'emoji') {
      if (entry.emoticons.length > 0) {
        setQuery('');
        setActiveMood('');
        setEmojiMood(active ? null : { key: entry.key, title: entry.title, emoticons: entry.emoticons });
      } else {
        setEmojiMood(null);
        setActiveMood(active ? '' : entry.key);
        setQuery(active ? '' : entry.q);
      }
      return;
    }
    setEmojiMood(null);
    setActiveMood(active ? '' : entry.key);
    setQuery(active ? '' : (entry.emoticons[0] || entry.q));
  };

  const searchPlaceholder = tab === 'stickers' ? t(S.PICKER_SEARCH_STICKERS) : tab === 'gif' ? t(S.PICKER_SEARCH_GIF) : t(S.PICKER_SEARCH_EMOJI);
  const hasActiveFilter = !!query.trim() || !!activeMood || !!emojiMood || moodScrolled;
  const showMoodStrip = !searchFocused && (!query.trim() || !!activeMood || !!emojiMood);
  const resetFilters = () => {
    moodStripRef.current?.reset();
    setMoodScrolled(false);
    setQuery('');
    setActiveMood('');
    setEmojiMood(null);
    setSearchFocused(false);
    const input = document.getElementById(inputId) as HTMLInputElement | null;
    input?.blur();
  };

  const revealMoreGifs = useCallback(() => {
    loadMoreGifs();
  }, []);
  const gifQuery = query.trim();
  const gifList = gifQuery ? (gifSearch.q === gifQuery ? gifSearch.documents : []) : (savedGifs || []);
  const trendingGifs = !gifQuery && gifSearch.q === '' ? gifSearch.documents : [];
  const sets = stickerSets || [];
  const setsVisible = sets.slice(0, visibleSets);
  const emojiSetsVisible = (emojiSetsList || []).slice(0, visibleEmojiSets);

  const renderEmojiSet = (s: { id: string; title: string; accessHash: string }) => {
    const pack = getStickerPack(s.id);
    const docs = pack?.documents || [];
    return (
      <div key={s.id}>
        <div class="pack-head section-title--spaced"><b>{pack?.title || s.title || t(S.PICKER_EMOJI)}</b></div>
        <div class="emoji-grid" style={`grid-template-columns:repeat(${columns}, minmax(0, 1fr))`}>
          {docs.map((d: any) => (
            <EmojiDocCell key={String(d?.id)} docId={String(d?.id ?? '')} glyph={resolveDocGlyph(d, getStickerPack(s.id)) || ''} documentUrls={documentUrls} documentSources={documentSources} doc={d} onPick={() => onPickEmojiDoc(d, getStickerPack(s.id))} />
          ))}
        </div>
      </div>
    );
  };

  const isPremiumDoc = (doc: any): boolean => {
    const found = findStickerSetForDoc(doc?.id);
    if (found && getStickerPack(found.setId)?.premium) return true;
    return false;
  };

  const renderStickerSet = (s: { id: string; title: string; accessHash: string }) => (
    <StickerPackSection key={s.id} s={s} documentUrls={documentUrls} documentSources={documentSources} onPick={onPickSticker} />
  );

  const [settingsOpen, setSettingsOpen] = useState(false);
  const PICKER_TABS: Array<{ id: PickerTab; label: string; attrs: Record<string, string> }> = [
    { id: 'emoji', label: t(S.PICKER_EMOJI), attrs: { 'data-tab': 'emoji' } },
    { id: 'stickers', label: t(S.PICKER_STICKERS), attrs: { 'data-tab': 'stickers' } },
    { id: 'gif', label: t(S.PICKER_GIF), attrs: { 'data-tab': 'gif' } },
  ];

  const setPreviewGlyph = (setId: string): string => {
    const pack = getStickerPack(setId);
    const doc = pack?.documents?.[0];
    const glyph = doc ? resolveDocGlyph(doc, pack) : '';
    return glyph || '🙂';
  };

  const catEntries: Array<{ key: string; preview: string; label: string; set?: { id: string; title: string; thumb?: any } }> = [
    ...(recent.length > 0 ? [{ key: 'sec-recent', preview: '🕐', label: t(S.PICKER_RECENT) }] : []),
    ...getSupportedStaticCategories().map((entry) => ({ key: 'sec-' + entry.id, preview: entry.icon, label: t(entry.titleKey) })),
    ...emojiSetsVisible.map((set) => ({ key: 'pack-' + set.id, preview: setPreviewGlyph(set.id), label: set.title, set })),
  ];

  const jumpToEmojiKey = (key: string) => {
    setEmojiJumpKey(key);
    setEmojiJumpNonce((n) => n + 1);
  };

  const scrollToCat = (index: number) => {
    const entry = catEntries[index];
    if (!entry) return;
    activeCatRef.current = index;
    setActiveCat(index);
    activePackIdRef.current = '';
    setActivePackId('');
    stripDriveRef.current = 'cat:' + entry.key;
    ensureCatPreviewFocused(entry.key);
    jumpToEmojiKey(entry.key);
  };

  const syncEmojiActive = useCallback((start: number) => {
    const vl = rootRef.current?.querySelector('.emoji-vl') as HTMLElement | null;
    const rowKey = vl ? readTopVisibleRowKey(vl) : '';
    let row = rowKey ? emojiRowsRef.current.find((r) => r.key === rowKey) : undefined;
    if (!row) {
      let key = '';
      for (let i = Math.min(Math.max(0, start), emojiRowsRef.current.length - 1); i >= 0; i -= 1) {
        if (emojiRowsRef.current[i]?.catKey) {
          key = emojiRowsRef.current[i].catKey;
          break;
        }
      }
      if (key) row = emojiRowsRef.current.find((r) => r.catKey === key);
    }
    if (!row) return;
    const drive = stripDriveRef.current;
    const catKey = row.catKey || '';
    if (!drive.startsWith('cat:')) {
      const idx = catKey ? catEntriesRef.current.findIndex((entry) => entry.key === catKey) : -1;
      if (idx >= 0) {
        if (idx !== activeCatRef.current) {
          activeCatRef.current = idx;
          setActiveCat(idx);
        }
      } else if (activeCatRef.current !== -1) {
        activeCatRef.current = -1;
        setActiveCat(-1);
      }
    }
    if (!drive.startsWith('pack:')) {
      let nextPack = '';
      if (row.kind === 'docs') {
        if (catKey.startsWith('fpack-')) nextPack = row.packId;
      } else if (catKey.startsWith('fpack-')) {
        nextPack = catKey.slice('fpack-'.length);
      }
      if (nextPack !== activePackIdRef.current) {
        activePackIdRef.current = nextPack;
        setActivePackId(nextPack);
      }
    }
  }, []);

  const onEmojiVisibleRange = useCallback((start: number) => {
    syncEmojiActive(start);
  }, [syncEmojiActive]);

  const syncStickerActive = useCallback((_start: number) => {
    const vl = rootRef.current?.querySelector('.sticker-vl') as HTMLElement | null;
    const rowKey = vl ? readTopVisibleRowKey(vl) : '';
    const row = rowKey ? stickerRowsRef.current.find((r) => r.key === rowKey) : undefined;
    if (!row) return;
    if (stripDriveRef.current.startsWith('pack:')) return;
    let nextPack = '';
    if (row.kind === 'stickers' && row.packId && row.key.startsWith('fpack-')) nextPack = row.packId;
    else if (row.key.startsWith('fpack-')) nextPack = row.key.slice('fpack-'.length);
    if (nextPack !== activePackIdRef.current) {
      activePackIdRef.current = nextPack;
      setActivePackId(nextPack);
    }
  }, []);

  const onStickerVisibleRange = useCallback((start: number) => {
    syncStickerActive(start);
  }, [syncStickerActive]);

  const revealNextEmoji = () => {
    if (query.trim()) return;
    const installed = getEmojiSets() || [];
    if (visibleEmojiSets < installed.length) {
      setVisibleEmojiSets((v) => Math.min(installed.length, v + PICKER_SETS_PAGE));
      return;
    }
    const featured = getFeaturedEmojiSets() || [];
    if (visibleFeaturedEmojiSets < featured.length) {
      setVisibleFeaturedEmojiSets((v) => Math.min(featured.length, v + PICKER_SETS_PAGE));
      return;
    }
    const visible = [...installed.slice(0, visibleEmojiSets), ...featured.slice(0, visibleFeaturedEmojiSets)];
    for (const s of visible) {
      const pack = getStickerPack(s.id);
      if (pack?.hasMore && !pack.loading) {
        loadMoreStickerPack(s.id);
        break;
      }
    }
  };

  const jumpToPack = (setId: string, fromStrip = false) => {
    if (query.trim()) activate(tab);
    if (tab === 'emoji') {
      const featuredIndex = featuredEmojiList.findIndex((entry) => entry.id === setId);
      if (featuredIndex >= 0) {
        if (featuredIndex >= visibleFeaturedEmojiSets) setVisibleFeaturedEmojiSets(featuredIndex + 1);
        activePackIdRef.current = setId;
        setActivePackId(setId);
        activeCatRef.current = -1;
        setActiveCat(-1);
        stripDriveRef.current = 'pack:' + setId;
        if (!fromStrip) ensurePackPreviewFocused(setId);
        jumpToEmojiKey('fpack-' + setId);
      } else {
        const index = (emojiSetsList || []).findIndex((entry) => entry.id === setId);
        if (index >= visibleEmojiSets) setVisibleEmojiSets(index + 1);
        jumpToEmojiKey('pack-' + setId);
      }
      return;
    }
    const featuredIndex = (featuredStickerList || []).findIndex((entry) => entry.id === setId);
    if (featuredIndex >= 0) {
      if (featuredIndex >= visibleFeaturedStickerSets) setVisibleFeaturedStickerSets(featuredIndex + 1);
      activePackIdRef.current = setId;
      setActivePackId(setId);
      activeCatRef.current = -1;
      setActiveCat(-1);
      stripDriveRef.current = 'pack:' + setId;
      if (!fromStrip) ensurePackPreviewFocused(setId);
      jumpToStickerKey('fpack-' + setId);
      return;
    }
    const installedIndex = sets.findIndex((entry) => entry.id === setId);
    if (installedIndex >= 0) {
      if (installedIndex >= visibleSets) setVisibleSets(installedIndex + 1);
      jumpToStickerKey('pack-' + setId);
    }
  };

  const jumpToStickerKey = (key: string) => {
    setStickerJumpKey(key);
    setStickerJumpNonce((n) => n + 1);
  };

  const selectCatAtStripFocus = (strip: HTMLElement) => {
    const sr = strip.getBoundingClientRect();
    if (sr.width <= 0) return;
    const focusX = sr.left + sr.width / 2;
    let bestKey = '';
    let bestDist = Infinity;
    for (const el of Array.from(strip.children) as HTMLElement[]) {
      const key = el.getAttribute('data-cat-key') || '';
      if (!key) continue;
      const r = el.getBoundingClientRect();
      if (r.width <= 0) continue;
      const d = Math.abs((r.left + r.width / 2) - focusX);
      if (d < bestDist) {
        bestDist = d;
        bestKey = key;
      }
    }
    if (!bestKey) return;
    const idx = catEntriesRef.current.findIndex((entry) => entry.key === bestKey);
    if (idx < 0 || idx === activeCatRef.current) return;
    activeCatRef.current = idx;
    setActiveCat(idx);
    activePackIdRef.current = '';
    setActivePackId('');
    stripDriveRef.current = 'cat:' + bestKey;
    jumpToEmojiKey(bestKey);
  };

  const selectPackAtStripFocus = (strip: HTMLElement) => {
    const sr = strip.getBoundingClientRect();
    if (sr.width <= 0) return;
    const focusX = sr.left + sr.width / 2;
    let bestId = '';
    let bestDist = Infinity;
    for (const el of Array.from(strip.children) as HTMLElement[]) {
      const id = el.getAttribute('data-pack-id') || '';
      if (!id) continue;
      const r = el.getBoundingClientRect();
      if (r.width <= 0) continue;
      const d = Math.abs((r.left + r.width / 2) - focusX);
      if (d < bestDist) {
        bestDist = d;
        bestId = id;
      }
    }
    if (!bestId || bestId === activePackIdRef.current) return;
    activePackIdRef.current = bestId;
    setActivePackId(bestId);
    activeCatRef.current = -1;
    setActiveCat(-1);
    stripDriveRef.current = 'pack:' + bestId;
    jumpToPack(bestId, true);
  };

  const revealNextStickers = () => {
    if (query.trim()) return;
    const installed = getStickerSets() || [];
    const featured = getFeaturedStickers() || [];
    pickerLog.info('[stickers] end reached visible=' + visibleSets + ' featured=' + visibleFeaturedStickerSets + ' total=' + installed.length + '/' + featured.length);
    if (visibleSets < installed.length) {
      setVisibleSets((v) => Math.min(installed.length, v + PICKER_SETS_PAGE));
      return;
    }
    if (visibleFeaturedStickerSets < featured.length) {
      setVisibleFeaturedStickerSets((v) => Math.min(featured.length, v + PICKER_SETS_PAGE));
      return;
    }
    const visible = [...installed.slice(0, visibleSets), ...featured.slice(0, visibleFeaturedStickerSets)];
    for (const s of visible) {
      const pack = getStickerPack(s.id);
      if (pack?.hasMore && !pack.loading) {
        loadMoreStickerPack(s.id);
        break;
      }
    }
  };

  const emojiRows: EmojiListRow[] = [];
  if (searchResults !== null) {
    if (searchResults.length === 0 && (!staticSearch || staticSearch.length === 0)) {
      emojiRows.push({ kind: 'note', key: 'search-empty', catKey: '', text: t(S.PICKER_EMPTY) });
    } else {
      if (staticSearch && staticSearch.length > 0) {
        emojiRows.push({ kind: 'header', key: 'search-head', catKey: '', title: emojiMoodActive && !emojiQuery ? (emojiMoodActive.title || t(S.EMOJI_SEARCH_RESULTS)) : t(S.EMOJI_SEARCH_RESULTS), variant: 'section' });
        chunkIntoRows(staticSearch, Math.max(1, columns)).forEach((items, i) => {
          emojiRows.push({ kind: 'glyphs', key: 'search-r' + i, catKey: 'search-head', items: items.map((e) => [e.glyph, e.name] as const) });
        });
      }
      if (searchResults.length > 0) {
        emojiRows.push({ kind: 'searchDocs', key: 'search-docs', catKey: 'search-docs' });
      }
    }
  } else {
    if (!reactionMode && recent.length > 0) {
      emojiRows.push({ kind: 'header', key: 'sec-recent', catKey: 'sec-recent', title: t(S.PICKER_RECENT), variant: 'section' });
      emojiRows.push({ kind: 'recent', key: 'recent-row', catKey: 'sec-recent', entries: recent.slice(0, 8) });
    }
    if (reactionMode) {
      emojiRows.push({ kind: 'header', key: 'sec-popular', catKey: 'sec-popular', title: t(S.PICKER_POPULAR), variant: 'section' });
      chunkIntoRows(POPULAR_REACTION_EMOJIS.map((g) => [g, g] as const), Math.max(1, columns)).forEach((items, i) => {
        emojiRows.push({ kind: 'glyphs', key: 'sec-popular-r' + i, catKey: 'sec-popular', items });
      });
    }
    for (const cat of getSupportedStaticCategories()) {
      const catKey = 'sec-' + cat.id;
      emojiRows.push({ kind: 'header', key: catKey, catKey, title: t(cat.titleKey), variant: 'section', skin: cat.id === 'smileys' });
      chunkIntoRows(cat.emojis, Math.max(1, columns)).forEach((items, i) => {
        emojiRows.push({ kind: 'glyphs', key: catKey + '-r' + i, catKey, items });
      });
    }
    if (!emojiSetsList) {
      emojiRows.push({ kind: 'note', key: 'emoji-loading', catKey: '', text: t(S.PICKER_LOADING) });
    } else {
      for (const set of emojiSetsVisible) {
        const pack = getStickerPack(set.id);
        const docs = pack?.documents || [];
        emojiRows.push({ kind: 'header', key: 'pack-' + set.id, catKey: 'pack-' + set.id, title: pack?.title || set.title || t(S.PICKER_EMOJI), variant: 'pack' });
        chunkIntoRows(docs, Math.max(1, columns)).forEach((rowDocs, i) => {
          emojiRows.push({ kind: 'docs', key: 'pack-' + set.id + '-r' + i, catKey: 'pack-' + set.id, packId: set.id, docs: rowDocs });
        });
        const totalDocs = pack?.total || set.count || docs.length;
        const missingDocs = totalDocs - docs.length;
        if (missingDocs > 0) {
          chunkIntoRows(Array.from({ length: missingDocs }, () => 0), Math.max(1, columns)).forEach((rowItems, i) => {
            emojiRows.push({ kind: 'docs', key: 'pack-' + set.id + '-ph' + i, catKey: 'pack-' + set.id, packId: set.id, docs: [], placeholder: rowItems.length });
          });
        }
      }
      if (featuredEmojiList.length > 0) {
        emojiRows.push({ kind: 'header', key: 'popular-head', catKey: 'popular-head', title: t(S.PICKER_POPULAR), variant: 'section' });
        for (const set of featuredEmojiList.slice(0, visibleFeaturedEmojiSets)) {
          const pack = getStickerPack(set.id);
          const docs = pack?.documents || [];
          emojiRows.push({ kind: 'header', key: 'fpack-' + set.id, catKey: 'fpack-' + set.id, title: pack?.title || set.title || t(S.PICKER_EMOJI), variant: 'pack' });
          chunkIntoRows(docs, Math.max(1, columns)).forEach((rowDocs, i) => {
            emojiRows.push({ kind: 'docs', key: 'fpack-' + set.id + '-r' + i, catKey: 'fpack-' + set.id, packId: set.id, docs: rowDocs });
          });
          const totalDocs = pack?.total || set.count || docs.length;
          const missingDocs = totalDocs - docs.length;
          if (missingDocs > 0) {
            chunkIntoRows(Array.from({ length: missingDocs }, () => 0), Math.max(1, columns)).forEach((rowItems, i) => {
              emojiRows.push({ kind: 'docs', key: 'fpack-' + set.id + '-ph' + i, catKey: 'fpack-' + set.id, packId: set.id, docs: [], placeholder: rowItems.length });
            });
          }
        }
      }
    }
  }

  const estimateEmojiRow = (row: EmojiListRow): number => {
    if (row.kind === 'header') return 40;
    if (row.kind === 'glyphs' || row.kind === 'docs') return cell + GAP;
    if (row.kind === 'recent') return Math.max(1, Math.ceil(row.entries.length / Math.max(1, columns))) * (cell + GAP);
    if (row.kind === 'searchDocs') return 320;
    return 60;
  };

  const stickerRows: StickerListRow[] = [];
  const featuredStickersVisible = (featuredStickerList || []).slice(0, visibleFeaturedStickerSets);
  if (query.trim()) {
    if (stickerSearchState.loading && stickerSearchState.documents.length === 0) {
      stickerRows.push({ kind: 'note', key: 'search-loading', text: t(S.PICKER_LOADING) });
    } else if (stickerSearchState.documents.length === 0) {
      stickerRows.push({ kind: 'note', key: 'search-empty', text: t(S.PICKER_EMPTY) });
    } else {
      chunkIntoRows(stickerSearchState.documents, 3).forEach((docs, i) => {
        stickerRows.push({ kind: 'stickers', key: 'ssearch-r' + i, docs });
      });
    }
  } else if (!stickerSets) {
    stickerRows.push({ kind: 'note', key: 'stickers-loading', text: t(S.PICKER_LOADING) });
  } else if (setsVisible.length === 0 && stickerRecent.length === 0 && featuredStickersVisible.length === 0) {
    stickerRows.push({ kind: 'note', key: 'stickers-empty', text: t(S.PICKER_EMPTY) });
  } else {
    if (stickerRecent.length > 0) {
      stickerRows.push({ kind: 'header', key: 'recent-head', title: t(S.PICKER_RECENT) });
      chunkIntoRows(stickerRecent, 3).forEach((docs, i) => {
        stickerRows.push({ kind: 'stickers', key: 'recent-r' + i, docs });
      });
    }
    const pushPackRows = (set: { id: string; title: string; accessHash: string; count?: number }, prefix: string) => {
      const pack = getStickerPack(set.id);
      const docs = pack?.documents || [];
      const total = pack?.total || set.count || docs.length;
      stickerRows.push({ kind: 'header', key: prefix + set.id, title: pack?.title || set.title, count: total || docs.length });
      chunkIntoRows(docs, 3).forEach((rowDocs, i) => {
        stickerRows.push({
          kind: 'stickers',
          key: prefix + set.id + '-r' + i,
          packId: set.id,
          packAccessHash: set.accessHash,
          docs: rowDocs,
          premium: !!pack?.premium,
        });
      });
      const missingRows = Math.max(0, Math.ceil((total - docs.length) / 3));
      for (let i = 0; i < missingRows; i += 1) {
        stickerRows.push({ kind: 'stickers', key: prefix + set.id + '-ph' + i, packId: set.id, packAccessHash: set.accessHash, docs: [], premium: !!pack?.premium });
      }
      if (docs.length === 0 && total === 0) {
        stickerRows.push({ kind: 'stickers', key: prefix + set.id + '-r0', packId: set.id, packAccessHash: set.accessHash, docs: [], premium: !!pack?.premium });
      }
    };
    for (const set of setsVisible) pushPackRows(set, 'pack-');
    if (featuredStickersVisible.length > 0) {
      stickerRows.push({ kind: 'header', key: 'popular-head', title: t(S.PICKER_POPULAR) });
      for (const set of featuredStickersVisible) pushPackRows(set, 'fpack-');
    }
    stickerRows.push({ kind: 'note', key: 'bottom-spacer', text: '' });
  }

  const estimateStickerRow = (row: StickerListRow): number => {
    if (row.kind === 'stickers') return 106;
    if (row.kind === 'header') return 40;
    if (row.key === 'bottom-spacer') return 180;
    return 60;
  };

  const gifRows: GifListRow[] = [];
  if (gifQuery) {
    if (gifSearch.q !== gifQuery || gifSearch.loading) {
      gifRows.push({ kind: 'note', key: 'gif-search-loading', text: t(S.PICKER_LOADING) });
    } else if (gifList.length === 0) {
      gifRows.push({ kind: 'note', key: 'gif-search-empty', text: t(S.PICKER_EMPTY) });
    } else {
      gifRows.push(...buildGifRows(gifList, 'gif-search'));
      if (gifSearch.loadingMore) gifRows.push({ kind: 'note', key: 'gif-more-loading', text: t(S.PICKER_LOADING) });
    }
  } else {
    if (!savedGifs) {
      gifRows.push({ kind: 'note', key: 'gif-loading', text: t(S.PICKER_LOADING) });
    } else if (gifList.length > 0) {
      gifRows.push(...buildGifRows(gifList, 'gif-saved'));
    }
    const trendingActive = gifSearch.q === '';
    if (!trendingActive || !gifSearch.loaded) {
      if (!gifSearch.error) {
        gifRows.push({ kind: 'header', key: 'gif-trending-head', title: t(S.PICKER_GIF_TRENDING) });
        gifRows.push({ kind: 'note', key: 'gif-trending-loading', text: t(S.PICKER_LOADING) });
      }
    } else if (trendingGifs.length > 0) {
      gifRows.push({ kind: 'header', key: 'gif-trending-head', title: t(S.PICKER_GIF_TRENDING) });
      gifRows.push(...buildGifRows(trendingGifs, 'gif-trending'));
      if (gifSearch.loadingMore) gifRows.push({ kind: 'note', key: 'gif-more-loading', text: t(S.PICKER_LOADING) });
    }
    if (gifRows.length === 0 && savedGifs) {
      gifRows.push({ kind: 'note', key: 'gif-empty', text: t(S.PICKER_EMPTY) });
    }
  }

  const estimateGifRow = (row: GifListRow): number => {
    if (row.kind === 'header') return 36;
    if (row.kind !== 'gifs') return 60;
    const effectiveSum = row.widthPercent < 100 ? GIF_ROW_TARGET_RATIO : row.ratioSum;
    return Math.max(48, Math.min(190, Math.round(320 / Math.max(0.5, effectiveSum))));
  };

  emojiRowsRef.current = emojiRows;
  catEntriesRef.current = catEntries;
  stickerRowsRef.current = stickerRows;

  return (
    <div ref={rootRef} class={'picker tgui-picker' + (reactionMode ? ' tgui-picker_reaction' : '') + (className ? ' ' + className : '')} id={reactionMode ? 'reaction-picker' : 'picker'}>
      <div class="picker-head">
        {reactionMode && recent.length > 0 ? (
          <div class="tgui-reaction-picker__recent" role="group" aria-label={t(S.PICKER_RECENT)}>
            {recent.slice(0, 8).map((entry, idx) => (
              <button
                key={String(entry.d || entry.g) + idx}
                type="button"
                class="tgui-reaction-picker__recent-item"
                title={entry.g}
                aria-label={entry.g}
                onClick={() => onPickRecent(entry)}
              >{entry.g}</button>
            ))}
          </div>
        ) : null}
        {!reactionMode ? (
          <Tabs
            label={t(S.PICKER_TABS_LABEL)}
            variant="underline"
            className="picker-tabs"
            tabClassName="ptab"
            activeClassName="active"
            active={tab}
            onSelect={(id) => activate(id as PickerTab)}
            items={PICKER_TABS}
          />
        ) : null}
        <div class={'picker-search-row' + (reactionMode ? ' tgui-reaction-picker__search-row' : '')}>
          <div class={'picker-search' + (showMoodStrip ? ' has-mood-strip' : '')}>
            {hasActiveFilter ? (
              <button type="button" class="picker-search-back" aria-label={t(S.PICKER_BACK)} title={t(S.PICKER_BACK)} onClick={resetFilters}>
                <PickerIcon name="back" />
              </button>
            ) : (
              <button type="button" class="picker-search-focus" aria-label={searchPlaceholder} title={searchPlaceholder} onClick={() => { const input = document.getElementById(inputId) as HTMLInputElement | null; input?.focus(); }}>
                <PickerIcon name="search" />
              </button>
            )}
            <input
              id={inputId}
              type="search"
              aria-label={searchPlaceholder}
              placeholder={searchPlaceholder}
              autocomplete="off"
              value={query}
              onFocus={() => { setSearchFocused(true); setMoodScrolled(false); }}
              onBlur={() => setSearchFocused(false)}
              onInput={(e: any) => { setQuery(e.target.value); setActiveMood(''); setEmojiMood(null); }}
            />
            {showMoodStrip ? (
              <EmojiMoodStrip
                activeKey={activeMoodKey}
                ariaLabel={t(S.PICKER_MOODS_LABEL)}
                onPick={applyMood}
                onScrolledChange={setMoodScrolled}
                controllerRef={moodStripRef}
              />
            ) : null}
          </div>
        </div>
      </div>
      {reactionMode ? (
        <div class="tgui-reaction-picker__quick" role="group" aria-label={t(S.MESSAGE_REACTIONS)}>
          {QUICK_REACTION_EMOJIS.map((glyph) => (
            <button key={glyph} type="button" class="tgui-reaction-picker__quick-btn" onClick={() => pickGlyph(glyph)}>{glyph}</button>
          ))}
        </div>
      ) : null}

      <div class="panel panel-active" data-panel={tab} onPointerDown={onPanelUserInput} onWheel={onPanelUserInput} onKeyDown={onPanelUserInput}>
        {tab === 'emoji' ? (
          <VirtualList
            key={'emoji-vl-' + emojiJumpNonce}
            className="emoji-vl"
            data={emojiRows}
            keyExtractor={(row: EmojiListRow) => row.key}
            estimateItem={estimateEmojiRow}
            estimatedItemHeight={cell + GAP}
            overscan={6}
            initialNumToRender={24}
            initialScrollKey={emojiJumpKey}
            onEndReached={revealNextEmoji}
            onEndReachedThreshold={0.5}
            onVisibleRangeChange={onEmojiVisibleRange}
            style={{ padding: '4px 12px 12px' }}
            renderItem={({ item: row }: { item: EmojiListRow }) => {
              if (row.kind === 'header') {
                if (row.skin) {
                  return (
                    <div class="section-head">
                      <div class="section-title">{row.title}</div>
                      <SkinToneButton tone={skinTone} onTone={setSkinTone} />
                    </div>
                  );
                }
                if (row.variant === 'pack') {
                  return <div class="pack-head section-title--spaced"><b>{row.title}</b></div>;
                }
                return <div class="section-title">{row.title}</div>;
              }
              if (row.kind === 'glyphs') {
                return (
                  <div class="emoji-grid emoji-grid--static" style={`grid-template-columns:repeat(${columns}, minmax(0, 1fr));font-size:${Math.round(cell * 0.6)}px`}>
                    {row.items.map(([glyph, name]) => {
                      const shown = applySkinTone(glyph, skinTone);
                      return <button key={glyph} type="button" class="emoji-btn-cell" aria-label={name} onClick={() => onPickEmoji(shown)}>{shown}</button>;
                    })}
                  </div>
                );
              }
              if (row.kind === 'docs') {
                if (row.placeholder) {
                  return (
                    <div class="emoji-grid" style={`grid-template-columns:repeat(${columns}, minmax(0, 1fr))`}>
                      {Array.from({ length: row.placeholder }, (_, i) => <span key={i} class="picker-sk" />)}
                    </div>
                  );
                }
                const pack = getStickerPack(row.packId);
                return (
                  <div class="emoji-grid" style={`grid-template-columns:repeat(${columns}, minmax(0, 1fr))`}>
                    {row.docs.map((d: any) => (
                      <EmojiDocCell key={String(d?.id)} docId={String(d?.id ?? '')} glyph={resolveDocGlyph(d, pack) || ''} documentUrls={documentUrls} documentSources={documentSources} doc={d} onPick={() => onPickEmojiDoc(d, pack)} />
                    ))}
                  </div>
                );
              }
              if (row.kind === 'recent') {
                return (
                  <div class="recent-row" style={`grid-template-columns:repeat(${columns}, minmax(0, 1fr))`}>
                    {row.entries.map((r) => {
                      if (r.d) {
                        return <EmojiDocCell key={'d' + r.d} docId={r.d} glyph={r.g} documentUrls={documentUrls} documentSources={documentSources} doc={findDocById(r.d) || undefined} onPick={() => onPickRecent(r)} />;
                      }
                      const docId = getEmojiDocId(r.g);
                      const url = docId ? (documentUrls['emojipack-' + docId] || '') : '';
                      if (!docId) return null;
                      return <PickerCell key={docId} emoji={r.g} docId={docId} size={ITEM_SIZE} url={url} onPlayingChange={() => {}} onPick={() => onPickRecent(r)} />;
                    })}
                  </div>
                );
              }
              if (row.kind === 'searchDocs') {
                return <CategorySection key="search" cat={{ name: t(S.EMOJI_SEARCH_RESULTS), emojis: searchResults || [] }} index={0} mounted columns={columns} documentUrls={documentUrls} documentSources={documentSources} onPick={onPickEmoji} />;
              }
              return <div class="empty-note">{row.text}</div>;
            }}
          />
        ) : tab === 'stickers' ? (
          <VirtualList
            key={'stickers-vl-' + stickerJumpNonce}
            className="sticker-vl"
            data={stickerRows}
            keyExtractor={(row: StickerListRow) => row.key}
            estimateItem={estimateStickerRow}
            estimatedItemHeight={106}
            overscan={6}
            initialNumToRender={24}
            initialScrollKey={stickerJumpKey}
            onEndReached={revealNextStickers}
            onEndReachedThreshold={0.5}
            onVisibleRangeChange={onStickerVisibleRange}
            style={{ padding: '2px 10px 12px' }}
            renderItem={({ item: row }: { item: StickerListRow }) => {
              if (row.kind === 'header') {
                return row.count != null ? (
                  <div class="pack-head"><b>{row.title}</b><span class="pack-count">{row.count}</span></div>
                ) : (
                  <div class="section-title section-title--spaced">{row.title}</div>
                );
              }
              if (row.kind === 'note') return row.key === 'bottom-spacer' ? <div style="height:180px" /> : <div class="empty-note">{row.text}</div>;
              if (row.docs.length === 0) {
                return (
                  <div class="sticker-grid">
                    <span class="picker-sk" /><span class="picker-sk" /><span class="picker-sk" />
                  </div>
                );
              }
              return (
                <div class="sticker-grid">
                  {row.docs.map((d: any) => (
                    <StickerCell key={String(d?.id)} doc={d} documentUrls={documentUrls} documentSources={documentSources} premium={row.premium !== undefined ? row.premium : isPremiumDoc(d)} setId={row.packId} accessHash={row.packAccessHash} onPick={onPickSticker} />
                  ))}
                </div>
              );
            }}
          />
        ) : (
          <VirtualList
            key={'gif-vl-' + gifQuery}
            className="gif-vl"
            data={gifRows}
            keyExtractor={(row: GifListRow) => row.key}
            estimateItem={estimateGifRow}
            estimatedItemHeight={120}
            overscan={6}
            initialNumToRender={24}
            onEndReached={revealMoreGifs}
            onEndReachedThreshold={0.5}
            style={{ padding: '10px 12px 14px' }}
            renderItem={({ item: row }: { item: GifListRow }) => {
              if (row.kind === 'header') return <div class="pack-head gif-trending-head"><b>{row.title}</b></div>;
              if (row.kind === 'note') return <div class="empty-note">{row.text}</div>;
              return (
                <div class="gif-grid" style={row.widthPercent < 100 ? `width:${row.widthPercent}%` : undefined}>
                  {row.docs.map((d: any) => (
                    <GifCell key={String(d?.id)} doc={d} documentUrls={documentUrls} documentSources={documentSources} onPick={onPickGif} ratioSum={row.ratioSum} />
                  ))}
                </div>
              );
            }}
          />
        )}
        {tab === 'emoji' && !reactionMode ? (
          <div class="cat-strip">
            <PreviewStrip
              as="nav"
              className="cat-row"
              ariaLabel={t(S.PICKER_EMOJI)}
              controllerRef={catStripRef}
              onInteract={clearStripDrive}
              onFocus={(el: HTMLElement) => selectCatAtStripFocus(el)}
              onCenter={() => {
                const key = catEntriesRef.current[activeCatRef.current]?.key;
                if (key) ensureCatPreviewFocused(key);
              }}
            >
              {catEntries.map((entry, i) => (
                <button key={entry.key} type="button" data-cat-key={entry.key} class={'cat-btn' + (activeCat === i ? ' active' : '')} aria-label={entry.label} title={entry.label} onClick={() => scrollToCat(i)}>
                  {entry.set ? (
                    <PackPreview set={entry.set} kind="emoji" documentUrls={documentUrls} documentSources={documentSources} />
                  ) : (
                    <span class="cat-glyph">{entry.preview}</span>
                  )}
                </button>
              ))}
            </PreviewStrip>
          </div>
        ) : null}
      </div>

      {tab !== 'gif' && !reactionMode ? (
        <div class="picker-footer">
          <button type="button" class="icon-btn pack-gear" aria-label={t(S.PICKER_PACK_SETTINGS)} title={t(S.PICKER_PACK_SETTINGS)} onClick={() => setSettingsOpen(true)}>
            <PickerIcon name="gear" />
          </button>
          {tab === 'stickers' ? (
            <button type="button" class="icon-btn pack-recent" aria-label={t(S.PICKER_RECENT)} title={t(S.PICKER_RECENT)} onClick={() => { setStickerJumpKey(undefined); setStickerJumpNonce((n) => n + 1); }}>
              <PickerIcon name="clock" />
            </button>
          ) : null}
          <PreviewStrip
            as="nav"
            className="pack-strip"
            ariaLabel={t(S.PICKER_POPULAR)}
            controllerRef={packStripRef}
            onInteract={clearStripDrive}
            onFocus={(el: HTMLElement) => selectPackAtStripFocus(el)}
            onCenter={() => {
              const id = activePackIdRef.current;
              if (id) ensurePackPreviewFocused(id);
            }}
          >
            {(tab === 'emoji' ? featuredEmojiList : (featuredStickerList || [])).map((set) => (
              <button key={set.id} type="button" data-pack-id={set.id} class={'pack-icon' + (activePackId === set.id ? ' active' : '')} title={set.title} aria-label={set.title} onClick={() => jumpToPack(set.id)}>
                <PackPreview set={set} kind={tab === 'emoji' ? 'emoji' : 'stickers'} documentUrls={documentUrls} documentSources={documentSources} />
              </button>
            ))}
          </PreviewStrip>
        </div>
      ) : null}

      {settingsOpen ? <EmojiPickerSettings onBack={() => setSettingsOpen(false)} documentUrls={documentUrls} documentSources={documentSources} /> : null}
    </div>
  );
}
