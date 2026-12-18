import { getLogger, isEnabled } from '@ton-ai/gram-debug';
import type { MediaHost, MediaTransport, MediaMessageLike, PhotoCacheProbeResult, EmojiKind } from './types.js';
import type { EmojiPipeline } from './emoji.js';
import { EmojiPipelineImpl } from './emoji.js';
import { PickerPipelineImpl } from './picker.js';

const log = getLogger('gram-media');

const sourceDiag = getLogger('gram-media:source-diag');

const EMPTY_CHAT_MSG_ID = 'empty-chat';
const STREAM_SOURCE = 'stream';
const PHOTO_URL_CACHE_MAX = 200;
const PROBE_MSG_LIMIT = 60;
const PROBE_LRU_MAX = 600;
const DOC_SOURCE_LRU_MAX = 2048;

function isLocalCacheSource(cacheSource: string | undefined): cacheSource is 'memory' | 'persisted' {
    return cacheSource === 'memory' || cacheSource === 'persisted';
}
const MAX_ACTIVE_BLOB_URLS = 4096;
const TGS_JSON_TTL_MS = 30 * 60 * 1000;
const TGS_JSON_CACHE_MAX = 300;
const TGS_JSON_HARD_MAX = 600;
const TGS_JSON_EVICT_GRACE_MS = 5 * 60 * 1000;
const STICKER_SET_TTL_MS = 30 * 60 * 1000;
const MAX_PARALLEL_PHOTOS = 16;
const MAX_PARALLEL_AVATARS = 32;
const PHOTO_DOWNLOAD_DEADLINE_MS = 60_000;
const PHOTO_REFRESH_TIMEOUT_MS = 20_000;
const PHOTO_QUEUED_KEYS_MAX = 512;

let queueSeq = 0;
const AVATAR_REDISPATCH_DELAY_MS = 10_000;
const AVATAR_REQUEUE_MAX = 5;

function withDeadline<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
    return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(message)), ms);
        promise.then(
            (v) => { clearTimeout(timer); resolve(v); },
            (e) => { clearTimeout(timer); reject(e); }
        );
    });
}

export type QueueKey = 'video_queue' | 'gif_queue' | 'photo_queue' | 'emoji_dialog_queue' | 'emoji_chat_queue' | 'emoji_fx_prefetch_queue' | 'dice_queue' | 'tgs_queue';
const QUEUE_CONCURRENCY: Record<QueueKey, number> = { video_queue: 1, gif_queue: 4, photo_queue: 4, emoji_dialog_queue: 16, emoji_chat_queue: 16, emoji_fx_prefetch_queue: 2, dice_queue: 4, tgs_queue: 8 };
const DOC_DOWNLOAD_BATCH = 4;
const DOC_PENDING_TTL_MS = 30_000;
const STREAM_BLACKLIST_TTL_MS = 60_000;

export const DOWNLOAD_PRIORITY_MIN = 1;
export const DOWNLOAD_PRIORITY_MAX = 32;

export function normalizeDownloadPriority(p: number): number {
    if (!Number.isFinite(p)) return DOWNLOAD_PRIORITY_MIN;
    return Math.min(DOWNLOAD_PRIORITY_MAX, Math.max(DOWNLOAD_PRIORITY_MIN, Math.round(p)));
}

export class GramMediaRouter {
    readonly debug: boolean;

    private activeBlobUrls = new Set<string>();

    private externalBlobUrlHolders = new Map<string, number>();
    private emojiBlobUrls = new Set<string>();
    private tgsJsonByUrl = new Map<string, string>();
    private tgsJsonByUrlTs = new Map<string, number>();
    private tgsJsonSweepAt = 0;

    private photoUrlCache = new Map<string, string>();
    private probedCacheKeys = new Set<string>();

    private docSourcesByDocId = new Map<string, string>();

    private docReprobeIds = new Set<string>();
    private photoQueue: Array<{ photo: any; sizeType: string; messageId: number | string; ctx?: string; priority: number; seq: number }> = [];
    private photoQueuedKeys = new Set<string>();
    private photoInFlight = 0;
    private photoInFlightByKey = new Set<string>();
    private avatarQueue: Array<{ photo: any; sizeType: string; messageId: string; priority: number; seq: number }> = [];
    private avatarQueuedKeys = new Set<string>();
    private avatarInFlight = 0;
    private avatarInFlightByKey = new Set<string>();

    private stickerSetCache = new Map<string, { set: any; hash: number; expiresAt: number }>();
    private emojiStickersListCache: { sets: any[]; hash: number; expiresAt: number } | null = null;
    private emojiStickersListPending: Promise<any[]> | null = null;
    private stickerDocsById = new Map<string, any>();

    private visibleMessageIds = new Set<number>();
    private viewportKnown = false;

    private documentDownloadGen = 0;
    private documentPending = new Map<number | string, number>();
    private downloadQueues: Record<QueueKey, Array<{ document: any; messageId: number | string; mime: string; priority: number; ctx?: string; offset?: number; limit?: number }>> = { video_queue: [], gif_queue: [], photo_queue: [], emoji_dialog_queue: [], emoji_chat_queue: [], emoji_fx_prefetch_queue: [], dice_queue: [], tgs_queue: [] };
    private downloadInProgress: Record<QueueKey, number> = { video_queue: 0, gif_queue: 0, photo_queue: 0, emoji_dialog_queue: 0, emoji_chat_queue: 0, emoji_fx_prefetch_queue: 0, dice_queue: 0, tgs_queue: 0 };
    private downloadQueueMicrotasks = new Set<QueueKey>();
    private documentRetryCounts = new Map<number | string, number>();
    private documentRetryTimers = new Map<number | string, ReturnType<typeof setTimeout>>();
    private retryPendingDocs = new Set<number | string>();

    readonly emoji: EmojiPipeline;
    readonly picker: PickerPipelineImpl;

    constructor(private host: MediaHost) {
        this.debug = host.debug ?? true;
        this.emoji = new EmojiPipelineImpl(this);
        this.picker = new PickerPipelineImpl(this);
    }

    get transport(): MediaTransport | null {
        return this.host.tgService.current;
    }

    get dispatch(): (action: Record<string, any>) => void {
        return this.host.dispatch;
    }

    emitWindow(event: string, detail?: any): void {
        window.dispatchEvent(new CustomEvent(event, { detail }));
    }

    attach(): void {
        const w = window;
        const onDownloadPhoto = (e: Event) => {
            const { photo, sizeType, messageId, ctx, priority } = (e as CustomEvent).detail || {};
            if (!photo || !sizeType || messageId == null) return;
            const photoPriority = normalizeDownloadPriority(typeof priority === 'number' ? priority : 1);
            if (typeof messageId === 'string' && messageId.startsWith('avatar_')) {
                const dk = messageId + '_' + sizeType + '_' + (photo?.id ?? '');
                if (this.avatarQueuedKeys.has(dk)) {
                    this.bumpPhotoPriority(this.avatarQueue, messageId, sizeType, photo?.id, photoPriority);
                    return;
                }
                this.avatarQueuedKeys.add(dk);
                if (this.avatarQueuedKeys.size > PHOTO_QUEUED_KEYS_MAX) {
                    const first = this.avatarQueuedKeys.values().next().value;
                    if (first !== undefined) this.avatarQueuedKeys.delete(first);
                }
                this.avatarQueue.push({ photo, sizeType, messageId, priority: photoPriority, seq: ++queueSeq });
                this.processAvatarQueue();
                return;
            }
            const dk = String(messageId) + '_' + sizeType + '_' + (photo?.id ?? '');
            if (this.photoQueuedKeys.has(dk)) {
                this.bumpPhotoPriority(this.photoQueue, messageId, sizeType, photo?.id, photoPriority);
                return;
            }
            this.photoQueuedKeys.add(dk);
            if (this.photoQueuedKeys.size > PHOTO_QUEUED_KEYS_MAX) {
                const first = this.photoQueuedKeys.values().next().value;
                if (first !== undefined) this.photoQueuedKeys.delete(first);
            }
            this.photoQueue.push({ photo, sizeType, messageId, ctx, priority: photoPriority, seq: ++queueSeq });
            this.processPhotoQueue();
        };
        w.addEventListener('tg-download-photo', onDownloadPhoto);

        const onDownloadDocumentThumb = (e: Event) => {
            const { document, messageId, thumbType } = (e as CustomEvent).detail || {};
            if (!document || messageId == null || !thumbType) return;
            void this.downloadDocumentThumb(document, messageId, thumbType);
        };
        w.addEventListener('tg-download-document-thumb', onDownloadDocumentThumb);

        const onStreamFailed = (e: Event) => {
            const detail = (e as CustomEvent).detail || {};
            this.markStreamFailed(detail.documentId, detail.messageId);
        };
        w.addEventListener('tg-media-stream-failed', onStreamFailed);

        const onDownloadDocument = (e: Event) => {
            const { document: docParam, messageId, priority = 0, ctx } = (e as CustomEvent).detail || {};
            this.queueDocumentDownload(docParam, messageId, priority, ctx);
        };
        w.addEventListener('tg-download-document', onDownloadDocument);

        const onCancelDocument = (e: Event) => {
            const messageId = (e as CustomEvent).detail?.messageId;
            if (messageId == null) return;
            this.cancelDocumentDownload(messageId, true);
        };
        w.addEventListener('tg-cancel-document-download', onCancelDocument);

        const onMediaViewport = (e: Event) => {
            const detail = (e as CustomEvent).detail || {};
            const ids: unknown[] = Array.isArray(detail.ids) ? detail.ids : [];
            const next = new Set<number>();
            for (const id of ids) {
                const n = Number(id);
                if (Number.isFinite(n)) next.add(n);
            }
            this.viewportKnown = true;
            this.visibleMessageIds = next;
            this.processPhotoQueue();
            this.reprocessDocumentQueues();
        };
        w.addEventListener('tg-media-viewport', onMediaViewport);

        const onRetainBlobUrl = (e: Event) => {
            const { url } = (e as CustomEvent).detail || {};
            const key = String(url || '');
            if (!key.startsWith('blob:')) return;
            this.externalBlobUrlHolders.set(key, (this.externalBlobUrlHolders.get(key) || 0) + 1);
        };
        const onReleaseBlobUrl = (e: Event) => {
            const { url } = (e as CustomEvent).detail || {};
            const key = String(url || '');
            if (!key.startsWith('blob:')) return;
            const count = (this.externalBlobUrlHolders.get(key) || 1) - 1;
            if (count <= 0) this.externalBlobUrlHolders.delete(key);
            else this.externalBlobUrlHolders.set(key, count);
        };
        w.addEventListener('tg-retain-blob-url', onRetainBlobUrl);
        w.addEventListener('tg-release-blob-url', onReleaseBlobUrl);

        this.emoji.attach(w);
        this.picker.attach(w);

        this.host.cleanupFns.push(() => {
            w.removeEventListener('tg-download-photo', onDownloadPhoto);
            w.removeEventListener('tg-download-document-thumb', onDownloadDocumentThumb);
            w.removeEventListener('tg-download-document', onDownloadDocument);
            w.removeEventListener('tg-cancel-document-download', onCancelDocument);
            w.removeEventListener('tg-media-stream-failed', onStreamFailed);
            w.removeEventListener('tg-media-viewport', onMediaViewport);
            w.removeEventListener('tg-retain-blob-url', onRetainBlobUrl);
            w.removeEventListener('tg-release-blob-url', onReleaseBlobUrl);
            this.emoji.detach(w);
            this.picker.detach(w);
        });
    }

    private rememberDocSource(docId: string, cacheSource: string | undefined): void {
        if (!docId) return;
        const id = String(docId);
        if (isEnabled('gram-media:source-diag') && cacheSource && !isLocalCacheSource(cacheSource)) {
            sourceDiag.debug('[media-source] NETWORK doc=' + id + ' from=' + cacheSource + ' (this view really went to a DC)');
        }
        if (!isLocalCacheSource(cacheSource)) {
            this.docSourcesByDocId.delete(id);
            this.docReprobeIds.add(id);
            if (this.docReprobeIds.size > DOC_SOURCE_LRU_MAX) {
                const oldest = this.docReprobeIds.values().next().value;
                if (oldest !== undefined) this.docReprobeIds.delete(oldest);
            }
            return;
        }
        this.docReprobeIds.delete(id);
        const prev = this.docSourcesByDocId.get(id);
        if (prev === cacheSource) return;
        this.docSourcesByDocId.delete(id);
        this.docSourcesByDocId.set(id, cacheSource);
        if (this.docSourcesByDocId.size > DOC_SOURCE_LRU_MAX) {
            const oldest = this.docSourcesByDocId.keys().next().value;
            if (oldest !== undefined) this.docSourcesByDocId.delete(oldest);
        }
    }

