import { h } from '@ton-ai/atom/jsx-runtime';
import { useCallback, useEffect, useRef, useState } from '@ton-ai/atom/hooks';
import { initAnimatedRenderer } from '../utils/animated-renderer/index.js';
import type { IAnimatedRenderer } from '../utils/animated-renderer/types.js';
import { getIsHeavyAnimating, useHeavyAnimation } from '../utils/heavy-animation.js';
import { getLogger } from '@ton-ai/gram-debug';

const aniLog = getLogger('gram-ui:ani-sticker');

let uidCounter = 0;

function useUniqueId(): string {
  return useRef(`animated-view-${++uidCounter}`).current;
}

const canvasPlayers = new WeakMap<HTMLCanvasElement, { renderer: IAnimatedRenderer; viewId: string }>();

export function replayAnimatedCanvas(canvas: Element): boolean {
  const entry = canvasPlayers.get(canvas as HTMLCanvasElement);
  if (!entry) return false;
  entry.renderer.restart?.(entry.viewId);
  return true;
}

const FX_OVERLAY_SIZE = 300;
const FX_OVERLAY_TTL_MS = 3400;
const MAX_ACTIVE_FX_OVERLAYS = 3;

const activeFxOverlays = new Map<string, { host: HTMLDivElement; renderer: IAnimatedRenderer; timer: number; anchorEl: Element | null; url: string; size: number; detach: (() => void) | null }>();

let fxTrackRaf = 0;

function fxCenterOf(anchorEl: Element | null): { x: number; y: number } | null {
  try {
    if (!anchorEl || !anchorEl.isConnected || typeof anchorEl.getBoundingClientRect !== 'function') return null;
    const r = anchorEl.getBoundingClientRect();
    if (!Number.isFinite(r.top) || !Number.isFinite(r.left) || !Number.isFinite(r.width) || !Number.isFinite(r.height)) return null;
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  } catch { return null; }
}

function fxSyncEntry(key: string): void {
  const entry = activeFxOverlays.get(key);
  if (!entry) return;
  if (!entry.anchorEl) return;
  const c = fxCenterOf(entry.anchorEl);
  if (!c) {
    disposeStickerFxOverlay(key);
    return;
  }
  placeFxHost(entry.host, { left: c.x - entry.size / 2, top: c.y - entry.size / 2 });
}

function fxTrackTick(): void {
  fxTrackRaf = 0;
  if (activeFxOverlays.size === 0) return;
  for (const key of [...activeFxOverlays.keys()]) fxSyncEntry(key);
  if (activeFxOverlays.size === 0) return;
  fxTrackRaf = requestAnimationFrame(fxTrackTick);
}

function fxWatchEntry(key: string): () => void {
  const detach: Array<() => void> = [];
  try {
    const onMove = () => fxSyncEntry(key);
    window.addEventListener('scroll', onMove, { capture: true, passive: true });
    detach.push(() => window.removeEventListener('scroll', onMove, { capture: true }));
    window.addEventListener('resize', onMove);
    detach.push(() => window.removeEventListener('resize', onMove));
  } catch { }
  return () => { for (const fn of detach) { try { fn(); } catch { } } };
}

function fxTrackEnsure(): void {
  if (fxTrackRaf !== 0 || activeFxOverlays.size === 0) return;
  if (typeof requestAnimationFrame !== 'function') return;
  fxTrackRaf = requestAnimationFrame(fxTrackTick);
}

export function disposeStickerFxOverlay(key: string): void {
  const active = activeFxOverlays.get(key);
  if (!active) return;
  activeFxOverlays.delete(key);  try { active.detach?.(); } catch { }
  clearTimeout(active.timer);
  try { active.renderer.destroy(); } catch { }
  active.host.remove();
}

export function getStickerFxOverlayStats(): { overlays: number } {
  return { overlays: activeFxOverlays.size };
}

function placeFxHost(host: HTMLDivElement, placed: { left: number; top: number }): void {
  host.style.left = Math.round(placed.left) + 'px';
  host.style.top = Math.round(placed.top) + 'px';
}

