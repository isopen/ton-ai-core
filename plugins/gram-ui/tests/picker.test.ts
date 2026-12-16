/**
 * @jest-environment jsdom
 */
import { render } from '@ton-ai/atom';
import { EmojiPicker } from '../dist/components/emoji-picker.js';

jest.mock('../dist/components/animated-sticker.js', () => {
  const actual = jest.requireActual('../dist/components/animated-sticker.js') as any;
  const runtime = require('@ton-ai/atom/jsx-runtime') as any;
  return {
    ...actual,
    AnimatedSticker: (props: any) => {
      ((globalThis as any).__mockAniProps as any[]).push({ ...props });
      return runtime.h('canvas', { class: 'tgui-animated-sticker mock-ani', style: `width:${props.size}px;height:${props.size}px` });
    },
  };
});

function mountPicker(props: any = {}): HTMLElement {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const Probe: any = () => {
    const h = (require('@ton-ai/atom/jsx-runtime') as any).h;
    return h(EmojiPicker as any, { documentUrls: {}, onClose: () => {}, ...props });
  };
  render(Probe, container);
  return container;
}

function respondStickers(): void {
  window.addEventListener('tg-fetch-sticker-sets', () => {
    window.dispatchEvent(new CustomEvent('tg-sticker-sets-ready', {
      detail: { sets: [{ id: '1', access_hash: '11', title: 'Cats', short_name: 'cats', count: 2 }], recent: [] },
    }));
  }, { once: true });
  window.addEventListener('tg-fetch-sticker-pack', (e: Event) => {
    const d = (e as CustomEvent).detail || {};
    if (String(d.setId) !== '1') return;
    window.dispatchEvent(new CustomEvent('tg-sticker-pack-ready', {
      detail: { setId: String(d.setId), title: 'Cats', premium: true, offset: 0, total: 2, documents: [{ id: '101', mime_type: 'image/webp' }, { id: '102', mime_type: 'image/webp' }], packs: [], hasMore: false },
    }));
  });
}

async function scrollEmojiVl(c: HTMLElement, top: number): Promise<void> {
  const el = c.querySelector('.emoji-vl') as HTMLElement | null;
  if (!el) return;
  el.scrollTop = top;
  el.dispatchEvent(new Event('scroll'));
  await new Promise((r) => setTimeout(r, 25));
}

async function scrollEmojiVlUntil(c: HTMLElement, find: () => boolean): Promise<boolean> {
  for (let pos = 0; pos <= 120000; pos += 2000) {
    await scrollEmojiVl(c, pos);
    if (find()) return true;
  }
  return find();
}

function openStickersTab(c: HTMLElement): void {
  (Array.from(c.querySelectorAll('.ptab')).find((el) => el.textContent === 'Stickers') as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true }));
}

