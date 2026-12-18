/**
 * @jest-environment jsdom
 */
import * as fs from 'fs';
import * as path from 'path';
import { render } from '@ton-ai/atom';
import { MessageItem } from '../dist/components/chat-area.js';
import { senderColor } from '../dist/utils.js';
import { defaultState, reducer } from '../dist/state.js';

class VisibleIntersectionObserver {
  private cb: IntersectionObserverCallback;
  constructor(cb: IntersectionObserverCallback) {
    this.cb = cb;
  }
  observe(el: Element) {
    setTimeout(() => this.cb([{ isIntersecting: true, target: el } as any], this as any), 0);
  }
  unobserve() {}
  disconnect() {}
  takeRecords() { return []; }
}

(global as any).IntersectionObserver = VisibleIntersectionObserver;

const TEXT = [
  './agents/durevcode/scripts/deploy-kvm.sh \\> --name my-project \\> --project',
  'https://github.com/isopen/ton-ai-core.git \\> --project-ref main \\> --secrets',
  '/home/user/proj/ton-ai-core/agents/durevcode/.env \\> --copy-',
  'authrequired host command is missing: qemu-img',
].join(' ');
const URL = 'https://github.com/isopen/ton-ai-core.git';

function fixture(over: Record<string, any> = {}, webpageOver: Record<string, any> = {}) {
  const urlOffset = TEXT.indexOf(URL);
  const commandOffset = TEXT.indexOf('deploy-kvm.sh');
  return {
    id: 777,
    date: 1700000000,
    out: false,
    sender: 'MAX',
    message: TEXT,
    entities: [
      { _: 'messageEntityUrl', offset: commandOffset, length: 'deploy-kvm.sh'.length },
      { _: 'messageEntityUrl', offset: urlOffset, length: URL.length },
    ],
    media: {
      _: 'messageMediaWebPage',
      webpage: {
        _: 'webPage',
        url: URL,
        display_url: 'github.com/isopen/ton-ai-core',
        site_name: 'GitHub',
        title: 'GitHub - isopen/ton-ai-core',
        description: 'Contribute to isopen/ton-ai-core development by creating an account on GitHub.',
        photo: {
          _: 'photo',
          id: 42,
          sizes: [{ _: 'photoSize', type: 'm', w: 1200, h: 600, url: 'blob:preview-photo' }],
        },
        ...webpageOver,
      },
    },
    ...over,
  };
}

function mount(m: any): HTMLElement {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const Comp: any = () => ({
    type: MessageItem,
    props: { m, sameSenderPrev: false, sameSenderNext: false, isGroup: false, emojiUrls: {}, documentSources: {} },
    children: [],
    key: null,
  });
  render(Comp, container);
  return container;
}

const wait = (ms = 20) => new Promise((r) => setTimeout(r, ms));

