import { BasePlugin } from '@ton-ai/core';
import { HuggingFaceComponents } from './components';
import { HuggingFaceSkills } from './skills';
import {
    HuggingFaceConfig,
    HuggingFaceMessage,
    HuggingFaceResponse,
    HuggingFaceCompletionParams,
    HuggingFaceStreamChunk,
    HuggingFaceModel,
} from './types';

export * from './components';
export * from './skills';
export * from './types';

export class HuggingFacePlugin extends BasePlugin<HuggingFaceConfig> {
    readonly metadata = {
        name: 'huggingface',
        version: '0.1.0',
        description: 'Hugging Face local inference plugin for TON AI Core',
        author: 'TON AI Core Team',
        dependencies: [] as string[],
    };

    private components!: HuggingFaceComponents;
    private skills!: HuggingFaceSkills;

    protected async onInit() {
        this.components = new HuggingFaceComponents();
        this.skills = new HuggingFaceSkills(this.context, this.components, this.config);
    }

    async onActivate() {
        this.events.emit('huggingface:ready');
    }

    async onDeactivate() {
        this.components.cleanup();
        this.events.emit('huggingface:deactivated');
    }

    async shutdown() {
        this.components.cleanup();
        this.initialized = false;
    }

    async onConfigChange(newConfig: Record<string, any>) {
        this.config = { ...this.config, ...newConfig };
        this.skills.updateConfig(this.config);
        this.events.emit('huggingface:config:updated');
    }

    async chatCompletion(params: HuggingFaceCompletionParams): Promise<HuggingFaceResponse> {
        this.checkInitialized();
        return this.skills.chatCompletion(params);
    }

    async streamCompletion(params: HuggingFaceCompletionParams): Promise<AsyncGenerator<HuggingFaceStreamChunk, void, unknown>> {
        this.checkInitialized();
        return this.skills.streamCompletion(params);
    }

    async simpleChat(message: string, systemPrompt?: string): Promise<string> {
        this.checkInitialized();
        return this.skills.simpleChat(message, systemPrompt);
    }

    async chatWithHistory(messages: HuggingFaceMessage[]): Promise<string> {
        this.checkInitialized();
        return this.skills.chatWithHistory(messages);
    }

    async getModels(): Promise<HuggingFaceModel[]> {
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
