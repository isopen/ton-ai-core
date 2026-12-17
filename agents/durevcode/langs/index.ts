import { InlineKeyboardMarkup } from '@ton-ai/telegram-bot-api';
import { ContextSnapshot, ModelApiInfo, PermissionDecision } from '@ton-ai/opencode';
import {
    EMOJI,
    escapeHtml,
    formatModelContext,
    icon,
    modelCallbackKey,
    modelVariantIds,
    truncate,
} from '../formatter';

export const PERMISSION_DECISION_ICONS: Record<PermissionDecision, string> = {
    always: '♾️',
    once: EMOJI.check,
    reject: EMOJI.denied,
};

export function sessionTagOf(sessionId: string): string {
    return sessionId.replace(/[^A-Za-z0-9]/g, '').slice(-6) || 'session';
}

export function formatTokenShort(value: number): string {
    if (value >= 1000000) return `${(value / 1000000).toFixed(1)}M`;
    if (value >= 1000) return `${(value / 1000).toFixed(1)}K`;
    return String(value);
}

export function shortUptime(ms: number): string {
    const minutes = Math.max(0, Math.floor(ms / 60000));
    const days = Math.floor(minutes / 1440);
    const hours = Math.floor((minutes % 1440) / 60);
    const mins = minutes % 60;
    if (days > 0) return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
    if (hours > 0) return minutes % 60 > 0 ? `${hours}h ${mins}m` : `${hours}h`;
    return `${mins}m`;
}

