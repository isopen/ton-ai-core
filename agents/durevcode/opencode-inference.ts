import { promises as fs } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { ModelApiInfo } from '@ton-ai/opencode';
import { qualifyModelRef } from '@ton-ai/modelsdev';

const INFERENCE_URLS: ReadonlyArray<{ url: string; providerID: string }> = [
    { url: 'https://opencode.ai/inference/v1/models', providerID: 'opencode' },
    { url: 'https://opencode.ai/inference/go/v1/models', providerID: 'opencode-go' },
];
const INFERENCE_TIMEOUT_MS = 8000;
const INFERENCE_CACHE_TTL_MS = 60_000;

let inferenceCache: { at: number; models: ModelApiInfo[] } | null = null;

function numberValue(value: unknown): number | undefined {
    return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

export function normalizeInferenceCost(raw: unknown): ModelApiInfo['cost'] | undefined {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
    const record = raw as Record<string, unknown>;
    const text = record.text;
    if (text && typeof text === 'object' && !Array.isArray(text)) {
        const textRecord = text as Record<string, unknown>;
        const input = textRecord.input && typeof textRecord.input === 'object' && !Array.isArray(textRecord.input)
            ? textRecord.input as Record<string, unknown>
            : {};
        const output = textRecord.output && typeof textRecord.output === 'object' && !Array.isArray(textRecord.output)
            ? textRecord.output as Record<string, unknown>
            : {};
        const cache = input.cache && typeof input.cache === 'object' && !Array.isArray(input.cache)
            ? input.cache as Record<string, unknown>
            : {};
        return {
            input: numberValue(input.price) ?? 0,
            output: numberValue(output.price) ?? 0,
            cache: {
                read: numberValue(cache.read) ?? 0,
                write: numberValue(cache.write) ?? 0,
            },
        };
    }
    const input = numberValue(record.input);
    const output = numberValue(record.output);
    if (input === undefined && output === undefined) return undefined;
    const cacheRecord = record.cache && typeof record.cache === 'object' && !Array.isArray(record.cache)
        ? record.cache as Record<string, unknown>
        : {};
    return {
        input: input ?? 0,
        output: output ?? 0,
        cache: {
            read: numberValue(cacheRecord.read) ?? 0,
            write: numberValue(cacheRecord.write) ?? 0,
        },
    };
}

function inferenceVariants(capabilities: unknown): Array<{ id: string }> {
    if (!capabilities || typeof capabilities !== 'object' || Array.isArray(capabilities)) return [];
    const reasoning = (capabilities as Record<string, unknown>).reasoning;
    if (!reasoning || typeof reasoning !== 'object' || Array.isArray(reasoning)) return [];
    const effort = (reasoning as Record<string, unknown>).effort;
    if (!Array.isArray(effort)) return [];
    const out: Array<{ id: string }> = [];
    for (const value of effort) {
        if (typeof value !== 'string') continue;
        const id = value.trim();
        if (id && !out.some((variant) => variant.id === id)) out.push({ id });
    }
    return out;
}

function inferenceLimit(raw: unknown): ModelApiInfo['limit'] | undefined {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
    const record = raw as Record<string, unknown>;
    const context = numberValue(record.context);
    const input = numberValue(record.input);
    const output = numberValue(record.output);
    if (context === undefined && input === undefined && output === undefined) return undefined;
    return {
        ...(context !== undefined ? { context } : {}),
        ...(input !== undefined ? { input } : {}),
        ...(output !== undefined ? { output } : {}),
    };
}

function inferenceCapabilities(raw: unknown, modalities: unknown): ModelApiInfo['capabilities'] | undefined {
    const record = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
    const tools = record.tools && typeof record.tools === 'object' && !Array.isArray(record.tools)
        ? record.tools as Record<string, unknown>
        : {};
    const modalityRecord = modalities && typeof modalities === 'object' && !Array.isArray(modalities)
        ? modalities as Record<string, unknown>
        : {};
    const input = Array.isArray(modalityRecord.input) ? modalityRecord.input.filter((value): value is string => typeof value === 'string') : [];
    const output = Array.isArray(modalityRecord.output) ? modalityRecord.output.filter((value): value is string => typeof value === 'string') : [];
    if (typeof tools.supported !== 'boolean' && input.length === 0 && output.length === 0) return undefined;
    return {
        ...(typeof tools.supported === 'boolean' ? { tools: tools.supported } : {}),
        ...(input.length > 0 ? { input } : {}),
        ...(output.length > 0 ? { output } : {}),
    };
}

export function normalizeInferenceModel(raw: unknown, providerID: string): ModelApiInfo | null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const record = raw as Record<string, unknown>;
    const id = typeof record.id === 'string' ? record.id.trim() : '';
    if (!id || record.type !== 'chat' || record.status === 'deprecated') return null;
    const cost = normalizeInferenceCost(record.cost);
    const variants = inferenceVariants(record.capabilities);
    const limit = inferenceLimit(record.limit);
    const capabilities = inferenceCapabilities(record.capabilities, record.modalities);
    const modalities = record.modalities && typeof record.modalities === 'object' && !Array.isArray(record.modalities)
        ? record.modalities as ModelApiInfo['modalities']
        : undefined;
    return {
        id,
        providerID,
        name: typeof record.name === 'string' && record.name.trim() ? record.name : id,
        status: typeof record.status === 'string' ? record.status : 'active',
        enabled: true,
        ...(cost ? { cost } : {}),
        ...(variants.length > 0 ? { variants } : {}),
        ...(limit ? { limit } : {}),
        ...(capabilities ? { capabilities } : {}),
        ...(modalities ? { modalities } : {}),
        ...(typeof record.reasoning === 'boolean' ? { reasoning: record.reasoning } : {}),
        ...(typeof record.tool_call === 'boolean' ? { tool_call: record.tool_call } : {}),
    };
}

