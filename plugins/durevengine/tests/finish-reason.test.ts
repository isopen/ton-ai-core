import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { DurevcodeComponents } from '../src/components';
import { DurevcodeSkills } from '../src/skills';
import type { ChatProvider } from '../src/provider';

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

describe('durevengine finish reasons', () => {
    test('a length-limited provider answer finishes the turn and keeps its reason', async () => {
        const provider: ChatProvider = {
            name: 'local',
            nativeTools: true,
            async chat() {
                return { text: 'partial answer', calls: [], usage: { in: 3, out: 2 }, finish: 'length' };
            },
            async models() {
                return [];
            },
        };
        const skills = skillsWith(provider);
        const finishes: string[] = [];
        const result = await skills.runAgent('ses_length', 'write a long answer', {
            root: process.cwd(),
            tools: [],
            maxTurns: 3,
            onEvent: (event) => {
                if (event.kind === 'step' && event.finish) finishes.push(event.finish);
            },
        });

        expect(result.text).toBe('partial answer');
        expect(result.turns).toBe(1);
        expect(finishes).toEqual(['length']);
    });

    test('exhausting maxTurns reports max-turns instead of a clean stop', async () => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'durev-finish-'));
        fs.writeFileSync(path.join(root, 'a.txt'), 'file-bytes');
        const provider: ChatProvider = {
            name: 'local',
            nativeTools: false,
            async chat() {
                return {
                    text: 'Checking.\n<tool>\n{"name":"read","arguments":{"path":"a.txt"}}\n</tool>',
                    calls: [],
                    usage: { in: 5, out: 5 },
                };
            },
            async models() {
                return [];
            },
        };
        const skills = skillsWith(provider);
        const finishes: string[] = [];
        const result = await skills.runAgent('ses_max_turns', 'read forever', {
            root,
            tools: ['read'],
            maxTurns: 1,
            onEvent: (event) => {
                if (event.kind === 'step' && event.finish) finishes.push(event.finish);
            },
        });

        expect(result.turns).toBe(1);
        expect(finishes).toEqual(['tool-calls', 'max-turns']);
    });
});
