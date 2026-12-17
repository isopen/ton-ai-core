/**
 * @jest-environment jsdom
 */

import { render } from '@ton-ai/atom';
import {
  reactionKey,
  parseReactionKey,
  toggleReactionList,
  chosenReactionKeys,
  reactionListsEqual,
} from '../dist/reaction-utils.js';
import { Reactions } from '../dist/components/reactions.js';
import { MessageItem } from '../dist/components/chat-area.js';
import { MessageReactionTrigger, firstAvailableReaction } from '../dist/components/reaction-trigger.js';
import { defaultState, reducer } from '../dist/state.js';

if (typeof (global as any).IntersectionObserver === 'undefined') {
  (global as any).IntersectionObserver = class {
    observe() { }
    unobserve() { }
    disconnect() { }
    takeRecords() { return []; }
  };
}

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

const baseMsg = (over: any = {}) => ({
  id: 7001, date: 1700000000, out: false, sender: 'Alice', message: 'hello', entities: [], media: null, ...over,
});

const itemProps = (m: any, extra: any = {}) => ({
  m, sameSenderPrev: false, sameSenderNext: false, isGroup: false,
  emojiUrls: {}, documentSources: {}, ...extra,
});

describe('reaction model helpers', () => {
  test('builds and parses standard, custom and paid keys', () => {
    expect(reactionKey({ emoji: '👍', count: 1, chosen: false })).toBe('👍');
    expect(reactionKey({ emoji: '', count: 1, chosen: false, documentId: '777' })).toBe('custom:777');
    expect(reactionKey({ emoji: '⭐', count: 1, chosen: false, paid: true })).toBe('paid');
    expect(parseReactionKey('custom:777')).toEqual({ emoji: '', documentId: '777' });
    expect(parseReactionKey('paid')).toEqual({ emoji: '⭐', paid: true });
    expect(parseReactionKey('❤')).toEqual({ emoji: '❤' });
  });

  test('toggleReactionList adds, replaces, supports multi-chosen and deselects reactions', () => {
    const added = toggleReactionList([], '👍');
    expect(added).toEqual([{ emoji: '👍', count: 1, chosen: true, chosenOrder: 0 }]);
    expect(toggleReactionList(added, '🔥')).toEqual([{ emoji: '🔥', count: 1, chosen: true, chosenOrder: 0 }]);
    expect(toggleReactionList(added, '🔥', { maxChosen: 2 })).toEqual([
      { emoji: '👍', count: 1, chosen: true, chosenOrder: 0 },
      { emoji: '🔥', count: 1, chosen: true, chosenOrder: 1 },
    ]);
    const switched = toggleReactionList([
      { emoji: '👍', count: 2, chosen: true, chosenOrder: 0 },
      { emoji: '🔥', count: 1, chosen: false },
    ], '🔥');
    expect(switched).toEqual([
      { emoji: '👍', count: 1, chosen: false },
      { emoji: '🔥', count: 2, chosen: true, chosenOrder: 0 },
    ]);
    const deselected = toggleReactionList([{ emoji: '👍', count: 3, chosen: true }], '👍');
    expect(deselected).toEqual([{ emoji: '👍', count: 2, chosen: false }]);
    expect(toggleReactionList([{ emoji: '👍', count: 1, chosen: true }], '👍')).toEqual([]);
    expect(toggleReactionList([], 'custom:777')).toEqual([{ emoji: '', documentId: '777', count: 1, chosen: true, chosenOrder: 0 }]);
    expect(toggleReactionList([], 'paid')).toEqual([]);
  });

  test('chosenReactionKeys and equality ignore paid reactions and compare fields', () => {
    const list = [
      { emoji: '👍', count: 2, chosen: true },
      { emoji: '🔥', count: 1, chosen: false },
      { emoji: '', documentId: '9', count: 1, chosen: true },
      { emoji: '⭐', count: 5, paid: true, chosen: false },
    ];
    expect(chosenReactionKeys(list)).toEqual(['👍', 'custom:9']);
    expect(chosenReactionKeys([
      { emoji: '👍', count: 1, chosen: true, chosenOrder: 2 },
      { emoji: '🔥', count: 1, chosen: true, chosenOrder: 1 },
    ])).toEqual(['🔥', '👍']);
    expect(reactionListsEqual(list, list.map((r) => ({ ...r })))).toBe(true);
    expect(reactionListsEqual(list, list.slice(0, 3))).toBe(false);
    expect(reactionListsEqual(undefined, [])).toBe(true);
  });
});