function fxInitialCenter(anchorEl: Element | null, fallbackRect?: DOMRect | null): { x: number; y: number } {
  const c = fxCenterOf(anchorEl);
  if (c) return c;
  if (fallbackRect) {
    return { x: fallbackRect.left + fallbackRect.width / 2, y: fallbackRect.top + fallbackRect.height / 2 };
  }
  const vw = typeof window !== 'undefined' ? window.innerWidth || 0 : 0;
  const vh = typeof window !== 'undefined' ? window.innerHeight || 0 : 0;
  return { x: vw / 2, y: vh / 2 };
}

export function playStickerFxOverlay(
    key: string,
    tgsUrl: string,
    anchorEl: Element | null,
    fallbackRect?: DOMRect | null,
    opts?: { size?: number },
): void {
    aniLog.info('[gram-app] playStickerFxOverlay key=' + key + ' url=' + String(tgsUrl).slice(0, 70));
    try { window.dispatchEvent(new CustomEvent('tg-sticker-fx-overlay-started', { detail: { key } })); } catch {}
    const requested = opts?.size;
    const size = typeof requested === 'number' && Number.isFinite(requested) && requested > 0
        ? Math.round(Math.max(24, Math.min(480, requested)))
        : FX_OVERLAY_SIZE;
    const c0 = fxInitialCenter(anchorEl, fallbackRect ?? null);
    const geo = { left: c0.x - size / 2, top: c0.y - size / 2 };
    const existing = activeFxOverlays.get(key);
    if (!existing && activeFxOverlays.size >= MAX_ACTIVE_FX_OVERLAYS) return;
    if (existing && existing.url === tgsUrl && existing.size === size && existing.host.isConnected) {
    existing.renderer.restart?.();
    existing.anchorEl = anchorEl;
    if (existing.host.parentNode !== document.body) document.body.appendChild(existing.host);
    existing.host.style.position = 'fixed';
    placeFxHost(existing.host, geo);
    clearTimeout(existing.timer);
    existing.timer = window.setTimeout(() => disposeStickerFxOverlay(key), FX_OVERLAY_TTL_MS);
    fxTrackEnsure();
    return;
  }
  if (existing) disposeStickerFxOverlay(key);
  const host = document.createElement('div');
  host.className = 'tgui-sticker-fx-overlay';
  host.dataset.fxUrl = tgsUrl;
  host.style.cssText = 'position:fixed;z-index:1150;pointer-events:none;'
    + 'width:' + size + 'px;height:' + size + 'px;';
  placeFxHost(host, geo);
  document.body.appendChild(host);
  const renderer = initAnimatedRenderer(
    tgsUrl,
    host,
    'sticker-fx-' + key,
    { size, noLoop: true },
    'fx-' + key,
    undefined,
    undefined,
  );
  const timer = window.setTimeout(() => disposeStickerFxOverlay(key), FX_OVERLAY_TTL_MS);
  activeFxOverlays.set(key, { host, renderer, timer, anchorEl, url: tgsUrl, size, detach: fxWatchEntry(key) });
  fxTrackEnsure();
}

export interface AnimatedStickerProps {
  tgsUrl: string;
  renderId: string;
  size: number;
  sharedCanvas?: HTMLCanvasElement | null;
  coords?: { x: number; y: number };
  isLowPriority?: boolean;
  quality?: number;
  noPlay?: boolean;
  forceAlways?: boolean;
  loop?: boolean;
  onLoad?: () => void;
  onError?: () => void;
}

