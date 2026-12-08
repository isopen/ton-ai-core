export interface BackendSessionRow {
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
}

export interface BackendTodoRow {
    content: string;
    status: string;
    priority: string;
    position: number;
}

export type BackendRadarEvent =
    | { kind: 'text'; text: string; time: number }
    | { kind: 'user'; text: string; time: number }
    | { kind: 'tool'; tool: string; status: string; summary: string; output: string; time: number; durationSec?: number }
    | { kind: 'step'; tokens: number; tokensIn?: number; tokensOut?: number; cost: number; finish: string; time: number }
    | { kind: 'files'; files: string[]; time: number }
    | { kind: 'reasoning'; text: string; delta?: boolean; time: number }
    | { kind: 'raw'; name: string; text: string; time: number };

export interface BackendSessionEvent {
    key: string;
    event: BackendRadarEvent;
}

export interface BackendModelVariantInfo {
    id?: string;
}

export interface BackendModelInfo {
    id: string;
    providerID?: string;
    name?: string;
    status?: string;
    enabled?: boolean;
    variants?: BackendModelVariantInfo[];
    cost?: Array<{
        input?: number;
        output?: number;
        cache?: { read?: number; write?: number };
    }> | {
        input?: number;
        output?: number;
        cache?: { read?: number; write?: number };
    };
    capabilities?: { tools?: boolean; input?: string[]; output?: string[] };
    modalities?: { input?: string[]; output?: string[] };
    attachment?: boolean;
    reasoning?: boolean;
    tool_call?: boolean;
    limit?: { context?: number; input?: number; output?: number };
}

export interface BackendContextSnapshot {
    input: number;
    output: number;
    reasoning: number;
    cacheRead: number;
    cacheWrite: number;
}

export interface BackendPromptReceipt {
    admitted: boolean;
    busy: boolean;
    messageId?: string;
}

export interface BackendPermissionRequest {
    id: string;
    sessionID: string;
    action: string;
    resources: string[];
    message?: string;
}

export interface BackendQuestionOption {
    label: string;
    description?: string;
}

export interface BackendQuestionItem {
    header?: string;
    question: string;
    options: BackendQuestionOption[];
    multiple?: boolean;
}

export interface BackendQuestionRequest {
    id: string;
    sessionID: string;
    questions: BackendQuestionItem[];
}

export type BackendPermissionDecision = 'once' | 'always' | 'reject';

export interface BackendSessionPermissionRule {
    permission: string;
    pattern: string;
    action: 'ask' | 'allow' | 'deny';
}

export interface BackendAgentInfo {
    id: string;
    name?: string;
    description?: string;
    mode?: string;
    hidden?: boolean;
    permissions?: Array<{ action: string; resource: string; effect: string }>;
}

export interface BackendServerEvent {
    id?: string;
    type: string;
    properties?: { sessionID?: string; error?: unknown; status?: unknown; part?: unknown };
    sessionID?: string;
    error?: unknown;
    data?: { sessionID?: string; error?: unknown; status?: unknown };
}

export interface BackendHistoryMessage {
    role: 'system' | 'user' | 'assistant' | 'function' | 'tool';
    content: string;
    name?: string;
    tool_call_id?: string;
}

export interface BackendAgent {
    id: string;
    mode?: string;
    permissions?: Array<{ action: string; resource: string; effect: string }>;
}

export function backendPickModeAgents(agents: BackendAgent[]): { build: string; plan: string } {
    const primary = agents.filter((a) => String(a.mode ?? 'primary').toLowerCase() !== 'subagent');
    const denies = (a: BackendAgent) => (a.permissions || []).some((p) => {
        const action = String(p.action ?? '').toLowerCase();
        return (action === 'edit' || action === 'patch' || action === 'write') && String(p.effect ?? '').toLowerCase() === 'deny';
    });
    const plan = primary.find(denies);
    const build = primary.find((a) => !denies(a)) ?? primary[0];
    return {
        build: build?.id || 'build',
        plan: plan?.id || build?.id || 'build',
    };
}