    knownDocSource(docId: string | number | undefined | null): string | undefined {
        if (docId == null || docId === '') return undefined;
        return this.docSourcesByDocId.get(String(docId));
    }

    private publishKnownDocSources(docToKeys: Map<string, Array<number | string>>): Array<string> {
        const unknown: Array<string> = [];
        for (const [docId, keys] of docToKeys) {
            const known = this.docSourcesByDocId.get(docId);

            if (known && !this.docReprobeIds.has(docId)) {
                for (const key of keys) {
                    this.host.dispatch({ type: 'UPDATE_MESSAGE_DOCUMENT_SOURCE', messageId: key, cacheSource: known });
                }
                continue;
            }

            if (!this.markProbeKey('d:' + docId) && !this.markProbeKey('d2:' + docId)) continue;
            unknown.push(docId);
        }
        return unknown;
    }

    injectCachedDocumentSources(msgs: MediaMessageLike[]): Promise<void> {
        const docToMsgs = new Map<string, number[]>();
        for (const m of this.probeWindow(msgs)) {
            const doc = m.media?.document;
            if (!doc?.id) continue;
            const docId = doc.id.toString();
            if (!docToMsgs.has(docId)) docToMsgs.set(docId, []);
            if (!docToMsgs.get(docId)!.includes(m.id)) docToMsgs.get(docId)!.push(m.id);
        }
        if (docToMsgs.size === 0) return Promise.resolve();
        const unknown = this.publishKnownDocSources(docToMsgs as unknown as Map<string, Array<number | string>>);
        if (unknown.length === 0) return Promise.resolve();
        const documents = unknown.map(id => ({ id }));
        return (this.transport?.batchCheckDocumentCache(documents) || Promise.resolve({} as Record<string, string>)).then((cacheResult) => {
            const result = cacheResult || {};
            if (isEnabled('gram-media:source-diag')) {
                const hits = Object.keys(result).length;
                sourceDiag.debug('[media-source] probe asked=' + unknown.length + ' local=' + hits + ' missing=' + (unknown.length - hits));
                for (const [docId, cacheSource] of Object.entries(result)) {
                    sourceDiag.debug('[media-source] probe HIT doc=' + docId + ' from=' + cacheSource);
                }
            }
            for (const [docId, cacheSource] of Object.entries(result)) {
                this.rememberDocSource(docId, cacheSource);
                const msgIds = docToMsgs.get(docId);
                if (msgIds) {
                    for (const msgId of msgIds) {
                        this.host.dispatch({ type: 'UPDATE_MESSAGE_DOCUMENT_SOURCE', messageId: msgId, cacheSource });
                    }
                }
            }
        });
    }

    probeEmojiSources(docIds: Array<string | number>): Promise<void> {
        const docToKeys = new Map<string, Array<number | string>>();
        for (const raw of docIds) {
            if (raw == null || raw === '') continue;
            const docId = String(raw);
            const key = 'emojipack-' + docId;
            const list = docToKeys.get(docId);
            if (list) {
                if (!list.includes(key)) list.push(key);
            } else {
                docToKeys.set(docId, [key]);
            }
        }
        if (docToKeys.size === 0) return Promise.resolve();
        const unknown = this.publishKnownDocSources(docToKeys);
        if (unknown.length === 0) return Promise.resolve();
        const documents = unknown.map(id => ({ id }));
        return (this.transport?.batchCheckDocumentCache(documents) || Promise.resolve({} as Record<string, string>)).then((cacheResult) => {
            const result = cacheResult || {};
            if (isEnabled('gram-media:source-diag')) {
                const hits = Object.keys(result).length;
                sourceDiag.debug('[media-source] emoji probe asked=' + unknown.length + ' local=' + hits + ' missing=' + (unknown.length - hits));
                for (const [docId, cacheSource] of Object.entries(result)) {
                    sourceDiag.debug('[media-source] emoji probe HIT doc=' + docId + ' from=' + cacheSource);
                }
            }
            for (const [docId, cacheSource] of Object.entries(result)) {
                if (!cacheSource) continue;
                this.rememberDocSource(docId, cacheSource);
                for (const key of docToKeys.get(docId) || []) {
                    this.host.dispatch({ type: 'UPDATE_MESSAGE_DOCUMENT_SOURCE', messageId: key, cacheSource });
                }
            }
        });
    }

    prefetchPhotoCaches(msgs: MediaMessageLike[]): Promise<void> {
        const requests: Array<{ photo: any; sizeType: string }> = [];
        for (const m of this.probeWindow(msgs)) {
            const photo = m.media?.photo;
            if (!photo?.sizes) continue;
            for (const size of photo.sizes) {
                if (size.url || size.src) continue;
                const probeKey = 'p:' + photo.id + '_' + size.type;
                if (!this.markProbeKey(probeKey)) continue;
                requests.push({ photo, sizeType: size.type });
            }
        }
        if (requests.length === 0) return Promise.resolve();
        return (this.transport?.batchCheckPhotoCache(requests) || Promise.resolve({} as Record<string, string>)).then((cacheResult) => {
            for (const [cacheKey, url] of Object.entries(cacheResult)) {
                if (!url) continue;
                const match = /^(.*)_thumb_(.+)$/.exec(cacheKey);
                this.photoUrlCacheSet(match ? match[1] + '_' + match[2] : cacheKey, url);
            }
        });
    }

    injectCachedPhotoUrls(msgs: MediaMessageLike[]): PhotoCacheProbeResult {
        const cachedIds: number[] = [];
        let changedAny = false;
        const messages = msgs.map(m => {
            const photo = m.media?.photo;
            if (!photo?.sizes) return m;
            const photoId = photo.id;
            if (!photoId) return m;
            let changed = false;
            const newSizes = photo.sizes.map((s: any) => {
                if (s.url || s.src) return s;
                const ck = this.getPhotoCacheKey(photo, s.type);
                const url = this.photoUrlCache.get(ck);
                if (url) { changed = true; return { ...s, url }; }
                return s;
            });
            if (!changed) return m;
            changedAny = true;
            cachedIds.push(m.id);
            return { ...m, media: { ...m.media, photo: { ...photo, sizes: newSizes } } };
        });
        if (!changedAny) return { messages: msgs, cachedIds: [] };
        return { messages, cachedIds };
    }

    private downloadActiveIds = new Set<number | string>();

    private isDownloadActive(messageId: number | string): boolean {
        if (this.downloadActiveIds.has(messageId)) return true;
        const prefix = String(messageId) + '_';
        for (const key of this.photoInFlightByKey) {
            if (key === String(messageId) || key.startsWith(prefix)) return true;
        }
        for (const key of this.avatarInFlightByKey) {
            if (key === String(messageId) || key.startsWith(prefix)) return true;
        }
        return false;
    }

    cancelDocumentDownload(messageId: number | string, onlyIfPending = true): boolean {
        if (onlyIfPending && this.isDownloadActive(messageId)) return false;
        let cancelled = false;
        const keys = Object.keys(this.downloadQueues) as QueueKey[];
        for (const key of keys) {
            const q = this.downloadQueues[key];
            for (let i = q.length - 1; i >= 0; i--) {
                if (q[i].messageId === messageId) {
                    q.splice(i, 1);
                    cancelled = true;
                }
            }
        }
        const dropByMessage = (arr: Array<{ messageId: number | string }>): void => {
            for (let i = arr.length - 1; i >= 0; i--) {
                if (arr[i].messageId === messageId) {
                    arr.splice(i, 1);
                    cancelled = true;
                }
            }
        };
        dropByMessage(this.photoQueue);
        dropByMessage(this.avatarQueue);
        const prefix = String(messageId) + '_';
        for (const set of [this.photoQueuedKeys, this.avatarQueuedKeys]) {
            for (const k of [...set]) {
                if (k === String(messageId) || k.startsWith(prefix)) {
                    set.delete(k);
                    cancelled = true;
                }
            }
        }
        if (this.documentPending.delete(messageId)) cancelled = true;
        {
            const retryTimer = this.documentRetryTimers.get(messageId);
            if (retryTimer) {
                clearTimeout(retryTimer);
                this.documentRetryTimers.delete(messageId);
                cancelled = true;
            }
        }
        if (this.retryPendingDocs.delete(messageId)) cancelled = true;
        this.downloadProgressLast.delete(messageId);
        if (cancelled && typeof messageId === 'string' && this.isEmojiKey(messageId)) {
            this.emoji.clearEmojiDownloads([this.emojiDocIdOf(messageId)]);
        }
        return cancelled;
    }

    cancelDocumentDownloads(): void {
        this.documentDownloadGen++;
        this.videoStreamInflight.clear();
        this.streamBlacklist.clear();
        this.transport?.cancelVideoStreams?.();
        this.emoji.resetEmojiDownloads();
        this.documentPending.clear();

        this.photoQueue.length = 0;
        this.avatarQueue.length = 0;
        this.photoQueuedKeys.clear();
        this.avatarQueuedKeys.clear();
        this.retryPendingDocs.clear();
        this.downloadActiveIds.clear();
        this.downloadProgressLast.clear();
        for (const t of this.documentRetryTimers.values()) clearTimeout(t);
        this.documentRetryTimers.clear();
        for (const key of Object.keys(this.downloadQueues) as QueueKey[]) {
            this.downloadQueues[key].length = 0;
        }
    }

    getCachedEmojiUrl(key: string): string | undefined {
        return this.emojiUrlCache.get(key);
    }

    setCachedEmojiUrl(key: string, url: string): void {
        const prev = this.emojiUrlCache.get(key);
        if (prev === url) return;
        if (prev) {
            this.decEmojiUrlRef(prev, key);
        }
        if (url && url.startsWith('blob:')) {
            this.emojiBlobUrls.add(url);
        }
        if (this.emojiUrlCache.size >= 2048) {
            const toEvict: string[] = [];
            for (const k of this.emojiUrlCache.keys()) {
                toEvict.push(k);
                if (this.emojiUrlCache.size - toEvict.length < 1600) break;
            }
            for (const k of toEvict) {
                const u = this.emojiUrlCache.get(k);
                if (u) this.decEmojiUrlRef(u, k);
                this.emojiUrlCache.delete(k);
                this.emojiUrlSources.delete(k);
            }
        }
        this.emojiUrlCache.set(key, url);
        this.incEmojiUrlRef(url, key);
    }

    deleteCachedEmojiUrl(key: string): void {
        const prev = this.emojiUrlCache.get(key);
        if (prev) this.decEmojiUrlRef(prev, key);
        this.emojiUrlCache.delete(key);
        this.emojiUrlSources.delete(key);
    }

    private incEmojiUrlRef(url: string, key: string): void {
        this.emojiUrlRefs.set(url, (this.emojiUrlRefs.get(url) || 0) + 1);
        let keys = this.emojiKeysByUrl.get(url);
        if (!keys) {
            keys = new Set();
            this.emojiKeysByUrl.set(url, keys);
        }
        keys.add(key);
    }

    private decEmojiUrlRef(url: string, key: string): void {
        const n = (this.emojiUrlRefs.get(url) || 0) - 1;
        if (n <= 0) this.emojiUrlRefs.delete(url);
        else this.emojiUrlRefs.set(url, n);
        const keys = this.emojiKeysByUrl.get(url);
        if (keys) {
            keys.delete(key);
            if (keys.size === 0) this.emojiKeysByUrl.delete(url);
        }
        if (!this.emojiUrlRefs.has(url)) this.emojiBlobUrls.delete(url);
    }

    emojiKeysForUrl(url: string): string[] {
        const keys = this.emojiKeysByUrl.get(url);
        return keys ? Array.from(keys) : [];
    }

    emojiUrlCacheKeys(): string[] {
        return Array.from(this.emojiUrlCache.keys());
    }

    isCachedEmojiUrl(url: string): boolean {
        return this.emojiUrlRefs.has(url);
    }

