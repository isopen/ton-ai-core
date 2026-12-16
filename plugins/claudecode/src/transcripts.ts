import { closeSync, openSync, readSync, readdirSync, statSync, watch, type FSWatcher } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import type { ContextSnapshot, SessionEvent } from '@ton-ai/opencode';
import type { ClaudeTranscriptState } from './types.js';
import { clip, jsonText } from './text.js';

const READ_CAP = 256 * 1024;
const BACKFILL_BYTES = 256 * 1024;
const FILES_PER_TICK = 8;
const WATCH_DEBOUNCE_MS = 75;
const TOOL_MAP_LIMIT = 200;
const PROMPT_TEXT_CAP = 4000;
const TOOL_OUTPUT_CAP = 1200;
const TOOL_INPUT_CAP = 300;
const TITLE_CAP = 64;
const USER_NOISE = [
    '<local-command-',
    '<command-',
    '<bash-input>',
    '<bash-stdout>',
    '<bash-stderr>',
    '<system-reminder>',
    'This session is being continued from a previous conversation',
    'The summary below covers the earlier portion',
];

export interface ClaudeTranscriptDelivery {
    path: string;
    claudeSessionId: string;
    directory: string;
    model: string;
    title: string;
    prompt: boolean;
    events: SessionEvent[];
    usage?: ContextSnapshot;
    cost?: number;
    at: number;
}

export interface ClaudeTranscriptStore {
    get(path: string): ClaudeTranscriptState | undefined;
    set(path: string, state: ClaudeTranscriptState): void;
    save(): void;
}

export interface ClaudeTranscriptWatcherOptions {
    projectsDir: string;
    root: string;
    pollMs: number;
    watchAll: boolean;
    backfillMinutes: number;
    store: ClaudeTranscriptStore;
    isIgnored: (claudeSessionId: string) => boolean;
    deliver: (delivery: ClaudeTranscriptDelivery) => Promise<void>;
    warn?: (message: string) => void;
}

export interface ParsedTranscriptChunk {
    events: SessionEvent[];
    prompt: boolean;
    title: string;
    usage?: ContextSnapshot;
    cost?: number;
    model: string;
    at: number;
    ignored: boolean;
}

interface TranscriptFile {
    path: string;
    sessionId: string;
    size: number;
    mtimeMs: number;
}

function objectValue(value: unknown): Record<string, unknown> {
    return value && typeof value === 'object' && !Array.isArray(value)
        ? value as Record<string, unknown>
        : {};
}

function stringValue(value: unknown): string {
    return typeof value === 'string' ? value : '';
}

function numberValue(value: unknown): number {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
}

function timeValue(value: unknown, fallback: number): number {
    const parsed = typeof value === 'string' ? Date.parse(value) : Number.NaN;
    return Number.isFinite(parsed) ? parsed : fallback;
}

function withinRoot(cwd: string, root: string): boolean {
    if (!root) return true;
    const target = resolve(cwd);
    const base = resolve(root);
    return target === base || target.startsWith(base.endsWith(sep) ? base : `${base}${sep}`);
}

function isNoisePrompt(text: string): boolean {
    const head = text.trimStart();
    return USER_NOISE.some((prefix) => head.startsWith(prefix));
}

function toolResultOutput(line: Record<string, unknown>, part: Record<string, unknown>): string {
    const recorded = objectValue(line.toolUseResult);
    const streams = ['stdout', 'stderr']
        .map((key) => stringValue(recorded[key]))
        .filter((value) => value.trim() !== '');
    if (streams.length > 0) return streams.join('\n');
    for (const key of ['content', 'output', 'result', 'message', 'error']) {
        const value = recorded[key];
        if (typeof value === 'string' && value.trim() !== '') return value;
    }
    return jsonText(part.content);
}

