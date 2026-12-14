import { getLogger } from '@ton-ai/gram-debug';
import type { GramState } from './gram-state';

const log = getLogger('gram-browser:media');
const MEDIA_STREAM_PATH = '/media/stream/';

let activeWorker: ServiceWorker | null = null;
let portWorker: ServiceWorker | null = null;
let portClient: unknown = null;
let moduleState: GramState | null = null;
let setupPromise: Promise<void> | null = null;
let controllerListenerAttached = false;
let streamWindowListenersAttached = false;
let swMessageListenerAttached = false;
let lastForceAttachAt = 0;
const KNOWN_TOKENS_MAX = 64;
const knownTokens = new Map<string, { document: any; mime: string }>();

function registerKnownToken(token: string, document: any, mime: string): void {
  knownTokens.delete(token);
  knownTokens.set(token, { document, mime });
  while (knownTokens.size > KNOWN_TOKENS_MAX) {
    const oldest = knownTokens.keys().next().value;
    if (oldest === undefined) break;
    knownTokens.delete(oldest);
  }
}

function repostKnownTokens(worker: ServiceWorker): void {
  for (const [token, info] of knownTokens) {
    worker.postMessage({ type: 'media-token', token, document: info.document, mime: info.mime });
  }
}

function attachMediaChannel(s: GramState, worker: ServiceWorker): boolean {
  const service = s.tgService.current;
  const client = service?.workerClient ?? null;
  if (!service || !client) return false;
  const channel = new MessageChannel();
  if (service.attachMediaPort(channel.port2) === false) {
    try { channel.port1.close(); channel.port2.close(); } catch {}
    return false;
  }
  worker.postMessage({ type: 'media-port', port: channel.port1 }, [channel.port1]);
  repostKnownTokens(worker);
  activeWorker = worker;
  portWorker = worker;
  portClient = client;
  log.info('[media] story streaming channel attached');
  return true;
}

function ensureMediaChannel(worker: ServiceWorker): boolean {
  const client = moduleState?.tgService.current?.workerClient ?? null;
  if (portWorker === worker && portClient === client) return true;
  if (!moduleState) return false;
  return attachMediaChannel(moduleState, worker);
}

function attachControllerListener(s: GramState): void {
  if (controllerListenerAttached || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  controllerListenerAttached = true;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    const controller = navigator.serviceWorker.controller;
    if (!controller) return;
    attachMediaChannel(s, controller);
    log.info('[media] story streaming channel re-attached after controller change');
  });
}

function attachSwMessageListener(): void {
  if (swMessageListenerAttached || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  swMessageListenerAttached = true;
  navigator.serviceWorker.addEventListener('message', (e: any) => {
    if (e?.data?.type !== 'media-need-port' || !moduleState) return;
    const controller = navigator.serviceWorker.controller;
    if (!controller) return;
    const now = Date.now();
    if (now - lastForceAttachAt < 2000) return;
    lastForceAttachAt = now;
    if (!attachMediaChannel(moduleState, controller)) {
      setTimeout(() => {
        const retryController = navigator.serviceWorker.controller;
        if (retryController && moduleState) attachMediaChannel(moduleState, retryController);
      }, 500);
    }
  });
}

function attachStreamWindowListeners(): void {
  if (streamWindowListenersAttached || typeof window === 'undefined') return;
  streamWindowListenersAttached = true;
  window.addEventListener('tg-media-stream-warm', (e: Event) => {
    const detail = (e as CustomEvent).detail || {};
    if (!detail.document?.id || detail.messageId == null) return;
    storyStreamUrl(detail.document, String(detail.messageId));
  });
  window.addEventListener('tg-media-stream-close', (e: Event) => {
    const detail = (e as CustomEvent).detail || {};
    if (detail.documentId == null || detail.messageId == null) return;
    closeStoryStreamByIds(detail.documentId, detail.messageId);
  });
}

function closeStoryStreamByIds(documentId: unknown, messageId: unknown): void {
  const token = String(messageId) + ':' + String(documentId);
  knownTokens.delete(token);
  const controller = (typeof navigator !== 'undefined' && 'serviceWorker' in navigator)
    ? navigator.serviceWorker.controller
    : null;
  if (controller) controller.postMessage({ type: 'media-close', token });
}

export function closeStoryStream(document: any, key: string): void {
  if (!document?.id) return;
  closeStoryStreamByIds(document.id, key);
}

function waitForActivation(reg: ServiceWorkerRegistration): Promise<ServiceWorker | null> {
  const candidate = reg.active || reg.installing || reg.waiting;
  if (!candidate) return Promise.resolve(null);
  if (candidate.state === 'activated') return Promise.resolve(candidate);
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      candidate.removeEventListener('statechange', onChange);
      resolve(null);
    }, 10_000);
    const onChange = () => {
      if (candidate.state !== 'activated') return;
      clearTimeout(timer);
      candidate.removeEventListener('statechange', onChange);
      resolve(candidate);
    };
    candidate.addEventListener('statechange', onChange);
  });
}

export function setupStoryStreaming(s: GramState): Promise<void> {
  moduleState = s;
  attachControllerListener(s);
  attachStreamWindowListeners();
  attachSwMessageListener();
  if (activeWorker) return Promise.resolve();
  if (setupPromise) return setupPromise;
  setupPromise = (async () => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    try {
      const reg = await navigator.serviceWorker.register('/sw.js');
      const worker = await waitForActivation(reg);
      if (!worker) {
        setupPromise = null;
        return;
      }
      if (!navigator.serviceWorker.controller) {
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, 3000);
          navigator.serviceWorker.addEventListener('controllerchange', () => {
            clearTimeout(timer);
            resolve();
          }, { once: true });
        });
      }
      if (!navigator.serviceWorker.controller) {
        setupPromise = null;
        navigator.serviceWorker.addEventListener('controllerchange', () => {
          void setupStoryStreaming(s);
        }, { once: true });
        return;
      }
      attachMediaChannel(s, worker);
    } catch (e: any) {
      setupPromise = null;
      log.warn('[media] story streaming setup failed: ' + (e?.message || e));
    }
  })();
  return setupPromise;
}

export function storyStreamUrl(document: any, key: string): string | null {
  const controller = (typeof navigator !== 'undefined' && 'serviceWorker' in navigator)
    ? navigator.serviceWorker.controller
    : null;
  if (!controller || !document?.id) return null;
  if (!ensureMediaChannel(controller)) return null;
  activeWorker = controller;
  const token = key + ':' + String(document.id);
  const mime = document.mime_type || 'video/mp4';
  registerKnownToken(token, document, mime);
  controller.postMessage({
    type: 'media-token',
    token,
    document,
    mime,
  });
  return MEDIA_STREAM_PATH + encodeURIComponent(token);
}
