import { strict as assert } from 'assert';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const AGENT_DIR = join(__dirname, '..');
const STATE = join(AGENT_DIR, 'tgcloud', 'lib', 'bench-widget-state.js');
const WIDGET = join(AGENT_DIR, 'tgcloud', 'lib', 'bench-widget.js');
const MESSAGE = join(AGENT_DIR, 'tgcloud', 'handlers', 'message.js');
const WIDGET_QUERY = join(AGENT_DIR, 'tgcloud', 'handlers', 'widget_query.js');
const CALLBACK_QUERY = join(AGENT_DIR, 'tgcloud', 'handlers', 'callback_query.js');

const url = (path: string) => pathToFileURL(path).href;

function runModule(lines: string[]): string {
    return execFileSync(process.execPath, ['--input-type=module', '-e', lines.join('\n')], {
        encoding: 'utf8',
        maxBuffer: 8 * 1024 * 1024,
    }).trim();
}

describe('in-chat benchmark monitor', () => {
    const probe = JSON.parse(runModule([
        `import { buildState, fallbackKeyboard, formatCaption, formatFallbackText, nextId, parseCommand } from ${JSON.stringify(url(STATE))};`,
        `import { benchWidgetHtml } from ${JSON.stringify(url(WIDGET))};`,
        "import { deflateSync } from 'node:zlib';",
        `const rows = [
            { id: 'shared-1', ownerId: 0, state: 'done', label: 'CLI 10k', config: { mode: 'all', px: 64 }, done: 10, total: 10, backend: 'tgs', tgsMs: 0.475, tlottieMs: 0.35, wins: 2060, losses: 7500, faster: 'tlottie', updatedAt: Date.parse('2026-11-23T10:00:00Z') },
            { id: 'mine-1', ownerId: 42, state: 'running', label: '<b>UI</b>', config: { mode: 'packs', px: 128 }, done: 3, total: 12, backend: 'tlottie', updatedAt: Date.parse('2026-11-23T11:00:00Z') },
            { id: 'other-1', ownerId: 7, state: 'running', label: 'Other user', config: { px: 64 }, updatedAt: Date.parse('2026-11-23T12:00:00Z') },
        ];`,
        'const state = buildState(rows, 42);',
        'const html = benchWidgetHtml();',
        'const longRows = [];',
        'for (let i = 0; i < 60; i++) longRows.push({ id: "r" + i, ownerId: 0, state: "done", label: "🚀".repeat(30), config: { px: 64 }, updatedAt: i });',
        'const longState = buildState(longRows, 0);',
        'console.log(JSON.stringify({',
        '  state,',
        '  caption: formatCaption(state),',
        '  fallback: formatFallbackText(state),',
        '  keyboard: fallbackKeyboard(state),',
        '  commands: [parseCommand("bench:refresh:mine-1"), parseCommand("next:"), parseCommand("cancel:mine-1"), parseCommand("cancel:../bad"), parseCommand("x".repeat(80))],',
        '  next: nextId(state, "mine-1"),',
        '  longBytes: Buffer.byteLength(JSON.stringify(longState), "utf8"),',
        '  html,',
        '  bytes: Buffer.byteLength(html, "utf8"),',
        '  packed: deflateSync(html, { level: 9 }).length,',
        '}));',
    ])) as {
        state: { v: number; s: string; n: number; r: Array<{ id: string; s: string; l: string }> };
        caption: string;
        fallback: string;
        keyboard: { inline_keyboard: Array<Array<Record<string, any>>> };
        commands: Array<{ action: string; id: string } | null>;
        next: string;
        longBytes: number;
        html: string;
        bytes: number;
        packed: number;
    };

    test('shows CLI runs and only the requesting user\'s UI runs', () => {
        assert.equal(probe.state.n, 2);
        assert.deepEqual(probe.state.r.map((row) => row.id).sort(), ['mine-1', 'shared-1']);
        assert.equal(probe.state.s, 'mine-1', 'a running row is selected first');
        assert.ok(probe.caption.includes('running'));
        assert.ok(probe.caption.includes('3/12'));
        assert.ok(!probe.caption.includes('Other user'));
    });

    test('escapes untrusted labels in the fallback message', () => {
        assert.ok(probe.fallback.includes('&lt;b&gt;UI&lt;/b&gt;'));
        assert.ok(!probe.fallback.includes('<b>UI</b>'));
    });

    test('keeps commands inside 64 bytes and rejects traversal', () => {
        assert.deepEqual(probe.commands[0], { action: 'refresh', id: 'mine-1' });
        assert.deepEqual(probe.commands[1], { action: 'next', id: '' });
        assert.deepEqual(probe.commands[2], { action: 'cancel', id: 'mine-1' });
        assert.equal(probe.commands[3], null);
        assert.equal(probe.commands[4], null);
        assert.equal(probe.next, 'shared-1');
    });

    test('keeps the state answer and chat_data under the Bot API limit', () => {
        assert.ok(probe.longBytes <= 1024, `state is ${probe.longBytes} bytes`);
        assert.ok(probe.keyboard.inline_keyboard.some((row) => row.some((button) => button.callback_data === 'bench:cancel:mine-1')));
        assert.ok(probe.keyboard.inline_keyboard.some((row) => row.some((button) => button.web_app && button.web_app.url.endsWith('/bench-monitor'))));
    });

    test('widget fits the limits and stays offline', () => {
        assert.ok(probe.bytes <= 32768, `uncompressed HTML is ${probe.bytes} bytes`);
        assert.ok(probe.packed <= 4096, `compressed HTML is ${probe.packed} bytes`);
        assert.ok(!/<(?:img|script|link|iframe|source|video|audio)\b[^>]*(?:src|href)\s*=\s*["']https?:/i.test(probe.html));
        assert.ok(!/\bfetch\s*\(|XMLHttpRequest|WebSocket/.test(probe.html));
        assert.ok(!/<(?:input|textarea|select)\b/i.test(probe.html));
        assert.ok(!/\.closest\s*\(/.test(probe.html), 'QuickJS widget profile has no Element.closest');
    });

    test('widget asks for state synchronously and redraws from chat_data', () => {
        assert.ok(probe.html.includes('TelegramWidget.request'));
        assert.ok(probe.html.includes("onEvent('chatDataChanged'"));
        assert.ok(probe.html.includes("onclick=\"tgsAsk(\\'refresh:"));
        assert.ok(probe.html.includes("onclick=\"tgsAsk(\\'cancel:"));
        assert.ok(probe.html.includes('TelegramWidget.openLink'));
        assert.ok(probe.html.includes('var(--tg-theme-button-color)'));
        assert.ok(probe.html.includes('prefers-reduced-motion'));
    });

    test('the widget animates its bar and does not rebuild rows on refresh', () => {
        const stdout = runModule([
            'import { createRequire } from "node:module";',
            `const require = createRequire(${JSON.stringify(join(__dirname, '..', 'probe.cjs'))});`,
            'const { JSDOM } = require("jsdom");',
            `import { buildState } from ${JSON.stringify(url(STATE))};`,
            `import { benchWidgetHtml } from ${JSON.stringify(url(WIDGET))};`,
            'const row = (done) => ({ id: "abcdef12-3456", ownerId: 0, state: "running", label: "CLI all64", source: "cli", config: { mode: "all", px: 64 }, done, total: 100, backend: "tgs", updatedAt: new Date().toISOString() });',
            'const stateFor = (done) => JSON.stringify(buildState([row(done)], 42));',
            'let answer = stateFor(1), changeHandler = null;',
            'const dom = new JSDOM(benchWidgetHtml(), { runScripts: "dangerously", beforeParse(win) {',
            '  win.TelegramWidget = {',
            '    get chatData() { return answer; },',
            '    onEvent(name, fn) { if (name === "chatDataChanged") changeHandler = fn; },',
            '    request() { return Promise.resolve({ result: answer }); },',
            '    openLink() {},',
            '  };',
            '} });',
            'const win = dom.window;',
            'const bar = () => win.document.getElementById("pb0");',
            'await new Promise((r) => setTimeout(r, 60));',
            'const first = { width: bar().style.width, dur: bar().style.transitionDuration };',
            'answer = stateFor(2);',
            'changeHandler();',
            'const immediate = bar().style.width;',
            'const beforeAsk = bar();',
            'win.tgsAsk("refresh:abcdef12-3456");',
            'const sameNode = win.document.getElementById("pb0") === beforeAsk;',
            'await new Promise((r) => setTimeout(r, 60));',
            'const settled = { width: bar().style.width, dur: bar().style.transitionDuration };',
            'process.stdout.write(JSON.stringify({ first, immediate, sameNode, settled }) + "\\n", () => process.exit(0));',
        ]);
        const result = JSON.parse(stdout);
        assert.equal(result.first.width, '1%');
        assert.equal(result.immediate, '1%', 'a new checkpoint must start from the previously visible width');
        assert.ok(parseInt(result.settled.dur, 10) >= 10000,
            'CLI checkpoints are spread over the 15 s reporting interval, got ' + result.settled.dur);
        assert.equal(result.settled.width, '2%', 'the bar reaches the exact cloud value');
        assert.equal(result.sameNode, true, 'a refresh status must not replace the bar element');
    });

    test('handlers answer queries, push state and expose a keyboard fallback', () => {
        const message = readFileSync(MESSAGE, 'utf8');
        const widget = readFileSync(WIDGET_QUERY, 'utf8');
        const callback = readFileSync(CALLBACK_QUERY, 'utf8');

        assert.ok(message.includes("text === '/bench'"));
        assert.ok(message.includes('benchWidgetHtml()'));
        assert.ok(message.includes('allow_queries: true'));
        assert.ok(message.includes('chat_data: JSON.stringify(state)'));
        assert.ok(message.includes('formatCaption(state)'));
        assert.ok(message.includes('monitorKeyboard(isPrivate, state)'));

        assert.ok(widget.includes('api.answerWidgetQuery'));
        assert.ok(widget.includes('api.editMessageWidgetData'));
        assert.ok(widget.includes('parseCommand(query && query.data)'));
        assert.ok(widget.includes('answer(query, data)'));

        assert.ok(callback.includes('api.answerCallbackQuery'));
        assert.ok(callback.includes('api.editMessageText'));
        assert.ok(callback.includes('fallbackKeyboard(state)'));
        assert.ok(callback.includes("widgetsBlocked") === false, 'the fallback is always available');
    });
});
