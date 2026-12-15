/**
 * @jest-environment jsdom
 */
import { render } from '@ton-ai/atom';
import { useState } from '@ton-ai/atom/hooks';
import { reducer, defaultState } from '../dist/state.js';
import { StoryViewer } from '../dist/components/story-viewer.js';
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

function mountViewer(initialIndex: number, callbacks: any = {}) {
  const entries = storiesFromAllStories(RAW, '');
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

describe('StoryViewer interaction parity', () => {
  const sleep = (ms = 40) => new Promise((r) => setTimeout(r, ms));

  beforeEach(() => {
    document.body.innerHTML = '';
  });

  test('swipe up focuses the reply input', async () => {
    const { container } = mountViewer(0);
    await sleep();
    const stage = container.querySelector('.StoryViewer__stage') as HTMLElement;
    const input = container.querySelector('#story-reply-input') as HTMLElement;
    const focus = jest.spyOn(input, 'focus');
    stage.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 150, clientY: 500 }));
    stage.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 150, clientY: 300 }));
    await sleep(120);
    expect(focus).toHaveBeenCalled();
    container.remove();
  });

  test('quick reactions send the chosen emoji', async () => {
    const sent: string[] = [];
    const { container } = mountViewer(0, {
      sendStoryReaction: async (_peer: any, _id: number, emoji: string) => { sent.push(emoji); },
    });
    await sleep();
    const buttons = container.querySelectorAll('.StoryViewer__reactions button');
    expect(buttons.length).toBe(4);
    (buttons[1] as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await sleep(10);
    expect(sent).toEqual(['👍']);
    container.remove();
  });

  test('the mute control toggles the viewer preference for video stories', async () => {
    const { container } = mountViewer(1);
    await sleep();
    const mute = container.querySelector('button[aria-label="Mute story"]') as HTMLElement;
    expect(mute).not.toBeNull();
    mute.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await sleep(10);
    expect(container.querySelector('button[aria-label="Unmute story"]')).not.toBeNull();
    container.remove();
  });

  test('a broken story shows a retry control that re-requests the media', async () => {
    const downloads: any[] = [];
    const onDoc = (e: Event) => downloads.push((e as CustomEvent).detail);
    window.addEventListener('tg-download-document', onDoc);
    const { container, dispatchRef } = mountViewer(1, {
      downloadStoryMedia: async () => ({ unsupported: true, codec: 'hvc1' }),
    });
    await sleep();
    dispatchRef.current!({ type: 'UPDATE_MESSAGE_DOCUMENT', messageId: 'story:user_111:7', url: 'blob:broken' });
    await sleep();
    const video = container.querySelector('.StoryViewer__stage video') as HTMLVideoElement;
    expect(video).not.toBeNull();
    video.dispatchEvent(new Event('loadedmetadata'));
    await sleep();
    const retry = container.querySelector('.StoryViewer__retry') as HTMLElement;
    expect(retry).not.toBeNull();
    const before = downloads.filter((d) => d && d.messageId === 'story:user_111:7').length;
    retry.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await sleep(80);
    expect(downloads.filter((d) => d && d.messageId === 'story:user_111:7').length).toBeGreaterThan(before);
    window.removeEventListener('tg-download-document', onDoc);
    container.remove();
  });
});
