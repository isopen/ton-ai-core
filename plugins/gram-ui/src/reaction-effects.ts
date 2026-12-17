export const REACTION_HOVER_EFFECTS = ['spring', 'bubble', 'morph', 'popcorn', 'wave', 'gooey', 'molecules'] as const;

export type ReactionHoverEffect = typeof REACTION_HOVER_EFFECTS[number];
export type ReactionHoverEffectSetting = 'random' | ReactionHoverEffect;

export const DEFAULT_REACTION_HOVER_EFFECT: ReactionHoverEffectSetting = 'random';

export function normalizeReactionHoverEffect(value: unknown): ReactionHoverEffectSetting {
  if (value === 'random') return 'random';
  if (typeof value === 'string' && (REACTION_HOVER_EFFECTS as readonly string[]).includes(value)) {
    return value as ReactionHoverEffect;
  }
  return DEFAULT_REACTION_HOVER_EFFECT;
}

export function resolveReactionHoverEffect(value: unknown, random: () => number = Math.random): ReactionHoverEffect {
  const setting = normalizeReactionHoverEffect(value);
  if (setting !== 'random') return setting;
  const raw = Number(typeof random === 'function' ? random() : 0);
  const safe = Number.isFinite(raw) ? Math.min(0.999999999, Math.max(0, raw)) : 0;
  return REACTION_HOVER_EFFECTS[Math.floor(safe * REACTION_HOVER_EFFECTS.length)];
}
