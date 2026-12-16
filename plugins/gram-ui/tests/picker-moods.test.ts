/**
 * @jest-environment jsdom
 */
import { render } from '@ton-ai/atom';
import { EmojiPicker } from '../dist/components/emoji-picker.js';
import { buildEmojiMoodEntries, FALLBACK_EMOJI_MOODS } from '../dist/components/emoji-mood-strip.js';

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

describe('emoji search mood strip', () => {
  test('buildEmojiMoodEntries maps server groups and falls back to local moods', () => {
    expect(buildEmojiMoodEntries(null)).toEqual(FALLBACK_EMOJI_MOODS.map((entry) => ({
      key: 'quick-' + entry.q,
      glyph: entry.glyph,
      title: entry.q,
      emoticons: [],
      q: entry.q,
    })));
    expect(buildEmojiMoodEntries([{ title: 'Like', iconEmojiId: '1', emoticons: ['👍', '👎'] }])).toEqual([
      { key: 'group-0', glyph: '👍', title: 'Like', emoticons: ['👍', '👎'], q: '👍' },
    ]);
  });

  test('renders server mood groups inside the search field and supports drag scrolling', async () => {
    window.addEventListener('tg-fetch-emoji-groups', () => {
      window.dispatchEvent(new CustomEvent('tg-emoji-groups-ready', {
        detail: {
          groups: [
            { title: 'Like', iconEmojiId: '1', emoticons: ['👍', '👎'] },
            { title: 'Party', iconEmojiId: '2', emoticons: ['🎉'] },
            { title: 'Wave', iconEmojiId: '3', emoticons: ['👋'] },
            { title: 'Happy', iconEmojiId: '4', emoticons: ['😀'] },
          ],
        },
      }));
    }, { once: true });
    const c = mountPicker();
    try {
      await new Promise((r) => setTimeout(r, 80));
      const search = c.querySelector('.picker-search') as HTMLElement;
      const strip = search.querySelector('.picker-quick-row') as HTMLElement;
      expect(strip).not.toBeNull();
      expect(search.classList.contains('has-mood-strip')).toBe(true);
      const buttons = Array.from(strip.querySelectorAll('.picker-quick-btn')) as HTMLElement[];
      expect(buttons.map((b) => b.textContent)).toEqual(['👍', '🎉', '👋', '😀']);
      expect(buttons.map((b) => b.getAttribute('title'))).toEqual(['Like', 'Party', 'Wave', 'Happy']);

      Object.defineProperty(strip, 'scrollWidth', { value: 500, configurable: true });
      Object.defineProperty(strip, 'clientWidth', { value: 140, configurable: true });
      Object.defineProperty(strip, 'scrollLeft', { value: 0, writable: true, configurable: true });
      strip.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 200, button: 0 } as any));
      expect(strip.classList.contains('dragging')).toBe(true);
      window.dispatchEvent(new MouseEvent('pointermove', { clientX: 150 } as any));
      expect(strip.scrollLeft).toBe(50);
      window.dispatchEvent(new MouseEvent('pointerup', {} as any));
      expect(strip.classList.contains('dragging')).toBe(false);
      await new Promise((r) => setTimeout(r, 30));
      expect(c.querySelector('.picker-search-back')).not.toBeNull();
      expect(c.querySelector('.picker-search-focus')).toBeNull();

      (c.querySelector('.picker-search-back') as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 30));
      expect(strip.scrollLeft).toBe(0);
      expect(c.querySelector('.picker-search-back')).toBeNull();
      expect(c.querySelector('.picker-search-focus')).not.toBeNull();
      expect(search.classList.contains('has-mood-strip')).toBe(true);
    } finally {
      c.remove();
    }
  });

  test('clicking a mood filters emojis by its emoticons and toggles off', async () => {
    window.addEventListener('tg-fetch-emoji-groups', () => {
      window.dispatchEvent(new CustomEvent('tg-emoji-groups-ready', {
        detail: {
          groups: [
            { title: 'Like', iconEmojiId: '1', emoticons: ['👍', '👎'] },
            { title: 'Party', iconEmojiId: '2', emoticons: ['🎉'] },
          ],
        },
      }));
    }, { once: true });
    const c = mountPicker();
    try {
      await new Promise((r) => setTimeout(r, 80));
      const like = c.querySelector('.picker-quick-btn[title="Like"]') as HTMLElement;
      expect(like).not.toBeNull();
      like.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 60));
      expect(like.getAttribute('aria-pressed')).toBe('true');
      expect(c.querySelector('.picker-search-back')).not.toBeNull();
      expect(c.querySelector('.picker-search-focus')).toBeNull();
      const panel = c.querySelector('.panel[data-panel="emoji"]') as HTMLElement;
      expect(panel.textContent).toContain('Like');
      const glyphs = Array.from(panel.querySelectorAll('.emoji-btn-cell')).map((el) => (el.textContent || '').trim());
      expect(glyphs).toEqual(['👍', '👎']);

      (c.querySelector('.picker-search-back') as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 60));
      expect((c.querySelector('.picker-quick-btn[title="Like"]') as HTMLElement).getAttribute('aria-pressed')).toBe('false');
      expect(c.querySelector('.picker-search-back')).toBeNull();
      expect(c.querySelector('.picker-search-focus')).not.toBeNull();
      expect(panel.querySelectorAll('.emoji-btn-cell').length).toBeGreaterThan(0);

      (c.querySelector('.picker-quick-btn[title="Like"]') as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 60));
      expect((c.querySelector('.picker-quick-btn[title="Like"]') as HTMLElement).getAttribute('aria-pressed')).toBe('true');
      (c.querySelector('.picker-quick-btn[title="Like"]') as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 60));
      expect((c.querySelector('.picker-quick-btn[title="Like"]') as HTMLElement).getAttribute('aria-pressed')).toBe('false');
    } finally {
      c.remove();
    }
  });

  test('clicking a mood on GIF tab runs a GIF search with its first emoticon', async () => {
    window.addEventListener('tg-fetch-emoji-groups', () => {
      window.dispatchEvent(new CustomEvent('tg-emoji-groups-ready', {
        detail: { groups: [{ title: 'Party', iconEmojiId: '2', emoticons: ['🎉', '🥳'] }] },
      }));
    }, { once: true });
    window.addEventListener('tg-fetch-saved-gifs', () => {
      window.dispatchEvent(new CustomEvent('tg-saved-gifs-ready', { detail: { documents: [] } }));
    }, { once: true });
    const queries: string[] = [];
    const onSearch = (e: Event) => {
      const d = (e as CustomEvent).detail || {};
      queries.push(String(d.q || ''));
      window.dispatchEvent(new CustomEvent('tg-gif-search-ready', {
        detail: { q: d.q, offset: d.offset, requestId: d.requestId, documents: [], nextOffset: '', hasMore: false },
      }));
    };
    window.addEventListener('tg-search-gifs', onSearch);
    const c = mountPicker();
    try {
      await new Promise((r) => setTimeout(r, 80));
      (c.querySelector('.ptab[data-tab="gif"]') as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 80));
      const party = c.querySelector('.picker-quick-btn[title="Party"]') as HTMLElement;
      expect(party).not.toBeNull();
      party.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 350));
      expect((c.querySelector('.picker-search input') as HTMLInputElement).value).toBe('🎉');
      expect(queries).toContain('🎉');
      expect(party.getAttribute('aria-pressed')).toBe('true');
    } finally {
      window.removeEventListener('tg-search-gifs', onSearch);
      c.remove();
    }
  });
});
