import { getLogger, isEnabled } from '@ton-ai/gram-debug';
import { loadTgs, renderFrame, inflateTgs, hasAnimatedProperties, analyzeTgsFeatures } from '@ton-ai/tgs';
import type { ParsedAnimation, TgsWasmRender } from '@ton-ai/tgs';
import { nativeBackendPref, ensureTgsWasmActive, createNativeRender, wasmFrameImageData } from './native-backend.js';


const baseLog = getLogger('gram-ui:tgs');

const ctx = self as unknown as Worker;

const FWD_INFO = ['[tgs-worker] backend', '[tgs-worker] wasm render failed', '[tgs-worker] wasm render returned null'];
function fwd(level: 'debug' | 'info' | 'warn' | 'error', args: unknown[]): void {
  if (level !== 'warn' && level !== 'error') {
    const text = args.map((a) => (typeof a === 'string' ? a : '')).join(' ');
    if (!FWD_INFO.some((p) => p === text.slice(0, p.length))) return;
  }
  try {
    ctx.postMessage({ t: 'log', level, text: args.map((a) => stringifyLogArg(a)).join(' ') });
  } catch {}
}
function stringifyLogArg(a: unknown): string {
  if (typeof a === 'string') return a;
  try { return JSON.stringify(a); } catch { return String(a); }
}

const log = {
  debug: (...a: unknown[]) => { baseLog.debug(...a); },
  info: (...a: unknown[]) => { baseLog.info(...a); fwd('info', a); },
  warn: (...a: unknown[]) => { baseLog.warn(...a); fwd('warn', a); },
  error: (...a: unknown[]) => { baseLog.error(...a); fwd('error', a); },
};

interface WorkerAnim {
  anim: ParsedAnimation;
  imgSize: number;
  reduceFactor: number;
  msPerFrame: number;
  framesCount: number;
  baseFrame: number;
  wasm?: TgsWasmRender;
}

const anims = new Map<string, WorkerAnim>();
const loading = new Map<string, Promise<void>>();
const generations = new Map<string, number>();

const prevFrameData = new WeakMap<ParsedAnimation, Uint8ClampedArray>();
const frameStats = new WeakMap<ParsedAnimation, { checked: number; differing: number; maxDiff: number; firstDiffIdx: number }>();
const rawJsonByAnim = new WeakMap<ParsedAnimation, string>();
const DIFF_CHECK_MAX = 4;

function debugFrameLogging(): boolean {
  return isEnabled('gram-ui:tgs', 'debug');
}

function logFrameDiff(anim: ParsedAnimation, frameIndex: number, framesCount: number, imageData: ImageData) {
  if (!debugFrameLogging()) return;
  if (frameIndex === 0) frameStats.set(anim, { checked: 0, differing: 0, maxDiff: 0, firstDiffIdx: -1 });
  const prev = prevFrameData.get(anim);
  prevFrameData.set(anim, imageData.data.slice());
  if (!prev) return;
  const a = prev;
  const b = imageData.data;
  let diff = 0;
  let diffAlpha = 0;
  for (let i = 0; i < a.length; i += 4) {
    if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2]) diff++;
    if (a[i + 3] !== b[i + 3]) diffAlpha++;
  }
  const st = frameStats.get(anim);
  if (st) {
    st.checked++;
    if (diff > 0) {
      st.differing++;
      if (st.firstDiffIdx < 0) st.firstDiffIdx = frameIndex;
    }
    if (diff > st.maxDiff) st.maxDiff = diff;
  }
  if (frameIndex <= DIFF_CHECK_MAX) {
    log.debug('[tgs-worker] diff', 'idx=' + frameIndex, 'rgbPx=' + diff, 'alphaPx=' + diffAlpha, 'of=' + (a.length / 4));
  }
  if (st && frameIndex === framesCount - 1) {
    log.debug('[tgs-worker] diff summary', 'of=' + framesCount, 'checked=' + st.checked, 'differing=' + st.differing, 'max=' + st.maxDiff, 'firstDiff=' + st.firstDiffIdx);
    if (framesCount > 1 && (st.differing === 0 || st.differing < st.checked * 0.25)) {
      const raw = rawJsonByAnim.get(anim);
      if (raw) {
        log.debug('[tgs-worker] STATIC-JSON ' + raw);
      }
    }
  }
}

const idleAnims = new Map<string, { entry: WorkerAnim; ts: number }>();
const idleOrder: string[] = [];
const IDLE_MAX = 64;
const IDLE_TTL_MS = 60_000;

