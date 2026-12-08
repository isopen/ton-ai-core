import type { BasePluginConfig } from "@ton-ai/core";

export type HuggingFaceDtype =
    | 'auto'
    | 'fp32'
    | 'fp16'
    | 'q8'
    | 'int8'
    | 'uint8'
    | 'q4'
    | 'bnb4'
    | 'q4f16';

export interface HuggingFaceConfig extends BasePluginConfig {
    model?: string;
    device?: 'auto' | 'cpu' | 'wasm' | 'webgpu' | 'gpu';
    dtype?: HuggingFaceDtype;
    cacheDir?: string;
    localFilesOnly?: boolean;
    maxTokens?: number;
    temperature?: number;
    topP?: number;
    timeoutMs?: number;
}

export type HuggingFaceRole = 'system' | 'user' | 'assistant' | 'tool' | 'function';

export interface HuggingFaceFunctionCall {
    name: string;
    arguments: string;
}

export interface HuggingFaceToolCall {
    id: string;
    type: 'function';
    function: HuggingFaceFunctionCall;
}

export interface HuggingFaceMessage {
    role: HuggingFaceRole;
    content: string;
    name?: string;
    tool_call_id?: string;
    tool_calls?: HuggingFaceToolCall[];
}

export interface HuggingFaceToolFunction {
    name: string;
    description?: string;
    parameters: Record<string, unknown>;
}

export interface HuggingFaceTool {
    type: 'function';
    function: HuggingFaceToolFunction;
}

export interface HuggingFaceRequest {
    model: string;
    messages: HuggingFaceMessage[];
    max_tokens?: number;
    temperature?: number;
    top_p?: number;
    stream?: boolean;
    tools?: HuggingFaceTool[];
    tool_choice?: 'auto' | 'none';
}

export interface HuggingFaceUsage {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
}

export interface HuggingFaceChoice {
    index?: number;
    message: HuggingFaceMessage;
    finish_reason?: string;
}

export interface HuggingFaceResponse {
    id?: string;
    object?: string;
    created?: number;
    model?: string;
    choices: HuggingFaceChoice[];
    usage?: HuggingFaceUsage;
}

export interface HuggingFaceStreamChunk {
    id?: string;
    choices: Array<{ index?: number; delta: Partial<HuggingFaceMessage>; finish_reason?: string }>;
    usage?: HuggingFaceUsage;
}

export interface HuggingFaceModel {
    id: string;
    name?: string;
    local?: boolean;
}

export interface HuggingFaceCompletionParams {
    messages: HuggingFaceMessage[];
    model?: string;
    maxTokens?: number;
    temperature?: number;
    topP?: number;
    tools?: HuggingFaceTool[];
    toolChoice?: 'auto' | 'none';
    stream?: boolean;
    signal?: AbortSignal;
}
