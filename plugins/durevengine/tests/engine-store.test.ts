import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { EngineStore } from '../src/engine-store';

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

            const before = JSON.parse(fs.readFileSync(file, 'utf8')) as {
                sessions: Array<{ tokens_input: number }>;
            };
            expect(before.sessions[0].tokens_input).toBe(0);

            store.close();
            const after = JSON.parse(fs.readFileSync(file, 'utf8')) as {
                sessions: Array<{ tokens_input: number; tokens_output: number; cost: number }>;
            };
            expect(after.sessions[0].tokens_input).toBe(6);
            expect(after.sessions[0].tokens_output).toBe(8);
            expect(after.sessions[0].cost).toBeCloseTo(0.75);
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
            const before = JSON.parse(fs.readFileSync(file, 'utf8')) as {
                sessions: Array<{ tokens_input: number }>;
            };
            expect(before.sessions[0].tokens_input).toBe(0);
            process.emit('exit', 0);
            const after = JSON.parse(fs.readFileSync(file, 'utf8')) as {
                sessions: Array<{ tokens_input: number; tokens_output: number }>;
            };
            expect(after.sessions[0].tokens_input).toBe(5);
            expect(after.sessions[0].tokens_output).toBe(2);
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
            expect(store.lastWriteError()).toMatch(/ENOTDIR|not a directory|EEXIST/i);
            store.close();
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
});
