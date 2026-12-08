import { db, EndpointError } from 'sdk';
import { and, desc, eq, or } from 'sdk/db';
import { benchRuns } from '../schema.js';
import {
    CHAT_CANCEL_ERROR,
    CLI_INTERRUPTED_ERROR,
    INTERRUPTED_ERROR,
    reapStaleRuns,
    resumeRun,
} from '../lib/bench-runs.js';
import { drainWebhooks, enqueueWebhook } from '../lib/bench-webhook.js';

const ACTIONS = new Set([
    'start', 'resume', 'progress', 'heartbeat', 'status', 'finish', 'detail', 'attachDetail', 'cancel', 'list', 'clear',
]);
const STATES = new Set(['done', 'cancelled', 'error']);
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

function bad(description, code) {
    throw new EndpointError(description, { code });
}

function idOf(input) {
    const id = String(input.id || '');
    if (!ID_RE.test(id)) bad('invalid run id', 'INVALID_ID');
    return id;
}

function textOf(value, max, fallback = '') {
    if (typeof value !== 'string') return fallback;
    return value.slice(0, max);
}

function numberOrNull(value) {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
}

function boundedNumber(value, min, max, fallback) {
    const n = Math.floor(Number(value));
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
}

function configOf(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    const text = JSON.stringify(value);
    if (text.length > 8000) bad('config is too large', 'INVALID_CONFIG');
    return JSON.parse(text);
}

const DETAIL_MAX_CHARS = 12000;

function detailOf(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    let detail;
    try {
        detail = JSON.parse(JSON.stringify(value));
    } catch {
        return null;
    }
    if (Array.isArray(detail.perPack)) detail.perPack = detail.perPack.slice(0, 20);
    if (Array.isArray(detail.warnings)) detail.warnings = detail.warnings.slice(0, 10);
    if (Array.isArray(detail.backends)) detail.backends = detail.backends.slice(0, 4);
    if (detail.environment && typeof detail.environment === 'object') {
        detail.environment.userAgent = textOf(detail.environment.userAgent, 160);
        detail.environment.href = textOf(detail.environment.href, 120);
    }
    try {
        return JSON.stringify(detail).length <= DETAIL_MAX_CHARS ? detail : null;
    } catch {
        return null;
    }
}

function iso(value) {
    if (!value) return null;
    if (value instanceof Date) return value.toISOString();
    const n = Number(value);
    return Number.isFinite(n) ? new Date(n).toISOString() : null;
}

function publicRow(row) {
    return {
        id: row.id,
        source: row.source,
        state: row.state,
        label: row.label,
        config: row.config,
        files: row.files,
        backend: row.backend,
        done: row.done,
        total: row.total,
        elapsedMs: row.elapsedMs,
        tgsMs: row.tgsMs,
        tlottieMs: row.tlottieMs,
        wins: row.wins,
        losses: row.losses,
        faster: row.faster,
        error: row.error,
        cancelRequested: Boolean(row.cancelRequested),
        createdAt: iso(row.createdAt),
        updatedAt: iso(row.updatedAt),
        finishedAt: iso(row.finishedAt),
    };
}

