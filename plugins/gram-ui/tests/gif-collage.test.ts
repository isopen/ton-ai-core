/**
 * @jest-environment jsdom
 */
import { render } from '@ton-ai/atom';
import { EmojiPicker } from '../dist/components/emoji-picker.js';

jest.mock('../dist/components/static-emoji.js', () => ({
  STATIC_SKIN_TONE_BASES: [],
  getSupportedStaticCategories: () => [],
}));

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

describe('GIF collage layout', () => {
  test('groups aspect ratios into justified rows with a short last row', async () => {
    window.addEventListener('tg-fetch-saved-gifs', () => {
      window.dispatchEvent(new CustomEvent('tg-saved-gifs-ready', {
        detail: {
          documents: [1, 2, 3, 4].map((id) => ({
            id: String(350 + id),
            mime_type: 'image/gif',
            attributes: [{ _: 'documentAttributeVideo', w: 400, h: 300 }],
          })),
        },
      }));
    }, { once: true });
    const c = mountPicker();
    await new Promise((r) => setTimeout(r, 60));
    (c.querySelector('.ptab[data-tab="gif"]') as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 150));
    const grids = Array.from(c.querySelectorAll('.gif-grid')) as HTMLElement[];
    expect(grids).toHaveLength(2);
    expect(grids[0].querySelectorAll('.gif')).toHaveLength(3);
    expect(grids[1].querySelectorAll('.gif')).toHaveLength(1);
    expect(grids[0].getAttribute('style') || '').not.toContain('width:');
    expect(grids[1].getAttribute('style') || '').toContain('width:39.21%');
    const first = grids[0].querySelector('.gif') as HTMLElement;
    expect(first.getAttribute('style') || '').toContain('flex:0.33333 1 0');
    expect(first.getAttribute('style') || '').toContain('aspect-ratio:1.3333');
    const tail = grids[1].querySelector('.gif') as HTMLElement;
    expect(tail.getAttribute('style') || '').toContain('flex:1 1 0');
    expect(tail.getAttribute('style') || '').toContain('aspect-ratio:1.3333');
    document.body.removeChild(c);
  });
});
