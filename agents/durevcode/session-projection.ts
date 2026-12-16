import { createHash } from 'node:crypto';
import type { Message } from '@ton-ai/telegram-bot-api';
import type { OpencodeServerError, OpencodeServerEvent, QuestionRequest, RadarEvent, SessionRow } from '@ton-ai/opencode';
import { truncate } from './formatter';

export const USER_ACTIVE_MS = 300000;
export const FINALIZED_GRACE_MS = 120000;
export const LIVE_TOOL_ABANDON_MS = 30 * 60 * 1000;
export const EMPTY_SESSION_GRACE_MS = 10 * 60 * 1000;
export const SERVER_PART_UPDATED_EVENT = 'message.part.updated';
export const SERVER_PART_UPDATED_SYNC_EVENT = 'message.part.updated.1';

const FILE_MODIFYING_PERMISSIONS = new Set(['edit', 'write']);

export function isFileModifyingTool(action: string): boolean {
    return FILE_MODIFYING_PERMISSIONS.has(action.trim().toLowerCase());
}

export function selectSessionIds(
    explicitIds: string[],
    latestIds: string[],
    maxSessions: number,
): string[] {
    const explicit = [...new Set(explicitIds.map((id) => id.trim()).filter((id) => id.length > 0))];
    if (explicit.length > 0) return explicit;
    return latestIds.slice(0, Math.max(0, maxSessions));
}

export function hasSessionWork(session: SessionRow): boolean {
    if (session.tokens_input + session.tokens_output + session.tokens_reasoning > 0) return true;
    return session.time_updated !== session.time_created;
}

export function isSubagentSession(session: SessionRow): boolean {
    return typeof session.parent_id === 'string' && session.parent_id.length > 0;
}

export function tagFromTopicName(name: string): string | null {
    const cleaned = (name || '').replace(/\s+/g, ' ').trim();
    const idx = cleaned.lastIndexOf(' · ');
    if (idx < 0) return null;
    const tag = cleaned.slice(idx + 3).trim();
    return /^[A-Za-z0-9]{4,12}$/.test(tag) ? tag : null;
}

export function rankSessionIds(sessions: SessionRow[], maxSessions: number): string[] {
    return sessions
        .filter((session) => !isSubagentSession(session))
        .filter(hasSessionWork)
        .slice(0, Math.max(0, maxSessions))
        .map((s) => s.id);
}

export function isStaleEmptyWatch(
    state: { toolCalls: number; lastText: string; promptQueue: string[]; startedAt: number },
    now: number,
): boolean {
    if (state.toolCalls > 0) return false;
    if (state.lastText !== '') return false;
    if (state.promptQueue.length > 0) return false;
    return now - state.startedAt >= EMPTY_SESSION_GRACE_MS;
}

export function isUserActiveWatch(
    state: { finalizedAt: number; lastPromptAt: number },
    now: number,
): boolean {
    if (state.finalizedAt !== 0 && now - state.finalizedAt < FINALIZED_GRACE_MS) return true;
    if (state.lastPromptAt !== 0 && now - state.lastPromptAt < USER_ACTIVE_MS) return true;
    return false;
}

export function instantResolveQuestion(questions: QuestionRequest['questions']): boolean {
    return questions.length === 1 && !questions[0].multiple;
}

export function questionDoneRow(questions: QuestionRequest['questions']): boolean {
    return questions.some((item) => item.multiple) || questions.length > 1;
}

export function questionPicksComplete(picks: string[][]): boolean {
    return picks.every((picked) => picked.length > 0);
}

export function hasMediaMessage(message: Message): boolean {
    return Boolean(
        message.document ||
        (message.photo && message.photo.length > 0) ||
        message.voice ||
        message.video ||
        message.video_note ||
        message.audio ||
        message.animation ||
        message.sticker,
    );
}

export function isMessageNotModifiedError(error: unknown): boolean {
    return error instanceof Error && error.message.includes('message is not modified');
}

export function errorText(error: unknown): unknown {
    if (error instanceof Error) return error.message;
    return error;
}

export function withCaption(caption: string, body: string): string {
    return caption ? `${caption}\n\n${body}` : body;
}

export function isThreadClosedError(error: unknown): boolean {
    return error instanceof Error && /TOPIC_CLOSED|topic closed|thread is closed/i.test(error.message);
}

export function isThreadGoneError(error: unknown): boolean {
    if (isThreadClosedError(error)) return false;
    return (
        error instanceof Error &&
        /message thread (not found|does not exist|deleted|invalid)|TOPIC_DELETED|TOPIC_ID_INVALID|thread deleted/i.test(error.message)
    );
}

export function isReplyGoneError(error: unknown): boolean {
    return String(errorText(error)).includes('message to be replied not found');
}

export function hasUnfinishedLiveTool(
    state: { liveTool: { done: boolean; startedAt: number } | null },
    now: number,
): boolean {
    const live = state.liveTool;
    if (!live || live.done) return false;
    return now - live.startedAt < LIVE_TOOL_ABANDON_MS;
}

