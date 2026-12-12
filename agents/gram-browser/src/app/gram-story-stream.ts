import { getLogger } from '@ton-ai/gram-debug';
import type { GramState } from './gram-state';

const log = getLogger('gram-browser:media');
const MEDIA_STREAM_PATH = '/media/stream/';

let activeWorker: ServiceWorker | null = null;
let setupPromise: Promise<void> | null = null;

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
      const channel = new MessageChannel();
      worker.postMessage({ type: 'media-port', port: channel.port1 }, [channel.port1]);
      s.tgService.current?.attachMediaPort(channel.port2);
      activeWorker = worker;
      log.info('[media] story streaming channel attached');
    } catch (e: any) {
      setupPromise = null;
      log.warn('[media] story streaming setup failed: ' + (e?.message || e));
    }
  })();
  return setupPromise;
}

export function storyStreamUrl(document: any, key: string): string | null {
  if (!activeWorker || !document?.id) return null;
  const token = key + ':' + String(document.id);
  activeWorker.postMessage({
    type: 'media-token',
    token,
    document,
    mime: document.mime_type || 'video/mp4',
  });
  return MEDIA_STREAM_PATH + encodeURIComponent(token);
}
