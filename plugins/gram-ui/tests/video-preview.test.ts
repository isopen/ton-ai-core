/**
 * @jest-environment jsdom
 */
import { render } from '@ton-ai/atom';
import { VideoMessage } from '../dist/components/video-message.js';
import { MediaCollage } from '../dist/components/media-collage.js';
import { defaultState, reducer } from '../dist/state.js';

if (typeof (global as any).IntersectionObserver === 'undefined') {
  (global as any).IntersectionObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

function h(type: any, props: Record<string, any> = {}, ...children: any[]): any {
  return { type, props: { ...props }, children: children.flat(), key: (props as any)?.key ?? null };
}

const settle = (ms = 30) => new Promise((r) => setTimeout(r, ms));

function mountVideo(doc: any, messageId = 301, documentUrls: Record<number, string> = {}): HTMLElement {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const Probe: any = () => h(VideoMessage as any, {
    m: { id: messageId, media: { _: 'messageMediaDocument', document: doc }, message: '' },
    timeStr: '12:00',
    out: false,
    status: 'sent',
    documentUrls,
  });
  render(Probe, container);
  return container;
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('video preview backdrop', () => {
  test('fallback video preview uses the shared blurred preview with a visible play button', async () => {
    const doc = {
      _: 'document',
      id: 'v-preview',
      mime_type: 'video/mp4',
      attributes: [{ _: 'documentAttributeVideo', w: 640, h: 360, duration: 10 }],
      thumbs: [{ _: 'photoSize', type: 'w', w: 320, h: 180, url: 'blob:video-thumb' }],
    };
    const container = mountVideo(doc, 301);
    await settle();
    const preview = container.querySelector('.video-message__preview.VideoPreview') as HTMLElement | null;
    expect(preview).not.toBeNull();
    const thumb = preview!.querySelector('img.VideoPreview__backdrop') as HTMLImageElement | null;
    expect(thumb).not.toBeNull();
    expect(thumb!.getAttribute('src')).toBe('blob:video-thumb');
    expect(preview!.querySelector('.VideoPreview__play')).not.toBeNull();
    expect(preview!.querySelector('.VideoPreview__duration')?.textContent).toBe('0:10');
    const button = container.querySelector('button.video-message__centerBtn') as HTMLButtonElement | null;
    expect(button).not.toBeNull();
    container.remove();
  });

  test('album video cells use the same shared preview component', async () => {
    const doc = {
      _: 'document',
      id: 'v-collage',
      mime_type: 'video/mp4',
      attributes: [{ _: 'documentAttributeVideo', w: 640, h: 360, duration: 15 }],
    };
    const m = { id: 310, media: { _: 'messageMediaDocument', document: doc }, message: '' };
    const container = document.createElement('div');
    document.body.appendChild(container);
    render(() => h(MediaCollage as any, {
      items: [{
        m,
        image: null,
        video: { duration: 15, w: 640, h: 360, thumbUrl: 'blob:collage-thumb' },
      }],
      timeStr: '12:00',
      status: 'sent',
      caption: '',
      captionDocumentUrls: {},
      captionDocumentSources: {},
    }), container);
    await settle();
    const preview = container.querySelector('.MediaCollage__video.VideoPreview') as HTMLElement | null;
    expect(preview).not.toBeNull();
    expect(preview!.querySelector('img.VideoPreview__backdrop')?.getAttribute('src')).toBe('blob:collage-thumb');
    expect(preview!.querySelector('.VideoPreview__play')).not.toBeNull();
    expect(preview!.querySelector('.VideoPreview__duration')?.textContent).toBe('0:15');
    container.remove();
  });

  test('requests a thumbnail from document thumbs when video thumbs are absent', async () => {
    const requests: any[] = [];
    const onThumb = (e: Event) => requests.push((e as CustomEvent).detail);
    window.addEventListener('tg-download-document-thumb', onThumb);
    const doc = {
      _: 'document',
      id: 'v-thumb-req',
      mime_type: 'video/mp4',
      attributes: [{ _: 'documentAttributeVideo', w: 640, h: 360, duration: 10 }],
      thumbs: [{ _: 'photoSize', type: 'w', w: 320, h: 180 }],
    };
    const container = mountVideo(doc, 302);
    await settle();
    expect(requests).toHaveLength(1);
    expect(requests[0].messageId).toBe(302);
    expect(requests[0].thumbType).toBe('w');
    window.removeEventListener('tg-download-document-thumb', onThumb);
    container.remove();
  });

  test('document thumb updates fill both thumbs and video_thumbs for messages', () => {
    let state = reducer(defaultState(), {
      type: 'SET_MESSAGES',
      messages: [{
        id: 303,
        media: {
          _: 'messageMediaDocument',
          document: {
            _: 'document',
            id: 'v-thumb-state',
            mime_type: 'video/mp4',
            thumbs: [{ _: 'photoSize', type: 'w', w: 320, h: 180 }],
            video_thumbs: [{ _: 'videoSize', type: 'm', w: 320, h: 180 }],
          },
        },
      }] as any,
    });
    state = reducer(state, { type: 'UPDATE_MESSAGE_DOCUMENT_THUMB', messageId: 303, thumbType: 'w', url: 'blob:w' });
    expect((state.messages[0].media as any).document.thumbs[0].url).toBe('blob:w');
    expect((state.messages[0].media as any).document.video_thumbs[0].url).toBeUndefined();
    state = reducer(state, { type: 'UPDATE_MESSAGE_DOCUMENT_THUMB', messageId: 303, thumbType: 'm', url: 'blob:m' });
    expect((state.messages[0].media as any).document.video_thumbs[0].url).toBe('blob:m');
    expect((state.messages[0].media as any).document.thumbs[0].url).toBe('blob:w');
  });
});
