import { SharedWorkerClient } from './shared-worker-client';

type WorkerMessageHandler = (msg: any) => void;

export class TelegramWorkerClient {
    private client: SharedWorkerClient;
    private updateHandler: WorkerMessageHandler | null = null;
    onAuthInvalidated: (() => void) | null = null;

    constructor() {
        this.client = new SharedWorkerClient();
        this.client.onUpdate((msg) => {
            if (this.updateHandler) {
                this.updateHandler(msg);
            }
        });
        this.client.onAuthInvalidated = () => {
            this.onAuthInvalidated?.();
        };
    }

    onUpdate(handler: WorkerMessageHandler): void {
        this.updateHandler = handler;
    }

    attachMediaPort(port: MessagePort): boolean {
        return this.client.attachMediaPort(port);
    }

    async start(apiId: number, apiHash: string): Promise<void> {
        await this.client.start(apiId, apiHash);
    }

    async connect(sessionId: string, dcId = 2): Promise<{ authenticated: boolean }> {
        const r = await this.client.connect(sessionId, dcId);
        return r;
    }

    async sendCode(phoneNumber: string, logoutTokens?: string[]): Promise<{ phoneCodeHash: string; phoneRegistered: boolean; codeType?: string; timeout?: number; nextType?: string }> {
        return this.client.sendCode(phoneNumber, logoutTokens);
    }

    async resendCode(phoneNumber: string, phoneCodeHash: string, reason?: string): Promise<{ phoneCodeHash: string; phoneRegistered: boolean; codeType?: string; timeout?: number; nextType?: string }> {
        return this.client.resendCode(phoneNumber, phoneCodeHash, reason);
    }

    async importLoginToken(tokenHex: string, dcId: number): Promise<any> {
        return this.client.importLoginToken(tokenHex, dcId);
    }

    async signIn(phoneNumber: string, code: string): Promise<void> {
        await this.client.signIn(phoneNumber, code);
    }

    async checkPassword(password: string): Promise<void> {
        await this.client.checkPassword(password);
    }

    async getServerTime(): Promise<{ offsetSec: number; serverTime: number }> {
        return this.client.getServerTime();
    }

    async getAuthState(): Promise<'none' | 'code_sent' | 'password_needed' | 'authenticated'> {
        return this.client.getAuthState();
    }

    async clearPendingAuth(phoneNumber?: string): Promise<void> {
        await this.client.clearPendingAuth(phoneNumber);
    }

    async sendMessage(message: string, peer: Record<string, any>, entities?: Array<{ offset: number; length: number; document_id: string }>, topMsgId?: number, replyStoryId?: number): Promise<any> {
        return await this.client.sendMessage(message, peer, entities, topMsgId, replyStoryId);
    }

    async sendMedia(peer: Record<string, any>, document: any, sticker?: boolean, topMsgId?: number): Promise<any> {
        return await this.client.sendMedia(peer, document, sticker, topMsgId);
    }

    async callRpc(methodName: string, params: Record<string, any> = {}): Promise<any> {
        return this.client.callRpc(methodName, params);
    }

    async downloadFile(document: any, photo: any, opts?: { offset?: number; limit?: number; onProgress?: (pct: number) => void }): Promise<{ fileType: string; bytes: ArrayBuffer; error?: string; cacheSource?: string }> {
        return this.client.downloadFile(document, photo, opts);
    }

    async uploadMediaInput(peer: Record<string, any>, media: any): Promise<any> {
        return this.client.uploadMediaInput(peer, media);
    }

    async sendMediaInput(peer: Record<string, any>, media: any, message?: string, topMsgId?: number): Promise<any> {
        return this.client.sendMediaInput(peer, media, message, topMsgId);
    }

    async sendMultiMedia(peer: Record<string, any>, medias: any[], message?: string, topMsgId?: number): Promise<any> {
        return this.client.sendMultiMedia(peer, medias, message, topMsgId);
    }

    async downloadFiles(docs: Array<{ document: any; priority?: number; offset?: number; limit?: number }>, onProgress?: (index: number, pct: number) => void): Promise<Array<{ index: number; type: string; bytes: ArrayBuffer; error?: string; cacheSource?: string }>> {
        return this.client.downloadFiles(docs, onProgress);
    }

    async startVideoStream(document: any, onChunk: (data: ArrayBuffer, final: boolean, fileType: string) => void): Promise<{ cacheSource?: string }> {
        return this.client.startVideoStream(document, onChunk);
    }

    cancelVideoStreams(): void {
        this.client.cancelVideoStreams();
    }

    async startPhotoDownload(photo: any, sizeType: string, messageId: number | string, onProgress: (pct: number) => void, priority?: number): Promise<{ bytes?: ArrayBuffer; mime?: string; photoUrl?: string | null; fileRefExpired?: boolean; photo?: any; cacheSource?: string }> {
        return this.client.startPhotoDownload(photo, sizeType, messageId, onProgress, priority);
    }

    async requestPhotoDownload(photo: any, sizeType: string, messageId: number | string, priority?: number): Promise<{ bytes?: ArrayBuffer; mime?: string; photoUrl?: string | null; fileRefExpired?: boolean; photo?: any; cacheSource?: string }> {
        return this.client.requestPhotoDownload(photo, sizeType, messageId, priority);
    }

    async getDialogs(limitOrOpts: number | { limit?: number; folderId?: number; offsetId?: number; offsetDate?: number; offsetPeer?: any } = 100, folderId = 0): Promise<any> {
        return this.client.getDialogs(limitOrOpts, folderId);
    }

    async getAllStories(params?: { next?: boolean; state?: string; hidden?: boolean }): Promise<any> {
        return this.client.getAllStories(params);
    }

    async getChangelogStories(userId?: string): Promise<any> {
        return this.client.getChangelogStories(userId);
    }

    async warmDownloadDcs(dcIds: number[]): Promise<any> {
        return this.client.warmDownloadDcs(dcIds);
    }

    async getHistory(peer: Record<string, any>, limit = 50, offsetId = 0, topMsgId?: number): Promise<any> {
        return this.client.getHistory(peer, limit, offsetId, topMsgId);
    }

    async getCustomEmojiDocuments(documentId: string): Promise<any[]> {
        return this.client.getCustomEmojiDocuments(documentId);
    }

    async cancelPhotoDownloads(): Promise<void> {
        await this.client.cancelPhotoDownloads();
    }

    async batchCheckPhotoCache(requests: Array<{ photo: any; sizeType: string }>): Promise<Record<string, string>> {
        return this.client.batchCheckPhotoCache(requests);
    }

    async batchCheckDocumentCache(documents: Array<{ id: string | number; thumb_size?: string }>): Promise<Record<string, string>> {
        return this.client.batchCheckDocumentCache(documents);
    }

    async readHistory(peer: Record<string, any>, maxId = 0): Promise<void> {
        await this.client.readHistory(peer, maxId);
    }

    async logout(): Promise<void> {
        await this.client.logout();
    }

    destroy(): void {
        this.client.destroy();
    }
}
