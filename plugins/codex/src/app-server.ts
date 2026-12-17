import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import type { ContextSnapshot, PermissionDecision, SessionEvent } from '@ton-ai/opencode';

export interface CodexAppServerPermission {
    id: string;
    action: string;
    resources: string[];
    message?: string;
}

export interface CodexAppServerQuestion {
    id: string;
    questions: Array<{
        id: string;
        header?: string;
        question: string;
        options: Array<{ label: string; description?: string }>;
        multiple: boolean;
    }>;
}

export interface CodexAppServerHost {
    bin: string;
    args: string[];
    cwd: string;
    env: NodeJS.ProcessEnv;
    prompt: string;
    model: string;
    effort?: string;
    threadId?: string;
    approvalPolicy?: 'on-request' | 'never';
    sandbox?: 'read-only' | 'workspace-write' | 'danger-full-access';
    timeoutMs: number;
    maxTimeoutMs?: number;
    appendEvent(key: string, event: SessionEvent['event']): void;
    setThreadId(threadId: string): void;
    setUsage(usage: ContextSnapshot): void;
    setTodos(todos: Array<{ content: string; status: string }>): void;
    registerPermission(request: CodexAppServerPermission, respond: (decision: PermissionDecision) => void): void;
    registerQuestion(request: CodexAppServerQuestion, respond: (answers: string[][]) => void): void;
    cancelPending(): void;
    finish(error?: string): void;
}

export interface CodexAppServerRun {
    child: ChildProcessWithoutNullStreams;
    interrupt(): void;
}

interface JsonRecord {
    [key: string]: unknown;
}

function asRecord(value: unknown): JsonRecord {
    return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonRecord : {};
}

