import { closeSync, openSync, readdirSync, readSync, statSync, type Dirent } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import type { ContextSnapshot, SessionEvent } from '@ton-ai/opencode';
import type { CodexTranscriptFileState } from './types.js';

const MAX_SESSION_FILE_BYTES = 16 * 1024 * 1024;
const MAX_DIR_DEPTH = 8;

export interface CodexTranscriptDelivery {
    sessionId: string;
    path: string;
    directory: string;
    model: string;
    title: string;
    events: SessionEvent[];
    usage?: ContextSnapshot;
    todos?: Array<{ content: string; status: string }>;
    at: number;
    parentId?: string;
    subagent?: boolean;
}

export interface CodexTranscriptWatcherStatus {
    mode: 'poll';
    lastTickAt: number;
    lastWatchAt: number;
    watchError: string | null;
    files: number;
    pendingFiles: number;
    deliveryLagMs: number;
}

export interface CodexTranscriptStore {
    get(path: string): CodexTranscriptFileState | undefined;
    set(path: string, state: CodexTranscriptFileState): void;
    save(): void;
}

export interface CodexTranscriptWatcherOptions {
    sessionsDir: string;
    root: string;
    pollMs: number;
    watchAll: boolean;
    backfillMinutes: number;
    store: CodexTranscriptStore;
    isOwned: (sessionId: string) => boolean;
    deliver: (delivery: CodexTranscriptDelivery) => Promise<void>;
    warn?: (message: string) => void;
}

function asRecord(value: unknown): Record<string, unknown> {
    return value && typeof value === 'object' && !Array.isArray(value)
        ? value as Record<string, unknown>
        : {};
}

function stringValue(value: unknown): string {
    return typeof value === 'string' ? value : '';
}

function numberValue(value: unknown): number {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function arrayValue(value: unknown): unknown[] {
    return Array.isArray(value) ? value : [];
}

function clip(value: string, limit: number): string {
    return value.length > limit ? `${value.slice(0, limit)}…` : value;
}

function jsonText(value: unknown): string {
    if (typeof value === 'string') return value;
    try {
        return JSON.stringify(value ?? '');
    } catch {
        return String(value ?? '');
    }
}

function withinRoot(cwd: string, root: string): boolean {
    if (!root) return true;
    const target = resolve(cwd);
    const base = resolve(root);
    return target === base || target.startsWith(base.endsWith(sep) ? base : `${base}${sep}`);
}

function usageSnapshot(raw: unknown): ContextSnapshot | undefined {
    const record = asRecord(raw);
    if (Object.keys(record).length === 0) return undefined;
    const total = numberValue(record.input_tokens ?? record.inputTokens);
    const cacheRead = numberValue(record.cached_input_tokens ?? record.cachedInputTokens);
    const cacheWrite = numberValue(record.cache_write_input_tokens ?? record.cacheWriteInputTokens);
    const input = Math.max(0, total - cacheRead - cacheWrite);
    return {
        input,
        output: numberValue(record.output_tokens ?? record.outputTokens),
        reasoning: numberValue(record.reasoning_output_tokens ?? record.reasoningOutputTokens),
        cacheRead,
        cacheWrite,
    };
}

function contentText(value: unknown): string {
    return arrayValue(value).map((entry) => {
        if (typeof entry === 'string') return entry;
        const record = asRecord(entry);
        return stringValue(record.text ?? record.Text);
    }).filter((text) => text.length > 0).join('\n');
}

function commandText(value: unknown): string {
    if (typeof value === 'string') return value;
    return arrayValue(value).map((entry) => stringValue(entry)).filter((entry) => entry.length > 0).join(' ');
}

function findJsonlFiles(dir: string, depth = 0, out: string[] = []): string[] {
    if (depth > MAX_DIR_DEPTH) return out;
    let entries: Dirent[];
    try {
        entries = readdirSync(dir, { withFileTypes: true });
    } catch {
        return out;
    }
    for (const entry of entries) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) findJsonlFiles(full, depth + 1, out);
        else if (entry.isFile() && entry.name.endsWith('.jsonl')) out.push(full);
    }
    return out;
}

function readBounded(path: string, size: number): Buffer | null {
    if (size <= 0 || size > MAX_SESSION_FILE_BYTES) return null;
    const fd = openSync(path, 'r');
    try {
        const buffer = Buffer.alloc(size);
        let read = 0;
        while (read < size) {
            const chunk = readSync(fd, buffer, read, size - read, read);
            if (chunk <= 0) break;
            read += chunk;
        }
        return read === size ? buffer : buffer.subarray(0, read);
    } finally {
        closeSync(fd);
    }
}

