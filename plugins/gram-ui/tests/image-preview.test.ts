/**
 * @jest-environment jsdom
 */
import { render } from '@ton-ai/atom';
import { strippedToDataUrl, buildPeerBlurThumb } from '../dist/utils.js';
import { buildImageSpec } from '../dist/components/photo-spec.js';
import { Image } from '../dist/primitives/image.js';

function h(type: any, props: Record<string, any> = {}, ...children: any[]): any {
  return { type, props: { ...props }, children: children.flat(), key: (props as any)?.key ?? null };
}

const STRIPPED = '011b28b4eee46e2bc7d79a8241237ceaebb41fbb8e6a6972540edc7bfe955c0c4326467be7f1a9bb2ac88cdc08e421d8b7d077a5379c6444d552439930dc03deae486dfcadd1beeda0e074ab527621a4d9640c8071453a2c344a41c8c515adccca0672ce3206de9f5a0b03b86411f5a9a7016dc90306a806227519e2b9794e8b961240e1f8c63bfad16f280980071ffd7a8c01f3fd69caa3ca07b9ff001a0459b6ba8d23099c05fc28acf5ff005db7b7a51549b42b23';

afterEach(() => {
  document.body.innerHTML = '';
});

describe('image loading blur preview', () => {
  test('photoStrippedSize decodes to a jpeg data url used as image thumbnail', () => {
    const url = strippedToDataUrl(STRIPPED);
    expect(url.startsWith('data:image/jpeg;base64,')).toBe(true);
    const m = {
      id: 8321,
      media: {
        _: 'messageMediaPhoto',
        photo: {
          id: '5251451544002044810',
          sizes: [
            { _: 'photoStrippedSize', type: 'i', bytes: STRIPPED },
            { _: 'photoSize', type: 'm', w: 320, h: 213, size: 26811 },
          ],
        },
      },
    };
    const spec = buildImageSpec(m)!;
    expect(spec.thumbnail?.url).toBe(url);
    expect(spec.thumbnail?.width).toBeGreaterThan(0);
    expect(spec.thumbnail?.height).toBeGreaterThan(0);
  });

  test('peer blur thumb decodes the stripped preview instead of returning an empty fallback', () => {
    const url = buildPeerBlurThumb({
      sizes: [{ _: 'photoStrippedSize', type: 'i', bytes: STRIPPED }],
    });
    expect(url.startsWith('data:image/jpeg;base64,')).toBe(true);
  });

  test('Image renders a blurred thumbnail while the full image is still loading', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const spec = {
      id: 'photo-1',
      width: 320,
      height: 213,
      thumbnail: { url: 'data:image/jpeg;base64,thumb', width: 40, height: 27 },
      medium: { url: '/media/photo/full.jpg', width: 320, height: 213 },
      original: { url: '/media/photo/full.jpg', width: 320, height: 213 },
    };
    render(() => h(Image as any, { image: spec, maxWidth: 320, lazy: false }), container);
    const image = container.querySelector('.TguiImage') as HTMLElement | null;
    expect(image).not.toBeNull();
    const thumb = image!.querySelector('img.TguiImage__thumb') as HTMLImageElement | null;
    expect(thumb).not.toBeNull();
    expect(thumb!.getAttribute('src')).toBe('data:image/jpeg;base64,thumb');
    expect(image!.querySelector('.TguiImage__placeholder')).toBeNull();
    container.remove();
  });

  test('Image keeps the declared layout size when a smaller cached rendition loads', async () => {
    const originalImage = window.Image;
    class FakeImage {
      naturalWidth = 0;
      naturalHeight = 0;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      private _src = '';
      decode = () => Promise.resolve();
      set src(value: string) {
        this._src = value;
        setTimeout(() => {
          this.naturalWidth = 164;
          this.naturalHeight = 320;
          this.onload?.();
        }, 0);
      }
      get src() { return this._src; }
    }
    (window as any).Image = FakeImage;
    try {
      const container = document.createElement('div');
      document.body.appendChild(container);
      const spec = {
        id: 'portrait-1',
        width: 320,
        height: 625,
        thumbnail: { url: 'data:image/jpeg;base64,thumb', width: 164, height: 320 },
        medium: { url: 'blob:medium', width: 164, height: 320 },
        original: { url: 'blob:original', width: 320, height: 625 },
      };
      render(() => h(Image as any, { image: spec, maxWidth: 320, lazy: false }), container);
      await new Promise((r) => setTimeout(r, 30));
      const image = container.querySelector('.TguiImage') as HTMLElement | null;
      expect(image).not.toBeNull();
      expect(image!.style.width).toBe('320px');
      expect(image!.style.height).toBe('625px');
      container.remove();
    } finally {
      (window as any).Image = originalImage;
    }
  });
});
