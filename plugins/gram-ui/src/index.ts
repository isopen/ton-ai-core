export { TelegramUI } from './telegram-ui.js';
export type { TelegramUICallbacks, CustomEmojiEntity } from './telegram-ui.js';
export type { PeerInfo, Dialog, DialogFilterInfo, ArchiveFolder, Message, MessageReplies, MessageReplyPeer, AppState, ImageSpec, ImageSource, ImageProps, ForumTopic, SelectedTopic, LocalMediaItem, LocalMediaState, MessageReaction, PeerReactionConfig } from './types.js';
export type { ContentFeatures, EmojiMode } from './content-config.js';
export { DEFAULT_CONTENT_FEATURES, normalizeContentFeatures, resolveEmojiMode, ContentFeaturesContext, ContentFeaturesProvider, useContentFeatures, useEmojiMode } from './content-config.js';
export type { ReactionHoverEffect, ReactionHoverEffectSetting } from './reaction-effects.js';
export { REACTION_HOVER_EFFECTS, DEFAULT_REACTION_HOVER_EFFECT, normalizeReactionHoverEffect, resolveReactionHoverEffect } from './reaction-effects.js';
export type { TguiImageProps } from './types.js';
export { Image } from './primitives/image.js';
export { CodeBlock, codeBlockLangClass } from './primitives/code-block.js';
export type { CodeBlockProps } from './primitives/code-block.js';
export { IconButton } from './primitives/icon-button.js';
export { Tabs } from './primitives/tabs.js';
export type { TabsItem, TabsProps, TabsVariant } from './primitives/tabs.js';
export { MediaCollage } from './components/media-collage.js';
export type { MediaCollageItem } from './components/media-collage.js';
export { MediaViewer } from './components/media-viewer.js';
export { collectCustomIds } from './components/rich-message.js';
export { getEmojiAlt, matchEmojiRuns, isEmojiAtTextOffset } from './components/emoji-store.js';
export { TgsPlayer } from './components/tgs-player.js';
export { FpsMeter } from './components/fps-meter.js';
export { startFpsLogging } from './utils/fps-log.js';
export { buildPeerBlurThumb, isVoiceMessage, dialogFilterLabel, dialogMatchesFilter, filterDialogsForFolder } from './utils.js';
export { encodeWaveformBytes, decodeWaveformBytes, buildWaveformBars } from './components/voice-format.js';
export { VoiceBubble } from './components/voice-bubble.js';
export type { VoiceBubbleProps } from './components/voice-bubble.js';
export { EmojiMoodStrip, useEmojiMoodEntries, buildEmojiMoodEntries, FALLBACK_EMOJI_MOODS } from './components/emoji-mood-strip.js';
export type { EmojiMoodEntry, EmojiMoodStripHandle, EmojiMoodStripProps } from './components/emoji-mood-strip.js';
export { PreviewStrip } from './primitives/preview-strip.js';
export type { PreviewStripHandle, PreviewStripProps } from './primitives/preview-strip.js';
export { peerKeyOf, findChatWallpaper, wallpaperIdentity, wallpaperUrlKey, isPatternWallpaper, wallpaperPhotoDoc, wallpaperThumbType, wallpaperInlineThumb, wallpaperThumbUrlKey, wallColorToCss, wallpaperSettingsColors, wallpaperGradient, wallpaperRotation, wallpaperFlowValue, wallpaperFlowProps, wallpaperPatternOpacity, wallpaperIntensityOf, wallpaperRender, wallpaperDownloadPlan } from './utils.js';
export { storiesFromAllStories, storyItemFromRaw, isEntryUnseen, firstUnseenIndex, entryByKey, dialogStoryInfo, resolveNext, resolvePrev, clampStoryViewer, storyMediaKind, storyPhotoUrl, storyLargePhotoUrl, storyThumbPhotoUrl, storyThumbSizeType, storyVideoDuration, storyKey, storyVideoDocuments, guessVideoCodec, orderStoryVideoDocuments } from './components/stories-utils.js';
export { sniffMp4VideoCodec } from './components/video-codec.js';
export { VideoPlayer } from './components/video-player.js';
export type { VideoPlayerProps } from './components/video-player.js';
export { VideoPreview } from './components/video-preview.js';
export type { VideoPreviewProps } from './components/video-preview.js';
export type { StoryMediaKind, DialogStoryRing } from './components/stories-utils.js';
export type { PeerStories, StoryItemView, StoryViewerState } from './types.js';
export { requestPhoto, requestDocument, requestDocumentThumb, photoAvailability, bestSourceUrl, retainPhotoBlobUrl, releasePhotoBlobUrl } from './components/media-source.js';
export { runLocalInteractionFx } from './components/emoji-burst.js';
export type { PhotoDownloadNeed, PhotoRequestOptions, DocumentRequestOptions, PhotoAvailability } from './components/media-source.js';
export { QrCode, QrCodeDefaults, QrCodeLimits } from './primitives/qr-code.js';
export type { QrCodeProps } from './primitives/qr-code.js';
export {
  QR_DEFAULTS,
  QR_LIMITS,
  validateQrValue,
  validateQrOptions,
  clampQrOptions,
  isValidHex,
  isValidTgUrl,
  isValidColor,
  hexToBase64Url,
  makeQrUrl,
  isValidTokenHex,
  generateQrDataUrl,
  generateQrToCanvas,
  generateQrSvgString,
  generateQrToOffscreen,
  getQrModule,
  preloadQrModule,
  scheduleQrPreload,
  getThemedQrColors,
  getCurrentTheme,
} from './utils/qr.js';
export type { QrOptions, QrValidatedOptions, QrErrorCorrectionLevel } from './utils/qr.js';

export { MessageShell, MessageMeta, MessageBubbleSurface, messageBubbleClass } from './components/message-shell.js';
export type { MessageShellProps, MessageShellLayout, MessageShellBubbleOptions, MessageReactionConfig, MessageCommentsConfig, MessageInteractions } from './components/message-shell.js';
export { MessageView, registerMessageContentRenderer, resolveMessageContentRenderer } from './components/message-view.js';
export type { MessageViewProps, MessageContentRenderer, MessageContentRendererProps, MessageRenderContext } from './components/message-view.js';
export { resolveMessageContent } from './components/message-model.js';
export type { MessageContentDescriptor, MessageContentKind } from './components/message-model.js';
export { MessageFooter } from './components/message-footer.js';
export { hasFormattingEntities } from './components/tmd-view.js';
export { reactionKey, parseReactionKey, toggleReactionList, chosenReactionKeys, reactionListsEqual, customReactionDocIds, PAID_REACTION_KEY } from './reaction-utils.js';
export type { ParsedReactionKey } from './reaction-utils.js';
export { notifyReactionFx } from './reaction-fx.js';
export type { ReactionFxDetail } from './reaction-fx.js';
export { QUICK_REACTION_EMOJIS, POPULAR_REACTION_EMOJIS } from './reaction-constants.js';
