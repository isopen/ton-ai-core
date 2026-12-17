import { strict as assert } from 'assert';
import type { ModelApiInfo } from '@ton-ai/opencode';
import { modelCardMarkup } from '../langs';
import {
    escapeHtml,
    plainToastText,
    markdownToTelegramHtml,
    truncate,
    repoRelative,
    formatTopicName,
    markTopicName,
    parseTopicTitle,
    topicIconCustomEmojiId,
    formatContextPin,
    formatConsoleBatch,
    formatLiveTool,
    formatQuestion,
    formatQuestionResolved,
    preBlock,
    codeNote,
    langFromPath,
    splitTelegramHtml,
    takeStopCommand,
    displayModel,
    modelAccessCategory,
    modelAccessCategoryFor,
    modelAccessCategories,
    modelIsFree,
    filterModelsByAccess,
    countModelsByAccess,
    modelRef,
    modelVariant,
    toTodoState,
    toToolState,
    todoLines,
    formatThinking,
    formatThinkingTime,
    formatThoughtArchive,
    TOOL_OUTPUT_CAP,
    FORUM_TOPIC_NAME_LIMIT,
    TELEGRAM_TEXT_LIMIT,
} from '../formatter';

describe('formatter', () => {
    test('escapeHtml escapes markup', () => {
        assert.equal(escapeHtml('<b>&</b>'), '&lt;b&gt;&amp;&lt;/b&gt;');
    });

    test('truncate keeps short strings and caps long ones', () => {
        assert.equal(truncate('abc', 10), 'abc');
        const capped = truncate('abcdef', 5);
        assert.equal(capped.length, 5);
        assert.ok(capped.endsWith('…'));
    });

    test('plainToastText drops markup and keeps the fallback emoji', () => {
        assert.equal(
            plainToastText('<tg-emoji emoji-id="5348324105701574477">🚀</tg-emoji> Engine switched to OpenCode.'),
            '🚀 Engine switched to OpenCode.',
        );
        assert.equal(plainToastText('Effort: <b>high</b> for <code>gpt</code>.'), 'Effort: high for gpt.');
        assert.equal(plainToastText('<blockquote expandable>done</blockquote>'), 'done');
        assert.equal(plainToastText('<b></b>'), '');
    });

    test('plainToastText unescapes entities exactly once', () => {
        assert.equal(plainToastText('Model switched to <b>a &lt;b&gt; c</b>.'), 'Model switched to a <b> c.');
        assert.equal(plainToastText('&amp;lt;'), '&lt;');
        assert.equal(plainToastText('&quot;x&#39;y &amp; z'), '"x\'y & z');
    });

    test('plainToastText flattens whitespace and never splits an emoji at the cap', () => {
        assert.equal(plainToastText('  a\n\n b  '), 'a b');
        const long = plainToastText('x'.repeat(400));
        assert.equal(long.length, 200);
        assert.ok(long.endsWith('…'));
        assert.equal(plainToastText(`${'a'.repeat(199)}🚀`), `${'a'.repeat(199)}…`);
        const emojiWall = plainToastText('🚀'.repeat(150));
        assert.ok(emojiWall.length <= 200);
        assert.ok(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(emojiWall), 'no lone surrogate survives the cut');
    });

    test('repoRelative strips directory prefix', () => {
        assert.equal(repoRelative('/repo/src/a.ts', '/repo'), 'src/a.ts');
        assert.equal(repoRelative('/other/a.ts', '/repo'), '/other/a.ts');
    });

    test('formatContextPin shows window occupancy and a lifetime line', () => {
        const pin = formatContextPin({ occupancy: 51364, cumulative: 10147944, cumulativeOnly: false, input: 654, output: 70, reasoning: 0, cacheRead: 47872, cacheWrite: 0, limit: 200000, cost: 0 });
        assert.ok(pin.includes('Context (25%):'));
        assert.ok(pin.includes('51,364/200,000'));
        assert.ok(pin.includes('654 in'));
        assert.ok(pin.includes('70 out'));
        assert.ok(pin.includes('47,872 cache'));
        assert.ok(pin.includes('$0.0000'));
        assert.ok(pin.includes('10,147,944 lifetime'));
        assert.ok(!pin.includes('<code>'), 'the pin keeps values readable without inline code');
    });

    test('formatContextPin hides window math when the last call is unknown', () => {
        const pin = formatContextPin({ occupancy: 0, cumulative: 10016250, cumulativeOnly: true, input: 8736497, output: 446876, reasoning: 832877, cacheRead: 0, cacheWrite: 0, limit: 200000, cost: 0 });
        assert.ok(pin.includes('Context:\n'));
        assert.ok(!pin.includes('%'));
        const lifetimeRows = pin.split(' lifetime').length - 1;
        assert.ok(lifetimeRows === 1, `the fallback shows the lifetime exactly once (rows=${lifetimeRows})`);
    });

    test('formatContextPin appends render mode when set', () => {
        const base = { occupancy: 51364, cumulative: 10147944, cumulativeOnly: false, input: 654, output: 70, reasoning: 0, cacheRead: 47872, cacheWrite: 0, limit: 200000, cost: 0 };
        assert.ok(!formatContextPin(base).includes('Build'));
        assert.ok(formatContextPin({ ...base, mode: 'Build' }).includes('Context (25%) · Build:'));
        assert.ok(formatContextPin({ ...base, limit: null, mode: 'Plain' }).includes('Context · Plain:'));
    });

    test('formatLiveTool keeps the tail of long output', () => {
        const big = `${'h'.repeat(4000)}\nTAIL_MARKER`;
        const text = formatLiveTool({ kind: 'tool', tool: 'bash', status: 'running', summary: 'bash make', output: big, time: 1 });
        assert.ok(text.includes('bash make'));
        assert.ok(text.includes('TAIL_MARKER'));
        assert.ok(!text.includes('h'.repeat(3500)));
        assert.ok(text.length <= 3900);
        const short = formatLiveTool({ kind: 'tool', tool: 'bash', status: 'completed', summary: 'bash ls', output: 'ok', time: 2 });
        assert.ok(short.includes('bash ls'));
        assert.ok(short.includes('ok'));
        const aged = formatLiveTool({ kind: 'tool', tool: 'bash', status: 'running', summary: 'bash make', output: 'x', time: 3 }, 12);
        assert.ok(aged.includes('· 12s'));
    });

    test('formatLiveTool keeps the progress head above long output', () => {
        const big = Array.from({ length: 400 }, (_value, index) => `line ${index}`).join('\n');
        const text = formatLiveTool(
            { kind: 'tool', tool: 'shell', status: 'running', summary: 'shell npm run bench', output: big, time: 1 },
            12,
            'Plan',
            'Bench ███░░░░░░░ 3/10 · tgs · ETA 30s',
        );
        assert.ok(text.startsWith('Bench ███░░░░░░░ 3/10'), 'the progress line is never pushed out by the output tail');
        assert.ok(text.includes('shell npm run bench'));
        assert.ok(text.includes('line 399'), 'the newest output stays visible');
        assert.ok(!text.includes('line 0\n'), 'the oldest output is trimmed');
        assert.ok(text.length <= 3900);
    });

    test('formatLiveTool clamps heavily escaped output below the telegram limit', () => {
        const heavy = '<&> '.repeat(600) + 'FULL_MARKER';
        const text = formatLiveTool({ kind: 'tool', tool: 'bash', status: 'running', summary: 'bash make', output: heavy, time: 1 });
        assert.ok(text.length <= 3600, `rendered length ${text.length} must stay under the card limit`);
        assert.ok(text.includes('bash make'));
        assert.ok(text.includes('FULL_MARKER'));
    });

    test('formatConsoleBatch renders console lines in order', () => {
        const batch = formatConsoleBatch(
            [
                { kind: 'tool', tool: 'bash', status: 'completed', summary: 'bash ls', output: 'ok', time: 2 },
                { kind: 'text', text: 'done <now>', time: 3 },
                { kind: 'step', tokens: 5, cost: 0, finish: 'stop', time: 4 },
                { kind: 'files', files: ['/repo/a.ts'], time: 5 },
            ],
            [{ content: 'write code', state: 'active' }],
        );
        assert.ok(batch.includes('Plan 0/1'));
        assert.ok(batch.includes('5258046117932711905'));
        assert.ok(batch.includes('bash ls'));
        assert.ok(batch.includes('5766933926429854499'));
        assert.ok(batch.includes('done &lt;now&gt;'));
        assert.ok(batch.includes('/repo/a.ts'));
        assert.ok(!batch.includes('<now>'));
        assert.ok(batch.indexOf('Plan') < batch.indexOf('bash ls'));
    });

    test('formatConsoleBatch renders the plan label in the chat language', () => {
        const batch = formatConsoleBatch(
            [{ kind: 'tool', tool: 'bash', status: 'completed', summary: 'bash ls', output: 'ok', time: 2 }],
            [{ content: 'write code', state: 'active' }],
            'План',
        );
        assert.ok(batch.includes('План 0/1'), 'the plan header uses the scoped label');
        assert.ok(!batch.includes('Plan '), 'the English default stays out when a label is passed');
    });

    test('formatConsoleBatch keeps every line without cuts', () => {
        const batch = formatConsoleBatch(
            Array.from({ length: 60 }, (_, i) => ({
                kind: 'text' as const,
                text: `line-${i} ${'x'.repeat(200)}`,
                time: i,
            })),
            null,
        );
        assert.ok(batch.includes('line-0'));
        assert.ok(batch.includes('line-59'));
        assert.ok(!batch.includes('more'));
        const parts = splitTelegramHtml(batch);
        assert.ok(parts.length > 1);
        for (const part of parts) assert.ok(part.length <= TELEGRAM_TEXT_LIMIT);
    });

    test('formatConsoleBatch returns empty string for step-only input', () => {
        assert.equal(formatConsoleBatch([{ kind: 'step', tokens: 1, cost: 0, finish: 'stop', time: 1 }], null), '');
    });

    test('formatTopicName is plain text and tags the session', () => {
        const name = formatTopicName('My session', 'ses_f4cc46126ffeS3cq');
        assert.ok(!name.includes('<tg-emoji'));
        assert.ok(!name.includes('5384090987024892581'));
        assert.ok(name.startsWith('My session · '));
        assert.ok(name.includes('My session · '));
        assert.ok(name.endsWith('feS3cq'));
        const long = formatTopicName('word '.repeat(60), 'ses_abc123');
        assert.ok(long.length <= FORUM_TOPIC_NAME_LIMIT);
        assert.ok(long.endsWith('abc123'));
        assert.ok(long.includes('…'));
        assert.equal(formatTopicName('   ', '!!!'), 'Untitled session · session');
    });

    test('formatTopicName keeps engine titles plain and picks the engine icon', () => {
        const name = formatTopicName('Claude task', 'ses_abc123', 'claudecode');
        assert.ok(!name.includes('😒'));
        assert.ok(!name.includes('💎'));
        assert.ok(name.startsWith('Claude task · '));
        assert.equal(parseTopicTitle(name, 'ses_abc123', 'claudecode'), 'Claude task');
        assert.equal(topicIconCustomEmojiId('claudecode'), '5235579393115438657');
        assert.equal(topicIconCustomEmojiId('opencode'), '5309832892262654231');
        assert.equal(topicIconCustomEmojiId('durevengine'), '5309958691854754293');
        assert.equal(topicIconCustomEmojiId('dseek'), topicIconCustomEmojiId('opencode'));
        assert.equal(topicIconCustomEmojiId('codex'), '5309744892677727325');
        assert.equal(formatTopicName('Codex task', 'ses_abc123', 'codex'), 'Codex task · abc123');
        assert.equal(formatTopicName('Harness task', 'ses_abc123', 'dseek'), 'Harness task · abc123');
        assert.equal(formatTopicName('Engine task', 'ses_abc123', 'durevengine'), 'Engine task · abc123');
        assert.equal(markTopicName('💎 Old task · abc123', 'claudecode'), 'Old task · abc123');
        assert.equal(markTopicName('😒 Old task · abc123', 'claudecode'), 'Old task · abc123');
        assert.equal(markTopicName('😒 Old task · abc123', 'opencode'), 'Old task · abc123');
        assert.equal(markTopicName('💎 Old task · abc123', 'opencode'), 'Old task · abc123');
        assert.equal(formatTopicName('Open task', 'ses_abc123', 'opencode'), 'Open task · abc123');
        assert.ok(markTopicName('word '.repeat(60), 'claudecode').length <= FORUM_TOPIC_NAME_LIMIT);
    });

    test('parseTopicTitle roundtrips formatted names', () => {
        assert.equal(parseTopicTitle(formatTopicName('My session', 'ses_f4cc46126ffeS3cq'), 'ses_f4cc46126ffeS3cq'), 'My session');
        assert.equal(parseTopicTitle('💎 My session · feS3cq', 'ses_f4cc46126ffeS3cq'), 'My session');
        assert.equal(
            parseTopicTitle('<tg-emoji emoji-id="5384090987024892581">💎</tg-emoji> Old session · feS3cq', 'ses_f4cc46126ffeS3cq'),
            'Old session',
        );
        assert.equal(parseTopicTitle('Brand new name', 'ses_f4cc46126ffeS3cq'), 'Brand new name');
        assert.equal(parseTopicTitle('   ', 'ses_abc123'), 'Untitled session');
        assert.ok(parseTopicTitle('x'.repeat(500), 'ses_abc123').length <= 200);
    });

    test('splitTelegramHtml passes short text through', () => {
        assert.deepEqual(splitTelegramHtml('hello'), ['hello']);
    });

    test('splitTelegramHtml splits long text on newlines', () => {
        const text = `${'a'.repeat(4000)}\n${'b'.repeat(4000)}`;
        const parts = splitTelegramHtml(text);
        assert.equal(parts.length, 2);
        for (const part of parts) assert.ok(part.length <= TELEGRAM_TEXT_LIMIT);
        assert.ok(parts[0].includes('a'));
        assert.ok(parts[1].includes('b'));
    });

    test('splitTelegramHtml balances tags across parts', () => {
        const text = `<b>${'x'.repeat(4050)}\nbold tail ${'y'.repeat(120)}</b>`;
        const parts = splitTelegramHtml(text);
        assert.ok(parts.length > 1);
        for (const part of parts) assert.ok(part.length <= TELEGRAM_TEXT_LIMIT);
        assert.ok(parts[0].endsWith('</b>'));
        assert.ok(parts[1].startsWith('<b>'));
        assert.ok(parts[1].includes('bold tail'));
    });

    test('splitTelegramHtml keeps tags balanced past two hundred parts', () => {
        const body = 'x'.repeat(25000);
        const parts = splitTelegramHtml(`<b>${body}</b>`, 100);
        assert.ok(parts.length > 200);
        let length = 0;
        for (const part of parts) {
            assert.ok(part.length <= 100);
            assert.equal((part.match(/<b>/g) || []).length, (part.match(/<\/b>/g) || []).length);
            length += (part.match(/x/g) || []).length;
        }
        assert.equal(length, body.length);
    });

    test('displayModel parses provider JSON and passes plain names through', () => {
        assert.equal(displayModel('{"id":"muse-spark","providerID":"x"}'), 'muse-spark');
        assert.equal(displayModel('plain-model'), 'plain-model');
        assert.equal(displayModel('   '), '');
        assert.equal(displayModel('not json {'), 'not json {');
    });

    test('model refs keep the variant suffix out of the model id', () => {
        assert.deepEqual(modelRef('opencode-go/kimi-k3#high'), { id: 'opencode-go/kimi-k3', variant: 'high' });
        assert.deepEqual(modelRef('{"id":"kimi-k3","providerID":"opencode-go","variant":"low"}'), { id: 'kimi-k3', variant: 'low' });
        assert.deepEqual(modelRef('plain-model'), { id: 'plain-model', variant: '' });
        assert.equal(displayModel('opencode-go/kimi-k3#high'), 'opencode-go/kimi-k3');
        assert.equal(modelVariant('opencode-go/kimi-k3#high'), 'high');
    });

    test('toTodoState and toToolState map statuses', () => {
        assert.equal(toTodoState('completed'), 'done');
        assert.equal(toTodoState('in_progress'), 'active');
        assert.equal(toTodoState('pending'), 'queued');
        assert.equal(toTodoState('weird'), 'queued');
        assert.equal(toToolState('completed'), 'ok');
        assert.equal(toToolState('error'), 'fail');
        assert.equal(toToolState('failed'), 'fail');
        assert.equal(toToolState('running'), 'running');
    });

    test('markdownToTelegramHtml renders telegram tags', () => {
        assert.equal(markdownToTelegramHtml('**bold**'), '<b>bold</b>');
        assert.equal(markdownToTelegramHtml('*italic*'), '<i>italic</i>');
        assert.equal(markdownToTelegramHtml('`code`'), '<code>code</code>');
        assert.equal(markdownToTelegramHtml('~~strike~~'), '<s>strike</s>');
        assert.equal(
            markdownToTelegramHtml('[docs](https://example.com/a_b)'),
            '<a href="https://example.com/a_b">docs</a>',
        );
        assert.ok(markdownToTelegramHtml('**<b>&</b>**').includes('&lt;b&gt;&amp;&lt;/b&gt;'));
        assert.ok(!markdownToTelegramHtml('**bold**').includes('**'));
    });

    test('markdownToTelegramHtml keeps non-word language tags out of the code body', () => {
        const block = markdownToTelegramHtml('```c++\nint main() {}\n```');
        assert.ok(block.includes('int main() {}'), 'the code body does not start with the language suffix');
        assert.ok(!block.includes('++\nint'), 'the ++ from the fence language is not leaked into the code');
    });

    test('markdownToTelegramHtml keeps stars inside code literal', () => {
        assert.equal(markdownToTelegramHtml('`a * b **c**`'), '<code>a * b **c**</code>');
        const block = markdownToTelegramHtml('```\n**x**\n```');
        assert.ok(block.includes('<pre>'));
        assert.ok(block.includes('**x**'));
    });

    test('formatConsoleBatch converts markdown in text events', () => {
        const batch = formatConsoleBatch([{ kind: 'text', text: '**done** and *fast*', time: 1 }], null);
        assert.ok(batch.includes('<b>done</b>'));
        assert.ok(batch.includes('<i>fast</i>'));
        assert.ok(!batch.includes('**done**'));
    });

    test('formatConsoleBatch joins streamed text deltas before rendering markdown', () => {
        const batch = formatConsoleBatch([
            { kind: 'text', text: 'скорость обучения 0.', time: 1 },
            { kind: 'text', text: '05 слишком велика для сигмоиды', time: 2 },
            { kind: 'text', text: ' на последнем слое', time: 3 },
        ], null);
        assert.ok(batch.includes('0.05 слишком велика'));
        assert.ok(!batch.includes('0.\n05'));
        const bold = formatConsoleBatch([
            { kind: 'text', text: '**жирный', time: 1 },
            { kind: 'text', text: ' текст**', time: 2 },
        ], null);
        assert.equal(bold, '<b>жирный текст</b>');
    });

    test('markdownToTelegramHtml renders markdown lists without asterisks', () => {
        assert.equal(markdownToTelegramHtml('* пункт один\n* пункт два'), '• пункт один\n• пункт два');
        assert.equal(markdownToTelegramHtml('- пункт'), '• пункт');
        assert.equal(markdownToTelegramHtml('  * вложенный'), '  • вложенный');
        assert.equal(markdownToTelegramHtml('1) шаг'), '1. шаг');
        assert.equal(markdownToTelegramHtml('> цитата'), '▎ цитата');
    });

    test('splitTelegramHtml keeps numbers and words intact when spaces are available', () => {
        const text = `${'word '.repeat(40)}0.05 ${'tail '.repeat(40)}`;
        const parts = splitTelegramHtml(text, 96);
        assert.ok(parts.length > 1);
        for (const part of parts) {
            assert.ok(!part.endsWith('0.'), `split must not cut 0.05 in half: ${JSON.stringify(part.slice(-20))}`);
        }
        assert.ok(parts.join('').includes('0.05'));
    });

    test('formatConsoleBatch caps long tool output', () => {
        const batch = formatConsoleBatch(
            [{ kind: 'tool', tool: 'bash', status: 'completed', summary: 'run', output: 'x'.repeat(5000), time: 1 }],
            null,
        );
        assert.ok(batch.length < 5000);
        assert.ok(batch.includes('…'));
        assert.ok(batch.includes('<blockquote expandable><code>'));
        assert.ok(!batch.includes('x'.repeat(5000)));
    });

});

