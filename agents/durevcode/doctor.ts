import { accessSync, constants as fsConstants, existsSync, lstatSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { ENGINE_KINDS, engineDescriptor, type DurevengineKind } from './engine-registry';
import { isPidAlive, lockPathFor, sharedChatLockPath } from './lock';
import type { DoctorCheckId, DoctorCheckView } from './langs';
import { errorText } from './session-projection';

export interface DoctorEventSourceStatus {
    transport: string;
    state: string;
    reconnects: number;
    resyncs: number;
    lastError?: string | null;
}

export interface DoctorWatchedState {
    engine?: DurevengineKind;
    promptQueue?: ReadonlyArray<unknown>;
    pending?: ReadonlyArray<unknown>;
    turnComplete?: boolean;
}

export interface DoctorContext {
    statePath: string;
    chatId: number;
    allowedUsers: ReadonlyArray<unknown>;
    permissionsPath?: string;
    engineStatePath?: string;
    opencodeBinPath?: string;
    activeEngine: DurevengineKind;
    watched: ReadonlyMap<string, DoctorWatchedState>;
    eventSources: ReadonlyMap<DurevengineKind, { status(): DoctorEventSourceStatus | null | undefined }>;
    engineHealth: ReadonlyMap<DurevengineKind, { ok: boolean; at: number; error: string | null }>;
    contendedRuns: ReadonlyArray<{ finished: boolean }>;
    serverEventInFlight: { size: number };
    wakeTimers: { size: number };
    liveWakeTimers: { size: number };
    upstreamBackoffUntil: number;
    chatBackoffMs(chatId: number | string): number;
    engineKindOf(state?: DoctorWatchedState | null): DurevengineKind;
    engineOrNull(state?: DoctorWatchedState | null): unknown;
    claudeCodeConfig(): { binPath: string };
    dseekConfig(): { binPath: string };
    codexConfig(): { binPath: string };
    binaryPresent(value: string): boolean;
}

export function doctorBinaryPresent(value: string): boolean {
    const bin = String(value || '').trim();
    if (!bin) return false;
    if (bin.includes('/')) {
        try {
            accessSync(bin, fsConstants.X_OK);
            return true;
        } catch {
            return false;
        }
    }
    for (const dir of (process.env.PATH || '').split(':')) {
        if (!dir) continue;
        try {
            accessSync(join(dir, bin), fsConstants.X_OK);
            return true;
        } catch {
        }
    }
    return false;
}

export function doctorChecks(ctx: DoctorContext): DoctorCheckView[] {
    const checks: DoctorCheckView[] = [];
    const add = (
        id: DoctorCheckId,
        status: 'ok' | 'warn' | 'fail',
        detail: string,
        group: 'system' | 'engines' = 'system',
        active = false,
    ): void => {
        checks.push({ id, status, detail, group, active: active || undefined });
    };

    const lockPaths = [
        lockPathFor(ctx.statePath),
        sharedChatLockPath(ctx.chatId),
    ];
    let lockStatus: 'ok' | 'warn' | 'fail' = 'ok';
    const lockParts: string[] = [];
    for (const lockPath of lockPaths) {
        if (!existsSync(lockPath)) {
            lockParts.push(`${basename(lockPath)}:missing`);
            if (lockStatus === 'ok') lockStatus = 'warn';
            continue;
        }
        try {
            const parsed = JSON.parse(readFileSync(lockPath, 'utf8')) as { pid?: unknown };
            const pid = typeof parsed.pid === 'number' && Number.isFinite(parsed.pid) ? Math.floor(parsed.pid) : 0;
            const own = pid === process.pid;
            const alive = pid > 0 && isPidAlive(pid);
            lockParts.push(`${basename(lockPath)}:pid ${pid}${own ? ' (current)' : alive ? ' (alive)' : ' (stale)'}`);
            if (!own && alive) lockStatus = 'fail';
            else if (!alive && lockStatus === 'ok') lockStatus = 'warn';
        } catch {
            lockParts.push(`${basename(lockPath)}:unreadable`);
            if (lockStatus === 'ok') lockStatus = 'warn';
        }
    }
    add('locks', lockStatus, lockParts.join(' · '));

    const statePath = ctx.statePath;
    try {
        accessSync(dirname(statePath), fsConstants.W_OK);
        if (existsSync(statePath)) {
            const stat = statSync(statePath);
            const parsed = JSON.parse(readFileSync(statePath, 'utf8')) as unknown;
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('state root is not an object');
            add('state', 'ok', `${statePath} · ${stat.size}B · writable`);
        } else {
            add('state', 'ok', `${statePath} · new · dir writable`);
        }
    } catch (error) {
        add('state', 'fail', `${statePath} · ${errorText(error)}`);
    }

    let engineInfo: {
        path: string;
        recovery?: {
            migratedFrom: string | null;
            recoveredFrom: string | null;
            corruptFiles: string[];
            skippedJournalLines: number;
            lastWriteError: string | null;
        };
    } | null = null;
    try {
        const plugin = ctx.engineOrNull({ engine: 'durevengine' }) as unknown as {
            storeInfo?: () => {
                path: string;
                recovery: {
                    migratedFrom: string | null;
                    recoveredFrom: string | null;
                    corruptFiles: string[];
                    skippedJournalLines: number;
                    lastWriteError: string | null;
                };
            };
        } | null;
        if (plugin && typeof plugin.storeInfo === 'function') engineInfo = plugin.storeInfo();
    } catch {
        engineInfo = null;
    }
    const engineStorePath = engineInfo?.path
        || ctx.engineStatePath
        || process.env.DUREVCODE_ENGINE_STATE_PATH
        || join(homedir(), '.local', 'share', 'durevcode', 'engine.json');
    try {
        accessSync(dirname(engineStorePath), fsConstants.W_OK);
        let detail = `path=${engineStorePath}`;
        let engineStatus: 'ok' | 'warn' | 'fail' = 'ok';
        if (existsSync(engineStorePath)) {
            const stat = statSync(engineStorePath);
            const head = readFileSync(engineStorePath).subarray(0, 15).toString('latin1');
            const sqlite = head === 'SQLite format 3';
            detail += ` · ${stat.size}B · ${sqlite ? 'sqlite-wal' : 'legacy-json'}`;
            if (!sqlite) engineStatus = 'warn';
        } else {
            detail += ' · new';
        }
        if (engineInfo?.recovery?.lastWriteError) engineStatus = 'fail';
        else if (
            engineStatus === 'ok'
            && engineInfo?.recovery
            && ((engineInfo.recovery.corruptFiles?.length ?? 0) > 0 || engineInfo.recovery.skippedJournalLines > 0)
        ) engineStatus = 'warn';
        add('engineStorage', engineStatus, detail);
        if (engineInfo?.recovery) {
            const recovery = engineInfo.recovery;
            const recoveryDetail = [
                `migrated=${recovery.migratedFrom === null ? 'no' : 'yes'}`,
                `recovered=${recovery.recoveredFrom === null ? 'no' : 'yes'}`,
                `corrupt=${recovery.corruptFiles?.length ?? 0}`,
                `skippedJournal=${recovery.skippedJournalLines}`,
                `lastError=${recovery.lastWriteError ?? 'none'}`,
            ].join(' · ');
            const recoveryStatus: 'ok' | 'warn' | 'fail' = recovery.lastWriteError
                ? 'fail'
                : (recovery.recoveredFrom !== null || (recovery.corruptFiles?.length ?? 0) > 0 || recovery.skippedJournalLines > 0)
                    ? 'warn'
                    : 'ok';
            add('recovery', recoveryStatus, recoveryDetail);
        }
    } catch (error) {
        add('engineStorage', 'fail', `path=${engineStorePath} · ${errorText(error)}`);
    }

    const permissionsPath = ctx.permissionsPath
        || process.env.DUREVCODE_PERMISSIONS_PATH
        || join(homedir(), '.local', 'share', 'durevcode', 'permissions.db');
    try {
        accessSync(dirname(permissionsPath), fsConstants.W_OK);
        if (existsSync(permissionsPath)) {
            const stat = statSync(permissionsPath);
            add('permissions', 'ok', `${permissionsPath} · ${stat.size}B`);
        } else {
            add('permissions', 'ok', `${permissionsPath} · new · dir writable`);
        }
    } catch (error) {
        add('permissions', 'fail', `${permissionsPath} · ${errorText(error)}`);
    }

    const bridgePath = process.env.DUREVCODE_TOOL_BRIDGE_DIR || join(tmpdir(), 'durevcode-tool-bridge');
    try {
        if (existsSync(bridgePath)) {
            const lstat = lstatSync(bridgePath);
            if (lstat.isSymbolicLink() || !lstat.isDirectory()) {
                add('bridge', 'fail', `${bridgePath} · not a real directory`);
            } else if (typeof process.getuid === 'function' && lstat.uid !== process.getuid()) {
                add('bridge', 'fail', `${bridgePath} · owned by another user`);
            } else {
                accessSync(bridgePath, fsConstants.W_OK);
                add('bridge', 'ok', `${bridgePath} · writable`);
            }
        } else {
            accessSync(dirname(bridgePath), fsConstants.W_OK);
            add('bridge', 'ok', `${bridgePath} · new · parent writable`);
        }
    } catch (error) {
        add('bridge', 'fail', `${bridgePath} · ${errorText(error)}`);
    }

    const usedKinds = new Set<DurevengineKind>([ctx.activeEngine]);
    for (const state of ctx.watched.values()) usedKinds.add(ctx.engineKindOf(state));
    const enginePlugin = (kind: DurevengineKind): unknown => {
        try {
            return ctx.engineOrNull({ engine: kind });
        } catch {
            return null;
        }
    };
    const dseekPlugin = enginePlugin('dseek') as { resolvedBinPath?: () => string; watcherStatus?: () => {
        mode: string;
        lastTickAt: number;
        lastWatchAt: number;
        watchError?: string | null;
        files?: number;
        pendingFiles?: number;
        deliveryLagMs?: number;
    } | null } | null;
    const codexPlugin = enginePlugin('codex') as {
        resolvedBinPath?: () => string;
        watcherStatus?: () => {
            mode: string;
            lastTickAt: number;
            lastWatchAt: number;
            watchError?: string | null;
            files?: number;
            pendingFiles?: number;
            deliveryLagMs?: number;
        } | null;
        runtimeStatus?: () => {
            ready: boolean;
            binaryOk: boolean;
            resolvedBin: string;
            codexHome: string;
            statePath: string;
            eventDir: string;
            sessions: number;
            activeRuns: number;
            lastActivity: number;
            lastError: string | null;
            stateError: string | null;
            eventStream: {
                transport: string;
                state: string;
                reconnects: number;
                lastEventAt: number;
                lastEventType: string;
                lastError: string | null;
            };
        };
    } | null;
    const claudecodePlugin = enginePlugin('claudecode') as { watcherStatus?: () => {
        mode: string;
        lastTickAt: number;
        lastWatchAt: number;
        watchError?: string | null;
        files?: number;
        pendingFiles?: number;
        deliveryLagMs?: number;
    } | null } | null;
    const eventServerEnabled = !['0', 'false', 'no', 'off'].includes((process.env.DUREVENGINE_EVENT_SERVER || '').trim().toLowerCase());
    const eventHost = (process.env.DUREVENGINE_EVENT_HOST || '127.0.0.1').trim();
    const eventPort = (process.env.DUREVENGINE_EVENT_PORT || '0').trim();
    const eventToken = (process.env.DUREVENGINE_EVENT_TOKEN || '').trim();
    const loopback = eventHost === '127.0.0.1' || eventHost === '::1' || eventHost === 'localhost';

    for (const kind of ENGINE_KINDS) {
        const active = ctx.activeEngine === kind;
        const used = usedKinds.has(kind);
        let status: 'ok' | 'warn' | 'fail' = 'ok';
        const bump = (next: 'ok' | 'warn' | 'fail'): void => {
            if (next === 'fail') status = 'fail';
            else if (next === 'warn' && status === 'ok') status = 'warn';
        };
        const parts: string[] = [];
        try {
            let bin: string | null = null;
            if (kind === 'opencode') bin = ctx.opencodeBinPath || process.env.OPENCODE_BIN || 'opencode';
            else if (kind === 'claudecode') bin = ctx.claudeCodeConfig().binPath;
            else if (kind === 'dseek') bin = dseekPlugin?.resolvedBinPath?.() ?? ctx.dseekConfig().binPath;
            else if (kind === 'codex') bin = codexPlugin?.resolvedBinPath?.() ?? ctx.codexConfig().binPath;
            if (bin) {
                const present = ctx.binaryPresent(bin);
                parts.push(`bin=${present ? 'ok' : 'missing'} (${bin})`);
                if (!present && active) bump('fail');
            }
            if (kind === 'durevengine') {
                if (!eventServerEnabled) {
                    parts.push('sse=disabled (polling only)');
                    bump('warn');
                } else if (!loopback && !eventToken) {
                    parts.push(`sse=host=${eventHost} port=${eventPort} token=missing`);
                    bump('fail');
                } else {
                    parts.push(`sse=host=${eventHost} port=${eventPort} token=${eventToken ? 'set' : 'loopback-only'}`);
                }
            }
            let sourceCovered = false;
            if (kind === 'codex') {
                const runtime = codexPlugin?.runtimeStatus?.() ?? null;
                if (!runtime) {
                    parts.push('plugin unavailable');
                    if (used || active) bump('warn');
                } else {
                    sourceCovered = true;
                    let codexStatus: 'ok' | 'warn' | 'fail' = 'ok';
                    let stateDetail = 'new';
                    try {
                        if (runtime.stateError) {
                            stateDetail = `error=${runtime.stateError}`;
                            codexStatus = 'fail';
                        } else if (existsSync(runtime.statePath)) {
                            const stat = statSync(runtime.statePath);
                            const parsed = JSON.parse(readFileSync(runtime.statePath, 'utf8')) as unknown;
                            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
                                throw new Error('root is not an object');
                            }
                            stateDetail = `ok ${stat.size}B`;
                        }
                    } catch (error) {
                        stateDetail = `error=${errorText(error)}`;
                        codexStatus = 'fail';
                    }
                    let eventsDetail = 'new';
                    try {
                        if (existsSync(runtime.eventDir)) {
                            if (!lstatSync(runtime.eventDir).isDirectory()) throw new Error('not a directory');
                            accessSync(runtime.eventDir, fsConstants.W_OK);
                            const files = readdirSync(runtime.eventDir).filter((name) => name.endsWith('.jsonl')).length;
                            eventsDetail = `${files} files`;
                        } else {
                            accessSync(dirname(runtime.eventDir), fsConstants.W_OK);
                        }
                    } catch (error) {
                        eventsDetail = `error=${errorText(error)}`;
                        codexStatus = 'fail';
                    }
                    let configDetail = 'missing';
                    try {
                        if (existsSync(join(runtime.codexHome, 'config.toml'))) configDetail = 'ok';
                    } catch {
                        configDetail = 'missing';
                    }
                    if (codexStatus === 'ok') {
                        if (runtime.lastError || runtime.eventStream.lastError) codexStatus = 'warn';
                        else if (used && runtime.eventStream.state !== 'connected') codexStatus = 'warn';
                    }
                    parts.push(
                        `sessions=${runtime.sessions}`,
                        `runs=${runtime.activeRuns}`,
                        `state=${stateDetail}`,
                        `events=${eventsDetail}`,
                        `config=${configDetail}`,
                        `home=${runtime.codexHome}`,
                        `stream=${runtime.eventStream.transport}/${runtime.eventStream.state} reconnects=${runtime.eventStream.reconnects}`,
                        `lastEventAt=${runtime.eventStream.lastEventAt}`,
                        `lastError=${runtime.lastError ?? runtime.eventStream.lastError ?? 'none'}`,
                    );
                    bump(codexStatus);
                }
            }
            if (!sourceCovered) {
                const source = ctx.eventSources.get(kind)?.status();
                if (source) {
                    parts.push(
                        `${kind === 'durevengine' ? 'stream' : 'source'}=${source.transport}/${source.state}`
                        + ` reconnects=${source.reconnects} resync=${source.resyncs}`
                        + (source.lastError ? ` error=${source.lastError}` : ''),
                    );
                    if (source.state === 'reconnecting' || source.state === 'disabled' || source.state === 'stopped') {
                        bump('warn');
                    }
                } else if (used) {
                    parts.push(`${kind === 'durevengine' ? 'stream' : 'source'}=none`);
                    if (active) bump('warn');
                }
            }
            if (engineDescriptor(kind).externalWatcher) {
                const watcherOwner = kind === 'dseek' ? dseekPlugin : kind === 'codex' ? codexPlugin : claudecodePlugin;
                let watcher = null;
                try {
                    watcher = watcherOwner?.watcherStatus?.() ?? null;
                } catch (error) {
                    parts.push(`watcher=error=${errorText(error)}`);
                    bump('warn');
                }
                if (watcher) {
                    parts.push(
                        `watcher=${watcher.mode} files=${watcher.files ?? 0} pending=${watcher.pendingFiles ?? 0}`
                        + ` lag=${watcher.deliveryLagMs ?? 0}ms lastWatch=${watcher.lastWatchAt || 0} lastTick=${watcher.lastTickAt || 0}`
                        + (watcher.watchError ? ` error=${watcher.watchError}` : ''),
                    );
                    if (watcher.watchError) bump('warn');
                } else if (active) {
                    parts.push('watcher=unavailable');
                    bump('warn');
                }
            }
            const health = ctx.engineHealth.get(kind);
            if (health) {
                parts.push(
                    `health=${health.ok ? 'ok' : 'failed'} ${Math.max(0, Math.round((Date.now() - health.at) / 1000))}s ago`
                    + (health.error ? ` (${health.error})` : ''),
                );
                if (!health.ok) bump('warn');
            } else if (active) {
                parts.push('health=no samples');
                bump('warn');
            }
            if (parts.length === 0) parts.push('ok');
            add(kind, status, parts.join(' · '), 'engines', active);
        } catch (error) {
            const failure = used || active ? 'fail' : 'warn';
            const detail = parts.length > 0
                ? `${parts.join(' · ')} · monitor unavailable · ${errorText(error)}`
                : `monitor unavailable · ${errorText(error)}`;
            add(kind, failure, detail, 'engines', active);
        }
    }

    let queued = 0;
    let pendingEvents = 0;
    let activeSessions = 0;
    for (const state of ctx.watched.values()) {
        queued += state.promptQueue?.length ?? 0;
        pendingEvents += state.pending?.length ?? 0;
        if (!state.turnComplete) activeSessions += 1;
    }
    const activeRuns = ctx.contendedRuns.filter((run) => !run.finished).length;
    const backoffActive = ctx.chatBackoffMs(ctx.chatId) > 0 || Date.now() < ctx.upstreamBackoffUntil;
    add(
        'queues',
        backoffActive ? 'warn' : 'ok',
        `watched=${ctx.watched.size} active=${activeSessions} queued=${queued} pending=${pendingEvents}`
        + ` inFlight=${ctx.serverEventInFlight.size} subagents=${activeRuns} timers=${ctx.wakeTimers.size + ctx.liveWakeTimers.size}`
        + (backoffActive ? ' · backoff active' : ''),
    );

    const deprecated = ['DUREVCODE_POLL_FANOUT', 'DUREVCODE_PLAIN_MODE']
        .filter((name) => process.env[name] !== undefined && process.env[name] !== '');
    const missingEnv: string[] = [];
    if (!process.env.TELEGRAM_BOT_API_TOKEN) missingEnv.push('TELEGRAM_BOT_API_TOKEN');
    if (!process.env.DUREVCODE_CHAT_ID) missingEnv.push('DUREVCODE_CHAT_ID');
    const envWarnings: string[] = [];
    if (deprecated.length > 0) envWarnings.push(`deprecated=${deprecated.join(',')}`);
    const envNotes: string[] = [];
    if (ctx.allowedUsers.length === 0 && ctx.chatId < 0) {
        envNotes.push('DUREVCODE_ALLOWED_USERS=empty (forum members allowed)');
    }
    if (missingEnv.length > 0) {
        add('env', 'fail', `missing=${missingEnv.join(',')}${envWarnings.length > 0 ? ` · ${envWarnings.join(' · ')}` : ''}`);
    } else if (envWarnings.length > 0) {
        add('env', 'warn', [...envWarnings, ...envNotes].join(' · '));
    } else {
        add('env', 'ok', ['required variables set', ...envNotes].join(' · '));
    }
    return [...checks.filter((check) => check.group === 'engines'), ...checks.filter((check) => check.group !== 'engines')];
}
