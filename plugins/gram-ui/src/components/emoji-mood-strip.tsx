import { h } from '@ton-ai/atom/jsx-runtime';
import { useEffect, useRef, useState } from '@ton-ai/atom/hooks';
import { PreviewStrip, type PreviewStripHandle } from '../primitives/preview-strip.js';
import { ensureEmojiGroups, getEmojiGroups, subscribeEmojiGroups, type EmojiGroupInfo } from './picker-store.js';

export interface EmojiMoodEntry {
  key: string;
  glyph: string;
  title: string;
  emoticons: string[];
  q: string;
}

export interface EmojiMoodStripHandle {
  reset: () => void;
  getScroller: () => HTMLElement | null;
}

export interface EmojiMoodStripProps {
  activeKey?: string;
  ariaLabel: string;
  onPick: (entry: EmojiMoodEntry, active: boolean) => void;
  onScrolledChange?: (scrolled: boolean) => void;
  controllerRef?: { current: EmojiMoodStripHandle | null };
  className?: string;
  wheel?: boolean;
  drag?: boolean;
  fallback?: Array<{ glyph: string; q: string }>;
}

export const FALLBACK_EMOJI_MOODS: Array<{ glyph: string; q: string }> = [
  { glyph: '❤️', q: 'heart' },
  { glyph: '👍', q: 'like' },
  { glyph: '👎', q: 'dislike' },
  { glyph: '🎉', q: 'party' },
  { glyph: '👋', q: 'wave' },
  { glyph: '😀', q: 'happy' },
];

export function buildEmojiMoodEntries(groups: EmojiGroupInfo[] | null, fallback: Array<{ glyph: string; q: string }> = FALLBACK_EMOJI_MOODS): EmojiMoodEntry[] {
  if (groups && groups.length > 0) {
    return groups.map((group, index) => ({
      key: 'group-' + index,
      glyph: group.emoticons[0] || '',
      title: group.title || group.emoticons[0] || '',
      emoticons: group.emoticons,
      q: group.emoticons[0] || '',
    })).filter((entry) => !!entry.glyph);
  }
  return fallback.map((entry) => ({
    key: 'quick-' + entry.q,
    glyph: entry.glyph,
    title: entry.q,
    emoticons: [],
    q: entry.q,
  }));
}

export function useEmojiMoodEntries(fallback?: Array<{ glyph: string; q: string }>): EmojiMoodEntry[] {
  const [, setVersion] = useState(0);
  useEffect(() => {
    ensureEmojiGroups();
    return subscribeEmojiGroups(() => setVersion((v) => v + 1));
  }, []);
  return buildEmojiMoodEntries(getEmojiGroups(), fallback);
}

export function EmojiMoodStrip({ activeKey = '', ariaLabel, onPick, onScrolledChange, controllerRef, className = '', wheel = true, drag = true, fallback }: EmojiMoodStripProps) {
  const entries = useEmojiMoodEntries(fallback);
  const stripRef = useRef<PreviewStripHandle | null>(null);
  const handleRef = useRef<EmojiMoodStripHandle | null>(null);
  const scrolledRef = useRef(false);
  const onScrolledChangeRef = useRef(onScrolledChange);
  onScrolledChangeRef.current = onScrolledChange;
  const reportScrolled = (scroller: HTMLElement) => {
    const next = scroller.scrollLeft > 0;
    if (next === scrolledRef.current) return;
    scrolledRef.current = next;
    onScrolledChangeRef.current?.(next);
  };
  if (!handleRef.current) {
    handleRef.current = {
      reset: () => {
        stripRef.current?.reset();
        if (scrolledRef.current) {
          scrolledRef.current = false;
          onScrolledChangeRef.current?.(false);
        }
      },
      getScroller: () => stripRef.current?.getScroller() || null,
    };
  }
  if (controllerRef) controllerRef.current = handleRef.current;
  useEffect(() => {
    if (!controllerRef) return;
    return () => {
      if (controllerRef.current === handleRef.current) controllerRef.current = null;
    };
  }, [controllerRef]);
  return (
    <PreviewStrip
      as="nav"
      className={'picker-quick-row' + (className ? ' ' + className : '')}
      ariaLabel={ariaLabel}
      wheel={wheel}
      drag={drag}
      controllerRef={stripRef}
      onScroll={reportScrolled}
    >
      {entries.map((entry) => {
        const active = activeKey === entry.key;
        return (
          <button
            key={entry.key}
            type="button"
            data-mood-key={entry.key}
            class={'picker-quick-btn' + (active ? ' active' : '')}
            title={entry.title}
            aria-label={entry.title}
            aria-pressed={active ? 'true' : 'false'}
            onClick={() => onPick(entry, active)}
          >{entry.glyph}</button>
        );
      })}
    </PreviewStrip>
  );
}
