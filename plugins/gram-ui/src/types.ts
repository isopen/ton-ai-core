import type { LangOption } from '@ton-ai/gram-lang';
import type { ContentFeatures } from './content-config.js';
import type { ReactionHoverEffectSetting } from './reaction-effects.js';

export interface PeerInfo {
    type: 'user' | 'chat' | 'channel';
    id: string;
    accessHash?: string;
    forum?: boolean;
    group?: boolean;
    title?: string;
    firstName?: string;
    lastName?: string;
    username?: string;
    avatarUrl?: string;

    blurUrl?: string;
    photoId?: string;
    photo?: any;
}

export interface Dialog {
    peer: PeerInfo;
    topMessage: number;
    unreadCount: number;
    forum?: boolean;
    lastMsg: string;
    lastMsgEntities?: any[];
    date?: number;
    readInboxMaxId?: number;
    readOutboxMaxId?: number;
    folderId?: number;
    pinned?: boolean;
    muted?: boolean;
    contact?: boolean;
    bot?: boolean;
    group?: boolean;
    broadcast?: boolean;
}

export interface DialogFilterInfo {
    id: number;
    title: string;
    emoticon?: string;
    color?: number;
    contacts?: boolean;
    nonContacts?: boolean;
    groups?: boolean;
    broadcasts?: boolean;
    bots?: boolean;
    excludeMuted?: boolean;
    excludeRead?: boolean;
    excludeArchived?: boolean;
    pinnedPeers?: string[];
    includePeers?: string[];
    excludePeers?: string[];
}

export interface ArchiveFolder {
    folderId: number;
    title?: string;
    topMessage?: number;
    unreadCount: number;
    unreadPeers?: number;
}

export interface StoryItemView {
    id: number;
    date: number;
    expireDate?: number;
    caption?: string;
    entities?: any[];
    media?: any;
    out: boolean;
    pinned: boolean;
    closeFriends: boolean;
    min?: boolean;
    viewsCount?: number;
    sentReaction?: string;
    live?: boolean;
}

export interface PeerStories {
    peer: PeerInfo;
    maxReadId: number;
    mine: boolean;
    hidden?: boolean;
    live?: boolean;
    stories: StoryItemView[];
}

export interface StoryViewerState {
    peerKey: string;
    index: number;
}

export interface Message {
  replyMarkup?: any;

  richMessage?: any;
    id: number;
    fromId: any;
    sender: string;
    date: number;
    edit_date?: number;
    message: string;
    out: boolean;
    peerId: any;
    media?: any;
    action?: any;
    entities?: any[];
    groupedId?: number | string;
    fwdFrom?: any;
    replyToMsgId?: number;
    topicId?: number;

    fwdName?: string;

    fwdPeer?: PeerInfo | null;

    localMedia?: LocalMediaState;

    reactions?: MessageReaction[];
    replies?: MessageReplies;
    views?: number;
}

export interface MessageReplyPeer {
    type: 'user' | 'channel' | 'chat';
    id: string;
    name?: string;
    blurUrl?: string;
}

export interface MessageReplies {
    comments: boolean;
    count: number;
    pts?: number;
    channelId?: string;
    maxId?: number;
    readMaxId?: number;
    recentRepliers?: MessageReplyPeer[];
}

export interface LocalMediaItem {
    id: number;
    url: string;
    kind: 'photo' | 'video' | 'voice';
    width: number;
    height: number;
    duration?: number;
    progress: number;
    failed?: boolean;
}

export interface LocalMediaState {
    items: LocalMediaItem[];
}

export interface ForumTopic {
    id: number;
    title: string;
    iconColor?: number;
    iconEmojiId?: string;
    topMessage: number;
    unreadCount: number;
    date?: number;
    closed?: boolean;
    pinned?: boolean;
}

export interface SelectedTopic {
    peerKey: string;
    topicId: number;
    title: string;
    kind?: 'topic' | 'comments';
    originPeer?: PeerInfo;
    originMessageId?: number;
}

