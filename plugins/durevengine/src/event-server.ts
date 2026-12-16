import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import type { BackendServerEvent } from './backend-types';

const EVENT_PATH = '/api/event';
const EVENT_PROTOCOL = 'http';
const KEEPALIVE_MS = 15000;
const MAX_CLIENT_BUFFER_BYTES = 4 * 1024 * 1024;
const DEFAULT_MAX_CLIENTS = 64;
const HISTORY_LIMIT = 2000;

export function normalizeEventHost(value: unknown): string {
    if (typeof value !== 'string') return '127.0.0.1';
    const trimmed = value.trim();
    return trimmed || '127.0.0.1';
}

export function normalizeEventPort(value: unknown): number {
    const parsed = typeof value === 'number' ? value : Number(value);
    return Number.isInteger(parsed) && parsed >= 0 && parsed <= 65535 ? parsed : 0;
}

export function normalizeEventToken(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
}

export function normalizeEventMaxClients(value: unknown): number {
    const parsed = typeof value === 'number' ? value : Number(value);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 10000) return DEFAULT_MAX_CLIENTS;
    return parsed;
}

export function isLoopbackEventHost(host: string): boolean {
    const normalized = host.trim().toLowerCase().replace(/^\[|\]$/g, '');
    return normalized === 'localhost'
        || normalized === '127.0.0.1'
        || normalized === '::1'
        || normalized === '0:0:0:0:0:0:0:1';
}

function tokensEqual(left: string, right: string): boolean {
    const a = Buffer.from(left);
    const b = Buffer.from(right);
    if (a.length !== b.length) return false;
    return timingSafeEqual(a, b);
}

function eventSessionId(event: BackendServerEvent): string | null {
    const candidates = [event?.properties?.sessionID, event?.sessionID, event?.data?.sessionID];
    for (const candidate of candidates) {
        if (typeof candidate === 'string' && candidate.length > 0) return candidate;
    }
    return null;
}

interface EventClient {
    response: ServerResponse;
    sessionFilter: string | null;
}

interface BufferedEvent {
    seq: number;
    id: string;
    payload: string;
    sessionId: string | null;
}

function advertiseHost(host: string): string {
    if (host === '0.0.0.0') return '127.0.0.1';
    if (host === '::' || host === '[::]') return '::1';
    return host.replace(/^\[|\]$/g, '');
}

function formatHost(host: string): string {
    return host.includes(':') ? `[${host}]` : host;
}

export class DurevEventServer {
    private server: Server | null = null;
    private starting: Promise<string | null> | null = null;
    private clients = new Map<ServerResponse, EventClient>();
    private keepalive: ReturnType<typeof setInterval> | null = null;
    private url: string | null = null;
    private error: string | null = null;
    private token = '';
    private maxClients = DEFAULT_MAX_CLIENTS;
    private historyLimit = HISTORY_LIMIT;
    private epoch = randomUUID().replace(/-/g, '').slice(0, 8);
    private nextEventId = 1;
    private history: BufferedEvent[] = [];

    get streamUrl(): string | null {
        return this.url;
    }

    get clientCount(): number {
        return this.clients.size;
    }

    lastError(): string | null {
        return this.error;
    }

    async start(options: {
        host?: unknown;
        port?: unknown;
        token?: unknown;
        maxClients?: unknown;
        historyLimit?: unknown;
    } = {}): Promise<string | null> {
        if (this.url) return this.url;
        if (this.starting) return this.starting;
        const host = normalizeEventHost(options.host);
        const port = normalizeEventPort(options.port);
        const token = normalizeEventToken(options.token);
        const maxClients = normalizeEventMaxClients(options.maxClients);
        const historyLimit = Number(options.historyLimit);
        if (!isLoopbackEventHost(host) && !token) {
            this.error = 'event server refuses a non-loopback host without a token';
            return null;
        }
        this.token = token;
        this.maxClients = maxClients;
        this.historyLimit = Number.isInteger(historyLimit) && historyLimit >= 1 && historyLimit <= 100000
            ? historyLimit
            : HISTORY_LIMIT;
        this.epoch = randomUUID().replace(/-/g, '').slice(0, 8);
        this.nextEventId = 1;
        this.history = [];
        this.starting = this.listen(host, port);
        try {
            return await this.starting;
        } finally {
            this.starting = null;
        }
    }

