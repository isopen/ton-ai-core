import { WorkerTelegramService } from '@/utils/worker-telegram-service';
import { TelegramUI, normalizeContentFeatures, normalizeReactionHoverEffect } from '@ton-ai/gram-ui';
import { setStrings, t, tpl, S } from '@ton-ai/gram-lang';
import { getBuiltinStrings } from '@ton-ai/gram-lang';
import type { AppState, TelegramUICallbacks, ContentFeatures, ReactionHoverEffectSetting } from '@ton-ai/gram-ui';
import { dbGet, dbSet, dbDel, dbCompact, setEncryptionKey } from '@/utils/db';
import { getGramDb } from '@/utils/gram-db';
import { setGramDb } from '@ton-ai/gram-db';
import { ingestUrlApiCreds, preloadApiCreds } from '@/utils/api-creds';
import { genId, LANG_CACHE_VERSION } from './gram-constants';
import type { GramState } from './gram-state';
import { createGramState } from './gram-state';
import {
  addLog, loadMessageCache, loadStoriesCache,
  setDialogsFromServer, loadCachedDialogs,
  fetchSelfUserId, fetchStories,
  loadOrphanedDialogs, loadEmojiPackMap,
  resetDialogsState,
} from './gram-utils';
import { loadStrings, fetchLangOptions, fetchCachedCountries } from './gram-lang';
import { createHandleUpdate, recoverUpdateGap } from './gram-updates';
import { createAuthCallbacks } from './gram-auth';
import { createCallbacks } from './gram-callbacks';
import { setupEventListeners, warmupEmojiPipeline } from './gram-events';
import { setupStoryStreaming } from './gram-story-stream';
import { getLogger } from '@ton-ai/gram-debug';

const bootLog = getLogger('gram-browser:history');

export class GramApp {
  private s: GramState;

  constructor() {
    this.s = createGramState();
  }

