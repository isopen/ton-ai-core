import { randomUUID, createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { ModelsDevCatalogModel, ModelsDevPlugin } from '@ton-ai/modelsdev';
import { parseModelRef, qualifyModelRef } from '@ton-ai/modelsdev';
import type { OpencodePlugin, ModelApiInfo, SessionEvent, SessionPermissionRule } from '@ton-ai/opencode';
import { buildToolProtocolPrompt, parseTextToolCalls, ToolTextStreamFilter } from '@ton-ai/durevengine';
import { isPidAlive } from './lock';
import { fetchOpenCodeInferenceModels, mergeInferenceModels } from './opencode-inference';
import type {
    ChatProvider,
    ProviderChatMessage,
    ProviderChatOptions,
    ProviderChatResponse,
    ProviderModel,
    ProviderToolCall,
    ProviderToolSpec,
    ToolMode,
} from '@ton-ai/durevengine';

export interface ModelsDevProviderOptions {
    directory?: string;
    timeoutMs?: number;
    toolMode?: ToolMode;
    inferenceModels?: () => Promise<ModelApiInfo[]>;
}

interface ResolvedModel {
    providerID: string;
    id: string;
    variant?: string;
}

const MODEL_CACHE_TTL_MS = 10_000;
const POLL_INTERVAL_MS = 120;
const DEFAULT_PROVIDER_TIMEOUT_MS = 180000;
const FINISH_GRACE_MS = 600;
const BRIDGE_SETTLE_MS = 150;
const DENY_OPENCODE_TOOLS: SessionPermissionRule[] = [
    { permission: '*', pattern: '*', action: 'deny' },
];

interface TurnLockMarker {
    sessionId: string;
    pid: number;
    at: number;
    rules: SessionPermissionRule[] | null;
}

function turnLockDir(): string {
    return process.env.DUREVCODE_TURN_LOCK_DIR || join(homedir(), '.local', 'share', 'durevcode', 'turn-locks');
}

function turnLockPath(sessionId: string): string {
    return join(turnLockDir(), `${safeBridgeName(sessionId)}.json`);
}

async function writeTurnLock(sessionId: string, rules: SessionPermissionRule[] | null): Promise<void> {
    try {
        const dir = turnLockDir();
        await fs.mkdir(dir, { recursive: true, mode: 0o700 });
        const marker: TurnLockMarker = { sessionId, pid: process.pid, at: Date.now(), rules };
        await fs.writeFile(turnLockPath(sessionId), JSON.stringify(marker), { mode: 0o600 });
    } catch {
    }
}

async function clearTurnLock(sessionId: string): Promise<void> {
    await fs.rm(turnLockPath(sessionId), { force: true }).catch(() => undefined);
}

async function repairStaleTurnLocks(transport: PermissionTransport): Promise<void> {
    const dir = turnLockDir();
    let names: string[];
    try {
        names = await fs.readdir(dir);
    } catch {
        return;
    }
    for (const name of names) {
        if (!name.endsWith('.json')) continue;
        const path = join(dir, name);
        let marker: TurnLockMarker | null = null;
        try {
            const raw = JSON.parse(await fs.readFile(path, 'utf8')) as Partial<TurnLockMarker>;
            if (typeof raw.sessionId !== 'string' || !raw.sessionId) continue;
            marker = {
                sessionId: raw.sessionId,
                pid: typeof raw.pid === 'number' ? raw.pid : 0,
                at: typeof raw.at === 'number' ? raw.at : 0,
                rules: Array.isArray(raw.rules) ? raw.rules : null,
            };
        } catch {
            continue;
        }
        const alive = marker.pid > 0 && isPidAlive(marker.pid);
        if (alive) continue;
        try {
            if (typeof transport.setSessionPermissions === 'function') {
                await transport.setSessionPermissions(marker.sessionId, marker.rules ?? []);
            }
            await fs.rm(path, { force: true });
        } catch {
        }
    }
}

type PermissionTransport = OpencodePlugin & {
    getSessionPermissions?: (sessionId: string) => Promise<SessionPermissionRule[] | null>;
};

interface ProviderSessionEntry {
    sessionId: string;
    sentCount: number;
    lastSignature: string;
    firstSignature: string;
    updatedAt: number;
}

const PROVIDER_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const PROVIDER_SESSION_MAX_ENTRIES = 500;

function providerSessionMapPath(): string {
    return process.env.DUREVCODE_PROVIDER_SESSION_MAP
        || join(homedir(), '.local', 'share', 'durevcode', 'provider-sessions.json');
}

function messageSignature(message: ProviderChatMessage): string {
    return createHash('sha1')
        .update(message.role)
        .update('\u0000')
        .update(message.name || '')
        .update('\u0000')
        .update(message.tool_call_id || '')
        .update('\u0000')
        .update(message.content)
        .update('\u0000')
        .update(JSON.stringify(message.tool_calls || []))
        .digest('hex');
}

export async function readOwnedProviderSessionIds(): Promise<Set<string>> {
    const ids = new Set<string>();
    try {
        const parsed = JSON.parse(await fs.readFile(providerSessionMapPath(), 'utf8')) as {
            sessions?: Record<string, { sessionId?: unknown }>;
        } | null;
        const sessions = parsed && typeof parsed === 'object' ? parsed.sessions : null;
        if (!sessions || typeof sessions !== 'object' || Array.isArray(sessions)) return ids;
        for (const entry of Object.values(sessions)) {
            if (entry && typeof entry.sessionId === 'string' && entry.sessionId) ids.add(entry.sessionId);
        }
    } catch {
    }
    return ids;
}

function mergeSubscriptionModels(
    catalog: ModelsDevCatalogModel[],
    serverModels: ReadonlyArray<ModelApiInfo>,
): ModelsDevCatalogModel[] {
    if (serverModels.length === 0) return catalog.filter((model) => model.providerID === 'opencode');
    const byRef = new Map(catalog.map((model) => [model.id, model]));
    const out: ModelsDevCatalogModel[] = [];
    const seen = new Set<string>();
    for (const server of serverModels) {
        if (server.status === 'deprecated' || server.enabled === false) continue;
        const ref = qualifyModelRef(server.providerID, server.id);
        if (!ref || seen.has(ref)) continue;
        seen.add(ref);
        const known = byRef.get(ref);
        out.push({
            ...(known ?? {}),
            ...server,
            id: ref,
            providerID: server.providerID || parseModelRef(ref).providerID || 'opencode',
            name: server.name || known?.name || ref,
            status: server.status && server.status !== 'deprecated' ? server.status : known?.status ?? 'configured',
            ...(typeof server.enabled === 'boolean' ? { enabled: server.enabled } : {}),
            variants: server.variants && server.variants.length > 0 ? server.variants : known?.variants,
            capabilities: server.capabilities || known?.capabilities,
            modalities: server.modalities || known?.modalities,
            limit: server.limit || known?.limit,
            reasoning: server.reasoning ?? known?.reasoning,
            tool_call: server.tool_call ?? known?.tool_call,
            cost: server.cost ?? known?.cost,
        });
    }
    return out;
}

function sleepAbort(ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
        if (signal?.aborted) {
            resolve();
            return;
        }
        const timer = setTimeout(finish, ms);
        const onAbort = (): void => {
            clearTimeout(timer);
            finish();
        };
        function finish(): void {
            clearTimeout(timer);
            signal?.removeEventListener('abort', onAbort);
            resolve();
        }
        signal?.addEventListener('abort', onAbort, { once: true });
    });
}

