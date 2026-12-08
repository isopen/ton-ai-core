import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { describe, expect, test } from '@jest/globals';
import { DurevcodePlugin } from '../src/index';

function context(): any {
    return {
        config: { fallbackOnly: true, model: 'test-model' },
        logger: { debug() {}, info() {}, warn() {}, error() {} },
        events: { emit() {}, on() { return () => {}; } },
    };
}

async function plugin(): Promise<DurevcodePlugin> {
    const instance = new DurevcodePlugin();
    await instance.initialize(context());
    return instance;
}

describe('gated tool fallback', () => {
    test('refuses a write without a granted permission', async () => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'durev-gate-'));
        try {
            const engine = await plugin();
            await engine.requestPermission('ses_gate', 'write', 'a.txt');
            await expect(engine.runGatedTool(root, 'ses_gate', 'per_missing', 'write', ['a.txt', 'x']))
                .rejects.toThrow('denied');
            expect(fs.existsSync(path.join(root, 'a.txt'))).toBe(false);
        } finally {
            fs.rmSync(root, { recursive: true, force: true });
        }
    });

    test('writes after the matching permission is granted once', async () => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'durev-gate-'));
        try {
            const engine = await plugin();
            const req = await engine.requestPermission('ses_gate', 'write', 'a.txt');
            expect(await engine.replyPermission('ses_gate', req.id, 'once')).toBe(true);
            const result = await engine.runGatedTool(root, 'ses_gate', req.id, 'write', ['a.txt', 'x']);
            expect(result.engine).toBe('ts');
            expect(fs.readFileSync(path.join(root, 'a.txt'), 'utf8')).toBe('x');
        } finally {
            fs.rmSync(root, { recursive: true, force: true });
        }
    });

    test('refuses a permission granted for another resource', async () => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'durev-gate-'));
        try {
            const engine = await plugin();
            const req = await engine.requestPermission('ses_gate', 'write', 'b.txt');
            await engine.replyPermission('ses_gate', req.id, 'once');
            await expect(engine.runGatedTool(root, 'ses_gate', req.id, 'write', ['a.txt', 'x']))
                .rejects.toThrow('denied');
            expect(fs.existsSync(path.join(root, 'a.txt'))).toBe(false);
        } finally {
            fs.rmSync(root, { recursive: true, force: true });
        }
    });

    test('never executes a bash command that reads a protected .env file', async () => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'durev-gate-'));
        fs.writeFileSync(path.join(root, '.env'), 'TOPSECRET=1\n');
        try {
            const engine = await plugin();
            const req = await engine.requestPermission('ses_gate', 'bash', 'cat .env');
            await engine.replyPermission('ses_gate', req.id, 'once');
            await expect(engine.runGatedTool(root, 'ses_gate', req.id, 'bash', ['cat .env']))
                .rejects.toThrow(/secret guard/);
        } finally {
            fs.rmSync(root, { recursive: true, force: true });
        }
    });

    test('matches a bash permission against the whole command', async () => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'durev-gate-'));
        try {
            const engine = await plugin();
            const req = await engine.requestPermission('ses_gate', 'bash', 'printf hello');
            await engine.replyPermission('ses_gate', req.id, 'once');
            const result = await engine.runGatedTool(root, 'ses_gate', req.id, 'bash', ['printf hello']);
            expect(result.engine).toBe('ts');
            expect(result.output).toContain('hello');
        } finally {
            fs.rmSync(root, { recursive: true, force: true });
        }
    });
});
