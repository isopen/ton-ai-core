/**
 * @jest-environment jsdom
 */

import { render } from '@ton-ai/atom';
import { useState } from '@ton-ai/atom/hooks';
import {
  ContentFeaturesProvider,
  DEFAULT_CONTENT_FEATURES,
  normalizeContentFeatures,
  resolveEmojiMode,
  type ContentFeatures,
} from '../dist/content-config.js';
import { defaultState, reducer } from '../dist/state.js';
import { EmojiText } from '../dist/components/emoji-text.js';
import { MessageBubble } from '../dist/components/message-bubble.js';
import { TmdView } from '../dist/components/tmd-view.js';
import { InlineKeyboard } from '../dist/components/inline-keyboard.js';
import { ChatArea } from '../dist/components/chat-area.js';

function h(type: any, props: Record<string, any> = {}, ...children: any[]): any {
  return { type, props: { ...props }, children: children.flat(), key: (props as any)?.key ?? null };
}

function features(patch: Partial<ContentFeatures> = {}): ContentFeatures {
  return normalizeContentFeatures({ ...DEFAULT_CONTENT_FEATURES, ...patch });
}

function providerEl(value: ContentFeatures, child: any): any {
  return { type: ContentFeaturesProvider as any, props: { value, children: child }, children: [child], key: null };
}

function mountWithFeatures(patch: Partial<ContentFeatures>, node: any): HTMLElement {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const Comp: any = () => providerEl(features(patch), node);
  render(Comp, container);
  return container;
}

const tick = (ms = 60) => new Promise<void>((resolve) => setTimeout(resolve, ms));

describe('content feature config', () => {
  test('master emoji flag disables standard, custom and animated modes', () => {
    expect(resolveEmojiMode({ emoji: false })).toEqual({ enabled: false, standard: false, custom: false, animated: false });
    expect(resolveEmojiMode({ emoji: true, animatedEmoji: false })).toEqual({ enabled: true, standard: true, custom: true, animated: false });
    expect(resolveEmojiMode({ emoji: true }, false).animated).toBe(false);
  });

  test('state reducer merges partial content feature updates with defaults', () => {
    const base = defaultState();
    expect(base.contentFeatures).toEqual(DEFAULT_CONTENT_FEATURES);
    const off = reducer(base, { type: 'SET_CONTENT_FEATURES', features: { emoji: false } });
    expect(off.contentFeatures.emoji).toBe(false);
    expect(off.contentFeatures.customEmoji).toBe(true);
    const on = reducer(off, { type: 'SET_CONTENT_FEATURES', features: { emoji: true } });
    expect(on.contentFeatures.emoji).toBe(true);
  });
});

describe('emoji content feature gating', () => {
  test('EmojiText keeps plain text when the emoji flag is off', () => {
    const on = mountWithFeatures({}, h(EmojiText as any, { text: 'hi 🦄', entities: [], documentUrls: {} }));
    expect(on.querySelector('.tgui-emoji-static-wrap')).not.toBeNull();
    const off = mountWithFeatures({ emoji: false }, h(EmojiText as any, { text: 'hi 🦄', entities: [], documentUrls: {} }));
    expect(off.querySelector('.tgui-emoji-static-wrap')).toBeNull();
    expect(off.textContent).toBe('hi 🦄');
  });

  test('custom emoji can be disabled independently and falls back to alt text', () => {
    const entities = [{ _: 'messageEntityCustomEmoji', offset: 3, length: 1, document_id: '42' }];
    const c = mountWithFeatures({ customEmoji: false }, h(EmojiText as any, { text: 'hi ❤', entities, documentUrls: {} }));
    expect(c.querySelector('[data-doc="42"]')).toBeNull();
    expect(c.textContent).toBe('hi ❤');
  });

  test('animated emoji off renders static plain text without emoji slots', () => {
    const c = mountWithFeatures({ animatedEmoji: false }, h(EmojiText as any, { text: 'hi 🦄', entities: [], documentUrls: {} }));
    expect(c.querySelector('.tgui-emoji-static-wrap')).toBeNull();
    expect(c.textContent).toBe('hi 🦄');
  });

  test('flipping the flag updates existing message text in place', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    let setPatch: ((value: Partial<ContentFeatures>) => void) | null = null;
    const Host: any = () => {
      const [patch, setPatchState] = useState<Partial<ContentFeatures>>({});
      setPatch = setPatchState;
      return providerEl(
        features(patch),
        h(EmojiText as any, { text: 'hi 🦄', entities: [], documentUrls: {} }),
      );
    };
    render(Host, container);
    expect(container.querySelector('.tgui-emoji-static-wrap')).not.toBeNull();
    setPatch!({ emoji: false });
    await tick(80);
    expect(container.querySelector('.tgui-emoji-static-wrap')).toBeNull();
    expect(container.textContent).toBe('hi 🦄');
    setPatch!({ emoji: true });
    await tick(80);
    expect(container.querySelector('.tgui-emoji-static-wrap')).not.toBeNull();
  });
});