function textValue(value: unknown): string {
    return typeof value === 'string' ? value : value === undefined || value === null ? '' : String(value);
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

function mapItemUsage(usage: JsonRecord): ContextSnapshot {
    const total = numberValue(usage.inputTokens ?? usage.input_tokens);
    const cacheRead = numberValue(usage.cachedInputTokens ?? usage.cached_input_tokens);
    const cacheWrite = numberValue(usage.cacheWriteInputTokens ?? usage.cache_write_input_tokens);
    const input = Math.max(0, total - cacheRead - cacheWrite);
    return {
        input,
        output: numberValue(usage.outputTokens ?? usage.output_tokens),
        reasoning: numberValue(usage.reasoningOutputTokens ?? usage.reasoning_output_tokens),
        cacheRead,
        cacheWrite,
    };
}

function itemText(content: unknown): string {
    const parts = arrayValue(content).map((entry) => {
        if (typeof entry === 'string') return entry;
        const record = asRecord(entry);
        return textValue(record.text);
    }).filter((text) => text.length > 0);
    return parts.join('\n');
}

export function startCodexAppServerTurn(host: CodexAppServerHost): CodexAppServerRun {
    const child = spawn(host.bin, host.args, {
        cwd: host.cwd,
        env: host.env,
        stdio: ['pipe', 'pipe', 'pipe'],
    });
    let closed = false;
    let stdout = '';
    let stderr = '';
    let nextId = 1;
    let permissionSeq = 0;
    let turnId = '';
    let timer: ReturnType<typeof setTimeout> | null = null;
    let hardTimer: ReturnType<typeof setTimeout> | null = null;
    const responses = new Map<number, { resolve: (value: JsonRecord) => void; reject: (error: Error) => void }>();
    const items = new Map<string, JsonRecord>();
    let lastUsage: ContextSnapshot | null = null;

    const finish = (error?: string): void => {
        if (closed) return;
        closed = true;
        if (timer) clearTimeout(timer);
        if (hardTimer) clearTimeout(hardTimer);
        host.cancelPending();
        try {
            child.kill('SIGTERM');
        } catch {
        }
        host.finish(error);
    };

    const send = (payload: JsonRecord): void => {
        if (closed || !child.stdin.writable) return;
        try {
            child.stdin.write(`${JSON.stringify(payload)}\n`);
        } catch {
        }
    };

    const armTimeout = (): void => {
        if (closed) return;
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => finish(`Codex timed out after ${host.timeoutMs}ms`), host.timeoutMs);
        timer.unref?.();
    };

    const request = (method: string, params: JsonRecord): Promise<JsonRecord> => new Promise((resolve, reject) => {
        const id = nextId++;
        responses.set(id, { resolve, reject });
        send({ jsonrpc: '2.0', id, method, params });
    });

    const emitStep = (finishReason: string): void => {
        const usage = lastUsage ?? {
            input: 0,
            output: 0,
            reasoning: 0,
            cacheRead: 0,
            cacheWrite: 0,
        };
        host.appendEvent('step', {
            kind: 'step',
            tokens: usage.input + usage.cacheRead + usage.cacheWrite + usage.output,
            tokensIn: usage.input + usage.cacheRead + usage.cacheWrite,
            tokensOut: usage.output,
            cost: 0,
            finish: finishReason,
            time: Date.now(),
        });
    };

    const itemToolEvent = (item: JsonRecord, completed: boolean): boolean => {
        const type = textValue(item.type);
        const itemId = textValue(item.id) || `${type}-${Date.now()}`;
        const now = Date.now();
        if (type === 'agentMessage') {
            const text = textValue(item.text);
            if (!completed || !text.trim()) return false;
            host.appendEvent(`text:${itemId}`, { kind: 'text', text, time: now });
            return true;
        }
        if (type === 'reasoning') {
            if (!completed) return false;
            const summary = itemText(item.summary ?? item.content);
            if (!summary.trim()) return false;
            host.appendEvent(`reasoning:${itemId}`, { kind: 'reasoning', text: summary, time: now });
            return true;
        }
        if (type === 'plan') {
            if (!completed) return false;
            host.setTodos([{ content: textValue(item.text), status: 'completed' }].filter((todo) => todo.content.length > 0));
            return true;
        }
        if (type === 'commandExecution') {
            const command = textValue(item.command);
            const rawStatus = textValue(item.status);
            const exitCode = item.exitCode ?? item.exit_code;
            const output = clip(
                textValue(item.aggregatedOutput ?? item.aggregated_output)
                || (typeof exitCode === 'number' && exitCode !== 0 ? `exit code ${exitCode}` : ''),
                1200,
            );
            const failed = rawStatus === 'failed' || rawStatus === 'declined'
                || (typeof exitCode === 'number' && exitCode !== 0);
            const status = failed ? 'error' : completed ? 'completed' : 'running';
            host.appendEvent(`tool:${itemId}`, {
                kind: 'tool',
                tool: 'bash',
                status,
                summary: clip(command, 300),
                output,
                time: now,
            });
            return true;
        }
        if (type === 'fileChange') {
            const changes = arrayValue(item.changes).map((entry) => {
                const record = asRecord(entry);
                return { path: textValue(record.path), kind: textValue(record.kind) || 'update' };
            }).filter((entry) => entry.path.length > 0);
            const paths = changes.map((entry) => entry.path);
            const summary = changes.map((entry) => `${entry.kind} ${entry.path}`).join('\n');
            const failed = textValue(item.status) === 'failed' || textValue(item.status) === 'declined';
            host.appendEvent(`tool:${itemId}`, {
                kind: 'tool',
                tool: 'apply_patch',
                status: completed ? (failed ? 'error' : 'completed') : 'running',
                summary: clip(summary || 'file changes', 300),
                output: clip(summary, 1200),
                time: now,
            });
            if (completed && !failed && paths.length > 0) {
                host.appendEvent(`files:${itemId}`, { kind: 'files', files: paths, time: now + 1 });
            }
            return true;
        }
        if (type === 'mcpToolCall') {
            const server = textValue(item.server);
            const tool = textValue(item.tool) || 'mcp';
            const rawStatus = textValue(item.status);
            const error = asRecord(item.error);
            const result = asRecord(item.result);
            const output = clip(
                textValue(error.message) || (result.content !== undefined ? jsonText(result.content) : ''),
                1200,
            );
            const failed = rawStatus === 'failed' || Object.keys(error).length > 0;
            host.appendEvent(`tool:${itemId}`, {
                kind: 'tool',
                tool: server ? `mcp__${server}__${tool}` : tool,
                status: failed ? 'error' : completed ? 'completed' : 'running',
                summary: clip(jsonText(item.arguments), 300),
                output,
                time: now,
            });
            return true;
        }
        if (type === 'webSearch') {
            host.appendEvent(`tool:${itemId}`, {
                kind: 'tool',
                tool: 'web_search',
                status: completed ? 'completed' : 'running',
                summary: clip(textValue(item.query), 300),
                output: clip(item.results !== undefined ? jsonText(item.results) : '', 1200),
                time: now,
            });
            return true;
        }
        if (type === 'collabAgentToolCall' || type === 'dynamicToolCall') {
            const tool = type === 'collabAgentToolCall'
                ? `collab:${textValue(item.tool) || 'agent'}`
                : textValue(item.tool) || 'tool';
            const rawStatus = textValue(item.status);
            const status = completed && rawStatus === 'completed'
                ? 'completed'
                : completed && (rawStatus === 'failed' || rawStatus === 'interrupted')
                    ? 'error'
                    : 'running';
            host.appendEvent(`tool:${itemId}`, {
                kind: 'tool',
                tool,
                status,
                summary: clip(textValue(item.prompt) || jsonText(item.arguments ?? item), 300),
                output: '',
                time: now,
            });
            return true;
        }
        return false;
    };

    const answerPermission = (id: unknown, respond: (decision: PermissionDecision) => void, action: string, resources: string[], message: string): void => {
        const localId = `cx${++permissionSeq}`;
        host.registerPermission({
            id: localId,
            action,
            resources,
            ...(message ? { message } : {}),
        }, (decision) => {
            respond(decision);
            send({
                jsonrpc: '2.0',
                id,
                result: {
                    decision: decision === 'once'
                        ? 'accept'
                        : decision === 'always'
                            ? 'acceptForSession'
                            : 'decline',
                },
            });
        });
    };

    const handleServerRequest = (message: JsonRecord, method: string, id: unknown): void => {
        const params = asRecord(message.params);
        if (method === 'item/commandExecution/requestApproval') {
            const command = textValue(params.command) || textValue(params.reason) || 'command';
            answerPermission(
                id,
                () => undefined,
                'bash',
                [command],
                textValue(params.reason),
            );
            return;
        }
        if (method === 'item/fileChange/requestApproval') {
            const item = items.get(textValue(params.itemId));
            const paths = arrayValue(item?.changes).map((entry) => textValue(asRecord(entry).path)).filter((path) => path.length > 0);
            answerPermission(
                id,
                () => undefined,
                'edit',
                paths.length > 0 ? paths : ['file change'],
                textValue(params.reason),
            );
            return;
        }
        if (method === 'item/permissions/requestApproval') {
            const permissions = asRecord(params.permissions);
            const fileSystem = asRecord(permissions.fileSystem ?? permissions.file_system);
            const resources = [
                ...arrayValue(fileSystem.read).map((entry) => `read ${textValue(entry)}`),
                ...arrayValue(fileSystem.write).map((entry) => `write ${textValue(entry)}`),
            ].filter((entry) => entry.trim().length > 0);
            const localId = `cx${++permissionSeq}`;
            host.registerPermission({
                id: localId,
                action: 'permissions',
                resources: resources.length > 0 ? resources : ['permission request'],
                ...(textValue(params.reason) ? { message: textValue(params.reason) } : {}),
            }, (decision) => {
                send({
                    jsonrpc: '2.0',
                    id,
                    result: decision === 'reject'
                        ? { permissions: {}, scope: 'turn' }
                        : { permissions, scope: decision === 'always' ? 'session' : 'turn' },
                });
            });
            return;
        }
        if (method === 'item/tool/requestUserInput') {
            const questions: CodexAppServerQuestion['questions'] = arrayValue(params.questions).map((entry, index) => {
                const record = asRecord(entry);
                const options = arrayValue(record.options).map((option) => {
                    const item = asRecord(option);
                    return {
                        label: textValue(item.label),
                        ...(textValue(item.description) ? { description: textValue(item.description) } : {}),
                    };
                }).filter((option) => option.label.length > 0);
                return {
                    id: textValue(record.id) || `q${index}`,
                    ...(textValue(record.header) ? { header: textValue(record.header) } : {}),
                    question: textValue(record.question),
                    options,
                    multiple: false,
                };
            }).filter((question) => question.question.length > 0);
            if (questions.length === 0) {
                send({ jsonrpc: '2.0', id, result: { answers: {} } });
                return;
            }
            const localId = `cx${++permissionSeq}`;
            host.registerQuestion({ id: localId, questions }, (answers) => {
                const keyed: Record<string, { answers: string[] }> = {};
                questions.forEach((question, index) => {
                    keyed[question.id] = { answers: answers[index] ?? [] };
                });
                send({ jsonrpc: '2.0', id, result: { answers: keyed } });
            });
            return;
        }
        send({
            jsonrpc: '2.0',
            id,
            error: { code: -32601, message: `Unsupported Codex request: ${method}` },
        });
    };

    const handleNotification = (method: string, params: JsonRecord): void => {
        if (method === 'turn/started') {
            turnId = textValue(asRecord(params.turn).id) || turnId;
            return;
        }
        if (method === 'item/started' || method === 'item/completed') {
            const item = asRecord(params.item);
            const itemId = textValue(item.id);
            if (itemId) items.set(itemId, { ...(items.get(itemId) ?? {}), ...item });
            itemToolEvent(item, method === 'item/completed');
            return;
        }
        if (method === 'thread/tokenUsage/updated') {
            const tokenUsage = asRecord(params.tokenUsage);
            const last = asRecord(tokenUsage.last);
            if (Object.keys(last).length > 0) {
                lastUsage = mapItemUsage(last);
                host.setUsage(lastUsage);
            }
            return;
        }
        if (method === 'turn/plan/updated') {
            const plan = arrayValue(params.plan).map((entry, index) => {
                const step = asRecord(entry);
                return {
                    content: textValue(step.step),
                    status: textValue(step.status) === 'completed' ? 'completed' : 'pending',
                    index,
                };
            }).filter((step) => step.content.length > 0);
            if (plan.length > 0) host.setTodos(plan.map((step) => ({ content: step.content, status: step.status })));
            return;
        }
        if (method === 'turn/completed') {
            const turn = asRecord(params.turn);
            const status = textValue(turn.status);
            if (status === 'completed') {
                emitStep('stop');
                finish();
                return;
            }
            const error = asRecord(turn.error);
            const message = textValue(error.message) || (status === 'interrupted' ? 'Codex turn interrupted' : 'Codex turn failed');
            finish(message);
            return;
        }
        if (method === 'error') {
            const error = asRecord(params.error);
            const message = textValue(error.message) || textValue(params.message);
            if (message) host.finish(message);
        }
    };

    const handleMessage = (line: string): void => {
        let message: JsonRecord;
        try {
            const parsed: unknown = JSON.parse(line);
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
            message = parsed as JsonRecord;
        } catch {
            return;
        }
        armTimeout();
        if (typeof message.method === 'string') {
            if (message.id !== undefined) {
                handleServerRequest(message, message.method, message.id);
                return;
            }
            handleNotification(message.method, asRecord(message.params));
            return;
        }
        if (typeof message.id === 'number') {
            const pending = responses.get(message.id);
            if (!pending) return;
            responses.delete(message.id);
            if (message.error !== undefined) {
                const error = asRecord(message.error);
                pending.reject(new Error(textValue(error.message) || 'Codex app-server request failed'));
                return;
            }
            pending.resolve(asRecord(message.result));
        }
    };

    const start = async (): Promise<void> => {
        try {
            await request('initialize', {
                clientInfo: { name: 'durevcode', title: 'DurevCode', version: '0.1.0' },
                capabilities: null,
            });
            const approvalPolicy = host.approvalPolicy ?? 'on-request';
            const threadParams: JsonRecord = {
                cwd: host.cwd,
                model: host.model,
                approvalPolicy,
                ...(host.sandbox ? { sandbox: host.sandbox } : {}),
            };
            let thread: JsonRecord;
            if (host.threadId) {
                try {
                    thread = await request('thread/resume', { threadId: host.threadId, ...threadParams });
                } catch {
                    thread = await request('thread/start', threadParams);
                }
            } else {
                thread = await request('thread/start', threadParams);
            }
            const threadRecord = asRecord(thread.thread);
            const resolvedThreadId = textValue(threadRecord.id) || host.threadId || '';
            if (!resolvedThreadId) throw new Error('Codex app-server returned no thread id');
            host.setThreadId(resolvedThreadId);
            await request('turn/start', {
                threadId: resolvedThreadId,
                input: [{ type: 'text', text: host.prompt, text_elements: [] }],
                ...(host.effort ? { effort: host.effort } : {}),
                model: host.model,
                approvalPolicy,
            });
        } catch (error) {
            if (!closed) finish(error instanceof Error ? error.message : String(error));
        }
    };

    armTimeout();
    if (host.maxTimeoutMs && host.maxTimeoutMs > host.timeoutMs) {
        hardTimer = setTimeout(() => finish(`Codex timed out after ${host.maxTimeoutMs}ms`), host.maxTimeoutMs);
        hardTimer.unref?.();
    }
    child.stdout.setEncoding('utf-8');
    child.stdout.on('data', (chunk: string) => {
        armTimeout();
        stdout += chunk;
        let index = stdout.indexOf('\n');
        while (index >= 0) {
            const line = stdout.slice(0, index).trim();
            stdout = stdout.slice(index + 1);
            if (line) handleMessage(line);
            index = stdout.indexOf('\n');
        }
    });
    child.stderr.setEncoding('utf-8');
    child.stderr.on('data', (chunk: string) => {
        armTimeout();
        stderr = clip(`${stderr}${chunk}`, 2000);
    });
    child.on('error', (error: Error) => {
        finish(error.message || 'Codex process failed');
    });
    child.on('close', (code: number | null) => {
        if (!closed) finish(stderr.trim() || `Codex exited with code ${code ?? 'unknown'}`);
    });
    child.stdin.on('error', () => undefined);
    void start();
    return {
        child,
        interrupt: () => {
            finish();
        },
    };
}
