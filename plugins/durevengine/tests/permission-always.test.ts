import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { describe, expect, test } from '@jest/globals';
import { DurevcodePlugin, TsAlwaysStore } from '../src/index';

function context(extra: Record<string, unknown> = {}): any {
    return {
        config: { fallbackOnly: true, model: 'test-model', ...extra },
        logger: { debug() {}, info() {}, warn() {}, error() {} },
        events: { emit() {}, on() { return () => {}; } },
    };
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('permission always', () => {
    test('always decision is recorded and suppresses the same ask', async () => {
        const plugin = new DurevcodePlugin();
        await plugin.initialize(context());
        const skills = (plugin as any).skills;
        const sid = 'ses_repro';
        const request = await skills.requestPermission(sid, 'write', '/repo/folder/file.txt');
        const pending = await skills.listPermissions(sid);
        expect(pending.map((p: any) => p.id)).toContain(request.id);
        const ok = await plugin.replyPermission(sid, request.id, 'always');
        expect(ok).toBe(true);
        expect(await skills.listPermissions(sid)).toEqual([]);
        const rules = await skills.listAlwaysRules();
        expect(rules).toContainEqual({ tool: 'write', pattern: '/repo/folder/*' });
        expect(await skills.checkRules('/repo', 'write', '/repo/folder/file.txt')).toBe('allow');
        expect(await skills.checkRules('/repo', 'write', '/repo/folder/other.ts')).toBe('allow');
        expect(await skills.checkRules('/repo', 'write', '/repo/another/file.ts')).toBe('ask');
        expect(await skills.checkRules('/repo', 'read', '.env')).toBe('deny');
        expect(await skills.checkRules('/repo', 'write', '/repo/.env')).toBe('deny');
        expect(await skills.checkRules('/repo', 'edit', '/repo/.env.local')).toBe('deny');
        expect(await skills.checkRules('/repo', 'write', '/repo/.env.example')).toBe('allow');
        expect(await skills.checkRules('/repo', 'bash', 'grep -rn SECRET .')).toBe('deny');
        expect(await skills.checkRules('/repo', 'bash', 'grep -n SECRET README.md')).toBe('ask');
    });

    test('always allow for one bash command does not grant other commands', async () => {
        const plugin = new DurevcodePlugin();
        await plugin.initialize(context());
        const skills = (plugin as any).skills;
        const sid = 'ses_bash_always';
        const request = await skills.requestPermission(sid, 'bash', 'git status --short');
        expect(await plugin.replyPermission(sid, request.id, 'always')).toBe(true);
        expect(await skills.listAlwaysRules()).toContainEqual({ tool: 'bash', pattern: 'git status --short' });
        expect(await skills.checkRules('/repo', 'bash', 'git status --short')).toBe('allow');
        expect(await skills.checkRules('/repo', 'bash', 'git push --force origin main')).toBe('ask');
        expect(await skills.checkRules('/repo', 'bash', 'git clean -fdx')).toBe('ask');
        expect(await skills.checkRules('/repo', 'bash', 'git status --short; rm -rf /')).toBe('ask');
        await plugin.shutdown();
    });

    test('always rules are cached until the permissions database changes', async () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'durev-perms-'));
        try {
            const db = path.join(dir, 'store.db');
            fs.writeFileSync(db, '');
            const plugin = new DurevcodePlugin();
            await plugin.initialize(context({ storePath: db, fallbackOnly: false }));
            const skills = (plugin as any).skills;
            const spy = jest.spyOn(skills, 'runBin').mockResolvedValue('write\t*\t\nbash\tgit *\t');
            expect(await skills.listAlwaysRules()).toEqual([
                { tool: 'write', pattern: '*' },
                { tool: 'bash', pattern: 'git *' },
            ]);
            expect(await skills.listAlwaysRules()).toEqual([
                { tool: 'write', pattern: '*' },
                { tool: 'bash', pattern: 'git *' },
            ]);
            expect(spy).toHaveBeenCalledTimes(1);
            expect(await skills.checkRules('/repo', 'write', '/repo/notes.txt')).toBe('allow');
            expect(await skills.checkRules('/repo', 'bash', 'git status')).toBe('allow');
            expect(spy).toHaveBeenCalledTimes(1);
            const later = new Date(Date.now() + 5000);
            fs.utimesSync(db, later, later);
            await skills.listAlwaysRules();
            expect(spy).toHaveBeenCalledTimes(2);
            const wal = `${db}-wal`;
            fs.writeFileSync(wal, '');
            await skills.listAlwaysRules();
            expect(spy).toHaveBeenCalledTimes(3);
            const laterWal = new Date(Date.now() + 10000);
            fs.utimesSync(wal, laterWal, laterWal);
            await skills.listAlwaysRules();
            expect(spy).toHaveBeenCalledTimes(4);
            spy.mockRestore();
            await plugin.shutdown();
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    test('always rules survive a plugin restart through the permissions database', async () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'durev-perms-'));
        try {
            const db = path.join(dir, 'permissions.db');
            const first = new DurevcodePlugin();
            await first.initialize(context({ permissionsPath: db }));
            const firstSkills = (first as any).skills;
            const request = await firstSkills.requestPermission('ses_persist', 'write', '/repo/folder/file.txt');
            expect(await first.replyPermission('ses_persist', request.id, 'always')).toBe(true);
            expect(await firstSkills.checkRules('/repo', 'write', '/repo/folder/file.txt')).toBe('allow');
            expect(await firstSkills.checkRules('/repo', 'write', '/repo/folder/second.ts')).toBe('allow');
            expect(await firstSkills.checkRules('/repo', 'write', '/repo/another/file.ts')).toBe('ask');
            await first.shutdown();

            const second = new DurevcodePlugin();
            await second.initialize(context({ permissionsPath: db }));
            const secondSkills = (second as any).skills;
            expect(await secondSkills.listAlwaysRules()).toContainEqual({ tool: 'write', pattern: '/repo/folder/*' });
            expect(await secondSkills.checkRules('/repo', 'write', '/repo/folder/file.txt')).toBe('allow');
            expect(await secondSkills.checkRules('/repo', 'write', '/repo/folder/second.ts')).toBe('allow');
            expect(await secondSkills.checkRules('/repo', 'write', '/repo/another/file.ts')).toBe('ask');
            expect(await secondSkills.checkRules('/repo', 'read', '.env')).toBe('deny');
            await second.shutdown();
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    test('removing an always rule is scoped to its root', async () => {
        const plugin = new DurevcodePlugin();
        await plugin.initialize(context());
        const skills = (plugin as any).skills;
        await skills.addAlwaysRule('write', '/repo/folder/*', '/repo');
        await skills.addAlwaysRule('write', '/repo/folder/*', '/other');
        expect(await skills.checkRules('/repo', 'write', '/repo/folder/file.txt')).toBe('allow');
        expect(await skills.checkRules('/other', 'write', '/repo/folder/file.txt')).toBe('allow');
        expect(await skills.removeAlwaysRule('write', '/repo/folder/*', '/repo')).toBe(true);
        expect(await skills.checkRules('/repo', 'write', '/repo/folder/file.txt')).toBe('ask');
        expect(await skills.checkRules('/other', 'write', '/repo/folder/file.txt')).toBe('allow');
        expect(await skills.removeAlwaysRule('write', '/repo/folder/*', '/other')).toBe(true);
        await plugin.shutdown();
    });

    test('always rules fall back to a JSON store when SQLite is unavailable', () => {        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'durev-perms-json-'));
        try {
            const target = path.join(dir, 'folder');
            fs.mkdirSync(target);
            const first = new TsAlwaysStore(target);
            first.add('bash', 'git *');
            const second = new TsAlwaysStore(target);
            expect(second.list()).toContainEqual({ tool: 'bash', pattern: 'git *' });
            expect(second.remove('bash', 'git *')).toBe(true);
            const third = new TsAlwaysStore(target);
            expect(third.list()).toEqual([]);
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    test('an unknown request does not persist an always rule', async () => {
        const plugin = new DurevcodePlugin();
        await plugin.initialize(context());
        const skills = (plugin as any).skills;
        const sid = 'ses_repro_missing';
        expect(await plugin.replyPermission(sid, 'per_missing', 'always')).toBe(false);
        expect(await skills.listAlwaysRules()).toEqual([]);
    });

    test('approval waiter sees a once decision', async () => {
        const plugin = new DurevcodePlugin();
        await plugin.initialize(context());
        const skills = (plugin as any).skills;
        const sid = 'ses_repro2';
        const req = await (skills as any).requestToolApproval(sid, 'bash', 'cargo test');
        const ctrl = new AbortController();
        const waiter = (skills as any).awaitApproval(sid, req.id, { approvalTimeoutMs: 3000 }, ctrl.signal);
        await wait(60);
        expect((await skills.listPermissions(sid)).map((p: any) => p.id)).toContain(req.id);
        await plugin.replyPermission(sid, req.id, 'once');
        expect(await waiter).toBe('once');
    });

    test('an always allow beats the gated session ask instead of asking again', async () => {
        const plugin = new DurevcodePlugin();
        await plugin.initialize(context());
        const skills = (plugin as any).skills;
        const sid = 'ses_precedence';
        const request = await skills.requestPermission(sid, 'write', '/repo/folder/file.txt');
        expect(await plugin.replyPermission(sid, request.id, 'always')).toBe(true);
        const ask = jest.spyOn(skills, 'requestToolApproval').mockImplementation(async () => {
            throw new Error('the always allow must not ask again');
        });
        const opts = {
            root: '/repo',
            agentRules: [
                { permission: 'edit', pattern: '*', action: 'ask' },
                { permission: 'external_directory', pattern: '*', action: 'ask' },
                { permission: 'bash', pattern: '*', action: 'ask' },
            ],
        };
        const allowed = await skills.authorize(
            sid,
            opts,
            'write',
            ['/repo/folder/file.txt', '/repo/folder/file.txt'],
            new AbortController().signal,
        );
        expect(allowed).toBe(true);
        expect(ask).not.toHaveBeenCalled();
        ask.mockRestore();

        const denied = await skills.authorize(
            sid,
            { root: '/repo', agentRules: [{ permission: 'edit', pattern: '*', action: 'deny' }] },
            'write',
            ['/repo/folder/file.txt'],
            new AbortController().signal,
        );
        expect(denied).toBe('denied by session policy');
    });

    test('suggest pattern scopes file decisions to the containing folder', async () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'durev-pattern-'));
        try {
            const folder = path.join(dir, 'src');
            fs.mkdirSync(folder);
            const plugin = new DurevcodePlugin();
            await plugin.initialize(context());
            const skills = (plugin as any).skills;
            expect(skills.suggestPattern('write', path.join(folder, 'a.ts'))).toBe(`${folder}/*`);
            expect(skills.suggestPattern('write', path.join(folder, 'b.ts'))).toBe(`${folder}/*`);
            expect(skills.suggestPattern('external', folder)).toBe(`${folder}/*`);
            expect(skills.suggestPattern('bash', 'git status --short')).toBe('git status --short');
            expect(skills.suggestPattern('read', 'notes/a.txt')).toBe('notes/*');
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    test('project files above the session root are not external', async () => {
        const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'durev-scope-'));
        try {
            const root = path.join(repo, 'agents', 'durevcode');
            const target = path.join(repo, 'plugins', 'crypton', 'src', 'index.ts');
            fs.mkdirSync(root, { recursive: true });
            fs.mkdirSync(path.dirname(target), { recursive: true });
            fs.writeFileSync(target, 'export const marker = 1;\n');
            const outside = path.join(os.tmpdir(), `durev-outside-${Date.now()}.ts`);
            const plugin = new DurevcodePlugin();
            await plugin.initialize(context());
            const skills = (plugin as any).skills;
            const roots = { primary: root, project: repo };
            expect((skills as any).externalPathForCall(roots, { name: 'read', args: { path: target } })).toBeNull();
            expect((skills as any).externalPathForCall(roots, { name: 'read', args: { path: outside } })).toBe(outside);
        } finally {
            fs.rmSync(repo, { recursive: true, force: true });
        }
    });
});