describe('webpage messages show text with attached link preview', () => {
  afterEach(() => { document.body.innerHTML = ''; });

  test('renders the full message text with entities above the preview card', async () => {
    const root = mount(fixture());
    await wait();
    const bubble = root.querySelector('.link-msg__bubble') as HTMLElement;
    expect(bubble).not.toBeNull();
    const textBlock = root.querySelector('.link-msg__text') as HTMLElement;
    expect(textBlock).not.toBeNull();
    expect(textBlock.textContent).toContain('./agents/durevcode/scripts/deploy-kvm.sh');
    expect(textBlock.textContent).toContain('--name my-project');
    expect(textBlock.textContent).toContain('--project-ref main');
    expect(textBlock.textContent).toContain('qemu-img');
    const links = Array.from(textBlock.querySelectorAll('a.md-link')) as HTMLAnchorElement[];
    expect(links.map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
      ['deploy-kvm.sh', 'https://deploy-kvm.sh'],
      [URL, URL],
    ]);
    expect(textBlock.querySelector('.md-u')).toBeNull();
    expect(root.querySelector('.link-msg__url')).toBeNull();

    const preview = root.querySelector('.link-preview') as HTMLElement;
    expect(preview).not.toBeNull();
    expect(preview.getAttribute('data-state')).toBe('loaded');
    expect(preview.getAttribute('style')).toContain('--lp-accent:' + senderColor('MAX'));
    expect(root.querySelector('.link-preview__site')!.textContent).toBe('GitHub');
    expect(root.querySelector('.link-preview__title')!.textContent).toBe('GitHub - isopen/ton-ai-core');
    expect(root.querySelector('.link-preview__desc')!.textContent).toBe('Contribute to isopen/ton-ai-core development by creating an account on GitHub.');
    const media = root.querySelector('.link-preview__media') as HTMLElement;
    expect(media).not.toBeNull();
    expect(media.getAttribute('style')).toContain('aspect-ratio:1200 / 600');
    const img = media.querySelector('img') as HTMLImageElement;
    expect(img).not.toBeNull();
    expect(img.getAttribute('src')).toBe('blob:preview-photo');

    const children = Array.from(bubble.children);
    const textIdx = children.findIndex((el) => el.classList.contains('link-msg__text'));
    const previewIdx = children.findIndex((el) => el.classList.contains('link-preview'));
    const metaIdx = children.findIndex((el) => el.classList.contains('link-msg__meta'));
    expect(textIdx).toBeGreaterThanOrEqual(0);
    expect(previewIdx).toBeGreaterThan(textIdx);
    expect(metaIdx).toBeGreaterThan(previewIdx);
  });

  test('URL-only messages show only the preview while loading or loaded', async () => {
    const only = fixture({
      message: URL,
      entities: [{ _: 'messageEntityUrl', offset: 0, length: URL.length }],
    });
    const loaded = mount(only);
    await wait();
    expect(loaded.querySelector('.link-msg__text')).toBeNull();
    expect(loaded.querySelector('.link-msg__url')).toBeNull();
    expect(loaded.querySelector('.link-preview')!.getAttribute('data-state')).toBe('loaded');

    document.body.innerHTML = '';
    const pending = mount(fixture({
      message: URL,
      entities: [{ _: 'messageEntityUrl', offset: 0, length: URL.length }],
    }, { _: 'webPagePending', url: URL, site_name: '', title: '', description: '', photo: undefined }));
    await wait();
    expect(pending.querySelector('.link-msg__text')).toBeNull();
    expect(pending.querySelector('.link-preview')!.getAttribute('data-state')).toBe('loading');
    expect(pending.querySelector('.link-preview__skeleton')).not.toBeNull();

    document.body.innerHTML = '';
    const empty = mount(fixture({
      message: URL,
      entities: [{ _: 'messageEntityUrl', offset: 0, length: URL.length }],
    }, { _: 'webPageEmpty', url: URL, site_name: '', title: '', description: '', photo: undefined }));
    await wait();
    expect(empty.querySelector('.link-msg__text')).toBeNull();
    const fallback = empty.querySelector('.link-msg__url') as HTMLAnchorElement;
    expect(fallback).not.toBeNull();
    expect(fallback.getAttribute('href')).toBe(URL);
    expect(empty.querySelector('.link-preview')!.getAttribute('data-state')).toBe('error');
  });

  test('plain text with a URL and no entities is linkified without TMD marker parsing', async () => {
    const text = 'Run https://example.com/a --name test';
    const root = mount(fixture({
      message: text,
      entities: [],
    }, {
      url: 'https://example.com/a',
      display_url: 'example.com',
      site_name: 'Example',
      title: 'Example page',
      description: 'A page',
      photo: undefined,
    }));
    await wait();
    const textBlock = root.querySelector('.link-msg__text') as HTMLElement;
    expect(textBlock).not.toBeNull();
    const link = textBlock.querySelector('a.md-link') as HTMLAnchorElement;
    expect(link).not.toBeNull();
    expect(link.textContent).toBe('https://example.com/a');
    expect(link.getAttribute('href')).toBe('https://example.com/a');
    expect(textBlock.textContent).toContain('--name test');
    expect(textBlock.querySelector('.md-u')).toBeNull();
  });

  test('server formatting entities keep ranges inside the link message text', async () => {
    const text = 'Bold text https://example.com/a';
    const root = mount(fixture({
      message: text,
      entities: [
        { _: 'messageEntityBold', offset: 0, length: 4 },
        { _: 'messageEntityUrl', offset: 10, length: 'https://example.com/a'.length },
      ],
    }, {
      url: 'https://example.com/a',
      photo: undefined,
    }));
    await wait();
    const bold = root.querySelector('.link-msg__text strong.md-strong') as HTMLElement;
    expect(bold).not.toBeNull();
    expect(bold.textContent).toBe('Bold');
    const link = root.querySelector('.link-msg__text a.md-link') as HTMLAnchorElement;
    expect(link).not.toBeNull();
    expect(link.textContent).toBe('https://example.com/a');
  });

  test('preview photo without a URL renders a pending placeholder with its aspect ratio and requests the photo', async () => {
    const events: any[] = [];
    const listener = (e: Event) => events.push((e as CustomEvent).detail);
    window.addEventListener('tg-download-photo', listener);
    try {
      const root = mount(fixture({
        message: URL,
        entities: [{ _: 'messageEntityUrl', offset: 0, length: URL.length }],
      }, {
        photo: {
          _: 'photo',
          id: 99,
          sizes: [{ _: 'photoSize', type: 'm', w: 800, h: 400 }],
        },
      }));
      await wait(40);
      const pending = root.querySelector('.link-preview__media--pending') as HTMLElement;
      expect(pending).not.toBeNull();
      expect(pending.getAttribute('style')).toContain('aspect-ratio:800 / 400');
      expect(root.querySelector('.link-preview__media img')).toBeNull();
      expect(events.some((d) => d.messageId === 777 && d.sizeType === 'm')).toBe(true);
    } finally {
      window.removeEventListener('tg-download-photo', listener);
    }
  });

  test('webpage photo failure and refresh are applied to the preview photo', async () => {
    const state = { ...defaultState(), messages: [fixture({
      message: URL,
      entities: [{ _: 'messageEntityUrl', offset: 0, length: URL.length }],
    }, {
      photo: { _: 'photo', id: 99, sizes: [{ _: 'photoSize', type: 'm', w: 800, h: 400 }] },
    })] };
    const failed = reducer(state, { type: 'UPDATE_MESSAGE_PHOTO_FAILED', messageId: 777, sizeType: 'm', photoId: '99' } as any);
    expect((failed.messages[0] as any).media.webpage.photo.failed).toBe(true);
    const root = mount(failed.messages[0]);
    await wait(40);
    expect(root.querySelector('.link-preview__media--pending')).toBeNull();

    const refreshed = { _: 'photo', id: 99, sizes: [{ _: 'photoSize', type: 'm', w: 800, h: 400, url: 'blob:refreshed' }] };
    const next = reducer(state, { type: 'REFRESH_MESSAGE_PHOTO', messageId: 777, photo: refreshed } as any);
    expect((next.messages[0] as any).media.webpage.photo).toBe(refreshed);
  });

  test('link preview CSS matches the tinted card design', () => {
    const css = fs.readFileSync(path.join(__dirname, '../dist/styles.css'), 'utf8');
    expect(css).toContain('--link-color: #168acd;');
    expect(css).toContain('.md-body .md-link { color: var(--link-color, var(--accent, #369CE8));');
    expect(css).toMatch(/\.link-preview\s*\{[^}]*color-mix\(in srgb, var\(--lp-accent\) 14%, var\(--lp-surface\)\)/);
    expect(css).toMatch(/\.link-preview__site\s*\{[^}]*color: var\(--lp-accent\)/);
    expect(css).toMatch(/\.link-preview__desc\s*\{[^}]*-webkit-line-clamp: 3/);
    expect(css).toMatch(/\.link-preview__media\s*\{[^}]*width: 100%/);
    expect(css).not.toContain('.link-preview__media--sm');
    expect(css).not.toContain('.link-preview__favicon');
    expect(css).toMatch(/\.tmd-body\.tmd-body_flat\s*\{[^}]*background: transparent/);
  });
});
