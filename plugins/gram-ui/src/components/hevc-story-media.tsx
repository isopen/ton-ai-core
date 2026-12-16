import { h } from '@ton-ai/atom/jsx-runtime';
import { useEffect, useRef, useState } from '@ton-ai/atom/hooks';
import { getLogger } from '@ton-ai/gram-debug';
import { getHevcWasmBinary } from '@ton-ai/hevc';
import { YuvCanvasRenderer } from './yuv-canvas.js';

const log = getLogger('gram-ui:stories');

type HevcStoryMediaProps = {
  url: string;
  posterUrl?: string;
  paused: boolean;
  muted: boolean;
  videoRefCb: (el: HTMLVideoElement | null) => void;
  onReady: () => void;
  onUnavailable: () => void;
  onEnded: (info: { ctMs: number; durMs: number }) => void;
  onDuration: (ms: number) => void;
  onPlayingChange?: (playing: boolean) => void;
};

type WorkerFrame = {
  pts: number;
  width: number;
  height: number;
  rgba?: Uint8Array;
  yuv?: Uint8Array;
  chromaWidth?: number;
  chromaHeight?: number;
};

function transferable(buffer: ArrayBufferLike): ArrayBuffer {
  if (buffer instanceof ArrayBuffer) return buffer;
  throw new TypeError('shared buffer is not transferable');
}

