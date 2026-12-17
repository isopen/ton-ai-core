/**
 * @jest-environment jsdom
 */
import * as fs from 'fs';
import * as path from 'path';
import { render } from '@ton-ai/atom';
import { ChatArea } from '../dist/components/chat-area.js';
import { wallpaperInlineThumb, wallpaperThumbUrlKey } from '../dist/utils.js';

function h(type: any, props: Record<string, any> = {}, ...children: any[]): any {
  return { type, props: { ...props }, children: children.flat(), key: (props as any)?.key ?? null };
}

const STRIPPED = '011b28b4eee46e2bc7d79a8241237ceaebb41fbb8e6a6972540edc7bfe955c0c4326467be7f1a9bb2ac88cdc08e421d8b7d077a5379c6444d552439930dc03deae486dfcadd1beeda0e074ab527621a4d9640c8071453a2c344a41c8c515adccca0672ce3206de9f5a0b03b86411f5a9a7016dc90306a806227519e2b9794e8b961240e1f8c63bfad16f280980071ffd7a8c01f3fd69caa3ca07b9ff001a0459b6ba8d23099c05fc28acf5ff005db7b7a51549b42b23';

const PEER = { type: 'user', id: 1 };

function photoWallpaper(id: string, thumbs: any[]): any {
  return {
    _: 'wallPaper',
    id,
    slug: 's' + id,
    document: { _: 'document', id: 'd' + id, mime_type: 'image/jpeg', thumbs },
  };
}

function mountChat(wallpaper: any, urls: Record<string, string>): HTMLElement {
  const state = {
    selectedPeer: PEER,
    selectedTopic: null,
    activeSkill: null,
    messages: [],
    dialogs: [{ peer: PEER }],
    documentUrls: urls,
    peerWallpapers: {},
    defaultWallpaper: wallpaper,
    loadingMessages: false,
  };
  const container = document.createElement('div');
  container.setAttribute('style', 'display:flex;flex-direction:column;height:600px');
  document.body.appendChild(container);
  const Comp: any = () => h(ChatArea as any, { state, dispatch: () => {}, skills: [] });
  render(Comp, container);
  return container;
}

const settle = (ms = 60) => new Promise((r) => setTimeout(r, ms));

afterEach(() => {
  document.body.innerHTML = '';
});

