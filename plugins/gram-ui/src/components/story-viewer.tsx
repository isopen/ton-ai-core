import { h, Fragment } from '@ton-ai/atom/jsx-runtime';
import { useState, useEffect, useRef, useDomEvent } from '@ton-ai/atom/hooks';
import { t, S } from '@ton-ai/gram-lang';
import { getLogger } from '@ton-ai/gram-debug';
import { Avatar } from '../primitives/avatar.js';
import { MediaSourceBadge } from './media-source-badge.js';
import { MediaDownloadButton } from './media-download-button.js';
import { UNKNOWN_SOURCE, mediaFormatFromDocument, mediaFormatFromPhoto, resolveMediaSource } from './emoji-source.js';
import { Spinner } from '../primitives/spinner.js';
import type { AppState, StoryViewerState } from '../types.js';
import type { Dispatch } from '../state.js';
import type { TelegramUICallbacks } from '../telegram-ui.js';
import { buildDocumentThumb, buildPeerBlurThumb, formatDialogDate, getInitials, getPeerName, peerKeyOf } from '../utils.js';
import { EmojiText } from './emoji-text.js';
import { requestDocument, requestDocumentThumb, requestPhoto, warmStoryStreamUrl } from './media-source.js';
import { VideoPlayer } from './video-player.js';
import { HevcStoryMedia } from './hevc-story-media.js';
import { isHevcWasmActive } from '@ton-ai/hevc';
import {
  clampStoryViewer,
  entryByKey,
  resolveNext,
  resolvePrev,
  storyKey,
  storyMediaKind,
  storyLargePhotoUrl,
  storyThumbPhotoUrl,
  storyThumbSizeType,
  storyVideoDuration,
  storyVideoDocuments,
  orderStoryVideoDocuments,
  guessVideoCodec,
} from './stories-utils.js';

const PHOTO_SLIDE_MS = 5000;
const VIDEO_FALLBACK_MS = 10000;
const HOLD_DELAY_MS = 180;
const SWIPE_X_PX = 60;
const SWIPE_Y_PX = 90;
const DRAG_SLOP_PX = 12;
const STORY_MEDIA_PRIORITY = 32;
const STORY_PREFETCH_PRIORITIES = [12, 10, 8];
const HEART_EMOJI = '❤️';
const QUICK_REACTIONS = ['❤️', '👍', '🔥', '😂'];
let storyMutedPreference = false;
const prefetchedStreams = new Set<string>();

const storyLog = getLogger('gram-ui:stories');

function storyVideoCandidateDocs(media: any): any[] {
  const probe = document.createElement('video');
  const canPlay = (codec: string) => probe.canPlayType(`video/mp4; codecs="${codec}"`) !== '';
  return orderStoryVideoDocuments(media, canPlay);
}

function hevcOnlyUnplayable(media: any): boolean {
  const docs = storyVideoCandidateDocs(media);
  if (!docs.length) return false;
  const probe = document.createElement('video');
  const canPlay = (codec: string) => probe.canPlayType(`video/mp4; codecs="${codec}"`) !== '';
  const codecs = docs.map((d: any) => guessVideoCodec(d));
  return codecs.every((c: string) => c === 'hvc1' || c === 'hev1') && !codecs.some((c: string) => !!c && canPlay(c));
}

function pickStoryVideoDocument(media: any): any {
  return storyVideoCandidateDocs(media)[0] || media?.document;
}

function IconClose() {
  return (
    <svg class="icon" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
  );
}

function IconHeart({ filled, size }: { filled: boolean; size?: number }) {
  return (
    <svg
      class="icon"
      aria-hidden="true"
      width={size}
      height={size}
      fill={filled ? 'currentColor' : 'none'
      }
    >
      <path d="M12 20.5s-7.5-4.6-9.3-9.1C1.5 8.3 3.4 5 6.8 5c2 0 3.6 1.1 4.2 2.6C11.6 6.1 13.2 5 15.2 5c3.4 0 5.3 3.3 4.1 6.4C18.5 15.9 12 20.5 12 20.5z" />
    </svg>
  );
}

function IconSend() {
  return (
    <svg class="icon" aria-hidden="true"><path d="M22 2L11 13" /><path d="M22 2l-7 20-4-9-9-4z" /></svg>
  );
}

function IconEye() {
  return (
    <svg class="icon" aria-hidden="true"><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" /><circle cx="12" cy="12" r="3" fill="currentColor" stroke="none" /></svg>
  );
}

function IconPause() {
  return (
    <svg class="icon" aria-hidden="true"><path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" fill="currentColor" stroke="none" /></svg>
  );
}

function IconPlay() {
  return (
    <svg class="icon" aria-hidden="true"><path d="M8 5.5v13a1 1 0 0 0 1.53.85l10.2-6.5a1 1 0 0 0 0-1.7L9.53 4.65A1 1 0 0 0 8 5.5z" fill="currentColor" stroke="none" /></svg>
  );
}

function IconVolume() {
  return (
    <svg class="icon" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9H4z" fill="currentColor" stroke="none" /><path d="M16.2 8.6c1.4.9 2.3 2.5 2.3 4.2s-.9 3.3-2.3 4.2" /><path d="M18.6 6.3c2.2 1.4 3.6 3.9 3.6 6.6s-1.4 5.2-3.6 6.6" /></svg>
  );
}

function IconMute() {
  return (
    <svg class="icon" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9H4z" fill="currentColor" stroke="none" /><path d="M15.2 9.2l6 6M21.2 9.2l-6 6" /></svg>
  );
}

function IconRefresh() {
  return (
    <svg class="icon" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.34-5.66" /><path d="M20 4v5h-5" /></svg>
  );
}

function IconImage() {
  return (
    <svg class="icon" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="9" cy="10" r="2" /><path d="M21 16l-5-5L5 21" /></svg>
  );
}

interface BurstHeart {
  id: number;
  left: number;
  delay: number;
  size: number;
}