function bridgeDir(): string {
    return process.env.DUREVCODE_TOOL_BRIDGE_DIR || join(tmpdir(), 'durevcode-tool-bridge');
}

function safeBridgeName(value: string): string {
    return value.replace(/[^A-Za-z0-9_.-]/g, '_');
}

function bridgePaths(sessionId: string): { config: string; calls: string } {
    const stem = join(bridgeDir(), safeBridgeName(sessionId));
    return { config: `${stem}.config.json`, calls: `${stem}.calls.jsonl` };
}

async function ensureBridgeDir(): Promise<void> {
    const dir = bridgeDir();
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    const stat = await fs.lstat(dir);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('tool bridge directory is not a real directory');
    if (typeof process.getuid === 'function' && stat.uid !== process.getuid()) throw new Error('tool bridge directory belongs to another user');
    await fs.chmod(dir, 0o700);
}

async function writeBridgeConfig(sessionId: string, turnId: string, tools: ProviderToolSpec[]): Promise<void> {
    const paths = bridgePaths(sessionId);
    await ensureBridgeDir();
    const temp = `${paths.config}.${process.pid}.${turnId}.tmp`;
    await fs.writeFile(temp, JSON.stringify({ turnId, tools }), 'utf8');
    await fs.rename(temp, paths.config);
}

