/**
 * @jest-environment jsdom
 */
import { render } from '@ton-ai/atom';
import { MediaDownloadButton } from '../dist/components/media-download-button.js';
import { VideoMessage } from '../dist/components/video-message.js';
import { MediaPlayer } from '../dist/components/media-player.js';
import { mediaDownloadFileName } from '../dist/components/emoji-source.js';

function h(type: any, props: Record<string, any> = {}, ...children: any[]): any {
  return { type, props: { ...props }, children: children.flat(), key: (props as any)?.key ?? null };
}

const settle = (ms = 30) => new Promise((r) => setTimeout(r, ms));

function mount(node: any): HTMLElement {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const Probe: any = () => node;
  render(Probe, container);
  return container;
}

let anchorClicks: Array<{ href: string | null; download: string | null }> = [];

beforeEach(() => {
  anchorClicks = [];
  jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    anchorClicks.push({ href: this.getAttribute('href'), download: this.getAttribute('download') });
  });
});

afterEach(() => {
  jest.restoreAllMocks();
  document.body.innerHTML = '';
});

const doc = {
  _: 'document',
  id: 'v1',
  mime_type: 'video/mp4',
  attributes: [
    { _: 'documentAttributeFilename', file_name: 'Clip.MOV' },
    { _: 'documentAttributeVideo', w: 640, h: 360, duration: 10 },
  ],
};

describe('media download file name', () => {
  test('uses the format that is actually playing and keeps the base name', () => {
    expect(mediaDownloadFileName(doc, 'mp4')).toBe('Clip.mp4');
    expect(mediaDownloadFileName({ mime_type: 'video/webm', file_name: 'capture.old' }, 'webm')).toBe('capture.webm');
    expect(mediaDownloadFileName({ mime_type: 'video/mp4' }, 'mp4', '/media/stream/token')).toBe('video.mp4');
    expect(mediaDownloadFileName(null, '', 'blob:token', 'story')).toBe('story.mp4');
  });

  test('falls back to the source suffix when no format is reported', () => {
    expect(mediaDownloadFileName({ file_name: 'clip.webm' })).toBe('clip.webm');
    expect(mediaDownloadFileName({}, '', '', 'animation')).toBe('animation.mp4');
  });
});

describe('media download button', () => {
  test('is disabled until a playing url exists', async () => {
    const container = mount(h(MediaDownloadButton as any, { url: '', document: doc, format: 'mp4' }));
    await settle();
    const button = container.querySelector('.tgui-media-download') as HTMLButtonElement;
    expect(button).not.toBeNull();
    expect(button.disabled).toBe(true);
    button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(anchorClicks).toEqual([]);
  });

  test('downloads the playing url under the playing format', async () => {
    const container = mount(h(MediaDownloadButton as any, { url: '/media/stream/token', document: doc, format: 'mp4' }));
    await settle();
    const button = container.querySelector('.tgui-media-download') as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    expect(button.getAttribute('data-format')).toBe('mp4');
    expect(button.getAttribute('data-filename')).toBe('Clip.mp4');
    expect(button.getAttribute('title')).toBe('Download');
    button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(anchorClicks).toEqual([{ href: '/media/stream/token', download: 'Clip.mp4' }]);
  });
});

describe('chat video surfaces offer the same download', () => {
  test('VideoMessage places the download next to the source indicator', async () => {
    const msg = { id: 77, date: 0, media: { _: 'messageMediaDocument', document: doc }, message: '' };
    const container = mount(h(VideoMessage as any, {
      m: msg,
      timeStr: '12:00',
      out: false,
      status: 'sent',
      documentUrls: { 77: '/media/stream/token' },
    }));
    await settle();
    const top = container.querySelector('.video-message__top-right') as HTMLElement;
    const badge = top.querySelector('.tgui-media-source-badge');
    const button = top.querySelector('.tgui-media-download') as HTMLButtonElement;
    expect(badge).not.toBeNull();
    expect(button).not.toBeNull();
    expect(button.previousElementSibling).toBe(badge);
    expect(button.getAttribute('data-filename')).toBe('Clip.mp4');
    button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(anchorClicks).toEqual([{ href: '/media/stream/token', download: 'Clip.mp4' }]);
    container.remove();
  });

  test('MediaPlayer places the download next to the source indicator', async () => {
    const msg = { id: 78, date: 0, media: { _: 'messageMediaDocument', document: doc }, message: '' };
    const container = mount(h(MediaPlayer as any, {
      m: msg,
      timeStr: '12:00',
      out: false,
      status: 'sent',
      documentUrls: { 78: 'blob:video-78' },
    }));
    await settle();
    const controls = container.querySelector('.tgui-media-controls') as HTMLElement;
    const badge = controls.querySelector('.tgui-media-source-badge');
    const button = controls.querySelector('.tgui-media-download') as HTMLButtonElement;
    expect(badge).not.toBeNull();
    expect(button).not.toBeNull();
    expect(button.previousElementSibling).toBe(badge);
    button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(anchorClicks).toEqual([{ href: 'blob:video-78', download: 'Clip.mp4' }]);
    container.remove();
  });
});