function toolSummary(input: unknown): string {
    const value = objectValue(input);
    for (const key of ['command', 'file_path', 'path', 'pattern', 'query', 'url', 'description', 'prompt']) {
        const text = stringValue(value[key]).trim();
        if (text) return clip(text, TOOL_INPUT_CAP);
    }
    return clip(jsonText(input), TOOL_INPUT_CAP);
}

function stepEvent(cursor: ClaudeTranscriptState): SessionEvent | null {
    const pending = cursor.pendingStep;
    if (!pending) return null;
    return {
        key: `claude-ext:${cursor.claudeSessionId}:step:${pending.request}`,
        event: {
            kind: 'step',
            tokens: pending.tokensIn + pending.tokensOut,
            tokensIn: pending.tokensIn,
            tokensOut: pending.tokensOut,
            cost: 0,
            finish: pending.finish,
            time: pending.time,
        },
    };
}

function takePendingStep(cursor: ClaudeTranscriptState): SessionEvent | null {
    const event = stepEvent(cursor);
    cursor.pendingStep = undefined;
    return event;
}

export function flushPendingStep(cursor: ClaudeTranscriptState): SessionEvent[] {
    const event = takePendingStep(cursor);
    return event ? [event] : [];
}

export function parseTranscriptChunk(
    lines: string[],
    cursor: ClaudeTranscriptState,
    options: { root: string; watchAll: boolean },
): ParsedTranscriptChunk {
    const events: SessionEvent[] = [];
    let prompt = false;
    let title = '';
    let usage: ContextSnapshot | undefined;
    let cost: number | undefined;
    let model = '';
    let at = 0;
    let ignored = false;
    const prefix = `claude-ext:${cursor.claudeSessionId}`;

    for (const raw of lines) {
        let line: Record<string, unknown>;
        try {
            line = JSON.parse(raw) as Record<string, unknown>;
        } catch {
            continue;
        }
        if (!line || typeof line !== 'object') continue;

        const type = stringValue(line.type);
        const time = timeValue(line.timestamp, Date.now());
        const message = objectValue(line.message);
        const uuid = stringValue(line.uuid) || `line-${at}`;
        const request = type === 'assistant'
            ? stringValue(line.requestRef) || stringValue(message.id) || uuid
            : '';
        if (cursor.pendingStep && request !== cursor.pendingStep.request) {
            const step = takePendingStep(cursor);
            if (step) events.push(step);
        }

        if (type === 'cost-state') {
            const total = Number(line.totalCostUSD);
            if (Number.isFinite(total) && total >= 0) {
                cursor.cost = total;
                cost = total;
            }
            continue;
        }
        if (line.isSidechain === true) continue;
        const entrypoint = stringValue(line.entrypoint);
        if (entrypoint === 'sdk-cli' || entrypoint === 'sdk') continue;
        if (stringValue(line.promptSource) === 'sdk') continue;
        if (time > at) at = time;

        if (type === 'user') {
            if (line.isCompactSummary === true || line.isVisibleInTranscriptOnly === true) continue;
            if (!cursor.directory) {
                const cwd = stringValue(line.cwd);
                if (cwd) {
                    if (!options.watchAll && !withinRoot(cwd, options.root)) {
                        ignored = true;
                        cursor.ignored = true;
                        break;
                    }
                    cursor.directory = cwd;
                }
            }
            const content = message.content;
            if (typeof content === 'string') {
                if (line.isMeta === true) continue;
                const text = content.trim();
                if (!text || isNoisePrompt(text)) continue;
                events.push({
                    key: `${prefix}:user:${uuid}`,
                    event: { kind: 'user', text: clip(text, PROMPT_TEXT_CAP), time },
                });
                prompt = true;
                if (!cursor.titleSet) {
                    cursor.title = clip(text.replace(/\s+/g, ' '), TITLE_CAP);
                    cursor.titleSet = true;
                    title = cursor.title;
                }
                continue;
            }
            if (!Array.isArray(content)) continue;
            let sawResult = false;
            const promptBlocks: string[] = [];
            for (let index = 0; index < content.length; index += 1) {
                const part = objectValue(content[index]);
                const partType = stringValue(part.type);
                if (partType === 'tool_result') {
                    sawResult = true;
                    const id = stringValue(part.tool_use_id);
                    if (!id) continue;
                    const output = clip(toolResultOutput(line, part), TOOL_OUTPUT_CAP);
                    events.push({
                        key: `${prefix}:tool:${id}`,
                        event: {
                            kind: 'tool',
                            tool: cursor.tools[id] || 'tool',
                            status: part.is_error === true ? 'fail' : 'ok',
                            summary: output,
                            output,
                            time,
                        },
                    });
                } else if (partType === 'text' && line.isMeta !== true) {
                    const text = stringValue(part.text).trim();
                    if (text) promptBlocks.push(text);
                }
            }
            if (!sawResult && promptBlocks.length > 0) {
                const text = promptBlocks.join('\n').trim();
                events.push({
                    key: `${prefix}:user:${uuid}`,
                    event: { kind: 'user', text: clip(text, PROMPT_TEXT_CAP), time },
                });
                prompt = true;
                if (!cursor.titleSet) {
                    cursor.title = clip(text.replace(/\s+/g, ' '), TITLE_CAP);
                    cursor.titleSet = true;
                    title = cursor.title;
                }
            }
            continue;
        }

        if (type !== 'assistant') continue;
        if (!cursor.directory) {
            const cwd = stringValue(line.cwd);
            if (cwd) {
                if (!options.watchAll && !withinRoot(cwd, options.root)) {
                    ignored = true;
                    cursor.ignored = true;
                    break;
                }
                cursor.directory = cwd;
            }
        }
        const rawUsage = objectValue(message.usage);
        if (Object.keys(rawUsage).length > 0) {
            const details = objectValue(rawUsage.output_tokens_details);
            usage = {
                input: numberValue(rawUsage.input_tokens),
                output: numberValue(rawUsage.output_tokens),
                reasoning: numberValue(details.thinking_tokens),
                cacheRead: numberValue(rawUsage.cache_read_input_tokens),
                cacheWrite: numberValue(rawUsage.cache_creation_input_tokens),
            };
            cursor.usage = usage;
        }
        const requested = stringValue(line.requestedModel) || stringValue(message.model);
        if (requested && /claude/i.test(requested)) {
            cursor.model = requested;
            model = requested;
        }

        const content = Array.isArray(message.content) ? message.content : [];
        for (let index = 0; index < content.length; index += 1) {
            const part = objectValue(content[index]);
            const partType = stringValue(part.type);
            if (partType === 'text') {
                const text = stringValue(part.text);
                if (!text.trim()) continue;
                events.push({
                    key: `${prefix}:text:${uuid}:${index}`,
                    event: { kind: 'text', text, time },
                });
            } else if (partType === 'thinking') {
                const text = stringValue(part.thinking);
                if (!text.trim()) continue;
                events.push({
                    key: `${prefix}:reasoning:${uuid}:${index}`,
                    event: { kind: 'reasoning', text, time },
                });
            } else if (partType === 'tool_use') {
                const id = stringValue(part.id) || `tool-${uuid}-${index}`;
                const tool = stringValue(part.name) || 'tool';
                cursor.tools[id] = tool;
                const keys = Object.keys(cursor.tools);
                if (keys.length > TOOL_MAP_LIMIT) {
                    for (const stale of keys.slice(0, keys.length - TOOL_MAP_LIMIT)) delete cursor.tools[stale];
                }
                events.push({
                    key: `${prefix}:tool:${id}`,
                    event: {
                        kind: 'tool',
                        tool,
                        status: 'running',
                        summary: toolSummary(part.input),
                        output: '',
                        time,
                    },
                });
            }
        }

        const stop = stringValue(message.stop_reason);
        const finish = stop === 'end_turn' || stop === 'stop_sequence'
            ? 'stop'
            : stop === 'max_tokens'
                ? 'length'
                : stop === 'refusal'
                    ? 'refusal'
                    : '';
        if (finish && cursor.pendingStep?.request !== request) {
            cursor.pendingStep = {
                request,
                time,
                finish,
                tokensIn: usage?.input ?? 0,
                tokensOut: usage?.output ?? 0,
            };
        }
    }

    cursor.lastSeenAt = Date.now();
    return { events, prompt, title, usage, cost, model, at, ignored };
}

