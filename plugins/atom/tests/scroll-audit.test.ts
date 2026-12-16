/**
 * @jest-environment jsdom
 */

import { render } from '../src/render.js';
import { VirtualList } from '../src/virtual-list.js';
import { useState } from '../src/hooks.js';
import type { ComponentType, VNode } from '../src/vdom.js';
import { TEXT } from '../src/vdom.js';

function h(type: any, props: Record<string, any> = {}, ...children: any[]): VNode {
  const flatChildren: VNode[] = [];
  for (const c of children) {
    if (c == null || c === false || c === true) continue;
    if (Array.isArray(c)) { flatChildren.push(...c); continue; }
    if (typeof c === 'string' || typeof c === 'number') {
      flatChildren.push({ type: TEXT, props: { nodeValue: String(c) }, children: [], key: null });
    } else {
      flatChildren.push(c);
    }
  }
  return { type, props: { ...props }, children: flatChildren, key: (props as any)?.key ?? null };
}

function generateItems(n: number): { id: number; label: string }[] {
  return Array.from({ length: n }, (_, i) => ({ id: i, label: `Item ${i}` }));
}

function listElOf(container: HTMLElement): HTMLElement {
  return container.querySelector('[style*="overflow-y"]') as HTMLElement;
}

function frames(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
}

describe('scroll audit regressions', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  afterEach(() => {
    delete (HTMLElement.prototype as any).clientHeight;
    delete (HTMLElement.prototype as any).scrollHeight;
  });

  test('a restore key on the first row is not replaced by the startAtBottom mount pin', async () => {
    const items = generateItems(100);
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 200 });
    Object.defineProperty(HTMLElement.prototype, 'scrollHeight', { configurable: true, get: () => 5000 });
    const App: ComponentType = () =>
      h('div', { style: { height: '200px' } },
        h(VirtualList as any, {
          data: items,
          itemHeight: 50,
          containerHeight: 200,
          startAtBottom: true,
          initialScrollKey: '0',
          renderItem: ({ item }: { item: { id: number; label: string } }) =>
            h('div', { key: item.id }, item.label),
        }));
    const container = document.createElement('div');
    document.body.appendChild(container);
    render(App, container);
    await frames();
    expect(listElOf(container).scrollTop).toBe(0);
  });

  test('a scrollToKey jump is kept when startAtBottom later flips to true', async () => {
    const items = generateItems(100);
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 200 });
    Object.defineProperty(HTMLElement.prototype, 'scrollHeight', { configurable: true, get: () => 5000 });
    let setStart: ((v: boolean) => void) | null = null;
    const App: ComponentType = () => {
      const [startAtBottom, set] = useState(false);
      setStart = set;
      return h('div', { style: { height: '200px' } },
        h(VirtualList as any, {
          data: items,
          itemHeight: 50,
          containerHeight: 200,
          startAtBottom,
          scrollToKey: '30',
          renderItem: ({ item }: { item: { id: number; label: string } }) =>
            h('div', { key: item.id }, item.label),
        }));
    };
    const container = document.createElement('div');
    document.body.appendChild(container);
    render(App, container);
    await frames();
    const listEl = listElOf(container);
    expect(listEl.scrollTop).toBe(1500);
    setStart!(true);
    await frames();
    expect(listEl.scrollTop).toBe(1500);
  });

  test('requests older history automatically when the loaded content does not fill the viewport', async () => {
    const items = generateItems(5);
    const onNearTop = jest.fn();
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 500 });
    Object.defineProperty(HTMLElement.prototype, 'scrollHeight', { configurable: true, get: () => 300 });
    const App: ComponentType = () =>
      h('div', { style: { height: '200px' } },
        h(VirtualList as any, {
          data: items,
          itemHeight: 50,
          containerHeight: 500,
          onNearTop,
          renderItem: ({ item }: { item: { id: number; label: string } }) =>
            h('div', { key: item.id }, item.label),
        }));
    const container = document.createElement('div');
    document.body.appendChild(container);
    render(App, container);
    await frames();
    expect(onNearTop).toHaveBeenCalledTimes(1);
  });

  test('near-top loading can fire again after the loader finishes', async () => {
    const items = generateItems(100);
    const onNearTop = jest.fn();
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 200 });
    Object.defineProperty(HTMLElement.prototype, 'scrollHeight', { configurable: true, get: () => 5000 });
    let setLoading: ((v: boolean) => void) | null = null;
    const App: ComponentType = () => {
      const [loading, set] = useState(false);
      setLoading = set;
      return h('div', { style: { height: '200px' } },
        h(VirtualList as any, {
          data: items,
          itemHeight: 50,
          containerHeight: 200,
          onNearTop,
          topLoader: loading ? h('span', { key: 'loader' }, 'loading') : null,
          renderItem: ({ item }: { item: { id: number; label: string } }) =>
            h('div', { key: item.id }, item.label),
        }));
    };
    const container = document.createElement('div');
    document.body.appendChild(container);
    render(App, container);
    await new Promise((resolve) => queueMicrotask(() => resolve(undefined)));
    const listEl = listElOf(container);
    listEl.dispatchEvent(new Event('scroll'));
    expect(onNearTop).toHaveBeenCalledTimes(1);
    setLoading!(true);
    await frames();
    setLoading!(false);
    await frames();
    listEl.dispatchEvent(new Event('scroll'));
    expect(onNearTop).toHaveBeenCalledTimes(2);
  });
});