export function isAmbiguousDeliveryError(error: unknown): boolean {
    if (!error) return false;
    const name = (error as { name?: unknown }).name;
    if (name === 'TimeoutError' || name === 'AbortError') return true;
    return /\b50[0-4]\b|bad gateway|gateway timeout|timed out|timeout/i.test(String(errorText(error)));
}

export function isUpstreamServerError(error: unknown): boolean {
    if (!error) return false;
    const code = (error as { errorCode?: unknown }).errorCode;
    if (typeof code === 'number' && code >= 500) return true;
    const message = error instanceof Error ? error.message : String(error);
    return /bad gateway|gateway timeout|service unavailable|internal server error|socket hang up|fetch failed|econnreset|upstream backoff active/i.test(message);
}

export function backoffGateError(message: string): Error & { gate?: boolean } {
    const error: Error & { gate?: boolean } = new Error(message);
    error.gate = true;
    return error;
}

export function isBackoffGateSignal(error: unknown): boolean {
    return error instanceof Error && (error as { gate?: boolean }).gate === true;
}

export function isTopicNotModifiedError(error: unknown): boolean {
    return error instanceof Error && /TOPIC_NOT_MODIFIED|topic (is )?not modified/i.test(error.message);
}

export function isRateLimitError(error: unknown): boolean {
    return error instanceof Error && /too many requests|retry after|flood/i.test(error.message);
}

export function isMessageGoneError(error: unknown): boolean {
    return (
        error instanceof Error &&
        /message (to edit |to delete |to pin )?not found|message_id_invalid|message can't be edited|message is deleted/i.test(
            error.message,
        )
    );
}

export function isPinRightsError(error: unknown): boolean {
    return (
        error instanceof Error &&
        /not enough rights|need administrator|chat_admin_required|bot_not_admin|bot is not an admin/i.test(error.message)
    );
}

export function getRetryAfterSec(error: unknown): number | null {
    if (error instanceof Error) {
        const structured = (error as { retryAfterSec?: unknown }).retryAfterSec;
        if (typeof structured === 'number' && Number.isFinite(structured)) {
            return Math.max(0, Math.floor(structured));
        }
        const match = error.message.match(/retry after (\d+)/i);
        if (match) {
            const parsed = Number.parseInt(match[1], 10);
            if (Number.isFinite(parsed)) return Math.max(0, parsed);
        }
    }
    return null;
}

export function isPermanentPromptError(error: unknown): boolean {
    const status = (error as { status?: unknown })?.status;
    if (typeof status === 'number' && (status === 400 || status === 401 || status === 403 || status === 404)) {
        return true;
    }
    return (
        error instanceof Error &&
        /session (not found|is gone|does not exist)|message_id_invalid/i.test(error.message)
    );
}

export function serverErrorText(error: unknown): string {
    if (typeof error === 'string') return error.trim();
    if (!error || typeof error !== 'object' || Array.isArray(error)) return '';
    const record = error as Record<string, unknown>;
    const data = record.data;
    if (data && typeof data === 'object' && !Array.isArray(data)) {
        const nested = (data as Record<string, unknown>).message;
        if (typeof nested === 'string' && nested.trim()) return nested.trim();
    }
    const message = record.message;
    if (typeof message === 'string' && message.trim()) return message.trim();
    const name = record.name;
    if (typeof name === 'string' && name.trim()) return name.trim();
    return '';
}

export function isAbortedServerError(error: unknown): boolean {
    if (!error || typeof error !== 'object' || Array.isArray(error)) return false;
    const record = error as Record<string, unknown>;
    return record.name === 'MessageAbortedError' || record.type === 'aborted';
}

export function unwrapServerPartEvent(event: OpencodeServerEvent): { sessionID: string; part: unknown } | null {
    if (!event || typeof event !== 'object' || Array.isArray(event)) return null;
    const record = event as unknown as Record<string, unknown>;
    if (record.type === 'sync') {
        const sync = record.syncEvent as Record<string, unknown> | undefined;
        if (!sync || sync.type !== SERVER_PART_UPDATED_SYNC_EVENT) return null;
        const data = sync.data as Record<string, unknown> | undefined;
        const sessionID = data?.sessionID;
        const part = data?.part;
        if (typeof sessionID !== 'string' || !part || typeof part !== 'object' || Array.isArray(part)) return null;
        return { sessionID, part };
    }
    if (record.type !== SERVER_PART_UPDATED_EVENT) return null;
    const properties = record.properties as Record<string, unknown> | undefined;
    const sessionID = properties?.sessionID;
    const part = properties?.part;
    if (typeof sessionID !== 'string' || !part || typeof part !== 'object' || Array.isArray(part)) return null;
    return { sessionID, part };
}

