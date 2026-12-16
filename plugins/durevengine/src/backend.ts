import { BasePlugin } from '@ton-ai/core';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { DurevcodeComponents } from './components';
import { EngineStore } from './engine-store';
import { DurevEventServer, normalizeEventHost, normalizeEventMaxClients, normalizeEventPort, normalizeEventToken } from './event-server';
import { ProviderChatMessage } from './provider';
import { AgentStepEvent, AgentToolSpec, DurevcodeSkills, AGENT_TOOLS } from './skills';
import { DurevAnalyzeParams, DurevcodeConfig, DurevDiffStat, DurevModelRef, DurevProviderInfo, DurevReview } from './types';
import {
    BackendAgentInfo,
    BackendContextSnapshot,
    BackendHistoryMessage,
    BackendModelInfo,
    BackendPermissionDecision,
    BackendPermissionRequest,
    BackendPromptReceipt,
    BackendQuestionRequest,
    BackendRadarEvent,
    BackendSessionPermissionRule,
    BackendSessionRow,
    BackendServerEvent,
    BackendTodoRow,
} from './backend-types';

function expandUserPath(value: string | undefined): string | undefined {
    if (!value) return value;
    if (value === '~') return homedir();
    if (value.startsWith('~/')) return join(homedir(), value.slice(2));
    return value;
}

function normalizePaths(config: DurevcodeConfig): DurevcodeConfig {
    return {
        ...config,
        storePath: expandUserPath(config.storePath),
        permissionsPath: expandUserPath(config.permissionsPath),
        binaryPath: expandUserPath(config.binaryPath),
        engineStatePath: expandUserPath(config.engineStatePath),
    };
}

export abstract class DurevcodeBackendBase extends BasePlugin<DurevcodeConfig> {
    protected components!: DurevcodeComponents;
    protected skills!: DurevcodeSkills;
    protected store!: EngineStore;

    private promptQueues = new Map<string, string[]>();
    private busySessions = new Set<string>();
    private handlers = new Set<(event: BackendServerEvent) => void>();
    private eventServer = new DurevEventServer();
    private eventServerActive = false;
    private lastError: string | null = null;
    private stopped = false;
    private inited = false;
    private pumpPromises = new Map<string, Promise<void>>();

    protected defaults(): Partial<DurevcodeConfig> {
        const raw = (process.env.DUREVENGINE_EVENT_SERVER || '').trim().toLowerCase();
        return {
            eventServerEnabled: !['0', 'false', 'no', 'off'].includes(raw),
            eventServerHost: process.env.DUREVENGINE_EVENT_HOST || '127.0.0.1',
            eventServerPort: normalizeEventPort(process.env.DUREVENGINE_EVENT_PORT),
            eventServerToken: normalizeEventToken(process.env.DUREVENGINE_EVENT_TOKEN),
            eventServerMaxClients: normalizeEventMaxClients(process.env.DUREVENGINE_EVENT_MAX_CLIENTS),
        };
    }

    private normalizeEventServerConfig(): void {
        this.config = {
            ...this.config,
            eventServerEnabled: this.config.eventServerEnabled !== false,
            eventServerHost: normalizeEventHost(this.config.eventServerHost),
            eventServerPort: normalizeEventPort(this.config.eventServerPort),
            eventServerToken: normalizeEventToken(this.config.eventServerToken),
            eventServerMaxClients: normalizeEventMaxClients(this.config.eventServerMaxClients),
        };
    }

    private eventServerKey(): string {
        return `${this.config.eventServerEnabled !== false ? '1' : '0'}:${normalizeEventHost(this.config.eventServerHost)}:${normalizeEventPort(this.config.eventServerPort)}:${normalizeEventToken(this.config.eventServerToken)}:${normalizeEventMaxClients(this.config.eventServerMaxClients)}`;
    }

