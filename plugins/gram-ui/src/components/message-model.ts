import { t, S } from '@ton-ai/gram-lang';
import { getMediaType, isAnimatedMedia, isVoiceMessage, mediaFallbackText } from '../utils.js';
import { giftOfMessage, giftComment, isGiftCollection } from './gift-card.js';
import type { MessageDeliveryStatus } from './message-shell.js';

export type MessageContentKind =
  | 'gift'
  | 'giftService'
  | 'local'
  | 'sticker'
  | 'dice'
  | 'poll'
  | 'photo'
  | 'animation'
  | 'video'
  | 'voice'
  | 'geo'
  | 'webpage'
  | 'album'
  | 'text';

export interface MessageContentDescriptor {
  kind: MessageContentKind;
  mediaType: string;
  text: string;
  unsupported: boolean;
  gift?: any;
  giftComment?: string;
}

export const GIFT_ACTION_PREFIXES = ['messageActionGift', 'messageActionStarGift'];

export function isGiftMessage(action: any): boolean {
  if (!action || typeof action !== 'object') return false;
  const type = action._ || '';
  return GIFT_ACTION_PREFIXES.some((p) => type.startsWith(p));
}

export function isUrlMessage(m: any): boolean {
  if (getMediaType(m?.media) === 'webpage') return true;
  if (!m?.message) return false;
  return /^https?:\/\/\S+$/i.test(m.message.trim());
}

export function fwdFromLabel(fwd: any): string {
  if (!fwd) return '';
  if (fwd.from_name) return String(fwd.from_name);
  if (fwd.post_author) return String(fwd.post_author);
  const fid = fwd.from_id;
  if (fid?._ === 'peerChannel') return 'channel';
  if (fid?._ === 'peerChat') return 'chat';
  if (fid?._ === 'peerUser' && fid.user_id != null) return 'user';
  return 'hidden author';
}

export function msgStatus(m: any, readOutboxMaxId?: number, outOverride?: boolean): MessageDeliveryStatus {
  const out = outOverride ?? m.out;
  if (!out) return 'sent';
  if (Number(m.id) <= 0) return 'pending';
  if (readOutboxMaxId != null && Number(m.id) <= readOutboxMaxId) return 'read';
  return 'sent';
}

export function effectiveOut(m: any, selfPeer?: boolean): boolean {
  return selfPeer ? true : !!m.out;
}

export function resolveMessageContent(m: any): MessageContentDescriptor {
  const mediaType = getMediaType(m?.media);
  const fallbackText = () => m?.message || mediaFallbackText(m?.media, t(S.FILE_DEFAULT));

  if (isGiftMessage(m?.action)) {
    const gift = giftOfMessage(m);
    if (gift) {
      return {
        kind: 'gift',
        mediaType,
        text: fallbackText(),
        unsupported: false,
        gift,
        giftComment: giftComment(m.action),
      };
    }
    return { kind: 'giftService', mediaType, text: '', unsupported: false };
  }

  if (m?.localMedia) {
    return { kind: 'local', mediaType, text: fallbackText(), unsupported: false };
  }

  if (mediaType === 'sticker') return { kind: 'sticker', mediaType, text: fallbackText(), unsupported: false };
  if (mediaType === 'dice') return { kind: 'dice', mediaType, text: fallbackText(), unsupported: false };
  if (mediaType === 'poll') return { kind: 'poll', mediaType, text: fallbackText(), unsupported: false };
  if (mediaType === 'photo' || mediaType === 'image') return { kind: 'photo', mediaType, text: fallbackText(), unsupported: false };
  if (mediaType === 'video' && isAnimatedMedia(m.media)) return { kind: 'animation', mediaType, text: fallbackText(), unsupported: false };
  if (mediaType === 'video') return { kind: 'video', mediaType, text: fallbackText(), unsupported: false };
  if (mediaType === 'audio' && isVoiceMessage(m.media)) return { kind: 'voice', mediaType, text: fallbackText(), unsupported: false };
  if (mediaType === 'geo') return { kind: 'geo', mediaType, text: fallbackText(), unsupported: false };

  if (isUrlMessage(m)) {
    const gift = giftOfMessage(m);
    if (gift && !isGiftCollection(m)) {
      return {
        kind: 'gift',
        mediaType,
        text: fallbackText(),
        unsupported: false,
        gift,
        giftComment: giftComment(m.action),
      };
    }
    return { kind: 'webpage', mediaType, text: fallbackText(), unsupported: false };
  }

  const text = fallbackText();
  const fileName = m?.media?.document?.file_name || '';
  const showUnsupported = !m?.richMessage && !(m?.message || '').trim() && (mediaType === 'unknown' || ((mediaType === 'audio' || mediaType === 'document') && !fileName));
  return {
    kind: 'text',
    mediaType,
    text: showUnsupported ? t(S.MESSAGE_UNSUPPORTED) : text,
    unsupported: showUnsupported,
  };
}
