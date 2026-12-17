import { BasePlugin, sanitizedChildEnv } from '@ton-ai/core';
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type {
    ContextSnapshot,
    ModelApiInfo,
    OpencodeServerEvent,
    PermissionDecision,
    PermissionRequest,
    PromptReceipt,
    ProviderApiInfo,
    QuestionRequest,
    SessionAgentInfo,
    SessionEvent,
    SessionPermissionRule,
    SessionRow,
    SkillApiInfo,
    TodoRow,
    UsageLimitsInfo,
} from '@ton-ai/opencode';
import type { SpawnedProcess } from '@ton-ai/opencode';
import { startCodexAppServerTurn, type CodexAppServerPermission, type CodexAppServerQuestion } from './app-server.js';
import { CodexTranscriptWatcher, type CodexTranscriptDelivery } from './watcher.js';
import type {
    CodexConfig,
    CodexControl,
    CodexEventStreamStatus,
    CodexPermissionMode,
    CodexPluginState,
    CodexRuntimeStatus,
    CodexSessionState,
    CodexTranscriptFileState,
} from './types.js';

export * from './types.js';

const DEFAULT_MODEL = 'opencode-go/gpt-6-luna';
const DEFAULT_EFFORT = 'low';
const DEFAULT_TIMEOUT_MS = 300000;
const EVENT_LIMIT = 5000;
const CODEX_CHILD_ENV_SECRET_ALLOW = ['OPENAI_', 'CODEX_', 'CHATGPT_', 'OPENCODE_CONSOLE_', 'OPENCODE_API_KEY'];
const CODEX_EFFORT_LEVELS = new Set(['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent']);
export const CODEX_SECRET_GUARD_FILES = ['.env', '.env.local', '.env.development', '.env.production', '.env.test', '.env.staging'];

export function expandHome(value: string): string {
    if (value === '~') return homedir();
    if (value.startsWith('~/')) return join(homedir(), value.slice(2));
    return value;
}

export function normalizeCodexPermissionMode(value: unknown): CodexConfig['permissionMode'] {
    const raw = String(value ?? '').trim().toLowerCase();
    if (raw === 'read-only' || raw === 'readonly' || raw === 'read_only' || raw === 'plan') return 'read-only';
    if (raw === 'danger-full-access' || raw === 'danger_full_access' || raw === 'full-access' || raw === 'full' || raw === 'bypasspermissions' || raw === 'danger') {
        return 'danger-full-access';
    }
    return 'workspace-write';
}

export function codexChildEnv(
    overrides?: Record<string, string | undefined>,
    source: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
    return sanitizedChildEnv({
        source,
        allowSecretPrefixes: CODEX_CHILD_ENV_SECRET_ALLOW,
        overrides,
    });
}

export function codexPermissionProfileConfigArgs(
    mode: CodexPermissionMode,
    secretGuard = true,
): string[] {
    if (!secretGuard || mode === 'danger-full-access') return [];
    const name = mode === 'read-only' ? 'durevcode-readonly' : 'durevcode-workspace';
    const base = mode === 'read-only' ? ':read-only' : ':workspace';
    const globs = CODEX_SECRET_GUARD_FILES.map((file) => `"**/${file}"="deny"`).join(',');
    return [
        '-c',
        `default_permissions="${name}"`,
        '-c',
        `permissions.${name}={extends="${base}",filesystem={":workspace_roots"={${globs}}}}`,
    ];
}

export function codexPermissionProfileArgs(
    mode: CodexPermissionMode,
    secretGuard = true,
): string[] {
    if (!secretGuard || mode === 'danger-full-access') return ['--sandbox', mode];
    return codexPermissionProfileConfigArgs(mode, secretGuard);
}

export function resolveCodexBin(configured: string): string {
    const raw = String(configured || 'codex').trim() || 'codex';
    if (raw.includes('/')) return expandHome(raw);
    if (raw !== 'codex') return raw;
    const direct = spawnSync('codex', ['--version'], { stdio: 'ignore', timeout: 5000, env: codexChildEnv() });
    if (!direct.error && direct.status === 0) return raw;
    const npxRoot = join(homedir(), '.npm', '_npx');
    try {
        const candidates = readdirSync(npxRoot, { withFileTypes: true })
            .filter((entry) => entry.isDirectory())
            .map((entry) => {
                const path = join(npxRoot, entry.name, 'node_modules', '.bin', 'codex');
                try {
                    return { path, at: statSync(join(npxRoot, entry.name)).mtimeMs };
                } catch {
                    return { path, at: 0 };
                }
            })
            .filter((entry) => existsSync(entry.path))
            .sort((a, b) => b.at - a.at);
        if (candidates.length > 0) return candidates[0].path;
    } catch {
    }
    for (const candidate of [join(homedir(), '.local', 'bin', 'codex'), join(homedir(), '.codex', 'bin', 'codex')]) {
        if (existsSync(candidate)) return candidate;
    }
    return raw;
}

export interface CodexModelRef {
    id: string;
    providerID: string;
    variant: string;
}

export function codexParseModel(model: string): CodexModelRef | null {
    const raw = String(model || '').trim();
    if (!raw) return null;
    try {
        const parsed: unknown = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            const record = parsed as Record<string, unknown>;
            if (typeof record.id === 'string' && record.id.trim()) {
                return {
                    id: record.id.trim(),
                    providerID: typeof record.providerID === 'string' ? record.providerID.trim() : '',
                    variant: typeof record.variant === 'string' ? record.variant.trim() : '',
                };
            }
        }
    } catch {
    }
    const hash = raw.indexOf('#');
    const withoutVariant = hash > 0 ? raw.slice(0, hash) : raw;
    const slash = withoutVariant.lastIndexOf('/');
    if (slash > 0) {
        return {
            id: withoutVariant.slice(slash + 1),
            providerID: withoutVariant.slice(0, slash),
            variant: hash > 0 ? raw.slice(hash + 1) : '',
        };
    }
    return { id: withoutVariant, providerID: '', variant: hash > 0 ? raw.slice(hash + 1) : '' };
}

export function codexModelArg(model: string): string {
    const parsed = codexParseModel(model);
    if (!parsed) return '';
    if (parsed.id.includes('/')) return parsed.id;
    if (parsed.providerID === 'opencode-go' || parsed.providerID === 'opencode') {
        return `${parsed.providerID}/${parsed.id}`;
    }
    return parsed.id;
}

export function isCodexModel(model: Pick<ModelApiInfo, 'id'> & { name?: string }): boolean {
    const text = `${model.id ?? ''} ${model.name ?? ''}`;
    return /gpt|codex|chatgpt|(?:^|[-_/\s])o[1-9](?:$|[-_/\s])/i.test(text);
}