    trackBlobUrl(url: string): string {
        if (!url.startsWith('blob:')) return url;
        this.activeBlobUrls.add(url);
        if (this.activeBlobUrls.size <= MAX_ACTIVE_BLOB_URLS) return url;
        for (const candidate of this.activeBlobUrls) {
            if (this.activeBlobUrls.size <= MAX_ACTIVE_BLOB_URLS) break;
            if (this.isCachedEmojiUrl(candidate) || this.emojiBlobUrls.has(candidate)) continue;
            if (this.externalBlobUrlHolders.has(candidate)) continue;
            this.activeBlobUrls.delete(candidate);
            this.dropCacheEntriesForUrl(candidate);
            URL.revokeObjectURL(candidate);
            this.notifyEmojiUrlRevoked(candidate);
        }
        return url;
    }

    retainBlobUrl(url: string): () => void {
        if (!url || !url.startsWith('blob:')) return () => {};
        const next = (this.externalBlobUrlHolders.get(url) || 0) + 1;
        this.externalBlobUrlHolders.set(url, next);
        let released = false;
        return () => {
            if (released) return;
            released = true;
            const count = (this.externalBlobUrlHolders.get(url) || 1) - 1;
            if (count <= 0) this.externalBlobUrlHolders.delete(url);
            else this.externalBlobUrlHolders.set(url, count);
        };
    }

    revokeBlobUrl(url?: string): boolean {
        if (!url || !url.startsWith('blob:')) return false;
        if (this.externalBlobUrlHolders.has(url)) return false;

        this.dropCacheEntriesForUrl(url);
        URL.revokeObjectURL(url);
        this.activeBlobUrls.delete(url);
        this.notifyEmojiUrlRevoked(url);
        return true;
    }

    private dropCacheEntriesForUrl(url: string): void {
        for (const [k, v] of this.photoUrlCache) {
            if (v === url) this.photoUrlCache.delete(k);
        }
        for (const [k, v] of this.thumbUrlCache) {
            if (v === url) this.thumbUrlCache.delete(k);
        }
        if (this.tgsJsonByUrl.has(url)) this.dropTgsJsonEntry(url, false);
    }

    notifyEmojiUrlRevoked(url: string): void {
        if (!url || !url.startsWith('blob:')) return;
        try { window.dispatchEvent(new CustomEvent('tg-emoji-url-revoked', { detail: { url } })); } catch {}
    }

    bytesToBlobUrl(bytes: ArrayBuffer, mime: string): string {
        return this.trackBlobUrl(URL.createObjectURL(new Blob([bytes], { type: mime })));
    }

    async emojiKindAndUrlFor(bytes: ArrayBuffer, mime: string): Promise<{ kind: EmojiKind; url: string }> {
        const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
        const head = u8.length >= 12 ? new TextDecoder('latin1').decode(u8.slice(0, 12)) : '';
        const m0 = (mime || '').toLowerCase();
        if (m0 === 'application/x-tgwallpattern') {
            return { kind: 'img', url: await this.wallpaperPatternToSvgUrl(bytes) };
        }
        if (u8.length >= 2 && u8[0] === 0x1f && u8[1] === 0x8b) {
            return { kind: 'tgs', url: await this.tgsToJsonUrl(u8) };
        }
        if (head.startsWith('{')) {
            return { kind: 'tgs', url: await this.tgsToJsonUrl(u8) };
        }
        const brand = head.slice(4, 8);
        if (brand === 'ftyp' || brand === 'moov' || brand === 'mdat' || brand === 'styp') {
            return { kind: 'video', url: this.bytesToBlobUrl(bytes, 'video/mp4') };
        }
        if (head.startsWith('RIFF') && head.slice(8, 12) === 'WEBP') {
            return { kind: 'img', url: this.bytesToBlobUrl(bytes, 'image/webp') };
        }
        const m = (mime || '').toLowerCase();
        if (m.startsWith('video/')) return { kind: 'video', url: this.bytesToBlobUrl(bytes, m) };
        if (m.startsWith('image/')) return { kind: 'img', url: this.bytesToBlobUrl(bytes, m) };
        if (m === 'application/x-tgsticker') return { kind: 'tgs', url: await this.tgsToJsonUrl(u8) };
        return { kind: null, url: this.bytesToBlobUrl(bytes, m || 'application/octet-stream') };
    }

    async inflateGzipBytes(bytes: ArrayBuffer): Promise<ArrayBuffer | null> {
        try {
            const DS = (globalThis as any).DecompressionStream;
            if (typeof DS !== 'function') return null;
            const src = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
            const copy = src.buffer.slice(src.byteOffset, src.byteOffset + src.byteLength) as ArrayBuffer;
            const out = await new Response(
                new Blob([copy]).stream().pipeThrough(new DS('gzip')),
            ).arrayBuffer();
            return out.byteLength > 0 ? out : null;
        } catch {
            return null;
        }
    }

    async wallpaperPatternToSvgUrl(bytes: ArrayBuffer): Promise<string> {
        const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
        if (u8.length >= 2 && u8[0] === 0x1f && u8[1] === 0x8b) {
            const out = await this.inflateGzipBytes(bytes);
            if (out) return this.bytesToBlobUrl(out, 'image/svg+xml');
        } else if (u8.length >= 4 && u8[0] === 0x89 && u8[1] === 0x50 && u8[2] === 0x4e && u8[3] === 0x47) {
            return this.bytesToBlobUrl(bytes, 'image/png');
        } else if (u8.length >= 1 && u8[0] === 0x3c) {
            return this.bytesToBlobUrl(bytes, 'image/svg+xml');
        }
        return this.bytesToBlobUrl(bytes, 'image/png');
    }

