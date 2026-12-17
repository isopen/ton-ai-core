/**
 * @jest-environment jsdom
 */
import * as fs from 'fs';
import * as path from 'path';
import { render } from '@ton-ai/atom';
import { setScope } from '@ton-ai/gram-debug';
import { Image } from '../dist/primitives/image.js';

function h(type: any, props: Record<string, any> = {}, ...children: any[]): any {
  return { type, props: { ...props }, children: children.flat(), key: (props as any)?.key ?? null };
}

function logLines(spy: jest.SpyInstance): string[] {
  return spy.mock.calls.map((args) => args.map((a) => String(a)).join(' '));
}

const PAYLOAD = 'A'.repeat(4096);
const DATA_URL = 'data:image/jpeg;base64,' + PAYLOAD;

afterEach(() => {
  document.body.innerHTML = '';
  setScope('gram-ui:image', { enabled: true, level: 'info' });
});

describe('image logging stays bounded and never dumps inline base64', () => {
  test('info logging sanitizes a data-url id and skips per-render lines', () => {
    setScope('gram-ui:image', { enabled: true, level: 'info' });
    const spy = jest.spyOn(console, 'log').mockImplementation(() => {});
    const container = document.createElement('div');
    document.body.appendChild(container);
    render(() => h(Image as any, {
      image: {
        id: DATA_URL,
        width: 160,
        height: 160,
        thumbnail: { url: DATA_URL, width: 40, height: 40 },
        original: { url: DATA_URL, width: 160, height: 160 },
      },
      lazy: false,
    }), container);
    const lines = logLines(spy);
    spy.mockRestore();
    expect(lines.some((line) => line.includes(PAYLOAD))).toBe(false);
    expect(lines.some((line) => line.includes('data:image/jpeg;base64(len=' + DATA_URL.length + ')'))).toBe(true);
    expect(lines.some((line) => line.includes('[Image] render'))).toBe(false);
  });

  test('debug logging renders the id as a type+length summary instead of the payload', () => {
    setScope('gram-ui:image', { enabled: true, level: 'debug' });
    const spy = jest.spyOn(console, 'log').mockImplementation(() => {});
    const container = document.createElement('div');
    document.body.appendChild(container);
    render(() => h(Image as any, {
      image: {
        id: DATA_URL,
        width: 160,
        height: 160,
        thumbnail: { url: DATA_URL, width: 40, height: 40 },
      },
      lazy: false,
    }), container);
    const lines = logLines(spy);
    spy.mockRestore();
    expect(lines.some((line) => line.includes(PAYLOAD))).toBe(false);
    expect(lines.some((line) => line.includes('[Image] render data:image/jpeg;base64(len=' + DATA_URL.length + ')'))).toBe(true);
  });
});

describe('hot per-frame diagnostics are opt-in debug logs', () => {
  const read = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), 'utf8');

  test('tgs worker frame logs and pixel diff sampling are gated behind debug', () => {
    const src = read('plugins/gram-ui/src/utils/animated-renderer/tgs.worker.ts');
    expect(src).toContain("function debugFrameLogging(): boolean {\n  return isEnabled('gram-ui:tgs', 'debug');\n}");
    expect(src).toMatch(/function logFrameDiff[\s\S]*?if \(!debugFrameLogging\(\)\) return;/);
    expect(src).not.toContain("log.info('[tgs-worker] render start'");
    expect(src).not.toContain("log.info('[tgs-worker] render done'");
    expect(src).not.toContain("log.info('[tgs-worker] diff'");
    expect(src).not.toContain("log.info('[tgs-worker] diff summary'");
    expect(src).not.toContain("log.info('[tgs-worker] STATIC-JSON");
  });

  test('message view does not stringify full message JSON at info level', () => {
    const src = read('plugins/gram-ui/src/components/message-view.tsx');
    expect(src).not.toContain("fallbackLog.info('[msg-json]");
    expect(src).toContain("isEnabled('gram-ui:fallback', 'debug')");
  });
});