export class ClaudeTranscriptWatcher {
    private timer: NodeJS.Timeout | null = null;
    private ticking = false;
    private stopped = true;
    private rootWatcher: FSWatcher | null = null;
    private recursiveWatcher = false;
    private dirWatchers = new Map<string, FSWatcher>();
    private debounceTimer: NodeJS.Timeout | null = null;
    private watchPending = false;
    private lastTickAt = 0;
    private lastWatchAt = 0;

    constructor(private readonly options: ClaudeTranscriptWatcherOptions) {}

    status(): { mode: 'watch' | 'poll'; lastTickAt: number; lastWatchAt: number } {
        return {
            mode: this.rootWatcher || this.dirWatchers.size > 0 ? 'watch' : 'poll',
            lastTickAt: this.lastTickAt,
            lastWatchAt: this.lastWatchAt,
        };
    }

    start(): void {
        if (this.timer) return;
        this.stopped = false;
        this.prime();
        this.startWatchers();
        this.timer = setInterval(() => {
            void this.tick();
        }, Math.max(250, this.options.pollMs));
        this.timer.unref?.();
    }

    stop(): void {
        this.stopped = true;
        if (this.timer) clearInterval(this.timer);
        this.timer = null;
        if (this.debounceTimer) clearTimeout(this.debounceTimer);
        this.debounceTimer = null;
        this.watchPending = false;
        this.stopWatchers();
    }