export function codexEffortArg(variant: string): string | undefined {
    const raw = String(variant || '').trim().toLowerCase();
    if (!raw) return undefined;
    const level = raw === 'off' ? 'none' : raw;
    return CODEX_EFFORT_LEVELS.has(level) ? level : undefined;
}

export function normalizeCodexEffort(value: unknown): string {
    return codexEffortArg(String(value ?? '')) || DEFAULT_EFFORT;
}

export function codexLivePart(key: string, event: SessionEvent['event']): Record<string, unknown> {
    switch (event.kind) {
        case 'text':
            return { type: 'text', text: event.text, key, time: event.time };
        case 'reasoning':
            return { type: 'reasoning', text: event.text, key, time: event.time };
        case 'tool':
            return {
                type: 'tool',
                tool: event.tool,
                status: event.status,
                summary: event.summary,
                output: event.output,
                key,
                time: event.time,
            };
        case 'files':
            return { type: 'files', files: event.files, key, time: event.time };
        case 'user':
            return { type: 'user', text: event.text, key, time: event.time };
        case 'step':
            return {
                type: 'step',
                tokens: event.tokens,
                tokensIn: event.tokensIn ?? 0,
                tokensOut: event.tokensOut ?? 0,
                cost: event.cost,
                finish: event.finish,
                key,
                time: event.time,
            };
    }
}

function asRecord(value: unknown): Record<string, unknown> {
    return value && typeof value === 'object' && !Array.isArray(value)
        ? value as Record<string, unknown>
        : {};
}

function stringValue(value: unknown): string {
    return typeof value === 'string' ? value : '';
}

