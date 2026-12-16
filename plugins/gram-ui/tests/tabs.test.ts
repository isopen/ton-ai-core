/**
 * @jest-environment jsdom
 */
import { render } from '@ton-ai/atom';
import { Tabs } from '../dist/primitives/tabs.js';

function h(type: any, props: Record<string, any> = {}, ...children: any[]): any {
  return { type, props: { ...props }, children: children.flat(), key: (props as any)?.key ?? null };
}

const ITEMS = [
  { id: 'emoji', label: 'Emoji' },
  { id: 'stickers', label: 'Stickers' },
  { id: 'gif', label: 'GIF' },
];

function mountTabs(props: any): HTMLElement {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const Probe: any = () => h(Tabs as any, { label: 'Content type', items: ITEMS, active: 'emoji', onSelect: () => {}, ...props });
  render(Probe, container);
  return container;
}

describe('tabs primitive', () => {
  test('renders nav with one button per item', () => {
    const c = mountTabs({});
    const nav = c.querySelector('nav.TguiTabs');
    expect(nav).not.toBeNull();
    expect(nav?.getAttribute('aria-label')).toBe('Content type');
    expect(nav?.querySelectorAll('.TguiTabs__tab').length).toBe(3);
    document.body.removeChild(c);
  });

  test('marks only the active tab', () => {
    const c = mountTabs({ active: 'stickers' });
    const tabs = Array.from(c.querySelectorAll('.TguiTabs__tab'));
    expect(tabs.map((el) => el.classList.contains('is-active'))).toEqual([false, true, false]);
    document.body.removeChild(c);
  });

  test('click selects the tab id', () => {
    const seen: string[] = [];
    const c = mountTabs({ onSelect: (id: string) => seen.push(id) });
    (Array.from(c.querySelectorAll('.TguiTabs__tab')).find((el) => el.textContent === 'GIF') as HTMLElement).click();
    expect(seen).toEqual(['gif']);
    document.body.removeChild(c);
  });

  test('renders icons when provided and skips empty aria labels', () => {
    const runtime = require('@ton-ai/atom/jsx-runtime') as any;
    const container = document.createElement('div');
    document.body.appendChild(container);
    const Probe: any = () => runtime.h(Tabs as any, {
      label: 'Sections',
      active: 'a',
      onSelect: () => {},
      items: [{ id: 'a', label: 'A', icon: runtime.h('i', { class: 'mock-icon' }) }, { id: 'b', label: 'B' }],
    });
    render(Probe, container);
    expect(container.querySelectorAll('.TguiTabs__icon .mock-icon').length).toBe(1);
    expect(container.querySelector('.TguiTabs__tab')?.hasAttribute('aria-label')).toBe(false);
    document.body.removeChild(container);
  });

  test('custom className extends the nav', () => {
    const c = mountTabs({ className: 'mock-tabs' });
    expect(c.querySelector('nav.TguiTabs.mock-tabs')).not.toBeNull();
    document.body.removeChild(c);
  });

  test('supports variants, custom classes, attributes, badges and indicators', () => {
    const c = mountTabs({
      variant: 'underline',
      className: 'picker-tabs',
      tabClassName: 'ptab',
      activeClassName: 'active',
      active: 'gif',
      items: [
        { id: 'emoji', label: 'Emoji', attrs: { 'data-tab': 'emoji' } },
        { id: 'gif', label: 'GIF', badge: 3, attrs: { 'data-tab': 'gif' } },
      ],
    });
    const nav = c.querySelector('nav.TguiTabs.TguiTabs_variant_underline.picker-tabs') as HTMLElement;
    expect(nav).not.toBeNull();
    expect(nav.getAttribute('role')).toBe('tablist');
    const buttons = Array.from(c.querySelectorAll('.TguiTabs__tab.ptab')) as HTMLButtonElement[];
    expect(buttons.map((b) => b.getAttribute('data-tab'))).toEqual(['emoji', 'gif']);
    expect(buttons.map((b) => b.getAttribute('role'))).toEqual(['tab', 'tab']);
    expect(buttons.map((b) => b.getAttribute('aria-selected'))).toEqual(['false', 'true']);
    expect(buttons.map((b) => b.classList.contains('active'))).toEqual([false, true]);
    expect(buttons.map((b) => b.classList.contains('is-active'))).toEqual([false, false]);
    expect(buttons.map((b) => b.getAttribute('tabindex'))).toEqual(['-1', '0']);
    expect(c.querySelector('.TguiTabs__badge')?.textContent).toBe('3');
    expect(c.querySelector('.TguiTabs__indicator.tab-underline')).not.toBeNull();
    document.body.removeChild(c);
  });

  test('navigates tabs with arrow, Home and End keys', () => {
    const seen: string[] = [];
    const c = mountTabs({ active: 'stickers', onSelect: (id: string) => seen.push(id) });
    const nav = c.querySelector('nav.TguiTabs') as HTMLElement;
    nav.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    nav.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    nav.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    nav.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    expect(seen).toEqual(['gif', 'emoji', 'emoji', 'gif']);
    document.body.removeChild(c);
  });

  test('skips disabled items during keyboard navigation', () => {
    const seen: string[] = [];
    const c = mountTabs({
      active: 'a',
      onSelect: (id: string) => seen.push(id),
      items: [
        { id: 'a', label: 'A' },
        { id: 'b', label: 'B', disabled: true },
        { id: 'c', label: 'C' },
      ],
    });
    const nav = c.querySelector('nav.TguiTabs') as HTMLElement;
    nav.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(seen).toEqual(['c']);
    const disabled = c.querySelectorAll('.TguiTabs__tab')[1] as HTMLButtonElement;
    expect(disabled.disabled).toBe(true);
    document.body.removeChild(c);
  });
});