    private startWatchers(): void {
        this.recursiveWatcher = false;
        try {
            const watcher = watch(this.options.projectsDir, { recursive: true }, () => this.scheduleWatchTick());
            watcher.on('error', () => this.closeRootWatcher());
            watcher.unref?.();
            this.rootWatcher = watcher;
            this.recursiveWatcher = true;
            return;
        } catch {
        }
        try {
            const watcher = watch(this.options.projectsDir, () => {
                this.refreshDirWatchers();
                this.scheduleWatchTick();
            });
            watcher.on('error', () => this.closeRootWatcher());
            watcher.unref?.();
            this.rootWatcher = watcher;
        } catch {
        }
        this.refreshDirWatchers();
    }

    private closeRootWatcher(): void {
        if (!this.rootWatcher) return;
        try {
            this.rootWatcher.close();
        } catch {
        }
        this.rootWatcher = null;
    }

    private stopWatchers(): void {
        this.closeRootWatcher();
        for (const watcher of this.dirWatchers.values()) {
            try {
                watcher.close();
            } catch {
            }
        }
        this.dirWatchers.clear();
    }

    private refreshDirWatchers(): void {
        if (this.recursiveWatcher || this.stopped) return;
        let entries: import('node:fs').Dirent[];
        try {
            entries = readdirSync(this.options.projectsDir, { withFileTypes: true });
        } catch {
            return;
        }
        const present = new Set<string>();
        for (const entry of entries) {
            if (!entry.isDirectory()) continue;
            const dir = join(this.options.projectsDir, entry.name);
            present.add(dir);
            if (this.dirWatchers.has(dir)) continue;
            try {
                const watcher = watch(dir, () => this.scheduleWatchTick());
                watcher.on('error', () => {
                    try {
                        watcher.close();
                    } catch {
                    }
                    this.dirWatchers.delete(dir);
                    this.scheduleWatchTick();
                });
                watcher.unref?.();
                this.dirWatchers.set(dir, watcher);
            } catch {
            }
        }
        for (const [dir, watcher] of [...this.dirWatchers]) {
            if (present.has(dir)) continue;
            try {
                watcher.close();
            } catch {
            }
            this.dirWatchers.delete(dir);
        }
    }

