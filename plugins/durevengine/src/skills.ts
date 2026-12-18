import { PluginContext } from '@ton-ai/core';
import { DurevcodeComponents, DurevNative, DUREV_VERSION, analyzeDiffTs, bashSecretViolation, childEnv, evaluateRules, expandHome, fullChain, hasShellControl, matchRules, secretPathViolation, suggestPattern, wildcardMatch } from './components';
import { DurevAnalyzeParams, DurevDiffStat, DurevEvent, DurevModelRef, DurevProvider, DurevProviderInfo, DurevReview, DurevSession, DurevcodeConfig } from './types';
import { ChatProvider, MissingChatProviderError, ProviderChatMessage, ProviderChatResponse, ProviderToolCall } from './provider';
import {
    ToolMode,
    ToolTextStreamFilter,
    buildToolProtocolPrompt,
    encodeToolResult,
    parseTextToolCalls,
    resolveToolMode,
} from './tool-protocol';

export type { ChatProvider, ProviderChatMessage, ProviderChatResponse, ProviderToolCall } from './provider';
import {
    ToolRoots,
    editFile,
    extractDesktopAppIntent,
    fetchWeb,
    findDesktopApps,
    findProjectRoot,
    globFiles,
    globPrefix,
    grepFilesAsync,
    isSecretFile,
    launchDesktopApp,
    listDirectory,
    resolveDesktopApp,
    resolveToolPath,
    webSearch,
    writeFileAtomic,
} from './tools';
import type { DesktopAppResolution } from './tools';

export { safeJoin } from './tools';
import { spawn } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { StringDecoder } from 'string_decoder';

const DEFAULT_TIMEOUT_MS = 5000;
const DEFAULT_CHAT_TIMEOUT_MS = 60000;
const BIN_STDERR_CAP = 4000;
const SHELL_TIMEOUT_MS = 30000;
const SHELL_OUTPUT_CAP = 8000;
const SHELL_KILL_GRACE_MS = 2000;
const TRUNCATION_MARKER = '\n[output truncated]';
const MAX_TOOL_HISTORY_CHARS = 20000;

function capToolResult(text: string): string {
    return text.length > MAX_TOOL_HISTORY_CHARS
        ? `${text.slice(0, MAX_TOOL_HISTORY_CHARS)}${TRUNCATION_MARKER}`
        : text;
}

function isSqliteStorePath(store: string): boolean {
    return /\.(?:db|sqlite|sqlite3)$/i.test(store);
}

function unescapeNativeField(value: string): string {
    let out = '';
    for (let i = 0; i < value.length; i += 1) {
        const ch = value[i];
        if (ch !== '\\' || i + 1 >= value.length) {
            out += ch;
            continue;
        }
        const next = value[i + 1];
        if (next === 't') out += '\t';
        else if (next === 'n') out += '\n';
        else if (next === 'r') out += '\r';
        else out += next;
        i += 1;
    }
    return out;
}

function gateFailure(run: { code: number; err: string }): string {
    const detail = run.err.trim();
    if (run.code === 4) return detail || 'denied: permission not granted';
    if (run.code === 3) return detail ? `tool failed: ${detail}` : 'tool failed';
    return detail || `tool-run failed (exit ${run.code})`;
}

function positiveEnv(name: string, fallback: number): number {
    const raw = Number.parseInt(process.env[name] || '', 10);
    return Number.isFinite(raw) && raw > 0 ? raw : fallback;
}
const DEFAULT_MAX_TOKENS = 4096;
const MAX_LIMITED_READ_BYTES = 4 * 1024 * 1024;
const CONTEXT_DEFAULT_LIMIT = 128000;
const CONTEXT_TRIM_RATIO = 0.85;
const CONTEXT_KEEP_USER_TURNS = 4;
const CONTEXT_CHARS_PER_TOKEN = 3;
const CONTEXT_MIN_CHARS = 60000;
const EMPTY_ANSWER_NUDGE = 'Your last response was empty. Reply to the user now with a short answer in the user language. Do not call tools.';
const EMPTY_ANSWER_NUDGES = 2;

function countNewlines(text: string): number {
    let total = 0;
    for (let i = 0; i < text.length; i += 1) {
        if (text.charCodeAt(i) === 10) total += 1;
    }
    return total;
}

function readTextLines(full: string, limit: number, offset = 0): string {
    const start = Number.isFinite(offset) && offset > 0 ? Math.floor(offset) : 0;
    if (!limit) {
        const stat = fs.statSync(full);
        if (stat.size <= MAX_LIMITED_READ_BYTES && start === 0) return fs.readFileSync(full, 'utf8');
        const fd = fs.openSync(full, 'r');
        try {
            const buffer = Buffer.allocUnsafe(MAX_LIMITED_READ_BYTES);
            const read = fs.readSync(fd, buffer, 0, buffer.length, 0);
            const text = buffer.subarray(0, read).toString('utf8');
            const body = start > 0 ? text.split('\n').slice(start).join('\n') : text;
            return stat.size > MAX_LIMITED_READ_BYTES ? `${body}${TRUNCATION_MARKER}` : body;
        } finally {
            fs.closeSync(fd);
        }
    }
    const wanted = limit + start;
    const fd = fs.openSync(full, 'r');
    try {
        const decoder = new StringDecoder('utf8');
        const buffer = Buffer.allocUnsafe(64 * 1024);
        let text = '';
        let lines = 0;
        let bytes = 0;
        for (;;) {
            const read = fs.readSync(fd, buffer, 0, buffer.length, null);
            if (read <= 0) break;
            const chunk = decoder.write(buffer.subarray(0, read));
            text += chunk;
            bytes += read;
            lines += countNewlines(chunk);
            if (lines >= wanted || bytes >= MAX_LIMITED_READ_BYTES) break;
        }
        text += decoder.end();
        return text.split('\n').slice(start, start + limit).join('\n');
    } finally {
        fs.closeSync(fd);
    }
}

interface DeterministicLaunchResult {
    ok: boolean;
    result: string;
    confirmation: string;
}

export const DUREVENGINE_PROVIDERS: readonly DurevProviderInfo[] = [
    { id: 'cloudru', name: 'Cloud.ru' },
    { id: 'gigachat', name: 'GigaChat' },
    { id: 'huggingface', name: 'Hugging Face' },
    { id: 'modelsdev', name: 'Models Dev' },
];

export function extractChatText(data: any): string {
    const choice = data?.choices?.[0];
    const msg = choice?.message || {};
    const direct = msg.content || msg.reasoning_content || choice?.text || choice?.delta?.content || '';
    if (direct) return direct;
    return extractResponsesText(data);
}

export function extractReasoning(data: any): string {
    const choice = data?.choices?.[0];
    const message = choice?.message || choice?.delta || {};
    for (const key of ['reasoning_content', 'reasoningContent', 'reasoning', 'thoughts']) {
        const value = message[key];
        if (typeof value === 'string') {
            if (value.trim()) return value;
            continue;
        }
        if (Array.isArray(value)) {
            const parts = value
                .map((item) => (typeof item === 'string' ? item : typeof item?.text === 'string' ? item.text : ''))
                .filter((item) => item.length > 0);
            if (parts.length > 0) return parts.join('\n');
        }
    }
    for (const key of ['reasoning_content', 'reasoningContent', 'reasoning']) {
        const value = data?.[key];
        if (typeof value === 'string' && value.trim()) return value;
    }
    return '';
}

export function extractResponsesText(data: any): string {
    const out = data?.output;
    if (!Array.isArray(out)) return '';
    const texts: string[] = [];
    for (const item of out) {
        const content = (item as { content?: unknown }).content;
        if (typeof content === 'string') {
            texts.push(content);
            continue;
        }
        if (!Array.isArray(content)) continue;
        for (const part of content) {
            const t = (part as { text?: unknown }).text;
            if (typeof t === 'string' && t) texts.push(t);
        }
    }
    return texts.join('\n');
}

function mcpToolPublicName(server: string, tool: string): string {
    const clean = (value: string): string => String(value || '').replace(/[^A-Za-z0-9_-]/g, '_');
    return `mcp__${clean(server)}__${clean(tool)}`;
}

function parseMcpArguments(schema: Record<string, unknown>, raw: Record<string, string>): Record<string, unknown> {
    const properties = schema && typeof schema.properties === 'object' && !Array.isArray(schema.properties)
        ? schema.properties as Record<string, unknown>
        : {};
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(raw || {})) {
        const prop = properties[key] && typeof properties[key] === 'object' && !Array.isArray(properties[key])
            ? properties[key] as Record<string, unknown>
            : {};
        const type = typeof prop.type === 'string' ? prop.type : '';
        if (type === 'number' || type === 'integer') {
            const parsed = Number(value);
            out[key] = Number.isFinite(parsed) ? parsed : value;
            continue;
        }
        if (type === 'boolean') {
            out[key] = /^(true|1|yes)$/i.test(String(value));
            continue;
        }
        if (type === 'array' || type === 'object') {
            try {
                const parsed: unknown = JSON.parse(String(value));
                if (parsed !== null && typeof parsed === 'object') {
                    out[key] = parsed;
                    continue;
                }
            } catch {
            }
        }
        out[key] = value;
    }
    return out;
}

function mcpResultText(result: { content?: Array<{ type?: string; text?: string }>; isError?: boolean }): string {
    const blocks = Array.isArray(result?.content) ? result.content : [];
    return blocks.map((block) => {
        if (block && block.type === 'text' && typeof block.text === 'string') return block.text;
        try {
            return JSON.stringify(block);
        } catch {
            return String(block);
        }
    }).filter((text) => typeof text === 'string' && text.length > 0).join('\n');
}

export class DurevcodeSkills {
    private context: PluginContext;
    private components: DurevcodeComponents;
    private config: DurevcodeConfig;
    private ready = false;
    private lastModel: string | null = null;
    private agentQueues = new Map<string, QueuedPrompt[]>();
    private agentAbort = new Map<string, AbortController>();
    private injectedUser = new Map<string, string[]>();
    private agentContext = new Map<string, { tokensIn: number; tokensOut: number; turns: number; cost: number }>();
    private agentUsage = new Map<string, { in: number; out: number; reasoning: number; cacheRead: number; cacheWrite: number; at: number }>();
    private questionWaits = new Map<string, { id: string; resolve: (answers: string[][]) => void }>();
    private questionAnswers = new Map<string, string[][]>();
    private providerModels: { name: string; items: Array<{ id: string; name?: string; providerID?: string; limit?: { context?: number } }>; at: number } | null = null;
    private alwaysCache: { key: string; value: Array<{ tool: string; pattern: string; root: string }> } | null = null;
    private subagentSeq = 0;

    constructor(context: PluginContext, components: DurevcodeComponents, config: DurevcodeConfig) {
        this.context = context;
        this.components = components;
        this.config = { timeoutMs: DEFAULT_TIMEOUT_MS, chatTimeoutMs: DEFAULT_CHAT_TIMEOUT_MS, ...config };
    }

    isReady(): boolean {
        return this.ready;
    }

    markReady(): void {
        this.ready = true;
    }

    updateConfig(config: Partial<DurevcodeConfig>): void {
        this.config = { ...this.config, ...config };
    }

