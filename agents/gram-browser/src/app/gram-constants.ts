import { S } from '@ton-ai/gram-lang';

export function genId(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let result = '';
  for (let i = 0; i < 16; i++) result += chars.charAt(Math.floor(Math.random() * chars.length));
  return result;
}

export const TYPING_TIMEOUT = 10000;
export const MESSAGE_CACHE_PREFIX = 'messages_';
export const DIALOG_CACHE_KEY = 'dialogs:v2';
export const STORIES_CACHE_KEY = 'stories:v2';
export const EMOJI_PACK_MAP_KEY = 'emojiPackMap:v2';
export const ANIM_SET_CACHE_KEY = 'emojiAnimSet:v1';
export const ORPHANED_KEY = 'tg_orphaned_dialogs';
export const ORPHAN_MAX = 50;
export const ORPHAN_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const LANG_CACHE_VERSION = 'v3';

export const ACTION_KEYS: Record<string, string> = {
  'sendMessageTypingAction': S.ACTION_TYPING,
  'sendMessageUploadPhotoAction': S.ACTION_SENDING_PHOTO,
  'sendMessageRecordVideoAction': S.ACTION_RECORDING_VIDEO,
  'sendMessageUploadVideoAction': S.ACTION_SENDING_VIDEO,
  'sendMessageRecordAudioAction': S.ACTION_RECORDING_AUDIO,
  'sendMessageUploadAudioAction': S.ACTION_SENDING_AUDIO,
  'sendMessageUploadDocumentAction': S.ACTION_SENDING_FILE,
  'sendMessageGeoLocationAction': S.ACTION_SENDING_LOCATION,
  'sendMessageChooseStickerAction': S.ACTION_CHOOSING_STICKER,
  'sendMessageGamePlayAction': S.ACTION_PLAYING_GAME,
  'sendMessageRecordRoundAction': S.ACTION_RECORDING_ROUND,
  'sendMessageUploadRoundAction': S.ACTION_SENDING_ROUND,
};

export { LANG_CODE_MAP, REVERSE_LANG_CODE_MAP } from '@ton-ai/gram-lang';
