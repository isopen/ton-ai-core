/**
 * @jest-environment jsdom
 */

import { render } from '@ton-ai/atom';
import { t, tpl, S } from '@ton-ai/gram-lang';
import { MessageItem } from '../dist/components/chat-area.js';
import { ChatArea } from '../dist/components/chat-area.js';
import { ChatInput } from '../dist/components/chat-input.js';
import { defaultState, reducer } from '../dist/state.js';

function h(type: any, props: Record<string, any> = {}, ...children: any[]): any {
  const flat: any[] = [];
  const push = (c: any) => {
    if (c == null || c === false || c === true) return;
    if (Array.isArray(c)) { c.forEach(push); return; }
    if (typeof c === 'string' || typeof c === 'number') flat.push({ type: 'TEXT_NODE', props: { nodeValue: String(c) }, children: [], key: null });
    else flat.push(c);
  };
  children.forEach(push);
  const p = { ...props };
  if (children.length > 0) p.children = children.length === 1 ? children[0] : children;
  return { type, props: p, children: flat, key: (props as any)?.key ?? null };
}

function fresh(node: any): any {
  return { ...node, props: { ...node.props }, children: node.children };
}

function mountNode(node: any): HTMLElement {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const Comp: any = () => fresh(node);
  render(Comp, container);
  return container;
}

const baseMsg = (over: any = {}) => ({
  id: 9001,
  date: 1700000000,
  out: false,
  sender: 'Alice',
  message: 'hello',
  entities: [],
  media: null,
  ...over,
});

const itemProps = (m: any, extra: any = {}) => ({
  m,
  sameSenderPrev: false,
  sameSenderNext: false,
  isGroup: false,
  emojiUrls: {},
  documentSources: {},
  ...extra,
});

function commentsMessage(id: number, comments: boolean, count: number) {
  return baseMsg({
    id,
    replies: { comments, count, channelId: '222', maxId: 710, readMaxId: 700 },
  });
}

