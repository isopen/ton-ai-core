/**
 * @jest-environment jsdom
 */

if (typeof (global as any).IntersectionObserver === 'undefined') {
  (global as any).IntersectionObserver = class {
    observe() { }
    unobserve() { }
    disconnect() { }
    takeRecords() { return []; }
  };
}

import { render } from '@ton-ai/atom';
import { tpl, S } from '@ton-ai/gram-lang';
import { MessageItem } from '../dist/components/chat-area.js';
import { MessageView, registerMessageContentRenderer, resolveMessageContentRenderer } from '../dist/components/message-view.js';
import { resolveMessageContent } from '../dist/components/message-model.js';
import { ContentFeaturesProvider, DEFAULT_CONTENT_FEATURES, normalizeContentFeatures } from '../dist/content-config.js';

function h(type: any, props: Record<string, any> = {}, ...children: any[]): any {
  const flat: any[] = [];
  const push = (c: any) => {
    if (c == null || c === false || c === true) return;
    if (Array.isArray(c)) { c.forEach(push); return; }
    if (typeof c === 'string' || typeof c === 'number') {
      flat.push({ type: 'TEXT_NODE', props: { nodeValue: String(c) }, children: [], key: null });
    } else {
      flat.push(c);
    }
  };
  children.forEach(push);
  const p = { ...props };
  if (children.length > 0) p.children = children.length === 1 ? children[0] : children;
  return { type, props: p, children: flat, key: (props as any)?.key ?? null };
}

function fresh(node: any): any {
  return { ...node, props: { ...node.props }, children: node.children };
}

function mount(node: any): HTMLElement {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const Comp: any = () => fresh(node);
  render(Comp, container);
  return container;
}

function mountWithFeatures(patch: any, node: any): HTMLElement {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const value = normalizeContentFeatures({ ...DEFAULT_CONTENT_FEATURES, ...patch });
  const Comp: any = () => h(ContentFeaturesProvider as any, { value }, fresh(node));
  render(Comp, container);
  return container;
}

const baseMsg = (over: any = {}) => ({
  id: 9001, date: 1700000000, out: false, sender: 'Alice', message: 'hello', entities: [], media: null, ...over,
});

const itemProps = (m: any, extra: any = {}) => ({
  m, sameSenderPrev: false, sameSenderNext: false, isGroup: false,
  emojiUrls: {}, documentSources: {}, ...extra,
});

const photoMsg = (id = 9101) => baseMsg({
  id,
  media: {
    _: 'messageMediaPhoto',
    photo: { id: 'p' + id, sizes: [{ _: 'photoSize', type: 'x', w: 800, h: 600, url: 'blob:photo' + id }] },
  },
});

describe('message content resolver', () => {
  test('maps message shapes to content kinds', () => {
    expect(resolveMessageContent(baseMsg()).kind).toBe('text');
    expect(resolveMessageContent({ ...baseMsg(), media: { _: 'messageMediaPhoto', photo: { _: 'photo', sizes: [] } } }).kind).toBe('photo');
    expect(resolveMessageContent({ ...baseMsg(), media: { _: 'messageMediaDice', emoticon: '🎲' } }).kind).toBe('dice');
    expect(resolveMessageContent({ ...baseMsg(), media: { _: 'messageMediaPoll', poll: {} } }).kind).toBe('poll');
    expect(resolveMessageContent({ ...baseMsg(), media: { _: 'messageMediaDocument', document: { _: 'document', mime_type: 'image/webp', attributes: [{ _: 'documentAttributeSticker' }] } } }).kind).toBe('sticker');
    expect(resolveMessageContent({ ...baseMsg(), media: { _: 'messageMediaDocument', document: { _: 'document', mime_type: 'audio/ogg', attributes: [{ _: 'documentAttributeAudio', voice: true }] } } }).kind).toBe('voice');
    expect(resolveMessageContent({ ...baseMsg(), media: { _: 'messageMediaDocument', document: { _: 'document', mime_type: 'video/mp4', attributes: [{ _: 'documentAttributeVideo' }] } } }).kind).toBe('video');
    expect(resolveMessageContent({ ...baseMsg(), media: { _: 'messageMediaDocument', document: { _: 'document', mime_type: 'video/mp4', attributes: [{ _: 'documentAttributeAnimated' }] } } }).kind).toBe('animation');
    expect(resolveMessageContent({ ...baseMsg(), media: { _: 'messageMediaGeo', geo: { _: 'geoPoint', long: 37.6, lat: 55.7 } } }).kind).toBe('geo');
    expect(resolveMessageContent({ ...baseMsg(), message: 'https://example.com' }).kind).toBe('webpage');
    expect(resolveMessageContent({ ...baseMsg(), localMedia: { items: [] } }).kind).toBe('local');
    expect(resolveMessageContent({ ...baseMsg(), action: { _: 'messageActionGiftCode' } }).kind).toBe('giftService');
  });
});

