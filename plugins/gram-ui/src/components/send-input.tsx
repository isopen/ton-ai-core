import { h } from '@ton-ai/atom/jsx-runtime';
import { useEffect, useRef, useState } from '@ton-ai/atom/hooks';
import { render } from '@ton-ai/atom/render';
import type { Dispatch } from '../state.js';
import { t, S } from '@ton-ai/gram-lang';
import { FloatingMenu } from '../primitives/floating-menu.js';
import { getLogger } from '@ton-ai/gram-debug';
import { EmojiCanvas } from './emoji-canvas.js';
import { pickVoiceRecorderMime, prepareVoiceBlob } from './voice-format.js';

const log = getLogger('gram-ui:chat-input');

export interface InputEntity {
  offset: number;
  length: number;
  document_id: string;
}

export function serializeInput(root: HTMLDivElement | null): { text: string; entities: InputEntity[] } {
  if (!root) return { text: '', entities: [] };
  let text = '';
  const entities: InputEntity[] = [];
  for (const node of Array.from(root.childNodes)) {
    if (node.nodeType === 3) {
      text += node.textContent || '';
      continue;
    }
    if (node.nodeType !== 1) continue;
    const el = node as HTMLElement;
    if (el.tagName === 'BR') {
      text += '\n';
      continue;
    }
    const docId = typeof el.getAttribute === 'function' ? el.getAttribute('data-doc-id') : null;
    const alt = (typeof el.getAttribute === 'function' && el.getAttribute('data-alt')) || el.textContent || '';
    if (docId && alt) {
      entities.push({ offset: text.length, length: alt.length, document_id: docId });
      text += alt;
    } else {
      text += el.textContent || '';
    }
  }
  return { text, entities };
}

function insertNodeAtCaret(root: HTMLDivElement, node: Node): void {
  try {
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0) {
      const range = sel.getRangeAt(0);
      if (root.contains(range.commonAncestorContainer)) {
        range.deleteContents();
        range.insertNode(node);
        range.setStartAfter(node);
        range.collapse(true);
        sel.removeAllRanges();
        sel.addRange(range);
        root.focus();
        return;
      }
    }
  } catch {}
  root.appendChild(node);
  root.focus();
}

export function insertInputText(root: HTMLDivElement | null, text: string): void {
  if (!root || !text) return;
  insertNodeAtCaret(root, document.createTextNode(text));
  root.dispatchEvent(new Event('input', { bubbles: true }));
}

export function refreshEmojiPreviews(root: HTMLDivElement | null, documentUrls: Record<string, string>, documentSources?: Record<number | string, string>): void {
  if (!root) return;
  const spans = root.querySelectorAll('span.ci-emoji');
  for (const node of Array.from(spans)) {
    const el = node as HTMLElement;
    if (el.childNodes.length > 0) continue;
    const docId = typeof el.getAttribute === 'function' ? el.getAttribute('data-doc-id') || '' : '';
    const alt = typeof el.getAttribute === 'function' ? el.getAttribute('data-alt') || '' : '';
    if (!docId || !alt) continue;
    try {
      render(() => h(EmojiCanvas as any, { segments: [{ type: 'emoji', docId, value: alt, custom: true }], documentUrls: documentUrls || {}, documentSources: documentSources as Record<string, string> | undefined, size: 22, fontScaled: true } as any), el);
    } catch {
      el.textContent = alt;
    }
  }
}

export function insertInputEmoji(root: HTMLDivElement | null, docId: string, alt: string, documentUrls: Record<string, string>, documentSources?: Record<number | string, string>): void {
  if (!root || !docId || !alt) return;
  const span = document.createElement('span');
  span.className = 'ci-emoji';
  span.setAttribute('contenteditable', 'false');
  span.setAttribute('data-doc-id', String(docId));
  span.setAttribute('data-alt', alt);
  insertNodeAtCaret(root, span);
  refreshEmojiPreviews(root, documentUrls, documentSources);
  root.dispatchEvent(new Event('input', { bubbles: true }));
}