describe('telegram picker', () => {
  test('sticker fetch error recovers via retry and renders server packs', async () => {
    let setRequests = 0;
    window.addEventListener('tg-fetch-sticker-sets', () => {
      setRequests++;
      if (setRequests === 1) {
        window.dispatchEvent(new CustomEvent('tg-sticker-sets-ready', { detail: { sets: [], recent: [], error: 'OFFLINE' } }));
        return;
      }
      window.dispatchEvent(new CustomEvent('tg-sticker-sets-ready', {
        detail: { sets: [{ id: '1', access_hash: '11', title: 'Cats', short_name: 'cats', count: 2 }], recent: [] },
      }));
    });
    window.addEventListener('tg-fetch-sticker-pack', (e: Event) => {
      const d = (e as CustomEvent).detail || {};
      if (String(d.setId) !== '1') return;
      window.dispatchEvent(new CustomEvent('tg-sticker-pack-ready', {
        detail: { setId: String(d.setId), title: 'Cats', premium: true, offset: 0, total: 2, documents: [{ id: '101', mime_type: 'image/webp' }, { id: '102', mime_type: 'image/webp' }], packs: [], hasMore: false },
      }));
    });
    const c = mountPicker();
    await new Promise((r) => setTimeout(r, 60));
    openStickersTab(c);
    await new Promise((r) => setTimeout(r, 400));
    await new Promise((r) => setTimeout(r, 60));
    expect(c.querySelectorAll('.sticker-grid .sticker').length).toBe(0);
    await new Promise((r) => setTimeout(r, 2300));
    expect(c.querySelector('.sticker-grid')).not.toBeNull();
    expect(c.querySelectorAll('.sticker-grid .sticker').length).toBeGreaterThanOrEqual(2);
    document.body.removeChild(c);
  });

  test('renders three tabs in English with search', async () => {
    const c = mountPicker();
    await new Promise((r) => setTimeout(r, 60));
    const root = c.querySelector('#picker') as HTMLElement;
    expect(root).not.toBeNull();
    expect(root.classList.contains('tgui-picker')).toBe(true);
    expect(root.classList.contains('picker')).toBe(true);
    expect(root.querySelector('.picker-head')).not.toBeNull();
    expect(root.querySelector('.panel')).not.toBeNull();
    expect(root.querySelector('.picker-footer')).not.toBeNull();
    expect(root.querySelector('.emoji-vl')).not.toBeNull();
    expect(root.querySelector('.picker-footer .pack-gear')).not.toBeNull();
    expect(root.querySelectorAll('.picker-tabs .ptab').length).toBe(3);
    expect(root.querySelector('.picker-tabs')?.getAttribute('role')).toBe('tablist');
    expect(Array.from(root.querySelectorAll('.picker-tabs .ptab')).map((el) => el.getAttribute('role'))).toEqual(['tab', 'tab', 'tab']);
    expect((root.querySelector('.picker-tabs .ptab[data-tab="emoji"]') as HTMLElement).getAttribute('aria-selected')).toBe('true');
    expect((root.querySelector('.picker-tabs .ptab[data-tab="gif"]') as HTMLElement).getAttribute('aria-selected')).toBe('false');
    const tabs = Array.from(c.querySelectorAll('.ptab')).map((el) => el.textContent);
    expect(tabs).toEqual(['Emoji', 'Stickers', 'GIF']);
    const search = c.querySelector('.picker-search input') as HTMLInputElement;
    expect(search).not.toBeNull();
    expect(search.placeholder).toBe('Search emoji');
    document.body.removeChild(c);
  });

  test('stickers tab fetches sets from server and renders pack grid', async () => {
    respondStickers();
    const c = mountPicker();
    await new Promise((r) => setTimeout(r, 60));
    openStickersTab(c);
    await new Promise((r) => setTimeout(r, 120));
    await new Promise((r) => setTimeout(r, 60));
    expect(c.querySelector('.sticker-grid')).not.toBeNull();
    expect(c.querySelectorAll('.sticker-grid .sticker').length).toBeGreaterThanOrEqual(2);
    expect((c.querySelector('.picker-search input') as HTMLInputElement).placeholder).toBe('Search stickers');
    document.body.removeChild(c);
  });

  test('sticker pick dispatches server event and closes', async () => {
    respondStickers();
    const picked: any[] = [];
    let closed = 0;
    const onPick = (e: Event) => { picked.push((e as CustomEvent).detail); };
    window.addEventListener('tg-send-sticker', onPick);
    try {
      const c = mountPicker({ onClose: () => { closed++; } });
      await new Promise((r) => setTimeout(r, 60));
      openStickersTab(c);
      await new Promise((r) => setTimeout(r, 120));
      await new Promise((r) => setTimeout(r, 60));
      const first = c.querySelector('.sticker-grid .sticker') as HTMLElement;
      expect(first).not.toBeNull();
      first.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 30));
      expect(picked.length).toBe(1);
      expect(String(picked[0].document.id)).toBe('101');
      expect(closed).toBe(1);
      document.body.removeChild(c);
    } finally {
      window.removeEventListener('tg-send-sticker', onPick);
    }
  });

  test('gif tab fetches saved gifs into virtual list', async () => {
    window.addEventListener('tg-fetch-saved-gifs', () => {
      window.dispatchEvent(new CustomEvent('tg-saved-gifs-ready', {
        detail: { documents: [{ id: '201', mime_type: 'video/mp4' }, { id: '202', mime_type: 'image/gif' }] },
      }));
    }, { once: true });
    const c = mountPicker();
    await new Promise((r) => setTimeout(r, 60));
    (Array.from(c.querySelectorAll('.ptab')).find((el) => el.textContent === 'GIF') as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 120));
    expect(c.querySelector('.gif-grid')).not.toBeNull();
    expect(c.querySelector('.gif-vl')).not.toBeNull();
    document.body.removeChild(c);
  });


  test('footer switches tabs', async () => {
    const c = mountPicker();
    await new Promise((r) => setTimeout(r, 60));
    expect(c.querySelector('.picker-footer .pack-gear')).not.toBeNull();
    expect(c.querySelector('.picker-footer .pack-strip')).not.toBeNull();
    const tabs = Array.from(c.querySelectorAll('.ptab')) as HTMLElement[];
    expect(tabs.length).toBe(3);
    (tabs[1] as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 40));
    expect((c.querySelector('.picker-search input') as HTMLInputElement).placeholder).toBe('Search stickers');
    document.body.removeChild(c);
  });

  test('emoji tab loads sets like stickers with scroll and picks glyph', async () => {
    const g = global as any;
    const origIO = g.IntersectionObserver;
    const seen: Array<{ cb: (entries: any[]) => void; margin: string; targets: Element[] }> = [];
    g.IntersectionObserver = class {
      cb: (entries: any[]) => void;
      margin: string;
      targets: Element[];
      constructor(cb: (entries: any[]) => void, opts: any = {}) {
        this.cb = cb;
        this.margin = String(opts?.rootMargin || '0px');
        this.targets = [];
        seen.push(this as any);
      }
      observe(el: Element) { this.targets.push(el); }
      unobserve(el: Element) { this.targets = this.targets.filter((t) => t !== el); }
      disconnect() { this.targets = []; }
    };
    const fire = (margin: string) => {
      for (const o of seen) {
        if (o.margin !== margin || o.targets.length === 0) continue;
        o.cb(o.targets.map((t) => ({ isIntersecting: true, target: t })));
      }
    };
    const glyphs = ['❤', '👍', '🔥', '😎', '🥳', '🤩', '😛', '🥰'];
    const setIds = [21, 22, 23, 24, 25, 26, 27, 28];
    const emojiSetsPayload = {
      sets: setIds.map((id) => ({ id: String(id), access_hash: '1' + id, title: 'Set' + id, short_name: 'set' + id, count: 2 })),
    };
    window.addEventListener('tg-fetch-emoji-sets', () => {
      window.dispatchEvent(new CustomEvent('tg-emoji-sets-ready', { detail: emojiSetsPayload }));
    });
    window.addEventListener('tg-fetch-sticker-pack', (e: Event) => {
      const d = (e as CustomEvent).detail || {};
      const idx = setIds.indexOf(Number(d.setId));
      if (idx < 0) return;
      const base = 40 + idx;
      window.dispatchEvent(new CustomEvent('tg-sticker-pack-ready', {
        detail: {
          setId: String(d.setId),
          title: 'Set' + d.setId,
          offset: 0,
          total: 2,
          documents: [1, 2].map((k) => ({
            id: String(base * 10 + k),
            mime_type: 'image/webp',
            attributes: [{ _: 'documentAttributeCustomEmoji', alt: glyphs[idx] }],
          })),
          packs: [{ emoticon: glyphs[idx], documents: [String(base * 10 + 1), String(base * 10 + 2)] }],
          hasMore: false,
        },
      }));
    });
    const input = document.createElement('div');
    input.id = 'tg-msg-input';
    document.body.appendChild(input);
    try {
      const c = mountPicker();
      await new Promise((r) => setTimeout(r, 150));
      window.dispatchEvent(new CustomEvent('tg-emoji-sets-ready', { detail: emojiSetsPayload }));
      await new Promise((r) => setTimeout(r, 150));
      const heads = () => Array.from(c.querySelectorAll('.panel[data-panel="emoji"] .pack-head'));
      const panel = c.querySelector('.panel[data-panel="emoji"]') as HTMLElement;
      expect(panel.querySelectorAll('.emoji-btn-cell').length).toBeGreaterThan(0);
      await scrollEmojiVlUntil(c, () => heads().length >= 1);
      expect(heads().length).toBeGreaterThanOrEqual(1);
      expect(panel.querySelectorAll('.emoji-grid .emoji-doc').length).toBeGreaterThanOrEqual(2);
      expect(panel.querySelectorAll('.sticker-grid .sticker').length).toBe(0);
      const catBtns = Array.from(c.querySelectorAll('.cat-strip .cat-btn')) as HTMLElement[];
      expect(catBtns.length).toBeGreaterThanOrEqual(8 + 6);
      expect(catBtns[0].textContent).toBe('😀');
      expect(catBtns[8].querySelector('.picker-sk')).not.toBeNull();
      await scrollEmojiVlUntil(c, () => panel.textContent!.includes('Set27'));
      expect(panel.textContent).toContain('Set27');
      expect(c.querySelector('.tgui-emoji-cell-more')).toBeNull();
      const first = panel.querySelector('.emoji-grid .emoji-doc') as HTMLElement;
      expect(first).not.toBeNull();
      const inserted: any[] = [];
      const onInsert = (e: Event) => { inserted.push((e as CustomEvent).detail); };
      window.addEventListener('tg-insert-emoji', onInsert);
      try {
        first.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        await new Promise((r) => setTimeout(r, 40));
        expect(inserted.length).toBe(1);
        expect(glyphs).toContain(inserted[0].alt);
        await scrollEmojiVl(c, 0);
        const recentDocs = panel.querySelectorAll('.recent-row .emoji-doc');
        expect(recentDocs.length).toBeGreaterThanOrEqual(1);
        expect(panel.querySelectorAll('.recent-row .emoji-doc-glyph').length).toBe(0);
      } finally {
        window.removeEventListener('tg-insert-emoji', onInsert);
      }
      document.body.removeChild(c);
    } finally {
      if (origIO !== undefined) g.IntersectionObserver = origIO;
      else delete g.IntersectionObserver;
      if (input.parentNode) input.parentNode.removeChild(input);
    }
  }, 30000);

  test('emoji search pick without doc dispatches plain text', async () => {
    const inserted: any[] = [];
    const onInsert = (e: Event) => { inserted.push((e as CustomEvent).detail); };
    window.addEventListener('tg-insert-text', onInsert);
    try {
      const c = mountPicker();
      await new Promise((r) => setTimeout(r, 80));
      window.dispatchEvent(new CustomEvent('tg-emoji-picker-ready', { detail: { categories: [], keywords: [{ keyword: 'qqq', emoticons: ['Q7'] }] } }));
      await new Promise((r) => setTimeout(r, 80));
      const search = c.querySelector('.picker-search input') as HTMLInputElement;
      search.value = 'qqq';
      search.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 80));
      const cell = c.querySelector('.panel[data-panel="emoji"] .tgui-emoji-cell') as HTMLElement;
      expect(cell).not.toBeNull();
      cell.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 30));
      expect(inserted.length).toBe(1);
        expect(inserted[0].text).toBe('Q7');
      document.body.removeChild(c);
    } finally {
      window.removeEventListener('tg-insert-text', onInsert);
    }
  });

  test('no close button; focus outside closes, focus inside does not', async () => {
    let closed = 0;
    const c = mountPicker({ onClose: () => { closed++; } });
    await new Promise((r) => setTimeout(r, 60));
    expect(c.querySelector('.picker-head .icon-btn--close')).toBeNull();
    const inside = c.querySelector('.picker-search input') as HTMLElement;
    inside.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 30));
    expect(closed).toBe(0);
    const outside = document.createElement('button');
    document.body.appendChild(outside);
    try {
      outside.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 30));
      expect(closed).toBe(1);
    } finally {
      outside.parentNode?.removeChild(outside);
    }
    document.body.removeChild(c);
  });

  test('static emoji categories render and a pick inserts plain text', async () => {
    const inserted: any[] = [];
    const onInsert = (e: Event) => { inserted.push((e as CustomEvent).detail); };
    window.addEventListener('tg-insert-text', onInsert);
    try {
      const c = mountPicker();
      await new Promise((r) => setTimeout(r, 80));
      const panel = c.querySelector('.panel[data-panel="emoji"]') as HTMLElement;
      expect(panel.querySelectorAll('.emoji-btn-cell').length).toBeGreaterThan(0);
      expect(panel.textContent).toContain('Smileys & People');
      const first = panel.querySelector('.emoji-btn-cell') as HTMLElement;
      expect(first).not.toBeNull();
      first.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 30));
      expect(inserted.length).toBe(1);
      expect(inserted[0].text.length).toBeGreaterThan(0);
      document.body.removeChild(c);
    } finally {
      window.removeEventListener('tg-insert-text', onInsert);
    }
  });

  test('recent row uses a grid template so entries fill rows', async () => {
    const c = mountPicker();
    await new Promise((r) => setTimeout(r, 80));
    const panel = c.querySelector('.panel[data-panel="emoji"]') as HTMLElement;
    const row = panel.querySelector('.recent-row') as HTMLElement | null;
    if (row) {
      expect(row.getAttribute('style') || '').toContain('grid-template-columns');
    }
    document.body.removeChild(c);
  });

  test('skin tone button applies tone to static picks', async () => {
    const inserted: any[] = [];
    const onInsert = (e: Event) => { inserted.push((e as CustomEvent).detail); };
    window.addEventListener('tg-insert-text', onInsert);
    window.addEventListener('tg-insert-emoji', onInsert);
    try {
      const c = mountPicker();
      await new Promise((r) => setTimeout(r, 80));
      const skinBtn = c.querySelector('.skin-btn') as HTMLElement;
      expect(skinBtn).not.toBeNull();
      skinBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 30));
      const opts = Array.from(c.querySelectorAll('.skin-opt')) as HTMLElement[];
      expect(opts.length).toBe(6);
      (opts[3] as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 30));
      let wave: HTMLElement | undefined;
      for (let pos = 0; pos < 40000 && !wave; pos += 800) {
        await scrollEmojiVl(c, pos);
        wave = Array.from(c.querySelectorAll('.emoji-btn-cell')).find((el) => (el.getAttribute('aria-label') || '') === 'waving hand') as HTMLElement | undefined;
      }
      expect(wave).not.toBeUndefined();
      expect(wave.textContent).toBe('👋🏽');
      wave.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 30));
      expect(inserted.length).toBe(1);
      const val = inserted[0].text || inserted[0].alt;
      expect(val).toBe('👋🏽');
      document.body.removeChild(c);
    } finally {
      window.removeEventListener('tg-insert-text', onInsert);
      window.removeEventListener('tg-insert-emoji', onInsert);
    }
  });

  test('stickers tab has pack headers, premium stars, back arrow and quick row', async () => {
    respondStickers();
    const c = mountPicker();
    await new Promise((r) => setTimeout(r, 60));
    expect(c.querySelector('.picker-search-back')).toBeNull();
    openStickersTab(c);
    await new Promise((r) => setTimeout(r, 150));
    const panel = c.querySelector('.panel[data-panel="stickers"]') as HTMLElement;
    expect(panel.querySelectorAll('.pack-head').length).toBeGreaterThanOrEqual(1);
    expect(panel.querySelector('.pack-head')!.textContent).toContain('Cats');
    expect(panel.querySelectorAll('.sticker-grid .sticker-premium').length).toBeGreaterThanOrEqual(2);
    expect(c.querySelector('.picker-search-back')).toBeNull();
    expect(c.querySelector('.picker-search-focus')).not.toBeNull();
    const quick = Array.from(c.querySelectorAll('.picker-quick-btn')) as HTMLElement[];
    expect(quick.length).toBe(6);
    (quick[0] as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 30));
    expect((c.querySelector('.picker-search input') as HTMLInputElement).value).toBe('heart');
    expect(c.querySelector('.picker-search-back')).not.toBeNull();
    (c.querySelector('.picker-search-back') as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 30));
    expect((c.querySelector('.picker-search input') as HTMLInputElement).value).toBe('');
    expect(c.querySelector('.picker-search-back')).toBeNull();
    expect(c.querySelector('.picker-search-focus')).not.toBeNull();
    expect(c.querySelector('.pack-gear svg')?.getAttribute('viewBox')).toBe('0 0 24 24');
    document.body.removeChild(c);
  });

  test('gif cells carry an aspect ratio for the masonry grid', async () => {
    window.addEventListener('tg-fetch-saved-gifs', () => {
      window.dispatchEvent(new CustomEvent('tg-saved-gifs-ready', {
        detail: { documents: [{ id: '301', mime_type: 'video/mp4', attributes: [{ _: 'documentAttributeVideo', w: 200, h: 100 }] }] },
      }));
    }, { once: true });
    const c = mountPicker();
    await new Promise((r) => setTimeout(r, 60));
    (Array.from(c.querySelectorAll('.ptab')).find((el) => el.textContent === 'GIF') as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 150));
    const cell = c.querySelector('.gif-grid .gif') as HTMLElement;
    expect(cell).not.toBeNull();
    expect((cell.getAttribute('style') || '')).toContain('aspect-ratio');
    document.body.removeChild(c);
  });

  test('static emoji search filters by name', async () => {
    const c = mountPicker();
    await new Promise((r) => setTimeout(r, 80));
    const search = c.querySelector('.picker-search input') as HTMLInputElement;
    search.value = 'grinning';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 60));
    const panel = c.querySelector('.panel[data-panel="emoji"]') as HTMLElement;
    expect(panel.querySelectorAll('.emoji-btn-cell').length).toBeGreaterThan(0);
    document.body.removeChild(c);
  });

  test('outside pointerdown closes, inside and toggle do not', async () => {
    let closed = 0;
    const c = mountPicker({ onClose: () => { closed++; } });
    await new Promise((r) => setTimeout(r, 60));
    const root = c.querySelector('#picker') as HTMLElement;
    expect(root).not.toBeNull();
    root.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 30));
    expect(closed).toBe(0);
    const toggle = document.createElement('button');
    toggle.id = 'tg-emoji-btn';
    document.body.appendChild(toggle);
    try {
      toggle.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 30));
      expect(closed).toBe(0);
    } finally {
      toggle.parentNode?.removeChild(toggle);
    }
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 30));
    expect(closed).toBe(1);
    document.body.removeChild(c);
  });

  test('stickers and gif tabs use VirtualList with visible scrollbar thumb', async () => {
    const c = mountPicker();
    await new Promise((r) => setTimeout(r, 60));
    openStickersTab(c);
    await new Promise((r) => setTimeout(r, 60));
    expect(c.querySelector('.sticker-vl')).not.toBeNull();
    expect(c.querySelector('.CustomScrollbar-thumb')).not.toBeNull();
    (Array.from(c.querySelectorAll('.ptab')).find((el) => el.textContent === 'GIF') as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 60));
    expect(c.querySelector('.gif-vl')).not.toBeNull();
    expect(c.querySelector('.CustomScrollbar-thumb')).not.toBeNull();
    document.body.removeChild(c);
  });

  test('escape closes picker', async () => {
    let closed = 0;
    const c = mountPicker({ onClose: () => { closed++; } });
    await new Promise((r) => setTimeout(r, 60));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await new Promise((r) => setTimeout(r, 30));
    expect(closed).toBeGreaterThanOrEqual(1);
    document.body.removeChild(c);
  });

  test('emoji docs render through chat canvas without alts', async () => {
    const dist = require('../dist/components/emoji-picker.js') as any;
    const mountCell = (props: any): HTMLElement => {
      const container = document.createElement('div');
      document.body.appendChild(container);
      const h = (require('@ton-ai/atom/jsx-runtime') as any).h;
      render(() => h(dist.EmojiDocCell as any, { documentUrls: {}, onPick: () => {}, ...props } as any), container);
      return container;
    };
    const c = mountCell({ docId: '601', glyph: '😎', documentUrls: { 'emojipack-601': 'https://x/601.mp4' } });
    window.dispatchEvent(new CustomEvent('tg-emoji-url', { detail: { docId: '601', url: 'https://x/601.mp4', kind: 'video' } }));
    await new Promise((r) => setTimeout(r, 60));
    expect(c.querySelector('.emoji-doc')).not.toBeNull();
    expect(c.querySelector('.emoji-doc .emoji-doc-media')).not.toBeNull();
    expect(c.querySelector('.emoji-doc video')).not.toBeNull();
    expect(c.querySelector('.emoji-doc .emoji-doc-glyph')).toBeNull();
    document.body.removeChild(c);
    (globalThis as any).__mockAniProps = [];
    const c3 = mountCell({ docId: '604', glyph: '🔥', documentUrls: { 'emojipack-604': 'https://x/604.tgs' } });
    window.dispatchEvent(new CustomEvent('tg-emoji-url', { detail: { docId: '604', url: 'https://x/604.tgs', kind: 'tgs' } }));
    await new Promise((r) => setTimeout(r, 60));
    const canvas = c3.querySelector('.emoji-doc canvas.tgui-animated-sticker') as HTMLCanvasElement;
    expect(canvas).not.toBeNull();
    const played = ((globalThis as any).__mockAniProps as any[]).filter((p) => String(p.renderId || '').includes('emojipack-604'));
    expect(played.length).toBeGreaterThanOrEqual(1);
    expect(c3.querySelector('.emoji-doc .emoji-doc-glyph')).toBeNull();
    document.body.removeChild(c3);
    const c2 = mountCell({ docId: '602', glyph: '🥳', documentUrls: {} });
    await new Promise((r) => setTimeout(r, 60));
    expect(c2.querySelector('.emoji-doc .emoji-doc-media')).not.toBeNull();
    expect(c2.querySelector('.emoji-doc .picker-sk')).not.toBeNull();
    expect(c2.querySelector('.emoji-doc .emoji-doc-glyph')).toBeNull();
    expect(c2.querySelector('.emoji-doc video')).toBeNull();
    document.body.removeChild(c2);
  });

  test('recent entries normalize legacy strings and keep doc links', async () => {
    const store = require('../dist/components/picker-store.js') as any;
    expect(store.normalizeRecentList(['❤', '👍'])).toEqual([{ g: '❤' }, { g: '👍' }]);
    expect(store.normalizeRecentList([{ g: '😎', d: '601' }, { g: 'x' }])).toEqual([{ g: '😎', d: '601' }, { g: 'x' }]);
    expect(store.normalizeRecentList([{ g: '😎', d: 602 }])).toEqual([{ g: '😎', d: '602' }]);
    expect(store.normalizeRecentList(['', null, 42, {}, { g: '' }, '🔥'])).toEqual([{ g: '🔥' }]);
    expect(store.normalizeRecentList(null)).toEqual([]);
    const loaded = await store.loadPickerRecent('tg-recent-emoji-test-key', 40);
    expect(loaded).toEqual([]);
  });


  test('emoji tab appends featured sets below installed', async () => {
    window.dispatchEvent(new CustomEvent('tg-featured-emoji-sets-ready', {
      detail: { sets: [{ id: '93', access_hash: '94', title: 'Hot', short_name: 'hot', count: 1 }] },
    }));
    window.addEventListener('tg-fetch-featured-emoji-sets', () => {
      window.dispatchEvent(new CustomEvent('tg-featured-emoji-sets-ready', {
        detail: { sets: [{ id: '93', access_hash: '94', title: 'Hot', short_name: 'hot', count: 1 }] },
      }));
    });
    window.addEventListener('tg-fetch-sticker-pack', (e: Event) => {
      const d = (e as CustomEvent).detail || {};
      if (!['91', '93'].includes(String(d.setId))) return;
      const alt = String(d.setId) === '91' ? '😎' : '🔥';
      window.dispatchEvent(new CustomEvent('tg-sticker-pack-ready', {
        detail: {
          setId: String(d.setId), title: String(d.setId) === '91' ? 'Mine' : 'Hot', offset: 0, total: 1,
          documents: [{ id: String(d.setId) + '01', mime_type: 'image/webp', attributes: [{ _: 'documentAttributeCustomEmoji', alt }] }],
          packs: [{ emoticon: alt, documents: [String(d.setId) + '01'] }],
          hasMore: false,
        },
      }));
    });
    const c = mountPicker();
    await new Promise((r) => setTimeout(r, 200));
    const panel = c.querySelector('.panel[data-panel="emoji"]') as HTMLElement;
    await scrollEmojiVlUntil(c, () => panel.textContent!.includes('Hot'));
    expect(panel.textContent).toContain('Hot');
    expect(panel.textContent).toContain('Popular');
    document.body.removeChild(c);
  }, 30000);

  test('footer shows popular emoji packs and strip drags without click-through', async () => {
    const featuredDetail = {
      sets: [{ _: 'stickerSetCovered', set: { id: '95', access_hash: '96', title: 'NewHot', short_name: 'newhot', count: 1 }, cover: { id: '951', mime_type: 'image/webp', attributes: [{ _: 'documentAttributeCustomEmoji', alt: '🥳' }] } }],
      unread: [],
    };
    window.addEventListener('tg-fetch-featured-emoji-sets', () => {
      window.dispatchEvent(new CustomEvent('tg-featured-emoji-sets-ready', { detail: featuredDetail }));
    });
    window.dispatchEvent(new CustomEvent('tg-featured-emoji-sets-ready', { detail: featuredDetail }));
    const c = mountPicker();
    await new Promise((r) => setTimeout(r, 120));
    const strip = c.querySelector('.pack-strip') as HTMLElement;
    expect(strip).not.toBeNull();
    const firstIcon = strip.querySelector('.pack-icon') as HTMLElement;
    expect(firstIcon).not.toBeNull();
    expect(['Hot', 'NewHot']).toContain(firstIcon.getAttribute('title'));
    expect(strip.querySelector('.pack-preview .picker-sk')).not.toBeNull();
    Object.defineProperty(strip, 'scrollWidth', { value: 1000, configurable: true });
    Object.defineProperty(strip, 'clientWidth', { value: 200, configurable: true });
    strip.scrollLeft = 0;
    strip.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 100, button: 0 } as any));
    window.dispatchEvent(new MouseEvent('pointermove', { clientX: 60 } as any));
    expect(strip.scrollLeft).toBe(40);
    window.dispatchEvent(new MouseEvent('pointerup', {} as any));
    expect(strip.classList.contains('dragging')).toBe(false);
    const vlBefore = c.querySelector('.emoji-vl');
    (strip.querySelector('.pack-icon') as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(c.querySelector('.emoji-vl')).toBe(vlBefore);
    (strip.querySelector('.pack-icon') as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 60));
    expect(c.querySelector('.emoji-vl')).not.toBe(vlBefore);
    document.body.removeChild(c);
  });

  test('pack error does not cache empty grid and recovers on retry', async () => {
    const store = require('../dist/components/picker-store.js') as any;
    let packCalls = 0;
    window.addEventListener('tg-fetch-sticker-pack', (e: Event) => {
      const d = (e as CustomEvent).detail || {};
      if (String(d.setId) !== '97') return;
      packCalls++;
      if (packCalls === 1) {
        window.dispatchEvent(new CustomEvent('tg-sticker-pack-ready', { detail: { setId: '97', error: 'OFFLINE' } }));
        return;
      }
      window.dispatchEvent(new CustomEvent('tg-sticker-pack-ready', {
        detail: {
          setId: '97', title: 'Flaky', offset: 0, total: 2,
          documents: [{ id: '971', mime_type: 'image/webp' }, { id: '972', mime_type: 'image/webp' }],
          packs: [], hasMore: false,
        },
      }));
    });
    store.ensureStickerPack('97', '98');
    await new Promise((r) => setTimeout(r, 200));
    expect((store.getStickerPack('97')?.documents || []).length).toBe(0);
    expect(store.getStickerPack('97')?.hasMore).toBe(true);
    await new Promise((r) => setTimeout(r, 1800));
    expect((store.getStickerPack('97')?.documents || []).length).toBe(2);
    expect(packCalls).toBe(2);
  });

  test('settings view lists installed and catalog sets and dispatches uninstall', async () => {
    respondStickers();
    window.addEventListener('tg-fetch-featured-sticker-sets', () => {
      window.dispatchEvent(new CustomEvent('tg-featured-sticker-sets-ready', { detail: { sets: [{ _: 'stickerSetCovered', set: { id: '2', access_hash: '22', title: 'Dogs', short_name: 'dogs', count: 1 }, cover: { id: '201', mime_type: 'image/webp' } }], unread: ['2', '3'] } }));
    }, { once: true });
    window.dispatchEvent(new CustomEvent('tg-featured-sticker-sets-ready', { detail: { sets: [{ _: 'stickerSetCovered', set: { id: '2', access_hash: '22', title: 'Dogs', short_name: 'dogs', count: 1 }, cover: { id: '201', mime_type: 'image/webp' } }], unread: ['2', '3'] } }));
    const uninstalled: any[] = [];
    const onUninstall = (e: Event) => {
      uninstalled.push((e as CustomEvent).detail);
      window.dispatchEvent(new CustomEvent('tg-sticker-set-changed', { detail: { ok: true, action: 'uninstall', id: (e as CustomEvent).detail.id, emoji: false } }));
    };
    window.addEventListener('tg-sticker-set-uninstall', onUninstall);
    try {
      const c = mountPicker();
      await new Promise((r) => setTimeout(r, 80));
      (c.querySelector('.pack-gear') as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 150));
      const view = c.querySelector('.settings-view');
      expect(view).not.toBeNull();
      expect(view!.textContent).toContain('Installed');
      expect(view!.textContent).toContain('Cats');
      expect(view!.querySelectorAll('.seg-btn').length).toBe(2);
      expect(view!.querySelector('.settings-tabs')?.getAttribute('role')).toBe('tablist');
      expect(Array.from(view!.querySelectorAll('.settings-tabs .seg-btn')).map((el) => el.getAttribute('role'))).toEqual(['tab', 'tab']);
      expect(view!.querySelector('.settings-head svg')?.getAttribute('viewBox')).toBe('0 0 24 24');
      expect(view!.querySelector('.settings-search svg')?.getAttribute('viewBox')).toBe('0 0 24 24');
      expect(view!.querySelector('.set-preview')).not.toBeNull();
      expect(view!.querySelectorAll('.settings-subtab').length).toBe(2);
      expect(Array.from(view!.querySelectorAll('.settings-subtab')).map((el) => el.getAttribute('role'))).toEqual(['tab', 'tab']);
      const remove = view!.querySelector('.set-action.remove') as HTMLElement;
      remove.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 80));
      expect(uninstalled[0].id).toBe('1');
      expect(c.querySelector('.settings-toast')).not.toBeNull();
      expect(view!.querySelector('.settings-toast')!.textContent).toContain('Set removed');
      expect(view!.textContent).not.toContain('Cats');
      expect(view!.querySelector('.settings-list .set-action.remove')).toBeNull();
      (view!.querySelector('[data-listtab="popular"]') as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 80));
      expect(view!.textContent).toContain('Dogs');
      expect(view!.querySelector('.set-action.add')).not.toBeNull();
      expect(view!.textContent).not.toContain('Loading...');
      document.body.removeChild(c);
    } finally {
      window.removeEventListener('tg-sticker-set-uninstall', onUninstall);
    }
  });

  test('settings add moves catalog set into installed list', async () => {
    respondStickers();
    window.dispatchEvent(new CustomEvent('tg-featured-sticker-sets-ready', { detail: { sets: [{ _: 'stickerSetCovered', set: { id: '2', access_hash: '22', title: 'Dogs', short_name: 'dogs', count: 1 }, cover: { id: '201', mime_type: 'image/webp' } }], unread: ['2', '3'] } }));
    const installed: any[] = [];
    const onInstall = (e: Event) => {
      installed.push((e as CustomEvent).detail);
      window.dispatchEvent(new CustomEvent('tg-sticker-set-changed', { detail: { ok: true, action: 'install', id: (e as CustomEvent).detail.id, emoji: false } }));
    };
    window.addEventListener('tg-sticker-set-install', onInstall);
    try {
      const c = mountPicker();
      await new Promise((r) => setTimeout(r, 80));
      (c.querySelector('.pack-gear') as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 150));
      const view = c.querySelector('.settings-view') as HTMLElement;
      expect(view).not.toBeNull();
      window.dispatchEvent(new CustomEvent('tg-featured-sticker-sets-ready', { detail: { sets: [{ _: 'stickerSetCovered', set: { id: '2', access_hash: '22', title: 'Dogs', short_name: 'dogs', count: 1 }, cover: { id: '201', mime_type: 'image/webp' } }], unread: ['2', '3'] } }));
      await new Promise((r) => setTimeout(r, 60));
      (view.querySelector('[data-listtab="popular"]') as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 60));
      expect(view.textContent).toContain('Dogs');
      const addBtn = view.querySelector('.set-action.add') as HTMLElement;
      expect(addBtn).not.toBeNull();
      addBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 100));
      expect(installed[0].id).toBe('2');
      expect(view.querySelector('.set-action.added')).not.toBeNull();
      (view.querySelector('[data-listtab="mine"]') as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 60));
      expect(view.querySelector('.set-action.remove')).not.toBeNull();
      expect(view.textContent).toContain('Dogs');
      document.body.removeChild(c);
    } finally {
      window.removeEventListener('tg-sticker-set-install', onInstall);
    }
  });
});