    private async startEventServer(): Promise<void> {
        if (this.config.eventServerEnabled === false) return;
        try {
            const url = await this.eventServer.start({
                host: this.config.eventServerHost,
                port: this.config.eventServerPort,
                token: this.config.eventServerToken,
                maxClients: this.config.eventServerMaxClients,
            });
            if (url) {
                this.logger?.info(`durevcode event stream listening at ${url}`);
                return;
            }
            this.logger?.warn(`durevcode event stream unavailable: ${this.eventServer.lastError() || 'listen failed'}`);
        } catch (error) {
            this.logger?.warn(`durevcode event stream failed: ${error instanceof Error ? error.message : String(error)}`);
        }
    }

    protected async onInit(): Promise<void> {
        if (this.inited) return;
        this.logger.info('Initializing durevcode plugin...');
        this.config = normalizePaths(this.config);
        this.normalizeEventServerConfig();
        this.components = new DurevcodeComponents(this.context, {
            permissionsPath: this.config.permissionsPath,
        });
        this.skills = new DurevcodeSkills(this.context, this.components, this.config);
        this.skills.markReady();
        const statePath = this.config.engineStatePath
            || process.env.DUREVCODE_ENGINE_STATE_PATH
            || join(homedir(), '.local', 'share', 'durevcode', 'engine.json');
        this.store = new EngineStore(statePath);
        this.inited = true;
        this.logger.info('durevcode plugin initialized');
    }

    async onActivate(): Promise<void> {
        this.stopped = false;
        this.eventServerActive = true;
        await this.startEventServer();
        this.logger.info('durevcode plugin activated');
        this.events.emit('durevcode:ready');
    }

    async onDeactivate(): Promise<void> {
        this.stopped = true;
        this.eventServerActive = false;
        await this.eventServer.stop();
        this.logger.info('durevcode plugin deactivated');
        for (const session of this.busySessions) this.skills.interrupt(session);
        await Promise.allSettled([...this.pumpPromises.values()]);
        this.pumpPromises.clear();
        this.busySessions.clear();
        this.promptQueues.clear();
        this.reasoningBuffers.clear();
        // Keep in-memory permissions/todos/questions for a later onActivate().
        // Full resource release happens in shutdown().
        this.events.emit('durevcode:deactivated');
    }

    async shutdown(): Promise<void> {
        this.logger.info('durevcode plugin shutting down...');
        this.stopped = true;
        this.eventServerActive = false;
        await this.eventServer.stop();
        if (this.skills) {
            for (const session of this.busySessions) this.skills.interrupt(session);
        }
        await Promise.allSettled([...this.pumpPromises.values()]);
        this.pumpPromises.clear();
        this.busySessions.clear();
        this.promptQueues.clear();
        this.reasoningBuffers.clear();
        if (this.store) await this.store.close();
        if (this.components) {
            this.components.always.close();
            this.components.cleanup();
        }
        this.inited = false;
        this.initialized = false;
    }

    async onConfigChange(newConfig: Record<string, unknown>): Promise<void> {
        const previousEventServerKey = this.eventServerKey();
        this.config = normalizePaths({ ...this.config, ...newConfig });
        this.config.eventServerEnabled = this.config.eventServerEnabled !== false;
        this.config.eventServerHost = normalizeEventHost(this.config.eventServerHost);
        this.config.eventServerPort = normalizeEventPort(this.config.eventServerPort);
        this.config.eventServerToken = normalizeEventToken(this.config.eventServerToken);
        this.config.eventServerMaxClients = normalizeEventMaxClients(this.config.eventServerMaxClients);
        this.logger.info('durevcode config updated');
        if ('chatProvider' in newConfig || 'chatProviderName' in newConfig) this.skills?.clearModelCache();
        if ('permissionsPath' in newConfig && this.components) {
            this.components.setPermissionsPath(this.config.permissionsPath);
        }
        if ('engineStatePath' in newConfig && this.store) {
            const statePath = this.config.engineStatePath
                || process.env.DUREVCODE_ENGINE_STATE_PATH
                || join(homedir(), '.local', 'share', 'durevcode', 'engine.json');
            await this.store.close();
            this.store = new EngineStore(statePath);
        }
        this.skills?.updateConfig(this.config);
        if (this.eventServerActive && this.eventServerKey() !== previousEventServerKey) {
            await this.eventServer.stop();
            await this.startEventServer();
        }
        this.events.emit('durevcode:config:updated');
    }

