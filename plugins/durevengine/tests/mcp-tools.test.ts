import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { DurevcodeComponents } from '../src/components';
import { DurevcodeSkills } from '../src/skills';
import type { ChatProvider, ProviderChatMessage, ProviderChatOptions } from '../src/provider';

function context(mcpHub: unknown): any {
    return {
        logger: { debug: () => undefined, info: () => undefined, warn: () => undefined, error: () => undefined },
        config: {},
        events: { emit: () => undefined, on: () => undefined },
        mcpHub,
    };
}

describe('DurevEngine MCP tools', () => {
    test('lists hub tools, passes schema arguments and returns their text', async () => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'durev-mcp-'));
        const calls: Array<{ server: string; tool: string; args: Record<string, unknown> }> = [];
        const hub = {
            listTools: async () => [{
                server: 'rag-memory',
                name: 'memory_search',
                description: 'Search project memory',
                inputSchema: {
                    type: 'object',
                    properties: { query: { type: 'string' }, limit: { type: 'number' } },
                    required: ['query'],
                },
            }],
            callTool: async (server: string, tool: string, args: Record<string, unknown>) => {
                calls.push({ server, tool, args });
                return { content: [{ type: 'text', text: 'deploy memory hit' }] };
            },
        };
        const seen: Array<{ messages: ProviderChatMessage[]; options: ProviderChatOptions }> = [];
        const provider: ChatProvider = {
            name: 'native-test',
            nativeTools: true,
            async chat(messages, options) {
                seen.push({ messages, options });
                if (seen.length === 1) {
                    return {
                        text: '',
                        calls: [{ id: 'c1', name: 'mcp__rag-memory__memory_search', args: { query: 'deploy', limit: '3' } }],
                        usage: { in: 4, out: 2 },
                    };
                }
                return { text: 'deploy memory hit', calls: [], usage: { in: 6, out: 3 } };
            },
            async models() {
                return [];
            },
        };
        const ctx = context(hub);
        const skills = new DurevcodeSkills(ctx, new DurevcodeComponents(ctx), {
            fallbackOnly: true,
            chatProvider: provider,
        } as any);
        const events: Array<{ kind: string; tool?: string; status?: string; output?: string }> = [];
        try {
            const result = await skills.runAgent('ses_mcp', 'search memory', {
                root,
                maxTurns: 4,
                onEvent: (event) => events.push(event as { kind: string; tool?: string; status?: string; output?: string }),
            });
            expect(result.text).toBe('deploy memory hit');
            const toolNames = (seen[0].options.tools ?? []).map((tool) => tool.name);
            expect(toolNames).toContain('mcp__rag-memory__memory_search');
            expect(calls).toEqual([{ server: 'rag-memory', tool: 'memory_search', args: { query: 'deploy', limit: 3 } }]);
            expect(events.some((event) => event.kind === 'tool' && event.tool === 'mcp__rag-memory__memory_search' && event.status === 'completed' && event.output === 'deploy memory hit')).toBe(true);
        } finally {
            fs.rmSync(root, { recursive: true, force: true });
        }
    });
});
