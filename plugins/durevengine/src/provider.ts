
export interface ProviderToolSpec {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
}

export interface ProviderChatMessage {
    role: 'system' | 'user' | 'assistant' | 'function' | 'tool';
    content: string;
    name?: string;
    tool_call_id?: string;
    tool_calls?: ProviderToolCall[];
}

export interface ProviderToolCall {
    id: string;
    name: string;
    args: Record<string, string>;
}

export interface ProviderChatResponse {
    text: string;
    reasoning?: string;
    calls: ProviderToolCall[];
    usage: { in: number; out: number; reasoning?: number; cacheRead?: number; cacheWrite?: number };
    cost?: number;
    functionsStateId?: string;
    finish?: string;
}

export interface ProviderModelCost {
    input?: number;
    output?: number;
    cache?: { read?: number; write?: number };
}

export interface ProviderModel {
    id: string;
    name?: string;
    providerID?: string;
    enabled?: boolean;
    variants?: Array<{ id?: string }>;
    cost?: ProviderModelCost[] | ProviderModelCost;
    limit?: { context?: number; input?: number; output?: number };
}

export interface ProviderChatDelta {
    text?: string;
    reasoning?: string;
}

export interface ProviderChatOptions {
    model: string;
    maxTokens?: number;
    tools?: ProviderToolSpec[];
    signal?: AbortSignal;
    userId?: string;
    sessionId?: string;
    onDelta?: (delta: ProviderChatDelta) => void | Promise<void>;
}

export interface ProviderModelsOptions {
    signal?: AbortSignal;
}

export interface ChatProvider {
    readonly name: string;
    readonly defaultModel?: string;
    readonly nativeTools?: boolean;
    chat(messages: ProviderChatMessage[], options: ProviderChatOptions): Promise<ProviderChatResponse>;
    models(options?: ProviderModelsOptions): Promise<ProviderModel[]>;
}

export class MissingChatProviderError extends Error {
    constructor(providerName: string) {
        super(
            `No ChatProvider registered for "${providerName}". ` +
            'Register the provider plugin in the host and pass it as DurevcodeConfig.chatProvider.',
        );
        this.name = 'MissingChatProviderError';
    }
}
