/**
 * @jest-environment jsdom
 */
import * as fs from 'fs';
import * as path from 'path';
import { render } from '@ton-ai/atom';
import { EmojiPicker } from '../dist/components/emoji-picker.js';

function h(type: any, props: Record<string, any> = {}, ...children: any[]): any {
  return { type, props: { ...props }, children: children.flat(), key: (props as any)?.key ?? null };
}

function mountPicker(width: number): HTMLElement {
  const previous = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get(this: HTMLElement) {
      return this.classList?.contains('tgui-picker') ? width : 0;
    },
  });
  try {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const Comp: any = () => h(EmojiPicker as any, { documentUrls: {}, onClose: () => {} });
    render(Comp, container);
    return container;
  } finally {
    if (previous) Object.defineProperty(HTMLElement.prototype, 'clientWidth', previous);
  }
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('emoji picker list width', () => {
  test('grid columns stretch across the full available width', async () => {
    const c = mountPicker(345);
    try {
      await new Promise((r) => setTimeout(r, 80));
      const grid = c.querySelector('.panel[data-panel="emoji"] .emoji-grid--static') as HTMLElement | null;
      expect(grid).not.toBeNull();
      expect(grid!.getAttribute('style') || '').toContain('grid-template-columns:repeat(7, minmax(0, 1fr))');
    } finally {
      if (c.parentNode) c.parentNode.removeChild(c);
    }
  });

  test('columns measure uses the real panel width without extra inner padding', async () => {
    const c = mountPicker(400);
    try {
      await new Promise((r) => setTimeout(r, 80));
      const grid = c.querySelector('.panel[data-panel="emoji"] .emoji-grid--static') as HTMLElement | null;
      expect(grid).not.toBeNull();
      expect(grid!.getAttribute('style') || '').toContain('grid-template-columns:repeat(9, minmax(0, 1fr))');
    } finally {
      if (c.parentNode) c.parentNode.removeChild(c);
    }
  });

  test('picker grid css spans full width and keeps flexible tracks', () => {
    const css = fs.readFileSync(path.join(process.cwd(), 'plugins/gram-ui/dist/styles.css'), 'utf8');
    const grid = /\.tgui-picker \.emoji-grid\s*\{[^}]*\}/.exec(css);
    expect(grid).not.toBeNull();
    expect(grid![0]).toContain('width: 100%');
    expect(grid![0]).toContain('min-width: 0');
    const recent = /\.tgui-picker \.recent-row\s*\{[^}]*\}/.exec(css);
    expect(recent).not.toBeNull();
    expect(recent![0]).toContain('width: 100%');
    const shared = /\.tgui-emoji-grid\s*\{[^}]*\}/.exec(css);
    expect(shared).not.toBeNull();
    expect(shared![0]).toContain('minmax(40px, 1fr)');
    expect(shared![0]).toContain('width: 100%');
  });
});
