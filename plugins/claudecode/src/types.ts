import type { BasePluginConfig } from '@ton-ai/core';
import type { ContextSnapshot, OpencodePlugin } from '@ton-ai/opencode';

export interface ClaudeCodeConfig extends BasePluginConfig {
    binPath: string;
    model: string;
    permissionMode: 'acceptEdits' | 'auto' | 'bypassPermissions' | 'manual' | 'dontAsk' | 'plan';
    allowedTools: string;
    disallowedTools?: string;
    secretGuard?: boolean;
    ragServer?: string;
    ragMemoryFile?: string;
    ragNode?: string;
    permissionBridge?: boolean;
    permissionTimeoutMs?: number;
    timeoutMs: number;
    maxTimeoutMs?: number;
    maxTurns: number;
    statePath: string;
    eventDir: string;
    settings?: string;
    watchExternal: boolean;
    watchRoot: string;
    projectsDir: string;
    watchPollMs: number;
    watchAll: boolean;
    watchBackfillMinutes: number;
    continueExternal: boolean;
    externalIdleMs: number;
}

export type ClaudeCodeControl = Pick<OpencodePlugin,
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

export interface ClaudeSessionState {
    claudeSessionId: string;
    model: string;
    directory: string;
    agent: string;
    started: boolean;
    lastActivity: number;
    usage?: ContextSnapshot;
    lastError?: string;
    external?: boolean;
    muted?: boolean;
    parentId?: string;
    subagent?: boolean;
    agentType?: string;
    transcriptPath?: string;
    lastTranscriptAt?: number;
    title?: string;
    cost?: number;
    createdAt?: number;
}

export interface ClaudeTranscriptState {
    offset: number;
    claudeSessionId: string;
    directory: string;
    model: string;
    title: string;
    titleSet: boolean;
    tools: Record<string, string>;
    pendingStep?: {
        request: string;
        time: number;
        finish: string;
        tokensIn: number;
        tokensOut: number;
    };
    usage?: ContextSnapshot;
    cost?: number;
    parsedAt: number;
    lastSeenAt: number;
    ignored?: boolean;
    parentId?: string;
    subagent?: boolean;
    agentType?: string;
    inode?: number;
    dev?: number;
}

export interface ClaudePluginState {
    sessions: Record<string, ClaudeSessionState>;
    transcripts?: Record<string, ClaudeTranscriptState>;
    ignored?: Record<string, number>;
}