    async analyze(params: DurevAnalyzeParams): Promise<DurevDiffStat> {
        const start = Date.now();
        return this.components.requestQueue.add(async () => {
            try {
                let text = params.diffText ?? '';
                if (!text && params.diffPath) {
                    const resolved = path.resolve(params.diffPath);
                    const base = process.cwd();
                    if (resolved !== base && !resolved.startsWith(base + path.sep)) throw new Error('diff path outside workspace');
                    const stat = fs.statSync(resolved);
                    if (stat.size > MAX_LIMITED_READ_BYTES) throw new Error('diff path too large');
                    text = fs.readFileSync(resolved, 'utf8');
                }
                const native = await this.tryNative(text, params.diffPath);
                if (native) {
                    this.components.metrics.recordRequest(Date.now() - start);
                    return native;
                }
                const s = analyzeDiffTs(text);
                const stat: DurevDiffStat = { ...s, engine: 'ts', version: DUREV_VERSION };
                this.components.metrics.recordRequest(Date.now() - start);
                return stat;
            } catch (e) {
                this.components.metrics.recordError(`analyze failed: ${e}`);
                throw e;
            }
        });
    }

    async review(params: DurevAnalyzeParams): Promise<DurevReview> {
        const stat = await this.analyze(params);
        const findings = [];
        if (stat.score >= 80) {
            findings.push({ rule: 'big-diff', severity: 'warn' as const, detail: `score=${stat.score}` });
        }
        if (stat.hunks === 0 && stat.add + stat.del > 0) {
            findings.push({ rule: 'no-hunks', severity: 'info' as const, detail: 'unified without @@' });
        }
        return { stat, findings };
    }

    /**
     * Native permissions/questions/todos are only authoritative for SQLite
     * stores. The flat-file backend can persist sessions and events, but it
     * cannot persist resolved permission decisions, so mixing it with the
     * in-memory fallback silently breaks approvals.
     */
    private nativeDb(): string | null {
        const store = this.config.storePath;
        return store && isSqliteStorePath(store) && !this.config.fallbackOnly ? store : null;
    }

    private providerName(): DurevProvider {
        if (
            this.config.chatProviderName === 'cloudru'
            || this.config.chatProviderName === 'gigachat'
            || this.config.chatProviderName === 'huggingface'
            || this.config.chatProviderName === 'modelsdev'
        ) {
            return this.config.chatProviderName;
        }
        const name = this.config.chatProvider?.name;
        if (name === 'gigachat' || name === 'huggingface' || name === 'modelsdev') return name;
        return 'cloudru';
    }

    private chatProvider(): ChatProvider {
        const provider = this.config.chatProvider;
        if (!provider) throw new MissingChatProviderError(this.providerName());
        return provider;
    }

    private providerModel(model: string): string {
        const prefix = `${this.providerName()}/`;
        const value = model.startsWith(prefix) ? model.slice(prefix.length) : model;
        if (this.providerName() !== 'modelsdev') {
            const hash = value.indexOf('#');
            if (hash > 0) return value.slice(0, hash);
        }
        return value;
    }

    private async providerModelList(
        signal?: AbortSignal,
    ): Promise<Array<{
        id: string;
        name?: string;
        providerID?: string;
        enabled?: boolean;
        variants?: Array<{ id?: string }>;
        cost?: Array<{
            input?: number;
            output?: number;
            cache?: { read?: number; write?: number };
        }> | {
            input?: number;
            output?: number;
            cache?: { read?: number; write?: number };
        };
        limit?: { context?: number };
    }>> {
        const provider = this.chatProvider();
        const name = this.providerName();
        if (this.providerModels && this.providerModels.name === name && Date.now() - this.providerModels.at < 10_000) {
            return this.providerModels.items;
        }
        const items = await provider.models({ signal });
        this.providerModels = { name, items, at: Date.now() };
        return items;
    }

    clearModelCache(): void {
        this.providerModels = null;
    }

    listProviders(): DurevProviderInfo[] {
        return DUREVENGINE_PROVIDERS.map((provider) => ({ ...provider }));
    }

    resolveModel(): DurevModelRef {
        const id = this.config.model || process.env.DUREV_MODEL || this.config.chatProvider?.defaultModel || '';
        return { id, provider: this.providerName(), endpoint: 'chat' };
    }

    async chat(messages: ProviderChatMessage[], opts?: { model?: string; maxTokens?: number; userId?: string; tools?: AgentToolSpec[]; signal?: AbortSignal }): Promise<string> {
        const first = opts?.model || this.resolveModel().id;
        const unique = [first, ...(this.config.fallbackModels || [])].filter(
            (m, i, a): m is string => typeof m === 'string' && a.indexOf(m) === i,
        );
        const chain = unique.length > 0 ? unique : [''];
        let lastError: unknown = null;
        let attempt = 0;
        for (const model of chain) {
            if (opts?.signal?.aborted) throw new Error('aborted');
            if (attempt > 0) {
                const wait = Math.min(800 * attempt + Math.floor(Math.random() * 400), 5000);
                await sleepAbort(wait, opts?.signal);
                if (opts?.signal?.aborted) throw new Error('aborted');
            }
            attempt += 1;
            try {
                const out = await this.chatOnce(messages, model, opts);
                this.lastModel = model;
                return out.text;
            } catch (e) {
                lastError = e;
                if (opts?.signal?.aborted) throw e;
                if (!isRetryableChatError(e)) throw e;
            }
        }
        throw lastError instanceof Error ? lastError : new Error('chat failed on all providers');
    }

