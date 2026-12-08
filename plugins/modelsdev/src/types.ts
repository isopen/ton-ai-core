export interface ModelsDevConfig {
    [key: string]: unknown;
    url?: string;
    timeoutMs?: number;
    freeOnly?: boolean;
    cacheTtlMs?: number;
}

export interface ModelVariantInfo {
    id?: string;
}

export interface ModelsDevServerModel {
    id: string;
    providerID?: string;
    name?: string;
    status?: string;
    enabled?: boolean;
    variants?: ModelVariantInfo[];
    capabilities?: {
        tools?: boolean;
        input?: string[];
        output?: string[];
    };
    modalities?: {
        input?: string[];
        output?: string[];
    };
    attachment?: boolean;
    reasoning?: boolean;
    tool_call?: boolean;
    limit?: {
        context?: number;
        input?: number;
        output?: number;
    };
    cost?: Record<string, unknown> | Array<Record<string, unknown>>;
}

export interface ModelsDevCatalogModel extends ModelsDevServerModel {
    id: string;
    providerID: string;
}