export class CodexTranscriptWatcher {
    private timer: ReturnType<typeof setInterval> | null = null;
    private running = false;
    private startedAt = Date.now();
    private lastTickAt = 0;
    private lastWatchAt = 0;
    private watchError: string | null = null;
    private pendingFiles = 0;
    private deliveryLagMs = 0;

    constructor(private readonly options: CodexTranscriptWatcherOptions) {}

    start(): void {
        if (this.timer) return;
        this.startedAt = Date.now();
        this.timer = setInterval(() => {
            void this.tick();
        }, Math.max(250, this.options.pollMs));
        this.timer.unref?.();
        void this.tick();
    }

    stop(): void {
        if (this.timer) clearInterval(this.timer);
        this.timer = null;
    }

    status(): CodexTranscriptWatcherStatus {
        return {
            mode: 'poll',
            lastTickAt: this.lastTickAt,
            lastWatchAt: this.lastWatchAt,
            watchError: this.watchError,
            files: this.transcriptCount(),
            pendingFiles: this.pendingFiles,
            deliveryLagMs: this.deliveryLagMs,
        };
    }

    private transcriptCount(): number {
        let count = 0;
        for (const file of findJsonlFiles(this.options.sessionsDir)) {
            if (this.options.store.get(file)) count += 1;
        }
        return count;
    }

    async tick(): Promise<void> {
        if (this.running) return;
        this.running = true;
        const started = Date.now();
        this.pendingFiles = 0;
        this.watchError = null;
        try {
            const files = findJsonlFiles(this.options.sessionsDir);
            for (const file of files) {
                await this.scanFile(file);
            }
            this.lastWatchAt = Date.now();
            this.deliveryLagMs = this.pendingFiles > 0 ? Date.now() - started : 0;
        } catch (error) {
            this.watchError = error instanceof Error ? error.message : String(error);
            this.options.warn?.(`codex transcript watcher failed: ${this.watchError}`);
        } finally {
            this.lastTickAt = Date.now();
            this.running = false;
        }
    }

