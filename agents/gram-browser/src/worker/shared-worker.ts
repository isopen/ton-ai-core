import * as TW from './telegram-worker';
import { initWasmCrypton, isCryptonWasmActive, getWasmCallStats } from '@ton-ai/crypton';
import { getLogger } from '@ton-ai/gram-debug';

const log = getLogger('gram-browser');

const impl = (((process.env as any)?.CRYPTON_IMPL) || 'rust').toLowerCase();

if (impl === 'ts') {
  log.info('[worker] crypton backend = TypeScript (pure JS) — Telegram crypto via TS');
} else if (impl === 'c') {
  log.info('[worker] crypton backend = C (WASM) — Telegram crypto routed through C');
  initWasmCrypton({ implementation: 'c' })
      .then(() => {
          log.info('[worker] C WASM ' + (isCryptonWasmActive() ? 'ACTIVE' : 'NOT active'));
          (self as any).__CRYPTON_C__ = {
              ...(self as any).__CRYPTON_C__,
              stats: getWasmCallStats,
          };
          (self as any).__CRYPTON_BACKEND__ = 'c';
          (self as any).__CRYPTON_WASM__ = { backend: 'c', stats: getWasmCallStats };
      })
      .catch((e: any) => {
          log.warn('[worker] C WASM init FAILED:', e);
      });
} else {
  log.info('[worker] crypton backend = Rust (WASM) — Telegram crypto routed through Rust');
  initWasmCrypton({ implementation: 'rust' })
      .then(() => {
          log.info('[worker] Rust WASM ' + (isCryptonWasmActive() ? 'ACTIVE' : 'NOT active'));
          (self as any).__CRYPTON_RS__ = {
              ...(self as any).__CRYPTON_RS__,
              stats: getWasmCallStats,
          };
          (self as any).__CRYPTON_BACKEND__ = 'rust';
          (self as any).__CRYPTON_WASM__ = { backend: 'rust', stats: getWasmCallStats };
      })
      .catch((e: any) => {
          log.warn('[worker] Rust WASM init FAILED:', e);
      });
}

interface PortLike {
    postMessage(msg: any, transfer?: ArrayBuffer[]): void;
    onmessage: ((event: { data: any }) => void) | null;
    start(): void;
    close(): void;
}

const ctx = self as unknown as { onconnect: ((event: { ports: PortLike[] }) => void) | null };

const ports = new Set<PortLike>();
let lastSessionId = '';
let lastDcId = 2;

TW.setOnUpdate((constructorId, data) => {
    for (const port of ports) {
        try { port.postMessage({ type: 'update', constructorId, data }); } catch { ports.delete(port); }
    }
});
TW.setVideoStreamLogHandler((text) => {
    for (const port of ports) {
        try { port.postMessage({ type: 'streamLog', text }); } catch { ports.delete(port); }
    }
});
TW.setWlogForwardHandler((text) => {
    if (!text.includes('[dl') && !text.includes('requestPhotoDownload') && !text.includes('[worker] connect') && !text.includes('[worker] scheduling reconnect') && !text.includes('[worker] reconnect attempt') && !text.includes('[worker] Quick reconnect') && !text.includes('[worker] too many quick reconnects') && !text.includes('AUTH_KEY_UNREGISTERED')) return;
    for (const port of ports) {
        try { port.postMessage({ type: 'streamLog', text }); } catch { ports.delete(port); }
    }
});
TW.setOnAuthInvalidated(() => {
    for (const port of ports) {
        try { port.postMessage({ type: 'authInvalidated' }); } catch { ports.delete(port); }
    }
});

let mediaStreamPort: MessagePort | null = null;

function setupMediaStreamPort(next: MessagePort): void {
    if (mediaStreamPort) {
        try { mediaStreamPort.close(); } catch {}
    }
    mediaStreamPort = next;
    next.onmessage = async (event: MessageEvent) => {
        const data = event.data;
        if (!data || data.type !== 'get-part') return;
        const { id, document, offset, limit } = data;
        try {
            const result = await TW.downloadFile_(document, undefined, undefined, undefined, undefined, 32, undefined, 'stream:' + (Number(document?.dc_id) || 0), { offset: Number(offset) || 0, limit: Number(limit) || 0 });
            if (result.error) throw new Error(result.error);
            const bytes = result.bytes;
            next.postMessage({ id, bytes }, [bytes]);
        } catch (e: any) {
            next.postMessage({ id, error: String(e?.message || e) });
        }
    };
    next.start();
}