export function opencodeSourceDisplay(baseUrl: string): string {
    const trimmed = baseUrl.replace(/^https?:\/\//i, '').replace(/\/+$/, '').replace(/^[^/@]+@/, '');
    return trimmed || 'unknown';
}

export type EngineKind = 'durevengine' | 'opencode' | 'claudecode' | 'dseek' | 'codex';

export const ENGINE_LABELS: Record<EngineKind, string> = {
    durevengine: 'DurevEngine',
    opencode: 'OpenCode',
    claudecode: 'ClaudeCode',
    dseek: 'DeepSeek Harness',
    codex: 'Codex',
};

export function engineErrorName(engine: EngineKind): string {
    return ENGINE_LABELS[engine];
}

export function answerLeadHtml(mention: string, uid?: number): string {
    return uid !== undefined && uid > 0
        ? `<a href="tg://user?id=${uid}">${escapeHtml(mention)}</a>`
        : `<b>${escapeHtml(mention)}</b>`;
}

export function transcriptEcho(text: string): string {
    return `${icon('chat')} ${escapeHtml(text)}`;
}

function sameModel(model: ModelApiInfo, currentId: string, currentProviderID: string): boolean {
    if (model.id !== currentId) return false;
    return !currentProviderID || model.providerID === currentProviderID;
}

export function modelCardEntries(models: ModelApiInfo[], currentId: string, currentProviderID = ''): ModelApiInfo[] {
    const cappedModels = models.slice(0, 19);
    if (currentId && !cappedModels.some((m) => sameModel(m, currentId, currentProviderID))) {
        const currentModel = models.find((m) => sameModel(m, currentId, currentProviderID));
        if (currentModel) cappedModels.push(currentModel);
    }
    return cappedModels;
}

export function modelCardMarkup(
    models: ModelApiInfo[],
    currentId: string,
    currentVariant: string,
    currentProviderID = '',
    duplicateIds: ReadonlySet<string> = new Set<string>(),
): InlineKeyboardMarkup {
    let markedCurrent = false;
    const label = (m: ModelApiInfo) => {
        const isCurrent = !markedCurrent && sameModel(m, currentId, currentProviderID);
        if (isCurrent) markedCurrent = true;
        const prefix = isCurrent ? `${EMOJI.check} ` : '';
        const context = formatModelContext(m.limit);
        const provider = duplicateIds.has(m.id) && m.providerID ? ` · ${m.providerID}` : '';
        const base = truncate(m.name || m.id, Math.max(8, (context ? 28 : 40) - provider.length));
        return context ? `${prefix}${base}${provider} · ${context}` : `${prefix}${base}${provider}`;
    };
    const cappedModels = modelCardEntries(models, currentId, currentProviderID);
    const rows: InlineKeyboardMarkup['inline_keyboard'] = cappedModels.map((m) => [{
        text: label(m),
        callback_data: `modelp:${modelCallbackKey(m.providerID, m.id)}`,
    }]);
    const current = cappedModels.find((m) => sameModel(m, currentId, currentProviderID));
    const variants = current ? modelVariantIds(current) : [];
    if (variants.length > 0) {
        const buttons = variants.map((variant) => ({
            text: variant === currentVariant ? `${EMOJI.check} ${variant}` : variant,
            callback_data: `modelvariant:${variant}`,
        }));
        rows.push(...variantButtonRows(buttons));
    }
    return { inline_keyboard: rows };
}

const VARIANT_ROW_BUDGET = 24;

function variantButtonRows(
    buttons: InlineKeyboardMarkup['inline_keyboard'][number],
): InlineKeyboardMarkup['inline_keyboard'] {
    if (buttons.length <= 1) return buttons.length === 1 ? [buttons] : [];
    const width = buttons.reduce((sum, button) => sum + button.text.length, 0) + (buttons.length - 1) * 2;
    if (width <= VARIANT_ROW_BUDGET) return [buttons];
    const size = Math.ceil(buttons.length / 2);
    const rows: InlineKeyboardMarkup['inline_keyboard'] = [];
    for (let index = 0; index < buttons.length; index += size) {
        rows.push(buttons.slice(index, index + size));
    }
    return rows;
}

export interface StatusCardVoiceStats {
    audioSec: number;
    processingMs: number;
    at: number;
}

export interface StatusEventSourceView {
    transport: string;
    state: string;
    reconnects: number;
    replayedEvents?: number;
    resyncs?: number;
    serverEpoch?: string;
    lastEventAt: number;
    lastEventType: string;
    lastError: string | null;
    lastErrorAt: number;
}

export interface StatusWatcherView {
    mode: string;
    lastTickAt: number;
    lastWatchAt: number;
    watchError?: string | null;
    files?: number;
    pendingFiles?: number;
    deliveryLagMs?: number;
    watchFailures?: number;
}

export interface StatusHealthView {
    ok: boolean;
    at: number;
    error: string | null;
}

export interface StatusHandoffView {
    enabled: boolean;
    pendingFrom?: string;
    pendingChars?: number;
    appliedFrom?: string;
    appliedChars?: number;
    appliedAt?: number;
}

export interface HandoffShowInput {
    enabled: boolean;
    pendingFrom?: string;
    pendingChars?: number;
    applied?: { from: string; chars: number; at: number } | null;
    now: number;
}

export type DoctorCheckId =
    | 'locks'
    | 'state'
    | 'engineStorage'
    | 'permissions'
    | 'bridge'
    | 'binaries'
    | 'durevengine'
    | 'opencode'
    | 'claudecode'
    | 'dseek'
    | 'codex'
    | 'eventServer'
    | 'eventStream'
    | 'watcher'
    | 'health'
    | 'queues'
    | 'env'
    | 'recovery';

export type DoctorCheckGroup = 'system' | 'engines';

export interface DoctorCheckView {
    id: DoctorCheckId;
    status: 'ok' | 'warn' | 'fail';
    detail: string;
    group?: DoctorCheckGroup;
    active?: boolean;
}

export interface DoctorReportInput {
    now: number;
    checks: DoctorCheckView[];
    warningCount: number;
    failCount: number;
}

export interface StatusCardInput {
    now: number;
    bootAt: number;
    rateLimitedUntil: number;
    upstreamBackoffUntil?: number;
    opencodeBaseUrl: string;
    whisper: {
        enabled?: boolean;
        autoServe?: boolean;
        serverUrl?: string;
        threads?: number;
        language?: string;
    } | null | undefined;
    voice: StatusCardVoiceStats | null;
    title: string;
    sessionTag: string;
    modelRefText: string;
    variantText: string;
    buildMode: boolean;
    sessionAgent: string;
    turnComplete: boolean;
    lastEventAt: number;
    promptQueueLength: number;
    cost: number;
    snapshot: ContextSnapshot | null;
    contextLimit: number | null;
    eventSource?: StatusEventSourceView | null;
    pollMs?: number;
    pollLastAt?: number;
    pollLastMs?: number;
    pollLastSessions?: number;
    pollP95Ms?: number;
    pollErrors?: number;
    watchedCount?: number;
    activeCount?: number;
    pendingEvents?: number;
    inFlightEvents?: number;
    watcher?: StatusWatcherView | null;
    health?: StatusHealthView | null;
    handoff?: StatusHandoffView | null;
}

export function settingRow(label: string, display: string): string {
    return `⚙️ ${escapeHtml(label)}: <b>${escapeHtml(display)}</b>`;
}

export const LANG_NAMES: Record<string, string> = {
    en: 'EN',
    ru: 'RU',
    zh: 'ZH',
    hi: 'HI',
};

export function langSectionLine(iconKey: 'bot' | 'chat', label: string, display: string, rowHint: string): string {
    return `${icon(iconKey)} <b>${escapeHtml(label)}</b>: <b>${escapeHtml(display)}</b> · ${escapeHtml(rowHint)}`;
}

export function settingEcho(label: string, display: string): string {
    return `${label}: ${display}`;
}

export interface UsageCardInput {
    watched: number;
    active: number;
    tokensIn: number;
    tokensOut: number;
    reasoning: number;
    cacheRead: number;
    cacheWrite: number;
    cost: number;
    budgetUsd?: number;
    engines: Array<{ label: string; sessions: number; tokens: number; cost: number }>;
    sessions: Array<{ title: string; engine: string; tokens: number; cost: number }>;
}