const BAR_COUNT = 46;
const MAX_VOICE_SECONDS = 120;

function seededHeights(count: number, seed: number): number[] {
  const out: number[] = [];
  let s = seed || 1;
  for (let i = 0; i < count; i++) {
    s = (s * 9301 + 49297) % 233280;
    out.push(18 + Math.round((s / 233280) * 82));
  }
  return out;
}

function formatTime(s: number): string {
  const v = Math.max(0, Math.round(s));
  return Math.floor(v / 60) + ':' + String(v % 60).padStart(2, '0');
}

function Icon({ d, size = 20 }: { d: any; size?: number }) {
  return (
    <svg class="icon" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">{d}</svg>
  );
}

const P_ATTACH = <path d="M7 12.5l7.5-7.5a3.5 3.5 0 015 5L11 18.5a5.5 5.5 0 01-7.8-7.8L12 2" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" />;
const P_SMILEY = [
  <circle cx="12" cy="12" r="8.3" fill="none" stroke="currentColor" stroke-width="1.7" />,
  <circle cx="9" cy="10.5" r="1.1" fill="currentColor" />,
  <circle cx="15" cy="10.5" r="1.1" fill="currentColor" />,
  <path d="M8.3 14c1 1.3 2.3 2 3.7 2s2.7-.7 3.7-2" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />,
];
const P_SEND = <path d="M4 12l16.5-8-6 16.5-3.3-6.6L4 12z" fill="currentColor" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" />;
const P_MIC = [
  <rect x="9" y="3.5" width="6" height="11" rx="3" fill="none" stroke="currentColor" stroke-width="1.7" />,
  <path d="M6 11.5a6 6 0 0012 0" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" />,
  <line x1="12" y1="17.5" x2="12" y2="20.5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" />,
  <line x1="8.5" y1="20.5" x2="15.5" y2="20.5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" />,
];
const P_CLOSE = <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />;
const P_PLAY = <polygon points="8,5 19,12 8,19" fill="currentColor" />;
const P_PAUSE = [
  <rect x="6" y="5" width="4" height="14" rx="1" fill="currentColor" />,
  <rect x="14" y="5" width="4" height="14" rx="1" fill="currentColor" />,
];
const P_GALLERY = [
  <rect x="3.5" y="4.5" width="17" height="15" rx="2.2" fill="none" stroke="currentColor" stroke-width="1.6" />,
  <circle cx="9" cy="9.5" r="1.5" fill="currentColor" />,
  <path d="M4.5 16l4.5-4.5 3 2.7 3.3-3.5 4.7 4.3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" />,
];
const P_CAMERA = [
  <path d="M4 8.5a1.5 1.5 0 011.5-1.5h2l1-2h7l1 2h2A1.5 1.5 0 0120 8.5v9A1.5 1.5 0 0118.5 19h-13A1.5 1.5 0 014 17.5v-9z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" />,
  <circle cx="12" cy="13" r="3.4" fill="none" stroke="currentColor" stroke-width="1.6" />,
];
const P_FILE = [
  <path d="M6.5 3.5h8l3 3v14h-11z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" />,
  <path d="M14.5 3.5v3h3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" />,
];
const P_LOCATION = [
  <path d="M12 21s-6.5-5.9-6.5-11A6.5 6.5 0 0118.5 10c0 5.1-6.5 11-6.5 11z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" />,
  <circle cx="12" cy="10" r="2.3" fill="none" stroke="currentColor" stroke-width="1.6" />,
];
const P_MORE = [
  <circle cx="5.5" cy="12" r="1.8" fill="currentColor" />,
  <circle cx="12" cy="12" r="1.8" fill="currentColor" />,
  <circle cx="18.5" cy="12" r="1.8" fill="currentColor" />,
];

let _typingTimer: any = null;

function emitTyping() {
  if (_typingTimer) clearTimeout(_typingTimer);
  _typingTimer = setTimeout(() => { _typingTimer = null; window.dispatchEvent(new CustomEvent('tg-typing-stop')); }, 3000);
  window.dispatchEvent(new CustomEvent('tg-typing'));
}

