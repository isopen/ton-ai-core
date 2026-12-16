import { Buffer } from 'buffer';
import { TelegramWorkerClient } from '@/worker/worker-adapter';
import { getApiCredentials } from './api-creds';
import { TelegramService } from '@ton-ai/telegram/dist/telegram-service';
import type { PeerInfo } from '@ton-ai/telegram/dist/types';
import { serializePeer, TELEGRAM_WS_DC_OPTIONS } from '@ton-ai/telegram/dist/types';

export class WorkerTelegramService extends TelegramService {
    workerClient: TelegramWorkerClient | null = null;
    private connectPromise: Promise<void> | null = null;

    constructor(sessionId: string, private onLog?: (msg: string) => void, private onUpdate?: (constructorId: number, data: string) => void) {
        super({ baseUrl: '', sessionId });
    }

    async warmUp(dcId = 2): Promise<void> {
        try {
          const hosts = [...new Set([
            'https://venus.web.telegram.org',
            ...TELEGRAM_WS_DC_OPTIONS.map(o => 'https://' + o.host + ':' + o.port),
          ])];
          hosts.forEach(h => {
            try {
              const l = document.createElement('link');
              l.rel = 'preconnect';
              l.href = h;
              l.crossOrigin = 'anonymous';
              document.head.appendChild(l);
              setTimeout(() => { try { l.remove(); } catch {} }, 15000);
            } catch {}
          });
        } catch {}
        try {
          if (!this.workerClient) {
            const c = new TelegramWorkerClient();
            c.onAuthInvalidated = () => this.onAuthInvalidated?.();
            let apiId = 0; let apiHash = '';
            try {
              const creds = getApiCredentials();
              apiId = creds.apiId; apiHash = creds.apiHash;
            } catch {}
            c.start(apiId, apiHash).catch(() => {});
            this.workerClient = c;
          }
        } catch {}
    }

    async connect(dcId = 2, signal?: AbortSignal): Promise<void> {
        if (signal?.aborted) throw new Error('timeout');
        if (!this.connectPromise) {
            this.connectPromise = this.connectInner(dcId, signal).finally(() => {
                this.connectPromise = null;
            });
        }
        return this.connectPromise;
    }

    private async connectInner(dcId = 2, signal?: AbortSignal): Promise<void> {
        this.onLog?.('→ connect dc=' + dcId);
        if (!this.workerClient) {
          this.workerClient = new TelegramWorkerClient();
        }
        this.workerClient.onAuthInvalidated = () => {
            this.onAuthInvalidated?.();
        };
        let apiId = 0;
        let apiHash = '';
        try {
          const creds = getApiCredentials();
          apiId = creds.apiId; apiHash = creds.apiHash;
        } catch {
          apiId = parseInt(process.env.TELEGRAM_API_ID || '0', 10);
          apiHash = process.env.TELEGRAM_API_HASH || '';
        }
        await this.workerClient.start(apiId, apiHash);

        if (this.onUpdate) {
            this.workerClient.onUpdate((msg) => {
                this.onUpdate?.(msg.constructorId, msg.data);
            });
        }

        if (signal?.aborted) {
            this.workerClient.destroy();
            this.workerClient = null;
            throw new Error('timeout');
        }

        const connectResult = await this.workerClient.connect(this.config.sessionId, dcId);
        if (signal?.aborted) {
            this.workerClient.destroy();
            this.workerClient = null;
            throw new Error('timeout');
        }
        this.connected = true;
        this.authenticated = connectResult.authenticated;
        this.onLog?.('← connect done, connected=' + this.connected + ' authenticated=' + this.authenticated);
    }