describe('formatter questions', () => {
    const REQUEST = {
        id: 'que_1',
        sessionID: 'ses_1',
        questions: [
            {
                header: 'Pick',
                question: 'Which <one>?',
                options: [
                    { label: 'Alpha', description: 'first' },
                    { label: 'Beta' },
                ],
            },
        ],
    };

    test('formatQuestion renders options with escaped markup', () => {
        const text = formatQuestion(REQUEST);
        assert.ok(text.includes('Which &lt;one&gt;?'));
        assert.ok(text.includes('Alpha'));
        assert.ok(text.includes('first'));
        const resolved = formatQuestionResolved(REQUEST, [['Beta']]);
        assert.ok(resolved.includes('5766933926429854499'));
        assert.ok(resolved.includes('Beta'));
        assert.ok(!resolved.includes('Alpha'));
    });
});

describe('formatter tmd markdown', () => {
    test('gap text between entities stays outside tags', () => {
        assert.equal(markdownToTelegramHtml('**done** and *fast*'), '<b>done</b> and <i>fast</i>');
        assert.equal(markdownToTelegramHtml('*a*   and   _b_'), '<i>a</i>   and   <i>b</i>');
    });

    test('headers become bold and code spans survive around markup', () => {
        assert.equal(markdownToTelegramHtml('# Title here'), '<b>Title here</b>');
        assert.equal(markdownToTelegramHtml('## Sub `x` tail'), '<b>Sub <code>x</code> tail</b>');
    });

    test('spoiler underline and links with underscores', () => {
        assert.equal(markdownToTelegramHtml('||hidden||'), '<tg-spoiler>hidden</tg-spoiler>');
        assert.equal(markdownToTelegramHtml('__line__'), '<u>line</u>');
        assert.equal(
            markdownToTelegramHtml('[a_b](https://x.io/y_z)'),
            '<a href="https://x.io/y_z">a_b</a>',
        );
    });
});

