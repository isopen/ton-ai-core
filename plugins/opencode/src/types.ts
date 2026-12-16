import type { BasePluginConfig } from "@ton-ai/core";

export const OPENCODE_SERVER_DEFAULT_URL = 'http://127.0.0.1:4096';

export interface OpencodeConfig extends BasePluginConfig {
    baseUrl: string;
    timeoutMs: number;
    maxRetries: number;
    dbPath: string;
    autoServe: boolean;
    binPath: string;
    serverUsername?: string;
    serverPassword?: string;
    cliFallback?: boolean;
    cliFirst?: boolean;
}

export interface SessionRow {
    id: string;
    title: string;
    directory: string;
    agent: string;
    model: string;
    parent_id?: string | null;
    time_created: number;
    time_updated: number;
    cost: number;
    tokens_input: number;
    tokens_output: number;
    tokens_reasoning: number;
    external?: boolean;
}

export interface PartRow {
    id: string;
    message_id: string;
    session_id: string;
    time_created: number;
    time_updated: number;
    data: string;
}

export interface SessionMessageRow {
    id: string;
    session_id: string;
    type: string;
    seq: number;
    time_created: number;
    time_updated: number;
    data: string;
}

export interface TodoRow {
    content: string;
    status: string;
    priority: string;
    position: number;
}

export type RadarEvent =
    | { kind: 'text'; text: string; time: number }
    | { kind: 'user'; text: string; time: number }
    | { kind: 'tool'; tool: string; status: string; summary: string; output: string; time: number; durationSec?: number }
    | { kind: 'step'; tokens: number; tokensIn?: number; tokensOut?: number; cost: number; finish: string; time: number }
    | { kind: 'files'; files: string[]; time: number }
    | { kind: 'reasoning'; text: string; delta?: boolean; time: number };

export interface SessionEvent {
    key: string;
    event: RadarEvent;
}

export interface SessionApiTokens {
    input: number;
    output: number;
    reasoning: number;
    cache: {
        read: number;
        write: number;
    };
}

export interface SessionApiModel {
    id: string;
    providerID: string;
    variant: string;
}

export interface SessionApiInfo {
    id: string;
    projectID: string;
    agent: string;
    model: SessionApiModel | null;
    cost: number;
    tokens: SessionApiTokens;
    time: {
        created: number;
        updated: number;
    };
    title: string;
    location: {
        directory: string;
    } | null;
}

export interface SessionApiList {
    data: SessionApiInfo[];
    cursor: {
        previous: string | null;
        next: string | null;
    };
}

export interface ApiToolState {
    status?: string;
    input?: unknown;
    output?: string;
}

export interface ApiAssistantContentPart {
    type: string;
    text?: string;
    name?: string;
    id?: string;
    state?: ApiToolState;
}

export interface ApiMessage {
    id: string;
    type: string;
    time: {
        created: number;
    };
    text?: string;
    content?: ApiAssistantContentPart[];
    tokens?: {
        input?: number;
        output?: number;
        reasoning?: number;
        cache?: {
            read?: number;
            write?: number;
        };
    };
}

export interface ApiMessageList {
    data: ApiMessage[];
    cursor: {
        previous: string | null;
        next: string | null;
    };
}

export interface SessionAgentPermission {
    action: string;
    resource: string;
    effect: string;
}

export interface SessionAgentInfo {
    id: string;
    name?: string;
    description?: string;
    mode?: string;
    hidden?: boolean;
    permissions?: SessionAgentPermission[];
}

export interface AgentApiList {
    data?: SessionAgentInfo[];
}

export interface ModelVariantInfo {
    id?: string;
}

export interface ModelApiInfo {
    id: string;
    providerID?: string;
    name?: string;
    status?: string;
    enabled?: boolean;
    variants?: ModelVariantInfo[];
    capabilities?: {
        tools?: boolean;
        input?: string[];
        output?: string[];
    };
    modalities?: {
        input?: string[];
        output?: string[];
    };
    attachment?: boolean;
    reasoning?: boolean;
    tool_call?: boolean;
    cost?: Array<{
        input?: number;
        output?: number;
        cache?: { read?: number; write?: number };
    }> | {
        input?: number;
        output?: number;
        cache?: { read?: number; write?: number };
    };
    limit?: {
        context?: number;
        input?: number;
        output?: number;
    };
}

export interface ModelApiList {
    data: ModelApiInfo[];
}

export interface SkillApiInfo {
    id: string;
    name?: string;
    description?: string;
    path?: string;
    content?: string;
}

export interface UsageMeter {
    percent: number;
    limited: boolean;
    resetsAt: number;
}

export interface UsageLimitsInfo {
    workspace: {
        id: string;
        name?: string;
        usageURL?: string;
    };
    go?: {
        rolling: UsageMeter;
        weekly: UsageMeter;
        monthly: UsageMeter;
    };
    budgets: unknown[];
}

export interface ProviderApiInfo {
    id: string;
    name?: string;
    activation?: string;
    package?: string;
    integrationID?: string;
}

export interface IntegrationApiInfo {
    id: string;
    name?: string;
}

export interface IntegrationApiList {
    data: IntegrationApiInfo[];
}

export interface ContextSnapshot {
    input: number;
    output: number;
    reasoning: number;
    cacheRead: number;
    cacheWrite: number;
}

export interface PromptReceipt {
    admitted: boolean;
    busy: boolean;
    messageId?: string;
}

export interface PermissionRequest {
    id: string;
    sessionID: string;
    action: string;
    resources: string[];
    message?: string;
}

export interface QuestionOption {
    label: string;
    description?: string;
}

export interface QuestionItem {
    header?: string;
    question: string;
    options: QuestionOption[];
    multiple?: boolean;
}

export interface QuestionRequest {
    id: string;
    sessionID: string;
    questions: QuestionItem[];
}

export interface FormApiField {
    key?: string;
    title?: string;
    description?: string;
    type?: string;
    options?: Array<string | { label?: string; value?: unknown; description?: string }>;
    values?: Array<string | { label?: string; value?: unknown; description?: string }>;
    multiple?: boolean;
}

export interface FormApiInfo {
    id: string;
    sessionID: string;
    title?: string;
    fields?: FormApiField[] | Record<string, FormApiField>;
}

export interface FormApiList {
    data: FormApiInfo[];
}

export type PermissionDecision = 'once' | 'always' | 'reject';

export type SessionPermissionAction = 'ask' | 'allow' | 'deny';

export type EventStreamState = 'connecting' | 'connected' | 'reconnecting' | 'disabled' | 'stopped';

export interface EventStreamStatus {
    transport: 'sse' | 'push' | 'none';
    state: EventStreamState;
    reconnects: number;
    replayedEvents: number;
    resyncs: number;
    serverEpoch: string;
    connectedAt: number;
    lastEventAt: number;
    lastEventType: string;
    lastError: string | null;
    lastErrorAt: number;
}

export type EventStatusListener = (status: EventStreamStatus) => void;

export interface SessionPermissionRule {
    permission: string;
    pattern: string;
    action: SessionPermissionAction;
}

export interface OpencodeServerError {
    name?: string;
    type?: string;
    message?: string;
    data?: { message?: string };
}

export interface OpencodeServerEvent {
    id?: string;
    type: string;
    properties?: {
        sessionID?: string;
        error?: OpencodeServerError | string;
        status?: unknown;
        part?: unknown;
    };
    sessionID?: string;
    error?: OpencodeServerError | string;
    data?: {
        sessionID?: string;
        error?: OpencodeServerError | string;
        status?: unknown;
        part?: unknown;
    };
}
