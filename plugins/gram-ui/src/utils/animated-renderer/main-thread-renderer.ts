import { getLogger } from '@ton-ai/gram-debug';
import { loadTgs, renderFrame, hasAnimatedProperties, inflateTgs } from '@ton-ai/tgs';
import type { ParsedAnimation, TgsWasmRender } from '@ton-ai/tgs';
import type { AnimatedRendererParams, AnimatedRendererView, IAnimatedRenderer } from './types.js';
import { isPageFocused } from './page-focus.js';
import { resetDrawBudgetIfExpired, tryAcquireDrawCall } from './draw-budget.js';
import { nativeBackendPref, ensureTgsWasmActive, createNativeRender, wasmFrameImageData } from './native-backend.js';

const log = getLogger('gram-ui:tgs');

const RENDER_BUDGET = 6;
const MAX_MAIN_LOADS = 2;

let activeLoads = 0;
const loadWaiters: Array<() => void> = [];

function acquireMainLoad(): Promise<void> {
  if (activeLoads < MAX_MAIN_LOADS) {
    activeLoads++;
    return Promise.resolve();
  }
  return new Promise((resolve) => loadWaiters.push(resolve));
}

function releaseMainLoad(): void {
  activeLoads = Math.max(0, activeLoads - 1);
  const next = loadWaiters.shift();
  if (next) {
    activeLoads++;
    next();
  }
}

const instancesByRenderId = new Map<string, MainThreadRenderer>();

const PARK_TTL_MS = 30_000;
const MAX_PARKED = 48;
const parkOrder: string[] = [];

function unpark(renderId: string) {
  const i = parkOrder.indexOf(renderId);
  if (i >= 0) parkOrder.splice(i, 1);
}

export class MainThreadRenderer implements IAnimatedRenderer {
  private views = new Map<string, AnimatedRendererView>();

  private anim?: ParsedAnimation;

  private json?: string;

  private wasm?: TgsWasmRender;

  private imgSize = 0;

  private framesCount = 1;

  private isStatic = false;

  private isPlayingFlag = false;

  private isDestroyed = false;

  private loadFailed = false;

  private raf = 0;

  private rafTimer = 0;

  private isLooping = false;

  private lastDraw = 0;

  private cursor = 0;

  private offscreen?: HTMLCanvasElement;

  private startTimes = new Map<string, number>();

  private destroyTimer = 0;

  private heartbeatTimer = 0;
  private lastPaintAt = 0;
  private heartbeatFrozenStalls = 0;

  private startHeartbeat() {
    if (this.heartbeatTimer) return;
    this.heartbeatTimer = window.setInterval(() => this.checkHeartbeat(), 2500);
  }

  private stopHeartbeat() {
    if (this.heartbeatTimer) {
      window.clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = 0;
    }
  }

  private checkHeartbeat() {
    if (this.isDestroyed || this.views.size === 0) return;
    const wantsPaint = Array.from(this.views.values()).some((v) => !v.isPaused);
    if (!wantsPaint || !isPageFocused()) return;
    const now = performance.now();
    if (!this.lastPaintAt) {
      this.lastPaintAt = now;
      return;
    }
    if (now - this.lastPaintAt < 4000) return;
    log.warn(
      '[AnimatedRenderer] main-thread anim frozen (no paint for ' + Math.round((now - this.lastPaintAt) / 1000) + 's):',
      this.renderId,
      { framesCount: this.framesCount, views: this.views.size, url: this.tgsUrl.slice(0, 48) },
    );
    this.heartbeatFrozenStalls++;
    if (this.heartbeatFrozenStalls >= 2) {
      this.loadFailed = true;
      for (const view of this.views.values()) view.onError?.();
      return;
    }
    this.anim = undefined;
    this.loadFailed = false;
    this.load();
  }