    async callRpc(method: string, params: Record<string, any> = {}): Promise<any> {
        this.onLog?.('→ rpc ' + method);
        if (!this.workerClient) throw new Error('not connected');
        try {
            const result = await this.workerClient.callRpc(method, params);
            this.onLog?.('← rpc ' + method);
            return result && result.result !== undefined ? result.result : result;
        } catch (e: any) {
            if (e.message?.includes('AUTH_KEY_UNREGISTERED') || e.message?.includes('AUTH_KEY_PERM_EMPTY')) {
                this.onAuthInvalidated?.();
            }
            throw e;
        }
    }

    async sendCode(phoneNumber: string, logoutTokens?: string[]): Promise<{ phoneCodeHash: string; phoneRegistered: boolean; codeType?: string; timeout?: number; nextType?: string }> {
        this.onLog?.('→ auth.sendCode');
        if (!this.workerClient) throw new Error('not connected');
        try {
            return await this.workerClient.sendCode(phoneNumber, logoutTokens);
        } catch (e: any) {
            if (e.message?.includes('AUTH_KEY_UNREGISTERED') || e.message?.includes('AUTH_KEY_PERM_EMPTY')) {
                this.onAuthInvalidated?.();
            }
            throw e;
        }
    }

    async resendCode(phoneNumber: string, phoneCodeHash: string, reason?: string): Promise<{ phoneCodeHash: string; phoneRegistered: boolean; codeType?: string; timeout?: number; nextType?: string }> {
        this.onLog?.('→ auth.resendCode');
        if (!this.workerClient) throw new Error('not connected');
        try {
            return await this.workerClient.resendCode(phoneNumber, phoneCodeHash, reason);
        } catch (e: any) {
            if (e.message?.includes('AUTH_KEY_UNREGISTERED') || e.message?.includes('AUTH_KEY_PERM_EMPTY')) {
                this.onAuthInvalidated?.();
            }
            throw e;
        }
    }

    async importLoginToken(tokenHex: string, dcId: number): Promise<any> {
        this.onLog?.('→ auth.importLoginToken dc=' + dcId);
        if (!this.workerClient) throw new Error('not connected');
        try {
            const r = await this.workerClient.importLoginToken(tokenHex, dcId);
            return r && (r as any).result !== undefined ? (r as any).result : r;
        } catch (e: any) {
            if (e.message?.includes('AUTH_KEY_UNREGISTERED') || e.message?.includes('AUTH_KEY_PERM_EMPTY')) {
                this.onAuthInvalidated?.();
            }
            throw e;
        }
    }

    async signIn(phoneNumber: string, code: string): Promise<void> {
        this.onLog?.('→ auth.signIn');
        if (!this.workerClient) throw new Error('not connected');
        try {
            await this.workerClient.signIn(phoneNumber, code);
            this.authenticated = true;
        } catch (e: any) {
            if (e.message?.includes('AUTH_KEY_UNREGISTERED') || e.message?.includes('AUTH_KEY_PERM_EMPTY')) {
                this.onAuthInvalidated?.();
            }
            throw e;
        }
    }

    async checkPassword(password: string): Promise<void> {
        this.onLog?.('→ auth.checkPassword');
        if (!this.workerClient) throw new Error('not connected');
        try {
            await this.workerClient.checkPassword(password);
            this.authenticated = true;
        } catch (e: any) {
            if (e.message?.includes('AUTH_KEY_UNREGISTERED') || e.message?.includes('AUTH_KEY_PERM_EMPTY')) {
                this.onAuthInvalidated?.();
            }
            throw e;
        }
    }

    async getServerTime(): Promise<{ offsetSec: number; serverTime: number }> {
        if (!this.workerClient) await this.warmUp();
        return (this.workerClient as unknown as { getServerTime(): Promise<{ offsetSec: number; serverTime: number }> }).getServerTime();
    }

    async getAuthState(): Promise<'none' | 'code_sent' | 'password_needed' | 'authenticated'> {
        if (!this.workerClient) return 'none';
        return this.workerClient.getAuthState();
    }

    async clearPendingAuth(phoneNumber?: string): Promise<void> {
        if (!this.workerClient) return;
        await this.workerClient.clearPendingAuth(phoneNumber);
    }

