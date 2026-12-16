/**
 * @jest-environment jsdom
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render } from '@ton-ai/atom';
import { useState } from '@ton-ai/atom/hooks';
import { reducer, defaultState } from '../dist/state.js';
import { StoriesRail } from '../dist/components/stories-rail.js';
import { storiesFromAllStories } from '../dist/components/stories-utils.js';

const RAW = {
  _: 'stories.allStories',
  peer_stories: [
    {
      _: 'peerStories',
      peer: { _: 'peerUser', user_id: 111 },
      max_read_id: 0,
      stories: [
        {
          _: 'storyItem',
          id: 3,
          date: 300,
          media: { _: 'messageMediaPhoto', photo: { id: 'p1', sizes: [{ _: 'photoSize', type: 'x', w: 800, h: 1200, size: 1000 }] } },
        },
        {
          _: 'storyItem',
          id: 7,
          date: 700,
          media: { _: 'messageMediaDocument', document: { id: 'd1', mime_type: 'video/mp4', size: 5000, attributes: [{ _: 'documentAttributeVideo', duration: 9 }] } },
        },
      ],
    },
  ],
  users: [{ id: 111, first_name: 'Anna', last_name: 'Sokolova', access_hash: 4242 }],
  chats: [],
};

function h(type: any, props: Record<string, any> = {}, ...children: any[]): any {
  return { type, props: { ...props }, children: children.flat(), key: (props as any)?.key ?? null };
}

function mountRail(raw: any = RAW, extraProps: Record<string, any> = {}) {
  const entries = storiesFromAllStories(raw, '');
  let state = reducer(defaultState(), { type: 'SET_STORIES', stories: entries });
  const dispatchRef: { current: ((action: any) => void) | null } = { current: null };
  const actionsRef: { current: any[] } = { current: [] };
  const container = document.createElement('div');
  document.body.appendChild(container);
  function Probe() {
    const [st, setSt] = useState(state);
    const dispatch = (action: any) => {
      actionsRef.current.push(action);
      dispatchRef.current = dispatch;
      setSt((prev: any) => reducer(prev, action));
    };
    dispatchRef.current = dispatch;
    return h(StoriesRail as any, { state: st, dispatch, ...extraProps });
  }
  render(Probe, container);
  return { container, dispatchRef, actionsRef };
}

async function expandRail(container: HTMLElement) {
  const compact = container.querySelector('.StoriesRail__compact') as HTMLElement | null;
  if (compact) {
    compact.click();
    await new Promise((r) => setTimeout(r, 30));
  }
}

describe('StoriesRail loading ring', () => {
  test('no loading ring when the viewer is closed', async () => {
    const { container } = mountRail();
    await new Promise((r) => setTimeout(r, 50));
    await expandRail(container);
    expect(container.querySelector('.StoriesRail__ring_loading')).toBeNull();
    expect(container.querySelector('.StoriesRail__spinner')).toBeNull();
    container.remove();
  });

  test('video story shows the loading ring while the rail pending flag is set', async () => {
    const { container, dispatchRef } = mountRail();
    await new Promise((r) => setTimeout(r, 50));
    await expandRail(container);
    dispatchRef.current!({ type: 'SET_STORY_VIEWER', viewer: { peerKey: 'user_111', index: 1 } });
    dispatchRef.current!({ type: 'SET_STORY_MEDIA_PENDING', key: 'story:user_111:7', pending: true });
    await new Promise((r) => setTimeout(r, 50));
    expect(container.querySelector('.StoriesRail__ring_loading')).not.toBeNull();
    expect(container.querySelector('.StoriesRail__spinner')).not.toBeNull();
    dispatchRef.current!({ type: 'SET_STORY_MEDIA_PENDING', key: 'story:user_111:7', pending: false });
    await new Promise((r) => setTimeout(r, 50));
    expect(container.querySelector('.StoriesRail__ring_loading')).toBeNull();
    expect(container.querySelector('.StoriesRail__spinner')).toBeNull();
    container.remove();
  });

  test('hidden peers are not rendered in the rail', async () => {
    const raw = {
      _: 'stories.allStories',
      peer_stories: [
        { _: 'peerStories', peer: { _: 'peerUser', user_id: 111 }, stories: RAW.peer_stories[0].stories },
        { _: 'peerStories', peer: { _: 'peerUser', user_id: 222 }, hidden: true, stories: [{ _: 'storyItem', id: 9, date: 900, media: { _: 'messageMediaPhoto', photo: { id: 'p9', sizes: [] } } }] },
      ],
      users: [...RAW.users, { id: 222, first_name: 'HiddenUser', access_hash: 1 }],
      chats: [],
    };
    const { container } = mountRail(raw);
    await new Promise((r) => setTimeout(r, 50));
    await expandRail(container);
    expect(container.querySelector('[data-story-peer="user_111"]')).not.toBeNull();
    expect(container.querySelector('[data-story-peer="user_222"]')).toBeNull();
    container.remove();
  });

  test('starts as a compact stack with the total story count', async () => {
    const raw = JSON.parse(JSON.stringify(RAW));
    for (let i = 0; i < 3; i += 1) {
      raw.peer_stories.push({
        _: 'peerStories',
        peer: { _: 'peerUser', user_id: 200 + i },
        max_read_id: 0,
        stories: [{ _: 'storyItem', id: 1, date: 100, media: { _: 'messageMediaPhoto', photo: { id: `p${i}`, sizes: [] } } }],
      });
      raw.users.push({ id: 200 + i, first_name: `User${i}`, access_hash: 1 });
    }
    const { container } = mountRail(raw);
    await new Promise((r) => setTimeout(r, 50));
    expect(container.querySelector('.StoriesRail__list')).toBeNull();
    const compact = container.querySelector('.StoriesRail__compact') as HTMLElement;
    expect(compact).not.toBeNull();
    expect(compact.getAttribute('aria-expanded')).toBe('false');
    expect(container.querySelectorAll('.StoriesRail__compactRing')).toHaveLength(3);
    expect(container.querySelector('.StoriesRail__compactLabel')?.textContent).toBe('5 stories');
    expect(compact.getAttribute('aria-label')).toBe('5 stories');
    expect(container.querySelector('.StoriesRail__compactRing_unseen')).not.toBeNull();
    container.remove();
  });

  test('clicking compact expands the full rail and collapse hides it again', async () => {
    const { container } = mountRail();
    await new Promise((r) => setTimeout(r, 50));
    const compact = container.querySelector('.StoriesRail__compact') as HTMLElement;
    compact.click();
    await new Promise((r) => setTimeout(r, 30));
    expect(container.querySelector('.StoriesRail__list')).not.toBeNull();
    expect(container.querySelector('.StoriesRail__compact')).toBeNull();
    expect(container.querySelector('.StoriesRail__title')?.textContent).toBe('2 stories');
    expect(container.querySelectorAll('[data-story-peer]')).toHaveLength(1);
    const collapse = container.querySelector('.StoriesRail__collapse') as HTMLElement;
    expect(collapse.getAttribute('aria-label')).toBe('Collapse stories');
    collapse.click();
    await new Promise((r) => setTimeout(r, 30));
    expect(container.querySelector('.StoriesRail__compact')).not.toBeNull();
    expect(container.querySelector('.StoriesRail__list')).toBeNull();
    container.remove();
  });

  test('wheel over the compact block does not hijack page scroll', async () => {
    const { container } = mountRail();
    await new Promise((r) => setTimeout(r, 50));
    const compact = container.querySelector('.StoriesRail__compact') as HTMLElement;
    const wheel: any = new Event('wheel', { bubbles: true, cancelable: true });
    wheel.deltaX = 0;
    wheel.deltaY = 120;
    wheel.deltaMode = 0;
    compact.dispatchEvent(wheel);
    await new Promise((r) => setTimeout(r, 30));
    expect(wheel.defaultPrevented).toBe(false);
    expect(container.querySelector('.StoriesRail__list')).toBeNull();
    container.remove();
  });

  test('swipe drag scrolls the expanded rail and suppresses the click after dragging', async () => {
    const { container, actionsRef } = mountRail();
    await new Promise((r) => setTimeout(r, 50));
    await expandRail(container);
    const list = container.querySelector('.StoriesRail__list') as HTMLElement;
    const scroller = list.parentElement as HTMLElement;
    Object.defineProperty(scroller, 'scrollWidth', { value: 600, configurable: true });
    Object.defineProperty(scroller, 'clientWidth', { value: 200, configurable: true });
    Object.defineProperty(scroller, 'scrollLeft', { value: 0, writable: true, configurable: true });
    list.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 200, button: 0 } as any));
    expect(list.classList.contains('dragging')).toBe(true);
    window.dispatchEvent(new MouseEvent('pointermove', { clientX: 120 } as any));
    expect(scroller.scrollLeft).toBe(80);
    window.dispatchEvent(new MouseEvent('pointerup', {} as any));
    expect(list.classList.contains('dragging')).toBe(false);
    const button = container.querySelector('[data-story-peer="user_111"]') as HTMLElement;
    button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(actionsRef.current.some((a) => a.type === 'SET_STORY_VIEWER')).toBe(false);
    button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(actionsRef.current.some((a) => a.type === 'SET_STORY_VIEWER')).toBe(true);
    container.remove();
  });

  test('vertical wheel inside the expanded block scrolls the rail horizontally', async () => {
    const { container } = mountRail();
    await new Promise((r) => setTimeout(r, 50));
    await expandRail(container);
    const list = container.querySelector('.StoriesRail__list') as HTMLElement;
    expect(list).not.toBeNull();
    const scroller = list.parentElement as HTMLElement;
    expect(scroller).not.toBeNull();
    Object.defineProperty(scroller, 'scrollWidth', { value: 600, configurable: true });
    Object.defineProperty(scroller, 'clientWidth', { value: 200, configurable: true });
    Object.defineProperty(scroller, 'scrollLeft', { value: 0, writable: true, configurable: true });
    const wheel: any = new Event('wheel', { bubbles: true, cancelable: true });
    wheel.deltaX = 0;
    wheel.deltaY = 120;
    wheel.deltaMode = 0;
    list.dispatchEvent(wheel);
    await new Promise((r) => setTimeout(r, 30));
    expect(scroller.scrollLeft).toBe(120);
    expect(wheel.defaultPrevented).toBe(true);
    const horizontal: any = new Event('wheel', { bubbles: true, cancelable: true });
    horizontal.deltaX = 500;
    horizontal.deltaY = 10;
    horizontal.deltaMode = 0;
    list.dispatchEvent(horizontal);
    expect(scroller.scrollLeft).toBe(400);
    expect(horizontal.defaultPrevented).toBe(true);
    container.remove();
  });

  test('hovering a rail avatar prefetches the first unseen photo', async () => {
    const seen: any[] = [];
    const onPhoto = (e: Event) => seen.push((e as CustomEvent).detail);
    window.addEventListener('tg-download-photo', onPhoto);
    const { container } = mountRail();
    await new Promise((r) => setTimeout(r, 50));
    await expandRail(container);
    const button = container.querySelector('[data-story-peer="user_111"]') as HTMLElement;
    expect(button).not.toBeNull();
    button.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 30));
    const req = seen.find((d) => d && d.messageId === 'story:user_111:3');
    expect(req).toBeTruthy();
    expect(req.priority).toBe(16);
    window.removeEventListener('tg-download-photo', onPhoto);
    container.remove();
  });

  test('rail uses the shared custom scrollbar thumb without a native scrollbar', async () => {
    const css = readFileSync(join(__dirname, '..', 'src', 'styles.css'), 'utf8');
    expect(css).toContain('.CustomScrollbar-thumb_horizontal {');
    expect(css).not.toMatch(/\.StoriesRail__list \{[^}]*scrollbar-width: thin/);
    const { container } = mountRail();
    await new Promise((r) => setTimeout(r, 50));
    await expandRail(container);
    const list = container.querySelector('.StoriesRail__list') as HTMLElement;
    const scroller = list.parentElement as HTMLElement;
    const thumb = container.querySelector('.CustomScrollbar-thumb') as HTMLElement;
    expect(thumb).not.toBeNull();
    expect(thumb.className).toContain('CustomScrollbar-thumb_horizontal');
    Object.defineProperty(scroller, 'scrollWidth', { value: 600, configurable: true });
    Object.defineProperty(scroller, 'clientWidth', { value: 200, configurable: true });
    Object.defineProperty(scroller, 'scrollLeft', { value: 200, writable: true, configurable: true });
    scroller.dispatchEvent(new Event('scroll'));
    await new Promise((r) => setTimeout(r, 30));
    expect(thumb.style.display).toBe('block');
    expect(parseFloat(thumb.style.width)).toBeGreaterThan(60);
    expect(parseFloat(thumb.style.left)).toBeGreaterThan(50);
    container.remove();
  });

  test('hovering a rail avatar warms the first unseen video stream', async () => {
    const fetchCalls: any[] = [];
    const originalFetch = (globalThis as any).fetch;
    (globalThis as any).fetch = jest.fn(async (...args: any[]) => {
      fetchCalls.push(args);
      return {
        ok: true,
        body: {
          getReader: () => ({
            read: async () => ({ done: true, value: undefined }),
            cancel: async () => {},
          }),
        },
      };
    });
    try {
      const raw = {
        _: 'stories.allStories',
        peer_stories: [{
          _: 'peerStories',
          peer: { _: 'peerUser', user_id: 111 },
          max_read_id: 3,
          stories: [
            { _: 'storyItem', id: 3, date: 300, media: { _: 'messageMediaPhoto', photo: { id: 'p1', sizes: [] } } },
            { _: 'storyItem', id: 7, date: 700, media: { _: 'messageMediaDocument', document: { id: 'd7', mime_type: 'video/mp4', size: 4000000, attributes: [{ _: 'documentAttributeVideo', duration: 9 }] } } },
          ],
        }],
        users: [{ id: 111, first_name: 'Anna', access_hash: 4242 }],
        chats: [],
      };
      const { container } = mountRail(raw, { storyVideoStreamUrl: () => '/media/stream/rail-warm-token' });
      await new Promise((r) => setTimeout(r, 50));
      await expandRail(container);
      const button = container.querySelector('[data-story-peer="user_111"]') as HTMLElement;
      expect(button).not.toBeNull();
      button.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 30));
      const warm = fetchCalls.find((args) => args[0] === '/media/stream/rail-warm-token');
      expect(warm).toBeTruthy();
      expect(warm[1]).toEqual({ headers: { Range: 'bytes=0-' } });
      container.remove();
    } finally {
      if (originalFetch === undefined) delete (globalThis as any).fetch;
      else (globalThis as any).fetch = originalFetch;
    }
  });

  test('photo story shows the loading ring until the photo url arrives', async () => {
    const { container, dispatchRef } = mountRail();
    await new Promise((r) => setTimeout(r, 50));
    await expandRail(container);
    dispatchRef.current!({ type: 'SET_STORY_VIEWER', viewer: { peerKey: 'user_111', index: 0 } });
    await new Promise((r) => setTimeout(r, 50));
    expect(container.querySelector('.StoriesRail__ring_loading')).not.toBeNull();
    dispatchRef.current!({ type: 'UPDATE_MESSAGE_PHOTO', messageId: 'story:user_111:3', sizeType: 'x', url: 'blob:story-photo' });
    await new Promise((r) => setTimeout(r, 50));
    expect(container.querySelector('.StoriesRail__ring_loading')).toBeNull();
    container.remove();
  });
});

describe('StoriesRail live', () => {
  test('a live story shows the LIVE badge on the ring', async () => {
    const raw = {
      _: 'stories.allStories',
      peer_stories: [
        {
          _: 'peerStories',
          peer: { _: 'peerUser', user_id: 333 },
          max_read_id: 0,
          stories: [{ _: 'storyItemSkipped', id: 11, date: 1100, expire_date: 9999, live: true }],
        },
      ],
      users: [{ id: 333, first_name: 'Live', access_hash: 5 }],
      chats: [],
    };
    const { container } = mountRail(raw);
    await new Promise((r) => setTimeout(r, 50));
    await expandRail(container);
    expect(container.querySelector('.StoriesRail__live')?.textContent).toBe('LIVE');
    container.remove();
  });
});

describe('StoriesRail create', () => {
  test('the plus on my story sends the chosen file', async () => {
    const raw = {
      _: 'stories.allStories',
      peer_stories: [
        {
          _: 'peerStories',
          peer: { _: 'peerUser', user_id: 111 },
          max_read_id: 0,
          stories: [
            { _: 'storyItem', id: 3, date: 300, out: true, media: { _: 'messageMediaPhoto', photo: { id: 'p1', sizes: [{ _: 'photoSize', type: 'x', w: 800, h: 1200, size: 1000 }] } } },
          ],
        },
      ],
      users: [{ id: 111, first_name: 'Anna', access_hash: 4242 }],
      chats: [],
    };
    const sent: File[] = [];
    const { container } = mountRail(raw, { sendStory: async (file: File) => { sent.push(file); } });
    await new Promise((r) => setTimeout(r, 50));
    await expandRail(container);
    expect(container.querySelector('.StoriesRail__add')).not.toBeNull();
    const input = container.querySelector('.StoriesRail__file') as HTMLInputElement;
    expect(input).not.toBeNull();
    const file = new File([new Uint8Array([1, 2, 3])], 'story.jpg', { type: 'image/jpeg' });
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 30));
    expect(sent).toEqual([file]);
    container.remove();
  });
});