describe('reaction state reducer', () => {
  test('TOGGLE_REACTION mutates the visible message reactions without touching others', () => {
    const base = defaultState();
    const state = {
      ...base,
      messages: [
        baseMsg({ id: 1, reactions: [{ emoji: '👍', count: 2, chosen: true, chosenOrder: 0 }, { emoji: '🔥', count: 1, chosen: false }] }),
        baseMsg({ id: 2 }),
      ],
    };
    const next = reducer(state as any, { type: 'TOGGLE_REACTION', messageId: 1, emoji: '🔥' });
    expect(next.messages[0].reactions).toEqual([
      { emoji: '👍', count: 1, chosen: false },
      { emoji: '🔥', count: 2, chosen: true, chosenOrder: 0 },
    ]);
    expect(next.messages[1]).toBe(state.messages[1]);
    expect(state.messages[0].reactions).toHaveLength(2);
    const off = reducer(next, { type: 'TOGGLE_REACTION', messageId: 1, emoji: '🔥' });
    expect(off.messages[0].reactions).toEqual([
      { emoji: '👍', count: 1, chosen: false },
      { emoji: '🔥', count: 1, chosen: false },
    ]);
  });

  test('SET_MESSAGE_REACTIONS applies only for the selected peer', () => {
    const base = defaultState();
    const state = {
      ...base,
      selectedPeer: { type: 'channel', id: '10' },
      messages: [baseMsg({ id: 1 })],
    };
    const reactions = [{ emoji: '👍', count: 4, chosen: false }];
    const next = reducer(state as any, { type: 'SET_MESSAGE_REACTIONS', messageId: 1, reactions, peerKey: 'channel_10' });
    expect(next.messages[0].reactions).toEqual(reactions);
    expect(next.reactions[1]).toEqual(reactions);
    const foreign = reducer(state as any, { type: 'SET_MESSAGE_REACTIONS', messageId: 1, reactions, peerKey: 'channel_other' });
    expect(foreign).toBe(state);
  });

  test('SET_PEER_REACTION_CONFIG stores per-peer reaction sets', () => {
    const base = defaultState();
    const config = { enabled: true, allowedEmojis: ['👍'], allowedCustomEmojis: [] };
    const next = reducer(base, { type: 'SET_PEER_REACTION_CONFIG', peerKey: 'channel_10', config });
    expect(next.peerReactionConfigs.channel_10).toEqual(config);
    expect(reducer(next, { type: 'SET_PEER_REACTION_CONFIG', peerKey: 'channel_10', config: { ...config, allowedEmojis: ['👍'] } })).toBe(next);
    const cleared = reducer(next, { type: 'SET_PEER_REACTION_CONFIGS', configs: {} });
    expect(cleared.peerReactionConfigs).toEqual({});
  });
});

describe('reaction trigger selection', () => {
  test('firstAvailableReaction picks first allowed standard or custom reaction', () => {
    expect(firstAvailableReaction(undefined, undefined, undefined)).toEqual({ key: '👍', emoji: '👍' });
    expect(firstAvailableReaction(['🔥', '❤'], [], false)).toEqual({ key: '🔥', emoji: '🔥' });
    expect(firstAvailableReaction([], ['888'], true)).toEqual({ key: 'custom:888', documentId: '888', emoji: '' });
    expect(firstAvailableReaction([], ['888'], false)).toBeNull();
  });
});

