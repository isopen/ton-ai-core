import { BasePlugin } from '@ton-ai/core';
import { OpencodeSkills } from './skills';
import { OPENCODE_SERVER_DEFAULT_URL } from './types';
import { SpawnedProcess } from './serve';
import { ContextSnapshot, EventStatusListener, EventStreamStatus, ModelApiInfo, OpencodeConfig, OpencodeServerEvent, PermissionDecision, PermissionRequest, PromptReceipt, QuestionRequest, RadarEvent, SessionAgentInfo, SessionEvent, SessionPermissionRule, SessionRow, TodoRow } from './types';

export * from './types';
export * from './skills';
export { opencodeChildEnv } from './skills';
export * from './projector';
export * from './store';
export * from './serve';

export class OpencodePlugin extends BasePlugin<OpencodeConfig> {
    readonly metadata = {
        name: 'opencode',
        version: '0.1.0',
        description: 'Local opencode server integration (sessions, messages, todos)',
        author: 'TON AI Core Team',
        dependencies: [] as string[]
    };

    private skills!: OpencodeSkills;

    protected defaults(): Partial<OpencodeConfig> {
        return {
            baseUrl: process.env.OPENCODE_SERVER_URL || OPENCODE_SERVER_DEFAULT_URL,
            timeoutMs: 10000,
            maxRetries: 2,
            dbPath: process.env.OPENCODE_DB_PATH || '',
            autoServe: process.env.OPENCODE_AUTO_SERVE !== '0',
            binPath: process.env.OPENCODE_BIN || 'opencode',
            serverUsername: process.env.OPENCODE_SERVER_USERNAME || 'opencode',
            serverPassword: process.env.OPENCODE_SERVER_PASSWORD || '',
        };
    }

    protected async onInit() {
        this.logger.info('Initializing opencode plugin...');
        this.skills = new OpencodeSkills(this.context, this.config);
        this.logger.info('opencode plugin initialized');
    }

    async onActivate() {
        this.logger.info('opencode plugin activated');
        const reachable = await this.skills.ensureServer();
        if (reachable) {
            this.logger.info(`opencode server reachable at ${this.config.baseUrl}`);
        } else {
            this.logger.warn('opencode server unavailable, session control is degraded');
        }
        this.events.emit('opencode:activated', { baseUrl: this.config.baseUrl, managed: this.skills.ownsManagedServer() });
    }

    async onDeactivate() {
        this.logger.info('opencode plugin deactivated');
        this.skills.close();
        this.events.emit('opencode:deactivated');
    }

    async suspend(): Promise<void> {
        this.skills.suspend();
        this.logger.info('opencode plugin suspended, server kept warm');
        this.events.emit('opencode:suspended');
    }

    async resume(): Promise<boolean> {
        const reachable = await this.skills.resume();
        this.logger.info(`opencode plugin resumed, server ${reachable ? 'reachable' : 'unavailable'}`);
        this.events.emit('opencode:resumed', { reachable, managed: this.skills.ownsManagedServer() });
        return reachable;
    }

    isSuspended(): boolean {
        return this.skills.isSuspended();
    }

    async shutdown() {
        this.logger.info('opencode plugin shutting down...');
        this.skills.close();
        this.initialized = false;
    }

    async onConfigChange(newConfig: Record<string, unknown>) {
        const merged = { ...this.config, ...newConfig } as OpencodeConfig;
        this.config = merged;
        this.logger.info('opencode config updated');
        this.skills.configure(merged);
        this.events.emit('opencode:config:updated');
    }

    async waitForReady(timeout?: number): Promise<void> {
        this.checkInitialized();
        return this.skills.waitForReady(timeout);
    }

    isReady(): boolean {
        return this.skills.isReady();
    }

    setBaseUrl(baseUrl: string): void {
        this.checkInitialized();
        this.config.baseUrl = baseUrl;
        this.skills.setBaseUrl(baseUrl);
        this.events.emit('opencode:base-url:updated');
    }

    async health(): Promise<boolean> {
        this.checkInitialized();
        return this.skills.health();
    }

    async ensureServer(): Promise<boolean> {
        this.checkInitialized();
        return this.skills.ensureServer();
    }

    async listSessions(directory?: string, limit?: number): Promise<SessionRow[]> {
        this.checkInitialized();
        return this.skills.listSessions(directory, limit);
    }

    async getSession(sessionId: string): Promise<SessionRow | null> {
        this.checkInitialized();
        return this.skills.getSession(sessionId);
    }