  static init(
    tgsUrl: string,
    container: HTMLElement | HTMLCanvasElement,
    renderId: string,
    params: AnimatedRendererParams,
    viewId: string,
    onLoad?: () => void,
    onError?: () => void,
    onFrame?: (index: number) => void,
  ): MainThreadRenderer {
    let instance = instancesByRenderId.get(renderId);
    if (!instance) {
      instance = new MainThreadRenderer(tgsUrl, renderId, params);
      instancesByRenderId.set(renderId, instance);
    } else if (instance.tgsUrl !== tgsUrl) {
      instance.tgsUrl = tgsUrl;
      instance.anim = undefined;
      instance.loadFailed = false;
      instance.framesCount = 1;
      instance.isStatic = false;
      for (const view of instance.views.values()) view.isLoaded = false;
      if (!instance.isDestroyed) instance.load();
    }
    instance.addView(viewId, container, onLoad, onError, onFrame, params.coords);
    return instance;
  }

  static resumeLoops(): void {
    for (const r of instancesByRenderId.values()) {
      if (r.isDestroyed || r.views.size === 0) continue;
      if (r.isPlayingFlag && !r.isLooping) r.startLoop();
    }
  }

  private constructor(
    private tgsUrl: string,
    private renderId: string,
    private params: AnimatedRendererParams,
  ) {
    this.imgSize = Math.round(params.size * Math.max((window.devicePixelRatio || 1) * (params.quality ?? 1), 1));
    this.startHeartbeat();
    this.load();
  }

  removeView(viewId: string) {
    const view = this.views.get(viewId);
    if (!view) return;

    this.views.delete(viewId);
    if (!this.views.size) {
      this.park();
    }
  }

  private park() {
    this.isPlayingFlag = false;
    this.stopLoop();
    if (this.destroyTimer) return;
    if (!parkOrder.includes(this.renderId)) parkOrder.push(this.renderId);
    while (parkOrder.length > MAX_PARKED) {
      const id = parkOrder.shift()!;
      const instance = instancesByRenderId.get(id);
      if (instance && instance.views.size === 0 && !instance.destroyTimer) {
        instance.destroy();
      }
    }
    this.destroyTimer = window.setTimeout(() => {
      unpark(this.renderId);
      if (instancesByRenderId.get(this.renderId) === this) this.destroy();
    }, PARK_TTL_MS);
  }

  isPlaying() {
    return this.isPlayingFlag;
  }

  play(viewId?: string) {
    if (viewId) {
      const view = this.views.get(viewId);
      if (view) view.isPaused = false;
    }
    if (this.isDestroyed) return;
    if (!this.isPlayingFlag) {
      this.isPlayingFlag = true;
      if (this.anim) this.startLoop();
    }
  }

  pause(viewId?: string) {
    if (viewId) {
      const view = this.views.get(viewId);
      if (!view) return;
      view.isPaused = true;
      const areAllPaused = Array.from(this.views.values()).every(({ isPaused }) => isPaused);
      if (!areAllPaused) return;
    }
    this.isPlayingFlag = false;
    this.stopLoop();
  }

  restart(viewId?: string) {
    if (viewId) this.startTimes.delete(viewId);
    else this.startTimes.clear();
    this.play(viewId);
  }

  setSpeed(_speed: number) {}

  setNoLoop(_noLoop?: boolean) {}

  setSharedCanvasCoords(viewId: string, newCoords: { x: number; y: number }) {
    const view = this.views.get(viewId);
    if (!view || !view.isSharedCanvas) return;
    const prev = view.prevScaledCoords;
    view.coords = { x: newCoords?.x || 0, y: newCoords?.y || 0 };
    const c = this.getScaledCoords(view);
    if (prev && (prev.x !== c.x || prev.y !== c.y)) {
      view.ctx.clearRect(prev.x, prev.y, this.imgSize, this.imgSize);
    }
    if (this.offscreen) {
      view.ctx.clearRect(c.x, c.y, this.imgSize, this.imgSize);
      view.ctx.drawImage(this.offscreen, c.x, c.y);
    }
    view.prevScaledCoords = { x: c.x, y: c.y };
  }

  private getScaledCoords(view: AnimatedRendererView) {
    return {
      x: Math.round((view.coords?.x || 0) * view.canvas.width),
      y: Math.round((view.coords?.y || 0) * view.canvas.height),
    };
  }

