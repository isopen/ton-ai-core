import { h } from '@ton-ai/atom/jsx-runtime';
import { useState, useEffect, useRef } from '@ton-ai/atom/hooks';
import { Spinner } from '../primitives/spinner.js';
import { VideoPreview } from './video-preview.js';
import { getLogger } from '@ton-ai/gram-debug';

const playerLog = getLogger('gram-ui:media');

export type VideoPlayerVariant = 'chat' | 'story' | 'fullscreen';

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
  variant?: VideoPlayerVariant;
  showControls?: boolean;
  showSeek?: boolean;
  showVolume?: boolean;
  showTime?: boolean;
  showSpeed?: boolean;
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

const SPEEDS = [1, 1.5, 2, 0.5];

function fmtTime(s: number): string {
  const t = Math.max(0, Math.floor(s || 0));
  return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0');
}

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}

function captureVideoFrame(video: HTMLVideoElement): string {
  const vw = video.videoWidth || 0;
  const vh = video.videoHeight || 0;
  if (vw <= 0 || vh <= 0) return '';
  const maxSide = 320;
  const scale = Math.min(1, maxSide / Math.max(vw, vh));
  const w = Math.max(1, Math.round(vw * scale));
  const h = Math.max(1, Math.round(vh * scale));
  try {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return '';
    ctx.drawImage(video, 0, 0, w, h);
    return canvas.toDataURL('image/jpeg', 0.72);
  } catch {
    return '';
  }
}

function IconPlay({ big }: { big?: boolean }) {
  return (
    <svg class="icon icon-play" width={big ? 26 : 20} height={big ? 26 : 20} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M8 5.5v13a1 1 0 0 0 1.53.85l10.2-6.5a1 1 0 0 0 0-1.7L9.53 4.65A1 1 0 0 0 8 5.5Z" />
    </svg>
  );
}

function IconPause({ big }: { big?: boolean }) {
  return (
    <svg class="icon icon-pause" width={big ? 26 : 20} height={big ? 26 : 20} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" />
    </svg>
  );
}

function IconVolume() {
  return (
    <svg class="icon" width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M3 9v6h4l5 4.5c.8.72 2 .13 2-.94V5.44c0-1.07-1.2-1.66-2-.94L7 9H3Zm13.3-2.3a.9.9 0 0 0-1.3 1.3 6.5 6.5 0 0 1 0 8 .9.9 0 1 0 1.3 1.3 8.3 8.3 0 0 0 0-10.6Zm-2.6 2.6a.9.9 0 0 0-1.3 1.3 2.8 2.8 0 0 1 0 2.8.9.9 0 1 0 1.3 1.3 4.6 4.6 0 0 0 0-5.4Z" />
    </svg>
  );
}

function IconMute() {
  return (
    <svg class="icon" width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M3 9v6h4l5 4.5c.8.72 2 .13 2-.94V5.44c0-1.07-1.2-1.66-2-.94L7 9H3Z" />
      <path d="M15.4 9.2 17 7.6l2 2 2-2 1.6 1.6-2 2 2 2L21 14.8l-2-2-2 2-1.6-1.6 2-2Z" />
    </svg>
  );
}

function IconFullscreen({ compress }: { compress?: boolean }) {
  return compress ? (
    <svg class="icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M10 4v5H5M10 4 4 10M14 20v-5h5m0 5-6.5-6.5M20 10h-5V4m5 6-6-6M4 14h5v6m-5-6 6 6" />
    </svg>
  ) : (
    <svg class="icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M4 9V4h5M4 4l6.5 6.5M20 9V4h-5m5 0-6.5 6.5M4 15v5h5m-5 0 6.5-6.5M20 15v5h-5m5 0-6.5-6.5" />
    </svg>
  );
}

