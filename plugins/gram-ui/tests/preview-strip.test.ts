/**
 * @jest-environment jsdom
 */
import { render } from '@ton-ai/atom';
import { h } from '@ton-ai/atom/jsx-runtime';
import { PreviewStrip, type PreviewStripHandle } from '../dist/primitives/preview-strip.js';

const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));

function mountStrip(extraProps: Record<string, any> = {}) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const controllerRef: { current: PreviewStripHandle | null } = { current: null };
  const Host: any = () => h(PreviewStrip as any, {
    as: 'ul',
    className: 'test-strip',
    controllerRef,
    ...extraProps,
  }, h('li', { key: 'a' }, 'A'), h('li', { key: 'b' }, 'B'));
  render(Host, container);
  return { container, controllerRef };
}

describe('PreviewStrip', () => {
  test('renders the configured tag, label and children', async () => {
    const { container } = mountStrip({ as: 'nav', ariaLabel: 'Previews' });
    await tick();
    const strip = container.querySelector('nav.test-strip') as HTMLElement;
    expect(strip).not.toBeNull();
    expect(strip.getAttribute('aria-label')).toBe('Previews');
    expect(strip.querySelectorAll('li')).toHaveLength(2);
    container.remove();
  });

  test('vertical wheel scrolls horizontally and clamps the offset', async () => {
    const { container } = mountStrip();
    await tick();
    const strip = container.querySelector('.test-strip') as HTMLElement;
    Object.defineProperty(strip, 'scrollWidth', { value: 500, configurable: true });
    Object.defineProperty(strip, 'clientWidth', { value: 200, configurable: true });
    Object.defineProperty(strip, 'scrollLeft', { value: 0, writable: true, configurable: true });
    const wheel = new WheelEvent('wheel', { deltaY: 120, bubbles: true, cancelable: true });
    strip.dispatchEvent(wheel);
    expect(strip.scrollLeft).toBe(120);
    expect(wheel.defaultPrevented).toBe(true);
    strip.dispatchEvent(new WheelEvent('wheel', { deltaY: 500, bubbles: true, cancelable: true }));
    expect(strip.scrollLeft).toBe(300);
    container.remove();
  });

  test('pointer swipe scrolls and suppresses the following click', async () => {
    let clicks = 0;
    const child = h('button', { key: 'btn', type: 'button', onClick: () => { clicks += 1; } }, 'Tap');
    const Host: any = () => h(PreviewStrip as any, { as: 'div', className: 'swipe-strip' }, child);
    const container = document.createElement('div');
    document.body.appendChild(container);
    render(Host, container);
    await tick();
    const swipe = container.querySelector('.swipe-strip') as HTMLElement;
    Object.defineProperty(swipe, 'scrollWidth', { value: 500, configurable: true });
    Object.defineProperty(swipe, 'clientWidth', { value: 200, configurable: true });
    Object.defineProperty(swipe, 'scrollLeft', { value: 10, writable: true, configurable: true });
    swipe.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 200, button: 0 } as any));
    expect(swipe.classList.contains('dragging')).toBe(true);
    window.dispatchEvent(new MouseEvent('pointermove', { clientX: 150 } as any));
    expect(swipe.scrollLeft).toBe(60);
    window.dispatchEvent(new MouseEvent('pointerup', {} as any));
    expect(swipe.classList.contains('dragging')).toBe(false);
    const button = swipe.querySelector('button') as HTMLElement;
    button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(clicks).toBe(0);
    button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(clicks).toBe(1);
    container.remove();
  });

  test('vertical strip scrolls with wheel and pointer drag', async () => {
    const { container } = mountStrip({ orientation: 'vertical' });
    await tick();
    const strip = container.querySelector('.test-strip') as HTMLElement;
    Object.defineProperty(strip, 'scrollHeight', { value: 500, configurable: true });
    Object.defineProperty(strip, 'clientHeight', { value: 200, configurable: true });
    Object.defineProperty(strip, 'scrollTop', { value: 0, writable: true, configurable: true });
    const wheel = new WheelEvent('wheel', { deltaY: 120, bubbles: true, cancelable: true });
    strip.dispatchEvent(wheel);
    expect(strip.scrollTop).toBe(120);
    expect(wheel.defaultPrevented).toBe(true);
    strip.scrollTop = 10;
    strip.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientY: 200, button: 0 } as any));
    expect(strip.classList.contains('dragging')).toBe(true);
    window.dispatchEvent(new MouseEvent('pointermove', { clientY: 150 } as any));
    expect(strip.scrollTop).toBe(60);
    window.dispatchEvent(new MouseEvent('pointerup', {} as any));
    expect(strip.classList.contains('dragging')).toBe(false);
    container.remove();
  });

  test('wheel and drag can be disabled per instance', async () => {
    const { container } = mountStrip({ wheel: false, drag: false });
    await tick();
    const strip = container.querySelector('.test-strip') as HTMLElement;
    Object.defineProperty(strip, 'scrollWidth', { value: 500, configurable: true });
    Object.defineProperty(strip, 'clientWidth', { value: 200, configurable: true });
    Object.defineProperty(strip, 'scrollLeft', { value: 0, writable: true, configurable: true });
    const wheel = new WheelEvent('wheel', { deltaY: 120, bubbles: true, cancelable: true });
    strip.dispatchEvent(wheel);
    expect(strip.scrollLeft).toBe(0);
    expect(wheel.defaultPrevented).toBe(false);
    strip.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 200, button: 0 } as any));
    expect(strip.classList.contains('dragging')).toBe(false);
    window.dispatchEvent(new MouseEvent('pointerup', {} as any));
    container.remove();
  });

  test('controller centers a child and resets scroll with options', async () => {
    const { container, controllerRef } = mountStrip();
    await tick();
    const strip = container.querySelector('.test-strip') as HTMLElement;
    const child = strip.querySelector('li') as HTMLElement;
    const rect = (left: number, width: number) => ({ left, width, right: left + width, top: 0, bottom: 20, height: 20, x: left, y: 0, toJSON: () => ({}) } as DOMRect);
    strip.getBoundingClientRect = () => rect(0, 100);
    child.getBoundingClientRect = () => rect(120, 20);
    Object.defineProperty(strip, 'scrollWidth', { value: 400, configurable: true });
    Object.defineProperty(strip, 'clientWidth', { value: 100, configurable: true });
    Object.defineProperty(strip, 'scrollLeft', { value: 0, writable: true, configurable: true });
    controllerRef.current!.scrollToChild(child, { animate: false });
    expect(strip.scrollLeft).toBe(80);
    controllerRef.current!.reset();
    expect(strip.scrollLeft).toBe(0);
    container.remove();
  });
});
