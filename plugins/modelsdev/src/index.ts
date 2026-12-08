import { BasePlugin } from '@ton-ai/core';
import { ModelsDevSkills } from './skills';
import type { ModelsDevCatalogModel, ModelsDevConfig } from './types';

export * from './catalog';
export * from './skills';
export * from './types';

export class ModelsDevPlugin extends BasePlugin<ModelsDevConfig> {
    readonly metadata = {
        name: 'modelsdev',
        version: '0.1.0',
        description: 'models.dev catalog provider, free models by default',
        author: 'TON AI Core Team',
        dependencies: [] as string[],
    };

    private skills!: ModelsDevSkills;

    protected defaults(): Partial<ModelsDevConfig> {
        return {
            timeoutMs: 10000,
            freeOnly: true,
            cacheTtlMs: 60 * 60 * 1000,
        };
    }

    protected async onInit(): Promise<void> {
        this.skills = new ModelsDevSkills(this.config);
    }

    async onActivate(): Promise<void> {
        this.events.emit('modelsdev:ready');
    }

    async onDeactivate(): Promise<void> {
        this.events.emit('modelsdev:deactivated');
    }

    async shutdown(): Promise<void> {
        this.skills.clearCache();
        this.initialized = false;
    }

    async listModels(signal?: AbortSignal): Promise<ModelsDevCatalogModel[]> {
        this.checkInitialized();
        return this.skills.listModels(signal);
    }

    clearCache(): void {
        this.skills.clearCache();
    }
}