describe('formatter code blocks', () => {
    test('fenced code keeps its language for highlighting', () => {
        assert.equal(
            markdownToTelegramHtml('```js\nconsole.log(1);\n```'),
            '<pre><code class="language-javascript">console.log(1);\n</code></pre>',
        );
        assert.equal(markdownToTelegramHtml('```\nplain\n```'), '<pre>plain\n</pre>');
    });

    test('tool output with fences renders as highlightable blocks', () => {
        const batch = formatConsoleBatch(
            [{ kind: 'tool', tool: 'write', status: 'completed', summary: 'write f', output: '```solidity\ncontract C {}\n```', time: 1 }],
            null,
        );
        assert.ok(batch.includes('<pre><code class="language-solidity">'));
        assert.ok(!batch.includes('tg-spoiler'));
    });

    test('multiline tool output renders as a block, single line stays visible', () => {
        const block = formatConsoleBatch(
            [{ kind: 'tool', tool: 'bash', status: 'completed', summary: 'run', output: 'line1\nline2', time: 1 }],
            null,
        );
        assert.ok(block.includes('<pre>line1\nline2</pre>'));
        assert.ok(!block.includes('tg-spoiler'));
        const inline = formatConsoleBatch(
            [{ kind: 'tool', tool: 'bash', status: 'completed', summary: 'run', output: 'ok', time: 1 }],
            null,
        );
        assert.ok(inline.includes('<code>ok</code>'));
        assert.ok(!inline.includes('tg-spoiler'));
        assert.ok(!inline.includes('blockquote'));
    });

    test('code notes fold into expandable quotes, never spoilers', () => {
        assert.equal(codeNote('ok'), '<code>ok</code>');
        assert.equal(codeNote('a\nb'), '<code>a\nb</code>');
        assert.equal(
            codeNote('x'.repeat(241)),
            `<blockquote expandable><code>${'x'.repeat(241)}</code></blockquote>`,
        );
        assert.equal(
            codeNote(Array.from({ length: 9 }, (_, i) => `l${i}`).join('\n')),
            `<blockquote expandable><code>${Array.from({ length: 9 }, (_, i) => `l${i}`).join('\n')}</code></blockquote>`,
        );
        assert.ok(!codeNote('a<b').includes('tg-spoiler'));
        assert.ok(codeNote('a<b').includes('a&lt;b'));
    });

    test('thinking text is never hidden', () => {
        assert.ok(!formatThinking('plain reasoning text').includes('tg-spoiler'));
        assert.ok(!formatThinking('x'.repeat(TOOL_OUTPUT_CAP + 50)).includes('tg-spoiler'));
        assert.ok(formatThinking('plain reasoning text').includes('plain reasoning text'));
    });

    test('thinking stays in a plain always-open quote', () => {
        const rendered = formatThinking('step by step');
        assert.ok(rendered.includes('\n<blockquote>step by step</blockquote>'));
        assert.ok(!rendered.includes('expandable'));
        assert.ok(formatThinking('x'.repeat(TOOL_OUTPUT_CAP + 50)).includes('<blockquote>…'));
        assert.ok(!formatThinking('').includes('<blockquote'));
    });

    test('finished thought collapses into a native expandable quote', () => {
        const kept = formatThoughtArchive(1234, 'step one, then step two');
        assert.ok(kept.includes('Thought (1.2s)'));
        assert.ok(kept.includes('\n<blockquote expandable>step one, then step two</blockquote>'));
        const big = formatThoughtArchive(60000, 'y'.repeat(4000));
        assert.ok(big.includes('<blockquote expandable>…'));
        assert.ok(big.length < 4096, 'a kept reasoning tail fits a single Telegram message');
        assert.ok(!formatThoughtArchive(5000, '').includes('<blockquote'), 'a header-only thought carries no quote');
    });

    test('thinking time never displays a rounded 60s bucket', () => {
        assert.equal(formatThinkingTime(1200), '1.2s');
        assert.equal(formatThinkingTime(59960), '1m 0s');
        assert.equal(formatThinkingTime(119400), '1m 59s');
        assert.equal(formatThinkingTime(119600), '2m 0s');
    });
});

