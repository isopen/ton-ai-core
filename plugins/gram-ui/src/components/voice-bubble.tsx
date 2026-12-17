import { h, Fragment } from '@ton-ai/atom/jsx-runtime';
import { useEffect, useRef, useState } from '@ton-ai/atom/hooks';
import { t, S } from '@ton-ai/gram-lang';
import { MessageMeta, MessageBubbleSurface } from './message-shell.js';
import { Spinner } from '../primitives/spinner.js';
import { requestDocument } from './media-source.js';
import { buildWaveformBars } from './voice-format.js';
import type { LocalMediaItem } from '../types.js';

export interface VoiceBubbleProps {
  views?: number;
  m: any;
  timeStr: string;
  out: boolean;
  status?: 'pending' | 'sent' | 'delivered' | 'read';
  documentUrl?: string;
  documentProgress?: number;
  documentSource?: string;
  sameSenderPrev?: boolean;
  sameSenderNext?: boolean;
  localItem?: LocalMediaItem;
}

function formatVoiceTime(value: number): string {
  const s = Math.max(0, Math.floor(Number(value) || 0));
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}

function IconPlay() {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><polygon points="8,5 19,12 8,19" /></svg>;
}

function IconPause() {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1" /><rect x="14" y="5" width="4" height="14" rx="1" /></svg>;
}

