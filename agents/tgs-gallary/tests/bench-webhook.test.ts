import { strict as assert } from 'assert';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const CLOUD = join(__dirname, '..', 'tgcloud');

function loadModule(path: string, names: string[], stubs: Record<string, unknown>): any {
    const lines = readFileSync(path, 'utf8').split('\n');
    const body: string[] = [];
    for (let i = 0; i < lines.length; i++) {
        let line = lines[i];
        if (/^import\s/.test(line)) {
            while (!/;\s*$/.test(line) && i + 1 < lines.length) line = lines[++i];
            continue;
        }
        body.push(line.replace(/^export\s+/, ''));
    }
    const keys = Object.keys(stubs);
    return new Function(...keys, body.join('\n') + `\nreturn { ${names.join(', ')} };`)(
        ...keys.map((key) => stubs[key]),
    );
}

function tableStub(name: string) {
    return new Proxy(function () {}, {
        get: (_target, key) => key === Symbol.toPrimitive ? () => name : String(key),
    });
}

const columns = tableStub('columns');

type Condition = { kind: string; column: string; value?: unknown; args?: Condition[] };
const eq = (column: string, value: unknown): Condition => ({ kind: 'eq', column, value });
const lt = (column: string, value: unknown): Condition => ({ kind: 'lt', column, value });
const and = (...args: Condition[]): Condition => ({ kind: 'and', args });
const asc = (column: string) => ({ column, dir: 'asc' });

function matches(row: any, condition?: Condition | null): boolean {
    if (!condition) return true;
    if (condition.kind === 'and') return (condition.args || []).every((item) => matches(row, item));
    const actual = row[condition.column];
    if (condition.kind === 'eq') return actual === condition.value;
    if (condition.kind === 'lt') {
        const a = actual instanceof Date ? actual.getTime() : Number(actual);
        const b = condition.value instanceof Date ? condition.value.getTime() : Number(condition.value);
        return a < b;
    }
    return false;
}

function makeDb() {
    const rows: any[] = [];
    let table = '';
    let projection: any = null;
    let condition: Condition | undefined;
    let order: any = null;
    let limit = Infinity;
    let pending: any = null;

    const pick = (row: any) => {
        if (!projection) return { ...row };
        const out: any = {};
        for (const key of Object.keys(projection)) out[key] = row[key];
        return out;
    };
    const chain = () => ({
        from(name: any) { table = String(name); return this; },
        where(value: Condition) { condition = value; return this; },
        orderBy(value: any) { order = value; return this; },
        limit(value: number) { limit = value; return this; },
        async all() {
            return rows.filter((row) => row.__table === table && matches(row, condition))
                .sort((a, b) => order ? Number(a[order.column]) - Number(b[order.column]) : 0)
                .slice(0, limit).map(pick);
        },
        async get() {
            const found = rows.find((row) => row.__table === table && matches(row, condition));
            return found ? pick(found) : null;
        },
    });

    const db = {
        select(fields?: any) { projection = fields; table = ''; condition = undefined; limit = Infinity; order = null; return chain(); },
        insert(name: any) {
            const tableId = String(name);
            table = tableId;
            return {
                values(value: any) { pending = { ...value, __table: tableId }; return this; },
                onConflictDoUpdate() { return this; },
                async run() {
                    const key = tableId === 'bench_webhooks' ? 'ownerId' : 'runId';
                    const index = rows.findIndex((row) => row.__table === tableId && row[key] === pending[key]);
                    if (index >= 0) rows[index] = { ...rows[index], ...pending };
                    else rows.push({ ...pending });
                    return { rowsAffected: 1 };
                },
            };
        },
        update(name: any) {
            const tableId = String(name);
            table = tableId;
            return {
                set(value: any) { pending = value; return this; },
                where(value: Condition) { condition = value; return this; },
                async run() {
                    let changed = 0;
                    for (const row of rows) {
                        if (row.__table === tableId && matches(row, condition)) { Object.assign(row, pending); changed++; }
                    }
                    return { rowsAffected: changed };
                },
            };
        },
        delete(name: any) {
            const tableId = String(name);
            table = tableId;
            return {
                where(value: Condition) { condition = value; return this; },
                async run() {
                    let changed = 0;
                    for (let i = rows.length - 1; i >= 0; i--) {
                        if (rows[i].__table === tableId && matches(rows[i], condition)) { rows.splice(i, 1); changed++; }
                    }
                    return { rowsAffected: changed };
                },
            };
        },
    };
    return { db, rows };
}