export interface Country {
    iso2: string;
    defaultName: string;
    name?: string;
    phoneCode: string;
    patterns?: string[];
}
export type LangListOption = LangOption;

export interface AppState {
    theme: 'light' | 'dark';
    page: 'auth' | 'dialogs';
    authStep: 'loading' | 'phone' | 'code' | 'password' | 'signup' | 'qr_login';
    phone: string;
    code: string;
    password: string;
    error: string;
    errorVersion: number;
    sessionId: string;
    dialogs: Dialog[];
    archivedDialogs: Dialog[];
    archiveFolder: ArchiveFolder | null;
    archiveOpen: boolean;
    archiveLoaded: boolean;
    archiveLoading: boolean;
    archiveHasMore: boolean;
    dialogFilters: DialogFilterInfo[];
    selectedFolderId: number;
    stories: PeerStories[];
    storyViewer: StoryViewerState | null;
    storyMediaPending: Record<string, true>;
    selectedPeer: PeerInfo | null;
    selectedTopic: SelectedTopic | null;
    topics: ForumTopic[];
    topicsLoading: boolean;
    scrollRestoreKey: string | null;
    messages: Message[];
    log: string[];
    sidebarCollapsed: boolean;
    showEmojiPicker: boolean;
    typingText: string;
    typingByPeer: Record<string, string>;
    renderTick: number;
    imageQuality: 'min' | 'medium' | 'max';
    animationsEnabled: boolean;
    contentFeatures: ContentFeatures;
    reactionHoverEffect: ReactionHoverEffectSetting;
    mapProvider: 'google' | 'yandex' | 'dgis';
    messageFontSize: number;
    messageFontFractional: boolean;
    messageBubbleRadius: number;
    avatarRadius: number;
    loadingMessages: boolean;
    connectionStatus: 'disconnected' | 'connecting' | 'connected';
    langCode: string;
    countries: Country[];
    countryIso2: string;
    signupFirstname: string;
    signupLastname: string;
    qrToken: string;
    qrExpiresAt?: number;
    phoneCodeHash: string;
    selfUserId: string;
  pluginSkills: Array<{ id: string; label: string }>;
  activeSkill: string | null;
  langOptions: LangOption[];
  documentUrls: Record<number | string, string>;
  documentProgress: Record<number | string, number>;
  photoSources: Record<string, string>;
  documentSources: Record<number | string, string>;
  avatarSources: Record<string, string>;
  avatarUrls: Record<string, string>;
  inactiveButtons: Record<string, true>;
  buttonNotice: { messageId: number | string; text: string; version: number; rel?: { x: number; y: number; w: number; h: number } | null } | null;
  reactions: Record<number | string, MessageReaction[]>;
  peerReactionConfigs: Record<string, PeerReactionConfig>;
  peerWallpapers: Record<string, any>;
  accountWallpapers: any[] | null;
  defaultWallpaper: any | null;
}

export interface MessageReaction {
  emoji: string;
  count: number;
  chosen: boolean;
  documentId?: string;
  paid?: boolean;
  chosenOrder?: number;
}

export interface PeerReactionConfig {
  enabled: boolean;
  allowedEmojis?: string[];
  allowedCustomEmojis?: string[];
  allowCustom?: boolean;
}

export interface ImageSource {
  url: string;
  width: number;
  height: number;
}

export interface ImageSpec {
  id: string;
  thumbnail?: ImageSource;
  medium?: ImageSource;
  original?: ImageSource;
  width: number;
  height: number;

  maxSizeDownloaded?: boolean;
}

export interface ImageProps {
  image: ImageSpec;
  width?: number;
  maxWidth?: number;
  maxHeight?: number;
  lazy?: boolean;
  rounded?: boolean;
  onOpenViewer?: (id: string) => void;
}

export type TguiImageProps = ImageProps;