    async readEvents(sessionId: string, limit?: number): Promise<SessionEvent[]> {
        this.checkInitialized();
        return this.skills.readEvents(sessionId, limit);
    }

    async readTodos(sessionId: string): Promise<TodoRow[]> {
        this.checkInitialized();
        return this.skills.readTodos(sessionId);
    }

    async readContextSnapshot(sessionId: string): Promise<ContextSnapshot | null> {
        this.checkInitialized();
        return this.skills.readContextSnapshot(sessionId);
    }

    storeError(): string | null {
        this.checkInitialized();
        return this.skills.storeError();
    }

    lastActivityAt(sessionId: string): number | null {
        this.checkInitialized();
        return this.skills.lastActivityAt(sessionId);
    }

    async getModelLimit(modelId: string): Promise<number | null> {
        this.checkInitialized();
        return this.skills.getModelLimit(modelId);
    }

    async listModels(): Promise<ModelApiInfo[]> {
        this.checkInitialized();
        return this.skills.listModels();
    }

    async listProviders(): Promise<import('./types').ProviderApiInfo[]> {
        this.checkInitialized();
        return this.skills.listProviders();
    }

    async getUsageLimits(): Promise<import('./types').UsageLimitsInfo | null> {
        this.checkInitialized();
        return this.skills.getUsageLimits();
    }

    async listSkills(): Promise<import('./types').SkillApiInfo[]> {
        this.checkInitialized();
        return this.skills.listSkills();
    }

    async deleteSession(sessionId: string): Promise<boolean> {
        this.checkInitialized();
        return this.skills.deleteSession(sessionId);
    }

    async listAgents(): Promise<SessionAgentInfo[]> {
        this.checkInitialized();
        return this.skills.listAgents();
    }

    async setAgent(sessionId: string, agent: string): Promise<boolean> {
        this.checkInitialized();
        return this.skills.setAgent(sessionId, agent);
    }

    async setModel(sessionId: string, model: { id: string; providerID: string; variant?: string }): Promise<boolean> {
        this.checkInitialized();
        return this.skills.setModel(sessionId, model);
    }

    async setSessionPermissions(sessionId: string, rules: SessionPermissionRule[]): Promise<boolean> {
        this.checkInitialized();
        return this.skills.setSessionPermissions(sessionId, rules);
    }

    async getSessionPermissions(sessionId: string): Promise<SessionPermissionRule[] | null> {
        this.checkInitialized();
        return this.skills.getSessionPermissions(sessionId);
    }

    async sendPrompt(sessionId: string, text: string): Promise<PromptReceipt> {
        this.checkInitialized();
        return this.skills.sendPrompt(sessionId, text);
    }

    async interruptSession(sessionId: string): Promise<boolean> {
        this.checkInitialized();
        return this.skills.interruptSession(sessionId);
    }

    subscribeEvents(handler: (event: OpencodeServerEvent) => void, onState?: EventStatusListener): () => void {
        this.checkInitialized();
        return this.skills.subscribeEvents(handler, onState);
    }

    eventStreamStatus(): EventStreamStatus {
        this.checkInitialized();
        return this.skills.eventStreamStatus();
    }

    async hasMessage(sessionId: string, messageId: string): Promise<boolean> {
        this.checkInitialized();
        return this.skills.hasMessage(sessionId, messageId);
    }

    spawnRun(sessionId: string, text: string): SpawnedProcess {
        this.checkInitialized();
        return this.skills.spawnRun(sessionId, text);
    }

    async createSession(directory: string): Promise<SessionRow> {
        this.checkInitialized();
        return this.skills.createSession(directory);
    }

    async listPermissions(sessionId: string): Promise<PermissionRequest[]> {
        this.checkInitialized();
        return this.skills.listPermissions(sessionId);
    }

    async replyPermission(sessionId: string, requestId: string, decision: PermissionDecision): Promise<boolean> {
        this.checkInitialized();
        return this.skills.replyPermission(sessionId, requestId, decision);
    }

    async listQuestions(sessionId: string): Promise<QuestionRequest[]> {
        this.checkInitialized();
        return this.skills.listQuestions(sessionId);
    }

    async replyQuestion(sessionId: string, requestId: string, answers: string[][]): Promise<boolean> {
        this.checkInitialized();
        return this.skills.replyQuestion(sessionId, requestId, answers);
    }

    async renameSession(sessionId: string, title: string): Promise<boolean> {
        this.checkInitialized();
        return this.skills.renameSession(sessionId, title);
    }
}
