import { h } from '@ton-ai/atom/jsx-runtime';
import { bindLifetimeListeners } from '@ton-ai/atom';
import { ErrorBoundary } from '@ton-ai/atom/boundary';
import { getLogger } from '@ton-ai/gram-debug';
import { Panel } from './primitives/panel.js';
import { Flex } from './primitives/flex.js';
import type { AppState, UIAction, PeerInfo, Dialog, ArchiveFolder, Message, ForumTopic, SelectedTopic } from './types.js';
import type { LangOption } from '@ton-ai/gram-lang';
import type { Dispatch } from './state.js';
import type { SkillDef } from './plugin/types.js';
import { SkillPlugin } from './plugin/skill-plugin.js';
import { PluginManager } from '@ton-ai/core';
import { defaultState, reducer } from './state.js';
import { syncDocState } from './doc-state.js';
import { injectStyles } from './styles.js';
import { normalizeMapProvider, clampMessageFontSize, writeMessageFontSizeVar, MESSAGE_FONT_DEFAULT, clampMessageBubbleRadius, writeMessageBubbleRadiusVar, MESSAGE_BUBBLE_RADIUS_DEFAULT, clampAvatarRadius, writeAvatarRadiusVar, AVATAR_RADIUS_DEFAULT } from './utils.js';
import { setPhotoQuality } from './components/photo-spec.js';
import { attachEmojiBurst, attachEmojiInteractions } from './components/emoji-burst.js';

const log = getLogger('gram-ui');
import { render, setUseRafBatching } from '@ton-ai/atom/render';
import { useState, useEffect, useRef, useCallback, useMemo } from '@ton-ai/atom/hooks';
import { AppContext } from './app-context.js';
import { ContentFeaturesProvider, normalizeContentFeatures, type ContentFeatures } from './content-config.js';
import { normalizeReactionHoverEffect } from './reaction-effects.js';
import { Header } from './components/header.js';
import { AuthScreen } from './components/auth-screen.js';
import { Sidebar } from './components/sidebar.js';
import { StoryViewer } from './components/story-viewer.js';
import { ChatArea } from './components/chat-area.js';
import { ChatInput } from './components/chat-input.js';
import { TopicsView } from './components/topics-view.js';
import { Toast } from './primitives/toast.js';
import { DebugView } from './components/debug-view.js';
import { SettingsView } from './components/settings-view.js';
import { CacheView } from './components/cache-view.js';
import { FpsMeter } from './components/fps-meter.js';
import { S, t, setStrings, getBuiltinStrings } from '@ton-ai/gram-lang';
import { THEME_TOGGLE_SELECTOR, supportsViewTransitions, themeRevealOverlayCss, viewTransitionReveal } from './components/theme-reveal.js';
import type { RevealHandle } from './components/theme-reveal.js';
export type { AppState, UIAction, PeerInfo, Dialog, ArchiveFolder, Message };

export interface CustomEmojiEntity {
  offset: number;
  length: number;
  document_id: string;
}

export interface TelegramUICallbacks {
  sendCode: (phone: string) => Promise<void>;
  resendCode?: () => Promise<void>;
  signIn: (code: string) => Promise<void>;
  checkPassword: (password: string) => Promise<void>;
  signUp: (firstname: string, lastname: string) => Promise<void>;
  sendMessage: (text: string, entities?: CustomEmojiEntity[]) => Promise<void>;
  sendSticker?: (document: any, setId?: string, accessHash?: string) => Promise<void>;
  sendGif?: (document: any) => Promise<void>;
  loadHistory: () => Promise<void>;
  logout: () => Promise<void>;
  selectPeer: (peer: PeerInfo, topic?: SelectedTopic | null) => void;
  selectTopic: (topic: SelectedTopic | null) => void;
  openComments?: (peer: PeerInfo, messageId: number) => Promise<void> | void;
  fetchWallpapers?: () => void;
  requestQrCode: () => Promise<void>;
  requestQrPreview?: () => Promise<void>;
  sendTyping: () => void;
  sendTypingCancel: () => void;
  sendStoryReply?: (peer: PeerInfo, storyId: number, text: string) => Promise<void>;
  sendStoryReaction?: (peer: PeerInfo, storyId: number, emoticon: string) => Promise<void>;
  markStoriesRead?: (peer: PeerInfo, maxId: number) => void;
  incrementStoryViews?: (peer: PeerInfo, storyIds: number[]) => void;
  downloadStoryMedia?: (media: any, key: string) => Promise<{ unsupported?: boolean; codec?: string; hevc?: boolean } | void>;
  ensureHevcDecoder?: () => Promise<boolean>;
  sendStory?: (file: File) => Promise<void>;
  sendMediaFiles?: (files: File[], caption: string) => Promise<void>;
  sendVoice?: (voice: { blob: Blob; seconds: number; mimeType?: string; waveform?: number[] }) => Promise<void> | void;
  storyVideoStreamUrl?: (media: any, key: string, candidateIndex?: number) => string | null;
  ensureStoryStream?: () => Promise<void>;
  refreshStoryMedia?: (peer: PeerInfo, storyId: number) => Promise<void>;
  refreshPeerStories?: (peer: PeerInfo) => Promise<void>;
  loadArchive?: () => Promise<void> | void;
  loadMoreArchive?: () => Promise<void> | void;
  setDialogArchived?: (peer: PeerInfo, archived: boolean) => Promise<void> | void;
  selectFolder?: (folderId: number) => Promise<void> | void;
  reorderFolders?: (order: number[]) => Promise<void> | void;
}