    private async chatOnce(
        messages: ProviderChatMessage[],
        model: string,
        opts?: {
            maxTokens?: number;
            userId?: string;
            sessionId?: string;
            tools?: AgentToolSpec[];
            signal?: AbortSignal;
            allowEmpty?: boolean;
            onDelta?: (delta: { text?: string; reasoning?: string }) => void | Promise<void>;
        },
    ): Promise<ChatStep> {
        const provider = this.chatProvider();
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), this.config.chatTimeoutMs ?? DEFAULT_CHAT_TIMEOUT_MS);
        const onAbort = () => controller.abort();
        if (opts?.signal) {
            if (opts.signal.aborted) controller.abort();
            else opts.signal.addEventListener('abort', onAbort, { once: true });
        }
        let response: ProviderChatResponse;
        try {
            response = await provider.chat(messages, {
                model: this.providerModel(model),
                maxTokens: opts?.maxTokens ?? DEFAULT_MAX_TOKENS,
                tools: opts?.tools,
                signal: controller.signal,
                userId: opts?.userId,
                sessionId: opts?.sessionId,
                onDelta: opts?.onDelta,
            });
        } finally {
            clearTimeout(timer);
            if (opts?.signal) opts.signal.removeEventListener('abort', onAbort);
        }
        if (!response.text && !response.reasoning && response.calls.length === 0 && !opts?.allowEmpty) {
            throw new Error('empty provider response');
        }
        return {
            text: String(response.text || ''),
            reasoning: response.reasoning || '',
            calls: response.calls,
            usage: {
                in: Number(response.usage?.in || 0),
                out: Number(response.usage?.out || 0),
                ...(Number(response.usage?.reasoning || 0) > 0
                    ? { reasoning: Number(response.usage?.reasoning) }
                    : {}),
                ...(Number(response.usage?.cacheRead || 0) > 0
                    ? { cacheRead: Number(response.usage?.cacheRead) }
                    : {}),
                ...(Number(response.usage?.cacheWrite || 0) > 0
                    ? { cacheWrite: Number(response.usage?.cacheWrite) }
                    : {}),
            },
            cost: Number(response.cost || 0),
            ...(response.finish ? { finish: String(response.finish) } : {}),
        };
    }

    private async tryNative(text: string, file?: string): Promise<DurevDiffStat | null> {
        if (this.config.fallbackOnly) return null;
        const loader: DurevNative = this.components.native;
        const binary = loader.resolveBinary(this.config.binaryPath);
        if (!binary) return null;
        try {
            const r = await loader.runStat(binary, file ? { file } : { text }, this.config.timeoutMs ?? DEFAULT_TIMEOUT_MS);
            if (!r) return null;
            return { add: r.add, del: r.del, hunks: r.hunks, score: r.score, engine: 'rust', version: r.version };
        } catch (e) {
            this.context.logger.debug(`durev native failed: ${e}`);
            return null;
        }
    }

    async listModels(): Promise<DurevModelRef[]> {
        const items = await this.providerModelList();
        return items.map((m) => ({
            id: m.id,
            provider: this.providerName(),
            ...(m.providerID ? { providerID: m.providerID } : {}),
            endpoint: 'chat' as const,
            ...(m.name ? { name: m.name } : {}),
            ...(typeof m.enabled === 'boolean' ? { enabled: m.enabled } : {}),
            ...(m.variants && m.variants.length > 0 ? { variants: m.variants } : {}),
            ...(m.cost ? { cost: m.cost } : {}),
            ...(m.limit ? { limit: m.limit } : {}),
        }));
    }

    lastAnsweredModel(): string | null {
        return this.lastModel;
    }

    getMetrics() {
        return this.components.metrics.getStats();
    }

    resetMetrics(): void {
        this.components.metrics.reset();
    }

    readUserKey(userId: string, provider: string): string | null {
        const store = this.config.storePath;
        if (!store || !isSqliteStorePath(store) || this.config.fallbackOnly) return null;
        try {
            const { DatabaseSync } = require('node:sqlite') as { DatabaseSync: new (path: string, opts?: Record<string, unknown>) => {
                prepare: (sql: string) => { get: (...args: unknown[]) => { key?: unknown } | undefined };
                close: () => void;
            } };
            const db = new DatabaseSync(store, { readOnly: true });
            try {
                const row = db.prepare('SELECT key FROM auth WHERE user = ? AND provider = ?').get(userId, provider);
                const key = row && typeof row.key === 'string' ? row.key : null;
                return key && key.length > 0 ? key : null;
            } finally {
                db.close();
            }
        } catch {
            return null;
        }
    }

    hasUserKey(userId: string, provider: string): boolean {
        return this.readUserKey(userId, provider) !== null;
    }

    async saveUserKey(userId: string, provider: string, key: string): Promise<boolean> {
        const store = this.config.storePath;
        const binary = this.components.native.resolveBinary(this.config.binaryPath);
        if (!store || !isSqliteStorePath(store) || !binary || this.config.fallbackOnly) return false;
        if (!key || key.length < 8) return false;
        return new Promise((resolve) => {
            let done = false;
            const finish = (v: boolean) => {
                if (done) return;
                done = true;
                resolve(v);
            };
            const timer = setTimeout(() => {
                try { child.kill(); } catch {}
                finish(false);
            }, this.config.timeoutMs ?? DEFAULT_TIMEOUT_MS);
            let child: any;
            try {
                child = spawn(binary, ['auth-set', store, userId, provider, '-'], { stdio: ['pipe', 'pipe', 'pipe'] });
            } catch {
                clearTimeout(timer);
                finish(false);
                return;
            }
            let out = '';
            child.stdout?.on('data', (d: any) => { out += String(d); });
            child.on('error', () => {
                clearTimeout(timer);
                finish(false);
            });
            child.on('close', (code: number) => {
                clearTimeout(timer);
                finish(code === 0 && out.trim() === 'ok');
            });
            try {
                child.stdin?.write(key);
                child.stdin?.end();
            } catch {
                clearTimeout(timer);
                finish(false);
            }
        });
    }

    private runBin(args: string[]): Promise<string | null> {
        const binary = this.components.native.resolveBinary(this.config.binaryPath);
        const store = this.config.storePath;
        if (!binary || !store || this.config.fallbackOnly) return Promise.resolve(null);
        const timeout = this.config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
        return new Promise((resolve) => {
            let done = false;
            const finish = (v: string | null) => {
                if (done) return;
                done = true;
                resolve(v);
            };
            const timer = setTimeout(() => {
                try { child.kill(); } catch {}
                finish(null);
            }, timeout);
            let child: any;
            try {
                child = spawn(binary, args, { stdio: ['ignore', 'pipe', 'pipe'] });
            } catch {
                clearTimeout(timer);
                finish(null);
                return;
            }
            let out = '';
            child.stdout?.on('data', (d: any) => { out += String(d); });
            child.on('error', () => {
                clearTimeout(timer);
                finish(null);
            });
            child.on('close', (code: number) => {
                clearTimeout(timer);
                finish(code === 0 ? out.replace(/[\r\n]+$/, '') : null);
            });
        });
    }

    async createSession(directory: string, model?: string): Promise<DurevSession> {
        const now = Date.now();
        const mdl = model || this.resolveModel().id;
        const store = this.config.storePath;
        if (store) {
            const id = await this.runBin(['session-create', store, directory, mdl]);
            if (id && /^ses_\d+$/.test(id)) {
                return { id, title: '', directory, model: mdl, created: now, updated: now };
            }
        }
        const s = this.components.sessions.create(directory, mdl, now);
        return { id: s.id, title: s.title, directory: s.directory, model: s.model, created: s.created, updated: s.updated };
    }

    async listSessions(): Promise<DurevSession[]> {
        const store = this.config.storePath;
        if (store) {
            const out = await this.runBin(['session-list', store]);
            if (out !== null) {
                return out.split('\n').filter((l) => l.startsWith('ses_')).map((l) => {
                    const parts = l.split('\t');
                    if (parts.length >= 3) {
                        return {
                            id: parts[0] || '',
                            directory: unescapeNativeField(parts[1] || ''),
                            model: unescapeNativeField(parts[2] || ''),
                            title: unescapeNativeField(parts[3] || ''),
                            created: 0,
                            updated: 0,
                        };
                    }
                    const id = l.split(' ')[0] || '';
                    const dir = (l.match(/dir=(\S+)/) || [])[1] || '';
                    const mdl = (l.match(/model=(\S+)/) || [])[1] || '';
                    const title = (l.match(/title=(.*)$/) || [])[1] || '';
                    return { id, title, directory: dir, model: mdl, created: 0, updated: 0 };
                });
            }
        }
        return this.components.sessions.list();
    }

    async appendEvent(session: string, kind: string, text: string): Promise<DurevEvent> {
        const now = Date.now();
        const store = this.config.storePath;
        if (store) {
            const key = await this.runBin(['event-append', store, session, kind, text]);
            if (key && /^ev_\d+$/.test(key)) {
                return { key, kind, text, time: now };
            }
        }
        return this.components.events.append(session, kind, text, now);
    }

    async readEvents(session: string, limit = 0): Promise<DurevEvent[]> {
        const store = this.config.storePath;
        if (store) {
            const out = await this.runBin(['event-read', store, session, String(limit)]);
            if (out !== null) {
                const lines = out.split('\n').filter((l) => l.startsWith('ev_'));
                if (lines.length > 0 || (await this.listSessions()).some((s) => s.id === session)) {
                    return lines.map((l) => {
                        const parts = l.split('\t');
                        const rawTime = Number(parts[2] || 0);
                        return {
                            key: parts[0] || '',
                            kind: parts[1] || '',
                            text: unescapeNativeField(parts[3] || ''),
                            time: Number.isFinite(rawTime) && rawTime > 0 && rawTime < 1e12 ? rawTime * 1000 : rawTime,
                        };
                    });
                }
            }
        }
        return this.components.events.read(session, limit);
    }

    async requestPermission(session: string, action: string, resource: string) {
        const store = this.nativeDb();
        if (store) {
            const out = await this.runBin(['perm-request', store, session, action, resource]);
            if (out && /^per_\d+$/.test(out)) return { id: out, action, resource };
        }
        return this.components.permissions.request(session, action, resource);
    }

    async listPermissions(session: string) {
        const store = this.nativeDb();
        const local = this.components.permissions.list(session);
        if (store) {
            const out = await this.runBin(['perm-list', store, session]);
            if (out !== null) {
                const native = out.split('\n').filter((l) => l.startsWith('per_')).map((l) => {
                    const parts = l.split(' ');
                    return { id: parts[0] || '', action: parts[1] || '', resource: parts.slice(2).join(' ') };
                });
                const seen = new Set<string>();
                const merged: Array<{ id: string; action: string; resource: string }> = [];
                for (const item of [...native, ...local]) {
                    if (seen.has(item.id)) continue;
                    seen.add(item.id);
                    merged.push(item);
                }
                return merged;
            }
        }
        return local;
    }

    async replyPermission(session: string, id: string, decision: 'once' | 'deny'): Promise<boolean> {
        const store = this.nativeDb();
        if (store) {
            const out = await this.runBin(['perm-reply', store, session, id, decision]);
            if (out === 'true') return true;
        }
        // A native reply can legitimately return false when the request was
        // created by the in-memory fallback. Try the local store as a mirror,
        // never as a way to resurrect an already consumed native decision.
        return this.components.permissions.decide(session, id, decision);
    }

    async askQuestion(session: string, question: string, options: string[], multiple = false) {
        const store = this.nativeDb();
        if (store) {
            // A leading \x1f marks the machine format even when there is only
            // one label: a single label may itself contain a comma, so the
            // legacy comma-separated form cannot express it unambiguously.
            const out = await this.runBin(['question-ask', store, session, question, `\x1f${options.join('\x1f')}`, multiple ? '1' : '0']);
            if (out && /^que_\d+$/.test(out)) {
                return { id: out, items: [{ question, options, multiple }] };
            }
        }
        return this.components.questions.ask(session, [{ question, options, multiple }]);
    }

    async listQuestions(session: string) {
        const store = this.nativeDb();
        if (store) {
            const out = await this.runBin(['question-list', store, session]);
            if (out !== null) {
                return out.split('\n').filter((l) => l.startsWith('que_')).map((l) => {
                    const parts = l.split('\t');
                    const id = parts[0] || '';
                    const multiple = parts[1] === '1';
                    const question = unescapeNativeField(parts[2] || '');
                    const options = parts.slice(3).map(unescapeNativeField).filter((s) => s.length > 0);
                    return { id, items: [{ question, options, multiple }] };
                });
            }
        }
        return this.components.questions.list(session);
    }

    async replyQuestion(session: string, id: string, answers: string[][]): Promise<boolean> {
        let replied = this.components.questions.reply(session, id, answers);
        const store = this.nativeDb();
        if (store) {
            const flat = `\x1f${(answers[0] || []).join('\x1f')}`;
            const out = await this.runBin(['question-reply', store, session, id, flat]);
            if (out === 'true') replied = true;
        }
        if (replied) this.resolveQuestionWait(session, id, answers);
        return replied;
    }

    private dropQuestion(session: string, id: string): void {
        this.components.questions.drop(session, id);
        const store = this.nativeDb();
        if (store) void this.runBin(['question-drop', store, session, id]);
    }

    private questionKey(session: string, id: string): string {
        return `${session}:${id}`;
    }

    private resolveQuestionWait(session: string, id: string, answers: string[][]): void {
        const wait = this.questionWaits.get(session);
        if (wait && wait.id === id) {
            this.questionWaits.delete(session);
            wait.resolve(answers);
            return;
        }
        this.questionAnswers.set(this.questionKey(session, id), answers);
        while (this.questionAnswers.size > 500) {
            const oldest = this.questionAnswers.keys().next();
            if (oldest.done) break;
            this.questionAnswers.delete(oldest.value);
        }
    }

    private waitForQuestion(session: string, id: string, signal: AbortSignal, timeoutMs: number): Promise<string[][] | null> {
        return new Promise((resolve) => {
            const key = this.questionKey(session, id);
            const answered = this.questionAnswers.get(key);
            if (answered) {
                this.questionAnswers.delete(key);
                resolve(answered);
                return;
            }
            if (this.questionWaits.has(session)) {
                resolve(null);
                return;
            }
            let timer: ReturnType<typeof setTimeout> | null = null;
            const finish = (value: string[][] | null): void => {
                if (this.questionWaits.get(session)?.id === id) this.questionWaits.delete(session);
                signal.removeEventListener('abort', onAbort);
                if (timer) clearTimeout(timer);
                timer = null;
                resolve(value);
            };
            const onAbort = (): void => finish(null);
            this.questionWaits.set(session, { id, resolve: (answers) => finish(answers) });
            if (signal.aborted) {
                finish(null);
                return;
            }
            signal.addEventListener('abort', onAbort, { once: true });
            timer = setTimeout(() => {
                // Do not leave an unanswerable card in the pending queue.
                this.dropQuestion(session, id);
                finish(null);
            }, Math.max(1, timeoutMs));
            timer.unref?.();
        });
    }

    private pushToolResult(
        history: ProviderChatMessage[],
        step: { text: string; calls: ChatToolCall[] },
        call: ChatToolCall,
        result: string,
        mode: 'native' | 'text' = 'native',
    ): void {
        const content = capToolResult(result);
        if (mode === 'text') {
            history.push({
                role: 'assistant',
                content: `<tool name="${call.name}" id="${call.id}">${JSON.stringify(call.args || {})}</tool>`,
            });
            history.push({ role: 'user', content: encodeToolResult(call, content) });
            return;
        }
        const provider = this.providerName();
        if (provider === 'cloudru' || provider === 'huggingface') {
            if (!history.some((m) => m.role === 'assistant' && m.tool_calls?.some((tc) => tc.id === call.id))) {
                history.push({
                    role: 'assistant',
                    content: step.text || '',
                    tool_calls: step.calls.map((c) => ({ id: c.id, name: c.name, args: c.args })),
                });
            }
            history.push({ role: 'tool', name: call.name, tool_call_id: call.id, content });
        } else if (provider === 'gigachat') {
            if (!history.some((m) => m.role === 'assistant' && m.tool_calls?.some((tc) => tc.id === call.id))) {
                history.push({
                    role: 'assistant',
                    content: step.text || '',
                    tool_calls: step.calls.map((c) => ({ id: c.id, name: c.name, args: c.args })),
                });
            }
            history.push({ role: 'function', name: call.name, content });
        } else {
            history.push({ role: 'user', content: `Tool ${call.name} result:\n${content}` });
        }
    }

    async putTodos(session: string, contents: string[]) {
        const store = this.nativeDb();
        if (store) {
            const out = await this.runBin(['todo-put', store, session, ...contents]);
            if (out !== null && /^\d+$/.test(out)) return this.readTodos(session);
        }
        return this.components.todos.put(session, contents).map((t) => ({ content: t.content, status: t.status, priority: t.priority, position: t.position }));
    }

    async readTodos(session: string) {
        const store = this.nativeDb();
        if (store) {
            const out = await this.runBin(['todo-list', store, session]);
            if (out !== null) {
                const rows = out.split('\n').filter((l) => /^\d+ \[.+\] /.test(l));
                return rows.map((l) => {
                    const m = l.match(/^(\d+) \[(.+)\] (.*)$/);
                    return { content: (m && m[3]) || '', status: (m && m[2]) || '', priority: 'medium', position: Number((m && m[1]) || 0) };
                });
            }
        }
        return this.components.todos.list(session).map((t) => ({ content: t.content, status: t.status, priority: t.priority, position: t.position }));
    }

    async completeTodo(session: string, position: number): Promise<boolean> {
        const store = this.nativeDb();
        if (store) {
            const out = await this.runBin(['todo-done', store, session, String(position)]);
            if (out === 'true') return true;
        }
        return this.components.todos.setDone(session, position);
    }

    private toolRoots(root: string): ToolRoots {
        const primary = path.resolve(root || process.cwd());
        const project = findProjectRoot(primary, process.env.DUREVCODE_WORKSPACE_ROOT);
        return { primary, project: project && path.resolve(project) !== primary ? project : null };
    }

    async checkRules(root: string, tool: string, input: string | string[]): Promise<'allow' | 'ask' | 'deny'> {
        const inputs = (Array.isArray(input) ? input : [input])
            .map((value) => String(value || ''))
            .filter((value) => value.length > 0);
        const primary = inputs[0] || '';
        if (tool === 'bash' && bashSecretViolation(primary)) return 'deny';
        const secret = secretPathViolation(tool, primary);
        if (secret) return 'deny';
        const home = process.env.HOME || '';
        const always = await this.listAlwaysRules(root);
        const verdict = matchRules(fullChain(root, always), tool, inputs, home);
        if (tool === 'bash' && verdict === 'allow' && hasShellControl(primary)) return 'ask';
        return verdict || 'ask';
    }

    suggestPattern(tool: string, input: string): string {
        return suggestPattern(tool, input);
    }

    async addAlwaysRule(tool: string, pattern: string, root = ''): Promise<boolean> {
        this.alwaysCache = null;
        const cleanRoot = root.replace(/\/$/, '');
        const store = this.config.storePath;
        if (store && isSqliteStorePath(store) && !this.config.fallbackOnly) {
            const out = await this.runBin(['always-add', store, tool, pattern, cleanRoot]);
            if (out !== null) {
                this.components.always.add(tool, pattern, cleanRoot);
                return true;
            }
        }
        this.components.always.add(tool, pattern, cleanRoot);
        return true;
    }

    async listAlwaysRules(root = ''): Promise<Array<{ tool: string; pattern: string }>> {
        const store = this.config.storePath;
        const cleanRoot = root.replace(/\/$/, '');
        if (store && isSqliteStorePath(store) && !this.config.fallbackOnly) {
            const stampFor = (file: string): string => {
                try {
                    const stat = fs.statSync(file);
                    return `${stat.mtimeMs}:${stat.size}`;
                } catch {
                    return 'missing';
                }
            };
            const stamp = `${stampFor(store)}|${stampFor(`${store}-wal`)}`;
            const key = `${store}|${stamp}`;
            if (this.alwaysCache && this.alwaysCache.key === key) {
                return this.alwaysCache.value
                    .filter((r) => r.root === '' || r.root === cleanRoot)
                    .map((r) => ({ tool: r.tool, pattern: r.pattern }));
            }
            const out = await this.runBin(['always-list', store]);
            if (out !== null) {
                const rows = out.split('\n').filter((l) => l.trim().length > 0);
                const value = rows
                    .map((l) => {
                        const parts = l.split('\t');
                        return { tool: parts[0] || '', pattern: parts[1] || '', root: parts[2] || '' };
                    })
                    .filter((r) => r.tool && r.pattern);
                this.alwaysCache = { key, value };
                return value
                    .filter((r) => r.root === '' || r.root === cleanRoot)
                    .map((r) => ({ tool: r.tool, pattern: r.pattern }));
            }
        }
        return this.components.always.listFor(cleanRoot).map((r) => ({ tool: r.tool, pattern: r.pattern }));
    }

    async removeAlwaysRule(tool: string, pattern: string, root = ''): Promise<boolean> {
        this.alwaysCache = null;
        const cleanRoot = root.replace(/\/$/, '');
        const store = this.config.storePath;
        if (store && isSqliteStorePath(store) && !this.config.fallbackOnly) {
            const out = await this.runBin(['always-del', store, tool, pattern, cleanRoot]);
            if (out === 'true' || out === 'false') {
                this.components.always.remove(tool, pattern, cleanRoot);
                return out === 'true';
            }
        }
        return this.components.always.remove(tool, pattern, cleanRoot);
    }

    async runToolLocal(root: string, kind: 'read' | 'write', args: string[]): Promise<{ output: string; engine: string }> {
        const r = await this.runToolTs(this.toolRoots(root), [kind, ...args]);
        return { output: r.output, engine: 'ts' };
    }

    runAgent(session: string, prompt: string, opts: AgentRunOpts): Promise<AgentResult> {
        const parent = opts.parentSignal;
        if (parent?.aborted) return Promise.reject(new Error('aborted'));
        return new Promise((resolve, reject) => {
            let settled = false;
            const onAbort = () => this.interrupt(session);
            parent?.addEventListener('abort', onAbort, { once: true });
            const finish = <T>(fn: (value: T) => void) => (value: T): void => {
                if (settled) return;
                settled = true;
                parent?.removeEventListener('abort', onAbort);
                fn(value);
            };
            const arr = this.agentQueues.get(session) || [];
            arr.push({ prompt, opts, resolve: finish(resolve), reject: finish(reject) });
            this.agentQueues.set(session, arr);
            void this.pumpAgent(session);
        });
    }

    injectUserMessage(session: string, text: string): boolean {
        if (!this.agentAbort.has(session)) return false;
        const clean = String(text || '').trim();
        if (!clean) return false;
        const list = this.injectedUser.get(session) || [];
        list.push(clean);
        this.injectedUser.set(session, list);
        return true;
    }

    takeInjectedUser(session: string): string[] {
        const list = this.injectedUser.get(session);
        if (!list || list.length === 0) return [];
        this.injectedUser.delete(session);
        return list;
    }

    private requeueInjectedUser(session: string, texts: string[]): void {
        if (texts.length === 0) return;
        const list = this.injectedUser.get(session) || [];
        this.injectedUser.set(session, [...texts, ...list]);
    }

    interrupt(session: string): boolean {
        const c = this.agentAbort.get(session);
        if (c) c.abort();
        const arr = this.agentQueues.get(session) || [];
        const n = arr.length;
        for (const q of arr) {
            q.reject(new Error('interrupted'));
        }
        this.injectedUser.delete(session);
        this.agentQueues.delete(session);
        for (const key of this.questionAnswers.keys()) {
            if (key.startsWith(`${session}:`)) this.questionAnswers.delete(key);
        }
        return !!c || n > 0;
    }

    agentBusy(session: string): boolean {
        return this.agentAbort.has(session) || (this.agentQueues.get(session) || []).length > 0;
    }

    getAgentContext(session: string): { tokensIn: number; tokensOut: number; turns: number; cost: number } {
        const c = this.agentContext.get(session);
        if (!c) return { tokensIn: 0, tokensOut: 0, turns: 0, cost: 0 };
        return { ...c };
    }

    getLastUsage(session: string): { in: number; out: number; reasoning: number; cacheRead: number; cacheWrite: number; at: number } | null {
        const usage = this.agentUsage.get(session);
        return usage ? { ...usage } : null;
    }

    async modelContextLimit(model: string): Promise<number | null> {
        const ref = String(model || '').trim();
        if (!ref) return null;
        let items: Array<{ id: string; name?: string; limit?: { context?: number } }> = [];
        try {
            items = await this.providerModelList();
        } catch {
            return null;
        }
        const bare = ref.includes('/') ? ref.slice(ref.lastIndexOf('/') + 1) : ref;
        const match = items.find((item) => item.id === ref)
            ?? items.find((item) => item.id === bare)
            ?? items.find((item) => item.id.endsWith(`/${bare}`));
        const context = match?.limit?.context;
        return typeof context === 'number' && context > 0 ? context : null;
    }

    private async pumpAgent(session: string): Promise<void> {
        if (this.agentAbort.has(session)) return;
        const arr = this.agentQueues.get(session) || [];
        const job = arr.shift();
        if (!job) return;
        const ctrl = new AbortController();
        this.agentAbort.set(session, ctrl);
        try {
            const result = await this.runTurns(session, job.prompt, job.opts, ctrl.signal);
            job.resolve(result);
        } catch (e) {
            job.reject(e);
        } finally {
            this.agentAbort.delete(session);
            const rest = this.agentQueues.get(session) || [];
            if (rest.length > 0) void this.pumpAgent(session);
            else this.agentQueues.delete(session);
        }
    }

    private launchIntentApp(prompt: string): DesktopAppResolution | null {
        const rawApp = extractDesktopAppIntent(prompt);
        if (!rawApp) return null;
        return resolveDesktopApp(rawApp, { minScore: 900 });
    }

    private launchConfirmation(prompt: string, app: DesktopAppResolution, result: string): string {
        const russian = /[\u0400-\u04ff]/.test(prompt || '');
        const via = /via (\S+)/.exec(result)?.[1] || '';
        const pid = /\(pid (\d+)\)/i.exec(result)?.[1] || '';
        const details = [via ? `(${via})` : '', pid ? `— PID ${pid}` : ''].filter(Boolean).join(' ');
        return russian
            ? `Готово: ${app.name} запущен${details ? ` ${details}` : ''}.`
            : `Done: ${app.name} launched${details ? ` ${details}` : ''}.`;
    }

    private async runDeterministicLaunch(
        session: string,
        prompt: string,
        opts: AgentRunOpts,
        history: ProviderChatMessage[],
        tools: AgentToolSpec[],
        textMode: boolean,
        signal: AbortSignal,
    ): Promise<DeterministicLaunchResult | null> {
        const app = this.launchIntentApp(prompt);
        if (!app || !tools.some((tool) => tool.name === 'launch_app')) return null;
        const call: ChatToolCall = {
            id: `intent-launch-${Date.now()}`,
            name: 'launch_app',
            args: { name: app.id },
        };
        const summary = `launch ${app.name}`;
        opts.onEvent?.({ kind: 'tool', tool: call.name, status: 'running', summary, output: '' });
        const result = await this.runApprovedTool(session, opts, call, signal, {
            resolvedApp: app,
        });
        opts.onEvent?.({ kind: 'tool', tool: call.name, status: 'completed', summary, output: result.slice(0, 2000) });
        this.pushToolResult(history, { text: '', calls: [call] }, call, result, textMode ? 'text' : 'native');
        history.push({
            role: 'user',
            content: `DurevEngine already performed this launch with result: ${result}. Do not call launch_app again. Answer with one short sentence in the user's language and no tools.`,
        });
        const ok = !/^(denied|approval unavailable|unknown tool|error|launch_app error)/i.test(result.trim());
        return { ok, result, confirmation: this.launchConfirmation(prompt, app, result) };
    }

    private async runTurns(session: string, prompt: string, opts: AgentRunOpts, signal: AbortSignal): Promise<AgentResult> {
        const model = opts.model || this.resolveModel().id;
        const mcpTools = await this.mcpToolCatalog();
        const allowed = new Set<string>([...(opts.tools || ['read', 'write', 'bash']), ...mcpTools.map((tool) => tool.name)]);
        const tools: AgentToolSpec[] = [...AGENT_TOOLS, ...mcpTools].filter((t) => allowed.has(t.name));
        const maxTurns = opts.maxTurns || 8;
        const contextLimit = opts.contextLimit && opts.contextLimit > 0
            ? opts.contextLimit
            : this.config.contextLimit && this.config.contextLimit > 0
                ? this.config.contextLimit
                : CONTEXT_DEFAULT_LIMIT;
        const historyBudget = Math.max(CONTEXT_MIN_CHARS, contextLimit * CONTEXT_CHARS_PER_TOKEN);
        let providerNativeTools: boolean | undefined;
        try {
            providerNativeTools = this.chatProvider().nativeTools;
        } catch {
        }
        const configuredMode = opts.toolMode ?? this.config.toolMode;
        const mode = resolveToolMode(configuredMode, providerNativeTools);
        const textMode = mode === 'text';
        const roots = this.toolRoots(opts.root);
        const history: ProviderChatMessage[] = opts.history
            ? opts.history.map((m) => ({ role: m.role as ProviderChatMessage['role'], content: m.content, name: m.name, tool_call_id: m.tool_call_id, tool_calls: m.tool_calls }))
            : [{ role: 'user', content: prompt }];
        if (tools.length > 0) {
            const existingSystem = history.find((m) => m.role === 'system');
            if (!existingSystem) {
                history.unshift({ role: 'system', content: buildAgentSystemPrompt(opts.root, tools, textMode ? 'text' : 'native', roots.project) });
            } else if (textMode && !existingSystem.content.includes('TOOL CALLING')) {
                existingSystem.content += `\n${buildToolProtocolPrompt(tools)}`;
            }
        }
        let turns = 0;
        let tokensIn = 0;
        let tokensOut = 0;
        let tokensReasoning = 0;
        let cost = 0;
        let text = '';
        const injected: string[] = [];
        let pendingVerification = false;
        let verificationNudged = false;
        let contextTokens = 0;
        let lastStepUsage = { in: 0, out: 0, cacheRead: 0, cacheWrite: 0, cost: 0 };
        const emitStep = (finish: string): void => {
            opts.onEvent?.({
                kind: 'step',
                tokensIn: lastStepUsage.in,
                tokensOut: lastStepUsage.out,
                cost: lastStepUsage.cost,
                finish,
            });
        };
        const deterministicLaunch = await this.runDeterministicLaunch(
            session, prompt, opts, history, tools, textMode, signal,
        );
        for (let i = 0; i < maxTurns; i++) {
            if (signal.aborted) return { text, turns, tokensIn, tokensOut, tokensReasoning, cost, interrupted: true, injected };
            const incoming = this.takeInjectedUser(session);
            for (const message of incoming) {
                injected.push(message);
                history.push({ role: 'user', content: message });
                opts.onEvent?.({ kind: 'user', text: message });
            }
            if (this.trimContextHistory(history, contextLimit, historyBudget, contextTokens)) {
                contextTokens = 0;
            }
            turns += 1;
            let streamedText = '';
            let streamedReasoning = '';
            const textFilter = textMode ? new ToolTextStreamFilter() : null;
            let step: { text: string; reasoning: string; calls: ChatToolCall[]; usage: { in: number; out: number; reasoning?: number; cacheRead?: number; cacheWrite?: number }; cost: number; finish?: string };
            let emptyTurns = 0;
            for (;;) {
                try {
                    step = await this.chatOnce(history, model, {
                        userId: opts.userId,
                        sessionId: session,
                        tools: textMode ? undefined : tools,
                        signal,
                        allowEmpty: !!deterministicLaunch?.ok,
                        onDelta: (delta) => {
                            if (delta.reasoning) {
                                streamedReasoning += delta.reasoning;
                                opts.onEvent?.({ kind: 'reasoning', text: delta.reasoning });
                            }
                            if (delta.text) {
                                if (textFilter) {
                                    const visible = textFilter.push(delta.text);
                                    if (visible.reasoning) {
                                        streamedReasoning += visible.reasoning;
                                        opts.onEvent?.({ kind: 'reasoning', text: visible.reasoning });
                                    }
                                    if (visible.text) {
                                        streamedText += visible.text;
                                        opts.onEvent?.({ kind: 'text', text: visible.text });
                                    }
                                } else {
                                    streamedText += delta.text;
                                    opts.onEvent?.({ kind: 'text', text: delta.text });
                                }
                            }
                        },
                    });
                    lastStepUsage = {
                        in: step.usage.in,
                        out: step.usage.out,
                        cacheRead: Number(step.usage.cacheRead || 0),
                        cacheWrite: Number(step.usage.cacheWrite || 0),
                        cost: step.cost,
                    };
                    break;
                } catch (e) {
                    if (signal.aborted) return { text, turns, tokensIn, tokensOut, tokensReasoning, cost, interrupted: true, injected };
                    const message = e instanceof Error ? e.message : String(e);
                    if (!/empty provider response/i.test(message)) throw e;
                    if (emptyTurns >= EMPTY_ANSWER_NUDGES) {
                        step = { text: '', reasoning: '', calls: [], usage: { in: 0, out: 0 }, cost: 0 };
                        lastStepUsage = { in: 0, out: 0, cacheRead: 0, cacheWrite: 0, cost: 0 };
                        text = '';
                        break;
                    }
                    emptyTurns += 1;
                    history.push({ role: 'user', content: EMPTY_ANSWER_NUDGE });
                }
            }
            const parsed = configuredMode === 'native' || providerNativeTools === true
                ? null
                : parseTextToolCalls(step.text, tools.map((t) => t.name));
            const effectiveText = parsed ? parsed.text : step.text;
            const effectiveReasoning = step.reasoning || parsed?.reasoning || '';
            const calls = step.calls.length > 0 ? step.calls : parsed?.calls || [];
            tokensIn += step.usage.in;
            tokensOut += step.usage.out;
            tokensReasoning += Number(step.usage.reasoning || 0);
            cost += step.cost;
            contextTokens = step.usage.in;
            this.bumpContext(session, step.usage.in, step.usage.out, step.cost);
            this.agentUsage.set(session, {
                in: step.usage.in,
                out: step.usage.out,
                reasoning: Number(step.usage.reasoning || 0),
                cacheRead: Number(step.usage.cacheRead || 0),
                cacheWrite: Number(step.usage.cacheWrite || 0),
                at: Date.now(),
            });
            const emittedReasoning = streamedReasoning.trim();
            if (effectiveReasoning && (!emittedReasoning || effectiveReasoning.startsWith(emittedReasoning))) {
                const tail = effectiveReasoning.slice(emittedReasoning.length);
                if (tail) opts.onEvent?.({ kind: 'reasoning', text: tail });
            }
            if (effectiveText) {
                text = effectiveText;
                const emittedText = streamedText.trim();
                if (!emittedText || effectiveText.startsWith(emittedText)) {
                    const tail = effectiveText.slice(emittedText.length);
                    if (tail) opts.onEvent?.({ kind: 'text', text: tail });
                }
            }
            await this.appendAgentEvent(session, turns, effectiveText, calls);
            const stepFinish = (step.finish || '').trim().toLowerCase();
            if (stepFinish && stepFinish !== 'stop' && stepFinish !== 'tool-calls') {
                emitStep(stepFinish);
                return { text: effectiveText || text, turns, tokensIn, tokensOut, tokensReasoning, cost, interrupted: false, injected };
            }
            if (calls.length === 0) {
                const late = this.takeInjectedUser(session);
                if (late.length > 0) {
                    if (i + 1 < maxTurns) {
                        this.requeueInjectedUser(session, late);
                        emitStep('tool-calls');
                        continue;
                    }
                    this.requeueInjectedUser(session, late);
                }
                if (pendingVerification && !verificationNudged && i + 1 < maxTurns) {
                    verificationNudged = true;
                    history.push({
                        role: 'user',
                        content: 'VERIFICATION REQUIRED: call read or bash now to confirm the file change before answering.',
                    });
                    emitStep('tool-calls');
                    continue;
                }
                const modelText = effectiveText.trim() === '(empty)' ? '' : effectiveText;
                if (modelText) {
                    text = modelText;
                } else if (deterministicLaunch?.ok) {
                    text = deterministicLaunch.confirmation;
                    opts.onEvent?.({ kind: 'text', text });
                }
                emitStep('stop');
                return { text, turns, tokensIn, tokensOut, tokensReasoning, cost, interrupted: false, injected };
            }
            let waitingFor: { id: string; call: ChatToolCall } | null = null;
            for (const call of calls) {
                if (signal.aborted) return { text, turns, tokensIn, tokensOut, tokensReasoning, cost, interrupted: true, injected };
                const summary = toolCallSummary(call);
                opts.onEvent?.({ kind: 'tool', tool: call.name, status: 'running', summary, output: '' });
                const result = deterministicLaunch?.ok && call.name === 'launch_app'
                    ? 'launch_app already completed for this request'
                    : await this.runApprovedTool(session, opts, call, signal);
                const questionId = call.name === 'question' ? /^question sent \((que_\d+)\)/.exec(result)?.[1] ?? null : null;
                if (questionId) {
                    opts.onEvent?.({ kind: 'tool', tool: call.name, status: 'completed', summary, output: result.slice(0, 2000) });
                    waitingFor = { id: questionId, call };
                    continue;
                }
                opts.onEvent?.({ kind: 'tool', tool: call.name, status: 'completed', summary, output: result.slice(0, 2000) });
                const succeeded = !/^(denied|approval unavailable|unknown tool|error)/i.test(result.trim());
                if (succeeded && (call.name === 'write' || call.name === 'edit')) pendingVerification = true;
                if (succeeded && pendingVerification && (call.name === 'read' || call.name === 'bash')) pendingVerification = false;
                this.pushToolResult(history, step, call, result, textMode ? 'text' : 'native');
            }
            if (waitingFor) {
                emitStep('tool-calls');
                const answers = await this.waitForQuestion(
                    session,
                    waitingFor.id,
                    signal,
                    opts.questionTimeoutMs ?? this.config.questionTimeoutMs ?? 120000,
                );
                if (signal.aborted || answers === null) {
                    return { text, turns, tokensIn, tokensOut, tokensReasoning, cost, interrupted: true, injected };
                }
                const answerText = answers.map((choice) => choice.join(', ')).join('; ');
                this.pushToolResult(history, step, waitingFor.call, `User answered: ${answerText}`, textMode ? 'text' : 'native');
            } else if (!textMode) {
                history.push({ role: 'user', content: 'Continue with the results above.' });
                emitStep('tool-calls');
            } else {
                emitStep('tool-calls');
            }
        }
        emitStep('max-turns');
        return {
            text: text || (deterministicLaunch?.ok ? deterministicLaunch.confirmation : ''),
            turns,
            tokensIn,
            tokensOut,
            tokensReasoning,
            cost,
            interrupted: false,
            injected,
        };
    }

    private sessionVerdict(opts: AgentRunOpts, action: string, resources: string | string[]): 'allow' | 'ask' | 'deny' | null {
        const inputs = Array.isArray(resources) ? resources : [resources];
        const primary = inputs[0] || '';
        const normalize = (permission: string): string => {
            const value = String(permission || '').toLowerCase();
            if (value === 'edit' || value === 'write' || value === 'patch') return action === 'write' ? 'write' : value;
            if (value === 'external_directory') return 'external';
            return value;
        };
        const home = process.env.HOME || '';
        let verdict: 'allow' | 'ask' | 'deny' | null = null;
        const apply = (permission: string, pattern: string, effect: string): void => {
            const tool = normalize(permission);
            if (tool !== '*' && tool !== action) return;
            const expanded = expandHome(String(pattern || ''), home);
            if (!inputs.some((input) => wildcardMatch(expanded, input))) return;
            const value = String(effect || '').toLowerCase();
            if (value === 'allow' || value === 'deny' || value === 'ask') verdict = value;
        };
        for (const permission of opts.agentPermissions || []) {
            apply(permission.action, permission.resource, permission.effect);
        }
        for (const rule of opts.agentRules || []) {
            apply(rule.permission, rule.pattern, rule.action);
        }
        if (action === 'bash' && verdict === 'allow' && hasShellControl(primary)) return 'ask';
        return verdict;
    }

    private async authorize(
        session: string,
        opts: AgentRunOpts,
        action: string,
        resources: string | string[],
        signal: AbortSignal,
    ): Promise<true | string> {
        const inputs = Array.isArray(resources) ? resources : [resources];
        const primary = inputs[0] || '';
        const pre = await this.checkRules(opts.root, action, inputs);
        if (pre === 'deny') return bashSecretViolation(primary) || 'denied by policy';
        const sessionVerdict = this.sessionVerdict(opts, action, inputs);
        if (sessionVerdict === 'deny') return 'denied by session policy';
        if (sessionVerdict === 'allow') return true;
        if (pre === 'allow') return true;
        const approvalSession = opts.approvalSession || session;
        const req = await this.requestToolApproval(approvalSession, action, primary);
        if (!req) return 'approval unavailable';
        const decision = await this.awaitApproval(approvalSession, req.id, opts, signal);
        return decision === 'once' ? true : 'denied by user';
    }

    private externalPathForCall(roots: ToolRoots, call: ChatToolCall): string | null {
        const args = call.args;
        switch (call.name) {
            case 'read':
            case 'write':
            case 'edit':
            case 'list': {
                const resolved = resolveToolPath(roots, args.path || '', { forWrite: call.name === 'write' });
                return resolved && resolved.outsidePrimary && !resolved.fromProject ? resolved.real : null;
            }
            case 'glob':
            case 'grep': {
                const pattern = call.name === 'glob' ? args.pattern || '' : args.glob || '';
                const resolved = resolveToolPath(roots, globPrefix(pattern) || '.');
                return resolved && resolved.outsidePrimary && !resolved.fromProject ? resolved.real : null;
            }
            default:
                return null;
        }
    }

    private async mcpToolCatalog(): Promise<Array<AgentToolSpec & { server: string; rawName: string }>> {
        const hub = this.context.mcpHub;
        if (!hub || typeof hub.listTools !== 'function') return [];
        try {
            const tools = await hub.listTools();
            return tools.map((tool) => {
                const schema = tool.inputSchema && typeof tool.inputSchema === 'object' && !Array.isArray(tool.inputSchema)
                    ? JSON.parse(JSON.stringify(tool.inputSchema)) as Record<string, unknown>
                    : { type: 'object', properties: {}, additionalProperties: false };
                return {
                    name: mcpToolPublicName(tool.server, tool.name),
                    description: `${tool.description || tool.name} (MCP server ${tool.server})`,
                    parameters: schema,
                    server: tool.server,
                    rawName: tool.name,
                };
            });
        } catch {
            return [];
        }
    }

    private async executeMcpTool(
        tool: AgentToolSpec & { server: string; rawName: string },
        call: ChatToolCall,
    ): Promise<string> {
        const hub = this.context.mcpHub;
        if (!hub || typeof hub.callTool !== 'function') return 'error: MCP hub is unavailable';
        try {
            const args = parseMcpArguments(tool.parameters, call.args || {});
            const result = await hub.callTool(tool.server, tool.rawName, args);
            const text = mcpResultText(result);
            if (result && result.isError) return `error: ${text || 'MCP tool failed'}`;
            return text || '(empty MCP result)';
        } catch (error) {
            return `error: ${error instanceof Error ? error.message : String(error)}`;
        }
    }

    private async runApprovedTool(
        session: string,
        opts: AgentRunOpts,
        call: ChatToolCall,
        signal: AbortSignal,
        launchOptions: { skipPermission?: boolean; resolvedApp?: DesktopAppResolution } = {},
    ): Promise<string> {
        if (call.name.startsWith('mcp__')) {
            const mcpTool = (await this.mcpToolCatalog()).find((tool) => tool.name === call.name);
            if (mcpTool) return await this.executeMcpTool(mcpTool, call);
        }
        const rule = toolRuleFor(call.name);
        if (!rule && call.name !== 'question' && call.name !== 'task') {
            return `unknown tool: ${call.name}`;
        }
        const roots = this.toolRoots(opts.root);
        if (rule) {
            const rawResource = String(call.args[rule.resourceArg] || call.name);
            let resource = rawResource;
            if (call.name === 'launch_app') {
                const app = launchOptions.resolvedApp || resolveDesktopApp(resource);
                if (!app) return `launch_app error: unsupported app "${resource}"`;
                resource = app.id;
                call.args.name = app.id;
            }
            let resources: string | string[] = resource;
            if (call.name === 'read' || call.name === 'write' || call.name === 'edit' || call.name === 'list') {
                const resolved = resolveToolPath(roots, String(call.args.path || ''), { forWrite: call.name === 'write' });
                if (resolved && resolved.real !== rawResource) resources = [resolved.real, rawResource];
            }
            if (!launchOptions.skipPermission) {
                const allowed = await this.authorize(session, opts, rule.action, resources, signal);
                if (allowed !== true) return allowed;
            }
        }
        const outside = this.externalPathForCall(roots, call);
        if (outside) {
            const allowed = await this.authorize(session, opts, 'external', outside, signal);
            if (allowed !== true) return allowed;
        }
        return this.executeTool(roots, call, session, signal, opts, launchOptions);
    }

    private async executeTool(
        roots: ToolRoots,
        call: ChatToolCall,
        session = '',
        signal?: AbortSignal,
        opts?: AgentRunOpts,
        launchOptions: { skipPermission?: boolean; resolvedApp?: DesktopAppResolution } = {},
    ): Promise<string> {
        try {
            const args = call.args;
            switch (call.name) {
                case 'read': {
                    const limit = toolLimit(args.limit, 200, 2000);
                    const offset = toolLimit(args.offset, 0, 1_000_000);
                    const r = await this.runToolTs(roots, ['read', args.path || '', String(limit), String(offset)], true);
                    return r.output;
                }
                case 'write': {
                    const r = await this.runToolTs(roots, ['write', args.path || '', args.content || ''], true);
                    return `written ${r.output} bytes`;
                }
                case 'edit':
                    return editFile(roots, args.path || '', args.old || '', args.new || '', /^(1|true|yes)$/i.test(args.all || ''), true);
                case 'list':
                    return listDirectory(roots, args.path || '.', toolLimit(args.limit, 300, 1000), true);
                case 'glob':
                    return globFiles(roots, args.pattern || '', toolLimit(args.limit, 200, 1000));
                case 'grep':
                    return await grepFilesAsync(roots, args.query || '', args.glob || '', toolLimit(args.limit, 200, 1000));
                case 'bash':
                    return await this.runShell(roots.primary, args.cmd || '', signal);
                case 'find_app': {
                    const matches = findDesktopApps(String(args.query || ''), {}, toolLimit(args.limit, 8, 20));
                    if (matches.length === 0) return `find_app: no installed application matches "${args.query || ''}"`;
                    return matches.map((app) => `${app.id} | ${app.name} | ${app.command}`).join('\n');
                }
                case 'launch_app':
                    return await launchDesktopApp(String(args.name || ''), { resolved: launchOptions.resolvedApp });
                case 'webfetch':
                    return await fetchWeb(args.url || '', toolLimit(args.limit, 8000, 40000), this.config.chatTimeoutMs ?? DEFAULT_CHAT_TIMEOUT_MS, signal);
                case 'websearch':
                    return await webSearch(args.query || '', toolLimit(args.limit, 8, 20), this.config.chatTimeoutMs ?? DEFAULT_CHAT_TIMEOUT_MS, signal, this.config.searchEndpoints);
                case 'question': {
                    if (!session) return 'question tool unavailable in this context';
                    const raw = args.options;
                    const options = Array.isArray(raw)
                        ? raw.map(String)
                        : String(raw || '').split(/[\n,]+/).map((s) => s.trim()).filter(Boolean);
                    if (options.length === 0) return 'question tool error: no options';
                    const asked = await this.askQuestion(session, args.question || '', options, /^(1|true|yes)$/i.test(args.multiple || ''));
                    return `question sent (${asked.id}). The user's answer will arrive as the next user message.`;
                }
                case 'task': {
                    if (!session) return 'task tool unavailable in this context';
                    const task = args.task || '';
                    if (!task) return 'task tool error: empty task';
                    this.subagentSeq += 1;
                    const subSession = `${session}_sub_${this.subagentSeq}`;
                    const result = await this.runAgent(subSession, task, {
                        root: roots.primary,
                        model: args.model || undefined,
                        userId: opts?.userId,
                        toolMode: opts?.toolMode,
                        tools: AGENT_TOOLS.filter((t) => t.name !== 'task' && t.name !== 'question').map((t) => t.name),
                        maxTurns: 3,
                        parentSignal: signal,
                        approvalSession: session,
                        agent: opts?.agent,
                        agentRules: opts?.agentRules,
                        agentPermissions: opts?.agentPermissions,
                        questionTimeoutMs: opts?.questionTimeoutMs,
                        onEvent: (event) => {
                            if (event.kind === 'tool') opts?.onEvent?.(event);
                        },
                    });
                    return result.text || '(subagent returned no text)';
                }
                default:
                    return `unknown tool: ${call.name}`;
            }
        } catch (e) {
            return `tool error: ${e instanceof Error ? e.message : String(e)}`;
        }
    }

    private async requestToolApproval(session: string, action: string, resource: string): Promise<{ id: string } | null> {
        const store = this.config.storePath;
        if (store && !this.config.fallbackOnly) {
            const out = await this.runBin(['perm-request', store, session, action, resource]);
            if (out && /^per_\d+$/.test(out)) return { id: out };
        }
        return { id: this.components.permissions.request(session, action, resource).id };
    }

    private cancelApproval(session: string, permId: string): void {
        this.components.permissions.reply(session, permId);
        const store = this.nativeDb();
        if (store) void this.runBin(['perm-drop', store, session, permId]);
    }

    private async awaitApproval(
        session: string,
        permId: string,
        opts: AgentRunOpts,
        signal: AbortSignal,
    ): Promise<'once' | 'deny' | null> {
        const timeout = opts.approvalTimeoutMs ?? 120000;
        const start = Date.now();
        for (;;) {
            if (signal.aborted) {
                this.cancelApproval(session, permId);
                return null;
            }
            const gone = await this.permGone(session, permId);
            if (gone) return this.readDecision(permId);
            if (Date.now() - start > timeout) {
                this.cancelApproval(session, permId);
                return null;
            }
            await new Promise((r) => setTimeout(r, 400));
        }
    }

    private async permGone(session: string, permId: string): Promise<boolean> {
        try {
            const list = await this.listPermissions(session);
            return !list.some((p) => p.id === permId);
        } catch {
            return false;
        }
    }

    private readDecision(permId: string): 'once' | 'deny' | null {
        const store = this.nativeDb();
        if (store) {
            try {
                const { DatabaseSync } = require('node:sqlite') as { DatabaseSync: new (path: string, opts?: Record<string, unknown>) => {
                    prepare: (sql: string) => { get: (...args: unknown[]) => { decision?: unknown } | undefined };
                    close: () => void;
                } };
                const db = new DatabaseSync(store);
                try {
                    // Consume atomically. A separate SELECT + DELETE left a
                    // window where two approval waiters could observe the same
                    // decision.
                    const row = db.prepare('DELETE FROM resolved_perms WHERE id = ? RETURNING decision').get(permId);
                    const d = row && typeof row.decision === 'string' ? row.decision : null;
                    if (d === 'once' || d === 'allow') return 'once';
                    if (d === 'deny' || d === 'reject') return 'deny';
                } finally {
                    try {
                        db.close();
                    } catch {
                    }
                }
            } catch {
            }
        }
        // The request may have been created by the in-memory fallback while a
        // native store was configured but temporarily unavailable.
        return this.components.permissions.consume(permId);
    }

    private bumpContext(session: string, tokensIn: number, tokensOut: number, cost: number): void {
        const c = this.agentContext.get(session) || { tokensIn: 0, tokensOut: 0, turns: 0, cost: 0 };
        c.tokensIn += tokensIn;
        c.tokensOut += tokensOut;
        c.turns += 1;
        c.cost += cost;
        this.agentContext.set(session, c);
    }

    private historyChars(history: ProviderChatMessage[]): number {
        let total = 0;
        for (const message of history) total += (message.content?.length || 0) + 64;
        return total;
    }

    private trimContextHistory(
        history: ProviderChatMessage[],
        contextLimit: number,
        charBudget: number,
        lastTokens: number,
    ): boolean {
        const overTokens = lastTokens > 0 && lastTokens >= contextLimit * CONTEXT_TRIM_RATIO;
        const overChars = this.historyChars(history) > charBudget;
        if (!overTokens && !overChars) return false;
        const system = history.filter((message) => message.role === 'system');
        const rest = history.filter((message) => message.role !== 'system');
        const userIndexes: number[] = [];
        rest.forEach((message, index) => {
            if (message.role === 'user') userIndexes.push(index);
        });
        if (userIndexes.length <= 1) return false;
        const keepFrom = userIndexes[Math.max(0, userIndexes.length - CONTEXT_KEEP_USER_TURNS)];
        if (keepFrom <= 0) return false;
        const tail = rest.slice(keepFrom);
        history.length = 0;
        history.push(...system, ...tail);
        return true;
    }

    private async appendAgentEvent(session: string, turn: number, text: string, calls: ChatToolCall[]): Promise<void> {
        try {
            if (text) await this.logEvent(session, 'assistant', text.slice(0, 2000));
            for (const c of calls) {
                await this.logEvent(session, 'tool', `${c.name} ${Object.values(c.args).join(' ').slice(0, 500)}`);
            }
            void turn;
        } catch {
        }
    }

    private logEvent(session: string, kind: string, text: string): Promise<unknown> {
        const store = this.config.storePath;
        if (store && !this.config.fallbackOnly) {
            return this.runBin(['event-append', store, session, kind, text.slice(0, 2000)]).then(
                () => null,
                () => null,
            );
        }
        this.components.events.append(session, kind, text, Date.now());
        return Promise.resolve(null);
    }

    private async runShell(root: string, cmd: string, signal?: AbortSignal): Promise<string> {
        const { spawn } = await import('child_process');
        const timeoutMs = positiveEnv('DUREVENGINE_SHELL_TIMEOUT_MS', SHELL_TIMEOUT_MS);
        const outputCap = positiveEnv('DUREVENGINE_SHELL_OUTPUT_CAP', SHELL_OUTPUT_CAP);
        return new Promise((resolve) => {
            let settled = false;
            const done = (v: string) => {
                if (settled) return;
                settled = true;
                resolve(v);
            };
            if (signal?.aborted) {
                done('aborted');
                return;
            }
            let child: any;
            try {
                child = spawn(cmd, {
                    shell: true,
                    cwd: root,
                    env: childEnv(),
                    detached: process.platform !== 'win32',
                    stdio: ['ignore', 'pipe', 'pipe'],
                });
            } catch (e) {
                done(`tool error: ${e instanceof Error ? e.message : String(e)}`);
                return;
            }
            const signalChild = (force: boolean) => {
                try {
                    if (process.platform !== 'win32' && child.pid) process.kill(-child.pid, force ? 'SIGKILL' : 'SIGTERM');
                    else child.kill(force ? 'SIGKILL' : 'SIGTERM');
                } catch {
                    try { child.kill(force ? 'SIGKILL' : 'SIGTERM'); } catch { }
                }
            };
            const killChild = () => {
                signalChild(false);
                const killTimer = setTimeout(() => signalChild(true), SHELL_KILL_GRACE_MS);
                killTimer.unref?.();
            };
            const cleanup = () => {
                if (timeoutTimer !== undefined) clearTimeout(timeoutTimer);
                signal?.removeEventListener('abort', onAbort);
            };
            const onAbort = () => {
                killChild();
                cleanup();
                done('aborted');
            };
            let out = '';
            let truncated = false;
            const append = (d: any) => {
                if (truncated) return;
                out += String(d);
                if (out.length > outputCap) {
                    out = out.slice(0, outputCap);
                    truncated = true;
                }
            };
            child.stdout?.on('data', append);
            child.stderr?.on('data', append);
            const tail = () => (truncated ? `${out}${TRUNCATION_MARKER}` : out);
            const timeoutTimer = setTimeout(() => {
                killChild();
                cleanup();
                done(`timeout after ${Math.round(timeoutMs / 1000)}s, partial:\n${tail()}`);
            }, timeoutMs);
            if (signal) {
                if (signal.aborted) return onAbort();
                signal.addEventListener('abort', onAbort, { once: true });
            }
            child.on('error', (e: Error) => {
                cleanup();
                done(`tool error: ${e.message}`);
            });
            child.on('close', (code: number) => {
                cleanup();
                done(signal?.aborted ? 'aborted' : `exit=${code}\n${tail()}`);
            });
        });
    }

    async runGatedTool(root: string, session: string, permId: string, tool: string, args: string[]): Promise<{ output: string; engine: string }> {
        if (tool !== 'read' && tool !== 'write' && tool !== 'bash') throw new Error(`unknown tool: ${tool}`);
        if (tool === 'bash') {
            const violation = bashSecretViolation(args.join(' '));
            if (violation) throw new Error(violation);
        }
        const store = this.config.storePath;
        if (store && isSqliteStorePath(store) && !this.config.fallbackOnly) {
            const binary = this.components.native.resolveBinary(this.config.binaryPath);
            if (binary) {
                const run = await this.runBinRaw(binary, ['tool-run', store, root, session, permId, tool, ...args]);
                if (run) {
                    if (run.code === 0) return { output: run.out, engine: 'rust' };
                    throw new Error(gateFailure(run));
                }
            }
        }
        if (tool !== 'read' && tool !== 'write' && tool !== 'bash') throw new Error('denied or unavailable');
        const resource = tool === 'bash' ? args.join(' ') : args[0] || '';
        if (this.components.permissions.consumeChecked(session, permId, tool, resource) !== 'once') {
            throw new Error('denied: permission not granted');
        }
        if (tool === 'bash') {
            const violation = bashSecretViolation(resource);
            if (violation) throw new Error(violation);
            return { output: await this.runShell(this.toolRoots(root).primary, resource), engine: 'ts' };
        }
        const r = await this.runToolTs(this.toolRoots(root), [tool, ...args], true);
        return { output: r.output, engine: 'ts' };
    }

    private async runToolTs(root: string | ToolRoots, args: string[], allowOutside = false): Promise<{ output: string }> {
        const kind = args[0];
        if (kind === 'read') {
            const resolved = resolveToolPath(root, args[1] || '');
            if (!resolved || (resolved.outsidePrimary && !resolved.fromProject && !allowOutside)) throw new Error('outside root');
            if (isSecretFile(resolved.real)) throw new Error('.env files are protected by the secret guard');
            const limit = Number(args[2] || 0);
            const offset = Number(args[3] || 0);
            return { output: readTextLines(resolved.real, limit, Number.isFinite(offset) ? offset : 0) };
        }
        if (kind === 'write') {
            const resolved = resolveToolPath(root, args[1] || '', { forWrite: true });
            if (!resolved || (resolved.outsidePrimary && !resolved.fromProject && !allowOutside)) throw new Error('outside root');
            if (isSecretFile(resolved.real)) throw new Error('.env files are protected by the secret guard');
            fs.mkdirSync(path.dirname(resolved.real), { recursive: true });
            writeFileAtomic(resolved.real, args[2] || '');
            return { output: String(Buffer.byteLength(args[2] || '')) };
        }
        throw new Error('unsupported tool');
    }

    private runBinRaw(binary: string, args: string[]): Promise<{ code: number; out: string; err: string } | null> {
        const timeout = this.config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
        return new Promise((resolve) => {
            let done = false;
            const finish = (v: { code: number; out: string; err: string } | null) => {
                if (done) return;
                done = true;
                resolve(v);
            };
            const timer = setTimeout(() => {
                try { child.kill(); } catch {}
                finish(null);
            }, timeout + 60000);
            let child: any;
            try {
                child = spawn(binary, args, { stdio: ['ignore', 'pipe', 'pipe'] });
            } catch {
                clearTimeout(timer);
                finish(null);
                return;
            }
            let out = '';
            let err = '';
            child.stdout?.on('data', (d: any) => { out += String(d); });
            child.stderr?.on('data', (d: any) => { if (err.length < BIN_STDERR_CAP) err += String(d); });
            child.on('error', () => {
                clearTimeout(timer);
                finish(null);
            });
            child.on('close', (code: number) => {
                clearTimeout(timer);
                finish({ code: typeof code === 'number' ? code : -1, out, err });
            });
        });
    }
}

