import type { BasePluginConfig } from "@ton-ai/core";

export interface CloudRuConfig extends BasePluginConfig {
    apiKey: string;
    baseUrl?: string;
    chatUrl?: string;
    modelsUrl?: string;
    model?: string;
    maxTokens?: number;
    temperature?: number;
    topP?: number;
    presencePenalty?: number;
    frequencyPenalty?: number;
    timeoutMs?: number;
}

export type CloudRuRole = 'system' | 'developer' | 'user' | 'assistant' | 'tool' | 'function';

export interface CloudRuFunctionCall {
    name: string;
    arguments: string;
}

export interface CloudRuToolCall {
    id: string;
    type: 'function';
    function: CloudRuFunctionCall;
}

export interface CloudRuMessage {
    role: CloudRuRole;
    content: string;
    name?: string;
    tool_call_id?: string;
    tool_calls?: CloudRuToolCall[];
    function_call?: CloudRuFunctionCall;
}

export interface CloudRuToolFunction {
    name: string;
    description?: string;
    parameters: Record<string, unknown>;
}

export interface CloudRuTool {
    type: 'function';
    function: CloudRuToolFunction;
}

export type CloudRuToolChoice =
    | 'none'
    | 'auto'
    | 'required'
    | { type: 'function'; function: { name: string } };

export interface CloudRuRequest {
    model: string;
    messages: CloudRuMessage[];
    max_tokens?: number;
    temperature?: number;
    top_p?: number;
    presence_penalty?: number;
    frequency_penalty?: number;
    stream?: boolean;
    tools?: CloudRuTool[];
    tool_choice?: CloudRuToolChoice;
    user?: string;
}

export interface CloudRuUsage {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
}

export interface CloudRuChoice {
    index?: number;
    message: CloudRuMessage;
    finish_reason?: string;
}

export interface CloudRuResponse {
    id?: string;
    object?: string;
    created?: number;
    model?: string;
    choices: CloudRuChoice[];
    usage?: CloudRuUsage;
}

export interface CloudRuStreamChunk {
    id?: string;
    choices: Array<{ index?: number; delta: Partial<CloudRuMessage>; finish_reason?: string }>;
    usage?: CloudRuUsage;
}

export interface CloudRuModel {
    id: string;
    object?: string;
    created?: number;
    owned_by?: string;
    max_model_len?: number;
    name?: string;
}

export interface CloudRuCompletionParams {
    messages: CloudRuMessage[];
    model?: string;
    maxTokens?: number;
    temperature?: number;
    topP?: number;
    presencePenalty?: number;
    frequencyPenalty?: number;
    tools?: CloudRuTool[];
    toolChoice?: CloudRuToolChoice;
    user?: string;
    stream?: boolean;
    signal?: AbortSignal;
}
