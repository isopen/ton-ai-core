import { h } from '@ton-ai/atom/jsx-runtime';
import { useState, useEffect, useRef } from '@ton-ai/atom/hooks';
import { Spinner } from '../primitives/spinner.js';

export interface VideoPlayerProps {
  src: string;
  posterUrl?: string;
  paused?: boolean;
  muted?: boolean;
  volume?: number;
  loop?: boolean;
  preload?: 'auto' | 'metadata' | 'none';
  className?: string;
  dataStoryKey?: string;
  videoRef?: (el: HTMLVideoElement | null) => void;
  allowMutedFallback?: boolean;
  noFrameTimeoutMs?: number;
  stallTimeoutMs?: number;
  showControls?: boolean;
  showSeek?: boolean;
  showVolume?: boolean;
  durationHint?: number;
  onReady?: () => void;
  onError?: () => void;
  onEnded?: () => void;
  onTimeUpdate?: (currentTime: number) => void;
  onLoadedMetadata?: (video: HTMLVideoElement) => void;
  onPlayingChange?: (playing: boolean) => void;
  onWaitingChange?: (waiting: boolean) => void;
  onFirstFrame?: () => void;
  onNoFrame?: () => void;
  onMutedFallback?: () => void;
  onPlaybackFailed?: (reason: 'error' | 'no-frame' | 'stall') => void;
  onClick?: () => void;
  onTogglePlay?: () => void;
  onSeek?: (time: number) => void;
  onMutedChange?: (muted: boolean) => void;
  onVolumeChange?: (volume: number) => void;
  onFullscreen?: () => void;
}

function fmtTime(s: number): string {
  const t = Math.max(0, Math.round(s || 0));
  return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0');
}

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}

function IconPlay() {
  return (
    <svg class="icon icon-play" width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <polygon points="8,5 19,12 8,19" />
    </svg>
  );
}

function IconPause() {
  return (
    <svg class="icon icon-pause" width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <rect x="6" y="5" width="4" height="14" rx="1" /><rect x="14" y="5" width="4" height="14" rx="1" />
    </svg>
  );
}

function IconVolume() {
  return (
    <svg class="icon" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true">
      <path d="M4 9v6h4l5 4V5L8 9H4z" fill="currentColor" />
      <path d="M16.2 8.6c1.4.9 2.3 2.5 2.3 4.2s-.9 3.3-2.3 4.2" /><path d="M18.6 6.3c2.2 1.4 3.6 3.9 3.6 6.6s-1.4 5.2-3.6 6.6" />
    </svg>
  );
}

function IconMute() {
  return (
    <svg class="icon" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
      <path d="M4 9v6h4l5 4V5L8 9H4z" fill="currentColor" />
      <path d="M15.2 9.2l6 6M21.2 9.2l-6 6" />
    </svg>
  );
}

function IconFullscreen() {
  return (
    <svg class="icon" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />
    </svg>
  );
}