export function StoryViewer({ state, dispatch, callbacks }: { state: AppState; dispatch: Dispatch; callbacks: TelegramUICallbacks }) {
  const viewer = state.storyViewer;
  const entry = viewer ? entryByKey(state.stories, viewer.peerKey) : null;
  const item = entry && viewer ? entry.stories[viewer.index] || null : null;
  const peerKey = viewer?.peerKey || '';
  const index = viewer?.index || 0;
  const kind = item ? storyMediaKind(item) : 'unsupported';
  const skey = item ? storyKey(peerKey, item.id) : '';
  const photoUrl = item?.media?.photo ? storyLargePhotoUrl(item.media.photo) : '';
  const photoPreviewUrl = !photoUrl && item?.media?.photo
    ? (storyThumbPhotoUrl(item.media.photo) || buildPeerBlurThumb(item.media.photo) || '')
    : '';
  const videoUrl = skey ? state.documentUrls[skey] || '' : '';
  const posterUrl = kind === 'video' && item?.media?.document ? (buildDocumentThumb(item.media.document)?.url || '') : '';

  const [slideDuration, setSlideDuration] = useState(PHOTO_SLIDE_MS);
  const [holdPaused, setHoldPaused] = useState(false);
  const [manualPaused, setManualPaused] = useState(false);
  const [spacePaused, setSpacePaused] = useState(false);
  const [inputPaused, setInputPaused] = useState(false);
  const [docPaused, setDocPaused] = useState(false);
  const [replyText, setReplyText] = useState('');
  const [replyStatus, setReplyStatus] = useState('');
  const [bursts, setBursts] = useState<BurstHeart[]>([]);
  const [videoBroken, setVideoBroken] = useState(false);
  const [videoReady, setVideoReady] = useState(false);
  const [videoWaiting, setVideoWaiting] = useState(false);
  const [videoPlaying, setVideoPlaying] = useState(false);
  const [hevcMode, setHevcMode] = useState(false);
  const [hevcReady, setHevcReady] = useState(false);
  const [mediaRetry, setMediaRetry] = useState(0);
  const [replyFocusRequest, setReplyFocusRequest] = useState(0);
  const [muted, setMutedState] = useState(storyMutedPreference);
  const setMuted = (value: boolean) => {
    storyMutedPreference = value;
    setMutedState(value);
  };

  const elapsedRef = useRef(0);
  const fillRef = useRef<HTMLSpanElement | null>(null);
  const storiesRef = useRef(state.stories);
  storiesRef.current = state.stories;
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const suppressClickRef = useRef(false);
  const markedRef = useRef<Set<string>>(new Set());
  const streamFallbackRef = useRef<Set<string>>(new Set());
  const streamRetryRef = useRef<Set<string>>(new Set());
  const streamCandidateRef = useRef(0);
  const lastStreamRef = useRef<{ key: string; doc: any } | null>(null);

  useEffect(() => () => {
    const last = lastStreamRef.current;
    if (last?.doc?.id != null) {
      try { window.dispatchEvent(new CustomEvent('tg-media-stream-close', { detail: { messageId: last.key, documentId: last.doc.id } })); } catch {}
    }
  }, []);
  const openerRef = useRef<Element | null>(null);
  const wasOpenRef = useRef(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const frameRef = useRef<HTMLDivElement | null>(null);
  const replyInputRef = useRef<HTMLInputElement | null>(null);
  const swipeRef = useRef<{ pointerId: number | undefined; x: number; y: number; tapZone: 'prev' | 'next' | null; scrubbing: boolean; lastSeekAt: number; pendingSeekMs: number; wasPaused: boolean } | null>(null);
  const holdActiveRef = useRef(false);
  const autoAdvancedRef = useRef('');
  const slideResetRef = useRef('');
  const slideSeqRef = useRef(0);
  const lastVideoTimeRef = useRef(0);
  const burstTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clocklessRef = useRef(false);
  const slideSeq = slideSeqRef.current;

  const hevcPlayableViaWasm = kind === 'video' && hevcOnlyUnplayable(item?.media) && isHevcWasmActive() && !!callbacks.ensureHevcDecoder;
  const effectiveHevc = hevcMode || (hevcPlayableViaWasm && !!videoUrl);
  const photoFailed = kind === 'photo' && item?.media?.photo?.failed === true;
  const contentReady = !item ? false : kind === 'photo' ? (!!photoUrl || photoFailed) : kind === 'video' ? (effectiveHevc ? hevcReady : (videoBroken || videoReady)) : true;
  const userPaused = holdPaused || spacePaused || inputPaused || docPaused || manualPaused;
  const paused = userPaused || !contentReady;
  const slidePaused = paused || videoWaiting;

  const resetFillDom = () => {
    const fill = fillRef.current;
    if (fill) fill.style.transform = 'scaleX(0)';
  };

  const close = () => dispatch({ type: 'SET_STORY_VIEWER', viewer: null });

  const goNext = () => {
    if (!viewer) return;
    dispatch({ type: 'SET_STORY_VIEWER', viewer: resolveNext(state.stories, viewer.peerKey, viewer.index) });
  };

  const goPrev = () => {
    if (!viewer) return;
    const prev = resolvePrev(state.stories, viewer.peerKey, viewer.index);
    if (prev.peerKey === viewer.peerKey && prev.index === viewer.index) {
      elapsedRef.current = 0;
      resetFillDom();
      const video = videoRef.current;
      if (video) video.currentTime = 0;
      return;
    }
    dispatch({ type: 'SET_STORY_VIEWER', viewer: prev });
  };

  useEffect(() => {
    const opened = !!viewer;
    if (opened && !wasOpenRef.current) {
      openerRef.current = document.activeElement;
      frameRef.current?.focus({ preventScroll: true });
    }
    if (!opened && wasOpenRef.current) {
      const el = openerRef.current;
      if (el instanceof HTMLElement && document.contains(el)) el.focus({ preventScroll: true });
    }
    wasOpenRef.current = opened;
  }, [viewer]);

  useEffect(() => {
    if (!viewer) return;
    const next = clampStoryViewer(state.stories, viewer);
    if (next === viewer) return;
    dispatch({ type: 'SET_STORY_VIEWER', viewer: next });
  }, [state.stories, viewer]);

  useEffect(() => {
    if (!replyFocusRequest) return;
    replyInputRef.current?.focus();
  }, [replyFocusRequest]);

  useEffect(() => {
    if (!replyStatus) return;
    const timer = setTimeout(() => setReplyStatus(''), 2500);
    return () => clearTimeout(timer);
  }, [replyStatus]);

  useEffect(() => {
    if (!videoUrl) return;
    setVideoBroken(false);
    setVideoWaiting(false);
    setVideoPlaying(false);
    if (skey) dispatch({ type: 'SET_STORY_MEDIA_PENDING', key: skey, pending: false });
  }, [skey, videoUrl]);

  useEffect(() => {
    if (!skey || !videoReady) return;
    dispatch({ type: 'SET_STORY_MEDIA_PENDING', key: skey, pending: false });
  }, [skey, videoReady]);

  useEffect(() => {
    return () => {
      if (holdTimerRef.current) clearTimeout(holdTimerRef.current);
      if (burstTimerRef.current) clearTimeout(burstTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!viewer || !entry || !callbacks.refreshPeerStories) return;
    if (!entry.stories.some((story) => story.min)) return;
    const key = 'peer:' + peerKey;
    if (markedRef.current.has(key)) return;
    markedRef.current.add(key);
    callbacks.refreshPeerStories(entry.peer).catch(() => {
      markedRef.current.delete(key);
    });
  }, [peerKey, entry?.stories]);

  useEffect(() => {
    const resetKey = peerKey + ':' + index + ':' + (item?.id ?? '');
    if (slideResetRef.current !== resetKey) {
      slideResetRef.current = resetKey;
      slideSeqRef.current += 1;
      elapsedRef.current = 0;
      resetFillDom();
      setVideoBroken(false);
      setVideoReady(false);
      setVideoWaiting(false);
      setVideoPlaying(false);
      setHevcMode(false);
      setHevcReady(false);
      lastVideoTimeRef.current = 0;
      clocklessRef.current = false;
      autoAdvancedRef.current = '';
      streamCandidateRef.current = 0;
      const prevStream = lastStreamRef.current;
      if (prevStream && prevStream.key !== skey && prevStream.doc?.id != null) {
        try { window.dispatchEvent(new CustomEvent('tg-media-stream-close', { detail: { messageId: prevStream.key, documentId: prevStream.doc.id } })); } catch {}
        lastStreamRef.current = null;
      }
      streamRetryRef.current.delete(skey);
      streamFallbackRef.current.delete(skey);
      setSpacePaused(false);
      setManualPaused(false);
      setHoldPaused(false);
      setReplyText('');
      setReplyStatus('');
    }
    if (!viewer || !entry || !item) return;
    const ensureStoryThumb = (doc: any, key: string) => {
      if (!doc || buildDocumentThumb(doc)?.url) return;
      const vt = (doc.video_thumbs || []).find((v: any) => v.type !== 'f');
      const pt = (doc.thumbs || []).find((s: any) => s.type === 'w') || (doc.thumbs || []).find((s: any) => s.type === 'm') || (doc.thumbs || [])[0];
      const candidate = vt || pt;
      const thumbKey = 'thumb:' + key;
      if (!candidate || candidate.url || markedRef.current.has(thumbKey)) return;
      markedRef.current.add(thumbKey);
      requestDocumentThumb(doc, key, candidate.type, { tag: 'Story' });
    };
    const prefetchStory = (next: StoryViewerState | null, priority: number, warmStream: boolean) => {
      if (!next) return;
      const nextEntry = entryByKey(state.stories, next.peerKey);
      const nextItem = nextEntry?.stories[next.index];
      if (!nextItem) return;
      const nextKey = storyKey(next.peerKey, nextItem.id);
      const nextKind = storyMediaKind(nextItem);
      if (nextKind === 'photo') {
        const photo = nextItem.media?.photo;
        if (!photo || photo.failed === true || storyLargePhotoUrl(photo)) return;
        const preKey = 'pre:' + nextKey;
        if (markedRef.current.has(preKey)) return;
        markedRef.current.add(preKey);
        requestPhoto(photo, nextKey, { largest: true, ctx: 'story', tag: 'Story', priority });
      } else if (nextKind === 'video') {
        ensureStoryThumb(nextItem.media?.document, nextKey);
        if (warmStream) {
          const stream = callbacks.storyVideoStreamUrl?.(nextItem.media, nextKey) || '';
          if (stream) warmStoryStreamUrl(stream, prefetchedStreams);
        }
      }
    };
    const mediaKind = storyMediaKind(item);
    if (mediaKind === 'video') {
      const seconds = storyVideoDuration(item.media?.document);
      storyLog.info('[stories] slide duration doc=' + seconds + 's');
      setSlideDuration(seconds ? Math.min(60000, Math.max(3000, seconds * 1000)) : VIDEO_FALLBACK_MS);
      const doc = item.media.document;
      ensureStoryThumb(doc, storyKey(peerKey, item.id));
      const dlKey = 'dl:' + storyKey(peerKey, item.id);
      const slideKey = storyKey(peerKey, item.id);
      const candidateDocs = storyVideoCandidateDocs(item.media);
      const currentDoc = candidateDocs[streamCandidateRef.current] || candidateDocs[0] || doc;
      const probe = document.createElement('video');
      const canPlay = (codec: string) => probe.canPlayType(`video/mp4; codecs="${codec}"`) !== '';
      const codecs = candidateDocs.map((d: any) => guessVideoCodec(d));
      const hevcOnly = codecs.length > 0 && codecs.every((c: string) => c === 'hvc1' || c === 'hev1');
      const anyPlayable = codecs.some((c: string) => !!c && canPlay(c));
      const hevcDirect = hevcOnly && !anyPlayable && !!callbacks.ensureHevcDecoder;
      const directHevc = hevcDirect && !!callbacks.downloadStoryMedia;
      storyLog.info('[stories] video path ' + slideKey + ' hevcOnly=' + hevcOnly + ' anyPlayable=' + anyPlayable + ' direct=' + hevcDirect);
      const recoverStream = async (seq: number): Promise<string> => {
        let stream = callbacks.storyVideoStreamUrl?.(item.media, slideKey, streamCandidateRef.current) || '';
        if (stream) return stream;
        if (!callbacks.ensureStoryStream) return '';
        try { await callbacks.ensureStoryStream(); } catch {}
        if (slideSeqRef.current !== seq) return '';
        stream = callbacks.storyVideoStreamUrl?.(item.media, slideKey, streamCandidateRef.current) || '';
        return stream;
      };
      let initialStream = '';
      if (!hevcDirect) {
        lastStreamRef.current = { key: slideKey, doc: currentDoc };
        initialStream = callbacks.storyVideoStreamUrl?.(item.media, slideKey, streamCandidateRef.current) || '';
        if (initialStream) warmStoryStreamUrl(initialStream, prefetchedStreams);
      }
      if (!markedRef.current.has(dlKey)) {
        markedRef.current.add(dlKey);
        dispatch({ type: 'SET_STORY_MEDIA_PENDING', key: slideKey, pending: true });
        if (hevcDirect) {
          const seq = slideSeqRef.current;
          callbacks.ensureHevcDecoder!().then(async (ok) => {
            if (slideSeqRef.current !== seq) return;
            storyLog.info('[stories] hevc decoder ok=' + ok);
            const stream = ok ? await recoverStream(seq) : '';
            if (slideSeqRef.current !== seq) return;
            if (stream) {
              warmStoryStreamUrl(stream, prefetchedStreams);
              dispatch({ type: 'UPDATE_MESSAGE_DOCUMENT', messageId: slideKey, url: stream });
              setHevcMode(true);
            } else if (ok && directHevc) {
              fallbackStreamToDownload();
            } else {
              requestDocument(currentDoc, slideKey, STORY_MEDIA_PRIORITY, { ctx: 'story', tag: 'Story' });
            }
          });
        } else if (initialStream || !callbacks.ensureStoryStream) {
          requestDocument(currentDoc, slideKey, STORY_MEDIA_PRIORITY, { ctx: 'story', tag: 'Story' });
        } else {
          const seq = slideSeqRef.current;
          callbacks.ensureStoryStream().catch(() => {}).then(() => {
            if (slideSeqRef.current !== seq) {
              markedRef.current.delete(dlKey);
              dispatch({ type: 'SET_STORY_MEDIA_PENDING', key: slideKey, pending: false });
              return;
            }
            const stream = callbacks.storyVideoStreamUrl?.(item.media, slideKey, streamCandidateRef.current) || '';
            if (stream) warmStoryStreamUrl(stream, prefetchedStreams);
            requestDocument(currentDoc, slideKey, STORY_MEDIA_PRIORITY, { ctx: 'story', tag: 'Story' });
          });
        }
      } else {
        if (videoUrl && videoUrl.startsWith('/media/stream/')) {
          const stream = callbacks.storyVideoStreamUrl?.(item.media, slideKey, streamCandidateRef.current) || '';
          if (stream) {
            prefetchedStreams.delete(stream);
            warmStoryStreamUrl(stream, prefetchedStreams);
          }
          storyLog.info('[stories] revisit rewarm ' + slideKey + ' stream=' + (stream ? '1' : '0'));
        }
        if (hevcDirect && videoUrl && !hevcMode && isHevcWasmActive()) {
          storyLog.info('[stories] hevc revisit ' + slideKey);
          setHevcMode(true);
        }
      }
    } else {
      setSlideDuration(PHOTO_SLIDE_MS);
      if (mediaKind === 'photo') {
        if (item.media.photo?.failed) {
          const refreshKey = 'refresh:' + storyKey(peerKey, item.id);
          if (callbacks.refreshStoryMedia && !markedRef.current.has(refreshKey)) {
            markedRef.current.add(refreshKey);
            callbacks.refreshStoryMedia(entry.peer, item.id).catch(() => {});
          }
        } else if (!storyLargePhotoUrl(item.media.photo)) {
          requestPhoto(item.media.photo, storyKey(peerKey, item.id), { largest: true, ctx: 'story', tag: 'Story', priority: STORY_MEDIA_PRIORITY });
          const thumbType = storyThumbSizeType(item.media.photo);
          const thumbKey = 'pthumb:' + storyKey(peerKey, item.id);
          if (thumbType && !markedRef.current.has(thumbKey)) {
            markedRef.current.add(thumbKey);
            requestPhoto(item.media.photo, storyKey(peerKey, item.id), { sizeType: thumbType, ctx: 'story', tag: 'Story', priority: STORY_MEDIA_PRIORITY });
          }
        }
      }
    }
    let prefetchCursor = resolveNext(state.stories, peerKey, index);
    for (let prefetchIndex = 0; prefetchIndex < STORY_PREFETCH_PRIORITIES.length && prefetchCursor; prefetchIndex += 1) {
      prefetchStory(prefetchCursor, STORY_PREFETCH_PRIORITIES[prefetchIndex], prefetchIndex === 0);
      prefetchCursor = resolveNext(state.stories, prefetchCursor.peerKey, prefetchCursor.index);
    }
    const markKey = `${entry.mine ? 'v' : 'r'}:${peerKey}:${item.id}`;
    if (!markedRef.current.has(markKey)) {
      markedRef.current.add(markKey);
      if (entry.mine) {
        callbacks.incrementStoryViews?.(entry.peer, [item.id]);
      } else if (item.id > entry.maxReadId) {
        callbacks.markStoriesRead?.(entry.peer, item.id);
        dispatch({ type: 'MARK_STORIES_READ', peerKey, maxId: item.id });
      }
    }
  }, [peerKey, index, item?.id, item?.media, item?.media?.photo?.failed === true, mediaRetry]);

  useEffect(() => {
    if (!slidePaused) return;
    const timer = setTimeout(() => {
      storyLog.warn('[stories] progress paused >1.5s elapsed=' + Math.round(elapsedRef.current) + ' slide=' + Math.round(slideDuration) + ' ready=' + contentReady + ' hevc=' + effectiveHevc + '/' + hevcReady + ' user=' + userPaused + ' waiting=' + videoWaiting);
    }, 1500);
    return () => clearTimeout(timer);
  }, [slidePaused, contentReady, hevcMode, hevcReady, userPaused, videoWaiting, slideDuration]);

  useEffect(() => {
    if (!viewer || !item || slidePaused) return;
    let raf = 0;
    let last = performance.now();
    const step = (now: number) => {
      const dt = Math.max(0, now - last);
      last = now;
      const video = videoRef.current;
      const videoPlaying = !!video && !video.paused && video.readyState >= 2 && Number.isFinite(video.currentTime) && video.currentTime > 0;
      if (videoPlaying && video) {
        const next = Math.max(elapsedRef.current, video.currentTime * 1000);
        const jump = next - elapsedRef.current;
        if (jump > 2000) storyLog.warn('[stories] progress jump ct=' + Math.round(video.currentTime * 1000) + ' prev=' + Math.round(elapsedRef.current) + ' slide=' + Math.round(slideDuration));
        elapsedRef.current = next;
      } else if (!video || clocklessRef.current) {
        elapsedRef.current += dt;
      }
      const ratio = slideDuration > 0 ? Math.min(1, elapsedRef.current / slideDuration) : 0;
      const fill = fillRef.current;
      if (fill) fill.style.transform = `scaleX(${ratio})`;
      if (elapsedRef.current >= slideDuration) {
        const advanceKey = peerKey + ':' + index + ':' + item.id;
        if (autoAdvancedRef.current !== advanceKey) {
          autoAdvancedRef.current = advanceKey;
          elapsedRef.current = 0;
          dispatch({ type: 'SET_STORY_VIEWER', viewer: resolveNext(storiesRef.current, peerKey, index) });
        }
        return;
      }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [slidePaused, peerKey, index, !!item, item?.id, slideDuration, videoBroken]);

  useEffect(() => {
    if (kind !== 'video' || !videoUrl || effectiveHevc) return;
    const v = videoRef.current;
    if (!v) return;
    if (v.readyState >= 3) {
      setVideoReady(true);
      return;
    }
    const onReady = () => setVideoReady(true);
    v.addEventListener('canplay', onReady);
    v.addEventListener('loadeddata', onReady);
    v.addEventListener('playing', onReady);
    return () => {
      v.removeEventListener('canplay', onReady);
      v.removeEventListener('loadeddata', onReady);
      v.removeEventListener('playing', onReady);
    };
  }, [kind, videoUrl, skey, effectiveHevc]);

  useEffect(() => {
    if (kind !== 'video' || !videoUrl || videoReady || videoBroken || effectiveHevc) return;
    const timer = setTimeout(() => {
      storyLog.warn('[stories] video reveal timeout ' + skey);
      dispatch({ type: 'SET_STORY_MEDIA_PENDING', key: skey, pending: false });
      setVideoReady(true);
    }, 4000);
    return () => clearTimeout(timer);
  }, [kind, videoUrl, videoReady, videoBroken, skey, effectiveHevc]);

  useEffect(() => {
    if (kind !== 'video' || !videoUrl || videoReady || videoBroken || effectiveHevc) return;
    let id: ReturnType<typeof setTimeout> | null = setTimeout(function check() {
      const v = videoRef.current;
      if (!v) {
        id = setTimeout(check, 250);
        return;
      }
      if (v.error) {
        storyLog.warn('[stories] video element error ' + skey + ' code=' + v.error.code);
        setVideoBroken(true);
        return;
      }
      if (v.readyState >= 2) {
        storyLog.info('[stories] video ready by poll ' + skey + ' rs=' + v.readyState);
        setVideoReady(true);
        return;
      }
      id = setTimeout(check, 250);
    }, 250);
    return () => {
      if (id) clearTimeout(id);
    };
  }, [kind, videoUrl, videoReady, videoBroken, skey]);

  const fallbackStreamToDownload = (): boolean => {
    if (!item || streamFallbackRef.current.has(skey) || !callbacks.downloadStoryMedia) return false;
    streamFallbackRef.current.add(skey);
    const requestSeq = slideSeqRef.current;
    const docs = storyVideoCandidateDocs(item.media);
    const currentDoc = docs[streamCandidateRef.current] || docs[0];
    if (currentDoc?.id != null) {
      try { window.dispatchEvent(new CustomEvent('tg-media-stream-failed', { detail: { messageId: skey, documentId: currentDoc.id } })); } catch {}
    }
    callbacks.downloadStoryMedia(item.media, skey).then((res) => {
      dispatch({ type: 'SET_STORY_MEDIA_PENDING', key: skey, pending: false });
      if (res?.unsupported && slideSeqRef.current === requestSeq) {
        storyLog.warn('[stories] media unsupported key=' + skey + ' codec=' + String(res.codec || '?'));
        if (res.hevc && isHevcWasmActive()) setHevcMode(true);
        else setVideoBroken(true);
      }
    }).catch(() => {
      dispatch({ type: 'SET_STORY_MEDIA_PENDING', key: skey, pending: false });
      if (slideSeqRef.current === requestSeq) setVideoBroken(true);
    });
    return true;
  };

  const tryNextStreamCandidate = (): boolean => {
    if (!item) return false;
    const docs = storyVideoCandidateDocs(item.media);
    const prevDoc = docs[streamCandidateRef.current];
    const nextIndex = streamCandidateRef.current + 1;
    const nextDoc = docs[nextIndex];
    if (!nextDoc) return false;
    storyLog.warn('[stories] video stream candidate switch ' + skey + ' index=' + nextIndex);
    streamCandidateRef.current = nextIndex;
    if (prevDoc?.id != null && prevDoc.id !== nextDoc.id) {
      try { window.dispatchEvent(new CustomEvent('tg-media-stream-close', { detail: { messageId: skey, documentId: prevDoc.id } })); } catch {}
    }
    lastStreamRef.current = { key: skey, doc: nextDoc };
    setVideoReady(false);
    setVideoWaiting(false);
    setVideoPlaying(false);
    lastVideoTimeRef.current = 0;
    requestDocument(nextDoc, skey, STORY_MEDIA_PRIORITY, { ctx: 'story', tag: 'Story' });
    return true;
  };

  const onVideoPlaybackFailed = (reason: 'error' | 'no-frame' | 'stall') => {
    if (slideSeq !== slideSeqRef.current) {
      storyLog.info('[stories] stale playback failure ignored ' + skey + ' reason=' + reason);
      return;
    }
    storyLog.warn('[stories] video playback failed ' + skey + ' reason=' + reason);
    if (!hevcMode && isHevcWasmActive() && hevcOnlyUnplayable(item?.media)) {
      storyLog.info('[stories] switching to hevc player after failure ' + skey);
      setHevcMode(true);
      return;
    }
    if (!item) {
      setVideoBroken(true);
      return;
    }
    if (reason === 'error' && !streamRetryRef.current.has(skey)) {
      streamRetryRef.current.add(skey);
      const docs = storyVideoCandidateDocs(item.media);
      const currentDoc = docs[streamCandidateRef.current] || docs[0];
      if (currentDoc) {
        try { window.dispatchEvent(new CustomEvent('tg-media-stream-failed', { detail: { messageId: skey, documentId: currentDoc.id } })); } catch {}
        requestDocument(currentDoc, skey, 2, { ctx: 'story', tag: 'Story' });
        return;
      }
    }
    if (tryNextStreamCandidate()) return;
    if (fallbackStreamToDownload()) return;
    setVideoBroken(true);
  };

  const onVideoProgress = () => {
    const v = videoRef.current;
    if (!v || !Number.isFinite(v.currentTime)) return;
    if (v.currentTime <= lastVideoTimeRef.current + 0.05) return;
    lastVideoTimeRef.current = v.currentTime;
    if (videoWaiting) setVideoWaiting(false);
  };

  useDomEvent(document, 'visibilitychange', () => {
    setDocPaused(document.hidden);
    if (document.hidden) setVideoPlaying(false);
  }, []);

  useDomEvent(window, 'keydown', (e: KeyboardEvent) => {
    if (!viewer) return;
    if (e.key === 'Escape') {
      close();
      return;
    }
    if (e.key === 'Tab') {
      const root = frameRef.current;
      if (!root) return;
      const nodes = Array.from(root.querySelectorAll<HTMLElement>('button, input, [href], [tabindex]'))
        .filter((el) => el.getAttribute('tabindex') !== '-1' && !(el as HTMLButtonElement).disabled);
      if (nodes.length === 0) return;
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      const active = document.activeElement as HTMLElement | null;
      if (!active || !root.contains(active) || active === root) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      } else if (e.shiftKey && active === first) {
        e.preventDefault();
        last.focus();
      }
      return;
    }
    const target = e.target as HTMLElement | null;
    if (target && target.tagName === 'INPUT') return;
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      goNext();
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      goPrev();
    } else if (e.key === ' ') {
      e.preventDefault();
      if (spacePaused) {
        setSpacePaused(false);
      } else {
        setSpacePaused(true);
        setVideoPlaying(false);
      }
    }
  }, [viewer, entry, index, spacePaused]);

  const startHold = () => {
    if (holdTimerRef.current) clearTimeout(holdTimerRef.current);
    holdActiveRef.current = false;
    holdTimerRef.current = setTimeout(() => {
      holdActiveRef.current = true;
      setHoldPaused(true);
      setVideoPlaying(false);
      suppressClickRef.current = true;
    }, HOLD_DELAY_MS);
  };

  const endHold = () => {
    if (holdTimerRef.current) clearTimeout(holdTimerRef.current);
    holdTimerRef.current = null;
    holdActiveRef.current = false;
    setHoldPaused((value) => (value ? false : value));
  };

  const swipeStart = (e: any) => {
    if (e.button != null && e.button !== 0) return;
    suppressClickRef.current = false;
    let tapZone: 'prev' | 'next' | null = null;
    const eventTarget = e.target as HTMLElement | null;
    try {
      if (eventTarget && typeof (eventTarget as any).closest === 'function') {
        if (eventTarget.closest('.StoryViewer__tap_prev')) tapZone = 'prev';
        else if (eventTarget.closest('.StoryViewer__tap_next')) tapZone = 'next';
      }
    } catch {}
    if (!tapZone) {
      const stage = e.currentTarget as HTMLElement | null;
      try {
        const rect = stage?.getBoundingClientRect?.();
        if (rect && rect.width > 0 && typeof e.clientX === 'number') {
          const ratio = (e.clientX - rect.left) / rect.width;
          if (ratio < 0.3) tapZone = 'prev';
          else if (ratio >= 0.7) tapZone = 'next';
        }
      } catch {}
    }
    swipeRef.current = { pointerId: e.pointerId, x: e.clientX, y: e.clientY, tapZone, scrubbing: false, lastSeekAt: -Infinity, pendingSeekMs: -1, wasPaused: userPaused };
    const target = e.currentTarget as HTMLElement | null;
    if (target && typeof target.setPointerCapture === 'function' && e.pointerId != null) {
      try {
        target.setPointerCapture(e.pointerId);
      } catch {}
    }
    startHold();
  };

  const swipeMove = (e: any) => {
    const start = swipeRef.current;
    if (!start || start.pointerId !== e.pointerId) return;
    if (Math.abs(e.clientX - start.x) <= DRAG_SLOP_PX && Math.abs(e.clientY - start.y) <= DRAG_SLOP_PX) return;
    if (holdActiveRef.current) {
      if (!start.scrubbing) start.scrubbing = true;
      const stage = e.currentTarget as HTMLElement | null;
      let width = 0;
      let left = 0;
      try {
        const rect = stage?.getBoundingClientRect?.();
        width = rect?.width || 0;
        left = rect?.left || 0;
      } catch {}
      if (width > 0 && slideDuration > 0 && typeof e.clientX === 'number') {
        const ratio = Math.max(0, Math.min(1, (e.clientX - left) / width));
        const target = ratio * slideDuration;
        elapsedRef.current = target;
        if (kind === 'video') {
          const video = videoRef.current;
          if (video) {
            const now = performance.now();
            if (!effectiveHevc || now - start.lastSeekAt >= 80) {
              try {
                video.currentTime = target / 1000;
              } catch {}
              start.lastSeekAt = now;
              start.pendingSeekMs = -1;
            } else {
              start.pendingSeekMs = target;
            }
          }
        }
        const fill = fillRef.current;
        if (fill) fill.style.transform = `scaleX(${target / slideDuration})`;
      }
      return;
    }
    if (holdTimerRef.current) clearTimeout(holdTimerRef.current);
    holdTimerRef.current = null;
    holdActiveRef.current = false;
    setHoldPaused(false);
  };

  const swipeEnd = (e: any) => {
    endHold();
    const start = swipeRef.current;
    swipeRef.current = null;
    if (!start || start.pointerId !== e.pointerId) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    if (start.scrubbing) {
      if (kind === 'video' && start.pendingSeekMs >= 0) {
        const video = videoRef.current;
        if (video) {
          try {
            video.currentTime = start.pendingSeekMs / 1000;
          } catch {}
        }
      }
      suppressClickRef.current = true;
      try { e.preventDefault?.(); } catch {}
      return;
    }
    if (Math.abs(dx) >= SWIPE_X_PX && Math.abs(dx) > Math.abs(dy)) {
      suppressClickRef.current = true;
      if (dx < 0) goNext();
      else goPrev();
    } else if (dy >= SWIPE_Y_PX && Math.abs(dy) > Math.abs(dx)) {
      suppressClickRef.current = true;
      close();
    } else if (dy <= -SWIPE_Y_PX && Math.abs(dy) > Math.abs(dx)) {
      suppressClickRef.current = true;
      if (!entry?.mine) setReplyFocusRequest((value) => value + 1);
    } else if (start.tapZone && !suppressClickRef.current && Math.abs(dx) <= DRAG_SLOP_PX && Math.abs(dy) <= DRAG_SLOP_PX) {
      suppressClickRef.current = true;
      try { e.preventDefault?.(); } catch {}
      if (start.tapZone === 'next') goNext();
      else goPrev();
    } else if (!start.tapZone && !suppressClickRef.current && kind === 'video' && contentReady && !videoBroken && Math.abs(dx) <= DRAG_SLOP_PX && Math.abs(dy) <= DRAG_SLOP_PX) {
      suppressClickRef.current = true;
      try { e.preventDefault?.(); } catch {}
      if (start.wasPaused) {
        resumePlayback();
      } else {
        setManualPaused(true);
        setVideoPlaying(false);
      }
    }
  };

  const swipeCancel = () => {
    swipeRef.current = null;
    endHold();
  };

  const resumePlayback = () => {
    setManualPaused(false);
    setSpacePaused(false);
    setHoldPaused(false);
    setInputPaused(false);
    holdActiveRef.current = false;
  };

  const onTap = (action: () => void) => () => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    action();
  };

  const fillRefCb = useRef((el: HTMLSpanElement | null) => {
    fillRef.current = el;
  }).current;

  const videoRefCb = useRef((el: HTMLVideoElement | null) => {
    videoRef.current = el;
    if (el) el.playsInline = true;
  }).current;

  const spawnBursts = () => {
    const hearts: BurstHeart[] = [];
    for (let i = 0; i < 6; i += 1) {
      hearts.push({
        id: Date.now() + i,
        left: 56 + Math.round(Math.random() * 36),
        delay: i * 60,
        size: 18 + Math.round(Math.random() * 14),
      });
    }
    setBursts(hearts);
    if (burstTimerRef.current) clearTimeout(burstTimerRef.current);
    burstTimerRef.current = setTimeout(() => setBursts([]), 1300);
  };

  const onReact = (emoji: string) => {
    if (!entry || !item) return;
    const previous = item.sentReaction ?? null;
    const next = previous === emoji ? null : emoji;
    dispatch({ type: 'SET_STORY_REACTION', peerKey, storyId: item.id, emoticon: next });
    const result = callbacks.sendStoryReaction?.(entry.peer, item.id, emoji);
    if (result && typeof result.catch === 'function') {
      result.catch(() => {
        dispatch({ type: 'SET_STORY_REACTION', peerKey, storyId: item.id, emoticon: previous });
      });
    }
    if (next === HEART_EMOJI) spawnBursts();
  };

  const onReplySubmit = async (e: any) => {
    e.preventDefault();
    const text = replyText.trim();
    if (!text || !entry || !item) return;
    if (!callbacks.sendStoryReply) {
      setReplyStatus(t(S.STORY_REPLY_FAILED));
      return;
    }
    try {
      await callbacks.sendStoryReply(entry.peer, item.id, text);
      setReplyText('');
      setReplyStatus(t(S.STORY_REPLY_SENT));
      replyInputRef.current?.blur();
      setInputPaused(false);
    } catch {
      setReplyStatus(t(S.STORY_REPLY_FAILED));
    }
  };

  const retryMedia = () => {
    setVideoBroken(false);
    setVideoReady(false);
    setVideoWaiting(false);
    setVideoPlaying(false);
    setHevcMode(false);
    setHevcReady(false);
    setManualPaused(false);
    setHoldPaused(false);
    streamFallbackRef.current.delete(skey);
    streamRetryRef.current.delete(skey);
    streamCandidateRef.current = 0;
    markedRef.current.delete('dl:' + skey);
    storyLog.info('[stories] media retry ' + skey);
    setMediaRetry((value) => value + 1);
  };

  const onVideoLoadedMetadata = (video: HTMLVideoElement) => {
    const doc = item?.media?.document;
    const metaLine = '[stories] video meta ' + skey + ' ' + video.videoWidth + 'x' + video.videoHeight + ' dur=' + video.duration + ' mime=' + String(doc?.mime_type || '') + ' poster=' + (posterUrl ? '1' : '0') + ' thumbs=' + String(doc?.thumbs?.length || 0) + '/' + String(doc?.video_thumbs?.length || 0)
      + ' codec=' + (guessVideoCodec(doc) || '?')
      + ' cand=' + storyVideoCandidateDocs(item?.media).length
      + ' err=' + (video.error ? video.error.code : 'none')
      + ' src=' + String(video.currentSrc || video.src || '').slice(0, 40);
    storyLog.info(metaLine);
    if (video.duration && Number.isFinite(video.duration)) {
      setSlideDuration(Math.min(60000, Math.max(3000, video.duration * 1000)));
    }
    if (video.videoWidth === 0) {
      storyLog.warn('[stories] video has no picture ' + skey + ' WxH=0x0');
      if (!effectiveHevc) onVideoPlaybackFailed('no-frame');
    }
  };

  if (!viewer || !entry || !item) return null;

  const storyMediaUrl = kind === 'video' ? videoUrl : kind === 'photo' ? (photoUrl || photoPreviewUrl) : '';
  const storySource = resolveMediaSource(
    storyMediaUrl,
    (kind === 'video' ? state.documentSources?.[skey] : state.photoSources?.[skey]) || UNKNOWN_SOURCE,
  );
  const storyFormat = kind === 'video'
    ? mediaFormatFromDocument(item.media?.document, storyMediaUrl)
    : kind === 'photo'
      ? mediaFormatFromPhoto(item.media?.photo, storyMediaUrl)
      : { format: '', detail: '' };
  const storyLoading = kind === 'video' ? (!videoUrl || !contentReady) : kind === 'photo' ? !photoUrl : false;
  const hevcStory = kind === 'video' && (effectiveHevc || storyVideoDocuments(item.media).some((doc: any) => {
    const codec = guessVideoCodec(doc);
    return codec === 'hvc1' || codec === 'hev1';
  }));
  const showHevcIndicator = hevcStory && contentReady && !videoBroken && videoPlaying && !userPaused && !videoWaiting;
  const showPlayButton = userPaused && !holdPaused && (manualPaused || spacePaused) && contentReady && !videoBroken;

  const peer = entry.peer;
  const displayName = entry.mine
    ? [peer.firstName, peer.lastName].filter(Boolean).join(' ') || peer.username || ''
    : getPeerName(peer, state.selfUserId);
  const avatarColor = peer.avatarUrl ? 'transparent' : (peer.type === 'user' ? '#1a4d8c' : '#2d5a27');
  const avatarBlur = peer.blurUrl || (peer.photo ? buildPeerBlurThumb(peer.photo) : undefined);
  const slideElapsed = slideResetRef.current === peerKey + ':' + index + ':' + item.id ? elapsedRef.current : 0;
  const ratio = slideDuration > 0 ? Math.min(1, slideElapsed / slideDuration) : 0;

  return (
    <div class={'StoryViewer' + (contentReady ? '' : ' StoryViewer_is-buffering')} role="dialog" aria-modal="true" aria-label={t(S.STORIES_LABEL)}>
      <div class="StoryViewer__backdrop" onClick={close} aria-hidden="true" />
      <div class="StoryViewer__frame" ref={frameRef} tabindex={-1}>
        <div
          class="StoryViewer__stage"
          onPointerDown={swipeStart}
          onPointerMove={swipeMove}
          onPointerUp={swipeEnd}
          onPointerCancel={swipeCancel}
          onContextMenu={(e: any) => e.preventDefault()}
        >
          {kind === 'photo' ? (
            photoUrl ? (
              <img class="StoryViewer__media" key={photoUrl} src={photoUrl} alt={item.caption || ''} />
            ) : photoPreviewUrl ? (
              <>
                <img class="StoryViewer__media StoryViewer__preview" src={photoPreviewUrl} alt="" aria-hidden="true" />
                <div class="StoryViewer__buffering" aria-hidden="true"><Spinner /></div>
              </>
            ) : (
              <div class="StoryViewer__placeholder"><Spinner /></div>
            )
          ) : kind === 'video' ? (
            effectiveHevc ? (
              videoUrl ? (
                <HevcStoryMedia
                  url={videoUrl}
                  posterUrl={posterUrl || undefined}
                  paused={userPaused}
                  muted={muted}
                  videoRefCb={videoRefCb}
                  onReady={() => setHevcReady(true)}
                  onPlayingChange={(playing: boolean) => setVideoPlaying(playing)}
                  onUnavailable={() => { setHevcMode(false); setVideoPlaying(false); setVideoBroken(true); }}
                  onEnded={(info: { ctMs: number; durMs: number }) => {
                    storyLog.info('[stories] ended handler at=' + info.ctMs + ' dur=' + info.durMs + ' slide=' + Math.round(slideDuration));
                    if (info.ctMs < 0 || info.durMs < 0) {
                      clocklessRef.current = true;
                      storyLog.warn('[stories] ended without media info ignored, wall clock continues');
                      return;
                    }
                    if (info.durMs > 0 && info.durMs < slideDuration * 0.8) {
                      clocklessRef.current = true;
                      storyLog.warn('[stories] early ended ignored, wall clock continues');
                      return;
                    }
                    elapsedRef.current = Math.max(elapsedRef.current, slideDuration);
                  }}
                  onDuration={(ms) => {
                    const docMs = (storyVideoDuration(item?.media?.document) || 0) * 1000;
                    const next = Math.min(60000, Math.max(3000, ms));
                    storyLog.info('[stories] element duration=' + Math.round(ms) + ' doc=' + Math.round(docMs) + ' applied=' + next);
                    if (docMs > 0 && next < docMs * 0.5) {
                      storyLog.warn('[stories] ignoring implausible element duration');
                      return;
                    }
                    setSlideDuration(next);
                  }}
                />
              ) : (
                <div class="StoryViewer__placeholder"><Spinner /></div>
              )
            ) : videoBroken ? (
              posterUrl ? (
                <img class="StoryViewer__media" src={posterUrl} alt={item.caption || ''} />
              ) : (
                <div class="StoryViewer__placeholder">
                  <IconImage />
                  <span>{t(S.STORY_UNSUPPORTED)}</span>
                </div>
              )
            ) : videoUrl ? (
              <VideoPlayer variant="story"
                src={videoUrl}
                posterUrl={posterUrl || undefined}
                paused={userPaused}
                muted={muted}
                loop={false}
                preload="auto"
                showControls
                showSeek={false}
                showVolume
                durationHint={slideDuration > 0 ? slideDuration / 1000 : undefined}
                onTogglePlay={() => setManualPaused((p) => !p)}
                className="StoryViewer__media"
                dataStoryKey={skey}
                videoRef={videoRefCb}
                allowMutedFallback
                onMutedFallback={() => storyLog.warn('[stories] video muted fallback ' + skey)}
                onMutedChange={(value: boolean) => setMuted(value)}
                onReady={() => {
                  setVideoReady(true);
                  setVideoWaiting(false);
                }}
                onTimeUpdate={onVideoProgress}
                onPlayingChange={(playing: boolean) => setVideoPlaying(playing)}
                onLoadedMetadata={onVideoLoadedMetadata}
                onEnded={() => {
                  elapsedRef.current = slideDuration;
                  setVideoWaiting(false);
                }}
                onWaitingChange={(waiting: boolean) => setVideoWaiting(waiting)}
                onPlaybackFailed={onVideoPlaybackFailed}
              />
            ) : (
              <div class="StoryViewer__placeholder"><Spinner /></div>
            )
          ) : (
            <div class="StoryViewer__placeholder">
              <IconImage />
              <span>{t(S.STORY_UNSUPPORTED)}</span>
            </div>
          )}
          {!contentReady && kind === 'video' && videoUrl && !videoBroken ? (
            <div class="StoryViewer__buffering" aria-hidden="true"><Spinner /></div>
          ) : null}
          {videoBroken || photoFailed ? (
            <button type="button" class="StoryViewer__retry" aria-label={t(S.PHOTO_RETRY)} onClick={retryMedia}>
              <IconRefresh />
            </button>
          ) : null}
          <div class="StoryViewer__shade" aria-hidden="true" />
          <button type="button" class="StoryViewer__tap StoryViewer__tap_prev" tabindex={-1} aria-label={t(S.VIEWER_PREV)} onClick={onTap(goPrev)}>
            <span class="visually-hidden">{t(S.VIEWER_PREV)}</span>
          </button>
          <button type="button" class="StoryViewer__tap StoryViewer__tap_next" tabindex={-1} aria-label={t(S.VIEWER_NEXT)} onClick={onTap(goNext)}>
            <span class="visually-hidden">{t(S.VIEWER_NEXT)}</span>
          </button>
        </div>

        <div class="StoryViewer__top">
          <div class="StoryViewer__progress" aria-hidden="true">
            {entry.stories.map((story, storyIndex) => (
              <span class="StoryViewer__seg" key={story.id}>
                <span
                  class="StoryViewer__fill"
                  ref={storyIndex === index ? fillRefCb : undefined}
                  style={`transform:scaleX(${storyIndex < index ? 1 : storyIndex === index ? ratio : 0})`}
                />
              </span>
            ))}
          </div>
          <div class="StoryViewer__header">
            <Avatar url={peer.avatarUrl || ''} blurUrl={avatarBlur} initial={getInitials(peer)} color={avatarColor} size="small" source={state.avatarSources?.[peerKeyOf(peer)]} />
            <span class="StoryViewer__meta">
              <span class="StoryViewer__name">{displayName}</span>
              <span class="StoryViewer__sub">
                <span>{formatDialogDate(item.date)}</span>
                {entry.mine && typeof item.viewsCount === 'number' ? (
                  <span class="StoryViewer__views" aria-label={`${t(S.STORY_VIEWS)}: ${item.viewsCount}`}>
                    <IconEye />
                    <span>{item.viewsCount}</span>
                  </span>
                ) : null}
              </span>
            </span>
            <span class="StoryViewer__mediaActions">
              {showHevcIndicator ? (
                <span class="StoryViewer__hevcIndicator" role="status" aria-label={t(S.STORY_HEVC)} title={t(S.STORY_HEVC)} data-hevc-playing="true">{t(S.STORY_HEVC)}</span>
              ) : null}
              {kind !== 'unsupported' ? <MediaSourceBadge source={storySource} absolute={false} className="StoryViewer__sourceBadge" format={storyFormat.format} formatDetail={storyFormat.detail} loading={storyLoading} /> : null}
              {kind === 'video' ? <MediaDownloadButton url={videoUrl} document={item.media?.document} format={storyFormat.format} fallbackName="story" className="StoryViewer__download" /> : null}
            </span>
            {kind === 'video' ? (
              <button
                type="button"
                class="StoryViewer__iconButton"
                aria-label={t(muted ? S.STORY_UNMUTE : S.STORY_MUTE)}
                aria-pressed={muted}
                onClick={() => setMuted(!muted)}
              >
                {muted ? <IconMute /> : <IconVolume />}
              </button>
            ) : null}
            <button type="button" class="StoryViewer__iconButton" aria-label={t(S.PICKER_CLOSE)} onClick={close}>
              <IconClose />
            </button>
          </div>
        </div>

        {item.caption ? (
          <div class="StoryViewer__caption">
            <EmojiText text={item.caption} entities={item.entities} documentUrls={state.documentUrls as Record<string, string>} documentSources={state.documentSources} inlineSize={20} ctx="chat" />
          </div>
        ) : null}

        {bursts.length > 0 ? (
          <div class="StoryViewer__burst" aria-hidden="true">
            {bursts.map((heart) => (
              <span
                key={heart.id}
                class="StoryViewer__burstHeart"
                style={`right:${heart.left}px;animation-delay:${heart.delay}ms`}
              >
                <IconHeart filled={true} size={heart.size} />
              </span>
            ))}
          </div>
        ) : null}

        {showPlayButton ? (
          <button
            type="button"
            class="StoryViewer__playButton"
            aria-label={t(S.STORY_PLAY)}
            title={t(S.STORY_PLAY)}
            onPointerDown={(e: any) => e.stopPropagation?.()}
            onPointerUp={(e: any) => e.stopPropagation?.()}
            onClick={(e: any) => {
              e.stopPropagation?.();
              resumePlayback();
            }}
          >
            <IconPlay />
          </button>
        ) : userPaused ? (
          <div class="StoryViewer__hold" aria-hidden="true"><IconPause /></div>
        ) : null}

        {replyStatus ? (
          <p class="StoryViewer__status" role="status">{replyStatus}</p>
        ) : null}

        <div class="StoryViewer__footer">
          {entry.mine ? (
            typeof item.viewsCount === 'number' ? (
              <span class="StoryViewer__views StoryViewer__views_footer" aria-label={`${t(S.STORY_VIEWS)}: ${item.viewsCount}`}>
                <IconEye />
                <span>{item.viewsCount}</span>
              </span>
            ) : (
              <span />
            )
          ) : (
            <>
              <form class="StoryViewer__replyForm" onSubmit={onReplySubmit}>
                <label class="visually-hidden" htmlFor="story-reply-input">{t(S.STORY_REPLY_PH)}</label>
                <input
                  id="story-reply-input"
                  ref={replyInputRef}
                  class="StoryViewer__reply"
                  type="text"
                  value={replyText}
                  placeholder={t(S.STORY_REPLY_PH)}
                  maxLength={500}
                  autocomplete="off"
                  onInput={(e: any) => setReplyText(e.target.value)}
                  onFocus={() => {
                    setInputPaused(true);
                    setVideoPlaying(false);
                  }}
                  onBlur={() => setInputPaused(false)}
                />
                <button type="submit" class="StoryViewer__iconButton" aria-label={t(S.STORY_REPLY_SEND)}>
                  <IconSend />
                </button>
              </form>
              <div class="StoryViewer__reactions">
                {QUICK_REACTIONS.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    class={'StoryViewer__iconButton' + (item.sentReaction === emoji ? ' is-liked' : '')}
                    aria-label={emoji}
                    aria-pressed={item.sentReaction === emoji}
                    onClick={() => onReact(emoji)}
                  >
                    <span class="StoryViewer__emoji">{emoji}</span>
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
