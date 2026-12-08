import { table, text, integer, real, boolean, json, index, sql } from 'sdk/db';

export const benchRuns = table('bench_runs', {
    id: text('id').primaryKey(),
    source: text('source').notNull(),
    state: text('state').notNull(),
    label: text('label').notNull().default(''),
    config: json('config'),
    detail: json('detail'),
    files: integer('files').notNull().default(0),
    backend: text('backend').notNull().default(''),
    done: integer('done').notNull().default(0),
    total: integer('total').notNull().default(0),
    elapsedMs: integer('elapsed_ms').notNull().default(0),
    tgsMs: real('tgs_ms'),
    tlottieMs: real('tlottie_ms'),
    wins: integer('wins'),
    losses: integer('losses'),
    faster: text('faster').notNull().default(''),
    error: text('error').notNull().default(''),
    cancelRequested: boolean('cancel_requested').notNull().default(false),
    ownerId: integer('owner_id').notNull().default(0),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull().default(sql`(unixepoch() * 1000)`),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull().default(sql`(unixepoch() * 1000)`),
    finishedAt: integer('finished_at', { mode: 'timestamp_ms' }),
}, (t) => ({
    updatedIdx: index('idx_bench_runs_updated').on(t.updatedAt),
    stateIdx: index('idx_bench_runs_state').on(t.state),
}));

export const benchWebhooks = table('bench_webhooks', {
    ownerId: integer('owner_id').primaryKey(),
    url: text('url').notNull().default(''),
    secret: text('secret').notNull().default(''),
    enabled: boolean('enabled').notNull().default(false),
    lastStatus: integer('last_status'),
    lastError: text('last_error').notNull().default(''),
    lastSentAt: integer('last_sent_at', { mode: 'timestamp_ms' }),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull().default(sql`(unixepoch() * 1000)`),
});

export const benchWebhookOutbox = table('bench_webhook_outbox', {
    runId: text('run_id').primaryKey(),
    ownerId: integer('owner_id').notNull().default(0),
    url: text('url').notNull(),
    secret: text('secret').notNull().default(''),
    payload: json('payload'),
    attempts: integer('attempts').notNull().default(0),
    state: text('state').notNull().default('pending'),
    nextAt: integer('next_at', { mode: 'timestamp_ms' }).notNull(),
    error: text('error').notNull().default(''),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull().default(sql`(unixepoch() * 1000)`),
}, (t) => ({
    nextIdx: index('idx_bench_webhook_outbox_next').on(t.nextAt),
}));
