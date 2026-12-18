import type { AppState, UIAction, DialogFilterInfo } from './types.js';
import { normalizeLangCode } from '@ton-ai/gram-lang';
import { clampMessageFontSize, MESSAGE_FONT_DEFAULT, clampMessageBubbleRadius, MESSAGE_BUBBLE_RADIUS_DEFAULT, clampAvatarRadius, AVATAR_RADIUS_DEFAULT } from './utils.js';
import { DEFAULT_CONTENT_FEATURES, normalizeContentFeatures } from './content-config.js';
import { reactionListsEqual, toggleReactionList } from './reaction-utils.js';
import { DEFAULT_REACTION_HOVER_EFFECT, normalizeReactionHoverEffect } from './reaction-effects.js';

export type Dispatch = (action: UIAction) => void;

function detectBrowserLang(): string {
  const raw = typeof navigator !== 'undefined' ? navigator.language : '';
  if (!raw) return 'en';
  return normalizeLangCode(raw);
}

function detectBrowserTheme(): 'light' | 'dark' {
  if (typeof window === 'undefined') return 'light';
  return 'light';
}

export function defaultState(): AppState {
  return {
    theme: detectBrowserTheme(),
    page: 'auth',
    authStep: 'loading',
    phone: '',
    code: '',
    password: '',
    error: '',
    errorVersion: 0,
    sessionId: '',
    dialogs: [],
    archivedDialogs: [],
    archiveFolder: null,
    archiveOpen: false,
    archiveLoaded: false,
    archiveLoading: false,
    archiveHasMore: false,
    dialogFilters: [],
    selectedFolderId: 0,
    stories: [],
    storyViewer: null,
    storyMediaPending: {},
    selectedPeer: null,
    selectedTopic: null,
    topics: [],
    topicsLoading: false,
    scrollRestoreKey: null,
    messages: [],
    log: [],
    sidebarCollapsed: false,
    showEmojiPicker: false,
    typingText: '',
    typingByPeer: {},
    renderTick: 0,
    imageQuality: 'max',
    animationsEnabled: true,
    contentFeatures: { ...DEFAULT_CONTENT_FEATURES },
    reactionHoverEffect: DEFAULT_REACTION_HOVER_EFFECT,
    mapProvider: 'google',
    messageFontSize: MESSAGE_FONT_DEFAULT,
    messageFontFractional: false,
    messageBubbleRadius: MESSAGE_BUBBLE_RADIUS_DEFAULT,
    avatarRadius: AVATAR_RADIUS_DEFAULT,
    loadingMessages: false,
    connectionStatus: 'disconnected',
    langCode: detectBrowserLang(),
    countries: [],
    countryIso2: '',
    signupFirstname: '',
    signupLastname: '',
    qrToken: '',
    phoneCodeHash: '',
    selfUserId: '',
    pluginSkills: [],
    activeSkill: null,
    langOptions: [],
    documentUrls: {},
    documentProgress: {},
    photoSources: {},
    documentSources: {},
    avatarSources: {},
    avatarUrls: {},
    inactiveButtons: {},
    buttonNotice: null,
    reactions: {},
    peerReactionConfigs: {},
    peerWallpapers: {},
    accountWallpapers: null,
    defaultWallpaper: null,
  };
}