export function VideoPlayer(props: VideoPlayerProps) {
  const { src, posterUrl, paused, muted, volume, loop, preload, className, dataStoryKey, showControls, showSeek, showVolume, durationHint } = props;
  const internalRef = useRef<HTMLVideoElement | null>(null);
  const propsRef = useRef(props);
  propsRef.current = props;
  const failureFiredRef = useRef(false);
  const pauseRetryRef = useRef(0);
  const firstFrameRef = useRef(false);
  const pendingSeekRef = useRef<number | null>(null);
  const seekingRef = useRef(false);
  const lastProgressAtRef = useRef(0);
  const lastCtRef = useRef(0);
  const [firstFrame, setFirstFrame] = useState(false);
  const [playSignal, setPlaySignal] = useState(0);
  const [failed, setFailed] = useState(false);
  const [waitingNow, setWaitingNow] = useState(false);
  const [internalPaused, setInternalPaused] = useState(false);
  const [internalMuted, setInternalMuted] = useState(false);
  const [internalVolume, setInternalVolume] = useState(1);
  const [playing, setPlaying] = useState(false);
  const [displayCt, setDisplayCt] = useState(0);
  const [mediaDuration, setMediaDuration] = useState(0);

  const effPaused = paused !== undefined ? paused : internalPaused;
  const effMuted = muted !== undefined ? muted : internalMuted;
  const effVolume = volume !== undefined ? volume : internalVolume;
  const effMutedRef = useRef(effMuted);
  effMutedRef.current = effMuted;
  const effPausedRef = useRef(effPaused);
  effPausedRef.current = effPaused;

  const mergedRefCb = useRef((el: HTMLVideoElement | null) => {
    internalRef.current = el;
    if (el) el.playsInline = true;
    propsRef.current.videoRef?.(el);
  }).current;

  const markFirstFrame = useRef(() => {
    if (firstFrameRef.current) return;
    firstFrameRef.current = true;
    lastProgressAtRef.current = Date.now();
    setFirstFrame(true);
    propsRef.current.onFirstFrame?.();
  }).current;

  const hasFrameCallback = (el: HTMLVideoElement | null): boolean =>
    !!el && typeof (el as any).requestVideoFrameCallback === 'function';

  const applySeek = useRef((time: number) => {
    const el = internalRef.current;
    setDisplayCt(time);
    propsRef.current.onSeek?.(time);
    if (!el) return;
    if (el.readyState >= 1) {
      try { el.currentTime = time; } catch {}
    } else {
      pendingSeekRef.current = time;
    }
  }).current;

  const fireFailure = useRef((reason: 'error' | 'no-frame' | 'stall') => {
    if (failureFiredRef.current) return;
    failureFiredRef.current = true;
    setFailed(true);
    setWaitingNow(false);
    if (reason === 'error') propsRef.current.onError?.();
    if (reason === 'no-frame') propsRef.current.onNoFrame?.();
    propsRef.current.onPlaybackFailed?.(reason);
  }).current;

  const handlers = useRef({
    error: () => {
      fireFailure('error');
    },
    canPlay: () => {
      setWaitingNow(false);
      propsRef.current.onWaitingChange?.(false);
      propsRef.current.onReady?.();
      const el = internalRef.current;
      if (el && !effPausedRef.current && el.paused) tryPlay(el);
    },
    loadedData: () => {
      setWaitingNow(false);
      propsRef.current.onWaitingChange?.(false);
      if (!hasFrameCallback(internalRef.current)) markFirstFrame();
      const el = internalRef.current;
      if (el && !effPausedRef.current && el.paused) tryPlay(el);
    },
    playing: () => {
      setPlaySignal((s) => s + 1);
      setPlaying(true);
      pauseRetryRef.current = 0;
      setWaitingNow(false);
      lastProgressAtRef.current = Date.now();
      propsRef.current.onPlayingChange?.(true);
      propsRef.current.onWaitingChange?.(false);
      if (!hasFrameCallback(internalRef.current)) markFirstFrame();
    },
    play: () => {
      setPlaying(true);
      propsRef.current.onPlayingChange?.(true);
    },
    pause: () => {
      const el = internalRef.current;
      if (el && !effPausedRef.current && !failureFiredRef.current && pauseRetryRef.current < 2) {
        pauseRetryRef.current++;
        tryPlay(el);
        return;
      }
      setPlaying(false);
      propsRef.current.onPlayingChange?.(false);
    },
    waiting: () => {
      setWaitingNow(true);
      propsRef.current.onWaitingChange?.(true);
    },
    seeked: () => {
      setWaitingNow(false);
      propsRef.current.onWaitingChange?.(false);
      const el = internalRef.current;
      if (el && Number.isFinite(el.currentTime)) {
        setDisplayCt(el.currentTime);
        lastCtRef.current = el.currentTime;
        lastProgressAtRef.current = Date.now();
      }
    },
    timeUpdate: () => {
      const el = internalRef.current;
      if (!el || !Number.isFinite(el.currentTime)) return;
      if (!seekingRef.current) setDisplayCt(el.currentTime);
      if (el.currentTime > lastCtRef.current + 0.05) {
        lastCtRef.current = el.currentTime;
        lastProgressAtRef.current = Date.now();
      }
      propsRef.current.onTimeUpdate?.(el.currentTime);
    },
    loadedMetadata: (e: any) => {
      const el = (e?.currentTarget || internalRef.current) as HTMLVideoElement | null;
      if (!el) return;
      if (Number.isFinite(el.duration) && el.duration > 0) setMediaDuration(el.duration);
      const pending = pendingSeekRef.current;
      if (pending != null) {
        pendingSeekRef.current = null;
        const dur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : pending;
        try { el.currentTime = Math.min(Math.max(0, pending), dur); } catch {}
      }
      propsRef.current.onLoadedMetadata?.(el);
    },
    ended: () => {
      setPlaying(false);
      setDisplayCt(0);
      propsRef.current.onEnded?.();
    },
  }).current;

  const tryPlay = useRef((el: HTMLVideoElement) => {
    const retryMuted = () => {
      el.muted = true;
      propsRef.current.onMutedFallback?.();
      try {
        const retried = el.play() as unknown as Promise<void> | undefined;
        if (retried && typeof retried.catch === 'function') retried.catch(() => {});
      } catch {}
    };
    try {
      const played = el.play() as unknown as Promise<void> | undefined;
      if (played && typeof played.catch === 'function') {
        played.catch(() => {
          if (propsRef.current.allowMutedFallback && !effMutedRef.current) retryMuted();
        });
      }
    } catch {
      if (propsRef.current.allowMutedFallback && !effMutedRef.current) retryMuted();
    }
  }).current;

  useEffect(() => {
    failureFiredRef.current = false;
    pauseRetryRef.current = 0;
    firstFrameRef.current = false;
    pendingSeekRef.current = null;
    seekingRef.current = false;
    lastProgressAtRef.current = Date.now();
    lastCtRef.current = 0;
    setFailed(false);
    setWaitingNow(false);
    setFirstFrame(false);
    setPlaying(false);
    setDisplayCt(0);
    setMediaDuration(0);
  }, [src]);

  useEffect(() => {
    const el = internalRef.current;
    if (!el || !src) return;
    el.muted = !!effMuted;
    try { el.volume = Math.min(1, Math.max(0, effVolume)); } catch {}
    if (effPaused) {
      el.pause();
      return;
    }
    tryPlay(el);
  }, [src, effPaused, effMuted, effVolume, tryPlay]);

  useEffect(() => {
    if (!src || firstFrame) return;
    const el = internalRef.current;
    if (!el || !hasFrameCallback(el)) return;
    let cancelled = false;
    let seen = false;
    let id = 0;
    try {
      id = (el as any).requestVideoFrameCallback(() => {
        seen = true;
        if (!cancelled) markFirstFrame();
      });
    } catch {
      return;
    }
    const timeout = propsRef.current.noFrameTimeoutMs ?? 2500;
    const timer = setTimeout(() => {
      if (cancelled || seen) return;
      const cur = internalRef.current;
      if (!cur || cur.paused || !(cur.currentTime > 0.2)) return;
      fireFailure('no-frame');
    }, timeout);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      if (typeof (el as any).cancelVideoFrameCallback === 'function') {
        try { (el as any).cancelVideoFrameCallback(id); } catch {}
      }
    };
  }, [src, firstFrame, playSignal, markFirstFrame, fireFailure]);

  useEffect(() => {
    if (!src) return;
    const timeoutMs = propsRef.current.stallTimeoutMs ?? 20000;
    const id = setInterval(() => {
      if (failureFiredRef.current) return;
      if (effPausedRef.current) {
        lastProgressAtRef.current = Date.now();
        return;
      }
      if (Date.now() - lastProgressAtRef.current > timeoutMs) fireFailure('stall');
    }, 1000);
    return () => clearInterval(id);
  }, [src, fireFailure]);

  if (!src) return null;

  const overlayOpacity = firstFrame ? '0' : '1';
  const duration = mediaDuration > 0 ? mediaDuration : (durationHint || 0);
  const seekPct = duration > 0 ? clamp01(displayCt / duration) * 100 : 0;
  const hasVolume = showVolume === true;
  const mutedShown = effMuted || effVolume === 0;

  const togglePlay = () => {
    if (propsRef.current.onTogglePlay) {
      propsRef.current.onTogglePlay();
    } else {
      setInternalPaused((p) => !p);
    }
  };

  const toggleMute = () => {
    const next = !effMuted;
    if (propsRef.current.onMutedChange) {
      propsRef.current.onMutedChange(next);
    } else {
      setInternalMuted(next);
    }
  };

  const changeVolume = (v: number) => {
    const value = Math.min(1, Math.max(0, v));
    if (propsRef.current.onVolumeChange) {
      propsRef.current.onVolumeChange(value);
    } else {
      setInternalVolume(value);
      if (value > 0) setInternalMuted(false);
    }
  };

  const seekFromClientX = (clientX: number, target: Element) => {
    const rect = target.getBoundingClientRect();
    if (!rect.width || !duration) return;
    const ratio = clamp01((clientX - rect.left) / rect.width);
    applySeek(ratio * duration);
  };

  return (
    <div class={'VideoPlayer' + (effPaused ? ' VideoPlayer_is-paused' : '')}>
      <video
        ref={mergedRefCb}
        class={className}
        src={src}
        poster={posterUrl || undefined}
        loop={loop}
        playsinline
        preload={preload ?? 'metadata'}
        autoplay={!effPaused}
        data-story-key={dataStoryKey}
        style="position:absolute;inset:0;width:100%;height:100%;pointer-events:auto;"
        onError={handlers.error}
        onCanPlay={handlers.canPlay}
        onLoadedData={handlers.loadedData}
        onPlaying={handlers.playing}
        onPlay={handlers.play}
        onPause={handlers.pause}
        onWaiting={handlers.waiting}
        onSeeked={handlers.seeked}
        onTimeUpdate={handlers.timeUpdate}
        onLoadedMetadata={handlers.loadedMetadata}
        onEnded={handlers.ended}
        onClick={() => propsRef.current.onClick?.()}
      />
      {posterUrl ? (
        <img
          class="VideoPlayer__posterImg"
          src={posterUrl}
          alt=""
          aria-hidden="true"
          style={'opacity:' + overlayOpacity}
        />
      ) : null}
      {!failed && (!firstFrame || waitingNow) ? (
        <div class="VideoPlayer__loader" aria-hidden="true"><Spinner /></div>
      ) : null}
      {showControls ? (
        <button
          type="button"
          class="VideoPlayer__centerBtn"
          data-action="center"
          aria-label={playing ? 'Pause' : 'Play'}
          onClick={(e: any) => { e.stopPropagation(); togglePlay(); }}
        >
          <IconPlay />
        </button>
      ) : null}
      {showControls ? (
        <div class="VideoPlayer__chrome">
          <button
            type="button"
            class="VideoPlayer__btn"
            data-action="play-toggle"
            aria-label={playing ? 'Pause' : 'Play'}
            onClick={(e: any) => { e.stopPropagation(); togglePlay(); }}
          >
            {playing ? <IconPause /> : <IconPlay />}
          </button>
          <span class="VideoPlayer__time">{fmtTime(displayCt)} / {fmtTime(duration)}</span>
          {showSeek !== false ? (
            <div
              class="VideoPlayer__seek"
              data-role="seek-track"
              onClick={(e: any) => e.stopPropagation()}
              onPointerDown={(e: any) => {
                e.stopPropagation();
                seekingRef.current = true;
                seekFromClientX(e.clientX, e.currentTarget);
              }}
              onPointerMove={(e: any) => {
                if (seekingRef.current) seekFromClientX(e.clientX, e.currentTarget);
              }}
              onPointerUp={() => { seekingRef.current = false; }}
              onPointerLeave={() => { seekingRef.current = false; }}
            >
              <span class="VideoPlayer__seekTrack">
                <span class="VideoPlayer__seekFill" style={'width:' + seekPct + '%'} />
                <span class="VideoPlayer__seekKnob" style={'left:' + seekPct + '%'} />
              </span>
            </div>
          ) : null}
          {hasVolume ? (
            <div class="VideoPlayer__volumeWrap">
              <button
                type="button"
                class="VideoPlayer__btn"
                data-action="mute"
                aria-label={mutedShown ? 'Unmute' : 'Mute'}
                onClick={(e: any) => { e.stopPropagation(); toggleMute(); }}
              >
                {mutedShown ? <IconMute /> : <IconVolume />}
              </button>
              <input
                type="range"
                class="VideoPlayer__volume"
                min="0"
                max="1"
                step="0.05"
                value={mutedShown ? 0 : effVolume}
                aria-label="Volume"
                onClick={(e: any) => e.stopPropagation()}
                onInput={(e: any) => { e.stopPropagation(); changeVolume(parseFloat(e.target?.value ?? '0')); }}
              />
            </div>
          ) : null}
          {props.onFullscreen ? (
            <button
              type="button"
              class="VideoPlayer__btn"
              data-action="fullscreen"
              aria-label="Fullscreen"
              onClick={(e: any) => { e.stopPropagation(); propsRef.current.onFullscreen?.(); }}
            >
              <IconFullscreen />
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
