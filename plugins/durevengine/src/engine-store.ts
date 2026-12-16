import * as fs from 'fs';
import * as path from 'path';
import { BackendHistoryMessage, BackendRadarEvent, BackendSessionEvent, BackendSessionRow } from './backend-types';

interface StoredSession extends BackendSessionRow {
    history: BackendHistoryMessage[];
    messages: string[];
    agent_rules: Array<{ permission: string; pattern: string; action: string }>;
}

interface EngineState {
    version: number;
    next: number;
    sessions: StoredSession[];
    events: Record<string, BackendSessionEvent[]>;
}

interface SqliteStatement {
    run(...params: unknown[]): unknown;
    get(...params: unknown[]): Record<string, unknown> | undefined;
    all(...params: unknown[]): Array<Record<string, unknown>>;
}

interface SqliteDatabase {
    exec(sql: string): void;
    prepare(sql: string): SqliteStatement;
    close(): void;
}

interface LegacyLoad {
    state: EngineState;
    skippedJournalLines: number;
}

export interface EngineStoreRecoveryInfo {
    driver: 'sqlite';
    schemaVersion: number;
    migratedFrom: string | null;
    recoveredFrom: string | null;
    corruptFiles: string[];
    skippedJournalLines: number;
    lastWriteError: string | null;
}