    async health(): Promise<boolean> {
        try {
            const writeError = this.store?.lastWriteError();
            if (writeError) {
                this.lastError = `engine store write failed: ${writeError}`;
                return false;
            }
            if (this.config.fallbackOnly) {
                this.lastError = null;
                return true;
            }
            const ok = !!this.config.chatProvider;
            if (ok) this.lastError = null;
            return ok;
        } catch (e) {
            this.lastError = e instanceof Error ? e.message : String(e);
            return false;
        }
    }

    async ensureServer(): Promise<boolean> {
        return this.health();
    }

    eventStreamUrl(): string | null {
        return this.eventServer.streamUrl;
    }

    eventStreamHeaders(): Record<string, string> {
        const token = normalizeEventToken(this.config.eventServerToken);
        return token ? { Authorization: `Bearer ${token}` } : {};
    }

    subscribeEvents(handler: (event: BackendServerEvent) => void): () => void {
        this.handlers.add(handler);
        return () => {
            this.handlers.delete(handler);
        };
    }

    private emit(event: BackendServerEvent): void {
        this.eventServer.publish(event);
        for (const handler of this.handlers) {
            try {
                handler(event);
            } catch (e) {
                this.lastError = e instanceof Error ? e.message : String(e);
            }
        }
    }

    async listSessions(directory?: string, limit?: number): Promise<BackendSessionRow[]> {
        return this.store.list(directory, limit);
    }

    async getSession(sessionId: string): Promise<BackendSessionRow | null> {
        return this.store.get(sessionId);
    }

    async createSession(directory: string, model?: string): Promise<BackendSessionRow> {
        const resolved = model || this.skills.resolveModel().id;
        if (!this.config.storePath) return this.store.create(directory, resolved);
        // The native/CLI store keeps permissions, questions and todos keyed by
        // session id. Mirror the externally created session into EngineStore so
        // both stores speak about the same id instead of silently falling back
        // to in-memory permissions that can never be approved.
        const session = await this.skills.createSession(directory, resolved);
        const existing = this.store.get(session.id);
        if (existing) return existing;
        this.store.importSession({
            id: session.id,
            title: session.title,
            directory: session.directory,
            agent: 'build',
            model: session.model,
            parent_id: null,
            time_created: session.created,
            time_updated: session.updated,
            cost: 0,
            tokens_input: 0,
            tokens_output: 0,
            tokens_reasoning: 0,
        });
        return this.store.get(session.id) ?? this.store.create(directory, resolved);
    }

    importSessions(rows: BackendSessionRow[]): number {
        if (!Array.isArray(rows)) return 0;
        const seen = new Set<string>();
        let imported = 0;
        for (const row of rows) {
            if (!row || typeof row.id !== 'string' || row.id.length === 0 || seen.has(row.id)) continue;
            seen.add(row.id);
            if (this.store.importSession(row)) imported += 1;
        }
        return imported;
    }

    seedHistory(sessionId: string, messages: BackendHistoryMessage[]): boolean {
        if (!Array.isArray(messages) || messages.length === 0) return false;
        if (!this.store.get(sessionId)) return false;
        return this.store.replaceHistory(sessionId, messages);
    }

    storeInfo() {
        return {
            path: this.store.path(),
            recovery: this.store.recoveryInfo(),
        };
    }

    async deleteSession(sessionId: string): Promise<boolean> {
        this.skills.interrupt(sessionId);
        this.promptQueues.delete(sessionId);
        return this.store.delete(sessionId);
    }

