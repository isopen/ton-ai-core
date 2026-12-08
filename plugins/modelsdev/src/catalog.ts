import type { ModelsDevCatalogModel, ModelsDevServerModel } from './types';

export const MODELS_DEV_API_URL = 'https://models.dev/api.json';
export const MODELS_DEV_MODEL_SCHEMA_URL = 'https://models.dev/model-schema.json';
export const MODELS_DEV_MODEL_REF_MAX_LENGTH = 57;
export const MODELS_DEV_NATIVE_PROVIDER_ID = 'opencode';

const CALLBACK_SAFE_MODEL_ID = /^[A-Za-z0-9._:/@+~=-]+$/;

export interface ModelsDevOptions {
    url?: string;
    signal?: AbortSignal;
    timeoutMs?: number;
    freeOnly?: boolean;
}

export interface ParseModelsDevOptions {
    freeOnly?: boolean;
}

export interface MergeModelCatalogOptions {
    appendLocal?: boolean;
}

interface ModelsDevCost {
    [key: string]: unknown;
}

interface ModelsDevModel {
    id?: unknown;
    name?: unknown;
    status?: unknown;
    reasoning?: unknown;
    tool_call?: unknown;
    reasoning_options?: unknown;
    modalities?: unknown;
    limit?: unknown;
    cost?: ModelsDevCost;
}

interface ModelsDevProvider {
    id?: unknown;
    name?: unknown;
    models?: Record<string, ModelsDevModel>;
}

function asString(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
}

export function qualifyModelRef(providerID: string | undefined, id: string): string {
    const cleanId = id.trim();
    if (!cleanId) return '';
    if (providerID && providerID !== MODELS_DEV_NATIVE_PROVIDER_ID && !cleanId.includes('/')) {
        return `${providerID}/${cleanId}`;
    }
    return cleanId;
}

export function parseModelRef(ref: string): { providerID?: string; id: string } {
    const clean = ref.trim();
    const slash = clean.indexOf('/');
    if (slash <= 0 || slash === clean.length - 1) return { id: clean };
    return { providerID: clean.slice(0, slash), id: clean.slice(slash + 1) };
}

export function isFreeCost(cost: unknown): boolean {
    if (!cost || typeof cost !== 'object' || Array.isArray(cost)) return false;
    const values = Object.values(cost as ModelsDevCost);
    return values.length > 0 && values.every((value) => typeof value === 'number' && Number.isFinite(value) && value === 0);
}

function reasoningVariants(value: unknown): Array<{ id?: string }> {
    if (!Array.isArray(value)) return [];
    const out: Array<{ id?: string }> = [];
    for (const option of value) {
        if (!option || typeof option !== 'object' || Array.isArray(option)) continue;
        const record = option as Record<string, unknown>;
        if (asString(record.type) !== 'effort' || !Array.isArray(record.values)) continue;
        for (const raw of record.values) {
            const effort = asString(raw);
            if (effort && !out.some((variant) => variant.id === effort)) out.push({ id: effort });
        }
    }
    return out;
}

export function parseModelsDevCatalog(
    payload: unknown,
    options: ParseModelsDevOptions = {},
): ModelsDevCatalogModel[] {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return [];
    const freeOnly = options.freeOnly !== false;
    const out: ModelsDevCatalogModel[] = [];
    const providers = payload as Record<string, unknown>;

    for (const [providerKey, rawProvider] of Object.entries(providers)) {
        if (!rawProvider || typeof rawProvider !== 'object' || Array.isArray(rawProvider)) continue;
        const provider = rawProvider as ModelsDevProvider;
        const providerID = asString(provider.id) || providerKey;
        if (!provider.models || typeof provider.models !== 'object' || Array.isArray(provider.models)) continue;

        for (const [modelKey, rawModel] of Object.entries(provider.models)) {
            if (!rawModel || typeof rawModel !== 'object' || Array.isArray(rawModel)) continue;
            const model = rawModel as ModelsDevModel;
            if (freeOnly && !isFreeCost(model.cost)) continue;
            const rawId = asString(model.id) || modelKey;
            const qualified = qualifyModelRef(providerID, rawId);
            if (!qualified || qualified.length > MODELS_DEV_MODEL_REF_MAX_LENGTH) continue;
            if (!CALLBACK_SAFE_MODEL_ID.test(qualified)) continue;
            const status = asString(model.status);
            if (status === 'deprecated') continue;

            const name = asString(model.name) || rawId;
            const variants = reasoningVariants(model.reasoning_options);
            out.push({
                id: qualified,
                providerID,
                name,
                status: 'catalog',
                ...(variants.length > 0 ? { variants } : {}),
                ...(typeof model.reasoning === 'boolean' ? { reasoning: model.reasoning } : {}),
                ...(typeof model.tool_call === 'boolean' ? { tool_call: model.tool_call } : {}),
                ...(model.cost ? { cost: model.cost } : {}),
                ...(model.limit && typeof model.limit === 'object' && !Array.isArray(model.limit)
                    ? { limit: model.limit as ModelsDevCatalogModel['limit'] }
                    : {}),
                ...(model.modalities && typeof model.modalities === 'object' && !Array.isArray(model.modalities)
                    ? { modalities: model.modalities as ModelsDevCatalogModel['modalities'] }
                    : {}),
            });
        }
    }
    return out;
}

