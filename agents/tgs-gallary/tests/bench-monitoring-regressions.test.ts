import { strict as assert } from 'assert';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const AGENT = join(__dirname, '..');
const APP = join(AGENT, 'app');
const CLOUD = join(AGENT, 'tgcloud');
const url = (path: string) => pathToFileURL(path).href;

const BENCH_RUNS = join(CLOUD, 'lib', 'bench-runs.js');
const SNAPSHOT = join(CLOUD, 'lib', 'bench-snapshot.js');
const WIDGET_STATE = join(CLOUD, 'lib', 'bench-widget-state.js');
const WIDGET = join(CLOUD, 'lib', 'bench-widget.js');
const MESSAGE = join(CLOUD, 'handlers', 'message.js');
const BRIDGE = join(AGENT, 'scripts', 'bench-registry.mjs');
const REGISTRY = url(join(APP, 'bench-registry.js'));
const MONITOR = url(join(APP, 'bench-monitor.js'));
const RENDER = url(join(APP, 'vendor', 'atom', 'render.js'));

const CHAT_CANCEL_ERROR = 'cancelled from chat';
const INTERRUPTED_ERROR = 'interrupted: Mini App closed; reopen to resume';
const CLI_INTERRUPTED_ERROR = 'interrupted: CLI process stopped';

function read(path: string): string {
    return readFileSync(path, 'utf8');
}

function runModule(lines: string[]): string {
    return execFileSync(process.execPath, ['--input-type=module', '-e', lines.join('\n')], {
        encoding: 'utf8',
        maxBuffer: 16 * 1024 * 1024,
    }).trim();
}

function loadModule(path: string, names: string[], stubs: Record<string, unknown>): any {
    const lines = read(path).split('\n');
    const body: string[] = [];
    for (let i = 0; i < lines.length; i++) {
        let line = lines[i];
        if (/^import\s/.test(line)) {
            while (!/;\s*$/.test(line) && i + 1 < lines.length) line = lines[++i];
            continue;
        }
        body.push(line.replace(/^export\s+default\s+/, '').replace(/^export\s+/, ''));
    }
    const keys = Object.keys(stubs);
    return new Function(...keys, body.join('\n') + `\nreturn { ${names.join(', ')} };`)(
        ...keys.map((key) => stubs[key]),
    );
}

function op(kind: string) {
    return (...args: unknown[]) => ({ kind, args });
}

const ALL_COLUMNS = new Proxy({}, { get: (_target, key) => String(key) });

function matches(row: any, condition: any): boolean {
    if (!condition) return true;
    if (condition.kind === 'and') return condition.args.every((item: any) => matches(row, item));
    if (condition.kind === 'or') return condition.args.some((item: any) => matches(row, item));
    if (condition.kind === 'eq') return row[condition.args[0]] === condition.args[1];
    return true;
}

function makeEndpointDb() {
    const rows: any[] = [];
    let pending: any = null;
    let condition: any = null;
    let limit = Infinity;
    const projector = (row: any) => {
        if (!pending || !pending.__projection) return { ...row };
        const out: any = {};
        for (const key of Object.keys(pending.__projection)) out[key] = row[key];
        return out;
    };
    const chain = () => ({
        from() { return this; },
        where(where: any) { condition = where; return this; },
        orderBy() { return this; },
        limit(value: number) { limit = value; return this; },
        async all() { return rows.filter((row) => matches(row, condition)).slice(0, limit).map(projector); },
        async get() {
            const found = rows.find((row) => matches(row, condition));
            return found ? projector(found) : null;
        },
    });
    return {
        rows,
        db: {
            select(projection?: any) {
                pending = { __projection: projection };
                return chain();
            },
            insert() {
                return {
                    values(value: any) { pending = { ...value }; return this; },
                    onConflictDoNothing() { return this; },
                    returning() {
                        if (rows.some((row) => row.id === pending.id)) return [];
                        rows.push({ ...pending });
                        return [{ ...pending }];
                    },
                };
            },
            update() {
                return {
                    set(value: any) { pending = value; return this; },
                    where(where: any) { condition = where; return this; },
                    returning(fields?: any) {
                        return rows.filter((row) => matches(row, condition)).map((row) => {
                            Object.assign(row, pending);
                            if (!fields) return { ...row };
                            const out: any = {};
                            for (const key of Object.keys(fields)) out[key] = row[key];
                            return out;
                        });
                    },
                    async run() {
                        const found = rows.filter((row) => matches(row, condition));
                        for (const row of found) Object.assign(row, pending);
                        return { rowsAffected: found.length };
                    },
                };
            },
            async run(sql: string, params: Record<string, any> = {}) {
                const statement = String(sql);
                if (!/^DELETE/i.test(statement)) return { rowsAffected: 0 };
                const owner = Number(params[':owner']);
                const shared = statement.includes('owner_id = 0');
                const before = rows.length;
                for (let i = rows.length - 1; i >= 0; i--) {
                    const row = rows[i];
                    if (Number(row.ownerId) !== owner && !(shared && Number(row.ownerId) === 0)) continue;
                    if (statement.includes("state <> 'running'")
                        && row.state === 'running' && new Date(row.updatedAt).getTime() >= params[':cutoff']) continue;
                    rows.splice(i, 1);
                }
                return { rowsAffected: before - rows.length };
            },
        },
    };
}