describe('rich, markdown and keyboard feature gates', () => {
  test('MessageBubble disables markdown parsing and reactions by flags', () => {
    const reactions = [{ emoji: '👍', count: 2, chosen: false }];
    const props = { text: '**bold**', time: '12:00', out: false, status: 'sent', reactions, onReact: () => {} };
    const on = mountWithFeatures({}, h(MessageBubble as any, props));
    expect(on.querySelector('strong')).not.toBeNull();
    expect(on.querySelector('.tgui-reactions')).not.toBeNull();
    const off = mountWithFeatures({ markdown: false, reactions: false }, h(MessageBubble as any, props));
    expect(off.querySelector('strong')).toBeNull();
    expect(off.querySelector('.tgui-reactions')).toBeNull();
    expect(off.textContent).toContain('**bold**');
  });

  test('InlineKeyboard disappears when keyboards are off and emoji fall back to plain text', () => {
    const rows = [[{ text: 'hi 🦄', kind: 'plain' }]];
    const on = mountWithFeatures({}, h(InlineKeyboard as any, { rows }));
    expect(on.querySelector('.MessageBubble__kb')).not.toBeNull();
    expect(on.querySelector('.tgui-emoji-placeholder, .tgui-emoji-inline')).not.toBeNull();
    const textOff = mountWithFeatures({ emoji: false }, h(InlineKeyboard as any, { rows }));
    expect(textOff.querySelector('.MessageBubble__kb-btn')!.textContent).toBe('hi 🦄');
    expect(textOff.querySelector('.tgui-emoji-placeholder, .tgui-emoji-inline')).toBeNull();
    const off = mountWithFeatures({ keyboards: false }, h(InlineKeyboard as any, { rows }));
    expect(off.querySelector('.MessageBubble__kb')).toBeNull();
  });

  test('TmdView restores custom and standard emoji when toggled off', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const text = 'hi 🔥 ❤';
    const entities = [{ _: 'messageEntityCustomEmoji', offset: text.indexOf('❤'), length: 1, document_id: '42' }];
    let setPatch: ((value: Partial<ContentFeatures>) => void) | null = null;
    const Host: any = () => {
      const [patch, setPatchState] = useState<Partial<ContentFeatures>>({});
      setPatch = setPatchState;
      return providerEl(
        features(patch),
        h(TmdView as any, { text, foreignEntities: entities, documentUrls: {} }),
      );
    };
    render(Host, container);
    await tick(120);
    expect(container.querySelector('span.tmd-emoji-std')).not.toBeNull();
    setPatch!({ emoji: false });
    await tick(120);
    expect(container.querySelector('span.tmd-emoji-std')).toBeNull();
    expect(container.querySelector('.tgui-emoji-inline, .tgui-emoji-placeholder')).toBeNull();
    expect(container.textContent).toContain('🔥');
    expect(container.textContent).toContain('❤');
    setPatch!({ emoji: true });
    await tick(120);
    expect(container.querySelector('span.tmd-emoji-std')).not.toBeNull();
  });
});

describe('ChatArea emoji collectors', () => {
  test('disabled emoji stops custom emoji and dice download requests', async () => {
    const requests: string[] = [];
    const onFetch = () => requests.push('custom');
    const onDice = () => requests.push('dice');
    window.addEventListener('tg-fetch-custom-emoji', onFetch);
    window.addEventListener('tg-request-dice-set', onDice);
    try {
      const state: any = {
        selectedPeer: { type: 'user', id: 1 },
        selectedTopic: null,
        activeSkill: null,
        messages: [
          { id: 1, sender: 'u', date: 1700000000, message: '❤', out: false, entities: [{ _: 'messageEntityCustomEmoji', offset: 0, length: 1, document_id: '55' }] },
          { id: 2, sender: 'u', date: 1700000001, message: '', out: false, media: { _: 'messageMediaDice', emoticon: '🎲', value: 4 } },
        ],
        dialogs: [{ peer: { type: 'user', id: 1 }, unreadCount: 0, readInboxMaxId: 0 }],
        documentUrls: {},
        peerWallpapers: {},
        defaultWallpaper: null,
        loadingMessages: false,
        scrollRestoreKey: null,
        reactions: {},
        contentFeatures: features({ emoji: false }),
      };
      mountWithFeatures({ emoji: false }, h(ChatArea as any, { state, dispatch: () => {}, skills: [] }));
      await tick(120);
      expect(requests).toEqual([]);
    } finally {
      window.removeEventListener('tg-fetch-custom-emoji', onFetch);
      window.removeEventListener('tg-request-dice-set', onDice);
    }
  });
});