export function AnimatedSticker({
  tgsUrl,
  renderId,
  size,
  sharedCanvas,
  coords,
  isLowPriority,
  quality,
  noPlay = false,
  forceAlways = false,
  loop = true,
  onLoad,
  onError,
}: AnimatedStickerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [canvasNode, setCanvasNode] = useState<HTMLCanvasElement | null>(null);
  const viewId = useUniqueId();
  const rendererRef = useRef<IAnimatedRenderer | null>(null);
  const urlRef = useRef<string>('');
  const [renderer, setRenderer] = useState<IAnimatedRenderer | null>(null);
  const [isFrozen, setFrozen] = useState(getIsHeavyAnimating() && !forceAlways);

  useHeavyAnimation(
    () => setFrozen(true),
    () => setFrozen(false),
    forceAlways,
  );

  const isPaused = (noPlay || isFrozen) && !forceAlways;
  const container = sharedCanvas || canvasNode;

  const handleCanvasRef = useCallback((el: HTMLCanvasElement | null) => {
    if (canvasRef.current !== el) {
      canvasRef.current = el;
      setCanvasNode(el);
    }
  }, []);

  useEffect(() => {
    if (!tgsUrl || !container) return;
    if (rendererRef.current) {
      if (urlRef.current === tgsUrl) return;
      const old = rendererRef.current;
      rendererRef.current = null;
      setRenderer(null);
      old.removeView(viewId);
    }
    urlRef.current = tgsUrl;
    aniLog.info('[ani-sticker] init', renderId, 'size=' + size, 'shared=' + !!sharedCanvas, 'coords=' + (coords ? coords.x + ',' + coords.y : 'n'), 'vid=' + viewId, 'url=' + tgsUrl.slice(0, 60));
    const r = initAnimatedRenderer(tgsUrl, container, renderId, { size, noLoop: !loop, quality, isLowPriority, coords }, viewId, (() => {
      aniLog.info('[ani-sticker] onLoad', renderId);
      onLoad?.();
    }), (() => {
      aniLog.info('[ani-sticker] onError', renderId);
      onError?.();
    }));
    rendererRef.current = r;
    setRenderer(r);
    if (canvasNode && !sharedCanvas) canvasPlayers.set(canvasNode, { renderer: r, viewId });
  }, [tgsUrl, container, renderId, size, viewId]);
  useEffect(() => {
    if (!coords) return;
    rendererRef.current?.setSharedCanvasCoords(viewId, coords);
  }, [coords?.x, coords?.y, viewId]);

  useEffect(() => {
    const r = renderer;
    if (!r) return;
    if (isPaused) r.pause(viewId);
    else r.play(viewId);
  }, [renderer, isPaused, viewId]);

  useEffect(() => {
    return () => {
      const r = rendererRef.current;
      rendererRef.current = null;
      if (canvasNode) canvasPlayers.delete(canvasNode);
      aniLog.info('[ani-sticker] unmount', renderId, 'vid=' + viewId);
      if (r) r.removeView(viewId);
    };
  }, [viewId]);

  useEffect(() => {
    if (!canvasNode || typeof MutationObserver === 'undefined') return;
    let enabled = false;
    try { enabled = typeof localStorage !== 'undefined' && localStorage.getItem('tg-debug-sticker-dom') === '1'; } catch {}
    if (!enabled) return;
    const report = (msg: string) => aniLog.info('[gram-app] sticker-dom', msg, 'rid=' + renderId);
    const mo = new MutationObserver((muts) => {
      for (const mu of muts) {
        if (mu.type === 'childList') {
          const removedHere = Array.from(mu.removedNodes).includes(canvasNode);
          report('childList target=' + ((mu.target as Element)?.className || '') + ' removedCanvas=' + removedHere + ' added=' + mu.addedNodes.length);
        } else {
          report('attr=' + mu.attributeName + ' val=' + String((mu.target as HTMLElement)?.getAttribute?.(mu.attributeName || '') || '').slice(0, 100));
        }
      }
    });
    if (canvasNode.parentElement) mo.observe(canvasNode.parentElement, { childList: true });
    mo.observe(canvasNode, { attributes: true, attributeFilter: ['style', 'class', 'width', 'height'] });
    return () => mo.disconnect();
  }, [canvasNode, renderId]);

  if (sharedCanvas) return <span class="tgui-emoji-shared-anim" data-vid={viewId} style="display:none" />;

  return (
    <canvas
      ref={handleCanvasRef}
      class="tgui-animated-sticker"
      style={`width:${size}px;height:${size}px;vertical-align:middle`}
    />
  );
}