function makeEndpoint() {
    const storage = makeEndpointDb();
    const endpoint = loadModule(join(CLOUD, 'endpoints', 'benchRegistry.js'), ['benchRegistry'], {
        db: storage.db,
        EndpointError: class EndpointError extends Error {
            code?: string;
            constructor(message: string, options: any = {}) {
                super(message);
                this.code = options.code;
            }
        },
        and: op('and'),
        desc: (column: unknown) => ({ kind: 'desc', column }),
        eq: op('eq'),
        or: op('or'),
        benchRuns: ALL_COLUMNS,
        CHAT_CANCEL_ERROR,
        CLI_INTERRUPTED_ERROR,
        INTERRUPTED_ERROR,
        reapStaleRuns: async () => 0,
        resumeRun: async () => null,
        drainWebhooks: async () => 0,
        enqueueWebhook: async () => false,
    });
    return { ...storage, endpoint: endpoint.benchRegistry as (input: any, ctx: any) => Promise<any> };
}

const USER = { initData: { user: { id: 42, first_name: 'tester' } } };
const OTHER_USER = { initData: { user: { id: 7, first_name: 'other' } } };
const CLI = { cli: true, initData: { user: { id: 0, first_name: 'bench-cli' } } };

function startInput(id: string, source = 'ui') {
    return { action: 'start', id, source, label: id, config: { mode: 'all', px: 64 }, files: 10, total: 10 };
}

const BENCH_RUNS_TABLE = {
    id: 'id',
    state: 'state',
    error: 'error',
    ownerId: 'ownerId',
    cancelRequested: 'cancelRequested',
};

function makeRunsDb() {
    const raw: Array<{ sql: string; params: Record<string, unknown> }> = [];
    const updates: Array<{ set: Record<string, unknown>; where: unknown }> = [];
    let selected: any = null;
    let returned: any[] = [];
    const db = {
        run: async (sql: string, params: Record<string, unknown> = {}) => {
            raw.push({ sql, params });
            return { rowsAffected: 1 };
        },
        select: () => ({
            from: () => ({
                where: () => ({ get: async () => selected }),
            }),
        }),
        update: () => ({
            set: (set: Record<string, unknown>) => ({
                where: (where: unknown) => {
                    updates.push({ set, where });
                    return { returning: async () => returned };
                },
            }),
        }),
    };
    return {
        db,
        raw,
        updates,
        selectRow(row: any) { selected = row; },
        updateRows(rows: any[]) { returned = rows; },
    };
}

