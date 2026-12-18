import type { BasePluginConfig } from '@ton-ai/core';
import type { ContextSnapshot, OpencodePlugin } from '@ton-ai/opencode';

export type DseekPermissionMode = 'read-only' | 'workspace-write' | 'danger-full-access';

export interface DseekConfig extends BasePluginConfig {
    binPath: string;
    profile: string;
    model: string;
    permissionMode: DseekPermissionMode;
    timeoutMs: number;
    maxTimeoutMs?: number;
    permissionTimeoutMs?: number;
    maxTokens?: number;
    statePath: string;
    eventDir: string;
    dshHome?: string;
    secretGuard?: boolean;
    ragServer?: string;
    ragMemoryFile?: string;
    ragNode?: string;
    watchExternal?: boolean;
    watchRoot?: string;
    sessionsDir?: string;
    watchPollMs?: number;
    watchAll?: boolean;
    watchBackfillMinutes?: number;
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
    parentId?: string;
    subagent?: boolean;
    external?: boolean;
    transcriptPath?: string;
    lastTranscriptAt?: number;
}

export interface DseekTranscriptFileState {
    path: string;
    sessionId: string;
    size: number;
    mtimeMs: number;
    ino: number;
    lastSeq: number;
    lastSeenAt: number;
    lastActivity: number;
    directory?: string;
    title?: string;
    model?: string;
    parentId?: string;
    subagent?: boolean;
    usage?: ContextSnapshot;
    endedAt?: number;
}

export interface DseekPluginState {
    sessions: Record<string, DseekSessionState>;
    transcripts?: Record<string, DseekTranscriptFileState>;
    ignored?: Record<string, number>;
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
