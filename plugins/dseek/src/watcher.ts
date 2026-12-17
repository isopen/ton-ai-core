import { closeSync, openSync, readdirSync, readSync, statSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { zstdDecompressSync } from 'node:zlib';
import type { ContextSnapshot, SessionEvent } from '@ton-ai/opencode';
import {
    asRecord,
    createDseekProjectionCursor,
    dseekProjectEvent,
    errorMessage,
    stringValue,
    usageSnapshot,
} from './projection.js';
import type { DseekTranscriptFileState } from './types.js';

const MAX_SESSION_FILE_BYTES = 16 * 1024 * 1024;
const MAX_PROJECT_DIRS = 200;
const MAX_SESSION_DIRS = 400;
const ZSTD_MAGIC = 0xfd2fb528;

export interface DseekTranscriptDelivery {
    sessionId: string;
    path: string;
    directory: string;
    model: string;
    title: string;
    started: boolean;
    events: SessionEvent[];
    usage?: ContextSnapshot;
    at: number;
    parentId?: string;
    subagent?: boolean;
}

export interface DseekTranscriptWatcherStatus {
    mode: 'poll';
    lastTickAt: number;
    lastWatchAt: number;
    watchError: string | null;
    files: number;
    pendingFiles: number;
    deliveryLagMs: number;
}

export interface DseekTranscriptStore {
    get(path: string): DseekTranscriptFileState | undefined;
    set(path: string, state: DseekTranscriptFileState): void;
    save(): void;
}

export interface DseekTranscriptWatcherOptions {
    sessionsDir: string;
    root: string;
    pollMs: number;
    watchAll: boolean;
    backfillMinutes: number;
    store: DseekTranscriptStore;
    isOwned: (sessionId: string) => boolean;
    isIgnored: (sessionId: string) => boolean;
    deliver: (delivery: DseekTranscriptDelivery) => Promise<void>;
    warn?: (message: string) => void;
}

function withinRoot(cwd: string, root: string): boolean {
    if (!root) return true;
    const target = resolve(cwd);
    const base = resolve(root);
    return target === base || target.startsWith(base.endsWith(sep) ? base : `${base}${sep}`);
}

function zstdFrameEnd(buffer: Buffer, offset: number): number | null {
    if (offset + 4 > buffer.length) return null;
    const magic = buffer.readUInt32LE(offset);
    if ((magic & 0xfffffff0) === 0x184d2a50) {
        if (offset + 8 > buffer.length) return null;
        const size = buffer.readUInt32LE(offset + 4);
        const end = offset + 8 + size;
        return end <= buffer.length ? end : null;
    }
    if (magic !== ZSTD_MAGIC) return null;
    let pos = offset + 4;
    if (pos >= buffer.length) return null;
    const fhd = buffer[pos];
    pos += 1;
    const fcsFlag = fhd >> 6;
    const singleSegment = (fhd >> 5) & 1;
    const checksumFlag = (fhd >> 2) & 1;
    const dictIdFlag = fhd & 3;
    if (!singleSegment) pos += 1;
    pos += [0, 1, 2, 4][dictIdFlag] ?? 0;
    if (fcsFlag === 0) {
        if (singleSegment) pos += 1;
    } else {
        pos += [0, 2, 4, 8][fcsFlag] ?? 0;
    }
    if (pos > buffer.length) return null;
    while (true) {
        if (pos + 3 > buffer.length) return null;
        const header = buffer[pos] | (buffer[pos + 1] << 8) | (buffer[pos + 2] << 16);
        pos += 3;
        const last = header & 1;
        const type = (header >> 1) & 3;
        const size = header >>> 3;
        if (type === 1) pos += 1;
        else if (type === 0 || type === 2) pos += size;
        else return null;
        if (pos > buffer.length) return null;
        if (last) break;
    }
    if (checksumFlag) pos += 4;
    return pos <= buffer.length ? pos : null;
}

export function decodeDseekSessionFile(buffer: Buffer, compressed: boolean): Buffer | null {
    if (!compressed) return buffer;
    const chunks: Buffer[] = [];
    let offset = 0;
    while (offset < buffer.length) {
        const end = zstdFrameEnd(buffer, offset);
        if (end === null) return null;
        if (end <= offset) return null;
        const frame = buffer.subarray(offset, end);
        const magic = frame.length >= 4 ? frame.readUInt32LE(0) : 0;
        if (magic === ZSTD_MAGIC) {
            chunks.push(zstdDecompressSync(frame));
        }
        offset = end;
    }
    return Buffer.concat(chunks);
}

function readBounded(path: string, size: number): Buffer | null {
    if (size <= 0 || size > MAX_SESSION_FILE_BYTES) return null;
    const fd = openSync(path, 'r');
    try {
        const buffer = Buffer.alloc(size);
        let read = 0;
        while (read < size) {
            const chunk = readSync(fd, buffer, read, size - read, read);
            if (chunk <= 0) break;
            read += chunk;
        }
        return read === size ? buffer : buffer.subarray(0, read);
    } finally {
        closeSync(fd);
    }
}

function sessionFileScore(name: string): number | null {
    const match = /^session(?:\.v(\d+))?\.jsonl(\.zstd)?$/.exec(name);
    if (!match) return null;
    const version = match[1] === undefined ? 0 : Number(match[1]);
    return Number.isFinite(version) ? version : null;
}

function findSessionFile(dir: string): string | null {
    let names: string[];
    try {
        names = readdirSync(dir);
    } catch {
        return null;
    }
    let best: { path: string; score: number; compressed: boolean } | null = null;
    for (const name of names) {
        const score = sessionFileScore(name);
        if (score === null) continue;
        const compressed = name.endsWith('.zstd');
        if (!best || score > best.score || (score === best.score && compressed && !best.compressed)) {
            best = { path: join(dir, name), score, compressed };
        }
    }
    return best?.path ?? null;
}

export class DseekTranscriptWatcher {
    private readonly options: DseekTranscriptWatcherOptions;
    private readonly startedAt = Date.now();
    private timer: ReturnType<typeof setInterval> | null = null;
    private running = false;
    private lastTickAt = 0;
    private lastWatchAt = 0;
    private lastError: string | null = null;
    private files = 0;
    private pendingFiles = 0;
    private lastWarn = '';

    constructor(options: DseekTranscriptWatcherOptions) {
        this.options = options;
    }

    start(): void {
        if (this.timer) return;
        this.timer = setInterval(() => {
            void this.tick();
        }, this.options.pollMs);
        this.timer.unref?.();
        void this.tick();
    }

    stop(): void {
        if (this.timer) clearInterval(this.timer);
        this.timer = null;
    }

    status(): DseekTranscriptWatcherStatus {
        return {
            mode: 'poll',
            lastTickAt: this.lastTickAt,
            lastWatchAt: this.lastWatchAt,
            watchError: this.lastError,
            files: this.files,
            pendingFiles: this.pendingFiles,
            deliveryLagMs: this.lastTickAt > 0 ? Math.max(0, Date.now() - this.lastTickAt) : 0,
        };
    }

    async tick(): Promise<void> {
        if (this.running) return;
        this.running = true;
        const started = Date.now();
        let changed = false;
        let scanned = 0;
        let changedFiles = 0;
        try {
            const found = this.scanFiles();
            this.files = found.length;
            for (const filePath of found) {
                if (++scanned > MAX_SESSION_DIRS) break;
                try {
                    const updated = await this.processFile(filePath);
                    if (updated.changed) changed = true;
                    if (updated.changed) changedFiles += 1;
                } catch (error) {
                    this.noteError(errorMessage(error));
                }
            }
            this.pendingFiles = 0;
        } catch (error) {
            this.noteError(errorMessage(error));
        } finally {
            this.lastTickAt = Date.now();
            this.lastWatchAt = started;
            this.running = false;
            if (changed) this.options.store.save();
            if (changedFiles > 0) this.lastError = null;
        }
    }

    private noteError(message: string): void {
        this.lastError = message;
        if (message === this.lastWarn) return;
        this.lastWarn = message;
        this.options.warn?.(`dseek transcript watch failed: ${message}`);
    }

    private scanFiles(): string[] {
        let projects: string[];
        try {
            projects = readdirSync(this.options.sessionsDir);
        } catch {
            return [];
        }
        const files: string[] = [];
        let projectCount = 0;
        for (const project of projects) {
            if (++projectCount > MAX_PROJECT_DIRS) break;
            if (project.includes('/') || project.includes('\\') || project === '.' || project === '..') continue;
            const projectPath = join(this.options.sessionsDir, project);
            let sessions: string[];
            try {
                sessions = readdirSync(projectPath);
            } catch {
                continue;
            }
            for (const session of sessions) {
                if (session === '.' || session === '..') continue;
                const dir = join(projectPath, session);
                let isDirectory = false;
                try {
                    isDirectory = statSync(dir).isDirectory();
                } catch {
                    isDirectory = false;
                }
                if (!isDirectory) continue;
                const file = findSessionFile(dir);
                if (file) files.push(file);
            }
        }
        return files;
    }

    private async processFile(filePath: string): Promise<{ changed: boolean }> {
        let stat;
        try {
            stat = statSync(filePath);
        } catch {
            return { changed: false };
        }
        if (!stat.isFile()) return { changed: false };
        const previous = this.options.store.get(filePath);
        if (previous && previous.ino === stat.ino && previous.size === stat.size && previous.mtimeMs === stat.mtimeMs) {
            if (Date.now() - previous.lastSeenAt > 5000) {
                this.options.store.set(filePath, { ...previous, lastSeenAt: Date.now() });
                return { changed: true };
            }
            return { changed: false };
        }
        if (stat.size > MAX_SESSION_FILE_BYTES) {
            this.noteError(`session file too large: ${filePath}`);
            return { changed: false };
        }
        const buffer = readBounded(filePath, stat.size);
        if (!buffer) return { changed: false };
        const decoded = decodeDseekSessionFile(buffer, filePath.endsWith('.zstd'));
        if (!decoded) {
            this.pendingFiles += 1;
            return { changed: false };
        }
        const lines = decoded.toString('utf-8').split(/\r?\n/).filter((line) => line.trim().length > 0);
        if (lines.length === 0) return { changed: false };
        let header: Record<string, unknown>;
        try {
            header = asRecord(JSON.parse(lines[0]));
        } catch {
            return { changed: false };
        }
        if (stringValue(header.type) !== 'session') return { changed: false };
        const sessionId = stringValue(header.id).trim();
        if (!sessionId) return { changed: false };
        if (this.options.isOwned(sessionId) || this.options.isIgnored(sessionId)) return { changed: false };
        const directory = stringValue(header.cwd).trim();
        if (!this.options.watchAll && directory && !withinRoot(directory, this.options.root)) return { changed: false };
        const parentId = stringValue(header.parentSession).trim();
        const subagent = stringValue(header.origin) === 'subagent' || parentId.length > 0;
        const createdAt = typeof header.createdAt === 'number' && Number.isFinite(header.createdAt)
            ? Math.floor(header.createdAt)
            : stat.mtimeMs;
        const events: Array<Record<string, unknown>> = [];
        for (const line of lines.slice(1)) {
            try {
                const parsed = asRecord(JSON.parse(line));
                if (stringValue(parsed.type)) events.push(parsed);
            } catch {
                continue;
            }
        }
        let maxSeq = previous?.lastSeq ?? 0;
        for (const event of events) {
            if (typeof event.seq === 'number' && Number.isFinite(event.seq)) {
                maxSeq = Math.max(maxSeq, Math.floor(event.seq));
            }
        }
        const fresh = !previous;
        const historical = fresh && this.options.backfillMinutes <= 0 && stat.mtimeMs < this.startedAt;
        const cutoff = this.options.backfillMinutes > 0
            ? Date.now() - this.options.backfillMinutes * 60000
            : 0;
        const baseSeq = fresh && this.options.backfillMinutes <= 0 ? maxSeq : previous?.lastSeq ?? 0;
        const cursor = createDseekProjectionCursor();
        const delivered: SessionEvent[] = [];
        let lastActivity = previous?.lastActivity ?? createdAt;
        let usage: ContextSnapshot | undefined = previous?.usage;
        let model = previous?.model ?? '';
        let title = previous?.title ?? '';
        let lastSeq = baseSeq;
        let endedAt = previous?.endedAt;
        for (const event of events) {
            const seq = typeof event.seq === 'number' && Number.isFinite(event.seq) ? Math.floor(event.seq) : 0;
            const time = typeof event.time === 'number' && Number.isFinite(event.time) && event.time > 0
                ? Math.floor(event.time)
                : lastActivity;
            if (time > lastActivity) lastActivity = time;
            const projected = dseekProjectEvent(event, cursor);
            if (projected.usage) usage = projected.usage;
            if (projected.model) model = projected.model;
            if (projected.title) title = projected.title;
            if (projected.terminal) endedAt = time;
            if (seq <= baseSeq) continue;
            if (seq > lastSeq) lastSeq = seq;
            if (fresh && this.options.backfillMinutes > 0 && time < cutoff) continue;
            for (const entry of projected.entries) delivered.push(entry);
        }
        const modelText = model;
        const titleText = title || (subagent ? `Subagent ${sessionId.slice(-8)}` : `DeepSeek ${sessionId.slice(-8)}`);
        const nextState: DseekTranscriptFileState = {
            path: filePath,
            sessionId,
            size: stat.size,
            mtimeMs: stat.mtimeMs,
            ino: stat.ino,
            lastSeq,
            lastSeenAt: Date.now(),
            lastActivity,
            ...(directory ? { directory } : {}),
            ...(titleText ? { title: titleText } : {}),
            ...(modelText ? { model: modelText } : {}),
            ...(parentId ? { parentId } : {}),
            ...(subagent ? { subagent: true } : {}),
            ...(usage ? { usage } : {}),
            ...(endedAt !== undefined ? { endedAt } : {}),
        };
        this.options.store.set(filePath, nextState);
        if (historical) return { changed: true };
        const metaChanged = !previous
            || previous.title !== nextState.title
            || previous.model !== nextState.model
            || JSON.stringify(previous.usage ?? null) !== JSON.stringify(nextState.usage ?? null)
            || previous.lastActivity !== nextState.lastActivity
            || previous.parentId !== nextState.parentId;
        if (delivered.length > 0 || metaChanged) {
            await this.options.deliver({
                sessionId,
                path: filePath,
                directory: directory || process.cwd(),
                model: modelText,
                title: titleText,
                started: true,
                events: delivered,
                ...(usage ? { usage } : {}),
                at: lastActivity || Date.now(),
                ...(parentId ? { parentId } : {}),
                ...(subagent ? { subagent: true } : {}),
            });
        }
        return { changed: true };
    }
}
