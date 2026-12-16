import { h, Fragment } from '@ton-ai/atom/jsx-runtime';
import { useEffect, useRef, useState } from '@ton-ai/atom/hooks';
import { t, S } from '@ton-ai/gram-lang';
import { Tabs } from '../primitives/tabs.js';
import { AnimatedSticker } from './animated-sticker.js';
import { MediaSourceBadge } from './media-source-badge.js';
import { mediaFormatFromDocument, resolveEmojiFormat, resolveKeyedSource, resolveMediaSource } from './emoji-source.js';
import { usePickerDocUrl, usePickerDocKind, usePickerVisibility, type PickerMediaKind } from './picker-media.js';
import { requestDocument, cancelDocumentDownload } from './media-source.js';
import {
  getStickerSets,
  getEmojiSets,
  getFeaturedStickers,
  getFeaturedEmojiSets,
  getStickerPack,
  ensureStickerPack,
  ensureStickerSets,
  ensureEmojiSets,
  ensureFeaturedStickers,
  ensureFeaturedEmojiSets,
  subscribeStickers,
  subscribeEmojiSets,
  getFeaturedStickersUnread,
  getFeaturedEmojiSetsUnread,
  readFeaturedStickers,
  installStickerSet,
  uninstallStickerSet,
  installStickerSetByShortName,
  type StickerSetInfo,
} from './picker-store.js';

function IconBack() {
  return (
    <svg width={22} height={22} viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11H7.8l4.6-4.6a1 1 0 0 0-1.4-1.4L4.6 11.4a1 1 0 0 0 0 1.4L11 19.2a1 1 0 0 0 1.4-1.4L7.8 13H20a1 1 0 0 0 0-2Z" fill="currentColor" /></svg>
  );
}

function IconSearch() {
  return (
    <svg width={16} height={16} viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="7" fill="none" stroke="currentColor" stroke-width="1.8" /><path d="m15.6 15.6 5 5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" /></svg>
  );
}

function SetPreview({ set, isEmoji, documentUrls, documentSources }: { set: StickerSetInfo; isEmoji: boolean; documentUrls: Record<string, string>; documentSources?: Record<number | string, string> }) {
  const ref = useRef<HTMLSpanElement | null>(null);
  const visible = usePickerVisibility(ref, 60);
  const pack = getStickerPack(set.id);
  const doc = pack?.documents?.[0] || set.thumb;
  const docId = doc?.id != null ? String(doc.id) : '';
  const mediaKey = docId ? (isEmoji ? 'emojipack-' : 'sticker-') + docId : '';
  const propUrl = mediaKey ? documentUrls[mediaKey] || '' : '';
  const mediaUrl = usePickerDocUrl(docId, propUrl);
  const storeKind = usePickerDocKind(docId, mediaUrl);
  const requestedRef = useRef(false);
  const urlRef = useRef(mediaUrl);
  urlRef.current = mediaUrl;

  useEffect(() => {
    if (!visible || !set.id) return;
    ensureStickerPack(set.id, set.accessHash || '0');
  }, [visible, set.id, set.accessHash]);

  useEffect(() => {
    if (!visible || !doc || !docId || mediaUrl) {
      if (!visible && requestedRef.current && !mediaUrl) {
        requestedRef.current = false;
        cancelDocumentDownload(mediaKey);
      }
      return;
    }
    requestedRef.current = true;
    requestDocument(doc, mediaKey, 1, { tag: 'PickerSetPreview' });
  }, [visible, docId, mediaUrl, mediaKey]);

  useEffect(() => () => {
    if (requestedRef.current && !urlRef.current) cancelDocumentDownload(mediaKey);
  }, [mediaKey]);

  const mime = String(doc?.mime_type || '').toLowerCase();
  const kind: PickerMediaKind | null = mime === 'application/x-tgsticker'
    ? 'tgs'
    : mime.startsWith('video/')
      ? 'video'
      : mime
        ? 'img'
        : storeKind;
  const showMedia = !!doc && !!mediaUrl && !!kind && (visible || kind === 'img');
  const source = mediaKey ? resolveMediaSource(mediaUrl, resolveKeyedSource(mediaKey, documentSources)) : undefined;
  const docFormat = mediaFormatFromDocument(doc, mediaUrl);
  const mediaFormat = docFormat.format ? docFormat : resolveEmojiFormat(docId, mediaUrl, kind);
  const badge = showMedia ? <MediaSourceBadge source={source} variant="dot" format={mediaFormat.format} formatDetail={mediaFormat.detail} loading={false} /> : null;
  if (!showMedia) return <span ref={ref} class="set-preview" aria-hidden="true"><span class="picker-sk" /></span>;
  if (kind === 'tgs') return <span ref={ref} class="set-preview" aria-hidden="true"><AnimatedSticker tgsUrl={mediaUrl} renderId={mediaKey + ':40'} size={40} />{badge}</span>;
  if (kind === 'video') return <span ref={ref} class="set-preview" aria-hidden="true"><video src={mediaUrl} width={40} height={40} style="width:40px;height:40px;object-fit:contain" loop muted playsinline autoplay />{badge}</span>;
  return <span ref={ref} class="set-preview" aria-hidden="true"><img src={mediaUrl} width={40} height={40} style="width:40px;height:40px;object-fit:contain" loading="lazy" decoding="async" />{badge}</span>;
}

