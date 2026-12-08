import type { BasePluginConfig } from "@ton-ai/core";

export interface GigaChatConfig extends BasePluginConfig {
    apiKey: string;
    scope?: string;
    model?: string;
    maxTokens?: number;
    temperature?: number;
    topP?: number;
    presencePenalty?: number;
    authUrl?: string;
    apiUrl?: string;
    modelsUrl?: string;
    authScheme?: string;
    timeoutMs?: number;
}

export type GigaChatRole = 'system' | 'user' | 'assistant' | 'function';

export interface GigaChatMessage {
    role: GigaChatRole;
    content: string;
    name?: string;
    function_call?: { name: string; arguments: string };
}

export interface GigaChatFunctionSpec {
    name: string;
    description?: string;
    parameters: Record<string, unknown>;
}

export type GigaChatFunctionCallMode = 'none' | 'auto' | { name: string };

export interface GigaChatRequest {
    messages: GigaChatMessage[];
    model?: string;
    max_tokens?: number;
    temperature?: number;
    top_p?: number;
    presence_penalty?: number;
    stream?: boolean;
    functions?: GigaChatFunctionSpec[];
    function_call?: GigaChatFunctionCallMode;
}

export interface GigaChatChoice {
    message: {
        role: string;
        content: string;
        function_call?: { name: string; arguments: string };
        tool_calls?: Array<{ id?: string; function?: { name?: string; arguments?: string } }>;
    };
    index: number;
    finish_reason: string;
}

export interface GigaChatResponse {
    choices: GigaChatChoice[];
    created: number;
    model: string;
    object?: string;
    functions_state_id?: string;
    usage?: {
        prompt_tokens: number;
        completion_tokens: number;
        total_tokens: number;
    };
}

export interface GigaChatCompletionParams {
    messages: GigaChatMessage[];
    model?: string;
    maxTokens?: number;
    temperature?: number;
    topP?: number;
    presencePenalty?: number;
    functions?: GigaChatFunctionSpec[];
    functionCall?: GigaChatFunctionCallMode;
    signal?: AbortSignal;
}

export interface GigaChatStreamChunk {
    choices: Array<{
        delta: {
            content?: string;
            role?: string;
            function_call?: { name?: string; arguments?: string };
        };
        index: number;
        finish_reason?: string;
    }>;
    functions_state_id?: string;
}