    async sendMessage(message: string, peer: Record<string, any>, entities?: Array<{ offset: number; length: number; document_id: string }>, topMsgId?: number, replyStoryId?: number): Promise<any> {
        this.onLog?.('→ messages.sendMessage');
        if (!this.workerClient) throw new Error('not connected');
        const r = await this.workerClient.sendMessage(message, peer, entities, topMsgId, replyStoryId);
        return r;
    }

    async sendMedia(peer: Record<string, any>, document: any, sticker?: boolean, topMsgId?: number): Promise<any> {
        this.onLog?.('→ messages.sendMedia');
        if (!this.workerClient) throw new Error('not connected');
        const r = await this.workerClient.sendMedia(peer, document, sticker, topMsgId);
        return r;
    }

    async fetchDialogs(opts: { folderId?: number; limit?: number; offsetId?: number; offsetDate?: number; offsetPeer?: any } = {}): Promise<any> {
        const folderId = Number(opts.folderId) || 0;
        this.onLog?.('→ messages.getDialogs folder=' + folderId);
        if (!this.workerClient) throw new Error('not connected');
        const resp = await this.workerClient.getDialogs({
            limit: opts.limit ?? 100,
            folderId,
            offsetId: opts.offsetId || 0,
            offsetDate: opts.offsetDate || 0,
            offsetPeer: opts.offsetPeer,
        });
        return resp.result || resp;
    }

    async getAllStories(params?: { next?: boolean; state?: string; hidden?: boolean }): Promise<any> {
        this.onLog?.('→ stories.getAllStories');
        if (!this.workerClient) throw new Error('not connected');
        const resp = await this.workerClient.getAllStories(params);
        return resp.result || resp;
    }

    async getChangelogStories(userId?: string): Promise<any> {
        this.onLog?.('→ stories.getChangelogStories');
        if (!this.workerClient) throw new Error('not connected');
        const resp = await this.workerClient.getChangelogStories(userId);
        return resp?.result ?? resp;
    }

    async warmDownloadDcs(dcIds: number[]): Promise<void> {
        try {
            await this.workerClient?.warmDownloadDcs?.(dcIds);
        } catch {}
    }

    async fetchHistory(peer: PeerInfo, limit = 50, maxId = 0, topMsgId?: number): Promise<any> {
        this.onLog?.('→ messages.getHistory');
        if (!this.workerClient) throw new Error('not connected');
        const resp = await this.workerClient.getHistory(serializePeer(peer), limit, maxId, topMsgId);
        return resp.result || resp;
    }

    async getForumTopics(peer: PeerInfo, limit = 100, offsetTopic = 0): Promise<any[]> {
        this.onLog?.('→ messages.getForumTopics');
        if (!this.workerClient) throw new Error('not connected');
        const resp = await this.workerClient.callRpc('messages.getForumTopics', {
            peer: serializePeer(peer), q: '', offset_date: 0, offset_id: 0, offset_topic: offsetTopic, limit,
        });
        const data = resp.result || resp;
        const raw = Array.isArray(data?.topics) ? data.topics : [];
        return raw
            .filter((t: any) => t && t._ !== 'forumTopicDeleted')
            .map((t: any) => ({
                id: Number(t.id) || 0,
                title: String(t.title || ''),
                iconColor: Number(t.icon_color) || 0,
                iconEmojiId: t.icon_emoji_id != null ? String(t.icon_emoji_id) : undefined,
                topMessage: Number(t.top_message) || 0,
                unreadCount: Number(t.unread_count) || 0,
                date: Number(t.date) || 0,
                closed: !!t.closed,
                pinned: !!t.pinned,
            }))
            .filter((t: any) => t.id > 0);
    }