function idleGet(renderId: string): WorkerAnim | undefined {
  const rec = idleAnims.get(renderId);
  if (!rec) return undefined;
  if (Date.now() - rec.ts > IDLE_TTL_MS) {
    disposeEntry(rec.entry);
    idleAnims.delete(renderId);
    const i = idleOrder.indexOf(renderId);
    if (i >= 0) idleOrder.splice(i, 1);
    return undefined;
  }
  return rec.entry;
}

function idlePromote(renderId: string, entry: WorkerAnim) {
  idleAnims.delete(renderId);
  const i = idleOrder.indexOf(renderId);
  if (i >= 0) idleOrder.splice(i, 1);
  anims.set(renderId, entry);
}

function idleInsert(renderId: string, entry: WorkerAnim) {
  idleAnims.set(renderId, { entry, ts: Date.now() });
  idleOrder.push(renderId);
  while (idleOrder.length > IDLE_MAX) {
    const oldest = idleOrder.shift()!;
    disposeEntry(idleAnims.get(oldest)!.entry);
    idleAnims.delete(oldest);
  }
}

const destroyedDuringLoad = new Set<string>();

function disposeEntry(entry: WorkerAnim): void {
    try { entry.wasm?.free?.(); } catch { }
    entry.wasm = undefined;
}

function loadingFor(renderId: string): Promise<void>[] {
  return [...loading.entries()].filter(([k]) => k.split('\u0000')[0] === renderId).map(([, p]) => p);
}

async function waitForLoads(renderId: string): Promise<WorkerAnim | undefined> {
  for (let i = 0; i < 10; i++) {
    const entry = anims.get(renderId) || idleGet(renderId);
    if (entry) return entry;
    const inflight = loadingFor(renderId);
    if (inflight.length === 0) return undefined;
    await Promise.allSettled(inflight);
  }
  return anims.get(renderId) || idleGet(renderId);
}

function generation(renderId: string): number {
  return generations.get(renderId) || 0;
}

function bumpGeneration(renderId: string): number {
  const gen = generation(renderId) + 1;
  generations.set(renderId, gen);
  return gen;
}

async function load(renderId: string, tgsUrl: string, tgsJson: string | Uint8Array | undefined, imgSize: number, isLowPriority: boolean, gen: number): Promise<void> {
  const key = renderId + '\u0000' + gen;
  const pending = loading.get(key);
  if (pending) return pending;
  const p = (async () => {
    let json: string;
    if (typeof tgsJson === 'string') {
      json = tgsJson;
    } else if (tgsJson instanceof Uint8Array) {
      json = await inflateTgs(tgsJson);
    } else {
      const resp = await fetch(tgsUrl);
      const ct = (resp.headers.get('content-type') || '').toLowerCase();
      try {
        json = ct.startsWith('text/') || ct.includes('json')
          ? await resp.text()
          : await inflateTgs(new Uint8Array(await resp.arrayBuffer()));
      } catch (err: any) {
        throw new Error('load-fetch ' + tgsUrl + ' status=' + resp.status + ' ct=' + ct + ': ' + String(err?.message || err));
      }
    }
    let anim: ParsedAnimation;
    try {
      anim = await loadTgs(json);
    } catch (err: any) {
      throw new Error('parse-fail ' + tgsUrl + ' body=' + JSON.stringify(json.slice(0, 80)) + ': ' + String(err?.message || err));
    }
    if (debugFrameLogging()) {
      try {
        const feats = analyzeTgsFeatures(JSON.parse(json));
        log.debug('[tgs-features]', renderId, tgsUrl.slice(0, 60), JSON.stringify(feats));
      } catch { }
      rawJsonByAnim.set(anim, json);
    }
    const maxFps = isLowPriority ? 30 : 60;
    const reduceFactor = anim.fps % maxFps === 0 ? anim.fps / maxFps : 1;
    const isStatic = !hasAnimatedProperties(anim);
    await ensureTgsWasmActive();
    const wasm = createNativeRender(nativeBackendPref(), json, anim, imgSize, tgsUrl);
    log.info('[tgs-worker] backend', renderId, wasm ? 'wasm' : 'canvas', imgSize + 'px', isStatic ? 'static' : String(Math.max(1, Math.ceil((anim.outFrame - anim.inFrame) / reduceFactor))) + 'fr');
    const entry: WorkerAnim = {
      anim,
      imgSize,
      reduceFactor,
      msPerFrame: 1000 / (anim.fps / reduceFactor),
      framesCount: isStatic ? 1 : Math.max(1, Math.ceil((anim.outFrame - anim.inFrame) / reduceFactor)),
      baseFrame: anim.inFrame,
      wasm,
    };
    if (generation(renderId) !== gen) {
      if (destroyedDuringLoad.has(renderId)) {
        destroyedDuringLoad.delete(renderId);
        idleInsert(renderId, entry);
      } else {
        disposeEntry(entry);
      }
      return;
    }
    destroyedDuringLoad.delete(renderId);
    anims.set(renderId, entry);
  })();
  loading.set(key, p);
  try {
    await p;
  } finally {
    loading.delete(key);
  }
}

