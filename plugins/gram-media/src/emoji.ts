import { getLogger } from '@ton-ai/gram-debug';
import type { GramMediaRouter } from './router.js';
import type { EmojiKind } from './types.js';

const log = getLogger('gram-media');

export interface EmojiPipeline {
    attach(w: Window): void;
    detach(w: Window): void;
    registerCustomDoc(doc: any): void;
    findEmojiDoc(docId: string): any;
    onEmojiDownloadSuccess(docId: string, url: string, kindOverride?: EmojiKind): void;
    onEmojiDownloadFailed(docId: string, error?: string): void;
    resetEmojiDownloads(): void;
    clearEmojiDownloads(ids: string[]): void;
}

type EmojiDocKind = EmojiKind;

const EMOJI_MAX_ATTEMPTS = 5;
const EMOJI_ATTEMPT_MIN_GAP_MS = 20_000;
const EMOJI_IN_FLIGHT_TTL_MS = 15_000;

const EMOJI_ATTEMPT_TTL = 120_000;

const EMOJI_TRANSIENT_RETRY_MS = 1500;
const EMOJI_TRANSIENT_MAX_ATTEMPTS = 6;

const UNRESOLVED_EMOJI_RETRY_MS = 5_000;
const EMOJI_BAD_REDOWNLOAD_MS = 30_000;
const EMOJI_STUB_BAN_MS = 10 * 60_000;

const EMOJI_RELEASE_GRACE_MS = 60_000;
const CUSTOM_EMOJI_RPC_CHUNK = 200;
const CUSTOM_EMOJI_RPC_CONCURRENCY = 3;
const ALT_RESOLVE_CONCURRENCY = 6;
const EMOJI_NO_STICKER_ALT_TTL_MS = 60_000;
const DICE_SET_MAX_CONCURRENT = 3;

const SPECIAL_SET_RETRY_MIN_MS = 300;
const SPECIAL_SET_RETRY_MAX_MS = 600;
const EMOJI_PACK_SNAPSHOT_MAX_DOCS = 2500;

const PREFERRED_EMOJI_PACK_NAMES = ['Meme Emoji 1', 'MemeEmoji'];
const PREFERRED_EMOJI_PACK_CONFIDENCE = 5;

const normalizeEmoji = (e: string): string => e.replace(/[\uFE00-\uFE0F\u200D]/g, '');

const stickerAltOf = (doc: any): string | null => {
    const attrs = Array.isArray(doc?.attributes) ? doc.attributes : [];
    const found = attrs.find((a: any) => (a?._ === 'documentAttributeSticker' || a?._ === 'documentAttributeCustomEmoji') && typeof a.alt === 'string' && a.alt);
    return found ? String(found.alt) : null;
};

type EmojiDocMap = Record<string, any>;

const emojiMapConfidence = new WeakMap<EmojiDocMap, Map<string, number>>();

function getEmojiMapConfidence(map: EmojiDocMap, key: string): number {
    return emojiMapConfidence.get(map)?.get(key) ?? -1;
}

function setEmojiMapDoc(map: EmojiDocMap, key: string, doc: any, confidence: number): boolean {
    if (!key || !doc?.id) return false;
    let scores = emojiMapConfidence.get(map);
    if (!scores) {
        scores = new Map<string, number>();
        emojiMapConfidence.set(map, scores);
    }
    const prev = scores.get(key) ?? -1;
    if (prev > confidence || (prev === confidence && map[key])) return false;
    map[key] = doc;
    scores.set(key, confidence);
    return true;
}

const isStubEmojiDoc = (d: any): boolean => {
    if (!d || d.id == null) return true;
    if (d._ === 'documentEmpty') return true;
    return d.file_reference == null && d.mime_type == null && d.size == null && d.dc_id == null;
};

const normalizeFileReference = (v: any): string => {
    if (v == null) return '';
    if (typeof v === 'string') return v;
    try {
        if (typeof Buffer !== 'undefined' && Buffer.isBuffer(v)) return v.toString('base64');
        if (v instanceof Uint8Array) return Buffer.from(v).toString('base64');
    } catch {}
    return String(v);
};

const sameFileReference = (a: any, b: any): boolean => normalizeFileReference(a) === normalizeFileReference(b);

const DICE_SETS: string[] = ['🎲', '🎯', '🎳', '🎰', '🏀', '⚽', '🎱', '🏈', '⚾', '🎾', '🏏'];

const isTransientDownloadError = (error?: string): boolean => {
    if (!error) return false;
    const m = error.toLowerCase();
    return (
        m.includes('timeout') ||
        m.includes('stall') ||
        m.includes('connection') ||
        m.includes('read loop') ||
        m.includes('socket') ||
        m.includes('aborted') ||
        m.includes('recycling')
    );
};

const isEmojiKey = (s: string): boolean => s.startsWith('emoji-') || s.startsWith('emojipack-');

export class EmojiPipelineImpl implements EmojiPipeline {
    private emojiStickerDocs: Record<string, any> | null = null;
    private emojiKeycapDocs: Array<any> = [];
    private diceSetsByEmoji = new Map<string, any[]>();
    private diceSetsLoading = new Set<string>();
    private diceSetRetryTimers = new Map<string, ReturnType<typeof setTimeout>>();
    private diceEmojiByKey = new Map<string, string>();
    private diceEmojisCache: string[] | null = null;
    private diceEmojisPromise: Promise<string[]> | null = null;
    private emojiCustomDocsById = new Map<string, any>();
    private emojiDocsById = new Map<string, any>();
    private emojiStickersLoading = false;
    private preferredEmojiPackLoaded = false;
    private emojiMapStale = false;
    private requestedEmojiDocIds = new Set<string>();
    private emojiInFlightSince = new Map<string, number>();
    private requestedEmojiAlts = new Set<string>();
    private pendingEmojiAlts = new Map<string, { alt: string; priority: number; ctx?: string }>();
    private announcedEmojiDocKinds = new Map<string, EmojiDocKind>();
    private emojiDocKindsById = new Map<string, EmojiDocKind>();
    private emojiPickerCategories: Array<{ name: string; emojis: string[] }> = [];
    private emojiPickerKeywords: Array<{ keyword: string; emoticons: string[] }> = [];
    private emojiPickerKeywordsLoaded = false;
    private emojiDocAttempts = new Map<string, number>();
    private emojiAttemptAt = new Map<string, number>();
    private emojiStaleDocs = new Set<string>();
    private emojiRetryTimers = new Map<string, ReturnType<typeof setTimeout>>();
    private emojiTransientAttempts = new Map<string, number>();
    private emojiAltRetryTimers = new Map<string, ReturnType<typeof setTimeout>>();
    private fetchedEmojiIds = new Set<string>();
    private unresolvedEmojiIds = new Map<string, number>();
    private emojiStickerSetIds = new Set<string>();
    private effectDocIds = new Set<string>();
    private emojiMapExpandPending = false;
    private emojiMapExpandDone = false;
    private emojiMapExpandPromise: Promise<void> | null = null;
    private altSemaActive = 0;
    private altSemaQueue: Array<() => void> = [];
    private emojiBadDocIds = new Map<string, number>();
    private emojiStubDocIds = new Map<string, number>();
    private emojiReleaseGraceTimer: ReturnType<typeof setTimeout> | null = null;
    private unknownRetryTimer: ReturnType<typeof setTimeout> | null = null;
    private unknownRetryIds = new Set<string>();
    private emojiNoStickerAlts = new Map<string, number>();
    private emojiStickersRetryTimer: ReturnType<typeof setTimeout> | null = null;
    private emojiStickersRetryCount = 0;
    private handlers: Array<{ event: string; fn: (e: Event) => void }> = [];

    constructor(private router: GramMediaRouter) {}

    get debug(): boolean {
        return this.router.debug;
    }

    private canRequestEmojiDoc(id: string): boolean {
        if (this.requestedEmojiDocIds.has(id)) {
            if (this.unstickEmojiDocIfStale(id)) {
                if (this.debug) log.warn('[gram-media] emoji in-flight stale, re-requesting', id);
            } else {
                return false;
            }
        }
        if ((this.emojiDocAttempts.get(id) || 0) >= EMOJI_MAX_ATTEMPTS) return false;
        const bannedAt = this.emojiStubDocIds.get(id);
        if (bannedAt != null) return Date.now() - bannedAt > EMOJI_STUB_BAN_MS;
        return true;
    }

    private markEmojiDocInFlight(id: string): void {
        this.requestedEmojiDocIds.add(id);
        this.emojiInFlightSince.set(id, Date.now());
    }

    private clearEmojiInFlight(id: string): void {
        this.requestedEmojiDocIds.delete(id);
        this.emojiInFlightSince.delete(id);
    }

    private unstickEmojiDocIfStale(id: string): boolean {
        const since = this.emojiInFlightSince.get(id);
        if (since == null) return false;
        if (Date.now() - since <= EMOJI_IN_FLIGHT_TTL_MS) return false;
        this.clearEmojiInFlight(id);
        return true;
    }

    private markEmojiDocStub(id: string): void {
        this.emojiStubDocIds.set(id, Date.now());
        this.emojiDocAttempts.set(id, EMOJI_MAX_ATTEMPTS);
        this.emojiStaleDocs.delete(id);
        if (this.emojiStubDocIds.size > 1024) {
            for (const k of this.emojiStubDocIds.keys()) {
                this.emojiStubDocIds.delete(k);
                if (this.emojiStubDocIds.size < 800) break;
            }
        }
    }

    private markEmojiDocAttempt(id: string): void {
        this.clearEmojiInFlight(id);
        const last = this.emojiAttemptAt.get(id) || 0;
        const now = Date.now();
        if (now - last < EMOJI_ATTEMPT_MIN_GAP_MS) return;
        this.emojiAttemptAt.set(id, now);
        this.emojiDocAttempts.set(id, (this.emojiDocAttempts.get(id) || 0) + 1);
    }

