import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    ClaudeCodePlugin,
    flushPendingStep,
    parseTranscriptChunk,
    type ClaudeTranscriptState,
} from '../src/index.js';

function blankCursor(sessionId: string): ClaudeTranscriptState {
    return {
        offset: 0,
        claudeSessionId: sessionId,
        directory: '',
        model: '',
        title: '',
        titleSet: false,
        tools: {},
        parsedAt: 0,
        lastSeenAt: 0,
    };
}

const TIMESTAMP = '2026-12-04T10:00:00.000Z';

function cliLine(line: Record<string, unknown>): string {
    return JSON.stringify({
        version: '2.1.336',
        userType: 'external',
        entrypoint: 'cli',
        cwd: '/repo',
        sessionId: 'claude-1',
        timestamp: TIMESTAMP,
        isSidechain: false,
        ...line,
    });
}

function userPrompt(text: string, uuid: string, cwd = '/repo'): string {
    return cliLine({
        type: 'user',
        uuid,
        cwd,
        promptSource: 'typed',
        message: { role: 'user', content: text },
    });
}

function assistant(
    request: string,
    uuid: string,
    content: unknown[],
    stop: string,
): string {
    return cliLine({
        type: 'assistant',
        uuid,
        requestRef: request,
        message: {
            id: `msg-${request}`,
            role: 'assistant',
            model: 'claude-haiku-5-5',
            content,
            stop_reason: stop,
            usage: {
                input_tokens: 7,
                output_tokens: 11,
                cache_read_input_tokens: 3,
                cache_creation_input_tokens: 2,
                output_tokens_details: { thinking_tokens: 4 },
            },
        },
    });
}

function toolResult(uuid: string, toolId: string, content: string): string {
    return cliLine({
        type: 'user',
        uuid,
        message: {
            role: 'user',
            content: [{ type: 'tool_result', tool_use_id: toolId, content }],
        },
        toolUseResult: { stdout: content },
    });
}

describe('Claude transcript parser', () => {
    test('projects user, assistant, tool and step events from the CLI transcript', () => {
        const cursor = blankCursor('claude-1');
        const options = { root: '/repo', watchAll: false };
        const first = parseTranscriptChunk([
            cliLine({
                type: 'user',
                uuid: 'summary-1',
                isCompactSummary: true,
                message: { role: 'user', content: 'This session is being continued from a previous conversation' },
            }),
            userPrompt('Fix the build', 'u1'),
            assistant('r1', 'a1', [{ type: 'thinking', thinking: 'Plan it' }], 'tool_use'),
            assistant('r1', 'a2', [{ type: 'text', text: 'Running tests' }], 'tool_use'),
            assistant('r1', 'a3', [{ type: 'tool_use', id: 'tool-1', name: 'Bash', input: { command: 'make' } }], 'tool_use'),
            toolResult('u2', 'tool-1', 'all green'),
            JSON.stringify({ type: 'cost-state', sessionId: 'claude-1', totalCostUSD: 0.25 }),
        ], cursor, options);

        expect(first.prompt).toBe(true);
        expect(first.title).toBe('Fix the build');
        expect(first.cost).toBe(0.25);
        expect(cursor.directory).toBe('/repo');
        expect(cursor.model).toBe('claude-haiku-5-5');
        expect(cursor.usage).toEqual({ input: 7, output: 11, reasoning: 4, cacheRead: 3, cacheWrite: 2 });
        expect(first.events.map((entry) => entry.event.kind)).toEqual([
            'user',
            'reasoning',
            'text',
            'tool',
            'tool',
        ]);
        const running = first.events[3].event;
        const finished = first.events[4].event;
        expect(running.kind === 'tool' ? running.status : '').toBe('running');
        expect(finished.kind === 'tool' ? finished.status : '').toBe('ok');
        expect(finished.kind === 'tool' ? finished.tool : '').toBe('Bash');
        expect(finished.kind === 'tool' ? finished.output : '').toBe('all green');
        expect(cursor.pendingStep).toBeUndefined();

        const second = parseTranscriptChunk([
            assistant('r2', 'a4', [{ type: 'thinking', thinking: 'Final pass' }], 'end_turn'),
            assistant('r2', 'a5', [{ type: 'text', text: 'Done' }], 'end_turn'),
        ], cursor, options);
        expect(second.events.map((entry) => entry.event.kind)).toEqual(['reasoning', 'text']);
        expect(cursor.pendingStep?.request).toBe('r2');

        const boundary = parseTranscriptChunk([
            JSON.stringify({ type: 'last-prompt', lastPrompt: 'Done', sessionId: 'claude-1' }),
        ], cursor, options);
        const step = boundary.events.find((entry) => entry.event.kind === 'step');
        expect(step?.event.kind === 'step' ? step.event.finish : '').toBe('stop');
        expect(step?.event.kind === 'step' ? step.event.tokensOut : 0).toBe(11);
        expect(cursor.pendingStep).toBeUndefined();
    });

    test('idle flush emits a pending step once', () => {
        const cursor = blankCursor('claude-1');
        parseTranscriptChunk([
            assistant('r1', 'a1', [{ type: 'text', text: 'Done' }], 'end_turn'),
        ], cursor, { root: '/repo', watchAll: false });
        const events = flushPendingStep(cursor);
        expect(events).toHaveLength(1);
        expect(events[0].event.kind).toBe('step');
        expect(flushPendingStep(cursor)).toEqual([]);
    });

    test('skips SDK sessions, sidechains, meta prompts and foreign directories', () => {
        const cursor = blankCursor('claude-1');
        const options = { root: '/repo', watchAll: false };
        const sdk = cliLine({
            type: 'assistant',
            uuid: 'sdk-1',
            entrypoint: 'sdk-cli',
            promptSource: 'sdk',
            message: { id: 'sdk', content: [{ type: 'text', text: 'bot text' }], stop_reason: 'end_turn' },
        });
        const side = userPrompt('side prompt', 'side-1').replace('"isSidechain":false', '"isSidechain":true');
        const meta = cliLine({
            type: 'user',
            uuid: 'meta-1',
            isMeta: true,
            message: { role: 'user', content: '<local-command-caveat>hidden</local-command-caveat>' },
        });
        const parsed = parseTranscriptChunk([sdk, side, meta], cursor, options);
        expect(parsed.events).toEqual([]);
        expect(parsed.ignored).toBe(false);

        const foreign = parseTranscriptChunk([
            userPrompt('outside', 'u9').replace('"/repo"', '"/other"'),
        ], blankCursor('claude-2'), options);
        expect(foreign.ignored).toBe(true);
    });
});