async function clearBridgeFiles(sessionId: string): Promise<void> {
    const paths = bridgePaths(sessionId);
    await Promise.all([
        fs.rm(paths.config, { force: true }).catch(() => undefined),
        fs.rm(paths.calls, { force: true }).catch(() => undefined),
    ]);
}

async function readProviderSessionUsage(
    transport: OpencodePlugin,
    sessionId: string,
): Promise<{ reasoning?: number; cacheRead?: number; cacheWrite?: number }> {
    const reader = transport.readContextSnapshot;
    if (typeof reader !== 'function') return {};
    try {
        const snapshot = await reader.call(transport, sessionId);
        if (!snapshot) return {};
        const reasoning = Number(snapshot.reasoning || 0);
        const cacheRead = Number(snapshot.cacheRead || 0);
        const cacheWrite = Number(snapshot.cacheWrite || 0);
        return {
            ...(reasoning > 0 ? { reasoning } : {}),
            ...(cacheRead > 0 ? { cacheRead } : {}),
            ...(cacheWrite > 0 ? { cacheWrite } : {}),
        };
    } catch {
        return {};
    }
}

async function consumeBridgeCalls(sessionId: string, turnId: string): Promise<ProviderToolCall[]> {    await ensureBridgeDir().catch(() => undefined);
    const path = bridgePaths(sessionId).calls;
    const attempts = Math.max(20, Math.ceil(2500 / Math.max(10, BRIDGE_SETTLE_MS / 5)));
    let calls: ProviderToolCall[] = [];
    for (let attempt = 0; attempt < attempts; attempt += 1) {
        let raw = '';
        try {
            raw = await fs.readFile(path, 'utf8');
        } catch {
            raw = '';
        }
        calls = [];
        let done = false;
        for (const line of raw.split('\n')) {
            if (!line.trim()) continue;
            try {
                const record = JSON.parse(line) as {
                    turnId?: unknown;
                    id?: unknown;
                    name?: unknown;
                    args?: unknown;
                    done?: unknown;
                };
                if (record.turnId !== turnId) continue;
                if (record.done === true) {
                    done = true;
                    continue;
                }
                if (typeof record.name !== 'string' || !record.name) continue;
                const args: Record<string, string> = {};
                if (record.args && typeof record.args === 'object' && !Array.isArray(record.args)) {
                    for (const [key, value] of Object.entries(record.args as Record<string, unknown>)) {
                        if (value === null || value === undefined) args[key] = '';
                        else if (typeof value === 'string') args[key] = value;
                        else args[key] = JSON.stringify(value) ?? '';
                    }
                }
                calls.push({
                    id: typeof record.id === 'string' && record.id ? record.id : `bridge_${turnId}_${calls.length}`,
                    name: record.name,
                    args,
                });
            } catch {
            }
        }
        if (done) {
            await fs.rm(path, { force: true }).catch(() => undefined);
            return calls;
        }
        if (!raw && attempt >= 4) return [];
        await sleepAbort(Math.ceil(BRIDGE_SETTLE_MS / 5));
    }
    if (calls.length > 0) await fs.rm(path, { force: true }).catch(() => undefined);
    return calls;
}

function normalizeModelRef(raw: string): ResolvedModel {
    const value = raw.trim();
    if (value.startsWith('{')) {
        try {
            const parsed = JSON.parse(value) as { id?: unknown; providerID?: unknown; variant?: unknown };
            if (typeof parsed.id === 'string' && parsed.id.trim()) {
                return {
                    providerID: typeof parsed.providerID === 'string' && parsed.providerID.trim()
                        ? parsed.providerID.trim()
                        : 'opencode',
                    id: parsed.id.trim(),
                    ...(typeof parsed.variant === 'string' && parsed.variant.trim()
                        ? { variant: parsed.variant.trim() }
                        : {}),
                };
            }
        } catch {
        }
    }
    const hash = value.indexOf('#');
    const base = hash > 0 ? value.slice(0, hash) : value;
    const hashVariant = hash > 0 ? value.slice(hash + 1).trim() : '';
    const baseSlash = base.indexOf('/');
    if (baseSlash > 0 && baseSlash < base.length - 1) {
        return {
            providerID: base.slice(0, baseSlash),
            id: base.slice(baseSlash + 1),
            ...(hashVariant ? { variant: hashVariant } : {}),
        };
    }
    return { providerID: 'opencode', id: base, ...(hashVariant ? { variant: hashVariant } : {}) };
}