describe('formatter code collapse', () => {
    test('long code folds into a spoiler keeping the language', () => {
        assert.equal(langFromPath('write /a/counter.sol'), 'sol');
        assert.equal(langFromPath('bash ls -la'), '');
        const short = preBlock('a\nb', 'js');
        assert.ok(!short.includes('blockquote'));
        assert.ok(short.includes('language-javascript'));
        const long = preBlock(Array.from({ length: 12 }, (_, i) => `line${i}`).join('\n'), 'sol');
        assert.ok(long.startsWith('<blockquote expandable><pre>'));
        assert.ok(long.includes('language-solidity'));
    });

    test('tool output derives the language from the summary path', () => {
        const batch = formatConsoleBatch(
            [{ kind: 'tool', tool: 'write', status: 'completed', summary: 'write /a/counter.sol', output: 'a\nb\nc\nd\ne\nf\ng\nh\ni\nj\nk', time: 1 }],
            null,
        );
        assert.ok(batch.includes('<blockquote expandable><pre><code class="language-solidity">'));
    });
});

describe('formatter stop command split', () => {
    test('a trailing standalone /stop is split off the answer', () => {
        assert.deepEqual(takeStopCommand('Done.\n/stop'), { text: 'Done.', command: '/stop' });
    });

    test('a /stop with a bot suffix is split off too', () => {
        assert.deepEqual(takeStopCommand('Done.\n/stop@ton_ai_core_bot  '), { text: 'Done.', command: '/stop@ton_ai_core_bot' });
    });

    test('a /stop inside the prose stays ordinary text', () => {
        assert.deepEqual(takeStopCommand('Use /stop to end it'), { text: 'Use /stop to end it', command: null });
        assert.deepEqual(takeStopCommand('/stop now, then continue'), { text: '/stop now, then continue', command: null });
    });

    test('a lone /stop is only the command', () => {
        assert.deepEqual(takeStopCommand('/stop'), { text: '', command: '/stop' });
        assert.deepEqual(takeStopCommand(''), { text: '', command: null });
        assert.deepEqual(takeStopCommand('   \n  '), { text: '', command: null });
    });
});

