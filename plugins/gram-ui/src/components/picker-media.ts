import { useCallback, useEffect, useState, useSyncExternalStore } from '@ton-ai/atom/hooks';
import { retainPhotoBlobUrl, releasePhotoBlobUrl } from './media-source.js';

export type PickerMediaKind = 'video' | 'tgs' | 'img';

const mediaUrls = new Map<string, string>();
const mediaKinds = new Map<string, PickerMediaKind>();
const urlKinds = new Map<string, PickerMediaKind>();
const revokedUrls = new Set<string>();
const listeners = new Set<() => void>();

function normalizeKind(kind: any): PickerMediaKind | null {
  return kind === 'video' || kind === 'tgs' || kind === 'img' ? kind : null;
}

function notify(): void {
  for (const listener of [...listeners]) {
    try { listener(); } catch {}
  }
}

export function getPickerDocUrl(docId: string | number | undefined): string {
  const id = docId != null ? String(docId) : '';
  if (!id) return '';
  const url = mediaUrls.get(id) || '';
  return url && !revokedUrls.has(url) ? url : '';
}

export function getPickerDocKind(docId: string | number | undefined): PickerMediaKind | null {
  const id = docId != null ? String(docId) : '';
  if (!id) return null;
  const url = getPickerDocUrl(id);
  const direct = mediaKinds.get(id);
  if (direct) return direct;
  if (url) return urlKinds.get(url) || null;
  return null;
}

export function isPickerUrlRevoked(url: string): boolean {
  return !!url && revokedUrls.has(url);
}

if (typeof window !== 'undefined') {
  window.addEventListener('tg-emoji-url', (e: Event) => {
    const detail = (e as CustomEvent).detail || {};
    if (!detail.url) return;
    const id = detail.docId != null ? String(detail.docId) : '';
    const url = String(detail.url);
    const kind = normalizeKind(detail.kind) || urlKinds.get(url) || null;
    let changed = false;
    if (id && mediaUrls.get(id) !== url) {
      mediaUrls.set(id, url);
      changed = true;
    }
    if (kind) {
      urlKinds.set(url, kind);
      if (id && mediaKinds.get(id) !== kind) {
        mediaKinds.set(id, kind);
        changed = true;
      }
    }
    if (revokedUrls.delete(url)) changed = true;
    if (changed) notify();
  });
  window.addEventListener('tg-emoji-url-kind', (e: Event) => {
    const detail = (e as CustomEvent).detail || {};
    if (!detail.url) return;
    const kind = normalizeKind(detail.kind);
    if (!kind) return;
    const url = String(detail.url);
    if (urlKinds.get(url) === kind) return;
    urlKinds.set(url, kind);
    let changed = false;
    for (const [id, current] of mediaUrls) {
      if (current === url && mediaKinds.get(id) !== kind) {
        mediaKinds.set(id, kind);
        changed = true;
      }
    }
    if (changed) notify();
  });
  window.addEventListener('tg-emoji-kind', (e: Event) => {
    const detail = (e as CustomEvent).detail || {};
    if (!detail.docId) return;
    const kind = normalizeKind(detail.kind);
    if (!kind) return;
    const id = String(detail.docId);
    if (mediaKinds.get(id) === kind) return;
    mediaKinds.set(id, kind);
    notify();
  });
  window.addEventListener('tg-emoji-url-revoked', (e: Event) => {
    const detail = (e as CustomEvent).detail || {};
    if (!detail.url) return;
    const url = String(detail.url);
    revokedUrls.add(url);
    let changed = false;
    for (const [id, current] of [...mediaUrls]) {
      if (current === url) {
        mediaUrls.delete(id);
        mediaKinds.delete(id);
        changed = true;
      }
    }
    if (changed) notify();
  });
}

export function subscribePickerMedia(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function usePickerDocUrl(docId?: string | number, fallback?: string): string {
  const id = docId != null ? String(docId) : '';
  const getSnapshot = useCallback(() => {
    const live = getPickerDocUrl(id);
    if (live) return live;
    if (fallback && !revokedUrls.has(fallback)) return fallback;
    return '';
  }, [id, fallback]);
  const url = useSyncExternalStore(subscribePickerMedia, getSnapshot);
  useEffect(() => {
    if (!url || !url.startsWith('blob:')) return;
    retainPhotoBlobUrl(url);
    return () => { releasePhotoBlobUrl(url); };
  }, [url]);
  return url;
}

export function usePickerDocKind(docId?: string | number, fallbackUrl?: string): PickerMediaKind | null {
  const id = docId != null ? String(docId) : '';
  const getSnapshot = useCallback(() => {
    const live = getPickerDocKind(id);
    if (live) return live;
    if (fallbackUrl && !revokedUrls.has(fallbackUrl)) {
      return urlKinds.get(fallbackUrl) || null;
    }
    return null;
  }, [id, fallbackUrl]);
  return useSyncExternalStore(subscribePickerMedia, getSnapshot);
}

interface SharedVisibilityObserver {
  io: IntersectionObserver;
  callbacks: Map<Element, (visible: boolean) => void>;
}

const visibilityObservers = new Map<number, SharedVisibilityObserver>();

function getVisibilityObserver(margin: number): SharedVisibilityObserver | null {
  if (typeof IntersectionObserver === 'undefined') return null;
  const existing = visibilityObservers.get(margin);
  if (existing) return existing;
  const callbacks = new Map<Element, (visible: boolean) => void>();
  const io = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      callbacks.get(entry.target)?.(entry.isIntersecting);
    }
  }, { rootMargin: margin + 'px' });
  const created = { io, callbacks };
  visibilityObservers.set(margin, created);
  return created;
}

export function usePickerVisibility(ref: { current: Element | null }, margin = 60): boolean {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const shared = getVisibilityObserver(margin);
    if (!shared) {
      setVisible(true);
      return;
    }
    const callback = (next: boolean) => setVisible(next);
    shared.callbacks.set(el, callback);
    shared.io.observe(el);
    return () => {
      if (shared.callbacks.get(el) === callback) shared.callbacks.delete(el);
      try { shared.io.unobserve(el); } catch {}
    };
  }, [margin]);
  return visible;
}
