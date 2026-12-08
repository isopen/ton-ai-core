import { DurevcodeComponents } from '../src/components';
import { DurevcodeSkills } from '../src/skills';
import type { ChatProvider, ProviderChatMessage, ProviderChatOptions } from '../src/provider';
import { launchDesktopApp, resolveDesktopApp } from '../src/tools';

jest.mock('../src/tools', () => {
    const actual = jest.requireActual('../src/tools');
    const resolve = jest.fn((raw: string) => {
        const value = String(raw || '').toLowerCase();
        if (/калькулятор|calculator|calc/.test(value)) {
            return {
                id: 'calculator',
                name: 'Calculator',
                command: '/usr/bin/gnome-calculator',
                args: [],
                source: 'catalog',
            };
        }
        if (/лиibreоффис|либреоффис|либрооффис|libreoffice|libre office/.test(value)) {
            return {
                id: 'libreoffice',
                name: 'LibreOffice',
                command: '/usr/bin/libreoffice',
                args: [],
                source: 'catalog',
            };
        }
        return null;
    });
    return {
        ...actual,
        resolveDesktopApp: resolve,
        launchDesktopApp: jest.fn(async (name: string) => {
            if (name === 'calculator') return 'launched Calculator via /usr/bin/gnome-calculator (pid 4242)';
            if (name === 'libreoffice') return 'launched LibreOffice via /usr/bin/libreoffice (pid 5252)';
            return `launch_app error: unsupported app "${name}"`;
        }),
    };
});

function context(): any {
    return {
        logger: { debug: () => undefined, info: () => undefined, warn: () => undefined, error: () => undefined },
        config: {},
        events: { emit: () => undefined, on: () => undefined },
    };
}

function provider(respond?: (messages: ProviderChatMessage[], options: ProviderChatOptions, call: number) => Promise<{ text: string; calls: any[]; usage: { in: number; out: number } }>): ChatProvider {
    return {
        name: 'modelsdev',
        nativeTools: true,
        async chat(messages, options) {
            if (respond) return respond(messages, options, 1);
            return { text: 'Калькулятор запущен.', calls: [], usage: { in: 10, out: 3 } };
        },
        async models() {
            return [];
        },
    };
}

