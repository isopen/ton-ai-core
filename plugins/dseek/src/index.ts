import { BasePlugin, sanitizedChildEnv } from '@ton-ai/core';
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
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
import type {
    DseekConfig,
    DseekControl,
    DseekPermissionMode,
    DseekPluginState,
    DseekQuestionAnswer,
    DseekQuestionItem,
    DseekSessionState,
} from './types.js';

export * from './types.js';

const DEFAULT_MODEL = 'opencode-go/deepseek-v4.1-flash';
const DEFAULT_PROFILE = 'sdk';
const DEFAULT_TIMEOUT_MS = 300000;
const DEFAULT_PERMISSION_TIMEOUT_MS = 300000;
const EVENT_LIMIT = 5000;
const PREVIEW_TIMEOUT_MS = 2500;
const DSEEK_CHILD_ENV_SECRET_ALLOW = ['DSH_', 'DEEPSEEK_', 'OPENCODE_CONSOLE_', 'OPENCODE_API_KEY'];

type ApprovalOutcome = 'allowed-once' | 'rejected' | 'cancelled';

interface PendingRpc {
    resolve: (value: unknown) => void;
    reject: (error: Error) => void;
    timer: ReturnType<typeof setTimeout> | null;
}

interface PendingApproval {
    id: string;
    sessionId: string;
    action: string;
    resources: string[];
    message?: string;
    ruleKey: string;
    resolve: (outcome: ApprovalOutcome) => void;
    timer: ReturnType<typeof setTimeout>;
}

interface PendingQuestion {
    id: string;
    sessionId: string;
    raw: DseekQuestionItem[];
    resolve: (result: DseekQuestionAnswer) => void;
    timer: ReturnType<typeof setTimeout>;
}

interface DseekRun {
    sessionId: string;
    dshSessionId: string;
    promptId: string;
    child: ChildProcessWithoutNullStreams;
    pending: Map<number, PendingRpc>;
    nextId: number;
    stdout: string;
    stderr: string;
    closed: boolean;
    admitted: boolean;
    finished: boolean;
    terminal: boolean;
    waitResolved: boolean;
    timer: ReturnType<typeof setTimeout>;
    toolNames: Map<string, string>;
    toolCallTimes: Map<string, number>;
    tokensIn: number;
    tokensOut: number;
}

interface DseekModelRef {
    id: string;
    providerID: string;
    variant: string;
}

export function expandHome(value: string): string {
    if (value === '~') return homedir();
    if (value.startsWith('~/')) return join(homedir(), value.slice(2));
    return value;
}

export function normalizeDseekPermissionMode(value: unknown): DseekPermissionMode {
    const raw = String(value ?? '').trim().toLowerCase();
    if (raw === 'read-only' || raw === 'readonly' || raw === 'read_only' || raw === 'plan') return 'read-only';
    if (raw === 'danger-full-access' || raw === 'danger_full_access' || raw === 'full-access' || raw === 'full' || raw === 'bypasspermissions' || raw === 'danger') {
        return 'danger-full-access';
    }
    return 'workspace-write';
}

export function dseekChildEnv(
    overrides?: Record<string, string | undefined>,
    source: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
    return sanitizedChildEnv({
        source,
        allowSecretPrefixes: DSEEK_CHILD_ENV_SECRET_ALLOW,
        overrides,
    });
}