    async renameSession(sessionId: string, title: string): Promise<boolean> {
        return this.store.rename(sessionId, title);
    }

    async sendPrompt(sessionId: string, text: string): Promise<BackendPromptReceipt> {
        const session = this.store.get(sessionId);
        if (!session || !text.trim()) return { admitted: false, busy: false };
        if (this.skills.injectUserMessage(sessionId, text)) {
            this.emit({ type: 'message.part.updated', properties: { sessionID: sessionId }, sessionID: sessionId });
            return { admitted: true, busy: false };
        }
        const queue = this.promptQueues.get(sessionId) || [];
        queue.push(text);
        if (queue.length > 32) queue.splice(0, queue.length - 32);
        this.promptQueues.set(sessionId, queue);
        const messageId = this.store.addMessage(sessionId);
        this.emit({ type: 'message.part.updated', properties: { sessionID: sessionId }, sessionID: sessionId });
        const pumping = this.pump(sessionId);
        this.pumpPromises.set(sessionId, pumping);
        const clearPump = () => {
            if (this.pumpPromises.get(sessionId) === pumping) this.pumpPromises.delete(sessionId);
        };
        void pumping.then(clearPump, clearPump);
        return { admitted: true, busy: false, messageId };
    }

    private async pump(sessionId: string): Promise<void> {
        if (this.busySessions.has(sessionId)) return;
        this.busySessions.add(sessionId);
        try {
            for (;;) {
                if (this.stopped) break;
                const queue = this.promptQueues.get(sessionId) || [];
                const text = queue.shift();
                if (!text) break;
                const session = this.store.get(sessionId);
                if (!session) break;
                const history: ProviderChatMessage[] = [...this.store.history(sessionId), { role: 'user', content: text }];
                const agentInfo = (await this.listAgents()).find((item) => item.id === session.agent);
                const agentRules = this.store.rules(sessionId).map((rule) => ({
                    permission: rule.permission,
                    pattern: rule.pattern,
                    action: (rule.action === 'allow' || rule.action === 'deny' ? rule.action : 'ask') as 'ask' | 'allow' | 'deny',
                }));
                try {
                    const result = await this.skills.runAgent(sessionId, text, {
                        model: session.model,
                        root: session.directory,
                        tools: AGENT_TOOLS.map((t) => t.name),
                        toolMode: this.config.toolMode,
                        history,
                        maxTurns: 8,
                        agent: session.agent,
                        agentRules,
                        agentPermissions: agentInfo?.permissions,
                        questionTimeoutMs: this.config.questionTimeoutMs,
                        onEvent: (event) => this.onAgentEvent(sessionId, event),
                    });
                    const appended: Array<{ role: 'user' | 'assistant'; content: string }> = [
                        { role: 'user', content: text },
                    ];
                    for (const extra of result.injected || []) appended.push({ role: 'user', content: extra });
                    appended.push({ role: 'assistant', content: result.text || '(empty)' });
                    this.store.appendHistory(sessionId, appended);
                    const leftovers = this.skills.takeInjectedUser(sessionId);
                    if (leftovers.length > 0) {
                        const pending = this.promptQueues.get(sessionId) || [];
                        pending.unshift(...leftovers);
                        this.promptQueues.set(sessionId, pending);
                    }
                    this.store.addTokens(sessionId, result.tokensIn, result.tokensOut, result.cost, result.tokensReasoning);
                    this.emit({ type: 'session.idle', properties: { sessionID: sessionId }, sessionID: sessionId });
                } catch (e) {
                    this.lastError = e instanceof Error ? e.message : String(e);
                    this.store.appendHistory(sessionId, [{ role: 'user', content: text }]);
                    const lost = this.skills.takeInjectedUser(sessionId);
                    if (lost.length > 0) {
                        const pending = this.promptQueues.get(sessionId) || [];
                        pending.unshift(...lost);
                        this.promptQueues.set(sessionId, pending);
                    }
                    this.emit({
                        type: 'session.error',
                        properties: { sessionID: sessionId, error: { message: this.lastError } },
                        sessionID: sessionId,
                    });
                }
            }
        } finally {
            this.busySessions.delete(sessionId);
            const pending = this.promptQueues.get(sessionId);
            if (pending && pending.length > 0) {
                void this.pump(sessionId);
            } else {
                this.promptQueues.delete(sessionId);
            }
            this.reasoningBuffers.delete(sessionId);
        }
    }

