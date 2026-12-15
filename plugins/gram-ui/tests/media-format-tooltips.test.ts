/**
 * @jest-environment jsdom
 */
import { TextDecoder, TextEncoder } from 'node:util';
import { render } from '@ton-ai/atom';
import { setScope } from '@ton-ai/gram-debug';
import { MessageItem } from '../dist/components/chat-area.js';
import { MediaCollage } from '../dist/components/media-collage.js';
import { EmojiCanvas } from '../dist/components/emoji-canvas.js';
import { AnimatedEmoji } from '../dist/components/emoji-text.js';
import { EmojiDocCell } from '../dist/components/emoji-picker.js';
import { formatFromMime, resolveEmojiFormat } from '../dist/components/emoji-source.js';

(globalThis as any).TextDecoder = TextDecoder;
(globalThis as any).TextEncoder = TextEncoder;
(globalThis as any).IntersectionObserver = class { observe() { } unobserve() { } disconnect() { } };
(globalThis as any).requestAnimationFrame = (cb: any) => setTimeout(() => cb(0), 0);

function h(type: any, props: Record<string, any> = {}, ...children: any[]): any {
  return { type, props: { ...props }, children: children.flat(), key: (props as any)?.key ?? null };
}

function mount(node: () => any): HTMLElement {
  const container = document.createElement('div');
  document.body.appendChild(container);
  render(() => node(), container);
  return container;
}

const wait = (ms = 80) => new Promise((r) => setTimeout(r, ms));

describe('media format tooltips on dots and badges', () => {
  beforeAll(() => setScope('gram-ui:media-source-badge', { enabled: true }));
  afterEach(() => { document.body.innerHTML = ''; });

  test('photo bubble badge includes image format and dimensions', async () => {
    const m = {
      id: 910, date: 1700000000, out: false, sender: 'U', message: '',
      media: {
        _: 'messageMediaPhoto',
        photo: { id: 'p910', sizes: [{ _: 'photoSize', type: 'x', w: 800, h: 600, url: 'blob:photo910', size: 4096 }] },
      },
    };
    const c = mount(() => h(MessageItem as any, {
      m, sameSenderPrev: false, sameSenderNext: false, isGroup: false,
      photoSource: 'memory', emojiUrls: {}, documentSources: {},
    }));
    await wait(40);
    const badge = c.querySelector('.MessageBubble_photo .tgui-media-source-badge') as HTMLElement | null;
    expect(badge).not.toBeNull();
    expect(badge!.getAttribute('title')).toContain('image/jpeg');
    expect(badge!.getAttribute('title')).toContain('800×600');
    expect(badge!.getAttribute('title')).toContain('loaded');
  });

  test('album photo cell badge includes image format', async () => {
    const m = {
      id: 911, date: 1700000000, out: false, sender: 'U', message: '',
      media: {
        _: 'messageMediaPhoto',
        photo: { id: 'p911', sizes: [{ _: 'photoSize', type: 'x', w: 640, h: 480, url: 'blob:photo911', size: 2048 }] },
      },
    };
    const item = {
      m, image: { id: 'p911', width: 640, height: 480, original: { url: 'blob:photo911', width: 640, height: 480 }, maxSizeDownloaded: true },
      cacheSource: 'memory',
      sourceUrl: 'blob:photo911',
    };
    const c = mount(() => h(MediaCollage as any, {
      items: [item], timeStr: '12:00', status: 'sent', caption: '', captionDocumentUrls: {}, captionDocumentSources: {},
    }));
    await wait(40);
    const badge = c.querySelector('.MediaCollage__src') as HTMLElement | null;
    expect(badge).not.toBeNull();
    expect(badge!.getAttribute('title')).toContain('image/jpeg');
    expect(badge!.getAttribute('title')).toContain('640×480');
  });

  test('a sticker without mime metadata still names its image format', async () => {
    const m = {
      id: 912, date: 1700000000, out: false, sender: 'U', message: '',
      media: {
        _: 'messageMediaDocument',
        document: { _: 'document', id: 'stk912', size: 100, attributes: [{ _: 'documentAttributeSticker', alt: 'X' }] },
      },
    };
    const c = mount(() => h(MessageItem as any, {
      m, sameSenderPrev: false, sameSenderNext: false, isGroup: false,
      documentUrl: 'blob:sticker912', documentSource: 'home-server', emojiUrls: {}, documentSources: {},
    }));
    await wait(40);
    const dot = c.querySelector('.tgui-sticker-preview .tgui-media-source-badge--dot') as HTMLElement | null;
    expect(dot).not.toBeNull();
    expect(dot!.getAttribute('title')).toContain('image/webp');
    expect(dot!.getAttribute('title')).toContain('loaded');
  });

  test('custom emoji from url event shows its mime format on the dot', async () => {
    window.dispatchEvent(new CustomEvent('tg-emoji-url', {
      detail: { docId: '801', url: 'blob:emoji801', kind: 'img', mime: 'image/webp' },
    }));
    const c = mount(() => h(EmojiCanvas as any, {
      segments: [{ type: 'emoji', docId: '801', value: 'X', custom: true }],
      documentUrls: { 'emojipack-801': 'blob:emoji801' },
      documentSources: { 'emojipack-801': 'memory' },
    }));
    await wait();
    const dot = c.querySelector('.tgui-emoji-slot .tgui-media-source-badge--dot') as HTMLElement | null;
    expect(dot).not.toBeNull();
    expect(dot!.getAttribute('title')).toContain('image/webp');
    expect(dot!.getAttribute('title')).toContain('loaded');
  });

  test('inline animated emoji uses the learned format for its tooltip', async () => {
    window.dispatchEvent(new CustomEvent('tg-emoji-url', {
      detail: { docId: '802', url: 'blob:emoji802', kind: 'video', mime: 'video/webm' },
    }));
    const c = mount(() => h(AnimatedEmoji as any, {
      docId: '802', url: 'blob:emoji802', alt: 'X', size: 20,
      documentSources: { '802': 'persisted' },
    }));
    await wait();
    const dot = c.querySelector('.tgui-media-source-badge--dot') as HTMLElement | null;
    expect(dot).not.toBeNull();
    expect(dot!.getAttribute('title')).toContain('video/webm');
  });

  test('picker emoji cell without a doc object still resolves mime from events', async () => {
    window.dispatchEvent(new CustomEvent('tg-emoji-url', {
      detail: { docId: '803', url: 'blob:emoji803', kind: 'img', mime: 'image/webp' },
    }));
    const c = mount(() => h(EmojiDocCell as any, {
      docId: '803', glyph: 'X',
      documentUrls: { 'emojipack-803': 'blob:emoji803' },
      documentSources: { 'emojipack-803': 'persisted' },
      onPick: () => { },
    }));
    await wait();
    const dot = c.querySelector('.emoji-doc .tgui-media-source-badge--dot') as HTMLElement | null;
    expect(dot).not.toBeNull();
    expect(dot!.getAttribute('title')).toContain('image/webp');
  });

  test('format helpers tolerate mime parameters and fall back by emoji kind', () => {
    expect(formatFromMime('video/mp4; codecs="hvc1"')).toBe('mp4');
    expect(resolveEmojiFormat('unknown-id', 'blob:nope', 'tgs').format).toBe('tgs');
    expect(resolveEmojiFormat('unknown-id', 'blob:nope', 'video').detail).toBe('video/webm');
  });
});