    private listen(host: string, port: number): Promise<string | null> {
        return new Promise((resolve) => {
            const server = createServer((req, res) => this.handleRequest(req, res));
            let settled = false;
            const finish = (value: string | null): void => {
                if (settled) return;
                settled = true;
                resolve(value);
            };
            server.on('error', (error) => {
                this.error = error instanceof Error ? error.message : String(error);
                if (this.server === server) {
                    this.server = null;
                    this.url = null;
                }
                finish(null);
            });
            server.listen(port, host, () => {
                const address = server.address();
                if (!address || typeof address === 'string') {
                    this.error = 'event server has no address';
                    try {
                        server.close();
                    } catch {
                    }
                    finish(null);
                    return;
                }
                this.error = null;
                this.server = server;
                this.url = `${EVENT_PROTOCOL}://${formatHost(advertiseHost(host))}:${address.port}${EVENT_PATH}`;
                finish(this.url);
            });
        });
    }

    async stop(): Promise<void> {
        if (this.starting) {
            try {
                await this.starting;
            } catch {
            }
        }
        this.clearKeepalive();
        for (const client of [...this.clients.values()]) {
            try {
                client.response.end();
            } catch {
                try {
                    client.response.destroy();
                } catch {
                }
            }
        }
        this.clients.clear();
        this.token = '';
        this.nextEventId = 1;
        this.history = [];
        const server = this.server;
        this.server = null;
        this.url = null;
        if (!server) return;
        await new Promise<void>((resolve) => {
            try {
                server.close(() => resolve());
            } catch {
                resolve();
                return;
            }
            server.closeIdleConnections?.();
        });
    }

    publish(event: BackendServerEvent): void {
        const seq = this.nextEventId;
        this.nextEventId += 1;
        const id = `${this.epoch}-${seq}`;
        const payload = `id: ${id}\ndata: ${JSON.stringify(event)}\n\n`;
        const sessionId = eventSessionId(event);
        this.history.push({ seq, id, payload, sessionId });
        if (this.history.length > this.historyLimit) this.history.splice(0, this.history.length - this.historyLimit);
        if (this.clients.size === 0) return;
        for (const client of [...this.clients.values()]) {
            const response = client.response;
            if (client.sessionFilter && client.sessionFilter !== sessionId) continue;
            if (response.destroyed || response.writableEnded) {
                this.removeClient(response);
                continue;
            }
            if (response.writableLength > MAX_CLIENT_BUFFER_BYTES) {
                this.removeClient(response);
                try {
                    response.destroy();
                } catch {
                }
                continue;
            }
            try {
                response.write(payload);
            } catch {
                this.removeClient(response);
                try {
                    response.destroy();
                } catch {
                }
            }
        }
    }

    private parseLastEventId(value: string): { epoch: string; seq: number } | null {
        if (value.trim() === '0') return { epoch: this.epoch, seq: 0 };
        const match = /^([0-9a-f]{8})-(\d+)$/i.exec(value.trim());
        if (!match) return null;
        const seq = Number(match[2]);
        if (!Number.isSafeInteger(seq) || seq < 0) return null;
        return { epoch: match[1].toLowerCase(), seq };
    }

    private authorized(req: IncomingMessage, url: URL): boolean {
        if (!this.token) return true;
        const header = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
        const bearer = header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : '';
        const explicit = typeof req.headers['x-durevengine-token'] === 'string'
            ? req.headers['x-durevengine-token']
            : '';
        const query = url.searchParams.get('token') || '';
        return [bearer, explicit, query].some((candidate) => candidate.length > 0 && tokensEqual(candidate, this.token));
    }