export type UIAction =
    | { type: 'SET_THEME'; theme: AppState['theme'] }
    | { type: 'SET_PAGE'; page: AppState['page'] }
    | { type: 'SET_AUTH_STEP'; authStep: AppState['authStep']; phone?: string }
    | { type: 'SET_PHONE'; phone: string }
    | { type: 'SET_CODE'; code: string }
    | { type: 'SET_PASSWORD'; password: string }
    | { type: 'SET_ERROR'; error: string }
    | { type: 'SET_SESSION_ID'; id: string }
    | { type: 'SET_DIALOGS'; dialogs: Dialog[] }
    | { type: 'SET_ARCHIVED_DIALOGS'; dialogs: Dialog[] }
    | { type: 'SET_ARCHIVE_FOLDER'; folder: ArchiveFolder | null }
    | { type: 'SET_ARCHIVE_OPEN'; open: boolean }
    | { type: 'SET_ARCHIVE_LOADED'; loaded: boolean }
    | { type: 'SET_ARCHIVE_LOADING'; loading: boolean }
    | { type: 'SET_ARCHIVE_HAS_MORE'; hasMore: boolean }
    | { type: 'ARCHIVE_DIALOG'; peer: PeerInfo; archived: boolean }
    | { type: 'LOAD_MORE_ARCHIVE_DIALOGS' }
    | { type: 'SET_DIALOG_FILTERS'; filters: DialogFilterInfo[] }
    | { type: 'SET_SELECTED_FOLDER'; folderId: number }
    | { type: 'REORDER_FOLDERS'; order: number[] }
    | { type: 'SET_STORIES'; stories: PeerStories[] }
    | { type: 'SET_STORY_VIEWER'; viewer: StoryViewerState | null }
    | { type: 'SET_STORY_MEDIA_PENDING'; key: string; pending: boolean }
    | { type: 'MARK_STORIES_READ'; peerKey: string; maxId: number }
    | { type: 'SET_STORY_REACTION'; peerKey: string; storyId: number; emoticon: string | null }
    | { type: 'UPDATE_STORY_ITEM'; peerKey: string; storyId: number; item: StoryItemView | null; peer?: PeerInfo; mine?: boolean; hidden?: boolean }
    | { type: 'SET_MESSAGES'; messages: Message[]; photoSources?: Record<number, string> }
    | { type: 'SET_SELECTED_PEER'; peer: PeerInfo | null; topic?: SelectedTopic | null }
    | { type: 'SET_SELECTED_TOPIC'; topic: SelectedTopic | null }
    | { type: 'OPEN_COMMENTS'; peer: PeerInfo; messageId: number }
    | { type: 'SET_TOPICS'; topics: ForumTopic[] }
    | { type: 'SET_TOPICS_LOADING'; v: boolean }
    | { type: 'SET_SCROLL_RESTORE'; key: string | null }
    | { type: 'ADD_LOG'; text: string }
    | { type: 'SET_SIDEBAR_COLLAPSED'; v: boolean }
    | { type: 'SET_EMOJI_PICKER'; v: boolean }
    | { type: 'SET_TYPING_TEXT'; text: string }
    | { type: 'SET_DIALOG_TYPING'; peerKey: string; text: string }
    | { type: 'UPDATE_DIALOG_AVATAR'; peerId: string; peerType: string; url: string; cacheSource?: string }
    | { type: 'TICK' }
    | { type: 'LOAD_MORE' }
    | { type: 'SET_LOADING_MESSAGES'; v: boolean }
    | { type: 'SET_CONNECTION_STATUS'; status: AppState['connectionStatus'] }
    | { type: 'SET_LANG_CODE'; langCode: string }
    | { type: 'SET_COUNTRIES'; countries: Country[] }
    | { type: 'SET_COUNTRY_ISO2'; countryIso2: string }
    | { type: 'SET_SIGNUP_FIRSTNAME'; firstname: string }
    | { type: 'SET_SIGNUP_LASTNAME'; lastname: string }
    | { type: 'SET_QR_TOKEN'; token: string; expiresAt?: number }
    | { type: 'SET_PHONE_CODE_HASH'; hash: string }
    | { type: 'SET_SELF_USER_ID'; userId: string }
    | { type: 'SET_PLUGIN_SKILLS'; skills: Array<{ id: string; label: string }> }
    | { type: 'SET_IMAGE_QUALITY'; quality: 'min' | 'medium' | 'max' }
    | { type: 'SET_ANIMATIONS_ENABLED'; v: boolean }
    | { type: 'SET_CONTENT_FEATURES'; features: Partial<ContentFeatures> }
    | { type: 'SET_REACTION_HOVER_EFFECT'; effect: ReactionHoverEffectSetting }
    | { type: 'SET_MAP_PROVIDER'; provider: 'google' | 'yandex' | 'dgis' }
    | { type: 'SET_MESSAGE_FONT_SIZE'; size: number }
    | { type: 'SET_MESSAGE_FONT_FRACTIONAL'; v: boolean }
    | { type: 'SET_MESSAGE_BUBBLE_RADIUS'; radius: number }
    | { type: 'SET_AVATAR_RADIUS'; radius: number }
    | { type: 'SET_ACTIVE_SKILL'; id: string | null }
    | { type: 'SET_LANG_OPTIONS'; options: LangOption[] }
    | { type: 'UPDATE_MESSAGE_PHOTO'; messageId: number | string; sizeType: string; url: string; photoId?: string; cacheSource?: string }
    | { type: 'UPDATE_MESSAGE_PHOTO_PROGRESS'; messageId: number; progress: number }
    | { type: 'UPDATE_MESSAGE_PHOTO_FAILED'; messageId: number | string; sizeType: string; photoId?: string }
    | { type: 'REFRESH_MESSAGE_PHOTO'; messageId: number; photo: any }
    | { type: 'UPDATE_MESSAGE_DOCUMENT'; messageId: number | string; url: string; cacheSource?: string }
    | { type: 'UPDATE_MESSAGE_DOCUMENT_PROGRESS'; messageId: number | string; progress: number }
    | { type: 'UPDATE_MESSAGE_DOCUMENT_FAILED'; messageId: number | string }
    | { type: 'MARK_BUTTON_INACTIVE'; messageId: number | string; data: string }
    | { type: 'CLEAR_BUTTON_INACTIVE'; messageId?: number | string; messageIds?: Array<number | string> }
    | { type: 'SET_BUTTON_NOTICE'; messageId: number | string; text: string; rel?: { x: number; y: number; w: number; h: number } | null }
    | { type: 'CLEAR_BUTTON_NOTICE' }
    | { type: 'UPDATE_MESSAGE_DOCUMENT_THUMB'; messageId: number | string; thumbType: string; url: string }
    | { type: 'UPDATE_MESSAGE_DOCUMENT_SOURCE'; messageId: number | string; cacheSource: string }
    | { type: 'SET_MESSAGE_REACTIONS'; messageId: number | string; reactions: MessageReaction[]; peerKey?: string }
    | { type: 'SET_PEER_REACTION_CONFIG'; peerKey: string; config: PeerReactionConfig }
    | { type: 'SET_PEER_REACTION_CONFIGS'; configs: Record<string, PeerReactionConfig> }
    | { type: 'SET_PEER_WALLPAPER'; peerKey: string; wallpaper: any }
    | { type: 'SET_ACCOUNT_WALLPAPERS'; wallpapers: any[] }
    | { type: 'SET_DEFAULT_WALLPAPER'; wallpaper: any | null }
    | { type: 'TOGGLE_REACTION'; messageId: number | string; emoji: string }
    | { type: 'CLEAR_EMPTY_CHAT_DOCUMENT' }
    | { type: 'CLEAR_EMOJI_DOCUMENTS'; keys?: string[] }
    | { type: 'LOGOUT' };