export class TelegramUI {
  private _dispatch: Dispatch | null = null;
  private _state: AppState = defaultState();
  private callbacks: TelegramUICallbacks;
  private _rootDom: Node | null = null;
  private pluginManager = new PluginManager();
  private _pluginSkills: SkillPlugin[] = [];
  private detachInteractionListeners: (() => void) | null = null;

  get state(): AppState { return this._state; }

  constructor(container: HTMLElement, callbacks: TelegramUICallbacks, initialState?: Partial<AppState>) {
    this.callbacks = callbacks;
    setStrings(getBuiltinStrings('en') || {});
    injectStyles();

    const base = defaultState();
    const merged = {
      ...base,
      ...initialState,
      contentFeatures: normalizeContentFeatures(initialState?.contentFeatures ?? base.contentFeatures),
      reactionHoverEffect: normalizeReactionHoverEffect(initialState?.reactionHoverEffect ?? base.reactionHoverEffect),
    };
    setPhotoQuality(merged.imageQuality);
    document.documentElement.setAttribute('data-theme', merged.theme);
    try {
      (document.documentElement as any).dataset.animations = merged.animationsEnabled === false ? 'off' : 'on';
      (document.documentElement as any).dataset.mapProvider = normalizeMapProvider(merged.mapProvider);
    } catch {}

    const self = this;

    function App() {
      const [state, setState] = useState<AppState>(merged);
      const firstRun = useRef(true);
      const mountTimeRef = useRef(Date.now());
      const revealRef = useRef<RevealHandle | null>(null);
      const setStateRef = useRef(setState);
      setStateRef.current = setState;
      syncDocState(state);

      useEffect(() => {
        const features = normalizeContentFeatures(state.contentFeatures);
        if (!features.emoji || !features.standardEmoji || !features.animatedEmoji || state.animationsEnabled === false) return;
        const t = setTimeout(() => {
          try { window.dispatchEvent(new CustomEvent('tg-fetch-emoji-stickers')); } catch {}
          try { window.dispatchEvent(new CustomEvent('tg-request-dice-set', { detail: { emoticon: '🎲' } })); } catch {}
        }, 800);
        return () => clearTimeout(t);
      }, [state.contentFeatures?.emoji, state.contentFeatures?.standardEmoji, state.contentFeatures?.animatedEmoji, state.animationsEnabled]);

      useEffect(() => {
        const root = document.documentElement;
        if (firstRun.current) {
          firstRun.current = false;
          mountTimeRef.current = Date.now();
          root.setAttribute('data-theme', state.theme);
          return;
        }
        if (state.animationsEnabled === false) {
          root.setAttribute('data-theme', state.theme);
          window.dispatchEvent(new CustomEvent('tg-theme-changed', { detail: { theme: state.theme } }));
          return;
        }
        if (Date.now() - mountTimeRef.current < 1500) {
          root.setAttribute('data-theme', state.theme);
          window.dispatchEvent(new CustomEvent('tg-theme-changed', { detail: { theme: state.theme } }));
          return;
        }

        const btn = document.querySelector(THEME_TOGGLE_SELECTOR);
        let cx = 16;
        let cy = 28;
        if (btn) {
          const r = btn.getBoundingClientRect();
          cx = r.left + r.width / 2;
          cy = r.top + r.height / 2;
        }

        const newTheme = state.theme;
        const oldTheme = root.getAttribute('data-theme') === 'light' ? 'light' : 'dark';

        const applyThemeToDom = () => {
          root.setAttribute('data-theme', newTheme);
          window.dispatchEvent(new CustomEvent('tg-theme-changed', { detail: { theme: newTheme } }));
        };

        if (supportsViewTransitions()) {
          try { revealRef.current?.cancel(); } catch {  }
          revealRef.current = null;
          const handle = viewTransitionReveal({
            point: { x: cx, y: cy },
            goingDark: newTheme === 'dark',
            apply: applyThemeToDom,
          });
          if (handle) {
            revealRef.current = handle;
            handle.finished.finally(() => {
              if (revealRef.current === handle) revealRef.current = null;
            });
            return () => {
              try { handle.cancel(); } catch {  }
              if (revealRef.current === handle) revealRef.current = null;
            };
          }
        }

        const oldBg = getComputedStyle(root).getPropertyValue('--bg-primary').trim() || (oldTheme === 'light' ? '#ffffff' : '#121212');

        const overlay = document.createElement('div');

        overlay.style.cssText = themeRevealOverlayCss(cx, cy, oldBg);
        document.body.appendChild(overlay);

        applyThemeToDom();

        overlay.getBoundingClientRect();

        requestAnimationFrame(() => {
          overlay.style.clipPath = `circle(0% at ${cx}px ${cy}px)`;
        });

        const onEnd = () => {
          overlay.remove();
        };
        overlay.addEventListener('transitionend', onEnd, { once: true });

        return () => overlay.remove();
      }, [state.theme]);

      const dispatch = useCallback((action: UIAction) => {
        setStateRef.current((prev: AppState) => {
          const next = reducer(prev, action);
          self._state = next;
          syncDocState(next);
          return next;
        });
        if (action.type === 'SET_SELECTED_PEER' && action.peer) {
          self.callbacks.selectPeer(action.peer, action.topic ?? null);
        }
        if (action.type === 'OPEN_COMMENTS') {
          Promise.resolve(self.callbacks.openComments?.(action.peer, action.messageId)).catch(() => {});
        }
        if (action.type === 'SET_ARCHIVE_OPEN' && action.open) {
          Promise.resolve(self.callbacks.loadArchive?.()).catch(() => {});
        }
        if (action.type === 'LOAD_MORE_ARCHIVE_DIALOGS') {
          Promise.resolve(self.callbacks.loadMoreArchive?.()).catch(() => {});
        }
        if (action.type === 'ARCHIVE_DIALOG') {
          Promise.resolve(self.callbacks.setDialogArchived?.(action.peer, action.archived)).catch(() => {});
        }
        if (action.type === 'SET_SELECTED_FOLDER') {
          Promise.resolve(self.callbacks.selectFolder?.(action.folderId)).catch(() => {});
        }
        if (action.type === 'REORDER_FOLDERS') {
          Promise.resolve(self.callbacks.reorderFolders?.(action.order)).catch(() => {});
        }
        if (action.type === 'SET_SELECTED_TOPIC') {
          self.callbacks.selectTopic(action.topic);
        }
        if (action.type === 'SET_ACTIVE_SKILL' && action.id === '_settings_') {
          try { self.callbacks.fetchWallpapers?.(); } catch {}
        }
        if (action.type === 'LOAD_MORE') {
          self.callbacks.loadHistory();
        }
        if (action.type === 'LOGOUT') {
          self.callbacks.logout();
        }
      }, []);
      self._dispatch = dispatch;

      useEffect(() => {
        setPhotoQuality(state.imageQuality);
        try { window.dispatchEvent(new CustomEvent('tg-image-quality-changed', { detail: { quality: state.imageQuality } })); } catch {}
      }, [state.imageQuality]);

      useEffect(() => {
        const enabled = state.animationsEnabled !== false;
        try { (document.documentElement as any).dataset.animations = enabled ? 'on' : 'off'; } catch {}
        try { window.dispatchEvent(new CustomEvent('tg-animations-changed', { detail: { enabled } })); } catch {}
      }, [state.animationsEnabled]);

      useEffect(() => {
        try { window.dispatchEvent(new CustomEvent('tg-content-features-changed', { detail: { features: normalizeContentFeatures(state.contentFeatures) } })); } catch {}
      }, [state.contentFeatures]);

      useEffect(() => {
        try {
          window.dispatchEvent(new CustomEvent('tg-reaction-hover-effect-changed', { detail: { effect: normalizeReactionHoverEffect(state.reactionHoverEffect) } }));
        } catch {}
      }, [state.reactionHoverEffect]);

      useEffect(() => {
        const provider = normalizeMapProvider(state.mapProvider);
        try { (document.documentElement as any).dataset.mapProvider = provider; } catch {}
        try { window.dispatchEvent(new CustomEvent('tg-map-provider-changed', { detail: { provider } })); } catch {}
      }, [state.mapProvider]);

      useEffect(() => {
        const size = clampMessageFontSize(state.messageFontSize, MESSAGE_FONT_DEFAULT);
        writeMessageFontSizeVar(size);
        try { window.dispatchEvent(new CustomEvent('tg-message-font-size-changed', { detail: { size } })); } catch {}
      }, [state.messageFontSize]);

      useEffect(() => {
        const radius = clampMessageBubbleRadius(state.messageBubbleRadius, MESSAGE_BUBBLE_RADIUS_DEFAULT);
        writeMessageBubbleRadiusVar(radius);
        try { window.dispatchEvent(new CustomEvent('tg-message-bubble-radius-changed', { detail: { radius } })); } catch {}
      }, [state.messageBubbleRadius]);

      useEffect(() => {
        const radius = clampAvatarRadius(state.avatarRadius, AVATAR_RADIUS_DEFAULT);
        writeAvatarRadiusVar(radius);
        try { window.dispatchEvent(new CustomEvent('tg-avatar-radius-changed', { detail: { radius } })); } catch {}
      }, [state.avatarRadius]);

      useEffect(() => {
        const fractional = state.messageFontFractional === true;
        try { window.dispatchEvent(new CustomEvent('tg-message-font-fractional-changed', { detail: { fractional } })); } catch {}
      }, [state.messageFontFractional]);

      useEffect(() => {
        if (!state.error && !state.buttonNotice) return;
        const t = setTimeout(() => {
          dispatch({ type: 'SET_ERROR', error: '' });
          dispatch({ type: 'CLEAR_BUTTON_NOTICE' });
        }, 5000);
        return () => clearTimeout(t);
      }, [state.error, state.errorVersion, state.buttonNotice]);

      const appCtx = useMemo(() => ({
        theme: state.theme,
        imageQuality: state.imageQuality,
        animationsEnabled: state.animationsEnabled,
        reactionHoverEffect: normalizeReactionHoverEffect(state.reactionHoverEffect),
        selfUserId: state.selfUserId,
        selectedPeer: state.selectedPeer,
        activeSkill: state.activeSkill,
        pluginSkills: state.pluginSkills,
        langCode: state.langCode,
        dispatch,
      }), [state.theme, state.imageQuality, state.animationsEnabled, state.reactionHoverEffect, state.selfUserId, state.selectedPeer, state.activeSkill, state.pluginSkills, state.langCode, dispatch]);

      const contentFeatures = useMemo(() => normalizeContentFeatures(state.contentFeatures), [state.contentFeatures]);

      return (
        <Panel>
          <AppContext.Provider value={appCtx}>
          <ContentFeaturesProvider value={contentFeatures}>
          {state.page !== 'auth' ? (
            <div class="tgui-header-wrapper">
              <Header state={state} dispatch={self._dispatch} />
            </div>
          ) : null}
          {state.page === 'auth'
            ? <Flex key="auth-body" direction="row" grow className="tgui-body">
                <ErrorBoundary resetKeys={[state.authStep]} fallback={<div class="tgui-empty-chat">{t(S.CHAT_EMPTY)}</div>}>
                  <AuthScreen state={state} dispatch={self._dispatch} />
                </ErrorBoundary>
              </Flex>
            : <Flex key="app-body" direction="row" grow className="tgui-body">
                <ErrorBoundary resetKeys={[state.page]} fallback={<div class="tgui-empty-chat">{t(S.CHAT_EMPTY)}</div>}>
                  <Sidebar state={state} dispatch={self._dispatch} storyVideoStreamUrl={self.callbacks.storyVideoStreamUrl} sendStory={self.callbacks.sendStory} />
                </ErrorBoundary>
                <Flex direction="column" grow className="tgui-chat-column">
                  <ErrorBoundary resetKeys={[state.selectedPeer?.type, state.selectedPeer?.id, state.selectedTopic?.topicId]} fallback={<div class="tgui-empty-chat">{t(S.CHAT_EMPTY)}</div>}>
                    {state.selectedPeer?.forum && !state.selectedTopic
                      ? <TopicsView state={state} dispatch={self._dispatch} />
                      : <ChatArea state={state} dispatch={self._dispatch} skills={self._pluginSkills} />}
                  </ErrorBoundary>
                  {state.selectedPeer?.forum && !state.selectedTopic
                    ? null
                    : <ChatInput state={state} dispatch={self._dispatch} />}
                </Flex>
              </Flex>
          }
          {state.page !== 'auth' ? <StoryViewer state={state} dispatch={self._dispatch} callbacks={self.callbacks} /> : null}
          {state.page !== 'auth' ? <Toast text={state.error} version={state.errorVersion} /> : null}
          <FpsMeter />
          </ContentFeaturesProvider>
          </AppContext.Provider>
        </Panel>
      );
    }

    setUseRafBatching(true);
    this._rootDom = render(App, container);
    this.registerBuiltinSkills();
    this.setupListeners();
    attachEmojiBurst();
    attachEmojiInteractions();
  }