async function ensureAnimsEntry(renderId: string, tgsUrl: string, tgsJson: string | Uint8Array | undefined, imgSize: number, isLowPriority: boolean): Promise<WorkerAnim> {
  const gen = generation(renderId);
  const existing = anims.get(renderId);
  if (existing && generation(renderId) === gen) return existing;
  const idle = idleGet(renderId);
  if (idle) {
    destroyedDuringLoad.delete(renderId);
    idlePromote(renderId, idle);
    return idle;
  }
  await load(renderId, tgsUrl, tgsJson, imgSize, isLowPriority, gen);
  const entry = anims.get(renderId);
  if (entry && generation(renderId) === gen) return entry;
  await load(renderId, tgsUrl, tgsJson, imgSize, isLowPriority, generation(renderId));
  const retryEntry = anims.get(renderId);
  if (!retryEntry) throw new Error('TGS anim missing after load: ' + renderId);
  return retryEntry;
}

function inflateAndDecode(buf: Uint8Array): Promise<string> {
  return inflateTgs(buf);
}

async function renderWasmFrame(entry: WorkerAnim, frameIndex: number, srcFrame: number): Promise<{ imageBitmap: ImageBitmap; empty: boolean } | null> {
  const inst = entry.wasm;
  if (!inst) return null;
  const frame = wasmFrameImageData(inst, srcFrame, entry.imgSize, entry.imgSize);
  if (!frame) return null;
  const imageData = new ImageData(frame.data, entry.imgSize, entry.imgSize);
  logFrameDiff(entry.anim, frameIndex, entry.framesCount, imageData);
  const imageBitmap = await createImageBitmap(imageData);
  return { imageBitmap, empty: frame.empty };
}

async function renderFrames(renderId: string, frameIndex: number): Promise<{ frameIndex: number; imageBitmap: ImageBitmap; empty?: boolean }> {
  const entry = (await waitForLoads(renderId));
  if (!entry) throw new Error('TGS anim not found: ' + renderId);
  const t0 = Date.now();
  const srcFrame = entry.baseFrame + frameIndex * entry.reduceFactor;
  if (debugFrameLogging()) log.debug('[tgs-worker] render start', renderId, 'idx=' + frameIndex, 'srcFr=' + srcFrame, 'of=' + (entry.framesCount || 0));
  if (entry.wasm) {
    try {
      const res = await renderWasmFrame(entry, frameIndex, srcFrame);
      if (res) {
        if (debugFrameLogging()) log.debug('[tgs-worker] render done', renderId, 'idx=' + frameIndex, (Date.now() - t0) + 'ms');
        return { frameIndex, imageBitmap: res.imageBitmap, empty: res.empty };
      }
      log.info('[tgs-worker] wasm render returned null, canvas fallback', renderId, 'idx=' + frameIndex);
      disposeEntry(entry);
    } catch (err) {
      log.info('[tgs-worker] wasm render failed, canvas fallback', renderId, 'idx=' + frameIndex, (err as Error)?.message || err);
      disposeEntry(entry);
    }
  }
  try {
    const off = new OffscreenCanvas(entry.imgSize, entry.imgSize);
    renderFrame(off as unknown as HTMLCanvasElement, entry.anim, srcFrame, 1, entry.imgSize, entry.imgSize);
    const ms = Date.now() - t0;
    const imageData = off.getContext('2d')!.getImageData(0, 0, entry.imgSize, entry.imgSize);
    logFrameDiff(entry.anim, frameIndex, entry.framesCount, imageData);
    const d = imageData.data;
    let empty = true;
    for (let i = 3; i < d.length; i += 4) {
      if (d[i] !== 0) { empty = false; break; }
    }
    const bitmap = await createImageBitmap(imageData);
    if (debugFrameLogging()) log.debug('[tgs-worker] render done', renderId, 'idx=' + frameIndex, ms + 'ms');
    return { frameIndex, imageBitmap: bitmap, empty };
  } catch (err) {
    log.error('[tgs-worker] render FAILED', renderId, 'idx=' + frameIndex, 'srcFr=' + srcFrame, (err as Error)?.message || err);
    throw err;
  }
}

