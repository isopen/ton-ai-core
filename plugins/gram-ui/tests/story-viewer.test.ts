/**
 * @jest-environment jsdom
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render } from '@ton-ai/atom';
import { useState } from '@ton-ai/atom/hooks';
import { reducer, defaultState } from '../dist/state.js';
import { StoryViewer } from '../dist/components/story-viewer.js';
import { Shimmer } from '../dist/primitives/shimmer.js';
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
          media: { _: 'messageMediaPhoto', photo: { id: 'p1', sizes: [{ _: 'photoSize', type: 'x', w: 800, h: 1200, size: 1000 }, { _: 'photoSize', type: 'm', w: 320, h: 480, size: 200 }] } },
        },
        {
          _: 'storyItem',
          id: 7,
          date: 700,
          media: { _: 'messageMediaDocument', document: { id: 'd1', mime_type: 'video/mp4', size: 5000, thumbs: [{ type: 'w', w: 320, h: 180 }], attributes: [{ _: 'documentAttributeVideo', duration: 9 }] } },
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

function mountViewer(initialIndex: number, callbacks: any = {}, minFirst = false) {
  const raw = minFirst ? JSON.parse(JSON.stringify(RAW)) : RAW;
  if (minFirst) raw.peer_stories[0].stories[0].min = true;
  const entries = storiesFromAllStories(raw, '');
  let state = reducer(defaultState(), { type: 'SET_STORIES', stories: entries });
  state = reducer(state, { type: 'SET_STORY_VIEWER', viewer: { peerKey: 'user_111', index: initialIndex } });
  const dispatchRef: { current: ((action: any) => void) | null } = { current: null };
  const stateRef: { current: any } = { current: state };
  const container = document.createElement('div');
  document.body.appendChild(container);
  function Probe() {
    const [st, setSt] = useState(state);
    const dispatch = (action: any) => {
      dispatchRef.current = dispatch;
      setSt((prev: any) => reducer(prev, action));
    };
    dispatchRef.current = dispatch;
    stateRef.current = st;
    return h(StoryViewer as any, { state: st, dispatch, callbacks });
  }
  render(Probe, container);
  return { container, dispatchRef, stateRef };
}

function mountViewerRaw(raw: any, initialIndex: number, callbacks: any = {}) {
  const entries = storiesFromAllStories(raw, '');
  let state = reducer(defaultState(), { type: 'SET_STORIES', stories: entries });
  state = reducer(state, { type: 'SET_STORY_VIEWER', viewer: { peerKey: 'user_111', index: initialIndex } });
  const dispatchRef: { current: ((action: any) => void) | null } = { current: null };
  const stateRef: { current: any } = { current: state };
  const container = document.createElement('div');
  document.body.appendChild(container);
  function Probe() {
    const [st, setSt] = useState(state);
    const dispatch = (action: any) => {
      dispatchRef.current = dispatch;
      setSt((prev: any) => reducer(prev, action));
    };
    dispatchRef.current = dispatch;
    stateRef.current = st;
    return h(StoryViewer as any, { state: st, dispatch, callbacks });
  }
  render(Probe, container);
  return { container, dispatchRef, stateRef };
}

function fillRatio(container: HTMLElement, segIndex: number): number {
  const fills = container.querySelectorAll('.StoryViewer__fill');
  const el = fills[segIndex];
  if (!el) return -1;
  const m = /scaleX\(([\d.]+)\)/.exec(el.getAttribute('style') || '');
  return m ? parseFloat(m[1]) : -1;
}

describe('StoryViewer media requests', () => {
  test('photo story requests the photo download under the story key and renders the url', async () => {
    const seen: any[] = [];
    const thumbs: any[] = [];
    const onPhoto = (e: Event) => seen.push((e as CustomEvent).detail);
    const onThumb = (e: Event) => thumbs.push((e as CustomEvent).detail);
    window.addEventListener('tg-download-photo', onPhoto);
    window.addEventListener('tg-download-document-thumb', onThumb);
    const { container, dispatchRef } = mountViewer(0);
    await new Promise((r) => setTimeout(r, 50));
    const req = seen.find((d) => d && d.messageId === 'story:user_111:3');
    expect(req).toBeTruthy();
    expect(typeof req.sizeType).toBe('string');
    expect(req.priority).toBe(32);
    expect(thumbs.find((d) => d && d.messageId === 'story:user_111:7')).toBeTruthy();
    dispatchRef.current!({ type: 'UPDATE_MESSAGE_PHOTO', messageId: 'story:user_111:3', sizeType: req.sizeType, url: 'blob:story-photo' });
    await new Promise((r) => setTimeout(r, 50));
    const img = container.querySelector('img.StoryViewer__media');
    expect(img).not.toBeNull();
    expect(img!.getAttribute('src')).toBe('blob:story-photo');
    window.removeEventListener('tg-download-photo', onPhoto);
    window.removeEventListener('tg-download-document-thumb', onThumb);
    container.remove();
  });

  test('photo story requests the photo download after opening from closed state', async () => {
    const seen: any[] = [];
    const onPhoto = (e: Event) => seen.push((e as CustomEvent).detail);
    window.addEventListener('tg-download-photo', onPhoto);
    const entries = storiesFromAllStories(RAW, '');
    let state = reducer(defaultState(), { type: 'SET_STORIES', stories: entries });
    const dispatchRef: { current: ((action: any) => void) | null } = { current: null };
    const container = document.createElement('div');
    document.body.appendChild(container);
    function Probe() {
      const [st, setSt] = useState(state);
      const dispatch = (action: any) => {
        setSt((prev: any) => reducer(prev, action));
      };
      dispatchRef.current = dispatch;
      return h(StoryViewer as any, { state: st, dispatch, callbacks: {} });
    }
    render(Probe, container);
    await new Promise((r) => setTimeout(r, 50));
    expect(container.querySelector('.StoryViewer')).toBeNull();
    dispatchRef.current!({ type: 'SET_STORY_VIEWER', viewer: { peerKey: 'user_111', index: 0 } });
    await new Promise((r) => setTimeout(r, 50));
    expect(container.querySelector('.StoryViewer')).not.toBeNull();
    const req = seen.find((d) => d && d.messageId === 'story:user_111:3');
    expect(req).toBeTruthy();
    window.removeEventListener('tg-download-photo', onPhoto);
    container.remove();
  });

  test('min story triggers a one-time full peer stories refresh on open', async () => {
    const calls: any[] = [];
    const callbacks = {
      refreshPeerStories: async (peer: any) => {
        calls.push(peer);
      },
    };
    const { container } = mountViewer(0, callbacks, true);
    await new Promise((r) => setTimeout(r, 50));
    expect(calls.length).toBe(1);
    expect(calls[0].id).toBe('111');
    container.remove();
  });

  test('full story does not trigger peer stories refresh', async () => {
    const calls: any[] = [];
    const callbacks = {
      refreshPeerStories: async (peer: any) => {
        calls.push(peer);
      },
    };
    const { container } = mountViewer(0, callbacks, false);
    await new Promise((r) => setTimeout(r, 50));
    expect(calls.length).toBe(0);
    container.remove();
  });

  test('unsupported video codec result shows the placeholder instead of a video element', async () => {
    const callbacks = {
      downloadStoryMedia: async () => ({ unsupported: true, codec: 'hvc1' }),
    };
    const { container } = mountViewer(1, callbacks);
    await new Promise((r) => setTimeout(r, 80));
    expect(container.querySelector('video.StoryViewer__media')).toBeNull();
    expect(container.querySelector('.StoryViewer__placeholder')).not.toBeNull();
    container.remove();
  });

  test('video story requests the document download under the story key and renders the video', async () => {
    const seen: any[] = [];
    const thumbSeen: any[] = [];
    const onDoc = (e: Event) => seen.push((e as CustomEvent).detail);
    const onThumb = (e: Event) => thumbSeen.push((e as CustomEvent).detail);
    window.addEventListener('tg-download-document', onDoc);
    window.addEventListener('tg-download-document-thumb', onThumb);
    const { container, dispatchRef } = mountViewer(1);
    await new Promise((r) => setTimeout(r, 50));
    const req = seen.find((d) => d && d.messageId === 'story:user_111:7');
    expect(req).toBeTruthy();
    const thumbReq = thumbSeen.find((d) => d && d.messageId === 'story:user_111:7');
    expect(thumbReq).toBeTruthy();
    expect(thumbReq.thumbType).toBe('w');
    dispatchRef.current!({ type: 'UPDATE_MESSAGE_DOCUMENT', messageId: 'story:user_111:7', url: 'blob:story-video' });
    await new Promise((r) => setTimeout(r, 50));
    const video = container.querySelector('video.StoryViewer__media');
    expect(video).not.toBeNull();
    expect(video!.getAttribute('src')).toBe('blob:story-video');
    window.removeEventListener('tg-download-document', onDoc);
    window.removeEventListener('tg-download-document-thumb', onThumb);
    container.remove();
  });

  test('photo story progress does not start until the photo url arrives', async () => {
    const { container, dispatchRef } = mountViewer(0);
    await new Promise((r) => setTimeout(r, 350));
    expect(container.querySelector('.StoryViewer_is-buffering')).not.toBeNull();
    expect(fillRatio(container, 0)).toBe(0);
    dispatchRef.current!({ type: 'UPDATE_MESSAGE_PHOTO', messageId: 'story:user_111:3', sizeType: 'x', url: 'blob:story-photo' });
    await new Promise((r) => setTimeout(r, 350));
    expect(container.querySelector('.StoryViewer_is-buffering')).toBeNull();
    expect(fillRatio(container, 0)).toBeGreaterThan(0);
    container.remove();
  });

  test('video story stays buffering with sound on until canplay, then starts progress', async () => {
    const { container, dispatchRef } = mountViewer(1);
    await new Promise((r) => setTimeout(r, 80));
    dispatchRef.current!({ type: 'UPDATE_MESSAGE_DOCUMENT', messageId: 'story:user_111:7', url: 'blob:story-video' });
    await new Promise((r) => setTimeout(r, 80));
    const video = container.querySelector('video.StoryViewer__media') as HTMLVideoElement | null;
    expect(video).not.toBeNull();
    expect(video!.muted).toBe(false);
    expect(video!.hasAttribute('muted')).toBe(false);
    await new Promise((r) => setTimeout(r, 350));
    expect(container.querySelector('.StoryViewer_is-buffering')).not.toBeNull();
    expect(fillRatio(container, 1)).toBe(0);
    video!.dispatchEvent(new Event('canplay'));
    video!.dispatchEvent(new Event('loadeddata'));
    await new Promise((r) => setTimeout(r, 350));
    expect(container.querySelector('.StoryViewer_is-buffering')).toBeNull();
    expect(fillRatio(container, 1)).toBeGreaterThan(0);
    container.remove();
  });

  test('video already able to play clears buffering from readyState without a canplay event', async () => {
    const { container, dispatchRef } = mountViewer(1);
    await new Promise((r) => setTimeout(r, 80));
    dispatchRef.current!({ type: 'UPDATE_MESSAGE_DOCUMENT', messageId: 'story:user_111:7', url: 'blob:story-video' });
    await new Promise((r) => setTimeout(r, 80));
    const video = container.querySelector('video.StoryViewer__media') as HTMLVideoElement | null;
    expect(video).not.toBeNull();
    expect(container.querySelector('.StoryViewer_is-buffering')).not.toBeNull();
    Object.defineProperty(video!, 'readyState', { value: 4, configurable: true });
    await new Promise((r) => setTimeout(r, 400));
    expect(container.querySelector('.StoryViewer_is-buffering')).toBeNull();
    container.remove();
  });

  test('video download failure with failed refresh ends in the placeholder instead of eternal buffering', async () => {
    const callbacks = {
      downloadStoryMedia: async () => { throw new Error('download failed'); },
      refreshStoryMedia: async () => { throw new Error('refresh failed'); },
    };
    const { container } = mountViewer(1, callbacks);
    await new Promise((r) => setTimeout(r, 120));
    expect(container.querySelector('.StoryViewer_is-buffering')).toBeNull();
    expect(container.querySelector('video.StoryViewer__media')).toBeNull();
    expect(container.querySelector('.StoryViewer__placeholder')).not.toBeNull();
    container.remove();
  });

  test('video download marks the rail pending flag and clears it when settled', async () => {
    const callbacks = {
      downloadStoryMedia: async () => ({ unsupported: true, codec: 'hvc1' }),
    };
    const { container, stateRef } = mountViewer(1, callbacks);
    await new Promise((r) => setTimeout(r, 120));
    expect(stateRef.current.storyMediaPending['story:user_111:7']).toBeUndefined();
    expect(container.querySelector('.StoryViewer__placeholder')).not.toBeNull();
    container.remove();
  });

  test('horizontal swipe navigates between stories', async () => {
    const { container, stateRef } = mountViewer(0);
    await new Promise((r) => setTimeout(r, 50));
    const stage = container.querySelector('.StoryViewer__stage') as HTMLElement;
    stage.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 240, clientY: 300 }));
    stage.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 120, clientY: 305 }));
    await new Promise((r) => setTimeout(r, 30));
    expect(stateRef.current.storyViewer.index).toBe(1);
    stage.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 120, clientY: 300 }));
    stage.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 240, clientY: 305 }));
    await new Promise((r) => setTimeout(r, 30));
    expect(stateRef.current.storyViewer.index).toBe(0);
    container.remove();
  });

  test('tap zones navigate on pointerup and the following click does not navigate twice', async () => {
    const { container, stateRef } = mountViewer(0);
    await new Promise((r) => setTimeout(r, 50));
    const tap = (selector: string) => {
      const el = container.querySelector(selector) as HTMLElement;
      expect(el).not.toBeNull();
      el.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 300, clientY: 300 }));
      el.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 300, clientY: 300 }));
      return el;
    };
    const nextButton = tap('.StoryViewer__tap_next');
    await new Promise((r) => setTimeout(r, 30));
    expect(stateRef.current.storyViewer).toEqual({ peerKey: 'user_111', index: 1 });
    nextButton.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 30));
    expect(stateRef.current.storyViewer).toEqual({ peerKey: 'user_111', index: 1 });
    tap('.StoryViewer__tap_prev');
    await new Promise((r) => setTimeout(r, 30));
    expect(stateRef.current.storyViewer).toEqual({ peerKey: 'user_111', index: 0 });
    container.remove();
  });

  test('switching forward does not paint the previous slide progress on the new segment', async () => {
    const photo = (id: number) => ({ _: 'messageMediaPhoto', photo: { id: 'p' + id, sizes: [{ _: 'photoSize', type: 'x', w: 800, h: 1200, size: 1000, url: 'blob:photo-' + id }] } });
    const raw = {
      _: 'stories.allStories',
      peer_stories: [{
        _: 'peerStories',
        peer: { _: 'peerUser', user_id: 111 },
        max_read_id: 0,
        stories: [
          { _: 'storyItem', id: 3, date: 300, media: photo(3) },
          { _: 'storyItem', id: 7, date: 700, media: photo(7) },
        ],
      }],
      users: [{ id: 111, first_name: 'Anna', access_hash: 1 }],
      chats: [],
    };
    const { container, stateRef } = mountViewerRaw(raw, 0);
    await new Promise((r) => setTimeout(r, 1200));
    expect(fillRatio(container, 0)).toBeGreaterThan(0.1);
    const next = container.querySelector('.StoryViewer__tap_next') as HTMLElement;
    next.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 300, clientY: 300 }));
    next.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 300, clientY: 300 }));
    expect(fillRatio(container, 1)).toBe(0);
    await new Promise((r) => setTimeout(r, 50));
    expect(stateRef.current.storyViewer).toEqual({ peerKey: 'user_111', index: 1 });
    expect(fillRatio(container, 0)).toBe(1);
    expect(fillRatio(container, 1)).toBeLessThan(0.1);
    container.remove();
  });

  test('prev moves to the previous slide of the same peer even after watching a while', async () => {
    const photo = (id: number) => ({ _: 'messageMediaPhoto', photo: { id: 'p' + id, sizes: [{ _: 'photoSize', type: 'x', w: 800, h: 1200, size: 1000, url: 'blob:photo-' + id }] } });
    const raw = {
      _: 'stories.allStories',
      peer_stories: [{
        _: 'peerStories',
        peer: { _: 'peerUser', user_id: 111 },
        max_read_id: 0,
        stories: [
          { _: 'storyItem', id: 3, date: 300, media: photo(3) },
          { _: 'storyItem', id: 7, date: 700, media: photo(7) },
        ],
      }],
      users: [{ id: 111, first_name: 'Anna', access_hash: 1 }],
      chats: [],
    };
    const { container, stateRef } = mountViewerRaw(raw, 1);
    await new Promise((r) => setTimeout(r, 1200));
    expect(stateRef.current.storyViewer).toEqual({ peerKey: 'user_111', index: 1 });
    const prev = container.querySelector('.StoryViewer__tap_prev') as HTMLElement;
    prev.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 60, clientY: 300 }));
    prev.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 60, clientY: 300 }));
    await new Promise((r) => setTimeout(r, 30));
    expect(stateRef.current.storyViewer).toEqual({ peerKey: 'user_111', index: 0 });
    container.remove();
  });

  test('holding and dragging on a photo story scrubs its progress without navigating', async () => {
    const photo = (id: number) => ({ _: 'messageMediaPhoto', photo: { id: 'p' + id, sizes: [{ _: 'photoSize', type: 'x', w: 800, h: 1200, size: 1000, url: 'blob:photo-' + id }] } });
    const raw = {
      _: 'stories.allStories',
      peer_stories: [{
        _: 'peerStories',
        peer: { _: 'peerUser', user_id: 111 },
        max_read_id: 0,
        stories: [
          { _: 'storyItem', id: 3, date: 300, media: photo(3) },
          { _: 'storyItem', id: 7, date: 700, media: photo(7) },
        ],
      }],
      users: [{ id: 111, first_name: 'Anna', access_hash: 1 }],
      chats: [],
    };
    const { container, stateRef } = mountViewerRaw(raw, 0);
    await new Promise((r) => setTimeout(r, 80));
    const stage = container.querySelector('.StoryViewer__stage') as any;
    stage.getBoundingClientRect = () => ({ width: 500, left: 0, top: 0, right: 500, bottom: 800, height: 800, x: 0, y: 0, toJSON: () => ({}) });
    stage.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 100, clientY: 300 }));
    await new Promise((r) => setTimeout(r, 250));
    stage.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 350, clientY: 300 }));
    stage.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 475, clientY: 300 }));
    await new Promise((r) => setTimeout(r, 30));
    expect(fillRatio(container, 0)).toBeGreaterThan(0.18);
    expect(fillRatio(container, 0)).toBeLessThan(0.45);
    stage.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 475, clientY: 300 }));
    await new Promise((r) => setTimeout(r, 50));
    expect(stateRef.current.storyViewer).toEqual({ peerKey: 'user_111', index: 0 });
    container.remove();
  });

  test('holding and dragging on a video story scrubs currentTime without navigating', async () => {
    const { container, dispatchRef, stateRef } = mountViewer(1);
    await new Promise((r) => setTimeout(r, 60));
    dispatchRef.current!({ type: 'UPDATE_MESSAGE_DOCUMENT', messageId: 'story:user_111:7', url: 'blob:story-video' });
    await new Promise((r) => setTimeout(r, 50));
    const video = container.querySelector('video.StoryViewer__media') as HTMLVideoElement;
    expect(video).not.toBeNull();
    video.dispatchEvent(new Event('canplay'));
    await new Promise((r) => setTimeout(r, 30));
    const stage = container.querySelector('.StoryViewer__stage') as any;
    stage.getBoundingClientRect = () => ({ width: 600, left: 0, top: 0, right: 600, bottom: 800, height: 800, x: 0, y: 0, toJSON: () => ({}) });
    stage.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 100, clientY: 300 }));
    await new Promise((r) => setTimeout(r, 250));
    stage.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 400, clientY: 300 }));
    stage.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 550, clientY: 300 }));
    await new Promise((r) => setTimeout(r, 30));
    expect(video.currentTime).toBeGreaterThan(1.5);
    expect(video.currentTime).toBeLessThan(4);
    stage.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 550, clientY: 300 }));
    await new Promise((r) => setTimeout(r, 50));
    expect(stateRef.current.storyViewer).toEqual({ peerKey: 'user_111', index: 1 });
    container.remove();
  });

  test('buffering photo keeps the viewer open with a loader until the photo arrives', async () => {
    const { container, dispatchRef } = mountViewer(0);
    await new Promise((r) => setTimeout(r, 50));
    expect(container.querySelector('.StoryViewer')).not.toBeNull();
    expect(container.querySelector('.StoryViewer_is-buffering')).not.toBeNull();
    expect(container.querySelector('.StoryViewer__placeholder .Shimmer')).not.toBeNull();
    expect(container.querySelector('.StoryViewer .Spinner')).toBeNull();
    dispatchRef.current!({ type: 'UPDATE_MESSAGE_PHOTO', messageId: 'story:user_111:3', sizeType: 'x', url: 'blob:story-photo' });
    await new Promise((r) => setTimeout(r, 50));
    expect(container.querySelector('.StoryViewer_is-buffering')).toBeNull();
    expect(container.querySelector('img.StoryViewer__media')).not.toBeNull();
    container.remove();
  });

  test('small thumb paints instantly as preview while the large photo still loads', async () => {
    const seen: any[] = [];
    const onPhoto = (e: Event) => seen.push((e as CustomEvent).detail);
    window.addEventListener('tg-download-photo', onPhoto);
    const raw = {
      _: 'stories.allStories',
      peer_stories: [{
        _: 'peerStories',
        peer: { _: 'peerUser', user_id: 111 },
        max_read_id: 0,
        stories: [{
          _: 'storyItem',
          id: 3,
          date: 300,
          media: { _: 'messageMediaPhoto', photo: { id: 'p1', sizes: [{ _: 'photoSize', type: 's', w: 160, h: 240, size: 4000 }, { _: 'photoSize', type: 'x', w: 800, h: 1200, size: 90000 }] } },
        }],
      }],
      users: [{ id: 111, first_name: 'Anna', access_hash: 1 }],
      chats: [],
    };
    const { container, dispatchRef } = mountViewerRaw(raw, 0);
    await new Promise((r) => setTimeout(r, 50));
    expect(seen.some((d) => d.messageId === 'story:user_111:3' && d.sizeType === 'x')).toBe(true);
    expect(seen.some((d) => d.messageId === 'story:user_111:3' && d.sizeType === 's')).toBe(true);
    dispatchRef.current!({ type: 'UPDATE_MESSAGE_PHOTO', messageId: 'story:user_111:3', sizeType: 's', url: 'blob:thumb' });
    await new Promise((r) => setTimeout(r, 50));
    const preview = container.querySelector('img.StoryViewer__preview');
    expect(preview).not.toBeNull();
    expect(preview!.getAttribute('src')).toBe('blob:thumb');
    expect(container.querySelector('.StoryViewer_is-buffering')).not.toBeNull();
    expect(container.querySelector('.StoryViewer .Shimmer')).not.toBeNull();
    expect(fillRatio(container, 0)).toBe(0);
    dispatchRef.current!({ type: 'UPDATE_MESSAGE_PHOTO', messageId: 'story:user_111:3', sizeType: 'x', url: 'blob:big' });
    await new Promise((r) => setTimeout(r, 50));
    expect(container.querySelector('.StoryViewer_is-buffering')).toBeNull();
    expect(container.querySelector('.StoryViewer .Shimmer')).toBeNull();
    expect(container.querySelector('img.StoryViewer__media:not(.StoryViewer__preview)')!.getAttribute('src')).toBe('blob:big');
    window.removeEventListener('tg-download-photo', onPhoto);
    container.remove();
  });

  test('next video slide stream is warmed with a range fetch for its first chunk', async () => {
    const fetchCalls: any[] = [];
    const originalFetch = (globalThis as any).fetch;
    (globalThis as any).fetch = jest.fn(async (...args: any[]) => {
      fetchCalls.push(args);
      return { ok: true, body: { cancel: async () => {} } };
    });
    try {
      const callbacks = { storyVideoStreamUrl: () => '/media/stream/token-next' };
      const { container } = mountViewer(0, callbacks);
      await new Promise((r) => setTimeout(r, 80));
      const warm = fetchCalls.find((args) => args[0] === '/media/stream/token-next');
      expect(warm).toBeTruthy();
      expect(warm[1]).toEqual({ headers: { Range: 'bytes=0-' } });
      container.remove();
    } finally {
      if (originalFetch === undefined) delete (globalThis as any).fetch;
      else (globalThis as any).fetch = originalFetch;
    }
  });

  test('buffering video shows only the shimmer wave overlay until canplay', async () => {
    const { container, dispatchRef } = mountViewer(1);
    await new Promise((r) => setTimeout(r, 50));
    dispatchRef.current!({ type: 'UPDATE_MESSAGE_DOCUMENT', messageId: 'story:user_111:7', url: 'blob:story-video' });
    await new Promise((r) => setTimeout(r, 50));
    expect(container.querySelector('.StoryViewer__buffering .Shimmer')).not.toBeNull();
    expect(container.querySelector('.StoryViewer .Spinner')).toBeNull();
    const video = container.querySelector('video.StoryViewer__media') as HTMLVideoElement;
    video.dispatchEvent(new Event('canplay'));
    await new Promise((r) => setTimeout(r, 50));
    expect(container.querySelector('.StoryViewer__buffering')).toBeNull();
    container.remove();
  });

  test('arrow keys navigate between stories', async () => {
    const { container, stateRef } = mountViewer(0);
    await new Promise((r) => setTimeout(r, 50));
    const frame = container.querySelector('.StoryViewer__frame') as HTMLElement;
    frame.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    await new Promise((r) => setTimeout(r, 30));
    expect(stateRef.current.storyViewer).toEqual({ peerKey: 'user_111', index: 1 });
    frame.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    await new Promise((r) => setTimeout(r, 30));
    expect(stateRef.current.storyViewer).toEqual({ peerKey: 'user_111', index: 0 });
    container.remove();
  });

  test('a finished story advances to the next slide of the same peer without skipping', async () => {
    const raw = {
      _: 'stories.allStories',
      peer_stories: [
        {
          _: 'peerStories',
          peer: { _: 'peerUser', user_id: 111 },
          max_read_id: 0,
          stories: [
            { _: 'storyItem', id: 3, date: 300, media: { _: 'messageMediaDocument', document: { id: 'd3', mime_type: 'video/mp4', size: 5000, thumbs: [{ type: 'w', w: 320, h: 180 }], attributes: [{ _: 'documentAttributeVideo', duration: 9 }] } } },
            { _: 'storyItem', id: 7, date: 700, media: { _: 'messageMediaPhoto', photo: { id: 'p7', sizes: [{ _: 'photoSize', type: 'x', w: 800, h: 1200, size: 1000 }] } } },
          ],
        },
        {
          _: 'peerStories',
          peer: { _: 'peerUser', user_id: 222 },
          max_read_id: 0,
          stories: [{ _: 'storyItem', id: 9, date: 900, media: { _: 'messageMediaPhoto', photo: { id: 'p9', sizes: [] } } }],
        },
      ],
      users: [
        { id: 111, first_name: 'Anna', access_hash: 1 },
        { id: 222, first_name: 'Boris', access_hash: 2 },
      ],
      chats: [],
    };
    const { container, dispatchRef, stateRef } = mountViewerRaw(raw, 0);
    await new Promise((r) => setTimeout(r, 50));
    dispatchRef.current!({ type: 'UPDATE_MESSAGE_DOCUMENT', messageId: 'story:user_111:3', url: 'blob:story-video' });
    await new Promise((r) => setTimeout(r, 50));
    const video = container.querySelector('video.StoryViewer__media') as HTMLVideoElement;
    expect(video).not.toBeNull();
    video.dispatchEvent(new Event('canplay'));
    await new Promise((r) => setTimeout(r, 30));
    video.dispatchEvent(new Event('ended'));
    await new Promise((r) => setTimeout(r, 50));
    expect(stateRef.current.storyViewer).toEqual({ peerKey: 'user_111', index: 1 });
    container.remove();
  });

  test('swipe down closes the viewer', async () => {
    const { container, stateRef } = mountViewer(0);
    await new Promise((r) => setTimeout(r, 50));
    const stage = container.querySelector('.StoryViewer__stage') as HTMLElement;
    stage.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 200, clientY: 200 }));
    stage.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 205, clientY: 330 }));
    await new Promise((r) => setTimeout(r, 30));
    expect(stateRef.current.storyViewer).toBeNull();
    expect(container.querySelector('.StoryViewer')).toBeNull();
    container.remove();
  });

  test('viewer clamps its index when the entry shrinks and closes when it disappears', async () => {
    const { container, dispatchRef, stateRef } = mountViewer(1);
    await new Promise((r) => setTimeout(r, 50));
    const shrunk = storiesFromAllStories({
      ...RAW,
      peer_stories: [{ ...RAW.peer_stories[0], stories: [RAW.peer_stories[0].stories[0]] }],
    }, '');
    dispatchRef.current!({ type: 'SET_STORIES', stories: shrunk });
    await new Promise((r) => setTimeout(r, 50));
    expect(stateRef.current.storyViewer).toEqual({ peerKey: 'user_111', index: 0 });
    dispatchRef.current!({ type: 'SET_STORIES', stories: [] });
    await new Promise((r) => setTimeout(r, 50));
    expect(stateRef.current.storyViewer).toBeNull();
    expect(container.querySelector('.StoryViewer')).toBeNull();
    container.remove();
  });

  test('Escape closes the viewer while the reply input is focused', async () => {
    const { container, stateRef } = mountViewer(0);
    await new Promise((r) => setTimeout(r, 50));
    const input = container.querySelector('.StoryViewer__reply') as HTMLInputElement;
    expect(input).not.toBeNull();
    input.focus();
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await new Promise((r) => setTimeout(r, 30));
    expect(stateRef.current.storyViewer).toBeNull();
    container.remove();
  });

  test('a late unsupported result does not break a revisited slide', async () => {
    let resolveDownload!: (v: any) => void;
    const callbacks = {
      downloadStoryMedia: () => new Promise((r) => {
        resolveDownload = r;
      }),
    };
    const { container, dispatchRef } = mountViewer(1, callbacks);
    await new Promise((r) => setTimeout(r, 50));
    dispatchRef.current!({ type: 'UPDATE_MESSAGE_DOCUMENT', messageId: 'story:user_111:7', url: 'blob:story-video' });
    await new Promise((r) => setTimeout(r, 50));
    expect(container.querySelector('video.StoryViewer__media')).not.toBeNull();
    dispatchRef.current!({ type: 'SET_STORY_VIEWER', viewer: { peerKey: 'user_111', index: 0 } });
    await new Promise((r) => setTimeout(r, 30));
    dispatchRef.current!({ type: 'SET_STORY_VIEWER', viewer: { peerKey: 'user_111', index: 1 } });
    await new Promise((r) => setTimeout(r, 30));
    expect(container.querySelector('video.StoryViewer__media')).not.toBeNull();
    resolveDownload({ unsupported: true, codec: 'hvc1' });
    await new Promise((r) => setTimeout(r, 50));
    expect(container.querySelector('video.StoryViewer__media')).not.toBeNull();
    expect(container.querySelector('.StoryViewer__placeholder')).toBeNull();
    container.remove();
  });

  test('Tab wraps focus inside the dialog', async () => {
    const { container } = mountViewer(0);
    await new Promise((r) => setTimeout(r, 50));
    const close = container.querySelector('.StoryViewer__header .StoryViewer__iconButton') as HTMLElement;
    const footerButtons = container.querySelectorAll('.StoryViewer__footer .StoryViewer__iconButton');
    const like = footerButtons[footerButtons.length - 1] as HTMLElement;
    expect(close).not.toBeNull();
    expect(like).not.toBeNull();
    like.focus();
    like.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    expect(document.activeElement).toBe(close);
    close.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true }));
    expect(document.activeElement).toBe(like);
    container.remove();
  });

  test('sending a reply resumes the story and releases the input', async () => {
    const sent: any[] = [];
    const callbacks = {
      sendStoryReply: async (...args: any[]) => {
        sent.push(args);
      },
    };
    const { container } = mountViewer(0, callbacks);
    await new Promise((r) => setTimeout(r, 50));
    const input = container.querySelector('.StoryViewer__reply') as HTMLInputElement;
    input.focus();
    input.value = 'hello';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 50));
    expect(container.querySelector('.StoryViewer__hold')).not.toBeNull();
    container.querySelector('.StoryViewer__replyForm')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 50));
    expect(sent.length).toBe(1);
    expect(sent[0][2]).toBe('hello');
    expect(document.activeElement).not.toBe(container.querySelector('.StoryViewer__reply'));
    expect(container.querySelector('.StoryViewer__hold')).toBeNull();
    expect(container.querySelector('.StoryViewer__status')).not.toBeNull();
    container.remove();
  });

  test('opening moves focus into the dialog frame', async () => {
    const { container } = mountViewer(0);
    await new Promise((r) => setTimeout(r, 50));
    expect(document.activeElement).toBe(container.querySelector('.StoryViewer__frame'));
    container.remove();
  });

  test('video uses the router streaming path when MediaSource is available', async () => {
    const original = (globalThis as any).MediaSource;
    (globalThis as any).MediaSource = class {};
    try {
      const seen: any[] = [];
      const onDoc = (e: Event) => seen.push((e as CustomEvent).detail);
      window.addEventListener('tg-download-document', onDoc);
      let callbackUsed = false;
      const callbacks = {
        downloadStoryMedia: async () => {
          callbackUsed = true;
          return {};
        },
      };
      const { container } = mountViewer(1, callbacks);
      await new Promise((r) => setTimeout(r, 80));
      const req = seen.find((d) => d && d.messageId === 'story:user_111:7');
      expect(req).toBeTruthy();
      expect(req.priority).toBe(32);
      expect(callbackUsed).toBe(false);
      window.removeEventListener('tg-download-document', onDoc);
      container.remove();
    } finally {
      if (original === undefined) delete (globalThis as any).MediaSource;
      else (globalThis as any).MediaSource = original;
    }
  });

  test('video streams through the story stream url when the callback is available', async () => {
    const seen: any[] = [];
    const onDoc = (e: Event) => seen.push((e as CustomEvent).detail);
    window.addEventListener('tg-download-document', onDoc);
    let mediaCalls = 0;
    const callbacks = {
      storyVideoStreamUrl: () => '/media/stream/story%3Auser_111%3A7%3A999',
      downloadStoryMedia: async () => {
        mediaCalls += 1;
        return {};
      },
    };
    const { container, stateRef } = mountViewer(1, callbacks);
    await new Promise((r) => setTimeout(r, 80));
    const video = container.querySelector('video.StoryViewer__media') as HTMLVideoElement;
    expect(video).not.toBeNull();
    expect(video.getAttribute('src')).toBe('/media/stream/story%3Auser_111%3A7%3A999');
    expect(seen.find((d) => d && d.messageId === 'story:user_111:7')).toBeUndefined();
    expect(mediaCalls).toBe(0);
    video.dispatchEvent(new Event('canplay'));
    await new Promise((r) => setTimeout(r, 50));
    expect(stateRef.current.storyMediaPending['story:user_111:7']).toBeUndefined();
    window.removeEventListener('tg-download-document', onDoc);
    container.remove();
  });

  test('video progress follows currentTime instead of the wall clock', async () => {
    const { container, dispatchRef } = mountViewer(1);
    await new Promise((r) => setTimeout(r, 80));
    dispatchRef.current!({ type: 'UPDATE_MESSAGE_DOCUMENT', messageId: 'story:user_111:7', url: 'blob:story-video' });
    await new Promise((r) => setTimeout(r, 50));
    const video = container.querySelector('video.StoryViewer__media') as HTMLVideoElement;
    expect(video).not.toBeNull();
    video.dispatchEvent(new Event('canplay'));
    await new Promise((r) => setTimeout(r, 50));
    Object.defineProperty(video, 'paused', { value: false, configurable: true });
    Object.defineProperty(video, 'readyState', { value: 4, configurable: true });
    Object.defineProperty(video, 'currentTime', { value: 3, configurable: true });
    await new Promise((r) => setTimeout(r, 250));
    expect(fillRatio(container, 1)).toBeGreaterThan(0.25);
    container.remove();
  });

  test('a finished story video advances instead of looping', async () => {
    const { container, dispatchRef, stateRef } = mountViewer(1);
    await new Promise((r) => setTimeout(r, 80));
    dispatchRef.current!({ type: 'UPDATE_MESSAGE_DOCUMENT', messageId: 'story:user_111:7', url: 'blob:story-video' });
    await new Promise((r) => setTimeout(r, 50));
    const video = container.querySelector('video.StoryViewer__media') as HTMLVideoElement;
    expect(video).not.toBeNull();
    expect(video.hasAttribute('loop')).toBe(false);
    video.dispatchEvent(new Event('canplay'));
    await new Promise((r) => setTimeout(r, 50));
    video.dispatchEvent(new Event('ended'));
    await new Promise((r) => setTimeout(r, 50));
    expect(stateRef.current.storyViewer).toBeNull();
    container.remove();
  });

  test('video reveal deadline shows the story even if the element never becomes ready', async () => {
    jest.useFakeTimers();
    try {
      const { container, dispatchRef } = mountViewer(1);
      dispatchRef.current!({ type: 'UPDATE_MESSAGE_DOCUMENT', messageId: 'story:user_111:7', url: 'blob:story-video' });
      jest.advanceTimersByTime(100);
      expect(container.querySelector('.StoryViewer_is-buffering')).not.toBeNull();
      jest.advanceTimersByTime(4200);
      expect(container.querySelector('.StoryViewer_is-buffering')).toBeNull();
      container.remove();
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('story chrome css', () => {
  const css = readFileSync(join(__dirname, '..', 'src', 'styles.css'), 'utf8');

  test('visually-hidden utility is defined so sr-only labels stay hidden', () => {
    expect(css).toContain('.visually-hidden {');
  });

  test('buffering does not hide the story frame and the loader overlay is styled', () => {
    expect(css).not.toContain('.StoryViewer_is-buffering .StoryViewer__frame');
    expect(css).not.toContain('.StoryViewer_is-buffering {');
    expect(css).toContain('.StoryViewer__buffering {');
  });

  test('shimmer wave css matches the Telegram K loader', () => {
    expect(css).toContain('.Shimmer {');
    expect(css).toContain('@keyframes shimmer-wave');
    expect(css).toContain('animation: shimmer-wave 2s cubic-bezier(0.4, 0, 0.6, 1) infinite');
    expect(css).toContain('.Shimmer_bright {');
    expect(css).toContain(':not(.Shimmer)::before');
    expect(css).not.toMatch(/\.Shimmer:before \{\s*animation: none/);
  });

  test('Shimmer component renders an aria-hidden wave overlay', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    function Probe() {
      return h(Shimmer as any, { bright: true });
    }
    render(Probe, container);
    await new Promise((r) => setTimeout(r, 30));
    const el = container.querySelector('.Shimmer');
    expect(el).not.toBeNull();
    expect(el!.className).toContain('Shimmer_bright');
    expect(el!.getAttribute('aria-hidden')).toBe('true');
    container.remove();
  });
});
