import { h, Fragment } from '@ton-ai/atom/jsx-runtime';
import { useEffect, useRef } from '@ton-ai/atom/hooks';
import { t, S } from '@ton-ai/gram-lang';
import { EmojiPicker } from './emoji-picker.js';
import { AnimatedEmoji } from './emoji-text.js';
import { getEmojiAlt } from './emoji-store.js';
import { reactionKey } from '../reaction-utils.js';
import { PreviewStrip, type PreviewStripHandle } from '../primitives/preview-strip.js';
import type { ReactionHoverEffect } from '../reaction-effects.js';
import type { MessageReaction } from '../types.js';

export interface ReactionPickInfo {
  key: string;
  adding: boolean;
  emoji?: string;
  documentId?: string;
  url?: string;
}

interface AllowedReactionOption {
  key: string;
  emoji?: string;
  documentId?: string;
}

const MAX_FX_SLOTS = 9;
const PARTICLES_PER_SLOT = 9;
const PARTICLE_COLORS = ['#5eead4', '#60a5fa', '#a78bfa', '#f472b6', '#facc15', '#fb7185'];
let gooeyFilterSeq = 0;

function moleculeParticleStyle(slot: number, particle: number): string {
  const angle = (particle / PARTICLES_PER_SLOT) * Math.PI * 2 + slot * 0.73;
  const dist = 15 + ((particle * 7 + slot * 5) % 12);
  const midAngle = angle + 0.9;
  const midDist = dist * 0.52;
  const x = Math.round(Math.cos(angle) * dist);
  const y = Math.round(Math.sin(angle) * dist);
  const mx = Math.round(Math.cos(midAngle) * midDist);
  const my = Math.round(Math.sin(midAngle) * midDist);
  const color = PARTICLE_COLORS[(particle + slot) % PARTICLE_COLORS.length];
  return `--rx-px:${x}px;--rx-py:${y}px;--rx-mx:${mx}px;--rx-my:${my}px;--rx-pc:${color};--rx-pd:${particle * 12}ms;`;
}

export function reactionDocUrl(documentUrls: Record<string, string> | undefined, docId: string): string {
  const urls = documentUrls || {};
  return urls['emojipack-' + docId] || urls['emoji-' + docId] || urls[docId] || '';
}

function ReactionOptionEmoji({
  opt,
  documentUrls,
  documentSources,
}: {
  opt: AllowedReactionOption;
  documentUrls: Record<string, string>;
  documentSources?: Record<number | string, string>;
}) {
  const docId = opt.documentId;
  const url = docId ? reactionDocUrl(documentUrls, docId) : '';
  if (!docId) return <Fragment>{opt.emoji}</Fragment>;
  return (
    <AnimatedEmoji
      docId={docId}
      url={url}
      alt={opt.emoji || ''}
      size={18}
      fontScaled={true}
      documentSources={documentSources}
    />
  );
}