export const RETRY_INITIAL_DELAY = 2000;
export const RETRY_BACKOFF_FACTOR = 2;
export const RETRY_JITTER_FACTOR = 0.25;
export const RETRY_MAX_DELAY_NO_HEADERS = 30000;
export const RETRY_MAX_RETRIES = 5;

const RETRYABLE_MESSAGE_PATTERNS = [
    /429|500|502|503|504|524/i,
    /rate increased too quickly|rate limit|rate-limit|rate_limit|too many requests/i,
    /overloaded|service unavailable|service_unavailable|service-unavailable|internal error|internal_error|internal server error|server error|server_error|server-error|provider returned error|provider_returned_error|provider-returned-error/i,
    /terminated|fetch failed|failed to fetch|network[-_\s]error|upstream connect|connection error|connection refused|connection lost|socket hang up|reset before headers|getaddrinfo|enotfound|econnreset|etimedout/i,
    /try your request again|retry your request|resource exhausted|resource_exhausted/i,
];

export function matchesRetryableMessage(msg: string): boolean {
    return RETRYABLE_MESSAGE_PATTERNS.some((re) => re.test(msg));
}

export function retryDelayMs(attempt: number, random: number, retryAfterMs?: number): number {
    if (retryAfterMs !== undefined && Number.isFinite(retryAfterMs) && retryAfterMs >= 0) {
        return Math.min(Math.ceil(retryAfterMs), 2147483647);
    }
    const base = RETRY_INITIAL_DELAY * Math.pow(RETRY_BACKOFF_FACTOR, attempt - 1);
    return Math.min(Math.ceil(base + base * RETRY_JITTER_FACTOR * random), RETRY_MAX_DELAY_NO_HEADERS);
}