  private setupListeners() {
    this.detachInteractionListeners = bindLifetimeListeners(window, {
      'tg-auth-send-code': (e: any) => { const phone = e?.detail?.phone || this._state.phone; this.callbacks.sendCode(phone); },
      'tg-auth-sign-in': (e: any) => { const code = e?.detail?.code ?? this._state.code; this.callbacks.signIn(code); },
      'tg-auth-check-password': (e: any) => { const pw = e?.detail?.password ?? this._state.password; this.callbacks.checkPassword(pw); },
      'tg-auth-sign-up': (e: any) => { const fn = e?.detail?.firstname ?? this._state.signupFirstname; const ln = e?.detail?.lastname ?? this._state.signupLastname; this.callbacks.signUp(fn, ln); },
      'tg-send-message': (e: any) => { this.callbacks.sendMessage(e.detail.text, e.detail.entities); },
      'tg-send-sticker': (e: any) => { this.callbacks.sendSticker?.(e.detail.document, e.detail.setId, e.detail.accessHash); },
      'tg-send-gif': (e: any) => { this.callbacks.sendGif?.(e.detail.document); },
      'tg-send-voice': (e: any) => {
        const detail = e?.detail || {};
        if (!this.callbacks.sendVoice) {
          log.info('[TGUI] voice send unavailable');
          this.setError(t(S.VOICE_SEND_UNAVAILABLE));
          return;
        }
        if (!detail.blob) {
          this.setError(t(S.VOICE_SEND_UNAVAILABLE));
          return;
        }
        try {
          const result = this.callbacks.sendVoice({
            blob: detail.blob,
            seconds: Number(detail.seconds) || 1,
            mimeType: detail.mimeType,
            waveform: Array.isArray(detail.waveform) ? detail.waveform : undefined,
          });
          Promise.resolve(result).catch((err: any) => {
            if (err) this.setError(String(err?.message || err));
          });
        } catch (err: any) {
          this.setError(String(err?.message || err));
        }
      },
      'tg-send-gift': () => { log.info('[TGUI] gift send unavailable'); this.setError(t(S.GIFT_SEND_UNAVAILABLE)); },
      'tg-send-media': (e: any) => { this.callbacks.sendMediaFiles?.(e.detail.files || [], e.detail.caption || ''); },
      'tg-attach-camera': () => { log.info('[TGUI] attach unavailable camera'); this.setError(t(S.ATTACH_UNAVAILABLE)); },
      'tg-attach-location': () => { log.info('[TGUI] attach unavailable location'); this.setError(t(S.ATTACH_UNAVAILABLE)); },
      'tg-attach-more': () => { log.info('[TGUI] attach unavailable more'); this.setError(t(S.ATTACH_UNAVAILABLE)); },
      'tg-typing': () => { this.callbacks.sendTyping(); },
      'tg-typing-stop': () => { this.callbacks.sendTypingCancel(); },
      'tg-auth-resend-code': () => { if (this.callbacks.resendCode) this.callbacks.resendCode(); else this.callbacks.sendCode(this._state.phone); },
      'tg-auth-request-qr': () => { this.callbacks.requestQrCode(); },
      'tg-auth-request-qr-preview': () => { (this.callbacks.requestQrPreview || this.callbacks.requestQrCode)?.(); },
      'tg-auth-set-lang': (e: any) => {
        this.dispatch({ type: 'SET_LANG_CODE', langCode: e.detail.langCode });
      },
    });
  }