  private addView(
    viewId: string,
    container: HTMLElement | HTMLCanvasElement,
    onLoad?: () => void,
    onError?: () => void,
    onFrame?: (index: number) => void,
    coords?: { x: number; y: number },
  ) {
    if (this.destroyTimer) {
      window.clearTimeout(this.destroyTimer);
      this.destroyTimer = 0;
    }
    unpark(this.renderId);
    if (container instanceof HTMLDivElement) {
      const canvas = document.createElement('canvas');
      canvas.className = 'tgui-animated-sticker-canvas';
      canvas.style.width = `${this.params.size}px`;
      canvas.style.height = `${this.params.size}px`;
      canvas.width = this.imgSize;
      canvas.height = this.imgSize;
      container.appendChild(canvas);
      this.views.set(viewId, { canvas, ctx: canvas.getContext('2d')!, onLoad, onError, onFrame });
    } else {
      const canvas = container as HTMLCanvasElement;
      const ctx = canvas.getContext('2d')!;
      if (coords) {
        this.views.set(viewId, {
          canvas,
          ctx,
          isSharedCanvas: true,
          coords: { x: coords?.x || 0, y: coords?.y || 0 },
          onLoad,
          onError,
          onFrame,
        });
      } else {
        if (canvas.width < this.imgSize) canvas.width = this.imgSize;
        if (canvas.height < this.imgSize) canvas.height = this.imgSize;
        this.views.set(viewId, { canvas, ctx, onLoad, onError, onFrame });
      }
    }
    if (this.anim && this.isPlayingFlag) {
      this.startLoop();
    } else if (this.isDestroyed) {
      onError?.();
    } else if (this.loadFailed) {
      onError?.();
    } else if (!this.anim) {
      this.load();
    }
  }

  destroy() {
    unpark(this.renderId);
    if (this.destroyTimer) {
      window.clearTimeout(this.destroyTimer);
      this.destroyTimer = 0;
    }
    this.isDestroyed = true;
    this.stopHeartbeat();
    this.stopLoop();
    this.destroyWasm();
    if (instancesByRenderId.get(this.renderId) === this) instancesByRenderId.delete(this.renderId);
  }

  private destroyWasm() {
    const inst = this.wasm;
    this.wasm = undefined;
    if (inst) { try { inst.free?.(); } catch {} }
  }

  private async load() {
    await acquireMainLoad();
    try {
      const resp = await fetch(this.tgsUrl);
      const ct = (resp.headers.get('content-type') || '').toLowerCase();
      const isJsonCt = ct.startsWith('text/') || ct.includes('json');
      const json = isJsonCt ? await resp.text() : await inflateTgs(new Uint8Array(await resp.arrayBuffer()));
      this.anim = await loadTgs(json);
      this.json = json;
      this.isStatic = !hasAnimatedProperties(this.anim);
      this.framesCount = this.isStatic ? 1 : Math.max(1, this.anim.outFrame - this.anim.inFrame);
      await ensureTgsWasmActive();
      const wasWasm = this.wasm;
      this.wasm = createNativeRender(nativeBackendPref(), json, this.anim, this.imgSize, this.tgsUrl);
      if (this.wasm && !wasWasm) log.info('[AnimatedRenderer] native render backend', this.renderId, this.imgSize + 'px', this.isStatic ? 'static' : String(this.framesCount) + 'fr');
      else if (!this.wasm && wasWasm) log.info('[AnimatedRenderer] native render backend disabled, canvas fallback', this.renderId);
      if (wasWasm && wasWasm !== this.wasm) { try { wasWasm.free?.(); } catch {} }
      if (this.isDestroyed) {
        this.destroyWasm();
        return;
      }
      if (this.isPlayingFlag) {
        this.startLoop();
      }
      for (const view of this.views.values()) {
        if (!view.isLoaded) {
          view.isLoaded = true;
          view.onLoad?.();
        }
      }
    } catch (err: any) {
      log.error('[AnimatedRenderer] main-thread init error:', this.renderId, err?.message || err);
      this.destroyWasm();
      if (!this.isDestroyed) {
        this.loadFailed = true;
        for (const view of this.views.values()) {
          view.onError?.();
        }
      }
    } finally {
      releaseMainLoad();
    }
  }

  private startLoop() {
    if (this.isLooping) return;
    this.isLooping = true;
    this.scheduleTick();
  }

  private scheduleTick() {
    if (!this.isLooping) return;
    this.raf = requestAnimationFrame(() => {
      if (!this.isLooping) return;
      this.raf = 0;
      this.tick();
      this.scheduleTick();
    });
  }