export function isRetryableChatError(e: unknown): boolean {
    const msg = e instanceof Error ? e.message : String(e);
    const status = typeof e === 'object' && e !== null
        ? Number((e as { status?: unknown; statusCode?: unknown }).status ?? (e as { statusCode?: unknown }).statusCode)
        : NaN;
    if (Number.isFinite(status)) {
        if (status === 401 || status === 403) return false;
        if (status === 408 || status === 409 || status === 425 || status === 429) return true;
        if (status >= 500 && status <= 599) return true;
    }
    if (/chat failed: (401|403)/.test(msg)) return false;
    if (/\babort(?:ed)?\b/i.test(msg)) return false;
    if (matchesRetryableMessage(msg)) return true;
    if (/timeout|network|fetch failed|ECONN/i.test(msg)) return true;
    if (/empty provider response/i.test(msg)) return true;
    return false;
}

export interface ChatStep {
    text: string;
    reasoning: string;
    calls: ChatToolCall[];
    usage: { in: number; out: number; reasoning?: number; cacheRead?: number; cacheWrite?: number };
    cost: number;
    finish?: string;
}

export interface ChatToolCall {
    id: string;
    name: string;
    args: Record<string, string>;
}

export function extractToolCalls(data: any): ChatToolCall[] {
    const calls = data?.choices?.[0]?.message?.tool_calls;
    if (!Array.isArray(calls)) return [];
    const out: ChatToolCall[] = [];
    for (const c of calls) {
        const name = c?.function?.name;
        if (typeof name !== 'string' || !name) continue;
        let args: Record<string, string> = {};
        try {
            const parsed = JSON.parse(c?.function?.arguments || '{}');
            if (parsed && typeof parsed === 'object') {
                for (const [k, v] of Object.entries(parsed)) args[k] = String(v);
            }
        } catch {
            continue;
        }
        out.push({ id: String(c?.id || ''), name, args });
    }
    return out;
}

