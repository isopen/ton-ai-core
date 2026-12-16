import { getLogger } from '@ton-ai/gram-debug';

const log = getLogger('gram-browser');

type WorkerStatus = 'idle' | 'connecting' | 'connected';

export class SharedWorkerClient {
    private worker: SharedWorker | null = null;
    private port: MessagePort | null = null;
    private msgId = 0;
    private pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
    private streamListeners = new Map<number, (chunk: { data: string; final: boolean; fileType: string; error?: string }) => void>();
    private updateHandler: ((msg: any) => void) | null = null;
    private status: WorkerStatus = 'idle';
    private statusListeners = new Set<(s: WorkerStatus) => void>();
    onAuthInvalidated: (() => void) | null = null;

    private setStatus(s: WorkerStatus): void {
        this.status = s;
        this.statusListeners.forEach(cb => cb(s));
    }

    onUpdate(handler: (msg: any) => void): void {
        this.updateHandler = handler;
    }

    async start(apiId: number, apiHash: string): Promise<void> {
        if (this.worker) return;
        try {
            this.worker = new SharedWorker(new URL('./shared-worker.ts', import.meta.url), { name: 'gram-browser-v5' });
        } catch (e: any) {
            throw new Error('Failed to create SharedWorker: ' + e.message);
        }
        this.port = this.worker.port;

        this.port.onmessage = (event) => {
            const msg = event.data;
            if (msg.type === 'ready') {
                this.setStatus('idle');
                return;
            }
            if (msg.type === 'update' && this.updateHandler) {
                this.updateHandler(msg);
                return;
            }
            if (msg.type === 'authInvalidated') {
                this.onAuthInvalidated?.();
                return;
            }
            if (msg.type === 'videoChunk' || msg.type === 'photoProgress' || msg.type === 'fileProgress') {
                const handler = this.streamListeners.get(msg.streamId);
                if (handler) handler(msg);
                return;
            }
            if (msg.type === 'streamLog') {
                log.info('[stream-worker]', msg.text);
                return;
            }
            if (msg.type === 'response') {
                const pending = this.pending.get(msg.id);
                if (pending) {
                    this.pending.delete(msg.id);
                    if (msg.error) {
                        pending.reject(new Error(msg.error));
                    } else {
                        pending.resolve(msg.result);
                    }
                }
                return;
            }
        };

        this.port.onmessageerror = () => {
            for (const [, p] of this.pending) p.reject(new Error('Worker port error'));
            this.pending.clear();
        };

        this.port.start();
        try {
            await this.send({ type: 'start', apiId, apiHash });
        } catch {}
    }

    private send(msg: Record<string, any>, timeoutMs = 30000): Promise<any> {
        return new Promise((resolve, reject) => {
            if (!this.port) { reject(new Error('Not started')); return; }
            const id = ++this.msgId;
            const timer = setTimeout(() => {
                this.pending.delete(id);
                reject(new Error('Response timeout for ' + (msg.type || 'unknown')));
            }, timeoutMs);
            this.pending.set(id, {
                resolve: (v: any) => { clearTimeout(timer); resolve(v); },
                reject: (e: Error) => { clearTimeout(timer); reject(e); },
            });
            try {
                this.port.postMessage({ ...msg, id });
            } catch (e: any) {
                clearTimeout(timer);
                this.pending.delete(id);
                reject(new Error('postMessage failed: ' + e.message));
            }
        });
    }

    async connect(sessionId: string, dcId = 2): Promise<{ authenticated: boolean }> {
        this.setStatus('connecting');
        const r = await this.send({ type: 'connect', sessionId, dcId });
        this.setStatus('connected');
        return { authenticated: r.authenticated };
    }

    async sendCode(phoneNumber: string, logoutTokens?: string[]): Promise<{ phoneCodeHash: string; phoneRegistered: boolean; codeType?: string; timeout?: number; nextType?: string }> {
        return this.send({ type: 'sendCode', phoneNumber, logoutTokens });
    }

    async resendCode(phoneNumber: string, phoneCodeHash: string, reason?: string): Promise<{ phoneCodeHash: string; phoneRegistered: boolean; codeType?: string; timeout?: number; nextType?: string }> {
        return this.send({ type: 'resendCode', phoneNumber, phoneCodeHash, reason });
    }

    async importLoginToken(tokenHex: string, dcId: number): Promise<any> {
        return this.send({ type: 'importLoginToken', tokenHex, dcId });
    }

    async signIn(phoneNumber: string, code: string): Promise<void> {
        await this.send({ type: 'signIn', phoneNumber, code });
        this.setStatus('connected');
    }

    async checkPassword(password: string): Promise<void> {
        await this.send({ type: 'checkPassword', password });
        this.setStatus('connected');
    }

    async sendMessage(message: string, peer: Record<string, any>, entities?: Array<{ offset: number; length: number; document_id: string }>, topMsgId?: number, replyStoryId?: number): Promise<any> {
        return this.send({ type: 'sendMessage', message, peer, entities, topMsgId, replyStoryId });
    }