describe('chat wallpaper blurred preview', () => {
  test('inline stripped document thumb decodes into a blur source and stable key', () => {
    const wall = photoWallpaper('7', [{ _: 'photoStrippedSize', type: 'i', bytes: STRIPPED }]);
    const url = wallpaperInlineThumb(wall);
    expect(url.startsWith('data:image/jpeg;base64,')).toBe(true);
    expect(wallpaperThumbUrlKey(wall)).toBe('wallpaper-thumb-d7');
    expect(wallpaperInlineThumb({ _: 'wallPaperNoFile', settings: { background_color: 1 } })).toBe('');
    expect(wallpaperThumbUrlKey(null)).toBe('');
  });

  test('inline thumb paints the blurred layer at once while full wallpaper loads', async () => {
    const wall = photoWallpaper('7', [{ _: 'photoStrippedSize', type: 'i', bytes: STRIPPED }]);
    const thumbs: any[] = [];
    const fulls: any[] = [];
    const onThumb = (e: Event) => thumbs.push((e as CustomEvent).detail);
    const onFull = (e: Event) => fulls.push((e as CustomEvent).detail);
    window.addEventListener('tg-download-document-thumb', onThumb);
    window.addEventListener('tg-download-document', onFull);
    try {
      const container = mountChat(wall, {});
      await settle();
      const blur = container.querySelector('.tgui-chat-wallblur') as HTMLElement | null;
      expect(blur).not.toBeNull();
      expect(blur!.getAttribute('style') || '').toContain('data:image/jpeg;base64,');
      expect(blur!.classList.contains('tgui-chat-wallblur_loaded')).toBe(false);
      const fullLayer = container.querySelector('.tgui-chat-wallfull') as HTMLElement | null;
      expect(fullLayer).not.toBeNull();
      expect(fullLayer!.classList.contains('tgui-chat-wallfull_loaded')).toBe(false);
      expect(fullLayer!.getAttribute('style') || '').toBe('');
      expect(thumbs).toHaveLength(0);
      expect(fulls.map((d) => String(d.messageId))).toEqual(['wallpaper-default']);
    } finally {
      window.removeEventListener('tg-download-document-thumb', onThumb);
      window.removeEventListener('tg-download-document', onFull);
    }
  });

  test('server thumb is requested when no inline preview exists', async () => {
    const wall = photoWallpaper('8', [{ type: 'm', w: 320, h: 480, size: 9000 }]);
    const thumbs: any[] = [];
    const fulls: any[] = [];
    const onThumb = (e: Event) => thumbs.push((e as CustomEvent).detail);
    const onFull = (e: Event) => fulls.push((e as CustomEvent).detail);
    window.addEventListener('tg-download-document-thumb', onThumb);
    window.addEventListener('tg-download-document', onFull);
    try {
      const container = mountChat(wall, {});
      await settle();
      expect(thumbs).toHaveLength(1);
      expect(String(thumbs[0].document.id)).toBe('d8');
      expect(thumbs[0].messageId).toBe('wallpaper-thumb-d8');
      expect(thumbs[0].thumbType).toBe('m');
      expect(fulls.map((d) => String(d.messageId))).toEqual(['wallpaper-default']);
      expect(container.querySelector('.tgui-chat-wallblur')).toBeNull();
    } finally {
      window.removeEventListener('tg-download-document-thumb', onThumb);
      window.removeEventListener('tg-download-document', onFull);
    }
  });

  test('arrived thumb paints blurred and the full layer crossfades over it', async () => {
    const wall = photoWallpaper('8', [{ type: 'm' }]);
    const thumbContainer = mountChat(wall, { 'wallpaper-thumb-d8': 'blob:thumb' });
    await settle();
    const thumbBlur = thumbContainer.querySelector('.tgui-chat-wallblur') as HTMLElement | null;
    expect(thumbBlur).not.toBeNull();
    expect(thumbBlur!.getAttribute('style') || '').toContain('blob:thumb');
    expect(thumbBlur!.classList.contains('tgui-chat-wallblur_loaded')).toBe(false);

    const fullContainer = mountChat(wall, { 'wallpaper-thumb-d8': 'blob:thumb', 'wallpaper-default': 'blob:full' });
    await settle();
    const body = fullContainer.querySelector('.tgui-chat-body') as HTMLElement;
    expect(body.getAttribute('style') || '').not.toContain('blob:full');
    const fullLayer = fullContainer.querySelector('.tgui-chat-wallfull') as HTMLElement;
    expect(fullLayer.getAttribute('style') || '').toContain('blob:full');
    expect(fullLayer.classList.contains('tgui-chat-wallfull_loaded')).toBe(true);
    const fullBlur = fullContainer.querySelector('.tgui-chat-wallblur') as HTMLElement;
    expect(fullBlur.classList.contains('tgui-chat-wallblur_loaded')).toBe(false);
  });

  test('pattern wallpapers fade the blur out while the pattern tile fades in', async () => {
    const wall = {
      _: 'wallPaper', id: '9', slug: 's9', pattern: true,
      document: { _: 'document', id: 'd9', mime_type: 'image/png', thumbs: [{ type: 'm' }] },
      settings: { background_color: 0xff112233, second_background_color: 0xff445566, intensity: 60 },
    };
    const container = mountChat(wall, { 'wallpaper-thumb-d9': 'blob:thumb', 'wallpaper-default': 'blob:tile' });
    await settle();
    const blur = container.querySelector('.tgui-chat-wallblur') as HTMLElement;
    expect(blur.classList.contains('tgui-chat-wallblur_loaded')).toBe(true);
    const pattern = container.querySelector('.tgui-chat-wallpattern') as HTMLElement;
    expect(pattern.getAttribute('style') || '').toContain('blob:tile');
    expect(container.querySelector('.tgui-chat-wallfull')).toBeNull();
  });

  test('blur layer uses the shared blur styling, sits under content, and respects reduced motion', () => {
    const css = fs.readFileSync(path.join(process.cwd(), 'plugins/gram-ui/dist/styles.css'), 'utf8');
    const black = /\.tgui-chat-wallblur\s*\{[^}]*\}/.exec(css);
    expect(black).not.toBeNull();
    expect(black![0]).toContain('filter: blur(');
    expect(black![0]).toContain('transform: scale(');
    expect(black![0]).toContain('pointer-events: none');
    const loaded = /\.tgui-chat-wallblur_loaded\s*\{[^}]*\}/.exec(css);
    expect(loaded).not.toBeNull();
    expect(loaded![0]).toContain('opacity: 0');
    const full = /\.tgui-chat-wallfull\s*\{[^}]*\}/.exec(css);
    expect(full).not.toBeNull();
    expect(full![0]).toContain('opacity: 0');
    expect(full![0]).toContain('transition: opacity 0.7s ease');
    const fullLoaded = /\.tgui-chat-wallfull_loaded\s*\{[^}]*\}/.exec(css);
    expect(fullLoaded).not.toBeNull();
    expect(fullLoaded![0]).toContain('opacity: 1');
    expect(css).toContain('.tgui-chat-body > *:not(.tgui-chat-wallpattern):not(.tgui-chat-wallblur):not(.tgui-chat-wallfull):not(.tgui-goto-bottom-wrap)');
    const reduced = /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{\s*\.tgui-chat-wallblur,\s*\.tgui-chat-wallblur_loaded,\s*\.tgui-chat-wallfull\s*\{[^}]*\}/.exec(css);
    expect(reduced).not.toBeNull();
    expect(reduced![0]).toContain('transition: none');
    expect(reduced![0]).toContain('animation: none');
  });
});