const MAX_HISTORY = 24;
const MAX_EVENTS = 1200;
const JOURNAL_COMPACT_THRESHOLD = MAX_EVENTS * 2;
const FLUSH_INTERVAL_MS = 5000;
const SAVE_DEBOUNCE_MS = 1000;
const BACKUP_INTERVAL_MS = 60_000;
const SCHEMA_VERSION = 3;
const SQLITE_HEADER = 'SQLite format 3\u0000';
const SESSION_COLUMNS = [
    'id',
    'title',
    'directory',
    'agent',
    'model',
    'parent_id',
    'time_created',
    'time_updated',
    'cost',
    'tokens_input',
    'tokens_output',
    'tokens_reasoning',
    'history',
    'messages',
    'agent_rules',
];
const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    directory TEXT NOT NULL,
    agent TEXT NOT NULL,
    model TEXT NOT NULL,
    parent_id TEXT,
    time_created INTEGER NOT NULL,
    time_updated INTEGER NOT NULL,
    cost REAL NOT NULL,
    tokens_input INTEGER NOT NULL,
    tokens_output INTEGER NOT NULL,
    tokens_reasoning INTEGER NOT NULL,
    history TEXT NOT NULL,
    messages TEXT NOT NULL,
    agent_rules TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS events (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT NOT NULL,
    key TEXT NOT NULL,
    event TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_events_session_seq ON events(session_id, seq);
`;

const liveStores = new Set<WeakRef<EngineStore>>();
let exitHookInstalled = false;

function installExitHook(): void {
    if (exitHookInstalled) return;
    exitHookInstalled = true;
    process.once('exit', () => {
        for (const ref of liveStores) {
            const store = ref.deref();
            if (store) store.flushIfDirty();
            else liveStores.delete(ref);
        }
    });
}

function openSqlite(file: string): SqliteDatabase {
    const { DatabaseSync } = require('node:sqlite') as {
        DatabaseSync: new (name: string, options?: Record<string, unknown>) => unknown;
    };
    return new DatabaseSync(file) as SqliteDatabase;
}

function parseJson<T>(value: unknown, fallback: T): T {
    if (typeof value !== 'string' || !value) return fallback;
    try {
        return JSON.parse(value) as T;
    } catch {
        return fallback;
    }
}

function normalizeSession(session: StoredSession): StoredSession {
    return {
        ...session,
        title: typeof session.title === 'string' ? session.title : '',
        directory: typeof session.directory === 'string' ? session.directory : '',
        agent: typeof session.agent === 'string' && session.agent.length > 0 ? session.agent : 'build',
        model: typeof session.model === 'string' ? session.model : '',
        parent_id: typeof session.parent_id === 'string' ? session.parent_id : null,
        time_created: Number.isFinite(session.time_created) ? session.time_created : Date.now(),
        time_updated: Number.isFinite(session.time_updated) ? session.time_updated : Date.now(),
        cost: Number.isFinite(session.cost) ? session.cost : 0,
        tokens_input: Number.isFinite(session.tokens_input) ? session.tokens_input : 0,
        tokens_output: Number.isFinite(session.tokens_output) ? session.tokens_output : 0,
        tokens_reasoning: Number.isFinite(session.tokens_reasoning) ? session.tokens_reasoning : 0,
        history: Array.isArray(session.history) ? session.history.slice(-MAX_HISTORY) : [],
        messages: Array.isArray(session.messages) ? session.messages.filter((item) => typeof item === 'string') : [],
        agent_rules: Array.isArray(session.agent_rules)
            ? session.agent_rules.filter((rule) => !!rule && typeof rule === 'object')
            : [],
    };
}

function validateEvents(entries: unknown): BackendSessionEvent[] {
    if (!Array.isArray(entries)) return [];
    return entries.filter((entry): entry is BackendSessionEvent =>
        !!entry && typeof entry === 'object'
        && typeof (entry as BackendSessionEvent).key === 'string'
        && !!(entry as BackendSessionEvent).event);
}

export class EngineStore {
    private readonly file: string;
    private state: EngineState;
    private db: SqliteDatabase | null = null;
    private saveTimer: ReturnType<typeof setTimeout> | null = null;
    private flushTimer: ReturnType<typeof setInterval> | null = null;
    private dirty = false;
    private closed = false;
    private lastError: string | null = null;
    private lastBackupAt = 0;
    private dirtySessions = new Set<string>();
    private deletedSessions = new Set<string>();
    private pendingEventAppends = new Map<string, BackendSessionEvent[]>();
    private dirtyEventRewrite = new Set<string>();
    private eventCounts = new Map<string, number>();
    private migratedFrom: string | null = null;
    private recoveredFrom: string | null = null;
    private corruptFiles: string[] = [];
    private skippedJournalLines = 0;

    constructor(file: string) {
        this.file = file;
        this.state = { version: SCHEMA_VERSION, next: 1, sessions: [], events: {} };
        this.load();
        liveStores.add(new WeakRef(this));
        installExitHook();
        this.flushTimer = setInterval(() => this.flushIfDirty(), FLUSH_INTERVAL_MS);
        this.flushTimer.unref?.();
    }

    private backupFile(): string {
        return `${this.file}.bak`;
    }

    private journalDir(): string {
        return `${this.file}.events`;
    }

    private journalPath(sessionId: string): string {
        return path.join(this.journalDir(), `${encodeURIComponent(sessionId)}.jsonl`);
    }

    private isSqliteFile(file: string): boolean {
        try {
            const fd = fs.openSync(file, 'r');
            try {
                const buffer = Buffer.alloc(16);
                const read = fs.readSync(fd, buffer, 0, 16, 0);
                return read === 16 && buffer.toString('latin1') === SQLITE_HEADER;
            } finally {
                fs.closeSync(fd);
            }
        } catch {
            return false;
        }
    }

    private removeSidecars(file: string): void {
        for (const suffix of ['-wal', '-shm']) {
            try {
                fs.unlinkSync(`${file}${suffix}`);
            } catch {
            }
        }
    }

    private quarantine(file: string): void {
        try {
            if (!fs.existsSync(file)) return;
            const target = `${file}.corrupt-${Date.now()}`;
            fs.renameSync(file, target);
            this.corruptFiles.push(target);
        } catch {
        }
        this.removeSidecars(file);
    }

    private load(): void {
        try {
            fs.mkdirSync(path.dirname(this.file), { recursive: true });
        } catch {
        }
        if (fs.existsSync(this.file)) {
            if (this.isSqliteFile(this.file)) {
                if (this.tryOpenSqlite(this.file)) return;
                this.quarantine(this.file);
                if (!this.recoveredFrom) this.recoveredFrom = 'backup';
            } else {
                const legacy = this.readLegacyState(this.file);
                if (legacy) {
                    this.migrateLegacy(legacy, this.file);
                    return;
                }
                this.quarantine(this.file);
                if (!this.recoveredFrom) this.recoveredFrom = 'backup';
            }
        }
        const backup = this.backupFile();
        if (fs.existsSync(backup)) {
            if (this.isSqliteFile(backup)) {
                try {
                    this.removeSidecars(this.file);
                    fs.copyFileSync(backup, this.file);
                    if (this.tryOpenSqlite(this.file)) {
                        if (!this.recoveredFrom) this.recoveredFrom = 'backup';
                        return;
                    }
                } catch {
                }
                try {
                    fs.unlinkSync(this.file);
                } catch {
                }
                this.removeSidecars(this.file);
            } else {
                const legacy = this.readLegacyState(backup);
                if (legacy) {
                    try {
                        if (fs.existsSync(this.file)) fs.unlinkSync(this.file);
                    } catch {
                    }
                    this.removeSidecars(this.file);
                    this.migrateLegacy(legacy, backup);
                    return;
                }
            }
        }
        const journals = this.readLegacyJournals();
        if (journals) {
            try {
                if (fs.existsSync(this.file)) fs.unlinkSync(this.file);
            } catch {
            }
            this.removeSidecars(this.file);
            this.migrateLegacy(journals, this.journalDir());
            return;
        }
        this.freshDatabase();
    }

    private readLegacyJournals(): LegacyLoad | null {
        const dir = this.journalDir();
        let names: string[];
        try {
            names = fs.readdirSync(dir).filter((name) => name.endsWith('.jsonl'));
        } catch {
            return null;
        }
        if (names.length === 0) return null;
        const sessions: StoredSession[] = [];
        const events: Record<string, BackendSessionEvent[]> = {};
        let skippedJournalLines = 0;
        const now = Date.now();
        for (const name of names) {
            let sessionId: string;
            try {
                sessionId = decodeURIComponent(name.slice(0, -'.jsonl'.length));
            } catch {
                sessionId = name.slice(0, -'.jsonl'.length);
            }
            if (!sessionId) continue;
            const file = path.join(dir, name);
            let mtime = now;
            try {
                mtime = fs.statSync(file).mtimeMs || now;
            } catch {
            }
            sessions.push(normalizeSession({
                id: sessionId,
                title: '',
                directory: '',
                agent: 'build',
                model: '',
                parent_id: null,
                time_created: mtime,
                time_updated: mtime,
                cost: 0,
                tokens_input: 0,
                tokens_output: 0,
                tokens_reasoning: 0,
                history: [],
                messages: [],
                agent_rules: [],
            }));
            try {
                const lines = fs.readFileSync(file, 'utf8').split('\n').filter((line) => line.trim() !== '');
                const entries: BackendSessionEvent[] = [];
                for (const line of lines) {
                    try {
                        const parsed = JSON.parse(line) as BackendSessionEvent;
                        if (parsed && typeof parsed.key === 'string' && parsed.event) entries.push(parsed);
                        else skippedJournalLines += 1;
                    } catch {
                        skippedJournalLines += 1;
                    }
                }
                if (entries.length > 0) events[sessionId] = entries.slice(-MAX_EVENTS);
            } catch {
            }
        }
        if (sessions.length === 0) return null;
        return {
            state: {
                version: SCHEMA_VERSION,
                next: sessions.length + 1,
                sessions,
                events,
            },
            skippedJournalLines,
        };
    }

    private readLegacyState(sourceFile: string): LegacyLoad | null {
        let raw: EngineState;
        try {
            raw = JSON.parse(fs.readFileSync(sourceFile, 'utf8')) as EngineState;
        } catch {
            return null;
        }
        if (!raw || !Array.isArray(raw.sessions)) return null;
        const sessions = raw.sessions
            .filter((session): session is StoredSession => !!session && typeof session === 'object' && typeof session.id === 'string')
            .map((session) => normalizeSession(session));
        const legacyEvents = raw.events && typeof raw.events === 'object' ? raw.events : {};
        const events: Record<string, BackendSessionEvent[]> = {};
        let skippedJournalLines = 0;
        for (const session of sessions) {
            const journalFile = this.journalPath(session.id);
            if (fs.existsSync(journalFile)) {
                try {
                    const lines = fs.readFileSync(journalFile, 'utf8').split('\n').filter((line) => line.trim() !== '');
                    const entries: BackendSessionEvent[] = [];
                    for (const line of lines) {
                        try {
                            const parsed = JSON.parse(line) as BackendSessionEvent;
                            if (parsed && typeof parsed.key === 'string' && parsed.event) entries.push(parsed);
                            else skippedJournalLines += 1;
                        } catch {
                            skippedJournalLines += 1;
                        }
                    }
                    if (entries.length > 0) events[session.id] = entries.slice(-MAX_EVENTS);
                    continue;
                } catch {
                }
            }
            const legacy = validateEvents(legacyEvents[session.id]);
            if (legacy.length > 0) events[session.id] = legacy.slice(-MAX_EVENTS);
        }
        return {
            state: {
                version: SCHEMA_VERSION,
                next: Number.isFinite(raw.next) ? raw.next : sessions.length + 1,
                sessions,
                events,
            },
            skippedJournalLines,
        };
    }

    private migrateLegacy(legacy: LegacyLoad, sourceFile: string): void {
        try {
            for (const entry of legacy.state.sessions) {
                const journal = this.journalPath(entry.id);
                if (!fs.existsSync(journal)) continue;
                fs.copyFileSync(journal, `${journal}.legacy-${Date.now()}.bak`);
                break;
            }
            if (fs.statSync(sourceFile).isFile()) {
                const backup = `${sourceFile}.legacy-${Date.now()}.bak`;
                fs.copyFileSync(sourceFile, backup);
            }
        } catch {
        }
        try {
            if (fs.existsSync(this.file)) fs.unlinkSync(this.file);
        } catch {
        }
        this.removeSidecars(this.file);
        this.migratedFrom = sourceFile;
        this.skippedJournalLines = legacy.skippedJournalLines;
        this.state = legacy.state;
        this.freshDatabase();
        for (const session of this.state.sessions) this.dirtySessions.add(session.id);
        for (const [sessionId, entries] of Object.entries(this.state.events)) {
            this.eventCounts.set(sessionId, entries.length);
            this.dirtyEventRewrite.add(sessionId);
        }
        this.dirty = true;
        this.save(true);
    }

    private freshDatabase(): void {
        this.removeSidecars(this.file);
        try {
            if (fs.existsSync(this.file)) fs.unlinkSync(this.file);
        } catch {
        }
        try {
            this.db = openSqlite(this.file);
            this.db.exec('PRAGMA busy_timeout = 5000;');
            this.db.exec('PRAGMA journal_mode = WAL;');
            this.db.exec('PRAGMA synchronous = NORMAL;');
            this.db.exec(SCHEMA_SQL);
        } catch (error) {
            this.lastError = error instanceof Error ? error.message : String(error);
            try {
                this.db?.close();
            } catch {
            }
            this.db = null;
        }
    }

    private tryOpenSqlite(file: string): boolean {
        let db: SqliteDatabase | null = null;
        try {
            db = openSqlite(file);
            db.exec('PRAGMA busy_timeout = 5000;');
            const check = db.prepare('PRAGMA integrity_check').all();
            const first = check[0] ? Object.values(check[0])[0] : '';
            if (String(first).toLowerCase() !== 'ok') {
                try {
                    db.close();
                } catch {
                }
                return false;
            }
            db.exec('PRAGMA journal_mode = WAL;');
            db.exec('PRAGMA synchronous = NORMAL;');
            db.exec(SCHEMA_SQL);
            this.db = db;
            this.readDatabaseState();
            return true;
        } catch {
            try {
                db?.close();
            } catch {
            }
            return false;
        }
    }

    private readDatabaseState(): void {
        if (!this.db) return;
        this.state.events = {};
        this.eventCounts.clear();
        const rows = this.db.prepare('SELECT * FROM sessions').all();
        const sessions: StoredSession[] = [];
        for (const row of rows) {
            const id = typeof row.id === 'string' ? row.id : '';
            if (!id) continue;
            sessions.push(normalizeSession({
                id,
                title: typeof row.title === 'string' ? row.title : '',
                directory: typeof row.directory === 'string' ? row.directory : '',
                agent: typeof row.agent === 'string' ? row.agent : 'build',
                model: typeof row.model === 'string' ? row.model : '',
                parent_id: typeof row.parent_id === 'string' ? row.parent_id : null,
                time_created: Number(row.time_created) || 0,
                time_updated: Number(row.time_updated) || 0,
                cost: Number(row.cost) || 0,
                tokens_input: Number(row.tokens_input) || 0,
                tokens_output: Number(row.tokens_output) || 0,
                tokens_reasoning: Number(row.tokens_reasoning) || 0,
                history: parseJson<BackendHistoryMessage[]>(row.history, []),
                messages: parseJson<string[]>(row.messages, []),
                agent_rules: parseJson<Array<{ permission: string; pattern: string; action: string }>>(row.agent_rules, []),
            }));
        }
        const meta = this.db.prepare('SELECT value FROM meta WHERE key = ?').get('next');
        const next = meta ? Number(meta.value) : Number.NaN;
        const counts = this.db.prepare('SELECT session_id, COUNT(*) AS count FROM events GROUP BY session_id').all();
        for (const row of counts) {
            if (typeof row.session_id !== 'string') continue;
            const count = Number(row.count);
            if (Number.isFinite(count) && count > 0) this.eventCounts.set(row.session_id, count);
        }
        this.state = {
            version: SCHEMA_VERSION,
            next: Number.isFinite(next) && next > 0 ? next : sessions.length + 1,
            sessions,
            events: {},
        };
    }

    private queryEvents(sessionId: string, limit?: number): BackendSessionEvent[] {
        if (!this.db) return [];
        const cap = typeof limit === 'number' && limit > 0 ? Math.min(limit, MAX_EVENTS) : MAX_EVENTS;
        const rows = this.db
            .prepare('SELECT key, event FROM events WHERE session_id = ? ORDER BY seq DESC LIMIT ?')
            .all(sessionId, cap);
        const events: BackendSessionEvent[] = [];
        for (const row of rows.reverse()) {
            if (typeof row.key !== 'string') continue;
            const event = parseJson<BackendRadarEvent | null>(row.event, null);
            if (!event || typeof event !== 'object') continue;
            events.push({ key: row.key, event });
        }
        return events;
    }

    private ensureEventsLoaded(sessionId: string): BackendSessionEvent[] {
        const cached = this.state.events[sessionId];
        if (cached) return cached;
        const events = this.queryEvents(sessionId, MAX_EVENTS);
        this.state.events[sessionId] = events;
        return events;
    }

    private backupDatabase(): void {
        if (!this.db) return;
        try {
            this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
            const tmp = `${this.backupFile()}.${process.pid}.tmp`;
            fs.copyFileSync(this.file, tmp);
            fs.renameSync(tmp, this.backupFile());
            this.lastBackupAt = Date.now();
        } catch {
        }
    }

    private save(forceBackup = false): boolean {
        if (this.saveTimer) {
            clearTimeout(this.saveTimer);
            this.saveTimer = null;
        }
        if (!this.db) return false;
        let began = false;
        try {
            this.db.exec('BEGIN IMMEDIATE');
            began = true;
            for (const id of this.deletedSessions) {
                this.db.prepare('DELETE FROM events WHERE session_id = ?').run(id);
                this.db.prepare('DELETE FROM sessions WHERE id = ?').run(id);
            }
            for (const id of this.dirtySessions) {
                const session = this.state.sessions.find((item) => item.id === id);
                if (!session) {
                    this.db.prepare('DELETE FROM sessions WHERE id = ?').run(id);
                    continue;
                }
                const placeholders = SESSION_COLUMNS.map(() => '?').join(', ');
                const updates = SESSION_COLUMNS.filter((column) => column !== 'id')
                    .map((column) => `${column} = excluded.${column}`)
                    .join(', ');
                this.db.prepare(
                    `INSERT INTO sessions (${SESSION_COLUMNS.join(', ')}) VALUES (${placeholders}) ` +
                    `ON CONFLICT(id) DO UPDATE SET ${updates}`,
                ).run(
                    session.id,
                    session.title,
                    session.directory,
                    session.agent,
                    session.model,
                    session.parent_id ?? null,
                    session.time_created,
                    session.time_updated,
                    session.cost,
                    session.tokens_input,
                    session.tokens_output,
                    session.tokens_reasoning,
                    JSON.stringify(session.history),
                    JSON.stringify(session.messages),
                    JSON.stringify(session.agent_rules),
                );
            }
            const rewrites: Array<{ id: string; count: number }> = [];
            const appendedIds: string[] = [];
            const insertEvent = this.db.prepare('INSERT INTO events (session_id, key, event) VALUES (?, ?, ?)');
            const eventIds = new Set([...this.pendingEventAppends.keys(), ...this.dirtyEventRewrite]);
            for (const id of eventIds) {
                const appended = this.pendingEventAppends.get(id) ?? [];
                const count = this.eventCounts.get(id) ?? 0;
                if (this.dirtyEventRewrite.has(id) || count >= JOURNAL_COMPACT_THRESHOLD) {
                    const entries = this.state.events[id] ?? [];
                    this.db.prepare('DELETE FROM events WHERE session_id = ?').run(id);
                    for (const entry of entries) insertEvent.run(id, entry.key, JSON.stringify(entry.event));
                    rewrites.push({ id, count: entries.length });
                } else if (appended.length > 0) {
                    for (const entry of appended) insertEvent.run(id, entry.key, JSON.stringify(entry.event));
                }
                appendedIds.push(id);
            }
            this.db.prepare(
                `INSERT INTO meta (key, value) VALUES ('next', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
            ).run(String(this.state.next));
            this.db.exec('COMMIT');
            began = false;
            for (const item of rewrites) {
                this.eventCounts.set(item.id, item.count);
                this.dirtyEventRewrite.delete(item.id);
            }
            for (const id of appendedIds) this.pendingEventAppends.delete(id);
            this.deletedSessions.clear();
            this.dirtySessions.clear();
            this.dirtyEventRewrite.clear();
            this.dirty = false;
            this.lastError = null;
            if (forceBackup || Date.now() - this.lastBackupAt >= BACKUP_INTERVAL_MS) this.backupDatabase();
            return true;
        } catch (error) {
            if (began) {
                try {
                    this.db.exec('ROLLBACK');
                } catch {
                }
            }
            this.dirty = true;
            this.lastError = error instanceof Error ? error.message : String(error);
            return false;
        }
    }

    hasPendingWrites(): boolean {
        return this.dirty
            || this.dirtySessions.size > 0
            || this.deletedSessions.size > 0
            || this.pendingEventAppends.size > 0
            || this.dirtyEventRewrite.size > 0;
    }

    lastWriteError(): string | null {
        return this.lastError;
    }

    path(): string {
        return this.file;
    }

    recoveryInfo(): EngineStoreRecoveryInfo {
        return {
            driver: 'sqlite',
            schemaVersion: SCHEMA_VERSION,
            migratedFrom: this.migratedFrom,
            recoveredFrom: this.recoveredFrom,
            corruptFiles: this.corruptFiles.slice(),
            skippedJournalLines: this.skippedJournalLines,
            lastWriteError: this.lastError,
        };
    }

    private scheduleSave(): void {
        if (this.closed) return;
        this.dirty = true;
        if (this.saveTimer) return;
        this.saveTimer = setTimeout(() => {
            this.saveTimer = null;
            this.save();
        }, SAVE_DEBOUNCE_MS);
        this.saveTimer.unref?.();
    }

    flushIfDirty(): void {
        if (this.hasPendingWrites()) this.save();
    }

    close(): void {
        if (this.closed) return;
        this.closed = true;
        if (this.saveTimer) {
            clearTimeout(this.saveTimer);
            this.saveTimer = null;
        }
        if (this.flushTimer) {
            clearInterval(this.flushTimer);
            this.flushTimer = null;
        }
        this.save(true);
        if (this.db) {
            try {
                this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
            } catch {
            }
            try {
                this.db.close();
            } catch {
            }
            this.db = null;
        }
    }

    private copy(session: StoredSession): BackendSessionRow {
        const { history: _history, messages: _messages, agent_rules: _rules, ...row } = session;
        return { ...row };
    }

    list(directory?: string, limit?: number): BackendSessionRow[] {
        let rows = this.state.sessions.slice();
        if (directory) rows = rows.filter((session) => session.directory === directory);
        rows.sort((a, b) => b.time_updated - a.time_updated);
        if (typeof limit === 'number' && limit > 0) rows = rows.slice(0, limit);
        return rows.map((session) => this.copy(session));
    }

    get(id: string): BackendSessionRow | null {
        const session = this.state.sessions.find((item) => item.id === id);
        return session ? this.copy(session) : null;
    }

    create(directory: string, model: string, agent = 'build'): BackendSessionRow {
        const now = Date.now();
        const session: StoredSession = {
            id: `ses_${now}_${this.state.next++}`,
            title: '',
            directory,
            agent,
            model,
            parent_id: null,
            time_created: now,
            time_updated: now,
            cost: 0,
            tokens_input: 0,
            tokens_output: 0,
            tokens_reasoning: 0,
            history: [],
            messages: [],
            agent_rules: [],
        };
        this.state.sessions.push(session);
        this.dirtySessions.add(session.id);
        this.dirty = true;
        this.save();
        return this.copy(session);
    }

    importSession(row: BackendSessionRow): boolean {
        if (!row || typeof row.id !== 'string' || row.id.length === 0) return false;
        if (this.state.sessions.some((session) => session.id === row.id)) return false;
        const now = Date.now();
        const finite = (value: number | undefined, fallback: number): number =>
            typeof value === 'number' && Number.isFinite(value) ? value : fallback;
        const session: StoredSession = {
            id: row.id,
            title: typeof row.title === 'string' ? row.title : '',
            directory: typeof row.directory === 'string' ? row.directory : '',
            agent: typeof row.agent === 'string' && row.agent.length > 0 ? row.agent : 'build',
            model: typeof row.model === 'string' ? row.model : '',
            parent_id: row.parent_id ?? null,
            time_created: finite(row.time_created, now),
            time_updated: finite(row.time_updated, now),
            cost: finite(row.cost, 0),
            tokens_input: finite(row.tokens_input, 0),
            tokens_output: finite(row.tokens_output, 0),
            tokens_reasoning: finite(row.tokens_reasoning, 0),
            history: [],
            messages: [],
            agent_rules: [],
        };
        this.state.sessions.push(session);
        this.dirtySessions.add(session.id);
        this.scheduleSave();
        return true;
    }

    rename(id: string, title: string): boolean {
        const session = this.state.sessions.find((item) => item.id === id);
        if (!session) return false;
        session.title = title;
        session.time_updated = Date.now();
        this.dirtySessions.add(id);
        this.save();
        return true;
    }

    setModel(id: string, model: string): boolean {
        const session = this.state.sessions.find((item) => item.id === id);
        if (!session) return false;
        session.model = model;
        session.time_updated = Date.now();
        this.dirtySessions.add(id);
        this.save();
        return true;
    }

    setAgent(id: string, agent: string): boolean {
        const session = this.state.sessions.find((item) => item.id === id);
        if (!session) return false;
        session.agent = agent;
        session.time_updated = Date.now();
        this.dirtySessions.add(id);
        this.save();
        return true;
    }

    delete(id: string): boolean {
        const before = this.state.sessions.length;
        this.state.sessions = this.state.sessions.filter((session) => session.id !== id);
        delete this.state.events[id];
        this.eventCounts.delete(id);
        this.pendingEventAppends.delete(id);
        this.dirtyEventRewrite.delete(id);
        this.dirtySessions.delete(id);
        if (this.state.sessions.length === before) return false;
        this.deletedSessions.add(id);
        this.save();
        return true;
    }

    history(id: string): BackendHistoryMessage[] {
        const session = this.state.sessions.find((item) => item.id === id);
        return session ? session.history.map((message) => ({ ...message })) : [];
    }

    appendHistory(id: string, messages: BackendHistoryMessage[]): void {
        const session = this.state.sessions.find((item) => item.id === id);
        if (!session) return;
        session.history.push(...messages.map((message) => ({ role: message.role, content: message.content.slice(0, 8000) })));
        if (session.history.length > MAX_HISTORY) session.history = session.history.slice(-MAX_HISTORY);
        session.time_updated = Date.now();
        this.dirtySessions.add(id);
        this.scheduleSave();
    }

    replaceHistory(id: string, messages: BackendHistoryMessage[]): boolean {
        const session = this.state.sessions.find((item) => item.id === id);
        if (!session) return false;
        session.history = messages
            .slice(-MAX_HISTORY)
            .map((message) => ({ role: message.role, content: message.content.slice(0, 8000) }));
        session.time_updated = Date.now();
        this.dirtySessions.add(id);
        this.scheduleSave();
        return true;
    }

    addMessage(id: string): string {
        const session = this.state.sessions.find((item) => item.id === id);
        const messageId = `msg_${Date.now()}_${this.state.next++}`;
        if (!session) return messageId;
        session.messages.push(messageId);
        if (session.messages.length > MAX_EVENTS) session.messages = session.messages.slice(-MAX_EVENTS);
        session.time_updated = Date.now();
        this.dirtySessions.add(id);
        this.scheduleSave();
        return messageId;
    }

    hasMessage(sessionId: string, messageId: string): boolean {
        const session = this.state.sessions.find((item) => item.id === sessionId);
        return !!session && session.messages.includes(messageId);
    }

    appendEvent(sessionId: string, event: BackendRadarEvent): BackendSessionEvent {
        const key = `ev_${Date.now()}_${this.state.next++}`;
        const arr = this.ensureEventsLoaded(sessionId);
        const stored = { key, event };
        arr.push(stored);
        if (arr.length > MAX_EVENTS) arr.splice(0, arr.length - MAX_EVENTS);
        this.state.events[sessionId] = arr;
        this.eventCounts.set(sessionId, (this.eventCounts.get(sessionId) ?? 0) + 1);
        const pending = this.pendingEventAppends.get(sessionId);
        if (pending) pending.push(stored);
        else this.pendingEventAppends.set(sessionId, [stored]);
        if ((this.eventCounts.get(sessionId) ?? 0) >= JOURNAL_COMPACT_THRESHOLD) {
            this.dirtyEventRewrite.add(sessionId);
        }
        const session = this.state.sessions.find((item) => item.id === sessionId);
        if (session) {
            session.time_updated = Date.now();
            this.dirtySessions.add(sessionId);
        }
        this.scheduleSave();
        return stored;
    }

    readEvents(sessionId: string, limit?: number): BackendSessionEvent[] {
        const cached = this.state.events[sessionId];
        if (cached) {
            const arr = typeof limit === 'number' && limit > 0 ? cached.slice(-limit) : cached;
            return arr.map((entry) => ({ ...entry }));
        }
        return this.queryEvents(sessionId, limit).map((entry) => ({ ...entry }));
    }

    rules(id: string): Array<{ permission: string; pattern: string; action: string }> {
        const session = this.state.sessions.find((item) => item.id === id);
        return session ? session.agent_rules.map((rule) => ({ ...rule })) : [];
    }

    setRules(id: string, rules: Array<{ permission: string; pattern: string; action: string }>): boolean {
        const session = this.state.sessions.find((item) => item.id === id);
        if (!session) return false;
        session.agent_rules = rules.map((rule) => ({ ...rule }));
        this.dirtySessions.add(id);
        this.save();
        return true;
    }

    addTokens(id: string, input: number, output: number, cost: number, reasoning = 0): void {
        const session = this.state.sessions.find((item) => item.id === id);
        if (!session) return;
        session.tokens_input += input;
        session.tokens_output += output;
        session.tokens_reasoning += reasoning;
        session.cost += cost;
        session.time_updated = Date.now();
        this.dirtySessions.add(id);
        this.scheduleSave();
    }
}