    private handleRequest(req: IncomingMessage, res: ServerResponse): void {
        let url: URL;
        try {
            url = new URL(req.url || '/', `${EVENT_PROTOCOL}://localhost`);
        } catch {
            res.statusCode = 404;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify({ error: 'not found' }));
            return;
        }
        if (url.pathname !== EVENT_PATH) {
            res.statusCode = 404;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify({ error: 'not found' }));
            return;
        }
        if (req.method !== 'GET') {
            res.statusCode = 405;
            res.setHeader('Allow', 'GET');
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify({ error: 'method not allowed' }));
            return;
        }
        if (!this.authorized(req, url)) {
            res.statusCode = 401;
            res.setHeader('WWW-Authenticate', 'Bearer');
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify({ error: 'unauthorized' }));
            return;
        }
        if (this.clients.size >= this.maxClients) {
            res.statusCode = 503;
            res.setHeader('Retry-After', '5');
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify({ error: 'too many clients' }));
            return;
        }
        const sessionFilter = url.searchParams.get('sessionID') || null;
        const rawLastId = typeof req.headers['last-event-id'] === 'string'
            ? req.headers['last-event-id']
            : url.searchParams.get('lastEventID') || '';
        let replay: BufferedEvent[] = [];
        let resyncReason: 'epoch' | 'gap' | null = null;
        if (rawLastId.trim()) {
            const parsed = this.parseLastEventId(rawLastId);
            if (!parsed || parsed.epoch !== this.epoch) {
                resyncReason = 'epoch';
            } else {
                const newest = this.nextEventId - 1;
                const oldest = this.history[0]?.seq ?? 0;
                if (parsed.seq > newest) {
                    resyncReason = 'epoch';
                } else if (parsed.seq > 0 && oldest > 0 && parsed.seq < oldest - 1) {
                    resyncReason = 'gap';
                } else {
                    replay = this.history.filter((entry) =>
                        (parsed.seq === 0 || entry.seq > parsed.seq)
                        && (!sessionFilter || entry.sessionId === sessionFilter));
                }
            }
        }
        const headers: Record<string, string> = {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache, no-transform',
            Connection: 'keep-alive',
            'X-Accel-Buffering': 'no',
            'X-DurevEngine-Epoch': this.epoch,
            'X-DurevEngine-Replay-Count': String(resyncReason ? 0 : replay.length),
        };
        if (resyncReason) headers['X-DurevEngine-Resync'] = resyncReason;
        res.writeHead(200, headers);
        res.write(': connected\n\n');
        if (resyncReason) {
            const latestSeq = Math.max(0, this.nextEventId - 1);
            const resyncPayload = {
                type: 'durevengine.resync',
                properties: { reason: resyncReason, epoch: this.epoch },
            };
            try {
                res.write(`id: ${this.epoch}-${latestSeq}\ndata: ${JSON.stringify(resyncPayload)}\n\n`);
            } catch {
                res.destroy();
                return;
            }
        } else {
            for (const entry of replay) {
                try {
                    res.write(entry.payload);
                } catch {
                    res.destroy();
                    return;
                }
            }
        }
        this.clients.set(res, { response: res, sessionFilter });
        this.ensureKeepalive();
        const remove = (): void => {
            this.removeClient(res);
        };
        req.on('close', remove);
        res.on('close', remove);
        res.on('error', () => {
            remove();
            try {
                res.destroy();
            } catch {
            }
        });
    }

    private removeClient(client: ServerResponse): void {
        this.clients.delete(client);
        if (this.clients.size === 0) this.clearKeepalive();
    }

    private ensureKeepalive(): void {
        if (this.keepalive) return;
        this.keepalive = setInterval(() => {
            for (const client of [...this.clients.values()]) {
                const response = client.response;
                if (response.destroyed || response.writableEnded) {
                    this.removeClient(response);
                    continue;
                }
                try {
                    response.write(': ping\n\n');
                } catch {
                    this.removeClient(response);
                    try {
                        response.destroy();
                    } catch {
                    }
                }
            }
        }, KEEPALIVE_MS);
        this.keepalive.unref?.();
    }

    private clearKeepalive(): void {
        if (!this.keepalive) return;
        clearInterval(this.keepalive);
        this.keepalive = null;
    }
}