export function HevcStoryMedia({ url, posterUrl, paused, muted, videoRefCb, onReady, onUnavailable, onEnded, onDuration, onPlayingChange }: HevcStoryMediaProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const cbRef = useRef({ videoRefCb, onReady, onUnavailable, onEnded, onDuration, onPlayingChange });
  cbRef.current = { videoRefCb, onReady, onUnavailable, onEnded, onDuration, onPlayingChange };
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const [readyUrl, setReadyUrl] = useState('');
  const mediaReady = readyUrl === url;

  const mergedVideoRef = useRef((el: HTMLVideoElement | null) => {
    videoRef.current = el;
    cbRef.current.videoRefCb(el);
  }).current;

  const draw = (frame: WorkerFrame, renderer: YuvCanvasRenderer | null) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (canvas.width !== frame.width || canvas.height !== frame.height) {
      canvas.width = frame.width;
      canvas.height = frame.height;
    }
    if (renderer && frame.yuv && frame.chromaWidth && frame.chromaHeight) {
      renderer.draw({ width: frame.width, height: frame.height, yuv: frame.yuv, chromaWidth: frame.chromaWidth, chromaHeight: frame.chromaHeight });
      return;
    }
    if (!frame.rgba) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const buffer = frame.rgba.buffer;
    if (!(buffer instanceof ArrayBuffer)) return;
    const pixels = new Uint8ClampedArray(buffer, frame.rgba.byteOffset, frame.rgba.byteLength);
    ctx.putImageData(new ImageData(pixels, frame.width, frame.height), 0, 0);
  };

  useEffect(() => {
    let cancelled = false;
    let raf = 0;
    let drawn = false;
    let frames: WorkerFrame[] = [];
    let lastClockSent = -1;
    let lastPts = -1;
    let drawnCount = 0;
    let receivedCount = 0;
    let sentChunks = 0;
    let workerReady = false;
    let receivedPts = -1;
    let renderer: YuvCanvasRenderer | null = null;
    let reportedAt = performance.now();
    let lastDrawnPts = 0;
    const FIRST_BATCH_BYTES = 256 * 1024;
    const STREAM_BATCH_BYTES = 1024 * 1024;

    fetch(url)
      .then(async (response) => {
        if (cancelled) return;
        log.info('[stories] hevc stream start ' + url.slice(0, 48));
        const wasmBytes = getHevcWasmBinary();
        if (typeof Worker === 'undefined' || !wasmBytes) {
          log.warn('[stories] hevc worker unavailable');
          cbRef.current.onUnavailable();
          return;
        }
        const worker = new Worker(new URL('./hevc.worker.js', import.meta.url));
        workerRef.current = worker;
        renderer = canvasRef.current ? YuvCanvasRenderer.create(canvasRef.current) : null;
        log.info('[stories] hevc render ' + (renderer ? 'webgl-yuv' : '2d-rgba'));
        worker.onerror = (event: any) => {
          log.warn('[stories] hevc worker error: ' + String(event?.message || event).slice(0, 160));
        };
        worker.onmessageerror = () => log.warn('[stories] hevc worker message error');
        worker.onmessage = (event: MessageEvent) => {
          const msg = event.data;
          if (!msg) return;
          if (msg.type === 'frame') {
            receivedCount += 1;
            if (msg.pts > receivedPts) receivedPts = msg.pts;
            frames.push(msg);
            while (frames.length > 16) frames.shift();
          } else if (msg.type === 'resync') {
            log.info('[stories] hevc resync at=' + Math.round(msg.at) + 'ms');
          } else if (msg.type === 'failed') {
            cbRef.current.onUnavailable();
          } else if (msg.type === 'ready') {
            workerReady = true;
            log.info('[stories] hevc worker ready ' + msg.width + 'x' + msg.height + ' dur=' + Math.round(msg.durationMs));
          }
        };
        worker.postMessage({ type: 'open', wasm: wasmBytes.buffer, output: renderer ? 'yuv' : 'rgba' }, [transferable(wasmBytes.buffer)]);
        worker.postMessage({ type: 'playing', value: !pausedRef.current });
        const step = () => {
          if (cancelled) return;
          try {
            const el = videoRef.current;
            const ms = el ? el.currentTime * 1000 : -1;
            if (el && !el.ended) {
              if (Math.abs(ms - lastClockSent) >= 30) {
                lastClockSent = ms;
                worker.postMessage({ type: 'clock', ms });
              }
              let best: WorkerFrame | null = null;
              for (const frame of frames) if (frame.pts <= ms) best = frame;
              if (!best && !drawn) {
                for (const frame of frames) if (!best || frame.pts < best.pts) best = frame;
              }
              if (best && best.pts !== lastPts) {
                draw(best, renderer);
                lastPts = best.pts;
                lastDrawnPts = best.pts;
                drawnCount += 1;
                const bestPts = best.pts;
                frames = frames.filter((frame) => frame.pts > bestPts);
                if (!drawn) {
                  drawn = true;
                  setReadyUrl(url);
                  cbRef.current.onReady();
                }
              }
            }
            const now = performance.now();
            if (now - reportedAt >= 2000) {
              log.info('[stories] hevc loop fps=' + ((drawnCount * 1000) / (now - reportedAt)).toFixed(1) + ' clock=' + Math.round(ms) + ' lag=' + Math.round(Math.max(0, ms - lastDrawnPts)) + 'ms buffered=' + frames.length + ' received=' + receivedCount + ' recvPts=' + receivedPts + ' chunks=' + sentChunks + ' workerReady=' + workerReady + ' ended=' + (el ? el.ended : 'no-el') + ' dur=' + (el && Number.isFinite(el.duration) ? Math.round(el.duration * 1000) : -1));
              drawnCount = 0;
              receivedCount = 0;
              reportedAt = now;
            }
          } catch (e: any) {
            log.warn('[stories] hevc loop error: ' + String(e?.message || e).slice(0, 160));
          }
          raf = requestAnimationFrame(step);
        };
        raf = requestAnimationFrame(step);
        log.info('[stories] hevc loop start');

        const reader = response.body?.getReader();
        if (!reader) {
          log.warn('[stories] hevc stream has no body');
          cbRef.current.onUnavailable();
          return;
        }
        let batchParts: Uint8Array[] = [];
        let batchSize = 0;
        const flushBatch = () => {
          if (batchSize === 0) return;
          const merged = new Uint8Array(batchSize);
          let off = 0;
          for (const part of batchParts) {
            merged.set(part, off);
            off += part.length;
          }
          batchParts = [];
          batchSize = 0;
          sentChunks += 1;
          worker.postMessage({ type: 'chunk', bytes: merged.buffer }, [merged.buffer]);
        };
        for (;;) {
          const { done, value } = await reader.read();
          if (cancelled) {
            try { await reader.cancel(); } catch {}
            return;
          }
          if (done) {
            flushBatch();
            worker.postMessage({ type: 'end' });
            return;
          }
          if (value && value.length) {
            batchParts.push(value);
            batchSize += value.length;
            const target = sentChunks === 0 ? FIRST_BATCH_BYTES : STREAM_BATCH_BYTES;
            if (batchSize >= target) flushBatch();
          }
        }
      })
      .catch((e: any) => {
        log.warn('[stories] hevc load failed: ' + String(e?.message || e).slice(0, 120));
        cbRef.current.onUnavailable();
      });

    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      const worker = workerRef.current;
      if (worker) {
        try { worker.postMessage({ type: 'close' }); } catch {}
        worker.terminate();
        workerRef.current = null;
      }
      renderer?.dispose();
      renderer = null;
    };
  }, [url]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const onSeeked = () => {
      const el = videoRef.current;
      const worker = workerRef.current;
      if (el && worker) worker.postMessage({ type: 'seek', ms: el.currentTime * 1000 });
    };
    video.addEventListener('seeked', onSeeked);
    return () => video.removeEventListener('seeked', onSeeked);
  }, [url]);

  useEffect(() => {
    const video = videoRef.current;
    if (video) {
      video.muted = muted;
      if (paused || !mediaReady) {
        video.pause();
      } else {
        const attempt = video.play();
        if (attempt && typeof attempt.catch === 'function') {
          attempt.catch(() => {
            video.muted = true;
            log.warn('[stories] hevc audio muted fallback ' + url.slice(0, 40));
            const retry = video.play();
            if (retry && typeof retry.catch === 'function') retry.catch(() => {});
          });
        }
      }
    }
    workerRef.current?.postMessage({ type: 'playing', value: !paused });
  }, [paused, url, muted, mediaReady]);

  const onMeta = () => {
    const video = videoRef.current;
    if (!video || !Number.isFinite(video.duration) || video.duration <= 0) return;
    cbRef.current.onDuration(video.duration * 1000);
  };

  return (
    <div class="StoryViewer__hevc">
      <video
        ref={mergedVideoRef}
        class="StoryViewer__hevcAudio"
        src={url}
        playsinline
        preload="auto"
        onLoadedMetadata={onMeta}
        onPlaying={() => cbRef.current.onPlayingChange?.(true)}
        onWaiting={() => cbRef.current.onPlayingChange?.(false)}
        onPause={() => cbRef.current.onPlayingChange?.(false)}
        onEnded={() => {
          cbRef.current.onPlayingChange?.(false);
          const el = videoRef.current;
          const ctMs = el ? Math.round(el.currentTime * 1000) : -1;
          const durMs = el && Number.isFinite(el.duration) ? Math.round(el.duration * 1000) : -1;
          log.info('[stories] hevc ended at=' + ctMs + ' dur=' + durMs);
          cbRef.current.onEnded({ ctMs, durMs });
        }}
        onError={() => log.warn('[stories] hevc audio element error ' + url.slice(0, 40))}
      />
      {posterUrl ? <img class="StoryViewer__media StoryViewer__poster" src={posterUrl} alt="" aria-hidden="true" /> : null}
      <canvas ref={canvasRef} class="StoryViewer__media StoryViewer__hevcCanvas" />
    </div>
  );
}