    private hasNoStickerAlt(nAlt: string): boolean {
        if (!nAlt) return true;
        const bannedAt = this.emojiNoStickerAlts.get(nAlt);
        if (bannedAt == null) return false;
        if (Date.now() - bannedAt > EMOJI_NO_STICKER_ALT_TTL_MS) {
            this.emojiNoStickerAlts.delete(nAlt);
            return false;
        }
        return true;
    }

    private markEmojiNoSticker(nAlt: string): void {
        if (!nAlt) return;
        this.emojiNoStickerAlts.set(nAlt, Date.now());
        if (this.emojiNoStickerAlts.size > 2048) {
            for (const k of this.emojiNoStickerAlts.keys()) {
                this.emojiNoStickerAlts.delete(k);
                if (this.emojiNoStickerAlts.size < 1600) break;
            }
        }
    }

    private resetEmojiAttempts(id: string): void {
        this.emojiDocAttempts.delete(id);
        this.emojiAttemptAt.delete(id);
        this.emojiStaleDocs.delete(id);
        this.emojiTransientAttempts.delete(id);
    }

    private scheduleEmojiRetry(id: string, transient = false): void {
        if (this.emojiRetryTimers.has(id)) return;
        const attempts = this.emojiDocAttempts.get(id) || 0;
        if (!transient && attempts >= EMOJI_MAX_ATTEMPTS) {
            this.emojiRetryTimers.set(id, setTimeout(() => {
                this.emojiRetryTimers.delete(id);
                this.resetEmojiAttempts(id);
                const doc = this.findEmojiDoc(id);
                if (!doc || !this.canRequestEmojiDoc(id)) return;
                this.router.emitWindow('tg-download-emoji', { docId: id, priority: 1 });
            }, EMOJI_ATTEMPT_TTL));
            return;
        }
        const delay = transient ? EMOJI_TRANSIENT_RETRY_MS : Math.min(5000, 600 * Math.pow(1.7, attempts));
        this.emojiRetryTimers.set(id, setTimeout(() => {
            this.emojiRetryTimers.delete(id);
            const doc = this.findEmojiDoc(id);
            if (!doc || !this.canRequestEmojiDoc(id)) return;
            this.router.emitWindow('tg-download-emoji', { docId: id, priority: 1 });
        }, delay));
    }

    private cancelEmojiRetries(): void {
        for (const t of this.emojiRetryTimers.values()) clearTimeout(t);
        this.emojiRetryTimers.clear();
        if (this.unknownRetryTimer != null) {
            clearTimeout(this.unknownRetryTimer);
            this.unknownRetryTimer = null;
        }
        this.unknownRetryIds.clear();
    }

    resetEmojiDownloads(): void {
        this.requestedEmojiDocIds.clear();
        this.emojiInFlightSince.clear();
    }

    clearEmojiDownloads(ids: string[]): void {
        for (const id of ids) this.clearEmojiInFlight(id);
    }

    private canResolveEmojiId(id: string): boolean {
        if (this.fetchedEmojiIds.has(id)) return false;
        const bannedAt = this.emojiStubDocIds.get(id);
        if (bannedAt != null) return Date.now() - bannedAt > EMOJI_STUB_BAN_MS;
        const failedAt = this.unresolvedEmojiIds.get(id);
        if (!failedAt) return true;
        return Date.now() - failedAt > UNRESOLVED_EMOJI_RETRY_MS;
    }

    private markEmojiUnresolved(id: string): void {
        this.unresolvedEmojiIds.set(id, Date.now());
        if (this.unresolvedEmojiIds.size > 2048) {
            for (const k of this.unresolvedEmojiIds.keys()) {
                this.unresolvedEmojiIds.delete(k);
                if (this.unresolvedEmojiIds.size < 1600) break;
            }
        }
    }

    private notifyCustomEmojiAlt(doc: any): void {
        const alt = stickerAltOf(doc);
        if (alt) {
            this.router.emitWindow('tg-custom-emoji-alt', { docId: String(doc.id), alt });
        }
    }

    private async fetchCustomEmojiDocsChunked(ids: string[]): Promise<{ docs: any[]; unresolved: string[] }> {
        const chunks: string[][] = [];
        for (let i = 0; i < ids.length; i += CUSTOM_EMOJI_RPC_CHUNK) {
            chunks.push(ids.slice(i, i + CUSTOM_EMOJI_RPC_CHUNK));
        }
        const docs: any[] = [];
        const unresolved: string[] = [];
        if (chunks.length === 0) return { docs, unresolved };
        let next = 0;
        const workers = Array.from({ length: Math.min(CUSTOM_EMOJI_RPC_CONCURRENCY, chunks.length) }, async () => {
            while (next < chunks.length) {
                const chunk = chunks[next++];
                let chunkDocs: any[];
                try {
                    const res = await this.router.transport?.callRpc('messages.getCustomEmojiDocuments', {
                        document_id: chunk.map((id: string) => BigInt(id)),
                    });
                    chunkDocs = Array.isArray(res) ? res : (res?.items && Array.isArray(res.items) ? res.items : []);
                } catch (err: any) {
                    if (this.debug) log.error('[gram-media] custom emoji chunk error:', err?.message || err, 'count=' + chunk.length);
                    for (const id of chunk) unresolved.push(id);
                    continue;
                }
                const returned = new Set<string>();
                for (const d of chunkDocs) {
                    if (!d?.id) continue;
                    const id = String(d.id);
                    returned.add(id);
                    if (isStubEmojiDoc(d)) {
                        this.markEmojiDocStub(id);
                        if (this.debug) log.info('[gram-media] custom emoji STUB (no file_reference)', id);
                        continue;
                    }
                    const prev = this.findEmojiDoc(id);
                    if (!prev || !sameFileReference(prev.file_reference, d.file_reference)) {
                        this.resetEmojiAttempts(id);
                    }
                    docs.push(d);
                }
                for (const id of chunk) {
                    if (!returned.has(id)) unresolved.push(id);
                }
            }
        });
        await Promise.all(workers);
        return { docs, unresolved };
    }

    private onFetchCustomEmoji = async (e: Event) => {
        const { ids, force } = (e as CustomEvent).detail || {};
        if (!Array.isArray(ids) || ids.length === 0) return;
        if (force === true) {
            for (const raw of ids) {
                const id = String(raw);
                this.fetchedEmojiIds.delete(id);
                this.unresolvedEmojiIds.delete(id);
                this.emojiDocAttempts.delete(id);
                this.emojiAttemptAt.delete(id);
                this.emojiStubDocIds.delete(id);
                this.clearEmojiInFlight(id);
            }
        }
        const fresh = ids.filter((id: any) => this.canResolveEmojiId(String(id)));
        if (fresh.length === 0) return;
        const batchT0 = Date.now();
        try {
            const { docs, unresolved } = await this.fetchCustomEmojiDocsChunked(fresh);
            let changed = false;
            const toDownload: Array<{ id: string; doc: any; priority: number }> = [];
            for (const doc of docs) {
                if (!doc?.id) continue;
                const id = String(doc.id);
                this.fetchedEmojiIds.add(id);
                this.unresolvedEmojiIds.delete(id);
                this.notifyCustomEmojiAlt(doc);
                if (!this.emojiCustomDocsById.has(id)) {
                    this.emojiCustomDocsById.set(id, doc);
                    changed = true;
                }
                toDownload.push({ id, doc, priority: 1 });
            }
            if (changed) this.indexEmojiDocs();
            if (toDownload.length > 0) void this.downloadEmojiList(toDownload);
            for (const id of unresolved) this.markEmojiUnresolved(id);
            log.info('[gram-media] custom emoji batch done ids=' + fresh.length + ' docs=' + docs.length + ' downloads=' + toDownload.length + ' elapsed=' + (Date.now() - batchT0) + 'ms');
        } catch (err: any) {
            log.error('[gram-media] tg-fetch-custom-emoji error:', err?.message || err);
        }
    };

    private isKnownSetDoc(id: string): boolean {
        for (const docs of this.diceSetsByEmoji.values()) {
            for (const d of docs) {
                if (d?.id != null && String(d.id) === id) return true;
            }
        }
        if (this.emojiStickerDocs) {
            for (const d of Object.values(this.emojiStickerDocs)) {
                if (d?.id != null && String(d.id) === id) return true;
            }
        }
        return false;
    }

    private async fetchFreshEmojiDoc(docId: string): Promise<any> {
        try {
            const res = await this.router.transport?.callRpc('messages.getCustomEmojiDocuments', {
                document_id: [BigInt(docId)],
            });
            const docs = Array.isArray(res) ? res : (res?.items && Array.isArray(res.items) ? res.items : []);
            const fresh = docs.find((d: any) => d?.id && String(d.id) === docId);
            if (!fresh) return undefined;
            if (isStubEmojiDoc(fresh)) {
                if (this.isKnownSetDoc(docId)) {
                    return undefined;
                }
                this.markEmojiDocStub(docId);
                this.emojiCustomDocsById.delete(docId);
                this.indexEmojiDocs();
                return undefined;
            }
            const prev = this.findEmojiDoc(docId);
            this.emojiCustomDocsById.set(docId, fresh);
            if (!prev || !sameFileReference(prev.file_reference, fresh.file_reference)) {
                this.resetEmojiAttempts(docId);
            }
            this.indexEmojiDocs();
            return fresh;
        } catch (err: any) {
            log.error('[gram-media] emoji doc refresh error:', err?.message || err, docId);
            return undefined;
        }
    }