ctx.onconnect = (e: { ports: PortLike[] }) => {
    const port = e.ports[0];
    ports.add(port);

    port.postMessage({ type: 'ready' });
    try { port.postMessage({ type: 'streamLog', text: '[dl] worker up (fresh instance, watchdog armed)' }); } catch {}

    port.onmessage = async (event) => {
        const msg = event.data;
        try {
            if (msg.type === 'startVideoStream') {
                try {
                    const abortRef = { aborted: false };
                    TW.registerVideoStream(msg.id, () => { abortRef.aborted = true; });
                    const cacheSource = await TW.downloadFileStream_(msg.document, (ab, final, fileType) => {
                        try { port.postMessage({ type: 'videoChunk', streamId: msg.id, data: ab, final, fileType }, [ab]); } catch {}
                    }, abortRef);
                    try { port.postMessage({ type: 'response', id: msg.id, result: { success: true, cacheSource } }); } catch {}
                } catch (e: any) {
                    try { port.postMessage({ type: 'videoChunk', streamId: msg.id, error: e.message, final: true }); } catch {}
                    try { port.postMessage({ type: 'response', id: msg.id, error: e.message }); } catch {}
                } finally {
                    TW.unregisterVideoStream(msg.id);
                }
            } else if (msg.type === 'cancelVideoStreams') {
                try { TW.cancelVideoStreams(); } catch {}
                try { port.postMessage({ type: 'response', id: msg.id, result: {} }); } catch {}
            } else if (msg.type === 'uploadMediaInput') {
                try {
                    const result = await TW.uploadMediaInput_({ peer: msg.peer, media: msg.media });
                    try { port.postMessage({ type: 'response', id: msg.id, result }); } catch {}
                } catch (e: any) {
                    try { port.postMessage({ type: 'response', id: msg.id, error: e.message }); } catch {}
                }
            } else if (msg.type === 'sendMediaInput') {
                try {
                    const result = await TW.sendMediaInput_({ peer: msg.peer, media: msg.media, message: msg.message, topMsgId: msg.topMsgId });
                    try { port.postMessage({ type: 'response', id: msg.id, result: { type: 'messageSent', data: result } }); } catch {}
                } catch (e: any) {
                    try { port.postMessage({ type: 'response', id: msg.id, error: e.message }); } catch {}
                }
            } else if (msg.type === 'sendMultiMedia') {
                try {
                    const result = await TW.sendMultiMedia_({ peer: msg.peer, medias: msg.medias, message: msg.message, topMsgId: msg.topMsgId });
                    try { port.postMessage({ type: 'response', id: msg.id, result: { type: 'messageSent', data: result } }); } catch {}
                } catch (e: any) {
                    try { port.postMessage({ type: 'response', id: msg.id, error: e.message }); } catch {}
                }
            } else if (msg.type === 'downloadFile' && msg.withProgress) {
                try {
                    const dfRange = typeof msg.limit === 'number' && msg.limit > 0
                        ? { offset: typeof msg.offset === 'number' ? msg.offset : 0, limit: msg.limit }
                        : undefined;
                    const dfResult = await TW.enqueueDownload(msg.document, msg.photo, msg.priority || 0, undefined, (pct: number) => {
                        try { port.postMessage({ type: 'fileProgress', streamId: msg.id, progress: pct }); } catch {}
                    }, undefined, undefined, undefined, dfRange);
                    try { port.postMessage({ type: 'fileProgress', streamId: msg.id, progress: 100 }); } catch {}
                    try { port.postMessage({ type: 'response', id: msg.id, result: { type: 'downloadFileResult', fileType: dfResult.type, bytes: dfResult.bytes, error: dfResult.error, cacheSource: dfResult.cacheSource } }, [dfResult.bytes]); } catch {}
                } catch (e: any) {
                    try { port.postMessage({ type: 'response', id: msg.id, error: e.message }); } catch {}
                }
            } else if (msg.type === 'downloadFiles' && msg.withProgress) {
                try {
                    const docs = (msg.docs || []).map((d: any, index: number) => ({
                        document: d.document,
                        priority: d.priority,
                        offset: d.offset,
                        limit: d.limit,
                        onProgress: (pct: number) => {
                            try { port.postMessage({ type: 'fileProgress', streamId: msg.id, index, progress: pct }); } catch {}
                        },
                    }));
                    const results = await TW.downloadFiles_(docs);
                    try { port.postMessage({ type: 'response', id: msg.id, result: { type: 'downloadFilesResult', results } }, collectTransferables({ results })); } catch {}
                } catch (e: any) {
                    try { port.postMessage({ type: 'response', id: msg.id, error: e.message }); } catch {}
                }
            } else if (msg.type === 'media-port' && msg.port) {
                setupMediaStreamPort(msg.port);
            } else if (msg.type === 'startPhotoDownload') {
                try {
                    const result = await TW.requestPhotoDownload(msg.photo, msg.sizeType, msg.messageId, (pct: number) => {
                        try { port.postMessage({ type: 'photoProgress', streamId: msg.id, progress: pct }); } catch {}
                    }, msg.priority);
                    if (result) {
                        try { port.postMessage({ type: 'photoProgress', streamId: msg.id, progress: 100 }); } catch {}
                        const payload = { bytes: result.bytes, mime: result.mime, sizeType: msg.sizeType, messageId: msg.messageId, cacheSource: result.cacheSource };
                        try { port.postMessage({ type: 'response', id: msg.id, result: payload }, [result.bytes]); } catch {}
                    } else {
                        try { port.postMessage({ type: 'response', id: msg.id, result: { photoUrl: null, sizeType: msg.sizeType, messageId: msg.messageId } }); } catch {}
                    }
                } catch (e: any) {
                    if (e.message?.includes('FILE_REFERENCE_EXPIRED')) {
                        try { port.postMessage({ type: 'response', id: msg.id, result: { photoUrl: null, sizeType: msg.sizeType, messageId: msg.messageId, fileRefExpired: true, photo: msg.photo } }); } catch {}
                    } else {
                        try { port.postMessage({ type: 'response', id: msg.id, error: e.message }); } catch {}
                    }
                }
            } else {
                const result = await handleMessage(msg);
                port.postMessage({ type: 'response', id: msg.id, result }, collectTransferables(result));
            }
        } catch (e: any) {
            port.postMessage({ type: 'response', id: msg.id, error: e.message });
        }
    };

    port.start();
};

