import type { BasePluginConfig } from '@ton-ai/core';
import type { ContextSnapshot, OpencodePlugin } from '@ton-ai/opencode';

export type CodexPermissionMode = 'read-only' | 'workspace-write' | 'danger-full-access';

export interface CodexConfig extends BasePluginConfig {
    binPath: string;
    model: string;
    effort: string;
    permissionMode: CodexPermissionMode;
    timeoutMs: number;
    maxTimeoutMs?: number;
    secretGuard?: boolean;
    approvalBridge?: boolean;
    permissionTimeoutMs?: number;
    statePath: string;
    eventDir: string;
    codexHome?: string;
    watchExternal?: boolean;
    watchRoot?: string;
    sessionsDir?: string;
    watchPollMs?: number;
    watchAll?: boolean;
    watchBackfillMinutes?: number;
}

export type CodexControl = Pick<OpencodePlugin,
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

export interface CodexSessionState {
    codexSessionId: string;
    model: string;
    directory: string;
    agent: string;
    started: boolean;
    lastActivity: number;
    usage?: ContextSnapshot;
    lastError?: string;
    createdAt?: number;
    title?: string;
    todos?: Array<{ content: string; status: string; priority: string; position: number }>;
    external?: boolean;
    parentId?: string;
    subagent?: boolean;
    transcriptPath?: string;
    lastTranscriptAt?: number;
}

export interface CodexTranscriptFileState {
    path: string;
    sessionId: string;
    size: number;
    mtimeMs: number;
    ino: number;
    lastOrdinal: number;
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

export interface CodexPluginState {
    sessions: Record<string, CodexSessionState>;
    transcripts?: Record<string, CodexTranscriptFileState>;
}

export type CodexEventStreamStatus = {
    transport: 'push';
    state: 'connected' | 'disabled' | 'stopped';
    reconnects: number;
    replayedEvents: number;
    resyncs: number;
    serverEpoch: string;
    connectedAt: number;
    lastEventAt: number;
    lastEventType: string;
    lastError: string | null;
    lastErrorAt: number;
};

export interface CodexRuntimeStatus {
    ready: boolean;
    binaryOk: boolean;
    resolvedBin: string;
    codexHome: string;
    statePath: string;
    eventDir: string;
    sessions: number;
    activeRuns: number;
    lastActivity: number;
    lastError: string | null;
    stateError: string | null;
    eventStream: CodexEventStreamStatus;
}