    toArrayBuffer(b: string | ArrayBuffer | Uint8Array): ArrayBuffer {
        if (ArrayBuffer.isView(b)) return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
        if (b instanceof ArrayBuffer) return b;
        if (Object.prototype.toString.call(b) === '[object ArrayBuffer]') return b as unknown as ArrayBuffer;
        const binary = atob(b);
        const u8 = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) u8[i] = binary.charCodeAt(i);
        return u8.buffer;
    }

    emojiKindFor(mime: string): EmojiKind {
        const m = (mime || '').toLowerCase();
        if (m === 'application/x-tgsticker') return 'tgs';
        if (m.startsWith('video/')) return 'video';
        if (m.startsWith('image/') || m === '') return 'img';
        return null;
    }

    notifyEmojiUrlKind(url: string, kind: EmojiKind): void {
        if (!url || !kind) return;
        this.emitWindow('tg-emoji-url-kind', { url, kind });
    }

    notifyEmojiUrl(docId: string, url: string, mime: string, kindOverride?: EmojiKind): void {
        if (!docId || !url) return;
        const kind = kindOverride !== undefined ? kindOverride : this.emojiKindFor(mime);
        const json = this.tgsJsonByUrl.get(url);
        this.emitWindow('tg-emoji-url', {
            docId: String(docId), url, kind, json, mime: String(mime || ''),
        });
    }

    private isSyntheticDocId(messageId: any): boolean {
        return typeof messageId === 'string'
            && (messageId.startsWith('emojipack-') || messageId.startsWith('emoji-') || messageId.startsWith('sticker-') || messageId.startsWith('gif-') || messageId.startsWith('gift-'));
    }

    private downloadProgressLast = new Map<number | string, number>();

    private dispatchDownloadProgress(messageId: number | string, pct: number, force = false): void {
        if (this.isSyntheticDocId(messageId)) return;
        const p = Math.max(0, Math.min(100, Math.floor(pct)));
        if (!force && this.downloadProgressLast.get(messageId) === p) return;
        if (p >= 100) {
            this.downloadProgressLast.delete(messageId);
        } else {
            this.downloadProgressLast.set(messageId, p);
            if (this.downloadProgressLast.size > 2048) {
                const oldest = this.downloadProgressLast.keys().next().value;
                if (oldest !== undefined) this.downloadProgressLast.delete(oldest);
            }
        }
        this.host.dispatch({ type: 'UPDATE_MESSAGE_DOCUMENT_PROGRESS', messageId, progress: p });
    }

    dispatchDocumentUrl(messageId: any, url: string, cacheSource?: string): void {
        if (String(messageId) === EMPTY_CHAT_MSG_ID) {
            this.lastEmptyChatUrl = url;
        }

        if (typeof messageId === 'string') {
            if (cacheSource) {
                if (isLocalCacheSource(cacheSource)) this.emojiUrlSources.set(messageId, cacheSource);
            } else {
                cacheSource = this.emojiUrlSources.get(messageId);

                if (this.isEmojiKey(messageId)) {
                    const docId = this.emojiDocIdOf(messageId);
                    if (!cacheSource) cacheSource = this.docSourcesByDocId.get(docId);

                    if (!cacheSource) void this.probeEmojiSources([docId]).catch(() => {});
                }
            }
        }

        if (isEnabled('gram-media:source-diag')) {
            const sid = String(messageId);
            sourceDiag.debug('[media-source] ' + (cacheSource || 'NO-SOURCE') + ' messageId=' + sid + ' url=' + (url ? url.slice(0, 24) : 'EMPTY'));
        }

        this.host.dispatch({ type: 'UPDATE_MESSAGE_DOCUMENT', messageId, url, cacheSource });
    }

    get lastEmptyChatUrlValue(): string | null {
        return this.lastEmptyChatUrl;
    }

    clearLastEmptyChatUrl(): void {
        this.lastEmptyChatUrl = null;
    }

    registerStickerDoc(doc: any): void {
        if (!doc?.id) return;
        const id = String(doc.id);
        if (this.stickerDocsById.has(id)) return;
        this.stickerDocsById.set(id, doc);
        if (this.stickerDocsById.size > 1000) {
            for (const k of this.stickerDocsById.keys()) {
                this.stickerDocsById.delete(k);
                if (this.stickerDocsById.size < 800) break;
            }
        }
    }

    async fetchStickerSet(key: string, stickerset: any, forceRefresh = false): Promise<any> {
        const now = Date.now();
        const cached = forceRefresh ? undefined : this.stickerSetCache.get(key);
        const hash = cached && cached.expiresAt > now ? cached.hash : 0;
        let res: any;
        try {
            res = await this.transport?.callRpc('messages.getStickerSet', { stickerset, hash });
        } catch (err: any) {
            if (cached) return cached.set;
            throw err;
        }
        if (res && (res._ === 'stickerSetNotModified' || res._ === 'messages.stickerSetNotModified')) {
            if (cached) {
                cached.expiresAt = now + this.stickerSetTtlMs();
                return cached.set;
            }
            return undefined;
        }
        if (res && Array.isArray(res?.documents)) {
            this.stickerSetCache.set(key, { set: res, hash: Number(res.hash ?? 0), expiresAt: now + this.stickerSetTtlMs() });
        }
        return res;
    }

    private stickerSetTtlMs(): number {
        return STICKER_SET_TTL_MS + Math.floor(Math.random() * 20 * 60 * 1000);
    }

    async fetchEmojiStickersList(): Promise<any[]> {
        if (this.emojiStickersListPending) return this.emojiStickersListPending;
        const now = Date.now();
        const hash = this.emojiStickersListCache && this.emojiStickersListCache.expiresAt > now ? this.emojiStickersListCache.hash : 0;
        const p = (async (): Promise<any[]> => {
            let res: any;
            try {
                res = await this.transport?.callRpc('messages.getEmojiStickers', { hash });
            } catch (err: any) {
                if (this.emojiStickersListCache) return this.emojiStickersListCache.sets;
                throw err;
            }
            if (res && (res._ === 'allStickersNotModified' || res._ === 'messages.allStickersNotModified')) {
                if (this.emojiStickersListCache) this.emojiStickersListCache.expiresAt = now + this.stickerSetTtlMs();
                return this.emojiStickersListCache ? this.emojiStickersListCache.sets : [];
            }
            const sets = Array.isArray(res?.sets) ? res.sets : [];
            this.emojiStickersListCache = { sets, hash: Number(res?.hash ?? 0), expiresAt: now + this.stickerSetTtlMs() };
            return sets;
        })().finally(() => {
            this.emojiStickersListPending = null;
        });
        this.emojiStickersListPending = p;
        return p;
    }

    async refreshMessage(messageId: number | string): Promise<any> {
        const id = typeof messageId === 'string' && /^\d+$/.test(messageId.trim()) ? Number(messageId) : messageId;
        if (typeof id !== 'number' || !Number.isFinite(id)) return null;
        const peer = this.host.selectedPeerRef.current;
        if (peer?.type === 'channel' && peer.accessHash) {
            try {
                const chResult = await this.transport?.callRpc('channels.getMessages', {
                    channel: { _: 'inputChannel', channel_id: BigInt(peer.id), access_hash: BigInt(peer.accessHash) },
                    id: [{ _: 'inputMessageID', id }],
                });
                const hit = (chResult?.messages || []).find((m: any) => Number(m.id) === Number(id));
                if (hit) return hit;
            } catch {
            }
        }
        try {
            const msgsResult = await this.transport?.callRpc('messages.getMessages', {
                id: [{ _: 'inputMessageID', id }],
            });
            return (msgsResult?.messages || []).find((m: any) => Number(m.id) === Number(id)) || null;
        } catch {
            return null;
        }
    }

    async tgsToJsonUrl(bytes: ArrayBuffer | Uint8Array): Promise<string> {
        const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);

        const contentKey = await this.tgsContentKey(u8);
        const existing = contentKey ? this.tgsJsonUrlByKey.get(contentKey) : undefined;
        if (existing && this.tgsJsonByUrl.has(existing.url)) {
            existing.ts = Date.now();
            this.tgsJsonByUrlTs.set(existing.url, existing.ts);
            return existing.url;
        }
        let jsonStr: string;
        if (u8.length > 2 && u8[0] === 0x1f && u8[1] === 0x8b) {
            try {
                const blob = new Blob([u8 as unknown as BlobPart]);
                const stream = blob.stream().pipeThrough(new DecompressionStream('gzip'));
                jsonStr = await new Response(stream).text();
            } catch (e) {
                jsonStr = new TextDecoder().decode(u8);
            }
        } else {
            jsonStr = new TextDecoder().decode(u8);
        }
        const jsonBlob = new Blob([jsonStr], { type: 'application/json' });
        const url = this.trackBlobUrl(URL.createObjectURL(jsonBlob));
        const now = Date.now();
        if (this.tgsJsonByUrl.size >= TGS_JSON_CACHE_MAX) {
            const victim = this.pickTgsEvictVictim(now)
                ?? (this.tgsJsonByUrl.size >= TGS_JSON_HARD_MAX ? this.pickTgsOldestUnprotected() : undefined);
            if (victim !== undefined) this.dropTgsJsonEntry(victim, true);
        }
        this.tgsJsonByUrl.set(url, jsonStr);
        this.tgsJsonByUrlTs.set(url, now);
        if (contentKey) {
            this.tgsJsonUrlByKey.set(contentKey, { url, ts: now });
            this.tgsJsonKeyByUrl.set(url, contentKey);
        }
        if (this.tgsJsonByUrl.size >= 64 && now >= this.tgsJsonSweepAt) {
            this.tgsJsonSweepAt = now + 120_000;
            const cutoff = now - TGS_JSON_TTL_MS;
            for (const [u, ts] of this.tgsJsonByUrlTs) {
                if (ts < cutoff) {
                    if (this.isTgsUrlProtected(u)) continue;
                    this.dropTgsJsonEntry(u, false);
                }
            }
        }
        return url;
    }

    private isTgsUrlProtected(url: string): boolean {
        return this.isCachedEmojiUrl(url) || this.emojiBlobUrls.has(url);
    }

    private pickTgsEvictVictim(now: number): string | undefined {
        let oldest: string | undefined;
        let oldestTs = Infinity;
        for (const [u, ts] of this.tgsJsonByUrlTs) {
            if (this.isTgsUrlProtected(u)) continue;
            if (now - ts < TGS_JSON_EVICT_GRACE_MS) continue;
            if (ts < oldestTs) { oldestTs = ts; oldest = u; }
        }
        return oldest;
    }

    private pickTgsOldestUnprotected(): string | undefined {
        let oldest: string | undefined;
        let oldestTs = Infinity;
        for (const [u, ts] of this.tgsJsonByUrlTs) {
            if (this.isTgsUrlProtected(u)) continue;
            if (ts < oldestTs) { oldestTs = ts; oldest = u; }
        }
        if (oldest !== undefined) return oldest;
        oldestTs = Infinity;
        for (const [u, ts] of this.tgsJsonByUrlTs) {
            if (ts < oldestTs) { oldestTs = ts; oldest = u; }
        }
        return oldest;
    }

    private dropTgsJsonEntry(u: string, revoke: boolean): void {
        const k = this.tgsJsonKeyByUrl.get(u);
        if (k) {
            this.tgsJsonUrlByKey.delete(k);
            this.tgsJsonKeyByUrl.delete(u);
        }
        this.tgsJsonByUrl.delete(u);
        this.tgsJsonByUrlTs.delete(u);
        if (revoke) this.revokeBlobUrl(u);
    }

    private tgsJsonUrlByKey = new Map<string, { url: string; ts: number }>();
    private tgsJsonKeyByUrl = new Map<string, string>();

    private async tgsContentKey(u8: Uint8Array): Promise<string | null> {
        try {
            const subtle = globalThis.crypto?.subtle;
            if (!subtle) return null;
            const digest = await subtle.digest('SHA-1', u8 as unknown as BufferSource);
            return 'sha1:' + Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, '0')).join('');
        } catch {
            return null;
        }
    }

    private getPhotoCacheKey(photo: any, sizeType: string): string {
        return `${(photo?.id ?? photo?.photo_id) || ''}_${sizeType}`;
    }

    private photoUrlCacheSet(key: string, url: string): void {
        if (this.photoUrlCache.has(key)) this.photoUrlCache.delete(key);
        this.photoUrlCache.set(key, url);
        while (this.photoUrlCache.size > PHOTO_URL_CACHE_MAX) {
            const evictedKey = this.photoUrlCache.keys().next().value as string;
            const evicted = this.photoUrlCache.get(evictedKey);
            this.photoUrlCache.delete(evictedKey);
            this.revokeBlobUrl(evicted);
        }
    }

    private markProbeKey(key: string): boolean {
        if (this.probedCacheKeys.has(key)) return false;
        this.probedCacheKeys.add(key);
        if (this.probedCacheKeys.size > PROBE_LRU_MAX) {
            const first = this.probedCacheKeys.values().next().value;
            if (first !== undefined) this.probedCacheKeys.delete(first);
        }
        return true;
    }

    private probeWindow(msgs: MediaMessageLike[]): MediaMessageLike[] {
        return Array.isArray(msgs) ? msgs.slice(-PROBE_MSG_LIMIT) : msgs;
    }

    private isViewportEligible(messageId: number | string, ctx?: string): boolean {
        if (ctx === 'viewer') return true;
        if (typeof messageId === 'string') return true;
        if (!this.viewportKnown) return true;
        return this.visibleMessageIds.has(messageId);
    }

    private bumpPhotoPriority(queue: Array<{ photo: any; sizeType: string; messageId: number | string; priority: number; seq: number }>, messageId: number | string, sizeType: string, photoId: unknown, priority: number): void {
        for (const item of queue) {
            if (String(item.messageId) === String(messageId) && item.sizeType === sizeType && String(item.photo?.id ?? '') === String(photoId ?? '')) {
                if (item.priority < priority) item.priority = priority;
            }
        }
    }

    private processPhotoQueue(): void {
        const stillPending: Array<{ photo: any; sizeType: string; messageId: number | string; ctx?: string; priority: number; seq: number }> = [];
        const pending = [...this.photoQueue];
        this.photoQueue = [];
        while (pending.length > 0) {
            let bestIdx = -1;
            for (let i = 0; i < pending.length; i++) {
                if (!this.isViewportEligible(pending[i].messageId, pending[i].ctx)) continue;
                if (bestIdx === -1 || pending[i].priority > pending[bestIdx].priority
                    || (pending[i].priority === pending[bestIdx].priority && pending[i].seq > pending[bestIdx].seq)) bestIdx = i;
            }
            if (bestIdx === -1) {
                stillPending.push(...pending);
                break;
            }
            const item = pending.splice(bestIdx, 1)[0]!;
            const ck = this.getPhotoCacheKey(item.photo, item.sizeType);
            const cached = this.photoUrlCache.get(ck);
            if (cached) {
                this.photoQueuedKeys.delete(String(item.messageId) + '_' + item.sizeType + '_' + (item.photo?.id ?? ''));
                this.host.dispatch({ type: 'UPDATE_MESSAGE_PHOTO', messageId: item.messageId, sizeType: item.sizeType, url: cached, photoId: String(item.photo?.id ?? ''), cacheSource: 'memory' });
                continue;
            }
            if (this.photoInFlightByKey.has(ck) || this.photoInFlight >= MAX_PARALLEL_PHOTOS) {
                stillPending.push(item);
                continue;
            }
            this.photoInFlightByKey.add(ck);
            this.photoInFlight++;
            this.execPhotoDownload(item.photo, item.sizeType, item.messageId, item.priority).finally(() => {
                this.photoInFlight--;
                this.photoInFlightByKey.delete(ck);
                this.photoQueuedKeys.delete(String(item.messageId) + '_' + item.sizeType + '_' + (item.photo?.id ?? ''));
                this.processPhotoQueue();
            });
        }
        this.photoQueue = stillPending;
    }

    private reprocessDocumentQueues(): void {
        for (const key of Object.keys(this.downloadQueues) as QueueKey[]) {
            this.scheduleDownloadQueue(key);
        }
    }

    private processAvatarQueue(): void {
        const stillPending: Array<{ photo: any; sizeType: string; messageId: string; priority: number; seq: number }> = [];
        const pending = [...this.avatarQueue];
        this.avatarQueue = [];
        while (pending.length > 0) {
            let bestIdx = -1;
            for (let i = 0; i < pending.length; i++) {
                if (bestIdx === -1 || pending[i].priority > pending[bestIdx].priority
                    || (pending[i].priority === pending[bestIdx].priority && pending[i].seq > pending[bestIdx].seq)) bestIdx = i;
            }
            const item = pending.splice(bestIdx, 1)[0]!;
            const ck = this.getPhotoCacheKey(item.photo, item.sizeType);
            const cached = this.photoUrlCache.get(ck);
            if (cached) {
                this.avatarQueuedKeys.delete(item.messageId + '_' + item.sizeType + '_' + (item.photo?.id ?? ''));
                this.host.dispatch({ type: 'UPDATE_MESSAGE_PHOTO', messageId: item.messageId, sizeType: item.sizeType, url: cached, photoId: String(item.photo?.id ?? ''), cacheSource: 'memory' });
                continue;
            }
            if (this.avatarInFlightByKey.has(ck) || this.avatarInFlight >= MAX_PARALLEL_AVATARS) {
                stillPending.push(item);
                continue;
            }
            this.avatarInFlightByKey.add(ck);
            this.avatarInFlight++;
            this.execPhotoDownload(item.photo, item.sizeType, item.messageId, item.priority).finally(() => {
                this.avatarInFlight--;
                this.avatarInFlightByKey.delete(ck);
                this.avatarQueuedKeys.delete(item.messageId + '_' + item.sizeType + '_' + (item.photo?.id ?? ''));
                this.processAvatarQueue();
            });
        }
        this.avatarQueue = stillPending;
    }

    private async execPhotoDownload(photo: any, sizeType: string, messageId: number | string, priority = 1): Promise<void> {
        const MAX_RETRIES = 3;
        const RETRY_DELAYS = [1000, 3000, 5000];
        let currentPhoto = photo;
        const ck = this.getPhotoCacheKey(photo, sizeType);
        const cached = this.photoUrlCache.get(ck);
        if (cached) {
            this.host.dispatch({ type: 'UPDATE_MESSAGE_PHOTO', messageId, sizeType, url: cached, photoId: String(photo?.id ?? currentPhoto?.id ?? ''), cacheSource: 'memory' });
            return;
        }

        this.host.dispatch({ type: 'UPDATE_MESSAGE_PHOTO_PROGRESS', messageId, progress: 0 });

        const ATTEMPT_TIMEOUT_MS = PHOTO_DOWNLOAD_DEADLINE_MS;
        const isAvatar = typeof messageId === 'string' && messageId.startsWith('avatar_');
        const requeuePhoto = isAvatar ? currentPhoto : null;

        for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
            if (attempt > 0) {
                if (this.debug) log.info('[gram-media] retrying photo download', messageId, sizeType, 'attempt', attempt);
                await new Promise(r => setTimeout(r, RETRY_DELAYS[attempt - 1]));
            }

            try {
                let lastProgress = -1;
                let lastProgressAt = 0;
                const result = await withDeadline(
                    this.transport?.startPhotoDownload(currentPhoto, sizeType, messageId, (pct: number) => {
                        const now = Date.now();
                        if (pct <= lastProgress) return;
                        if (pct < lastProgress + 5 && now - lastProgressAt < 200) return;
                        lastProgress = pct;
                        lastProgressAt = now;
                        this.host.dispatch({ type: 'UPDATE_MESSAGE_PHOTO_PROGRESS', messageId, progress: pct });
                    }, priority) || Promise.resolve(null),
                    ATTEMPT_TIMEOUT_MS,
                    'photo download attempt timeout'
                );

                if (result?.bytes?.byteLength && result.mime) {
                    const ck2 = this.getPhotoCacheKey(currentPhoto, sizeType);
                    if (isAvatar) this.avatarRequeueCounts.delete(String(messageId));
                    const url = this.bytesToBlobUrl(result.bytes, result.mime);
                    this.photoUrlCacheSet(ck2, url);
                    this.host.dispatch({ type: 'UPDATE_MESSAGE_PHOTO', messageId, sizeType, url,
                        photoId: String(currentPhoto?.id ?? photo?.id ?? ''),
                        cacheSource: result.cacheSource });
                    return;
                }

                if (result?.photoUrl) {
                    const ck2 = this.getPhotoCacheKey(currentPhoto, sizeType);
                    this.photoUrlCacheSet(ck2, result.photoUrl);
                    if (isAvatar) this.avatarRequeueCounts.delete(String(messageId));
                    this.host.dispatch({ type: 'UPDATE_MESSAGE_PHOTO', messageId, sizeType, url: result.photoUrl,
                        photoId: String(currentPhoto?.id ?? photo?.id ?? ''),
                        cacheSource: result.cacheSource });
                    return;
                }

                if (result?.fileRefExpired) {
                    log.warn('[gram-media] FILE_REFERENCE_EXPIRED, re-fetching message', messageId, 'attempt', attempt);
                    let freshMsg: MediaMessageLike | null | undefined;
                    try {
                        freshMsg = await withDeadline(this.refreshMessage(messageId), PHOTO_REFRESH_TIMEOUT_MS, 'photo message refresh exceeded');
                    } catch (e: any) {
                        log.error('[gram-media] photo message refresh failed for message', messageId, e?.message || e);
                    }
                    const refreshedPhoto = freshMsg?.media?.photo || freshMsg?.media?.webpage?.photo;
                    if (refreshedPhoto) {
                        currentPhoto = refreshedPhoto;
                        this.host.dispatch({ type: 'REFRESH_MESSAGE_PHOTO', messageId, photo: currentPhoto });
                        continue;
                    } else {
                        log.error('[gram-media] could not refresh photo for message', messageId);
                        this.failPhotoDownload(messageId, sizeType, requeuePhoto, String(currentPhoto?.id ?? photo?.id ?? ''));
                        return;
                    }
                }

                if (!result || (!result.bytes && !result.photoUrl && !result.fileRefExpired)) {
                    throw new Error('empty photo download result');
                }

                if (attempt >= MAX_RETRIES) {
                    log.error('[gram-media] photo download failed for message', messageId, 'size', sizeType, 'after', MAX_RETRIES, 'retries');
                }
            } catch (err: any) {
                if (String(err?.message || err).includes('ABORTED')) {
                    if (this.debug) log.info('[gram-media] photo download aborted, no retry', messageId, sizeType);
                    return;
                }
                if (err.message?.includes('FILE_REFERENCE_EXPIRED')) {
                    log.warn('[gram-media] FILE_REFERENCE_EXPIRED (catch), re-fetching message', messageId, 'attempt', attempt);
                    let freshMsg: MediaMessageLike | null | undefined;
                    try {
                        freshMsg = await withDeadline(this.refreshMessage(messageId), PHOTO_REFRESH_TIMEOUT_MS, 'photo message refresh exceeded');
                    } catch (e: any) {
                        log.error('[gram-media] photo message refresh failed for message', messageId, e?.message || e);
                    }
                    const refreshedPhoto = freshMsg?.media?.photo || freshMsg?.media?.webpage?.photo;
                    if (refreshedPhoto) {
                        currentPhoto = refreshedPhoto;
                        this.host.dispatch({ type: 'REFRESH_MESSAGE_PHOTO', messageId, photo: currentPhoto });
                        continue;
                    } else {
                        log.error('[gram-media] could not refresh photo for message', messageId);
                        this.failPhotoDownload(messageId, sizeType, requeuePhoto, String(currentPhoto?.id ?? photo?.id ?? ''));
                        return;
                    }
                }

                if (attempt >= MAX_RETRIES) {
                    log.error('[gram-media] photo download error:', err.message, messageId, sizeType, 'after', MAX_RETRIES, 'retries');
                }
            }
        }
        this.failPhotoDownload(messageId, sizeType, requeuePhoto, String(currentPhoto?.id ?? photo?.id ?? ''));
    }

    private failPhotoDownload(messageId: number | string, sizeType: string, requeuePhoto?: any, photoId?: string): void {
        if (this.debug) log.info('[gram-media] photo download FAILED, dispatching error', messageId, sizeType);
        this.host.dispatch({ type: 'UPDATE_MESSAGE_PHOTO_FAILED', messageId, sizeType, photoId });
        this.emitWindow('tg-photo-download-failed', { messageId, sizeType });
        if (requeuePhoto) {
            const key = String(messageId);
            const count = (this.avatarRequeueCounts.get(key) || 0) + 1;
            if (count > AVATAR_REQUEUE_MAX) {
                this.avatarRequeueCounts.delete(key);
                if (this.debug) log.info('[gram-media] avatar requeue limit reached, giving up', messageId, sizeType);
                return;
            }
            this.avatarRequeueCounts.set(key, count);
            if (this.debug) log.info('[gram-media] avatar download exhausted, re-queueing', messageId, sizeType, 'cycle', count);
            setTimeout(() => {
                this.emitWindow('tg-download-photo', { photo: requeuePhoto, sizeType, messageId });
            }, AVATAR_REDISPATCH_DELAY_MS);
        }
    }

    private isEmojiKey(s: string): boolean {
        return s.startsWith('emoji-') || s.startsWith('emojipack-');
    }

    private isWallpaperKey(s: string): boolean {
        return s.startsWith('wallpaper-');
    }

    private isPickerDocumentKey(s: string): boolean {
        return s.startsWith('sticker-') || s.startsWith('gif-');
    }

    private isWallpaperRefError(msg: string): boolean {
        return msg.includes('FILE_REFERENCE_EXPIRED') || msg.includes('INPUT_FETCH_ERROR');
    }

    private wallpaperListCache: { at: number; list: any[] } | null = null;

    private async refreshWallpaperDoc(docId: string): Promise<any | null> {
        try {
            const now = Date.now();
            if (!this.wallpaperListCache || now - this.wallpaperListCache.at > 60000) {
                const res = await this.transport?.callRpc('account.getWallPapers', { hash: BigInt(0) });
                this.wallpaperListCache = { at: now, list: Array.isArray(res?.wallpapers) ? res.wallpapers : [] };
            }
            const hit = this.wallpaperListCache.list.find((d: any) => d?.id != null && String(d.id) === String(docId));
            if (hit) log.info('[gram-media] wallpaper doc refreshed id=' + docId);
            else log.warn('[gram-media] wallpaper doc miss id=' + docId);
            return hit || null;
        } catch (e: any) {
            log.warn('[gram-media] wallpaper list refresh failed:', e?.message || e);
            return null;
        }
    }

    private async retryWallpaperDownload(document: any, messageId: string, mime: string, gen: number): Promise<void> {
        const docId = document?.id != null ? String(document.id) : '';
        if (!docId) return;
        const fresh = await this.refreshWallpaperDoc(docId);
        if (gen !== this.documentDownloadGen) return;
        if (!fresh) return;
        try {
            const retry = await this.transport?.downloadFile({ document: fresh });
            if (gen !== this.documentDownloadGen) return;
            if (retry?.bytes) {
                const bytes = this.toArrayBuffer(retry.bytes);
                if (bytes.byteLength) {
                    const m = (fresh.mime_type || mime || 'application/octet-stream').toLowerCase();
                    const url = m === 'application/x-tgsticker'
                        ? await this.tgsToJsonUrl(bytes)
                        : m === 'application/x-tgwallpattern'
                            ? await this.wallpaperPatternToSvgUrl(bytes)
                            : this.bytesToBlobUrl(bytes, m);
                    this.announceDownloadedUrl(messageId, fresh, m, url, retry.cacheSource);
                    this.dispatchDownloadProgress(messageId, 100, true);
                }
            }
        } catch (e2: any) {
            log.warn('[gram-media] wallpaper retry failed:', e2?.message || e2, messageId);
        }
    }

    private emojiDocIdOf(s: string): string {
        if (s.startsWith('emojipack-')) return s.slice('emojipack-'.length);
        if (s.startsWith('emoji-')) return s.slice('emoji-'.length);
        return s;
    }

    private getQueueKey(mime: string, isAnimated: boolean): QueueKey {
        if (mime.startsWith('video/') && !isAnimated) return 'video_queue';
        if (mime.startsWith('video/') && isAnimated) return 'gif_queue';
        return 'photo_queue';
    }

    private normalizeFileRange(opts?: { offset?: number; limit?: number }): { offset?: number; limit?: number } {
        if (!opts) return {};
        const offset = typeof opts.offset === 'number' && Number.isFinite(opts.offset) ? Math.max(0, Math.floor(opts.offset)) : 0;
        const limit = typeof opts.limit === 'number' && Number.isFinite(opts.limit) ? Math.floor(opts.limit) : 0;
        if (limit <= 0) return {};
        return { offset, limit };
    }

    private bumpQueuedPriority(messageId: number | string, priority: number, opts?: { offset?: number; limit?: number }): void {
        const range = this.normalizeFileRange(opts);
        const hasRange = range.limit !== undefined;
        const keys = Object.keys(this.downloadQueues) as QueueKey[];
        for (const key of keys) {
            const q = this.downloadQueues[key];
            for (const item of q) {
                if (item.messageId !== messageId) continue;
                if (item.priority < priority) item.priority = priority;
                if (hasRange) {
                    item.offset = range.offset;
                    item.limit = range.limit;
                } else if (item.limit !== undefined) {
                    delete item.offset;
                    delete item.limit;
                }
            }
        }
    }

    queueDocumentDownload(docParam: any, messageId: any, priority: number, ctx?: string, opts?: { offset?: number; limit?: number }): void {
        let document = docParam;
        if (!document) {
            if (messageId != null && typeof messageId === 'string' && this.isEmojiKey(messageId)) {
                document = this.emoji.findEmojiDoc(this.emojiDocIdOf(messageId));
            }
        } else if (document?.id) {
            this.registerStickerDoc(document);
        }
        if (!document || messageId == null) return;
        const requestedPriority = priority;
        priority = normalizeDownloadPriority(priority);
        const isEmoji = typeof messageId === 'string' && this.isEmojiKey(messageId);
        if (isEmoji && document && (document._ === 'documentEmpty' || (!document.file_reference && !document.mime_type && !document.size && !document.dc_id))) {
            if (document.id != null) this.emoji.onEmojiDownloadFailed(String(document.id));
            return;
        }
        if (isEmoji) {
            const cachedUrl = this.emojiUrlCache.get(messageId);
            if (cachedUrl) {
                if (!this.isSyntheticDocId(messageId)) this.host.dispatch({ type: 'UPDATE_MESSAGE_DOCUMENT_PROGRESS', messageId, progress: 100 });
                this.dispatchDocumentUrl(messageId, cachedUrl, this.emojiUrlSources.get(messageId));
                return;
            }
            if (requestedPriority >= 32 && ctx !== 'fx-prefetch' && this.documentPending.has(messageId)) {
                for (const key of Object.keys(this.downloadQueues) as QueueKey[]) {
                    if (key === 'emoji_chat_queue') continue;
                    const idx = this.downloadQueues[key].findIndex((it) => String(it.messageId) === String(messageId));
                    if (idx < 0) continue;
                    const [item] = this.downloadQueues[key].splice(idx, 1);
                    item.priority = priority;
                    item.ctx = undefined;
                    this.downloadQueues.emoji_chat_queue.push(item);
                    this.documentPending.set(messageId, Date.now());
                    this.scheduleDownloadQueue(key);
                    this.scheduleDownloadQueue('emoji_chat_queue');
                    if (this.debug) log.info('[gram-media] escalated queued emoji FX doc to chat queue messageId=' + messageId);
                    return;
                }
            }
        }
        if (typeof messageId === 'string' && this.isPickerDocumentKey(messageId)) {
            const cachedUrl = this.emojiUrlCache.get(messageId);
            if (cachedUrl) {
                const mime = (document.mime_type || 'application/octet-stream').toLowerCase();
                this.notifyEmojiUrlKind(cachedUrl, this.emojiKindFor(mime));
                this.notifyEmojiUrl(String(document.id), cachedUrl, mime);
                this.dispatchDocumentUrl(messageId, cachedUrl, this.emojiUrlSources.get(messageId));
                return;
            }
        }
        if (this.documentPending.has(messageId)) {
            this.bumpQueuedPriority(messageId, priority, opts);
            const pendingSince = this.documentPending.get(messageId) as number;
            if (Date.now() - pendingSince <= DOC_PENDING_TTL_MS) return;
            if (this.isDownloadActive(messageId)) return;
            this.documentPending.delete(messageId);
            if (this.debug) log.warn('[gram-media] documentPending stale, re-queueing messageId=' + messageId + ' age=' + Math.round((Date.now() - pendingSince) / 1000) + 's');
        }
        const retryTimer = this.documentRetryTimers.get(messageId);
        if (retryTimer) {
            clearTimeout(retryTimer);
            this.documentRetryTimers.delete(messageId);
        }
        if (requestedPriority > 0) this.documentRetryCounts.delete(messageId);
        this.documentPending.set(messageId, Date.now());
        if (this.debug) log.info('[gram-media] tg-download-document messageId=' + messageId + ' priority=' + priority + ' ctx=' + (ctx || 'chat') + ' docId=' + document.id);
        if (!this.isSyntheticDocId(messageId)) this.host.dispatch({ type: 'UPDATE_MESSAGE_DOCUMENT_PROGRESS', messageId, progress: 0 });
        const mime = (document.mime_type || 'application/octet-stream').toLowerCase();
        if (!isEmoji && mime.startsWith('video/') && this.videoStreamInflight.has(messageId)) {
            if (this.debug) log.info('[gram-media] video already streaming, skip messageId=' + messageId);
            return;
        }
        if (!isEmoji && mime.startsWith('video/') && !opts?.offset && !opts?.limit && !this.isStreamBlacklisted(document, messageId)) {
            const external = this.host.streamUrl?.(document, String(messageId)) || null;
            if (external) {
                this.documentPending.delete(messageId);
                if (!this.isSyntheticDocId(messageId)) this.host.dispatch({ type: 'UPDATE_MESSAGE_DOCUMENT_PROGRESS', messageId, progress: 100 });
                this.notifyEmojiUrlKind(external, this.emojiKindFor(mime));
                this.notifyEmojiUrl(String(document.id), external, mime);
                this.dispatchDocumentUrl(messageId, external, STREAM_SOURCE);
                return;
            }
        }
        const attrs = (document.attributes || []) as any[];
        const isAnimated = attrs.some((a: any) => a._ === 'documentAttributeAnimated');
        const queueKey = isEmoji
            ? (ctx === 'fx-prefetch' ? 'emoji_fx_prefetch_queue' : ctx === 'dialog' ? 'emoji_dialog_queue' : ctx === 'dice' ? 'dice_queue' : 'emoji_chat_queue')
            : (mime === 'application/x-tgsticker' ? 'tgs_queue' : this.getQueueKey(mime, isAnimated));
        const range = this.normalizeFileRange(opts);
        this.downloadQueues[queueKey].push({ document, messageId, mime, priority, ctx, ...range });
        this.scheduleDownloadQueue(queueKey);
    }

    async downloadDocumentNow(document: any, opts?: { offset?: number; limit?: number; onProgress?: (pct: number) => void }): Promise<{ bytes: ArrayBuffer; type: string; cacheSource?: string } | null> {
        if (!document) return null;
        const range = this.normalizeFileRange(opts);
        const result = await this.transport?.downloadFile({ document }, {
            ...range,
            onProgress: opts?.onProgress,
        });
        if (!result) return null;
        const bytes = this.toArrayBuffer(result.bytes as ArrayBuffer);
        return { bytes, type: result.type, cacheSource: result.cacheSource };
    }

    private scheduleDownloadQueue(queueKey: QueueKey): void {
        if (this.downloadQueueMicrotasks.has(queueKey)) return;
        this.downloadQueueMicrotasks.add(queueKey);
        Promise.resolve().then(() => {
            this.downloadQueueMicrotasks.delete(queueKey);
            this.processDownloadQueue(queueKey);
        });
    }

    private processDownloadQueue(queueKey: QueueKey): void {
        const queue = this.downloadQueues[queueKey];
        while (queue.length > 0 && this.downloadInProgress[queueKey] < QUEUE_CONCURRENCY[queueKey]) {
            const slots = QUEUE_CONCURRENCY[queueKey] - this.downloadInProgress[queueKey];
            const batchSize = Math.min(queueKey === 'video_queue' ? 1 : DOC_DOWNLOAD_BATCH, slots, queue.length);
            const items: Array<{ document: any; messageId: number | string; mime: string; priority: number; offset?: number; limit?: number }> = [];
            for (let n = 0; n < batchSize; n++) {
                let bestIdx = -1;
                for (let i = 0; i < queue.length; i++) {
                    if (!this.isViewportEligible(queue[i].messageId, queue[i].ctx)) continue;
                    if (bestIdx === -1 || queue[i].priority >= queue[bestIdx].priority) bestIdx = i;
                }
                if (bestIdx === -1) break;
                items.push(queue.splice(bestIdx, 1)[0]);
            }
            if (items.length === 0) break;
            this.downloadInProgress[queueKey] += items.length;
            for (const it of items) this.downloadActiveIds.add(it.messageId);
            void this.execDownloadsBatch(items, queueKey).catch((e: any) => {
                log.warn('[gram-media] download batch failed:', e?.message || e);
            }).finally(() => {
                this.downloadInProgress[queueKey] -= items.length;
                for (const it of items) this.downloadActiveIds.delete(it.messageId);
                this.processDownloadQueue(queueKey);
            });
        }
    }

    private dropBatchOnGenChange(gen: number, items: Array<{ messageId: number | string }>): boolean {
        if (gen === this.documentDownloadGen) return false;
        const emojiIds: string[] = [];
        for (const it of items) {
            if (typeof it.messageId !== 'string') continue;
            const k = it.messageId;
            if (k.startsWith('emojipack-')) emojiIds.push(this.emojiDocIdOf(k));
            else if (k.startsWith('emoji-')) emojiIds.push(k.slice('emoji-'.length));
        }
        if (emojiIds.length > 0) this.emoji.clearEmojiDownloads(emojiIds);
        return true;
    }

    private async execDownloadsBatch(items: Array<{ document: any; messageId: number | string; mime: string; priority: number; offset?: number; limit?: number }>, queueKey: QueueKey): Promise<void> {
        const gen = this.documentDownloadGen;
        try {
            const isEmoji = (it: { messageId: number | string }): boolean => typeof it.messageId === 'string' && this.isEmojiKey(String(it.messageId));
            const videoItems = items.filter((it) => !isEmoji(it) && it.mime.startsWith('video/'));
            for (const it of videoItems) {
                if (this.dropBatchOnGenChange(gen, items)) return;
                await this.execDownloadBody(it.document, it.messageId, it.mime, { offset: it.offset, limit: it.limit });
            }
            const rest = items.filter((it) => isEmoji(it) || !it.mime.startsWith('video/'));
            if (rest.length === 0) return;
            if (rest.length === 1 && !isEmoji(rest[0])) {
                await this.execDownloadBody(rest[0].document, rest[0].messageId, rest[0].mime, { offset: rest[0].offset, limit: rest[0].limit });
                return;
            }
            if (this.dropBatchOnGenChange(gen, items)) return;
            let results: Array<{ index: number; type: string; bytes: ArrayBuffer; error?: string; cacheSource?: string }> = [];
            try {
                results = (await this.transport?.downloadFiles(
                    rest.map((it) => ({ document: it.document, priority: it.priority, offset: it.offset, limit: it.limit })),
                    (index: number, pct: number) => {
                        const it = rest[index];
                        if (it) this.dispatchDownloadProgress(it.messageId, pct);
                    },
                )) || [];
            } catch (err: any) {
                if (this.dropBatchOnGenChange(gen, items)) return;
                if (this.debug) log.info('[gram-media] downloadFiles batch error, falling back per-item:', err?.message, 'items=' + rest.length);
                for (const it of rest) {
                    if (this.dropBatchOnGenChange(gen, items)) return;
                    await this.execDownloadBody(it.document, it.messageId, it.mime);
                }
                return;
            }
            const seen = new Set<number>();
            for (const r of results) {
                if (r.index >= 0 && r.index < rest.length) seen.add(r.index);
            }
            for (let i = 0; i < rest.length; i++) {
                if (seen.has(i)) continue;
                const it = rest[i];
                if (this.dropBatchOnGenChange(gen, items)) return;
                if (typeof it.messageId === 'string' && this.isEmojiKey(it.messageId)) {
                    const docId = this.emojiDocIdOf(it.messageId);
                    this.emoji.onEmojiDownloadFailed(docId, 'batch result missing');
                    this.emitWindow('tg-emoji-bad', { docId, error: 'batch result missing' });
                } else if (typeof it.messageId === 'number' || typeof it.messageId === 'string') {
                    this.scheduleDocumentRetry(it.messageId, it.document);
                }
            }
            await Promise.all(results.map(async (r) => {
                const it = rest[r.index];
                if (!it) return;
                await this.processFileDownloadResult(it, r, gen);
            }));
        } finally {
            for (const it of items) {
                if (!this.retryPendingDocs.has(it.messageId)) {
                    this.documentPending.delete(it.messageId);
                }
            }
        }
    }

    private async processFileDownloadResult(
        item: { document: any; messageId: number | string; mime: string },
        result: { bytes?: ArrayBuffer; cacheSource?: string; error?: string },
        gen: number,
    ): Promise<void> {
        if (gen !== this.documentDownloadGen) return;
        const emojiDocId = typeof item.messageId === 'string' && this.isEmojiKey(item.messageId)
            ? this.emojiDocIdOf(item.messageId)
            : null;
        if (result?.bytes && result.bytes.byteLength > 0) {
            const bytes = this.toArrayBuffer(result.bytes);
            if (emojiDocId) {
                this.rememberDocSource(emojiDocId, result.cacheSource);
                const { kind, url } = await this.emojiKindAndUrlFor(bytes, item.mime);
                this.emoji.onEmojiDownloadSuccess(emojiDocId, url, kind);
                this.notifyEmojiUrlKind(url, kind);
                this.notifyEmojiUrl(String(item.document.id), url, item.mime, kind);
                this.dispatchDocumentUrl(item.messageId, url, result.cacheSource);
                return;
            }
            if (gen !== this.documentDownloadGen) return;
            this.rememberDocSource(String(item.document?.id ?? ''), result.cacheSource);
            const { kind, url } = await this.emojiKindAndUrlFor(bytes, item.mime);
            if (gen !== this.documentDownloadGen) return;
            if (typeof item.messageId === 'string' && this.isPickerDocumentKey(item.messageId) && url) {
                this.setCachedEmojiUrl(item.messageId, url);
            }
            this.notifyEmojiUrlKind(url, kind);
            this.notifyEmojiUrl(String(item.document.id), url, item.mime, kind);
            this.dispatchDocumentUrl(item.messageId, url, result.cacheSource);
            this.dispatchDownloadProgress(item.messageId, 100, true);
            return;
        }
        const error = (result?.error || '') as string;
        if (typeof item.messageId === 'string' && this.isEmojiKey(item.messageId)) {
            const docId = this.emojiDocIdOf(item.messageId);
            this.emoji.onEmojiDownloadFailed(docId, error);
            this.emitWindow('tg-emoji-bad', { docId, error: error || 'empty bytes' });
            if (error) log.warn('[gram-media] emoji batch item error:', error, item.messageId, docId);
            return;
        }
        if (typeof item.messageId === 'string' && this.isWallpaperKey(item.messageId) && this.isWallpaperRefError(error)) {
            const fresh = await this.refreshWallpaperDoc(String(item.document?.id ?? ''));
            if (fresh) {
                this.documentPending.delete(item.messageId);
                this.queueDocumentDownload(fresh, item.messageId, 1);
            }
            return;
        }
        if (error.includes('FILE_REFERENCE_EXPIRED') && typeof item.messageId === 'number') {
            if (this.debug) log.info('[gram-media] batch FILE_REFERENCE_EXPIRED, re-fetching message', item.messageId);
            try {
                const freshMsg = await withDeadline(this.refreshMessage(item.messageId), PHOTO_REFRESH_TIMEOUT_MS, 'batch document refresh exceeded');
                if (gen !== this.documentDownloadGen) return;
                if (freshMsg?.media?.document) {
                    const retry = await this.transport?.downloadFile({ document: freshMsg.media.document });
                    if (gen !== this.documentDownloadGen) return;
                    if (retry?.bytes) {
                        const m = (freshMsg.media.document.mime_type || 'application/octet-stream').toLowerCase();
                        const bytes = this.toArrayBuffer(retry.bytes);
                        if (bytes.byteLength) {
                            const url = m === 'application/x-tgsticker'
                                ? await this.tgsToJsonUrl(bytes)
                                : m === 'application/x-tgwallpattern'
                                    ? await this.wallpaperPatternToSvgUrl(bytes)
                                    : this.bytesToBlobUrl(bytes, m);
                            this.notifyEmojiUrlKind(url, this.emojiKindFor(m));
                            this.notifyEmojiUrl(String(freshMsg.media.document.id), url, m);
                            this.dispatchDocumentUrl(item.messageId, url, retry.cacheSource);
                            return;
                        }
                    }
                }
            } catch (e: any) {
                log.error('[gram-media] batch FILE_REFERENCE refresh error:', e?.message, item.messageId);
            }
            this.scheduleDocumentRetry(item.messageId, item.document);
            return;
        }
        if (error) log.warn('[gram-media] document batch item error:', error, item.messageId);
        this.scheduleDocumentRetry(item.messageId, item.document);
    }

    private announceDownloadedUrl(messageId: number | string, document: any, mime: string, url: string, cacheSource?: string): void {
        this.rememberDocSource(String(document?.id ?? ''), cacheSource);
        if (typeof messageId === 'string' && this.isEmojiKey(messageId)) {
            this.emoji.onEmojiDownloadSuccess(this.emojiDocIdOf(messageId), url);
        }
        if (typeof messageId === 'string' && this.isPickerDocumentKey(messageId) && url) {
            this.setCachedEmojiUrl(messageId, url);
        }
        this.notifyEmojiUrlKind(url, this.emojiKindFor(mime));
        this.notifyEmojiUrl(String(document.id), url, mime);
        this.dispatchDocumentUrl(messageId, url, cacheSource);
    }

    private streamBlacklistKey(prefix: string, id: unknown): string {
        return prefix + String(id);
    }

    private markStreamFailed(documentId: unknown, messageId: unknown): void {
        const now = Date.now();
        if (documentId != null && documentId !== '') {
            this.streamBlacklist.set(this.streamBlacklistKey('d:', documentId), now);
            return;
        }
        if (messageId != null && messageId !== '') this.streamBlacklist.set(this.streamBlacklistKey('m:', messageId), now);
    }

    private isStreamBlacklisted(document: any, messageId: number | string): boolean {
        const now = Date.now();
        const keys = [
            document?.id != null ? this.streamBlacklistKey('d:', document.id) : '',
            this.streamBlacklistKey('m:', messageId),
        ];
        for (const key of keys) {
            if (!key) continue;
            const at = this.streamBlacklist.get(key);
            if (at == null) continue;
            if (now - at > STREAM_BLACKLIST_TTL_MS) {
                this.streamBlacklist.delete(key);
                continue;
            }
            return true;
        }
        return false;
    }

    private async execDownloadBody(document: any, messageId: number | string, mime: string, opts?: { offset?: number; limit?: number }): Promise<void> {
        const gen = this.documentDownloadGen;
        const attrs = (document.attributes || []) as any[];
        const isAnimated = attrs.some((a: any) => a._ === 'documentAttributeAnimated');
        const videoAttr = attrs.find((a: any) => a._ === 'documentAttributeVideo');
        const supportsStreaming = !videoAttr || !!(videoAttr as any).supports_streaming;

        if (mime.startsWith('video/') && !opts?.offset && !opts?.limit && !this.isEmojiKey(String(messageId)) && !this.isStreamBlacklisted(document, messageId)) {
            const external = this.host.streamUrl?.(document, String(messageId)) || null;
            if (external) {
                this.dispatchDownloadProgress(messageId, 100, true);
                this.notifyEmojiUrlKind(external, this.emojiKindFor(mime));
                this.notifyEmojiUrl(String(document.id), external, mime);
                this.dispatchDocumentUrl(messageId, external, STREAM_SOURCE);
                if (this.debug) log.info('[gram-media] external stream url messageId=' + messageId);
                return;
            }
        }

        const pickerGif = String(messageId).startsWith('gif-');
        if (mime.startsWith('video/') && supportsStreaming && !pickerGif && typeof MediaSource !== 'undefined' && !this.isEmojiKey(String(messageId)) && !opts?.limit) {
            this.videoStreamInflight.add(messageId);
            try {
                const mseSupported = typeof MediaSource.isTypeSupported === 'function' && MediaSource.isTypeSupported(mime);
                let doc = document;
                for (let streamAttempt = 0; streamAttempt < 3; streamAttempt++) {
                    let mse: MediaSource | null = null;
                    let sb: SourceBuffer | null = null;
                    let mseUrl: string | null = null;
                    let mseOk = false;
                    let mseFailed = false;
                    let mseFed = false;
                    let mseAppending = false;
                    let mseEndRequested = false;
                    const mseQueue: ArrayBuffer[] = [];
                    const pumpMse = (): void => {
                        if (!sb || !mseOk || mseAppending || mseFailed) return;
                        if (mseQueue.length > 0) {
                            const chunk = mseQueue.shift()!;
                            try {
                                sb.appendBuffer(chunk);
                                mseAppending = true;
                                mseFed = true;
                            } catch {
                                mseFailed = true;
                            }
                            return;
                        }
                        if (mseEndRequested && !sb.updating) {
                            try { if (sb.buffered.length > 0 && mse) mse.endOfStream(); } catch {}
                            mseEndRequested = false;
                        }
                    };
                    let urlDispatched = false;
                    const dispatchEarlyUrl = (): void => {
                        if (urlDispatched || !mseUrl || !mseOk || mseFailed) return;
                        if (gen !== this.documentDownloadGen) return;
                        urlDispatched = true;
                        this.notifyEmojiUrlKind(mseUrl, this.emojiKindFor(mime));
                        this.notifyEmojiUrl(String(doc.id), mseUrl, mime);
                        this.dispatchDocumentUrl(messageId, mseUrl, STREAM_SOURCE);
                    };
                    try {
                        if (mseSupported) {
                            mse = new MediaSource();
                            mseUrl = this.trackBlobUrl(URL.createObjectURL(mse));
                            if (gen === this.documentDownloadGen) {
                                urlDispatched = true;
                                this.notifyEmojiUrlKind(mseUrl, this.emojiKindFor(mime));
                                this.notifyEmojiUrl(String(doc.id), mseUrl, mime);
                                this.dispatchDocumentUrl(messageId, mseUrl, STREAM_SOURCE);
                            }
                            mse.addEventListener('sourceopen', () => {
                                if (mseFailed || !mse) return;
                                try {
                                    sb = mse.addSourceBuffer(mime);
                                    sb.addEventListener('updateend', () => {
                                        mseAppending = false;
                                        pumpMse();
                                    });
                                    mseOk = true;
                                    for (const c of chunks) mseQueue.push(c);
                                    chunks.length = 0;
                                    pumpMse();
                                    dispatchEarlyUrl();
                                } catch {
                                    mseFailed = true;
                                }
                            });
                        }
                        const chunks: ArrayBuffer[] = [];
                        const totalBytes = Number(doc.size) || 0;
                        let receivedBytes = 0;
                        let chunkCount = 0;
                        let lastProgress = -1;

                        const streamResult = await this.transport!.startVideoStream(doc, (data: ArrayBuffer | undefined, final: boolean, fileType: string) => {
                            if (gen !== this.documentDownloadGen) return;
                            if (!data) return;
                            if (!mseOk) chunks.push(data);
                            if (mseUrl && mseOk && !mseFailed) {
                                mseQueue.push(data);
                                if (!mseEndRequested) pumpMse();
                            }
                            chunkCount++;
                            receivedBytes += data.byteLength;
                            dispatchEarlyUrl();
                            const rawPct = totalBytes > 0
                                ? Math.min(99, Math.round((receivedBytes / totalBytes) * 100))
                                : Math.min(99, chunkCount);
                            const pct = Math.min(99, Math.floor(rawPct / 10) * 10);
                            if (pct !== lastProgress) {
                                lastProgress = pct;
                                if (this.debug) log.info('[gram-media] progress dispatch', messageId, pct);
                                if (!this.isSyntheticDocId(messageId)) this.host.dispatch({ type: 'UPDATE_MESSAGE_DOCUMENT_PROGRESS', messageId, progress: pct });
                            }
                        });
                        const streamCacheSource = (streamResult as any)?.cacheSource;

                        if (chunkCount === 0) throw new Error('No data received');

                        if (!this.isSyntheticDocId(messageId)) this.host.dispatch({ type: 'UPDATE_MESSAGE_DOCUMENT_PROGRESS', messageId, progress: 100 });

                        if (mseFed && !mseFailed) {
                            mseEndRequested = true;
                            pumpMse();
                            if (gen !== this.documentDownloadGen) return;
                            if (streamCacheSource && !this.isSyntheticDocId(messageId)) this.host.dispatch({ type: 'UPDATE_MESSAGE_DOCUMENT_SOURCE', messageId, cacheSource: STREAM_SOURCE });
                            if (this.debug) log.info('[gram-media] mse stream done', messageId, 'chunks:', chunkCount);
                            break;
                        }
                        if (mseUrl) {
                            this.revokeBlobUrl(mseUrl);
                            mseUrl = null;
                        }
                        if (mseSupported) throw new Error(mseFailed ? 'MSE append failed' : 'MSE stream not ready');

                        const totalSize = chunks.reduce((s, c) => s + c.byteLength, 0);
                        const merged = new Uint8Array(totalSize);
                        let off = 0;
                        for (const c of chunks) {
                            merged.set(new Uint8Array(c), off);
                            off += c.byteLength;
                        }
                        const url = this.bytesToBlobUrl(merged.buffer as ArrayBuffer, mime);
                        if (gen !== this.documentDownloadGen) return;
                        const announcedSource = streamCacheSource === 'memory' || streamCacheSource === 'persisted'
                            ? streamCacheSource
                            : STREAM_SOURCE;
                        this.announceDownloadedUrl(messageId, doc, mime, url, announcedSource);

                        const u8 = new Uint8Array(chunks[0]);
                        const magic = Array.from(u8.slice(0, 12)).map(b => b.toString(16).padStart(2, '0')).join(' ');
                        if (this.debug) log.info('[gram-media] stream done chunks:', chunks.length, 'totalSize:', totalSize, 'magic:', magic);
                        break;
                    } catch (err: any) {
                        if (mseUrl) {
                            this.revokeBlobUrl(mseUrl);
                            mseUrl = null;
                        }
                        if (gen !== this.documentDownloadGen) return;
                        if (err.message?.includes('FILE_REFERENCE_EXPIRED') && streamAttempt < 2) {
                            const fresh = await this.refreshMessage(Number(messageId));
                            if (gen !== this.documentDownloadGen) return;
                            if (fresh?.media?.document) doc = fresh.media.document;
                            continue;
                        }
                        log.error('[gram-media] video stream error:', err.message, messageId);
                        const fbDoc = doc;
                        try {
                            const fb = await this.transport?.downloadFile({ document: fbDoc });
                            if (gen !== this.documentDownloadGen) return;
                            if (fb?.bytes) this.announceDownloadedUrl(messageId, fbDoc, mime, this.bytesToBlobUrl(this.toArrayBuffer(fb.bytes), mime), fb.cacheSource);
                        } catch (e2: any) {
                            if (gen !== this.documentDownloadGen) return;
                            log.error('[gram-media] video stream fallback error:', e2.message, messageId);
                            if (e2.message?.includes('FILE_REFERENCE_EXPIRED')) {
                                try {
                                    const fresh = await this.refreshMessage(Number(messageId));
                                    if (gen !== this.documentDownloadGen) return;
                                    if (fresh?.media?.document) {
                                        const fb2 = await this.transport?.downloadFile({ document: fresh.media.document });
                                        if (gen !== this.documentDownloadGen) return;
                                        if (fb2?.bytes) this.announceDownloadedUrl(messageId, fresh.media.document, mime, this.bytesToBlobUrl(this.toArrayBuffer(fb2.bytes), mime), fb2.cacheSource);
                                    }
                                } catch (e3: any) {
                                    if (gen !== this.documentDownloadGen) return;
                                    log.error('[gram-media] video fallback refresh error:', e3.message, messageId);
                                }
                            }
                            if (typeof messageId === 'number' || typeof messageId === 'string') this.scheduleDocumentRetry(messageId, fbDoc);
                        }
                        break;
                    }
                }
            } finally {
                this.videoStreamInflight.delete(messageId);
            }
        } else {
            try {
                let result: any;
                const range = this.normalizeFileRange(opts);
                const hasRange = range.limit !== undefined;
                for (let attempt = 0; attempt < 3; attempt++) {
                    try {
                        result = await this.transport?.downloadFile({ document }, {
                            ...range,
                            onProgress: (pct: number) => this.dispatchDownloadProgress(messageId, pct),
                        });
                        break;
                    } catch (e: any) {
                        if (gen !== this.documentDownloadGen) return;
                        if (e.message?.includes('timeout') && attempt < 2) {
                            await new Promise(r => setTimeout(r, 400 * (attempt + 1)));
                            continue;
                        }
                        throw e;
                    }
                }
                if (gen !== this.documentDownloadGen) return;
                if (result?.bytes) {
                    const bytes = this.toArrayBuffer(result.bytes);
                    if (bytes.byteLength) {
                        if (gen !== this.documentDownloadGen) {
                            if (typeof messageId === 'string' && this.isEmojiKey(messageId)) {
                                const url = mime === 'application/x-tgsticker'
                                    ? await this.tgsToJsonUrl(bytes)
                                    : this.bytesToBlobUrl(bytes, mime);
                                const emojiDocId = this.emojiDocIdOf(messageId);
                                this.emoji.onEmojiDownloadSuccess(emojiDocId, url);
                                this.notifyEmojiUrl(String(document.id), url, mime);
                                this.dispatchDocumentUrl(messageId, url, result.cacheSource);
                            }
                            return;
                        }
                        const url = mime === 'application/x-tgsticker'
                            ? await this.tgsToJsonUrl(bytes)
                            : mime === 'application/x-tgwallpattern'
                                ? await this.wallpaperPatternToSvgUrl(bytes)
                                : this.bytesToBlobUrl(bytes, mime);
                        this.announceDownloadedUrl(messageId, document, mime, url, result.cacheSource);
                        this.dispatchDownloadProgress(messageId, 100, true);
                    } else if (typeof messageId === 'string' && this.isEmojiKey(messageId)) {
                        this.emoji.onEmojiDownloadFailed(this.emojiDocIdOf(messageId));
                    } else if (typeof messageId === 'number' || typeof messageId === 'string') {
                        this.scheduleDocumentRetry(messageId, document);
                    }
                } else if (typeof messageId === 'string' && this.isEmojiKey(messageId)) {
                    this.emoji.onEmojiDownloadFailed(this.emojiDocIdOf(messageId));
                } else if (typeof messageId === 'number' || typeof messageId === 'string') {
                    this.scheduleDocumentRetry(messageId, document);
                }
            } catch (err: any) {
                if (gen !== this.documentDownloadGen) return;
                const wallpaperRefError = typeof messageId === 'string' && this.isWallpaperKey(messageId) && this.isWallpaperRefError(err?.message || '');
                if (err.message?.includes('FILE_REFERENCE_EXPIRED') || wallpaperRefError) {
                    const freshMsg = typeof messageId === 'number' ? await this.refreshMessage(messageId) : null;
                    if (gen !== this.documentDownloadGen) return;
                    if (freshMsg?.media?.document) {
                        const retry = await this.transport?.downloadFile({ document: freshMsg.media.document });
                        if (gen !== this.documentDownloadGen) return;
                        if (retry?.bytes) {
                            const m = (freshMsg.media.document.mime_type || 'application/octet-stream').toLowerCase();
                            const bytes = this.toArrayBuffer(retry.bytes);
                            if (bytes.byteLength) {
                                const url = m === 'application/x-tgsticker'
                                    ? await this.tgsToJsonUrl(bytes)
                                    : this.bytesToBlobUrl(bytes, m);
                                this.announceDownloadedUrl(messageId, freshMsg.media.document, m, url, retry.cacheSource);
                            }
                        }
                    } else if (typeof messageId === 'string' && this.isWallpaperKey(messageId) && this.isWallpaperRefError(err?.message || '')) {
                        await this.retryWallpaperDownload(document, messageId, mime, gen);
                    } else if (typeof messageId === 'string' && this.isEmojiKey(messageId)) {
                        this.emoji.onEmojiDownloadFailed(this.emojiDocIdOf(messageId), err?.message || 'FILE_REFERENCE_EXPIRED');
                    } else if (typeof messageId === 'string') {
                        this.scheduleDocumentRetry(messageId, document);
                    }
                } else {
                    log.error('[gram-media] document download error:', err.message, messageId);
                    if (typeof messageId === 'string' && this.isEmojiKey(messageId)) {
                        this.emoji.onEmojiDownloadFailed(this.emojiDocIdOf(messageId), err?.message || err);
                    } else if (typeof messageId === 'number' || typeof messageId === 'string') {
                        this.scheduleDocumentRetry(messageId, document);
                    }
                }
            }
        }
    }

    private scheduleDocumentRetry(messageId: number | string, document: any): void {
        if (this.documentRetryTimers.has(messageId)) return;
        if ((this.documentRetryCounts.get(messageId) || 0) >= 5) {
            if (this.debug) log.info('[gram-media] document give up retries messageId=' + messageId);
            this.documentRetryCounts.delete(messageId);
            this.retryPendingDocs.delete(messageId);
            this.documentPending.delete(messageId);
            this.host.dispatch({ type: 'UPDATE_MESSAGE_DOCUMENT_FAILED', messageId });
            window.dispatchEvent(new CustomEvent('tg-document-download-failed', { detail: { messageId } }));
            return;
        }
        const attempts = this.documentRetryCounts.get(messageId) || 0;
        const delay = Math.min(10000, 600 * Math.pow(2, attempts));

        this.retryPendingDocs.add(messageId);
        this.documentRetryTimers.set(messageId, setTimeout(() => {
            this.documentRetryTimers.delete(messageId);
            this.retryPendingDocs.delete(messageId);
            this.documentPending.delete(messageId);
            this.documentRetryCounts.set(messageId, attempts + 1);
            if (this.debug) log.info('[gram-media] document retry messageId=' + messageId + ' attempt=' + (attempts + 1));
            window.dispatchEvent(new CustomEvent('tg-download-document', {
                detail: { document, messageId, priority: 0 },
            }));
        }, delay));
    }

    private async downloadDocumentThumb(document: any, messageId: number, thumbType: string, isRetry = false): Promise<void> {
        const thumbKey = String(document.id) + ':' + thumbType;
        if (this.thumbInflight.has(thumbKey)) return;
        const cachedUrl = this.thumbUrlCache.get(thumbKey);
        if (cachedUrl) {
            if (this.debug) log.info('[gram-media] tg-download-document-thumb CACHE_HIT messageId=' + messageId + ' thumbType=' + thumbType + ' docId=' + document.id);
            this.host.dispatch({ type: 'UPDATE_MESSAGE_DOCUMENT_THUMB', messageId, thumbType, url: cachedUrl });
            if (typeof messageId === 'string' && this.isWallpaperKey(messageId)) {
                this.dispatchDocumentUrl(messageId, cachedUrl);
            }
            return;
        }
        this.thumbInflight.add(thumbKey);
        if (this.debug) log.info('[gram-media] tg-download-document-thumb START messageId=' + messageId + ' thumbType=' + thumbType + ' docId=' + document.id);
        if (!this.isSyntheticDocId(messageId)) this.host.dispatch({ type: 'UPDATE_MESSAGE_DOCUMENT_PROGRESS', messageId, progress: 0 });
        const commit = (bytes: ArrayBuffer, cacheSource: string | undefined, freshDoc?: any): void => {
            if (!bytes.byteLength) return;
            const url = this.bytesToBlobUrl(bytes, thumbType === 'f' ? 'application/x-tgsticker' : 'image/jpeg');
            if (!url) return;
            if (this.debug) log.info('[gram-media] tg-download-document-thumb SUCCESS messageId=' + messageId + ' thumbType=' + thumbType + ' bytesLen=' + bytes.byteLength);
            this.thumbUrlCache.set(thumbKey, url);
            if (this.thumbUrlCache.size > 512) {
                const oldest = this.thumbUrlCache.keys().next().value;
                if (oldest !== undefined) {
                    this.revokeBlobUrl(this.thumbUrlCache.get(oldest));
                    this.thumbUrlCache.delete(oldest);
                }
            }
            if (freshDoc?.id) this.registerStickerDoc(freshDoc);
            this.host.dispatch({ type: 'UPDATE_MESSAGE_DOCUMENT_THUMB', messageId, thumbType, url });
            this.emitWindow('tg-document-thumb-url', { docId: String(document?.id ?? ''), messageId, thumbType, url });
            if (typeof messageId === 'string' && this.isWallpaperKey(messageId)) {
                this.dispatchDocumentUrl(messageId, url, cacheSource);
            }
        };
        const thumbPriority = String(messageId).startsWith('story:') ? 32 : undefined;
        try {
            const result = await this.transport?.downloadFile({ document: { ...document, thumb_size: thumbType } }, thumbPriority !== undefined ? { priority: thumbPriority } : undefined);
            if (result?.bytes) {
                commit(this.toArrayBuffer(result.bytes), result.cacheSource);
            } else {
                if (this.debug) log.info('[gram-media] tg-download-document-thumb NO_BYTES messageId=' + messageId + ' thumbType=' + thumbType);
            }
        } catch (err: any) {
            const msg = String(err?.message || err);

            if (typeof messageId === 'string' && this.isWallpaperKey(messageId) && this.isWallpaperRefError(msg) && !isRetry) {
                this.thumbInflight.delete(thumbKey);
                const fresh = await this.refreshWallpaperDoc(String(document?.id ?? ''));
                if (fresh) await this.downloadDocumentThumb(fresh, messageId, thumbType, true);
                return;
            }

            if (msg.includes('FILE_REFERENCE_EXPIRED')) {                try {
                    const freshMsg = await withDeadline(this.refreshMessage(messageId), PHOTO_REFRESH_TIMEOUT_MS, 'thumb message refresh exceeded');
                    const freshDoc = freshMsg?.media?.document;
                    if (freshDoc?.id) {
                        const result2 = await this.transport?.downloadFile({ document: { ...freshDoc, thumb_size: thumbType } }, thumbPriority !== undefined ? { priority: thumbPriority } : undefined);
                        if (result2?.bytes) {
                            commit(this.toArrayBuffer(result2.bytes), result2.cacheSource, freshDoc);
                        }
                    }
                } catch (e2: any) {
                    log.error('[gram-media] tg-download-document-thumb refresh error:', e2?.message || e2, messageId, thumbType);
                }
            } else {
                log.error('[gram-media] tg-download-document-thumb ERROR:', err, messageId, thumbType);
            }
        } finally {
            this.thumbInflight.delete(thumbKey);
            if (!this.isSyntheticDocId(messageId)) this.host.dispatch({ type: 'UPDATE_MESSAGE_DOCUMENT_PROGRESS', messageId, progress: 100 });
        }
    }

    private emojiUrlCache = new Map<string, string>();
    private emojiUrlSources = new Map<string, string>();
    private emojiUrlRefs = new Map<string, number>();
    private emojiKeysByUrl = new Map<string, Set<string>>();
    private thumbUrlCache = new Map<string, string>();
    private thumbInflight = new Set<string>();
    private avatarRequeueCounts = new Map<string, number>();
    private videoStreamInflight = new Set<number | string>();
    private streamBlacklist = new Map<string, number>();
    private lastEmptyChatUrl: string | null = null;
}