function makeWebhook(fetchImpl: any) {
    const storage = makeDb();
    const lib = loadModule(join(CLOUD, 'lib', 'bench-webhook.js'), [
        'parseWebhookUrl', 'webhookPayload', 'setWebhook', 'clearWebhook', 'getWebhook',
        'enqueueWebhook', 'drainWebhooks', 'sendTestWebhook', 'maskSecret', 'WEBHOOK_MAX_CHARS',
    ], {
        db: storage.db,
        fetch: fetchImpl,
        and,
        asc,
        eq,
        lt,
        benchWebhookOutbox: tableStub('bench_webhook_outbox'),
        benchWebhooks: tableStub('bench_webhooks'),
    });
    return { ...lib, ...storage };
}

const run = {
    runId: '48b6ab27',
    ownerId: 0,
    source: 'cli',
    state: 'done',
    label: 'tgs vs tlottie 64px',
    files: 3994,
    elapsedMs: 382000,
    tgsMedianMs: 0.1625,
    tlottieMedianMs: 0.19,
    wins: 2071,
    losses: 1810,
    faster: 'tgs',
    tgsAdvantagePct: 15.4,
    finishedAt: '2026-11-23T09:20:06.380Z',
};

const detail = {
    v: 1,
    config: { mode: 'packs', px: 64 },
    comparison: { wins: 2071, losses: 1810, faster: 'tgs', tgsAdvantagePct: 15.4 },
    backends: [{ name: 'tgs', render: { median: 0.1625, p95: 1.47 } }],
    perPack: [{ pack: 'MadEmoji', tgsMs: 0.1, tlottieMs: 0.2, deltaPct: 100 }],
    warnings: ['registry hiccup'],
    environment: { userAgent: 'Chrome', cores: 4 },
};

