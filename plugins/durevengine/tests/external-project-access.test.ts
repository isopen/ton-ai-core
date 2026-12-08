import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { DurevcodeComponents } from '../src/components';
import { DurevcodeSkills } from '../src/skills';
import type { ChatProvider, ProviderChatMessage, ProviderChatOptions } from '../src/provider';
import { findProjectRoot, globFiles, resolveToolPath, safeJoin } from '../src/tools';

function context(): any {
    return {
        logger: { debug: () => undefined, info: () => undefined, warn: () => undefined, error: () => undefined },
        config: {},
        events: { emit: () => undefined, on: () => undefined },
    };
}

function skillsWith(provider: ChatProvider): DurevcodeSkills {
    const ctx = context();
    return new DurevcodeSkills(ctx, new DurevcodeComponents(ctx), {
        fallbackOnly: true,
        toolMode: 'text',
        chatProvider: provider,
    } as any);
}

function repoWithNestedSession(): { repo: string; root: string; target: string } {
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'durev-external-'));
    const root = path.join(repo, 'agents', 'durevcode');
    const target = path.join(repo, 'plugins', 'crypton', 'src', 'index.ts');
    fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.mkdirSync(root, { recursive: true });
    fs.writeFileSync(target, 'export const marker = "crypton-audited";\n');
    fs.writeFileSync(path.join(repo, '.env'), 'SECRET=keep-private\n');
    return { repo, root, target };
}

describe('durevengine external project access', () => {
    test('finds the enclosing project root and resolves files above the session root', () => {
        const { repo, root, target } = repoWithNestedSession();
        try {
            expect(findProjectRoot(root)).toBe(repo);
            expect(safeJoin(root, 'plugins/crypton/src/index.ts')).toBe(path.join(root, 'plugins/crypton/src/index.ts'));
            expect(safeJoin(root, target)).toBeNull();
            const roots = { primary: root, project: repo };
            expect(resolveToolPath(roots, 'plugins/crypton/src/index.ts')?.full).toBe(target);
            expect(resolveToolPath(roots, 'plugins/crypton/src/new.ts', { forWrite: true })?.full).toBe(
                path.join(repo, 'plugins', 'crypton', 'src', 'new.ts'),
            );
            expect(resolveToolPath(roots, target)?.outsidePrimary).toBe(true);
            expect(globFiles(roots, 'plugins/crypton/**/*')).toContain(target);
        } finally {
            fs.rmSync(repo, { recursive: true, force: true });
        }
    });

    test('a text-mode agent audits a plugin above the session root instead of stopping', async () => {
        const { repo, root, target } = repoWithNestedSession();
        const seen: Array<{ messages: ProviderChatMessage[]; options: ProviderChatOptions }> = [];
        const provider: ChatProvider = {
            name: 'local',
            nativeTools: false,
            async chat(messages, options) {
                seen.push({ messages, options });
                if (seen.length === 1) {
                    return {
                        text: '<tool>\n{"name":"glob","arguments":{"pattern":"plugins/crypton/**/*"}}\n</tool>',
                        calls: [],
                        usage: { in: 10, out: 12 },
                    };
                }
                if (seen.length === 2) {
                    return {
                        text: `<tool>\n{"name":"read","arguments":{"path":"${target}"}}\n</tool>`,
                        calls: [],
                        usage: { in: 10, out: 12 },
                    };
                }
                return { text: 'Audit complete: crypton-audited', calls: [], usage: { in: 20, out: 8 } };
            },
            async models() {
                return [];
            },
        };
        const skills = skillsWith(provider);
        await skills.addAlwaysRule('external', '*');
        try {
            const result = await skills.runAgent('ses_external', 'audit plugins/crypton', {
                root,
                tools: ['read', 'glob'],
                maxTurns: 4,
            });
            expect(result.interrupted).toBe(false);
            expect(result.text).toBe('Audit complete: crypton-audited');
            expect(seen).toHaveLength(3);
            const combined = seen.map((turn) => JSON.stringify(turn.messages)).join('\n');
            expect(combined).toContain(target);
            expect(combined).toContain('crypton-audited');
        } finally {
            fs.rmSync(repo, { recursive: true, force: true });
        }
    });

    test('project files above the session root need no external approval', async () => {
        const { repo, root, target } = repoWithNestedSession();
        const turns: ProviderChatMessage[][] = [];
        const responsive: ChatProvider = {
            name: 'local',
            nativeTools: false,
            async chat(messages) {
                turns.push(messages);
                if (turns.length === 1) {
                    return {
                        text: '<tool>\n{"name":"glob","arguments":{"pattern":"plugins/crypton/**/*"}}\n</tool>',
                        calls: [],
                        usage: { in: 1, out: 1 },
                    };
                }
                if (turns.length === 2) {
                    return {
                        text: `<tool>\n{"name":"read","arguments":{"path":"${target}"}}\n</tool>`,
                        calls: [],
                        usage: { in: 1, out: 1 },
                    };
                }
                return { text: 'Audit done: crypton-audited', calls: [], usage: { in: 1, out: 1 } };
            },
            async models() {
                return [];
            },
        };
        const skills = skillsWith(responsive);
        try {
            const result = await skills.runAgent('ses_perm', 'audit plugins/crypton', {
                root,
                tools: ['read', 'glob'],
                maxTurns: 4,
                approvalTimeoutMs: 2000,
            });
            expect(result.text).toBe('Audit done: crypton-audited');
            expect(await skills.listPermissions('ses_perm')).toEqual([]);
        } finally {
            fs.rmSync(repo, { recursive: true, force: true });
        }
    });

    test('external always-rules do not override secret protection for .env', async () => {
        const { repo, root } = repoWithNestedSession();
        const skills = skillsWith({
            name: 'local',
            async chat() {
                return { text: '', calls: [], usage: { in: 0, out: 0 } };
            },
            async models() {
                return [];
            },
        });
        try {
            await skills.addAlwaysRule('external', '*');
            await expect(skills.checkRules(root, 'read', path.join(repo, '.env'))).resolves.toBe('deny');
            await expect(skills.checkRules(root, 'read', path.join(repo, 'plugins', 'crypton', 'src', 'index.ts'))).resolves.toBe('allow');
        } finally {
            fs.rmSync(repo, { recursive: true, force: true });
        }
    });
});