    private scheduleWatchTick(): void {
        if (this.stopped) return;
        this.lastWatchAt = Date.now();
        if (this.ticking) {
            this.watchPending = true;
            return;
        }
        if (this.debounceTimer) return;
        this.debounceTimer = setTimeout(() => {
            this.debounceTimer = null;
            if (this.stopped) return;
            if (this.ticking) {
                this.watchPending = true;
                return;
            }
            void this.tick();
        }, WATCH_DEBOUNCE_MS);
        this.debounceTimer.unref?.();
    }

    private prime(): void {
        const now = Date.now();
        let created = false;
        for (const file of this.files()) {
            if (this.options.store.get(file.path)) continue;
            const backfillMs = Math.max(0, this.options.backfillMinutes) * 60_000;
            const backfill = backfillMs > 0 && now - file.mtimeMs <= backfillMs;
            const offset = backfill ? Math.max(0, file.size - BACKFILL_BYTES) : file.size;
            this.options.store.set(file.path, this.blankState(file.sessionId, offset));
            created = true;
        }
        if (created) this.options.store.save();
    }

    private async tick(): Promise<void> {
        if (this.stopped || this.ticking) return;
        this.ticking = true;
        let processed = 0;
        try {
            for (const file of this.files()) {
                if (processed >= FILES_PER_TICK) break;
                const stat = this.stat(file.path);
                if (!stat) continue;
                let cursor = this.options.store.get(file.path);
                if (!cursor) {
                    cursor = this.blankState(file.sessionId, 0);
                    this.options.store.set(file.path, cursor);
                }
                if (cursor.ignored) continue;
                if (this.options.isIgnored(cursor.claudeSessionId)) continue;
                if (stat.size < cursor.offset) cursor.offset = 0;
                if (stat.size > cursor.offset) {
                    processed += 1;
                    await this.read(file.path, cursor, stat.size);
                    continue;
                }
                if (cursor.pendingStep) {
                    const next = this.clone(cursor);
                    const events = flushPendingStep(next);
                    if (events.length === 0) continue;
                    try {
                        await this.options.deliver({
                            path: file.path,
                            claudeSessionId: next.claudeSessionId,
                            directory: next.directory,
                            model: next.model,
                            title: '',
                            prompt: false,
                            events,
                            usage: next.usage,
                            cost: next.cost,
                            at: events[0].event.time,
                        });
                    } catch {
                        continue;
                    }
                    this.options.store.set(file.path, next);
                    this.options.store.save();
                }
            }
        } finally {
            this.ticking = false;
            this.lastTickAt = Date.now();
            if (this.watchPending && !this.stopped) {
                this.watchPending = false;
                this.scheduleWatchTick();
            }
        }
    }