    private reasoningBuffers = new Map<string, string>();

    private partForStoredEvent(key: string, event: BackendRadarEvent): Record<string, unknown> {
        if (event.kind === 'text') return { type: 'text', text: event.text, key, time: event.time };
        if (event.kind === 'tool') {
            return {
                type: 'tool',
                tool: event.tool,
                status: event.status,
                summary: event.summary,
                output: event.output,
                key,
                time: event.time,
            };
        }
        if (event.kind === 'step') {
            return {
                type: 'step',
                tokens: event.tokens,
                tokensIn: event.tokensIn ?? event.tokens,
                tokensOut: event.tokensOut ?? 0,
                cost: event.cost,
                finish: event.finish,
                key,
                time: event.time,
            };
        }
        if (event.kind === 'files') return { type: 'files', files: event.files, key, time: event.time };
        if (event.kind === 'user') return { type: 'user', text: event.text, key, time: event.time };
        if (event.kind === 'raw') return { type: 'raw', name: event.name, text: event.text, key, time: event.time };
        return { type: 'raw', name: event.kind, text: event.text, key, time: event.time };
    }

    private onAgentEvent(sessionId: string, event: AgentStepEvent): void {
        const time = Date.now();
        if (event.kind === 'reasoning' && event.text) {
            const prev = this.reasoningBuffers.get(sessionId) || '';
            const next = (prev + event.text).slice(-32768);
            this.reasoningBuffers.set(sessionId, next);
            const stored = this.store.appendEvent(sessionId, { kind: 'reasoning', text: event.text, delta: true, time });
            this.emit({
                type: 'message.part.updated',
                properties: { sessionID: sessionId, part: { type: 'reasoning', text: next, seq: stored.key, key: stored.key } },
                sessionID: sessionId,
            });
            return;
        }
        let payload: BackendRadarEvent | null = null;
        if (event.kind === 'text' && event.text) {
            payload = { kind: 'text', text: event.text, time };
        } else if (event.kind === 'tool') {
            payload = {
                kind: 'tool',
                tool: event.tool || 'tool',
                status: event.status || 'completed',
                summary: event.summary ?? '',
                output: event.output || '',
                time,
            };
        } else if (event.kind === 'step') {
            payload = {
                kind: 'step',
                tokens: (event.tokensIn || 0) + (event.tokensOut || 0),
                tokensIn: event.tokensIn || 0,
                tokensOut: event.tokensOut || 0,
                cost: event.cost || 0,
                finish: event.finish || 'stop',
                time,
            };
            if ((event.finish || '').trim().toLowerCase() === 'stop') {
                this.reasoningBuffers.delete(sessionId);
            }
        } else if (event.kind === 'files' && event.files) {
            payload = { kind: 'files', files: event.files, time };
        } else if (event.kind === 'user' && event.text) {
            payload = { kind: 'user', text: event.text, time };
        }
        if (!payload) return;
        const stored = this.store.appendEvent(sessionId, payload);
        this.emit({
            type: 'message.part.updated',
            properties: { sessionID: sessionId, part: this.partForStoredEvent(stored.key, payload) },
            sessionID: sessionId,
        });
    }

    async interruptSession(sessionId: string): Promise<boolean> {
        const interrupted = this.skills.interrupt(sessionId);
        this.promptQueues.delete(sessionId);
        return interrupted;
    }

