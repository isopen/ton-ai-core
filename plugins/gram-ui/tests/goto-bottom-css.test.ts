/**
 * @jest-environment jsdom
 */

import fs from 'node:fs';
import path from 'node:path';

const built = path.resolve(__dirname, '../dist/styles.css');
const source = path.resolve(__dirname, '../src/styles.css');
const cssPath = fs.existsSync(built) ? built : source;

function computedFor(className: string): Record<string, string> {
  const css = fs.readFileSync(cssPath, 'utf8');
  const styleEl = document.createElement('style');
  styleEl.textContent = css;
  document.head.appendChild(styleEl);
  document.body.innerHTML = '';
  const body = document.createElement('div');
  body.className = 'tgui-chat-body';
  const wall = document.createElement('div');
  wall.className = 'tgui-chat-wallpattern';
  const list = document.createElement('div');
  list.className = 'tgui-msg-list';
  list.id = 'tg-msg-list-content';
  const wrap = document.createElement('div');
  wrap.className = 'tgui-goto-bottom-wrap';
  const button = document.createElement('button');
  button.type = 'button';
  button.className = className;
  button.innerHTML = '<svg class="tgui-goto-bottom-arrow" viewBox="0 0 18 11"></svg>';
  if (className === 'tgui-goto-bottom') wrap.appendChild(button);
  else body.appendChild(button);
  body.appendChild(wall);
  body.appendChild(list);
  body.appendChild(wrap);
  document.body.appendChild(body);
  const target = className === 'tgui-goto-bottom-wrap' ? wrap : button;
  const cs = getComputedStyle(target);
  const out: Record<string, string> = {};
  for (const prop of ['position', 'right', 'bottom', 'left', 'top', 'width', 'height', 'z-index', 'flex-direction', 'align-items', 'border-radius']) {
    out[prop] = cs.getPropertyValue(prop);
  }
  document.head.removeChild(styleEl);
  document.body.innerHTML = '';
  return out;
}

describe('goto bottom button placement', () => {
  test('wrapper is absolutely positioned at the bottom right of the chat body', () => {
    const cs = computedFor('tgui-goto-bottom-wrap');
    expect(cs.position).toBe('absolute');
    expect(cs.right).toBe('16px');
    expect(cs.bottom).toBe('16px');
    expect(cs.left).toBe('auto');
    expect(cs.top).toBe('auto');
    expect(cs['z-index']).toBe('2');
  });

  test('count bubble is centered above the round button', () => {
    const cs = computedFor('tgui-goto-bottom-wrap');
    expect(cs['flex-direction']).toBe('column');
    expect(cs['align-items']).toBe('center');
  });

  test('button is a round circle inside the wrapper', () => {
    const cs = computedFor('tgui-goto-bottom');
    expect(cs.position).toBe('relative');
    expect(cs.width).toBe('48px');
    expect(cs.height).toBe('48px');
    expect(cs['border-radius']).toBe('50%');
  });

  test('button uses the dark circular tokens without the old blue gradient', () => {
    const css = fs.readFileSync(cssPath, 'utf8');
    const rule = css.match(/\.tgui-goto-bottom \{[^}]*\}/);
    expect(rule).not.toBeNull();
    expect(rule![0]).toContain('background: var(--goto-bottom-bg)');
    expect(rule![0]).toContain('color: var(--goto-bottom-fg)');
    expect(rule![0]).toContain('box-shadow: var(--goto-bottom-shadow)');
    expect(rule![0]).not.toContain('linear-gradient');
    expect(css).toContain('--goto-bottom-bg: #191a1c');
    expect(css).toContain('--goto-bottom-fg: #a7a9a8');
    expect(css).toContain('--goto-bottom-badge: #50a8ec');
    expect(css).toContain('--goto-bottom-bg: #ffffff');
  });

  test('chevron geometry matches the mock proportions', () => {
    const css = fs.readFileSync(cssPath, 'utf8');
    const rule = css.match(/\.tgui-goto-bottom-arrow \{[^}]*\}/);
    expect(rule).not.toBeNull();
    expect(rule![0]).toContain('width: 18px');
    expect(rule![0]).toContain('height: 10px');
  });

  test('count bubble overlaps the top edge as a round blue badge without a tail', () => {
    const css = fs.readFileSync(cssPath, 'utf8');
    const countRule = css.match(/\.tgui-goto-bottom-count \{[^}]*\}/);
    expect(countRule).not.toBeNull();
    expect(countRule![0]).toContain('position: absolute');
    expect(countRule![0]).toContain('top: -13px');
    expect(countRule![0]).toContain('left: 50%');
    expect(countRule![0]).toContain('transform: translateX(-50%)');
    const badgeRule = css.match(/\.tgui-goto-bottom-count \.Badge \{[^}]*\}/);
    expect(badgeRule).not.toBeNull();
    expect(badgeRule![0]).toContain('min-width: 24px');
    expect(badgeRule![0]).toContain('height: 24px');
    expect(badgeRule![0]).toContain('border-radius: 999px');
    expect(badgeRule![0]).toContain('font-weight: 700');
    expect(css).not.toContain('tgui-goto-bottom-count::after');
  });

  test('the generic chat body child rule does not capture the wrapper', () => {
    const css = fs.readFileSync(cssPath, 'utf8');
    const rule = css.match(/\.tgui-chat-body > \*[^{]*\{[^}]*\}/);
    expect(rule).not.toBeNull();
    expect(rule![0]).toContain(':not(.tgui-goto-bottom-wrap)');
  });

  test('the message list keeps its stacking context', () => {
    const cs = computedFor('tgui-msg-list');
    expect(cs.position).toBe('relative');
    expect(cs['z-index']).toBe('1');
  });
});