export default async function benchRegistry(input, context) {
    const action = input && input.action;
    if (!ACTIONS.has(action)) bad('unknown action', 'UNKNOWN_ACTION');

    const ctx = context || {};
    const user = ctx.initData && ctx.initData.user;
    if (!user && ctx.cli !== true) bad('initData required', 'NO_INIT_DATA');
    const ownerId = ctx.cli === true ? 0 : boundedNumber(user && user.id, 0, Number.MAX_SAFE_INTEGER, 0);
    const source = ctx.cli === true && input.source === 'cli' ? 'cli' : 'ui';

    if (action === 'status' || action === 'list' || action === 'resume') {
        await reapStaleRuns();
    }

    try {
        await drainWebhooks();
    } catch (e) {
        console.warn('webhook drain failed:', e && e.message ? e.message : e);
    }

    if (action === 'start') {
        const id = idOf(input);
        const now = new Date();
        const row = {
            id,
            source,
            state: 'running',
            label: textOf(input.label, 200),
            config: configOf(input.config),
            files: boundedNumber(input.files, 0, 1000000, 0),
            backend: '',
            done: 0,
            total: boundedNumber(input.total, 0, 1000000, 0),
            elapsedMs: 0,
            tgsMs: null,
            tlottieMs: null,
            wins: null,
            losses: null,
            faster: '',
            error: '',
            cancelRequested: false,
            ownerId,
            createdAt: now,
            updatedAt: now,
            finishedAt: null,
        };
        const inserted = await db.insert(benchRuns).values(row)
            .onConflictDoNothing({ target: benchRuns.id }).returning();
        if (inserted.length) return { ok: true, run: publicRow(row) };

        const existing = await db.select().from(benchRuns).where(eq(benchRuns.id, id)).get();
        if (!existing || Number(existing.ownerId) !== ownerId || existing.source !== source) {
            bad('run id belongs to another run', 'RUN_ID_CONFLICT');
        }
        if (existing.state === 'running') {
            return { ok: true, run: publicRow(existing), reused: true };
        }
        await db.update(benchRuns).set(row).where(and(
            eq(benchRuns.id, id),
            eq(benchRuns.ownerId, ownerId),
            eq(benchRuns.source, source),
        )).run();
        return { ok: true, run: publicRow(row), restarted: true };
    }

    if (action === 'resume') {
        const id = idOf(input);
        if (ownerId <= 0) bad('a signed-in user is required to resume', 'NO_INIT_DATA');
        const row = await resumeRun(id, ownerId);
        if (!row) bad('run is not resumable', 'NOT_RESUMABLE');
        return { ok: true, run: publicRow(row) };
    }

    if (action === 'progress' || action === 'heartbeat') {
        const id = idOf(input);
        const updates = action === 'progress' ? {
            backend: textOf(input.backend, 40),
            done: boundedNumber(input.done, 0, 1000000, 0),
            total: boundedNumber(input.total, 0, 1000000, 0),
            elapsedMs: boundedNumber(input.elapsedMs, 0, Number.MAX_SAFE_INTEGER, 0),
            updatedAt: new Date(),
        } : { updatedAt: new Date() };
        const rows = await db.update(benchRuns).set(updates).where(and(
            eq(benchRuns.id, id),
            eq(benchRuns.ownerId, ownerId),
            eq(benchRuns.state, 'running'),
        )).returning({ cancelRequested: benchRuns.cancelRequested });
        if (!rows.length) return { ok: true, cancelRequested: false, stale: true };
        return { ok: true, cancelRequested: Boolean(rows[0].cancelRequested) };
    }

    if (action === 'status') {
        const id = idOf(input);
        const row = await db.select({
            state: benchRuns.state,
            cancelRequested: benchRuns.cancelRequested,
        }).from(benchRuns).where(eq(benchRuns.id, id)).get();
        return { ok: true, state: row ? row.state : '', cancelRequested: Boolean(row && row.cancelRequested) };
    }

    if (action === 'finish') {
        const id = idOf(input);
        const state = STATES.has(input.state) ? input.state : 'done';
        const existing = await db.select({
            state: benchRuns.state,
            error: benchRuns.error,
            cancelRequested: benchRuns.cancelRequested,
            ownerId: benchRuns.ownerId,
            label: benchRuns.label,
            done: benchRuns.done,
            total: benchRuns.total,
            detail: benchRuns.detail,
        }).from(benchRuns).where(eq(benchRuns.id, id)).get();
        if (!existing || Number(existing.ownerId) !== ownerId) {
            return { ok: true, state, stale: true };
        }
        const reportedError = textOf(input.error, 2000);
        const finalDone = input.done === undefined ? existing.done : boundedNumber(input.done, 0, 1000000, existing.done);
        const finalTotal = input.total === undefined ? existing.total : boundedNumber(input.total, 0, 1000000, existing.total);
        const finishedAll = state === 'done' && !reportedError && finalTotal > 0 && finalDone >= finalTotal;
        const keepCancel = Boolean(existing.cancelRequested) && !finishedAll;
        const finalState = keepCancel ? 'cancelled' : state;
        const finalError = finishedAll ? reportedError
            : (reportedError || (keepCancel && !existing.error ? CHAT_CANCEL_ERROR : textOf(existing.error, 2000)));
        const summary = input.summary && typeof input.summary === 'object' ? input.summary : {};
        const comparison = summary.comparison && typeof summary.comparison === 'object' ? summary.comparison : {};
        const detail = detailOf(summary.detail) || existing.detail || null;
        const rows = await db.update(benchRuns).set({
            state: finalState,
            error: finalError,
            cancelRequested: finishedAll ? false : existing.cancelRequested,
            done: finalDone,
            total: finalTotal,
            files: boundedNumber(summary.files, 0, 1000000, 0),
            elapsedMs: boundedNumber(summary.durationMs, 0, Number.MAX_SAFE_INTEGER, 0),
            detail,
            tgsMs: numberOrNull(comparison.tgsTotalMs === undefined || comparison.tgsTotalMs === null
                ? comparison.tgsMedianMs : comparison.tgsTotalMs),
            tlottieMs: numberOrNull(comparison.tlottieTotalMs === undefined || comparison.tlottieTotalMs === null
                ? comparison.tlottieMedianMs : comparison.tlottieTotalMs),
            wins: comparison.wins === undefined || comparison.wins === null ? null : boundedNumber(comparison.wins, 0, 1000000, 0),
            losses: comparison.losses === undefined || comparison.losses === null ? null : boundedNumber(comparison.losses, 0, 1000000, 0),
            faster: textOf(comparison.faster, 20),
            updatedAt: new Date(),
            finishedAt: new Date(),
        }).where(and(
            eq(benchRuns.id, id),
            eq(benchRuns.ownerId, ownerId),
            eq(benchRuns.state, 'running'),
        )).returning({ id: benchRuns.id });
        if (!rows.length) return { ok: true, state: finalState, stale: true };

        let webhookQueued = false;
        try {
            webhookQueued = await enqueueWebhook({
                runId: id,
                ownerId,
                source,
                label: String(existing.label || ''),
                state: finalState,
                files: summary.files,
                elapsedMs: summary.durationMs,
                tgsMedianMs: comparison.tgsMedianMs,
                tlottieMedianMs: comparison.tlottieMedianMs,
                wins: comparison.wins,
                losses: comparison.losses,
                faster: comparison.faster,
                tgsAdvantagePct: comparison.tgsAdvantagePct,
                finishedAt: new Date().toISOString(),
            }, detail);
            if (webhookQueued) await drainWebhooks();
        } catch (e) {
            console.warn('webhook enqueue failed:', e && e.message ? e.message : e);
        }
        return { ok: true, state: finalState, webhookQueued };
    }

    if (action === 'detail') {
        const id = idOf(input);
        const row = await db.select({
            ownerId: benchRuns.ownerId,
            source: benchRuns.source,
            detail: benchRuns.detail,
        }).from(benchRuns).where(eq(benchRuns.id, id)).get();
        const visible = row && (Number(row.ownerId) === ownerId || row.source === 'cli');
        return { ok: true, detail: visible ? (row.detail || null) : null };
    }

    if (action === 'attachDetail') {
        if (ctx.cli !== true) bad('cli context required', 'NO_CLI');
        const id = idOf(input);
        const detail = detailOf(input.detail);
        if (!detail) bad('invalid detail', 'INVALID_DETAIL');
        const rows = await db.update(benchRuns).set({ detail }).where(and(
            eq(benchRuns.id, id),
            eq(benchRuns.ownerId, 0),
            eq(benchRuns.source, 'cli'),
        )).returning({ id: benchRuns.id });
        return { ok: true, changed: rows.length };
    }

    if (action === 'cancel') {
        const id = idOf(input);
        const rows = await db.update(benchRuns).set({
            cancelRequested: true,
            error: CHAT_CANCEL_ERROR,
            updatedAt: new Date(),
        }).where(and(
            eq(benchRuns.id, id),
            or(eq(benchRuns.ownerId, ownerId), eq(benchRuns.source, 'cli')),
            or(
                eq(benchRuns.state, 'running'),
                and(eq(benchRuns.state, 'cancelled'), or(
                    eq(benchRuns.error, INTERRUPTED_ERROR),
                    eq(benchRuns.error, CLI_INTERRUPTED_ERROR),
                )),
            ),
        )).returning({ id: benchRuns.id });
        return { ok: true, changed: rows.length };
    }

    if (action === 'list') {
        const rows = await db.select().from(benchRuns)
            .where(or(eq(benchRuns.ownerId, 0), eq(benchRuns.ownerId, ownerId)))
            .orderBy(desc(benchRuns.updatedAt)).limit(80).all();
        return { ok: true, rows: rows.map(publicRow), now: Date.now() };
    }

    const scope = '(owner_id = :owner OR owner_id = 0)';
    const result = input.all === true
        ? await db.run('DELETE FROM bench_runs WHERE ' + scope, {
            ':owner': ownerId,
        })
        : await db.run([
            'DELETE FROM bench_runs',
            ' WHERE ' + scope,
            " AND (state <> 'running' OR updated_at < :cutoff)",
        ].join(''), {
            ':owner': ownerId,
            ':cutoff': Date.now() - 3600000,
        });
    return { ok: true, deleted: result.rowsAffected };
}