function toolCallSummary(call: ChatToolCall): string {
    const preferred = ['path', 'command', 'query', 'pattern', 'url', 'sql', 'input', 'content'];
    for (const key of preferred) {
        const value = call.args[key];
        if (value) return `${call.name} ${value.slice(0, 120)}`;
    }
    const first = Object.values(call.args).find((value) => value.length > 0);
    return first ? `${call.name} ${first.slice(0, 120)}` : call.name;
}

export interface AgentToolSpec {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
}

export interface AgentStepEvent {
    kind: 'step' | 'text' | 'tool' | 'reasoning' | 'files' | 'user';
    text?: string;
    tool?: string;
    summary?: string;
    output?: string;
    status?: string;
    files?: string[];
    tokensIn?: number;
    tokensOut?: number;
    cost?: number;
    finish?: string;
}

export interface AgentRunOpts {
    model?: string;
    userId?: string;
    root: string;
    tools?: string[];
    toolMode?: ToolMode;
    maxTurns?: number;
    approvalTimeoutMs?: number;
    questionTimeoutMs?: number;
    history?: ProviderChatMessage[];
    onEvent?: (event: AgentStepEvent) => void;
    parentSignal?: AbortSignal;
    approvalSession?: string;
    agent?: string;
    agentRules?: Array<{ permission: string; pattern: string; action: 'ask' | 'allow' | 'deny' }>;
    agentPermissions?: Array<{ action: string; resource: string; effect: string }>;
    contextLimit?: number;
}