    async hasMessage(sessionId: string, messageId: string): Promise<boolean> {
        return this.store.hasMessage(sessionId, messageId);
    }

    async readEvents(sessionId: string, limit?: number) {
        return this.store.readEvents(sessionId, limit);
    }

    async readTodos(sessionId: string): Promise<BackendTodoRow[]> {
        return this.skills.readTodos(sessionId);
    }

    async readContextSnapshot(sessionId: string): Promise<BackendContextSnapshot | null> {
        const usage = this.skills.getLastUsage(sessionId);
        if (!usage) return null;
        return {
            input: usage.in,
            output: usage.out,
            reasoning: usage.reasoning,
            cacheRead: usage.cacheRead,
            cacheWrite: usage.cacheWrite,
        };
    }

    storeError(): string | null {
        return this.lastError || this.store?.lastWriteError() || null;
    }

    lastActivityAt(sessionId: string): number | null {
        return this.store.get(sessionId)?.time_updated ?? null;
    }

    async listProviders(): Promise<DurevProviderInfo[]> {
        return this.skills.listProviders();
    }

    async listModels(): Promise<BackendModelInfo[]> {
        const refs = await this.skills.listModels();
        return refs.map((m) => ({
            id: m.id,
            providerID: m.providerID || m.provider,
            name: m.name || m.id,
            tool_call: true,
            ...(typeof m.enabled === 'boolean' ? { enabled: m.enabled } : {}),
            ...(m.variants && m.variants.length > 0 ? { variants: m.variants } : {}),
            ...(m.cost ? { cost: m.cost } : {}),
            ...(m.limit ? { limit: m.limit } : {}),
        }));
    }

    async getModelLimit(modelId: string): Promise<number | null> {
        return this.skills.modelContextLimit(modelId);
    }

    async listAgents(): Promise<BackendAgentInfo[]> {
        return [
            {
                id: 'build',
                name: 'Build',
                mode: 'primary',
                permissions: [{ action: 'edit', resource: '*', effect: 'allow' }],
            },
            {
                id: 'plan',
                name: 'Plan',
                mode: 'primary',
                permissions: [
                    { action: 'edit', resource: '*', effect: 'deny' },
                    { action: 'write', resource: '*', effect: 'deny' },
                ],
            },
        ];
    }

    async setAgent(sessionId: string, agent: string): Promise<boolean> {
        return this.store.setAgent(sessionId, agent);
    }

    async setModel(sessionId: string, model: { id: string; providerID: string; variant?: string }): Promise<boolean> {
        const id = model.id.includes('/') ? model.id : `${model.providerID}/${model.id}`;
        const variant = model.variant && model.variant.trim() ? `#${model.variant.trim()}` : '';
        return this.store.setModel(sessionId, `${id}${variant}`);
    }

    async listPermissions(sessionId: string): Promise<BackendPermissionRequest[]> {
        const rows = await this.skills.listPermissions(sessionId);
        return rows.map((p) => ({
            id: p.id,
            sessionID: sessionId,
            action: p.action,
            resources: [p.resource],
            message: p.resource,
        }));
    }

    async replyPermission(sessionId: string, requestId: string, decision: BackendPermissionDecision): Promise<boolean> {
        const target = decision === 'always'
            ? (await this.skills.listPermissions(sessionId)).find((p) => p.id === requestId)
            : null;
        const ok = await this.skills.replyPermission(sessionId, requestId, decision === 'reject' ? 'deny' : 'once');
        if (ok && decision === 'always' && target) {
            const pattern = this.skills.suggestPattern(target.action, target.resource);
            const root = this.store.get(sessionId)?.directory || '';
            await this.skills.addAlwaysRule(target.action, pattern, root);
        }
        return ok;
    }

    async setSessionPermissions(sessionId: string, rules: BackendSessionPermissionRule[]): Promise<boolean> {
        return this.store.setRules(sessionId, rules);
    }

