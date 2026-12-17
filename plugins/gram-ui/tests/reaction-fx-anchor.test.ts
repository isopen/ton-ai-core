/**
 * @jest-environment jsdom
 */
import { strict as assert } from 'assert';
import { attachEmojiInteractions } from '../dist/components/emoji-burst.js';
import { disposeStickerFxOverlay } from '../dist/components/animated-sticker.js';

function rect(left: number, top: number, width: number, height: number): DOMRect {
  return {
    left, top, width, height,
    right: left + width, bottom: top + height,
    x: left, y: top, toJSON: () => ({}),
  } as DOMRect;
}

const settle = (ms = 60) => new Promise((r) => setTimeout(r, ms));

function messageRow(id: string): HTMLElement {
  const row = document.createElement('div');
  row.id = 'msg-' + id;
  const bubble = document.createElement('div');
  bubble.className = 'MessageBubble';
  const reactions = document.createElement('div');
  reactions.className = 'tgui-reactions';
  bubble.appendChild(reactions);
  row.appendChild(bubble);
  document.body.appendChild(row);
  return reactions;
}

function reactionButton(key: string, chosen: boolean): HTMLElement {
  const btn = document.createElement('button');
  btn.className = 'tgui-reaction' + (chosen ? ' tgui-reaction_chosen' : '');
  btn.setAttribute('data-reaction-key', key);
  btn.getBoundingClientRect = () => rect(100, 200, 44, 26);
  return btn;
}

describe('reaction fx appears on the chosen reaction', () => {
  beforeAll(() => {
    attachEmojiInteractions();
  });
  afterEach(() => {
    document.body.innerHTML = '';
  });

  test('server animation waits for the chosen reaction and is sized 2x the reaction', async () => {
    const reactions = messageRow('42');
    window.dispatchEvent(new CustomEvent('tg-interaction-server-fx', {
      detail: {
        messageId: '42',
        url: 'blob:http://localhost/reaction',
        key: 'reaction-test-1',
        reactionKey: '🔥',
      },
    }));
    await settle(40);
    assert.equal(document.body.querySelector('.tgui-sticker-fx-overlay'), null, 'overlay must wait for the reaction to render');

    const pill = reactionButton('🔥', false);
    reactions.appendChild(pill);
    await settle(40);
    assert.equal(document.body.querySelector('.tgui-sticker-fx-overlay'), null, 'an unchosen reaction is not a target');
    pill.classList.add('tgui-reaction_chosen');
    await settle(80);

    const host = document.body.querySelector('.tgui-sticker-fx-overlay') as HTMLElement | null;
    assert.ok(host, 'overlay mounts after the reaction is chosen');
    assert.equal(host!.style.width, '88px', 'overlay is 2x the reaction size');
    assert.equal(host!.style.height, '88px');
    assert.equal(host!.style.left, '78px', 'overlay centers on the reaction, not the click point');
    assert.equal(host!.style.top, '169px');
    disposeStickerFxOverlay('emoji-fx-reaction-test-1');
  });

  test('fallback burst waits for the reaction and spawns from its center at 2x size', async () => {
    const realAnimate = (Element as any).prototype.animate;
    (Element as any).prototype.animate = function () {
      return { finished: new Promise(() => {}), cancel() {} };
    };
    try {
      const reactions = messageRow('43');
      const events: any[] = [];
      const onEvent = (e: Event) => events.push((e as CustomEvent).detail);
      window.addEventListener('tg-reaction-fallback', onEvent);
      window.dispatchEvent(new CustomEvent('tg-reaction-fallback', {
        detail: { messageId: '43', key: '❤', emoji: '❤' },
      }));
      await settle(40);
      assert.equal(events.length, 1);
      const layer = document.body.querySelector('.tg-emoji-burst-layer');
      assert.equal(layer, null, 'no burst before the reaction appears');
      const pill = reactionButton('❤', true);
      reactions.appendChild(pill);
      await settle(80);
      const particles = document.querySelectorAll('.tg-emoji-burst-layer span');
      assert.ok(particles.length > 0, 'burst particles spawn after the reaction appears');
      const first = particles[0] as HTMLElement;
      const left = Number.parseFloat(first.style.left);
      const top = Number.parseFloat(first.style.top);
      assert.ok(Number.isFinite(left) && Math.abs(left - 122) <= 10, 'particle starts near the reaction center x, got ' + first.style.left);
      assert.ok(Number.isFinite(top) && Math.abs(top - 213) <= 8, 'particle starts near the reaction center y, got ' + first.style.top);
      assert.equal(first.style.fontSize, '88px');
      window.removeEventListener('tg-reaction-fallback', onEvent);
    } finally {
      if (realAnimate) (Element as any).prototype.animate = realAnimate;
      else delete (Element as any).prototype.animate;
    }
  });
});
