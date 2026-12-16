import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { EngineStore } from '../src/engine-store';

function dbRow<T>(file: string, sql: string, params: unknown[] = []): T {
    const { DatabaseSync } = require('node:sqlite') as {
        DatabaseSync: new (name: string) => {
            prepare(query: string): { get(...args: unknown[]): unknown };
            close(): void;
        };
    };
    const db = new DatabaseSync(file);
    try {
        return db.prepare(sql).get(...params) as T;
    } finally {
        db.close();
    }
}

describe('engine store durability', () => {
    test('recovers sessions from the previous generation after state corruption', () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'durev-store-'));
        try {
            const file = path.join(dir, 'engine.json');
            const store = new EngineStore(file);
            const session = store.create('/repo', 'test-model');
            store.appendHistory(session.id, [{ role: 'user', content: 'keep me' }]);
            store.close();

            fs.writeFileSync(file, '{ this is not json');
            const recovered = new EngineStore(file);

            expect(recovered.get(session.id)?.id).toBe(session.id);
            expect(recovered.history(session.id)).toEqual([{ role: 'user', content: 'keep me' }]);
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    test('coalesces frequent token and history updates until close', () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'durev-store-'));
        try {
            const file = path.join(dir, 'engine.json');
            const store = new EngineStore(file);
            const session = store.create('/repo', 'test-model');
            store.addTokens(session.id, 2, 3, 0.5);
            store.addTokens(session.id, 4, 5, 0.25);
            store.addMessage(session.id);
            store.appendHistory(session.id, [{ role: 'user', content: 'pending' }]);

            const before = dbRow<{ tokens_input: number }>(file, 'SELECT tokens_input FROM sessions WHERE id = ?', [session.id]);
            expect(before.tokens_input).toBe(0);

            store.close();
            const after = dbRow<{ tokens_input: number; tokens_output: number; cost: number }>(
                file,
                'SELECT tokens_input, tokens_output, cost FROM sessions WHERE id = ?',
                [session.id],
            );
            expect(after.tokens_input).toBe(6);
            expect(after.tokens_output).toBe(8);
            expect(after.cost).toBeCloseTo(0.75);
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    test('flushes pending writes when the process exits', () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'durev-store-'));
        try {
            const file = path.join(dir, 'engine.json');
            const store = new EngineStore(file);
            const session = store.create('/repo', 'test-model');
            store.addTokens(session.id, 5, 2, 0.1);
            const before = dbRow<{ tokens_input: number }>(file, 'SELECT tokens_input FROM sessions WHERE id = ?', [session.id]);
            expect(before.tokens_input).toBe(0);
            process.emit('exit', 0);
            const after = dbRow<{ tokens_input: number; tokens_output: number }>(
                file,
                'SELECT tokens_input, tokens_output FROM sessions WHERE id = ?',
                [session.id],
            );
            expect(after.tokens_input).toBe(5);
            expect(after.tokens_output).toBe(2);
            store.close();
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    test('imports foreign session IDs without duplicating them', () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'durev-store-'));
        try {
            const file = path.join(dir, 'engine.json');
            const store = new EngineStore(file);
            const row = {
                id: 'ses_e1f9156a4ffeJzdMOiVLbmiUjg',
                title: 'Existing topic',
                directory: '/repo',
                agent: 'build',
                model: 'provider/model',
                parent_id: null,
                time_created: 900_000,
                time_updated: 950_000,
                cost: 1.5,
                tokens_input: 12,
                tokens_output: 7,
                tokens_reasoning: 2,
            };
            expect(store.importSession(row)).toBe(true);
            expect(store.importSession(row)).toBe(false);
            expect(store.get(row.id)).toMatchObject({ id: row.id, title: row.title, directory: row.directory });
            expect(store.list()).toHaveLength(1);
            store.close();
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    test('flushes coalesced event writes on close', () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'durev-store-'));
        try {
            const file = path.join(dir, 'engine.json');
            const store = new EngineStore(file);
            const session = store.create('/repo', 'test-model');
            store.appendEvent(session.id, { kind: 'text', text: 'buffered', time: 1 });
            expect(new EngineStore(file).readEvents(session.id)).toEqual([]);
            store.close();
            const reopened = new EngineStore(file);
            expect(reopened.readEvents(session.id).map((pair) => pair.event)).toEqual([
                { kind: 'text', text: 'buffered', time: 1 },
            ]);
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    test('reports a failed write instead of pretending the snapshot is durable', () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'durev-store-'));
        try {
            const blocker = path.join(dir, 'blocker');
            fs.writeFileSync(blocker, 'x');
            const store = new EngineStore(path.join(blocker, 'engine.json'));
            const session = store.create('/repo', 'test-model');
            expect(session.id).toBeTruthy();
            expect(store.lastWriteError()).toMatch(/ENOTDIR|not a directory|EEXIST|unable to open database file/i);
            store.close();
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    test('stores sessions and events in a sqlite database with WAL', () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'durev-store-'));
        try {
            const file = path.join(dir, 'engine.json');
            const store = new EngineStore(file);
            const session = store.create('/repo', 'test-model');
            store.appendEvent(session.id, { kind: 'text', text: 'journaled', time: 10 });
            store.close();
            expect(fs.readFileSync(file).subarray(0, 15).toString('utf8')).toBe('SQLite format 3');
            const count = dbRow<{ count: number }>(file, 'SELECT COUNT(*) AS count FROM events WHERE session_id = ?', [session.id]);
            expect(count.count).toBe(1);
            expect(store.recoveryInfo().driver).toBe('sqlite');
            const reopened = new EngineStore(file);
            expect(reopened.readEvents(session.id).map((pair) => pair.event)).toEqual([
                { kind: 'text', text: 'journaled', time: 10 },
            ]);
            reopened.close();
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    test('compacts the event table to the retention window', () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'durev-store-'));
        try {
            const file = path.join(dir, 'engine.json');
            const store = new EngineStore(file);
            const session = store.create('/repo', 'test-model');
            for (let index = 1; index <= 2500; index += 1) {
                store.appendEvent(session.id, { kind: 'text', text: `e${index}`, time: index });
            }
            store.close();
            const count = dbRow<{ count: number }>(file, 'SELECT COUNT(*) AS count FROM events WHERE session_id = ?', [session.id]);
            expect(count.count).toBe(1200);
            const reopened = new EngineStore(file);
            const events = reopened.readEvents(session.id);
            expect(events).toHaveLength(1200);
            expect((events[0].event as { time: number }).time).toBe(1301);
            expect((events[events.length - 1].event as { time: number }).time).toBe(2500);
            reopened.close();
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    test('migrates legacy inline events into the journal on save', () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'durev-store-'));
        try {
            const file = path.join(dir, 'engine.json');
            fs.writeFileSync(file, JSON.stringify({
                version: 1,
                next: 10,
                sessions: [{
                    id: 'ses_legacy',
                    title: 'Legacy',
                    directory: '/repo',
                    agent: 'build',
                    model: 'test-model',
                    parent_id: null,
                    time_created: 1,
                    time_updated: 2,
                    cost: 0,
                    tokens_input: 0,
                    tokens_output: 0,
                    tokens_reasoning: 0,
                    history: [{ role: 'user', content: 'old' }],
                    messages: [],
                    agent_rules: [],
                }],
                events: {
                    ses_legacy: [{ key: 'ev_1_1', event: { kind: 'text', text: 'legacy event', time: 3 } }],
                },
            }));
            const store = new EngineStore(file);
            expect(store.readEvents('ses_legacy').map((pair) => pair.event.kind)).toEqual(['text']);
            expect(store.recoveryInfo().migratedFrom).toBe(file);
            store.close();
            expect(fs.readFileSync(file).subarray(0, 15).toString('utf8')).toBe('SQLite format 3');
            const backups = fs.readdirSync(dir).filter((name) => name.startsWith('engine.json.legacy-'));
            expect(backups.length).toBe(1);
            const reopened = new EngineStore(file);
            expect(reopened.readEvents('ses_legacy').map((pair) => pair.key)).toEqual(['ev_1_1']);
            reopened.close();
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    test('starts empty when neither the state file nor a backup is readable', () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'durev-store-'));
        try {
            const file = path.join(dir, 'engine.json');
            fs.writeFileSync(file, '{ broken');
            const store = new EngineStore(file);
            expect(store.list()).toEqual([]);
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    test('migrates legacy jsonl journals and reports corrupt lines', () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'durev-store-'));
        try {
            const file = path.join(dir, 'engine.json');
            fs.writeFileSync(file, JSON.stringify({
                version: 1,
                next: 4,
                sessions: [{
                    id: 'ses_journal',
                    title: 'Journal',
                    directory: '/repo',
                    agent: 'build',
                    model: 'test-model',
                    parent_id: null,
                    time_created: 1,
                    time_updated: 2,
                    cost: 0,
                    tokens_input: 0,
                    tokens_output: 0,
                    tokens_reasoning: 0,
                    history: [],
                    messages: [],
                    agent_rules: [],
                }],
            }));
            const journalDir = `${file}.events`;
            fs.mkdirSync(journalDir, { recursive: true });
            fs.writeFileSync(
                path.join(journalDir, `${encodeURIComponent('ses_journal')}.jsonl`),
                [
                    JSON.stringify({ key: 'ev_1', event: { kind: 'text', text: 'one', time: 1 } }),
                    '{ broken journal line',
                    JSON.stringify({ key: 'ev_2', event: { kind: 'text', text: 'two', time: 2 } }),
                    '{"key":"ev_3","event":{"kind":"text","text":"trun',
                ].join('\n'),
                'utf8',
            );
            const store = new EngineStore(file);
            expect(store.readEvents('ses_journal').map((entry) => entry.key)).toEqual(['ev_1', 'ev_2']);
            expect(store.recoveryInfo().skippedJournalLines).toBe(2);
            expect(store.recoveryInfo().migratedFrom).toBe(file);
            store.close();
            const reopened = new EngineStore(file);
            expect(reopened.readEvents('ses_journal').map((entry) => entry.key)).toEqual(['ev_1', 'ev_2']);
            reopened.close();
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    test('recovers sessions from live journal files when the state json is corrupt', () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'durev-store-'));
        try {
            const file = path.join(dir, 'engine.json');
            const journalDir = `${file}.events`;
            fs.mkdirSync(journalDir, { recursive: true });
            fs.writeFileSync(
                path.join(journalDir, `${encodeURIComponent('ses_live_journal')}.jsonl`),
                `${JSON.stringify({ key: 'ev_live', event: { kind: 'text', text: 'still here', time: 5 } })}\n`,
                'utf8',
            );
            fs.writeFileSync(file, '{ broken json without backup');
            const store = new EngineStore(file);
            expect(store.get('ses_live_journal')?.id).toBe('ses_live_journal');
            expect(store.readEvents('ses_live_journal').map((entry) => entry.key)).toEqual(['ev_live']);
            expect(store.recoveryInfo().migratedFrom).toBe(journalDir);
            expect(store.recoveryInfo().corruptFiles.length).toBe(1);
            store.close();
            const reopened = new EngineStore(file);
            expect(reopened.readEvents('ses_live_journal').map((entry) => entry.event)).toEqual([
                { kind: 'text', text: 'still here', time: 5 },
            ]);
            reopened.close();
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    test('recovers a damaged sqlite database from its backup', () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'durev-store-'));
        try {
            const file = path.join(dir, 'engine.json');
            const store = new EngineStore(file);
            const session = store.create('/repo', 'test-model');
            store.rename(session.id, 'Backed up');
            store.appendEvent(session.id, { kind: 'text', text: 'backup event', time: 7 });
            store.close();
            expect(fs.existsSync(`${file}.bak`)).toBe(true);
            fs.writeFileSync(file, 'not a sqlite database and not json');
            const recovered = new EngineStore(file);
            expect(recovered.get(session.id)?.title).toBe('Backed up');
            expect(recovered.readEvents(session.id).map((entry) => entry.key)).toHaveLength(1);
            expect(recovered.recoveryInfo().recoveredFrom).toBe('backup');
            expect(recovered.recoveryInfo().corruptFiles.length).toBe(1);
            recovered.close();
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    test('migrates a large legacy state with many sessions and events', () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'durev-store-'));
        try {
            const file = path.join(dir, 'engine.json');
            const sessions: Array<Record<string, unknown>> = [];
            const events: Record<string, Array<Record<string, unknown>>> = {};
            for (let index = 0; index < 250; index += 1) {
                const id = `ses_bulk_${index}`;
                sessions.push({
                    id,
                    title: `Bulk ${index}`,
                    directory: '/repo',
                    agent: 'build',
                    model: 'test-model',
                    parent_id: null,
                    time_created: index,
                    time_updated: index,
                    cost: 0,
                    tokens_input: 0,
                    tokens_output: 0,
                    tokens_reasoning: 0,
                    history: [],
                    messages: [],
                    agent_rules: [],
                });
                events[id] = Array.from({ length: 50 }, (_value, eventIndex) => ({
                    key: `ev_${index}_${eventIndex}`,
                    event: { kind: 'text', text: `s${index}e${eventIndex}`, time: eventIndex },
                }));
            }
            fs.writeFileSync(file, JSON.stringify({ version: 1, next: 1000, sessions, events }));
            const startedAt = Date.now();
            const store = new EngineStore(file);
            expect(store.list().length).toBe(250);
            expect(store.readEvents('ses_bulk_0', 10)).toHaveLength(10);
            expect(store.readEvents('ses_bulk_10')).toHaveLength(50);
            expect(Date.now() - startedAt).toBeLessThan(5000);
            store.close();
            const reopened = new EngineStore(file);
            expect(reopened.list().length).toBe(250);
            expect(reopened.readEvents('ses_bulk_249').map((entry) => entry.key)).toContain('ev_249_49');
            reopened.close();
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    test('handles ten thousand events across hundreds of sessions without exceeding retention', () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'durev-store-'));
        try {
            const file = path.join(dir, 'engine.json');
            const store = new EngineStore(file);
            const sessionIds: string[] = [];
            for (let index = 0; index < 200; index += 1) {
                const session = store.create('/repo', 'test-model');
                sessionIds.push(session.id);
            }
            const startedAt = Date.now();
            for (let eventIndex = 0; eventIndex < 50; eventIndex += 1) {
                for (const sessionId of sessionIds) {
                    store.appendEvent(sessionId, { kind: 'text', text: `e${eventIndex}`, time: eventIndex });
                }
            }
            store.close();
            expect(Date.now() - startedAt).toBeLessThan(10000);
            const count = dbRow<{ count: number }>(file, 'SELECT COUNT(*) AS count FROM events');
            expect(count.count).toBe(10_000);
            const reopened = new EngineStore(file);
            expect(reopened.list().length).toBe(200);
            expect(reopened.readEvents(sessionIds[199], 5)).toHaveLength(5);
            expect(reopened.readEvents(sessionIds[199], 5).map((entry) => entry.event.kind)).toEqual([
                'text', 'text', 'text', 'text', 'text',
            ]);
            reopened.close();
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });
});