function numberValue(value: unknown): number {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function clip(value: string, limit: number): string {
    const text = String(value || '');
    return text.length > limit ? `${text.slice(0, limit)}…` : text;
}

function jsonText(value: unknown): string {
    if (typeof value === 'string') return value;
    try {
        return JSON.stringify(value ?? '');
    } catch {
        return String(value ?? '');
    }
}

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

interface PendingCodexPermission extends CodexAppServerPermission {
    sessionId: string;
    respond: (decision: PermissionDecision) => void;
    timer?: ReturnType<typeof setTimeout>;
}

interface PendingCodexQuestion extends CodexAppServerQuestion {
    sessionId: string;
    respond: (answers: string[][]) => void;
}

export class CodexPlugin extends BasePlugin<CodexConfig> {
    readonly metadata = {
        name: 'codex',
        version: '0.1.0',
        description: 'Codex CLI engine for TON AI Core',
        author: 'TON AI Core Team',
        dependencies: ['opencode'],
    };

    private readonly control: CodexControl;
    private state: CodexPluginState = { sessions: {} };
    private children = new Map<string, ChildProcessWithoutNullStreams>();
    private pendingPermissions = new Map<string, PendingCodexPermission>();
    private pendingQuestions = new Map<string, PendingCodexQuestion>();
    private watcher: CodexTranscriptWatcher | null = null;
    private handlers = new Set<(event: OpencodeServerEvent) => void>();
    private eventStatusListeners = new Set<(status: Record<string, unknown>) => void>();
    private sentPrompts = new Map<string, string>();
    private ready = false;
    private stopped = false;
    private readyAt = 0;
    private lastError: string | null = null;
    private lastStreamEventAt = 0;
    private lastStreamEventType = '';
    private lastStreamErrorAt = 0;
    private binaryOk: boolean | null = null;
    private resolvedBin = 'codex';
    private stateError: string | null = null;

    constructor(control: CodexControl) {
        super();
        this.control = control;
    }

    protected defaults(): Partial<CodexConfig> {
        const root = join(homedir(), '.local', 'share', 'durevcode');
        return {
            binPath: process.env.DUREVCODE_CODEX_BIN || 'codex',
            model: process.env.DUREVCODE_CODEX_MODEL || DEFAULT_MODEL,
            effort: normalizeCodexEffort(process.env.DUREVCODE_CODEX_EFFORT),
            permissionMode: normalizeCodexPermissionMode(process.env.DUREVCODE_CODEX_PERMISSION_MODE),
            timeoutMs: Number(process.env.DUREVCODE_CODEX_TIMEOUT_MS) || DEFAULT_TIMEOUT_MS,
            secretGuard: process.env.DUREVCODE_CODEX_SECRET_GUARD !== '0',
            approvalBridge: process.env.DUREVCODE_CODEX_APPROVAL_BRIDGE !== '0',
            permissionTimeoutMs: Number(process.env.DUREVCODE_CODEX_PERMISSION_TIMEOUT_MS) || 300000,
            statePath: process.env.DUREVCODE_CODEX_STATE_PATH || join(root, 'codex.json'),
            eventDir: process.env.DUREVCODE_CODEX_EVENT_DIR || join(root, 'codex-events'),
            codexHome: process.env.DUREVCODE_CODEX_HOME || process.env.CODEX_HOME || undefined,
            watchExternal: process.env.DUREVCODE_CODEX_WATCH !== '0',
            watchRoot: process.env.DUREVCODE_DIR || process.cwd(),
            sessionsDir: process.env.DUREVCODE_CODEX_SESSIONS_DIR || undefined,
            watchPollMs: Number(process.env.DUREVCODE_CODEX_WATCH_POLL_MS) || 1000,
            watchAll: process.env.DUREVCODE_CODEX_WATCH_ALL === '1',
            watchBackfillMinutes: Number(process.env.DUREVCODE_CODEX_WATCH_BACKFILL_MIN) || 0,
        };
    }

    private normalizedConfig(raw: Partial<CodexConfig>, base?: CodexConfig): CodexConfig {
        const merged: Partial<CodexConfig> = { ...(base ?? {}), ...raw };
        return {
            binPath: expandHome(String(merged.binPath || 'codex')),
            model: String(merged.model || DEFAULT_MODEL).trim() || DEFAULT_MODEL,
            effort: normalizeCodexEffort(merged.effort),
            permissionMode: normalizeCodexPermissionMode(merged.permissionMode),
            timeoutMs: Math.max(100, Number(merged.timeoutMs) || DEFAULT_TIMEOUT_MS),
            ...(Number(merged.maxTimeoutMs) > 0 ? { maxTimeoutMs: Math.max(100, Number(merged.maxTimeoutMs)) } : {}),
            secretGuard: merged.secretGuard !== false,
            approvalBridge: merged.approvalBridge !== false,
            permissionTimeoutMs: Math.max(100, Number(merged.permissionTimeoutMs) || 300000),
            statePath: expandHome(String(merged.statePath || join(homedir(), '.local', 'share', 'durevcode', 'codex.json'))),
            eventDir: expandHome(String(merged.eventDir || join(homedir(), '.local', 'share', 'durevcode', 'codex-events'))),
            ...(typeof merged.codexHome === 'string' && merged.codexHome.trim()
                ? { codexHome: expandHome(merged.codexHome.trim()) }
                : {}),
            watchExternal: merged.watchExternal !== false,
            watchRoot: expandHome(String(merged.watchRoot || process.env.DUREVCODE_DIR || process.cwd())),
            ...(typeof merged.sessionsDir === 'string' && merged.sessionsDir.trim()
                ? { sessionsDir: expandHome(merged.sessionsDir.trim()) }
                : {}),
            watchPollMs: Math.max(250, Number(merged.watchPollMs) || 1000),
            watchAll: merged.watchAll === true,
            watchBackfillMinutes: Math.max(0, Number(merged.watchBackfillMinutes) || 0),
        };
    }

    protected async onInit(): Promise<void> {
        this.config = this.normalizedConfig({}, this.mergeConfig(this.context.config as Record<string, unknown>) as CodexConfig);
        this.resolvedBin = resolveCodexBin(this.config.binPath);
        mkdirSync(dirname(this.config.statePath), { recursive: true });
        mkdirSync(this.config.eventDir, { recursive: true });
        this.loadState();
    }

    async onActivate(): Promise<void> {
        this.stopped = false;
        this.ready = true;
        this.readyAt = Date.now();
        this.binaryOk = this.checkBinary();
        this.startWatcher();
        this.notifyEventStatus();
        this.events.emit('codex:activated', { binPath: this.resolvedBin });
    }

    async onDeactivate(): Promise<void> {
        this.stopped = true;
        this.ready = false;
        this.stopWatcher();
        this.killAll();
        this.notifyEventStatus();
        this.events.emit('codex:deactivated');
    }

    async shutdown(): Promise<void> {
        this.stopWatcher();
        this.killAll();
        this.saveState();
        this.ready = false;
        this.initialized = false;
        this.notifyEventStatus();
    }

    async onConfigChange(newConfig: Record<string, unknown>): Promise<void> {
        this.config = this.normalizedConfig(newConfig as Partial<CodexConfig>, this.config);
        this.resolvedBin = resolveCodexBin(this.config.binPath);
        mkdirSync(dirname(this.config.statePath), { recursive: true });
        mkdirSync(this.config.eventDir, { recursive: true });
        this.binaryOk = null;
        this.events.emit('codex:config:updated');
    }

    async health(): Promise<boolean> {
        if (this.binaryOk === null) this.binaryOk = this.checkBinary();
        return this.binaryOk;
    }

    async ensureServer(): Promise<boolean> {
        return this.health();
    }

    async waitForReady(): Promise<void> {
        if (!this.ready) throw new Error('codex plugin not ready');
    }

    isReady(): boolean {
        return this.ready;
    }

    storeError(): string | null {
        return this.lastError;
    }

    lastActivityAt(sessionId: string): number | null {
        return this.state.sessions[sessionId]?.lastActivity ?? null;
    }

    resolvedBinPath(): string {
        return this.resolvedBin;
    }

    watcherStatus() {
        return this.watcher ? this.watcher.status() : null;
    }

    runtimeStatus(): CodexRuntimeStatus {
        if (this.binaryOk === null) this.binaryOk = this.checkBinary();
        const sessions = Object.values(this.state.sessions);
        const lastActivity = sessions.reduce((latest, session) => Math.max(latest, session.lastActivity || 0), 0);
        return {
            ready: this.ready,
            binaryOk: this.binaryOk,
            resolvedBin: this.resolvedBin,
            codexHome: this.codexHomeDir(),
            statePath: this.config.statePath,
            eventDir: this.config.eventDir,
            sessions: sessions.length,
            activeRuns: this.children.size,
            lastActivity,
            lastError: this.lastError,
            stateError: this.stateError,
            eventStream: this.eventStreamStatus(),
        };
    }

    async listSessions(directory?: string, limit?: number): Promise<SessionRow[]> {
        const max = limit && limit > 0 ? limit : 20;
        let controlRows: SessionRow[] = [];
        try {
            controlRows = await this.control.listSessions(directory, max);
        } catch (error) {
            this.logger?.warn?.('codex session list failed:', errorMessage(error));
        }
        const merged = new Map<string, SessionRow>();
        for (const [sessionId, state] of Object.entries(this.state.sessions)) {
            if (!state.external && !state.subagent) continue;
            if (directory && state.directory && state.directory !== directory) continue;
            merged.set(sessionId, this.localSessionRow(sessionId, state));
        }
        for (const row of controlRows) {
            if (!merged.has(row.id)) merged.set(row.id, this.decorateSession(row));
        }
        for (const [sessionId, state] of Object.entries(this.state.sessions)) {
            if (merged.has(sessionId)) continue;
            if (directory && state.directory && state.directory !== directory) continue;
            merged.set(sessionId, this.localSessionRow(sessionId, state));
        }
        return [...merged.values()]
            .sort((a, b) => b.time_updated - a.time_updated)
            .slice(0, max);
    }

    async getSession(sessionId: string): Promise<SessionRow | null> {
        const state = this.state.sessions[sessionId];
        if (state?.external || state?.subagent) return this.localSessionRow(sessionId, state);
        try {
            const row = await this.control.getSession(sessionId);
            if (row) return this.decorateSession(row);
        } catch {
            if (state) return this.localSessionRow(sessionId, state);
            return null;
        }
        return state ? this.localSessionRow(sessionId, state) : null;
    }

    private localSessionRow(sessionId: string, state: CodexSessionState): SessionRow {
        const created = state.createdAt || state.lastActivity || Date.now();
        const fallbackTitle = state.subagent
            ? `Subagent ${(state.parentId || sessionId).slice(-8)}`
            : state.external
                ? `Codex ${state.codexSessionId.slice(-8)}`
                : `Codex ${state.codexSessionId.slice(0, 8)}`;
        return {
            id: sessionId,
            title: state.title || fallbackTitle,
            directory: state.directory,
            agent: state.agent,
            model: state.model || this.config.model,
            parent_id: state.parentId ?? null,
            time_created: created,
            time_updated: Math.max(created + 1, state.lastActivity || 0),
            cost: 0,
            tokens_input: state.usage?.input ?? 0,
            tokens_output: state.usage?.output ?? 0,
            tokens_reasoning: state.usage?.reasoning ?? 0,
            ...(state.external ? { external: true } : {}),
        };
    }

    async createSession(directory: string): Promise<SessionRow> {
        const row = await this.control.createSession(directory);
        const inherited = codexParseModel(String(row.model || '')) && isCodexModel({ id: String(row.model || '') })
            ? String(row.model)
            : this.config.model;
        this.ensureSession(row.id, row.directory || directory, inherited, row.title);
        this.saveState();
        return this.decorateSession(row);
    }

    async renameSession(sessionId: string, title: string): Promise<boolean> {
        const result = await this.control.renameSession(sessionId, title);
        const state = this.state.sessions[sessionId];
        if (state) {
            state.title = clip(String(title || '').replace(/\s+/g, ' ').trim(), 64);
            this.saveState();
        }
        return result;
    }

    async deleteSession(sessionId: string): Promise<boolean> {
        const state = this.state.sessions[sessionId];
        const result = await this.control.deleteSession(sessionId);
        delete this.state.sessions[sessionId];
        this.removeEventFile(sessionId);
        this.saveState();
        return result || Boolean(state?.external);
    }

    async listModels(): Promise<ModelApiInfo[]> {
        const models = await this.control.listModels();
        return models.filter((model) => isCodexModel(model));
    }

    async listProviders(): Promise<ProviderApiInfo[]> {
        return typeof this.control.listProviders === 'function' ? this.control.listProviders() : [];
    }

    async getUsageLimits(): Promise<UsageLimitsInfo | null> {
        return typeof this.control.getUsageLimits === 'function' ? this.control.getUsageLimits() : null;
    }

    async listSkills(): Promise<SkillApiInfo[]> {
        return typeof this.control.listSkills === 'function' ? this.control.listSkills() : [];
    }

    async getModelLimit(modelId: string): Promise<number | null> {
        return typeof this.control.getModelLimit === 'function' ? this.control.getModelLimit(modelId) : null;
    }

    async listAgents(): Promise<SessionAgentInfo[]> {
        return typeof this.control.listAgents === 'function' ? this.control.listAgents() : [];
    }

    async setAgent(sessionId: string, agent: string): Promise<boolean> {
        const state = this.ensureSession(sessionId);
        state.agent = String(agent || '');
        this.saveState();
        return true;
    }

    async setModel(sessionId: string, model: { id: string; providerID: string; variant?: string }): Promise<boolean> {
        const raw = String(model?.id || '').trim();
        if (!raw || !isCodexModel({ id: raw })) return false;
        const state = this.ensureSession(sessionId);
        const providerID = String(model.providerID || '').trim();
        state.model = JSON.stringify({
            id: raw,
            providerID: providerID || codexParseModel(raw)?.providerID || 'opencode',
            ...(model.variant ? { variant: model.variant } : {}),
        });
        this.saveState();
        return true;
    }

    async setSessionPermissions(): Promise<boolean> {
        return true;
    }

    async getSessionPermissions(): Promise<SessionPermissionRule[] | null> {
        return null;
    }

    async readEvents(sessionId: string, limit = 500): Promise<SessionEvent[]> {
        const path = this.eventPath(sessionId);
        if (!existsSync(path)) return [];
        try {
            const lines = readFileSync(path, 'utf-8').split('\n').filter(Boolean);
            return lines.slice(-Math.max(1, Math.min(limit, EVENT_LIMIT))).flatMap((line) => {
                try {
                    const parsed = JSON.parse(line) as SessionEvent;
                    return parsed && typeof parsed.key === 'string' && parsed.event ? [parsed] : [];
                } catch {
                    return [];
                }
            });
        } catch {
            return [];
        }
    }

    async readTodos(sessionId?: string): Promise<TodoRow[]> {
        const todos = sessionId ? this.state.sessions[sessionId]?.todos : undefined;
        return (todos ?? []).map((todo) => ({ ...todo }));
    }

    async readContextSnapshot(sessionId: string): Promise<ContextSnapshot | null> {
        const usage = this.state.sessions[sessionId]?.usage;
        return usage ? { ...usage } : null;
    }

    async listPermissions(sessionId?: string): Promise<PermissionRequest[]> {
        return [...this.pendingPermissions.values()]
            .filter((pending) => !sessionId || pending.sessionId === sessionId)
            .map((pending) => ({
                id: pending.id,
                sessionID: pending.sessionId,
                action: pending.action,
                resources: pending.resources.slice(),
                ...(pending.message ? { message: pending.message } : {}),
            }));
    }

    async replyPermission(sessionId: string, requestId: string, decision: PermissionDecision): Promise<boolean> {
        const pending = this.pendingPermissions.get(requestId);
        if (!pending || pending.sessionId !== sessionId) return false;
        if (pending.timer) clearTimeout(pending.timer);
        this.pendingPermissions.delete(requestId);
        pending.respond(decision);
        return true;
    }

    async listQuestions(sessionId?: string): Promise<QuestionRequest[]> {
        return [...this.pendingQuestions.values()]
            .filter((pending) => !sessionId || pending.sessionId === sessionId)
            .map((pending) => ({
                id: pending.id,
                sessionID: pending.sessionId,
                questions: pending.questions.map((question) => ({
                    ...(question.header ? { header: question.header } : {}),
                    question: question.question,
                    options: question.options.map((option) => ({
                        label: option.label,
                        ...(option.description ? { description: option.description } : {}),
                    })),
                    multiple: question.multiple,
                })),
            }));
    }

    async replyQuestion(sessionId: string, requestId: string, answers: string[][]): Promise<boolean> {
        const pending = this.pendingQuestions.get(requestId);
        if (!pending || pending.sessionId !== sessionId) return false;
        this.pendingQuestions.delete(requestId);
        pending.respond(answers);
        return true;
    }

    private cancelSessionRequests(sessionId: string, decision: PermissionDecision = 'reject'): void {
        for (const [id, pending] of [...this.pendingPermissions]) {
            if (pending.sessionId !== sessionId) continue;
            this.pendingPermissions.delete(id);
            if (pending.timer) clearTimeout(pending.timer);
            pending.respond(decision);
        }
        for (const [id, pending] of [...this.pendingQuestions]) {
            if (pending.sessionId !== sessionId) continue;
            this.pendingQuestions.delete(id);
            pending.respond([]);
        }
    }

    async hasMessage(sessionId: string, messageId: string): Promise<boolean> {
        return this.sentPrompts.get(messageId) === sessionId;
    }

    spawnRun(): SpawnedProcess {
        throw new Error('Codex engine does not support CLI run handles');
    }

    eventStreamStatus(): CodexEventStreamStatus {
        return {
            transport: 'push',
            state: this.stopped ? 'stopped' : this.ready ? 'connected' : 'disabled',
            reconnects: 0,
            replayedEvents: 0,
            resyncs: 0,
            serverEpoch: '',
            connectedAt: this.ready ? this.readyAt : 0,
            lastEventAt: this.lastStreamEventAt,
            lastEventType: this.lastStreamEventType,
            lastError: this.lastError,
            lastErrorAt: this.lastStreamErrorAt,
        };
    }

    private notifyEventStatus(): void {
        const status = this.eventStreamStatus();
        for (const listener of this.eventStatusListeners) {
            try {
                listener(status);
            } catch {
            }
        }
    }

    subscribeEvents(handler: (event: OpencodeServerEvent) => void, onState?: (status: Record<string, unknown>) => void): () => void {
        this.handlers.add(handler);
        if (onState) {
            this.eventStatusListeners.add(onState);
            try {
                onState(this.eventStreamStatus());
            } catch {
            }
        }
        return () => {
            this.handlers.delete(handler);
            if (onState) this.eventStatusListeners.delete(onState);
        };
    }

    async sendPrompt(sessionId: string, text: string): Promise<PromptReceipt> {
        if (this.children.has(sessionId)) return { admitted: false, busy: true };
        const state = this.ensureSession(sessionId);
        const row = await this.control.getSession(sessionId).catch(() => null);
        if (row?.directory) state.directory = row.directory;
        const cwd = state.directory || process.cwd();
        const model = codexModelArg(state.model || this.config.model);
        if (!model) throw new Error('Codex model is empty');
        const variant = codexParseModel(state.model || this.config.model)?.variant || '';
        const effort = codexEffortArg(variant) || codexEffortArg(this.config.effort);
        const permissionMode = state.agent.toLowerCase().includes('plan') ? 'read-only' : this.config.permissionMode;
        const promptId = randomUUID();
        const args = [
            'exec',
            '--json',
            '--model',
            model,
            ...codexPermissionProfileArgs(permissionMode, this.config.secretGuard !== false),
            '--skip-git-repo-check',
            '--color',
            'never',
            '-C',
            cwd,
            '-c',
            'approval_policy="never"',
        ];
        if (effort) args.push('-c', `model_reasoning_effort="${effort}"`);
        if (state.started && state.codexSessionId) args.push('resume', state.codexSessionId);
        args.push('-');
        const env = codexChildEnv({
            CODEX_INTERNAL_ORIGINATOR_OVERRIDE: 'durevcode',
            ...(this.config.codexHome ? { CODEX_HOME: this.config.codexHome } : {}),
        });
        if (this.config.approvalBridge !== false) {
            return this.startAppServerPrompt(sessionId, promptId, text, state, cwd, model, effort, permissionMode, env);
        }
        const child = spawn(this.resolvedBin, args, {
            cwd,
            env,
            stdio: ['pipe', 'pipe', 'pipe'],
        });
        this.children.set(sessionId, child);
        this.sentPrompts.set(promptId, sessionId);
        state.lastActivity = Date.now();
        state.lastError = undefined;
        this.saveState();

        let finished = false;
        let stderr = '';
        let stdout = '';
        let timer: ReturnType<typeof setTimeout> | null = null;
        let hardTimer: ReturnType<typeof setTimeout> | null = null;
        const itemTexts = new Map<string, string>();
        const finish = (error?: string): void => {
            if (finished) return;
            finished = true;
            if (timer) clearTimeout(timer);
            if (hardTimer) clearTimeout(hardTimer);
            this.children.delete(sessionId);
            if (error) {
                state.lastError = error;
                this.appendEvent(sessionId, `codex:${promptId}:error`, {
                    kind: 'step',
                    tokens: 0,
                    cost: 0,
                    finish: 'error',
                    time: Date.now(),
                });
                this.emitError(sessionId, error);
            }
            this.saveState();
        };
        const armTimeout = (): void => {
            if (finished) return;
            if (timer) clearTimeout(timer);
            timer = setTimeout(() => {
                child.kill('SIGTERM');
                finish(`Codex timed out after ${this.config.timeoutMs}ms`);
            }, this.config.timeoutMs);
            timer.unref?.();
        };
        armTimeout();
        if (this.config.maxTimeoutMs && this.config.maxTimeoutMs > this.config.timeoutMs) {
            hardTimer = setTimeout(() => {
                child.kill('SIGTERM');
                finish(`Codex timed out after ${this.config.maxTimeoutMs}ms`);
            }, this.config.maxTimeoutMs);
            hardTimer.unref?.();
        }

        child.stdout.setEncoding('utf-8');
        child.stdout.on('data', (chunk: string) => {
            armTimeout();
            stdout += chunk;
            let index = stdout.indexOf('\n');
            while (index >= 0) {
                const line = stdout.slice(0, index).trim();
                stdout = stdout.slice(index + 1);
                if (line) {
                    try {
                        const event = JSON.parse(line) as Record<string, unknown>;
                        if (event && typeof event === 'object' && !Array.isArray(event)) {
                            this.handleCodexEvent(sessionId, promptId, event, state, itemTexts, finish);
                        }
                    } catch {
                    }
                }
                index = stdout.indexOf('\n');
            }
        });
        child.stderr.setEncoding('utf-8');
        child.stderr.on('data', (chunk: string) => {
            armTimeout();
            stderr = clip(`${stderr}${chunk}`, 2000);
        });
        child.on('error', (error: Error) => {
            finish(error.message || 'Codex process failed');
        });
        child.on('close', (code: number | null) => {
            if (!finished) finish(stderr.trim() || `Codex exited with code ${code ?? 'unknown'}`);
        });
        child.stdin.on('error', () => undefined);
        child.stdin.end(String(text || ''));
        return { admitted: true, busy: false, messageId: promptId };
    }

    private sessionsDirPath(): string {
        return this.config.sessionsDir || join(this.config.codexHome || this.codexHomeDir(), 'sessions');
    }

    private isOwnedSession(sessionId: string): boolean {
        for (const [id, state] of Object.entries(this.state.sessions)) {
            if (state.external) continue;
            if (id === sessionId || state.codexSessionId === sessionId) return true;
        }
        return false;
    }

    private startWatcher(): void {
        if (this.config.watchExternal === false || this.watcher) return;
        this.watcher = new CodexTranscriptWatcher({
            sessionsDir: this.sessionsDirPath(),
            root: this.config.watchRoot || process.cwd(),
            pollMs: this.config.watchPollMs ?? 1000,
            watchAll: this.config.watchAll === true,
            backfillMinutes: this.config.watchBackfillMinutes ?? 0,
            store: {
                get: (path) => this.state.transcripts?.[path],
                set: (path, state) => {
                    if (!this.state.transcripts) this.state.transcripts = {};
                    this.state.transcripts[path] = state;
                },
                save: () => this.saveState(),
            },
            isOwned: (sessionId) => this.isOwnedSession(sessionId),
            deliver: (delivery) => this.deliverExternal(delivery),
            warn: (message) => this.logger?.warn?.(message),
        });
        this.watcher.start();
    }

    private stopWatcher(): void {
        this.watcher?.stop();
        this.watcher = null;
    }

    private async deliverExternal(input: CodexTranscriptDelivery): Promise<void> {
        const sessionId = input.sessionId;
        const existing = this.state.sessions[sessionId];
        const state: CodexSessionState = existing ?? {
            codexSessionId: sessionId,
            model: input.model || this.config.model,
            directory: input.directory || process.cwd(),
            agent: '',
            started: true,
            lastActivity: input.at || Date.now(),
            createdAt: input.at || Date.now(),
        };
        state.codexSessionId = sessionId;
        state.external = true;
        state.started = true;
        if (input.parentId) {
            state.parentId = input.parentId;
            state.subagent = true;
        } else if (input.subagent) {
            state.subagent = true;
        }
        if (input.title) state.title = clip(input.title, 64);
        if (input.model) state.model = input.model;
        if (input.directory) state.directory = input.directory;
        if (input.usage) state.usage = { ...input.usage };
        if (input.todos) {
            state.todos = input.todos.map((todo, index) => ({
                content: todo.content,
                status: todo.status,
                priority: 'medium',
                position: index,
            }));
        }
        state.lastActivity = Math.max(state.lastActivity, input.at || Date.now());
        state.lastTranscriptAt = Date.now();
        state.transcriptPath = input.path;
        this.state.sessions[sessionId] = state;
        for (const entry of input.events) {
            this.appendEvent(sessionId, entry.key, entry.event);
        }
        state.lastActivity = Math.max(state.lastActivity, input.at || Date.now());
        this.saveState();
    }

    private startAppServerPrompt(
        sessionId: string,
        promptId: string,
        text: string,
        state: CodexSessionState,
        cwd: string,
        model: string,
        effort: string | undefined,
        permissionMode: CodexPermissionMode,
        env: NodeJS.ProcessEnv,
    ): PromptReceipt {
        const guarded = permissionMode !== 'danger-full-access' && this.config.secretGuard !== false;
        const args = [
            'app-server',
            '--stdio',
            ...codexPermissionProfileConfigArgs(permissionMode, this.config.secretGuard !== false),
        ];
        let finished = false;
        const finish = (error?: string): void => {
            if (finished) return;
            finished = true;
            this.children.delete(sessionId);
            if (error) {
                state.lastError = error;
                this.appendEvent(sessionId, `codex:${promptId}:error`, {
                    kind: 'step',
                    tokens: 0,
                    cost: 0,
                    finish: 'error',
                    time: Date.now(),
                });
                this.emitError(sessionId, error);
            }
            this.saveState();
        };
        const run = startCodexAppServerTurn({
            bin: this.resolvedBin,
            args,
            cwd,
            env,
            prompt: text,
            model,
            ...(effort ? { effort } : {}),
            ...(state.started && state.codexSessionId ? { threadId: state.codexSessionId } : {}),
            approvalPolicy: 'on-request',
            ...(guarded ? {} : { sandbox: permissionMode }),
            timeoutMs: this.config.timeoutMs,
            ...(this.config.maxTimeoutMs ? { maxTimeoutMs: this.config.maxTimeoutMs } : {}),
            appendEvent: (key, event) => this.appendEvent(sessionId, `codex:${promptId}:${key}`, event),
            setThreadId: (threadId) => {
                state.codexSessionId = threadId;
                state.started = true;
                state.lastActivity = Date.now();
                this.saveState();
            },
            setUsage: (usage) => {
                state.usage = { ...usage };
                state.lastActivity = Date.now();
                this.saveState();
            },
            setTodos: (todos) => {
                state.todos = todos.map((todo, index) => ({
                    content: todo.content,
                    status: todo.status,
                    priority: 'medium',
                    position: index,
                })).filter((todo) => todo.content.length > 0);
                this.saveState();
            },
            registerPermission: (request, respond) => {
                const pending: PendingCodexPermission = {
                    ...request,
                    sessionId,
                    respond: (decision) => {
                        this.pendingPermissions.delete(request.id);
                        respond(decision);
                    },
                };
                const timeoutMs = Math.max(100, Number(this.config.permissionTimeoutMs) || 300000);
                pending.timer = setTimeout(() => {
                    if (!this.pendingPermissions.has(request.id)) return;
                    this.pendingPermissions.delete(request.id);
                    respond('reject');
                }, timeoutMs);
                pending.timer.unref?.();
                this.pendingPermissions.set(request.id, pending);
            },
            registerQuestion: (request, respond) => {
                this.pendingQuestions.set(request.id, {
                    ...request,
                    sessionId,
                    respond: (answers) => {
                        this.pendingQuestions.delete(request.id);
                        respond(answers);
                    },
                });
            },
            cancelPending: () => this.cancelSessionRequests(sessionId, 'reject'),
            finish,
        });
        this.children.set(sessionId, run.child);
        this.sentPrompts.set(promptId, sessionId);
        state.lastActivity = Date.now();
        state.lastError = undefined;
        this.saveState();
        return { admitted: true, busy: false, messageId: promptId };
    }

    async interruptSession(sessionId: string): Promise<boolean> {
        const child = this.children.get(sessionId);
        if (!child) return false;
        try {
            child.kill('SIGTERM');
        } catch {
        }
        this.children.delete(sessionId);
        return true;
    }

    private handleCodexEvent(
        sessionId: string,
        promptId: string,
        event: Record<string, unknown>,
        state: CodexSessionState,
        itemTexts: Map<string, string>,
        finish: (error?: string) => void,
    ): void {
        const type = stringValue(event.type);
        if (type === 'thread.started') {
            const threadId = stringValue(event.thread_id).trim();
            if (threadId) state.codexSessionId = threadId;
            state.started = true;
            state.lastActivity = Date.now();
            this.saveState();
            return;
        }
        if (type === 'turn.started') {
            state.lastActivity = Date.now();
            return;
        }
        if (type === 'item.started' || type === 'item.updated' || type === 'item.completed') {
            const item = asRecord(event.item);
            const itemType = stringValue(item.type);
            const itemId = stringValue(item.id).trim() || `${itemType || 'item'}-${Date.now()}`;
            const completed = type === 'item.completed';
            const now = Date.now();
            if (itemType === 'agent_message' || itemType === 'reasoning') {
                const text = stringValue(item.text);
                if (!text.trim()) return;
                if (itemTexts.get(`text:${itemId}`) === text) return;
                itemTexts.set(`text:${itemId}`, text);
                this.appendEvent(sessionId, `codex:${promptId}:${itemType === 'reasoning' ? 'reasoning' : 'text'}:${itemId}`, {
                    kind: itemType === 'reasoning' ? 'reasoning' : 'text',
                    text,
                    time: now,
                });
                return;
            }
            if (itemType === 'command_execution') {
                const command = stringValue(item.command);
                const rawStatus = stringValue(item.status);
                const exitCode = item.exit_code;
                const output = clip(
                    stringValue(item.aggregated_output)
                    || (typeof exitCode === 'number' && exitCode !== 0 ? `exit code ${exitCode}` : ''),
                    1200,
                );
                const failed = rawStatus === 'failed' || rawStatus === 'declined'
                    || (typeof exitCode === 'number' && exitCode !== 0);
                const status = failed ? 'error' : completed ? 'completed' : 'running';
                this.appendEvent(sessionId, `codex:${promptId}:tool:${itemId}`, {
                    kind: 'tool',
                    tool: 'bash',
                    status,
                    summary: clip(command, 300),
                    output,
                    time: now,
                });
                return;
            }
            if (itemType === 'file_change') {
                const rawChanges = Array.isArray(item.changes) ? item.changes : [];
                const changes = rawChanges.map((entry) => {
                    const record = asRecord(entry);
                    return {
                        path: stringValue(record.path),
                        kind: stringValue(record.kind) || 'update',
                    };
                }).filter((entry) => entry.path);
                const paths = changes.map((entry) => entry.path);
                const summary = changes.map((entry) => `${entry.kind} ${entry.path}`).join('\n');
                const failed = stringValue(item.status) === 'failed';
                const status = completed ? (failed ? 'error' : 'completed') : 'running';
                this.appendEvent(sessionId, `codex:${promptId}:tool:${itemId}`, {
                    kind: 'tool',
                    tool: 'apply_patch',
                    status,
                    summary: clip(summary || 'file changes', 300),
                    output: clip(summary, 1200),
                    time: now,
                });
                if (completed && !failed && paths.length > 0) {
                    this.appendEvent(sessionId, `codex:${promptId}:files:${itemId}`, {
                        kind: 'files',
                        files: paths,
                        time: now + 1,
                    });
                }
                return;
            }
            if (itemType === 'mcp_tool_call') {
                const server = stringValue(item.server);
                const tool = stringValue(item.tool) || 'mcp';
                const rawStatus = stringValue(item.status);
                const error = asRecord(item.error);
                const result = asRecord(item.result);
                const output = clip(
                    stringValue(error.message) || (result.content !== undefined ? jsonText(result.content) : ''),
                    1200,
                );
                const failed = rawStatus === 'failed' || Object.keys(error).length > 0;
                const status = failed ? 'error' : completed ? 'completed' : 'running';
                this.appendEvent(sessionId, `codex:${promptId}:tool:${itemId}`, {
                    kind: 'tool',
                    tool: server ? `mcp__${server}__${tool}` : tool,
                    status,
                    summary: clip(jsonText(item.arguments), 300),
                    output,
                    time: now,
                });
                return;
            }
            if (itemType === 'web_search') {
                const query = stringValue(item.query);
                const output = item.results !== undefined ? jsonText(item.results) : '';
                this.appendEvent(sessionId, `codex:${promptId}:tool:${itemId}`, {
                    kind: 'tool',
                    tool: 'web_search',
                    status: completed ? 'completed' : 'running',
                    summary: clip(query, 300),
                    output: clip(output, 1200),
                    time: now,
                });
                return;
            }
            if (itemType === 'todo_list') {
                const items = Array.isArray(item.items) ? item.items : [];
                state.todos = items.map((entry, index) => {
                    const record = asRecord(entry);
                    return {
                        content: stringValue(record.text) || stringValue(record.content),
                        status: record.completed === true ? 'completed' : 'pending',
                        priority: 'medium',
                        position: index,
                    };
                }).filter((todo) => todo.content.length > 0);
                this.saveState();
                return;
            }
            if (itemType === 'tool_call' || itemType === 'collab_tool_call') {
                const tool = itemType === 'collab_tool_call'
                    ? `collab:${stringValue(item.tool) || 'agent'}`
                    : stringValue(item.tool) || 'tool';
                const rawStatus = stringValue(item.status);
                const status = completed && rawStatus === 'completed'
                    ? 'completed'
                    : completed && (rawStatus === 'failed' || rawStatus === 'interrupted')
                        ? 'error'
                        : 'running';
                this.appendEvent(sessionId, `codex:${promptId}:tool:${itemId}`, {
                    kind: 'tool',
                    tool,
                    status,
                    summary: clip(stringValue(item.prompt) || jsonText(item), 300),
                    output: '',
                    time: now,
                });
                return;
            }
            if (itemType === 'error') {
                const message = stringValue(item.message);
                if (message) {
                    state.lastError = message;
                    this.logger?.warn?.('codex item error:', message);
                }
            }
            return;
        }
        if (type === 'error') {
            const message = stringValue(event.message);
            if (message) {
                state.lastError = message;
                this.logger?.warn?.('codex stream error:', message);
            }
            return;
        }
        if (type === 'turn.completed') {
            const usage = asRecord(event.usage);
            const inputTotal = numberValue(usage.input_tokens);
            const output = numberValue(usage.output_tokens);
            const reasoning = numberValue(usage.reasoning_output_tokens);
            const cacheRead = numberValue(usage.cached_input_tokens);
            const cacheWrite = numberValue(usage.cache_write_input_tokens);
            const input = Math.max(0, inputTotal - cacheRead - cacheWrite);
            state.usage = { input, output, reasoning, cacheRead, cacheWrite };
            state.started = true;
            state.lastActivity = Date.now();
            state.lastError = undefined;
            this.appendEvent(sessionId, `codex:${promptId}:step`, {
                kind: 'step',
                tokens: inputTotal + output,
                tokensIn: inputTotal,
                tokensOut: output,
                cost: 0,
                finish: 'stop',
                time: Date.now(),
            });
            this.saveState();
            finish();
            return;
        }
        if (type === 'turn.failed') {
            const error = asRecord(event.error);
            const message = stringValue(error.message) || 'Codex turn failed';
            finish(message);
        }
    }

    private ensureSession(sessionId: string, directory = '', model = '', title = ''): CodexSessionState {
        let state = this.state.sessions[sessionId];
        if (!state) {
            state = {
                codexSessionId: randomUUID(),
                model: codexParseModel(model) && isCodexModel({ id: codexParseModel(model)!.id }) ? model : this.config.model,
                directory: directory || process.cwd(),
                agent: '',
                started: false,
                lastActivity: Date.now(),
                createdAt: Date.now(),
                ...(title ? { title: clip(title, 64) } : {}),
            };
            this.state.sessions[sessionId] = state;
        } else {
            if (directory) state.directory = directory;
            if (!state.codexSessionId) state.codexSessionId = randomUUID();
            if (!state.model) state.model = this.config.model;
            if (title && !state.title) state.title = clip(title, 64);
        }
        return state;
    }

    private decorateSession(row: SessionRow): SessionRow {
        const state = this.state.sessions[row.id];
        if (!state) return row;
        return { ...row, model: state.model || row.model };
    }

    private codexHomeDir(): string {
        if (this.config.codexHome) return this.config.codexHome;
        const fromEnv = String(process.env.CODEX_HOME || '').trim();
        return fromEnv ? expandHome(fromEnv) : join(homedir(), '.codex');
    }

    private eventPath(sessionId: string): string {
        return join(this.config.eventDir, `${sessionId.replace(/[^A-Za-z0-9_.-]/g, '_')}.jsonl`);
    }

    private removeEventFile(sessionId: string): void {
        const path = this.eventPath(sessionId);
        if (!existsSync(path)) return;
        try {
            unlinkSync(path);
        } catch {
        }
    }

    private appendEvent(sessionId: string, key: string, event: SessionEvent['event']): void {
        mkdirSync(this.config.eventDir, { recursive: true });
        appendFileSync(this.eventPath(sessionId), `${JSON.stringify({ key, event })}\n`, 'utf-8');
        const state = this.state.sessions[sessionId];
        if (state) state.lastActivity = Date.now();
        this.emitEvent({
            type: 'message.part.updated',
            properties: { sessionID: sessionId, part: codexLivePart(key, event) },
            sessionID: sessionId,
        });
    }

    private emitEvent(event: OpencodeServerEvent): void {
        this.lastStreamEventAt = Date.now();
        this.lastStreamEventType = typeof event.type === 'string' ? event.type : '';
        for (const handler of this.handlers) {
            try {
                handler(event);
            } catch {
            }
        }
    }

    private emitError(sessionId: string, message: string): void {
        this.lastError = message;
        this.lastStreamErrorAt = Date.now();
        this.emitEvent({
            type: 'session.error',
            properties: {
                sessionID: sessionId,
                error: { message },
            },
        });
    }

    private checkBinary(): boolean {
        if (!this.resolvedBin) return false;
        if (this.resolvedBin.includes('/')) return existsSync(this.resolvedBin);
        const result = spawnSync(this.resolvedBin, ['--version'], {
            stdio: 'ignore',
            timeout: 5000,
            env: codexChildEnv(),
        });
        return !result.error && result.status === 0;
    }

    private killAll(): void {
        for (const child of this.children.values()) {
            try {
                child.kill('SIGTERM');
            } catch {
            }
        }
        this.children.clear();
    }

    private loadState(): void {
        if (!existsSync(this.config.statePath)) {
            this.stateError = null;
            return;
        }
        try {
            const parsed = JSON.parse(readFileSync(this.config.statePath, 'utf-8')) as Partial<CodexPluginState>;
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
                throw new Error('state root is not an object');
            }
            const sessions: Record<string, CodexSessionState> = {};
            for (const [sessionId, raw] of Object.entries(parsed.sessions ?? {})) {
                if (!raw || typeof raw !== 'object') continue;
                const record = raw as CodexSessionState;
                const usage = asRecord(record.usage);
                const snapshot = Object.keys(usage).length > 0
                    ? {
                        input: numberValue(usage.input),
                        output: numberValue(usage.output),
                        reasoning: numberValue(usage.reasoning),
                        cacheRead: numberValue(usage.cacheRead),
                        cacheWrite: numberValue(usage.cacheWrite),
                    }
                    : undefined;
                sessions[sessionId] = {
                    codexSessionId: stringValue(record.codexSessionId) || randomUUID(),
                    model: stringValue(record.model) || this.config.model,
                    directory: stringValue(record.directory) || process.cwd(),
                    agent: stringValue(record.agent),
                    started: record.started === true,
                    lastActivity: Number(record.lastActivity) || Date.now(),
                    ...(snapshot ? { usage: snapshot } : {}),
                    ...(typeof record.lastError === 'string' && record.lastError ? { lastError: record.lastError } : {}),
                    ...(typeof record.createdAt === 'number' ? { createdAt: record.createdAt } : {}),
                    ...(typeof record.title === 'string' && record.title ? { title: record.title } : {}),
                    ...(record.external === true ? { external: true } : {}),
                    ...(typeof record.parentId === 'string' && record.parentId ? { parentId: record.parentId } : {}),
                    ...(record.subagent === true ? { subagent: true } : {}),
                    ...(typeof record.transcriptPath === 'string' && record.transcriptPath ? { transcriptPath: record.transcriptPath } : {}),
                    ...(typeof record.lastTranscriptAt === 'number' ? { lastTranscriptAt: record.lastTranscriptAt } : {}),
                    ...(Array.isArray(record.todos)
                        ? {
                            todos: record.todos.map((todo, index) => ({
                                content: stringValue(todo?.content),
                                status: stringValue(todo?.status) || 'pending',
                                priority: stringValue(todo?.priority) || 'medium',
                                position: typeof todo?.position === 'number' ? todo.position : index,
                            })).filter((todo) => todo.content.length > 0),
                        }
                        : {}),
                };
            }
            const transcripts: Record<string, CodexTranscriptFileState> = {};
            for (const [path, raw] of Object.entries(parsed.transcripts ?? {})) {
                if (!raw || typeof raw !== 'object') continue;
                const record = raw as CodexTranscriptFileState;
                const sessionId = stringValue(record.sessionId);
                if (!sessionId) continue;
                const usage = asRecord(record.usage);
                const transcriptUsage = Object.keys(usage).length > 0
                    ? {
                        input: numberValue(usage.input),
                        output: numberValue(usage.output),
                        reasoning: numberValue(usage.reasoning),
                        cacheRead: numberValue(usage.cacheRead),
                        cacheWrite: numberValue(usage.cacheWrite),
                    }
                    : undefined;
                transcripts[path] = {
                    path: stringValue(record.path) || path,
                    sessionId,
                    size: Number(record.size) || 0,
                    mtimeMs: Number(record.mtimeMs) || 0,
                    ino: Number(record.ino) || 0,
                    lastOrdinal: Number(record.lastOrdinal) || 0,
                    lastSeenAt: Number(record.lastSeenAt) || 0,
                    lastActivity: Number(record.lastActivity) || 0,
                    ...(typeof record.directory === 'string' ? { directory: record.directory } : {}),
                    ...(typeof record.title === 'string' ? { title: record.title } : {}),
                    ...(typeof record.model === 'string' ? { model: record.model } : {}),
                    ...(typeof record.parentId === 'string' ? { parentId: record.parentId } : {}),
                    ...(record.subagent === true ? { subagent: true } : {}),
                    ...(transcriptUsage ? { usage: transcriptUsage } : {}),
                    ...(typeof record.endedAt === 'number' ? { endedAt: record.endedAt } : {}),
                };
            }
            this.state = { sessions, ...(Object.keys(transcripts).length > 0 ? { transcripts } : {}) };
            this.stateError = null;
        } catch (error) {
            this.stateError = errorMessage(error);
            this.logger?.warn?.('codex state load failed:', this.stateError);
        }
    }

    private saveState(): void {
        try {
            mkdirSync(dirname(this.config.statePath), { recursive: true });
            const temporary = `${this.config.statePath}.tmp-${process.pid}`;
            writeFileSync(temporary, JSON.stringify(this.state), 'utf-8');
            renameSync(temporary, this.config.statePath);
            this.stateError = null;
        } catch (error) {
            this.stateError = errorMessage(error);
            this.logger?.warn?.('codex state save failed:', this.stateError);
        }
    }
}
