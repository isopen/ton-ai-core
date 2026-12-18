import { BasePlugin, sanitizedChildEnv } from '@ton-ai/core';
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type {
    ContextSnapshot,
    ModelApiInfo,
    OpencodeServerEvent,
    PermissionDecision,
    PermissionRequest,
    PromptReceipt,
    QuestionRequest,
    SessionEvent,
    SessionPermissionRule,
    SessionRow,
    TodoRow,
} from '@ton-ai/opencode';
import type { SpawnedProcess } from '@ton-ai/opencode';
import type { ClaudeCodeConfig, ClaudeCodeControl, ClaudePluginState, ClaudeSessionState, ClaudeTranscriptState } from './types.js';
import { ClaudeTranscriptWatcher, type ClaudeTranscriptDelivery } from './transcripts.js';
import { CLAUDE_PERMISSION_BRIDGE_SCRIPT } from './permission-bridge-script.js';
import { clip, jsonText } from './text.js';

export * from './types.js';
export { ClaudeTranscriptWatcher, parseTranscriptChunk, flushPendingStep } from './transcripts.js';
export { CLAUDE_PERMISSION_BRIDGE_SCRIPT } from './permission-bridge-script.js';

const DEFAULT_MODEL = 'opencode-go/claude-haiku-5-5';
const DEFAULT_ALLOWED_TOOLS = 'Read,Write,Edit,Glob,Grep,Bash,Skill';
const SECRET_GUARD_FILES = ['.env', '.env.local', '.env.development', '.env.production', '.env.test', '.env.staging'];
const SECRET_GUARD_DISALLOWED = SECRET_GUARD_FILES.flatMap((file) => [
    `Read(//**/${file})`,
    `Edit(//**/${file})`,
    `Write(//**/${file})`,
]);
const EVENT_LIMIT = 5000;
const CLAUDE_CHILD_ENV_SECRET_ALLOW = ['ANTHROPIC_', 'CLAUDE_', 'CLAUDE_CODE_', 'AWS_', 'GOOGLE_', 'VERTEX_'];
const PERMISSION_BRIDGE_BODY_CAP = 128 * 1024;

interface PendingClaudePermission {
    id: string;
    sessionId: string;
    action: string;
    resources: string[];
    message?: string;
    ruleKey: string;
    resolve: (result: Record<string, unknown>) => void;
    timer: ReturnType<typeof setTimeout>;
}

export function claudeChildEnv(overrides?: Record<string, string | undefined>, source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
    return sanitizedChildEnv({
        source,
        allowSecretPrefixes: CLAUDE_CHILD_ENV_SECRET_ALLOW,
        overrides,
    });
}

function permissionResources(input: Record<string, unknown>): string[] {
    const resources: string[] = [];
    for (const key of ['command', 'file_path', 'path', 'pattern', 'url', 'query', 'description', 'prompt']) {
        const value = input[key];
        if (typeof value === 'string' && value.trim()) {
            resources.push(clip(value.trim(), 800));
            break;
        }
    }
    if (resources.length === 0) {
        const rendered = clip(jsonText(input), 800);
        if (rendered) resources.push(rendered);
    }
    return resources;
}

function expandHome(value: string): string {
    if (value === '~') return homedir();
    if (value.startsWith('~/')) return join(homedir(), value.slice(2));
    return value;
}

function normalizePermissionMode(value: unknown): ClaudeCodeConfig['permissionMode'] {
    return value === 'auto' || value === 'bypassPermissions' || value === 'manual'
        || value === 'dontAsk' || value === 'plan' ? value : 'acceptEdits';
}

