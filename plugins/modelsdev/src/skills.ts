import { fetchModelsDevCatalog } from './catalog';
import type { ModelsDevCatalogModel, ModelsDevConfig } from './types';

const DEFAULT_CACHE_TTL_MS = 60 * 60 * 1000;

export class ModelsDevSkills {
    private cached: ModelsDevCatalogModel[] | null = null;
    private cachedAt = 0;
    private inFlight: Promise<ModelsDevCatalogModel[]> | null = null;

    constructor(private readonly config: ModelsDevConfig) {}

    async listModels(signal?: AbortSignal): Promise<ModelsDevCatalogModel[]> {
        const ttl = Math.max(0, this.config.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS);
        if (this.cached && Date.now() - this.cachedAt < ttl) return this.cached;
        if (this.inFlight) return this.inFlight;

        this.inFlight = (async () => {
            const models = await fetchModelsDevCatalog({
                url: this.config.url,
                timeoutMs: this.config.timeoutMs,
                freeOnly: this.config.freeOnly !== false,
                signal,
            });
            this.cached = models;
            this.cachedAt = Date.now();
            return models;
        })();

        try {
            return await this.inFlight;
        } finally {
            this.inFlight = null;
        }
    }

    clearCache(): void {
        this.cached = null;
        this.cachedAt = 0;
        this.inFlight = null;
    }
}