export function parseInferenceModels(payload: unknown, providerID: string): ModelApiInfo[] {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return [];
    const data = (payload as { data?: unknown }).data;
    if (!Array.isArray(data)) return [];
    const out: ModelApiInfo[] = [];
    for (const item of data) {
        const model = normalizeInferenceModel(item, providerID);
        if (model) out.push(model);
    }
    return out;
}

function tokenFromCredentialValue(value: unknown): string {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return '';
    const record = value as Record<string, unknown>;
    if (typeof record.access === 'string' && record.access.trim()) return record.access.trim();
    if (typeof record.key === 'string' && record.key.trim()) return record.key.trim();
    return '';
}

export function tokenFromAuthPayload(payload: unknown): string {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return '';
    const record = payload as Record<string, unknown>;
    for (const key of ['opencode', 'opencode-go', 'zen']) {
        const token = tokenFromCredentialValue(record[key]);
        if (token) return token;
    }
    if (record.providers && typeof record.providers === 'object' && !Array.isArray(record.providers)) {
        const nested = tokenFromAuthPayload(record.providers);
        if (nested) return nested;
    }
    for (const value of Object.values(record)) {
        const token = tokenFromCredentialValue(value);
        if (token) return token;
    }
    return '';
}

function openCodeDataDirs(): string[] {
    const explicit = (process.env.OPENCODE_DATA_DIR || '').trim();
    if (explicit) return [explicit];
    const xdg = (process.env.XDG_DATA_HOME || '').trim();
    const home = homedir();
    return [
        ...(xdg ? [join(xdg, 'opencode')] : []),
        join(home, '.local', 'share', 'opencode'),
        join(home, '.config', 'opencode'),
    ];
}

async function tokenFromAuthFile(path: string): Promise<string> {
    try {
        const text = await fs.readFile(path, 'utf8');
        return tokenFromAuthPayload(JSON.parse(text));
    } catch {
        return '';
    }
}