function modelValue(model: string): { id: string; providerID: string; variant: string } | null {
    const raw = String(model || '').trim();
    if (!raw) return null;
    try {
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        if (parsed && typeof parsed === 'object' && typeof parsed.id === 'string') {
            return {
                id: parsed.id,
                providerID: typeof parsed.providerID === 'string' ? parsed.providerID : '',
                variant: typeof parsed.variant === 'string' ? parsed.variant : '',
            };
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

export function claudeModelArg(model: string): string {
    const parsed = modelValue(model);
    if (!parsed) return '';
    if (parsed.id.includes('/')) return parsed.id;
    if (parsed.providerID === 'opencode-go' || parsed.providerID === 'opencode') {
        return `${parsed.providerID}/${parsed.id}`;
    }
    return parsed.id;
}

export function isClaudeModel(model: ModelApiInfo): boolean {
    return /claude/i.test(model.id) || /claude/i.test(model.name || '');
}

export function claudeLivePart(key: string, event: SessionEvent['event']): Record<string, unknown> {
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

const IGNORED_LIMIT = 200;
const TRANSCRIPT_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export class ClaudeCodePlugin extends BasePlugin<ClaudeCodeConfig> {
    readonly metadata = {
        name: 'claudecode',
        version: '0.1.0',
        description: 'Claude Code CLI engine for TON AI Core',
        author: 'TON AI Core Team',
        dependencies: ['opencode'],
    };

    private readonly control: ClaudeCodeControl;
    private state: ClaudePluginState = { sessions: {} };
    private children = new Map<string, ChildProcessWithoutNullStreams>();
    private handlers = new Set<(event: OpencodeServerEvent) => void>();
    private eventStatusListeners = new Set<(status: Record<string, unknown>) => void>();
    private readyAt = 0;
    private lastStreamEventAt = 0;
    private lastStreamEventType = '';
    private lastStreamErrorAt = 0;
    private sentPrompts = new Map<string, string>();
    private ready = false;
    private stopped = false;
    private lastError: string | null = null;
    private binaryOk: boolean | null = null;
    private watcher: ClaudeTranscriptWatcher | null = null;
    private permissionServer: Server | null = null;
    private permissionBridgeUrl = '';
    private permissionBridgeToken = '';
    private permissionBridgeStarting: Promise<void> | null = null;
    private pendingPermissions = new Map<string, PendingClaudePermission>();
    private alwaysAllowed = new Map<string, Set<string>>();

    constructor(control: ClaudeCodeControl) {
        super();
        this.control = control;
    }

    protected defaults(): Partial<ClaudeCodeConfig> {
        const root = join(homedir(), '.local', 'share', 'durevcode');
        return {
            binPath: process.env.DUREVCODE_CLAUDECODE_BIN || 'claude',
            model: process.env.DUREVCODE_CLAUDECODE_MODEL || DEFAULT_MODEL,
            permissionMode: normalizePermissionMode(process.env.DUREVCODE_CLAUDECODE_PERMISSION_MODE),
            allowedTools: process.env.DUREVCODE_CLAUDECODE_ALLOWED_TOOLS || DEFAULT_ALLOWED_TOOLS,
            disallowedTools: process.env.DUREVCODE_CLAUDECODE_DISALLOWED_TOOLS || undefined,
            secretGuard: process.env.DUREVCODE_CLAUDECODE_SECRET_GUARD !== '0',
            permissionBridge: process.env.DUREVCODE_CLAUDECODE_PERMISSION_BRIDGE !== '0',
            ...(process.env.DUREVCODE_RAG_SERVER ? { ragServer: process.env.DUREVCODE_RAG_SERVER } : {}),
            ...(process.env.DUREVCODE_RAG_MEMORY_FILE ? { ragMemoryFile: process.env.DUREVCODE_RAG_MEMORY_FILE } : {}),
            ...(process.env.DUREVCODE_RAG_NODE ? { ragNode: process.env.DUREVCODE_RAG_NODE } : {}),
            permissionTimeoutMs: Number(process.env.DUREVCODE_CLAUDECODE_PERMISSION_TIMEOUT_MS) || 300000,
            timeoutMs: Number(process.env.DUREVCODE_CLAUDECODE_TIMEOUT_MS) || 300000,
            maxTimeoutMs: Number(process.env.DUREVCODE_CLAUDECODE_MAX_TIMEOUT_MS) || undefined,
            maxTurns: Number(process.env.DUREVCODE_CLAUDECODE_MAX_TURNS) || 30,
            statePath: process.env.DUREVCODE_CLAUDECODE_STATE_PATH || join(root, 'claudecode.json'),
            eventDir: process.env.DUREVCODE_CLAUDECODE_EVENT_DIR || join(root, 'claudecode-events'),
            settings: process.env.DUREVCODE_CLAUDECODE_SETTINGS || undefined,
            watchExternal: process.env.DUREVCODE_CLAUDECODE_WATCH !== '0',
            watchRoot: process.env.DUREVCODE_DIR || process.cwd(),
            projectsDir: process.env.DUREVCODE_CLAUDECODE_PROJECTS_DIR || join(homedir(), '.claude', 'projects'),
            watchPollMs: Number(process.env.DUREVCODE_CLAUDECODE_WATCH_POLL_MS) || 1000,
            watchAll: process.env.DUREVCODE_CLAUDECODE_WATCH_ALL === '1',
            watchBackfillMinutes: Number(process.env.DUREVCODE_CLAUDECODE_WATCH_BACKFILL_MIN) || 0,
            continueExternal: process.env.DUREVCODE_CLAUDECODE_CONTINUE_EXTERNAL !== '0',
            externalIdleMs: Number(process.env.DUREVCODE_CLAUDECODE_EXTERNAL_IDLE_MS) || 15000,
        };
    }

    protected async onInit(): Promise<void> {
        this.config = {
            ...this.config,
            binPath: expandHome(this.config.binPath),
            statePath: expandHome(this.config.statePath),
            eventDir: expandHome(this.config.eventDir),
            projectsDir: expandHome(this.config.projectsDir || join(homedir(), '.claude', 'projects')),
            watchRoot: expandHome(this.config.watchRoot || process.cwd()),
            permissionMode: normalizePermissionMode(this.config.permissionMode),
            disallowedTools: typeof this.config.disallowedTools === 'string' && this.config.disallowedTools.trim()
                ? this.config.disallowedTools.trim()
                : undefined,
            secretGuard: this.config.secretGuard !== false,
            permissionBridge: this.config.permissionBridge !== false,
            ...(typeof this.config.ragServer === 'string' && this.config.ragServer.trim()
                ? { ragServer: expandHome(this.config.ragServer.trim()) }
                : {}),
            ...(typeof this.config.ragMemoryFile === 'string' && this.config.ragMemoryFile.trim()
                ? { ragMemoryFile: expandHome(this.config.ragMemoryFile.trim()) }
                : {}),
            ...(typeof this.config.ragNode === 'string' && this.config.ragNode.trim()
                ? { ragNode: this.config.ragNode.trim() }
                : {}),
            permissionTimeoutMs: Math.max(1000, Number(this.config.permissionTimeoutMs) || 300000),
            ...(Number(this.config.maxTimeoutMs) > 0 ? { maxTimeoutMs: Math.max(100, Number(this.config.maxTimeoutMs)) } : {}),
            watchExternal: this.config.watchExternal !== false,
            watchPollMs: Math.max(250, Number(this.config.watchPollMs) || 1000),
            watchAll: this.config.watchAll === true,
            watchBackfillMinutes: Math.max(0, Number(this.config.watchBackfillMinutes) || 0),
            continueExternal: this.config.continueExternal !== false,
            externalIdleMs: Math.max(1000, Number(this.config.externalIdleMs) || 15000),
        };
        mkdirSync(dirname(this.config.statePath), { recursive: true });
        mkdirSync(this.config.eventDir, { recursive: true });
        this.loadState();
        this.pruneState();
    }

    async onActivate(): Promise<void> {
        this.stopped = false;
        this.ready = true;
        this.readyAt = Date.now();
        this.binaryOk = this.checkBinary();
        this.startWatcher();
        this.notifyEventStatus();
        this.events.emit('claudecode:activated', { binPath: this.config.binPath });
    }

    async onDeactivate(): Promise<void> {
        this.stopped = true;
        this.ready = false;
        this.stopWatcher();
        this.killAll();
        this.cancelAllPermissions('ClaudeCode engine was deactivated');
        this.stopPermissionBridge();
        this.notifyEventStatus();
        this.events.emit('claudecode:deactivated');
    }

    async shutdown(): Promise<void> {
        this.stopWatcher();
        this.killAll();
        this.cancelAllPermissions('ClaudeCode engine stopped');
        this.stopPermissionBridge();
        this.saveState();
        this.ready = false;
        this.initialized = false;
        this.notifyEventStatus();
    }

    async onConfigChange(newConfig: Record<string, unknown>): Promise<void> {
        this.stopWatcher();
        this.config = {
            ...this.config,
            ...newConfig,
            binPath: expandHome(String(newConfig.binPath ?? this.config.binPath)),
            statePath: expandHome(String(newConfig.statePath ?? this.config.statePath)),
            eventDir: expandHome(String(newConfig.eventDir ?? this.config.eventDir)),
            projectsDir: expandHome(String(newConfig.projectsDir ?? this.config.projectsDir)),
            watchRoot: expandHome(String(newConfig.watchRoot ?? this.config.watchRoot)),
            permissionMode: normalizePermissionMode(newConfig.permissionMode ?? this.config.permissionMode),
            disallowedTools: typeof (newConfig.disallowedTools ?? this.config.disallowedTools) === 'string'
                && String(newConfig.disallowedTools ?? this.config.disallowedTools).trim()
                ? String(newConfig.disallowedTools ?? this.config.disallowedTools).trim()
                : undefined,
            secretGuard: newConfig.secretGuard !== undefined ? newConfig.secretGuard !== false : this.config.secretGuard !== false,
            permissionBridge: newConfig.permissionBridge !== undefined ? newConfig.permissionBridge !== false : this.config.permissionBridge !== false,
            permissionTimeoutMs: Math.max(1000, Number(newConfig.permissionTimeoutMs ?? this.config.permissionTimeoutMs) || 300000),
            watchExternal: newConfig.watchExternal !== false,
            watchPollMs: Math.max(250, Number(newConfig.watchPollMs ?? this.config.watchPollMs) || 1000),
            watchAll: newConfig.watchAll === true,
            watchBackfillMinutes: Math.max(0, Number(newConfig.watchBackfillMinutes ?? this.config.watchBackfillMinutes) || 0),
            continueExternal: newConfig.continueExternal !== false,
            externalIdleMs: Math.max(1000, Number(newConfig.externalIdleMs ?? this.config.externalIdleMs) || 15000),
        };
        mkdirSync(dirname(this.config.statePath), { recursive: true });
        mkdirSync(this.config.eventDir, { recursive: true });
        if (!this.config.permissionBridge) {
            this.cancelAllPermissions('ClaudeCode permission bridge was disabled');
            this.stopPermissionBridge();
        }
        this.binaryOk = null;
        this.startWatcher();
        this.events.emit('claudecode:config:updated');
    }

    async health(): Promise<boolean> {
        if (this.binaryOk === null) this.binaryOk = this.checkBinary();
        return this.binaryOk;
    }

    async ensureServer(): Promise<boolean> {
        return this.health();
    }

    async waitForReady(): Promise<void> {
        if (!this.ready) throw new Error('claudecode plugin not ready');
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

    watcherStatus(): {
        mode: 'watch' | 'poll';
        lastTickAt: number;
        lastWatchAt: number;
        watchError: string | null;
        files: number;
        pendingFiles: number;
        deliveryLagMs: number;
    } | null {
        return this.watcher ? this.watcher.status() : null;
    }

    async listSessions(directory?: string, limit?: number): Promise<SessionRow[]> {
        const max = limit && limit > 0 ? limit : 20;
        let controlRows: SessionRow[] = [];
        try {
            controlRows = await this.control.listSessions(directory, max);
        } catch (error) {
            this.logger?.warn?.(
                'claudecode session list failed:',
                error instanceof Error ? error.message : String(error),
            );
        }
        const merged = new Map<string, SessionRow>();
        for (const [sessionId, state] of Object.entries(this.state.sessions)) {
            if (!state.external) continue;
            merged.set(sessionId, this.externalSessionRow(sessionId, state));
        }
        for (const row of controlRows) {
            if (!merged.has(row.id)) merged.set(row.id, this.decorateSession(row));
        }
        return [...merged.values()]
            .sort((a, b) => b.time_updated - a.time_updated)
            .slice(0, max);
    }

    async getSession(sessionId: string): Promise<SessionRow | null> {
        const state = this.state.sessions[sessionId];
        if (state?.external) return this.externalSessionRow(sessionId, state);
        const row = await this.control.getSession(sessionId);
        return row ? this.decorateSession(row) : null;
    }

    async createSession(directory: string): Promise<SessionRow> {
        const row = await this.control.createSession(directory);
        const inherited = /claude/i.test(String(row.model || '')) ? row.model : this.config.model;
        this.ensureSession(row.id, row.directory || directory, inherited);
        this.saveState();
        return this.decorateSession(row);
    }

    async renameSession(sessionId: string, title: string): Promise<boolean> {
        const state = this.state.sessions[sessionId];
        if (state?.external) {
            state.title = clip(String(title || '').replace(/\s+/g, ' ').trim(), 64);
            this.saveState();
            return state.title !== '';
        }
        return this.control.renameSession(sessionId, title);
    }

    async deleteSession(sessionId: string): Promise<boolean> {
        const state = this.state.sessions[sessionId];
        if (state?.external) {
            this.ignoreClaudeSession(state.claudeSessionId);
            delete this.state.sessions[sessionId];
            this.removeEventFile(sessionId);
            this.saveState();
            return true;
        }
        if (state?.external === false) this.ignoreClaudeSession(state.claudeSessionId);
        const result = await this.control.deleteSession(sessionId);
        delete this.state.sessions[sessionId];
        this.removeEventFile(sessionId);
        this.saveState();
        return result;
    }

    async listModels(): Promise<ModelApiInfo[]> {
        const models = await this.control.listModels();
        return models.filter(isClaudeModel);
    }

    async listProviders(): Promise<import('@ton-ai/opencode').ProviderApiInfo[]> {
        return this.control.listProviders ? this.control.listProviders() : [];
    }

    async getUsageLimits(): Promise<import('@ton-ai/opencode').UsageLimitsInfo | null> {
        return this.control.getUsageLimits ? this.control.getUsageLimits() : null;
    }

    async listSkills(): Promise<import('@ton-ai/opencode').SkillApiInfo[]> {
        return this.control.listSkills ? this.control.listSkills() : [];
    }

    async getModelLimit(modelId: string): Promise<number | null> {
        return this.control.getModelLimit ? this.control.getModelLimit(modelId) : null;
    }

    async listAgents(): Promise<import('@ton-ai/opencode').SessionAgentInfo[]> {
        return this.control.listAgents ? this.control.listAgents() : [];
    }

    async setAgent(sessionId: string, agent: string): Promise<boolean> {
        const state = this.ensureSession(sessionId);
        state.agent = String(agent || '');
        this.saveState();
        return true;
    }

    async setModel(sessionId: string, model: { id: string; providerID: string; variant?: string }): Promise<boolean> {
        if (!/claude/i.test(model.id)) return false;
        const state = this.ensureSession(sessionId);
        state.model = JSON.stringify({
            id: model.id,
            providerID: model.providerID,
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

    async readTodos(): Promise<TodoRow[]> {
        return [];
    }

    async readContextSnapshot(sessionId: string): Promise<ContextSnapshot | null> {
        const usage = this.state.sessions[sessionId]?.usage;
        return usage ? { ...usage } : null;
    }

    async listPermissions(): Promise<PermissionRequest[]> {
        return [...this.pendingPermissions.values()].map((pending) => ({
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
        if (decision === 'always') {
            const rules = this.alwaysAllowed.get(sessionId) ?? new Set<string>();
            rules.add(pending.ruleKey);
            this.alwaysAllowed.set(sessionId, rules);
        }
        this.settlePermission(pending, decision === 'reject'
            ? { behavior: 'deny', message: 'Denied by user in Telegram' }
            : { behavior: 'allow' });
        return true;
    }

    private settlePermission(pending: PendingClaudePermission, result: Record<string, unknown>): void {
        if (this.pendingPermissions.get(pending.id) === pending) this.pendingPermissions.delete(pending.id);
        clearTimeout(pending.timer);
        pending.resolve(result);
    }

    private cancelSessionPermissions(sessionId: string, message: string): void {
        for (const pending of [...this.pendingPermissions.values()]) {
            if (pending.sessionId !== sessionId) continue;
            this.settlePermission(pending, { behavior: 'deny', message });
        }
    }

    private cancelAllPermissions(message: string): void {
        for (const pending of [...this.pendingPermissions.values()]) {
            this.settlePermission(pending, { behavior: 'deny', message });
        }
    }

    private stopPermissionBridge(): void {
        if (this.permissionServer) {
            try {
                this.permissionServer.close();
            } catch {
            }
            this.permissionServer = null;
        }
        this.permissionBridgeUrl = '';
        this.permissionBridgeToken = '';
        this.permissionBridgeStarting = null;
    }

    private async ensurePermissionBridge(): Promise<boolean> {
        if (this.config.permissionBridge === false) return false;
        if (this.config.permissionMode === 'bypassPermissions' || this.config.permissionMode === 'dontAsk') return false;
        if (this.permissionServer && this.permissionBridgeUrl) return true;
        if (this.permissionBridgeStarting) {
            await this.permissionBridgeStarting;
            return Boolean(this.permissionServer && this.permissionBridgeUrl);
        }
        const starting = new Promise<void>((resolve) => {
            const token = randomBytes(24).toString('hex');
            const server = createServer((req, res) => {
                void this.handlePermissionHttp(req, res, token);
            });
            server.requestTimeout = Math.max(60_000, (this.config.permissionTimeoutMs ?? 300000) + 10_000);
            server.headersTimeout = 60_000;
            server.keepAliveTimeout = 5000;
            server.on('error', () => {
                resolve();
            });
            server.listen(0, '127.0.0.1', () => {
                const address = server.address();
                if (!address || typeof address === 'string') {
                    try {
                        server.close();
                    } catch {
                    }
                    resolve();
                    return;
                }
                this.permissionServer = server;
                this.permissionBridgeToken = token;
                this.permissionBridgeUrl = `http://127.0.0.1:${address.port}`;
                resolve();
            });
        });
        this.permissionBridgeStarting = starting;
        try {
            await starting;
        } finally {
            this.permissionBridgeStarting = null;
        }
        return Boolean(this.permissionServer && this.permissionBridgeUrl);
    }

    private async handlePermissionHttp(req: IncomingMessage, res: ServerResponse, token: string): Promise<void> {
        const sendJson = (status: number, body: Record<string, unknown>): void => {
            if (res.writableEnded) return;
            const text = JSON.stringify(body);
            res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) });
            res.end(text);
        };
        if (req.method !== 'POST' || (req.url || '').split('?')[0] !== '/permission') {
            sendJson(404, { error: 'not found' });
            return;
        }
        const provided = Buffer.from(String(req.headers['x-durevcode-token'] || ''));
        const expected = Buffer.from(this.permissionBridgeToken || token);
        if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
            sendJson(401, { error: 'unauthorized' });
            return;
        }
        const sessionId = String(req.headers['x-durevcode-session'] || '');
        if (!sessionId || !this.children.has(sessionId)) {
            sendJson(409, { behavior: 'deny', message: 'No active ClaudeCode run for this session' });
            return;
        }
        let size = 0;
        const chunks: Buffer[] = [];
        req.on('data', (chunk: Buffer) => {
            size += chunk.length;
            if (size > PERMISSION_BRIDGE_BODY_CAP) {
                req.destroy();
                return;
            }
            chunks.push(chunk);
        });
        req.on('end', () => {
            if (res.writableEnded) return;
            let body: Record<string, unknown>;
            try {
                const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
                body = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
            } catch {
                sendJson(400, { behavior: 'deny', message: 'Permission request body is invalid JSON' });
                return;
            }
            const action = clip(String(body.tool_name || body.toolName || 'tool').trim() || 'tool', 80);
            const input = body.input && typeof body.input === 'object' && !Array.isArray(body.input)
                ? body.input as Record<string, unknown>
                : {};
            const resources = permissionResources(input);
            const ruleKey = `${action}\u0000${resources[0] ?? ''}`;
            const allowed = this.alwaysAllowed.get(sessionId);
            if (allowed && allowed.has(ruleKey)) {
                sendJson(200, { behavior: 'allow' });
                return;
            }
            const id = `per_${randomBytes(12).toString('hex')}`;
            const timeoutMs = Math.max(1000, Number(this.config.permissionTimeoutMs) || 300000);
            const pending: PendingClaudePermission = {
                id,
                sessionId,
                action,
                resources,
                ...(typeof body.message === 'string' && body.message ? { message: clip(body.message, 300) } : {}),
                ruleKey,
                resolve: (result) => {
                    sendJson(200, result);
                },
                timer: setTimeout(() => {
                    this.settlePermission(pending, { behavior: 'deny', message: 'Permission request timed out' });
                }, timeoutMs),
            };
            pending.timer.unref?.();
            this.pendingPermissions.set(id, pending);
        });
        req.on('error', () => {
            if (!res.writableEnded) sendJson(400, { behavior: 'deny', message: 'Permission request failed' });
        });
    }

    async listQuestions(): Promise<QuestionRequest[]> {
        return [];
    }

    async replyQuestion(_sessionId: string, _requestId: string, _answers: string[][]): Promise<boolean> {
        return false;
    }

    async hasMessage(sessionId: string, messageId: string): Promise<boolean> {
        return this.sentPrompts.get(messageId) === sessionId;
    }

    spawnRun(): SpawnedProcess {
        throw new Error('ClaudeCode engine does not support CLI run handles');
    }

    eventStreamStatus(): {
        transport: 'push';
        state: 'connected' | 'disabled' | 'stopped';
        reconnects: number;
        replayedEvents: number;
        resyncs: number;
        serverEpoch: string;
        connectedAt: number;
        lastEventAt: number;
        lastEventType: string;
        lastError: string | null;
        lastErrorAt: number;
    } {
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
        if (state.external) {
            if (this.config.continueExternal === false) {
                throw new Error('ClaudeCode external session continuation is disabled');
            }
            const activeAt = state.lastTranscriptAt ?? 0;
            if (activeAt > 0 && Date.now() - activeAt < this.config.externalIdleMs) {
                return { admitted: false, busy: true };
            }
            state.muted = false;
        }
        const row = state.external ? null : await this.control.getSession(sessionId).catch(() => null);
        if (row?.directory) state.directory = row.directory;
        const cwd = state.directory || process.cwd();
        if (!/claude/i.test(String(state.model || ''))) {
            state.model = this.config.model;
            this.saveState();
        }
        const model = claudeModelArg(state.model || this.config.model);
        if (!model) throw new Error('ClaudeCode model is empty');
        const effort = modelValue(state.model || this.config.model)?.variant ?? '';
        if (state.started) {
            state.claudeSessionId = state.claudeSessionId || randomUUID();
        } else {
            state.claudeSessionId = state.claudeSessionId || randomUUID();
        }
        const promptId = randomUUID();
        const args = [
            '-p',
            '--output-format', 'stream-json',
            '--verbose',
            '--model', model,
            '--max-turns', String(this.config.maxTurns),
        ];
        if (effort) args.push('--effort', effort);
        const permissionMode = state.agent.toLowerCase().includes('plan') ? 'plan' : this.config.permissionMode;
        if (permissionMode) args.push('--permission-mode', permissionMode);
        if (this.config.allowedTools) args.push('--allowed-tools', this.config.allowedTools);
        const disallowed = [
            this.config.disallowedTools,
            ...(this.config.secretGuard !== false ? SECRET_GUARD_DISALLOWED : []),
        ].filter((value): value is string => typeof value === 'string' && value.trim().length > 0);
        if (disallowed.length > 0) args.push('--disallowed-tools', disallowed.join(','));
        if (this.config.settings) args.push('--settings', this.config.settings);
        const mcpServers: Record<string, unknown> = {};
        const permissionBridgeActive = await this.ensurePermissionBridge();
        if (permissionBridgeActive) {
            mcpServers.durevcode = {
                command: process.execPath,
                args: ['-e', CLAUDE_PERMISSION_BRIDGE_SCRIPT],
                env: {
                    DUREVCODE_PERMISSION_BRIDGE_URL: this.permissionBridgeUrl,
                    DUREVCODE_PERMISSION_BRIDGE_TOKEN: this.permissionBridgeToken,
                    DUREVCODE_PERMISSION_BRIDGE_SESSION: sessionId,
                },
            };
        }
        if (this.config.ragServer) {
            mcpServers['rag-memory'] = {
                command: this.config.ragNode || process.execPath,
                args: [this.config.ragServer],
                ...(this.config.ragMemoryFile ? { env: { RAG_MEMORY_FILE: this.config.ragMemoryFile } } : {}),
            };
        }
        if (Object.keys(mcpServers).length > 0) {
            args.push('--mcp-config', JSON.stringify({ mcpServers }));
        }
        if (permissionBridgeActive) {
            args.push('--permission-prompt-tool', 'mcp__durevcode__approve');
        }
        if (state.started) args.push('--resume', state.claudeSessionId);
        else args.push('--session-id', state.claudeSessionId);

        const child = spawn(this.config.binPath, args, {
            cwd,
            env: claudeChildEnv(),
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
        const toolNames = new Map<string, string>();
        const finish = (error?: string): void => {
            if (finished) return;
            finished = true;
            if (timer) clearTimeout(timer);
            if (hardTimer) clearTimeout(hardTimer);
            this.children.delete(sessionId);
            this.cancelSessionPermissions(sessionId, 'ClaudeCode run finished before approval');
            if (error) {
                state.lastError = error;
                this.appendEvent(sessionId, `claude:${promptId}:step`, {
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
                finish(`ClaudeCode timed out after ${this.config.timeoutMs}ms`);
            }, this.config.timeoutMs);
            timer.unref?.();
        };
        armTimeout();
        if (this.config.maxTimeoutMs && this.config.maxTimeoutMs > this.config.timeoutMs) {
            hardTimer = setTimeout(() => {
                child.kill('SIGTERM');
                finish(`ClaudeCode timed out after ${this.config.maxTimeoutMs}ms`);
            }, this.config.maxTimeoutMs);
            hardTimer.unref?.();
        }

        child.stdout.setEncoding('utf-8');
        child.stdout.on('data', (chunk: string) => {
            armTimeout();
            stdout += chunk;
            let index;
            while ((index = stdout.indexOf('\n')) >= 0) {
                const line = stdout.slice(0, index).trim();
                stdout = stdout.slice(index + 1);
                if (!line) continue;
                let event: Record<string, unknown>;
                try {
                    event = JSON.parse(line) as Record<string, unknown>;
                } catch {
                    continue;
                }
                this.handleClaudeEvent(sessionId, promptId, event, state, toolNames, finish);
            }
        });
        child.stderr.setEncoding('utf-8');
        child.stderr.on('data', (chunk: string) => {
            armTimeout();
            stderr = clip(`${stderr}${chunk}`, 2000);
        });
        child.on('error', (error: Error) => {
            finish(error.message || 'ClaudeCode process failed');
        });
        child.on('close', (code: number | null) => {
            if (!finished) finish(stderr || `ClaudeCode exited with code ${code ?? 'unknown'}`);
        });

        child.stdin.end(String(text || ''));
        return { admitted: true, busy: false, messageId: promptId };
    }

    async interruptSession(sessionId: string): Promise<boolean> {
        const child = this.children.get(sessionId);
        if (child) {
            child.kill('SIGTERM');
            this.children.delete(sessionId);
        }
        this.cancelSessionPermissions(sessionId, 'ClaudeCode run was interrupted');
        const state = this.state.sessions[sessionId];
        if (state?.external) {
            state.muted = true;
            this.saveState();
            return true;
        }
        return Boolean(child);
    }

    private handleClaudeEvent(
        sessionId: string,
        promptId: string,
        event: Record<string, unknown>,
        state: ClaudeSessionState,
        toolNames: Map<string, string>,
        finish: (error?: string) => void,
    ): void {
        const type = typeof event.type === 'string' ? event.type : '';
        if (type === 'system' && event.subtype === 'init') {
            if (typeof event.session_id === 'string' && event.session_id) {
                state.claudeSessionId = event.session_id;
            }
            state.started = true;
            state.lastActivity = Date.now();
            this.saveState();
            return;
        }
        if (type === 'assistant') {
            const message = event.message && typeof event.message === 'object'
                ? event.message as Record<string, unknown>
                : {};
            const content = Array.isArray(message.content) ? message.content : [];
            content.forEach((block, index) => {
                if (!block || typeof block !== 'object') return;
                const part = block as Record<string, unknown>;
                const partType = typeof part.type === 'string' ? part.type : '';
                if (partType === 'text' && typeof part.text === 'string' && part.text.trim()) {
                    this.appendEvent(sessionId, `claude:${promptId}:text:${index}`, {
                        kind: 'text',
                        text: part.text,
                        time: Date.now(),
                    });
                }
                if (partType === 'thinking' && typeof part.thinking === 'string' && part.thinking.trim()) {
                    this.appendEvent(sessionId, `claude:${promptId}:reasoning:${index}`, {
                        kind: 'reasoning',
                        text: part.thinking,
                        time: Date.now(),
                    });
                }
                if (partType === 'tool_use') {
                    const id = typeof part.id === 'string' ? part.id : `tool-${index}`;
                    const tool = typeof part.name === 'string' ? part.name : 'tool';
                    toolNames.set(id, tool);
                    this.appendEvent(sessionId, `claude:${promptId}:tool:${id}`, {
                        kind: 'tool',
                        tool,
                        status: 'running',
                        summary: clip(jsonText(part.input), 300),
                        output: '',
                        time: Date.now(),
                    });
                }
            });
            return;
        }
        if (type === 'user') {
            const message = event.message && typeof event.message === 'object'
                ? event.message as Record<string, unknown>
                : {};
            const content = Array.isArray(message.content) ? message.content : [];
            content.forEach((block) => {
                if (!block || typeof block !== 'object') return;
                const part = block as Record<string, unknown>;
                if (part.type !== 'tool_result') return;
                const id = typeof part.tool_use_id === 'string' ? part.tool_use_id : '';
                if (!id) return;
                const output = clip(jsonText(part.content), 1200);
                this.appendEvent(sessionId, `claude:${promptId}:tool:${id}`, {
                    kind: 'tool',
                    tool: toolNames.get(id) || 'tool',
                    status: part.is_error === true ? 'fail' : 'ok',
                    summary: output,
                    output,
                    time: Date.now(),
                });
            });
            return;
        }
        if (type === 'result') {
            const usage = event.usage && typeof event.usage === 'object'
                ? event.usage as Record<string, unknown>
                : {};
            const input = Number(usage.input_tokens) || 0;
            const output = Number(usage.output_tokens) || 0;
            const cacheRead = Number(usage.cache_read_input_tokens) || 0;
            const cacheWrite = Number(usage.cache_creation_input_tokens) || 0;
            const cost = Number(event.total_cost_usd) || 0;
            state.usage = { input, output, reasoning: 0, cacheRead, cacheWrite };
            state.started = true;
            state.lastActivity = Date.now();
            const isError = event.is_error === true;
            if (isError) {
                state.lastError = typeof event.result === 'string' ? event.result : 'ClaudeCode returned an error';
            } else {
                state.lastError = undefined;
            }
            this.appendEvent(sessionId, `claude:${promptId}:step`, {
                kind: 'step',
                tokens: input + output,
                tokensIn: input,
                tokensOut: output,
                cost,
                finish: isError ? 'error' : 'stop',
                time: Date.now(),
            });
            this.saveState();
            if (isError) this.emitError(sessionId, state.lastError || 'ClaudeCode returned an error');
            finish();
        }
    }

    private ensureSession(sessionId: string, directory = '', model = ''): ClaudeSessionState {
        let state = this.state.sessions[sessionId];
        if (!state) {
            state = {
                claudeSessionId: randomUUID(),
                model: model || this.config.model,
                directory: directory || process.cwd(),
                agent: '',
                started: false,
                lastActivity: Date.now(),
                createdAt: Date.now(),
            };
            this.state.sessions[sessionId] = state;
        } else if (directory) {
            state.directory = directory;
        }
        return state;
    }

    private decorateSession(row: SessionRow): SessionRow {
        const state = this.state.sessions[row.id];
        if (!state) return row;
        const model = /claude/i.test(state.model) ? state.model : this.config.model;
        return { ...row, model };
    }

    private externalSessionRow(sessionId: string, state: ClaudeSessionState): SessionRow {
        const created = state.createdAt || state.lastActivity || Date.now();
        const fallbackTitle = state.subagent
            ? `Subagent ${state.agentType || state.claudeSessionId.slice(-8)}`
            : `Claude ${state.claudeSessionId.slice(0, 8)}`;
        return {
            id: sessionId,
            title: state.title || fallbackTitle,
            directory: state.directory,
            agent: state.agent,
            model: /claude/i.test(state.model) ? state.model : this.config.model,
            parent_id: state.parentId ?? null,
            time_created: created,
            time_updated: Math.max(created + 1, state.lastActivity || 0),
            cost: state.cost ?? 0,
            tokens_input: state.usage?.input ?? 0,
            tokens_output: state.usage?.output ?? 0,
            tokens_reasoning: state.usage?.reasoning ?? 0,
            external: true,
        };
    }

    private startWatcher(): void {
        if (!this.config.watchExternal || this.watcher) return;
        this.watcher = new ClaudeTranscriptWatcher({
            projectsDir: this.config.projectsDir,
            root: this.config.watchRoot,
            pollMs: this.config.watchPollMs,
            watchAll: this.config.watchAll,
            backfillMinutes: this.config.watchBackfillMinutes,
            store: {
                get: (path) => this.state.transcripts?.[path],
                set: (path, state) => {
                    if (!this.state.transcripts) this.state.transcripts = {};
                    this.state.transcripts[path] = state;
                },
                save: () => this.saveState(),
            },
            isIgnored: (claudeSessionId) => this.isIgnoredClaude(claudeSessionId),
            deliver: (delivery) => this.deliverExternal(delivery),
            warn: (message) => this.logger?.warn?.(message),
        });
        this.watcher.start();
    }

    private stopWatcher(): void {
        this.watcher?.stop();
        this.watcher = null;
    }

    private isIgnoredClaude(claudeSessionId: string): boolean {
        return Boolean(claudeSessionId && this.state.ignored?.[claudeSessionId]);
    }

    private ignoreClaudeSession(claudeSessionId: string): void {
        if (!claudeSessionId) return;
        if (!this.state.ignored) this.state.ignored = {};
        this.state.ignored[claudeSessionId] = Date.now();
        const entries = Object.entries(this.state.ignored)
            .sort((a, b) => a[1] - b[1]);
        for (const [key] of entries.slice(0, Math.max(0, entries.length - IGNORED_LIMIT))) {
            delete this.state.ignored[key];
        }
    }

    private findSessionForClaude(claudeSessionId: string): string | null {
        for (const [sessionId, state] of Object.entries(this.state.sessions)) {
            if (state.claudeSessionId === claudeSessionId) return sessionId;
        }
        return null;
    }

    private async deliverExternal(input: ClaudeTranscriptDelivery): Promise<void> {
        if (this.isIgnoredClaude(input.claudeSessionId)) return;
        const mapped = this.findSessionForClaude(input.claudeSessionId);
        const sessionId = mapped ?? input.claudeSessionId;
        const state = this.ensureSession(sessionId, input.directory, input.model || this.config.model);
        if (!state.createdAt) state.createdAt = Date.now();
        state.claudeSessionId = input.claudeSessionId;
        state.started = true;
        state.external = true;
        if (input.parentId) state.parentId = input.parentId;
        if (input.subagent) state.subagent = true;
        if (input.agentType && !state.agentType) state.agentType = input.agentType;
        state.transcriptPath = input.path;
        state.directory = input.directory || state.directory;
        state.lastActivity = Date.now();
        state.lastTranscriptAt = Date.now();
        if (input.model && /claude/i.test(input.model)) {
            const parsed = modelValue(input.model);
            if (parsed) {
                state.model = JSON.stringify({
                    id: parsed.id,
                    providerID: parsed.providerID,
                    ...(parsed.variant ? { variant: parsed.variant } : {}),
                });
            }
        }
        if (input.usage) state.usage = { ...input.usage };
        if (input.cost !== undefined) state.cost = input.cost;
        if (input.prompt) state.muted = false;
        if (input.title && (!state.title || state.subagent)) state.title = input.title;
        if (!state.muted) {
            for (const entry of input.events) this.appendEvent(sessionId, entry.key, entry.event);
        }
        this.saveState();
    }

    private removeEventFile(sessionId: string): void {
        const path = this.eventPath(sessionId);
        if (!existsSync(path)) return;
        try {
            unlinkSync(path);
        } catch {
        }
    }

    private pruneState(): void {
        const cutoff = Date.now() - TRANSCRIPT_TTL_MS;
        let changed = false;
        for (const [path, state] of Object.entries(this.state.transcripts ?? {})) {
            if ((state.lastSeenAt ?? 0) < cutoff) {
                delete this.state.transcripts![path];
                changed = true;
            }
        }
        for (const [id, state] of Object.entries(this.state.sessions)) {
            if (!state.external) continue;
            if ((state.lastActivity ?? 0) >= cutoff) continue;
            if (state.transcriptPath && this.state.transcripts?.[state.transcriptPath]) continue;
            delete this.state.sessions[id];
            changed = true;
        }
        for (const [id, at] of Object.entries(this.state.ignored ?? {})) {
            if ((at ?? 0) < cutoff) {
                delete this.state.ignored![id];
                changed = true;
            }
        }
        if (changed) this.saveState();
    }

    private eventPath(sessionId: string): string {
        return join(this.config.eventDir, `${sessionId.replace(/[^A-Za-z0-9_.-]/g, '_')}.jsonl`);
    }

    private appendEvent(sessionId: string, key: string, event: SessionEvent['event']): void {
        mkdirSync(this.config.eventDir, { recursive: true });
        appendFileSync(this.eventPath(sessionId), `${JSON.stringify({ key, event })}\n`, 'utf-8');
        const state = this.state.sessions[sessionId];
        if (state) state.lastActivity = Date.now();
        this.emitEvent({
            type: 'message.part.updated',
            properties: { sessionID: sessionId, part: claudeLivePart(key, event) },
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
        if (!this.config.binPath) return false;
        if (this.config.binPath.includes('/')) return existsSync(this.config.binPath);
        const result = spawnSync(this.config.binPath, ['--version'], {
            stdio: 'ignore',
            timeout: 5000,
            env: claudeChildEnv(),
        });
        return result.status === 0;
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
        if (!existsSync(this.config.statePath)) return;
        try {
            const parsed = JSON.parse(readFileSync(this.config.statePath, 'utf-8')) as ClaudePluginState;
            if (!parsed || typeof parsed !== 'object') return;
            const sessions = parsed.sessions && typeof parsed.sessions === 'object' ? parsed.sessions : {};
            const transcripts: Record<string, ClaudeTranscriptState> = {};
            for (const [path, state] of Object.entries(parsed.transcripts ?? {})) {
                if (!state || typeof state !== 'object') continue;
                transcripts[path] = {
                    ...state,
                    offset: Number.isFinite(state.offset) && state.offset > 0 ? Math.floor(state.offset) : 0,
                    tools: state.tools && typeof state.tools === 'object' ? state.tools : {},
                    titleSet: state.titleSet === true,
                    parsedAt: Number(state.parsedAt) || 0,
                    lastSeenAt: Number(state.lastSeenAt) || 0,
                };
            }
            const ignored = parsed.ignored && typeof parsed.ignored === 'object' ? parsed.ignored : {};
            this.state = { sessions, transcripts, ignored };
        } catch (error) {
            this.logger?.warn?.('claudecode state load failed:', error instanceof Error ? error.message : error);
        }
    }

    private saveState(): void {
        try {
            mkdirSync(dirname(this.config.statePath), { recursive: true });
            const temporary = `${this.config.statePath}.tmp-${process.pid}`;
            writeFileSync(temporary, JSON.stringify(this.state), 'utf-8');
            renameSync(temporary, this.config.statePath);
        } catch (error) {
            this.logger?.warn?.('claudecode state save failed:', error instanceof Error ? error.message : error);
        }
    }
}