async function ensureConnected(): Promise<void> {
    if ((!TW.isConnected() || TW.isConnectionStale()) && lastSessionId) {
        if (!connectInFlight) {
            connectInFlight = TW.handleConnect(lastSessionId, lastDcId)
                .catch((e: any) => { log.warn('[worker] connect failed:', e?.message || e); throw e; })
                .finally(() => { connectInFlight = null; });
        }
        await connectInFlight;
    }
}

let connectInFlight: Promise<void> | null = null;

function collectTransferables(result: any): ArrayBuffer[] {
    const out: ArrayBuffer[] = [];
    const seen = new Set<ArrayBuffer>();
    const push = (b: any) => {
        if (b instanceof ArrayBuffer && b.byteLength > 0 && !seen.has(b)) {
            seen.add(b);
            out.push(b);
        }
    };
    if (result) push(result.bytes);
    if (result && Array.isArray(result.results)) {
        for (const item of result.results) push(item && item.bytes);
    }
    return out;
}

async function handleMessage(msg: Record<string, any>): Promise<any> {
    const t0 = Date.now();
    log.debug('[worker] → ' + String(msg.type) + ' @' + String(t0 % 100000));
    try {
        const result = await _handleMessage(msg);
        log.debug('[worker] ← ' + String(msg.type) + ' OK (' + String(Date.now() - t0) + 'ms)');
        return result;
    } catch (e: any) {
        const message = e?.message ? String(e.message) : String(e);
        if (/EMOTICON_EMPTY|EMOTICON_INVALID/.test(message)) {
            log.debug('[worker] ← ' + String(msg.type) + ' benign ERROR (' + String(Date.now() - t0) + 'ms):', message);
        } else {
            log.warn('[worker] ← ' + String(msg.type) + ' ERROR (' + String(Date.now() - t0) + 'ms):', message);
        }
        throw e;
    }
}

