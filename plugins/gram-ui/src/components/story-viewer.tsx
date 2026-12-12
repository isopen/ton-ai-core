import { h, Fragment } from '@ton-ai/atom/jsx-runtime';
import { useState, useEffect, useRef, useDomEvent } from '@ton-ai/atom/hooks';
import { t, S } from '@ton-ai/gram-lang';
import { getLogger } from '@ton-ai/gram-debug';
import { Avatar } from '../primitives/avatar.js';
import { Shimmer } from '../primitives/shimmer.js';
import type { AppState, StoryViewerState } from '../types.js';
import type { Dispatch } from '../state.js';
import type { TelegramUICallbacks } from '../telegram-ui.js';
import { buildDocumentThumb, buildPeerBlurThumb, formatDialogDate, getInitials, getPeerName, peerKeyOf } from '../utils.js';
import { EmojiText } from './emoji-text.js';
import { requestDocument, requestDocumentThumb, requestPhoto } from './media-source.js';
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
  orderStoryVideoDocuments,
} from './stories-utils.js';

const PHOTO_SLIDE_MS = 6000;
const VIDEO_FALLBACK_MS = 10000;
const HOLD_DELAY_MS = 180;
const SWIPE_X_PX = 60;
const SWIPE_Y_PX = 90;
const DRAG_SLOP_PX = 12;
const STORY_MEDIA_PRIORITY = 32;
const STORY_PREFETCH_PRIORITIES = [12, 10, 8];
const HEART_EMOJI = '❤️';
const prefetchedStreams = new Set<string>();

const storyLog = getLogger('gram-ui:stories');

