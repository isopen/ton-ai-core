/**
 * @jest-environment jsdom
 */
import * as fs from 'fs';
import * as path from 'path';
import { render } from '@ton-ai/atom';
import { setScope } from '@ton-ai/gram-debug';
import { MediaSourceBadge } from '../dist/components/media-source-badge.js';

function h(type: any, props: Record<string, any> = {}, ...children: any[]): any {
  return { type, props: { ...props }, children: children.flat(), key: (props as any)?.key ?? null };
}

function mountDot(source: string): HTMLElement {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const Probe: any = () => h(MediaSourceBadge as any, { source, variant: 'dot' });
  render(Probe, container);
  return container;
}

describe('media source dot', () => {
  beforeAll(() => {
    setScope('gram-ui:media-source-badge', { enabled: true });
  });

  test.each([
    ['memory', 'tgui-media-source-badge--db', 'in-memory'],
    ['persisted', 'tgui-media-source-badge--db', 'gram-db'],
    ['home-server', 'tgui-media-source-badge--srv', 'home-server'],

    ['cdn-server', 'tgui-media-source-badge--srv', 'cdn-server'],
    ['migrate-server', 'tgui-media-source-badge--srv', 'migrate-server'],
    ['stream', 'tgui-media-source-badge--stream', 'stream'],
    ['unknown', 'tgui-media-source-badge--db', 'unknown'],
    ['glyph', 'tgui-media-source-badge--glyph', 'text glyph'],
  ])('source %s renders modifier %s with label %s', async (source, mod, label) => {
    const container = mountDot(source);
    try {
      await new Promise((r) => setTimeout(r, 20));
      const dot = container.querySelector('.tgui-media-source-badge--dot') as HTMLElement;
      expect(dot).not.toBeNull();
      expect(dot.className).toContain(mod);
      expect(dot.getAttribute('title')).toBe(label);
      expect(dot.getAttribute('style') || '').not.toContain('background');
    } finally {
      document.body.removeChild(container);
    }
  });

  test('stream badge renders the red stream label', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const Probe: any = () => h(MediaSourceBadge as any, { source: 'stream', variant: 'badge', absolute: false });
    render(Probe, container);
    await new Promise((r) => setTimeout(r, 20));
    const badge = container.querySelector('.tgui-media-source-badge') as HTMLElement;
    expect(badge).not.toBeNull();
    expect(badge.textContent).toBe('stream');
    expect(badge.getAttribute('style') || '').toContain('background:#ef4444');
    document.body.removeChild(container);
  });

  test('dot styling lives in css', () => {
    const css = fs.readFileSync(path.join(process.cwd(), 'plugins/gram-ui/dist/styles.css'), 'utf8');
    for (const mod of ['db', 'srv', 'stream', 'glyph']) {
      expect(css).toContain(`.tgui-media-source-badge--${mod}`);
    }
    expect(css).toContain('background: var(--dot)');
    expect(css).toContain('@keyframes tgui-dot-pop');
  });
});