function RestrictedReactionStrip({
  options,
  reactions,
  documentUrls,
  documentSources,
  onPick,
  onClose,
  className,
  effect,
  closing = false,
}: {
  options: AllowedReactionOption[];
  reactions: MessageReaction[];
  documentUrls: Record<string, string>;
  documentSources?: Record<number | string, string>;
  onPick: (info: ReactionPickInfo) => void;
  onClose: () => void;
  className: string;
  effect: ReactionHoverEffect;
  closing?: boolean;
}) {
  const stripRef = useRef<PreviewStripHandle | null>(null);
  const filterIdRef = useRef<string>('');
  if (!filterIdRef.current) filterIdRef.current = 'tgui-rx-gooey-' + (++gooeyFilterSeq);
  const optionsKey = options.map((opt) => opt.key).join('\u0001');
  useEffect(() => {
    const scroller = stripRef.current?.getScroller();
    if (!scroller) return;
    scroller.scrollTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
  }, [optionsKey]);
  const ordered = options.slice().reverse();
  const fxOptions = options.slice(0, MAX_FX_SLOTS);
  const filterId = filterIdRef.current;
  return (
    <div class={'tgui-rx-effect tgui-rx-effect_' + effect + (closing ? ' tgui-rx-effect_close' : '')} data-reaction-effect={effect} data-reaction-closing={closing ? 'true' : undefined}>
      {effect === 'gooey' ? (
        <Fragment>
          <svg class="tgui-rx-gooey-svg" width="0" height="0" aria-hidden="true" focusable="false">
            <defs>
              <filter id={filterId} x="-50%" y="-50%" width="200%" height="200%" color-interpolation-filters="sRGB">
                <feGaussianBlur in="SourceGraphic" stdDeviation="3.2" result="blur" />
                <feColorMatrix in="blur" mode="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 24 -10" result="goo" />
                <feComposite in="SourceGraphic" in2="goo" operator="atop" />
              </filter>
            </defs>
          </svg>
          <div class="tgui-rx-gooey-bg" aria-hidden="true" style={`filter:url(#${filterId}) drop-shadow(0 6px 16px rgba(0,0,0,0.24));`} />
        </Fragment>
      ) : null}
      <PreviewStrip
        as="div"
        orientation="vertical"
        className={'tgui-reaction-allowed' + (className ? ' ' + className : '')}
        ariaLabel={t(S.MESSAGE_REACTIONS)}
        controllerRef={stripRef}
        attrs={{ role: 'group' }}
      >
        {ordered.map((opt, idx) => {
          const slot = ordered.length - 1 - idx;
          const docId = opt.documentId;
          const url = docId ? reactionDocUrl(documentUrls, docId) : '';
          const existing = reactions.find((r) => reactionKey(r) === opt.key);
          return (
            <button
              key={opt.key}
              type="button"
              class="tgui-reaction"
              aria-label={opt.emoji || t(S.MESSAGE_REACTIONS)}
              style={`--rx-i:${slot};--rx-rot:${slot % 2 === 0 ? 12 : -12}deg;--rx-dir:${slot % 2 === 0 ? 1 : -1};`}
              onClick={() => {
                onPick({
                  key: opt.key,
                  adding: !existing?.chosen,
                  emoji: opt.emoji || '',
                  documentId: docId,
                  url,
                });
                onClose();
              }}
            >
              <span class="tgui-reaction__emoji">
                <ReactionOptionEmoji opt={opt} documentUrls={documentUrls} documentSources={documentSources} />
              </span>
            </button>
          );
        })}
      </PreviewStrip>
      {effect === 'morph' ? (
        <div class="tgui-rx-morph-clones" aria-hidden="true">
          {fxOptions.map((opt, slot) => (
            <span key={'morph-' + opt.key} class="tgui-rx-morph-clone" style={`--rx-i:${slot};`}>
              <span class="tgui-reaction__emoji">
                <ReactionOptionEmoji opt={opt} documentUrls={documentUrls} documentSources={documentSources} />
              </span>
            </span>
          ))}
        </div>
      ) : null}
      {effect === 'molecules' ? (
        <div class="tgui-rx-molecules" aria-hidden="true">
          {fxOptions.map((opt, slot) => (
            <span
              key={'molecule-' + opt.key}
              class="tgui-rx-molecule-slot"
              style={`--rx-slot:${slot};bottom:${7 + slot * 34}px;`}
            >
              <span class="tgui-rx-nucleus" />
              {Array.from({ length: PARTICLES_PER_SLOT }, (_, particle) => (
                <span
                  key={particle}
                  class="tgui-rx-particle"
                  style={moleculeParticleStyle(slot, particle)}
                />
              ))}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function ReactionPickerPanel({
  reactions,
  documentUrls,
  documentSources,
  allowedEmojis,
  allowedCustomEmojis,
  allowCustom,
  onPick,
  onClose,
  className = '',
  effect = 'spring',
  closing = false,
}: {
  reactions: MessageReaction[];
  documentUrls: Record<string, string>;
  documentSources?: Record<number | string, string>;
  allowedEmojis?: string[];
  allowedCustomEmojis?: string[];
  allowCustom?: boolean;
  onPick: (info: ReactionPickInfo) => void;
  onClose: () => void;
  className?: string;
  effect?: ReactionHoverEffect;
  closing?: boolean;
}) {
  const allowedStandard = Array.isArray(allowedEmojis) ? allowedEmojis : null;
  const allowedCustom = Array.isArray(allowedCustomEmojis) ? allowedCustomEmojis : null;
  const restricted = allowedStandard !== null || allowedCustom !== null;

  if (restricted) {
    const rawOptions: AllowedReactionOption[] = [
      ...(allowedStandard || []).map((emoji) => ({ key: emoji, emoji })),
      ...(allowedCustom || []).flatMap((documentId) => {
        const emoji = getEmojiAlt(documentId) || '';
        if (allowCustom === false) return emoji ? [{ key: emoji, emoji }] : [];
        return [{ key: 'custom:' + documentId, documentId, emoji }];
      }),
    ];
    const seenKeys = new Set<string>();
    const options = rawOptions.filter((opt) => {
      if (!opt.key || seenKeys.has(opt.key)) return false;
      seenKeys.add(opt.key);
      return true;
    });
    return (
      <RestrictedReactionStrip
        options={options}
        reactions={reactions}
        documentUrls={documentUrls}
        documentSources={documentSources}
        onPick={onPick}
        onClose={onClose}
        className={className}
        effect={effect}
        closing={closing}
      />
    );
  }

  return (
    <EmojiPicker
      mode="reaction"
      recentKey="tg-recent-reactions"
      documentUrls={documentUrls}
      documentSources={documentSources}
      className={className}
      onPick={(emoji: string, docId?: string) => {
        if (!emoji && !docId) return;
        if (docId && allowCustom === false) {
          if (!emoji) return;
          const existing = reactions.find((r) => reactionKey(r) === emoji);
          onPick({ key: emoji, adding: !existing?.chosen, emoji });
          return;
        }
        const key = docId ? 'custom:' + docId : emoji;
        const existing = reactions.find((r) => reactionKey(r) === key);
        const url = docId ? reactionDocUrl(documentUrls, docId) : '';
        onPick({
          key,
          adding: !existing?.chosen,
          emoji: emoji || (docId ? (getEmojiAlt(docId) || '') : ''),
          documentId: docId,
          url,
        });
      }}
      onClose={onClose}
    />
  );
}