    async sendMedia(peer: Record<string, any>, document: any, sticker?: boolean, topMsgId?: number): Promise<any> {
        return this.send({ type: 'sendMedia', peer, document, sticker, topMsgId });
    }

    async callRpc(methodName: string, params: Record<string, any> = {}): Promise<any> {
        return this.send({ type: 'callRpc', methodName, params });
    }

    async downloadFile(document: any, photo: any, opts?: { offset?: number; limit?: number; onProgress?: (pct: number) => void; priority?: number }): Promise<{ fileType: string; bytes: ArrayBuffer; error?: string; cacheSource?: string }> {
        if (!opts || (opts.onProgress === undefined && opts.offset === undefined && opts.limit === undefined)) {
            return this.send({ type: 'downloadFile', document, photo, priority: opts?.priority }, 180_000);
        }
        return new Promise((resolve, reject) => {
            if (!this.port) { reject(new Error('Not started')); return; }
            const id = ++this.msgId;
            const timer = setTimeout(() => {
                this.streamListeners.delete(id);
                this.pending.delete(id);
                reject(new Error('Download timeout'));
            }, 180_000);
            this.streamListeners.set(id, (msg: any) => {
                if (msg.progress !== undefined && opts.onProgress) {
                    opts.onProgress(msg.progress);
                }
            });
            this.pending.set(id, {
                resolve: (v: any) => { clearTimeout(timer); this.streamListeners.delete(id); resolve(v); },
                reject: (e: Error) => { clearTimeout(timer); this.streamListeners.delete(id); reject(e); },
            });
            this.port.postMessage({ type: 'downloadFile', document, photo, offset: opts.offset, limit: opts.limit, priority: opts.priority, withProgress: opts.onProgress !== undefined, id });
        });
    }

    async uploadMediaInput(peer: Record<string, any>, media: any): Promise<any> {
        return this.send({ type: 'uploadMediaInput', peer, media }, 120_000);
    }

    async sendMediaInput(peer: Record<string, any>, media: any, message?: string, topMsgId?: number): Promise<any> {
        return this.send({ type: 'sendMediaInput', peer, media, message, topMsgId }, 120_000);
    }

    async sendMultiMedia(peer: Record<string, any>, medias: any[], message?: string, topMsgId?: number): Promise<any> {
        return this.send({ type: 'sendMultiMedia', peer, medias, message, topMsgId }, 120_000);
    }

    async downloadFiles(docs: Array<{ document: any; priority?: number; offset?: number; limit?: number }>, onProgress?: (index: number, pct: number) => void): Promise<Array<{ index: number; type: string; bytes: ArrayBuffer; error?: string; cacheSource?: string }>> {
        if (onProgress === undefined && !(docs || []).some((d) => d && (d.offset !== undefined || d.limit !== undefined))) {
            const resp = await this.send({ type: 'downloadFiles', docs }, 180_000);
            return resp && Array.isArray(resp.results) ? resp.results : [];
        }
        return new Promise((resolve, reject) => {
            if (!this.port) { reject(new Error('Not started')); return; }
            const id = ++this.msgId;
            const timer = setTimeout(() => {
                this.streamListeners.delete(id);
                this.pending.delete(id);
                reject(new Error('Download timeout'));
            }, 180_000);
            this.streamListeners.set(id, (msg: any) => {
                if (msg.progress !== undefined && typeof msg.index === 'number' && onProgress) {
                    onProgress(msg.index, msg.progress);
                }
            });
            this.pending.set(id, {
                resolve: (v: any) => {
                    clearTimeout(timer);
                    this.streamListeners.delete(id);
                    resolve(v && Array.isArray(v.results) ? v.results : []);
                },
                reject: (e: Error) => { clearTimeout(timer); this.streamListeners.delete(id); reject(e); },
            });
            this.port.postMessage({ type: 'downloadFiles', docs, withProgress: onProgress !== undefined, id });
        });
    }

    attachMediaPort(port: MessagePort): boolean {
        if (!this.port) {
            try { port.close(); } catch {}
            return false;
        }
        this.port.postMessage({ type: 'media-port', port }, [port]);
        return true;
    }

    async startVideoStream(document: any, onChunk: (data: ArrayBuffer, final: boolean, fileType: string) => void): Promise<{ cacheSource?: string }> {
        return new Promise((resolve, reject) => {
            if (!this.port) { reject(new Error('Not started')); return; }
            const id = ++this.msgId;
            const timer = setTimeout(() => {
                this.streamListeners.delete(id);
                this.pending.delete(id);
                reject(new Error('Stream timeout'));
            }, 300_000);
            this.streamListeners.set(id, (chunk: any) => {
                onChunk(chunk.data, chunk.final, chunk.fileType || '');
                if (chunk.error) {
                    clearTimeout(timer);
                    this.streamListeners.delete(id);
                    this.pending.delete(id);
                    reject(new Error(chunk.error));
                }
            });
            this.pending.set(id, {
                resolve: (v: any) => { clearTimeout(timer); this.streamListeners.delete(id); resolve(v); },
                reject: (e: Error) => { clearTimeout(timer); this.streamListeners.delete(id); reject(e); },
            });
            this.port.postMessage({ type: 'startVideoStream', document, id });
        });
    }

