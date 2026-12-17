import type { ContextSnapshot, SessionEvent } from '@ton-ai/opencode';
import type { DseekQuestionItem } from './types.js';

export function asRecord(value: unknown): Record<string, unknown> {
    return value && typeof value === 'object' && !Array.isArray(value)
        ? value as Record<string, unknown>
        : {};
}

export function stringValue(value: unknown): string {
    return typeof value === 'string' ? value : '';
}

export function numberValue(value: unknown): number {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

export function clip(value: string, limit: number): string {
    const text = String(value || '');
    return text.length > limit ? `${text.slice(0, limit)}…` : text;
}

export function jsonText(value: unknown): string {
    if (typeof value === 'string') return value;
    try {
        return JSON.stringify(value ?? '');
    } catch {
        return String(value ?? '');
    }
}

export function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

export function contentText(content: unknown): string {
    if (typeof content === 'string') return content;
    if (!Array.isArray(content)) return '';
    const parts: string[] = [];
    for (const entry of content) {
        if (typeof entry === 'string') {
            parts.push(entry);
            continue;
        }
        const block = asRecord(entry);
        if (block.type === 'text' && typeof block.text === 'string') {
            parts.push(block.text);
        }
    }
    return parts.join('\n');
}

export function contentDisplayText(content: unknown): string {
    if (typeof content === 'string') return content;
    if (!Array.isArray(content)) return jsonText(content);
    const parts: string[] = [];
    for (const entry of content) {
        if (typeof entry === 'string') {
            parts.push(entry);
            continue;
        }
        const block = asRecord(entry);
        if (block.type === 'text' && typeof block.text === 'string') {
            parts.push(block.text);
        } else if (block.type === 'image') {
            parts.push('[image]');
        } else if (block.type === 'file') {
            parts.push('[file]');
        }
    }
    return parts.join('\n');
}

export function usageSnapshot(value: unknown): ContextSnapshot | null {
    const usage = asRecord(value);
    if (Object.keys(usage).length === 0) return null;
    return {
        input: numberValue(usage.inputTokens),
        output: numberValue(usage.outputTokens),
        reasoning: numberValue(usage.reasoningTokens),
        cacheRead: numberValue(usage.cacheReadTokens),
        cacheWrite: numberValue(usage.cacheWriteTokens),
    };
}

export function turnFinishReason(reason: unknown): string {
    const record = asRecord(reason);
    const kind = stringValue(record.kind) || 'completed';
    if (kind === 'completed' || kind === 'forked') return 'stop';
    if (kind === 'max-tokens') return 'max_tokens';
    return kind;
}

export function turnErrorText(reason: unknown): string {
    const record = asRecord(reason);
    const error = asRecord(record.error);
    if (typeof error.message === 'string' && error.message.trim()) return error.message;
    if (typeof error.code === 'string' && error.code.trim()) return error.code;
    if (typeof record.message === 'string' && record.message.trim()) return record.message;
    return 'DeepSeek Harness model error';
}

export function questionItems(value: unknown): DseekQuestionItem[] {
    if (!Array.isArray(value)) return [];
    const items: DseekQuestionItem[] = [];
    value.forEach((entry, index) => {
        const record = asRecord(entry);
        const id = stringValue(record.id).trim() || `q${index + 1}`;
        const question = stringValue(record.question).trim() || 'Question';
        const options = Array.isArray(record.options)
            ? record.options.flatMap((option) => {
                const item = asRecord(option);
                const label = stringValue(item.label).trim();
                if (!label) return [];
                const description = stringValue(item.description).trim();
                return [{ label, ...(description ? { description } : {}) }];
            })
            : [];
        const detail = stringValue(record.detail).trim();
        const header = stringValue(record.header).trim();
        items.push({
            id,
            question,
            ...(detail ? { detail } : {}),
            ...(header ? { header } : {}),
            ...(options.length > 0 ? { options } : {}),
            ...(record.multiSelect === true ? { multiSelect: true } : {}),
            ...(record.intent !== undefined ? { intent: record.intent } : {}),
        });
    });
    return items;
}

export interface DseekProjectionCursor {
    toolNames: Map<string, string>;
    toolCallTimes: Map<string, number>;
    tokensIn: number;
    tokensOut: number;
}

export interface DseekProjectedEntry {
    key: string;
    event: SessionEvent['event'];
}

export interface DseekProjectionResult {
    entries: DseekProjectedEntry[];
    usage?: ContextSnapshot;
    error?: string;
    finish?: string;
    title?: string;
    model?: string;
    terminal?: boolean;
}

export function createDseekProjectionCursor(): DseekProjectionCursor {
    return {
        toolNames: new Map(),
        toolCallTimes: new Map(),
        tokensIn: 0,
        tokensOut: 0,
    };
}

export function dseekProjectEvent(event: Record<string, unknown>, cursor: DseekProjectionCursor): DseekProjectionResult {
    const type = stringValue(event.type);
    const data = asRecord(event.data);
    const seqValue = typeof event.seq === 'number' && Number.isFinite(event.seq) ? Math.floor(event.seq) : null;
    const timeValueRaw = typeof event.time === 'number' && Number.isFinite(event.time) && event.time > 0
        ? Math.floor(event.time)
        : Date.now();
    const seq = seqValue ?? timeValueRaw;
    const entries: DseekProjectedEntry[] = [];
    if (type === 'user/message') {
        const source = asRecord(data.source ?? asRecord(data.message).source);
        if (stringValue(source.kind) !== 'user') return { entries };
        const content = data.content ?? asRecord(data.message).content;
        const text = contentText(content);
        if (text.trim()) entries.push({ key: `dseek:${seq}:user`, event: { kind: 'user', text, time: timeValueRaw } });
        return { entries };
    }
    if (type === 'assistant/message') {
        const message = asRecord(data.message);
        const content = Array.isArray(message.content) ? message.content : Array.isArray(data.content) ? data.content : [];
        const usage = usageSnapshot(data.usage);
        if (usage) {
            cursor.tokensIn += usage.input + usage.cacheRead + usage.cacheWrite;
            cursor.tokensOut += usage.output;
        }
        content.forEach((entry, index) => {
            const block = asRecord(entry);
            if (block.type === 'text' && typeof block.text === 'string' && block.text.trim()) {
                entries.push({
                    key: `dseek:${seq}:text:${index}`,
                    event: { kind: 'text', text: block.text, time: timeValueRaw },
                });
            } else if (block.type === 'reasoning' && typeof block.text === 'string' && block.text.trim()) {
                entries.push({
                    key: `dseek:${seq}:reasoning:${index}`,
                    event: { kind: 'reasoning', text: block.text, time: timeValueRaw },
                });
            }
        });
        const source = asRecord(message.source);
        const provider = stringValue(source.provider).trim();
        const model = stringValue(source.model).trim();
        const modelText = model ? (provider && !model.startsWith(`${provider}/`) ? `${provider}/${model}` : model) : '';
        return { entries, ...(usage ? { usage } : {}), ...(modelText ? { model: modelText } : {}) };
    }
    if (type === 'tool/call') {
        const callId = stringValue(data.callId).trim() || `call_${seq}`;
        const tool = clip(stringValue(data.name).trim() || 'tool', 80);
        const args = clip(stringValue(data.arguments), 300);
        cursor.toolNames.set(callId, tool);
        cursor.toolCallTimes.set(callId, timeValueRaw);
        entries.push({
            key: `dseek:tool:${callId}`,
            event: { kind: 'tool', tool, status: 'running', summary: args, output: '', time: timeValueRaw },
        });
        return { entries };
    }
    if (type === 'tool/result') {
        const message = asRecord(data.message);
        const callId = stringValue(message.toolCallId).trim() || stringValue(data.callId).trim() || `call_${seq}`;
        const tool = cursor.toolNames.get(callId) || 'tool';
        const error = asRecord(data.error);
        const rawOutput = contentDisplayText(message.content)
            || stringValue(error.reason)
            || stringValue(error.name);
        const output = clip(rawOutput, 1200);
        const failed = message.isError === true || Object.keys(error).length > 0;
        const callTime = cursor.toolCallTimes.get(callId);
        const resultTime = callTime !== undefined && timeValueRaw <= callTime ? callTime + 1 : timeValueRaw;
        cursor.toolCallTimes.set(callId, resultTime);
        entries.push({
            key: `dseek:tool:${callId}`,
            event: {
                kind: 'tool',
                tool,
                status: failed ? 'error' : 'completed',
                summary: clip(output, 300),
                output,
                time: resultTime,
            },
        });
        return { entries };
    }
    if (type === 'turn/end') {
        const finish = turnFinishReason(data.reason);
        const tokensIn = cursor.tokensIn;
        const tokensOut = cursor.tokensOut;
        entries.push({
            key: `dseek:${seq}:step`,
            event: {
                kind: 'step',
                tokens: tokensIn + tokensOut,
                tokensIn,
                tokensOut,
                cost: 0,
                finish,
                time: timeValueRaw,
            },
        });
        const error = finish === 'error' ? turnErrorText(data.reason) : undefined;
        return { entries, finish, terminal: true, ...(error ? { error } : {}) };
    }
    if (type === 'session/title') {
        const title = stringValue(data.title).trim();
        return { entries, ...(title ? { title: clip(title, 64) } : {}) };
    }
    if (type === 'request/header') {
        const config = asRecord(asRecord(data.header).config);
        const provider = stringValue(config.provider).trim();
        const model = stringValue(config.model).trim();
        const modelText = model ? (provider && !model.startsWith(`${provider}/`) ? `${provider}/${model}` : model) : '';
        return { entries, ...(modelText ? { model: modelText } : {}) };
    }
    return { entries };
}
