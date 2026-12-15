/**
 * @jest-environment jsdom
 */
import { render } from '@ton-ai/atom';
import { EmojiPicker, EmojiDocCell } from '../dist/components/emoji-picker.js';

jest.mock('../dist/components/animated-sticker.js', () => {
  const actual = jest.requireActual('../dist/components/animated-sticker.js') as any;
  const runtime = require('@ton-ai/atom/jsx-runtime') as any;
  return {
    ...actual,
    AnimatedSticker: (props: any) => runtime.h('canvas', { class: 'tgui-animated-sticker mock-ani', style: `width:${props.size}px;height:${props.size}px` }),
  };
});

jest.mock('../dist/components/static-emoji.js', () => ({
  STATIC_SKIN_TONE_BASES: [],
  getSupportedStaticCategories: () => [
    { id: 'smileys', icon: '😀', titleKey: 'pickerCatSmileysPeople', emojis: [['😀', 'grinning face'], ['😁', 'beaming face']] },
    { id: 'animals', icon: '🐱', titleKey: 'pickerCatAnimalsNature', emojis: [['🐱', 'cat'], ['🐶', 'dog']] },
    { id: 'food', icon: '🍔', titleKey: 'pickerCatFoodDrink', emojis: [['🍔', 'burger'], ['🍕', 'pizza']] },
    { id: 'travel', icon: '✈️', titleKey: 'pickerCatTravelPlaces', emojis: [['✈️', 'plane'], ['🚗', 'car']] },
  ],
}));

const wait = (ms = 40) => new Promise((r) => setTimeout(r, ms));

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

function openTab(c: HTMLElement, id: string): void {
  (c.querySelector('.ptab[data-tab="' + id + '"]') as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true }));
}

async function scrollVl(c: HTMLElement, className: string, top: number): Promise<void> {
  const el = c.querySelector('.' + className) as HTMLElement | null;
  if (!el) return;
  el.scrollTop = top;
  el.dispatchEvent(new Event('scroll'));
  await wait(25);
}

async function scrollVlUntil(c: HTMLElement, className: string, find: () => boolean): Promise<boolean> {
  for (let pos = 0; pos <= 120000; pos += 1000) {
    await scrollVl(c, className, pos);
    if (find()) return true;
  }
  return find();
}

const DATA_IMG = 'data:image/svg+xml;utf8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%2F%3E';

const installs: any[] = [];
const docRequests: string[] = [];
const packFetches: string[] = [];
const cancelRequests: string[] = [];

const onSets = () => window.dispatchEvent(new CustomEvent('tg-sticker-sets-ready', {
  detail: { sets: [{ id: '1', access_hash: '11', title: 'Cats', short_name: 'cats', count: 2 }], recent: [] },
}));
const onFeaturedStickers = () => window.dispatchEvent(new CustomEvent('tg-featured-sticker-sets-ready', {
  detail: {
    sets: [
      { _: 'stickerSetCovered', set: { id: '10', access_hash: '1010', title: 'Popular Pack', short_name: 'pop', count: 2 }, cover: { id: '1001', mime_type: 'image/webp' } },
      { _: 'stickerSetCovered', set: { id: '11', access_hash: '1111', title: 'Other Pack', short_name: 'other', count: 2 }, cover: { id: '1101', mime_type: 'image/webp' } },
    ],
    unread: [],
  },
}));
const onEmojiSets = () => window.dispatchEvent(new CustomEvent('tg-emoji-sets-ready', {
  detail: { sets: [{ id: '21', access_hash: '21', title: 'Mine', short_name: 'mine', count: 2 }] },
}));
const onFeaturedEmoji = () => window.dispatchEvent(new CustomEvent('tg-featured-emoji-sets-ready', {
  detail: {
    sets: Array.from({ length: 8 }, (_, i) => ({
      _: 'stickerSetCovered',
      set: { id: String(30 + i), access_hash: String(300 + i), title: 'Hot Pack ' + i, short_name: 'hp' + i, count: 2 },
      cover: { id: String(3000 + i), mime_type: 'image/webp' },
    })),
    unread: [],
  },
}));
const onPack = (e: Event) => {
  const d = (e as CustomEvent).detail || {};
  const id = String(d.setId);
  packFetches.push(id);
  const num = Number(id);
  const sticker = num === 1 || num === 10 || num === 11;
  const emoji = num === 21 || (num >= 30 && num <= 37);
  if (!sticker && !emoji) return;
  const title = num === 1 ? 'Cats' : num === 10 ? 'Popular Pack' : num === 11 ? 'Other Pack' : num === 21 ? 'Mine' : 'Hot Pack ' + (num - 30);
  const docs = [1, 2].map((k) => ({
    id: String(num * 100 + k),
    mime_type: 'image/webp',
    attributes: [{ _: 'documentAttributeCustomEmoji', alt: '😀' }, { _: 'documentAttributeSticker', alt: '😀' }],
  }));
  window.dispatchEvent(new CustomEvent('tg-sticker-pack-ready', {
    detail: {
      setId: id, title, offset: 0, total: 2, documents: docs,
      packs: emoji ? [{ emoticon: '😀', documents: docs.map((x) => x.id) }] : [],
      hasMore: false,
    },
  }));
};
const onInstall = (e: Event) => { installs.push((e as CustomEvent).detail); };
const onDocRequest = (e: Event) => { docRequests.push(String((e as CustomEvent).detail?.messageId ?? '')); };
const onCancelRequest = (e: Event) => { cancelRequests.push(String((e as CustomEvent).detail?.messageId ?? '')); };