    cancelVideoStreams(): void {
        if (!this.port) return;
        try { this.port.postMessage({ type: 'cancelVideoStreams', id: ++this.msgId }); } catch {}
    }

    async startPhotoDownload(photo: any, sizeType: string, messageId: number | string, onProgress: (pct: number) => void, priority?: number): Promise<{ bytes?: ArrayBuffer; mime?: string; photoUrl?: string | null; fileRefExpired?: boolean; photo?: any; cacheSource?: string }> {
        return new Promise((resolve, reject) => {
            if (!this.port) { reject(new Error('Not started')); return; }
            const id = ++this.msgId;
            const timer = setTimeout(() => {
                this.streamListeners.delete(id);
                this.pending.delete(id);
                reject(new Error('Photo download timeout'));
            }, 120_000);
            this.streamListeners.set(id, (msg: any) => {
                if (msg.progress !== undefined) {
                    onProgress(msg.progress);
                }
            });
            this.pending.set(id, {
                resolve: (v: any) => { clearTimeout(timer); this.streamListeners.delete(id); resolve(v); },
                reject: (e: Error) => { clearTimeout(timer); this.streamListeners.delete(id); reject(e); },
            });
            this.port.postMessage({ type: 'startPhotoDownload', photo, sizeType, messageId, id, priority });
        });
    }

    async requestPhotoDownload(photo: any, sizeType: string, messageId: number | string, priority?: number): Promise<{ bytes?: ArrayBuffer; mime?: string; photoUrl?: string | null; fileRefExpired?: boolean; photo?: any; cacheSource?: string }> {
        return this.send({ type: 'requestPhotoDownload', photo, sizeType, messageId, priority }, 120_000);
    }

    async batchCheckPhotoCache(requests: Array<{ photo: any; sizeType: string }>): Promise<Record<string, string>> {
        const resp = await this.send({ type: 'batchCheckPhotoCache', requests }, 30_000);
        return resp.cacheResult || {};
    }

    async batchCheckDocumentCache(documents: Array<{ id: string | number; thumb_size?: string }>): Promise<Record<string, string>> {
        const resp = await this.send({ type: 'batchCheckDocumentCache', documents }, 30_000);
        return resp.docResult || {};
    }

    async getDialogs(limitOrOpts: number | { limit?: number; folderId?: number; offsetId?: number; offsetDate?: number; offsetPeer?: any } = 100, folderId = 0): Promise<any> {
        const opts = typeof limitOrOpts === 'number' ? { limit: limitOrOpts, folderId } : (limitOrOpts || {});
        return this.send({
            type: 'getDialogs',
            limit: opts.limit ?? 100,
            folderId: Number(opts.folderId) || 0,
            offsetId: Number(opts.offsetId) || 0,
            offsetDate: Number(opts.offsetDate) || 0,
            offsetPeer: opts.offsetPeer,
        });
    }

    async getAllStories(params?: { next?: boolean; state?: string; hidden?: boolean }): Promise<any> {
        return this.send({ type: 'getAllStories', params: params || {} });
    }

    async getChangelogStories(userId?: string): Promise<any> {
        return this.send({ type: 'getChangelogStories', userId }, 60_000);
    }

    async warmDownloadDcs(dcIds: number[]): Promise<any> {
        return this.send({ type: 'warmDownloadDcs', dcIds }, 5_000);
    }

    async getCustomEmojiDocuments(documentId: string): Promise<any[]> {
        return this.send({ type: 'getCustomEmojiDocs', documentId });
    }

    async getHistory(peer: Record<string, any>, limit = 50, offsetId = 0, topMsgId?: number): Promise<any> {
        return this.send({ type: 'getHistory', peer, limit, offsetId, topMsgId });
    }

    async cancelPhotoDownloads(): Promise<void> {
        await this.send({ type: 'cancelPhotoDownloads' });
    }

    async readHistory(peer: Record<string, any>, maxId = 0): Promise<void> {
        await this.send({ type: 'readHistory', peer, maxId });
    }

    async getServerTime(): Promise<{ offsetSec: number; serverTime: number }> {
        return this.send({ type: 'serverTime' });
    }

    async getAuthState(): Promise<'none' | 'code_sent' | 'password_needed' | 'authenticated'> {
        const r = await this.send({ type: 'getAuthState' });
        return r.state;
    }

    async clearPendingAuth(phoneNumber?: string): Promise<void> {
        await this.send({ type: 'clearPendingAuth', phoneNumber });
    }

    async logout(): Promise<void> {
        await this.send({ type: 'logout' });
        this.setStatus('idle');
    }

    destroy(): void {
        for (const [, p] of this.pending) p.reject(new Error('Worker client destroyed'));
        this.pending.clear();
        this.streamListeners.clear();
        this.worker?.port.close();
        this.worker = null;
        this.port = null;
        this.setStatus('idle');
    }
}