    private async read(path: string, cursor: ClaudeTranscriptState, size: number): Promise<void> {
        const start = cursor.offset;
        const length = Math.min(READ_CAP, size - start);
        if (length <= 0) return;
        const buffer = Buffer.allocUnsafe(length);
        let received = 0;
        let fd: number | null = null;
        try {
            fd = openSync(path, 'r');
            received = readSync(fd, buffer, 0, length, start);
        } catch (error) {
            this.options.warn?.(`claudecode transcript read failed: ${error instanceof Error ? error.message : String(error)}`);
            return;
        } finally {
            if (fd !== null) {
                try {
                    closeSync(fd);
                } catch {
                }
            }
        }
        if (received <= 0) return;
        const lastNewline = buffer.lastIndexOf(0x0a, received - 1);
        if (lastNewline < 0) {
            if (start + received >= size) return;
            const skip = this.scanForNewline(path, start + received, size);
            if (skip === null) return;
            cursor.offset = skip;
            this.options.store.set(path, cursor);
            this.options.store.save();
            this.options.warn?.(`claudecode skipped an oversized transcript line (session=${cursor.claudeSessionId})`);
            return;
        }
        const consumed = lastNewline + 1;
        const text = buffer.toString('utf-8', 0, consumed);
        const lines = text.split('\n').filter((line) => line.trim() !== '');
        if (lines.length === 0) {
            cursor.offset = start + consumed;
            this.options.store.set(path, cursor);
            this.options.store.save();
            return;
        }

        const next = this.clone(cursor);
        const parsed = parseTranscriptChunk(lines, next, {
            root: this.options.root,
            watchAll: this.options.watchAll,
        });
        next.parsedAt = Date.now();
        next.offset = start + consumed;
        if (parsed.ignored) {
            this.options.store.set(path, next);
            this.options.store.save();
            return;
        }
        if (parsed.events.length > 0 || parsed.cost !== undefined) {
            try {
                await this.options.deliver({
                    path,
                    claudeSessionId: next.claudeSessionId,
                    directory: next.directory,
                    model: parsed.model || next.model,
                    title: parsed.title,
                    prompt: parsed.prompt,
                    events: parsed.events,
                    usage: parsed.usage || next.usage,
                    cost: parsed.cost ?? next.cost,
                    at: parsed.at || Date.now(),
                });
            } catch (error) {
                this.options.warn?.(
                    `claudecode transcript delivery failed: ${error instanceof Error ? error.message : String(error)}`,
                );
                return;
            }
        }
        this.options.store.set(path, next);
        this.options.store.save();
    }

    private *files(): Generator<TranscriptFile> {
        let projects: import('node:fs').Dirent[];
        try {
            projects = readdirSync(this.options.projectsDir, { withFileTypes: true });
        } catch {
            return;
        }
        for (const project of projects) {
            if (!project.isDirectory()) continue;
            const dir = join(this.options.projectsDir, project.name);
            let entries: import('node:fs').Dirent[];
            try {
                entries = readdirSync(dir, { withFileTypes: true });
            } catch {
                continue;
            }
            for (const entry of entries) {
                if (!entry.isFile() || !entry.name.endsWith('.jsonl')) continue;
                if (entry.name.startsWith('agent-')) continue;
                const path = join(dir, entry.name);
                const stat = this.stat(path);
                if (!stat) continue;
                yield {
                    path,
                    sessionId: entry.name.slice(0, -'.jsonl'.length),
                    size: stat.size,
                    mtimeMs: stat.mtimeMs,
                };
            }
        }
    }

    private stat(path: string): { size: number; mtimeMs: number } | null {
        try {
            const stat = statSync(path);
            return stat.isFile() ? { size: stat.size, mtimeMs: stat.mtimeMs } : null;
        } catch {
            return null;
        }
    }

    private scanForNewline(path: string, from: number, size: number): number | null {
        const chunk = Buffer.allocUnsafe(64 * 1024);
        let fd: number | null = null;
        try {
            fd = openSync(path, 'r');
            let offset = from;
            while (offset < size) {
                const length = Math.min(chunk.length, size - offset);
                const received = readSync(fd, chunk, 0, length, offset);
                if (received <= 0) return null;
                const newline = chunk.lastIndexOf(0x0a, received - 1);
                if (newline >= 0) return offset + newline + 1;
                offset += received;
            }
            return null;
        } catch {
            return null;
        } finally {
            if (fd !== null) {
                try {
                    closeSync(fd);
                } catch {
                }
            }
        }
    }

    private blankState(sessionId: string, offset: number): ClaudeTranscriptState {
        return {
            offset,
            claudeSessionId: sessionId,
            directory: '',
            model: '',
            title: '',
            titleSet: false,
            tools: {},
            parsedAt: Date.now(),
            lastSeenAt: Date.now(),
        };
    }

    private clone(cursor: ClaudeTranscriptState): ClaudeTranscriptState {
        return {
            ...cursor,
            tools: { ...cursor.tools },
            pendingStep: cursor.pendingStep ? { ...cursor.pendingStep } : undefined,
            usage: cursor.usage ? { ...cursor.usage } : undefined,
        };
    }
}