export function reducer(state: AppState, action: UIAction): AppState {
  switch (action.type) {
    case 'SET_THEME': return { ...state, theme: action.theme };
    case 'SET_PAGE': return { ...state, page: action.page };
    case 'SET_AUTH_STEP': return { ...state, authStep: action.authStep, ...('phone' in action ? { phone: action.phone! } : {}) };
    case 'SET_PHONE': return { ...state, phone: action.phone };
    case 'SET_CODE': return { ...state, code: action.code };
    case 'SET_PASSWORD': return { ...state, password: action.password };
    case 'SET_ERROR': return { ...state, error: action.error, errorVersion: (state.errorVersion || 0) + 1 };
    case 'SET_SESSION_ID': return { ...state, sessionId: action.id };
    case 'SET_DIALOGS': return { ...state, dialogs: action.dialogs };
    case 'SET_ARCHIVED_DIALOGS': return { ...state, archivedDialogs: action.dialogs };
    case 'SET_ARCHIVE_FOLDER': return { ...state, archiveFolder: action.folder };
    case 'SET_ARCHIVE_OPEN': return { ...state, archiveOpen: action.open };
    case 'SET_ARCHIVE_LOADED': return { ...state, archiveLoaded: action.loaded };
    case 'SET_ARCHIVE_LOADING': return { ...state, archiveLoading: action.loading };
    case 'SET_ARCHIVE_HAS_MORE': return { ...state, archiveHasMore: action.hasMore };
    case 'SET_DIALOG_FILTERS': {
      const filters = Array.isArray(action.filters) ? action.filters : [];
      const selectedFolderId = filters.some(f => f.id === state.selectedFolderId) ? state.selectedFolderId : 0;
      return { ...state, dialogFilters: filters, selectedFolderId };
    }
    case 'SET_SELECTED_FOLDER': return { ...state, selectedFolderId: action.folderId, archiveOpen: false };
    case 'REORDER_FOLDERS': {
      const byId = new Map(state.dialogFilters.map(f => [f.id, f]));
      const next: DialogFilterInfo[] = [];
      for (const id of action.order) {
        const filter = byId.get(Number(id));
        if (!filter) continue;
        next.push(filter);
        byId.delete(filter.id);
      }
      for (const filter of state.dialogFilters) {
        if (byId.has(filter.id)) next.push(filter);
      }
      return { ...state, dialogFilters: next };
    }
    case 'SET_STORIES': {
      const prevPeers = new Map(state.stories.map((entry) => [`${entry.peer.type}_${entry.peer.id}`, entry.peer]));
      const stories = action.stories.map((entry) => {
        const prev = prevPeers.get(`${entry.peer.type}_${entry.peer.id}`);
        if (!prev?.avatarUrl) return entry;
        if (String(prev.photo?.photo_id ?? '') !== String(entry.peer.photo?.photo_id ?? '')) return entry;
        return { ...entry, peer: { ...entry.peer, avatarUrl: prev.avatarUrl } };
      });
      return { ...state, stories };
    }
    case 'SET_STORY_VIEWER': return { ...state, storyViewer: action.viewer };
    case 'SET_STORY_MEDIA_PENDING': {
      const has = state.storyMediaPending[action.key] === true;
      if (action.pending === has) return state;
      const storyMediaPending = { ...state.storyMediaPending };
      if (action.pending) storyMediaPending[action.key] = true;
      else delete storyMediaPending[action.key];
      return { ...state, storyMediaPending };
    }
    case 'MARK_STORIES_READ': {
      let changed = false;
      const stories = state.stories.map(entry => {
        if (`${entry.peer.type}_${entry.peer.id}` !== action.peerKey) return entry;
        if (action.maxId <= entry.maxReadId) return entry;
        changed = true;
        return { ...entry, maxReadId: action.maxId };
      });
      return changed ? { ...state, stories } : state;
    }
    case 'SET_STORY_REACTION': {
      let changed = false;
      const stories = state.stories.map(entry => {
        if (`${entry.peer.type}_${entry.peer.id}` !== action.peerKey) return entry;
        let entryChanged = false;
        const items = entry.stories.map(item => {
          if (item.id !== action.storyId || item.sentReaction === (action.emoticon || undefined)) return item;
          entryChanged = true;
          return { ...item, sentReaction: action.emoticon || undefined };
        });
        if (!entryChanged) return entry;
        changed = true;
        return { ...entry, stories: items };
      });
      return changed ? { ...state, stories } : state;
    }
    case 'UPDATE_STORY_ITEM': {
      const entryIndex = state.stories.findIndex(entry => `${entry.peer.type}_${entry.peer.id}` === action.peerKey);
      if (entryIndex < 0) {
        if (!action.item || !action.peer) return state;
        const mine = action.mine ?? !!action.item.out;
        const entry = { peer: action.peer, maxReadId: 0, mine, ...(action.hidden ? { hidden: true } : {}), stories: [action.item] };
        const stories = [...state.stories];
        let insertAt = stories.length;
        if (mine) {
          insertAt = 0;
          while (insertAt < stories.length && stories[insertAt].mine) insertAt++;
        }
        stories.splice(insertAt, 0, entry);
        return { ...state, stories };
      }
      const entry = state.stories[entryIndex];
      if (!action.item) {
        if (!entry.stories.some(item => item.id === action.storyId)) return state;
        const items = entry.stories.filter(item => item.id !== action.storyId);
        const stories = items.length > 0
          ? state.stories.map((e, i) => i === entryIndex ? { ...e, stories: items } : e)
          : state.stories.filter((_, i) => i !== entryIndex);
        return { ...state, stories };
      }
      const known = entry.stories.some(item => item.id === action.storyId);
      const items = known
        ? entry.stories.map(item => item.id === action.storyId ? action.item! : item)
        : [...entry.stories, action.item].sort((a, b) => (a.id - b.id) || (a.date - b.date));
      const peer = action.peer ? {
        ...entry.peer,
        accessHash: entry.peer.accessHash || action.peer.accessHash,
        firstName: entry.peer.firstName || action.peer.firstName,
        lastName: entry.peer.lastName || action.peer.lastName,
        username: entry.peer.username || action.peer.username,
        title: entry.peer.title || action.peer.title,
        blurUrl: entry.peer.blurUrl || action.peer.blurUrl,
        photoId: entry.peer.photoId || action.peer.photoId,
        photo: entry.peer.photo || action.peer.photo,
        avatarUrl: entry.peer.avatarUrl || action.peer.avatarUrl,
      } : entry.peer;
      const stories = state.stories.map((e, i) => i === entryIndex ? { ...e, peer, stories: items, ...(action.hidden === undefined ? {} : action.hidden ? { hidden: true } : { hidden: undefined }) } : e);
      return { ...state, stories };
    }
    case 'SET_MESSAGES': return { ...state, messages: action.messages, photoSources: { ...state.photoSources, ...(action.photoSources || {}) } };
    case 'SET_SELECTED_PEER': return { ...state, selectedPeer: action.peer, selectedTopic: action.topic ?? null, topics: [], photoSources: {} };
    case 'SET_SELECTED_TOPIC': return { ...state, selectedTopic: action.topic };
    case 'SET_TOPICS': return { ...state, topics: action.topics };
    case 'SET_TOPICS_LOADING': return { ...state, topicsLoading: action.v };
    case 'SET_SCROLL_RESTORE': return { ...state, scrollRestoreKey: action.key };
    case 'ADD_LOG': return { ...state, log: state.log.length > 500 ? [...state.log.slice(-499), action.text] : [...state.log, action.text] };
    case 'SET_SIDEBAR_COLLAPSED': return { ...state, sidebarCollapsed: action.v };
    case 'SET_EMOJI_PICKER': return { ...state, showEmojiPicker: action.v };
    case 'SET_TYPING_TEXT': return { ...state, typingText: action.text };
    case 'SET_DIALOG_TYPING': return { ...state, typingByPeer: { ...state.typingByPeer, [action.peerKey]: action.text } };
    case 'UPDATE_DIALOG_AVATAR': return {
      ...state,
      dialogs: state.dialogs.map(d =>
        d.peer.id === action.peerId && d.peer.type === action.peerType
          ? { ...d, peer: { ...d.peer, avatarUrl: action.url } }
          : d
      ),
      archivedDialogs: (state.archivedDialogs || []).map(d =>
        d.peer.id === action.peerId && d.peer.type === action.peerType
          ? { ...d, peer: { ...d.peer, avatarUrl: action.url } }
          : d
      ),
      selectedPeer: state.selectedPeer?.id === action.peerId && state.selectedPeer?.type === action.peerType
        ? { ...state.selectedPeer, avatarUrl: action.url }
        : state.selectedPeer,
      avatarSources: action.cacheSource ? { ...state.avatarSources, [`${action.peerType}_${action.peerId}`]: action.cacheSource } : state.avatarSources,
      avatarUrls: action.url ? { ...state.avatarUrls, [`${action.peerType}_${action.peerId}`]: action.url } : state.avatarUrls,
    };
    case 'SET_LOADING_MESSAGES': return { ...state, loadingMessages: action.v };
    case 'SET_CONNECTION_STATUS': return { ...state, connectionStatus: action.status };
    case 'SET_LANG_CODE': return { ...state, langCode: action.langCode };
    case 'SET_COUNTRIES': return { ...state, countries: action.countries };
    case 'SET_COUNTRY_ISO2': return { ...state, countryIso2: action.countryIso2 };
    case 'SET_SIGNUP_FIRSTNAME': return { ...state, signupFirstname: action.firstname };
    case 'SET_SIGNUP_LASTNAME': return { ...state, signupLastname: action.lastname };
    case 'SET_QR_TOKEN': return { ...state, qrToken: action.token, qrExpiresAt: action.token ? (action.expiresAt ?? state.qrExpiresAt) : undefined };
    case 'SET_PHONE_CODE_HASH': return { ...state, phoneCodeHash: action.hash };
    case 'SET_SELF_USER_ID': return { ...state, selfUserId: action.userId };
    case 'SET_PLUGIN_SKILLS': return { ...state, pluginSkills: action.skills };
    case 'SET_IMAGE_QUALITY': return { ...state, imageQuality: action.quality };
    case 'SET_ANIMATIONS_ENABLED': return { ...state, animationsEnabled: action.v };
    case 'SET_CONTENT_FEATURES': return {
      ...state,
      contentFeatures: normalizeContentFeatures({ ...normalizeContentFeatures(state.contentFeatures), ...action.features }),
    };
    case 'SET_REACTION_HOVER_EFFECT': {
      const effect = normalizeReactionHoverEffect(action.effect);
      return effect === state.reactionHoverEffect ? state : { ...state, reactionHoverEffect: effect };
    }
    case 'SET_MAP_PROVIDER': return { ...state, mapProvider: action.provider };
    case 'SET_MESSAGE_FONT_SIZE': return { ...state, messageFontSize: clampMessageFontSize(action.size, state.messageFontSize) };
    case 'SET_MESSAGE_BUBBLE_RADIUS': return { ...state, messageBubbleRadius: clampMessageBubbleRadius(action.radius, state.messageBubbleRadius) };
    case 'SET_AVATAR_RADIUS': return { ...state, avatarRadius: clampAvatarRadius(action.radius, state.avatarRadius) };
    case 'SET_MESSAGE_FONT_FRACTIONAL': {
      if (action.v) return { ...state, messageFontFractional: true };
      return { ...state, messageFontFractional: false, messageFontSize: Math.round(clampMessageFontSize(state.messageFontSize, MESSAGE_FONT_DEFAULT)) };
    }
    case 'SET_ACTIVE_SKILL': return { ...state, activeSkill: action.id, ...(action.id ? { selectedPeer: null } : {}) };
    case 'SET_LANG_OPTIONS': return { ...state, langOptions: action.options };
    case 'UPDATE_MESSAGE_PHOTO': {
      if (typeof action.messageId === 'string' && action.messageId.startsWith('poll:')) {
        const rest = (action.messageId as string).slice(5);
        const sep = rest.indexOf(':');
        if (sep > 0) {
          const mid = rest.slice(0, sep);
          const okey = rest.slice(sep + 1);
          let changed = false;
          const messages = state.messages.map(m => {
            if (String(m.id) !== mid) return m;
            const answers = m.media?.poll?.answers;
            if (!Array.isArray(answers)) return m;
            const next = answers.map((a: any) => {
              if (String(a?.option) !== okey || !a?.media?.photo || !Array.isArray(a.media.photo.sizes)) return a;
              let sizeChanged = false;
              const sizes = a.media.photo.sizes.map((s: any) => {
                if (s.type !== action.sizeType || s.url === action.url) return s;
                sizeChanged = true;
                return { ...s, url: action.url };
              });
              if (!sizeChanged) return a;
              changed = true;
              return { ...a, media: { ...a.media, photo: { ...a.media.photo, sizes, failed: false } } };
            });
            if (!changed) return m;
            return { ...m, media: { ...m.media, poll: { ...m.media.poll, answers: next } } };
          });
          if (!changed) return state;
          return { ...state, renderTick: state.renderTick + 1, messages };
        }
        return state;
      }
      if (typeof action.messageId === 'string' && action.messageId.startsWith('avatar_') && action.url) {
        const m = /^avatar_(user|chat|channel)_(\d+)$/.exec(action.messageId);
        if (!m) return state;
        const peerId = m[2];
        const peerType = m[1];
        const key = `${peerType}_${peerId}`;
        return {
          ...state,
          renderTick: state.renderTick + 1,
          dialogs: state.dialogs.map(d =>
            d.peer.id === peerId && d.peer.type === peerType
              ? { ...d, peer: { ...d.peer, avatarUrl: action.url } }
              : d
          ),
          archivedDialogs: (state.archivedDialogs || []).map(d =>
            d.peer.id === peerId && d.peer.type === peerType
              ? { ...d, peer: { ...d.peer, avatarUrl: action.url } }
              : d
          ),
          stories: state.stories.map(entry =>
            entry.peer.id === peerId && entry.peer.type === peerType
              ? { ...entry, peer: { ...entry.peer, avatarUrl: action.url } }
              : entry
          ),
          selectedPeer: state.selectedPeer?.id === peerId && state.selectedPeer?.type === peerType
            ? { ...state.selectedPeer, avatarUrl: action.url }
            : state.selectedPeer,
          avatarSources: action.cacheSource ? { ...state.avatarSources, [key]: action.cacheSource } : state.avatarSources,
          avatarUrls: { ...state.avatarUrls, [key]: action.url },
        };
      }
      if (typeof action.messageId === 'string' && action.messageId.startsWith('story:') && action.url) {
        const rest = action.messageId.slice(6);
        const sep = rest.lastIndexOf(':');
        if (sep <= 0) return state;
        const peerKey = rest.slice(0, sep);
        const storyId = Number(rest.slice(sep + 1));
        if (!Number.isFinite(storyId)) return state;
        let changed = false;
        const stories = state.stories.map(entry => {
          if (`${entry.peer.type}_${entry.peer.id}` !== peerKey) return entry;
          let entryChanged = false;
          const items = entry.stories.map(item => {
            if (item.id !== storyId || !item.media?.photo || !Array.isArray(item.media.photo.sizes)) return item;
            let sizeChanged = false;
            const sizes = item.media.photo.sizes.map((s: any) => {
              if (s.type !== action.sizeType || s.url === action.url) return s;
              sizeChanged = true;
              return { ...s, url: action.url };
            });
            if (!sizeChanged) return item;
            entryChanged = true;
            return { ...item, media: { ...item.media, photo: { ...item.media.photo, sizes, failed: false } } };
          });
          if (!entryChanged) return entry;
          changed = true;
          return { ...entry, stories: items };
        });
        if (!changed) return state;
        return {
          ...state,
          renderTick: state.renderTick + 1,
          stories,
          photoSources: action.cacheSource ? { ...state.photoSources, [action.messageId]: action.cacheSource } : state.photoSources,
        };
      }
      let targetFound = false;
      let changed = false;
      const updPhoto = (photo: any): any => {
        if (!photo || !Array.isArray(photo.sizes)) return photo;
        let sizeChanged = false;
        const sizes = photo.sizes.map((s: any) => {
          if (s.type !== action.sizeType || s.url === action.url) return s;
          sizeChanged = true;
          return { ...s, url: action.url };
        });
        if (!sizeChanged) return photo;
        return { ...photo, sizes, failed: false };
      };
      const messages = state.messages.map(m => {
        if (m.id !== action.messageId) return m;
        targetFound = true;
        // Media-borne photos: m.media.photo / webpage.photo / attached_media.photo
        const media = m.media;
        let nextMedia = media;
        let mediaChanged = false;
        if (media) {
          const photo = updPhoto(media.photo);
          const webpage = media.webpage ? { ...media.webpage, photo: updPhoto(media.webpage.photo) } : media.webpage;
          const attachedMedia = media.attached_media ? { ...media.attached_media, photo: updPhoto(media.attached_media.photo) } : media.attached_media;
          if (photo !== media.photo || webpage !== media.webpage || attachedMedia !== media.attached_media) {
            mediaChanged = true;
            nextMedia = { ...media, photo, webpage, attached_media: attachedMedia };
          }
        }
        // Rich page photos (webpage preview / slideshow) live outside media: m.richMessage.photos
        let richMessage = (m as any).richMessage;
        let richChanged = false;
        if (richMessage && Array.isArray(richMessage.photos) && richMessage.photos.length > 0) {
          const photos = richMessage.photos.map((p: any) => {
            if (!p || String(p?.id ?? '') !== String(action.photoId ?? '')) return p;
            const next = updPhoto(p);
            if (next !== p) { richChanged = true; return next; }
            return p;
          });
          if (richChanged) richMessage = { ...richMessage, photos };
        }
        if (!mediaChanged && !richChanged) return m;
        changed = true;
        return { ...m, media: nextMedia, richMessage };
      });
      if (!targetFound || !changed) return state;
      return {
        ...state,
        renderTick: state.renderTick + 1,
        photoSources: action.cacheSource && !state.photoSources[action.messageId] ? { ...state.photoSources, [action.messageId]: action.cacheSource } : state.photoSources,
        messages,
      };
    }
    case 'UPDATE_MESSAGE_PHOTO_PROGRESS': {
      let mutated = false;
      const messages = state.messages.map(m => {
        if (m.id !== action.messageId || !m.media?.photo) return m;
        if (m.media.photo.progress === action.progress && !m.media.photo.failed) return m;
        mutated = true;
        return { ...m, media: { ...m.media, photo: { ...m.media.photo, progress: action.progress, failed: false } } };
      });
      if (!mutated) return state;
      return {
        ...state,
        renderTick: state.renderTick + 1,
        messages,
      };
    }
    case 'UPDATE_MESSAGE_PHOTO_FAILED': {
      if (typeof action.messageId === 'string' && action.messageId.startsWith('story:')) {
        const rest = action.messageId.slice(6);
        const sep = rest.lastIndexOf(':');
        if (sep <= 0) return state;
        const peerKey = rest.slice(0, sep);
        const storyId = Number(rest.slice(sep + 1));
        if (!Number.isFinite(storyId)) return state;
        let changed = false;
        const stories = state.stories.map(entry => {
          if (`${entry.peer.type}_${entry.peer.id}` !== peerKey) return entry;
          let entryChanged = false;
          const items = entry.stories.map(item => {
            if (item.id !== storyId || !item.media?.photo || item.media.photo.failed === true) return item;
            entryChanged = true;
            return { ...item, media: { ...item.media, photo: { ...item.media.photo, failed: true } } };
          });
          if (!entryChanged) return entry;
          changed = true;
          return { ...entry, stories: items };
        });
        return changed ? { ...state, renderTick: state.renderTick + 1, stories } : state;
      }
      let mutated = false;
      const messages = state.messages.map(m => {
        if (m.id !== action.messageId) return m;
        const media = m.media;
        if (media?.photo && !media.photo.failed) {
          mutated = true;
          return { ...m, media: { ...media, photo: { ...media.photo, failed: true } } };
        }
        if (media?.webpage?.photo && !media.webpage.photo.failed) {
          mutated = true;
          return { ...m, media: { ...media, webpage: { ...media.webpage, photo: { ...media.webpage.photo, failed: true } } } };
        }
        if (media?.attached_media?.photo && !media.attached_media.photo.failed) {
          mutated = true;
          return { ...m, media: { ...media, attached_media: { ...media.attached_media, photo: { ...media.attached_media.photo, failed: true } } } };
        }
        // Rich page photos: mark the failed photo inside m.richMessage.photos
        const rm: any = (m as any).richMessage;
        if (rm && Array.isArray(rm.photos) && rm.photos.length > 0) {
          let richChanged = false;
          const photos = rm.photos.map((p: any) => {
            if (!p || p.failed === true) return p;
            if (action.photoId != null && String(p?.id ?? '') !== String(action.photoId)) return p;
            richChanged = true;
            return { ...p, failed: true };
          });
          if (richChanged) {
            mutated = true;
            return { ...m, richMessage: { ...rm, photos } };
          }
        }
        return m;
      });
      if (!mutated) return state;
      return {
        ...state,
        renderTick: state.renderTick + 1,
        messages,
      };
    }
    case 'REFRESH_MESSAGE_PHOTO': {
      let changed = false;
      const messages = state.messages.map(m => {
        if (m.id !== action.messageId) return m;
        const media = m.media;
        if (media?.photo && media.photo !== action.photo) {
          changed = true;
          return { ...m, media: { ...media, photo: action.photo } };
        }
        if (media?.webpage?.photo && media.webpage.photo !== action.photo) {
          changed = true;
          return { ...m, media: { ...media, webpage: { ...media.webpage, photo: action.photo } } };
        }
        if (media?.attached_media?.photo && media.attached_media.photo !== action.photo) {
          changed = true;
          return { ...m, media: { ...media, attached_media: { ...media.attached_media, photo: action.photo } } };
        }
        return m;
      });
      if (!changed) return state;
      return { ...state, renderTick: state.renderTick + 1, messages };
    }
    case 'UPDATE_MESSAGE_DOCUMENT': {
      if ((state.documentUrls as any)[action.messageId] === action.url
        && (!action.cacheSource || state.documentSources[action.messageId] === action.cacheSource)) return state;
      return {
        ...state,
        documentUrls: { ...state.documentUrls, [action.messageId]: action.url },
        documentSources: action.cacheSource ? { ...state.documentSources, [action.messageId]: action.cacheSource } : state.documentSources,
      };
    }
    case 'UPDATE_MESSAGE_DOCUMENT_THUMB': {
      if (typeof action.messageId === 'string' && action.messageId.startsWith('poll:')) {
        const rest = (action.messageId as string).slice(5);
        const sep = rest.indexOf(':');
        if (sep > 0) {
          const mid = rest.slice(0, sep);
          const okey = rest.slice(sep + 1);
          let changed = false;
          const messages = state.messages.map(m => {
            if (String(m.id) !== mid) return m;
            const answers = m.media?.poll?.answers;
            if (!Array.isArray(answers)) return m;
            const next = answers.map((a: any) => {
              const thumbs = a?.media?.document?.video_thumbs;
              if (String(a?.option) !== okey || !Array.isArray(thumbs)) return a;
              const mapped = thumbs.map((s: any) => {
                if (s.type !== action.thumbType || s.url === action.url) return s;
                changed = true;
                return { ...s, url: action.url };
              });
              if (mapped === thumbs) return a;
              return { ...a, media: { ...a.media, document: { ...a.media.document, video_thumbs: mapped } } };
            });
            if (!changed) return m;
            return { ...m, media: { ...m.media, poll: { ...m.media.poll, answers: next } } };
          });
          if (!changed) return state;
          return { ...state, renderTick: state.renderTick + 1, messages };
        }
        return state;
      }
      if (typeof action.messageId === 'string' && action.messageId.startsWith('story:')) {
        const rest = action.messageId.slice(6);
        const sep = rest.lastIndexOf(':');
        if (sep <= 0) return state;
        const peerKey = rest.slice(0, sep);
        const storyId = Number(rest.slice(sep + 1));
        if (!Number.isFinite(storyId)) return state;
        let changed = false;
        const stories = state.stories.map(entry => {
          if (`${entry.peer.type}_${entry.peer.id}` !== peerKey) return entry;
          let entryChanged = false;
          const items = entry.stories.map(item => {
            const doc = item.media?.document;
            if (item.id !== storyId || !doc) return item;
            let docChanged = false;
            const mapSizes = (sizes: any): any => {
              if (!Array.isArray(sizes)) return sizes;
              let sizesChanged = false;
              const mapped = sizes.map((s: any) => {
                if (s.type !== action.thumbType || s.url === action.url) return s;
                sizesChanged = true;
                return { ...s, url: action.url };
              });
              if (sizesChanged) docChanged = true;
              return mapped;
            };
            const videoThumbs = mapSizes(doc.video_thumbs);
            const thumbs = mapSizes(doc.thumbs);
            if (!docChanged) return item;
            entryChanged = true;
            return { ...item, media: { ...item.media, document: { ...doc, video_thumbs: videoThumbs, thumbs } } };
          });
          if (!entryChanged) return entry;
          changed = true;
          return { ...entry, stories: items };
        });
        return changed ? { ...state, renderTick: state.renderTick + 1, stories } : state;
      }
      let changed = false;
      const messages = state.messages.map(m => {
        if (m.id !== action.messageId) return m;
        const doc = m.media?.document;
        if (!doc) return m;
        const mapSizes = (sizes: any): any => {
          if (!Array.isArray(sizes)) return sizes;
          let sizesChanged = false;
          const mapped = sizes.map((s: any) => {
            if (s.type !== action.thumbType || s.url === action.url) return s;
            sizesChanged = true;
            return { ...s, url: action.url };
          });
          return sizesChanged ? mapped : sizes;
        };
        const videoThumbs = mapSizes(doc.video_thumbs);
        const thumbs = mapSizes(doc.thumbs);
        if (videoThumbs === doc.video_thumbs && thumbs === doc.thumbs) return m;
        changed = true;
        const nextDoc: any = { ...doc };
        if (videoThumbs !== doc.video_thumbs) nextDoc.video_thumbs = videoThumbs;
        if (thumbs !== doc.thumbs) nextDoc.thumbs = thumbs;
        return { ...m, media: { ...m.media, document: nextDoc } };
      });
      if (!changed) return state;
      return { ...state, renderTick: state.renderTick + 1, messages };
    }
    case 'UPDATE_MESSAGE_DOCUMENT_PROGRESS': {
      if (state.documentProgress[action.messageId] === action.progress) return state;
      return {
        ...state,
        documentProgress: { ...state.documentProgress, [action.messageId]: action.progress },
      };
    }
    case 'UPDATE_MESSAGE_DOCUMENT_FAILED': {
      if (!(action.messageId in state.documentProgress)) return state;
      const documentProgress = { ...state.documentProgress };
      delete documentProgress[action.messageId];
      return { ...state, renderTick: state.renderTick + 1, documentProgress };
    }
    case 'UPDATE_MESSAGE_DOCUMENT_SOURCE': {
      if (state.documentSources[action.messageId] === action.cacheSource) return state;
      return {
        ...state,
        documentSources: { ...state.documentSources, [action.messageId]: action.cacheSource },
      };
    }
    case 'CLEAR_EMPTY_CHAT_DOCUMENT': {
      const documentUrls = { ...state.documentUrls };
      const documentSources = { ...state.documentSources };
      delete (documentUrls as any)['empty-chat'];
      delete (documentSources as any)['empty-chat'];
      return { ...state, documentUrls, documentSources };
    }
    case 'CLEAR_EMOJI_DOCUMENTS': {
      const keys = action.keys;
      const documentUrls: Record<string, any> = { ...state.documentUrls };
      const documentSources: Record<string, any> = { ...state.documentSources };
      let changed = false;
      for (const k of Object.keys(documentUrls)) {
        const isEmoji = k.startsWith('emojipack-') || k.startsWith('emoji-') || k === 'empty-chat';
        if (!isEmoji) continue;
        if (keys && !keys.includes(k)) continue;
        delete documentUrls[k];
        delete documentSources[k];
        changed = true;
      }
      if (!changed) return state;
      return { ...state, documentUrls, documentSources };
    }
    case 'SET_MESSAGE_REACTIONS': {
      const selKey = state.selectedPeer ? `${state.selectedPeer.type}_${state.selectedPeer.id}` : '';
      const active = !action.peerKey || action.peerKey === selKey;
      if (!active) return state;
      let messages = state.messages;
      let changed = false;
      const nextMessages = (state.messages || []).map((m) => {
        if (Number(m.id) !== Number(action.messageId)) return m;
        if (reactionListsEqual(m.reactions, action.reactions)) return m;
        changed = true;
        return { ...m, reactions: action.reactions };
      });
      if (changed) messages = nextMessages;
      const prevReactions = state.reactions[action.messageId];
      const reactionsEqual = reactionListsEqual(prevReactions, action.reactions);
      if (!changed && reactionsEqual) return state;
      return {
        ...state,
        messages,
        reactions: reactionsEqual ? state.reactions : { ...state.reactions, [action.messageId]: action.reactions },
      };
    }
    case 'SET_PEER_REACTION_CONFIG': {
      const prev = (state.peerReactionConfigs || {})[action.peerKey];
      if (JSON.stringify(prev || null) === JSON.stringify(action.config || null)) return state;
      return { ...state, peerReactionConfigs: { ...(state.peerReactionConfigs || {}), [action.peerKey]: action.config } };
    }
    case 'SET_PEER_REACTION_CONFIGS': {
      const next = action.configs || {};
      const prev = state.peerReactionConfigs || {};
      if (JSON.stringify(prev) === JSON.stringify(next)) return state;
      return { ...state, peerReactionConfigs: next };
    }
    case 'SET_PEER_WALLPAPER': {
      if (!action.peerKey) return state;
      if (action.wallpaper == null) {
        if (!(action.peerKey in (state.peerWallpapers || {}))) return state;
        const peerWallpapers = { ...(state.peerWallpapers || {}) };
        delete peerWallpapers[action.peerKey];
        return { ...state, peerWallpapers };
      }
      if ((state.peerWallpapers || {})[action.peerKey] === action.wallpaper) return state;
      return { ...state, peerWallpapers: { ...(state.peerWallpapers || {}), [action.peerKey]: action.wallpaper } };
    }
    case 'SET_ACCOUNT_WALLPAPERS': {
      const next = Array.isArray(action.wallpapers) ? action.wallpapers : [];
      const prev = state.accountWallpapers || [];
      if (prev.length === next.length && prev.every((w, i) => w === next[i])) return state;
      return { ...state, accountWallpapers: next };
    }
    case 'SET_DEFAULT_WALLPAPER': {
      if (state.defaultWallpaper === action.wallpaper) return state;
      return { ...state, defaultWallpaper: action.wallpaper ?? null };
    }
    case 'TOGGLE_REACTION': {
      let messageChanged = false;
      const nextMessages = (state.messages || []).map((m) => {
        if (Number(m.id) !== Number(action.messageId)) return m;
        const next = toggleReactionList(m.reactions, action.emoji);
        if (reactionListsEqual(m.reactions, next)) return m;
        messageChanged = true;
        return { ...m, reactions: next };
      });
      if (messageChanged) {
        const target = nextMessages.find((m) => Number(m.id) === Number(action.messageId));
        const reactionsMap = target?.reactions
          ? { ...state.reactions, [action.messageId]: target.reactions }
          : state.reactions;
        return { ...state, messages: nextMessages, reactions: reactionsMap };
      }
      const prev = state.reactions[action.messageId] || [];
      const reactions = toggleReactionList(prev, action.emoji);
      if (reactionListsEqual(prev, reactions)) return state;
      return { ...state, reactions: { ...state.reactions, [action.messageId]: reactions } };
    }
    case 'MARK_BUTTON_INACTIVE': {
      if (action.data == null) return state;
      const key = String(action.messageId) + '\n' + String(action.data);
      if (state.inactiveButtons[key] === true) return state;
      return { ...state, renderTick: state.renderTick + 1, inactiveButtons: { ...state.inactiveButtons, [key]: true as const } };
    }
    case 'CLEAR_BUTTON_INACTIVE': {
      if (action.messageId == null && (action.messageIds == null || action.messageIds.length === 0)) {
        if (Object.keys(state.inactiveButtons).length === 0) return state;
        return { ...state, renderTick: state.renderTick + 1, inactiveButtons: {} };
      }
      const ids = new Set<string>();
      if (action.messageId != null) ids.add(String(action.messageId));
      for (const id of (action.messageIds || [])) ids.add(String(id));
      let changed = false;
      const inactiveButtons = { ...state.inactiveButtons };
      for (const k of Object.keys(inactiveButtons)) {
        const sep = k.indexOf('\n');
        const mid = sep >= 0 ? k.slice(0, sep) : k;
        if (ids.has(mid)) {
          delete inactiveButtons[k];
          changed = true;
        }
      }
      if (!changed) return state;
      return { ...state, renderTick: state.renderTick + 1, inactiveButtons };
    }
    case 'SET_BUTTON_NOTICE': {
      if (!action.text) return state;
      const version = (state.buttonNotice?.version || 0) + 1;
      return { ...state, renderTick: state.renderTick + 1, buttonNotice: { messageId: action.messageId, text: action.text, version, rel: action.rel ?? null } };
    }
    case 'CLEAR_BUTTON_NOTICE': {
      if (!state.buttonNotice) return state;
      return { ...state, renderTick: state.renderTick + 1, buttonNotice: null };
    }
    case 'LOGOUT': return { ...state, page: 'auth', authStep: 'phone', dialogs: [], archivedDialogs: [], archiveFolder: null, archiveOpen: false, archiveLoaded: false, archiveLoading: false, archiveHasMore: false, dialogFilters: [], selectedFolderId: 0, stories: [], storyViewer: null, storyMediaPending: {}, selectedPeer: null, messages: [], phone: '', code: '', password: '', error: '', signupFirstname: '', signupLastname: '', phoneCodeHash: '', qrToken: '', selfUserId: '', typingText: '', typingByPeer: {}, pluginSkills: [], activeSkill: null,     documentUrls: {},

    documentProgress: {},

    documentSources: {}, photoSources: {}, avatarSources: {}, avatarUrls: {}, inactiveButtons: {}, buttonNotice: null, reactions: {}, peerReactionConfigs: {}, peerWallpapers: {}, accountWallpapers: null, defaultWallpaper: null };
    case 'TICK': return { ...state, renderTick: state.renderTick + 1 };
    default: return state;
  }
}
