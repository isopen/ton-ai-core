/**
 * @jest-environment jsdom
 */
import { GramMediaRouter } from '../src/router.js';
import { makeHost, makeTransport, makeVideoDocument, makeBytes, actionsOfType, flushMicrotasks } from './helpers.js';

class FakeSourceBuffer {
  updating = false;
  buffered = { length: 0 };
  appended: ArrayBuffer[] = [];
  private listeners: Record<string, Array<() => void>> = {};

  addEventListener(type: string, fn: () => void): void {
    (this.listeners[type] ||= []).push(fn);
  }

  appendBuffer(chunk: ArrayBuffer): void {
    this.appended.push(chunk);
    this.buffered = { length: 1 };
    this.updating = true;
    void Promise.resolve().then(() => {
      this.updating = false;
      for (const fn of this.listeners.updateend || []) fn();
    });
  }
}

class FakeMediaSource {
  static instances: FakeMediaSource[] = [];
  static isTypeSupported = (): boolean => true;

  private listeners: Record<string, Array<() => void>> = {};
  sb = new FakeSourceBuffer();
  ended = false;

  constructor() {
    FakeMediaSource.instances.push(this);
  }

  addEventListener(type: string, fn: () => void): void {
    (this.listeners[type] ||= []).push(fn);
  }

  addSourceBuffer(): FakeSourceBuffer {
    return this.sb;
  }

  endOfStream(): void {
    this.ended = true;
  }

  fire(type: string): void {
    for (const fn of this.listeners[type] || []) fn();
  }
}

async function waitFor(cond: () => boolean, timeoutMs = 10_000): Promise<void> {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > timeoutMs) throw new Error('waitFor timeout');
    await new Promise((r) => setTimeout(r, 5));
  }
}

describe('GramMediaRouter video MSE streaming', () => {
  let originalCreate: any;
  let originalMediaSource: any;

  beforeAll(() => {
    originalMediaSource = (globalThis as any).MediaSource;
    (globalThis as any).MediaSource = FakeMediaSource;
    originalCreate = (URL as any).createObjectURL;
    (URL as any).createObjectURL = (obj: any): string => obj instanceof FakeMediaSource ? 'blob:mse-url' : originalCreate(obj);
  });

  afterAll(() => {
    if (originalMediaSource === undefined) delete (globalThis as any).MediaSource;
    else (globalThis as any).MediaSource = originalMediaSource;
    (URL as any).createObjectURL = originalCreate;
    FakeMediaSource.instances = [];
  });

  test('the MSE url is dispatched before sourceopen and chunks are appended as they arrive', async () => {
    let emit!: (data: ArrayBuffer, final: boolean, fileType: string) => void;
    let finish!: () => void;
    const streamed = new Promise<{ cacheSource?: string }>((resolve) => {
      finish = () => resolve({});
    });
    const transport = makeTransport({
      startVideoStream: (_doc: any, onChunk: any) => {
        emit = onChunk;
        return streamed;
      },
    });
    const { host, actions, setTransport } = makeHost();
    const router = new GramMediaRouter(host);
    setTransport(transport);
    router.attach();

    window.dispatchEvent(new CustomEvent('tg-download-document', {
      detail: { document: makeVideoDocument(5000, 'mse-video-1', { attributes: [{ _: 'documentAttributeVideo', supports_streaming: true, duration: 5 }] }), messageId: 'story:user_111:7', priority: 32, ctx: 'story' },
    }));

    await waitFor(() => actionsOfType(actions, 'UPDATE_MESSAGE_DOCUMENT').length > 0);
    const first = actionsOfType(actions, 'UPDATE_MESSAGE_DOCUMENT')[0];
    expect(first.messageId).toBe('story:user_111:7');
    expect(first.url).toBe('blob:mse-url');
    expect(first.cacheSource).toBe('stream');

    const mse = FakeMediaSource.instances[0];
    expect(mse).toBeTruthy();
    mse.fire('sourceopen');
    emit(makeBytes(128), false, 'storage.filePartial');
    finish();
    await flushMicrotasks(50);

    expect(mse.sb.appended.length).toBe(1);
    expect(mse.ended).toBe(true);
    const urls = actionsOfType(actions, 'UPDATE_MESSAGE_DOCUMENT').filter((a) => a.messageId === 'story:user_111:7').map((a) => a.url);
    expect(urls).toEqual(['blob:mse-url']);
  });
});