describe('Telegram Desktop style comments button', () => {
  afterEach(() => { document.body.innerHTML = ''; });

  test('renders count, avatars and opens comments from reply metadata', () => {
    const opened: any[] = [];
    const m = commentsMessage(9001, true, 3);
    (m.replies as any).recentRepliers = [
      { type: 'user', id: '1', name: 'Alice', blurUrl: 'data:image/jpeg;base64,aaa' },
      { type: 'user', id: '2', name: 'Bob' },
      { type: 'user', id: '3', name: 'Cara' },
    ];
    const root = mountNode(h(MessageItem as any, itemProps(m, {
      avatarUrls: { user_1: 'blob:avatar1' },
      onOpenComments: (id: number | string) => opened.push(id),
    })));
    const btn = root.querySelector('.tgui-message-comments') as HTMLButtonElement;
    expect(btn).not.toBeNull();
    expect(btn.querySelectorAll('.tgui-message-comments__avatars .tgui-comment-avatar')).toHaveLength(3);
    expect(btn.querySelector('.tgui-message-comments__chevron svg')).not.toBeNull();
    expect(btn.querySelector('.tgui-message-comments__label')!.textContent).toBe(tpl(S.MESSAGE_COMMENTS_COUNT, { count: 3 }));
    btn.click();
    expect(opened).toEqual([9001]);
  });

  test('shows Leave a comment when the thread is empty', () => {
    const opened: any[] = [];
    const root = mountNode(h(MessageItem as any, itemProps(commentsMessage(9002, true, 0), {
      onOpenComments: (id: number | string) => opened.push(id),
    })));
    const btn = root.querySelector('.tgui-message-comments') as HTMLButtonElement;
    expect(btn).not.toBeNull();
    expect(btn.textContent).toBe(t(S.MESSAGE_LEAVE_COMMENT));
    btn.click();
    expect(opened).toEqual([9002]);
  });

  test('does not render comments for unavailable or plain threads', () => {
    const noComments = mountNode(h(MessageItem as any, itemProps(commentsMessage(9003, false, 0))));
    expect(noComments.querySelector('.tgui-message-comments')).toBeNull();
    const plain = mountNode(h(MessageItem as any, itemProps(baseMsg({ id: 9004 }))));
    expect(plain.querySelector('.tgui-message-comments')).toBeNull();
  });

  test('uses the last message reply metadata for albums', () => {
    const first = baseMsg({ id: 9101, media: { _: 'messageMediaPhoto', photo: { _: 'photo', id: 'p1', sizes: [{ _: 'photoSize', type: 'x', w: 800, h: 600, url: 'blob:p1' }] } } });
    const last = baseMsg({ id: 9102, replies: { comments: true, count: 2 }, media: first.media });
    const opened: any[] = [];
    const root = mountNode(h(MessageItem as any, itemProps(first, {
      album: [first, last],
      isGroup: true,
      photoSources: {},
      onOpenComments: (id: number | string) => opened.push(id),
    })));
    const btn = root.querySelector('.tgui-message-comments') as HTMLButtonElement;
    expect(btn).not.toBeNull();
    expect(btn.textContent).toBe(tpl(S.MESSAGE_COMMENTS_COUNT, { count: 2 }));
    btn.click();
    expect(opened).toEqual([9102]);
  });

  test('matches Telegram Desktop reaction pills and comment row tokens', () => {
    const css = require('node:fs').readFileSync(require.resolve('../dist/styles.css'), 'utf8');
    expect(css).toMatch(/--reaction-bg:\s*#263343/);
    expect(css).toMatch(/\.tgui-reaction\s*\{[^}]*border-radius:\s*999px/s);
    expect(css).toMatch(/\.tgui-reaction\s*\{[^}]*background:\s*var\(--reaction-bg\)/s);
    expect(css).toMatch(/\.tgui-reaction__emoji\s*\{[^}]*font-size:\s*calc\(var\(--message-font-size, 14px\) \* 1\.5714\)/s);
    expect(css).toMatch(/\.tgui-message-comments\s*\{[^}]*color:\s*var\(--comments-link\)/s);
    expect(css).toMatch(/\.tgui-message-comments\s*\{[^}]*min-height:\s*calc\(var\(--message-font-size, 14px\) \* 3\.4286\)/s);
    expect(css).toMatch(/\.tgui-comment-avatar\.Avatar\s*\{[^}]*width:\s*calc\(var\(--message-font-size, 14px\) \* 2\.2857\)/s);
  });
});

describe('comments thread navigation UI', () => {
  afterEach(() => { document.body.innerHTML = ''; });

  function mountChat(state: any, dispatch: (a: any) => void = () => {}): HTMLElement {
    const container = document.createElement('div');
    container.setAttribute('style', 'display:flex;flex-direction:column;height:600px');
    document.body.appendChild(container);
    const Comp: any = () => h(ChatArea as any, { state, dispatch, skills: [] });
    render(Comp, container);
    return container;
  }

  test('header shows Comments and channel subtitle, back returns to origin channel', () => {
    const originPeer = { type: 'channel', id: '10', accessHash: '77', title: 'News Channel' };
    const discussionPeer = { type: 'channel', id: '222', accessHash: '99', title: 'Discussion', group: true };
    const topic = {
      peerKey: 'channel_222',
      topicId: 777,
      title: 'Comments',
      kind: 'comments',
      originPeer,
      originMessageId: 44,
    };
    const state = {
      ...defaultState(),
      selectedPeer: discussionPeer,
      selectedTopic: topic,
      messages: [],
      dialogs: [],
      archivedDialogs: [],
      documentUrls: {},
      photoSources: {},
      documentSources: {},
      avatarSources: {},
      peerWallpapers: {},
      loadingMessages: false,
    };
    const actions: any[] = [];
    const c = mountChat(state, (a: any) => actions.push(a));
    expect(c.querySelector('.tgui-chat-name')!.textContent).toBe(t(S.MESSAGE_COMMENTS));
    expect(c.querySelector('.chat-subtitle')!.textContent).toBe('News Channel');
    const back = c.querySelector('.tgui-topic-back') as HTMLButtonElement;
    expect(back).not.toBeNull();
    back.click();
    expect(actions).toEqual([{ type: 'SET_SELECTED_PEER', peer: originPeer }]);
  });

  test('comment input placeholder switches in comments thread', async () => {
    const state = {
      ...defaultState(),
      selectedPeer: { type: 'channel', id: '222', accessHash: '99', title: 'Discussion', group: true },
      selectedTopic: {
        peerKey: 'channel_222',
        topicId: 777,
        title: 'Comments',
        kind: 'comments',
        originPeer: { type: 'channel', id: '10', title: 'News Channel' },
      },
      documentUrls: {},
      documentSources: {},
      showEmojiPicker: false,
    };
    const container = document.createElement('div');
    document.body.appendChild(container);
    const Comp: any = () => h(ChatInput as any, { state, dispatch: () => {} });
    render(Comp, container);
    await new Promise((r) => setTimeout(r, 20));
    const input = container.querySelector('#tg-msg-input') as HTMLElement;
    expect(input).not.toBeNull();
    expect(input.getAttribute('data-placeholder')).toBe(t(S.MESSAGE_COMMENT_PLACEHOLDER));
  });
});

describe('comments state actions', () => {
  test('SET_SELECTED_PEER carries an optional comments thread and clears it on normal selection', () => {
    const topic = {
      peerKey: 'channel_222',
      topicId: 777,
      title: 'Comments',
      kind: 'comments' as const,
      originPeer: { type: 'channel' as const, id: '10' },
    };
    const selected = reducer(defaultState(), {
      type: 'SET_SELECTED_PEER',
      peer: { type: 'channel', id: '222', accessHash: '99', group: true },
      topic,
    });
    expect(selected.selectedPeer!.id).toBe('222');
    expect(selected.selectedTopic).toEqual(topic);
    const back = reducer(selected, { type: 'SET_SELECTED_PEER', peer: topic.originPeer });
    expect(back.selectedPeer).toEqual(topic.originPeer);
    expect(back.selectedTopic).toBeNull();
  });
});