export interface AgentResult {
    text: string;
    turns: number;
    tokensIn: number;
    tokensOut: number;
    tokensReasoning: number;
    cost: number;
    interrupted: boolean;
    injected?: string[];
}

interface QueuedPrompt {
    prompt: string;
    opts: AgentRunOpts;
    resolve: (r: AgentResult) => void;
    reject: (e: unknown) => void;
}

export function buildAgentSystemPrompt(
    root: string,
    tools: AgentToolSpec[],
    mode: 'native' | 'text' = 'native',
    projectRoot?: string | null,
): string {
    const toolNames = tools.map((t) => t.name).join(', ');
    const base = [
        'You are Durev, a skilled software engineering agent working in a local workspace.',
        `Workspace root: ${root}`,
    ];
    if (projectRoot && path.resolve(projectRoot) !== path.resolve(root || process.cwd())) {
        base.push(`Project root: ${projectRoot}`);
        base.push('Tool paths may be relative to either root; absolute paths are accepted after external approval.');
    }
    base.push(
        '',
        'Operating rules:',
        '- Use tools proactively. Do not guess file contents, command output, project structure, or web results when a tool can check them.',
        '- If the user asks to inspect, change, create, or verify a file, you MUST call the corresponding tool before answering.',
        '- Never claim that you read, edited, wrote, or verified a file unless the matching tool result is present in the conversation.',
        '- Do not answer with a plan, a promise, or a description of what you will do next. Act with a tool call now.',
        '- For code tasks: inspect first (list/glob/grep/read), change minimally (edit/write), then verify with bash/tests/build when possible.',
        '- For shell tasks: use bash with targeted, safe commands. Avoid destructive actions unless explicitly requested.',
        '- If the user asks to launch, open, or run any installed desktop application, discover it with find_app when the exact name or command is unclear, then call launch_app with the discovered name or command. Never reply with manual instructions or a refusal when the tools can do it.',
        '- For web tasks: use websearch/webfetch and report what you found; never invent sources.',
        '- Use question only when a real user decision is required.',
        '- Prefer exact evidence from tool output in your final answer. Be concise and factual.',
        '',
        `Available tools: ${toolNames}.`,
        'If a tool can help, call it now instead of describing what you would do.',
    );
    if (mode === 'text') base.push(buildToolProtocolPrompt(tools));
    return base.join('\n');
}