describe('formatter model access categories', () => {
    const models = [
        { id: 'go-paid', providerID: 'opencode-go', cost: [{ input: 1, output: 2 }] },
        { id: 'go-free', providerID: 'opencode-go', cost: [{ input: 0, output: 0 }] },
        { id: 'free', providerID: 'opencode', cost: [{ input: 0, output: 0, cache: { read: 0, write: 0 } }] },
        { id: 'personal', providerID: 'opencode', cost: [{ input: 2, output: 3 }] },
        { id: 'api', providerID: 'anthropic', cost: [{ input: 1, output: 1 }] },
        { id: 'unknown-go', providerID: 'opencode-go' },
        { id: 'community-free', providerID: 'community', cost: [{ input: 0, output: 0 }] },
    ];

    test('splits models into subscription, free and API access', () => {
        assert.deepEqual(models.map(modelAccessCategory), ['go', 'free', 'free', 'personal', 'personal', 'go', 'free']);
        assert.equal(modelIsFree({ cost: [{ input: 0, output: 0 }] }), true);
        assert.equal(modelIsFree({ cost: { input: 0, output: 0 } }), true, 'older servers return a single cost object');
        assert.equal(modelIsFree({ cost: [{ input: 0, output: 0.1 }] }), false);
        assert.equal(modelIsFree({ cost: [{ input: 0, output: 0, cache: { read: 0.1 } }] }), false);
        assert.equal(modelIsFree({}), false, 'a missing price is not proof of a free model');
    });

    test('API keeps every non-Go cabinet model, including free ones', () => {
        const cabinet = [
            { id: 'console-free', providerID: 'opencode', cost: [{ input: 0, output: 0 }] },
            { id: 'console-paid', providerID: 'opencode', cost: [{ input: 1, output: 1 }] },
            { id: 'go-free', providerID: 'opencode-go', cost: [{ input: 0, output: 0 }] },
            { id: 'go-paid', providerID: 'opencode-go', cost: [{ input: 1, output: 1 }] },
        ];
        assert.deepEqual(
            filterModelsByAccess(cabinet, 'free').map((model) => model.id),
            ['console-free', 'go-free'],
        );
        assert.deepEqual(
            filterModelsByAccess(cabinet, 'personal').map((model) => model.id),
            ['console-free', 'console-paid'],
        );
        assert.deepEqual(countModelsByAccess(cabinet), { go: 1, free: 2, personal: 2 });
    });

    test('filters and counts by access category', () => {
        assert.deepEqual(filterModelsByAccess(models, 'go').map((model) => model.id), ['go-paid', 'unknown-go']);
        assert.deepEqual(
            filterModelsByAccess(models, 'free').map((model) => model.id),
            ['go-free', 'free', 'community-free'],
        );
        assert.deepEqual(
            filterModelsByAccess(models, 'personal').map((model) => model.id),
            ['free', 'personal', 'api', 'community-free'],
        );
        assert.deepEqual(countModelsByAccess(models), { go: 2, free: 3, personal: 4 });
    });

    test('ClaudeCode keeps only Go and Personal access categories', () => {
        const engine = 'claudecode' as const;
        assert.deepEqual(modelAccessCategories(engine), ['go', 'personal']);
        assert.deepEqual(
            models.map((model) => modelAccessCategoryFor(model, engine)),
            ['go', 'go', 'personal', 'personal', 'personal', 'go', 'personal'],
        );
        assert.deepEqual(
            filterModelsByAccess(models, 'personal', engine).map((model) => model.id),
            ['free', 'personal', 'api', 'community-free'],
        );
        assert.deepEqual(countModelsByAccess(models, engine), { go: 3, free: 0, personal: 4 });
    });
});