export function VoiceBubbleBody(props: VoiceBubbleProps) {
  const { m, timeStr, out, status, documentUrl = '', localItem, views } = props;
  const local = !!localItem;
  const doc = localItem ? null : m?.media?.document;
  const attrs: any[] = Array.isArray(doc?.attributes) ? doc.attributes : [];
  const audioAttr = attrs.find((a: any) => a?._ === 'documentAttributeAudio') || {};
  const duration = Math.max(1, Number(localItem ? localItem.duration : audioAttr.duration) || 1);
  const url = localItem ? localItem.url : documentUrl;
  const bars = buildWaveformBars(duration, localItem ? `local-${m?.id ?? ''}-${localItem.id}` : String(m?.id ?? duration), localItem ? null : audioAttr.waveform);

  const [playing, setPlaying] = useState(false);
  const [current, setCurrent] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const wantPlayRef = useRef(false);
  const rafRef = useRef(0);

  const handlePlayFailure = (err: any) => {
    const name = String(err?.name || '');
    if (name === 'NotAllowedError') {
      setPlaying(false);
      return;
    }
    if (name === 'AbortError') {
      if (!audioRef.current || audioRef.current.paused) setPlaying(false);
      return;
    }
    setPlaying(false);
    setError(true);
  };

  const playAudio = (audio: HTMLAudioElement) => {
    try {
      const p = audio.play();
      if (p && typeof (p as any).catch === 'function') {
        (p as any).catch(handlePlayFailure);
      }
      setPlaying(true);
    } catch (err) {
      handlePlayFailure(err);
    }
  };

  useEffect(() => {
    setPlaying(false);
    setCurrent(0);
    setError(false);
    const el = audioRef.current;
    if (el) {
      try { el.pause(); } catch {}
      try { el.currentTime = 0; } catch {}
    }
    if (!url) return;
    setLoading(false);
    if (wantPlayRef.current) {
      wantPlayRef.current = false;
      const audio = audioRef.current;
      if (audio) playAudio(audio);
    }
  }, [url]);

  useEffect(() => {
    if (!playing) return;
    const step = () => {
      const el = audioRef.current;
      if (el) setCurrent(Number(el.currentTime) || 0);
      rafRef.current = requestAnimationFrame(step);
    };
    rafRef.current = requestAnimationFrame(step);
    return () => {
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = 0;
      }
    };
  }, [playing]);

  useEffect(() => () => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    const el = audioRef.current;
    if (el) {
      try { el.pause(); } catch {}
    }
  }, []);

  useEffect(() => {
    if (local) return;
    const onFailed = (e: Event) => {
      const detail = (e as CustomEvent).detail || {};
      if (String(detail.messageId) !== String(m?.id)) return;
      setLoading(false);
      setPlaying(false);
      setError(true);
    };
    window.addEventListener('tg-document-download-failed', onFailed);
    return () => window.removeEventListener('tg-document-download-failed', onFailed);
  }, [local, m?.id]);

  const startPlayback = () => {
    const audio = audioRef.current;
    if (!audio) return;
    try {
      if (audio.ended || (duration > 0 && audio.currentTime >= duration - 0.05)) {
        try { audio.currentTime = 0; } catch {}
        setCurrent(0);
      }
    } catch {}
    playAudio(audio);
  };

  const toggle = () => {
    if (loading) return;
    if (error) setError(false);
    if (!url) {
      wantPlayRef.current = true;
      setLoading(true);
      if (!requestDocument(doc, m?.id, 2, { tag: 'VoiceBubble' })) {
        wantPlayRef.current = false;
        setLoading(false);
        setError(true);
      }
      return;
    }
    if (playing) {
      const audio = audioRef.current;
      if (audio) {
        try { audio.pause(); } catch {}
      }
      setPlaying(false);
      return;
    }
    startPlayback();
  };

  const progress = localItem ? Math.max(0, Math.min(100, Math.round(localItem.progress || 0))) : 0;
  const failed = !!localItem?.failed;
  const localAction = localItem ? (
    <button
      type="button"
      class={'VoiceBubble__localAction' + (failed ? ' is-failed' : '')}
      aria-label={t(failed ? S.ATTACH_RETRY : S.ATTACH_CANCEL)}
      onClick={(e: MouseEvent) => {
        e.stopPropagation();
        window.dispatchEvent(new CustomEvent(failed ? 'tg-retry-media' : 'tg-cancel-media', { detail: { id: m?.id, itemId: localItem.id } }));
      }}
    >
      {failed ? '!' : `${progress}%`}
    </button>
  ) : null;

  const played = duration > 0 ? Math.max(0, Math.min(1, current / duration)) : 0;
  const playedCount = Math.round(bars.length * played);
  const timeLabel = formatVoiceTime(playing || current > 0 ? Math.max(0, duration - current) : duration);
  const stateName = loading ? 'loading' : error ? 'error' : playing ? 'playing' : 'idle';
  const label = loading ? t(S.VOICE_LOADING) : error ? t(S.VOICE_RETRY) : playing ? t(S.VOICE_PAUSE) : t(S.VOICE_PLAY);

  return (
    <Fragment>
      <div class="VoiceBubble">
        <button type="button" class="VoiceBubble__player" data-state={stateName} aria-label={label} onClick={toggle}>
          <span class="VoiceBubble__play" aria-hidden="true">
            {loading ? <Spinner size="small" /> : error ? <span class="VoiceBubble__error">!</span> : playing ? <IconPause /> : <IconPlay />}
          </span>
          <span class="VoiceBubble__wave" aria-hidden="true">
            {bars.map((height, index) => (
              <span class={'VoiceBubble__bar' + (index < playedCount ? ' is-played' : '')} style={`height:${height}%`} />
            ))}
          </span>
          <span class="VoiceBubble__duration">{timeLabel}</span>
        </button>
        {localAction}
      </div>
      <MessageMeta time={timeStr} out={out && !!status} status={status || 'sent'} views={views} />
      <audio
        ref={(el: HTMLAudioElement | null) => { audioRef.current = el; }}
        class="VoiceBubble__audio"
        src={url || undefined}
        preload="metadata"
        onTimeUpdate={(e: any) => setCurrent(Number(e?.currentTarget?.currentTime) || 0)}
        onEnded={() => {
          setPlaying(false);
          setCurrent(0);
          const audio = audioRef.current;
          if (audio) {
            try { audio.currentTime = 0; } catch {}
          }
        }}
        onError={() => {
          setPlaying(false);
          setLoading(false);
          setError(true);
        }}
      />
    </Fragment>
  );
}

export function VoiceBubble(props: VoiceBubbleProps) {
  const { m, localItem, out, sameSenderPrev, sameSenderNext } = props;
  const id = localItem ? localItem.id : m?.id;
  return (
    <MessageBubbleSurface
      out={out}
      sameSenderPrev={sameSenderPrev}
      sameSenderNext={sameSenderNext}
      bubble={{ base: 'MessageBubble MessageBubble_voice', attrs: { 'data-message-id': id } }}
    >
      <VoiceBubbleBody {...props} />
    </MessageBubbleSurface>
  );
}
