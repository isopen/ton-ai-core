import { h } from '@ton-ai/atom/jsx-runtime';
import { createContext, useContext } from '@ton-ai/atom/context';
import { useMemo } from '@ton-ai/atom/hooks';
import { useApp } from './app-context.js';

export interface ContentFeatures {
  emoji: boolean;
  standardEmoji: boolean;
  customEmoji: boolean;
  animatedEmoji: boolean;
  markdown: boolean;
  keyboards: boolean;
  reactions: boolean;
}

export const DEFAULT_CONTENT_FEATURES: ContentFeatures = {
  emoji: true,
  standardEmoji: true,
  customEmoji: true,
  animatedEmoji: true,
  markdown: true,
  keyboards: true,
  reactions: true,
};

export interface EmojiMode {
  enabled: boolean;
  standard: boolean;
  custom: boolean;
  animated: boolean;
}

function boolOr(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

export function normalizeContentFeatures(raw?: Partial<ContentFeatures> | null): ContentFeatures {
  const source = raw && typeof raw === 'object' ? raw : {};
  return {
    emoji: boolOr(source.emoji, DEFAULT_CONTENT_FEATURES.emoji),
    standardEmoji: boolOr(source.standardEmoji, DEFAULT_CONTENT_FEATURES.standardEmoji),
    customEmoji: boolOr(source.customEmoji, DEFAULT_CONTENT_FEATURES.customEmoji),
    animatedEmoji: boolOr(source.animatedEmoji, DEFAULT_CONTENT_FEATURES.animatedEmoji),
    markdown: boolOr(source.markdown, DEFAULT_CONTENT_FEATURES.markdown),
    keyboards: boolOr(source.keyboards, DEFAULT_CONTENT_FEATURES.keyboards),
    reactions: boolOr(source.reactions, DEFAULT_CONTENT_FEATURES.reactions),
  };
}

export function resolveEmojiMode(raw?: Partial<ContentFeatures> | null, animationsEnabled = true): EmojiMode {
  const features = normalizeContentFeatures(raw);
  const enabled = features.emoji;
  return {
    enabled,
    standard: enabled && features.standardEmoji,
    custom: enabled && features.customEmoji,
    animated: enabled && features.animatedEmoji && animationsEnabled !== false,
  };
}

export const ContentFeaturesContext = createContext<ContentFeatures>(DEFAULT_CONTENT_FEATURES);

export function ContentFeaturesProvider({ value, children }: { value?: Partial<ContentFeatures> | null; children?: any }) {
  const normalized = normalizeContentFeatures(value);
  const stable = useMemo(
    () => normalized,
    [normalized.emoji, normalized.standardEmoji, normalized.customEmoji, normalized.animatedEmoji, normalized.markdown, normalized.keyboards, normalized.reactions],
  );
  return h(ContentFeaturesContext.Provider, { value: stable, children }, children);
}

export function useContentFeatures(): ContentFeatures {
  const raw = useContext(ContentFeaturesContext);
  const normalized = normalizeContentFeatures(raw);
  return useMemo(
    () => normalized,
    [normalized.emoji, normalized.standardEmoji, normalized.customEmoji, normalized.animatedEmoji, normalized.markdown, normalized.keyboards, normalized.reactions],
  );
}

export function useEmojiMode(): EmojiMode {
  const features = useContentFeatures();
  const app = useApp();
  return useMemo(
    () => resolveEmojiMode(features, app.animationsEnabled),
    [features.emoji, features.standardEmoji, features.customEmoji, features.animatedEmoji, app.animationsEnabled],
  );
}