export const AGENT_TOOLS: AgentToolSpec[] = [
    {
        name: 'read',
        description: 'Read a text file inside the workspace or project root. Use a relative/absolute path with optional limit (lines) and offset (lines to skip).',
        parameters: { type: 'object', properties: { path: { type: 'string' }, limit: { type: 'string' }, offset: { type: 'string' } }, required: ['path'], additionalProperties: false },
    },
    {
        name: 'write',
        description: 'Create or overwrite a text file inside the workspace or project root. Parent directories are created.',
        parameters: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'], additionalProperties: false },
    },
    {
        name: 'edit',
        description: 'Replace an exact text fragment in a file. Requires old and new; set all=true to replace every occurrence.',
        parameters: { type: 'object', properties: { path: { type: 'string' }, old: { type: 'string' }, new: { type: 'string' }, all: { type: 'string' } }, required: ['path', 'old', 'new'], additionalProperties: false },
    },
    {
        name: 'list',
        description: 'List files and directories under a workspace or project path. Use path (defaults to root) and optional limit.',
        parameters: { type: 'object', properties: { path: { type: 'string' }, limit: { type: 'string' } }, required: [], additionalProperties: false },
    },
    {
        name: 'glob',
        description: 'Find workspace or project files by glob pattern such as plugins/**/*.ts. Use pattern and optional limit.',
        parameters: { type: 'object', properties: { pattern: { type: 'string' }, limit: { type: 'string' } }, required: ['pattern'], additionalProperties: false },
    },
    {
        name: 'grep',
        description: 'Search file contents in the workspace or project root. Use query (regular expression), optional glob and limit.',
        parameters: { type: 'object', properties: { query: { type: 'string' }, glob: { type: 'string' }, limit: { type: 'string' } }, required: ['query'], additionalProperties: false },
    },
    {
        name: 'bash',
        description: 'Run a shell command with cwd set to the workspace root. Reports exit code and combined output.',
        parameters: { type: 'object', properties: { cmd: { type: 'string' } }, required: ['cmd'], additionalProperties: false },
    },
    {
        name: 'find_app',
        description: 'Find installed desktop applications by name, command, localized description, or a fuzzy query. Use it before launching when the exact program name is unclear.',
        parameters: { type: 'object', properties: { query: { type: 'string' }, limit: { type: 'string' } }, required: ['query'], additionalProperties: false },
    },
    {
        name: 'launch_app',
        description: 'Launch an installed desktop application discovered by find_app or by its name/command, and return immediately. Do not use bash for GUI apps.',
        parameters: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'], additionalProperties: false },
    },
    {
        name: 'webfetch',
        description: 'Fetch an http(s) URL and return its text content, with scripts and markup stripped. Use url and optional limit.',
        parameters: { type: 'object', properties: { url: { type: 'string' }, limit: { type: 'string' } }, required: ['url'], additionalProperties: false },
    },
    {
        name: 'websearch',
        description: 'Search the web when a search API key is configured. Use query and optional limit. Never invent results.',
        parameters: { type: 'object', properties: { query: { type: 'string' }, limit: { type: 'string' } }, required: ['query'], additionalProperties: false },
    },
    {
        name: 'question',
        description: 'Ask the user a multiple-choice question when a decision is required. Use question and options (array or newline separated).',
        parameters: { type: 'object', properties: { question: { type: 'string' }, options: { type: 'array', items: { type: 'string' } }, multiple: { type: 'string' } }, required: ['question', 'options'], additionalProperties: false },
    },
    {
        name: 'task',
        description: 'Run a bounded subagent task with the same tools. Use task (prompt) and optional model.',
        parameters: { type: 'object', properties: { task: { type: 'string' }, model: { type: 'string' } }, required: ['task'], additionalProperties: false },
    },
];

const TOOL_RULES: Record<string, { action: string; resourceArg: string }> = {
    read: { action: 'read', resourceArg: 'path' },
    write: { action: 'write', resourceArg: 'path' },
    edit: { action: 'write', resourceArg: 'path' },
    list: { action: 'read', resourceArg: 'path' },
    glob: { action: 'read', resourceArg: 'pattern' },
    grep: { action: 'read', resourceArg: 'query' },
    bash: { action: 'bash', resourceArg: 'cmd' },
    find_app: { action: 'read', resourceArg: 'query' },
    launch_app: { action: 'app', resourceArg: 'name' },
    webfetch: { action: 'external', resourceArg: 'url' },
    websearch: { action: 'external', resourceArg: 'query' },
};

export function toolRuleFor(name: string): { action: string; resourceArg: string } | null {
    return TOOL_RULES[name] || null;
}

function toolLimit(value: string | undefined, fallback: number, cap: number): number {
    const parsed = Number.parseInt(value || '', 10);
    if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
    return Math.min(parsed, cap);
}


export function sleepAbort(ms: number, ...signals: Array<AbortSignal | undefined>): Promise<void> {
    return new Promise((resolve, reject) => {
        const ctrls = signals.filter((s): s is AbortSignal => !!s);
        if (ctrls.some((s) => s.aborted)) {
            reject(new Error('aborted'));
            return;
        }
        const timer = setTimeout(() => {
            cleanup();
            resolve();
        }, Math.max(0, ms));
        const cleanup = () => clearTimeout(timer);
        const onAbort = () => {
            cleanup();
            reject(new Error('aborted'));
        };
        for (const s of ctrls) s.addEventListener('abort', onAbort, { once: true });
    });
}