  dispatch(action: UIAction) {
    if (this._dispatch) this._dispatch(action);
  }

  setTheme(theme: AppState['theme']) {
    this.dispatch({ type: 'SET_THEME', theme });
  }

  setPage(page: AppState['page']) {
    this.dispatch({ type: 'SET_PAGE', page });
  }
  setAuthStep(authStep: AppState['authStep']) {
    this.dispatch({ type: 'SET_AUTH_STEP', authStep });
  }
  setPhone(phone: string) { this.dispatch({ type: 'SET_PHONE', phone }); }
  setError(error: string) { this.dispatch({ type: 'SET_ERROR', error }); }
  setSessionId(id: string) { this.dispatch({ type: 'SET_SESSION_ID', id }); }
  setDialogs(dialogs: Dialog[]) { this.dispatch({ type: 'SET_DIALOGS', dialogs }); }
  setArchivedDialogs(dialogs: Dialog[]) { this.dispatch({ type: 'SET_ARCHIVED_DIALOGS', dialogs }); }
  setDialogFilters(filters: AppState['dialogFilters']) { this.dispatch({ type: 'SET_DIALOG_FILTERS', filters }); }
  setSelectedFolder(folderId: number) { this.dispatch({ type: 'SET_SELECTED_FOLDER', folderId }); }
  setStories(stories: AppState['stories']) { this.dispatch({ type: 'SET_STORIES', stories }); }
  setMessages(messages: Message[]) { this.dispatch({ type: 'SET_MESSAGES', messages }); }
  setTopics(topics: ForumTopic[]) { this.dispatch({ type: 'SET_TOPICS', topics }); }
  setTopicsLoading(v: boolean) { this.dispatch({ type: 'SET_TOPICS_LOADING', v }); }
  setSelectedTopic(topic: SelectedTopic | null) { this.dispatch({ type: 'SET_SELECTED_TOPIC', topic }); }
  setScrollRestore(key: string | null) { this.dispatch({ type: 'SET_SCROLL_RESTORE', key }); }
  setLoadingMessages(v: boolean) { this.dispatch({ type: 'SET_LOADING_MESSAGES', v }); }
  setConnectionStatus(status: AppState['connectionStatus']) { this.dispatch({ type: 'SET_CONNECTION_STATUS', status }); }
  addLog(text: string) { this.dispatch({ type: 'ADD_LOG', text }); }
  setTypingText(text: string) { this.dispatch({ type: 'SET_TYPING_TEXT', text }); }
  setDialogTyping(peerKey: string, text: string) { this.dispatch({ type: 'SET_DIALOG_TYPING', peerKey, text }); }
  setSelfUserId(userId: string) { this.dispatch({ type: 'SET_SELF_USER_ID', userId }); }
  setImageQuality(q: 'min' | 'medium' | 'max') {
    setPhotoQuality(q);
    this.dispatch({ type: 'SET_IMAGE_QUALITY', quality: q });
  }
  setContentFeatures(features: Partial<ContentFeatures>) { this.dispatch({ type: 'SET_CONTENT_FEATURES', features }); }
  setReactionHoverEffect(effect: AppState['reactionHoverEffect']) { this.dispatch({ type: 'SET_REACTION_HOVER_EFFECT', effect }); }
  setLangOptions(options: LangOption[]) { this.dispatch({ type: 'SET_LANG_OPTIONS', options }); }