function shortNameOf(link: string): { name: string; emoji: boolean } {
  const value = link.trim();
  const emoji = /addemoji/i.test(value) || /\/emoji\//i.test(value);
  const name = value
    .replace(/^.*?t\.me\/(addstickers|addemoji)\//i, '')
    .replace(/^.*?t\.me\/emoji\//i, '')
    .replace(/^@/, '')
    .trim()
    .split(/[/?#]/)[0];
  return { name, emoji };
}

export function EmojiPickerSettings({ onBack, documentUrls = {}, documentSources }: { onBack: () => void; documentUrls?: Record<string, string>; documentSources?: Record<number | string, string> }) {
  const [kind, setKindState] = useState<'stickers' | 'emoji'>('stickers');
  const [listTab, setListTab] = useState<'mine' | 'popular'>('mine');
  const [query, setQuery] = useState('');
  const [link, setLink] = useState('');
  const [version, setVersion] = useState(0);
  const [toast, setToast] = useState<{ text: string; undo?: () => void } | null>(null);
  const busyRef = useRef<Set<string>>(new Set());
  void version;

  useEffect(() => {
    ensureStickerSets();
    ensureEmojiSets();
    ensureFeaturedStickers();
    ensureFeaturedEmojiSets();
  }, []);

  useEffect(() => subscribeStickers(() => setVersion((v) => v + 1)), []);
  useEffect(() => subscribeEmojiSets(() => setVersion((v) => v + 1)), []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(timer);
  }, [toast]);

  const isEmoji = kind === 'emoji';
  const installedAll = isEmoji ? getEmojiSets() : getStickerSets();
  const catalogAll = isEmoji ? getFeaturedEmojiSets() : getFeaturedStickers();
  const installed = (installedAll || []).filter((set) => matches(set, query));
  const popular = (catalogAll || []).filter((set) => matches(set, query));
  const listsLoading = listTab === 'popular' ? catalogAll === null : installedAll === null;
  const unreadCount = isEmoji ? getFeaturedEmojiSetsUnread() : getFeaturedStickersUnread();

  const setKind = (next: 'stickers' | 'emoji') => {
    setKindState(next);
    setListTab('mine');
  };

  const openPopular = () => {
    setListTab('popular');
    readFeaturedStickers(isEmoji);
  };

  function errorText(result: { ok: boolean; error?: string }): string {
    return result.error && result.error !== 'timeout' ? result.error : t(S.PICKER_SET_ERROR);
  }

  function matches(set: StickerSetInfo, q: string): boolean {
    const value = q.trim().toLowerCase();
    if (!value) return true;
    return (set.title || '').toLowerCase().includes(value) || (set.shortName || '').toLowerCase().includes(value);
  }

  function isInstalled(set: StickerSetInfo): boolean {
    const list = (isEmoji ? getEmojiSets() : getStickerSets()) || [];
    return list.some((entry) => entry.id === set.id);
  }

  const remove = async (set: StickerSetInfo) => {
    const busyKey = 'remove:' + set.id;
    if (busyRef.current.has(busyKey)) return;
    busyRef.current.add(busyKey);
    try {
      const result = await uninstallStickerSet(set, isEmoji);
      if (!result.ok) {
        setToast({ text: errorText(result) });
        return;
      }
      setToast({ text: t(S.PICKER_SET_REMOVED), undo: () => { void installStickerSet(set, isEmoji); } });
    } finally {
      busyRef.current.delete(busyKey);
    }
  };

  const add = async (set: StickerSetInfo) => {
    const busyKey = 'add:' + set.id;
    if (busyRef.current.has(busyKey)) return;
    busyRef.current.add(busyKey);
    try {
      const result = await installStickerSet(set, isEmoji);
      if (!result.ok) {
        setToast({ text: errorText(result) });
        return;
      }
      setToast({ text: t(S.PICKER_SET_ADDED), undo: () => { void uninstallStickerSet(set, isEmoji); } });
    } finally {
      busyRef.current.delete(busyKey);
    }
  };

  const addByLink = async () => {
    const { name, emoji } = shortNameOf(link);
    if (!name) return;
    if (busyRef.current.has('link')) return;
    busyRef.current.add('link');
    try {
      const result = await installStickerSetByShortName(name, emoji);
      if (!result.ok) {
        setToast({ text: errorText(result) });
        return;
      }
      setLink('');
      setKind(emoji ? 'emoji' : 'stickers');
      setToast({ text: t(S.PICKER_SET_ADDED) });
    } finally {
      busyRef.current.delete('link');
    }
  };

  const row = (set: StickerSetInfo, action: 'add' | 'remove') => (
    <div class="set-row" key={action + set.id}>
      <SetPreview set={set} isEmoji={isEmoji} documentUrls={documentUrls} documentSources={documentSources} />
      <div class="set-main">
        <div class="set-name">{set.title || set.shortName || set.id}</div>
        <div class="set-sub">{set.count} {isEmoji ? t(S.PICKER_EMOJI) : t(S.PICKER_STICKERS)}</div>
      </div>
      <button
        type="button"
        class={'set-action ' + action}
        onClick={() => { void (action === 'add' ? add(set) : remove(set)); }}
      >
        {action === 'add' ? t(S.PICKER_ADD_BUTTON) : t(S.PICKER_REMOVE)}
      </button>
    </div>
  );

  const popularRow = (set: StickerSetInfo) => {
    const added = isInstalled(set);
    return (
      <div class="set-row" key={'popular' + set.id}>
        <SetPreview set={set} isEmoji={isEmoji} documentUrls={documentUrls} documentSources={documentSources} />
        <div class="set-main">
          <div class="set-name">{set.title || set.shortName || set.id}</div>
          <div class="set-sub">{set.count} {isEmoji ? t(S.PICKER_EMOJI) : t(S.PICKER_STICKERS)}</div>
        </div>
        {added ? (
          <button type="button" class="set-action added" disabled>{t(S.PICKER_ADDED)}</button>
        ) : (
          <button type="button" class="set-action add" onClick={() => { void add(set); }}>{t(S.PICKER_ADD_BUTTON)}</button>
        )}
      </div>
    );
  };

  return (
    <div class="settings-view">
      <div class="settings-head">
        <button type="button" class="icon-btn" aria-label={t(S.PICKER_BACK)} onClick={onBack}><IconBack /></button>
        <div class="settings-title">{t(S.PICKER_PACK_SETTINGS)}</div>
      </div>
      <Tabs
        label={t(S.PICKER_PACK_SETTINGS)}
        variant="segmented"
        className="settings-tabs"
        tabClassName="seg-btn"
        activeClassName="active"
        active={kind}
        onSelect={(id) => setKind(id === 'emoji' ? 'emoji' : 'stickers')}
        items={[
          { id: 'stickers', label: t(S.PICKER_STICKERS) },
          { id: 'emoji', label: t(S.PICKER_EMOJI) },
        ]}
      />
      <div class="settings-search">
        <IconSearch />
        <input type="search" placeholder={t(S.PICKER_SETS_SEARCH)} autocomplete="off" value={query} onInput={(e: any) => setQuery(e.target.value)} />
      </div>
      <div class="settings-add">
        <input type="text" placeholder={t(S.PICKER_ADD_BY_LINK)} autocomplete="off" value={link} onInput={(e: any) => setLink(e.target.value)} />
        <button type="button" class="set-add-btn" onClick={() => { void addByLink(); }}>{t(S.PICKER_ADD_BUTTON)}</button>
      </div>
      <Tabs
        label={t(S.PICKER_PACK_SETTINGS)}
        variant="subtab"
        className="settings-subtabs"
        tabClassName="settings-subtab"
        activeClassName="active"
        active={listTab}
        onSelect={(id) => { if (id === 'popular') openPopular(); else setListTab('mine'); }}
        items={[
          { id: 'mine', label: isEmoji ? t(S.PICKER_EMOJI) : t(S.PICKER_MY_STICKERS), attrs: { 'data-listtab': 'mine' } },
          { id: 'popular', label: t(S.PICKER_POPULAR), badge: unreadCount > 0 ? unreadCount : undefined, attrs: { 'data-listtab': 'popular' } },
        ]}
      />
      <div class="settings-list">
        {listTab === 'mine' ? (
          <>
            {installed.length ? <div class="settings-section">{t(S.PICKER_INSTALLED)}</div> : null}
            {installed.map((set) => row(set, 'remove'))}
            {!installed.length ? <div class="empty-note">{listsLoading ? t(S.PICKER_LOADING) : t(S.PICKER_EMPTY)}</div> : null}
          </>
        ) : (
          <>
            {popular.map((set) => popularRow(set))}
            {!popular.length ? <div class="empty-note">{listsLoading ? t(S.PICKER_LOADING) : t(S.PICKER_EMPTY)}</div> : null}
          </>
        )}
      </div>
      {toast ? (
        <div class="settings-toast">
          <span>{toast.text}</span>
          {toast.undo ? (
            <button type="button" class="settings-toast-undo" id="settingsToastUndo" onClick={() => { const undo = toast.undo; setToast(null); undo?.(); }}>{t(S.PICKER_UNDO)}</button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