describe('model card effort buttons', () => {
    const variantRows = (markup: ReturnType<typeof modelCardMarkup>) =>
        markup.inline_keyboard.filter((row) => row.some((button) => button.callback_data.startsWith('modelvariant:')));

    test('wraps effort buttons into two rows when they do not fit', () => {
        const model = {
            id: 'claude',
            name: 'Claude',
            providerID: 'anthropic',
            limit: { context: 200000 },
            variants: ['none', 'minimal', 'low', 'medium', 'high', 'max'].map((id) => ({ id })),
        } as unknown as ModelApiInfo;
        const rows = variantRows(modelCardMarkup([model], 'claude', 'medium'));
        assert.equal(rows.length, 2);
        assert.deepEqual(rows.map((row) => row.length), [3, 3]);
    });

    test('keeps short effort buttons on one row', () => {
        const model = {
            id: 'claude',
            name: 'Claude',
            providerID: 'anthropic',
            limit: { context: 200000 },
            variants: ['low', 'medium', 'high'].map((id) => ({ id })),
        } as unknown as ModelApiInfo;
        const rows = variantRows(modelCardMarkup([model], 'claude', 'medium'));
        assert.equal(rows.length, 1);
        assert.equal(rows[0].length, 3);
    });
});

describe('formatter todo plan block', () => {
    const todos = [
        { content: 'first <b>job</b>', state: 'done' as const },
        { content: 'second', state: 'active' as const },
    ];

    test('todoLines builds the plan head and rows', () => {
        const lines = todoLines(todos);
        assert.equal(lines.length, 3);
        assert.ok(lines[0].includes('Plan 1/2'));
        assert.ok(lines[1].includes(escapeHtml('first <b>job</b>')));
        assert.ok(lines[2].includes(escapeHtml('second')));
    });

});
