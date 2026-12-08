
export type ToolMode = 'auto' | 'native' | 'text';

export interface TextToolCall {
    id: string;
    name: string;
    args: Record<string, string>;
}

export interface TextToolSpec {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
}

export interface ParsedToolText {
    text: string;
    reasoning: string;
    calls: TextToolCall[];
}

export interface ToolTextDelta {
    text?: string;
    reasoning?: string;
}

const TAG_START_RE = /^<\/?(tool|tool_call|function|think)\b[^>]*>/i;
const TOOL_BLOCK_RE = /<(tool|tool_call|function)\b([^>]*)>([\s\S]*?)<\/\1\s*>/gi;
const THINK_BLOCK_RE = /<think\b[^>]*>([\s\S]*?)<\/think\s*>/gi;
const STRAY_TOOL_TAG_RE = /<\/?(?:tool|tool_call|function)\b[^>]*>/gi;
const HOLD_CHARS = 32;

export function resolveToolMode(configured: ToolMode | undefined, providerNativeTools: boolean | undefined): 'native' | 'text' {
    if (configured === 'native' || configured === 'text') return configured;
    return providerNativeTools === false ? 'text' : 'native';
}

export function buildToolProtocolPrompt(tools: TextToolSpec[]): string {
    if (tools.length === 0) return '';
    const example = tools[0].name;
    const required = (tools[0].parameters as { required?: unknown }).required;
    const sample = Object.fromEntries(
        (Array.isArray(required) ? required : []).filter((key): key is string => typeof key === 'string').map((key) => [key, '...']),
    );
    return [
        '',
        'TOOL CALLING (this chat API has no native tool calls):',
        'When a tool is needed, emit a tool block and stop. Do not use markdown fences.',
        '<tool>',
        `{"name":"${example}","arguments":${JSON.stringify(sample)}}`,
        '</tool>',
        'Use these exact tags and a JSON object with "name" and "arguments". You may emit several blocks in one reply.',
        'After each block the engine runs it and sends <tool_result id="..." name="...">output</tool_result>. Read those results before continuing.',
        'Never invent a tool result. When the task is done, answer in plain text without tool blocks.',
        'Tool schemas:',
        ...tools.map((tool) => `- ${tool.name}: ${tool.description} ${JSON.stringify(tool.parameters)}`),
    ].join('\n');
}

function escapeAttribute(value: string): string {
    return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function encodeToolResult(call: TextToolCall, result: string): string {
    const safe = String(result || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    return `<tool_result id="${escapeAttribute(call.id)}" name="${escapeAttribute(call.name)}">${safe}</tool_result>`;
}

function parseJsonLoose(body: string): Record<string, unknown> | null {
    let text = body.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
    const candidates = [text, text.replace(/,\s*([}\]])/g, '$1')];
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start >= 0 && end > start) candidates.push(text.slice(start, end + 1));
    for (const candidate of candidates) {
        try {
            const parsed: unknown = JSON.parse(candidate);
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                return parsed as Record<string, unknown>;
            }
        } catch {
        }
    }
    return null;
}

function normalizeArgs(value: unknown): Record<string, string> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    const out: Record<string, string> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
        if (item === null || item === undefined) out[key] = '';
        else if (typeof item === 'string') out[key] = item;
        else out[key] = JSON.stringify(item) ?? '';
    }
    return out;
}

