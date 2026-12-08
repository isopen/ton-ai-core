export interface ProviderUsage {
    in: number;
    out: number;
    reasoning?: number;
    cacheRead?: number;
    cacheWrite?: number;
}

function asRecord(value: unknown): Record<string, unknown> | null {
    return value && typeof value === 'object' && !Array.isArray(value)
        ? value as Record<string, unknown>
        : null;
}

function readNumber(value: unknown): number | undefined {
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return value;
    if (typeof value === 'string' && value.trim()) {
        const parsed = Number(value);
        if (Number.isFinite(parsed) && parsed >= 0) return parsed;
    }
    return undefined;
}

function readPositive(...values: Array<number | undefined>): number | undefined {
    for (const value of values) {
        if (value !== undefined && value > 0) return value;
    }
    return undefined;
}

export function readProviderUsage(raw: unknown, previous?: ProviderUsage): ProviderUsage {
    const usage = asRecord(raw);
    const details = asRecord(usage?.prompt_tokens_details);
    const completionDetails = asRecord(usage?.completion_tokens_details);
    const outputDetails = asRecord(usage?.output_tokens_details);
    const openAiPrompt = readNumber(usage?.prompt_tokens);
    const promptTokens = openAiPrompt ?? readNumber(usage?.input_tokens);
    const completionTokens = readNumber(usage?.completion_tokens) ?? readNumber(usage?.output_tokens);
    const completionReasoning = readNumber(completionDetails?.reasoning_tokens)
        ?? readNumber(outputDetails?.reasoning_tokens);
    const reasoning = readPositive(
        completionReasoning,
        readNumber(usage?.reasoning_tokens),
    ) ?? previous?.reasoning;
    const cacheRead = readPositive(
        readNumber(details?.cached_tokens),
        readNumber(usage?.cached_tokens),
        readNumber(usage?.prompt_cache_hit_tokens),
        readNumber(usage?.cache_read_input_tokens),
        readNumber(usage?.precached_prompt_tokens),
    ) ?? previous?.cacheRead;
    const cacheWrite = readPositive(
        readNumber(usage?.cache_creation_input_tokens),
        readNumber(usage?.cache_write_tokens),
        readNumber(details?.cache_creation_tokens),
    ) ?? previous?.cacheWrite;
    const out = completionTokens !== undefined
        ? Math.max(0, completionTokens - (completionReasoning ?? 0))
        : previous?.out ?? 0;
    let inTokens: number;
    if (promptTokens === undefined) {
        inTokens = previous?.in ?? 0;
    } else {
        const cached = openAiPrompt !== undefined && cacheRead !== undefined
            ? Math.min(cacheRead, promptTokens)
            : 0;
        inTokens = Math.max(0, promptTokens - cached);
    }
    return {
        in: inTokens,
        out,
        ...(reasoning !== undefined ? { reasoning } : {}),
        ...(cacheRead !== undefined ? { cacheRead } : {}),
        ...(cacheWrite !== undefined ? { cacheWrite } : {}),
    };
}