describe('message shell and registry', () => {
  afterEach(() => { document.body.innerHTML = ''; });

  test('renders sender, forward header and time through the shared shell', () => {
    const m = baseMsg({ fwdName: 'Bob', fwdPeer: { type: 'user', id: 5 } });
    const opened: any[] = [];
    const root = mount(h(MessageItem as any, itemProps(m, { isGroup: true, onOpenPeer: (p: any) => opened.push(p) })));
    expect(root.querySelector('.tgui-msg-row-in')).not.toBeNull();
    expect(root.querySelector('.tgui-msg-sender')!.textContent).toBe('Alice');
    const fwd = root.querySelector('.tgui-fwd-header_link') as HTMLElement;
    expect(fwd).not.toBeNull();
    expect(fwd.textContent).toContain('Bob');
    fwd.click();
    expect(opened).toEqual([{ type: 'user', id: 5 }]);
    expect(root.querySelectorAll('.MessageBubble__time')).toHaveLength(1);
  });

  test('plain server formatting entities render through the shared text AST', () => {
    const m = baseMsg({ message: 'hello world', entities: [{ _: 'messageEntityBold', offset: 0, length: 5 }] });
    const on = mount(h(MessageItem as any, itemProps(m)));
    expect(on.querySelector('strong.md-strong')!.textContent).toBe('hello');
    const off = mountWithFeatures({ markdown: false }, h(MessageItem as any, itemProps(m)));
    expect(off.querySelector('strong.md-strong')).toBeNull();
    expect(off.textContent).toContain('hello world');
  });

  test('media messages receive the shared reactions footer', async () => {
    const seen: any[] = [];
    const m = photoMsg();
    const root = mount(h(MessageItem as any, itemProps(m, {
      reactions: [{ emoji: '🔥', count: 2, chosen: false }],
      onReact: (emoji: string, adding: boolean) => seen.push([emoji, adding]),
      reactionConfig: { allowedEmojis: ['🔥', '❤'] },
    })));
    const bubble = root.querySelector('.MessageBubble_photo') as HTMLElement;
    expect(bubble).not.toBeNull();
    expect(bubble.querySelector('.tgui-reactions')).not.toBeNull();
    const trigger = bubble.querySelector('.tgui-reaction-trigger') as HTMLElement;
    expect(trigger).not.toBeNull();
    expect(trigger.textContent).toBe('🔥');
    (bubble.querySelector('.tgui-reaction-trigger-wrap') as HTMLElement).dispatchEvent(new MouseEvent('mouseenter'));
    await new Promise((r) => setTimeout(r, 20));
    const allowed = document.body.querySelector('.tgui-reaction-allowed') as HTMLElement;
    expect(allowed).not.toBeNull();
    expect(root.querySelector('.tgui-emoji-picker')).toBeNull();
    const buttons = Array.from(allowed.querySelectorAll('button.tgui-reaction')) as HTMLButtonElement[];
    expect(buttons.map((b) => b.textContent)).toEqual(['❤']);
    buttons[0].click();
    await new Promise((r) => setTimeout(r, 20));
    expect(seen).toEqual([['❤', true]]);
  });

  test('channel view count renders in meta and footer precedes meta in link bubbles', () => {
    const withViews = mount(h(MessageItem as any, itemProps(baseMsg({ id: 9301, views: 11000 }), {
      reactions: [{ emoji: '👍', count: 2, chosen: false }],
      onReact: () => { },
    })));
    expect(withViews.querySelector('.MessageBubble__views')!.textContent).toBe('11K');
    expect(withViews.querySelector('.MessageBubble__time')).not.toBeNull();
    const link = mount(h(MessageItem as any, itemProps(baseMsg({
      id: 9302,
      views: 1200,
      media: { _: 'messageMediaWebPage', webpage: { _: 'webPage', url: 'https://example.com', title: 'Example' } },
    }), {
      reactions: [{ emoji: '🔥', count: 1, chosen: false }],
      onReact: () => { },
    })));
    const bubble = link.querySelector('.link-msg__bubble') as HTMLElement;
    expect(bubble).not.toBeNull();
    const children = Array.from(bubble.children);
    const footerIdx = children.findIndex((el) => el.classList.contains('tgui-message-footer'));
    const metaIdx = children.findIndex((el) => el.classList.contains('link-msg__meta'));
    expect(footerIdx).toBeGreaterThanOrEqual(0);
    expect(metaIdx).toBeGreaterThan(footerIdx);
    expect(bubble.querySelector('.MessageBubble__views')!.textContent).toBe('1.2K');
  });

  test('message textUrl entities render clickable links with reactions above views in tmd card', () => {
    const text = 'Go https://example.com';
    const m = baseMsg({
      id: 9303,
      message: text,
      views: 1200,
      entities: [{ _: 'messageEntityTextUrl', offset: 3, length: 19, url: 'https://example.com' }],
    });
    const root = mount(h(MessageItem as any, itemProps(m, {
      reactions: [{ emoji: '🔥', count: 1, chosen: false }],
      onReact: () => { },
    })));
    const link = root.querySelector('a.md-link') as HTMLAnchorElement;
    expect(link).not.toBeNull();
    expect(link.textContent).toBe('https://example.com');
    expect(link.getAttribute('href')).toBe('https://example.com');
    const card = root.querySelector('.tmd-body') as HTMLElement;
    expect(card).not.toBeNull();
    expect(card.querySelectorAll('.tgui-message-footer')).toHaveLength(1);
    const children = Array.from(card.children);
    const footerIdx = children.findIndex((el) => el.classList.contains('tgui-message-footer'));
    const metaIdx = children.findIndex((el) => el.classList.contains('tmd-body__footer'));
    expect(footerIdx).toBeGreaterThanOrEqual(0);
    expect(metaIdx).toBeGreaterThan(footerIdx);
    expect(card.querySelector('.MessageBubble__views')!.textContent).toBe('1.2K');
  });

  test('reactionConfig can disable reactions and comments render through the footer slot', () => {
    const m = baseMsg();
    const opened: number[] = [];
    const comments = { count: 3, onOpen: () => opened.push(1) };
    const root = mount(h(MessageItem as any, itemProps(m, {
      reactions: [{ emoji: '👍', count: 1, chosen: false }],
      onReact: () => { },
      comments,
    })));
    const btn = root.querySelector('.tgui-message-comments') as HTMLButtonElement;
    expect(btn).not.toBeNull();
    expect(btn.textContent).toBe(tpl(S.MESSAGE_COMMENTS_COUNT, { count: 3 }));
    btn.click();
    expect(opened).toEqual([1]);
    const disabled = mountWithFeatures({ reactions: false }, h(MessageItem as any, itemProps(m, {
      reactions: [{ emoji: '👍', count: 1, chosen: false }],
      onReact: () => { },
    })));
    expect(disabled.querySelector('.tgui-reactions')).toBeNull();
    const cfgOff = mount(h(MessageItem as any, itemProps(m, {
      reactions: [{ emoji: '👍', count: 1, chosen: false }],
      onReact: () => { },
      reactionConfig: { enabled: false },
    })));
    expect(cfgOff.querySelector('.tgui-reactions')).toBeNull();
  });

  test('content renderers are resolved through the registry and can be replaced', () => {
    const original = resolveMessageContentRenderer('text');
    const Custom: any = ({ content, ctx }: any) => h('div', { class: 'custom-text-renderer' },
      h('div', { class: 'tgui-msg-row' }, content.text),
    );
    registerMessageContentRenderer('text', Custom);
    try {
      const root = mount(h(MessageItem as any, itemProps(baseMsg({ message: 'custom routing' }))));
      expect(root.querySelector('.custom-text-renderer')!.textContent).toContain('custom routing');
    } finally {
      registerMessageContentRenderer('text', original);
    }
  });

  test('album rows render through the same shell and content registry', () => {
    const first = photoMsg(9201);
    const second = photoMsg(9202);
    const opened: any[] = [];
    const root = mount(h(MessageView as any, itemProps(first, {
      album: [first, second],
      isGroup: true,
      photoSources: {},
      onOpenAlbum: (items: any[], index: number) => opened.push([items.length, index]),
    })));
    expect(root.querySelector('.tgui-msg-sender')!.textContent).toBe('Alice');
    const bubble = root.querySelector('.MessageBubble_album') as HTMLElement;
    expect(bubble).not.toBeNull();
    expect(bubble.querySelector('.MediaCollage')).not.toBeNull();
    expect(root.querySelectorAll('.MessageBubble__time')).toHaveLength(1);
  });

  test('shell can hide service chrome and keep single timestamp', () => {
    const m = baseMsg({ action: { _: 'messageActionGiftCode' } });
    const root = mount(h(MessageItem as any, itemProps(m, { isGroup: true })));
    const row = root.querySelector('.tgui-msg-row-service') as HTMLElement;
    expect(row).not.toBeNull();
    expect(root.querySelector('.tgui-msg-sender')).toBeNull();
    expect(root.querySelector('.tgui-service-msg')).not.toBeNull();
  });
});