function parseKeyValue(body: string): Record<string, string> {
    const out: Record<string, string> = {};
    for (const line of body.split('\n')) {
        const match = /^\s*([a-zA-Z_][\w-]*)\s*=\s*(.*?)\s*$/.exec(line);
        if (!match) continue;
        out[match[1]] = match[2].replace(/^["']|["']$/g, '');
    }
    return out;
}

function parseCall(tagAttributes: string, body: string, index: number): TextToolCall | null {
    const nameMatch = /\bname\s*=\s*["']([^"']+)["']/i.exec(tagAttributes);
    const openNameMatch = /^\s*=\s*([^\s>]+)/.exec(tagAttributes);
    const idMatch = /\bid\s*=\s*["']([^"']+)["']/i.exec(tagAttributes);
    let name = nameMatch?.[1] || openNameMatch?.[1];
    const parsed = parseJsonLoose(body);
    let args: Record<string, string> = {};

    if (parsed) {
        const named = typeof parsed.name === 'string'
            ? parsed.name
            : typeof parsed.tool === 'string'
                ? parsed.tool
                : typeof parsed.function === 'string'
                    ? parsed.function
                    : undefined;
        if (named) {
            name = name || named;
            args = normalizeArgs(parsed.arguments ?? parsed.args ?? {});
        } else if (name) {
            args = normalizeArgs(parsed);
        }
    }

    if (!name) return null;
    if (Object.keys(args).length === 0 && !parsed && body.trim()) {
        args = parseKeyValue(body);
        if (Object.keys(args).length === 0) args = { input: body.trim() };
    }
    return { id: idMatch?.[1] || `text-tool-${index + 1}`, name, args };
}

export function parseTextToolCalls(raw: string, allowed?: string[]): ParsedToolText {
    const permit = allowed && allowed.length > 0 ? new Set(allowed) : null;
    const calls: TextToolCall[] = [];
    const reasoningParts: string[] = [];
    let cleaned = String(raw || '');

    cleaned = cleaned.replace(THINK_BLOCK_RE, (_match, body: string) => {
        if (body.trim()) reasoningParts.push(body.trim());
        return '';
    });
    cleaned = cleaned.replace(TOOL_BLOCK_RE, (_match, _tag: string, attributes: string, body: string) => {
        const call = parseCall(attributes || '', body || '', calls.length);
        if (call && (!permit || permit.has(call.name))) calls.push(call);
        return '';
    });
    cleaned = cleaned.replace(STRAY_TOOL_TAG_RE, '').replace(/\n{3,}/g, '\n\n').trim();

    if (calls.length === 0) {
        const bare = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/```$/, '').trim();
        if (bare.startsWith('{') && bare.endsWith('}')) {
            const whole = parseJsonLoose(bare);
            const named = typeof whole?.name === 'string' ? whole.name : undefined;
            if (named && (!permit || permit.has(named))) {
                calls.push({ id: 'text-tool-1', name: named, args: normalizeArgs(whole?.arguments ?? whole?.args ?? {}) });
                cleaned = '';
            }
        }
    }

    return { text: cleaned, reasoning: reasoningParts.join('\n'), calls };
}

const MAX_STREAM_CHARS = 2 * 1024 * 1024;

export class ToolTextStreamFilter {
    private raw = '';
    private lowerRaw = '';
    private position = 0;
    private mode: 'text' | 'tool' | 'think' = 'text';
    private closeTag = '';

    push(delta: string): ToolTextDelta {
        const chunk = delta || '';
        if (this.raw.length > MAX_STREAM_CHARS && this.position > 0) {
            this.raw = this.raw.slice(this.position);
            this.lowerRaw = this.lowerRaw.slice(this.position);
            this.position = 0;
        }
        this.raw += chunk;
        this.lowerRaw += chunk.toLowerCase();
        let text = '';
        let reasoning = '';

        while (this.position < this.raw.length) {
            if (this.mode === 'text') {
                const open = this.raw.indexOf('<', this.position);
                if (open < 0) {
                    const end = Math.max(this.position, this.raw.length - HOLD_CHARS);
                    text += this.raw.slice(this.position, end);
                    this.position = end;
                    break;
                }
                text += this.raw.slice(this.position, open);
                this.position = open;
                const rest = this.raw.slice(open, open + HOLD_CHARS + 16);
                const tag = TAG_START_RE.exec(rest)?.[0];
                if (!tag) {
                    if (rest.length < HOLD_CHARS + 16) break;
                    text += '<';
                    this.position += 1;
                    continue;
                }
                this.position = open + tag.length;
                const kind = (TAG_START_RE.exec(tag)?.[1] || '').toLowerCase();
                const closing = tag.startsWith('</');
                if (kind === 'think' && !closing) {
                    this.mode = 'think';
                    this.closeTag = '</think>';
                } else if (!closing && kind) {
                    this.mode = 'tool';
                    this.closeTag = `</${kind}>`;
                }
                continue;
            }

            if (this.mode === 'tool') {
                const close = this.lowerRaw.indexOf(this.closeTag.toLowerCase(), this.position);
                if (close < 0) {
                    this.position = Math.max(this.position, this.raw.length - this.closeTag.length);
                    break;
                }
                this.position = close + this.closeTag.length;
                this.mode = 'text';
                continue;
            }

            const close = this.raw.indexOf('</think>', this.position);
            if (close < 0) {
                const end = Math.max(this.position, this.raw.length - 8);
                reasoning += this.raw.slice(this.position, end);
                this.position = end;
                break;
            }
            reasoning += this.raw.slice(this.position, close);
            this.position = close + 8;
            this.mode = 'text';
        }

        return {
            ...(text ? { text } : {}),
            ...(reasoning ? { reasoning } : {}),
        };
    }

    flush(): string {
        if (this.mode !== 'text') return '';
        return this.raw.slice(this.position).replace(/<\/?(?:tool|tool_call|function|think)\b[^>]*$/i, '');
    }
}