function pickStoryVideoDocument(media: any): any {
  const probe = document.createElement('video');
  const canPlay = (codec: string) => probe.canPlayType(`video/mp4; codecs="${codec}"`) !== '';
  const ordered = orderStoryVideoDocuments(media, canPlay);
  return ordered[0] || media?.document;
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
  const [spacePaused, setSpacePaused] = useState(false);
  const [inputPaused, setInputPaused] = useState(false);
  const [docPaused, setDocPaused] = useState(false);
  const [replyText, setReplyText] = useState('');
  const [replyStatus, setReplyStatus] = useState('');
  const [bursts, setBursts] = useState<BurstHeart[]>([]);
  const [videoBroken, setVideoBroken] = useState(false);
  const [videoReady, setVideoReady] = useState(false);
  const [videoWaiting, setVideoWaiting] = useState(false);
  const [streamUrl, setStreamUrl] = useState('');

  const elapsedRef = useRef(0);
  const fillRef = useRef<HTMLSpanElement | null>(null);
  const storiesRef = useRef(state.stories);
  storiesRef.current = state.stories;
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const suppressClickRef = useRef(false);
  const markedRef = useRef<Set<string>>(new Set());
  const openerRef = useRef<Element | null>(null);
  const wasOpenRef = useRef(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const frameRef = useRef<HTMLDivElement | null>(null);
  const replyInputRef = useRef<HTMLInputElement | null>(null);
  const swipeRef = useRef<{ pointerId: number | undefined; x: number; y: number; tapZone: 'prev' | 'next' | null; scrubbing: boolean; scrubStartX: number; scrubStartElapsed: number } | null>(null);
  const autoAdvancedRef = useRef('');
  const slideResetRef = useRef('');
  const slideSeqRef = useRef(0);
  const burstTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const photoFailed = kind === 'photo' && item?.media?.photo?.failed === true;
  const contentReady = !item ? false : kind === 'photo' ? (!!photoUrl || photoFailed) : kind === 'video' ? (videoBroken || videoReady) : true;
  const userPaused = holdPaused || spacePaused || inputPaused || docPaused;
  const paused = userPaused || !contentReady || videoWaiting;
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  const tryPlayVideo = (el: HTMLVideoElement | null) => {
    if (!el || typeof el.play !== 'function') return;
    const playMuted = () => {
      el.muted = true;
      storyLog.warn('[stories] video muted fallback ' + skey);
      try {
        const retried = el.play() as unknown as Promise<void> | undefined;
        if (retried && typeof retried.catch === 'function') retried.catch(() => {});
      } catch {}
    };
    el.muted = false;
    try {
      const played = el.play() as unknown as Promise<void> | undefined;
      if (played && typeof played.catch === 'function') played.catch(playMuted);
    } catch {
      playMuted();
    }
  };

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
    if (!replyStatus) return;
    const timer = setTimeout(() => setReplyStatus(''), 2500);
    return () => clearTimeout(timer);
  }, [replyStatus]);

  useEffect(() => {
    if (!videoUrl) return;
    setVideoBroken(false);
    setVideoWaiting(false);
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
      setStreamUrl('');
      setSpacePaused(false);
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
    const prefetchStory = (next: StoryViewerState | null, priority: number) => {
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
        const stream = callbacks.storyVideoStreamUrl?.(nextItem.media, nextKey) || '';
        if (stream && !prefetchedStreams.has(stream)) {
          prefetchedStreams.add(stream);
          try {
            if (typeof fetch === 'function') {
              fetch(stream, { headers: { Range: 'bytes=0-' } }).then(async (response) => {
                try {
                  const reader = response.body?.getReader();
                  if (reader) {
                    await reader.read().catch(() => null);
                    await reader.cancel().catch(() => {});
                  }
                } catch {}
                if (!response.ok) prefetchedStreams.delete(stream);
              }).catch(() => {
                prefetchedStreams.delete(stream);
              });
            }
          } catch {
            prefetchedStreams.delete(stream);
          }
        }
      }
    };
    const mediaKind = storyMediaKind(item);
    if (mediaKind === 'video') {
      const seconds = storyVideoDuration(item.media?.document);
      setSlideDuration(seconds ? Math.min(60000, Math.max(3000, seconds * 1000)) : VIDEO_FALLBACK_MS);
      const doc = item.media.document;
      ensureStoryThumb(doc, storyKey(peerKey, item.id));
      const dlKey = 'dl:' + storyKey(peerKey, item.id);
      const stream = callbacks.storyVideoStreamUrl?.(item.media, storyKey(peerKey, item.id)) || '';
      setStreamUrl(stream);
      if (stream) {
        if (!markedRef.current.has(dlKey)) {
          markedRef.current.add(dlKey);
          dispatch({ type: 'SET_STORY_MEDIA_PENDING', key: storyKey(peerKey, item.id), pending: true });
        }
      } else if (!markedRef.current.has(dlKey)) {
        markedRef.current.add(dlKey);
        if (typeof MediaSource !== 'undefined') {
          dispatch({ type: 'SET_STORY_MEDIA_PENDING', key: storyKey(peerKey, item.id), pending: true });
          requestDocument(pickStoryVideoDocument(item.media), storyKey(peerKey, item.id), STORY_MEDIA_PRIORITY, { ctx: 'story', tag: 'Story' });
        } else if (callbacks.downloadStoryMedia) {
          const requestSeq = slideSeqRef.current;
          dispatch({ type: 'SET_STORY_MEDIA_PENDING', key: storyKey(peerKey, item.id), pending: true });
          callbacks.downloadStoryMedia(item.media, storyKey(peerKey, item.id)).then((res) => {
            dispatch({ type: 'SET_STORY_MEDIA_PENDING', key: storyKey(peerKey, item.id), pending: false });
            if (!res || !res.unsupported) return;
            storyLog.warn('[stories] media unsupported key=' + storyKey(peerKey, item.id) + ' codec=' + String(res.codec || '?'));
            if (slideSeqRef.current === requestSeq) setVideoBroken(true);
          }).catch((e: any) => {
            dispatch({ type: 'SET_STORY_MEDIA_PENDING', key: storyKey(peerKey, item.id), pending: false });
            markedRef.current.delete(dlKey);
            storyLog.warn('[stories] media download failed key=' + storyKey(peerKey, item.id) + ' err=' + String(e?.message || e));
            if (slideSeqRef.current !== requestSeq) return;
            const refreshKey = 'refresh:' + storyKey(peerKey, item.id);
            if (callbacks.refreshStoryMedia && !markedRef.current.has(refreshKey)) {
              markedRef.current.add(refreshKey);
              callbacks.refreshStoryMedia(entry.peer, item.id).catch(() => {
                if (slideSeqRef.current === requestSeq) setVideoBroken(true);
              });
            } else {
              setVideoBroken(true);
            }
          });
        } else {
          requestDocument(item.media.document, storyKey(peerKey, item.id), STORY_MEDIA_PRIORITY, { ctx: 'story', tag: 'Story' });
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
      prefetchStory(prefetchCursor, STORY_PREFETCH_PRIORITIES[prefetchIndex]);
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
  }, [peerKey, index, item?.id, item?.media, item?.media?.photo?.failed === true]);

  useEffect(() => {
    if (!viewer || !item || paused) return;
    let raf = 0;
    let last = performance.now();
    const step = (now: number) => {
      const dt = Math.max(0, now - last);
      last = now;
      const video = videoRef.current;
      if (video && !video.paused && video.readyState >= 2 && Number.isFinite(video.currentTime) && video.currentTime > 0) {
        elapsedRef.current = Math.max(elapsedRef.current, video.currentTime * 1000);
      } else {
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
  }, [paused, peerKey, index, !!item, item?.id, slideDuration]);

  useEffect(() => {
    const video = videoRef.current;
    storyLog.info('[stories] video play effect key=' + skey + ' ref=' + (video ? 'set' : 'null') + ' paused=' + String(paused));
    if (!video) return;
    if (paused) {
      video.pause();
    } else {
      tryPlayVideo(video);
    }
  }, [paused, kind, item?.id, videoUrl]);

  useDomEvent(() => videoRef.current, 'canplay', () => {
    setVideoReady(true);
    const v = videoRef.current;
    if (!v || pausedRef.current) return;
    tryPlayVideo(v);
  }, [kind === 'video']);

  useEffect(() => {
    if (kind !== 'video' || !videoUrl) return;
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
  }, [kind, videoUrl, skey]);

  useEffect(() => {
    if (kind !== 'video' || !videoUrl || videoReady || videoBroken) return;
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

  useEffect(() => {
    if (kind !== 'video' || !videoUrl || videoReady || videoBroken) return;
    const timer = setTimeout(() => {
      storyLog.warn('[stories] video reveal timeout ' + skey);
      dispatch({ type: 'SET_STORY_MEDIA_PENDING', key: skey, pending: false });
      setVideoReady(true);
    }, 4000);
    return () => clearTimeout(timer);
  }, [kind, videoUrl, videoReady, videoBroken, skey]);

  useEffect(() => {
    if (kind !== 'video' || !videoUrl || videoReady || videoBroken) return;
    const key = skey;
    const timer = setTimeout(() => {
      const v = videoRef.current;
      if (!v || v.dataset.storyKey !== key) return;
      storyLog.warn('[stories] video buffering watchdog ' + key + ' rs=' + v.readyState);
      if (v.readyState >= 2) {
        setVideoReady(true);
      } else {
        v.load();
      }
    }, 2500);
    return () => clearTimeout(timer);
  }, [kind, videoUrl, skey, videoReady, videoBroken]);

  useEffect(() => {
    if (kind !== 'video' || !videoUrl || paused) return;
    const key = skey;
    const timer = setTimeout(() => {
      const v = videoRef.current;
      if (!v || v.dataset.storyKey !== key) return;
      storyLog.info('[stories] video watchdog ' + key + ' ct=' + v.currentTime + ' ready=' + v.readyState + ' pausedEl=' + String(v.paused) + ' dur=' + v.duration);
      if (v.currentTime < 0.05) {
        tryPlayVideo(v);
      }
    }, 1500);
    return () => clearTimeout(timer);
  }, [kind, videoUrl, paused, skey]);

  useDomEvent(document, 'visibilitychange', () => {
    setDocPaused(document.hidden);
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
      setSpacePaused((value) => !value);
    }
  }, [viewer, entry, index]);

  const startHold = () => {
    if (holdTimerRef.current) clearTimeout(holdTimerRef.current);
    holdTimerRef.current = setTimeout(() => {
      setHoldPaused(true);
      suppressClickRef.current = true;
    }, HOLD_DELAY_MS);
  };

  const endHold = () => {
    if (holdTimerRef.current) clearTimeout(holdTimerRef.current);
    holdTimerRef.current = null;
    setHoldPaused(false);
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
          if (ratio < 0.4) tapZone = 'prev';
          else if (ratio >= 0.6) tapZone = 'next';
        }
      } catch {}
    }
    swipeRef.current = { pointerId: e.pointerId, x: e.clientX, y: e.clientY, tapZone, scrubbing: false, scrubStartX: e.clientX, scrubStartElapsed: elapsedRef.current };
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
    if (holdPaused) {
      if (!start.scrubbing) {
        start.scrubbing = true;
        start.scrubStartX = e.clientX;
        start.scrubStartElapsed = elapsedRef.current;
      }
      const stage = e.currentTarget as HTMLElement | null;
      let width = 0;
      try {
        width = stage?.getBoundingClientRect?.().width || 0;
      } catch {}
      if (width > 0 && slideDuration > 0) {
        const deltaMs = ((e.clientX - start.scrubStartX) / width) * slideDuration;
        const target = Math.max(0, Math.min(slideDuration, start.scrubStartElapsed + deltaMs));
        elapsedRef.current = target;
        if (kind === 'video') {
          const video = videoRef.current;
          if (video) {
            try {
              video.currentTime = target / 1000;
            } catch {}
          }
        }
        const fill = fillRef.current;
        if (fill) fill.style.transform = `scaleX(${target / slideDuration})`;
      }
      return;
    }
    if (holdTimerRef.current) clearTimeout(holdTimerRef.current);
    holdTimerRef.current = null;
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
    } else if (start.tapZone && !suppressClickRef.current && Math.abs(dx) <= DRAG_SLOP_PX && Math.abs(dy) <= DRAG_SLOP_PX) {
      suppressClickRef.current = true;
      try { e.preventDefault?.(); } catch {}
      if (start.tapZone === 'next') goNext();
      else goPrev();
    }
  };

  const swipeCancel = () => {
    swipeRef.current = null;
    endHold();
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
    if (el) {
      el.muted = false;
      el.playsInline = true;
      if (el.src && !pausedRef.current) tryPlayVideo(el);
    }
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

  const onLike = () => {
    if (!entry || !item) return;
    const liked = item.sentReaction === HEART_EMOJI;
    const next = liked ? null : HEART_EMOJI;
    dispatch({ type: 'SET_STORY_REACTION', peerKey, storyId: item.id, emoticon: next });
    const result = callbacks.sendStoryReaction?.(entry.peer, item.id, HEART_EMOJI);
    if (result && typeof result.catch === 'function') {
      result.catch(() => {
        dispatch({ type: 'SET_STORY_REACTION', peerKey, storyId: item.id, emoticon: liked ? HEART_EMOJI : null });
      });
    }
    if (next) spawnBursts();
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

  const onVideoLoadedMetadata = (e: any) => {
    const video = e.currentTarget as HTMLVideoElement;
    const metaLine = '[stories] video meta ' + skey + ' ' + video.videoWidth + 'x' + video.videoHeight + ' dur=' + video.duration + ' mime=' + String(item?.media?.document?.mime_type || '') + ' poster=' + (posterUrl ? '1' : '0') + ' thumbs=' + String(item?.media?.document?.thumbs?.length || 0) + '/' + String(item?.media?.document?.video_thumbs?.length || 0);
    storyLog.info(metaLine);
    if (video.duration && Number.isFinite(video.duration)) {
      setSlideDuration(Math.min(60000, Math.max(3000, video.duration * 1000)));
    }
    if (video.videoWidth === 0) setVideoBroken(true);
  };

  if (!viewer || !entry || !item) return null;

  const peer = entry.peer;
  const displayName = entry.mine
    ? [peer.firstName, peer.lastName].filter(Boolean).join(' ') || peer.username || ''
    : getPeerName(peer, state.selfUserId);
  const avatarColor = peer.avatarUrl ? 'transparent' : (peer.type === 'user' ? '#1a4d8c' : '#2d5a27');
  const avatarBlur = peer.blurUrl || (peer.photo ? buildPeerBlurThumb(peer.photo) : undefined);
  const liked = item.sentReaction === HEART_EMOJI;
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
          onPointerLeave={swipeCancel}
          onContextMenu={(e: any) => e.preventDefault()}
        >
          {kind === 'photo' ? (
            photoUrl ? (
              <img class="StoryViewer__media" key={photoUrl} src={photoUrl} alt={item.caption || ''} />
            ) : photoPreviewUrl ? (
              <>
                <img class="StoryViewer__media StoryViewer__preview" src={photoPreviewUrl} alt="" aria-hidden="true" />
                <Shimmer />
              </>
            ) : (
              <div class="StoryViewer__placeholder"><Shimmer /></div>
            )
          ) : kind === 'video' ? (
            videoBroken ? (
              posterUrl ? (
                <img class="StoryViewer__media" src={posterUrl} alt={item.caption || ''} />
              ) : (
                <div class="StoryViewer__placeholder">
                  <IconImage />
                  <span>{t(S.STORY_UNSUPPORTED)}</span>
                </div>
              )
            ) : (videoUrl || streamUrl) ? (
              <video
                ref={videoRefCb}
                class="StoryViewer__media"
                data-story-key={skey}
                src={streamUrl || videoUrl}
                poster={posterUrl || undefined}
                playsinline
                preload="auto"
                autoplay={!paused}
                onCanPlay={() => {
                  setVideoReady(true);
                  setVideoWaiting(false);
                }}
                onLoadedData={() => setVideoReady(true)}
                onPlaying={() => setVideoWaiting(false)}
                onWaiting={() => setVideoWaiting(true)}
                onEnded={() => {
                  elapsedRef.current = slideDuration;
                }}
                onLoadedMetadata={onVideoLoadedMetadata}
                onError={() => {
                  setVideoBroken(true);
                  storyLog.warn('[stories] video error ' + skey);
                }}
              />
            ) : (
              <div class="StoryViewer__placeholder"><Shimmer /></div>
            )
          ) : (
            <div class="StoryViewer__placeholder">
              <IconImage />
              <span>{t(S.STORY_UNSUPPORTED)}</span>
            </div>
          )}
          {!contentReady && kind === 'video' && (videoUrl || streamUrl) && !videoBroken ? (
            <div class="StoryViewer__buffering" aria-hidden="true"><Shimmer /></div>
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

        {userPaused ? (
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
                  onFocus={() => setInputPaused(true)}
                  onBlur={() => setInputPaused(false)}
                />
                <button type="submit" class="StoryViewer__iconButton" aria-label={t(S.STORY_REPLY_SEND)}>
                  <IconSend />
                </button>
              </form>
              <button
                type="button"
                class={'StoryViewer__iconButton' + (liked ? ' is-liked' : '')}
                aria-label={t(S.STORY_LIKE)}
                aria-pressed={liked}
                onClick={onLike}
              >
                <IconHeart filled={liked} />
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
