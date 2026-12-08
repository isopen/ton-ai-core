import { BasePlugin } from '@ton-ai/core';
import { CloudRuComponents } from './components';
import { CloudRuSkills } from './skills';
import {
    CloudRuConfig,
    CloudRuMessage,
    CloudRuResponse,
    CloudRuCompletionParams,
    CloudRuStreamChunk,
    CloudRuModel,
} from './types';

export * from './components';
export * from './skills';
export * from './types';

export class CloudRuPlugin extends BasePlugin<CloudRuConfig> {
    readonly metadata = {
        name: 'cloudru',
        version: '0.1.0',
        description: 'Cloud.ru Foundation Models integration for TON AI Core',
        author: 'TON AI Core Team',
        dependencies: [] as string[],
    };

    private components!: CloudRuComponents;
    private skills!: CloudRuSkills;

    protected async onInit() {
        if (!this.config.apiKey) {
            throw new Error('Cloud.ru requires apiKey');
        }
        this.components = new CloudRuComponents();
        this.skills = new CloudRuSkills(this.context, this.components, this.config);
    }

    async onActivate() {
        this.events.emit('cloudru:ready');
    }

    async onDeactivate() {
        this.components.cleanup();
        this.events.emit('cloudru:deactivated');
    }

    async shutdown() {
        this.components.cleanup();
        this.initialized = false;
    }

    async onConfigChange(newConfig: Record<string, any>) {
        this.config = { ...this.config, ...newConfig };
        this.skills.updateConfig(this.config);
        this.events.emit('cloudru:config:updated');
    }

    async chatCompletion(params: CloudRuCompletionParams): Promise<CloudRuResponse> {
        this.checkInitialized();
        return this.skills.chatCompletion(params);
    }

    async streamCompletion(params: CloudRuCompletionParams): Promise<AsyncGenerator<CloudRuStreamChunk, void, unknown>> {
        this.checkInitialized();
        return this.skills.streamCompletion(params);
    }

    async simpleChat(message: string, systemPrompt?: string): Promise<string> {
        this.checkInitialized();
        return this.skills.simpleChat(message, systemPrompt);
    }

    async chatWithHistory(messages: CloudRuMessage[]): Promise<string> {
        this.checkInitialized();
        return this.skills.chatWithHistory(messages);
    }

    async getModels(): Promise<CloudRuModel[]> {
        this.checkInitialized();
        return this.skills.getModels();
    }

    getDefaultModel(): string {
        this.checkInitialized();
        return this.skills.getDefaultModel();
    }

    getMetrics() {
        this.checkInitialized();
        return this.skills.getMetrics();
    }

    resetMetrics(): void {
        this.checkInitialized();
        this.skills.resetMetrics();
    }

    isReady(): boolean {
        return this.skills?.isReady() || false;
    }
}
