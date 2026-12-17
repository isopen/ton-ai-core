import type { ModelApiInfo } from '@ton-ai/opencode';

export interface UsageAmounts {
    input: number;
    output: number;
    reasoning: number;
    cacheRead: number;
    cacheWrite: number;
}

export interface UsageCostRates {
    input: number;
    output: number;
    cacheRead: number;
    cacheWrite: number;
}

export function usageOf(value: Partial<UsageAmounts> | null | undefined): UsageAmounts {
    return {
        input: Math.max(0, Number(value?.input) || 0),
        output: Math.max(0, Number(value?.output) || 0),
        reasoning: Math.max(0, Number(value?.reasoning) || 0),
        cacheRead: Math.max(0, Number(value?.cacheRead) || 0),
        cacheWrite: Math.max(0, Number(value?.cacheWrite) || 0),
    };
}

export function addUsage(left: UsageAmounts, right: Partial<UsageAmounts>): UsageAmounts {
    const other = usageOf(right);
    return {
        input: left.input + other.input,
        output: left.output + other.output,
        reasoning: left.reasoning + other.reasoning,
        cacheRead: left.cacheRead + other.cacheRead,
        cacheWrite: left.cacheWrite + other.cacheWrite,
    };
}

export function usageTokens(usage: UsageAmounts): number {
    return usage.input + usage.output + usage.reasoning;
}

export function modelCostRates(model: Pick<ModelApiInfo, 'cost'> | null | undefined): UsageCostRates | null {
    const raw = model?.cost;
    const cost = Array.isArray(raw) ? raw[0] : raw;
    if (!cost || typeof cost !== 'object') return null;
    const input = Number(cost.input);
    const output = Number(cost.output);
    const cacheRead = Number(cost.cache?.read);
    const cacheWrite = Number(cost.cache?.write);
    if (!Number.isFinite(input) && !Number.isFinite(output) && !Number.isFinite(cacheRead) && !Number.isFinite(cacheWrite)) {
        return null;
    }
    return {
        input: Number.isFinite(input) && input > 0 ? input : 0,
        output: Number.isFinite(output) && output > 0 ? output : 0,
        cacheRead: Number.isFinite(cacheRead) && cacheRead > 0 ? cacheRead : 0,
        cacheWrite: Number.isFinite(cacheWrite) && cacheWrite > 0 ? cacheWrite : 0,
    };
}

export function estimateUsageCost(
    model: Pick<ModelApiInfo, 'cost'> | null | undefined,
    usage: Partial<UsageAmounts> | null | undefined,
): number | null {
    const rates = modelCostRates(model);
    if (!rates) return null;
    const amount = usageOf(usage);
    if (amount.input + amount.output + amount.reasoning + amount.cacheRead + amount.cacheWrite === 0) return 0;
    const cost = (
        amount.input * rates.input
        + amount.output * rates.output
        + amount.cacheRead * rates.cacheRead
        + amount.cacheWrite * rates.cacheWrite
    ) / 1_000_000;
    return Number.isFinite(cost) ? cost : null;
}

export function formatUsd(cost: number): string {
    const value = Number.isFinite(cost) && cost > 0 ? cost : 0;
    return `$${value.toFixed(4)}`;
}