function modelSupportsTools(model: ModelsDevCatalogModel | undefined): boolean {
    if (!model) return true;
    return model.capabilities?.tools !== false && model.tool_call !== false;
}

function modelForRef(models: ModelsDevCatalogModel[], ref: ResolvedModel): ModelsDevCatalogModel | undefined {
    return models.find((model) => {
        const parsed = parseModelRef(model.id);
        if (parsed.id !== ref.id) return false;
        return !parsed.providerID || parsed.providerID === ref.providerID;
    });
}

function fallbackToolPrompt(tools: ProviderToolSpec[]): string {
    return buildToolProtocolPrompt(tools).replace(
        'TOOL CALLING (this chat API has no native tool calls):',
        'FALLBACK TOOL CALLING (use only when native tool calling is unavailable):',
    );
}

function serializeMessages(
    messages: ProviderChatMessage[],
    tools: ProviderToolSpec[] = [],
    mode: ToolMode = 'auto',
): string {
    const blocks = messages.map((message) => {
        const label = message.role.toUpperCase();
        if (message.role === 'tool' || message.role === 'function') {
            const name = message.name || message.tool_call_id || 'tool';
            return `[${label} ${name}]\n${message.content}`;
        }
        return `[${label}]\n${message.content}`;
    });
    const header = mode === 'text'
        ? ['DUREVENGINE TEXT TOOL MODE: use the text protocol already supplied by DurevEngine; never call OpenCode tools.']
        : [
            'DUREVENGINE TOOL MODE: tools are executed by DurevEngine, never by OpenCode.',
            mode === 'auto'
                ? 'Prefer the supplied native tools. If native tool calling is unavailable, use the fallback tool block format below.'
                : 'Call the supplied tools with valid JSON when they can help. Tool results are delivered in later messages.',
        ];
    if (tools.length > 0 && mode === 'auto') header.push('', fallbackToolPrompt(tools));
    return [...header, '', ...blocks].join('\n');
}

