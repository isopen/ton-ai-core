/**
 * @jest-environment jsdom
 */
import { render } from '@ton-ai/atom';
import { setScope } from '@ton-ai/gram-debug';
import { EmojiPicker, EmojiDocCell } from '../dist/components/emoji-picker.js';

const DATA_IMG = 'data:image/svg+xml;utf8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%2F%3E';
const wait = (ms = 80) => new Promise((r) => setTimeout(r, ms));

function h(type: any, props: Record<string, any> = {}, ...children: any[]): any {
  return { type, props: { ...props }, children: children.flat(), key: (props as any)?.key ?? null };
}

function mount(node: () => any): HTMLElement {
  const container = document.createElement('div');
  document.body.appendChild(container);
  render(node as any, container);
  return container;
}

function openTab(c: HTMLElement, id: string): void {
  (c.querySelector('.ptab[data-tab="' + id + '"]') as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true }));
}

function dots(root: Element): HTMLElement[] {
  return Array.from(root.querySelectorAll('.tgui-media-source-badge--dot')) as HTMLElement[];
}

const onStickerSets = () => window.dispatchEvent(new CustomEvent('tg-sticker-sets-ready', {
  detail: { sets: [{ id: '1', access_hash: '11', title: 'Pack', short_name: 'pack', count: 2 }], recent: [] },
}));
const onFeaturedStickers = () => window.dispatchEvent(new CustomEvent('tg-featured-sticker-sets-ready', {
  detail: { sets: [{ _: 'stickerSetCovered', set: { id: '2', access_hash: '22', title: 'Hot', short_name: 'hot', count: 1 }, cover: { id: '121', mime_type: 'image/webp' } }], unread: [] },
}));
const onPack = (e: Event) => {
  const detail = (e as CustomEvent).detail || {};
  const id = String(detail.setId);
  const docs = id === '2'
    ? [{ id: '121', mime_type: 'image/webp' }]
    : [{ id: '101', mime_type: 'image/webp' }, { id: '102', mime_type: 'image/webp' }];
  window.dispatchEvent(new CustomEvent('tg-sticker-pack-ready', {
    detail: { setId: id, title: id === '2' ? 'Hot' : 'Pack', offset: 0, total: docs.length, documents: docs, packs: [], hasMore: false },
  }));
};
const onGifs = () => window.dispatchEvent(new CustomEvent('tg-saved-gifs-ready', {
  detail: { documents: [{ id: '201', mime_type: 'image/gif' }, { id: '202', mime_type: 'video/mp4' }] },
}));

describe('picker media source indicators', () => {
  const savedIO = (globalThis as any).IntersectionObserver;

  beforeAll(() => {
    setScope('gram-ui:media-source-badge', { enabled: true });
    window.addEventListener('tg-fetch-sticker-sets', onStickerSets);
    window.addEventListener('tg-fetch-featured-sticker-sets', onFeaturedStickers);
    window.addEventListener('tg-fetch-sticker-pack', onPack);
    window.addEventListener('tg-fetch-saved-gifs', onGifs);
  });

  afterAll(() => {
    window.removeEventListener('tg-fetch-sticker-sets', onStickerSets);
    window.removeEventListener('tg-fetch-featured-sticker-sets', onFeaturedStickers);
    window.removeEventListener('tg-fetch-sticker-pack', onPack);
    window.removeEventListener('tg-fetch-saved-gifs', onGifs);
  });

  beforeEach(() => {
    delete (globalThis as any).IntersectionObserver;
    document.body.innerHTML = '';
  });

  afterEach(() => {
    if (savedIO !== undefined) (globalThis as any).IntersectionObserver = savedIO;
    else delete (globalThis as any).IntersectionObserver;
    document.body.innerHTML = '';
  });

  test('sticker and pack preview cells paint memory, server and cdn sources', async () => {
    const c = mount(() => h(EmojiPicker as any, {
      documentUrls: { 'sticker-101': DATA_IMG, 'sticker-102': DATA_IMG, 'sticker-121': DATA_IMG },
      documentSources: { 'sticker-101': 'memory', 'sticker-102': 'home-server', 'sticker-121': 'cdn-server' },
      onClose: () => {},
    }));
    await wait(120);
    openTab(c, 'stickers');
    await wait(260);
    const gridDots = dots(c.querySelector('.sticker-vl') as HTMLElement);
    expect(gridDots.length).toBeGreaterThanOrEqual(2);
    const bySource = Object.fromEntries(gridDots.map((d) => [d.getAttribute('data-source'), d]));
    expect(bySource['memory'].className).toContain('tgui-media-source-badge--db');
    expect(bySource['memory'].getAttribute('title')).toBe('in-memory · image/webp · loaded');
    expect(bySource['home-server'].className).toContain('tgui-media-source-badge--srv');
    expect(bySource['home-server'].getAttribute('title')).toContain('webp');
    const previewDots = dots(c.querySelector('.pack-strip') as HTMLElement);
    const cdnPreview = previewDots.find((d) => d.getAttribute('data-source') === 'cdn-server');
    expect(cdnPreview).toBeTruthy();
    expect(cdnPreview!.className).toContain('tgui-media-source-badge--srv');
    expect(cdnPreview!.getAttribute('title')).toContain('image/webp');
  }, 30000);

  test('gif cells paint source dots', async () => {
    const c = mount(() => h(EmojiPicker as any, {
      documentUrls: { 'gif-201': DATA_IMG, 'gif-202': '/media/stream/gif-202' },
      documentSources: { 'gif-201': 'persisted', 'gif-202': 'cdn-server' },
      onClose: () => {},
    }));
    await wait(100);
    openTab(c, 'gif');
    await wait(220);
    const gifDots = dots(c.querySelector('.gif-vl') as HTMLElement);
    expect(gifDots).toHaveLength(2);
    const bySource = Object.fromEntries(gifDots.map((d) => [d.getAttribute('data-source'), d]));
    expect(bySource['stream'].className).toContain('tgui-media-source-badge--stream');
    expect(bySource['stream'].getAttribute('title')).toBe('stream · video/mp4 · loaded');
    expect(bySource['persisted'].className).toContain('tgui-media-source-badge--db');
    expect(bySource['persisted'].getAttribute('title')).toContain('image/gif');
  }, 30000);

  test('emoji doc cells paint db and server sources', async () => {
    const c = mount(() => h('div', {},
      h(EmojiDocCell as any, {
        docId: '301', glyph: 'X', documentUrls: { 'emojipack-301': DATA_IMG },
        documentSources: { 'emojipack-301': 'persisted' }, onPick: () => {},
      }),
      h(EmojiDocCell as any, {
        docId: '302', glyph: 'Y', documentUrls: { 'emojipack-302': '/media/stream/emoji-302' },
        documentSources: { 'emojipack-302': 'cdn-server' }, onPick: () => {},
      }),
      h(EmojiDocCell as any, {
        docId: '303', glyph: 'Z', documentUrls: { 'emojipack-303': DATA_IMG },
        documentSources: { 'emojipack-303': 'cdn-server' }, onPick: () => {},
      }),
    ));
    await wait(80);
    const cellDots = dots(c);
    expect(cellDots).toHaveLength(3);
    expect(cellDots.map((d) => d.getAttribute('data-source')).sort()).toEqual(['cdn-server', 'persisted', 'stream']);
    expect(cellDots.find((d) => d.getAttribute('data-source') === 'stream')!.className).toContain('tgui-media-source-badge--stream');
    expect(cellDots.find((d) => d.getAttribute('data-source') === 'persisted')!.getAttribute('title')).toBe('gram-db · svg · loaded');
  }, 30000);
});