describe('finished-run webhook', () => {
    test('only accepts a public https URL without credentials', () => {
        const { parseWebhookUrl } = makeWebhook(() => ({ ok: true }));
        assert.equal(parseWebhookUrl('https://hooks.example.com/bench'), 'https://hooks.example.com/bench');
        assert.equal(parseWebhookUrl('https://hooks.example.com:8443/a?b=1'), 'https://hooks.example.com:8443/a?b=1');
        for (const value of [
            'http://hooks.example.com/',
            'ftp://example.com/',
            'https://user:pass@example.com/',
            'https://localhost/hook',
            'https://127.0.0.1/hook',
            'https://10.0.0.5/hook',
            'https://192.168.1.1/hook',
            'https://169.254.169.254/latest/meta-data/',
            'https://[::ffff:127.0.0.1]/hook',
            'https://example.com/with space',
            'not a url',
        ]) {
            assert.throws(() => parseWebhookUrl(value), undefined, value);
        }
    });

    test('the payload carries the bounded report and never the secret', () => {
        const { webhookPayload, WEBHOOK_MAX_CHARS } = makeWebhook(() => ({ ok: true }));
        const payload = webhookPayload(run, detail);
        assert.equal(payload.event, 'bench.finished');
        assert.equal(payload.runId, '48b6ab27');
        assert.equal(payload.comparison.wins, 2071);
        assert.equal(payload.detail.perPack[0].pack, 'MadEmoji');
        assert.ok(JSON.stringify(payload).length < WEBHOOK_MAX_CHARS);
        assert.ok(!JSON.stringify(payload).includes('secret'));

        const huge = { ...detail, perPack: Array.from({ length: 40 }, () => ({ pack: 'x'.repeat(500) })) };
        const trimmed = webhookPayload(run, huge);
        assert.deepEqual(trimmed.detail.perPack, []);
        assert.equal(trimmed.comparison.faster, 'tgs');
        assert.ok(JSON.stringify(trimmed).length < WEBHOOK_MAX_CHARS);
    });

    test('a finish queues one report and the drain POSTs it with a bearer secret', async () => {
        const calls: any[] = [];
        const hook = makeWebhook((url: string, options: any) => {
            calls.push({ url, options });
            return { ok: true, status: 204 };
        });
        await hook.setWebhook(0, 'https://hooks.example.com/bench', 'topsecret1234');
        assert.equal((await hook.getWebhook(0)).secret, '****1234');

        assert.equal(await hook.enqueueWebhook(run, detail), true);
        assert.equal(await hook.enqueueWebhook(run, detail), false, 'a run is only delivered once');
        assert.equal(await hook.drainWebhooks(), 1);

        assert.equal(calls.length, 1);
        assert.equal(calls[0].url, 'https://hooks.example.com/bench');
        assert.equal(calls[0].options.method, 'POST');
        assert.equal(calls[0].options.headers.Authorization, 'Bearer topsecret1234');
        assert.equal(calls[0].options.headers['X-TGS-Bench-Run'], '48b6ab27');
        const body = JSON.parse(calls[0].options.body);
        assert.equal(body.detail.perPack[0].pack, 'MadEmoji');
        assert.equal(body.files, 3994);

        assert.equal(hook.rows.filter((row: any) => row.__table === 'bench_webhook_outbox').length, 0, 'delivered rows are removed');
        const config = hook.rows.find((row: any) => row.__table === 'bench_webhooks');
        assert.equal(config.lastStatus, 200);
        assert.ok(config.lastSentAt instanceof Date);
        assert.equal(await hook.drainWebhooks(), 0, 'nothing is sent twice');
    });

    test('a failing receiver is retried with backoff and finally marked failed', async () => {
        let attempts = 0;
        const hook = makeWebhook(() => {
            attempts++;
            const error: any = new Error('HTTP 503');
            error.status = 503;
            throw error;
        });
        await hook.setWebhook(0, 'https://hooks.example.com/bench', '');
        assert.equal(await hook.enqueueWebhook(run, detail), true);

        await hook.drainWebhooks();
        let outbox = hook.rows.find((row: any) => row.__table === 'bench_webhook_outbox');
        assert.equal(outbox.attempts, 1);
        assert.equal(outbox.state, 'pending');
        assert.ok(outbox.nextAt.getTime() > Date.now());
        assert.equal((await hook.getWebhook(0)).lastStatus, 503);

        while (attempts < 5) {
            outbox = hook.rows.find((row: any) => row.__table === 'bench_webhook_outbox');
            if (!outbox) break;
            outbox.nextAt = new Date(Date.now() - 1);
            await hook.drainWebhooks();
        }
        assert.equal(attempts, 5);
        assert.equal(outbox.state, 'failed');
    });

    test('disabling the hook stops new deliveries and /test reports the status', async () => {
        const calls: any[] = [];
        const hook = makeWebhook(() => { calls.push(1); return { ok: true, status: 200 }; });
        await hook.setWebhook(0, 'https://hooks.example.com/bench', '');
        assert.equal(await hook.sendTestWebhook(), 'ok');
        assert.equal(calls.length, 1);
        await hook.clearWebhook(0);
        assert.equal(await hook.getWebhook(0), null);
        assert.equal(await hook.enqueueWebhook(run, detail), false);
        assert.equal(await hook.sendTestWebhook(), 'no webhook configured');
        assert.equal(calls.length, 1);
    });
});