async function tokenFromDatabase(path: string): Promise<string> {
    try {
        const { DatabaseSync } = await import('node:sqlite');
        const db = new DatabaseSync(path, { readOnly: true });
        try {
            const row = db.prepare(
                "select value from credential where integration_id = 'opencode' and active = 1 order by time_updated desc limit 1",
            ).get() as { value?: unknown } | undefined;
            if (!row || typeof row.value !== 'string') return '';
            return tokenFromCredentialValue(JSON.parse(row.value));
        } finally {
            db.close();
        }
    } catch {
        return '';
    }
}

export async function readOpenCodeConsoleToken(): Promise<string> {
    for (const name of ['OPENCODE_API_KEY', 'OPENCODE_ZEN_API_KEY']) {
        const value = (process.env[name] || '').trim();
        if (value) return value;
    }
    const authContent = (process.env.OPENCODE_AUTH_CONTENT || '').trim();
    if (authContent) {
        try {
            const token = tokenFromAuthPayload(JSON.parse(authContent));
            if (token) return token;
        } catch {
        }
    }
    for (const dir of openCodeDataDirs()) {
        const token = await tokenFromAuthFile(join(dir, 'auth.json'));
        if (token) return token;
        const dbToken = await tokenFromDatabase(join(dir, 'opencode.db'));
        if (dbToken) return dbToken;
    }
    return '';
}

async function fetchInferenceList(
    url: string,
    providerID: string,
    token: string,
    signal: AbortSignal,
): Promise<ModelApiInfo[]> {
    const response = await fetch(url, {
        headers: {
            Accept: 'application/json',
            Authorization: `Bearer ${token}`,
            'User-Agent': 'durevcode',
        },
        signal,
    });
    if (!response.ok) return [];
    return parseInferenceModels(await response.json(), providerID);
}

export async function fetchOpenCodeInferenceModels(
    options: { signal?: AbortSignal; token?: string; cache?: boolean } = {},
): Promise<ModelApiInfo[]> {
    const useCache = options.cache !== false;
    if (useCache && inferenceCache && Date.now() - inferenceCache.at < INFERENCE_CACHE_TTL_MS) {
        return inferenceCache.models;
    }
    const token = options.token ?? await readOpenCodeConsoleToken();
    if (!token) return [];
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), INFERENCE_TIMEOUT_MS);
    const onAbort = (): void => controller.abort();
    if (options.signal) {
        if (options.signal.aborted) controller.abort();
        else options.signal.addEventListener('abort', onAbort, { once: true });
    }
    try {
        const lists = await Promise.allSettled(
            INFERENCE_URLS.map(({ url, providerID }) => fetchInferenceList(url, providerID, token, controller.signal)),
        );
        const models = lists.flatMap((result) => result.status === 'fulfilled' ? result.value : []);
        if (useCache && models.length > 0) inferenceCache = { at: Date.now(), models };
        return models;
    } finally {
        clearTimeout(timer);
        options.signal?.removeEventListener('abort', onAbort);
    }
}

export function mergeInferenceModels(
    serverModels: ReadonlyArray<ModelApiInfo>,
    inferenceModels: ReadonlyArray<ModelApiInfo>,
): ModelApiInfo[] {
    const byRef = new Map<string, ModelApiInfo>();
    for (const model of serverModels) {
        const ref = qualifyModelRef(model.providerID, model.id);
        if (!ref) continue;
        byRef.set(ref, {
            ...model,
            ...(model.providerID ? { providerID: model.providerID } : {}),
        });
    }
    for (const model of inferenceModels) {
        const ref = qualifyModelRef(model.providerID, model.id);
        if (!ref) continue;
        const existing = byRef.get(ref);
        byRef.set(ref, {
            ...(existing ?? {}),
            ...model,
            providerID: model.providerID || existing?.providerID || 'opencode',
            name: model.name || existing?.name || ref,
            ...(model.cost ?? existing?.cost ? { cost: model.cost ?? existing?.cost } : {}),
        });
    }
    return [...byRef.values()];
}