function fakeControl() {
    const rows = new Map<string, Record<string, unknown>>();
    return {
        rows,
        control: {
            listSessions: async () => [...rows.values()],
            getSession: async (id: string) => rows.get(id) ?? null,
            createSession: async (directory: string) => {
                const row = {
                    id: `ses_ext_${rows.size + 1}`,
                    title: 'Session',
                    directory,
                    agent: '',
                    model: '',
                    time_created: Date.now(),
                    time_updated: Date.now(),
                    cost: 0,
                    tokens_input: 0,
                    tokens_output: 0,
                    tokens_reasoning: 0,
                };
                rows.set(row.id, row);
                return row;
            },
            renameSession: async (id: string, title: string) => {
                const row = rows.get(id);
                if (!row) return false;
                row.title = title;
                return true;
            },
            deleteSession: async (id: string) => rows.delete(id),
            listModels: async () => [],
            getModelLimit: async () => null,
            getUsageLimits: async () => null,
            listSkills: async () => [],
            listProviders: async () => [],
            listAgents: async () => [],
        } as any,
    };
}

function fakeContext(config: Record<string, unknown>) {
    return {
        config,
        events: { emit: () => {}, on: () => {}, off: () => {} },
        logger: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
    } as any;
}

async function waitFor(check: () => boolean | Promise<boolean>, timeoutMs = 4000): Promise<void> {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
        if (await check()) return;
        await new Promise((resolve) => setTimeout(resolve, 30));
    }
    throw new Error('timed out waiting for the transcript watcher');
}