function emitTypingStop() {
  if (_typingTimer) { clearTimeout(_typingTimer); _typingTimer = null; }
  window.dispatchEvent(new CustomEvent('tg-typing-stop'));
}

type Mode = 'idle' | 'recording' | 'ready';

type PickedMedia = { id: number; file: File; url: string; kind: 'photo' | 'video' };

const MAX_PICKED = 10;

export function SendInput({ dispatch, onEmojiToggle, documentUrls, placeholder }: { dispatch: Dispatch; onEmojiToggle: () => void; documentUrls?: Record<string, string>; placeholder?: string }) {
  const [mode, setMode] = useState<Mode>('idle');
  const [hasText, setHasText] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [recSeed, setRecSeed] = useState(3);
  const [voice, setVoice] = useState<{ url: string; seconds: number; blob: Blob; mimeType: string; waveform: number[] } | null>(null);
  const [playing, setPlaying] = useState(false);
  const [composing, setComposing] = useState(false);
  const [picked, setPicked] = useState<PickedMedia[]>([]);
  const [dragging, setDragging] = useState(false);

  const editRef = useRef<HTMLDivElement | null>(null);
  const barsRef = useRef<HTMLDivElement | null>(null);
  const timeRef = useRef<HTMLSpanElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const rafRef = useRef(0);
  const startRef = useRef(0);
  const secondsRef = useRef(0);
  const recSeedRef = useRef(3);
  const voiceSeqRef = useRef(0);
  const playRafRef = useRef(0);
  const attachRef = useRef<HTMLButtonElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pickedIdRef = useRef(0);

  const stopLoops = () => {
    if (rafRef.current) { cancelAnimationFrame(rafRef.current); rafRef.current = 0; }
    if (playRafRef.current) { cancelAnimationFrame(playRafRef.current); playRafRef.current = 0; }
  };

  const releaseVoice = () => {
    stopLoops();
    if (audioRef.current) { try { audioRef.current.pause(); } catch {} audioRef.current = null; }
    if (voice && voice.url) { try { URL.revokeObjectURL(voice.url); } catch {} }
  };

  const resetToIdle = () => {
    releaseVoice();
    setVoice(null);
    setPlaying(false);
    setMode('idle');
  };

  useEffect(() => {
    return () => {
      voiceSeqRef.current += 1;
      stopLoops();
      if (audioRef.current) { try { audioRef.current.pause(); } catch {} }
      if (streamRef.current) { try { streamRef.current.getTracks().forEach((tr) => tr.stop()); } catch {} }
      if (voice && voice.url) { try { URL.revokeObjectURL(voice.url); } catch {} }
    };
  }, []);

  const urlsRef = useRef<Record<string, string>>(documentUrls || {});
  urlsRef.current = documentUrls || {};

  useEffect(() => {
    const onInsertText = (e: Event) => {
      insertInputText(editRef.current, String((e as CustomEvent).detail?.text || ''));
    };
    const onInsertEmoji = (e: Event) => {
      const detail = (e as CustomEvent).detail || {};
      insertInputEmoji(editRef.current, String(detail.docId || ''), String(detail.alt || ''), urlsRef.current);
    };
    window.addEventListener('tg-insert-text', onInsertText);
    window.addEventListener('tg-insert-emoji', onInsertEmoji);
    return () => {
      window.removeEventListener('tg-insert-text', onInsertText);
      window.removeEventListener('tg-insert-emoji', onInsertEmoji);
    };
  }, []);

  useEffect(() => {
    refreshEmojiPreviews(editRef.current, documentUrls || {});
  }, [documentUrls]);

  useEffect(() => {
    const onGallery = () => galleryInputRef.current?.click();
    const onFile = () => fileInputRef.current?.click();
    const onPicked = (e: Event) => addFiles((e as CustomEvent).detail?.files);
    const onDragOver = (e: DragEvent) => {
      if (!Array.from(e.dataTransfer?.types || []).includes('Files')) return;
      e.preventDefault();
      setDragging(true);
    };
    const onDragLeave = (e: DragEvent) => {
      if (e.relatedTarget) return;
      setDragging(false);
    };
    const onDrop = (e: DragEvent) => {
      if (!e.dataTransfer?.files?.length) return;
      e.preventDefault();
      setDragging(false);
      addFiles(e.dataTransfer.files);
    };
    const onPaste = (e: ClipboardEvent) => {
      const files = Array.from(e.clipboardData?.files || []);
      if (!files.length) return;
      e.preventDefault();
      addFiles(files);
    };
    window.addEventListener('tg-attach-gallery', onGallery);
    window.addEventListener('tg-attach-file', onFile);
    window.addEventListener('tg-attach-picked', onPicked);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    window.addEventListener('paste', onPaste);
    return () => {
      window.removeEventListener('tg-attach-gallery', onGallery);
      window.removeEventListener('tg-attach-file', onFile);
      window.removeEventListener('tg-attach-picked', onPicked);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
      window.removeEventListener('paste', onPaste);
    };
  }, []);

  const readRich = () => serializeInput(editRef.current);

  const addFiles = (files: FileList | File[] | null | undefined) => {
    const list = Array.from(files || []);
    if (!list.length) return;
    setPicked((prev) => {
      const next = [...prev];
      for (const file of list) {
        if (next.length >= MAX_PICKED) break;
        pickedIdRef.current += 1;
        const kind: PickedMedia['kind'] = (file.type || '').startsWith('video/') ? 'video' : 'photo';
        next.push({ id: pickedIdRef.current, file, url: URL.createObjectURL(file), kind });
      }
      return next;
    });
  };

  const removePicked = (id: number) => {
    setPicked((prev) => {
      const target = prev.find((item) => item.id === id);
      if (target) URL.revokeObjectURL(target.url);
      return prev.filter((item) => item.id !== id);
    });
  };

  const clearPicked = () => {
    setPicked((prev) => {
      for (const item of prev) URL.revokeObjectURL(item.url);
      return [];
    });
  };

  const sendPicked = () => {
    if (!picked.length) return;
    const { text } = readRich();
    window.dispatchEvent(new CustomEvent('tg-send-media', { detail: { files: picked.map((item) => item.file), caption: text } }));
    if (editRef.current) editRef.current.textContent = '';
    setHasText(false);
    clearPicked();
    emitTypingStop();
    editRef.current?.focus();
  };

  const doSend = () => {
    const { text, entities } = readRich();
    if (!text.trim() && entities.length === 0) return;
    if (editRef.current) editRef.current.textContent = '';
    setHasText(false);
    dispatch({ type: 'TICK' } as any);
    emitTypingStop();
    window.dispatchEvent(new CustomEvent('tg-send-message', { detail: { text, entities } }));
    editRef.current?.focus();
  };

  const onEditInput = () => {
    const s = readRich();
    const empty = !s.text.trim() && s.entities.length === 0;
    setHasText((prev) => (prev === !empty ? prev : !empty));
    if (!empty) emitTyping();
  };

  const attachKind = (kind: string) => {
    window.dispatchEvent(new CustomEvent('tg-attach-' + kind));
  };

  const startRecording = async () => {
    try {
      const md = navigator?.mediaDevices;
      const MR = (window as any).MediaRecorder;
      if (!md?.getUserMedia || typeof MR !== 'function') return;
      let stream: MediaStream;
      try {
        stream = await md.getUserMedia({ audio: { channelCount: { ideal: 1 }, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      } catch {
        stream = await md.getUserMedia({ audio: true });
      }
      streamRef.current = stream;
      chunksRef.current = [];
      const mimeType = pickVoiceRecorderMime();
      let rec: MediaRecorder;
      try {
        rec = mimeType ? new MR(stream, { mimeType, audioBitsPerSecond: 32000 }) : new MR(stream);
      } catch {
        rec = mimeType ? new MR(stream, { mimeType }) : new MR(stream);
      }
      recorderRef.current = rec;
      rec.ondataavailable = (e: any) => { if (e?.data) chunksRef.current.push(e.data); };
      rec.start();
      secondsRef.current = 0;
      startRef.current = 0;
      recSeedRef.current = 1 + Math.floor(Math.random() * 100000);
      setRecSeed(recSeedRef.current);
      setMode('recording');
    } catch (e) {
      log.warn('[chat-input] mic unavailable:', (e as any)?.message || e);
      if (streamRef.current) { try { streamRef.current.getTracks().forEach((tr) => tr.stop()); } catch {} streamRef.current = null; }
    }
  };

  const finishRecording = (send: boolean) => {
    const rec = recorderRef.current;
    recorderRef.current = null;
    stopLoops();
    const activeStream = streamRef.current;
    streamRef.current = null;
    const stopStream = () => {
      if (!activeStream) return;
      try { activeStream.getTracks().forEach((tr) => tr.stop()); } catch {}
    };
    const secs = Math.max(1, Math.round(secondsRef.current));
    const seq = ++voiceSeqRef.current;
    if (!rec) { stopStream(); resetToIdle(); return; }
    const seed = recSeedRef.current;
    try {
      rec.onstop = async () => {
        stopStream();
        const rawType = (rec as any).mimeType || chunksRef.current[0]?.type || 'audio/webm';
        const rawBlob = chunksRef.current.length > 0 ? new Blob(chunksRef.current, { type: rawType }) : null;
        chunksRef.current = [];
        if (voiceSeqRef.current !== seq) return;
        if (!send) { resetToIdle(); return; }
        if (!rawBlob) { resetToIdle(); return; }
        let prepared;
        try {
          prepared = await prepareVoiceBlob(rawBlob);
        } catch {
          const mime = String(rawType).split(';')[0] || 'audio/webm';
          prepared = { blob: rawBlob, mimeType: mime, extension: 'webm' };
        }
        if (voiceSeqRef.current !== seq) return;
        const url = URL.createObjectURL(prepared.blob);
        const waveform = seededHeights(BAR_COUNT, seed).map((h) => Math.max(0, Math.min(31, Math.round(((h - 18) / 82) * 31))));
        setVoice({ url, seconds: secs, blob: prepared.blob, mimeType: prepared.mimeType, waveform });
        setPlaying(false);
        setMode('ready');
      };
      rec.stop();
    } catch {
      stopStream();
      resetToIdle();
    }
  };

  useEffect(() => {
    if (mode !== 'recording') return;
    const tick = (ts: number) => {
      if (startRef.current === 0) startRef.current = ts;
      secondsRef.current = (ts - startRef.current) / 1000;
      if (timeRef.current) timeRef.current.textContent = formatTime(secondsRef.current);
      const bars = barsRef.current;
      if (bars) {
        const live = bars.querySelectorAll('.ci-waveform__bar.is-live');
        live.forEach((b) => { (b as HTMLElement).style.height = (25 + Math.random() * 70) + '%'; });
      }
      if (secondsRef.current >= MAX_VOICE_SECONDS) { finishRecording(true); return; }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => { if (rafRef.current) { cancelAnimationFrame(rafRef.current); rafRef.current = 0; } };
  }, [mode]);

  const togglePlay = () => {
    if (!voice) return;
    if (playing) {
      if (audioRef.current) { try { audioRef.current.pause(); } catch {} }
      if (playRafRef.current) { cancelAnimationFrame(playRafRef.current); playRafRef.current = 0; }
      setPlaying(false);
      return;
    }
    try {
      let audio = audioRef.current;
      if (!audio) {
        audio = new Audio(voice.url);
        audioRef.current = audio;
        audio.onended = () => {
          setPlaying(false);
          const bars = barsRef.current;
          if (bars) bars.querySelectorAll('.ci-waveform__bar').forEach((b) => b.classList.remove('is-played'));
          if (timeRef.current) timeRef.current.textContent = formatTime(voice.seconds);
        };
      }
      void audio.play().catch(() => setPlaying(false));
      setPlaying(true);
      const bars = barsRef.current ? Array.from(barsRef.current.querySelectorAll('.ci-waveform__bar')) : [];
      const total = bars.length;
      const started = performance.now();
      const dur = Math.max(1, voice.seconds) * 1000;
      const step = (ts: number) => {
        const p = Math.min(1, (ts - started) / dur);
        const n = Math.round(total * p);
        bars.forEach((b, i) => b.classList.toggle('is-played', i < n));
        if (timeRef.current) timeRef.current.textContent = formatTime(voice.seconds * (1 - p));
        if (p < 1 && audioRef.current && !audioRef.current.paused) {
          playRafRef.current = requestAnimationFrame(step);
        }
      };
      playRafRef.current = requestAnimationFrame(step);
    } catch {
      setPlaying(false);
    }
  };

  const sendVoice = () => {
    if (!voice) { resetToIdle(); return; }
    window.dispatchEvent(new CustomEvent('tg-send-voice', {
      detail: {
        seconds: voice.seconds,
        blob: voice.blob,
        mimeType: voice.mimeType,
        waveform: voice.waveform,
        url: voice.url,
      },
    }));
    resetToIdle();
  };

  const heights = seededHeights(BAR_COUNT, recSeed);

  const attachItems = [
    { id: 'gallery', label: t(S.ATTACH_GALLERY), icon: <Icon d={P_GALLERY} />, onSelect: () => attachKind('gallery') },
    { id: 'file', label: t(S.ATTACH_FILE), icon: <Icon d={P_FILE} />, onSelect: () => attachKind('file') },
    { id: 'camera', label: t(S.ATTACH_CAMERA), icon: <Icon d={P_CAMERA} />, disabled: true },
    { id: 'location', label: t(S.ATTACH_LOCATION), icon: <Icon d={P_LOCATION} />, disabled: true },
    { id: 'more', label: t(S.ATTACH_MORE), icon: <Icon d={P_MORE} />, disabled: true },
  ];

  if (mode === 'recording') {
    return (
      <div class="ci-root">
        <div class="chat-input chat-input--recording">
          <button type="button" class="ci-cancel-btn" aria-label={t(S.VOICE_CANCEL)} onClick={() => finishRecording(false)}><Icon d={P_CLOSE} size={15} /></button>
          <div class="ci-waveform">
            <div class="ci-waveform__bars" ref={(el: HTMLDivElement | null) => { barsRef.current = el; }}>
              {heights.map((hb, i) => (
                <span class={'ci-waveform__bar' + (i >= heights.length - 10 ? ' is-live' : '')} style={`height:${hb}%`} />
              ))}
            </div>
            <span class="ci-waveform__time" ref={(el: HTMLSpanElement | null) => { timeRef.current = el; }}>0:00</span>
          </div>
          <button type="button" class="ci-action-btn" data-state="recording" aria-label={t(S.VOICE_STOP)} onClick={() => finishRecording(true)}><Icon d={P_MIC} size={19} /></button>
        </div>
      </div>
    );
  }

  if (mode === 'ready' && voice) {
    return (
      <div class="ci-root">
        <div class="chat-input chat-input--voice-ready">
          <button type="button" class="ci-play-btn" aria-label={playing ? t(S.VOICE_PAUSE) : t(S.VOICE_PLAY)} onClick={togglePlay}>
            {playing ? <Icon d={P_PAUSE} size={15} /> : <Icon d={P_PLAY} size={15} />}
          </button>
          <div class="ci-waveform">
            <div class="ci-waveform__bars" ref={(el: HTMLDivElement | null) => { barsRef.current = el; }}>
              {heights.map((hb) => (
                <span class="ci-waveform__bar" style={`height:${hb}%`} />
              ))}
            </div>
            <span class="ci-waveform__time" ref={(el: HTMLSpanElement | null) => { timeRef.current = el; }}>{formatTime(voice.seconds)}</span>
          </div>
          <button type="button" class="ci-cancel-btn" aria-label={t(S.VOICE_DELETE)} onClick={resetToIdle}><Icon d={P_CLOSE} size={15} /></button>
          <button type="button" class="ci-action-btn" data-state="active" aria-label={t(S.VOICE_SEND)} onClick={sendVoice}><Icon d={P_SEND} size={19} /></button>
        </div>
      </div>
    );
  }

  const sendState = hasText || picked.length ? 'active' : 'inactive';
  return (
    <div class="ci-root">
      {dragging ? <div class="ci-dropzone">{t(S.ATTACH_DROP)}</div> : null}
      <input ref={(el: HTMLInputElement | null) => { galleryInputRef.current = el; }} class="ci-file" type="file" accept="image/*,video/*" multiple onChange={(e: any) => { addFiles(e.target.files); e.target.value = ''; }} />
      <input ref={(el: HTMLInputElement | null) => { fileInputRef.current = el; }} class="ci-file" type="file" multiple onChange={(e: any) => { addFiles(e.target.files); e.target.value = ''; }} />
      {picked.length ? (
        <div class="ci-preview" data-role="preview">
          {picked.map((item) => (
            <div class="ci-preview__item" key={item.id}>
              {item.kind === 'video'
                ? <video class="ci-preview__thumb" src={item.url} muted playsinline preload="metadata" />
                : <img class="ci-preview__thumb" src={item.url} alt="" />}
              <button type="button" class="ci-preview__remove" aria-label={t(S.ATTACH_REMOVE)} onClick={() => removePicked(item.id)}>×</button>
            </div>
          ))}
          <button type="button" class="ci-preview__send" aria-label={t(S.ATTACH_SEND)} onClick={sendPicked}>{picked.length}</button>
        </div>
      ) : null}
      <FloatingMenu
        open={menuOpen}
        anchorRef={attachRef}
        items={attachItems}
        onClose={() => setMenuOpen(false)}
        placement="top"
        align="start"
        offset={8}
        width={220}
        ariaLabel={t(S.ATTACH_FILE)}
      />
      <div class="chat-input chat-input--standard" data-role="bar">
        <button
          type="button"
          class="ci-icon-btn"
          aria-label="Attach"
          aria-haspopup="menu"
          aria-expanded={menuOpen ? 'true' : 'false'}
          ref={(el: HTMLButtonElement | null) => { attachRef.current = el; }}
          onClick={() => setMenuOpen((v) => !v)}
        ><Icon d={P_ATTACH} size={21} /></button>
        <div class="ci-field">
          <div
            id="tg-msg-input"
            class="ci-field__text"
            contentEditable="true"
            data-placeholder={placeholder || t(S.CHAT_PLACEHOLDER)}
            ref={(el: HTMLDivElement | null) => { editRef.current = el; }}
            onInput={onEditInput}
            onKeyDown={(e: any) => {
              if (e.key === 'Enter' && !e.shiftKey && !composing && !(e as any).isComposing) { e.preventDefault(); doSend(); }
            }}
            onCompositionStart={() => setComposing(true)}
            onCompositionEnd={() => setComposing(false)}
            onBlur={emitTypingStop}
          />
          <button type="button" class="ci-emoji-btn" id="tg-emoji-btn" title={t(S.EMOJI_TITLE)} aria-label="Emoji" onClick={onEmojiToggle}><Icon d={P_SMILEY} /></button>
        </div>
        <button
          type="button"
          id="tg-send-msg-btn"
          class="ci-action-btn"
          data-role="action"
          data-state={sendState}
          aria-label={hasText || picked.length ? 'Send message' : t(S.VOICE_RECORD)}
          onClick={() => { if (picked.length) sendPicked(); else if (hasText) doSend(); else void startRecording(); }}
        >
          <Icon d={hasText || picked.length ? P_SEND : P_MIC} size={19} />
        </button>
      </div>
    </div>
  );
}
