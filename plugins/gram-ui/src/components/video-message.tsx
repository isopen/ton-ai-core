import { h, Fragment } from '@ton-ai/atom/jsx-runtime';
import { useState, useEffect, useRef, useCallback, useDomEvent } from '@ton-ai/atom/hooks';
import { buildDocumentThumb, animationsOff } from '../utils.js';
import { MediaCaption } from './media-caption.js';
import { MediaSourceBadge } from './media-source-badge.js';
import { MediaDownloadButton } from './media-download-button.js';
import { UNKNOWN_SOURCE, isStreamMediaUrl, mediaFormatFromDocument, resolveMediaSource } from './emoji-source.js';
import { requestDocument, requestDocumentThumb } from './media-source.js';
import { VideoPlayer } from './video-player.js';
import { VideoPreview } from './video-preview.js';
import { MessageViews } from './message-shell.js';
import { Spinner } from '../primitives/spinner.js';
import { useDocProgress, useDocSource, useDocSourcesMap } from '../doc-state.js';
import { MessageBubbleSurface } from './message-shell.js';
import type { MediaViewerItem } from './media-viewer.js';

const RING_CIRC = 2 * Math.PI * 28;

function fmt(s: number): string {
  s = Math.max(0, Math.round(s || 0));
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function IconMore() {
  return (
    <svg class="icon" width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
      <circle cx="12" cy="5.5" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="12" cy="18.5" r="1.8"/>
    </svg>
  );
}
function IconCheckDouble() {
  return (
    <svg class="icon" width="15" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M1.5 12.8l4 4 8-9"/><path d="M7.5 12.8l4 4 9-10"/>
    </svg>
  );
}
function IconRefresh() {
  return (
    <svg class="icon" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M20 12a8 8 0 1 1-2.34-5.66" /><path d="M20 4v5h-5" />
    </svg>
  );
}

function toast(msg: string) {
  let el = document.querySelector('.toast') as HTMLDivElement | null;
  if (!el) {
    el = document.createElement('div');
    el.className = 'toast';
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.classList.add('is-visible');
  clearTimeout((el as any)._timer);
  (el as any)._timer = setTimeout(() => el?.classList.remove('is-visible'), 2400);
}

interface VideoMessageProps {
  m: any;
  timeStr: string;
  out: boolean;
  status: 'pending' | 'sent' | 'delivered' | 'read';
  documentUrls: Record<number | string, string>;
  documentProgress?: Record<number | string, number>;
  documentSources?: Record<number | string, string>;
  sameSenderPrev?: boolean;
  sameSenderNext?: boolean;
  onOpenViewer?: (item: MediaViewerItem) => void;
  maxWidth?: number;
  fluid?: boolean;
  views?: number;
}

export function videoMessageBubbleStyle(m: any, maxWidth = 480, fluid = false): string | undefined {
  if (fluid) return undefined;
  const doc = m.media?.document;
  const attrs: any[] = doc?.attributes || [];
  const videoAttr = attrs.find((a: any) => a._ === 'documentAttributeVideo');
  const videoW = videoAttr?.w || doc?.w || 0;
  const displayW = videoW ? Math.min(videoW, maxWidth) : 0;
  return displayW ? `width:${displayW}px` : undefined;
}

export function VideoMessageBody(props: VideoMessageProps) {
  const { m, timeStr, out, status, documentUrls, documentProgress, documentSources, onOpenViewer, maxWidth = 480, fluid = false, views } = props;

  const frameRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const videoRefCb = useRef((el: any) => { videoRef.current = el; }).current;
  const rafRef = useRef<number | null>(null);
  const playingRef = useRef(false);
  const wasLoadingRef = useRef(false);
  const pendingSeekRef = useRef<number | null>(null);
  const autoPlayFlagRef = useRef(false);
  const failedUrlRef = useRef('');
  const streamRetriedUrlRef = useRef('');
  const lastStepAtRef = useRef(0);

  const [inView, setInView] = useState(true);
  const [isHover, setIsHover] = useState(false);
  const inViewRef = useRef(true);
  useEffect(() => {
    const el = frameRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([entry]) => {
      inViewRef.current = entry.isIntersecting;
      setInView(entry.isIntersecting);
    }, { rootMargin: '150px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const [uiState, setUiState] = useState<'ready' | 'loading' | 'playing' | 'error'>('ready');
  const [ct, setCt] = useState(0);
  const [lpct, setLpct] = useState(0);
  const [shownPct, setShownPct] = useState(0);
  const shownRef = useRef(0);
  const tweenRef = useRef<number | null>(null);
  useEffect(() => {
    const to = Math.max(0, Math.min(100, Math.floor(lpct)));
    if (tweenRef.current != null) {
      cancelAnimationFrame(tweenRef.current);
      tweenRef.current = null;
    }
    if (animationsOff() || shownRef.current === to) {
      shownRef.current = to;
      setShownPct(to);
      return;
    }
    const from = shownRef.current;
    const t0 = performance.now();
    const dur = 300;
    const step = (t: number) => {
      const k = Math.min(1, Math.max(0, (t - t0) / dur));
      const v = Math.round(from + (to - from) * k);
      shownRef.current = v;
      setShownPct(v);
      if (k < 1) {
        tweenRef.current = requestAnimationFrame(step);
      } else {
        tweenRef.current = null;
      }
    };
    tweenRef.current = requestAnimationFrame(step);
    return () => {
      if (tweenRef.current != null) {
        cancelAnimationFrame(tweenRef.current);
        tweenRef.current = null;
      }
    };
  }, [lpct]);
  const [muted, setMuted] = useState(false);
  const [videoMuted, setVideoMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [playerNonce, setPlayerNonce] = useState(0);
  const prevVolumeRef = useRef(0);

  const doc = m.media?.document;
  const url = documentUrls[m.id] || '';
  const mediaFormat = mediaFormatFromDocument(doc, url);
  const storeSource = useDocSource(m.id);
  const storeProgress = useDocProgress(m.id);
  const storeSources = useDocSourcesMap();
  const cacheSource = documentSources?.[m.id] || storeSource || '';
  const progress = documentProgress?.[m.id] ?? storeProgress;
  const attrs: any[] = doc?.attributes || [];
  const videoAttr = attrs.find((a: any) => a._ === 'documentAttributeVideo');
  const duration = videoAttr?.duration || doc?.duration || 45;
  const videoW = videoAttr?.w || doc?.w || 0;
  const videoH = videoAttr?.h || doc?.h || 0;
  const displayW = videoW ? Math.min(videoW, maxWidth) : 0;
  const displayH = videoH && videoW ? Math.round(videoH * (displayW / videoW)) : 0;
  const thumb = buildDocumentThumb(doc);

  const thumbReqSentRef = useRef(false);
  const streamDocRef = useRef<any>(null);
  if (url && url.startsWith('/media/stream/')) streamDocRef.current = doc;
  useEffect(() => {
    failedUrlRef.current = '';
    streamRetriedUrlRef.current = '';
    setMediaDuration(0);
    pendingSeekRef.current = null;
    setLoaded(false);
    if (url && url.startsWith('/media/stream/')) {
      try { window.dispatchEvent(new CustomEvent('tg-media-stream-warm', { detail: { document: doc, messageId: m.id } })); } catch {}
    }
  }, [url]);

  useEffect(() => () => {
    const d = streamDocRef.current;
    if (d?.id != null) {
      try { window.dispatchEvent(new CustomEvent('tg-media-stream-close', { detail: { messageId: m.id, documentId: d.id } })); } catch {}
    }
  }, []);

  useEffect(() => {
    if (!doc || !m.id || thumb?.url || thumbReqSentRef.current) return;
    const videoThumbs = Array.isArray(doc.video_thumbs) ? doc.video_thumbs : [];
    const vt = videoThumbs.find((v: any) => v.type !== 'f');
    let thumbType = vt?.type || '';
    if (!thumbType) {
      const sizes = Array.isArray(doc.thumbs) ? doc.thumbs : [];
      const prio = ['w', 'm', 'x', 'y', 'v', 'u'];
      for (const type of prio) {
        if (sizes.some((s: any) => s?.type === type)) { thumbType = type; break; }
      }
      if (!thumbType && sizes.length > 0) thumbType = sizes[0]?.type || '';
    }
    if (!thumbType) return;
    thumbReqSentRef.current = true;
    requestDocumentThumb(doc, m.id, thumbType, { tag: 'VideoMessage' });
  }, [thumb?.url, m.id, doc?.id]);

  const [mediaDuration, setMediaDuration] = useState(0);
  const dur = mediaDuration > 0 ? mediaDuration : duration;
  const durLabel = fmt(dur);
  const pct = dur > 0 ? clamp((ct / dur) * 100, 0, 100) : 0;
  const isRealVideo = !!url;
  const [loaded, setLoaded] = useState(false);

  const startRaf = useCallback(() => {
    const data = { t0: null as number | null };
    const step = (ts: number) => {
      if (!playingRef.current) return;
      if (data.t0 != null) {
        if (ts - lastStepAtRef.current >= 250) {
          lastStepAtRef.current = ts;
          setCt(c => {
            const next = c + (ts - data.t0!) / 1000;
            if (next >= duration) { playingRef.current = false; setUiState('ready'); return 0; }
            return next;
          });
        }
      }
      data.t0 = ts;
      rafRef.current = requestAnimationFrame(step);
    };
    rafRef.current = requestAnimationFrame(step);
  }, [duration]);

  const play = useCallback(() => {
    playingRef.current = true;
    setUiState('playing');
    if (isRealVideo) return;
    lastStepAtRef.current = 0;
    startRaf();
  }, [isRealVideo, duration, startRaf, videoMuted, volume]);

  const pause = useCallback(() => {
    playingRef.current = false;
    setUiState('ready');
    if (rafRef.current) { cancelAnimationFrame(rafRef.current); rafRef.current = null; }
  }, [isRealVideo]);

  useEffect(() => {
    if (!inView && playingRef.current) pause();
  }, [inView, pause]);

  const visibilityPausedRef = useRef(false);
  const onVis = () => {
    if (document.visibilityState === 'hidden') {
      if (playingRef.current) {
        visibilityPausedRef.current = true;
        pause();
      }
    } else if (visibilityPausedRef.current) {
      visibilityPausedRef.current = false;
      if (inViewRef.current) {
        play();
      } else {
        autoPlayFlagRef.current = false;
      }
    }
  };
  useDomEvent(document, 'visibilitychange', onVis, [pause, play]);

  useEffect(() => {
    if (inView && autoPlayFlagRef.current && !playingRef.current && url) {
      setUiState('playing');
      playingRef.current = true;
    }
  }, [inView, url]);

  useEffect(() => {
    if (!url) {
      if (progress >= 0 && progress < 100) {
        setUiState('loading');
        setLpct(progress);
        wasLoadingRef.current = true;
      } else if (wasLoadingRef.current) {
        wasLoadingRef.current = false;
        setLpct(0);
        setUiState('ready');
      }
      return;
    }
    if (wasLoadingRef.current) {
      wasLoadingRef.current = false;
      autoPlayFlagRef.current = true;
      setLoaded(true);
      if (inView) {
        setUiState('playing');
        playingRef.current = true;
      } else {
        setUiState('ready');
      }
    } else if (playingRef.current) {
      setUiState('playing');
    } else if (autoPlayFlagRef.current && inView) {
      setUiState('playing');
      playingRef.current = true;
    } else {
      setUiState('ready');
    }
  }, [url, progress, inView]);

  const onErr = () => {
    if (failedUrlRef.current === url) return;
    if (isStreamMediaUrl(url) && streamRetriedUrlRef.current !== url) {
      streamRetriedUrlRef.current = url;
      failedUrlRef.current = '';
      setLoaded(false);
      autoPlayFlagRef.current = false;
      playingRef.current = true;
      setUiState('playing');
      try { window.dispatchEvent(new CustomEvent('tg-media-stream-warm', { detail: { document: doc, messageId: m.id } })); } catch {}
      setPlayerNonce((n) => n + 1);
      return;
    }
    failedUrlRef.current = url;
    try { window.dispatchEvent(new CustomEvent('tg-media-stream-failed', { detail: { messageId: m.id, documentId: doc?.id } })); } catch {}
    setLoaded(false);
    setUiState('error');
    requestDocument(doc, m.id, 2, { tag: 'VideoMessage' });
  };
  const onReady = () => {
    setLoaded(true);
    if (playingRef.current) {
      if (rafRef.current) { cancelAnimationFrame(rafRef.current); rafRef.current = null; }
    } else {
      setUiState('ready');
    }
  };
  const onTime = () => { setCt(videoRef.current?.currentTime ?? 0); };
  const onMeta = () => {
    const v = videoRef.current;
    if (!v) return;
    if (Number.isFinite(v.duration) && v.duration > 0) setMediaDuration(v.duration);
    const pending = pendingSeekRef.current;
    if (pending != null) {
      pendingSeekRef.current = null;
      try { v.currentTime = clamp(pending, 0, Number.isFinite(v.duration) && v.duration > 0 ? v.duration : pending); } catch {}
    }
  };
  const onEnd = () => {
    setCt(0);
    autoPlayFlagRef.current = false;
  };
  const onPlayingChangeCb = (playing: boolean) => {
    if (playing) {
      playingRef.current = true;
      setUiState('playing');
      if (autoPlayFlagRef.current) autoPlayFlagRef.current = false;
    } else if (!playingRef.current && !rafRef.current) {
      setUiState((s) => (s === 'playing' ? 'ready' : s));
    }
  };

  useEffect(() => {
    const v = videoRef.current;
    if (!isRealVideo || !v) return;
    if (v.readyState >= 2) onReady();
  }, [isRealVideo]);

  const toggle = useCallback(() => {
    if (uiState === 'loading') return;
    if (uiState === 'error') {
      setUiState('loading'); setLpct(0);
      requestDocument(doc, m.id, 2, { tag: 'VideoMessage' });
      return;
    }
    if (uiState === 'playing') { pause(); return; }
    if (!url) {
      autoPlayFlagRef.current = true;
      requestDocument(doc, m.id, 1, { tag: 'VideoMessage' });
      return;
    }
    play();
  }, [uiState, url, doc, m.id, play, pause]);

  const frameClick = useCallback((e: any) => {
    if (e.target.closest('[data-action]') || e.target.closest('[data-role="seek-track"]') || e.target.closest('.dropdown-menu')) return;
    if (window.matchMedia('(hover: none)').matches) {
      frameRef.current?.classList.toggle('is-active');
    } else {
      toggle();
    }
  }, [toggle]);

  const containerStyle = fluid ? '' : (displayW && displayH ? `width:${displayW}px;height:${displayH}px` : displayW ? `width:${displayW}px` : '');
  const fluidFrameStyle = videoW && videoH ? `aspect-ratio:${videoW} / ${videoH}` : 'aspect-ratio:16/9';

  return (
    <Fragment>
      <div class="tgui-media-container" style={containerStyle}>
        <div
          ref={frameRef}
          class={'video-message__frame' + (isHover ? ' is-hover' : '')}
          style={fluid ? fluidFrameStyle : (displayW && displayH ? undefined : 'aspect-ratio:16/9')}
          data-state={uiState}
          data-duration={duration}
          data-start="0"
          data-muted={muted ? 'true' : 'false'}
          data-loaded={loaded ? 'true' : 'false'}
          onClick={frameClick}
          onMouseEnter={() => setIsHover(true)}
          onMouseLeave={() => setIsHover(false)}
        >
          {isRealVideo && url ? (
            <VideoPlayer key={'video-' + playerNonce} variant="chat"
              src={url}
              posterUrl={thumb?.url || undefined}
              paused={uiState !== 'playing'}
              muted={videoMuted}
              volume={volume}
              loop
              preload="metadata"
              showControls
              showVolume
              durationHint={duration}
              allowMutedFallback
              onMutedFallback={() => { setVideoMuted(true); setMuted(true); }}
              onTogglePlay={() => toggle()}
              onMutedChange={(m: boolean) => { setVideoMuted(m); setMuted(m); }}
              onVolumeChange={(v: number) => {
                prevVolumeRef.current = v;
                setVolume(v);
                if (v > 0) { setVideoMuted(false); setMuted(false); }
              }}
              onFullscreen={() => onOpenViewer?.({ kind: 'video', m, thumbUrl: thumb?.url || '' })}
              className="video-message__media"
              videoRef={videoRefCb}
              onReady={onReady}
              onPlaybackFailed={onErr}
              onEnded={onEnd}
              onTimeUpdate={onTime}
              onLoadedMetadata={onMeta}
              onPlayingChange={onPlayingChangeCb}
            />
          ) : (
            <VideoPreview
              posterUrl={thumb?.url || undefined}
              duration={dur}
              showPlay={uiState === 'ready'}
              showDuration={uiState !== 'error'}
              className="video-message__preview"
            />
          )}
          {!isRealVideo && uiState === 'loading' ? (
            <div class="VideoPlayer__loader" aria-hidden="true" onClick={(e: any) => e.stopPropagation()}><Spinner /></div>
          ) : null}
          {!isRealVideo && uiState === 'ready' ? (
            <button
              type="button"
              class="VideoPlayer__centerBtn video-message__centerBtn"
              style="opacity:1;pointer-events:auto;"
              data-action="center"
              aria-label="Play"
              onClick={(e: any) => { e.stopPropagation(); toggle(); }}
            />
          ) : null}
          {uiState === 'error' ? (
            <button
              type="button"
              class="VideoPlayer__centerBtn"
              style="opacity:1;pointer-events:auto;"
              data-action="retry"
              aria-label="Retry"
              onClick={(e: any) => { e.stopPropagation(); toggle(); }}
            >
              <IconRefresh />
            </button>
          ) : null}

          {}
          <div class="video-message__top">
            <div class="video-message__top-right">
              <MediaSourceBadge source={resolveMediaSource(url, cacheSource || UNKNOWN_SOURCE)} absolute={false} format={mediaFormat.format} formatDetail={mediaFormat.detail} loading={false} />
              <MediaDownloadButton url={url} document={doc} format={mediaFormat.format} fallbackName="video" className="video-message__action" />
            </div>
          </div>

          {}
          {!m.message ? <div class="video-message__meta-overlay">
            <MessageViews views={views} />
            <span>{timeStr}</span>
            {out ? <IconCheckDouble /> : null}
          </div> : null}

        </div>

      </div>
      <MediaCaption text={m.message} entities={m.entities} documentUrls={documentUrls} documentSources={documentSources ?? storeSources} timeStr={timeStr} out={out} status={status} views={views} />
    </Fragment>
  );
}

export function VideoMessage(props: VideoMessageProps) {
  const { m, out, sameSenderPrev, sameSenderNext, maxWidth = 480, fluid = false } = props;
  return (
    <MessageBubbleSurface
      out={out}
      sameSenderPrev={sameSenderPrev}
      sameSenderNext={sameSenderNext}
      bubble={{ base: 'MessageBubble MessageBubble_media', style: videoMessageBubbleStyle(m, maxWidth, fluid) }}
    >
      <VideoMessageBody {...props} />
    </MessageBubbleSurface>
  );
}
