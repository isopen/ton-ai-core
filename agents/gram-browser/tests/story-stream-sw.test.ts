/**
 * @jest-environment jsdom
 */
import { MessageChannel as NodeMessageChannel } from 'node:worker_threads';

function fakeWorker(name: string): any {
  return {
    name,
    state: 'activated',
    postMessage: jest.fn(),
  };
}

describe('story streaming service worker lifecycle', () => {
  const originalServiceWorker = (navigator as any).serviceWorker;

  beforeEach(() => {
    jest.resetModules();
    if (!(globalThis as any).MessageChannel) {
      (globalThis as any).MessageChannel = NodeMessageChannel;
    }
    if (!(window as any).MessageChannel) {
      (window as any).MessageChannel = NodeMessageChannel;
    }
  });

  afterEach(() => {
    Object.defineProperty(navigator, 'serviceWorker', {
      value: originalServiceWorker,
      configurable: true,
    });
  });

  test('re-attaches the media port when the service worker controller changes', async () => {
    const firstWorker = fakeWorker('first');
    const secondWorker = fakeWorker('second');
    const listeners: Record<string, any> = {};
    const attachCalls: any[] = [];
    const serviceWorkerMock: any = {
      controller: firstWorker,
      register: jest.fn(async () => ({ active: firstWorker, installing: null, waiting: null })),
      addEventListener: jest.fn((type: string, fn: any) => { listeners[type] = fn; }),
      removeEventListener: jest.fn(),
    };
    Object.defineProperty(navigator, 'serviceWorker', { value: serviceWorkerMock, configurable: true });
    const state: any = {
      tgService: {
        current: {
          workerClient: {},
          attachMediaPort: jest.fn((port: any) => { attachCalls.push(port); return true; }),
        },
      },
    };
    const mod = require('../src/app/gram-story-stream');
    await mod.setupStoryStreaming(state);
    expect(firstWorker.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'media-port' }),
      expect.anything(),
    );
    expect(attachCalls.length).toBe(1);
    expect(listeners.controllerchange).toBeTruthy();

    serviceWorkerMock.controller = secondWorker;
    listeners.controllerchange();
    expect(secondWorker.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'media-port' }),
      expect.anything(),
    );
    expect(attachCalls.length).toBe(2);

    const url = mod.storyStreamUrl({ id: 555, mime_type: 'video/mp4' }, 'story:user_1:2');
    expect(url).toContain('/media/stream/');
    expect(secondWorker.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'media-token', token: 'story:user_1:2:555' }),
    );
    expect(firstWorker.postMessage).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: 'media-token' }),
    );
  });

  test('re-attaches the port lazily when the controller was replaced without an event', async () => {
    const firstWorker = fakeWorker('first');
    const restartedWorker = fakeWorker('restarted');
    const listeners: Record<string, any> = {};
    const attachCalls: any[] = [];
    const serviceWorkerMock: any = {
      controller: firstWorker,
      register: jest.fn(async () => ({ active: firstWorker, installing: null, waiting: null })),
      addEventListener: jest.fn((type: string, fn: any) => { listeners[type] = fn; }),
      removeEventListener: jest.fn(),
    };
    Object.defineProperty(navigator, 'serviceWorker', { value: serviceWorkerMock, configurable: true });
    const state: any = {
      tgService: {
        current: {
          workerClient: {},
          attachMediaPort: jest.fn((port: any) => { attachCalls.push(port); return true; }),
        },
      },
    };
    const mod = require('../src/app/gram-story-stream');
    await mod.setupStoryStreaming(state);
    expect(attachCalls.length).toBe(1);

    serviceWorkerMock.controller = restartedWorker;
    const url = mod.storyStreamUrl({ id: 777, mime_type: 'video/mp4' }, 'story:user_9:1');
    expect(url).toContain('/media/stream/');
    expect(attachCalls.length).toBe(2);
    const messages = restartedWorker.postMessage.mock.calls.map((c: any[]) => c[0]?.type);
    expect(messages).toEqual(['media-port', 'media-token']);
  });

  test('returns null when there is no controlling service worker', async () => {
    const orphanWorker = fakeWorker('orphan');
    const serviceWorkerMock: any = {
      controller: orphanWorker,
      register: jest.fn(async () => ({ active: orphanWorker, installing: null, waiting: null })),
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
    };
    Object.defineProperty(navigator, 'serviceWorker', { value: serviceWorkerMock, configurable: true });
    const state: any = { tgService: { current: { workerClient: {}, attachMediaPort: jest.fn(() => true) } } };
    const mod = require('../src/app/gram-story-stream');
    await mod.setupStoryStreaming(state);
    serviceWorkerMock.controller = null;
    expect(mod.storyStreamUrl({ id: 1, mime_type: 'video/mp4' }, 'story:user_1:1')).toBeNull();
  });

  test('does not post a media port when the transport is not ready and attaches on a later request', async () => {
    const worker = fakeWorker('worker');
    const serviceWorkerMock: any = {
      controller: worker,
      register: jest.fn(async () => ({ active: worker, installing: null, waiting: null })),
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
    };
    Object.defineProperty(navigator, 'serviceWorker', { value: serviceWorkerMock, configurable: true });
    const state: any = { tgService: { current: { workerClient: null, attachMediaPort: jest.fn(() => false) } } };
    const mod = require('../src/app/gram-story-stream');
    await mod.setupStoryStreaming(state);
    expect(worker.postMessage).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: 'media-port' }),
      expect.anything(),
    );
    expect(mod.storyStreamUrl({ id: 5, mime_type: 'video/mp4' }, 'story:user_5:1')).toBeNull();

    const attach = jest.fn(() => true);
    state.tgService.current = { workerClient: {}, attachMediaPort: attach };
    const url = mod.storyStreamUrl({ id: 5, mime_type: 'video/mp4' }, 'story:user_5:1');
    expect(url).toContain('/media/stream/');
    expect(attach).toHaveBeenCalledTimes(1);
    expect(worker.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'media-port' }),
      expect.anything(),
    );
  });

  test('re-posts known tokens to the new worker after a controller change', async () => {
    const firstWorker = fakeWorker('first');
    const secondWorker = fakeWorker('second');
    const listeners: Record<string, any> = {};
    const serviceWorkerMock: any = {
      controller: firstWorker,
      register: jest.fn(async () => ({ active: firstWorker, installing: null, waiting: null })),
      addEventListener: jest.fn((type: string, fn: any) => { listeners[type] = fn; }),
      removeEventListener: jest.fn(),
    };
    Object.defineProperty(navigator, 'serviceWorker', { value: serviceWorkerMock, configurable: true });
    const state: any = { tgService: { current: { workerClient: {}, attachMediaPort: jest.fn(() => true) } } };
    const mod = require('../src/app/gram-story-stream');
    await mod.setupStoryStreaming(state);
    const url = mod.storyStreamUrl({ id: 42, mime_type: 'video/mp4' }, 'story:user_3:9');
    expect(url).toContain('/media/stream/');

    serviceWorkerMock.controller = secondWorker;
    listeners.controllerchange();
    expect(secondWorker.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'media-token', token: 'story:user_3:9:42' }),
    );
  });

  test('window stream warm and close events post tokens to the controller', async () => {
    const worker = fakeWorker('worker');
    const serviceWorkerMock: any = {
      controller: worker,
      register: jest.fn(async () => ({ active: worker, installing: null, waiting: null })),
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
    };
    Object.defineProperty(navigator, 'serviceWorker', { value: serviceWorkerMock, configurable: true });
    const state: any = { tgService: { current: { workerClient: {}, attachMediaPort: jest.fn(() => true) } } };
    const mod = require('../src/app/gram-story-stream');
    await mod.setupStoryStreaming(state);

    window.dispatchEvent(new CustomEvent('tg-media-stream-warm', { detail: { document: { id: 9, mime_type: 'video/mp4' }, messageId: 42 } }));
    expect(worker.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'media-token', token: '42:9' }),
    );

    window.dispatchEvent(new CustomEvent('tg-media-stream-close', { detail: { documentId: 9, messageId: 42 } }));
    expect(worker.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'media-close', token: '42:9' }),
    );
  });

  test('SW media-need-port message forces channel re-attach and token repost', async () => {
    const worker = fakeWorker('worker');
    const listeners: Record<string, any> = {};
    const serviceWorkerMock: any = {
      controller: worker,
      register: jest.fn(async () => ({ active: worker, installing: null, waiting: null })),
      addEventListener: jest.fn((type: string, fn: any) => { listeners[type] = fn; }),
      removeEventListener: jest.fn(),
    };
    Object.defineProperty(navigator, 'serviceWorker', { value: serviceWorkerMock, configurable: true });
    const attach = jest.fn(() => true);
    const state: any = { tgService: { current: { workerClient: {}, attachMediaPort: attach } } };
    const mod = require('../src/app/gram-story-stream');
    await mod.setupStoryStreaming(state);
    mod.storyStreamUrl({ id: 42, mime_type: 'video/mp4' }, 'story:user_3:9');
    const attachCallsBefore = attach.mock.calls.length;
    expect(listeners.message).toBeTruthy();
    listeners.message({ data: { type: 'media-need-port' } });
    expect(attach.mock.calls.length).toBeGreaterThan(attachCallsBefore);
    expect(worker.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'media-token', token: 'story:user_3:9:42' }),
    );
  });

  test('stream listeners attach even when SW activation fails at setup', async () => {
    const worker = fakeWorker('worker');
    const serviceWorkerMock: any = {
      controller: null,
      register: jest.fn(async () => ({ active: null, installing: null, waiting: null })),
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
    };
    Object.defineProperty(navigator, 'serviceWorker', { value: serviceWorkerMock, configurable: true });
    const attach = jest.fn(() => true);
    const state: any = { tgService: { current: { workerClient: {}, attachMediaPort: attach } } };
    const mod = require('../src/app/gram-story-stream');
    await mod.setupStoryStreaming(state);
    serviceWorkerMock.controller = worker;
    window.dispatchEvent(new CustomEvent('tg-media-stream-warm', { detail: { document: { id: 9, mime_type: 'video/mp4' }, messageId: 42 } }));
    expect(attach.mock.calls.length).toBeGreaterThan(0);
    expect(worker.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'media-token', token: '42:9' }),
    );
  });
});