describe('durevengine desktop app tool', () => {
    beforeEach(() => {
        (launchDesktopApp as jest.Mock).mockClear();
        (resolveDesktopApp as jest.Mock).mockClear();
    });

    test('a natural-language calculator request launches the app even if the model only answers with text', async () => {
        const seen: ProviderChatMessage[][] = [];
        const p: ChatProvider = {
            ...provider(),
            async chat(messages) {
                seen.push(messages);
                return { text: 'Калькулятор запущен.', calls: [], usage: { in: 10, out: 3 } };
            },
        };
        const ctx = context();
        const engine = new DurevcodeSkills(ctx, new DurevcodeComponents(ctx), {
            fallbackOnly: true,
            chatProvider: p,
            toolMode: 'native',
        } as any);
        await engine.addAlwaysRule('app', 'calculator', '/repo');
        await engine.addAlwaysRule('app', 'libreoffice', '/repo');
        const events: string[] = [];
        await engine.runAgent('ses_calc_text_only', 'запусти калькулятор в системе', {
            root: '/repo',
            tools: ['launch_app'],
            maxTurns: 3,
            onEvent: (event) => {
                if (event.kind === 'tool') events.push(`tool:${event.tool}:${event.status}`);
            },
        });
        expect(launchDesktopApp).toHaveBeenCalledTimes(1);
        expect(launchDesktopApp.mock.calls[0]?.[0]).toBe('calculator');
        expect(events).toEqual(['tool:launch_app:running', 'tool:launch_app:completed']);
        expect(seen[0]).toEqual(expect.arrayContaining([
            expect.objectContaining({ role: 'user', content: expect.stringContaining('launched Calculator') }),
        ]));
    });

    test('a natural-language calculator request executes launch_app without a permission prompt', async () => {
        const seen: Array<{ messages: ProviderChatMessage[]; options: ProviderChatOptions }> = [];
        const p: ChatProvider = {
            ...provider(),
            async chat(messages, options) {
                seen.push({ messages, options });
                if (seen.length === 1) {
                    return {
                        text: '',
                        calls: [{ id: 'call_calc', name: 'launch_app', args: { name: 'калькулятор' } }],
                        usage: { in: 10, out: 2 },
                    };
                }
                return { text: 'Калькулятор запущен.', calls: [], usage: { in: 12, out: 3 } };
            },
        };
        const ctx = context();
        const engine = new DurevcodeSkills(ctx, new DurevcodeComponents(ctx), {
            fallbackOnly: true,
            chatProvider: p,
            toolMode: 'native',
        } as any);
        await engine.addAlwaysRule('app', 'calculator', '/repo');
        await engine.addAlwaysRule('app', 'libreoffice', '/repo');
        const approval = jest.spyOn(engine as any, 'requestToolApproval');
        try {
            const result = await engine.runAgent('ses_calc', 'запусти калькулятор в системе', {
                root: '/repo',
                tools: ['launch_app'],
                maxTurns: 3,
            });
            expect(result.text).toBe('Калькулятор запущен.');
            expect(result.turns).toBe(2);
            expect(seen[0].messages[0].content).toContain('launch_app');
            expect(seen[0].messages.some((m) => m.content.includes('launched Calculator'))).toBe(true);
            expect(launchDesktopApp.mock.calls[0]?.[0]).toBe('calculator');
            expect(approval).not.toHaveBeenCalled();
            expect(seen[1].messages).toEqual(expect.arrayContaining([
                expect.objectContaining({ role: 'user', content: expect.stringContaining('launched Calculator') }),
            ]));
        } finally {
            approval.mockRestore();
        }
    });

    test('LibreOffice aliases launch the app and produce a short Russian confirmation when the model returns no text', async () => {
        const p: ChatProvider = {
            ...provider(),
            async chat() {
                return { text: '', calls: [], usage: { in: 10, out: 1 } };
            },
        };
        const ctx = context();
        const engine = new DurevcodeSkills(ctx, new DurevcodeComponents(ctx), {
            fallbackOnly: true,
            chatProvider: p,
            toolMode: 'native',
        } as any);
        await engine.addAlwaysRule('app', 'calculator', '/repo');
        await engine.addAlwaysRule('app', 'libreoffice', '/repo');
        const approval = jest.spyOn(engine as any, 'requestToolApproval');
        const events: Array<{ kind: string; text?: string }> = [];
        try {
            const result = await engine.runAgent('ses_libreoffice', 'Можешь запустить лиibreоффис?', {
                root: '/repo',
                tools: ['launch_app'],
                maxTurns: 3,
                onEvent: (event) => {
                    if (event.kind === 'text') events.push({ kind: 'text', text: event.text });
                },
            });
            expect(launchDesktopApp).toHaveBeenCalledTimes(1);
            expect(launchDesktopApp.mock.calls[0]?.[0]).toBe('libreoffice');
            expect(approval).not.toHaveBeenCalled();
            expect(result.text).toContain('LibreOffice запущен');
            expect(result.text).toContain('PID 5252');
            expect(events).toEqual([{ kind: 'text', text: result.text }]);
        } finally {
            approval.mockRestore();
        }
    });

    test('English LibreOffice requests get an English confirmation', async () => {
        const p: ChatProvider = {
            ...provider(),
            async chat() {
                return { text: '', calls: [], usage: { in: 8, out: 1 } };
            },
        };
        const ctx = context();
        const engine = new DurevcodeSkills(ctx, new DurevcodeComponents(ctx), {
            fallbackOnly: true,
            chatProvider: p,
            toolMode: 'native',
        } as any);
        await engine.addAlwaysRule('app', 'calculator', '/repo');
        await engine.addAlwaysRule('app', 'libreoffice', '/repo');
        const result = await engine.runAgent('ses_libreoffice_en', 'Launch libreoffice', {
            root: '/repo',
            tools: ['launch_app'],
            maxTurns: 3,
        });
        expect(launchDesktopApp.mock.calls[0]?.[0]).toBe('libreoffice');
        expect(result.text).toContain('LibreOffice launched');
    });
});