async function _handleMessage(msg: Record<string, any>): Promise<any> {
    const skipConnect = msg.type === 'start' || msg.type === 'connect' || msg.type === 'disconnect' || msg.type === 'logout';
    if (!skipConnect && lastSessionId) {
        await ensureConnected();
    }
    switch (msg.type) {
        case 'start':
            try { TW.setApiCreds(msg.apiId, msg.apiHash); } catch {}
            return { type: 'started' };
        case 'connect':
            try { if (msg.apiId || msg.apiHash) TW.setApiCreds(msg.apiId, msg.apiHash); } catch {}
            lastSessionId = msg.sessionId;
            lastDcId = msg.dcId || 2;
            await ensureConnected();
            return { type: 'connected', authenticated: TW.isAuthenticated() };
        case 'sendCode':
            await ensureConnected();
            return { type: 'codeSent', ...(await TW.sendCode(msg.phoneNumber, msg.logoutTokens)) };
        case 'resendCode':
            await ensureConnected();
            return { type: 'codeSent', ...(await TW.resendCode(msg.phoneNumber, msg.phoneCodeHash, msg.reason)) };
        case 'importLoginToken':
            await ensureConnected();
            return { type: 'loginTokenResult', result: await TW.importLoginToken(msg.tokenHex, msg.dcId) };
        case 'signIn':
            await ensureConnected();
            await TW.signIn(msg.phoneNumber, msg.code);
            return { type: 'signedIn' };
        case 'checkPassword':
            await ensureConnected();
            await TW.checkPassword(msg.password);
            return { type: 'passwordOk' };
        case 'getAuthState': {
            const state = TW.getAuthState();
            return { type: 'authState', state };
        }
        case 'serverTime':
            return { type: 'serverTimeResult', ...TW.getServerTimeInfo() };
        case 'clearPendingAuth': {
            await TW.clearPendingAuth(msg.phoneNumber);
            return { type: 'cleared' };
        }
        case 'sendMessage': {
            const sendResult = await TW.sendMessage_({ message: msg.message, peer: msg.peer, entities: msg.entities, topMsgId: msg.topMsgId, replyToStoryId: msg.replyStoryId });
            return { type: 'messageSent', data: sendResult };
        }
        case 'sendMedia': {
            const mediaResult = await TW.sendMedia_({ peer: msg.peer, document: msg.document, sticker: msg.sticker, topMsgId: msg.topMsgId });
            return { type: 'messageSent', data: mediaResult };
        }
        case 'callRpc': {
            await ensureConnected();
            const result = await TW.callRpc(msg.methodName, msg.params || {});
            TW.registerStoriesPeerPhotos(result);
            return { type: 'rpcResult', result };
        }
        case 'getCustomEmojiDocs': {
            await ensureConnected();
            const docs = await TW.callRpc('messages.getCustomEmojiDocuments', {
                document_id: [BigInt(msg.documentId)],
            });
            return { type: 'customEmojiDocs', docs: Array.isArray(docs) ? docs : docs?.documents || [] };
        }
        case 'getDialogs': {
            const folderId = Number(msg.folderId) || 0;
            const limit = Number(msg.limit) || 100;
            const rawOffsetPeer = msg.offsetPeer;
            const normalizeLong = (v: any): bigint => {
                try { return BigInt(v ?? 0); } catch { return 0n; }
            };
            const offsetPeer = rawOffsetPeer && typeof rawOffsetPeer === 'object'
                ? rawOffsetPeer._ === 'inputPeerUser'
                    ? { _: 'inputPeerUser', user_id: normalizeLong(rawOffsetPeer.user_id), access_hash: normalizeLong(rawOffsetPeer.access_hash) }
                    : rawOffsetPeer._ === 'inputPeerChat'
                        ? { _: 'inputPeerChat', chat_id: normalizeLong(rawOffsetPeer.chat_id) }
                        : rawOffsetPeer._ === 'inputPeerChannel'
                            ? { _: 'inputPeerChannel', channel_id: normalizeLong(rawOffsetPeer.channel_id), access_hash: normalizeLong(rawOffsetPeer.access_hash) }
                            : { _: 'inputPeerEmpty' }
                : { _: 'inputPeerEmpty' };
            const params: Record<string, any> = {
                offset_date: Number(msg.offsetDate) || 0,
                offset_id: Number(msg.offsetId) || 0,
                offset_peer: offsetPeer,
                limit,
                hash: BigInt(0),
            };
            if (folderId > 0) params.folder_id = folderId;
            const dialogsResult = await TW.callRpc('messages.getDialogs', params);
            const processed = await TW.processDialogsResult(dialogsResult, { folderId, limit });
            return { type: 'dialogsResult', result: processed };
        }
        case 'getAllStories': {
            const storiesResult = await TW.callRpc('stories.getAllStories', msg.params || {});
            TW.registerStoriesPeerPhotos(storiesResult);
            return { type: 'allStoriesResult', result: storiesResult };
        }
        case 'warmDownloadDcs': {
            void TW.warmDownloadConnections(msg.dcIds || []);
            return { type: 'warmDownloadDcsResult' };
        }
        case 'getChangelogStories': {
            const changelogResult = await TW.getChangelogStories(msg.userId);
            return { type: 'changelogStoriesResult', result: changelogResult };
        }
        case 'getHistory': {
            const gPeer = await TW.resolvePeer(msg.peer);
            const offsetId = msg.offsetId || 0;
            const topMsgId = Number(msg.topMsgId) || 0;
            const historyResult = topMsgId > 0
                ? await TW.callRpc('messages.getReplies', {
                    peer: gPeer, msg_id: topMsgId, offset_id: offsetId, offset_date: 0,
                    add_offset: offsetId ? -1 : 0, limit: msg.limit || 50, max_id: 0, min_id: 0, hash: BigInt(0),
                })
                : await TW.callRpc('messages.getHistory', {
                    peer: gPeer, offset_id: offsetId, offset_date: 0,
                    add_offset: offsetId ? -1 : 0, limit: msg.limit || 50, max_id: 0, min_id: 0, hash: BigInt(0),
                });
            TW.registerStoriesPeerPhotos(historyResult);
            return { type: 'historyResult', result: historyResult };
        }
        case 'downloadFile': {
            const dfRange = typeof msg.limit === 'number' && msg.limit > 0
                ? { offset: typeof msg.offset === 'number' ? msg.offset : 0, limit: msg.limit }
                : undefined;
            const dfResult = await TW.enqueueDownload(msg.document, msg.photo, msg.priority || 0, undefined, undefined, undefined, undefined, undefined, dfRange);
            return { type: 'downloadFileResult', fileType: dfResult.type, bytes: dfResult.bytes, error: dfResult.error, cacheSource: dfResult.cacheSource };
        }
        case 'downloadFiles': {
            const docs = (msg.docs || []).map((d: any) => ({
                document: d.document,
                priority: d.priority,
                offset: d.offset,
                limit: d.limit,
            }));
            const results = await TW.downloadFiles_(docs);
            return { type: 'downloadFilesResult', results };
        }
        case 'requestPhotoDownload': {
            try {
                const result = await TW.requestPhotoDownload(msg.photo, msg.sizeType, msg.messageId, undefined, msg.priority);
                if (result) {
                    return { type: 'photoDownloadResult', bytes: result.bytes, mime: result.mime, sizeType: msg.sizeType, messageId: msg.messageId, cacheSource: result.cacheSource };
                }
                return { type: 'photoDownloadResult', photoUrl: null, sizeType: msg.sizeType, messageId: msg.messageId };
            } catch (e: any) {
                if (e.message?.includes('FILE_REFERENCE_EXPIRED')) {
                    return { type: 'photoDownloadResult', photoUrl: null, sizeType: msg.sizeType, messageId: msg.messageId, fileRefExpired: true, photo: msg.photo };
                }
                throw e;
            }
        }
        case 'batchCheckPhotoCache': {
            const cacheResult = await TW.batchCheckPhotoCache(msg.requests || []);
            return { type: 'batchCheckPhotoCacheResult', cacheResult };
        }
        case 'batchCheckDocumentCache': {
            const docResult = await TW.batchCheckDocumentCache(msg.documents || []);
            return { type: 'batchCheckDocumentCacheResult', docResult };
        }
        case 'cancelPhotoDownloads':
            TW.cancelPhotoDownloads();
            return { type: 'photoDownloadsCancelled' };
        case 'readHistory': {
            const rPeer = typeof TW.resolvePeer === 'function' ? await TW.resolvePeer(msg.peer) : msg.peer;
            if (rPeer?._ === 'inputPeerChannel') {
                await TW.callRpc('channels.readHistory', {
                    channel: { _: 'inputChannel', channel_id: rPeer.channel_id, access_hash: rPeer.access_hash },
                    max_id: msg.maxId || 0,
                });
            } else {
                await TW.callRpc('messages.readHistory', {
                    peer: rPeer, max_id: msg.maxId || 0,
                });
            }
            return { type: 'readHistoryResult' };
        }
        case 'disconnect':
            await TW.disconnect();
            return { type: 'disconnected' };
        case 'logout':
            await TW.logout();
            return { type: 'loggedOut' };
        default:
            throw new Error('Unknown message type: ' + msg.type);
    }
}