export async function fetchModelsDevCatalog(options: ModelsDevOptions = {}): Promise<ModelsDevCatalogModel[]> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.max(1000, options.timeoutMs ?? 10000));
    const onAbort = (): void => controller.abort();
    if (options.signal) {
        if (options.signal.aborted) controller.abort();
        else options.signal.addEventListener('abort', onAbort, { once: true });
    }
    try {
        const response = await fetch(options.url || MODELS_DEV_API_URL, {
            headers: { Accept: 'application/json' },
            signal: controller.signal,
        });
        if (!response.ok) throw new Error(`models.dev catalog failed: HTTP ${response.status}`);
        const payload: unknown = await response.json();
        return parseModelsDevCatalog(payload, { freeOnly: options.freeOnly !== false });
    } finally {
        clearTimeout(timer);
        options.signal?.removeEventListener('abort', onAbort);
    }
}

export function mergeOpenCodeFreeModels(
    catalog: ModelsDevCatalogModel[],
    serverModels: ModelsDevServerModel[],
): ModelsDevCatalogModel[] {
    const freeByRef = new Map<string, ModelsDevCatalogModel>();
    for (const model of catalog) {
        if (model.providerID !== MODELS_DEV_NATIVE_PROVIDER_ID) continue;
        const ref = qualifyModelRef(model.providerID, model.id);
        if (!ref) continue;
        freeByRef.set(ref, { ...model, id: ref, providerID: MODELS_DEV_NATIVE_PROVIDER_ID });
    }
    if (serverModels.length === 0) return [...freeByRef.values()];

    const out: ModelsDevCatalogModel[] = [];
    const seen = new Set<string>();
    for (const server of serverModels) {
        if (server.status === 'deprecated') continue;
        const ref = qualifyModelRef(server.providerID, server.id);
        if (!ref || seen.has(ref)) continue;
        const free = freeByRef.get(ref);
        if (!free) continue;
        seen.add(ref);
        out.push({
            ...free,
            ...server,
            id: ref,
            providerID: MODELS_DEV_NATIVE_PROVIDER_ID,
            name: server.name || free.name,
            status: server.status && server.status !== 'deprecated' ? server.status : free.status,
            variants: server.variants && server.variants.length > 0 ? server.variants : free.variants,
            capabilities: server.capabilities || free.capabilities,
            modalities: server.modalities || free.modalities,
            limit: server.limit || free.limit,
            reasoning: server.reasoning ?? free.reasoning,
            tool_call: server.tool_call ?? free.tool_call,
            cost: free.cost,
        });
    }
    return out;
}

export function mergeModelCatalog(
    catalog: ModelsDevCatalogModel[],
    serverModels: ModelsDevServerModel[],
    options: MergeModelCatalogOptions = {},
): ModelsDevCatalogModel[] {
    const byRef = new Map(catalog.map((model) => [model.id, model]));
    const appendLocal = options.appendLocal === true;

    for (const model of serverModels) {
        const ref = qualifyModelRef(model.providerID, model.id);
        if (!ref) continue;
        const existing = byRef.get(ref);
        if (!existing) {
            if (!appendLocal) continue;
            byRef.set(ref, {
                ...model,
                id: ref,
                providerID: model.providerID || parseModelRef(ref).providerID || MODELS_DEV_NATIVE_PROVIDER_ID,
                status: model.status || 'configured',
            });
            continue;
        }
        byRef.set(ref, {
            ...existing,
            name: model.name || existing.name,
            status: model.status && model.status !== 'deprecated' ? model.status : existing.status,
            variants: model.variants && model.variants.length > 0 ? model.variants : existing.variants,
            capabilities: model.capabilities || existing.capabilities,
            modalities: model.modalities || existing.modalities,
            limit: model.limit || existing.limit,
            reasoning: model.reasoning ?? existing.reasoning,
            tool_call: model.tool_call ?? existing.tool_call,
        });
    }
    return [...byRef.values()];
}

export async function listModelsDevCatalogModels(options: ModelsDevOptions = {}): Promise<ModelsDevCatalogModel[]> {
    return fetchModelsDevCatalog(options);
}