    private indexEmojiDocs(): void {
        const next = new Map<string, any>();
        for (const doc of Object.values(this.emojiStickerDocs || {})) {
            if (doc?.id) next.set(String(doc.id), doc);
        }
        for (const [id, doc] of this.emojiCustomDocsById) {
            if (!next.has(id)) next.set(id, doc);
        }
        this.emojiDocsById = next;
    }

    registerCustomDoc(doc: any): void {
        if (!doc?.id) return;
        const id = String(doc.id);
        this.emojiCustomDocsById.set(id, doc);
        this.emojiStubDocIds.delete(id);
        this.unresolvedEmojiIds.delete(id);
        this.resetEmojiAttempts(id);
        this.indexEmojiDocs();
    }

    findEmojiDoc(docId: string): any {
        const stub = this.emojiStubDocIds.get(docId);
        if (stub != null && Date.now() - stub < EMOJI_STUB_BAN_MS) return undefined;
        return this.emojiDocsById.get(docId) || undefined;
    }

    private downloadEmojiDoc(doc: any, docId: string, priority: number, ctx?: string): void {
        if (isStubEmojiDoc(doc)) {
            this.markEmojiDocStub(docId);
            this.clearEmojiInFlight(docId);
            if (this.debug) log.info('[gram-media] skip download of stub emoji doc', docId);
            return;
        }
        const cachedUrl = this.router.getCachedEmojiUrl('emojipack-' + docId);
        if (cachedUrl) {
            this.clearEmojiInFlight(docId);
            this.notifyCustomEmojiAlt(doc);
            const kind = this.emojiDocKindsById.get(docId) ?? this.router.emojiKindFor((doc.mime_type || '').toLowerCase());
            if (kind) this.announceEmojiDocKind(docId, kind);
            this.router.notifyEmojiUrlKind(cachedUrl, kind);
            this.router.notifyEmojiUrl(docId, cachedUrl, doc.mime_type || '', kind);
            this.router.dispatchDocumentUrl('emojipack-' + docId, cachedUrl);
            if (this.debug) log.info('[gram-media] emoji cached url, no re-download', docId);
            return;
        }
        this.markEmojiDocInFlight(docId);
        this.notifyCustomEmojiAlt(doc);
        this.indexEmojiDocs();
        this.router.emitWindow('tg-download-document', {
            document: doc, messageId: 'emojipack-' + docId, priority, ctx,
        });
    }

    onEmojiDownloadSuccess(docId: string, url: string, kindOverride?: EmojiKind): void {
        const doc = this.findEmojiDoc(docId);
        const mime = (doc?.mime_type || 'application/octet-stream').toLowerCase();
        this.router.setCachedEmojiUrl('emojipack-' + docId, url);
        this.clearEmojiInFlight(docId);
        this.resetEmojiAttempts(docId);
        if (kindOverride) {
            this.announceEmojiDocKind(docId, kindOverride);
        } else {
            this.notifyEmojiDocKind(docId, mime);
        }
    }

    onEmojiDownloadFailed(docId: string, error?: string): void {
        this.emojiStaleDocs.add(docId);
        if (isTransientDownloadError(error)) {
            const transient = (this.emojiTransientAttempts.get(docId) || 0) + 1;
            if (transient <= EMOJI_TRANSIENT_MAX_ATTEMPTS) {
                this.emojiTransientAttempts.set(docId, transient);
                this.clearEmojiInFlight(docId);
                this.scheduleEmojiRetry(docId, true);
                return;
            }
            this.emojiTransientAttempts.delete(docId);
            if (this.debug) log.info('[gram-media] emoji transient retries exhausted, falling back to bounded retry', docId);
        }
        this.markEmojiDocAttempt(docId);
        if (error && error.includes('FILE_REFERENCE_EXPIRED')) {
            if (this.debug) log.info('[gram-media] emoji FILE_REFERENCE_EXPIRED, refreshing doc immediately', docId);
            void this.refreshDocAfterRefExpired(docId);
            return;
        }
        this.scheduleEmojiRetry(docId);
    }

    private async refreshDocAfterRefExpired(docId: string): Promise<void> {
        this.router.deleteCachedEmojiUrl('emojipack-' + docId);
        this.router.deleteCachedEmojiUrl('emoji-' + docId);
        const diceKey = this.diceKeyForDoc(docId);
        if (diceKey != null) {
            const emoji = this.diceEmojiByKey.get(diceKey) ?? diceKey;
            const fresh = await this.fetchFreshEmojiDoc(docId);
            if (fresh?.id && this.canRequestEmojiDoc(docId)) {
                this.markEmojiDocInFlight(docId);
                this.downloadEmojiDoc(fresh, docId, 2);
                return;
            }
            await this.loadDiceSet(emoji, true);
            const doc = this.findEmojiDoc(docId);
            if (doc?.id && this.canRequestEmojiDoc(docId)) {
                this.markEmojiDocInFlight(docId);
                this.downloadEmojiDoc(doc, docId, 2);
                return;
            }
            if (this.canRequestEmojiDoc(docId)) this.scheduleEmojiRetry(docId);
            return;
        }
        const fresh = await this.fetchFreshEmojiDoc(docId);
        if (fresh?.id && this.canRequestEmojiDoc(docId)) {
            this.markEmojiDocInFlight(docId);
            this.downloadEmojiDoc(fresh, docId, 2);
            return;
        }
        if (this.canRequestEmojiDoc(docId)) this.scheduleEmojiRetry(docId);
    }

    private notifyEmojiDocKind(docId: string | number, mime: string): void {
        if (docId == null) return;
        const kind = this.router.emojiKindFor((mime || 'application/octet-stream').toLowerCase());
        if (!kind) return;
        this.announceEmojiDocKind(String(docId), kind);
    }

    private announceEmojiDocKind(id: string, kind: EmojiDocKind): void {
        if (!kind) return;
        if (this.announcedEmojiDocKinds.has(id) && this.announcedEmojiDocKinds.get(id) === kind) return;
        this.announcedEmojiDocKinds.set(id, kind);
        this.emojiDocKindsById.set(id, kind);
        if (this.announcedEmojiDocKinds.size > 2048) {
            for (const k of this.announcedEmojiDocKinds.keys()) {
                this.announcedEmojiDocKinds.delete(k);
                if (this.announcedEmojiDocKinds.size < 1600) break;
            }
        }
        this.router.emitWindow('tg-emoji-kind', { docId: id, kind });
    }

    private notifyEmojiDocsReady(entries: Array<{ alt: string; docId: string; mime?: string }>): void {
        if (entries.length === 0) return;
        this.router.emitWindow('tg-emoji-docs-ready', { entries });
    }

    private emojiMapSummary(): Record<string, string> {
        const out: Record<string, string> = {};
        for (const [alt, doc] of Object.entries(this.emojiStickerDocs || {})) {
            if (doc?.id) out[alt] = String(doc.id);
        }
        return out;
    }