    async readDiscussion(peer: PeerInfo, topMsgId: number, readMaxId: number): Promise<void> {
        this.onLog?.('→ messages.readDiscussion');
        if (!this.workerClient) throw new Error('not connected');
        await this.workerClient.callRpc('messages.readDiscussion', {
            peer: serializePeer(peer), msg_id: topMsgId, read_max_id: readMaxId,
        });
    }

    async readHistory(peer: PeerInfo, maxId = 0): Promise<void> {
        this.onLog?.('→ messages.readHistory');
        if (!this.workerClient) throw new Error('not connected');
        await this.workerClient.readHistory(serializePeer(peer), maxId);
    }

    async getBotCallbackAnswer(peer: PeerInfo, msgId: number, data: string): Promise<any> {
        this.onLog?.('→ messages.getBotCallbackAnswer msg=' + msgId + ' data=' + String(data).slice(0,80));
        if (!this.workerClient) throw new Error('not connected');
        const toBytes = (s: string): Buffer => {
            try {
                if (s.startsWith('b64:')) {
                    const body = s.slice(4).replace(/-/g, '+').replace(/_/g, '/');
                    const pad = body.length % 4 === 0 ? body : body + '='.repeat(4 - (body.length % 4));
                    return Buffer.from(pad, 'base64');
                }
                if (s.startsWith('hex:')) return Buffer.from(s.slice(4), 'hex');
                if (/^[0-9a-fA-F]+$/.test(s) && s.length % 2 === 0) return Buffer.from(s, 'hex');
                if (/^[A-Za-z0-9+/=_-]+$/.test(s)) {
                    const b64 = s.replace(/-/g, '+').replace(/_/g, '/');
                    const pad = b64.length % 4 === 0 ? b64 : b64 + '='.repeat(4 - (b64.length % 4));
                    const b = Buffer.from(pad, 'base64');
                    if (b.length > 0) {
                        const re = b.toString('base64').replace(/=+$/, '');
                        const orig = s.replace(/=+$/, '').replace(/-/g, '+').replace(/_/g, '/');
                        if (re === orig || b.toString('utf-8').length > 0) return b;
                    }
                    return Buffer.from(s, 'utf-8');
                }
                return Buffer.from(s, 'utf-8');
            } catch { return Buffer.from(String(s), 'utf-8'); }
        };
        const dataBytes: Buffer = toBytes(data);
        this.onLog?.('[bot-cb] len=' + dataBytes.length);
        const raw = await this.workerClient!.callRpc('messages.getBotCallbackAnswer', {
            peer: serializePeer(peer),
            msg_id: msgId,
            data: dataBytes,
            cache_time: 0,
        });
        this.onLog?.('← messages.getBotCallbackAnswer ok');
        return raw && (raw as any).result !== undefined ? (raw as any).result : raw;
    }

    async getCustomEmojiDocuments(documentId: string): Promise<any[]> {
        this.onLog?.('→ messages.getCustomEmojiDocuments id=' + documentId);
        if (!this.workerClient) throw new Error('not connected');
        const raw: any = await this.workerClient.getCustomEmojiDocuments(documentId);

        if (Array.isArray(raw)) return raw;
        if (raw && Array.isArray(raw.docs)) return raw.docs;
        if (raw && raw.result && Array.isArray(raw.result)) return raw.result;
        return [];
    }

    async sendTyping(peer: PeerInfo, action: string | Record<string, unknown> = 'sendMessageTypingAction'): Promise<any> {
        if (!this.workerClient) throw new Error('not connected');
        const actionObj = typeof action === 'string' ? { _: action } : action;
        return this.workerClient.callRpc('messages.setTyping', { peer: serializePeer(peer), action: actionObj });
    }

    async sendTypingCancel(peer: PeerInfo): Promise<any> {
        return this.sendTyping(peer, 'sendMessageCancelAction');
    }