  private registerBuiltinSkills() {
    const debugPlugin = new SkillPlugin({
      id: '_debug_',
      label: S.SIDEBAR_LOGS,
      icon: () => h('div', { class: 'ListItem__icon' }, 'L'),
      render: ({ state }) => h(DebugView, { state }),
    });
    const settingsPlugin = new SkillPlugin({
      id: '_settings_',
      label: S.SIDEBAR_SETTINGS,
      icon: () => h('div', { class: 'ListItem__icon' },
        h('svg', { width: '18', height: '18', viewBox: '0 0 24 24', fill: 'none' },
          h('path', {
            d: 'M19.14 12.94a1.5 1.5 0 0 0 0-1.88l1.5-1.83a.5.5 0 0 0 .1-.53l-1.42-2.46a.5.5 0 0 0-.48-.28l-2.34.37a1.5 1.5 0 0 0-1.63-.94L13.5 3.3a.5.5 0 0 0-.5-.3h-2.84a.5.5 0 0 0-.5.3l-.37 2.37a1.5 1.5 0 0 0-1.63.94l-2.34-.37a.5.5 0 0 0-.48.28L3.02 8.7a.5.5 0 0 0 .1.53l1.5 1.83a1.5 1.5 0 0 0 0 1.88l-1.5 1.83a.5.5 0 0 0-.1.53l1.42 2.46a.5.5 0 0 0 .48.28l2.34-.37a1.5 1.5 0 0 0 1.63.94l.37 2.37a.5.5 0 0 0 .5.3h2.84a.5.5 0 0 0 .5-.3l.37-2.37a1.5 1.5 0 0 0 1.63-.94l2.34.37a.5.5 0 0 0 .48-.28l1.42-2.46a.5.5 0 0 0-.1-.53l-1.5-1.83z',
            stroke: 'currentColor', 'stroke-width': '1.5', fill: 'none'
          }),
          h('circle', { cx: '12', cy: '12', r: '3', stroke: 'currentColor', 'stroke-width': '1.5', fill: 'none' })
        )
      ),
      render: ({ state, dispatch }) => h(SettingsView, { state, dispatch }),
    });

    const cachePlugin = new SkillPlugin({
      id: '_cache_',
      label: S.SIDEBAR_CACHE,
      icon: () => h('div', { class: 'ListItem__icon' }, 'C'),
      render: () => h(CacheView, {}),
    });

    this.registerSkills([debugPlugin, settingsPlugin, cachePlugin]);
  }

