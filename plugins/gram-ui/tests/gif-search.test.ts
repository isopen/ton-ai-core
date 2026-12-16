/**
 * @jest-environment jsdom
 */
import { render } from '@ton-ai/atom';
import { EmojiPicker } from '../dist/components/emoji-picker.js';
import { getGifSearch, searchGifs } from '../dist/components/picker-store.js';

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

function gif(id: string): any {
  return {
    id,
    access_hash: '1',
    file_reference: 'aa',
    mime_type: 'video/mp4',
    attributes: [
      { _: 'documentAttributeAnimated' },
      { _: 'documentAttributeVideo', w: 400, h: 300 },
    ],
  };
}

async function scrollGifList(c: HTMLElement, until: () => boolean): Promise<void> {
  const vl = c.querySelector('.gif-vl') as HTMLElement | null;
  if (!vl) return;
  for (let pos = 0; pos <= 120000 && !until(); pos += 2000) {
    vl.scrollTop = pos;
    vl.dispatchEvent(new Event('scroll'));
    await new Promise((r) => setTimeout(r, 25));
  }
}

describe('GIF trending and search pagination', () => {
  test('empty GIF tab loads saved gifs plus trending feed and pages on scroll', async () => {
    window.addEventListener('tg-fetch-saved-gifs', () => {
      window.dispatchEvent(new CustomEvent('tg-saved-gifs-ready', {
        detail: { documents: [{ ...gif('1'), _saved: true }] },
      }));
    }, { once: true });

    const requests: Array<{ q: string; offset: string; requestId: number }> = [];
    const page1 = Array.from({ length: 42 }, (_, i) => gif(String(3000 + i)));
    const page2 = [
      { ...gif('3000'), _inlineQueryId: 'q2', _inlineResultId: 'dup' },
      { ...gif('4101'), _inlineQueryId: 'q2', _inlineResultId: 'r2a' },
      { ...gif('4102'), _inlineQueryId: 'q2', _inlineResultId: 'r2b' },
    ];
    const onSearch = (e: Event) => {
      const d = (e as CustomEvent).detail || {};
      requests.push({ q: d.q, offset: d.offset, requestId: d.requestId });
      if (d.q !== '') return;
      if (d.offset === '') {
        setTimeout(() => window.dispatchEvent(new CustomEvent('tg-gif-search-ready', {
          detail: { q: '', offset: '', requestId: d.requestId, documents: page1, nextOffset: 'trend2', hasMore: true },
        })), 5);
      } else if (d.offset === 'trend2') {
        setTimeout(() => window.dispatchEvent(new CustomEvent('tg-gif-search-ready', {
          detail: { q: '', offset: 'trend2', requestId: d.requestId, documents: page2, nextOffset: '', hasMore: false },
        })), 5);
      }
    };
    window.addEventListener('tg-search-gifs', onSearch);
    let c: HTMLElement | null = null;
    try {
      c = mountPicker();
      await new Promise((r) => setTimeout(r, 60));
      expect(requests).toHaveLength(0);
      (c.querySelector('.ptab[data-tab="gif"]') as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 80));
      expect(requests).toHaveLength(1);
      expect(requests[0].q).toBe('');
      expect(requests[0].offset).toBe('');
      expect(c.querySelector('.gif-trending-head')?.textContent).toBe('Trending GIFs');
      expect(c.querySelectorAll('.gif-grid .gif').length).toBeGreaterThan(0);
      expect(getGifSearch().documents).toHaveLength(42);
      expect(getGifSearch().hasMore).toBe(true);

      await scrollGifList(c, () => requests.length >= 2);
      expect(requests.length).toBeGreaterThanOrEqual(2);
      expect(requests[1].q).toBe('');
      expect(requests[1].offset).toBe('trend2');
      await new Promise((r) => setTimeout(r, 60));
      expect(getGifSearch().documents.map((d: any) => String(d.id))).toEqual([
        ...page1.map((d) => d.id),
        '4101',
        '4102',
      ]);
      expect(getGifSearch().hasMore).toBe(false);
      await scrollGifList(c, () => requests.length > 2);
      expect(requests).toHaveLength(2);
    } finally {
      window.removeEventListener('tg-search-gifs', onSearch);
      if (c) document.body.removeChild(c);
    }
  }, 15000);

  test('typing a query searches server gifs and scrolling loads the next page', async () => {
    const requests: Array<{ q: string; offset: string; requestId: number }> = [];
    const page1 = Array.from({ length: 42 }, (_, i) => gif(String(1000 + i)));
    const page2 = [
      { ...gif('1000'), _inlineQueryId: 'q1', _inlineResultId: 'dup' },
      { ...gif('2001'), _inlineQueryId: 'q2', _inlineResultId: 'r2a' },
      { ...gif('2002'), _inlineQueryId: 'q2', _inlineResultId: 'r2b' },
    ];
    const onSearch = (e: Event) => {
      const d = (e as CustomEvent).detail || {};
      requests.push({ q: d.q, offset: d.offset, requestId: d.requestId });
      if (d.q === '') {
        window.dispatchEvent(new CustomEvent('tg-gif-search-ready', {
          detail: { q: '', offset: d.offset, requestId: d.requestId, documents: [], nextOffset: '', hasMore: false },
        }));
        return;
      }
      if (d.q !== 'cat') return;
      if (d.offset === '') {
        window.dispatchEvent(new CustomEvent('tg-gif-search-ready', {
          detail: { q: 'cat', offset: '', requestId: d.requestId, documents: page1, nextOffset: 'page2', hasMore: true },
        }));
      } else if (d.offset === 'page2') {
        window.dispatchEvent(new CustomEvent('tg-gif-search-ready', {
          detail: { q: 'cat', offset: 'page2', requestId: d.requestId, documents: page2, nextOffset: '', hasMore: false },
        }));
      }
    };
    window.addEventListener('tg-search-gifs', onSearch);
    let c: HTMLElement | null = null;
    try {
      c = mountPicker();
      await new Promise((r) => setTimeout(r, 60));
      (c.querySelector('.ptab[data-tab="gif"]') as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 80));
      const search = c.querySelector('.picker-search input') as HTMLInputElement;
      search.value = 'cat';
      search.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 350));
      expect(requests.filter((r) => r.q === 'cat')).toHaveLength(1);
      const catFirst = requests.find((r) => r.q === 'cat')!;
      expect(catFirst.offset).toBe('');
      expect(getGifSearch().q).toBe('cat');
      expect(getGifSearch().documents).toHaveLength(42);
      expect(getGifSearch().hasMore).toBe(true);
      expect(c.querySelectorAll('.gif-grid .gif').length).toBeGreaterThan(0);

      await scrollGifList(c, () => requests.filter((r) => r.q === 'cat').length >= 2);
      const catRequests = requests.filter((r) => r.q === 'cat');
      expect(catRequests.length).toBeGreaterThanOrEqual(2);
      expect(catRequests[1].offset).toBe('page2');
      await new Promise((r) => setTimeout(r, 60));
      expect(getGifSearch().documents.map((d: any) => String(d.id))).toEqual([
        ...page1.map((d) => d.id),
        '2001',
        '2002',
      ]);
      expect(getGifSearch().hasMore).toBe(false);
      expect(getGifSearch().nextOffset).toBe('');
      await scrollGifList(c, () => requests.filter((r) => r.q === 'cat').length > 2);
      expect(requests.filter((r) => r.q === 'cat')).toHaveLength(2);
    } finally {
      window.removeEventListener('tg-search-gifs', onSearch);
      if (c) document.body.removeChild(c);
    }
  }, 15000);

  test('stale responses for an old query are ignored and clearing restores trending', async () => {
    const pending: Array<{ q: string; offset: string; requestId: number }> = [];
    const onSearch = (e: Event) => {
      const d = (e as CustomEvent).detail || {};
      pending.push({ q: d.q, offset: d.offset, requestId: d.requestId });
    };
    window.addEventListener('tg-search-gifs', onSearch);
    try {
      searchGifs('one');
      await new Promise((r) => setTimeout(r, 300));
      expect(pending).toHaveLength(1);
      const first = pending[0];
      searchGifs('two');
      await new Promise((r) => setTimeout(r, 300));
      expect(pending).toHaveLength(2);
      const second = pending[1];
      window.dispatchEvent(new CustomEvent('tg-gif-search-ready', {
        detail: { q: first.q, offset: '', requestId: first.requestId, documents: [gif('91')], nextOffset: 'x', hasMore: true },
      }));
      expect(getGifSearch().q).toBe('two');
      expect(getGifSearch().loading).toBe(true);
      expect(getGifSearch().documents).toEqual([]);
      window.dispatchEvent(new CustomEvent('tg-gif-search-ready', {
        detail: { q: second.q, offset: '', requestId: second.requestId, documents: [gif('92')], nextOffset: '', hasMore: false },
      }));
      expect(getGifSearch().q).toBe('two');
      expect(getGifSearch().loading).toBe(false);
      expect(getGifSearch().documents.map((d: any) => String(d.id))).toEqual(['92']);
      searchGifs('');
      await new Promise((r) => setTimeout(r, 20));
      expect(pending).toHaveLength(3);
      expect(pending[2].q).toBe('');
      expect(pending[2].offset).toBe('');
      expect(getGifSearch().q).toBe('');
      expect(getGifSearch().loading).toBe(true);
      window.dispatchEvent(new CustomEvent('tg-gif-search-ready', {
        detail: { q: '', offset: '', requestId: pending[2].requestId, documents: [gif('93')], nextOffset: '', hasMore: false },
      }));
      expect(getGifSearch().loading).toBe(false);
      expect(getGifSearch().loaded).toBe(true);
      expect(getGifSearch().documents.map((d: any) => String(d.id))).toEqual(['93']);
    } finally {
      window.removeEventListener('tg-search-gifs', onSearch);
    }
  });
});
