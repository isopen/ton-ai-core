import { spawnSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const pluginPath = join(__dirname, '..', 'bridge', 'durevengine-tools.js');
const installedPath = join(__dirname, '..', '.opencode', 'plugins', 'durevengine-tools.js');

interface BridgeResult {
    body: string;
    calls: Array<Record<string, unknown>>;
}

async function runBridge(dir: string, records: unknown[]): Promise<BridgeResult> {
    const sse = [...records.map((record) => `data: ${JSON.stringify(record)}\n\n`), 'data: [DONE]\n\n'].join('');
    const script = `
        const hooks = {};
        const ctx = {
          session: {
            hook: async (name, callback) => {
              hooks[name] = callback;
              return { dispose: () => undefined };
            },
          },
        };
        const plugin = (await import(${JSON.stringify(`file://${pluginPath}`)})).default;
        await plugin.setup(ctx);
        const sse = ${JSON.stringify(sse)};
        const encoder = new TextEncoder();
        const response = new Response(new ReadableStream({
          start(controller) {
            controller.enqueue(encoder.encode(sse));
            controller.close();
          },
        }), { status: 200, headers: { 'content-type': 'text/event-stream' } });
        const event = { kind: 'primary', sessionID: 'ses_test', response };
        await hooks['http.response'](event);
        const body = await event.response.text();
        process.stdout.write(JSON.stringify({ body }));
    `;
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
        cwd: join(__dirname, '..'),
        env: { ...process.env, DUREVCODE_TOOL_BRIDGE_DIR: dir },
        encoding: 'utf8',
        timeout: 20000,
    });
    expect(result.status).toBe(0);
    expect(result.stderr).not.toMatch(/Error|TypeError/);
    const body = (JSON.parse(result.stdout) as { body: string }).body;
    const calls = (await fs.readFile(join(dir, 'ses_test.calls.jsonl'), 'utf8'))
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line) as Record<string, unknown>);
    return { body, calls };
}

async function withBridgeDir(run: (dir: string) => Promise<void>): Promise<void> {
    const dir = await fs.mkdtemp(join(tmpdir(), 'durev-sse-'));
    const previous = process.env.DUREVCODE_TOOL_BRIDGE_DIR;
    process.env.DUREVCODE_TOOL_BRIDGE_DIR = dir;
    try {
        await fs.writeFile(
            join(dir, 'ses_test.config.json'),
            JSON.stringify({
                turnId: 'turn_1',
                tools: [{
                    name: 'read',
                    description: 'Read a file',
                    parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
                }],
            }),
            'utf8',
        );
        await run(dir);
    } finally {
        if (previous === undefined) delete process.env.DUREVCODE_TOOL_BRIDGE_DIR;
        else process.env.DUREVCODE_TOOL_BRIDGE_DIR = previous;
        await fs.rm(dir, { recursive: true, force: true });
    }
}

describe('DurevEngine local OpenCode tool bridge', () => {
    test('the installed bridge plugin matches the versioned source', async () => {
        const result = spawnSync(process.execPath, [join(__dirname, '..', 'scripts', 'install-bridge.cjs')], {
            cwd: join(__dirname, '..'),
            encoding: 'utf8',
            timeout: 20000,
        });
        expect(result.status).toBe(0);
        expect(await fs.readFile(installedPath, 'utf8')).toBe(await fs.readFile(pluginPath, 'utf8'));
    });

    test('replaces an SSE response with byte chunks and stores native tool calls', async () => {
        await withBridgeDir(async (dir) => {
            const { body, calls } = await runBridge(dir, [
                {
                    id: 'chatcmpl-1',
                    choices: [{
                        index: 0,
                        delta: {
                            tool_calls: [{
                                index: 0,
                                id: 'call_1',
                                type: 'function',
                                function: { name: 'read', arguments: '{"path":"package.json"}' },
                            }],
                        },
                    }],
                },
                {
                    id: 'chatcmpl-1',
                    choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }],
                },
            ]);

            expect(body).toContain('"finish_reason":"tool_calls"');
            expect(body).not.toContain('"tool_calls":[');
            expect(body).toContain('data: [DONE]');
            expect(calls).toContainEqual({
                turnId: 'turn_1',
                id: 'call_1',
                name: 'read',
                args: { path: 'package.json' },
            });
            expect(calls).toContainEqual({ turnId: 'turn_1', done: true });
        });
    });

    test('fragmented names are joined once and malformed arguments are not dropped', async () => {
        await withBridgeDir(async (dir) => {
            const { calls } = await runBridge(dir, [
                {
                    choices: [{
                        index: 0,
                        delta: {
                            tool_calls: [
                                { index: 0, id: 'call_1', function: { name: 're', arguments: '{"pa' } },
                                { index: 1, id: 'call_2', function: { name: 'bash', arguments: '{"cmd":' } },
                            ],
                        },
                    }],
                },
                {
                    choices: [{
                        index: 0,
                        delta: {
                            tool_calls: [{ index: 0, function: { name: 'ad', arguments: 'th":"a.ts"}' } }],
                        },
                    }],
                },
                {
                    choices: [{
                        index: 0,
                        delta: {
                            tool_calls: [{ index: 0, function: { name: 'read', arguments: '{"path":"a.ts"}' } }],
                        },
                    }],
                },
            ]);

            expect(calls).toContainEqual({
                turnId: 'turn_1',
                id: 'call_1',
                name: 'read',
                args: { path: 'a.ts' },
            });
            expect(calls).toContainEqual({
                turnId: 'turn_1',
                id: 'call_2',
                name: 'bash',
                args: {},
            });
            expect(calls.filter((record) => record.name === 'read')).toHaveLength(1);
            expect(calls).toContainEqual({ turnId: 'turn_1', done: true });
        });
    });
});