    private buildEmojiMapFromSet(full: any, map: Record<string, any>): number {
        const docs = Array.isArray(full?.documents) ? full.documents : [];
        const docsById = new Map<string, any>(docs.map((d: any) => [String(d.id), d]));
        let added = 0;
        if (this.debug && docs.length > 0) {
            const counts: Record<string, number> = {};
            for (const d of docs) {
                const m = (d?.mime_type || '?').toLowerCase();
                counts[m] = (counts[m] || 0) + 1;
            }
            log.info('[gram-media] set', (full?.short_name || '?').toString(), 'docs=' + docs.length, 'mimes=' + JSON.stringify(counts));
            if (docs.length <= 300) {
                const alts = docs.map((d: any) => {
                    const alt = stickerAltOf(d);
                    return String(d.id) + '#' + (alt ? JSON.stringify(alt) : '-');
                });
                log.info('[gram-media] set alts', alts.join(' '));
            }
        }
        if (Array.isArray(full?.packs) && full.packs.length > 0) {
            const catName = (full?.title || full?.short_name || 'Emoji').toString();
            let cat = this.emojiPickerCategories.find((c) => c.name === catName);
            if (!cat) {
                cat = { name: catName, emojis: [] };
                this.emojiPickerCategories.push(cat);
            }
            for (const pack of full.packs) {
                if (!pack?.emoticon) continue;
                const key = normalizeEmoji(pack.emoticon);
                if (key && !cat.emojis.includes(key)) cat.emojis.push(key);
            }
        }
        if (Array.isArray(full?.packs)) {
            for (const pack of full.packs) {
                if (!pack?.emoticon || !Array.isArray(pack.documents) || pack.documents.length === 0) continue;
                const key = normalizeEmoji(pack.emoticon);
                if (this.debug && Array.isArray(pack.documents)) {
                    const ids = pack.documents.map(String);
                    if (ids.length > 1 || /^[0-9#*]+$/.test(key.replace(/[^\d#*]/g, ''))) {
                        const alts = ids.map((id: string) => {
                            const alt = stickerAltOf(docsById.get(id));
                            return id + '#' + (alt ? JSON.stringify(alt) : '-');
                        });
                        log.info('[gram-media] pack', JSON.stringify(pack.emoticon), 'key=' + key, 'docs=' + alts.join(','));
                    }
                }
                if (!key) continue;
                const ids = pack.documents.map(String);
                const candidates = ids.map((id: string) => docsById.get(id)).filter((d: any) => !!d?.id);
                let doc: any;
                let confidence = 1;
                const exact = candidates.find((d: any) => {
                    const alt = stickerAltOf(d);
                    return alt != null && normalizeEmoji(alt) === key;
                });
                if (exact) {
                    doc = exact;
                    confidence = 3;
                } else {
                    doc = candidates[0];
                }
                if (setEmojiMapDoc(map, key, doc, confidence)) added++;
            }
        }
        for (const doc of docs) {
            if (!doc?.id) continue;
            this.router.registerStickerDoc(doc);
            const alt = stickerAltOf(doc);
            if (alt) {
                const key = normalizeEmoji(alt);
                if (setEmojiMapDoc(map, key, doc, 2)) added++;
                if (key === '1\u20E3' && !this.emojiKeycapDocs.some((k) => String(k.id) === String(doc.id))) {
                    this.emojiKeycapDocs.push(doc);
                }
            }
        }
        return added;
    }

    private async loadEmojiStickersFallback(map: Record<string, any>): Promise<void> {
        if (this.debug) log.info('[gram-media] fallback to getEmojiStickers');
        const sets = await this.router.fetchEmojiStickersList();
        const CONCURRENCY = 4;
        let i = 0;
        const workers = Array.from({ length: Math.min(CONCURRENCY, sets.length) }, async () => {
            while (i < sets.length) {
                const set = sets[i++];
                if (!set?.id) continue;
                try {
                    const fs = await this.router.fetchStickerSet('set-' + set.id, {
                        _: 'inputStickerSetID',
                        id: BigInt(set.id),
                        access_hash: BigInt(set.access_hash ?? 0),
                    });
                    if (fs) this.buildEmojiMapFromSet(fs, map);
                } catch (e: any) {
                    log.error('[gram-media] emoji sticker set fetch error:', e?.message, String(set.id));
                }
            }
        });
        await Promise.all(workers);
    }

    private diceEmoticonList(): Promise<string[]> {
        if (this.diceEmojisPromise) return this.diceEmojisPromise;
        this.diceEmojisPromise = (async (): Promise<string[]> => {
            const seen = new Set<string>();
            const out: string[] = [];
            const push = (e: any) => {
                if (typeof e !== 'string' || !e) return;
                const k = normalizeEmoji(e);
                if (!k || seen.has(k)) return;
                seen.add(k);
                out.push(e);
            };
            try {
                const cfg = await this.router.transport?.callRpc('help.getAppConfig', {});
                const raw = cfg?.config;
                const list = Array.isArray(raw?.emojies_send_dice)
                    ? raw.emojies_send_dice
                    : Array.isArray(raw?.value?.emojies_send_dice)
                        ? raw.value.emojies_send_dice
                        : undefined;
                if (Array.isArray(list) && list.length > 0) {
                    for (const e of list) push(e);
                    if (out.length > 0) {
                        this.diceEmojisCache = out;
                        return out;
                    }
                }
            } catch (e: any) {
                if (this.debug) log.info('[gram-media] dice appConfig error:', e?.message);
            }
            for (const e of DICE_SETS) push(e);
            this.diceEmojisCache = out;
            return out;
        })();
        return this.diceEmojisPromise;
    }

    private diceEmojiFor(nAlt: string): string | undefined {
        if (!this.diceEmojisCache) return undefined;
        return this.diceEmojisCache.find((e) => normalizeEmoji(e) === nAlt);
    }

    private diceKeyForDoc(docId: string): string | null {
        for (const [key, docs] of this.diceSetsByEmoji) {
            for (const d of docs) {
                if (d?.id != null && String(d.id) === docId) return key;
            }
        }
        return null;
    }

    private scheduleDiceSetRetry(emoji: string): void {
        const key = normalizeEmoji(emoji);
        if (this.diceSetRetryTimers.has(key)) return;
        const delay = SPECIAL_SET_RETRY_MIN_MS + Math.floor(Math.random() * (SPECIAL_SET_RETRY_MAX_MS - SPECIAL_SET_RETRY_MIN_MS + 1));
        if (this.debug) log.info('[gram-media] dice set retry in ' + delay + 'ms:', emoji);
        this.diceSetRetryTimers.set(key, setTimeout(() => {
            this.diceSetRetryTimers.delete(key);
            void this.loadDiceSet(emoji);
        }, delay));
    }

    private diceSetLoadSlots = 0;
    private diceSetLoadWaiters: Array<() => void> = [];

    private async withDiceSetLoadSlot<T>(fn: () => Promise<T>): Promise<T> {
        if (this.diceSetLoadSlots >= DICE_SET_MAX_CONCURRENT) {
            await new Promise<void>(r => this.diceSetLoadWaiters.push(r));
        }
        this.diceSetLoadSlots++;
        try {
            return await fn();
        } finally {
            this.diceSetLoadSlots--;
            const next = this.diceSetLoadWaiters.shift();
            if (next) next();
        }
    }

    private async loadDiceSet(emoji: string, force = false): Promise<void> {
        await this.withDiceSetLoadSlot(() => this.loadDiceSetInner(emoji, force));
    }

    private async loadDiceSetInner(emoji: string, force = false): Promise<void> {
        const key = normalizeEmoji(emoji);
        if (this.diceSetsLoading.has(key)) return;
        if (!force && this.diceSetsByEmoji.has(key)) return;
        this.diceSetsLoading.add(key);
        try {
            const fs = await this.router.fetchStickerSet('dice-' + key, { _: 'inputStickerSetDice', emoticon: emoji }, force);
            if (!fs) throw new Error('empty dice set response');
            const docs = Array.isArray(fs.documents) ? fs.documents : [];
            if (docs.length > 0) {
                this.diceSetsByEmoji.set(key, docs);
                this.diceEmojiByKey.set(key, emoji);
            }
            for (const d of docs) {
                if (d?.id == null) continue;
                if (isStubEmojiDoc(d)) {
                    this.markEmojiDocStub(String(d.id));
                    continue;
                }
                const id = String(d.id);
                this.emojiCustomDocsById.set(id, d);
                this.fetchedEmojiIds.add(id);
            }
            const map: Record<string, any> = {};
            this.buildEmojiMapFromSet(fs, map);
            if (!this.emojiStickerDocs) this.emojiStickerDocs = {};
            let diceDoc: any = null;
            if (docs.length > 0) {
                diceDoc = docs.find((d: any) => {
                    if (!d?.id) return false;
                    const alt = stickerAltOf(d);
                    return alt != null && normalizeEmoji(alt) === key;
                }) || null;
            }
            for (const [k, v] of Object.entries(map)) setEmojiMapDoc(this.emojiStickerDocs, k, v, 3);
            if (diceDoc?.id) setEmojiMapDoc(this.emojiStickerDocs, key, diceDoc, 4);
            this.indexEmojiDocs();
            if (this.debug) log.info('[gram-media] dice set', emoji, 'docs =', docs.length, 'map =', Object.keys(map).length);
            this.emitDiceSetsReady();
            this.router.emitWindow('tg-emoji-stickers-ready', { map: this.emojiMapSummary() });
        } catch (e: any) {
            if (this.debug) log.info('[gram-media] dice set error:', e?.message, emoji);
            this.scheduleDiceSetRetry(emoji);
        } finally {
            this.diceSetsLoading.delete(key);
        }
    }

    private maybeLoadDiceSetForAlt(alt: string): void {
        const nAlt = normalizeEmoji(alt);
        if (!nAlt || this.diceSetsByEmoji.has(nAlt)) return;
        const emoji = this.diceEmojiFor(nAlt);
        if (emoji == null) return;
        void this.loadDiceSet(emoji);
    }

    private onRequestDiceSet = async (e: Event) => {
        const { emoticon } = (e as CustomEvent).detail || {};
        if (typeof emoticon !== 'string' || !emoticon) return;
        const nAlt = normalizeEmoji(emoticon);
        if (!nAlt || this.diceSetsByEmoji.has(nAlt) || this.diceSetsLoading.has(nAlt)) return;
        const list = await this.diceEmoticonList();
        if (!list.some((x) => normalizeEmoji(x) === nAlt)) {
            if (this.debug) log.info('[gram-media] ignore tg-request-dice-set for non-dice emoji', emoticon);
            return;
        }
        const emoji = this.diceEmojiFor(nAlt) ?? emoticon;
        void this.loadDiceSet(emoji);
    };

    private emitDiceSetsReady(): void {
        if (this.diceSetsByEmoji.size === 0) return;
        const sets: Record<string, { p: string; d: string[] }> = {};
        for (const [key, docs] of this.diceSetsByEmoji) {
            const ids: string[] = [];
            for (const d of docs) {
                if (d?.id != null) ids.push(String(d.id));
            }
            if (ids.length === 0) continue;
            sets[key] = { p: ids[0], d: ids };
        }
        if (Object.keys(sets).length === 0) return;
        this.router.emitWindow('tg-dice-sets-ready', { sets });
    }

    private scheduleEmojiStickersRetry(): void {
        if (this.emojiStickersRetryTimer) return;
        this.emojiStickersRetryCount++;
        const delay = SPECIAL_SET_RETRY_MIN_MS + Math.floor(Math.random() * (SPECIAL_SET_RETRY_MAX_MS - SPECIAL_SET_RETRY_MIN_MS + 1));
        if (this.debug) log.info('[gram-media] emoji stickers retry in ' + delay + 'ms (attempt ' + this.emojiStickersRetryCount + ')');
        this.emojiStickersRetryTimer = setTimeout(() => {
            this.emojiStickersRetryTimer = null;
            void this.onFetchEmojiStickers();
        }, delay);
    }

    private onHydrateEmojiMap = (e: Event) => {
        const docs = (e as CustomEvent).detail?.docs;
        if (!docs || typeof docs !== 'object') return;
        if (this.emojiStickerDocs && Object.keys(this.emojiStickerDocs).length > 0) return;
        const map: Record<string, any> = {};
        for (const [k, d] of Object.entries(docs)) {
            if (typeof k !== 'string' || !(d as any)?.id) continue;
            map[k] = d;
            if (Object.keys(map).length >= EMOJI_PACK_SNAPSHOT_MAX_DOCS) break;
        }
        if (Object.keys(map).length === 0) return;
        for (const [k, d] of Object.entries(map)) setEmojiMapDoc(map, k, d, 1);
        this.emojiStickerDocs = map;
        this.emojiMapStale = true;
        this.indexEmojiDocs();
        for (const d of Object.values(map)) this.notifyCustomEmojiAlt(d);
        this.router.emitWindow('tg-emoji-stickers-ready', { map: this.emojiMapSummary() });
        this.flushPendingEmojiAlts();
        void this.loadPreferredEmojiPack();
        if (this.debug) log.info('[gram-media] emoji pack map hydrated docs=' + Object.keys(map).length);
    };

    private emitPackSnapshot(): void {
        try {
            const docs = this.emojiStickerDocs || {};
            const keys = Object.keys(docs);
            if (keys.length === 0) return;
            const out: Record<string, any> = {};
            for (const k of keys) {
                const d = docs[k];
                if (d?.id == null) continue;
                out[k] = d;
                if (Object.keys(out).length >= EMOJI_PACK_SNAPSHOT_MAX_DOCS) break;
            }
            if (Object.keys(out).length === 0) return;
            this.router.emitWindow('tg-emoji-map-snapshot', { docs: out });
        } catch (err: any) {
            if (this.debug) log.warn('[gram-media] pack snapshot skipped: ' + (err?.message || err));
        }
    };

    private onFetchEmojiStickers = async () => {
        if (this.emojiStickerDocs && Object.keys(this.emojiStickerDocs).length > 0 && !this.emojiMapStale) {
            this.router.emitWindow('tg-emoji-stickers-ready', { map: this.emojiMapSummary() });
            void this.emitPickerReady();
            return;
        }
        if (this.emojiStickersLoading) return;
        this.emojiStickersLoading = true;
        const map: Record<string, any> = {};
        try {
            const full = await this.router.fetchStickerSet('animated-emoji', { _: 'inputStickerSetAnimatedEmoji' });
            if (Array.isArray(full?.documents) && full.documents.length > 0) {
                this.buildEmojiMapFromSet(full, map);
                if (this.debug) log.info('[gram-media] animated emoji set docs =', full.documents.length, 'packs =', Array.isArray(full?.packs) ? full.packs.length : 0);
            } else {
                await this.loadEmojiStickersFallback(map);
            }
        } catch (err: any) {
            log.error('[gram-media] tg-fetch-emoji-stickers error:', err?.message || err);
            try {
                await this.loadEmojiStickersFallback(map);
            } catch (e: any) {
                log.error('[gram-media] emoji fallback error:', e?.message || e);
            }
        }
        if (Object.keys(map).length === 0) {
            this.emojiStickersLoading = false;
            this.scheduleEmojiStickersRetry();
            return;
        }
        this.emojiStickersRetryCount = 0;
        if (this.emojiStickerDocs) {
            const prev = this.emojiStickerDocs;
            for (const [k, d] of Object.entries(prev)) {
                if (d?.id != null && this.effectDocIds.has(String(d.id))) continue;
                if (!(k in map)) setEmojiMapDoc(map, k, d, Math.max(1, getEmojiMapConfidence(prev, k)));
            }
        }
        this.emojiStickerDocs = map;
        this.emojiMapStale = false;
        this.indexEmojiDocs();
        this.router.emitWindow('tg-emoji-stickers-ready', { map: this.emojiMapSummary() });
        this.emitPackSnapshot();
        void this.emitPickerReady();
        this.flushPendingEmojiAlts();
        this.emojiStickersLoading = false;
        void this.expandEmojiMap();
        void this.loadExtraEmojiSets(map);
        void this.loadPreferredEmojiPack();
    };

    private async loadPreferredEmojiPack(): Promise<void> {
        if (this.preferredEmojiPackLoaded) return;
        this.preferredEmojiPackLoaded = true;
        try {
            const res = await this.router.transport?.callRpc('messages.searchEmojiStickerSets', {
                q: PREFERRED_EMOJI_PACK_NAMES[0],
                hash: 0,
            });
            const covered: any[] = Array.isArray(res?.sets)
                ? res.sets
                : (Array.isArray(res?.stickersets) ? res.stickersets : (Array.isArray(res) ? res : []));
            const wanted = PREFERRED_EMOJI_PACK_NAMES.map((name) => name.toLowerCase());
            const found = covered
                .map((item: any) => item?.set || item)
                .find((set: any) => {
                    const title = String(set?.title || '').toLowerCase();
                    const shortName = String(set?.short_name || '').toLowerCase();
                    return wanted.includes(title) || wanted.includes(shortName);
                });
            if (!found?.id) return;
            const id = BigInt(String(found.id));
            const accessHash = BigInt(String(found.access_hash ?? 0));
            const full = await this.router.fetchStickerSet('preferred-emoji-pack-' + found.id, {
                _: 'inputStickerSetID',
                id,
                access_hash: accessHash,
            });
            if (!Array.isArray(full?.documents) || full.documents.length === 0) return;
            const preferred: EmojiDocMap = {};
            this.buildEmojiMapFromSet(full, preferred);
            const alts = Object.keys(preferred);
            if (alts.length > 0) this.router.emitWindow('tg-preferred-emoji-alts', { alts });
            const docs = this.emojiStickerDocs || {};
            let changed = 0;
            for (const [alt, doc] of Object.entries(preferred)) {
                if (!setEmojiMapDoc(docs, alt, doc, PREFERRED_EMOJI_PACK_CONFIDENCE)) continue;
                this.notifyCustomEmojiAlt(doc);
                changed++;
            }
            if (changed === 0) return;
            this.emojiStickerDocs = docs;
            this.indexEmojiDocs();
            this.router.emitWindow('tg-emoji-stickers-ready', { map: this.emojiMapSummary() });
            this.emitPackSnapshot();
            if (this.debug) log.info('[gram-media] preferred emoji pack applied: ' + String(found.title || found.short_name) + ' alts=' + changed);
        } catch (err: any) {
            this.preferredEmojiPackLoaded = false;
            log.warn('[gram-media] preferred emoji pack load failed:', err?.message || err);
        }
    }

    private registerEffectSetDocs = (full: any): number => {
        const docs = Array.isArray(full?.documents) ? full.documents : [];
        for (const doc of docs) {
            if (!doc?.id) continue;
            const id = String(doc.id);
            this.effectDocIds.add(id);
            this.router.registerStickerDoc(doc);
            if (!this.emojiCustomDocsById.has(id)) this.emojiCustomDocsById.set(id, doc);
        }
        this.indexEmojiDocs();
        return docs.length;
    };

    private purgeEffectDocsFromMap(): void {
        const map = this.emojiStickerDocs;
        if (!map || this.effectDocIds.size === 0) return;
        let changed = false;
        for (const [alt, doc] of Object.entries(map)) {
            if (doc?.id != null && this.effectDocIds.has(String(doc.id))) {
                delete map[alt];
                changed = true;
            }
        }
        if (!changed) return;
        this.indexEmojiDocs();
        this.router.emitWindow('tg-emoji-stickers-ready', { map: this.emojiMapSummary() });
        this.emitPackSnapshot();
    }

    private loadExtraEmojiSets = async (map: Record<string, any>): Promise<void> => {
        try {
            await Promise.all(['inputStickerSetEmojiGenericAnimations', 'inputStickerSetAnimatedEmojiAnimations'].map(async (inp) => {
                try {
                    const extra = await this.router.fetchStickerSet(inp, { _: inp });
                    const count = this.registerEffectSetDocs(extra);
                    if (this.debug) log.info('[gram-media] effect emoji set registered by id', inp, 'docs =', count);
                } catch (e: any) {
                    log.error('[gram-media] extra emoji set error:', e?.message, inp);
                }
            }));
        } catch (e: any) {
            log.error('[gram-media] extra emoji sets error:', e?.message || e);
        }
        const target = this.emojiStickerDocs || map;
        if (this.emojiKeycapDocs.length > 0) {
            const kcKeys = ['1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣', '6️⃣', '7️⃣', '8️⃣', '9️⃣'];
            kcKeys.forEach((e, i) => {
                const k = normalizeEmoji(e);
                if (target[k]) return;
                const doc = this.emojiKeycapDocs[i];
                if (doc?.id != null && this.effectDocIds.has(String(doc.id))) return;
                setEmojiMapDoc(target, k, doc, 2);
            });
            if (this.debug) {
                log.info('[gram-media] keycap probe docs =', this.emojiKeycapDocs.map((d) => String(d.id)).join(','));
                log.info('[gram-media] keycap probe alts =', this.emojiKeycapDocs.map((d) => {
                    return JSON.stringify(stickerAltOf(d));
                }).join(','));
            }
        }
        this.purgeEffectDocsFromMap();
        this.router.emitWindow('tg-effect-doc-ids', { ids: Array.from(this.effectDocIds) });
        this.emojiStickersLoading = false;
        this.indexEmojiDocs();
        this.flushPendingEmojiAlts();
        if (this.debug) {
            log.info('[gram-media] emoji stickers loaded, map size =', Object.keys(target).length, 'sample =', Object.keys(target).slice(0, 5).join(' '));
            const probe = ['⚽', '🏀', '🎾', '🏈', '⚾', '🎱', '🎯', '🎰', '🎲', '🎳'];
            log.info('[gram-media] emoji probe', probe.map((e) => {
                const d = target[normalizeEmoji(e)];
                return e + '->' + (d?.id ? String(d.id) + ':' + (d?.mime_type || '?') : '-');
            }).join(' '));
            const kc = ['0️⃣', '1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣', '6️⃣', '7️⃣', '8️⃣', '9️⃣', '#️⃣', '*️⃣'];
            const rows = kc.map((e) => {
                const d = target[normalizeEmoji(e)];
                return e + '->' + (d?.id ? String(d.id) : '-') + (d?.mime_type ? ':' + d.mime_type : '');
            });
            log.info('[gram-media] keycap map', rows.join(' '));
        }
        this.router.emitWindow('tg-emoji-stickers-ready', { map: this.emojiMapSummary() });
        this.emitPackSnapshot();
    };

    private emitPickerReady = async (): Promise<void> => {
        if (!this.emojiPickerKeywordsLoaded) {
            this.emojiPickerKeywordsLoaded = true;
            try {
                const lang = (navigator.language || 'en').split('-')[0] || 'en';
                const res = await this.router.transport?.callRpc('messages.getEmojiKeywords', { lang_code: lang });
                const keywords = Array.isArray(res?.keywords) ? res.keywords : [];
                this.emojiPickerKeywords = keywords
                    .filter((x: any) => x?.keyword && Array.isArray(x.emoticons))
                    .map((x: any) => ({ keyword: x.keyword.toLowerCase(), emoticons: x.emoticons }));
            } catch (err: any) {
                log.error('[gram-media] emoji keywords error:', err?.message || err);
            }
        }
        this.router.emitWindow('tg-emoji-picker-ready', {
            categories: this.emojiPickerCategories.filter((c) => c.emojis.length > 0),
            keywords: this.emojiPickerKeywords,
        });
    };

    private onFetchEmojiPicker = async () => {
        if (!this.emojiStickerDocs || Object.keys(this.emojiStickerDocs).length === 0) {
            if (!this.emojiStickersLoading) void this.onFetchEmojiStickers();
            return;
        }
        void this.emitPickerReady();
    };

    private onDownloadEmoji = async (e: Event) => {
        const { docId, alt, priority = 0, ctx } = (e as CustomEvent).detail || {};
        if (docId == null && alt == null) return;
        const key = docId != null ? String(docId) : null;
        if (key && !this.canRequestEmojiDoc(key)) return;
        let doc = key ? this.findEmojiDoc(key) : undefined;
        if (doc && key && !this.emojiStaleDocs.has(key)) {
            this.markEmojiDocInFlight(key);
            this.downloadEmojiDoc(doc, key, priority, ctx);
            return;
        }
        if (key && this.emojiStaleDocs.has(key)) {
            const fresh = await this.fetchFreshEmojiDoc(key);
            if (fresh?.id && this.canRequestEmojiDoc(key)) {
                this.markEmojiDocInFlight(key);
                this.downloadEmojiDoc(fresh, key, priority, ctx);
            } else if (this.canRequestEmojiDoc(key)) {
                this.scheduleEmojiRetry(key);
            }
            return;
        }
        if (alt == null) return;
        const nAlt = normalizeEmoji(alt);
        if (!nAlt) return;
        doc = this.emojiStickerDocs ? this.emojiStickerDocs[nAlt] : undefined;
        if (doc?.id) {
            const id = String(doc.id);
            if (this.canRequestEmojiDoc(id)) {
                this.markEmojiDocInFlight(id);
                this.downloadEmojiDoc(doc, id, priority, ctx);
            }
            return;
        }
        if (this.hasNoStickerAlt(nAlt)) return;
        this.maybeLoadDiceSetForAlt(alt);
        if (this.requestedEmojiAlts.has(nAlt)) return;
        if (!this.emojiStickerDocs || Object.keys(this.emojiStickerDocs).length === 0) {
            this.pendingEmojiAlts.set(nAlt, { alt, priority, ctx });
            return;
        }
        this.requestedEmojiAlts.add(nAlt);
        const readyEntries: Array<{ alt: string; docId: string; mime?: string }> = [];
        try {
            const res = await this.router.transport?.callRpc('messages.getStickers', { emoticon: alt, hash: 0 });
            const stickers = Array.isArray(res?.stickers) ? res.stickers : [];
            const resolved = stickers.find((d: any) => (d?.mime_type || '').toLowerCase() === 'application/x-tgsticker') || stickers[0];
            if (!resolved?.id) {
                this.requestedEmojiAlts.delete(nAlt);
                this.markEmojiNoSticker(nAlt);
                void this.resolveAltAfterMapExpand(alt, nAlt, priority, ctx);
                return;
            }
            if (!this.emojiStickerDocs) this.emojiStickerDocs = {};
            this.emojiNoStickerAlts.delete(nAlt);
            setEmojiMapDoc(this.emojiStickerDocs, nAlt, resolved, 4);
            this.indexEmojiDocs();
            const id = String(resolved.id);
            readyEntries.push({ alt: nAlt, docId: id, mime: String(resolved.mime_type || '') });
            if (this.canRequestEmojiDoc(id)) {
                this.markEmojiDocInFlight(id);
                this.downloadEmojiDoc(resolved, id, priority, ctx);
            }
        } catch (err: any) {
            log.error('[gram-media] tg-download-emoji resolve error:', err?.message || err);
            this.requestedEmojiAlts.delete(nAlt);
        }
        this.notifyEmojiDocsReady(readyEntries);
    };

    private async resolveEmojiBatchDocs(items: Array<{ docId?: string; alt?: string; priority?: number; ctx?: string; custom?: boolean }>): Promise<{
        resolved: Array<{ id: string; doc: any; priority: number; ctx?: string }>;
        unknownIds: string[];
        unknownAlts: Array<{ alt: string; nAlt: string; priority: number; ctx?: string }>;
    }> {
        const resolved: Array<{ id: string; doc: any; priority: number; ctx?: string }> = [];
        const unknownIds: string[] = [];
        const unknownAlts: Array<{ alt: string; nAlt: string; priority: number; ctx?: string }> = [];
        const staleDocIds: string[] = [];
        for (const it of items) {
            const docId = it.docId != null ? String(it.docId) : null;
            const doc = docId ? this.findEmojiDoc(docId) : undefined;
            if (doc && docId && this.emojiStaleDocs.has(docId)) {
                staleDocIds.push(docId);
            }
        }
        if (staleDocIds.length > 0) {
            try {
                const { docs } = await this.fetchCustomEmojiDocsChunked(staleDocIds);
                let indexDirty = false;
                for (const d of docs) {
                    if (!d?.id) continue;
                    const id = String(d.id);
                    if (this.emojiCustomDocsById.get(id) !== d) {
                        this.emojiCustomDocsById.set(id, d);
                        indexDirty = true;
                    }
                }
                if (indexDirty) this.indexEmojiDocs();
            } catch (e) {
                log.error('[gram-media] batch stale emoji refresh error:', (e as Error)?.message || e);
            }
        }
        for (const it of items) {
            const docId = it.docId != null ? String(it.docId) : null;
            const isCustom = !!(it as any).custom;
            let doc = docId ? this.findEmojiDoc(docId) : undefined;
            if (!doc && it.alt != null && !isCustom) {
                const nAlt = normalizeEmoji(it.alt);
                doc = nAlt && this.emojiStickerDocs ? this.emojiStickerDocs[nAlt] : undefined;
            }
            const priority = it.priority || 0;
            if (doc?.id) {
                const id = String(doc.id);
                this.notifyEmojiDocKind(id, doc?.mime_type || '');
                if (this.canRequestEmojiDoc(id)) {
                    this.notifyCustomEmojiAlt(doc);
                    resolved.push({ id, doc, priority, ctx: it.ctx });
                }
            } else if (docId) {
                if (!isCustom && it.alt != null) {
                    const nAlt = normalizeEmoji(it.alt);
                    if (nAlt && !this.hasNoStickerAlt(nAlt) && !this.requestedEmojiAlts.has(nAlt)) {
                        this.maybeLoadDiceSetForAlt(it.alt);
                        unknownAlts.push({ alt: it.alt, nAlt, priority, ctx: it.ctx });
                        continue;
                    }
                }
                unknownIds.push(docId);
            } else if (it.alt != null) {
                const nAlt = normalizeEmoji(it.alt);
                if (nAlt && !this.hasNoStickerAlt(nAlt) && !this.requestedEmojiAlts.has(nAlt)) {
                    this.maybeLoadDiceSetForAlt(it.alt);
                    unknownAlts.push({ alt: it.alt, nAlt, priority, ctx: it.ctx });
                }
            }
        }
        return { resolved, unknownIds, unknownAlts };
    }

    private armUnknownResolveRetry(ids: string[]): void {
        if (ids.length === 0) return;
        for (const id of ids) this.unknownRetryIds.add(id);
        if (this.unknownRetryTimer) return;
        this.unknownRetryTimer = setTimeout(() => void this.runUnknownResolveRetry(), 5000);
    }

    private async resolveUnknownCustomIds(ids: string[], onResolved: (list: Array<{ id: string; doc: any; priority: number; ctx?: string }>) => void): Promise<void> {
        if (ids.length === 0) return;
        const fresh = ids.filter((id: any) => this.canResolveEmojiId(String(id)));
        if (fresh.length === 0) {
            if (ids.some((id: any) => this.unresolvedEmojiIds.has(String(id)) || !this.fetchedEmojiIds.has(String(id))) && !this.unknownRetryTimer) {
                this.armUnknownResolveRetry(ids);
            }
            return;
        }
        try {
            const { docs, unresolved } = await this.fetchCustomEmojiDocsChunked(fresh);
            const list: Array<{ id: string; doc: any; priority: number; ctx?: string }> = [];
            let changed = false;
            for (const doc of docs) {
                if (!doc?.id) continue;
                const id = String(doc.id);
                this.fetchedEmojiIds.add(id);
                this.unresolvedEmojiIds.delete(id);
                this.notifyCustomEmojiAlt(doc);
                if (!this.emojiCustomDocsById.has(id)) {
                    this.emojiCustomDocsById.set(id, doc);
                    changed = true;
                }
                if (this.canRequestEmojiDoc(id)) {
                    list.push({ id, doc, priority: 0 });
                }
            }
            if (changed) this.indexEmojiDocs();
            if (list.length > 0) onResolved(list);
            for (const id of unresolved) this.markEmojiUnresolved(id);
            this.armUnknownResolveRetry(unresolved);
        } catch (err: any) {
            log.error('[gram-media] batch custom emoji resolve error:', err?.message || err);
            for (const id of fresh) this.markEmojiUnresolved(id);
            this.armUnknownResolveRetry(fresh);
        }
    }

    private runUnknownResolveRetry(): void {
        this.unknownRetryTimer = null;
        if (this.unknownRetryIds.size === 0) return;
        const ids = [...this.unknownRetryIds];
        this.unknownRetryIds.clear();
        void this.resolveUnknownCustomIds(ids, (list) => void this.downloadEmojiList(list));
    }

    private expandEmojiMap(): Promise<void> {
        if (this.emojiMapExpandDone) return Promise.resolve();
        if (this.emojiMapExpandPromise) return this.emojiMapExpandPromise;
        this.emojiMapExpandPromise = this.runEmojiMapExpand().finally(() => {
            this.emojiMapExpandPromise = null;
        });
        return this.emojiMapExpandPromise;
    }

    private async runEmojiMapExpand(): Promise<void> {
        this.emojiMapExpandPending = true;
        let ok = false;
        try {
            const sets = await this.router.fetchEmojiStickersList();
            const freshSets = sets.filter((set: any) => set?.id && !this.emojiStickerSetIds.has(String(set.id)));
            for (const set of sets) if (set?.id) this.emojiStickerSetIds.add(String(set.id));
            const map: Record<string, any> = {};
            const CONC = 3;
            let i = 0;
            const workers = Array.from({ length: Math.min(CONC, freshSets.length) }, async () => {
                while (i < freshSets.length) {
                    const set = freshSets[i++];
                    if (!set?.id) continue;
                    try {
                        const fs = await this.router.fetchStickerSet('set-' + set.id, {
                            _: 'inputStickerSetID',
                            id: BigInt(set.id),
                            access_hash: BigInt(set.access_hash ?? 0),
                        });
                        if (fs) this.buildEmojiMapFromSet(fs, map);
                    } catch (e: any) {
                        log.error('[gram-media] emoji map expand set error:', e?.message, String(set.id));
                    }
                }
            });
            await Promise.all(workers);
            if (Object.keys(map).length > 0) {
                if (!this.emojiStickerDocs) this.emojiStickerDocs = {};
                let added = 0;
                for (const [k, v] of Object.entries(map)) {
                    if (setEmojiMapDoc(this.emojiStickerDocs, k, v, getEmojiMapConfidence(map, k))) added++;
                }
                if (added > 0) this.indexEmojiDocs();
                if (this.debug) log.info('[gram-media] emoji map expanded +' + added + ' (total ' + Object.keys(this.emojiStickerDocs).length + ')');
            }
            ok = true;
        } catch (err: any) {
            log.error('[gram-media] emoji map expand error:', err?.message || err);
        } finally {
            this.emojiMapExpandPending = false;

            if (ok) this.emojiMapExpandDone = true;
        }
    }

    private async resolveAltAfterMapExpand(alt: string, nAlt: string, priority: number, ctx?: string): Promise<void> {
        try {
            await this.expandEmojiMap();
        } catch {
            return;
        }
        const doc = this.emojiStickerDocs ? this.emojiStickerDocs[nAlt] : undefined;
        if (!doc?.id) return;
        const id = String(doc.id);
        this.emojiNoStickerAlts.delete(nAlt);
        this.requestedEmojiAlts.delete(nAlt);
        if (!this.canRequestEmojiDoc(id)) return;
        this.markEmojiDocInFlight(id);
        this.indexEmojiDocs();
        this.notifyEmojiDocsReady([{ alt: nAlt, docId: id, mime: String(doc.mime_type || '') }]);
        this.downloadEmojiDoc(doc, id, priority, ctx);
        if (this.debug) log.info('[gram-media] emoji alt resolved from full set index: ' + alt + ' -> ' + id);
    }

    private async requestEmojiAlt(alt: string, priority: number, ctx?: string): Promise<{ id: string; doc: any; priority: number; ctx?: string } | null> {
        const nAlt = normalizeEmoji(alt);
        if (!nAlt) return null;
        if (this.emojiStickerDocs && this.emojiStickerDocs[nAlt]) {
            const doc = this.emojiStickerDocs[nAlt];
            const id = String(doc.id);
            this.requestedEmojiAlts.delete(nAlt);
            this.emojiNoStickerAlts.delete(nAlt);
            if (this.canRequestEmojiDoc(id)) {
                this.markEmojiDocInFlight(id);
                return { id, doc, priority, ctx };
            }
            return null;
        }
        if (this.hasNoStickerAlt(nAlt)) return null;
        if (this.requestedEmojiAlts.has(nAlt)) return null;
        if (!this.emojiStickerDocs || Object.keys(this.emojiStickerDocs).length === 0) {
            this.pendingEmojiAlts.set(nAlt, { alt, priority, ctx });
            return null;
        }

        if (!this.emojiStickerDocs) this.router.emitWindow('tg-fetch-emoji-stickers');
        this.maybeLoadDiceSetForAlt(alt);
        this.requestedEmojiAlts.add(nAlt);
        try {
            const res = await this.router.transport?.callRpc('messages.getStickers', { emoticon: alt, hash: 0 });
            const stickers = Array.isArray(res?.stickers) ? res.stickers : [];
            const doc = stickers.find((d: any) => (d?.mime_type || '').toLowerCase() === 'application/x-tgsticker') || stickers[0];
            if (!doc?.id) {
                this.requestedEmojiAlts.delete(nAlt);
                this.markEmojiNoSticker(nAlt);
                void this.resolveAltAfterMapExpand(alt, nAlt, priority, ctx);
                return null;
            }
            if (!this.emojiStickerDocs) this.emojiStickerDocs = {};
            this.emojiNoStickerAlts.delete(nAlt);
            setEmojiMapDoc(this.emojiStickerDocs, nAlt, doc, 4);
            this.indexEmojiDocs();
            this.notifyEmojiDocsReady([{ alt: nAlt, docId: String(doc.id), mime: String(doc.mime_type || '') }]);
            this.requestedEmojiAlts.delete(nAlt);
            const id = String(doc.id);
            if (this.canRequestEmojiDoc(id)) {
                this.markEmojiDocInFlight(id);
                return { id, doc, priority, ctx };
            }
            return null;
        } catch (err: any) {
            const msg = (err as Error)?.message || String(err);
            const m = msg.match(/FLOOD_WAIT_(\d+)/);
            if (m) {
                this.requestedEmojiAlts.add(nAlt);
                const secs = Number(m[1]);
                const delay = Math.min(30000, (secs + 1) * 1000);
                if (!this.emojiAltRetryTimers.has(nAlt)) {
                    this.emojiAltRetryTimers.set(nAlt, setTimeout(() => {
                        this.emojiAltRetryTimers.delete(nAlt);
                        void this.requestEmojiAlt(alt, priority, ctx);
                    }, delay));
                }
                log.warn('[gram-media] emoji alt flood wait ' + secs + 's, retry later:', alt);
                return null;
            }
            if (/EMOTICON_EMPTY|EMOTICON_INVALID/.test(msg)) {
                this.requestedEmojiAlts.delete(nAlt);
                this.markEmojiNoSticker(nAlt);

                void this.resolveAltAfterMapExpand(alt, nAlt, priority, ctx);
                if (this.debug) log.info('[gram-media] emoji alt no-sticker:', alt);
                return null;
            }
            log.error('[gram-media] emoji alt resolve error:', err?.message || err, alt);
            this.requestedEmojiAlts.delete(nAlt);
            return null;
        }
    }

    private flushPendingEmojiAlts = (): void => {
        if (this.pendingEmojiAlts.size === 0) return;
        const pending = [...this.pendingEmojiAlts.entries()];
        this.pendingEmojiAlts.clear();
        for (const [nAlt, p] of pending) {
            const doc = this.emojiStickerDocs ? this.emojiStickerDocs[nAlt] : undefined;
            if (doc?.id) {
                this.requestedEmojiAlts.delete(nAlt);
                continue;
            }
            void this.requestEmojiAlt(p.alt, p.priority, p.ctx);
        }
    };

    private runAltResolve(alt: string, priority: number, ctx?: string): Promise<{ id: string; doc: any; priority: number; ctx?: string } | null> {
        if (this.altSemaActive < ALT_RESOLVE_CONCURRENCY) {
            this.altSemaActive++;
            return this.requestEmojiAlt(alt, priority, ctx).finally(() => {
                this.altSemaActive--;
                const next = this.altSemaQueue.shift();
                if (next) next();
            });
        }
        return new Promise((resolve) => {
            this.altSemaQueue.push(() => {
                resolve(this.runAltResolve(alt, priority, ctx));
            });
        });
    }

    private async resolveUnknownAlts(list: Array<{ alt: string; nAlt: string; priority: number; ctx?: string }>): Promise<Array<{ id: string; doc: any; priority: number; ctx?: string }>> {
        if (list.length === 0) return [];
        void this.expandEmojiMap();
        const results = await Promise.all(list.map((a) => this.runAltResolve(a.alt, a.priority, a.ctx)));
        return results.filter((r): r is { id: string; doc: any; priority: number; ctx?: string } => !!r);
    }

    private async downloadEmojiList(resolved: Array<{ id: string; doc: any; priority: number; ctx?: string }>): Promise<void> {
        void this.router.probeEmojiSources(resolved.map((r) => r.id));
        const stillNeeded: Array<{ id: string; doc: any; priority: number; ctx?: string }> = [];
        for (const r of resolved) {
            if (isStubEmojiDoc(r.doc)) {
                this.markEmojiDocStub(r.id);
                this.clearEmojiInFlight(r.id);
                if (this.debug) log.info('[gram-media] emoji batch SKIP stub', r.id);
                continue;
            }
            const cachedUrl = this.router.getCachedEmojiUrl('emojipack-' + r.id);
            if (cachedUrl) {
                this.clearEmojiInFlight(r.id);
                const kind = this.emojiDocKindsById.get(r.id) ?? this.router.emojiKindFor((r.doc.mime_type || '').toLowerCase());
                if (kind) this.announceEmojiDocKind(r.id, kind);
                this.router.notifyEmojiUrlKind(cachedUrl, kind);
                this.router.notifyEmojiUrl(r.id, cachedUrl, r.doc.mime_type || '', kind);
                this.router.dispatchDocumentUrl('emojipack-' + r.id, cachedUrl);
            } else {
                stillNeeded.push(r);
            }
        }
        if (stillNeeded.length === 0) return;
        if (this.debug) log.info('[gram-media] emoji batch download start items=' + stillNeeded.length);

        const chunk = 12;
        for (let i = 0; i < stillNeeded.length; i += chunk) {
            for (const r of stillNeeded.slice(i, i + chunk)) {
                if (!this.canRequestEmojiDoc(r.id)) continue;
                this.markEmojiDocInFlight(r.id);
                this.router.emitWindow('tg-download-document', {
                    document: r.doc, messageId: 'emojipack-' + r.id, priority: r.priority, ctx: r.ctx,
                });
            }
            if (i + chunk < stillNeeded.length) {
                await new Promise(res => setTimeout(res, 150));
            }
        }
    }

    private onDownloadEmojiBatch = async (e: Event) => {
        const { items } = (e as CustomEvent).detail || {};
        if (!Array.isArray(items) || items.length === 0) return;
        if (this.debug) log.info('[gram-media] tg-download-emoji-batch items=' + items.length);
        const { resolved, unknownIds, unknownAlts } = await this.resolveEmojiBatchDocs(items);
        if (resolved.length === 0 && unknownIds.length === 0 && unknownAlts.length === 0) {
            if (this.debug) {
                const detail = items.map((it) => {
                    const id = it.docId != null ? String(it.docId) : null;
                    let why = 'no-doc';
                    if (id) {
                        if (this.requestedEmojiDocIds.has(id)) why = 'in-flight';
                        else if ((this.emojiDocAttempts.get(id) || 0) >= EMOJI_MAX_ATTEMPTS) why = 'attempts=' + this.emojiDocAttempts.get(id);
                        else {
                            const bannedAt = this.emojiStubDocIds.get(id);
                            why = bannedAt != null ? 'stub-ban-' + Math.round((Date.now() - bannedAt) / 1000) + 's' : 'unknown';
                        }
                    }
                    return (it.alt != null ? 'alt=' + it.alt : '') + (id ? ' doc=' + id : '') + ' [' + why + ']';
                });
                log.info('[gram-media] emoji batch resolved=0 of', items.length, '->', detail.join(' | '));
            }

            for (const it of items) {
                const docId = it.docId != null ? String(it.docId) : null;
                if (!docId) continue;
                const cachedUrl = this.router.getCachedEmojiUrl('emojipack-' + docId);
                if (!cachedUrl) continue;
                const doc = this.findEmojiDoc(docId);
                const kind = this.emojiDocKindsById.get(docId) ?? this.router.emojiKindFor((doc?.mime_type || '').toLowerCase());
                if (kind) this.announceEmojiDocKind(docId, kind);
                this.router.notifyEmojiUrlKind(cachedUrl, kind);
                this.router.notifyEmojiUrl(docId, cachedUrl, doc?.mime_type || '', kind);
                this.router.dispatchDocumentUrl('emojipack-' + docId, cachedUrl);
            }
            return;
        }
        if (this.debug) log.info('[gram-media] emoji batch resolved=' + resolved.length + ' of ' + items.length);

        void this.downloadEmojiList(resolved);

        void Promise.all([
            this.resolveUnknownCustomIds(unknownIds, (list) => void this.downloadEmojiList(list)),
            this.resolveUnknownAlts(unknownAlts).then((list) => void this.downloadEmojiList(list)),
        ]);

        const resolvedSet = new Set(resolved.map((r) => r.id));
        for (const it of items) {
            const docId = it.docId != null ? String(it.docId) : null;
            if (!docId || resolvedSet.has(docId)) continue;
            const cachedUrl = this.router.getCachedEmojiUrl('emojipack-' + docId);
            if (!cachedUrl) continue;
            const doc = this.findEmojiDoc(docId);
            const kind = this.emojiDocKindsById.get(docId) ?? this.router.emojiKindFor((doc?.mime_type || '').toLowerCase());
            if (kind) this.announceEmojiDocKind(docId, kind);
            this.router.notifyEmojiUrlKind(cachedUrl, kind);
            this.router.notifyEmojiUrl(docId, cachedUrl, doc?.mime_type || '', kind);
            this.router.dispatchDocumentUrl('emojipack-' + docId, cachedUrl);
        }
    };

    private onEmojiBad = (e: Event) => {
        const { docId, url } = (e as CustomEvent).detail || {};
        if (!docId) return;
        const id = String(docId);
        const now = Date.now();
        const last = this.emojiBadDocIds.get(id);
        if (last && now - last < EMOJI_BAD_REDOWNLOAD_MS) return;
        this.emojiBadDocIds.set(id, now);
        if (this.debug) log.warn('[gram-media] emoji bad url, re-downloading fresh', id, url ? url.slice(0, 48) : '');
        this.router.notifyEmojiUrlRevoked(url);
        this.clearEmojiInFlight(id);
        this.emojiStaleDocs.add(id);
        this.router.deleteCachedEmojiUrl('emojipack-' + id);
        this.router.deleteCachedEmojiUrl('emoji-' + id);
        const doc = this.findEmojiDoc(id);
        if (!doc || !this.canRequestEmojiDoc(id)) return;
        this.markEmojiDocInFlight(id);
        this.router.emitWindow('tg-download-emoji', { docId: id, priority: 3 });
    };

    private dropEmojiUrlsGracefully(): void {
        if (this.emojiReleaseGraceTimer != null) {
            clearTimeout(this.emojiReleaseGraceTimer);
            this.emojiReleaseGraceTimer = null;
        }
        this.emojiReleaseGraceTimer = setTimeout(() => {
            this.emojiReleaseGraceTimer = null;
            for (const k of this.router.emojiUrlCacheKeys()) {
                this.router.revokeBlobUrl(this.router.getCachedEmojiUrl(k));
                if (isEmojiKey(k)) this.router.deleteCachedEmojiUrl(k);
            }
        }, EMOJI_RELEASE_GRACE_MS);
    }

    private onReleaseEmojiUrls = (e: Event) => {
        const { docIds, all } = (e as CustomEvent).detail || {};
        if (all) {
            this.requestedEmojiDocIds.clear();
            this.emojiInFlightSince.clear();
            this.requestedEmojiAlts.clear();
            this.pendingEmojiAlts.clear();
            this.emojiDocAttempts.clear();
            this.emojiStaleDocs.clear();
            this.cancelEmojiRetries();
            for (const t of this.emojiAltRetryTimers.values()) clearTimeout(t);
            this.emojiAltRetryTimers.clear();
            for (const t of this.diceSetRetryTimers.values()) clearTimeout(t);
            this.diceSetRetryTimers.clear();
            this.diceSetsLoading.clear();
            this.dropEmojiUrlsGracefully();
            return;
        }
        if (Array.isArray(docIds)) {
            for (const d of docIds) {
                const id = String(d);
                this.clearEmojiInFlight(id);
                this.emojiDocAttempts.delete(id);
                this.router.revokeBlobUrl(this.router.getCachedEmojiUrl('emojipack-' + id));
                this.router.revokeBlobUrl(this.router.getCachedEmojiUrl('emoji-' + id));
                this.router.deleteCachedEmojiUrl('emojipack-' + id);
                this.router.deleteCachedEmojiUrl('emoji-' + id);
            }
        }
    };

    private onEmojiUrlRevoked = (e: Event) => {
        const { url } = (e as CustomEvent).detail || {};
        if (!url || !url.startsWith('blob:')) return;
        for (const k of this.router.emojiKeysForUrl(url)) this.router.deleteCachedEmojiUrl(k);
    };

    attach(w: Window): void {
        const events: Array<[string, (e: Event) => void]> = [
            ['tg-fetch-custom-emoji', this.onFetchCustomEmoji],
            ['tg-fetch-emoji-stickers', this.onFetchEmojiStickers],
            ['tg-emoji-map-hydrate', this.onHydrateEmojiMap],
            ['tg-fetch-emoji-picker', this.onFetchEmojiPicker],
            ['tg-request-dice-set', this.onRequestDiceSet],
            ['tg-download-emoji', this.onDownloadEmoji],
            ['tg-download-emoji-batch', this.onDownloadEmojiBatch],
            ['tg-emoji-bad', this.onEmojiBad],
            ['tg-release-emoji-urls', this.onReleaseEmojiUrls],
            ['tg-emoji-url-revoked', this.onEmojiUrlRevoked],
        ];
        for (const [event, fn] of events) {
            w.addEventListener(event, fn);
            this.handlers.push({ event, fn });
        }
    }

    detach(w: Window): void {
        for (const h of this.handlers) {
            w.removeEventListener(h.event, h.fn);
        }
        this.handlers = [];
        this.cancelEmojiRetries();
        for (const t of this.diceSetRetryTimers.values()) clearTimeout(t);
        this.diceSetRetryTimers.clear();
        this.diceSetsLoading.clear();
        this.unknownRetryIds.clear();
        if (this.emojiReleaseGraceTimer != null) {
            clearTimeout(this.emojiReleaseGraceTimer);
            this.emojiReleaseGraceTimer = null;
        }
    }
}