describe('picker popular feeds and scroll loading', () => {
  const savedIO = (globalThis as any).IntersectionObserver;

  beforeAll(() => {
    window.addEventListener('tg-fetch-sticker-sets', onSets);
    window.addEventListener('tg-fetch-featured-sticker-sets', onFeaturedStickers);
    window.addEventListener('tg-fetch-emoji-sets', onEmojiSets);
    window.addEventListener('tg-fetch-featured-emoji-sets', onFeaturedEmoji);
    window.addEventListener('tg-fetch-sticker-pack', onPack);
    window.addEventListener('tg-sticker-set-install', onInstall);
    window.addEventListener('tg-download-document', onDocRequest);
    window.addEventListener('tg-cancel-document-download', onCancelRequest);
  });

  afterAll(() => {
    window.removeEventListener('tg-fetch-sticker-sets', onSets);
    window.removeEventListener('tg-fetch-featured-sticker-sets', onFeaturedStickers);
    window.removeEventListener('tg-fetch-emoji-sets', onEmojiSets);
    window.removeEventListener('tg-fetch-featured-emoji-sets', onFeaturedEmoji);
    window.removeEventListener('tg-fetch-sticker-pack', onPack);
    window.removeEventListener('tg-sticker-set-install', onInstall);
    window.removeEventListener('tg-download-document', onDocRequest);
    window.removeEventListener('tg-cancel-document-download', onCancelRequest);
  });

  beforeEach(() => {
    delete (globalThis as any).IntersectionObserver;
    document.body.innerHTML = '';
    installs.length = 0;
    docRequests.length = 0;
    cancelRequests.length = 0;
    packFetches.length = 0;
  });

  afterEach(() => {
    if (savedIO !== undefined) (globalThis as any).IntersectionObserver = savedIO;
    else delete (globalThis as any).IntersectionObserver;
    document.body.innerHTML = '';
  });

  test('emoji feed loads featured pack previews while scrolling without clicking', async () => {
    const c = mountPicker();
    await wait(120);
    const panel = c.querySelector('.panel[data-panel="emoji"]') as HTMLElement;
    expect(panel).not.toBeNull();
    const scrolled = await scrollVlUntil(c, 'emoji-vl', () => c.textContent!.includes('Hot Pack 7'));
    expect(scrolled).toBe(true);
    await wait(120);
    expect(panel.textContent).toContain('Popular');
    expect(packFetches).toEqual(expect.arrayContaining(['30', '37']));
    expect(docRequests.some((k) => k.startsWith('emojipack-'))).toBe(true);
    const cell = c.querySelector('.emoji-grid .emoji-doc') as HTMLElement | null;
    expect(cell).not.toBeNull();
    expect(cell!.querySelector('.picker-sk')).not.toBeNull();
    const firstKey = docRequests.find((k) => k.startsWith('emojipack-'))!;
    const docId = firstKey.slice('emojipack-'.length);
    window.dispatchEvent(new CustomEvent('tg-emoji-url', { detail: { docId, url: DATA_IMG, kind: 'img' } }));
    await wait(80);
    const imgs = Array.from(c.querySelectorAll('.emoji-grid .emoji-doc img')) as HTMLImageElement[];
    expect(imgs.some((img) => img.src === DATA_IMG)).toBe(true);
  }, 30000);

  test('sticker feed includes popular packs and footer previews jump instead of installing', async () => {
    const c = mountPicker();
    await wait(80);
    openTab(c, 'stickers');
    await wait(180);
    const panel = c.querySelector('.panel[data-panel="stickers"]') as HTMLElement;
    expect(panel).not.toBeNull();
    const reached = await scrollVlUntil(c, 'sticker-vl', () => panel.textContent!.includes('Popular Pack'));
    expect(reached).toBe(true);
    expect(panel.textContent).toContain('Popular');
    expect(panel.textContent).toContain('Cats');
    const icon = c.querySelector('.pack-strip .pack-icon[title="Popular Pack"]') as HTMLElement | null;
    expect(icon).not.toBeNull();
    const before = c.querySelector('.sticker-vl');
    icon!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await wait(160);
    expect(installs.length).toBe(0);
    expect(c.querySelector('.sticker-vl')).not.toBe(before);
    expect(c.querySelector('.sticker-vl [data-vl-key="fpack-10"]')).not.toBeNull();
    expect(icon!.classList.contains('active')).toBe(true);
    const rect = (x: number, y: number, w: number, h: number) => ({
      left: x, top: y, right: x + w, bottom: y + h, width: w, height: h, x, y, toJSON: () => ({}),
    } as DOMRect);
    const strip = c.querySelector('.pack-strip') as HTMLElement;
    const orig = HTMLElement.prototype.getBoundingClientRect;
    const spy = jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.classList?.contains('pack-strip')) return rect(0, 0, 100, 40);
      if (this.parentElement?.classList?.contains('pack-strip')) {
        const idx = Array.from(this.parentElement.children).indexOf(this);
        return rect(idx * 38 - strip.scrollLeft, 0, 38, 38);
      }
      return orig.call(this);
    });
    try {
      Object.defineProperty(strip, 'scrollWidth', { value: 900, configurable: true });
      Object.defineProperty(strip, 'clientWidth', { value: 100, configurable: true });
      const vlBeforeScroll = c.querySelector('.sticker-vl');
      strip.dispatchEvent(new WheelEvent('wheel', { deltaY: 50, bubbles: true, cancelable: true }));
      await wait(120);
      const active = c.querySelector('.pack-strip .pack-icon.active') as HTMLElement | null;
      expect(active?.getAttribute('title')).toBe('Other Pack');
      expect(c.querySelector('.sticker-vl')).not.toBe(vlBeforeScroll);
    } finally {
      spy.mockRestore();
    }
  }, 30000);


  test('emoji doc cells request on visibility and cancel when scrolled out', async () => {
    const observers: Array<{ cb: (entries: any[]) => void; targets: Element[] }> = [];
    (globalThis as any).IntersectionObserver = class {
      cb: (entries: any[]) => void;
      targets: Element[] = [];
      constructor(cb: (entries: any[]) => void) { this.cb = cb; observers.push(this); }
      observe(el: Element) { this.targets.push(el); }
      unobserve(el: Element) { this.targets = this.targets.filter((t) => t !== el); }
      disconnect() { this.targets = []; }
    };
    const fire = (isIntersecting: boolean) => {
      for (const o of observers) {
        if (o.targets.length === 0) continue;
        o.cb(o.targets.map((t) => ({ isIntersecting, target: t })));
      }
    };
    const container = document.createElement('div');
    document.body.appendChild(container);
    const Probe: any = () => {
      const h = (require('@ton-ai/atom/jsx-runtime') as any).h;
      return h(EmojiDocCell as any, {
        docId: '555', glyph: '😀',
        doc: { id: '555', mime_type: 'image/webp' },
        documentUrls: {}, onPick: () => {},
      });
    };
    render(Probe, container);
    await wait(40);
    expect(docRequests).not.toContain('emojipack-555');
    fire(true);
    await wait(40);
    expect(docRequests).toContain('emojipack-555');
    expect(container.querySelector('.emoji-doc .picker-sk')).not.toBeNull();
    fire(false);
    await wait(40);
    expect(cancelRequests).toContain('emojipack-555');
    fire(true);
    await wait(40);
    expect(docRequests.filter((k) => k === 'emojipack-555').length).toBeGreaterThanOrEqual(2);
    window.dispatchEvent(new CustomEvent('tg-emoji-url', { detail: { docId: '555', url: DATA_IMG, kind: 'img' } }));
    await wait(60);
    expect(container.querySelector('.emoji-doc img')).not.toBeNull();
    expect(container.querySelector('.emoji-doc .picker-sk')).toBeNull();
  }, 30000);


  test('clicking a category preview keeps that category active and strip scrolling drives the main list', async () => {
    const c = mountPicker();
    await wait(120);
    const catBtn = (key: string) => c.querySelector('.cat-row .cat-btn[data-cat-key="' + key + '"]') as HTMLElement | null;
    const activeKey = () => (c.querySelector('.cat-row .cat-btn.active') as HTMLElement | null)?.getAttribute('data-cat-key') || '';
    catBtn('sec-food')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await wait(80);
    expect(activeKey()).toBe('sec-food');
    expect(activeKey()).not.toBe('sec-animals');
    const rect = (x: number, y: number, w: number, h: number) => ({
      left: x, top: y, right: x + w, bottom: y + h, width: w, height: h, x, y, toJSON: () => ({}),
    } as DOMRect);
    const strip = c.querySelector('.cat-row') as HTMLElement;
    const orig = HTMLElement.prototype.getBoundingClientRect;
    const spy = jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.classList?.contains('cat-row')) return rect(0, 0, 140, 40);
      if (this.parentElement?.classList?.contains('cat-row')) {
        const idx = Array.from(this.parentElement.children).indexOf(this);
        return rect(4 + idx * 36 - strip.scrollLeft, 0, 34, 34);
      }
      return orig.call(this);
    });
    try {
      Object.defineProperty(strip, 'scrollWidth', { value: 900, configurable: true });
      Object.defineProperty(strip, 'clientWidth', { value: 140, configurable: true });
      const vlBefore = c.querySelector('.emoji-vl');
      strip.dispatchEvent(new WheelEvent('wheel', { deltaY: 59, bubbles: true, cancelable: true }));
      await wait(60);
      expect(activeKey()).toBe('sec-travel');
      expect(c.querySelector('.emoji-vl')).not.toBe(vlBefore);
    } finally {
      spy.mockRestore();
    }
  }, 30000);

  test('gif tab renders every saved gif beyond the first page', async () => {
    const c = mountPicker();
    await wait(80);
    openTab(c, 'gif');
    await wait(80);
    const docs = Array.from({ length: 30 }, (_, i) => ({
      id: String(9100 + i),
      mime_type: 'video/mp4',
      attributes: [{ _: 'documentAttributeVideo', w: 200, h: 120 }],
    }));
    window.dispatchEvent(new CustomEvent('tg-saved-gifs-ready', { detail: { documents: docs } }));
    await wait(140);
    const cells = Array.from(c.querySelectorAll('.gif-grid .gif')) as HTMLElement[];
    expect(cells.length).toBe(30);
    expect(cells[29].getAttribute('aria-label')).toBe('GIF');
  }, 30000);

  test('picker media keeps displayed blob urls retained while mounted', async () => {
    const saved = (globalThis as any).IntersectionObserver;
    (globalThis as any).IntersectionObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
    const retained: string[] = [];
    const onRetain = (e: Event) => retained.push(String((e as CustomEvent).detail?.url || ''));
    window.addEventListener('tg-retain-blob-url', onRetain);
    try {
      const container = document.createElement('div');
      document.body.appendChild(container);
      const Probe: any = () => {
        const h = (require('@ton-ai/atom/jsx-runtime') as any).h;
        return h(EmojiDocCell as any, {
          docId: '556', glyph: '😀',
          doc: { id: '556', mime_type: 'image/webp' },
          documentUrls: { 'emojipack-556': 'blob:retain-556' },
          onPick: () => {},
        });
      };
      render(Probe, container);
      await wait(60);
      expect(retained).toContain('blob:retain-556');
    } finally {
      window.removeEventListener('tg-retain-blob-url', onRetain);
      if (saved !== undefined) (globalThis as any).IntersectionObserver = saved;
      else delete (globalThis as any).IntersectionObserver;
    }
  }, 30000);

  test('loaded emoji and sticker media render even before visibility callback fires', async () => {
    const saved = (globalThis as any).IntersectionObserver;
    (globalThis as any).IntersectionObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
    try {
      const container = document.createElement('div');
      document.body.appendChild(container);
      const Probe: any = () => {
        const h = (require('@ton-ai/atom/jsx-runtime') as any).h;
        return h(EmojiDocCell as any, {
          docId: '555', glyph: '😀',
          doc: { id: '555', mime_type: 'image/webp' },
          documentUrls: { 'emojipack-555': DATA_IMG },
          onPick: () => {},
        });
      };
      render(Probe, container);
      await wait(60);
      expect(container.querySelector('.emoji-doc img')).not.toBeNull();
      document.body.removeChild(container);
      const c = mountPicker({ documentUrls: { 'sticker-101': DATA_IMG } });
      await wait(100);
      openTab(c, 'stickers');
      await wait(220);
      const img = c.querySelector('.sticker-grid .sticker img') as HTMLImageElement | null;
      expect(img).not.toBeNull();
      expect(img!.src).toBe(DATA_IMG);
    } finally {
      if (saved !== undefined) (globalThis as any).IntersectionObserver = saved;
      else delete (globalThis as any).IntersectionObserver;
    }
  }, 30000);

});