export function resolveDseekBin(configured: string): string {
    const raw = String(configured || 'dsh').trim() || 'dsh';
    if (raw.includes('/')) return expandHome(raw);
    if (raw !== 'dsh') return raw;
    const env = dseekChildEnv();
    const direct = spawnSync('dsh', ['--version'], { stdio: 'ignore', timeout: 5000, env });
    if (!direct.error && direct.status === 0) return raw;
    const npxRoot = join(homedir(), '.npm', '_npx');
    try {
        const candidates = readdirSync(npxRoot, { withFileTypes: true })
            .filter((entry) => entry.isDirectory())
            .map((entry) => {
                const path = join(npxRoot, entry.name, 'node_modules', '.bin', 'dsh');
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
    const local = join(homedir(), '.local', 'bin', 'dsh');
    if (existsSync(local)) return local;
    return raw;
}

export function dseekParseModel(model: string): DseekModelRef | null {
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

export function dseekModelRoute(model: string): { provider: string; model: string } | null {
    const parsed = dseekParseModel(model);
    if (!parsed || !parsed.id) return null;
    let provider = parsed.providerID;
    let id = parsed.id;
    if (!provider && id.includes('/')) {
        const slash = id.lastIndexOf('/');
        provider = id.slice(0, slash);
        id = id.slice(slash + 1);
    }
    if (!provider) provider = 'opencode';
    if (provider === 'opencode-go') {
        return { provider, model: id.startsWith('opencode-go/') ? id : `opencode-go/${id}` };
    }
    if (provider === 'opencode') {
        return { provider, model: id.startsWith('opencode/') ? id.slice('opencode/'.length) : id };
    }
    return { provider, model: id };
}

const DSEEK_EFFORT_LEVELS = new Set(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']);

export function dseekReasoningEffort(variant: string): string | undefined {
    const raw = String(variant || '').trim().toLowerCase();
    if (!raw) return undefined;
    const level = raw === 'none' ? 'off' : raw;
    return DSEEK_EFFORT_LEVELS.has(level) ? level : undefined;
}

export interface DseekReasoningModel {
    id: string;
    providerID?: string;
    variants?: Array<{ id?: string }>;
}

function dseekBareModelId(id: string): string {
    const text = String(id || '').trim();
    const slash = text.lastIndexOf('/');
    return slash >= 0 ? text.slice(slash + 1) : text;
}

function dseekEffortsForVariants(variants: DseekReasoningModel['variants']): Record<string, string | null> | null {
    if (!Array.isArray(variants)) return null;
    const efforts: Record<string, string | null> = {};
    for (const variant of variants) {
        const id = variant && typeof variant.id === 'string' ? variant.id : '';
        const level = dseekReasoningEffort(id);
        if (!level) continue;
        efforts[level] = level === 'off' ? null : level;
    }
    return Object.keys(efforts).some((level) => level !== 'off') ? efforts : null;
}

function dseekHomePiAiRow(content: string): Record<string, unknown> | null {
    for (const line of content.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('- ')) continue;
        const body = trimmed.slice(2).trim();
        if (!body.startsWith('{')) continue;
        let row: unknown;
        try {
            row = JSON.parse(body);
        } catch {
            continue;
        }
        if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
        const record = row as Record<string, unknown>;
        if (record.id !== 'llm-pi-ai') continue;
        const config = record.config && typeof record.config === 'object' && !Array.isArray(record.config)
            ? record.config as Record<string, unknown>
            : null;
        const providers = config?.providers && typeof config.providers === 'object' && !Array.isArray(config.providers)
            ? config.providers as Record<string, unknown>
            : null;
        return providers ? record : null;
    }
    return null;
}

export function dseekReasoningPatchRow(
    homePatchText: string,
    models: ReadonlyArray<DseekReasoningModel>,
): Record<string, unknown> | null {
    const row = dseekHomePiAiRow(homePatchText);
    if (!row) return null;
    const config = JSON.parse(JSON.stringify(row.config)) as Record<string, unknown>;
    const providers = config.providers as Record<string, unknown>;
    let changed = false;
    for (const [providerID, rawProvider] of Object.entries(providers)) {
        if (!rawProvider || typeof rawProvider !== 'object' || Array.isArray(rawProvider)) continue;
        const provider = rawProvider as Record<string, unknown>;
        if (!Array.isArray(provider.models)) continue;
        for (const rawEntry of provider.models) {
            if (!rawEntry || typeof rawEntry !== 'object' || Array.isArray(rawEntry)) continue;
            const entry = rawEntry as Record<string, unknown>;
            if (entry.reasoningEfforts !== undefined) continue;
            const entryId = typeof entry.id === 'string' ? entry.id.trim() : '';
            if (!entryId) continue;
            const slash = entryId.lastIndexOf('/');
            const entryProvider = slash > 0 ? entryId.slice(0, slash) : '';
            const matched = models.find((model) => {
                const modelId = String(model.id || '').trim();
                if (!modelId) return false;
                const modelProvider = String(model.providerID || '').trim();
                if (modelProvider && modelProvider !== providerID && modelProvider !== entryProvider) return false;
                return modelId === entryId || dseekBareModelId(modelId) === dseekBareModelId(entryId);
            });
            if (!matched) continue;
            const efforts = dseekEffortsForVariants(matched.variants);
            if (!efforts) continue;
            entry.reasoningEfforts = efforts;
            changed = true;
        }
    }
    return changed ? { id: 'llm-pi-ai', config } : null;
}

export function dseekLivePart(key: string, event: SessionEvent['event']): Record<string, unknown> {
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

function newDshSessionId(): string {
    return `session-${randomUUID()}`;
}

function contentText(content: unknown): string {
    if (typeof content === 'string') return content;
    if (!Array.isArray(content)) return '';
    const parts: string[] = [];
    for (const entry of content) {
        if (typeof entry === 'string') {
            parts.push(entry);
            continue;
        }
        const block = asRecord(entry);
        if (block.type === 'text' && typeof block.text === 'string') {
            parts.push(block.text);
        }
    }
    return parts.join('\n');
}

function contentDisplayText(content: unknown): string {
    if (typeof content === 'string') return content;
    if (!Array.isArray(content)) return jsonText(content);
    const parts: string[] = [];
    for (const entry of content) {
        if (typeof entry === 'string') {
            parts.push(entry);
            continue;
        }
        const block = asRecord(entry);
        if (block.type === 'text' && typeof block.text === 'string') {
            parts.push(block.text);
        } else if (block.type === 'image') {
            parts.push('[image]');
        } else if (block.type === 'file') {
            parts.push('[file]');
        }
    }
    return parts.join('\n');
}

function usageSnapshot(value: unknown): ContextSnapshot | null {
    const usage = asRecord(value);
    if (Object.keys(usage).length === 0) return null;
    return {
        input: numberValue(usage.inputTokens),
        output: numberValue(usage.outputTokens),
        reasoning: numberValue(usage.reasoningTokens),
        cacheRead: numberValue(usage.cacheReadTokens),
        cacheWrite: numberValue(usage.cacheWriteTokens),
    };
}

function turnFinishReason(reason: unknown): string {
    const record = asRecord(reason);
    const kind = stringValue(record.kind) || 'completed';
    if (kind === 'completed' || kind === 'forked') return 'stop';
    if (kind === 'max-tokens') return 'max_tokens';
    return kind;
}

function turnErrorText(reason: unknown): string {
    const record = asRecord(reason);
    const error = asRecord(record.error);
    if (typeof error.message === 'string' && error.message.trim()) return error.message;
    if (typeof error.code === 'string' && error.code.trim()) return error.code;
    if (typeof record.message === 'string' && record.message.trim()) return record.message;
    return 'DeepSeek Harness model error';
}

function questionItems(value: unknown): DseekQuestionItem[] {
    if (!Array.isArray(value)) return [];
    const items: DseekQuestionItem[] = [];
    value.forEach((entry, index) => {
        const record = asRecord(entry);
        const id = stringValue(record.id).trim() || `q${index + 1}`;
        const question = stringValue(record.question).trim() || 'Question';
        const options = Array.isArray(record.options)
            ? record.options.flatMap((option) => {
                const item = asRecord(option);
                const label = stringValue(item.label).trim();
                if (!label) return [];
                const description = stringValue(item.description).trim();
                return [{ label, ...(description ? { description } : {}) }];
            })
            : [];
        const detail = stringValue(record.detail).trim();
        const header = stringValue(record.header).trim();
        items.push({
            id,
            question,
            ...(detail ? { detail } : {}),
            ...(header ? { header } : {}),
            ...(options.length > 0 ? { options } : {}),
            ...(record.multiSelect === true ? { multiSelect: true } : {}),
            ...(record.intent !== undefined ? { intent: record.intent } : {}),
        });
    });
    return items;
}

export class DseekPlugin extends BasePlugin<DseekConfig> {
    readonly metadata = {
        name: 'dseek',
        version: '0.1.0',
        description: 'DeepSeek Harness SDK engine for TON AI Core',
        author: 'TON AI Core Team',
        dependencies: ['opencode'],
    };

    private readonly control: DseekControl;
    private state: DseekPluginState = { sessions: {} };
    private resolvedBin = 'dsh';
    private runs = new Map<string, DseekRun>();
    private handlers = new Set<(event: OpencodeServerEvent) => void>();
    private eventStatusListeners = new Set<(status: Record<string, unknown>) => void>();
    private pendingPermissions = new Map<string, PendingApproval>();
    private pendingQuestions = new Map<string, PendingQuestion>();
    private alwaysAllowed = new Map<string, Set<string>>();
    private sentPrompts = new Map<string, string>();
    private ready = false;
    private stopped = false;
    private readyAt = 0;
    private lastError: string | null = null;
    private lastStreamEventAt = 0;
    private lastStreamEventType = '';
    private lastStreamErrorAt = 0;
    private binaryOk: boolean | null = null;
    private variantModelsCache: { at: number; models: ModelApiInfo[] } | null = null;

    constructor(control: DseekControl) {
        super();
        this.control = control;
    }

    protected defaults(): Partial<DseekConfig> {
        const root = join(homedir(), '.local', 'share', 'durevcode');
        const rawMaxTokens = Number(process.env.DUREVCODE_DSEEK_MAX_TOKENS);
        return {
            binPath: process.env.DUREVCODE_DSEEK_BIN || process.env.DUREVCODE_DSH_BIN || 'dsh',
            profile: process.env.DUREVCODE_DSEEK_PROFILE || DEFAULT_PROFILE,
            model: process.env.DUREVCODE_DSEEK_MODEL || DEFAULT_MODEL,
            permissionMode: normalizeDseekPermissionMode(process.env.DUREVCODE_DSEEK_PERMISSION_MODE),
            timeoutMs: Number(process.env.DUREVCODE_DSEEK_TIMEOUT_MS) || DEFAULT_TIMEOUT_MS,
            permissionTimeoutMs: Number(process.env.DUREVCODE_DSEEK_PERMISSION_TIMEOUT_MS) || DEFAULT_PERMISSION_TIMEOUT_MS,
            ...(Number.isFinite(rawMaxTokens) && rawMaxTokens > 0 ? { maxTokens: Math.floor(rawMaxTokens) } : {}),
            statePath: process.env.DUREVCODE_DSEEK_STATE_PATH || join(root, 'dseek.json'),
            eventDir: process.env.DUREVCODE_DSEEK_EVENT_DIR || join(root, 'dseek-events'),
            dshHome: process.env.DUREVCODE_DSEEK_HOME || process.env.DSH_HOME || undefined,
        };
    }

    private normalizedConfig(
        raw: Partial<DseekConfig>,
        base?: DseekConfig,
    ): DseekConfig {
        const merged: Partial<DseekConfig> = { ...(base ?? {}), ...raw };
        const maxTokensRaw = Number(merged.maxTokens);
        return {
            binPath: expandHome(String(merged.binPath || 'dsh')),
            profile: String(merged.profile || DEFAULT_PROFILE).trim() || DEFAULT_PROFILE,
            model: String(merged.model || DEFAULT_MODEL).trim() || DEFAULT_MODEL,
            permissionMode: normalizeDseekPermissionMode(merged.permissionMode),
            timeoutMs: Math.max(100, Number(merged.timeoutMs) || DEFAULT_TIMEOUT_MS),
            permissionTimeoutMs: Math.max(100, Number(merged.permissionTimeoutMs) || DEFAULT_PERMISSION_TIMEOUT_MS),
            ...(Number.isFinite(maxTokensRaw) && maxTokensRaw > 0 ? { maxTokens: Math.floor(maxTokensRaw) } : {}),
            statePath: expandHome(String(merged.statePath || join(homedir(), '.local', 'share', 'durevcode', 'dseek.json'))),
            eventDir: expandHome(String(merged.eventDir || join(homedir(), '.local', 'share', 'durevcode', 'dseek-events'))),
            ...(typeof merged.dshHome === 'string' && merged.dshHome.trim()
                ? { dshHome: expandHome(merged.dshHome.trim()) }
                : {}),
        };
    }

    protected async onInit(): Promise<void> {
        this.config = this.normalizedConfig({}, this.mergeConfig(this.context.config as Record<string, unknown>) as DseekConfig);
        this.resolvedBin = resolveDseekBin(this.config.binPath);
        mkdirSync(dirname(this.config.statePath), { recursive: true });
        mkdirSync(this.config.eventDir, { recursive: true });
        this.loadState();
    }

    async onActivate(): Promise<void> {
        this.stopped = false;
        this.ready = true;
        this.readyAt = Date.now();
        this.binaryOk = this.checkBinary();
        this.notifyEventStatus();
        this.events.emit('dseek:activated', { binPath: this.resolvedBin });
    }

    async onDeactivate(): Promise<void> {
        this.stopped = true;
        this.ready = false;
        this.killAll();
        this.cancelAllPermissions('DeepSeek Harness engine was deactivated');
        this.cancelAllQuestions();
        this.notifyEventStatus();
        this.events.emit('dseek:deactivated');
    }

    async shutdown(): Promise<void> {
        this.killAll();
        this.cancelAllPermissions('DeepSeek Harness engine stopped');
        this.cancelAllQuestions();
        this.saveState();
        this.ready = false;
        this.initialized = false;
        this.notifyEventStatus();
    }

    async onConfigChange(newConfig: Record<string, unknown>): Promise<void> {
        this.config = this.normalizedConfig(newConfig as Partial<DseekConfig>, this.config);
        this.resolvedBin = resolveDseekBin(this.config.binPath);
        mkdirSync(dirname(this.config.statePath), { recursive: true });
        mkdirSync(this.config.eventDir, { recursive: true });
        this.binaryOk = null;
        this.events.emit('dseek:config:updated');
    }

    async health(): Promise<boolean> {
        if (this.binaryOk === null) this.binaryOk = this.checkBinary();
        return this.binaryOk;
    }

    async ensureServer(): Promise<boolean> {
        return this.health();
    }

    async waitForReady(): Promise<void> {
        if (!this.ready) throw new Error('dseek plugin not ready');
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

    async listSessions(directory?: string, limit?: number): Promise<SessionRow[]> {
        const max = limit && limit > 0 ? limit : 20;
        let controlRows: SessionRow[] = [];
        try {
            controlRows = await this.control.listSessions(directory, max);
        } catch (error) {
            this.logger?.warn?.('dseek session list failed:', errorMessage(error));
        }
        const merged = new Map<string, SessionRow>();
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
        try {
            const row = await this.control.getSession(sessionId);
            if (row) return this.decorateSession(row);
        } catch {
            const state = this.state.sessions[sessionId];
            if (state) return this.localSessionRow(sessionId, state);
            return null;
        }
        return null;
    }

    async createSession(directory: string): Promise<SessionRow> {
        const row = await this.control.createSession(directory);
        const inherited = dseekParseModel(String(row.model || '')) ? String(row.model) : this.config.model;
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
        const result = await this.control.deleteSession(sessionId);
        delete this.state.sessions[sessionId];
        this.alwaysAllowed.delete(sessionId);
        this.removeEventFile(sessionId);
        this.saveState();
        return result;
    }

    async listModels(): Promise<ModelApiInfo[]> {
        const models = await this.control.listModels();
        this.variantModelsCache = { at: Date.now(), models };
        return models;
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
        state.planMode = await this.isPlanAgent(state.agent);
        this.saveState();
        return true;
    }

    async setModel(sessionId: string, model: { id: string; providerID: string; variant?: string }): Promise<boolean> {
        const raw = String(model?.id || '').trim();
        if (!raw) return false;
        const state = this.ensureSession(sessionId);
        const providerID = String(model.providerID || '').trim();
        const stored = {
            id: raw,
            providerID: providerID || dseekParseModel(raw)?.providerID || 'opencode',
            ...(model.variant ? { variant: model.variant } : {}),
        };
        if (!dseekModelRoute(JSON.stringify(stored))) return false;
        state.model = JSON.stringify(stored);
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
        if (decision === 'always') {
            const rules = this.alwaysAllowed.get(sessionId) ?? new Set<string>();
            rules.add(pending.ruleKey);
            this.alwaysAllowed.set(sessionId, rules);
        }
        this.settlePermission(pending, decision === 'reject' ? 'rejected' : 'allowed-once');
        return true;
    }

    async listQuestions(sessionId?: string): Promise<QuestionRequest[]> {
        return [...this.pendingQuestions.values()]
            .filter((pending) => !sessionId || pending.sessionId === sessionId)
            .map((pending) => ({
                id: pending.id,
                sessionID: pending.sessionId,
                questions: pending.raw.map((item) => {
                    const question = item.detail
                        ? `${item.question}\n\n${clip(item.detail, 1500)}`
                        : item.question;
                    return {
                        ...(item.header ? { header: item.header } : {}),
                        question,
                        options: (item.options ?? []).map((option) => ({
                            label: option.label,
                            ...(option.description ? { description: option.description } : {}),
                        })),
                        multiple: item.multiSelect === true,
                    };
                }),
            }));
    }

    async replyQuestion(sessionId: string, requestId: string, answers: string[][]): Promise<boolean> {
        const pending = this.pendingQuestions.get(requestId);
        if (!pending || pending.sessionId !== sessionId) return false;
        const mapped = pending.raw.map((item, index) => ({
            id: item.id,
            selected: (answers[index] ?? []).map((value) => String(value)).filter((value) => value.length > 0),
        }));
        this.settleQuestion(pending, { answers: mapped });
        return true;
    }

    async hasMessage(sessionId: string, messageId: string): Promise<boolean> {
        return this.sentPrompts.get(messageId) === sessionId;
    }

    spawnRun(): SpawnedProcess {
        throw new Error('DeepSeek Harness engine does not support CLI run handles');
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
                listener(status as unknown as Record<string, unknown>);
            } catch {
            }
        }
    }

    subscribeEvents(
        handler: (event: OpencodeServerEvent) => void,
        onState?: (status: Record<string, unknown>) => void,
    ): () => void {
        this.handlers.add(handler);
        if (onState) {
            this.eventStatusListeners.add(onState);
            try {
                onState(this.eventStreamStatus() as unknown as Record<string, unknown>);
            } catch {
            }
        }
        return () => {
            this.handlers.delete(handler);
            if (onState) this.eventStatusListeners.delete(onState);
        };
    }

    async sendPrompt(sessionId: string, text: string): Promise<PromptReceipt> {
        if (this.runs.has(sessionId)) return { admitted: false, busy: true };
        const state = this.ensureSession(sessionId);
        const row = await this.control.getSession(sessionId).catch(() => null);
        if (row?.directory) state.directory = row.directory;
        const cwd = state.directory || process.cwd();
        const route = dseekModelRoute(state.model || this.config.model);
        if (!route) throw new Error('DeepSeek Harness model is empty');
        const reasoningEffort = dseekReasoningEffort(dseekParseModel(state.model || this.config.model)?.variant || '');
        const patchPath = reasoningEffort ? await this.prepareReasoningPatch().catch(() => null) : null;
        const permissionMode: DseekPermissionMode = state.planMode === true || /(?:^|[-_ ])plan(?:$|[-_ ])/i.test(state.agent || '')
            ? 'read-only'
            : this.config.permissionMode;
        const env = dseekChildEnv({
            DSH_PERMISSION_MODE: permissionMode,
            ...(this.config.dshHome ? { DSH_HOME: this.config.dshHome } : {}),
        });
        const child = spawn(this.resolvedBin, [
            '--profile',
            this.config.profile,
            ...(patchPath ? ['--patch', patchPath] : []),
        ], {
            cwd,
            env,
            stdio: ['pipe', 'pipe', 'pipe'],
        });
        child.stdin.on('error', () => undefined);
        const run = this.createRun(sessionId, state.dshSessionId, child);
        this.runs.set(sessionId, run);
        this.attachRunProcess(run);
        try {
            await this.request(run, 'initialize', {
                cwd,
                provider: route.provider,
                model: route.model,
                ...(reasoningEffort ? { reasoningEffort } : {}),
                approvalRequests: true,
                capabilities: { userQuestions: true },
                ...(this.config.maxTokens ? { maxTokens: this.config.maxTokens } : {}),
            });
            if (state.started) {
                try {
                    await this.request(run, 'session/resume', { sessionId: run.dshSessionId });
                } catch (error) {
                    if (run.finished) throw error;
                    run.dshSessionId = newDshSessionId();
                    state.dshSessionId = run.dshSessionId;
                    state.started = false;
                    this.logger?.warn?.('dseek session resume failed, starting a fresh DeepSeek Harness session:', errorMessage(error));
                }
            }
            if (run.finished) throw new Error('DeepSeek Harness run was interrupted');
            const result = await this.request(run, 'session/prompt', {
                sessionId: run.dshSessionId,
                contentBlocks: [{ type: 'text', text: String(text || '') }],
            });
            if (run.finished) throw new Error('DeepSeek Harness run was interrupted');
            const payload = asRecord(result);
            const messageId = stringValue(payload.messageId) || randomUUID();
            run.promptId = messageId;
            run.admitted = true;
            state.started = true;
            state.lastActivity = Date.now();
            state.lastError = undefined;
            this.sentPrompts.set(messageId, sessionId);
            this.saveState();
            this.watchRun(run);
            return { admitted: true, busy: false, messageId };
        } catch (error) {
            if (!run.admitted) {
                this.endRun(run, errorMessage(error));
                throw error instanceof Error ? error : new Error(String(error));
            }
            this.failRun(run, errorMessage(error), true);
            throw error instanceof Error ? error : new Error(String(error));
        }
    }

    async interruptSession(sessionId: string): Promise<boolean> {
        const run = this.runs.get(sessionId);
        let cancelled = false;
        if (run) {
            this.endRun(run, 'DeepSeek Harness run was interrupted');
            cancelled = true;
        }
        if (this.cancelSessionApprovals(sessionId)) cancelled = true;
        if (this.cancelSessionQuestions(sessionId)) cancelled = true;
        return cancelled;
    }

    private dshHomeDir(): string {
        return this.config.dshHome || process.env.DSH_HOME || join(homedir(), '.dsh');
    }

    private async modelsForReasoningPatch(): Promise<ModelApiInfo[]> {
        const cached = this.variantModelsCache;
        if (cached && Date.now() - cached.at < 60000) return cached.models;
        try {
            const models = await this.control.listModels();
            this.variantModelsCache = { at: Date.now(), models };
            return models;
        } catch {
            return cached?.models ?? [];
        }
    }

    private async prepareReasoningPatch(): Promise<string | null> {
        const root = this.dshHomeDir();
        const candidates = [
            join(root, 'cordis.patch.yml'),
            join(root, 'profiles', this.config.profile, 'cordis.patch.yml'),
        ];
        let homePatch = '';
        for (const path of candidates) {
            if (!existsSync(path)) continue;
            try {
                homePatch = readFileSync(path, 'utf-8');
                if (dseekHomePiAiRow(homePatch)) break;
            } catch {
                homePatch = '';
            }
        }
        if (!homePatch) return null;
        const models = await this.modelsForReasoningPatch();
        if (models.length === 0) return null;
        const row = dseekReasoningPatchRow(homePatch, models);
        if (!row) return null;
        const patchPath = join(dirname(this.config.statePath), 'dsh-reasoning-patch.yml');
        const content = `${JSON.stringify([row])}\n`;
        try {
            if (existsSync(patchPath) && readFileSync(patchPath, 'utf-8') === content) return patchPath;
            mkdirSync(dirname(patchPath), { recursive: true });
            const temporary = `${patchPath}.tmp-${process.pid}-${randomUUID()}`;
            writeFileSync(temporary, content, { encoding: 'utf-8', mode: 0o600 });
            renameSync(temporary, patchPath);
            return patchPath;
        } catch {
            return null;
        }
    }

    private createRun(sessionId: string, dshSessionId: string, child: ChildProcessWithoutNullStreams): DseekRun {
        const run: DseekRun = {
            sessionId,
            dshSessionId,
            promptId: randomUUID(),
            child,
            pending: new Map(),
            nextId: 1,
            stdout: '',
            stderr: '',
            closed: false,
            admitted: false,
            finished: false,
            terminal: false,
            waitResolved: false,
            timer: setTimeout(() => undefined, 0),
            toolNames: new Map(),
            toolCallTimes: new Map(),
            tokensIn: 0,
            tokensOut: 0,
        };
        clearTimeout(run.timer);
        run.timer = setTimeout(() => {
            const error = `DeepSeek Harness timed out after ${this.config.timeoutMs}ms`;
            if (run.admitted) this.failRun(run, error, true);
            else this.endRun(run, error);
        }, this.config.timeoutMs);
        run.timer.unref?.();
        return run;
    }

    private attachRunProcess(run: DseekRun): void {
        run.child.stdout.setEncoding('utf-8');
        run.child.stderr.setEncoding('utf-8');
        run.child.stdout.on('data', (chunk: string) => {
            run.stdout += chunk;
            let index = run.stdout.indexOf('\n');
            while (index >= 0) {
                const line = run.stdout.slice(0, index).trim();
                run.stdout = run.stdout.slice(index + 1);
                if (line) this.handleRunLine(run, line);
                index = run.stdout.indexOf('\n');
            }
        });
        run.child.stderr.on('data', (chunk: string) => {
            run.stderr = clip(`${run.stderr}${chunk}`, 2000);
        });
        run.child.on('error', (error: Error) => {
            const message = error.message || 'DeepSeek Harness process failed';
            if (run.finished) return;
            if (run.admitted) {
                this.failRun(run, message, true);
                return;
            }
            this.failPending(run, new Error(message));
            this.endRun(run, message);
        });
        run.child.on('close', (code: number | null) => {
            run.closed = true;
            const tail = run.stdout.trim();
            if (tail) this.handleRunLine(run, tail);
            run.stdout = '';
            if (run.finished) return;
            const reason = run.stderr.trim() || `DeepSeek Harness exited with code ${code ?? 'unknown'}`;
            if (run.waitResolved) {
                this.endRun(run, reason);
                return;
            }
            if (run.admitted) {
                this.failRun(run, reason, true);
                return;
            }
            this.failPending(run, new Error(reason));
            this.endRun(run, reason);
        });
    }

    private handleRunLine(run: DseekRun, line: string): void {
        let frame: Record<string, unknown>;
        try {
            const parsed: unknown = JSON.parse(line);
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
            frame = parsed as Record<string, unknown>;
        } catch {
            return;
        }
        const id = frame.id;
        const method = typeof frame.method === 'string' ? frame.method : '';
        const hasId = typeof id === 'number' || typeof id === 'string';
        if (method && hasId) {
            void this.handleServerRequest(run, id as number | string, method, asRecord(frame.params))
                .then((result) => {
                    this.writeFrame(run, { jsonrpc: '2.0', id, result });
                })
                .catch((error) => {
                    this.writeFrame(run, {
                        jsonrpc: '2.0',
                        id,
                        error: { code: -32603, message: errorMessage(error) },
                    });
                });
            return;
        }
        if (hasId) {
            const pending = typeof id === 'number' ? run.pending.get(id) : undefined;
            if (!pending) return;
            run.pending.delete(id as number);
            if (pending.timer) clearTimeout(pending.timer);
            if (frame.error && typeof frame.error === 'object') {
                const error = asRecord(frame.error);
                pending.reject(new Error(stringValue(error.message) || 'JSON-RPC error'));
                return;
            }
            pending.resolve(frame.result);
            return;
        }
        if (method) this.handleNotification(run, method, asRecord(frame.params));
    }

    private writeFrame(run: DseekRun, frame: Record<string, unknown>): void {
        if (run.closed || run.finished || run.child.stdin.destroyed) return;
        try {
            run.child.stdin.write(`${JSON.stringify(frame)}\n`);
        } catch {
        }
    }

    private request<T = unknown>(
        run: DseekRun,
        method: string,
        params: Record<string, unknown>,
        timeoutMs = 0,
    ): Promise<T> {
        if (run.closed || run.finished) {
            return Promise.reject(new Error('DeepSeek Harness process is closed'));
        }
        const id = run.nextId;
        run.nextId += 1;
        return new Promise<T>((resolve, reject) => {
            let timer: ReturnType<typeof setTimeout> | null = null;
            if (timeoutMs > 0) {
                timer = setTimeout(() => {
                    const pending = run.pending.get(id);
                    if (!pending) return;
                    run.pending.delete(id);
                    pending.reject(new Error(`DeepSeek Harness ${method} timed out after ${timeoutMs}ms`));
                }, timeoutMs);
                timer.unref?.();
            }
            run.pending.set(id, {
                resolve: (value) => resolve(value as T),
                reject,
                timer,
            });
            this.writeFrame(run, { jsonrpc: '2.0', id, method, params });
        });
    }

    private failPending(run: DseekRun, error: Error): void {
        const pending = [...run.pending.values()];
        run.pending.clear();
        for (const waiter of pending) {
            if (waiter.timer) clearTimeout(waiter.timer);
            waiter.reject(error);
        }
    }

    private endRun(run: DseekRun, pendingError?: string): void {
        if (run.finished) return;
        run.finished = true;
        clearTimeout(run.timer);
        if (this.runs.get(run.sessionId) === run) this.runs.delete(run.sessionId);
        this.failPending(run, new Error(pendingError || 'DeepSeek Harness run finished'));
        this.cancelSessionApprovals(run.sessionId);
        this.cancelSessionQuestions(run.sessionId);
        if (!run.closed) {
            try {
                run.child.kill('SIGTERM');
            } catch {
            }
            const force = setTimeout(() => {
                try {
                    run.child.kill('SIGKILL');
                } catch {
                }
            }, 2000);
            force.unref?.();
        }
    }

    private failRun(run: DseekRun, message: string, emitEvents: boolean): void {
        if (run.finished) return;
        const state = this.state.sessions[run.sessionId];
        if (state) state.lastError = message;
        if (emitEvents && !run.terminal) {
            run.terminal = true;
            const now = Date.now();
            this.appendEvent(run.sessionId, `dseek:${run.promptId}:error:${now}`, {
                kind: 'step',
                tokens: 0,
                cost: 0,
                finish: 'error',
                time: now,
            });
        }
        if (emitEvents) this.emitError(run.sessionId, message);
        if (state) {
            state.lastActivity = Date.now();
            this.saveState();
        }
        this.endRun(run, message);
    }

    private watchRun(run: DseekRun): void {
        void (async () => {
            try {
                await this.request(run, 'session/wait', { sessionId: run.dshSessionId });
                if (run.finished) return;
                run.waitResolved = true;
                await this.finishGracefully(run);
            } catch (error) {
                if (run.finished) return;
                this.failRun(run, errorMessage(error), !run.terminal);
            }
        })();
    }

    private async finishGracefully(run: DseekRun): Promise<void> {
        if (run.finished) return;
        try {
            await this.request(run, 'shutdown', {}, PREVIEW_TIMEOUT_MS);
        } catch {
        }
        if (run.finished) return;
        const state = this.state.sessions[run.sessionId];
        if (state) {
            state.lastActivity = Date.now();
            this.saveState();
        }
        this.endRun(run);
    }

    private async handleServerRequest(
        run: DseekRun,
        _id: number | string,
        method: string,
        params: Record<string, unknown>,
    ): Promise<unknown> {
        if (method === 'approval/request') return this.handleApprovalRequest(run, params);
        if (method === 'user-question/ask') return this.handleQuestionRequest(run, params);
        throw new Error(`unknown DeepSeek Harness server request: ${method}`);
    }

    private handleApprovalRequest(run: DseekRun, params: Record<string, unknown>): Promise<{ outcome: ApprovalOutcome }> {
        const toolName = clip(stringValue(params.toolName).trim() || 'tool', 80);
        const callId = clip(stringValue(params.callId).trim(), 120);
        const reason = clip(stringValue(params.reason).trim(), 300);
        const allowed = this.alwaysAllowed.get(run.sessionId);
        if (allowed?.has(toolName)) {
            return Promise.resolve({ outcome: 'allowed-once' });
        }
        return new Promise((resolve) => {
            const id = `per_${randomBytes(12).toString('hex')}`;
            const timeoutMs = this.config.permissionTimeoutMs ?? DEFAULT_PERMISSION_TIMEOUT_MS;
            const pending: PendingApproval = {
                id,
                sessionId: run.sessionId,
                action: toolName,
                resources: callId ? [callId] : [],
                ...(reason ? { message: reason } : {}),
                ruleKey: toolName,
                resolve: (outcome) => resolve({ outcome }),
                timer: setTimeout(() => {
                    this.settlePermission(pending, 'cancelled');
                }, timeoutMs),
            };
            pending.timer.unref?.();
            this.pendingPermissions.set(id, pending);
        });
    }

    private handleQuestionRequest(run: DseekRun, params: Record<string, unknown>): Promise<DseekQuestionAnswer> {
        const raw = questionItems(params.questions);
        if (raw.length === 0) return Promise.resolve({ cancelled: true });
        return new Promise((resolve) => {
            const id = stringValue(params.requestId).trim() || `q_${randomBytes(12).toString('hex')}`;
            const timeoutMs = this.config.permissionTimeoutMs ?? DEFAULT_PERMISSION_TIMEOUT_MS;
            const pending: PendingQuestion = {
                id,
                sessionId: run.sessionId,
                raw,
                resolve,
                timer: setTimeout(() => {
                    this.settleQuestion(pending, { cancelled: true });
                }, timeoutMs),
            };
            pending.timer.unref?.();
            this.pendingQuestions.set(id, pending);
        });
    }

    private settlePermission(pending: PendingApproval, outcome: ApprovalOutcome): void {
        if (this.pendingPermissions.get(pending.id) === pending) this.pendingPermissions.delete(pending.id);
        clearTimeout(pending.timer);
        pending.resolve(outcome);
    }

    private settleQuestion(pending: PendingQuestion, result: DseekQuestionAnswer): void {
        if (this.pendingQuestions.get(pending.id) === pending) this.pendingQuestions.delete(pending.id);
        clearTimeout(pending.timer);
        pending.resolve(result);
    }

    private cancelSessionApprovals(sessionId: string): boolean {
        let cancelled = false;
        for (const pending of [...this.pendingPermissions.values()]) {
            if (pending.sessionId !== sessionId) continue;
            cancelled = true;
            this.settlePermission(pending, 'cancelled');
        }
        return cancelled;
    }

    private cancelAllPermissions(message: string): void {
        this.lastError = message;
        for (const pending of [...this.pendingPermissions.values()]) {
            this.settlePermission(pending, 'cancelled');
        }
    }

    private cancelSessionQuestions(sessionId: string): boolean {
        let cancelled = false;
        for (const pending of [...this.pendingQuestions.values()]) {
            if (pending.sessionId !== sessionId) continue;
            cancelled = true;
            this.settleQuestion(pending, { cancelled: true });
        }
        return cancelled;
    }

    private cancelAllQuestions(): void {
        for (const pending of [...this.pendingQuestions.values()]) {
            this.settleQuestion(pending, { cancelled: true });
        }
    }

    private handleNotification(run: DseekRun, method: string, params: Record<string, unknown>): void {
        if (method === 'session.event') {
            if (stringValue(params.sessionId) !== run.dshSessionId) return;
            const event = asRecord(params.event);
            this.handleSessionEvent(run, event);
            return;
        }
        if (method === 'session.status') {
            if (stringValue(params.sessionId) !== run.dshSessionId) return;
            const state = this.state.sessions[run.sessionId];
            if (state) {
                state.lastActivity = Date.now();
                this.saveState();
            }
            return;
        }
        if (method === 'user-question.cancelled') {
            const requestId = stringValue(params.requestId);
            const pending = requestId ? this.pendingQuestions.get(requestId) : undefined;
            if (pending && pending.sessionId === run.sessionId) {
                this.settleQuestion(pending, { cancelled: true });
            }
        }
    }

    private handleSessionEvent(run: DseekRun, event: Record<string, unknown>): void {
        const type = stringValue(event.type);
        const data = asRecord(event.data);
        const seqValue = typeof event.seq === 'number' && Number.isFinite(event.seq) ? Math.floor(event.seq) : null;
        const timeValueRaw = typeof event.time === 'number' && Number.isFinite(event.time) && event.time > 0
            ? Math.floor(event.time)
            : Date.now();
        const seq = seqValue ?? timeValueRaw;
        const state = this.state.sessions[run.sessionId] ?? this.ensureSession(run.sessionId);
        if (type === 'user/message') {
            const source = asRecord(data.source ?? asRecord(data.message).source);
            if (stringValue(source.kind) !== 'user') return;
            const content = data.content ?? asRecord(data.message).content;
            const text = contentText(content);
            if (!text.trim()) return;
            this.appendEvent(run.sessionId, `dseek:${seq}:user`, { kind: 'user', text, time: timeValueRaw });
            return;
        }
        if (type === 'assistant/message') {
            const message = asRecord(data.message);
            const content = Array.isArray(message.content) ? message.content : Array.isArray(data.content) ? data.content : [];
            const usage = usageSnapshot(data.usage);
            if (usage) {
                state.usage = usage;
                run.tokensIn += usage.input + usage.cacheRead + usage.cacheWrite;
                run.tokensOut += usage.output;
            }
            content.forEach((entry, index) => {
                const block = asRecord(entry);
                if (block.type === 'text' && typeof block.text === 'string' && block.text.trim()) {
                    this.appendEvent(run.sessionId, `dseek:${seq}:text:${index}`, {
                        kind: 'text',
                        text: block.text,
                        time: timeValueRaw,
                    });
                } else if (block.type === 'reasoning' && typeof block.text === 'string' && block.text.trim()) {
                    this.appendEvent(run.sessionId, `dseek:${seq}:reasoning:${index}`, {
                        kind: 'reasoning',
                        text: block.text,
                        time: timeValueRaw,
                    });
                }
            });
            if (usage) this.saveState();
            return;
        }
        if (type === 'tool/call') {
            const callId = stringValue(data.callId).trim() || `call_${seq}`;
            const tool = clip(stringValue(data.name).trim() || 'tool', 80);
            const args = clip(stringValue(data.arguments), 300);
            run.toolNames.set(callId, tool);
            run.toolCallTimes.set(callId, timeValueRaw);
            this.appendEvent(run.sessionId, `dseek:tool:${callId}`, {
                kind: 'tool',
                tool,
                status: 'running',
                summary: args,
                output: '',
                time: timeValueRaw,
            });
            return;
        }
        if (type === 'tool/result') {
            const message = asRecord(data.message);
            const callId = stringValue(message.toolCallId).trim() || stringValue(data.callId).trim() || `call_${seq}`;
            const tool = run.toolNames.get(callId) || 'tool';
            const error = asRecord(data.error);
            const rawOutput = contentDisplayText(message.content)
                || stringValue(error.reason)
                || stringValue(error.name);
            const output = clip(rawOutput, 1200);
            const failed = message.isError === true || Object.keys(error).length > 0;
            const callTime = run.toolCallTimes.get(callId);
            const resultTime = callTime !== undefined && timeValueRaw <= callTime ? callTime + 1 : timeValueRaw;
            run.toolCallTimes.set(callId, resultTime);
            this.appendEvent(run.sessionId, `dseek:tool:${callId}`, {
                kind: 'tool',
                tool,
                status: failed ? 'error' : 'completed',
                summary: clip(output, 300),
                output,
                time: resultTime,
            });
            return;
        }
        if (type === 'turn/end') {
            const finish = turnFinishReason(data.reason);
            const tokensIn = run.tokensIn;
            const tokensOut = run.tokensOut;
            run.terminal = true;
            this.appendEvent(run.sessionId, `dseek:${seq}:step`, {
                kind: 'step',
                tokens: tokensIn + tokensOut,
                tokensIn,
                tokensOut,
                cost: 0,
                finish,
                time: timeValueRaw,
            });
            if (finish === 'error') {
                const message = turnErrorText(data.reason);
                state.lastError = message;
                this.emitError(run.sessionId, message);
            } else {
                state.lastError = undefined;
            }
            state.lastActivity = Date.now();
            this.saveState();
        }
    }

    private async isPlanAgent(agent: string): Promise<boolean> {
        if (!agent) return false;
        try {
            const agents = typeof this.control.listAgents === 'function' ? await this.control.listAgents() : [];
            if (agents.length > 0) {
                const primary = agents.filter((item) => String(item.mode ?? 'primary').toLowerCase() !== 'subagent');
                const plan = primary.find((item) => (
                    Array.isArray(item.permissions)
                    && item.permissions.some((permission) => {
                        const action = String(permission?.action ?? '').toLowerCase();
                        if (action !== 'edit' && action !== 'patch' && action !== 'write') return false;
                        return String(permission?.effect ?? '').toLowerCase() === 'deny';
                    })
                ));
                if (plan && typeof plan.id === 'string' && plan.id) {
                    return plan.id === agent || /plan/i.test(agent);
                }
            }
        } catch {
        }
        return /plan/i.test(agent);
    }

    private ensureSession(sessionId: string, directory = '', model = '', title = ''): DseekSessionState {
        let state = this.state.sessions[sessionId];
        if (!state) {
            state = {
                dshSessionId: newDshSessionId(),
                model: dseekParseModel(model) ? model : this.config.model,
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
            if (!state.dshSessionId) state.dshSessionId = newDshSessionId();
            if (!state.model) state.model = this.config.model;
            if (title && !state.title) state.title = clip(title, 64);
        }
        return state;
    }

    private decorateSession(row: SessionRow): SessionRow {
        const state = this.state.sessions[row.id];
        if (!state) return row;
        return { ...row, model: state.model || this.config.model };
    }

    private localSessionRow(sessionId: string, state: DseekSessionState): SessionRow {
        const created = state.createdAt || state.lastActivity || Date.now();
        return {
            id: sessionId,
            title: state.title || `DeepSeek ${state.dshSessionId.slice(0, 8)}`,
            directory: state.directory,
            agent: state.agent,
            model: state.model || this.config.model,
            parent_id: null,
            time_created: created,
            time_updated: Math.max(created + 1, state.lastActivity || 0),
            cost: 0,
            tokens_input: state.usage?.input ?? 0,
            tokens_output: state.usage?.output ?? 0,
            tokens_reasoning: state.usage?.reasoning ?? 0,
        };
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
            properties: { sessionID: sessionId, part: dseekLivePart(key, event) },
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
        const result = spawnSync(this.resolvedBin, ['--version'], {
            stdio: 'ignore',
            timeout: 5000,
            env: dseekChildEnv({
                ...(this.config.dshHome ? { DSH_HOME: this.config.dshHome } : {}),
            }),
        });
        return !result.error && result.status === 0;
    }

    private killAll(): void {
        for (const run of [...this.runs.values()]) {
            this.endRun(run, 'DeepSeek Harness engine stopped');
        }
        this.runs.clear();
    }

    private loadState(): void {
        if (!existsSync(this.config.statePath)) return;
        try {
            const parsed = JSON.parse(readFileSync(this.config.statePath, 'utf-8')) as Partial<DseekPluginState>;
            if (!parsed || typeof parsed !== 'object') return;
            const sessions: Record<string, DseekSessionState> = {};
            for (const [sessionId, raw] of Object.entries(parsed.sessions ?? {})) {
                if (!raw || typeof raw !== 'object') continue;
                const record = raw as DseekSessionState;
                const usage = usageSnapshot(record.usage);
                sessions[sessionId] = {
                    dshSessionId: stringValue(record.dshSessionId) || newDshSessionId(),
                    model: stringValue(record.model) || this.config.model,
                    directory: stringValue(record.directory) || process.cwd(),
                    agent: stringValue(record.agent),
                    ...(typeof record.planMode === 'boolean' ? { planMode: record.planMode } : {}),
                    started: record.started === true,
                    lastActivity: Number(record.lastActivity) || Date.now(),
                    ...(usage ? { usage } : {}),
                    ...(typeof record.lastError === 'string' && record.lastError ? { lastError: record.lastError } : {}),
                    ...(typeof record.createdAt === 'number' ? { createdAt: record.createdAt } : {}),
                    ...(typeof record.title === 'string' && record.title ? { title: record.title } : {}),
                };
            }
            this.state = { sessions };
        } catch (error) {
            this.logger?.warn?.('dseek state load failed:', errorMessage(error));
        }
    }

    private saveState(): void {
        try {
            mkdirSync(dirname(this.config.statePath), { recursive: true });
            const temporary = `${this.config.statePath}.tmp-${process.pid}`;
            writeFileSync(temporary, JSON.stringify(this.state), 'utf-8');
            renameSync(temporary, this.config.statePath);
        } catch (error) {
            this.logger?.warn?.('dseek state save failed:', errorMessage(error));
        }
    }
}