  async init(container: HTMLDivElement): Promise<void> {
    const s = this.s;

    try { ingestUrlApiCreds(); } catch {}
    try { container.style.visibility = 'hidden'; } catch {}
    setupEventListeners(s);
    const authCallbacks = createAuthCallbacks(s, () => s.tgService.current);
    let callbacks: TelegramUICallbacks;
    const appCallbacks = createCallbacks(s, () => callbacks);
    callbacks = { ...authCallbacks, ...appCallbacks } as TelegramUICallbacks;
    s.reloadHistoryRef.current = () => {
      try { callbacks.loadHistory(); } catch {}
    };
    try {
      setStrings({ ...(getBuiltinStrings('en') || {}) });
    } catch {}
    try {
      import('@ton-ai/gram-ui').then(m => (m as any).scheduleQrPreload?.()).catch(() => {});
      if (typeof (globalThis as any).requestIdleCallback === 'function') {
        (globalThis as any).requestIdleCallback(() => {
          import('@ton-ai/gram-ui').then(m => (m as any).preloadQrModule?.().catch(() => {})).catch(() => {});
        }, { timeout: 2000 });
      }
    } catch {}

    let earlyService: WorkerTelegramService | null = (typeof window !== 'undefined' ? (window as any).__earlyGramService as WorkerTelegramService : null) || null;
    if (!earlyService) {
      let tmpSid = s.sessionIdRef.current;
      if (!tmpSid) {
        tmpSid = genId();
      }
      earlyService = new WorkerTelegramService(tmpSid, (msg) => addLog(s, msg), () => {});
      (window as any).__earlyGramService = earlyService;
      s.tgService.current = earlyService;
      earlyService.warmUp?.(2).catch(() => {});
    } else {
      s.tgService.current = earlyService;
    }

    const bgSetup = (async () => {
      setGramDb(getGramDb());
      await preloadApiCreds();
      const saved = await dbGet<string>('sessionId');
      if (saved) { s.sessionIdRef.current = saved; }
      else {
        s.sessionIdRef.current = genId();
        dbSet('sessionId', s.sessionIdRef.current).catch(() => {});
      }
      if (earlyService && s.sessionIdRef.current !== (earlyService as any).config?.sessionId) {
        (earlyService as any).config.sessionId = s.sessionIdRef.current;
      }

      earlyService!.connect(2).catch(() => {});
      await setEncryptionKey(s.sessionIdRef.current);
      let initialTheme: 'light' | 'dark' = 'light';
      try {
        const saved = await dbGet<string>('theme');
        if (saved === 'light' || saved === 'dark') initialTheme = saved as 'light' | 'dark';
      } catch {}
      let initialQuality: 'min' | 'medium' | 'max' = 'max';
      try {
        const q = await dbGet<string>('imageQuality');
        if (q === 'min' || q === 'medium' || q === 'max') initialQuality = q as 'min' | 'medium' | 'max';
      } catch {}
      let initialAnimations = true;
      try {
        const a = await dbGet<boolean>('animationsEnabled');
        if (typeof a === 'boolean') initialAnimations = a;
      } catch {}
      let initialContentFeatures: ContentFeatures | undefined;
      try {
        const raw = await dbGet<Partial<ContentFeatures>>('contentFeatures');
        if (raw && typeof raw === 'object') initialContentFeatures = normalizeContentFeatures(raw);
      } catch {}
      let initialReactionHoverEffect: ReactionHoverEffectSetting = 'random';
      try {
        const raw = await dbGet<string>('reactionHoverEffect');
        if (raw !== undefined) initialReactionHoverEffect = normalizeReactionHoverEffect(raw);
      } catch {}
      let initialMapProvider: 'google' | 'yandex' | 'dgis' = 'google';
      try {
        const mp = await dbGet<string>('mapProvider');
        if (mp === 'google' || mp === 'yandex' || mp === 'dgis') initialMapProvider = mp;
      } catch {}
      let initialFontSize = 14;
      try {
        const fs = await dbGet<number>('messageFontSize');
        if (typeof fs === 'number' && Number.isFinite(fs)) initialFontSize = Math.min(30, Math.max(12, fs));
      } catch {}
      let initialFontFractional = false;
      try {
        const ff = await dbGet<boolean>('messageFontFractional');
        if (typeof ff === 'boolean') initialFontFractional = ff;
      } catch {}
      let initialBubbleRadius = 16;
      try {
        const br = await dbGet<number>('messageBubbleRadius');
        if (typeof br === 'number' && Number.isFinite(br)) initialBubbleRadius = Math.min(24, Math.max(0, Math.round(br)));
      } catch {}
      let initialAvatarRadius = 28;
      try {
        const ar = await dbGet<number>('avatarRadius');
        if (typeof ar === 'number' && Number.isFinite(ar)) initialAvatarRadius = Math.min(28, Math.max(0, Math.round(ar)));
      } catch {}
      const [bootAuthenticated, bootInvalidated] = await Promise.all([
        dbGet<string>('authenticated'),
        dbGet<string>('authInvalidated'),
      ]);
      const bootDialogs = !!bootAuthenticated && !bootInvalidated;
      const tguiEarly = new TelegramUI(container, callbacks, {
        page: (bootDialogs ? 'dialogs' : 'auth') as AppState['page'],
        authStep: (bootDialogs ? 'loading' : 'phone') as AppState['authStep'],
        theme: initialTheme as AppState['theme'],
        imageQuality: initialQuality as AppState['imageQuality'],
        animationsEnabled: initialAnimations,
        contentFeatures: initialContentFeatures ?? normalizeContentFeatures(),
        reactionHoverEffect: initialReactionHoverEffect,
        mapProvider: initialMapProvider,
        messageFontSize: initialFontSize,
        messageFontFractional: initialFontFractional,
        messageBubbleRadius: initialBubbleRadius,
        avatarRadius: initialAvatarRadius,
        dialogs: [],
        connectionStatus: 'connecting' as AppState['connectionStatus'],
      });
      s.tgui.current = tguiEarly;
      try { container.style.visibility = ''; } catch {}
      await Promise.allSettled([
        loadEmojiPackMap(),
        loadOrphanedDialogs(s),
        loadMessageCache(s),
        loadCachedDialogs(s),
        loadStoriesCache(s),
      ]);
      setTimeout(() => dbCompact().catch(() => {}), 5000);
      const langCode = await getLangCode();
      const cacheKey = 'langStrings_' + LANG_CACHE_VERSION + '_' + langCode;
      try {
        let cached = await dbGet<Record<string, string>>(cacheKey);
        if (!cached || Object.keys(cached).length === 0) {
          const oldKey = 'langStrings_' + langCode;
          cached = await dbGet<Record<string, string>>(oldKey);
        }
        const extra = { ...(getBuiltinStrings('en') || {}) };
        setStrings({ ...extra, ...(cached || {}) });
        if (cached) s.tgui.current?.dispatch({ type: 'SET_LANG_CODE', langCode });
      } catch {}
    })();

    await bgSetup.catch(() => {});
    const [savedLang2, savedId2, authInvalidated, wasAuthenticated] = await Promise.all([
      dbGet<string>('langCode'),
      dbGet<string>('sessionId'),
      dbGet<string>('authInvalidated'),
      dbGet<string>('authenticated'),
    ]);
    const savedLang = savedLang2;
    const savedId = savedId2 || s.sessionIdRef.current;
    const service = s.tgService.current as WorkerTelegramService;
    let bootAuthState: 'none' | 'code_sent' | 'password_needed' | 'authenticated' = 'none';
    try {
      bootAuthState = await service.getAuthState();
    } catch {}
    let liveAuthed = bootAuthState === 'authenticated';
    if (liveAuthed) service.authenticated = true;
    bootLog.info('[boot] wasAuthenticated=' + !!wasAuthenticated + ' authInvalidated=' + !!authInvalidated + ' liveAuthed=' + liveAuthed);
    if (savedLang) s.tgui.current!.dispatch({ type: 'SET_LANG_CODE', langCode: savedLang });
    if (liveAuthed && !authInvalidated) {
      s.tgui.current!.dispatch({ type: 'SET_PAGE', page: 'dialogs' as any });
      s.tgui.current!.dispatch({ type: 'SET_AUTH_STEP', authStep: 'loading' as any });
    }
    const handleUpdate = createHandleUpdate(s);
    (service as any).onUpdate = handleUpdate;
    try { (service as any).workerClient?.onUpdate?.((msg: any) => handleUpdate(msg.constructorId, msg.data)); } catch {}

    service.onAuthInvalidated = async () => {
      const prevPage = s.tgui.current?.state?.page;
      const curStep = s.tgui.current?.state?.authStep;
      const isAuthenticatedNow = await dbGet<string>('authenticated');
      const wasDialogs = prevPage === 'dialogs' || !!isAuthenticatedNow;
      resetDialogsState(s);
      s.tgui.current?.setConnectionStatus('disconnected');
      s.tgui.current?.setPage('auth');

      if (curStep !== 'qr_login' && wasDialogs) {
        s.tgui.current?.setAuthStep('phone');
      }

      if (wasDialogs && curStep !== 'qr_login') {
        s.tgui.current?.setError(t(S.AUTH_SESSION_TERMINATED));
      } else if (!s.tgui.current?.state?.error) {
        s.tgui.current?.setError('');
      }
      await dbDel('authenticated').catch(() => {});
      await dbSet('authInvalidated', '1').catch(() => {});
    };
    await dbDel('authInvalidated').catch(() => {});

    const abortController = new AbortController();
    const timeoutId = setTimeout(() => abortController.abort(), 15000);
    let connectDone = false;
    let bootRecovered = false;
    const doConnect = async () => {
      await service.connect(2, abortController.signal);
      connectDone = true;
      clearTimeout(timeoutId);
    };
    const recoverAuthAfterConnect = async () => {
      if (liveAuthed) return;
      try {
        const freshAuthState = await service.getAuthState();
        if (freshAuthState === 'authenticated') {
          liveAuthed = true;
          service.authenticated = true;
          bootRecovered = true;
          bootLog.info('[boot] recovered authenticated after connect');
          await dbSet('authenticated', '1').catch(() => {});
          await dbDel('authInvalidated').catch(() => {});
          if (!s.tgui.current) return;
          warmupEmojiPipeline(s);
          s.tgui.current.setConnectionStatus('connected');
          s.tgui.current.setPage('dialogs');
          void setupStoryStreaming(s);
          void service.warmDownloadDcs?.([2])?.catch(() => {});
          void fetchStories(s);
          try {
            await fetchSelfUserId(s);
            const dialogsResult = await service.fetchDialogs();
            if (dialogsResult) setDialogsFromServer(s, dialogsResult);
          } catch (e: any) {
            addLog(s, tpl(S.LOG_GET_DIALOGS_ERROR, { error: e.message }));
          }
          warmupEmojiPipeline(s);
        }
      } catch {}
    };
    if (!wasAuthenticated) {
      doConnect().then(() => recoverAuthAfterConnect()).catch(async (e) => {
        clearTimeout(timeoutId);
        addLog(s, 'Connect error: ' + ((e as any)?.message || 'unknown'));
        await dbDel('authenticated').catch(() => {});
        if (s.tgui.current && s.tgui.current.state.authStep === 'phone') {
          s.tgui.current.setConnectionStatus('disconnected');
        }
      });
    } else {
      try {
        await doConnect();
      } catch (e) {
        clearTimeout(timeoutId);
        addLog(s, 'Connect error: ' + ((e as any)?.message || 'unknown'));
        await dbDel('authenticated').catch(() => {});
        if (s.tgui.current) {
          s.tgui.current.setConnectionStatus('disconnected');
          s.tgui.current.setPage('auth');
          s.tgui.current.setAuthStep('phone');
          s.tgui.current.setError(t(S.APP_CONNECTION_FAILED));
        }
        return;
      }
    }
    if (wasAuthenticated && !connectDone) {
      try { await new Promise(r => setTimeout(r, 500)); } catch {}
      if (!connectDone) {
        try { await new Promise<void>((res, rej) => { const t = setInterval(() => { if (connectDone) { clearInterval(t); res(); } }, 100); setTimeout(() => { clearInterval(t); rej(new Error('connect timeout')); }, 10000); }); } catch {}
      }
    }
    if (!liveAuthed && connectDone) {
      await recoverAuthAfterConnect();
    }
    if (s.tgService.current?.authenticated) {
      void recoverUpdateGap(s);
    }

    const langDeps = { tgui: s.tgui, tgService: s.tgService };
    const loadStringsFn = (code?: string) => loadStrings(langDeps, code);
    s.loadStringsRef.current = loadStringsFn;

    s.tgui.current!.setSessionId(savedId);
    addLog(s, t(S.LOG_CONNECTED));

    (async () => {
      if (!s.tgui.current) return;
      try {
        await loadStringsFn();
      } catch {}
      try {
        const countries = await fetchCachedCountries(langDeps);
        if (countries.length > 0) {
          s.tgui.current?.dispatch({ type: 'SET_COUNTRIES', countries });
          const browserLang = (typeof navigator !== 'undefined' ? navigator.language : 'en').split('-')[0].toLowerCase();
          const preferred = countries.find(c => c.iso2 === browserLang.toUpperCase())
            || countries.find(c => c.phoneCode === '1')
            || countries[0];
          s.tgui.current?.dispatch({ type: 'SET_COUNTRY_ISO2', countryIso2: preferred.iso2 });
        }
      } catch {}
      try {
        const opts = await fetchLangOptions(langDeps);
        if (opts.length > 0) {
          s.tgui.current?.setLangOptions(opts);
        }
      } catch {}
    })();

    if (liveAuthed) {
      await dbSet('authenticated', '1').catch(() => {});
      await dbDel('authInvalidated').catch(() => {});
      s.tgui.current!.setConnectionStatus('connected');
      s.tgui.current!.setPage('dialogs');
      if (bootRecovered) return;
      warmupEmojiPipeline(s);
      void setupStoryStreaming(s);
      void service.warmDownloadDcs?.([2])?.catch(() => {});
      void fetchStories(s);
      try {
        await fetchSelfUserId(s);
        const dialogsResult = await service.fetchDialogs();
        if (dialogsResult) {
          setDialogsFromServer(s, dialogsResult);
        }
      } catch (e: any) {
        addLog(s, tpl(S.LOG_GET_DIALOGS_ERROR, { error: e.message }));
      }
    } else {
      await dbDel('authenticated').catch(() => {});
      s.tgui.current!.setPage('auth');
      resetDialogsState(s);
      try {
        try {
          bootAuthState = await service.getAuthState();
        } catch {}
        const state = bootAuthState;
        if (state === 'code_sent') {
          try {
            const [ph, hh] = await Promise.all([
              dbGet<string>('authPhone').catch(() => ''),
              dbGet<string>('authPhoneHash').catch(() => ''),
            ]);
            if (ph) s.tgui.current!.dispatch({ type: 'SET_PHONE', phone: ph });
            if (hh) s.tgui.current!.dispatch({ type: 'SET_PHONE_CODE_HASH', hash: hh });
          } catch {}
          s.tgui.current!.setAuthStep('code');
        }
        else if (state === 'password_needed') s.tgui.current!.setAuthStep('password');
        else s.tgui.current!.setAuthStep('phone');
      } catch {
        s.tgui.current!.setAuthStep('phone');
      }
    }
  }

  destroy(): void {
    const s = this.s;
    s.tgui.current?.destroy();
    s.tgui.current = null;
    for (const fn of s.cleanupFns) fn();
    s.cleanupFns = [];
  }
}

async function getLangCode(): Promise<string> {
  const stored = await dbGet<string>('langCode');
  if (stored) return stored;
  const nav = typeof navigator !== 'undefined' ? navigator.language : 'en';
  return nav.split(/[-_]/)[0] || 'en';
}