function finiteNumber(value: unknown): number | null {
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function stringList(value: unknown): string[] {
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

export function serverPartToRadarEvent(part: unknown): { key: string; event: RadarEvent } | null {
    if (!part || typeof part !== 'object' || Array.isArray(part)) return null;
    const record = part as Record<string, unknown>;
    const rawKey = typeof record.key === 'string' && record.key.length > 0
        ? record.key
        : typeof record.seq === 'string' && record.seq.length > 0
            ? record.seq
            : '';
    if (!rawKey) return null;
    const key = rawKey;
    const time = finiteNumber(record.time) ?? Date.now();
    const type = typeof record.type === 'string' ? record.type : '';
    if (type === 'text') {
        if (typeof record.text !== 'string') return null;
        return { key, event: { kind: 'text', text: record.text, time } };
    }
    if (type === 'tool') {
        return {
            key,
            event: {
                kind: 'tool',
                tool: typeof record.tool === 'string' && record.tool ? record.tool : 'tool',
                status: typeof record.status === 'string' && record.status ? record.status : 'completed',
                summary: typeof record.summary === 'string' ? record.summary : '',
                output: typeof record.output === 'string' ? record.output : '',
                time,
            },
        };
    }
    if (type === 'step') {
        const tokensIn = finiteNumber(record.tokensIn) ?? 0;
        const tokensOut = finiteNumber(record.tokensOut) ?? 0;
        return {
            key,
            event: {
                kind: 'step',
                tokens: finiteNumber(record.tokens) ?? tokensIn + tokensOut,
                tokensIn,
                tokensOut,
                cost: finiteNumber(record.cost) ?? 0,
                finish: typeof record.finish === 'string' && record.finish ? record.finish : 'stop',
                time,
            },
        };
    }
    if (type === 'files') {
        return { key, event: { kind: 'files', files: stringList(record.files), time } };
    }
    if (type === 'user') {
        if (typeof record.text !== 'string') return null;
        return { key, event: { kind: 'user', text: record.text, time } };
    }
    return null;
}

export function serverEventSessionId(event: OpencodeServerEvent): string | null {
    const candidates = [event?.properties?.sessionID, event?.sessionID, event?.data?.sessionID];
    for (const candidate of candidates) {
        if (typeof candidate === 'string' && candidate.length > 0) return candidate;
    }
    return null;
}

export function serverEventError(event: OpencodeServerEvent): OpencodeServerError | string | undefined {
    const candidates = [event?.properties?.error, event?.error, event?.data?.error];
    for (const candidate of candidates) {
        if (candidate !== undefined && candidate !== null) return candidate;
    }
    return undefined;
}

export function serverEventAssistantMessageId(event: OpencodeServerEvent): string | null {
    const data = event?.data as Record<string, unknown> | undefined;
    const properties = event?.properties as Record<string, unknown> | undefined;
    const candidates = [data?.assistantMessageID, properties?.assistantMessageID, (event as unknown as Record<string, unknown>)?.assistantMessageID];
    for (const candidate of candidates) {
        if (typeof candidate === 'string' && candidate.length > 0) return candidate;
    }
    return null;
}

export function serverErrorIsDuplicate(
    state: { serverErrorText: string | null; serverErrorAt: number; serverErrorMsgId: string | null },
    text: string,
    messageId: string | null,
    now: number,
    windowMs: number,
): boolean {
    if (state.serverErrorText !== text || now - state.serverErrorAt >= windowMs) return false;
    return messageId === null || state.serverErrorMsgId === null || messageId === state.serverErrorMsgId;
}

const NORMAL_STEP_FINISHES = new Set(['stop', 'tool-calls']);

export function isAbnormalStepFinish(finish: string): boolean {
    return !NORMAL_STEP_FINISHES.has(finish.trim().toLowerCase());
}

export function stepFinishText(finish: string): string {
    if (finish === 'length' || finish === 'max_tokens') return 'output limit reached';
    if (finish === 'max-turns') return 'turn limit reached';
    if (finish === 'refusal') return 'model refused';
    if (finish === 'error') return 'model error';
    return `stop reason: ${truncate(finish, 40)}`;
}

export function signatureHash(text: string): string {
    return createHash('sha256').update(text).digest('hex').slice(0, 32);
}

export function normalizeEventSignature(value: string): string {
    return /^[0-9a-f]{32}$/.test(value) ? value : signatureHash(value);
}

export function reasoningEventSeq(key: string): number | null {
    const match = /^ev_\d+_(\d+)$/.exec(key);
    if (!match) return null;
    const value = Number(match[1]);
    return Number.isSafeInteger(value) ? value : null;
}

export function eventSignature(event: RadarEvent): string {
    switch (event.kind) {
        case 'text':
            return signatureHash(`text:${event.text}`);
        case 'user':
            return signatureHash(`user:${event.text}`);
        case 'tool':
            return signatureHash(`tool:${event.tool}|${event.status}|${event.summary}|${event.output}`);
        case 'files':
            return signatureHash(`files:${event.files.join('\n')}`);
        case 'reasoning':
            return signatureHash(`reasoning:${event.text}`);
        case 'step':
            return signatureHash(`step:${event.tokens}|${event.cost}|${event.finish}`);
    }
}