  registerSkills(skills: SkillPlugin[]) {
    for (const skill of skills) {
      this.pluginManager.registerPlugin(skill);
      this.pluginManager.activatePlugin(skill.metadata.name).catch(() => {});
    }
    this._pluginSkills = [...this._pluginSkills, ...skills];
    this.dispatch({
      type: 'SET_PLUGIN_SKILLS',
      skills: this._pluginSkills.map(s => ({ id: s.id, label: s.label })),
    });
  }

  updateDialogAvatar(peerId: string, peerType: string, url: string) {
    this.dispatch({ type: 'UPDATE_DIALOG_AVATAR', peerId, peerType, url });
  }

  scrollChatToBottom() {
    const el = document.getElementById('tg-msg-list-content');
    if (!el) return;
    const startedAt = Date.now();
    let lastTop = el.scrollTop;
    const pin = () => {
      if (!el.isConnected || Date.now() - startedAt > 800) return;
      const maxTop = Math.max(0, el.scrollHeight - el.clientHeight);
      if (el.scrollTop < lastTop) return;
      lastTop = el.scrollTop;
      if (el.scrollTop < maxTop - 2) {
        lastTop = maxTop;
        el.scrollTop = maxTop;
      }
      requestAnimationFrame(pin);
    };
    requestAnimationFrame(pin);
  }

  mount() {
  }

  destroy() {
    log.info('[TGUI] destroy start, _rootDom=', this._rootDom, '_rootDom.parentNode=', this._rootDom?.parentNode);
    this.detachInteractionListeners?.();
    this.detachInteractionListeners = null;
    if (this._rootDom && this._rootDom.parentNode) {
      log.info('[TGUI] destroy: removing rootDom from parent');
      this._rootDom.parentNode.removeChild(this._rootDom);
    }
    this._rootDom = null;
    log.info('[TGUI] destroy done');
  }
}
