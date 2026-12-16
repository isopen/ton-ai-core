import type { BasePluginConfig } from "@ton-ai/core";
import type { ChatProvider } from './provider';
import type { ToolMode } from './tool-protocol';

export interface SearchEndpoints {
    brave?: string;
    tavily?: string;
    serper?: string;
}

export interface DurevcodeConfig extends BasePluginConfig {
    binaryPath?: string;
    storePath?: string;
    permissionsPath?: string;
    timeoutMs?: number;
    chatTimeoutMs?: number;
    questionTimeoutMs?: number;
    fallbackOnly?: boolean;
    model?: string;
    fallbackModels?: string[];
    chatProvider?: ChatProvider;
    chatProviderName?: DurevProvider;
    toolMode?: ToolMode;
    engineStatePath?: string;
    searchEndpoints?: SearchEndpoints;
    contextLimit?: number;
    eventServerEnabled?: boolean;
    eventServerHost?: string;
    eventServerPort?: number;
    eventServerToken?: string;
    eventServerMaxClients?: number;
}

export type DurevProvider = 'cloudru' | 'gigachat' | 'huggingface' | 'modelsdev';

export interface DurevProviderInfo {
    id: DurevProvider;
    name: string;
}

export type DurevEndpoint = 'chat' | 'responses';

export interface DurevModelRef {
    id: string;
    provider: DurevProvider;
    providerID?: string;
    endpoint: DurevEndpoint;
    name?: string;
    enabled?: boolean;
    variants?: Array<{ id?: string }>;
    cost?: Array<{
        input?: number;
        output?: number;
        cache?: { read?: number; write?: number };
    }> | {
        input?: number;
        output?: number;
        cache?: { read?: number; write?: number };
    };
    limit?: { context?: number; input?: number; output?: number };
}

export type DurevEngine = 'rust' | 'ts';

export interface DurevDiffStat {
    add: number;
    del: number;
    hunks: number;
    score: number;
    engine: DurevEngine;
    version: string;
}

export interface DurevAnalyzeParams {
    diffText?: string;
    diffPath?: string;
}

export interface DurevReviewFinding {
    rule: string;
    severity: 'info' | 'warn';
    detail: string;
}

export interface DurevSession {
    id: string;
    title: string;
    directory: string;
    model: string;
    created: number;
    updated: number;
}

export interface DurevEvent {
    key: string;
    kind: string;
    text: string;
    time: number;
}

export type DurevDecision = 'once' | 'deny';

export interface DurevPermission {
    id: string;
    action: string;
    resource: string;
}

export interface DurevQuestionOption {
    label: string;
}

export interface DurevQuestionItem {
    question: string;
    options: DurevQuestionOption[];
    multiple: boolean;
}

export interface DurevQuestion {
    id: string;
    items: DurevQuestionItem[];
}

export interface DurevTodo {
    content: string;
    status: string;
    priority: string;
    position: number;
}

export interface DurevReview {
    stat: DurevDiffStat;
    findings: DurevReviewFinding[];
}