describe('benchmark monitoring regressions', () => {
    test('a bounded report can be attached to an older CLI run, but not from a browser', async () => {
        const storage = makeEndpoint();
        await storage.endpoint({ action: 'start', id: 'legacy-cli', source: 'cli', label: 'old run' }, CLI);
        await storage.endpoint(startInput('my-ui-run'), USER);

        const detail = {
            v: 1,
            config: { mode: 'all', px: 64 },
            comparison: { wins: 10, losses: 3, faster: 'tgs' },
            perPack: Array.from({ length: 40 }, (_, i) => ({ pack: `pack-${i}`, tgsMs: 0.2 })),
            backends: [{ name: 'tgs', render: { median: 0.2 } }],
            warnings: [],
            environment: {},
        };
        assert.equal((await storage.endpoint({ action: 'attachDetail', id: 'legacy-cli', detail }, CLI)).changed, 1);
        const attached = await storage.endpoint({ action: 'detail', id: 'legacy-cli' }, CLI);
        assert.equal(attached.detail.perPack.length, 20, 'huge reports stay bounded');
        assert.equal(attached.detail.comparison.faster, 'tgs');

        await assert.rejects(() => storage.endpoint({ action: 'attachDetail', id: 'legacy-cli', detail }, USER));
        assert.equal((await storage.endpoint({ action: 'attachDetail', id: 'my-ui-run', detail }, CLI)).changed, 0);
        assert.equal((await storage.endpoint({ action: 'detail', id: 'my-ui-run' }, USER)).detail, null);
    });

    test('watchdog never finishes a sleeping UI run, only explicit cancels and CLI rows', async () => {
        const storage = makeRunsDb();
        const runs = loadModule(BENCH_RUNS, [
            'reapStaleRuns', 'staleCutoff', 'cliStaleCutoff', 'STALE_MS', 'CLI_STALE_MS',
        ], {
            db: storage.db,
            and: op('and'),
            eq: op('eq'),
            benchRuns: BENCH_RUNS_TABLE,
        });

        const now = 1_700_000_000_000;
        assert.equal(await runs.reapStaleRuns(now), 3);
        assert.equal(runs.STALE_MS, 60000);
        assert.equal(runs.cliStaleCutoff(now), now - runs.CLI_STALE_MS);
        assert.ok(runs.CLI_STALE_MS > runs.STALE_MS * 10, 'CLI gets its own, much longer budget');

        assert.equal(storage.raw.length, 3);
        const [ui, cli, repair] = storage.raw;
        assert.match(ui.sql, /source = 'ui'/);
        assert.ok(!ui.sql.includes("source = 'cli'"));
        assert.match(ui.sql, /cancel_requested = 1/);
        assert.ok(!ui.sql.includes(':interrupted'), 'a dark screen must not produce the close sentinel');
        assert.equal(ui.params[':uiCutoff'], now - 60000);
        assert.equal(ui.params[':chatCancel'], CHAT_CANCEL_ERROR);

        assert.match(cli.sql, /source = 'cli'/);
        assert.ok(!cli.sql.includes("source = 'ui'"));
        assert.equal(cli.params[':cliCutoff'], now - runs.CLI_STALE_MS);
        assert.equal(cli.params[':cliInterrupted'], CLI_INTERRUPTED_ERROR);
        assert.equal(cli.params[':chatCancel'], CHAT_CANCEL_ERROR);

        assert.match(repair.sql, /cancel_requested = 1/);
        assert.equal(repair.params[':chatCancel'], CHAT_CANCEL_ERROR);
        assert.equal(repair.params[':interrupted'], INTERRUPTED_ERROR);
    });

    test('resume refuses CLI rows, chat cancels, other owners and keeps only resumable rows', async () => {
        const storage = makeRunsDb();
        const runs = loadModule(BENCH_RUNS, ['resumeRun'], {
            db: storage.db,
            and: op('and'),
            eq: op('eq'),
            benchRuns: BENCH_RUNS_TABLE,
        });
        const base = {
            id: 'r1',
            source: 'ui',
            state: 'cancelled',
            error: INTERRUPTED_ERROR,
            cancelRequested: false,
            ownerId: 42,
        };
        for (const row of [
            { ...base, source: 'cli' },
            { ...base, error: CHAT_CANCEL_ERROR },
            { ...base, error: CLI_INTERRUPTED_ERROR },
            { ...base, cancelRequested: true },
            { ...base, ownerId: 7 },
            { ...base, state: 'done' },
            { ...base, state: 'running', error: 'some failure' },
        ]) {
            storage.selectRow(row);
            assert.equal(await runs.resumeRun('r1', 42), null);
        }
        assert.equal(storage.updates.length, 0, 'no rejected row may be rewritten');

        const sleeping = { ...base, state: 'running', error: '' };
        storage.selectRow(sleeping);
        const claimed = await runs.resumeRun('r1', 42);
        assert.equal(claimed.state, 'running');
        assert.equal(claimed.error, '');
        assert.equal(storage.updates.length, 0, 'a sleeping row is claimed without a rewrite');

        storage.selectRow(base);
        storage.updateRows([{ ...base, state: 'running', error: '' }]);
        const resumed = await runs.resumeRun('r1', 42);
        assert.equal(resumed.state, 'running');
        assert.equal(resumed.error, '');
        assert.equal(storage.updates[0].set.cancelRequested, false);
    });

    test('cancel reaches a just-reaped run, but never another user\'s UI run', async () => {
        const state = loadModule(WIDGET_STATE, ['buildState', 'nextId', 'rowsForOwner'], {});
        const storage = makeRunsDb();
        let reaped = 0;
        let selected: any[] = [];
        const snapshotDb = {
            select: () => ({
                from: () => ({
                    orderBy: () => ({ limit: () => ({ all: async () => selected }) }),
                }),
            }),
            update: storage.db.update,
        };
        const snapshot = loadModule(SNAPSHOT, ['cancelRun'], {
            db: snapshotDb,
            and: op('and'),
            desc: (column: unknown) => ({ kind: 'desc', column }),
            eq: op('eq'),
            or: op('or'),
            benchRuns: BENCH_RUNS_TABLE,
            reapStaleRuns: async () => { reaped++; },
            drainWebhooks: async () => 0,
            CHAT_CANCEL_ERROR,
            INTERRUPTED_ERROR,
            CLI_INTERRUPTED_ERROR,
            buildState: state.buildState,
            nextId: state.nextId,
            rowsForOwner: state.rowsForOwner,
        });
        const stamp = Date.now();
        selected = [
            { id: 'mine', ownerId: 42, state: 'cancelled', error: INTERRUPTED_ERROR, updatedAt: stamp },
            { id: 'other', ownerId: 7, state: 'running', updatedAt: stamp },
            { id: 'cli', ownerId: 0, state: 'cancelled', error: CLI_INTERRUPTED_ERROR, updatedAt: stamp },
        ];
        storage.updateRows([{ id: 'mine' }]);

        assert.equal(await snapshot.cancelRun('mine', 42), true);
        assert.equal(storage.updates.length, 1);
        assert.equal(storage.updates[0].set.cancelRequested, true);
        assert.equal(storage.updates[0].set.error, CHAT_CANCEL_ERROR);
        const where = JSON.stringify(storage.updates[0].where);
        assert.ok(where.includes(INTERRUPTED_ERROR), 'a UI row reaped moments earlier is still cancellable');
        assert.ok(where.includes(CLI_INTERRUPTED_ERROR), 'a CLI row reaped moments earlier is still cancellable');

        assert.equal(await snapshot.cancelRun('other', 42), false);
        assert.equal(storage.updates.length, 1, 'another user\'s row cannot be cancelled');
        assert.equal(await snapshot.cancelRun('cli', 42), true);
        assert.equal(reaped, 3, 'every cancel goes through the watchdog-aware read path');
    });

    test('the widget keeps the run count in n and cancel notes in q, targeting the selected row', () => {
        const stdout = runModule([
            `import { buildState } from ${JSON.stringify(url(WIDGET_STATE))};`,
            `import { benchWidgetHtml } from ${JSON.stringify(url(WIDGET))};`,
            'const rows = [',
            "  { id: 'done-1', ownerId: 0, state: 'done', label: 'CLI', updatedAt: 1 },",
            "  { id: 'run-1', ownerId: 42, state: 'running', label: 'UI', updatedAt: 2 },",
            '];',
            'console.log(JSON.stringify({ built: buildState(rows, 42, "run-1", "Cancel requested"), html: benchWidgetHtml() }));',
        ]);
        const { built, html } = JSON.parse(stdout);
        assert.equal(built.q, 'Cancel requested');
        assert.equal(built.n, 2, 'the note must not overwrite the row count');
        assert.ok(Buffer.byteLength(JSON.stringify(built), 'utf8') <= 1024);

        const match = html.match(/function selectedRunningId\(\)\{[^\n]*\}/);
        assert.ok(match, 'the widget derives the cancel target from the selected row');
        const selected = new Function('state', `${match![0]}; return selectedRunningId();`);
        assert.equal(selected({ r: [{ id: 'a', s: 'done' }, { id: 'b', s: 'running' }], s: 'a' }), '');
        assert.equal(selected({ r: [{ id: 'a', s: 'done' }, { id: 'b', s: 'running' }], s: 'b' }), 'b');
        assert.ok(html.includes("tgsAsk(\\'cancel:'+esc(selectedRunningId())"));
    });

    test('commands with an appended bot name still resolve', () => {
        const source = read(MESSAGE);
        const match = source.match(/function commandOf\(value\) \{[\s\S]*?\n\}/);
        assert.ok(match, 'the message handler normalises commands');
        const commandOf = new Function(`${match![0]}; return commandOf;`)() as (v: string) => string;
        assert.equal(commandOf('/bench@BenchBot'), '/bench');
        assert.equal(commandOf('/bench@BenchBot refresh'), '/bench refresh');
        assert.equal(commandOf('/bench'), '/bench');
        assert.ok(source.includes('commandOf(message.text)'));
    });

    test('the CLI bridge parses coloured JSON5 and rejects output without a result', () => {
        const stdout = runModule([
            `import { parseResult } from ${JSON.stringify(url(BRIDGE))};`,
            'const output = [',
            '  "\\x1b[32m> benchRegistry({action:\'status\'})\\x1b[0m",',
            '  "\\x1b[32m< {ok:true,state:\'running\',cancelRequested:false}\\x1b[0m  \\x1b[33m15ms\\x1b[0m",',
            '  "",',
            '].join("\\n");',
            'let thrown = "";',
            'try { parseResult("nothing here"); } catch (e) { thrown = e.message; }',
            'console.log(JSON.stringify({ parsed: parseResult(output), thrown }));',
        ]);
        const result = JSON.parse(stdout);
        assert.deepEqual(result.parsed, {
            ok: true,
            state: 'running',
            cancelRequested: false,
        });
        assert.match(result.thrown, /no result/);
    });

    test('a newer local mirror wins and a failed cloud cancel is surfaced', () => {
        const stdout = runModule([
            `import { createBrowserRegistry } from ${JSON.stringify(REGISTRY)};`,
            'const values = new Map();',
            'globalThis.localStorage = {',
            '  getItem(k) { return values.has(k) ? values.get(k) : null; },',
            '  setItem(k, v) { values.set(k, String(v)); },',
            '  removeItem(k) { values.delete(k); },',
            '};',
            'globalThis.window = { Telegram: { WebApp: { initData: "signed", Serverless: {',
            '  call(name, payload, cb) {',
            '    if (payload.action === "list") cb(null, { ok: true, rows: [{ id: "r1", source: "ui", state: "cancelled", done: 1, total: 10, updatedAt: "2026-01-01T00:00:00.000Z" }] });',
            '    else if (payload.action === "cancel") cb({ message: "denied", type: "ENDPOINT_ERROR" });',
            '    else cb(null, { ok: true });',
            '  },',
            '} } } };',
            'const registry = createBrowserRegistry();',
            'await registry.start({ id: "r1", source: "ui", startedAt: new Date().toISOString(), files: 10, total: 10 });',
            'const rows = await registry.list();',
            'let cancelError = "";',
            'try { await registry.cancel("r1"); } catch (e) { cancelError = e.message; }',
            'console.log(JSON.stringify({ rows: rows.map((r) => ({ done: r.done, state: r.state })), cancelError, errors: registry.drainErrors() }));',
        ]);
        const result = JSON.parse(stdout);
        assert.deepEqual(result.rows, [{ done: 0, state: 'running' }], 'a stale cloud row must not hide a newer local heartbeat');
        assert.equal(result.cancelError, 'denied');
        assert.ok(result.errors.some((item: string) => item.startsWith('cancel: denied')));
    });

    test('a late poll response cannot roll the visible progress backwards', () => {
        const stdout = runModule([
            'import { createRequire } from "node:module";',
            `const require = createRequire(${JSON.stringify(join(AGENT, 'probe.cjs'))});`,
            'const { JSDOM } = require("jsdom");',
            'const dom = new JSDOM(\'<div id="monitor"></div>\');',
            'globalThis.window = dom.window;',
            'globalThis.document = dom.window.document;',
            'for (const key of ["Element", "HTMLElement", "Node", "Text", "Comment", "SVGElement"]) globalThis[key] = dom.window[key];',
            'globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0);',
            'globalThis.cancelAnimationFrame = (id) => clearTimeout(id);',
            'let lists = 0;',
            'window.Telegram = { WebApp: { initData: "signed", Serverless: {',
            '  call(name, payload, cb) {',
            '    if (payload.action !== "list") { cb(null, { ok: true }); return; }',
            '    lists++;',
            '    const row = (done) => ({ id: "abcdef12-3456", source: "cli", state: "running", config: { mode: "all", px: 64 }, files: 10, backend: "tgs", done, total: 10, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });',
            '    if (lists === 1) setTimeout(() => cb(null, { ok: true, rows: [row(1)] }), 70);',
            '    else cb(null, { ok: true, rows: [row(9)] });',
            '  },',
            '} } };',
            `const { render } = await import(${JSON.stringify(RENDER)});`,
            `const { BenchMonitor } = await import(${JSON.stringify(MONITOR)});`,
            'render(BenchMonitor, document.getElementById("monitor"));',
            'await new Promise((r) => setTimeout(r, 15));',
            'const refresh = [...document.querySelectorAll("button")].find((b) => b.textContent === "Refresh");',
            'if (refresh) refresh.click();',
            'await new Promise((r) => setTimeout(r, 140));',
            'process.stdout.write(JSON.stringify({ lists, bar: document.querySelector(".monitor-row .bench-bar-fill")?.style.width || "", label: document.querySelector(".bench-progress-label")?.textContent || "" }) + "\\n", () => process.exit(0));',
        ]);
        const result = JSON.parse(stdout);
        assert.equal(result.lists, 2);
        assert.equal(result.bar, '90%', 'the newest poll wins even when the older one finishes last');
        assert.ok(result.label.includes('9/10'));
    });

    test('a duplicate start never revives an active row or loses a cancel request', async () => {
        const { endpoint, rows } = makeEndpoint();
        await endpoint(startInput('r1'), USER);
        await endpoint({ action: 'cancel', id: 'r1' }, USER);
        const retry = await endpoint(startInput('r1'), USER);
        assert.equal(retry.reused, true);
        assert.equal(rows.length, 1);
        assert.equal(rows[0].state, 'running');
        assert.equal(rows[0].cancelRequested, true, 'repeating start must not clear a pending cancel');
        assert.equal(rows[0].error, CHAT_CANCEL_ERROR);
    });

    test('finish keeps a chat cancellation instead of reporting success', async () => {
        const { endpoint, rows } = makeEndpoint();
        await endpoint(startInput('r1'), USER);
        await endpoint({ action: 'cancel', id: 'r1' }, USER);
        await endpoint({
            action: 'finish', id: 'r1', state: 'done', done: 1, total: 10, summary: { files: 10 },
        }, USER);
        assert.equal(rows[0].state, 'cancelled');
        assert.equal(rows[0].error, CHAT_CANCEL_ERROR);
        assert.equal(rows[0].done, 1, 'an explicit final progress must not be lost');
        assert.equal(rows[0].total, 10);
        assert.equal(rows[0].finishedAt instanceof Date, true);
    });

    test('a cancel that arrives after the corpus finished must not discard the result', async () => {
        const { endpoint, rows } = makeEndpoint();
        await endpoint(startInput('shared', 'cli'), CLI);
        await endpoint({ action: 'cancel', id: 'shared' }, CLI);
        await endpoint({
            action: 'finish', id: 'shared', state: 'done', done: 16636, total: 16636,
            summary: { files: 16636 },
        }, CLI);
        assert.equal(rows[0].state, 'done', 'a late cancel cannot undo a complete run');
        assert.equal(rows[0].error, '');
        assert.equal(rows[0].done, 16636);
    });

    test('a partial run keeps its cancellation even with a full report attached', async () => {
        const { endpoint, rows } = makeEndpoint();
        await endpoint(startInput('shared', 'cli'), CLI);
        await endpoint({ action: 'cancel', id: 'shared' }, CLI);
        await endpoint({
            action: 'finish', id: 'shared', state: 'done', done: 3184, total: 16636,
            summary: { files: 16636 },
        }, CLI);
        assert.equal(rows[0].state, 'cancelled');
        assert.equal(rows[0].error, CHAT_CANCEL_ERROR);
        assert.equal(rows[0].done, 3184, 'the real progress must stay visible');
    });

    test('a finished run keeps a bounded report that only its owner or CLI readers can fetch', async () => {
        const { endpoint, rows } = makeEndpoint();
        await endpoint(startInput('mine-ui'), USER);
        await endpoint(startInput('shared', 'cli'), CLI);
        const detail = {
            v: 1,
            config: { mode: 'all', px: 64 },
            comparison: { wins: 7, losses: 3, faster: 'tgs' },
            backends: [{ name: 'tgs', render: { median: 0.25 } }],
            perPack: Array.from({ length: 40 }, (_, i) => ({ pack: 'p' + i })),
            warnings: ['x'],
            environment: { userAgent: 'u'.repeat(500) },
        };
        await endpoint({
            action: 'finish', id: 'mine-ui', state: 'done', done: 10, total: 10,
            summary: { files: 10, detail },
        }, USER);
        await endpoint({
            action: 'finish', id: 'shared', state: 'done', done: 10, total: 10,
            summary: { files: 10, detail },
        }, CLI);

        const mine = await endpoint({ action: 'detail', id: 'mine-ui' }, USER);
        assert.equal(mine.detail.comparison.faster, 'tgs');
        assert.equal(mine.detail.perPack.length, 20, 'per-pack rows are capped');
        assert.equal(mine.detail.environment.userAgent.length, 160);
        assert.equal((await endpoint({ action: 'detail', id: 'mine-ui' }, OTHER_USER)).detail, null);
        assert.ok((await endpoint({ action: 'detail', id: 'shared' }, OTHER_USER)).detail,
            'CLI reports are shared like CLI rows');
        assert.equal((await endpoint({ action: 'detail', id: 'missing' }, USER)).detail, null);

        await endpoint(startInput('huge-ui'), USER);
        await endpoint({
            action: 'finish', id: 'huge-ui', state: 'done', summary: { files: 10, detail: { perPack: [{ pack: 'x'.repeat(20000) }] } },
        }, USER);
        assert.equal(rows.find((row) => row.id === 'huge-ui')!.detail, null);
    });

    test('clear removes every run visible in list and never another user\'s runs', async () => {
        const { endpoint, rows } = makeEndpoint();
        await endpoint(startInput('shared', 'cli'), CLI);
        await endpoint(startInput('mine-ui'), USER);
        await endpoint(startInput('theirs-ui'), OTHER_USER);

        const mine = await endpoint({ action: 'list' }, USER);
        assert.deepEqual(mine.rows.map((row: any) => row.id).sort(), ['mine-ui', 'shared']);
        const theirs = await endpoint({ action: 'list' }, OTHER_USER);
        assert.deepEqual(theirs.rows.map((row: any) => row.id).sort(), ['shared', 'theirs-ui']);

        rows.find((row) => row.id === 'mine-ui')!.state = 'done';
        rows.find((row) => row.id === 'shared')!.state = 'done';
        await endpoint({ action: 'clear' }, USER);
        assert.deepEqual(rows.map((row) => row.id), ['theirs-ui']);

        await endpoint(startInput('active-cli', 'cli'), CLI);
        assert.deepEqual((await endpoint({ action: 'list' }, USER)).rows.map((row: any) => row.id), ['active-cli']);
        await endpoint({ action: 'clear', all: true }, USER);
        assert.deepEqual(rows.map((row) => row.id), ['theirs-ui']);
    });

    test('a row finalized by the watchdog can still be cancelled from chat', async () => {
        const { endpoint, rows } = makeEndpoint();
        await endpoint(startInput('r1'), USER);
        rows[0].state = 'cancelled';
        rows[0].error = INTERRUPTED_ERROR;
        const result = await endpoint({ action: 'cancel', id: 'r1' }, USER);
        assert.equal(result.changed, 1);
        assert.equal(rows[0].state, 'cancelled');
        assert.equal(rows[0].error, CHAT_CANCEL_ERROR);
        assert.equal(rows[0].cancelRequested, true);

        const unknown = await endpoint({ action: 'cancel', id: 'missing' }, USER);
        assert.equal(unknown.changed, 0);
    });

    test('a slow mobile cloud call is coalesced and heartbeats use the light action', () => {
        const stdout = runModule([
            `import { createBrowserRegistry } from ${JSON.stringify(REGISTRY)};`,
            'const values = new Map();',
            'globalThis.localStorage = {',
            '  getItem(k) { return values.has(k) ? values.get(k) : null; },',
            '  setItem(k, v) { values.set(k, String(v)); },',
            '  removeItem(k) { values.delete(k); },',
            '};',
            'const calls = [];',
            'let active = 0, maxActive = 0;',
            'globalThis.window = { Telegram: { WebApp: { initData: "signed", Serverless: {',
            '  call(name, payload, cb) {',
            '    calls.push({ action: payload.action, done: payload.done });',
            '    active++; maxActive = Math.max(maxActive, active);',
            '    setTimeout(() => { active--; cb(null, { ok: true }); }, 60);',
            '  },',
            '} } } };',
            'const registry = createBrowserRegistry();',
            'await registry.start({ id: "r", source: "ui", startedAt: new Date().toISOString(), files: 10, total: 10 });',
            'const p1 = registry.progress({ id: "r", backend: "tgs", done: 1, total: 10 });',
            'const h1 = registry.heartbeat({ id: "r" });',
            'const p2 = registry.progress({ id: "r", backend: "tgs", done: 2, total: 10 });',
            'await Promise.all([p1, h1, p2]);',
            'await new Promise((r) => setTimeout(r, 200));',
            'await registry.heartbeat({ id: "r" });',
            'await new Promise((r) => setTimeout(r, 200));',
            'console.log(JSON.stringify({ calls, maxActive }));',
        ]);
        const { calls, maxActive } = JSON.parse(stdout);
        const progress = calls.filter((item: any) => item.action === 'progress');
        const heartbeats = calls.filter((item: any) => item.action === 'heartbeat');
        assert.equal(maxActive, 1, 'overlapping writes must never put two calls in flight');
        assert.deepEqual(progress.map((item: any) => item.done), [1, 2], 'the newest progress replaces the queued one');
        assert.equal(heartbeats.length, 1, 'the queued heartbeat is superseded by the newer progress');
        assert.deepEqual(calls.at(-1), { action: 'heartbeat' });
    });

    test('the Runs page observes but never starts a resumed runner', () => {
        const source = read(join(APP, 'app.js'));
        const from = source.indexOf('let resumePending = false;');
        const to = source.indexOf('\nresumeInterruptedBench();', from);
        assert.ok(from >= 0 && to > from, 'the resume helper is present');
        const snippet = source.slice(from, to);
        const stdout = runModule([
            'let started = 0;',
            'const location = { pathname: "/bench-monitor" };',
            'const benchApi = { status: { running: false }, touch() { return true; },',
            '  run() { started++; return Promise.resolve(); } };',
            'const benchRegistry = { list: async () => [] };',
            'const resumeCandidate = () => ({ config: {}, row: { id: "r" }, checkpoint: {} });',
            'const showResumeNotice = () => {};',
            `const factory = new Function('location','benchApi','benchRegistry','resumeCandidate','showResumeNotice',${JSON.stringify(snippet + '\nreturn { resumeInterruptedBench };')});`,
            'const { resumeInterruptedBench } = factory(location, benchApi, benchRegistry, resumeCandidate, showResumeNotice);',
            'await resumeInterruptedBench();',
            'const onMonitor = started;',
            'location.pathname = "/bench-all";',
            'await resumeInterruptedBench();',
            'console.log(JSON.stringify({ onMonitor, afterLeave: started }));',
        ]);
        const result = JSON.parse(stdout);
        assert.equal(result.onMonitor, 0, 'watching the monitor must not spawn a second runner');
        assert.equal(result.afterLeave, 1, 'a bench page still resumes an interrupted row');
        assert.ok(source.includes('benchApi.touch()'), 'navigation and visibility changes re-assert liveness');
    });

    test('CLI heartbeat accepts the payload object that emit() actually sends', () => {
        const source = read(BRIDGE);
        const from = source.indexOf('export function createCliRegistry()');
        assert.ok(from >= 0, 'the bridge factory is present');
        const snippet = source.slice(from).replace('export function createCliRegistry()', 'function createCliRegistry()');
        const stdout = runModule([
            'const calls = [];',
            'const invoke = (payload) => { calls.push(payload); return Promise.resolve({ ok: true }); };',
            `const factory = new Function('invoke', ${JSON.stringify(snippet + '\nreturn createCliRegistry;')});`,
            'const registry = factory(invoke)();',
            'await registry.heartbeat({ id: "abc" });',
            'await registry.heartbeat("legacy");',
            'console.log(JSON.stringify(calls));',
        ]);
        assert.deepEqual(JSON.parse(stdout), [
            { action: 'heartbeat', id: 'abc' },
            { action: 'heartbeat', id: 'legacy' },
        ], 'an object payload must never reach the server as [object Object]');
    });

    test('a failed tgcloud run reports the server error, not the spinner', () => {
        const stdout = runModule([
            `import { describeFailure } from ${JSON.stringify(url(BRIDGE))};`,
            'console.log(JSON.stringify({',
            '  invalid: describeFailure(1, "> benchRegistry(...)\\n✗ Invalid run id", "- Running...\\n"),',
            '  plain: describeFailure(1, "> benchRegistry(...)\\n✗ Endpoint error: overload", "- Running...\\n"),',
            '}));',
        ]);
        const result = JSON.parse(stdout);
        assert.ok(result.invalid.includes('Invalid run id'), 'the real server message reaches the log');
        assert.ok(!result.invalid.includes('Running...'), 'the spinner is dropped');
        assert.ok(result.plain.includes('Endpoint error: overload'));
    });

    test('CLI finish keeps the payload small and retries a transient failure', () => {
        const source = read(join(AGENT, 'scripts', 'bench.mjs'));
        assert.ok(source.includes('emitWithRetry(\'finish\''), 'finish is retried');
        const summary = source.slice(source.indexOf("summary: report ? {"), source.indexOf('} : {},', source.indexOf('summary: report ? {')));
        assert.ok(!summary.includes('report.comparison,'), 'perPack must not be sent in argv');
        assert.ok(summary.includes('tgsMedianMs'), 'only endpoint-consumed fields are kept');
        assert.ok(source.includes('if (i + 1 < attempts) await delay('), 'retries are backed off');
    });

    test('rate-limit responses are parsed and capped before retrying', () => {
        const stdout = runModule([
            `import { retryAfterMs, retryDelayMs } from ${JSON.stringify(url(BRIDGE))};`,
            'console.log(JSON.stringify({',
            '  exact: retryAfterMs(new Error("tgcloud run failed (1): ✗ Too many requests: retry after 13")),',
            '  capped: retryAfterMs(new Error("retry after 500")),',
            '  none: retryAfterMs(new Error("INVALID_ID")),',
            '  jitterLow: retryDelayMs(new Error("retry after 13"), () => 0),',
            '  jitterHigh: retryDelayMs(new Error("retry after 13"), () => 0.9999),',
            '  jitterNone: retryDelayMs(new Error("INVALID_ID"), () => 1),',
            '}));',
        ]);
        assert.deepEqual(JSON.parse(stdout), {
            exact: 13000,
            capped: 30000,
            none: 0,
            jitterLow: 13000,
            jitterHigh: 15999,
            jitterNone: 0,
        });
    });

    test('overlapping CLI heartbeats collapse into a single cloud call', () => {
        const source = read(BRIDGE);
        const from = source.indexOf('export function createCliRegistry()');
        const snippet = source.slice(from).replace('export function createCliRegistry()', 'function createCliRegistry()');
        const stdout = runModule([
            'const calls = [];',
            'const invoke = (payload) => { calls.push(payload); return new Promise(() => {}); };',
            `const factory = new Function('invoke', ${JSON.stringify(snippet + '\nreturn createCliRegistry;')});`,
            'const registry = factory(invoke)();',
            'const first = registry.heartbeat({ id: "x" });',
            'const second = registry.heartbeat({ id: "x" });',
            'await Promise.resolve(); await Promise.resolve();',
            'console.log(JSON.stringify({ count: calls.length, same: first === second }));',
        ]);
        assert.deepEqual(JSON.parse(stdout), { count: 1, same: true },
            'a rate-limited heartbeat must not stack more calls behind itself');
    });

    test('sealing the CLI bridge sends finish while a progress call is still hung', () => {
        const source = read(BRIDGE);
        const from = source.indexOf('export function createCliRegistry()');
        const snippet = source.slice(from).replace('export function createCliRegistry()', 'function createCliRegistry()');
        const stdout = runModule([
            'const calls = [];',
            'const invoke = (payload) => {',
            '  calls.push(payload.action);',
            '  if (payload.action === "progress") return new Promise(() => {});',
            '  return Promise.resolve({ ok: true, state: "cancelled" });',
            '};',
            `const factory = new Function('invoke', ${JSON.stringify(snippet + '\nreturn createCliRegistry;')});`,
            'const registry = factory(invoke)();',
            'void registry.progress({ id: "x" });',
            'await Promise.resolve(); await Promise.resolve();',
            'registry.seal();',
            'const started = Date.now();',
            'const result = await registry.finish({ id: "x", state: "cancelled" });',
            'void registry.progress({ id: "x" });',
            'await Promise.resolve(); await Promise.resolve();',
            'console.log(JSON.stringify({ calls, elapsed: Date.now() - started, state: result.state }));',
        ]);
        const result = JSON.parse(stdout);
        assert.deepEqual(result.calls, ['progress', 'finish'], 'no background write is sent after sealing');
        assert.ok(result.elapsed < 1000, 'finish bypasses the hung progress call');
        assert.equal(result.state, 'cancelled');
        assert.ok(read(join(AGENT, 'scripts', 'bench.mjs')).includes('registry.seal()'),
            'the runner seals the bridge before its terminal write');
    });

    test('the page is the only progress writer for UI and CLI', () => {
        const source = read(join(AGENT, 'scripts', 'bench.mjs'));
        const app = read(join(AGENT, 'app', 'app.js'));
        assert.ok(source.includes('const CLI_BURST_WRITES = 4;'), 'a short startup burst is still allowed');
        assert.ok(source.includes('const CLI_BURST_MS = 3000;'), 'startup progress is not starved by heartbeats');
        assert.ok(source.includes('const CLI_STEADY_MS = 30000;'), 'steady cloud writes stay rate-limit safe');
        assert.ok(source.includes("const throttled = action === 'progress' || action === 'heartbeat';"),
            'only cloud writes are throttled; status reads stay immediate');
        assert.ok(source.includes('Runtime.addBinding') && source.includes('CLI_BRIDGE_SEND')
            && source.includes('__TGS_BENCH_CLI_CALL__'), 'the CLI injects a transport into the page');
        assert.ok(source.includes('Page.addScriptToEvaluateOnNewDocument')
            && !source.includes('__TGS_BENCH_NO_REGISTRY__ = true'),
        'the page reporter is active in CLI runs');
        assert.ok(!source.includes('setInterval(') && !source.includes('scheduleTick('),
            'the duplicate CLI progress/heartbeat/cancel timers are gone');
        assert.ok(source.includes("await emit('start'"), 'the CLI still registers the row before Chrome starts');
        for (const flag of [
            '--disable-background-timer-throttling',
            '--disable-renderer-backgrounding',
            '--disable-backgrounding-occluded-windows',
            '--disable-features=CalculateNativeWinOcclusion',
        ]) {
            assert.ok(source.includes(flag), `headless Chrome must not clamp benchmark timers (${flag})`);
        }
        assert.ok(source.includes('if (registry && (!report || failure || !finishLanded))'),
            'the CLI only finishes rows whose page died');
        assert.ok(app.includes("globalThis.__TGS_BENCH_CLI_CALL__")
            && app.includes("createBrowserRegistry({ source: 'cli', call: cliCall })"),
        'the same reporter receives the injected CLI transport');
        assert.ok(read(BRIDGE).includes('retryAfterMs(error)'), 'the bridge honours Retry-After');
    });

    test('a UI run registers its row before publishing progress', () => {
        const apiSource = read(join(APP, 'bench-api.js'));
        assert.ok(apiSource.includes('await emit(lifecycle,'),
            'start/resume must be confirmed before any progress write');
        assert.ok(apiSource.includes('if (!registered || !status.running'),
            'a route change during registration must not send a heartbeat');

        const stdout = runModule([
            `import { installBenchApi } from ${JSON.stringify(url(join(APP, 'bench-api.js')))};`,
            'const calls = [];',
            'let started = false;',
            'const registry = {',
            '  async start() { calls.push("start"); await new Promise((r) => setTimeout(r, 40)); started = true; },',
            '  async progress() { calls.push("progress:" + started); return { ok: true, stale: !started }; },',
            '  async heartbeat() { calls.push("heartbeat:" + started); return { ok: true }; },',
            '  async finish() { calls.push("finish"); return { ok: true }; },',
            '  async status() { return { ok: true, state: "running", cancelRequested: false }; },',
            '};',
            'const api = installBenchApi({}, registry);',
            'const controller = new AbortController(); controller.abort();',
            'await api.run({ mode: "all", limit: 1, backends: ["tgs"], signal: controller.signal });',
            'console.log(JSON.stringify(calls));',
        ]);
        const calls = JSON.parse(stdout) as string[];
        assert.deepEqual(calls.slice(0, 2), ['start', 'progress:true'],
            'the first progress write must follow a confirmed row');
        assert.ok(!calls.includes('heartbeat:false'), 'an early touch must not outpace registration');
    });

    test('a hung progress call cannot block the CLI cancel channel', () => {
        const source = read(BRIDGE);
        const from = source.indexOf('export function createCliRegistry()');
        const snippet = source.slice(from).replace('export function createCliRegistry()', 'function createCliRegistry()');
        const stdout = runModule([
            'const calls = [];',
            'const invoke = (payload) => {',
            '  calls.push(payload);',
            '  if (payload.action === "progress") return new Promise(() => {});',
            '  return Promise.resolve({ ok: true, cancelRequested: true });',
            '};',
            `const factory = new Function('invoke', ${JSON.stringify(snippet + '\nreturn createCliRegistry;')});`,
            'const registry = factory(invoke)();',
            'void registry.progress({ id: "x" });',
            'const first = registry.status("x");',
            'const second = registry.status("x");',
            'const result = await first;',
            'await Promise.resolve(); await Promise.resolve();',
            'console.log(JSON.stringify({',
            '  actions: calls.map((c) => c.action),',
            '  statusCalls: calls.filter((c) => c.action === "status").length,',
            '  cancel: result.cancelRequested,',
            '  sameResult: JSON.stringify(await second) === JSON.stringify(result),',
            '}));',
        ]);
        const result = JSON.parse(stdout);
        assert.deepEqual(result.actions, ['progress', 'status'],
            'status uses a separate lane and one overlapping poll is collapsed');
        assert.equal(result.cancel, true, 'the stop flag is visible while progress is hung');
        assert.equal(result.statusCalls, 1, 'status polls do not stack behind each other');
        assert.equal(result.sameResult, true, 'both callers see the same registry verdict');
        assert.ok(source.includes("invoke({ action: 'status', id }, 0, 8000)"),
            'status reads have a short timeout');
    });

    test('the CLI bridge accepts the page status payload', () => {
        const source = read(BRIDGE);
        const from = source.indexOf('export function createCliRegistry()');
        const snippet = source.slice(from).replace('export function createCliRegistry()', 'function createCliRegistry()');
        const stdout = runModule([
            'const calls = [];',
            'const invoke = (payload) => { calls.push(payload); return Promise.resolve({ ok: true, cancelRequested: true }); };',
            `const factory = new Function('invoke', ${JSON.stringify(snippet + '\nreturn createCliRegistry;')});`,
            'const registry = factory(invoke)();',
            'const result = await registry.status({ action: "status", id: "r1", source: "cli" });',
            'console.log(JSON.stringify({ calls, cancel: result.cancelRequested }));',
        ]);
        const result = JSON.parse(stdout);
        assert.deepEqual(result.calls, [{ action: 'status', id: 'r1' }],
            'the page payload is normalized to a bare endpoint id');
        assert.equal(result.cancel, true, 'the page still sees the cancel flag');
    });
});
