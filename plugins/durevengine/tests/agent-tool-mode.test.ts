import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { DurevcodeComponents } from '../src/components';
import { DurevcodeSkills } from '../src/skills';
import type { ChatProvider, ProviderChatMessage, ProviderChatOptions } from '../src/provider';

function context(): any {
    return {
        logger: { debug: () => undefined, info: () => undefined, warn: () => undefined, error: () => undefined },
        config: {},
        events: { emit: () => undefined, on: () => undefined },
    };
}

function skillsWith(provider: ChatProvider, config: Record<string, unknown> = {}): DurevcodeSkills {
    const ctx = context();
    return new DurevcodeSkills(ctx, new DurevcodeComponents(ctx), {
        fallbackOnly: true,
        chatProvider: provider,
        ...config,
    } as any);
}

function workspace(): string {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'durev-agent-mode-'));
    fs.writeFileSync(path.join(root, 'a.txt'), 'file-bytes');
    return root;
}

describe('durevengine agent mode for models without native tools', () => {
    test('a provider with nativeTools=false runs the full agent loop from text calls', async () => {
        const root = workspace();
        const seen: Array<{ messages: ProviderChatMessage[]; options: ProviderChatOptions }> = [];
        const events: Array<{ kind: string; text?: string; status?: string; tool?: string; summary?: string }> = [];
        const provider: ChatProvider = {
            name: 'local',
            nativeTools: false,
            async chat(messages, options) {
                seen.push({ messages, options });
                if (seen.length === 1) {
                    return {
                        text: 'Checking the file.\n<tool>\n{"name":"read","arguments":{"path":"a.txt"}}\n</tool>',
                        calls: [],
                        usage: { in: 10, out: 12 },
                    };
                }
                return { text: 'Done: file-bytes', calls: [], usage: { in: 20, out: 4 } };
            },
            async models() {
                return [];
            },
        };
        const skills = skillsWith(provider);
        try {
            const result = await skills.runAgent('ses_text', 'read a.txt', {
                root,
                tools: ['read'],
                maxTurns: 4,
                onEvent: (event) => events.push(event as { kind: string; text?: string }),
            });
            expect(result.text).toBe('Done: file-bytes');
            expect(result.turns).toBe(2);
            expect(seen).toHaveLength(2);
            expect(seen.every((turn) => turn.options.tools === undefined)).toBe(true);
            expect(seen[0].messages[0].role).toBe('system');
            expect(seen[0].messages[0].content).toContain('TOOL CALLING');
            expect(seen[0].messages[0].content).toContain('"name":"read"');
            expect(seen[1].messages).toEqual(expect.arrayContaining([
                expect.objectContaining({ role: 'assistant', content: expect.stringContaining('<tool name="read"') }),
                expect.objectContaining({ role: 'user', content: expect.stringContaining('<tool_result') }),
                expect.objectContaining({ role: 'user', content: expect.stringContaining('file-bytes') }),
            ]));
            const visible = events.filter((event) => event.kind === 'text').map((event) => event.text || '').join('');
            expect(visible).not.toContain('<tool');
            expect(visible).not.toContain('"arguments"');
            expect(visible).toContain('Done: file-bytes');
            const toolEvents = events.filter((event) => event.kind === 'tool');
            expect(toolEvents.map((event) => event.status)).toEqual(['running', 'completed']);
            expect(toolEvents[0].summary).toContain('a.txt');
        } finally {
            fs.rmSync(root, { recursive: true, force: true });
        }
    });

    test('auto mode parses text calls even when a provider forgets to declare its capability', async () => {
        const root = workspace();
        const seen: ProviderChatMessage[][] = [];
        const provider: ChatProvider = {
            name: 'unknown-provider',
            async chat(messages) {
                seen.push(messages);
                if (seen.length === 1) {
                    return { text: '<tool>{"name":"read","args":{"path":"a.txt"}}</tool>', calls: [], usage: { in: 1, out: 1 } };
                }
                return { text: 'finished', calls: [], usage: { in: 1, out: 1 } };
            },
            async models() {
                return [];
            },
        };
        const skills = skillsWith(provider);
        try {
            const result = await skills.runAgent('ses_auto', 'read', { root, tools: ['read'], maxTurns: 3 });
            expect(result.text).toBe('finished');
            expect(result.turns).toBe(2);
            expect(seen[0][0].content).not.toContain('TOOL CALLING');
        } finally {
            fs.rmSync(root, { recursive: true, force: true });
        }
    });

    test('explicit text mode overrides a native-capable provider', async () => {
        const seen: ProviderChatOptions[] = [];
        const provider: ChatProvider = {
            name: 'cloudru',
            nativeTools: true,
            async chat(_messages, options) {
                seen.push(options);
                return { text: 'ok', calls: [], usage: { in: 1, out: 1 } };
            },
            async models() {
                return [];
            },
        };
        const skills = skillsWith(provider, { toolMode: 'text' });
        await skills.runAgent('ses_forced', 'hello', { root: '/repo', tools: ['read'], maxTurns: 1 });
        expect(seen[0].tools).toBeUndefined();
    });

    test('native tools sustain a real read -> write -> verify loop', async () => {
        const root = workspace();
        const seen: Array<{ messages: ProviderChatMessage[]; options: ProviderChatOptions }> = [];
        const provider: ChatProvider = {
            name: 'modelsdev',
            nativeTools: true,
            async chat(messages, options) {
                seen.push({ messages, options });
                switch (seen.length) {
                    case 1:
                        return {
                            text: '',
                            calls: [{ id: 'call_1', name: 'read', args: { path: 'a.txt' } }],
                            usage: { in: 10, out: 2 },
                        };
                    case 2:
                        return {
                            text: '',
                            calls: [{ id: 'call_2', name: 'write', args: { path: 'a.txt', content: 'file-bytes-v2' } }],
                            usage: { in: 12, out: 3 },
                        };
                    case 3:
                        return {
                            text: 'I will verify the file now.',
                            calls: [],
                            usage: { in: 14, out: 2 },
                        };
                    case 4:
                        return {
                            text: '',
                            calls: [{ id: 'call_4', name: 'read', args: { path: 'a.txt' } }],
                            usage: { in: 15, out: 2 },
                        };
                    default:
                        return { text: 'Done: file-bytes-v2', calls: [], usage: { in: 16, out: 5 } };
                }
            },
            async models() {
                return [];
            },
        };
        const skills = skillsWith(provider, { toolMode: 'native' });
        await skills.addAlwaysRule('read', '*');
        await skills.addAlwaysRule('write', '*');
        try {
            const result = await skills.runAgent('ses_native_loop', 'read, update and verify a.txt', {
                root,
                tools: ['read', 'write'],
                maxTurns: 6,
            });

            expect(result.text).toBe('Done: file-bytes-v2');
            expect(result.turns).toBe(5);
            expect(fs.readFileSync(path.join(root, 'a.txt'), 'utf8')).toBe('file-bytes-v2');
            expect(seen).toHaveLength(5);
            expect(seen.every((turn) => Array.isArray(turn.options.tools))).toBe(true);
            expect(seen.every((turn) => turn.options.tools.some((tool) => tool.name === 'write'))).toBe(true);
            expect(seen[0].messages[0].content).toContain('MUST call the corresponding tool');
            expect(seen[0].messages[0].content).toContain('Never claim that you read');
            expect(seen[3].messages).toEqual(expect.arrayContaining([
                expect.objectContaining({ role: 'user', content: expect.stringContaining('VERIFICATION REQUIRED') }),
            ]));
            expect(seen[4].messages).toEqual(expect.arrayContaining([
                expect.objectContaining({ role: 'user', content: expect.stringContaining('file-bytes-v2') }),
            ]));
        } finally {
            fs.rmSync(root, { recursive: true, force: true });
        }
    });
});