    async listQuestions(sessionId: string): Promise<BackendQuestionRequest[]> {
        const rows = await this.skills.listQuestions(sessionId);
        return rows.map((q) => ({
            id: q.id,
            sessionID: sessionId,
            questions: q.items.map((item) => ({
                question: item.question,
                options: item.options.map((o) => (typeof o === 'string' ? { label: o } : o)),
                multiple: item.multiple,
            })),
        }));
    }

    async replyQuestion(sessionId: string, requestId: string, answers: string[][]): Promise<boolean> {
        return this.skills.replyQuestion(sessionId, requestId, answers);
    }

    async analyze(params: DurevAnalyzeParams): Promise<DurevDiffStat> {
        return this.skills.analyze(params);
    }

    async review(params: DurevAnalyzeParams): Promise<DurevReview> {
        return this.skills.review(params);
    }

    async chat(messages: ProviderChatMessage[], opts?: { model?: string; maxTokens?: number; userId?: string; tools?: AgentToolSpec[]; signal?: AbortSignal }): Promise<string> {
        return this.skills.chat(messages, opts);
    }

    resolveModel(): DurevModelRef {
        return this.skills.resolveModel();
    }

    async appendEvent(session: string, kind: string, text: string) {
        // readEvents() is backed by EngineStore. Writing through skills here
        // produced events that readEvents() could never see.
        const time = Date.now();
        const stored = this.store.appendEvent(session, { kind: 'raw', name: kind, text, time });
        return { key: stored.key, kind, text, time };
    }

    async requestPermission(session: string, action: string, resource: string) {
        return this.skills.requestPermission(session, action, resource);
    }

    async askQuestion(session: string, question: string, options: string[], multiple = false) {
        return this.skills.askQuestion(session, question, options, multiple);
    }

    async putTodos(session: string, contents: string[]) {
        return this.skills.putTodos(session, contents);
    }

    async completeTodo(session: string, position: number): Promise<boolean> {
        return this.skills.completeTodo(session, position);
    }

    checkRules(root: string, tool: string, input: string) {
        return this.skills.checkRules(root, tool, input);
    }

    suggestPattern(tool: string, input: string): string {
        return this.skills.suggestPattern(tool, input);
    }

    async addAlwaysRule(tool: string, pattern: string): Promise<boolean> {
        return this.skills.addAlwaysRule(tool, pattern);
    }

    async listAlwaysRules() {
        return this.skills.listAlwaysRules();
    }

    async removeAlwaysRule(tool: string, pattern: string, root = ''): Promise<boolean> {
        return this.skills.removeAlwaysRule(tool, pattern, root);
    }

    async runToolLocal(root: string, kind: 'read' | 'write', args: string[]) {
        return this.skills.runToolLocal(root, kind, args);
    }

    async runGatedTool(root: string, session: string, permId: string, tool: string, args: string[]) {
        return this.skills.runGatedTool(root, session, permId, tool, args);
    }

    runAgent(session: string, prompt: string, opts: Parameters<DurevcodeSkills['runAgent']>[2]) {
        return this.skills.runAgent(session, prompt, opts);
    }

    interrupt(session: string): boolean {
        return this.skills.interrupt(session);
    }

    agentBusy(session: string): boolean {
        return this.skills.agentBusy(session);
    }

    getAgentContext(session: string) {
        return this.skills.getAgentContext(session);
    }

    lastAnsweredModel(): string | null {
        return this.skills.lastAnsweredModel();
    }

    hasUserKey(userId: string, provider: string): boolean {
        return this.skills.hasUserKey(userId, provider);
    }

    async saveUserKey(userId: string, provider: string, key: string): Promise<boolean> {
        return this.skills.saveUserKey(userId, provider, key);
    }

    getMetrics() {
        return this.skills.getMetrics();
    }

    resetMetrics(): void {
        this.skills.resetMetrics();
    }

    isReady(): boolean {
        return this.skills?.isReady() || false;
    }
}