  private stopLoop() {
    this.isLooping = false;
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    if (this.rafTimer) {
      window.clearTimeout(this.rafTimer);
      this.rafTimer = 0;
    }
  }

  private tick() {
    if (!this.anim || this.isDestroyed) return;
    if (!isPageFocused()) {
      this.stopLoop();
      return;
    }
    const now = performance.now();
    const small = this.params.size <= 48;
    if (small && now - this.lastDraw < 33.33) return;
    const anim = this.anim;
    const span = this.isStatic ? 0 : anim.outFrame - anim.inFrame;
    const views = Array.from(this.views.entries());
    const total = views.length;
    if (total === 0) return;
    const dpr = Math.max((window.devicePixelRatio || 1) * (this.params.quality ?? 1), 1);
    resetDrawBudgetIfExpired(now);
    let rendered = 0;
    for (let k = 0; k < total && rendered < RENDER_BUDGET; k++) {
      const idx = (this.cursor + k) % total;
      const [viewId, view] = views[idx];
      if (view.isPaused) continue;
      if (this.isStatic && view.isLoaded) continue;
      if (!tryAcquireDrawCall()) break;
      let startT = this.startTimes.get(viewId) || 0;
      if (!startT) {
        startT = now;
        this.startTimes.set(viewId, now);
      }
      let frame = anim.inFrame;
      if (span > 0) {
        frame = anim.inFrame + (((now - startT) / 1000) * anim.fps) % span;
      }
      let wasmFrame: { data: Uint8ClampedArray<ArrayBuffer>; empty: boolean } | null = null;
      if (this.wasm) {
        try {
          wasmFrame = wasmFrameImageData(this.wasm, Math.round(frame), this.imgSize, this.imgSize);
          if (!wasmFrame) {
            log.info('[AnimatedRenderer] wasm render null, canvas fallback', this.renderId);
            this.destroyWasm();
          }
        } catch (err) {
          log.info('[AnimatedRenderer] wasm render failed, canvas fallback', this.renderId, (err as Error)?.message || err);
          this.destroyWasm();
          wasmFrame = null;
        }
      }
      if (wasmFrame) {
        if (!this.offscreen) {
          this.offscreen = document.createElement('canvas');
          this.offscreen.width = this.imgSize;
          this.offscreen.height = this.imgSize;
        }
        this.offscreen.getContext('2d')!.putImageData(new ImageData(wasmFrame.data, this.imgSize, this.imgSize), 0, 0);
      }
      if (view.isSharedCanvas) {
        if (!this.offscreen) {
          this.offscreen = document.createElement('canvas');
          this.offscreen.width = this.imgSize;
          this.offscreen.height = this.imgSize;
        }
        if (!wasmFrame) {
          renderFrame(this.offscreen, anim, Math.round(frame), 1, this.imgSize, this.imgSize);
        }
        const c = this.getScaledCoords(view);
        const prev = view.prevScaledCoords;
        if (prev && (prev.x !== c.x || prev.y !== c.y)) {
          view.ctx.clearRect(prev.x, prev.y, this.imgSize, this.imgSize);
        }
        view.ctx.clearRect(c.x, c.y, this.imgSize, this.imgSize);
        view.ctx.drawImage(this.offscreen!, c.x, c.y);
        view.prevScaledCoords = { x: c.x, y: c.y };
      } else if (wasmFrame) {
        const cw = view.canvas.width;
        const ch = view.canvas.height;
        view.ctx.clearRect(0, 0, cw, ch);
        view.ctx.drawImage(this.offscreen!, 0, 0, cw, ch);
      } else {
        renderFrame(view.canvas, anim, Math.round(frame), 1, this.imgSize, this.imgSize);
      }
      if (!view.isLoaded) {
        view.isLoaded = true;
        view.onLoad?.();
      }
      rendered++;
    }
    if (rendered > 0) {
      this.cursor = (this.cursor + rendered) % total;
      this.lastDraw = now;
      this.lastPaintAt = now;
      this.heartbeatFrozenStalls = 0;
    }
    if (this.isStatic && views.every(([, view]) => view.isLoaded)) {
      this.stopLoop();
    }
  }
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') MainThreadRenderer.resumeLoops();
  });
}