    private async scanFile(filePath: string): Promise<void> {
        let stat: ReturnType<typeof statSync>;
        try {
            stat = statSync(filePath);
        } catch {
            return;
        }
        const previous = this.options.store.get(filePath);
        if (previous && previous.ino === stat.ino && previous.size === stat.size && previous.mtimeMs === stat.mtimeMs) {
            return;
        }
        if (stat.size > MAX_SESSION_FILE_BYTES) {
            this.pendingFiles += 1;
            return;
        }
        const buffer = readBounded(filePath, stat.size);
        if (!buffer) {
            this.pendingFiles += 1;
            return;
        }
        const lines = buffer.toString('utf-8').split(/\r?\n/).filter((line) => line.trim().length > 0);
        if (lines.length === 0) return;
        let header: Record<string, unknown>;
        try {
            header = asRecord(JSON.parse(lines[0]));
        } catch {
            return;
        }
        const meta = header.type === 'session_meta' ? asRecord(header.payload) : {};
        if (header.type !== 'session_meta') return;
        const sessionId = stringValue(meta.id ?? meta.session_id).trim();
        if (!sessionId) return;
        if (stringValue(meta.originator) === 'durevcode') return;
        if (this.options.isOwned(sessionId)) return;
        const directory = stringValue(meta.cwd).trim();
        if (!this.options.watchAll && directory && !withinRoot(directory, this.options.root)) return;
        const parentId = stringValue(meta.parent_thread_id ?? meta.parentThreadId ?? meta.forked_from_id).trim();
        const subagent = parentId.length > 0 || stringValue(meta.thread_source) === 'subagent'
            || stringValue(meta.source).toLowerCase().includes('subagent');
        let model = stringValue(meta.model).trim();
        const title = stringValue(meta.title ?? meta.name).trim();
        const fresh = previous === undefined;
        if (fresh && this.options.backfillMinutes <= 0 && stat.mtimeMs + 1000 < this.startedAt) {
            const maxOrdinal = lines.reduce((max, line) => {
                try {
                    return Math.max(max, numberValue(asRecord(JSON.parse(line)).ordinal));
                } catch {
                    return max;
                }
            }, 0);
            this.options.store.set(filePath, {
                path: filePath,
                sessionId,
                size: stat.size,
                mtimeMs: stat.mtimeMs,
                ino: stat.ino,
                lastOrdinal: maxOrdinal,
                lastSeenAt: Date.now(),
                lastActivity: stat.mtimeMs,
                ...(directory ? { directory } : {}),
                ...(title ? { title } : {}),
                ...(model ? { model } : {}),
                ...(parentId ? { parentId } : {}),
                ...(subagent ? { subagent: true } : {}),
            });
            return;
        }
        const cutoff = fresh && this.options.backfillMinutes > 0
            ? Date.now() - this.options.backfillMinutes * 60000
            : 0;
        let lastOrdinal = fresh ? -1 : previous.lastOrdinal;
        let usage: ContextSnapshot | undefined = previous?.usage;
        let todos: Array<{ content: string; status: string }> | undefined;
        let lastActivity = previous?.lastActivity ?? stat.mtimeMs;
        let endedAt = previous?.endedAt;
        const delivered: SessionEvent[] = [];
        for (let index = 1; index < lines.length; index += 1) {
            let parsed: Record<string, unknown>;
            try {
                parsed = asRecord(JSON.parse(lines[index]));
            } catch {
                continue;
            }
            const ordinal = numberValue(parsed.ordinal);
            if (ordinal <= lastOrdinal) continue;
            lastOrdinal = Math.max(lastOrdinal, ordinal);
            const time = Date.parse(stringValue(parsed.timestamp)) || lastActivity;
            if (time > lastActivity) lastActivity = time;
            if (cutoff > 0 && time < cutoff) continue;
            if (parsed.type === 'token_usage_record') continue;
            if (parsed.type !== 'event_msg') continue;
            const payload = asRecord(parsed.payload);
            const kind = stringValue(payload.type);
            if (kind === 'thread_settings_applied') {
                const settings = asRecord(payload.thread_settings ?? payload.threadSettings);
                const nextModel = stringValue(settings.model).trim();
                if (nextModel) model = nextModel;
                continue;
            }
            if (kind === 'item_completed' || kind === 'item_started') {
                const item = asRecord(payload.item);
                const type = stringValue(item.type);
                const itemId = stringValue(item.id) || `${ordinal}`;
                const completed = kind === 'item_completed';
                const keyBase = `codex-ext:${ordinal}:${index}`;
                if (type === 'AgentMessage') {
                    const text = contentText(item.content);
                    if (completed && text.trim()) {
                        delivered.push({ key: `${keyBase}:text`, event: { kind: 'text', text, time } });
                    }
                    continue;
                }
                if (type === 'UserMessage') {
                    const text = contentText(item.content);
                    if (completed && text.trim() && !text.trim().startsWith('<')) {
                        delivered.push({ key: `${keyBase}:user`, event: { kind: 'user', text, time } });
                    }
                    continue;
                }
                if (type === 'Reasoning') {
                    const text = contentText(item.summary ?? item.content);
                    if (completed && text.trim()) {
                        delivered.push({ key: `${keyBase}:reasoning`, event: { kind: 'reasoning', text, time } });
                    }
                    continue;
                }
                if (type === 'CommandExecution') {
                    const command = commandText(item.command);
                    const output = clip(
                        stringValue(item.aggregated_output ?? item.aggregatedOutput)
                        || (typeof item.exit_code === 'number' && item.exit_code !== 0 ? `exit code ${item.exit_code}` : ''),
                        1200,
                    );
                    const status = completed
                        ? (item.status === 'failed' || item.status === 'declined' || (typeof item.exit_code === 'number' && item.exit_code !== 0) ? 'error' : 'completed')
                        : 'running';
                    delivered.push({
                        key: `${keyBase}:tool`,
                        event: { kind: 'tool', tool: 'bash', status, summary: clip(command, 300), output, time },
                    });
                    continue;
                }
                if (type === 'FileChange') {
                    const changes = arrayValue(item.changes).map((entry) => {
                        const record = asRecord(entry);
                        return { path: stringValue(record.path), kind: stringValue(record.kind) || 'update' };
                    }).filter((entry) => entry.path.length > 0);
                    const paths = changes.map((entry) => entry.path);
                    const summary = changes.map((entry) => `${entry.kind} ${entry.path}`).join('\n');
                    const failed = item.status === 'failed' || item.status === 'declined';
                    delivered.push({
                        key: `${keyBase}:tool`,
                        event: {
                            kind: 'tool',
                            tool: 'apply_patch',
                            status: completed ? (failed ? 'error' : 'completed') : 'running',
                            summary: clip(summary || 'file changes', 300),
                            output: clip(summary, 1200),
                            time,
                        },
                    });
                    if (completed && !failed && paths.length > 0) {
                        delivered.push({ key: `${keyBase}:files`, event: { kind: 'files', files: paths, time: time + 1 } });
                    }
                    continue;
                }
                if (type === 'McpToolCall') {
                    const server = stringValue(item.server);
                    const tool = stringValue(item.tool) || 'mcp';
                    const error = asRecord(item.error);
                    const result = asRecord(item.result);
                    const output = clip(stringValue(error.message) || (result.content !== undefined ? jsonText(result.content) : ''), 1200);
                    const failed = item.status === 'failed' || Object.keys(error).length > 0;
                    delivered.push({
                        key: `${keyBase}:tool`,
                        event: {
                            kind: 'tool',
                            tool: server ? `mcp__${server}__${tool}` : tool,
                            status: failed ? 'error' : completed ? 'completed' : 'running',
                            summary: clip(jsonText(item.arguments), 300),
                            output,
                            time,
                        },
                    });
                    continue;
                }
                if (type === 'WebSearch') {
                    delivered.push({
                        key: `${keyBase}:tool`,
                        event: {
                            kind: 'tool',
                            tool: 'web_search',
                            status: completed ? 'completed' : 'running',
                            summary: clip(stringValue(item.query), 300),
                            output: clip(item.results !== undefined ? jsonText(item.results) : '', 1200),
                            time,
                        },
                    });
                    continue;
                }
                if (type === 'Plan' || type === 'TodoList') {
                    const steps = arrayValue(item.items ?? item.plan).map((entry) => {
                        const record = asRecord(entry);
                        return {
                            content: stringValue(record.text ?? record.step ?? record.content),
                            status: record.completed === true || record.status === 'completed' ? 'completed' : 'pending',
                        };
                    }).filter((step) => step.content.length > 0);
                    if (steps.length > 0) todos = steps;
                    continue;
                }
                continue;
            }
            if (kind === 'token_count') {
                const info = asRecord(payload.info);
                const snapshot = usageSnapshot(info.last_token_usage ?? info.lastTokenUsage);
                if (snapshot) usage = snapshot;
                continue;
            }
            if (kind === 'task_complete') {
                const tokensIn = (usage?.input ?? 0) + (usage?.cacheRead ?? 0) + (usage?.cacheWrite ?? 0);
                const tokensOut = usage?.output ?? 0;
                delivered.push({
                    key: `codex-ext:${ordinal}:step`,
                    event: {
                        kind: 'step',
                        tokens: tokensIn + tokensOut,
                        tokensIn,
                        tokensOut,
                        cost: 0,
                        finish: 'stop',
                        time,
                    },
                });
                endedAt = time;
                continue;
            }
            if (kind === 'turn_aborted') {
                delivered.push({
                    key: `codex-ext:${ordinal}:step`,
                    event: { kind: 'step', tokens: 0, cost: 0, finish: 'error', time },
                });
                endedAt = time;
            }
        }
        const nextState: CodexTranscriptFileState = {
            path: filePath,
            sessionId,
            size: stat.size,
            mtimeMs: stat.mtimeMs,
            ino: stat.ino,
            lastOrdinal,
            lastSeenAt: Date.now(),
            lastActivity,
            ...(directory ? { directory } : {}),
            ...(title ? { title } : {}),
            ...(model ? { model } : {}),
            ...(parentId ? { parentId } : {}),
            ...(subagent ? { subagent: true } : {}),
            ...(usage ? { usage } : {}),
            ...(endedAt !== undefined ? { endedAt } : {}),
        };
        this.options.store.set(filePath, nextState);
        const metaChanged = !previous
            || previous.title !== nextState.title
            || previous.model !== nextState.model
            || previous.lastActivity !== nextState.lastActivity
            || previous.usage?.input !== nextState.usage?.input
            || previous.usage?.output !== nextState.usage?.output
            || previous.parentId !== nextState.parentId;
        if (delivered.length > 0 || metaChanged) {
            const fallbackTitle = subagent ? `Subagent ${sessionId.slice(-8)}` : `Codex ${sessionId.slice(-8)}`;
            await this.options.deliver({
                sessionId,
                path: filePath,
                directory: directory || process.cwd(),
                model: model || '',
                title: title || fallbackTitle,
                events: delivered,
                ...(usage ? { usage } : {}),
                ...(todos ? { todos } : {}),
                at: lastActivity || Date.now(),
                ...(parentId ? { parentId } : {}),
                ...(subagent ? { subagent: true } : {}),
            });
        }
        this.options.store.save();
    }
}