describe('Reactions UI', () => {
  afterEach(() => { document.body.innerHTML = ''; });

  test('messages without reactions show no plus, only the hover emoji trigger', () => {
    const root = mount(h(MessageItem as any, itemProps(baseMsg(), {
      onReact: () => { },
    })));
    expect(root.querySelector('.tgui-reaction-add')).toBeNull();
    expect(root.querySelector('.tgui-message-footer')).toBeNull();
    const trigger = root.querySelector('.tgui-reaction-trigger') as HTMLButtonElement;
    expect(trigger).not.toBeNull();
    expect(trigger.textContent).toBe('👍');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
  });

  test('existing reactions toggle chosen state and custom reactions render as emoji', () => {
    const picked: any[] = [];
    const root = mount(h(Reactions as any, {
      messageId: 7010,
      reactions: [
        { emoji: '👍', count: 3, chosen: true },
        { emoji: '', documentId: '777', count: 1, chosen: false },
      ],
      documentUrls: { 'emojipack-777': 'blob:react777' },
      documentSources: { 'emojipack-777': 'memory' },
      onToggle: (emoji: string, adding?: boolean) => picked.push([emoji, adding]),
    }));
    const fx: any[] = [];
    const onFx = (e: Event) => fx.push((e as CustomEvent).detail);
    window.addEventListener('tg-reaction-fx', onFx);
    try {
      const pills = (Array.from(root.querySelectorAll('.tgui-reaction')) as HTMLElement[]);
      expect(pills).toHaveLength(2);
      expect(pills[0].getAttribute('data-reaction-key')).toBe('👍');
      expect(pills[1].getAttribute('data-reaction-key')).toBe('custom:777');
      expect(pills[0].classList.contains('tgui-reaction_chosen')).toBe(true);
      expect(pills[1].querySelector('.tgui-emoji-inline, .tgui-emoji-placeholder, .tgui-emoji-static-wrap')).not.toBeNull();
      pills[0].click();
      pills[1].click();
      expect(picked).toEqual([['👍', false], ['custom:777', true]]);
      expect(fx).toHaveLength(1);
      expect(fx[0].key).toBe('custom:777');
      expect(fx[0].x).toBeUndefined();
      expect(fx[0].y).toBeUndefined();
    } finally {
      window.removeEventListener('tg-reaction-fx', onFx);
    }
  });

  test('hovering the trigger expands the full reaction picker in a top-layer portal', async () => {
    const root = mount(h(MessageItem as any, itemProps(baseMsg({ id: 7003 }), {
      onReact: () => { },
    })));
    const wrap = root.querySelector('.tgui-reaction-trigger-wrap') as HTMLElement;
    const trigger = root.querySelector('.tgui-reaction-trigger') as HTMLElement;
    trigger.getBoundingClientRect = () => ({ left: 700, top: 300, right: 728, bottom: 328, width: 28, height: 28, x: 700, y: 300, toJSON: () => ({}) }) as DOMRect;
    wrap.dispatchEvent(new MouseEvent('mouseenter'));
    await new Promise((r) => setTimeout(r, 40));
    const popover = document.body.querySelector('.tgui-reaction-trigger-popover') as HTMLElement;
    expect(popover).not.toBeNull();
    expect(popover.style.right).toBe('296px');
    expect(popover.style.bottom).toBe('472px');
    const picker = popover.querySelector('.tgui-picker_reaction');
    expect(picker).not.toBeNull();
    expect(popover.querySelector('.picker-tabs')).toBeNull();
    expect(popover.querySelector('.picker-footer')).toBeNull();
    expect(Array.from(popover.querySelectorAll('.tgui-reaction-picker__quick-btn')).map((b) => b.textContent)).toHaveLength(8);
    expect((popover.querySelector('.picker-search input') as HTMLInputElement).placeholder).toBe('Search emoji');
    expect(popover.textContent).toContain('Popular');
    const css = require('node:fs').readFileSync(require.resolve('../dist/styles.css'), 'utf8');
    expect(css).not.toMatch(/\.tgui-reaction-trigger:hover\b/);
    expect(css).toMatch(/\.tgui-reaction-trigger-popover\s*\{[^}]*position:\s*fixed[^}]*z-index:\s*1400/);
  });

  test('clicking the hover trigger applies the first reaction directly', () => {
    const reacted: any[] = [];
    const fx: any[] = [];
    const onFx = (e: Event) => fx.push((e as CustomEvent).detail);
    window.addEventListener('tg-reaction-fx', onFx);
    try {
      const root = mount(h(MessageItem as any, itemProps(baseMsg({ id: 7004 }), {
        onReact: (emoji: string, adding: boolean) => reacted.push([emoji, adding]),
        reactionConfig: { enabled: true, allowedEmojis: ['🔥', '❤'], allowedCustomEmojis: [] },
      })));
      const trigger = root.querySelector('.tgui-reaction-trigger') as HTMLButtonElement;
      expect(trigger.textContent).toBe('🔥');
      trigger.click();
      expect(reacted).toEqual([['🔥', true]]);
      expect(fx).toHaveLength(1);
      expect(fx[0].messageId).toBe(7004);
      expect(fx[0].key).toBe('🔥');
      expect(fx[0].emoji).toBe('🔥');
      expect(fx[0].x).toBeUndefined();
      expect(fx[0].y).toBeUndefined();
      expect(document.body.querySelector('.tgui-reaction-allowed')).toBeNull();
    } finally {
      window.removeEventListener('tg-reaction-fx', onFx);
    }
  });

  test('restricted channel trigger expands allowed reactions and emits fx only when adding', async () => {
    const reacted: any[] = [];
    const fx: any[] = [];
    const onFx = (e: Event) => fx.push((e as CustomEvent).detail);
    window.addEventListener('tg-reaction-fx', onFx);
    try {
      const root = mount(h(MessageItem as any, itemProps(baseMsg({ id: 7004 }), {
        reactions: [{ emoji: '👍', count: 1, chosen: true, chosenOrder: 0 }],
        onReact: (emoji: string, adding: boolean) => reacted.push([emoji, adding]),
        reactionConfig: { enabled: true, allowedEmojis: ['🔥', '❤'], allowedCustomEmojis: [] },
      })));
      const pills = Array.from(root.querySelectorAll('.tgui-reactions .tgui-reaction')) as HTMLElement[];
      pills[0].click();
      expect(reacted).toEqual([['👍', false]]);
      expect(fx).toHaveLength(0);
      const trigger = root.querySelector('.tgui-reaction-trigger') as HTMLButtonElement;
      expect(trigger.textContent).toBe('🔥');
      expect(trigger.hasAttribute('title')).toBe(false);
      expect(trigger.getAttribute('aria-label')).toBeTruthy();
      (root.querySelector('.tgui-reaction-trigger-wrap') as HTMLElement).dispatchEvent(new MouseEvent('mouseenter'));
      await new Promise((r) => setTimeout(r, 20));
      const options = Array.from(document.body.querySelectorAll('.tgui-reaction-allowed button')) as HTMLButtonElement[];
      expect(options.map((b) => b.textContent)).toEqual(['❤']);
      options[0].click();
      expect(reacted).toEqual([['👍', false], ['❤', true]]);
      expect(fx).toHaveLength(1);
      expect(fx[0].messageId).toBe(7004);
      expect(fx[0].key).toBe('❤');
      expect(fx[0].emoji).toBe('❤');
      expect(fx[0].x).toBeUndefined();
      expect(fx[0].y).toBeUndefined();
    } finally {
      window.removeEventListener('tg-reaction-fx', onFx);
    }
  });

  test('restricted reaction strip scrolls up and down and starts at the nearest options', async () => {
    const prevScrollHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollHeight');
    const prevClientHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');
    Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
      configurable: true,
      get(this: HTMLElement) {
        return this.classList?.contains('tgui-reaction-allowed') ? 500 : 0;
      },
    });
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
      configurable: true,
      get(this: HTMLElement) {
        return this.classList?.contains('tgui-reaction-allowed') ? 100 : 0;
      },
    });
    try {
      const allowed = ['👍', '🔥', '❤', '😂', '😍', '🎉', '😢', '😡', '🤔', '🙏', '👏', '💯'];
      const root = mount(h(MessageItem as any, itemProps(baseMsg({ id: 7008 }), {
        reactions: [{ emoji: '👍', count: 1, chosen: true }],
        onReact: () => { },
        reactionConfig: { enabled: true, allowedEmojis: allowed, allowedCustomEmojis: [] },
      })));
      const wrap = root.querySelector('.tgui-reaction-trigger-wrap') as HTMLElement;
      wrap.dispatchEvent(new MouseEvent('mouseenter'));
      await new Promise((r) => setTimeout(r, 30));
      const strip = document.body.querySelector('.tgui-reaction-allowed') as HTMLElement;
      expect(strip).not.toBeNull();
      expect(strip.classList.contains('tgui-reaction-trigger-popover_pill')).toBe(false);
      expect(strip.scrollTop).toBe(400);
      const buttons = Array.from(strip.querySelectorAll('button.tgui-reaction')) as HTMLElement[];
      expect(buttons).toHaveLength(allowed.length - 1);
      expect(buttons[buttons.length - 1].textContent).toBe('🔥');
      expect(buttons.every((b) => !b.hasAttribute('title'))).toBe(true);
      expect(buttons.every((b) => !!b.getAttribute('aria-label'))).toBe(true);
      const hoverCss = require('node:fs').readFileSync(require.resolve('../dist/styles.css'), 'utf8');
      expect(hoverCss).toMatch(/\.tgui-reaction-trigger-popover \.tgui-reaction-allowed \.tgui-reaction:hover,[\s\S]*?background:\s*var\(--bg-active\)/);
      strip.scrollTop = 200;
      const wheel = new WheelEvent('wheel', { deltaY: -60, bubbles: true, cancelable: true });
      strip.dispatchEvent(wheel);
      expect(strip.scrollTop).toBe(140);
      expect(wheel.defaultPrevented).toBe(true);
      strip.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientY: 200, button: 0 } as any));
      expect(strip.classList.contains('dragging')).toBe(true);
      window.dispatchEvent(new MouseEvent('pointermove', { clientY: 240 } as any));
      expect(strip.scrollTop).toBe(100);
      window.dispatchEvent(new MouseEvent('pointerup', {} as any));
      const css = require('node:fs').readFileSync(require.resolve('../dist/styles.css'), 'utf8');
      expect(css).toMatch(/\.tgui-reaction-trigger-popover \.tgui-reaction-allowed \{[^}]*flex-direction:\s*column/s);
      expect(css).toMatch(/\.tgui-reaction-trigger-popover \.tgui-reaction-allowed \{[^}]*touch-action:\s*none/s);
      expect(css).toContain('.tgui-reaction-trigger-popover .tgui-reaction-allowed.dragging');
    } finally {
      if (prevScrollHeight) Object.defineProperty(HTMLElement.prototype, 'scrollHeight', prevScrollHeight);
      else delete (HTMLElement.prototype as any).scrollHeight;
      if (prevClientHeight) Object.defineProperty(HTMLElement.prototype, 'clientHeight', prevClientHeight);
      else delete (HTMLElement.prototype as any).clientHeight;
    }
  });

  test('restricted custom reaction options open from trigger and pick with a custom key', async () => {
    const reacted: any[] = [];
    const root = mount(h(MessageItem as any, itemProps(baseMsg({ id: 7005 }), {
      onReact: (emoji: string, adding: boolean) => reacted.push([emoji, adding]),
      reactionConfig: { enabled: true, allowedEmojis: ['👍'], allowedCustomEmojis: ['888'], allowCustom: true },
    })));
    const trigger = root.querySelector('.tgui-reaction-trigger') as HTMLElement;
    expect(trigger.textContent).toBe('👍');
    (root.querySelector('.tgui-reaction-trigger-wrap') as HTMLElement).dispatchEvent(new MouseEvent('mouseenter'));
    await new Promise((r) => setTimeout(r, 20));
    const buttons = Array.from(document.body.querySelectorAll('.tgui-reaction-allowed button')) as HTMLButtonElement[];
    expect(buttons).toHaveLength(1);
    buttons[0].click();
    expect(reacted).toEqual([['custom:888', true]]);
  });

  test('outside pointerdown and Escape close the trigger popover', async () => {
    const root = mount(h(MessageReactionTrigger as any, {
      messageId: 7006,
      reactions: [],
      documentUrls: {},
      allowedEmojis: ['👍', '🔥'],
      onReact: () => { },
    }));
    const wrap = root.querySelector('.tgui-reaction-trigger-wrap') as HTMLElement;
    wrap.dispatchEvent(new MouseEvent('mouseenter'));
    await new Promise((r) => setTimeout(r, 20));
    expect(document.body.querySelector('.tgui-reaction-allowed')).not.toBeNull();
    document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 20));
    const closingPopover = document.body.querySelector('.tgui-reaction-trigger-popover') as HTMLElement;
    expect(closingPopover).not.toBeNull();
    expect(closingPopover.classList.contains('tgui-reaction-trigger-popover_closing')).toBe(true);
    const closingStage = closingPopover.querySelector('.tgui-rx-effect') as HTMLElement;
    expect(closingStage.classList.contains('tgui-rx-effect_close')).toBe(true);
    expect(closingStage.getAttribute('data-reaction-closing')).toBe('true');
    await new Promise((r) => setTimeout(r, 420));
    expect(document.body.querySelector('.tgui-reaction-allowed')).toBeNull();
    wrap.dispatchEvent(new MouseEvent('mouseenter'));
    await new Promise((r) => setTimeout(r, 20));
    expect(document.body.querySelector('.tgui-reaction-allowed')).not.toBeNull();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await new Promise((r) => setTimeout(r, 20));
    expect(document.body.querySelector('.tgui-reaction-trigger-popover_closing')).not.toBeNull();
    await new Promise((r) => setTimeout(r, 420));
    expect(document.body.querySelector('.tgui-reaction-allowed')).toBeNull();
  });

  test('disabled channel config hides the trigger and reactions footer', () => {
    const disabled = mount(h(MessageItem as any, itemProps(baseMsg({ id: 7007 }), {
      onReact: () => { },
      reactionConfig: { enabled: false },
    })));
    expect(disabled.querySelector('.tgui-reactions')).toBeNull();
    expect(disabled.querySelector('.tgui-reaction-trigger')).toBeNull();
    expect(disabled.querySelector('.tgui-message-footer')).toBeNull();
  });
});