describe('Claude transcript watcher', () => {
    let dir = '';
    let projects = '';
    let root = '';
    let plugin: ClaudeCodePlugin;
    let control: ReturnType<typeof fakeControl>;

    beforeEach(async () => {
        dir = mkdtempSync(join(tmpdir(), 'claudecode-watch-'));
        projects = join(dir, 'projects');
        root = join(dir, 'repo');
        mkdirSync(root, { recursive: true });
        mkdirSync(join(projects, '-repo'), { recursive: true });
        control = fakeControl();
        plugin = new ClaudeCodePlugin(control.control);
        await plugin.initialize(fakeContext({
            binPath: '/bin/true',
            model: 'opencode-go/claude-haiku-5-5',
            permissionMode: 'acceptEdits',
            allowedTools: 'Read',
            timeoutMs: 10000,
            maxTurns: 5,
            statePath: join(dir, 'state.json'),
            eventDir: join(dir, 'events'),
            watchExternal: true,
            watchRoot: root,
            projectsDir: projects,
            watchPollMs: 25,
            watchAll: false,
            watchBackfillMinutes: 0,
            continueExternal: true,
            externalIdleMs: 60000,
        }));
        await plugin.onActivate();
    });

    afterEach(async () => {
        await plugin.shutdown();
        rmSync(dir, { recursive: true, force: true });
    });

    test('adopts a live CLI session and streams its events', async () => {
        const file = join(projects, '-repo', 'claude-live.jsonl');
        writeFileSync(file, '', 'utf-8');
        appendFileSync(file, [
            userPrompt('Investigate the failure', 'u1', root),
            assistant('r1', 'a1', [{ type: 'text', text: 'Looking into it' }], 'end_turn'),
            '',
        ].join('\n'), 'utf-8');

        await waitFor(async () => (await plugin.listSessions()).some((row) => row.external === true));
        const rows = await plugin.listSessions();
        const external = rows.find((row) => row.external === true);
        expect(external).toBeDefined();
        expect(external?.title).toBe('Investigate the failure');
        expect(external?.directory).toBe(root);
        expect(external?.model).toContain('claude-haiku-5-5');
        expect(control.rows.size).toBe(0);
        expect((await plugin.getSession(external!.id))?.external).toBe(true);

        control.control.listSessions = async () => {
            throw new Error('opencode down');
        };
        const degraded = await plugin.listSessions();
        expect(degraded.some((row) => row.id === external!.id && row.external === true)).toBe(true);

        await waitFor(async () => {
            const events = await plugin.readEvents(external!.id);
            return events.some((entry) => entry.event.kind === 'step');
        });
        const events = await plugin.readEvents(external!.id);
        expect(events.map((entry) => entry.event.kind)).toEqual(['user', 'text', 'step']);

        const busy = await plugin.sendPrompt(external!.id, 'from telegram');
        expect(busy).toEqual({ admitted: false, busy: true });
    });

    test('ignores sdk-cli lines and sessions outside the watch root', async () => {
        const file = join(projects, '-repo', 'claude-live.jsonl');
        writeFileSync(file, '', 'utf-8');
        appendFileSync(file, `${userPrompt('Real prompt', 'u1', root)}\n`, 'utf-8');
        await waitFor(async () => (await plugin.listSessions()).some((row) => row.external === true));
        const external = (await plugin.listSessions()).find((row) => row.external === true)!;
        const before = (await plugin.readEvents(external.id)).length;

        appendFileSync(file, [
            cliLine({
                type: 'assistant',
                uuid: 'sdk-1',
                entrypoint: 'sdk-cli',
                promptSource: 'sdk',
                message: { id: 'sdk', content: [{ type: 'text', text: 'hidden' }], stop_reason: 'end_turn' },
            }),
            '',
        ].join('\n'), 'utf-8');
        await new Promise((resolve) => setTimeout(resolve, 150));
        expect((await plugin.readEvents(external.id)).length).toBe(before);

        mkdirSync(join(projects, '-other'), { recursive: true });
        const foreign = join(projects, '-other', 'claude-foreign.jsonl');
        writeFileSync(foreign, `${userPrompt('Outside', 'u2', '/elsewhere')}\n`, 'utf-8');
        await new Promise((resolve) => setTimeout(resolve, 200));
        expect((await plugin.listSessions()).filter((row) => row.external === true)).toHaveLength(1);
    });

    test('fs.watch delivers transcript appends without waiting for the poll interval', async () => {
        const fresh = mkdtempSync(join(tmpdir(), 'claudecode-watch-fast-'));
        const freshProjects = join(fresh, 'projects');
        const freshRoot = join(fresh, 'repo');
        mkdirSync(join(freshProjects, '-repo'), { recursive: true });
        mkdirSync(freshRoot, { recursive: true });
        const fastPlugin = new ClaudeCodePlugin(fakeControl().control);
        try {
            await fastPlugin.initialize(fakeContext({
                binPath: '/bin/true',
                model: 'opencode-go/claude-haiku-5-5',
                permissionMode: 'acceptEdits',
                allowedTools: 'Read',
                timeoutMs: 10000,
                maxTurns: 5,
                statePath: join(fresh, 'state.json'),
                eventDir: join(fresh, 'events'),
                watchExternal: true,
                watchRoot: freshRoot,
                projectsDir: freshProjects,
                watchPollMs: 60000,
                watchAll: false,
                watchBackfillMinutes: 0,
                continueExternal: true,
                externalIdleMs: 60000,
            }));
            await fastPlugin.onActivate();
            const file = join(freshProjects, '-repo', 'claude-fast.jsonl');
            writeFileSync(file, '', 'utf-8');
            appendFileSync(file, `${userPrompt('Watch this', 'u1', freshRoot)}\n`, 'utf-8');
            await waitFor(async () => (await fastPlugin.listSessions()).some((row) => row.external === true), 1500);
            const external = (await fastPlugin.listSessions()).find((row) => row.external === true)!;
            appendFileSync(file, `${assistant('r1', 'a1', [{ type: 'text', text: 'Arrived fast' }], 'end_turn')}\n`, 'utf-8');
            await waitFor(async () => (await fastPlugin.readEvents(external.id))
                .some((entry) => entry.event.kind === 'text' && entry.event.text.includes('Arrived fast')), 1500);
        } finally {
            await fastPlugin.shutdown();
            rmSync(fresh, { recursive: true, force: true });
        }
    });

    test('stops mirroring a deleted session', async () => {
        const file = join(projects, '-repo', 'claude-live.jsonl');
        writeFileSync(file, '', 'utf-8');
        appendFileSync(file, `${userPrompt('Delete me', 'u1', root)}\n`, 'utf-8');
        await waitFor(async () => (await plugin.listSessions()).some((row) => row.external === true));
        const external = (await plugin.listSessions()).find((row) => row.external === true)!;
        expect(await plugin.deleteSession(external.id)).toBe(true);

        appendFileSync(file, `${userPrompt('Back again', 'u2', root)}\n`, 'utf-8');
        await new Promise((resolve) => setTimeout(resolve, 200));
        expect((await plugin.listSessions()).some((row) => row.external === true)).toBe(false);
    });
});
