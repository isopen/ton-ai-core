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

const MAX_HISTORY = 24;
const MAX_EVENTS = 1200;
const JOURNAL_COMPACT_THRESHOLD = MAX_EVENTS * 2;
const FLUSH_INTERVAL_MS = 5000;
const SAVE_DEBOUNCE_MS = 1000;
const BACKUP_INTERVAL_MS = 60_000;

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

export class EngineStore {
    private readonly file: string;
    private state: EngineState;
    private saveTimer: ReturnType<typeof setTimeout> | null = null;
    private flushTimer: ReturnType<typeof setInterval> | null = null;
    private dirty = false;
    private closed = false;
    private lastError: string | null = null;
    private lastBackupAt = 0;
    private journalDirty = new Map<string, { rewrite: boolean; appended: BackendSessionEvent[] }>();
    private journalCounts = new Map<string, number>();

    constructor(file: string) {
        this.file = file;
        this.state = { version: 1, next: 1, sessions: [], events: {} };
        this.load();
        liveStores.add(new WeakRef(this));
        installExitHook();
        this.flushTimer = setInterval(() => this.flushIfDirty(), FLUSH_INTERVAL_MS);
        this.flushTimer.unref?.();
    }

    private load(): void {
        const files = [this.file, this.backupFile()];
        for (let index = 0; index < files.length; index += 1) {
            const file = files[index];
            try {
                const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as EngineState;
                if (raw && Array.isArray(raw.sessions)) {
                    if (index > 0) {
                        try {
                            if (fs.existsSync(this.file)) fs.renameSync(this.file, `${this.file}.corrupt-${Date.now()}`);
                        } catch {
                        }
                    }
                    const sessions = raw.sessions.filter(
                        (s): s is StoredSession => !!s && typeof s === 'object' && typeof s.id === 'string',
                    );
                    const events: Record<string, BackendSessionEvent[]> = {};
                    const legacyEvents = raw.events && typeof raw.events === 'object' ? raw.events : {};
                    const normalizedSessions = sessions.map((s) => ({
                        ...s,
                        history: Array.isArray(s.history) ? s.history.slice(-MAX_HISTORY) : [],
                        messages: Array.isArray(s.messages) ? s.messages : [],
                        agent_rules: Array.isArray(s.agent_rules) ? s.agent_rules : [],
                    }));
                    this.journalDirty.clear();
                    this.journalCounts.clear();
                    for (const session of normalizedSessions) {
                        const journal = this.readJournal(session.id);
                        if (journal) {
                            if (journal.events.length > 0) events[session.id] = journal.events;
                            this.journalCounts.set(session.id, journal.lines);
                            continue;
                        }
                        const legacy = legacyEvents[session.id];
                        if (!Array.isArray(legacy)) continue;
                        const valid = legacy.filter((entry): entry is BackendSessionEvent =>
                            !!entry && typeof entry === 'object'
                            && typeof (entry as BackendSessionEvent).key === 'string'
                            && !!(entry as BackendSessionEvent).event);
                        if (valid.length === 0) continue;
                        events[session.id] = valid.slice(-MAX_EVENTS);
                        this.journalDirty.set(session.id, { rewrite: true, appended: [] });
                    }
                    this.state = {
                        version: 2,
                        next: Number.isFinite(raw.next) ? raw.next : sessions.length + 1,
                        sessions: normalizedSessions,
                        events,
                    };
                    return;
                }
            } catch {
            }
        }
        try {
            if (fs.existsSync(this.file)) fs.renameSync(this.file, `${this.file}.corrupt-${Date.now()}`);
        } catch {
        }
        this.state = { version: 1, next: 1, sessions: [], events: {} };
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

    private readJournal(sessionId: string): { events: BackendSessionEvent[]; lines: number } | null {
        const file = this.journalPath(sessionId);
        if (!fs.existsSync(file)) return null;
        try {
            const lines = fs.readFileSync(file, 'utf8').split('\n').filter((line) => line.trim() !== '');
            const events: BackendSessionEvent[] = [];
            for (const line of lines) {
                try {
                    const parsed = JSON.parse(line) as BackendSessionEvent;
                    if (parsed && typeof parsed.key === 'string' && parsed.event) events.push(parsed);
                } catch {
                }
            }
            return { events: events.slice(-MAX_EVENTS), lines: lines.length };
        } catch {
            return null;
        }
    }

    private flushJournals(): void {
        if (this.journalDirty.size === 0) return;
        fs.mkdirSync(this.journalDir(), { recursive: true });
        for (const [sessionId, dirty] of [...this.journalDirty]) {
            const entries = this.state.events[sessionId] || [];
            const file = this.journalPath(sessionId);
            const count = this.journalCounts.get(sessionId) ?? 0;
            if (dirty.rewrite || count + dirty.appended.length > JOURNAL_COMPACT_THRESHOLD) {
                const tmp = `${file}.${process.pid}.tmp`;
                const body = entries.map((entry) => JSON.stringify(entry)).join('\n') + (entries.length > 0 ? '\n' : '');
                fs.writeFileSync(tmp, body, 'utf8');
                fs.renameSync(tmp, file);
                this.journalCounts.set(sessionId, entries.length);
            } else if (dirty.appended.length > 0) {
                const body = dirty.appended.map((entry) => JSON.stringify(entry)).join('\n') + '\n';
                fs.appendFileSync(file, body, 'utf8');
                this.journalCounts.set(sessionId, count + dirty.appended.length);
            }
            this.journalDirty.delete(sessionId);
        }
    }

    private snapshotState(): { version: number; next: number; sessions: StoredSession[] } {
        return { version: 2, next: this.state.next, sessions: this.state.sessions };
    }

    private save(forceBackup = false): boolean {
        if (this.saveTimer) {
            clearTimeout(this.saveTimer);
            this.saveTimer = null;
        }
        try {
            fs.mkdirSync(path.dirname(this.file), { recursive: true });
            this.flushJournals();
            const tmp = `${this.file}.${process.pid}.tmp`;
            fs.writeFileSync(tmp, JSON.stringify(this.snapshotState()));
            fs.renameSync(tmp, this.file);
            if (forceBackup || Date.now() - this.lastBackupAt >= BACKUP_INTERVAL_MS) {
                try {
                    fs.copyFileSync(this.file, this.backupFile());
                    this.lastBackupAt = Date.now();
                } catch {
                }
            }
            this.dirty = false;
            this.lastError = null;
            return true;
        } catch (e) {
            this.dirty = true;
            this.lastError = e instanceof Error ? e.message : String(e);
            return false;
        }
    }

    lastWriteError(): string | null {
        return this.lastError;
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
        if (this.dirty) this.save();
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
    }

    private copy(session: StoredSession): BackendSessionRow {
        const { history: _history, messages: _messages, agent_rules: _rules, ...row } = session;
        return { ...row };
    }

    list(directory?: string, limit?: number): BackendSessionRow[] {
        let rows = this.state.sessions.slice();
        if (directory) rows = rows.filter((s) => s.directory === directory);
        rows.sort((a, b) => b.time_updated - a.time_updated);
        if (typeof limit === 'number' && limit > 0) rows = rows.slice(0, limit);
        return rows.map((s) => this.copy(s));
    }

    get(id: string): BackendSessionRow | null {
        const s = this.state.sessions.find((v) => v.id === id);
        return s ? this.copy(s) : null;
    }

    create(directory: string, model: string, agent = 'build'): BackendSessionRow {
        const now = Date.now();
        const s: StoredSession = {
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
        this.state.sessions.push(s);
        this.save();
        return this.copy(s);
    }

    importSession(row: BackendSessionRow): boolean {
        if (!row || typeof row.id !== 'string' || row.id.length === 0) return false;
        if (this.state.sessions.some((s) => s.id === row.id)) return false;
        const now = Date.now();
        const finite = (value: number | undefined, fallback: number): number =>
            typeof value === 'number' && Number.isFinite(value) ? value : fallback;
        this.state.sessions.push({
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
        });
        // Batch imports: callers may import thousands of sessions at once.
        // Coalescing avoids rewriting the whole state for every row.
        this.scheduleSave();
        return true;
    }

    rename(id: string, title: string): boolean {
        const s = this.state.sessions.find((v) => v.id === id);
        if (!s) return false;
        s.title = title;
        s.time_updated = Date.now();
        this.save();
        return true;
    }

    setModel(id: string, model: string): boolean {
        const s = this.state.sessions.find((v) => v.id === id);
        if (!s) return false;
        s.model = model;
        s.time_updated = Date.now();
        this.save();
        return true;
    }

    setAgent(id: string, agent: string): boolean {
        const s = this.state.sessions.find((v) => v.id === id);
        if (!s) return false;
        s.agent = agent;
        s.time_updated = Date.now();
        this.save();
        return true;
    }

    delete(id: string): boolean {
        const before = this.state.sessions.length;
        this.state.sessions = this.state.sessions.filter((s) => s.id !== id);
        delete this.state.events[id];
        this.journalDirty.delete(id);
        this.journalCounts.delete(id);
        try {
            fs.unlinkSync(this.journalPath(id));
        } catch {
        }
        if (this.state.sessions.length === before) return false;
        this.save();
        return true;
    }

    history(id: string): BackendHistoryMessage[] {
        const s = this.state.sessions.find((v) => v.id === id);
        return s ? s.history.map((m) => ({ ...m })) : [];
    }

    appendHistory(id: string, messages: BackendHistoryMessage[]): void {
        const s = this.state.sessions.find((v) => v.id === id);
        if (!s) return;
        s.history.push(...messages.map((m) => ({ role: m.role, content: m.content.slice(0, 8000) })));
        if (s.history.length > MAX_HISTORY) s.history = s.history.slice(-MAX_HISTORY);
        s.time_updated = Date.now();
        this.scheduleSave();
    }

    addMessage(id: string): string {
        const s = this.state.sessions.find((v) => v.id === id);
        const messageId = `msg_${Date.now()}_${this.state.next++}`;
        if (!s) return messageId;
        s.messages.push(messageId);
        if (s.messages.length > MAX_EVENTS) s.messages = s.messages.slice(-MAX_EVENTS);
        s.time_updated = Date.now();
        this.scheduleSave();
        return messageId;
    }

    hasMessage(sessionId: string, messageId: string): boolean {
        const s = this.state.sessions.find((v) => v.id === sessionId);
        return !!s && s.messages.includes(messageId);
    }

    appendEvent(sessionId: string, event: BackendRadarEvent): BackendSessionEvent {
        const key = `ev_${Date.now()}_${this.state.next++}`;
        const arr = this.state.events[sessionId] || [];
        const stored = { key, event };
        arr.push(stored);
        if (arr.length > MAX_EVENTS) arr.splice(0, arr.length - MAX_EVENTS);
        this.state.events[sessionId] = arr;
        const dirty = this.journalDirty.get(sessionId);
        if (dirty) dirty.appended.push(stored);
        else this.journalDirty.set(sessionId, { rewrite: false, appended: [stored] });
        const session = this.state.sessions.find((s) => s.id === sessionId);
        if (session) session.time_updated = Date.now();
        this.scheduleSave();
        return stored;
    }

    readEvents(sessionId: string, limit?: number): BackendSessionEvent[] {
        const arr = this.state.events[sessionId] || [];
        if (typeof limit === 'number' && limit > 0) return arr.slice(-limit).map((e) => ({ ...e }));
        return arr.map((e) => ({ ...e }));
    }

    rules(id: string): Array<{ permission: string; pattern: string; action: string }> {
        const s = this.state.sessions.find((v) => v.id === id);
        return s ? s.agent_rules.map((r) => ({ ...r })) : [];
    }

    setRules(id: string, rules: Array<{ permission: string; pattern: string; action: string }>): boolean {
        const s = this.state.sessions.find((v) => v.id === id);
        if (!s) return false;
        s.agent_rules = rules.map((r) => ({ ...r }));
        this.save();
        return true;
    }

    addTokens(id: string, input: number, output: number, cost: number, reasoning = 0): void {
        const s = this.state.sessions.find((v) => v.id === id);
        if (!s) return;
        s.tokens_input += input;
        s.tokens_output += output;
        s.tokens_reasoning += reasoning;
        s.cost += cost;
        s.time_updated = Date.now();
        this.scheduleSave();
    }
}