function valueOf(p: any): any {
  if (!p) return undefined;
  if (Array.isArray(p.k)) {
    if (p.k.length && typeof p.k[0] === 'object' && p.k[0]?.s !== undefined) return p.k[0].s;
    return p.k;
  }
  return p.k;
}

function dumpShape(s: any): any {
  return {
    ty: s.type,
    nm: s.name,
    hd: s.hidden || undefined,
    c: valueOf(s.color),
    o: valueOf(s.opacity),
    n: (s.children || []).length,
    d: s.dashes && s.dashes.length ? valueOf(s.dashes) : undefined,
    it: (s.children || []).map(dumpShape),
  };
}

function dumpLayer(l: any): any {
  return {
    ty: l.type,
    i: l.index,
    nm: l.name,
    ip: l.inFrame,
    op: l.outFrame,
    st: l.startTime,
    sr: l.stretch,
    w: l.layerWidth,
    h: l.layerHeight,
    parent: l.parentIndex,
    refId: l.refId,
    text: l.text
      ? {
          t: l.text.text,
          s: l.text.fontSize,
          f: l.text.fontFamily,
          fc: l.text.fillColor,
          sc: l.text.strokeColor,
          sw: l.text.strokeWidth,
          j: l.text.justify,
          kf: (l.text.keyframes || []).length,
        }
      : undefined,
    shapes: (l.shapes || []).map(dumpShape),
    masks: (l.masks || []).length,
    tr: l.transform
      ? {
          p: valueOf(l.transform.position),
          a: valueOf(l.transform.anchor),
          s: valueOf(l.transform.scale),
          r: valueOf(l.transform.rotation),
          o: valueOf(l.transform.opacity),
        }
      : undefined,
  };
}

function dumpAnim(anim: any): any {
  return {
    w: anim.width,
    h: anim.height,
    fr: anim.fps,
    ip: anim.inFrame,
    op: anim.outFrame,
    layers: (anim.layers || []).map(dumpLayer),
    assets: (anim.assets || []).map((a: any) => ({
      id: a.id,
      w: a.w,
      h: a.h,
      hasImage: !!a.p,
      precomp: (a.layers || []).length,
      layers: (a.layers || []).map(dumpLayer),
    })),
  };
}

const dumpedRenderIds = new Set<string>();

ctx.onmessage = (e: MessageEvent) => {
  const { type, msgId, renderId, tgsUrl, tgsJson, imgSize, isLowPriority, frameIndex, debug } = (e.data || {}) as any;
  const reply = (data?: any, transfer?: Transferable[]) => {
    ctx.postMessage({ type: 'reply', msgId, ok: true, data }, transfer as any);
  };
  const fail = (error: string) => {
    ctx.postMessage({ type: 'reply', msgId, ok: false, error });
  };
  (async () => {
    try {
      if (type === 'tgs:init' || type === 'tgs:changeData') {
        if (type === 'tgs:changeData') {
          bumpGeneration(renderId);
          const old1 = anims.get(renderId);
          if (old1) disposeEntry(old1);
          anims.delete(renderId);
          const i = idleOrder.indexOf(renderId);
          if (i >= 0) idleOrder.splice(i, 1);
          const old2 = idleAnims.get(renderId);
          if (old2) disposeEntry(old2.entry);
          idleAnims.delete(renderId);
        }
        const entry = await ensureAnimsEntry(renderId, tgsUrl, tgsJson, imgSize, isLowPriority);
        if (debug && !dumpedRenderIds.has(renderId)) {
          dumpedRenderIds.add(renderId);
          const a = dumpAnim(entry.anim);
          log.info('[tgs-worker] ' + renderId + ' ' + JSON.stringify(a));
          reply({ reduceFactor: entry.reduceFactor, msPerFrame: entry.msPerFrame, framesCount: entry.framesCount, animDebug: a });
          return;
        }
        reply({ reduceFactor: entry.reduceFactor, msPerFrame: entry.msPerFrame, framesCount: entry.framesCount });
      } else if (type === 'tgs:renderFrames') {
        const res = await renderFrames(renderId, frameIndex);
        reply(res, [res.imageBitmap]);
      } else if (type === 'tgs:destroy') {
        bumpGeneration(renderId);
        const entry = anims.get(renderId);
        if (entry) {
          anims.delete(renderId);
          idleInsert(renderId, entry);
        } else {
          destroyedDuringLoad.add(renderId);
        }
        reply({});
      }
    } catch (err: any) {
      fail(String((err as Error)?.message || err));
    }
  })();
};