export function VideoPlayer(props: VideoPlayerProps) {
  const { src, posterUrl, paused, muted, volume, loop, preload, className, dataStoryKey, variant = 'chat', showControls, showSeek, showVolume, showTime, showSpeed, durationHint } = props;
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
  const mountAtRef = useRef(0);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const posterCapturedRef = useRef(false);
  const [firstFrame, setFirstFrame] = useState(false);
  const [capturedPoster, setCapturedPoster] = useState('');
  const [playSignal, setPlaySignal] = useState(0);
  const [failed, setFailed] = useState(false);
  const [waitingNow, setWaitingNow] = useState(false);
  const [internalPaused, setInternalPaused] = useState(false);
  const [internalMuted, setInternalMuted] = useState(false);
  const [internalVolume, setInternalVolume] = useState(1);
  const [playing, setPlaying] = useState(false);
  const [started, setStarted] = useState(false);
  const [ended, setEnded] = useState(false);
  const [displayCt, setDisplayCt] = useState(0);
  const [mediaDuration, setMediaDuration] = useState(0);
  const [buffered, setBuffered] = useState<Array<[number, number]>>([]);
  const [chromeHidden, setChromeHidden] = useState(false);
  const [flash, setFlash] = useState<'play' | 'pause' | null>(null);
  const [speedIdx, setSpeedIdx] = useState(0);

  const effPaused = paused !== undefined ? paused : internalPaused;
  const effMuted = muted !== undefined ? muted : internalMuted;
  const effVolume = volume !== undefined ? volume : internalVolume;
  const effMutedRef = useRef(effMuted);
  effMutedRef.current = effMuted;
  const effPausedRef = useRef(effPaused);
  effPausedRef.current = effPaused;

  const preset = variant === 'story'
    ? { seek: false, volume: true, time: false, speed: false }
    : variant === 'fullscreen'
      ? { seek: true, volume: true, time: true, speed: true }
      : { seek: true, volume: true, time: true, speed: false };
  const effShowSeek = showSeek !== undefined ? showSeek : preset.seek;
  const effShowVolume = showVolume !== undefined ? showVolume : preset.volume;
  const effShowTime = showTime !== undefined ? showTime : preset.time;
  const effShowSpeed = showSpeed !== undefined ? showSpeed : preset.speed;
  const effShowControls = showControls !== false;

  const mergedRefCb = useRef((el: HTMLVideoElement | null) => {
    internalRef.current = el;
    if (el) el.playsInline = true;
    propsRef.current.videoRef?.(el);
  }).current;

  const capturePoster = useRef(() => {
    if (posterCapturedRef.current || propsRef.current.posterUrl) return;
    const el = internalRef.current;
    if (!el) return;
    const frame = captureVideoFrame(el);
    if (!frame) return;
    posterCapturedRef.current = true;
    setCapturedPoster(frame);
  }).current;

  const markFirstFrame = useRef(() => {
    capturePoster();
    if (firstFrameRef.current) return;
    firstFrameRef.current = true;
    lastProgressAtRef.current = Date.now();
    playerLog.info('[video] first frame in ' + Math.round(performance.now() - mountAtRef.current) + 'ms');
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
    const failedEl = internalRef.current;
    const mediaErr = failedEl?.error;
    const detail = reason === 'error'
      ? ' code=' + String(mediaErr?.code ?? '?') + ' msg=' + String(mediaErr?.message || '').slice(0, 80) + ' src=' + String(failedEl?.currentSrc || src || '').slice(0, 96)
      : '';
    playerLog.warn('[video] playback failed reason=' + reason + ' after ' + Math.round(performance.now() - mountAtRef.current) + 'ms' + detail);
    setFailed(true);
    setWaitingNow(false);
    if (reason === 'error') propsRef.current.onError?.();
    if (reason === 'no-frame') propsRef.current.onNoFrame?.();
    propsRef.current.onPlaybackFailed?.(reason);
  }).current;

  const readBuffered = useRef(() => {
    const el = internalRef.current;
    if (!el) return;
    const ranges: Array<[number, number]> = [];
    try {
      for (let i = 0; i < el.buffered.length; i += 1) ranges.push([el.buffered.start(i), el.buffered.end(i)]);
    } catch {}
    setBuffered(ranges);
  }).current;

  const handlers = useRef({
    error: () => { fireFailure('error'); },
    canPlay: () => {
      capturePoster();
      setWaitingNow(false);
      propsRef.current.onWaitingChange?.(false);
      propsRef.current.onReady?.();
      const el = internalRef.current;
      if (el && !effPausedRef.current && el.paused) tryPlay(el);
    },
    loadedData: () => {
      capturePoster();
      setWaitingNow(false);
      propsRef.current.onWaitingChange?.(false);
      if (!hasFrameCallback(internalRef.current)) markFirstFrame();
      const el = internalRef.current;
      if (el && !effPausedRef.current && el.paused) tryPlay(el);
    },
    playing: () => {
      capturePoster();
      setPlaySignal((s) => s + 1);
      setPlaying(true);
      setStarted(true);
      setEnded(false);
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
      capturePoster();
      setWaitingNow(false);
      propsRef.current.onWaitingChange?.(false);
      const el = internalRef.current;
      if (el && Number.isFinite(el.currentTime)) {
        setDisplayCt(el.currentTime);
        lastCtRef.current = el.currentTime;
        lastProgressAtRef.current = Date.now();
      }
      readBuffered();
    },
    progress: () => { readBuffered(); },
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
      setStarted(false);
      setEnded(true);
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
    mountAtRef.current = performance.now();
    failureFiredRef.current = false;
    pauseRetryRef.current = 0;
    firstFrameRef.current = false;
    posterCapturedRef.current = false;
    pendingSeekRef.current = null;
    seekingRef.current = false;
    lastProgressAtRef.current = Date.now();
    lastCtRef.current = 0;
    setCapturedPoster('');
    setFailed(false);
    setWaitingNow(false);
    setFirstFrame(false);
    setPlaying(false);
    setStarted(false);
    setEnded(false);
    setDisplayCt(0);
    setMediaDuration(0);
    setBuffered([]);
    setSpeedIdx(0);
  }, [src]);

  useEffect(() => {
    const el = internalRef.current;
    if (!el || !src) return;
    el.muted = !!effMuted;
    try { el.volume = Math.min(1, Math.max(0, effVolume)); } catch {}
    try { el.playbackRate = SPEEDS[speedIdx]; } catch {}
    if (effPaused) {
      el.pause();
      return;
    }
    tryPlay(el);
  }, [src, effPaused, effMuted, effVolume, tryPlay, speedIdx]);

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

  useEffect(() => () => {
    if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    if (flashTimerRef.current) clearTimeout(flashTimerRef.current);
  }, []);

  if (!src) return null;

  const duration = mediaDuration > 0 ? mediaDuration : (durationHint || 0);
  const seekPct = duration > 0 ? clamp01(displayCt / duration) * 100 : 0;
  const mutedShown = effMuted || effVolume === 0;

  const flashIcon = (kind: 'play' | 'pause') => {
    setFlash(kind);
    if (flashTimerRef.current) clearTimeout(flashTimerRef.current);
    flashTimerRef.current = setTimeout(() => setFlash(null), 460);
  };

  const pokeChrome = () => {
    setChromeHidden(false);
    if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    if (playing) hideTimerRef.current = setTimeout(() => setChromeHidden(true), 2500);
  };

  const togglePlay = () => {
    const wasPlaying = playing;
    if (propsRef.current.onTogglePlay) {
      propsRef.current.onTogglePlay();
    } else {
      setInternalPaused((p) => !p);
    }
    setStarted(true);
    flashIcon(wasPlaying ? 'pause' : 'play');
    pokeChrome();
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

  const cycleSpeed = () => {
    const next = (speedIdx + 1) % SPEEDS.length;
    setSpeedIdx(next);
    const el = internalRef.current;
    if (el) {
      try { el.playbackRate = SPEEDS[next]; } catch {}
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const key = e.key;
    if (key === ' ' || key === 'k' || key === 'K') {
      e.preventDefault();
      togglePlay();
    } else if (key === 'm' || key === 'M') {
      toggleMute();
    } else if (key === 'f' || key === 'F') {
      propsRef.current.onFullscreen?.();
    } else if (key === 'ArrowRight') {
      e.preventDefault();
      applySeek(Math.min(duration, displayCt + 5));
    } else if (key === 'ArrowLeft') {
      e.preventDefault();
      applySeek(Math.max(0, displayCt - 5));
    } else if (key === 'Home') {
      e.preventDefault();
      applySeek(0);
    } else if (key === 'End') {
      e.preventDefault();
      applySeek(duration);
    }
  };

  const isStoryVariant = variant === 'story';
  const backdropSrc = posterUrl || capturedPoster || '';
  const showPosterImg = !started || !firstFrame;
  const posterVisible = !started && !isStoryVariant;
  const loaderVisible = !failed && !isStoryVariant && (!firstFrame || waitingNow);
  const posterActionVisible = posterVisible && !loaderVisible;
  const centerVisible = started && !playing && effShowControls && !isStoryVariant && !loaderVisible;
  const rootCls = 'VideoPlayer VideoPlayer_' + variant
    + (effPaused ? ' VideoPlayer_is-paused' : '')
    + (chromeHidden && playing ? ' VideoPlayer_chrome-hidden' : '');
  const bufferedSegs = duration > 0
    ? buffered.map(([start, end]) => (
      <span key={start + ':' + end} style={'left:' + clamp01(start / duration) * 100 + '%;width:' + clamp01((end - start) / duration) * 100 + '%'} />
    ))
    : [];
  const mediaCls = 'VideoPlayer__media' + (className ? ' ' + className : '');

  return (
    <div
      class={rootCls}
      tabindex={0}
      role="region"
      aria-label="Video player"
      onPointerMove={pokeChrome}
      onPointerDown={pokeChrome}
      onKeyDown={onKeyDown as any}
    >
      <video
        ref={mergedRefCb}
        class={mediaCls}
        src={src}
        poster={posterUrl || undefined}
        loop={loop}
        playsinline
        preload={preload ?? 'metadata'}
        autoplay={!effPaused}
        data-story-key={dataStoryKey}
        onError={handlers.error}
        onCanPlay={handlers.canPlay}
        onLoadedData={handlers.loadedData}
        onPlaying={handlers.playing}
        onPlay={handlers.play}
        onPause={handlers.pause}
        onWaiting={handlers.waiting}
        onSeeked={handlers.seeked}
        onProgress={handlers.progress}
        onTimeUpdate={handlers.timeUpdate}
        onLoadedMetadata={handlers.loadedMetadata}
        onEnded={handlers.ended}
        onClick={() => propsRef.current.onClick?.()}
      />
      <VideoPreview
        posterUrl={backdropSrc || undefined}
        duration={duration}
        showPlay={posterActionVisible}
        showDuration={posterVisible}
        backdropVisible={showPosterImg}
        className="VideoPlayer__preview"
      />

      <div class="VideoPlayer__top">
        <button type="button" class="VideoPlayer__circleBtn" data-action="top-mute" aria-label={mutedShown ? 'Unmute' : 'Mute'} onClick={(e: any) => { e.stopPropagation(); toggleMute(); }}>
          {mutedShown ? <IconMute /> : <IconVolume />}
        </button>
      </div>

      {posterActionVisible ? (
        <button type="button" class="VideoPlayer__poster" aria-label={ended ? 'Replay video' : 'Play video'} onClick={(e: any) => { e.stopPropagation(); if (ended) applySeek(0); togglePlay(); }} />
      ) : null}

      {centerVisible ? (
        <button type="button" class="VideoPlayer__centerBtn" data-action="center" aria-label={playing ? 'Pause' : 'Play'} onClick={(e: any) => { e.stopPropagation(); togglePlay(); }}>
          <span class="VideoPlayer__bigPlay"><IconPlay big /></span>
        </button>
      ) : null}

      {flash ? (
        <div class="VideoPlayer__flash is-shown" aria-hidden="true">
          <span class="VideoPlayer__flashRing">{flash === 'pause' ? <IconPause big /> : <IconPlay big />}</span>
        </div>
      ) : null}

      {loaderVisible ? (
        <div class="VideoPlayer__loader" role="status" aria-label="Loading video" onClick={(e: any) => e.stopPropagation()}>
          <Spinner />
        </div>
      ) : null}

      {variant === 'story' ? null : (
        <div class="VideoPlayer__bottom">
          <div
            class="VideoPlayer__progress VideoPlayer__seek"
            role="slider"
            aria-label="Playback position"
            aria-valuemin="0"
            aria-valuemax="100"
            aria-valuenow={String(Math.round(seekPct) || 0)}
            hidden={!effShowSeek}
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
            <div class="VideoPlayer__track">
              <div class="VideoPlayer__buffered">{bufferedSegs}</div>
              <div class="VideoPlayer__played" style={'width:' + seekPct + '%'} />
              <div class="VideoPlayer__knob" style={'left:' + seekPct + '%'} />
            </div>
          </div>
          <div class="VideoPlayer__controls">
            <button type="button" class="VideoPlayer__btn" data-action="play-toggle" aria-label={playing ? 'Pause' : 'Play'} onClick={(e: any) => { e.stopPropagation(); togglePlay(); }}>
              {playing ? <IconPause /> : <IconPlay />}
            </button>
            {effShowTime ? <span class="VideoPlayer__time">{fmtTime(displayCt)} / {fmtTime(duration)}</span> : null}
            <span class="VideoPlayer__spacer" />
            {effShowSpeed ? (
              <button type="button" class="VideoPlayer__speed" data-action="speed" aria-label="Playback speed" onClick={(e: any) => { e.stopPropagation(); cycleSpeed(); }}>
                {SPEEDS[speedIdx]}×
              </button>
            ) : null}
            {effShowVolume ? (
              <span class="VideoPlayer__volumeWrap">
                <button type="button" class="VideoPlayer__btn" data-action="mute" aria-label={mutedShown ? 'Unmute' : 'Mute'} onClick={(e: any) => { e.stopPropagation(); toggleMute(); }}>
                  {mutedShown ? <IconMute /> : <IconVolume />}
                </button>
              </span>
            ) : null}
            {props.onFullscreen ? (
              <button type="button" class="VideoPlayer__btn" data-action="fullscreen" aria-label="Fullscreen" onClick={(e: any) => { e.stopPropagation(); propsRef.current.onFullscreen?.(); }}>
                <IconFullscreen />
              </button>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}