export function createModelsDevProvider(
    transport: OpencodePlugin,
    catalog: ModelsDevPlugin,
    fallbackModel?: string,
    options: ModelsDevProviderOptions = {},
): ChatProvider {
    const mode: ToolMode = options.toolMode ?? 'auto';
    let cachedModels: ModelsDevCatalogModel[] | null = null;
    let cachedAt = 0;
    let modelsInFlight: Promise<ModelsDevCatalogModel[]> | null = null;
    let providerSessions: Map<string, ProviderSessionEntry> | null = null;
    let providerSessionsLoading: Promise<Map<string, ProviderSessionEntry>> | null = null;
    let providerSessionsWrite: Promise<void> = Promise.resolve();

    async function loadProviderSessions(): Promise<Map<string, ProviderSessionEntry>> {
        if (providerSessions) return providerSessions;
        if (providerSessionsLoading) return providerSessionsLoading;
        providerSessionsLoading = (async () => {
            const map = new Map<string, ProviderSessionEntry>();
            const orphans: string[] = [];
            let dirty = false;
            try {
                const parsed = JSON.parse(await fs.readFile(providerSessionMapPath(), 'utf8')) as {
                    sessions?: Record<string, Partial<ProviderSessionEntry>>;
                } | null;
                const sessions = parsed && typeof parsed === 'object' ? parsed.sessions : null;
                if (sessions && typeof sessions === 'object' && !Array.isArray(sessions)) {
                    const now = Date.now();
                    for (const [key, entry] of Object.entries(sessions)) {
                        if (!key || !entry || typeof entry.sessionId !== 'string' || !entry.sessionId) continue;
                        const updatedAt = typeof entry.updatedAt === 'number' ? entry.updatedAt : 0;
                        if (now - updatedAt > PROVIDER_SESSION_TTL_MS) {
                            orphans.push(entry.sessionId);
                            dirty = true;
                            continue;
                        }
                        map.set(key, {
                            sessionId: entry.sessionId,
                            sentCount: typeof entry.sentCount === 'number' && entry.sentCount > 0 ? entry.sentCount : 0,
                            lastSignature: typeof entry.lastSignature === 'string' ? entry.lastSignature : '',
                            firstSignature: typeof entry.firstSignature === 'string' ? entry.firstSignature : '',
                            updatedAt,
                        });
                    }
                }
            } catch {
            }
            if (map.size > PROVIDER_SESSION_MAX_ENTRIES) {
                const ordered = [...map.entries()].sort((a, b) => a[1].updatedAt - b[1].updatedAt);
                for (const [key] of ordered.slice(0, map.size - PROVIDER_SESSION_MAX_ENTRIES)) {
                    const removed = map.get(key);
                    if (removed) orphans.push(removed.sessionId);
                    map.delete(key);
                    dirty = true;
                }
            }
            providerSessions = map;
            if (dirty) void persistProviderSessions();
            if (typeof transport.deleteSession === 'function') {
                for (const id of orphans) void transport.deleteSession(id).catch(() => undefined);
            }
            return map;
        })();
        try {
            return await providerSessionsLoading;
        } finally {
            providerSessionsLoading = null;
        }
    }

    function persistProviderSessions(): Promise<void> {
        if (!providerSessions) return Promise.resolve();
        const path = providerSessionMapPath();
        const temp = `${path}.${process.pid}.${randomUUID()}.tmp`;
        const body = JSON.stringify({ version: 1, sessions: Object.fromEntries(providerSessions) });
        providerSessionsWrite = providerSessionsWrite
            .catch(() => undefined)
            .then(async () => {
                await fs.mkdir(dirname(path), { recursive: true, mode: 0o700 });
                try {
                    await fs.writeFile(temp, body, { mode: 0o600 });
                    await fs.rename(temp, path);
                } finally {
                    await fs.rm(temp, { force: true }).catch(() => undefined);
                }
            })
            .catch(() => undefined);
        return providerSessionsWrite;
    }

    async function loadModels(signal?: AbortSignal): Promise<ModelsDevCatalogModel[]> {
        if (cachedModels && Date.now() - cachedAt < MODEL_CACHE_TTL_MS) return cachedModels;
        if (modelsInFlight) return modelsInFlight;
        modelsInFlight = (async () => {
            let freeModels: ModelsDevCatalogModel[] = [];
            try {
                freeModels = await catalog.listModels(signal);
            } catch {
                freeModels = [];
            }
            let serverModels: Awaited<ReturnType<OpencodePlugin['listModels']>> = [];
            if (!signal?.aborted) {
                try {
                    serverModels = await transport.listModels();
                } catch {
                    serverModels = [];
                }
            }
            let inferenceModels: ModelApiInfo[] = [];
            if (!signal?.aborted) {
                try {
                    inferenceModels = options.inferenceModels
                        ? await options.inferenceModels()
                        : await fetchOpenCodeInferenceModels({ signal });
                } catch {
                    inferenceModels = [];
                }
            }
            let merged = mergeSubscriptionModels(freeModels, mergeInferenceModels(serverModels, inferenceModels));
            if (merged.length === 0 && fallbackModel) {
                const fallback = normalizeModelRef(fallbackModel);
                merged = [{
                    id: qualifyModelRef(fallback.providerID, fallback.id),
                    providerID: fallback.providerID,
                    name: fallback.id,
                }];
            }
            if (merged.length > 0) {
                cachedModels = merged;
                cachedAt = Date.now();
            } else {
                cachedModels = null;
                cachedAt = 0;
            }
            return merged;
        })();
        try {
            return await modelsInFlight;
        } finally {
            modelsInFlight = null;
        }
    }

    async function resolveModelRef(model: string, signal?: AbortSignal): Promise<ResolvedModel> {
        const direct = normalizeModelRef(model);
        if (direct.providerID !== 'opencode' || direct.id.includes('/')) return direct;
        if (!direct.id) return direct;
        const models = await loadModels(signal);
        const match = models.find((candidate) => {
            const parsed = parseModelRef(candidate.id);
            return parsed.id === direct.id && parsed.providerID && parsed.providerID !== 'opencode';
        });
        if (match) {
            const parsed = parseModelRef(match.id);
            return {
                providerID: parsed.providerID || 'opencode',
                id: parsed.id,
                ...(direct.variant ? { variant: direct.variant } : {}),
            };
        }
        return direct;
    }

    async function firstModelRef(signal?: AbortSignal): Promise<ResolvedModel> {
        const models = await loadModels(signal);
        const first = models.find((model) => model.id.includes('-free'))
            ?? models.find((model) => model.providerID === 'opencode')
            ?? models.find((model) => model.id.trim());
        if (!first) throw new Error('chat failed: no model is available');
        const parsed = parseModelRef(first.id);
        return {
            providerID: first.providerID || parsed.providerID || 'opencode',
            id: parsed.id,
            ...(first.variants?.[0]?.id ? { variant: first.variants[0].id } : {}),
        };
    }

    async function waitForReply(
        sessionId: string,
        seenKeys: Set<string>,
        signal: AbortSignal | undefined,
        timeoutMs: number,
        onDelta: ProviderChatOptions['onDelta'],
    ): Promise<ProviderChatResponse> {
        const deadline = Date.now() + timeoutMs;
        let finishedAt = 0;
        let finishReason = '';
        let text = '';
        let reasoning = '';
        let emittedReasoning = '';
        let tokensIn = 0;
        let tokensOut = 0;
        let cost = 0;

        for (;;) {
            if (signal?.aborted) throw new Error('aborted');
            const pairs: SessionEvent[] = await transport.readEvents(sessionId, 200);
            let finished = false;
            for (const { key, event } of pairs) {
                if (seenKeys.has(key)) continue;
                seenKeys.add(key);
                if (event.kind === 'text' && event.text) {
                    text += event.text;
                    if (onDelta) await onDelta({ text: event.text });
                } else if (event.kind === 'reasoning' && event.text) {
                    if (event.delta) {
                        reasoning += event.text;
                        if (onDelta) await onDelta({ reasoning: event.text });
                    } else {
                        const next = event.text;
                        const delta = next.startsWith(emittedReasoning)
                            ? next.slice(emittedReasoning.length)
                            : next;
                        reasoning = next;
                        emittedReasoning = next;
                        if (delta && onDelta) await onDelta({ reasoning: delta });
                    }
                } else if (event.kind === 'step') {
                    const split = typeof event.tokensIn === 'number' || typeof event.tokensOut === 'number';
                    tokensIn += Number(split ? event.tokensIn || 0 : event.tokens || 0);
                    if (split) tokensOut += Number(event.tokensOut || 0);
                    cost += Number(event.cost || 0);
                    const finish = event.finish.trim().toLowerCase();
                    if (finish) {
                        finishReason = finish;
                        finished = true;
                    }
                }
            }
            if (finished && finishedAt === 0) finishedAt = Date.now();
            if (finishedAt > 0 && (text.trim() || Date.now() - finishedAt >= FINISH_GRACE_MS)) break;
            if (finishedAt === 0 && Date.now() >= deadline) throw new Error('chat failed: opencode prompt timeout');
            await sleepAbort(POLL_INTERVAL_MS, signal);
        }
        return {
            text,
            ...(reasoning ? { reasoning } : {}),
            calls: [],
            usage: { in: tokensIn, out: tokensOut },
            ...(cost > 0 ? { cost } : {}),
            ...(finishReason ? { finish: finishReason } : {}),
        };
    }

    return {
        name: 'modelsdev',
        nativeTools: mode !== 'text',
        get defaultModel() {
            return fallbackModel || undefined;
        },
        async models(modelsOptions) {
            const models = await loadModels(modelsOptions?.signal);
            return models.map<ProviderModel>((model) => ({
                id: model.id,
                name: model.name || model.id,
                ...(model.providerID ? { providerID: model.providerID } : {}),
                ...(typeof model.enabled === 'boolean' ? { enabled: model.enabled } : {}),
                ...(model.variants && model.variants.length > 0 ? { variants: model.variants } : {}),
                ...(model.cost ? { cost: model.cost as ProviderModel['cost'] } : {}),
                ...(model.limit ? { limit: model.limit } : {}),
            }));
        },
        async chat(messages, chatOptions) {
            if (chatOptions.signal?.aborted) throw new Error('aborted');
            await repairStaleTurnLocks(transport as PermissionTransport);
            const ref = chatOptions.model?.trim()
                ? await resolveModelRef(chatOptions.model, chatOptions.signal)
                : await firstModelRef(chatOptions.signal);

            const engineSessionId = chatOptions.sessionId?.trim() || '';
            const persistent = Boolean(engineSessionId);
            let carried = false;
            let sessionId = '';
            if (persistent) {
                if (typeof transport.getSession === 'function') {
                    try {
                        if (await transport.getSession(engineSessionId)) {
                            sessionId = engineSessionId;
                            carried = true;
                        }
                    } catch {
                    }
                }
                if (!sessionId) {
                    const sessions = await loadProviderSessions();
                    const entry = sessions.get(engineSessionId);
                    if (entry) {
                        let alive = true;
                        if (typeof transport.getSession === 'function') {
                            try {
                                alive = Boolean(await transport.getSession(entry.sessionId));
                            } catch {
                                alive = true;
                            }
                        }
                        if (alive) sessionId = entry.sessionId;
                        else sessions.delete(engineSessionId);
                    }
                }
            }
            const createProviderSession = async (): Promise<string> => {
                const session = await transport.createSession(options.directory || process.cwd());
                if (persistent) {
                    const sessions = await loadProviderSessions();
                    sessions.set(engineSessionId, {
                        sessionId: session.id,
                        sentCount: 0,
                        lastSignature: '',
                        firstSignature: '',
                        updatedAt: Date.now(),
                    });
                    await persistProviderSessions();
                }
                return session.id;
            };
            if (!sessionId) sessionId = await createProviderSession();

            let start = 0;
            if (persistent && !carried) {
                const sessions = await loadProviderSessions();
                const entry = sessions.get(engineSessionId);
                let reset = false;
                if (entry && entry.sessionId === sessionId && entry.sentCount > 0) {
                    const hasToolMessages = messages.some((message) => message.role === 'tool' || message.role === 'function');
                    if (!hasToolMessages) {
                        let lastAssistant = -1;
                        for (let index = messages.length - 1; index >= 0; index -= 1) {
                            if (messages[index].role === 'assistant') {
                                lastAssistant = index;
                                break;
                            }
                        }
                        if (lastAssistant >= 0) start = lastAssistant + 1;
                        else reset = true;
                        if (!reset && entry.firstSignature) {
                            const firstStored = messages.find((message) => message.role !== 'system');
                            if (!firstStored || messageSignature(firstStored) !== entry.firstSignature) reset = true;
                        }
                    } else {
                        const last = entry.sentCount - 1;
                        const matches = entry.sentCount <= messages.length
                            && messageSignature(messages[last]) === entry.lastSignature;
                        if (matches) start = entry.sentCount;
                        else reset = true;
                    }
                }
                if (start >= messages.length) reset = true;
                if (reset) {
                    try {
                        await transport.interruptSession(sessionId);
                    } catch {
                    }
                    try {
                        await transport.deleteSession(sessionId);
                    } catch {
                    }
                    sessionId = await createProviderSession();
                    start = 0;
                }
            }
            const promptMessages = messages.slice(start);

            let interrupted = false;
            let restoreRules: SessionPermissionRule[] | null = null;
            const turnId = randomUUID();
            const tools = chatOptions.tools || [];
            let supportsTools = true;
            if (mode !== 'text' && tools.length > 0) {
                try {
                    const models = await loadModels(chatOptions.signal);
                    supportsTools = modelSupportsTools(modelForRef(models, ref));
                } catch {
                    supportsTools = true;
                }
            }
            const useTextFallback = mode !== 'text' && tools.length > 0 && !supportsTools;
            const useBridge = mode !== 'text' && tools.length > 0 && !useTextFallback;
            const textFilter = tools.length > 0 && (mode === 'auto' || useTextFallback)
                ? new ToolTextStreamFilter()
                : null;
            let rawText = '';
            let visibleText = '';
            const forwardDelta: NonNullable<ProviderChatOptions['onDelta']> = async (delta) => {
                if (delta.text) rawText += delta.text;
                const downstream = chatOptions.onDelta;
                if (!downstream) return;
                if (textFilter && delta.text) {
                    const visible = textFilter.push(delta.text);
                    if (visible.reasoning) await downstream({ reasoning: visible.reasoning });
                    if (visible.text) {
                        visibleText += visible.text;
                        await downstream({ text: visible.text });
                    }
                    return;
                }
                if (delta.text) visibleText += delta.text;
                await downstream(delta);
            };
            try {
                try {
                    const permissions = transport as PermissionTransport;
                    if (typeof permissions.getSessionPermissions === 'function') {
                        restoreRules = await permissions.getSessionPermissions(sessionId);
                    }
                } catch {
                    restoreRules = null;
                }
                await writeTurnLock(sessionId, restoreRules);
                try {
                    await transport.setSessionPermissions(sessionId, DENY_OPENCODE_TOOLS);
                } catch (error) {
                    throw new Error(`chat failed: cannot lock OpenCode tools (${error instanceof Error ? error.message : String(error)})`);
                }
                await transport.setModel(sessionId, {
                    id: ref.id,
                    providerID: ref.providerID,
                    ...(ref.variant ? { variant: ref.variant } : {}),
                });
                if (useBridge) await writeBridgeConfig(sessionId, turnId, tools);
                let seenKeys = new Set<string>();
                try {
                    const before = await transport.readEvents(sessionId, 200);
                    seenKeys = new Set(before.map((pair) => pair.key));
                } catch {
                    seenKeys = new Set();
                }
                const receipt = await transport.sendPrompt(
                    sessionId,
                    serializeMessages(promptMessages, tools, useTextFallback ? 'auto' : mode),
                );
                if (!receipt.admitted) throw new Error('chat failed: 429 modelsdev provider session busy');
                if (persistent && !carried) {
                    const sessions = await loadProviderSessions();
                    const entry = sessions.get(engineSessionId);
                    if (entry && entry.sessionId === sessionId) {
                        entry.sentCount = messages.length;
                        entry.lastSignature = messages.length > 0 ? messageSignature(messages[messages.length - 1]) : '';
                        if (start === 0) {
                            const firstStored = messages.find((message) => message.role !== 'system');
                            entry.firstSignature = firstStored ? messageSignature(firstStored) : '';
                        }
                        entry.updatedAt = Date.now();
                        await persistProviderSessions();
                    }
                }
                let reply = await waitForReply(
                    sessionId,
                    seenKeys,
                    chatOptions.signal,
                    options.timeoutMs ?? DEFAULT_PROVIDER_TIMEOUT_MS,
                    forwardDelta,
                );
                const cacheUsage = await readProviderSessionUsage(transport, sessionId);
                if (cacheUsage.reasoning !== undefined || cacheUsage.cacheRead !== undefined || cacheUsage.cacheWrite !== undefined) {
                    reply = { ...reply, usage: { ...reply.usage, ...cacheUsage } };
                }
                const calls = useBridge ? await consumeBridgeCalls(sessionId, turnId) : [];
                const flushed = textFilter?.flush() ?? '';
                if (flushed) {
                    visibleText += flushed;
                    if (chatOptions.onDelta) await chatOptions.onDelta({ text: flushed });
                }
                if (textFilter) reply = { ...reply, text: visibleText };
                if ((mode === 'auto' || useTextFallback) && tools.length > 0 && calls.length === 0) {
                    const parsed = parseTextToolCalls(rawText, tools.map((tool) => tool.name));
                    if (parsed.calls.length > 0) {
                        return {
                            ...reply,
                            text: parsed.text,
                            ...(!reply.reasoning && parsed.reasoning ? { reasoning: parsed.reasoning } : {}),
                            calls: parsed.calls.map((call) => ({ id: call.id, name: call.name, args: call.args })),
                        };
                    }
                    return { ...reply, text: parsed.text };
                }
                return { ...reply, calls };
            } catch (error) {
                if (chatOptions.signal?.aborted && !interrupted) {
                    interrupted = true;
                    try {
                        await transport.interruptSession(sessionId);
                    } catch {
                    }
                }
                throw error;
            } finally {
                await clearBridgeFiles(sessionId);
                let restored = true;
                if (persistent) {
                    try {
                        await transport.setSessionPermissions(sessionId, restoreRules ?? []);
                    } catch {
                        restored = false;
                    }
                }
                if (restored) await clearTurnLock(sessionId);
                if (!persistent) {
                    if (!chatOptions.signal?.aborted) {
                        try {
                            await transport.interruptSession(sessionId);
                        } catch {
                        }
                    }
                    try {
                        await transport.deleteSession(sessionId);
                    } catch {
                    }
                }
            }
        },
    };
}