    async downloadFile(info: { document?: any; photo?: any }, opts?: { offset?: number; limit?: number; onProgress?: (pct: number) => void; priority?: number }): Promise<{ bytes: ArrayBuffer; type: string; cacheSource?: string } | null> {
        this.onLog?.('→ downloadFile');
        if (!this.workerClient) throw new Error('not connected');
        const clientOpts = opts && (opts.onProgress !== undefined || opts.offset !== undefined || opts.limit !== undefined || opts.priority !== undefined) ? opts : undefined;
        const result = await this.workerClient.downloadFile(info.document, info.photo, clientOpts);
        if (result.error) throw new Error(result.error);
        if (!result.bytes?.byteLength) return null;
        return { bytes: result.bytes, type: result.fileType, cacheSource: result.cacheSource };
    }

    async uploadMediaInput(peer: Record<string, any>, media: any): Promise<any> {
        if (!this.workerClient) throw new Error('not connected');
        return this.workerClient.uploadMediaInput(peer, media);
    }

    async sendMediaInput(peer: Record<string, any>, media: any, message?: string, topMsgId?: number): Promise<any> {
        if (!this.workerClient) throw new Error('not connected');
        return this.workerClient.sendMediaInput(peer, media, message, topMsgId);
    }

    async sendMultiMedia(peer: Record<string, any>, medias: any[], message?: string, topMsgId?: number): Promise<any> {
        if (!this.workerClient) throw new Error('not connected');
        return this.workerClient.sendMultiMedia(peer, medias, message, topMsgId);
    }

    async downloadFiles(docs: Array<{ document: any; priority?: number; offset?: number; limit?: number }>, onProgress?: (index: number, pct: number) => void): Promise<Array<{ index: number; type: string; bytes: ArrayBuffer; error?: string; cacheSource?: string }>> {
        this.onLog?.('→ downloadFiles count=' + (docs?.length || 0));
        if (!this.workerClient) throw new Error('not connected');
        return this.workerClient.downloadFiles(docs || [], onProgress);
    }

    attachMediaPort(port: MessagePort): boolean {
        return this.workerClient ? this.workerClient.attachMediaPort(port) : false;
    }

    async startVideoStream(document: any, onChunk: (data: ArrayBuffer, final: boolean, fileType: string) => void): Promise<{ cacheSource?: string }> {
        this.onLog?.('→ startVideoStream');
        if (!this.workerClient) throw new Error('not connected');
        this.onLog?.('  startVideoStream →');
        return this.workerClient.startVideoStream(document, onChunk);
    }

    cancelVideoStreams(): void {
        if (!this.workerClient) return;
        this.workerClient.cancelVideoStreams();
    }

    async startPhotoDownload(photo: any, sizeType: string, messageId: number | string, onProgress: (pct: number) => void, priority?: number): Promise<{ bytes?: ArrayBuffer; mime?: string; photoUrl?: string | null; fileRefExpired?: boolean; photo?: any; cacheSource?: string }> {
        if (!this.workerClient) return { photoUrl: null };
        return this.workerClient.startPhotoDownload(photo, sizeType, messageId, onProgress, priority);
    }

    async cancelPhotoDownloads(): Promise<void> {
        if (!this.workerClient) return;
        await this.workerClient.cancelPhotoDownloads();
    }

    async batchCheckPhotoCache(requests: Array<{ photo: any; sizeType: string }>): Promise<Record<string, string>> {
        if (!this.workerClient) return {};
        return this.workerClient.batchCheckPhotoCache(requests);
    }

    async batchCheckDocumentCache(documents: Array<{ id: string | number; thumb_size?: string }>): Promise<Record<string, string>> {
        if (!this.workerClient) return {};
        return this.workerClient.batchCheckDocumentCache(documents);
    }

    async logout(): Promise<void> {
        this.onLog?.('→ auth.logout');
        if (!this.workerClient) throw new Error('not connected');
        await this.workerClient.logout();
        this.authenticated = false;
    }

    destroy(): void {
        this.stopUpdates();
        this.workerClient?.destroy();
        this.workerClient = null;
    }
}
