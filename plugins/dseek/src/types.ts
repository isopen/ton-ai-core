import type { BasePluginConfig } from '@ton-ai/core';
import type { ContextSnapshot, OpencodePlugin } from '@ton-ai/opencode';

export type DseekPermissionMode = 'read-only' | 'workspace-write' | 'danger-full-access';

export interface DseekConfig extends BasePluginConfig {
    binPath: string;
    profile: string;
    model: string;
    permissionMode: DseekPermissionMode;
    timeoutMs: number;
    permissionTimeoutMs?: number;
    maxTokens?: number;
    statePath: string;
    eventDir: string;
    dshHome?: string;
}

export type DseekControl = Pick<OpencodePlugin,
    'listSessions'
    | 'getSession'
    | 'createSession'
    | 'renameSession'
    | 'deleteSession'
    | 'listModels'
    | 'getModelLimit'
    | 'getUsageLimits'
    | 'listSkills'
    | 'listProviders'
    | 'listAgents'
>;

export interface DseekSessionState {
    dshSessionId: string;
    model: string;
    directory: string;
    agent: string;
    planMode?: boolean;
    started: boolean;
    lastActivity: number;
    usage?: ContextSnapshot;
    lastError?: string;
    createdAt?: number;
    title?: string;
}

export interface DseekPluginState {
    sessions: Record<string, DseekSessionState>;
}

export interface DseekQuestionOption {
    label: string;
    description?: string;
}

export interface DseekQuestionItem {
    id: string;
    question: string;
    detail?: string;
    header?: string;
    options?: DseekQuestionOption[];
    multiSelect?: boolean;
    intent?: unknown;
}

export interface DseekQuestionAnswerItem {
    id: string;
    selected: string[];
    custom?: string;
}

export type DseekQuestionAnswer = { answers: DseekQuestionAnswerItem[] } | { cancelled: true };
