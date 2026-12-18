import { createHash, randomUUID } from 'node:crypto';
import { accessSync, closeSync, constants as fsConstants, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, promises as fsPromises, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { ChatMutationClass, ChatPacerOptions, ChatPacerPriority, TelegramChatPacer, TelegramRateGovernor } from './governor';
import { SSE_RECONCILE_MULTIPLIER, WAKE_DEBOUNCE_MS, pendingWakeDelayMs, sessionPollDelayMs } from './poll-scheduler';
import { ENGINE_RESYNC_EVENT } from './engine-sse';
import { openEngineEventSource, type EngineEventState, type EngineEventSubscription } from './engine-event-source';
import { CORE_GATED_PERMISSION_NAMES, gatedPermissionRules } from './permission-policy';
import { createDurevcodeLogger } from './logging';
import { addUsage, estimateUsageCost, usageOf, usageTokens, type UsageAmounts } from './usage';
import {
    stripDirectiveLines,
    stripEngineHandoff,
    stripPromptDirectiveEcho,
    type EngineHandoffApplied,
    HANDOFF_ENTRY_CHARS,
    HANDOFF_MAX_CHARS,
    HANDOFF_MAX_ENTRIES,
    parseHandoffMessages,
} from './handoff';
export { stripEngineHandoff, stripPromptDirectiveEcho, parseHandoffMessages, type EngineHandoffApplied } from './handoff';
import { doctorBinaryPresent as checkDoctorBinaryPresent, doctorChecks as collectDoctorChecks } from './doctor';
import {
    SETTINGS_DEFS,
    SETTING_GLOBAL_KEYS,
    langButtons as buildLangButtons,
    langsCardMarkup as buildLangsCardMarkup,
    langsCardText as buildLangsCardText,
    relabelButtons,
    sanitizeSettings,
    settingButtons as buildSettingButtons,
    settingDisplayText,
    settingsCardMarkup as buildSettingsCardMarkup,
    settingsCardText as buildSettingsCardText,
    type SettingDef,
} from './settings';
import {
    ENGINE_KINDS,
    engineDescriptor,
    engineModelFamily,
    enginePluginName,
    isEngineKind,
    isEngineProvider,
    normalizeEngineKind,
    normalizeEngineProvider,
    type DurevengineKind,
    type DurevengineProvider,
} from './engine-registry';
export type { DurevengineKind, DurevengineProvider } from './engine-registry';
import {
    backoffGateError,
    errorText,
    eventSignature,
    getRetryAfterSec,
    hasMediaMessage,
    hasSessionWork,
    hasUnfinishedLiveTool,
    instantResolveQuestion,
    isAbnormalStepFinish,
    isAbortedServerError,
    isAmbiguousDeliveryError,
    isBackoffGateSignal,
    isFileModifyingTool,
    isMessageGoneError,
    isMessageNotModifiedError,
    isPermanentPromptError,
    isPinRightsError,
    isRateLimitError,
    isReplyGoneError,
    isStaleEmptyWatch,
    isSubagentSession,
    isThreadClosedError,
    isThreadGoneError,
    isTopicNotModifiedError,
    isUpstreamServerError,
    isUserActiveWatch,
    normalizeEventSignature,
    questionDoneRow,
    questionPicksComplete,
    rankSessionIds,
    reasoningEventSeq,
    selectSessionIds,
    serverErrorIsDuplicate,
    serverErrorText,
    serverEventAssistantMessageId,
    serverEventError,
    serverEventSessionId,
    serverPartToRadarEvent,
    signatureHash,
    stepFinishText,
    tagFromTopicName,
    unwrapServerPartEvent,
    withCaption,
    LIVE_TOOL_ABANDON_MS,
    SERVER_PART_UPDATED_EVENT,
    SERVER_PART_UPDATED_SYNC_EVENT,
} from './session-projection';
export * from './session-projection';
import { DUREV_SEARCH_ENDPOINTS } from './search-endpoints';
import { BaseAgent, AgentConfig } from '@ton-ai/core';
import { TelegramBotPlugin, TelegramBotConfig, Message, CallbackQuery, InlineKeyboardMarkup, InlineKeyboardButton, BotCommand, SendMessageParams, EditMessageTextParams, EditMessageReplyMarkupParams, PinChatMessageParams, EditForumTopicParams, PollAnswer } from '@ton-ai/telegram-bot-api';
import { ContextSnapshot, ModelApiInfo, OpencodeConfig, OpencodePlugin, OpencodeServerError, OpencodeServerEvent, PermissionDecision, PermissionRequest, QuestionRequest, RadarEvent, SessionEvent, SessionPermissionRule, SessionRow, pickModeAgents, SpawnedProcess } from '@ton-ai/opencode';
import { DurevcodePlugin, DUREVENGINE_PROVIDERS } from '@ton-ai/durevengine';
import type { ChatProvider } from '@ton-ai/durevengine';
import { ClaudeCodePlugin } from '@ton-ai/claudecode';
import type { ClaudeCodeConfig } from '@ton-ai/claudecode';
import { DseekPlugin } from '@ton-ai/dseek';
import type { DseekConfig } from '@ton-ai/dseek';
import { CodexPlugin, normalizeCodexEffort } from '@ton-ai/codex';
import type { CodexConfig } from '@ton-ai/codex';
import { GigaChatPlugin, GIGACHAT_DEFAULT_MODEL } from '@ton-ai/gigachat';
import type { GigaChatConfig } from '@ton-ai/gigachat';
import { CloudRuPlugin, CLOUDRU_DEFAULT_MODEL } from '@ton-ai/cloudru';
import type { CloudRuConfig } from '@ton-ai/cloudru';
import { HuggingFacePlugin, HUGGINGFACE_DEFAULT_MODEL } from '@ton-ai/huggingface';
import type { HuggingFaceConfig } from '@ton-ai/huggingface';
import { WhisperPlugin } from '@ton-ai/whisper';
import { ModelsDevPlugin } from '@ton-ai/modelsdev';
import { createCloudRuProvider } from './cloudru-provider';
import { createGigaChatProvider } from './gigachat-provider';
import { createHuggingFaceProvider } from './huggingface-provider';
import { createModelsDevProvider, readOwnedProviderSessionIds } from './modelsdev-provider';
import { fetchOpenCodeInferenceModels, mergeInferenceModels } from './opencode-inference';
import { benchProgressKey, benchProgressPaths, formatBenchProgress, readBenchProgress, sharedBenchProgressPath } from './bench-progress';
import {
    EMOJI,
    MODEL_ACCESS_NAMES,
    ModelAccessCategory,
    ModelAccessEngine,
    checkIcon,
    countModelsByAccess,
    displayModel,
    escapeHtml,
    filterModelsByAccess,
    isModelAccessCategory,
    modelAccessCategories,
    modelAccessCategory,
    modelAccessCategoryFor,
    modelIsFree,
    formatConsoleBatch,
    formatContextPin,
    formatLiveTool,
    markdownToTelegramHtml,
    modelVariant,
    modelRef,
    modelVariantIds,
    formatQuestion,
    formatQuestionResolved,
    formatThinking,
    formatThinkingFolded,
    formatThought,
    formatThoughtArchive,
    formatUsageLimits,
    formatUsageLimitsRich,
    thinkingHead,
    icon,
    formatTopicName,
    markTopicName,
    modelCallbackKey,
    parseTopicTitle,
    plainToastText,
    splitTelegramHtml,
    takeStopCommand,
    TELEGRAM_TEXT_LIMIT,
    THINKING_HEAD,
    topicIconCustomEmojiId,
    toTodoState,
    toToolState,
    truncate,
    wellFormed,
    TodoItem,
    ToolItem,
    ResultSnippet,
} from './formatter';
import * as enPack from './langs/en';
import * as ruPack from './langs/ru';
import * as zhPack from './langs/zh';
import * as hiPack from './langs/hi';
import { opencodeSourceDisplay } from './langs';
import type { DoctorCheckId, DoctorCheckView } from './langs';
import { isPidAlive, lockPathFor, sharedChatLockPath } from './lock';

export type BotLangPack = {
    [K in keyof typeof enPack]: typeof enPack[K] extends string ? string : typeof enPack[K];
};

let en: BotLangPack = enPack;
let langCode: 'en' | 'ru' | 'zh' | 'hi' = 'en';

export function setBotLang(code: string): boolean {
    if (code !== 'en' && code !== 'ru' && code !== 'zh' && code !== 'hi') return false;
    langCode = code;
    en = code === 'ru' ? ruPack : code === 'zh' ? zhPack : code === 'hi' ? hiPack : enPack;
    return true;
}

export function botLangOf(): string {
    return langCode;
}

export const sessionTagOf = (sessionId: string): string => en.sessionTagOf(sessionId);
export const explainModelError = (text: string, engine: DurevengineKind = 'opencode'): string => en.explainModelError(text, engine);
export const modelErrorNotice = (text: string, engine: DurevengineKind = 'opencode'): string => en.modelErrorNotice(text, engine);

export const PLUGIN_NAMES = {
    TELEGRAM: 'telegram-bot-api',
    OPENCODE: 'opencode',
    CLAUDECODE: 'claudecode',
    DSEEK: 'dseek',
    CODEX: 'codex',
    DUREVENGINE: 'durevcode',
    MODELSDEV: 'modelsdev',
    GIGACHAT: 'gigachat',
    CLOUDRU: 'cloudru',
    HUGGINGFACE: 'huggingface',
    WHISPER: 'whisper',
} as const;

function variantForModel(model: ModelApiInfo, current: string): string {
    const available = modelVariantIds(model);
    if (available.length === 0) return '';
    if (current && available.includes(current)) return current;
    return '';
}

const EVENT_THROTTLE_MS = 3000;
const LIVE_CONTENT_EDIT_MS = 4000;
const LIVE_TIME_EDIT_MS = 5000;
const LIVE_OPEN_AFTER_MS = 3000;
const MAX_LIVE_FAILURES = 3;
const THINKING_TYPE_PACE_MS = 1000;
const THINKING_TOPIC_FOLDED_PACE_MS = 3600;
const THINKING_EXPANDED_PACE_MS = 4800;
const STOP_CONTROL_PACE_MS = 3000;
const STOP_CONTROL_REPOST_MS = 4500;
const MAX_PRIORITY_REPLIES = 8;
const EMPTY_INLINE_MARKUP: InlineKeyboardMarkup = { inline_keyboard: [] };
const THINKING_TYPE_PACE_MAX_MS = 6000;
const THINKING_TYPE_IDLE_MS = 5000;
const THINKING_TYPE_SPEED_CPS = 16;
const THINKING_TYPE_STEP_HEADROOM = 1.15;
const THINKING_CATCHUP_CHARS = 800;
const SLOW_TICK_MS = 3000;
const SLOW_TICK_NOTICE_MS = 10 * 60 * 1000;
const SESSION_TICK_TIMEOUT_MS = 120000;
const WORKING_RECENCY_MS = 15000;
const PROMPT_LAND_GRACE_MS = 90000;
const STOP_QUIET_MS = 10000;
const STOP_DEDUP_MS = 30 * 60_000;
const FINISH_DEDUP_MS = 15 * 1000;
const STEP_FAILURE_NOTICE_DEDUP_MS = 30 * 60_000;
const STOP_DISPATCH_RECENCY_MS = 4000;
const STOP_RETIRE_FAIL_RETRY_MS = 2500;
const CLOSED_WARN_CAP = 64;
const CONTEXT_THROTTLE_MS = 15000;
const CONTEXT_BACKLOG_SKIP_MS = 3000;
const TELEGRAM_CALL_TIMEOUT_MS = 10000;
const ENGINE_RATE_SCOPES: ReadonlySet<string> = new Set(['prompt-send', 'model-switch']);
const TYPING_COOLDOWN_MS = 4000;
const TYPING_TICK_MS = 4000;
const TYPING_BUDGET_PER_MIN = 14;
const UPSTREAM_BACKOFF_MAX_MS = 60000;
const DELIVERY_DEDUP_MS = 45000;
const DELIVERY_DEDUP_KEEP = 8;
const PROMPT_BUSY_BACKOFF_MS = 8000;
const AUTO_CONTINUE_MIN_MS = 60000;
const AUTO_CONTINUE_DEFAULT_MAX = 10;
const WHIP_ARMED_TTL_MS = 10 * 60 * 1000;
const FANOUT_TTL_MS = 10 * 60 * 1000;
const FANOUT_MAX_FOLLOWERS = 5;
export const WHIP_STICKER_DEFAULT = 'CAACAgIAAxkBAAEv9vtq2t-rBc-eZEgtx8QmfnuewtosmwAC4jQAAjnuWEhsEZKLSyNswj0E';
export const WHIP_EMOJI_DEFAULT = '4985740531326779949';
const PROMPT_TRANSIENT_BACKOFF_MS = 5000;
const AUTO_PICK_WINDOW_MIN = 20;
const SESSION_LIST_TTL_MS = 4000;
const AUTO_PICK_WINDOW_MULT = 5;
const BOUND_REVIEW_MULT = 3;
const BOUND_VERIFY_TTL_MS = 10 * 60 * 1000;
const BOUND_VERIFY_CACHE_CAP = 64;
const MAX_CONSECUTIVE_FAILURES = 3;
const CONFIRM_TIMEOUT_MS = 20000;
const SERVER_ERROR_DEDUP_MS = 60000;
const MODEL_ERROR_DETAIL_MS = 5 * 60 * 1000;
const FREE_LIMIT_NAG_MS = 2 * 60 * 1000;
const SERVER_STEP_FAILED_EVENT = 'session.next.step.failed';
const SERVER_STEP_FAILED_EVENT_V2 = 'session.step.failed';
const SERVER_EXECUTION_FAILED_EVENT_V2 = 'session.execution.failed';
const SERVER_RETRY_EVENT = 'session.retry.scheduled';
const SERVER_ERROR_EVENTS = new Set([
    'session.error',
    SERVER_STEP_FAILED_EVENT,
    SERVER_STEP_FAILED_EVENT_V2,
    SERVER_EXECUTION_FAILED_EVENT_V2,
]);
const SERVER_REASONING_DELTA_EVENT = 'session.reasoning.delta';
const SERVER_REASONING_STARTED_EVENT = 'session.reasoning.started';
const MAX_QUEUED_PROMPTS = 5;
const PERSISTED_PROMPT_CAP = 200_000;
const PROMPT_QUEUE_TTL_MS = 24 * 60 * 60 * 1000;
const POLL_VOTERS_CAP = 2000;
const POLL_RESTART_LIMIT = 2;
const SUBAGENT_PARALLEL_CAP = 8;
const SUBAGENT_THINKING_REPAINT_MS = 2000;
const SUBAGENT_RETENTION_MS = 30 * 60 * 1000;
const SUBAGENT_STALE_MS = 2 * 60 * 60 * 1000;
const NATIVE_SUBAGENT_SCAN_LIMIT = 50;
const SUBAGENT_MESSAGE_MAP_CAP = 4096;
const MANAGED_SUBAGENT_CAP = 1024;
const SUBAGENT_TAG_GAP = '\n\n';
const MAX_SEEN_INBOUND = 500;
const INBOUND_ENQUEUE_TTL_MS = 120_000;
const INBOUND_ENQUEUE_CAP = 1000;
const LAST_SESSION_AGENT_CAP = 1024;
const MAX_PENDING_EVENTS = 500;
const MAX_THOUGHT_ARCHIVES = 12;
const THOUGHT_DOC_CHUNK_CHARS = 3500;
const STAMPED_TEXT_LIMIT = TELEGRAM_TEXT_LIMIT - 256;
const CATALOG_CACHE_MS = 10_000;
const MAX_SUBMITTED_PROMPTS = 100;
const SUBMITTED_WINDOW_MS = 120000;
const PROMPT_TRACK_TTL_MS = 30 * 60_000;

const PERSISTED_SAVE_COALESCE_MS = 1500;

const PROVIDER_PAGE_SIZE = 20;
const MODEL_PAGE_SIZE = 19;
const ENGINE_MENU_MODEL_PAGE = 8;
const ENGINE_SWITCH_DEBOUNCE_MS = 350;

const GATED_PERMISSION_TTL_MS = 30 * 60 * 1000;
const THREAD_RETRY_MS = 60 * 1000;
const THREAD_NOTICE_MS = 60 * 60 * 1000;
const TOMBSTONE_GRACE_MS = 15 * 60 * 1000;
const RETIRED_SESSION_MS = 30 * 24 * 3600 * 1000;
const MISSING_TOPIC_BACKOFF_MS = 30 * 60 * 1000;

export const DUREVCODE_THREAD_TIMINGS = {
    retryMs: THREAD_RETRY_MS,
    noticeMs: THREAD_NOTICE_MS,
    tombstoneGraceMs: TOMBSTONE_GRACE_MS,
};
const TOMBSTONE_CAP = 200;
const DEAD_PRUNE_PER_TICK = 3;
const DEAD_STRIKES = 2;
const PLAIN_LANE_WARN_TTL_MS = 10 * 60 * 1000;
const TOPIC_TAG_CAP = 500;
const TOPIC_PROBE_MS = 5 * 60 * 1000;
const TOPIC_CLOSED_WARN_MS = 30 * 60 * 1000;
const TOPIC_GONE_STRIKES = 2;
const DIRECTORY_NOTICE_MS = 30 * 60 * 1000;
const EVENT_READ_LIMIT = 500;
const CONTEXT_LIMIT_RETRY_MS = 5 * 60 * 1000;
const DOC_MAX_BYTES = 512 * 1024;
const DOC_MAX_CHARS = 20000;
const MEDIA_MAX_BYTES = 20 * 1024 * 1024;
const MODELS_CARD_ROOTS = ['модел', 'model'];
const MODE_CARD_ROOTS = ['режим', 'mode'];
const VOICE_STOP_WORDS = ['стоп', 'stop'];
const MODEL_PICK_ANCHORS = ['модел', 'model', 'выб', 'постав', 'смени', 'переключ'];
const MODEL_PICK_ORDINALS: Array<[string, number]> = [
    ['перв', 0], ['одну', 0], ['один', 0],
    ['втор', 1], ['два', 1], ['две', 1], ['дво', 1], ['дву', 1],
    ['трет', 2], ['три', 2],
    ['четвер', 3], ['четвёр', 3], ['четы', 3],
    ['пят', 4], ['шест', 5], ['седьм', 6], ['сем', 6],
    ['вось', 7], ['восем', 7],
    ['девят', 8], ['десят', 9],
];
const NUMBER_VOICE_FILLERS = ['номер', 'номера', 'модель', 'модели'];
const STATUS_CARD_ROOTS = ['статус', 'status', 'состоян'];
const SESSIONS_CARD_ROOTS = ['сесси', 'сессион', 'sessions'];
const SETTINGS_CARD_ROOTS = ['настрой', 'settings'];
const ADMIN_CACHE_TTL_MS = 300000;
const VOICE_PERM_ALLOW = ['да', 'yes', 'ок', 'окей', 'хорошо', 'давай', 'конечно', 'ага'];
const VOICE_PERM_DENY = ['нет', 'no', 'запрети', 'отмена', 'отменя'];
const VOICE_CONTINUE_ROOTS = ['продолж'];

const INBOX_DIR = 'tmp/.durevcode-inbox';
const INBOX_MAX_FILES = 200;
const INBOX_MAX_BYTES = 512 * 1024 * 1024;

function sanitizeInboxName(raw: string, fallback: string): string {
    const base = basename(String(raw || '')).replace(/^[.]+/, '');
    const cleaned = base.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/_+/g, '_').slice(0, 100);
    const name = cleaned.replace(/^[._-]+|[._-]+$/g, '') || fallback;
    return name.includes('.') ? name : `${name}.bin`;
}

function providerCallbackToken(id: string): string {
    return Buffer.from(id.slice(0, 40), 'utf8').toString('base64url');
}

function providerCallbackId(token: string): string | null {
    try {
        const id = Buffer.from(token, 'base64url').toString('utf8');
        return id.length > 0 && id.length <= 40 ? id : null;
    } catch {
        return null;
    }
}

function isStoredRadarEvent(value: unknown): value is RadarEvent {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const event = value as Record<string, unknown>;
    if (typeof event.kind !== 'string' || typeof event.time !== 'number' || !Number.isFinite(event.time)) return false;
    if (event.kind === 'text' || event.kind === 'user') return typeof event.text === 'string';
    if (event.kind === 'reasoning') {
        return typeof event.text === 'string' && (event.delta === undefined || typeof event.delta === 'boolean');
    }
    if (event.kind === 'tool') {
        return typeof event.tool === 'string'
            && typeof event.status === 'string'
            && typeof event.summary === 'string'
            && typeof event.output === 'string';
    }
    if (event.kind === 'step') {
        return typeof event.finish === 'string'
            && typeof event.tokens === 'number'
            && typeof event.cost === 'number';
    }
    if (event.kind === 'files') {
        return Array.isArray(event.files) && event.files.every((file) => typeof file === 'string');
    }
    return false;
}

function legacyDeliverySignature(text: string): string {
    let hash = 5381;
    for (let i = 0; i < text.length; i += 1) {
        hash = ((hash << 5) + hash + text.charCodeAt(i)) | 0;
    }
    return `${text.length}:${hash}`;
}

function deliverySignature(text: string): string {
    const digest = createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 32);
    return `${text.length}:${digest}`;
}

function writeAtomic(path: string, data: string | Buffer): void {
    mkdirSync(dirname(path), { recursive: true });
    const tmp = `${path}.tmp${process.pid}`;
    const fd = openSync(tmp, 'w', 0o600);
    try {
        const buffer = typeof data === 'string' ? Buffer.from(data, 'utf8') : data;
        writeSync(fd, buffer);
        fsyncSync(fd);
    } finally {
        closeSync(fd);
    }
    renameSync(tmp, path);
}

function optionalPositiveInt(raw: string | undefined, fallback: number): number {
    if (raw === undefined) return fallback;
    const parsed = Number.parseInt(raw.trim(), 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

const BENCH_PROGRESS_READ_MS = 1000;
const BENCH_PROGRESS_EDIT_MS = 4000;

function isBenchShellTool(event: RadarEvent): boolean {
    if (event.kind !== 'tool' || (event.tool !== 'shell' && event.tool !== 'bash')) return false;
    return /\b(?:npm run bench(?::tgs)?|bench\.mjs|scripts\/bench)\b/i.test(event.summary);
}

function liveContentSignature(event: RadarEvent): string {
    if (event.kind !== 'tool') return eventSignature(event);
    const output = event.output ?? '';
    let hash = 2166136261;
    for (let index = 0; index < output.length; index += 1) {
        hash ^= output.charCodeAt(index);
        hash = Math.imul(hash, 16777619);
    }
    return `${event.tool}|${event.status}|${event.summary}|${output.length}|${hash >>> 0}`;
}

export interface StoredPendingPart {
    key: string;
    event: RadarEvent;
}

export interface StoredPartialSend {
    sig: string;
    firstId: number;
    delivered: number;
    total: number;
    at: number;
}

export interface StoredDeliveredPart {
    key: string;
    at: number;
}

export interface PersistedSession {
    threadId: number | null;
    contextMessageId: number | null;
    pinnedThreadId: number | null;
    lastSeen: number;
    engineKey?: string;
    engine?: DurevengineKind;
    engineProvider?: DurevengineProvider;
    appliedTopicName?: string;
    userNamed?: boolean;
    buildMode?: boolean;
    knownParts?: Record<string, number>;
    knownEventSig?: Record<string, string>;
    knownPerms?: string[];
    stopMessageId?: number;
    promptAt?: number;
    pending?: StoredPendingPart[];
    delivered?: StoredDeliveredPart[];
    partials?: StoredPartialSend[];
    promptQueue?: string[];
    promptQueueAt?: number[];
    promptQueueKeys?: string[];
    promptLane?: Array<{ replyTo: number | null; mention: string; uid?: number; chatId?: number }>;
    questMsgs?: Array<{ msgId: number; reqId: string; questions?: string[]; pollId?: string; pollLabels?: string[]; finToken?: string; pollMultiple?: boolean; authorUid?: number; votersTracked?: boolean; voters?: Array<[number, number[]]>; votes?: number[] }>;
    handoff?: string;
    handoffFrom?: DurevengineKind;
    handoffApplied?: EngineHandoffApplied;
}

const PERSISTED_TTL_MS = 30 * 24 * 3600 * 1000;
const PERSISTED_CURSOR_CAP = 200;
const PENDING_PERSIST_CAP = 100;
const DELIVERED_KEYS_CAP = 1000;
const PENDING_RESTORE_TTL_MS = 30 * 60 * 1000;
const PARTIALS_PERSIST_CAP = 4;
const PERSISTED_SIG_CAP_CHARS = 2000;
const PERSISTED_QUESTION_TEXT_CAP = 200;
const LIVE_ABANDON_COOLDOWN_MS = 20_000;
const BOUND_VERIFY_CONCURRENCY = 4;
const QUESTION_DISARM_RETRY_MS = 2500;
const QUESTION_DISARM_RETRIES = 4;
const POLL_OPTIONS_MIN = 2;
const POLL_OPTIONS_MAX = 10;
const POLL_OPTION_CHARS = 100;
const POLL_QUESTION_CHARS = 300;

export interface DurevcodeWatchConfig {
    chatId: number;
    botChatId?: number;
    directory: string;
    allowedUsers: number[];
    sessionId?: string;
    sessionIds?: string[];
    maxSessions: number;
    useThreads: boolean;
    forumEnabled?: boolean;
    botEnabled?: boolean;
    typingEnabled?: boolean;
    reasoningStream?: boolean;
    reasoningRepaint?: boolean;
    liveToolRepaint?: boolean;
    thinkingDeltaChars?: number;
    foldedThinkingDeltaChars?: number;
    telegramPacing?: Partial<ChatPacerOptions>;
    telegramCallTimeoutMs?: number;
    leadMention?: boolean;
    quoteReplies?: boolean;
    answerFanout?: boolean;
    runtimeStamp?: boolean;
    nativeQuestions?: boolean;
    subagentUsers?: boolean;
    perTopicEngine?: boolean;
    engineHandoff?: boolean;
    lang?: 'en' | 'ru' | 'zh' | 'hi';
    chatLang?: 'bot' | 'en' | 'ru' | 'zh' | 'hi';
    whipSticker?: string;
    whipEmojiId?: string;
    newTopics?: boolean;
    statePath: string;
    pollMs: number;
    pollFanout?: number;
    idleSec: number;
    autoContinueSec?: number;
    autoContinueMax?: number;
    autoFinish?: boolean;
    finishNotices?: boolean;
    deleteOnTopicGone?: boolean;
    watchOnly?: boolean;
    twoColumns?: boolean;
    textCommands?: boolean;
    dailyBudgetUsd?: number;
}

export interface DurevcodeWhisperConfig {
    enabled: boolean;
    binaryPath?: string;
    modelPath?: string;
    ffmpegPath?: string;
    language?: string;
    threads?: number;
    gpu?: boolean;
    maxConcurrent?: number;
    timeoutMs?: number;
    serverUrl?: string;
    serverBin?: string;
    autoServe?: boolean;
}

export interface DurevcodeConfig extends AgentConfig {
    telegram: TelegramBotConfig;
    opencode: OpencodeConfig;
    claudecode?: ClaudeCodeConfig;
    dseek?: DseekConfig;
    codex?: CodexConfig;
    durevcode: DurevcodeWatchConfig;
    whisper?: DurevcodeWhisperConfig;
    engine?: DurevengineKind;
    engineProvider?: DurevengineProvider;
    engineModel?: string;
    modelDefaults?: Partial<Record<ModelAccessCategory, string>>;
    engineStatePath?: string;
    permissionsPath?: string;
    engineTimeoutMs?: number;
    engineToolMode?: 'auto' | 'native' | 'text';
    gigachat?: GigaChatConfig;
    cloudru?: CloudRuConfig;
    huggingface?: HuggingFaceConfig;
}

interface ThoughtArchiveEntry {
    sessionId: string;
    fullHtml: string;
    fullText: string;
}

interface RuntimeStampInfo {
    engine: string;
    provider: string;
    model: string;
}

interface PendingCardEdit {
    params: EditMessageTextParams;
    priority: ChatPacerPriority;
    result: Promise<Message | boolean>;
}

interface PromptAttribution {
    replyTo: number | null;
    mention: string;
    uid?: number;
    chatId?: number;
}

interface TrackedPrompt {
    text: string;
    attribution: PromptAttribution;
    at: number;
    consumed?: boolean;
    pending?: boolean;
    digest?: boolean;
}

interface ContendedRun {
    ownerId: string;
    sessionId: string;
    task: string;
    laneChatId: number | null;
    threadId: number | null;
    replyTo: number | null;
    uid: number;
    thinkingMessageId: number | null;
    thinkingSince: number | null;
    thinkingText: string;
    thinkingPaintedAt: number;
    createdAt: number;
    lastEventAt: number;
    lastText: string;
    toolCalls: number;
    turnComplete: boolean;
    seenPartKeys: Map<string, number>;
    engine: DurevengineKind;
    receiptId: string | null;
    landed: boolean;
    dispatchMessageId: number | null;
    pendingText: string;
    finished: boolean;
    finishedAt: number;
    nativeTranscript?: boolean;
}

interface WatchedSession {
    session: SessionRow;
    laneChatId: number | null;
    laneStamp: number;
    contextMessageId: number | null;
    pinnedThreadId: number | null;
    threadId: number | null;
    userId: number | null;
    appliedTopicName: string | null;
    userNamed: boolean;
    buildMode: boolean;
    engine: DurevengineKind;
    engineProvider: DurevengineProvider;
    engineEpoch: number;
    knownParts: Map<string, number>;
    seenPartKeys: Set<string>;
    knownEventSig: Map<string, string>;
    todos: TodoItem[];
    recentTools: ToolItem[];
    lastResult: ResultSnippet | null;
    lastText: string;
    answerSinceTool: boolean;
    turnPending: boolean;
    turnTextSeen: boolean;
    toolCalls: number;
    startedAt: number;
    baselineAt: number;
    replayFloorAt: number;
    replayFloorSealed: boolean;
    lastEventAt: number;
    lastReconciliationAt: number;
    nativeActive: boolean;
    nativeActiveAt: number;
    lastPromptAt: number;
    finalizedAt: number;
    nextPollAt: number;
    lastContextRendered: string;
    lastContextStamp: string;
    lastContextEditAt: number;
    lastEventMessageAt: number;
    pendingRetryAt: number;
    droppedEvents: number;
    lastTypingAt: number;
    contextLimit: number | null;
    snapshot: ContextSnapshot | null;
    usageIn?: number;
    usageOut?: number;
    usageReasoning?: number;
    usageStepCost?: number;
    limitChecked: boolean;
    limitRetryAt: number;
    pending: RadarEvent[];
    pendingKeys: Map<string, number>;
    engineHandoff: string | null;
    engineHandoffFrom: DurevengineKind | null;
    engineHandoffApplied: EngineHandoffApplied | null;
    liveTool: { key: string; messageId: number | null; event: RadarEvent; done: boolean; lastText: string; lastEditAt: number; startedAt: number; failCount: number; progressText?: string; progressKey?: string; progressAt?: number; progressDirty?: boolean; contentDirty?: boolean; lastContentSig?: string; posting?: boolean } | null;
    liveCandidates: Map<string, { event: Extract<RadarEvent, { kind: 'tool' }>; at: number }>;
    pendingTodos: boolean;
    flushing: boolean;
    recentDelivered: Array<{ sig: string; at: number; key?: string }>;
    deliveredKeys: Map<string, number>;
    needsTodoBaseline: boolean;
    needsEventBaseline: boolean;
    promptQueue: string[];
    promptQueueAt: number[];
    promptQueueKeys: string[];
    promptBusyNotified: boolean;
    promptBusySince: number;
    promptErrorText: string | null;
    queueNotice?: string | null;
    promptPumping: boolean;
    promptHeld: boolean;
    cliRun: SpawnedProcess | null;
    stopButtonOn: boolean;
    stopMessageId: number | null;
    stopControlSending: boolean;
    stopControlAttemptAt: number;
    pinSending: boolean;
    stopControlText: string | null;
    stopControlAt: number;
    stopRetireRetryAt: number;
    thinkingMessageId: number | null;
    modelCardMessageId: number | null;
    modelProviderFilter?: string | null;
    modelCardQuery?: string;
    modelCardPage?: number;
    permSeenAt?: Record<string, number>;
    permReminded?: Set<string>;
    engineMenuPage?: number;
    thinkingText: string;
    thinkingRendered: string;
    thinkingAt: number;
    thinkingActive: boolean;
    thinkingSince: number | null;
    reasoningSnapshotSeq: number | null;
    reasoningStoreSeq: number | null;
    thinkingOrdinal: number;
    thinkingStreamMessageId: string | null;
    thinkingTypedLen: number;
    thinkingPaintChars: number;
    thinkingTypeMs: number;
    thinkingDeltaAt: number;
    thinkingRateCps: number;
    thinkingRateChars: number;
    thinkingPainting: boolean;
    thinkingPaintEpoch: number;
    thinkingFolded: boolean;
    serverErrorText: string | null;
    serverErrorAt: number;
    serverErrorMsgId: string | null;
    serverRetryKey: string | null;
    freeLimitGated: boolean;
    freeLimitNagAt: number;
    stoppedAt: number;
    stopping: boolean;
    lastStopMsgAt: number;
    lastFinishMsgAt: number;
    lastFinishNoticeTurn: number;
    priorityReplies: Array<{ text: string; markup: InlineKeyboardMarkup | null }>;
    confirming: { messageId: string; text: string; since: number; notified: boolean; lane?: PromptAttribution; key?: string; at?: number } | null;
    promptNextAttemptAt: number;
    knownPerms: string[];
    permTick: number;
    knownQuestions: string[];
    questTick: number;
    consecutiveFailures: number;
    missingReads: number;
    finalized: boolean;
    autoNudges: number;
    lastNudgeAt: number;
    whipArmedAt: number;
    turnComplete: boolean;
    turnFinishedAt: number;
    lastAutoFinishBlock: string;
    lastStepErrorAt: number;
    lastStepNoticeAt: number;
    stoppedByUser: boolean;
    sessionAgent: string;
    modeSynced: boolean;
    turnReplyTo: number | null;
    turnMention: string;
    turnUserId: number;
    digestTurn: boolean;
    laneReplyTo: number | null;
    laneMention: string;
    laneUserId: number;
    lastLaneConsumeAt: number;
}

interface PermissionReply {
    sessionId: string;
    permId: string;
}

interface QuestionReply {
    sessionId: string;
    reqId: string;
    questions: QuestionRequest['questions'];
    pollId?: string;
    authorUid?: number;
}

interface PollRef {
    sessionId: string;
    reqId: string;
    msgId: number;
    questions: QuestionRequest['questions'];
    labels: string[];
    finToken?: string;
    votes?: number[];
    voters?: Map<number, number[]>;
    votersTracked?: boolean;
    closed?: boolean;
    restarts?: number;
    authorUid?: number;
}

interface QuestionPick {
    sessionId: string;
    reqId: string;
    questions: QuestionRequest['questions'];
    picks: string[][];
    msgId: number;
    token: string;
    authorUid?: number;
}

interface TelegramOriginals {
    sendMessage: (params: SendMessageParams) => Promise<Message>;
    editMessageText: (params: EditMessageTextParams) => Promise<Message | boolean>;
    editMessageReplyMarkup: (params: EditMessageReplyMarkupParams) => Promise<Message | boolean>;
    pinChatMessage: (params: PinChatMessageParams) => Promise<boolean>;
    editForumTopic?: (params: EditForumTopicParams) => Promise<boolean>;
}

export class DurevcodeAgent extends BaseAgent {
    public readonly config: DurevcodeConfig;
    private readonly log = createDurevcodeLogger({ scope: 'agent' });
    private budgetWarnedDay = '';
    private modelPresets: Record<string, Record<string, { model: string; buildMode: boolean; agent?: string }>> = {};

    private watched = new Map<string, WatchedSession>();
    private persisted: Record<string, PersistedSession> = {};
    private managedSubagents = new Set<string>();
    private topicTags = new Map<string, { sessionId: string; threadId: number; at: number }>();
    private tombstonedSessions = new Map<string, number>();
    private retiredSessions = new Map<string, number>();
    private deadStrikes = new Map<string, number>();
    private closedWarnedAt = new Map<number, number>();
    private goneStrikes = new Map<string, number>();
    private missingTopicUntil = new Map<string, number>();
    private topicProbedAt = new Map<string, number>();
    private interactiveThreads = new Set<number>();
    private engineSwitchChains = new Map<string, Promise<void>>();
    private engineSwitchTargets = new Map<string, { target: DurevengineKind; messageId: number | null; at: number }>();
    private engineSwitchActive = new Map<string, DurevengineKind>();
    private engineSwitchIndicatorTimers = new Map<string, NodeJS.Timeout>();
    private engineSwitchCardPending = new Map<string, { state: WatchedSession; messageId: number }>();
    private engineSwitchCardEditing = new Set<string>();
    private lastSessionAgents = new Map<string, string>();
    private boundVerifyCache = new Map<string, { row: SessionRow | null; at: number }>();
    private sessionListCache = new WeakMap<object, { rows: SessionRow[]; at: number }>();
    private sessionListInFlight = new WeakMap<object, Promise<SessionRow[]>>();
    private engineProviders = new Map<DurevengineProvider, ChatProvider>();
    private enginesInitialized = false;

    private abandonedTools = new Map<string, number>();
    private pollTimer: NodeJS.Timeout | null = null;
    private typingTimer: NodeJS.Timeout | null = null;
    private typingTickBusy: boolean = false;
    private typingStamps: number[] = [];
    private whipDebugAt = new Map<string, number>();
    private upstreamFailures: number = 0;
    private upstreamBackoffUntil: number = 0;
    private threadsEnabled: boolean = true;
    private rateLimitedUntil: number = 0;
    private readonly governor = new TelegramRateGovernor();
    private readonly chatPacer: TelegramChatPacer;
    private serverOutageNoticed: boolean = false;
    private storeOutageNoticed: boolean = false;
    private pollInFlight: boolean = false;
    private pollRuns: number = 0;
    private pollLastAt: number = 0;
    private pollLastMs: number = 0;
    private pollLastSessions: number = 0;
    private wakeTimers = new Map<string, NodeJS.Timeout>();
    private liveWakeTimers = new Map<string, NodeJS.Timeout>();
    private maintenanceInFlight = new Map<string, Promise<void>>();
    private backgroundTasks = new Set<Promise<void>>();
    private serverEventChains = new Map<string, Promise<void>>();
    private inboundSub: string | null = null;
    private callbackSub: string | null = null;
    private pollSub: string | null = null;
    private pollAnswerSub: string | null = null;
    private inboundChains = new Map<string, Promise<void>>();
    private eventUnsubs: Array<() => void> = [];
    private eventSources = new Map<DurevengineKind, EngineEventSubscription>();
    private reconcileTimers = new Map<DurevengineKind, NodeJS.Timeout>();
    private pollDurations: number[] = [];
    private pollErrorCount = 0;
    private engineHealth = new Map<DurevengineKind, { ok: boolean; at: number; error: string | null }>();
    private callbackInFlight = new Set<Promise<void>>();
    private serverEventInFlight = new Set<Promise<void>>();
    private pollAnswerInFlight = new Set<Promise<void>>();
    private decoratedTelegram = new Set<TelegramBotPlugin>();
    private readonly telegramOriginals = new WeakMap<TelegramBotPlugin, TelegramOriginals>();
    private readonly pendingCardEdits = new Map<string, PendingCardEdit>();
    private modelCatalogCache = new Map<string, { at: number; epoch: number; models: ModelApiInfo[] }>();
    private modelCatalogInFlight = new Map<string, Promise<ModelApiInfo[]>>();
    private catalogEpoch = 0;
    private providerCatalogCache = new Map<string, { at: number; epoch: number; providers: Array<{ id: string; name?: string; activation?: string }> }>();
    private providerCatalogInFlight = new Map<string, Promise<Array<{ id: string; name?: string; activation?: string }>>>();
    private enginePluginKeys = new WeakMap<object, string>();
    private activeEngine: DurevengineKind = 'opencode';
    private activeProvider: DurevengineProvider = 'huggingface';
    private lastStampModel = '';
    private lastStampProvider = '';
    private stampModelByEngine = new Map<DurevengineKind, string>();
    private rejectedTopicIcons = new Set<string>();
    private topicEngineMarks = new Map<string, DurevengineKind>();
    private laneStamps = new Map<string, RuntimeStampInfo>();
    private messageStamps = new Map<string, RuntimeStampInfo>();
    private pickSkipNoticedAt = new Map<string, number>();
    private slowTickNoticedAt = new Map<string, number>();
    private engineProvider: ChatProvider | null = null;
    private engineSwitchedAt = 0;
    private engineReplayFloorAt = 0;
    private enginePickFloorAt = 0;
    private attachSuppressedUntil = 0;
    private pruneSuppressedUntil = 0;
    private engineEpoch = 0;
    private static readonly ENGINE_SWITCH_SETTLE_MS = 3000;
    private static readonly ENGINE_SWITCH_ATTACH_SUPPRESS_MS = 60_000;
    private static readonly ENGINE_SWITCH_PRUNE_SUPPRESS_MS = 60_000;
    private sessionTicks = new Set<string>();
    private sessionTickLive = new Map<string, number>();
    private sessionTickStuck = new Set<string>();
    private gatedPermissionsAt = new Map<string, number>();
    private agentStopping = false;
    private runtimeStarted = false;
    private sessionTickAt = new Map<string, number>();
    private sessionTickSeq = new Map<string, number>();
    private promptLane = new Map<string, PromptAttribution[]>();
    private contendedRuns: ContendedRun[] = [];
    private subagentMessages = new Map<string, string>();
    private promptTracking = new Map<string, TrackedPrompt[]>();
    private fanoutGroups = new Map<string, { fingerprint: string; followers: Set<string>; holds: PromptAttribution[]; primed: boolean; at: number }>();
    private fanoutFollows = new Map<string, { primary: string; fingerprint: string; attribution: PromptAttribution; at: number }>();
    private fanoutBounce = new Map<string, string>();
    private echoDeliveries = new Map<string, Array<{ text: string; time: number }>>();
    private eventAttribution = new WeakMap<object, PromptAttribution>();
    private permReplies = new Map<number, PermissionReply>();
    private questReplies = new Map<number, QuestionReply>();
    private questPicks = new Map<string, QuestionPick>();
    private questPolls = new Map<string, PollRef>();
    private questSeq: number = Date.now() % 1_000_000_000;
    private creatingThreads = new Map<number, Message[]>();
    private threadRetryAt = new Map<string, number>();
    private threadNoticeAt = 0;
    private directoryNoticeAt = 0;
    private seenInbound = new Set<string>();
    private inboundInFlight = new Set<string>();
    private inboundEnqueues = new Map<string, number>();
    private seenCallbacks = new Set<string>();
    private thinkingRenderTimers = new Map<string, NodeJS.Timeout>();
    private thinkingEpoch = new Map<string, number>();
    private thoughtArchives = new Map<string, ThoughtArchiveEntry>();
    private thoughtPaintRetryTimers = new Map<string, NodeJS.Timeout>();
    private thoughtRetryTimers = new Set<NodeJS.Timeout>();
    private benchProgressLeases = new Map<string, string>();
    private thoughtDocBusy = new Set<number>();
    private resolvingQuestions = new Set<string>();
    private submittedPrompts: Array<{ session: string; text: string; at: number }> = [];
    private lastTasks = new Map<string, { text: string; at: number }>();
    private lastVoiceStats = new Map<string, { audioSec: number; processingMs: number; model: string; at: number }>();
    private settingsOverrides: Record<string, boolean | number | string> = {};
    private settingsScopes: Record<string, Record<string, boolean | number | string>> = {};
    private engineHandoffEnabled = true;
    private settingsBaseline: Record<string, boolean | number | string> = {};
    private plainChatMode = false;
    private plainLanes = new Map<number, string>();
    private plainLaneWarnAt = 0;
    private whisperActivating: Promise<WhisperPlugin | null> | null = null;
    private adminGrant = new Map<number, { ok: boolean; at: number }>();
    private memberGrant = new Map<number, { ok: boolean; at: number }>();
    private bootAt = Date.now();
    private partialSends = new Map<string, { firstId: number; delivered: number; total: number; at: number }>();
    private lastPersistedSave = 0;
    private persistedSaveTimer: NodeJS.Timeout | null = null;
    private persistSeq = 0;
    private persistApplied = 0;
    private persistPending: { seq: number; payload: string } | null = null;
    private persistWriting = false;
    private persistWaiters: Array<() => void> = [];
    private persistFailures = 0;

    private isSelfSubmitted(sessionId: string, text: string, now: number): boolean {
        const fresh = this.submittedPrompts.filter((entry) => now - entry.at < SUBMITTED_WINDOW_MS);
        if (fresh.length !== this.submittedPrompts.length) this.submittedPrompts = fresh;
        return fresh.some((entry) =>
            entry.session === sessionId
            && (entry.text === text || stripPromptDirectiveEcho(stripEngineHandoff(text)) === entry.text));
    }

    constructor(config: DurevcodeConfig) {
        super(config);
        this.config = config;
        this.chatPacer = new TelegramChatPacer(Date.now, undefined, this.config.durevcode.telegramPacing ?? {});
        const configuredEngine = normalizeEngineKind(config.engine);
        this.activeEngine = configuredEngine && config.engine !== undefined ? configuredEngine : 'opencode';
        this.activeProvider = normalizeEngineProvider(config.engineProvider) ?? this.autoEngineProvider();
        this.engineHandoffEnabled = config.durevcode.engineHandoff !== false;
        this.applyChatModeConfig();
        setBotLang(this.config.durevcode.lang ?? 'en');
        for (const def of SETTINGS_DEFS) {
            this.settingsBaseline[def.key] = this.settingRawValue(def.key);
        }
    }

    private applyChatModeConfig(): void {
        if (this.config.durevcode.forumEnabled === false && this.config.durevcode.botEnabled === false) {
            throw new Error(
                'DUREVCODE_FORUM_ENABLED=0 and DUREVCODE_BOT_ENABLED=0 leave no lane for messages, enable one of them.',
            );
        }
        this.threadsEnabled = this.config.durevcode.useThreads !== false && this.config.durevcode.forumEnabled !== false;
        if (this.config.durevcode.chatId === this.config.durevcode.botChatId) {
            this.config.durevcode.botChatId = undefined;
        }
        if (this.config.durevcode.botChatId !== undefined) {
            this.log.info(
                `Durevcode second chat lane enabled: bot chat ${this.config.durevcode.botChatId} runs its own plain lane ` +
                    `next to chat ${this.config.durevcode.chatId}.`,
            );
        }
        if (this.config.durevcode.forumEnabled === false) {
            this.plainChatMode = true;
            this.log.info(
                `Durevcode plain lane forced: forum topics are off (chat ${this.config.durevcode.chatId}).`,
            );
        }
    }

    protected async onInitialize(): Promise<void> {
        this.log.info('Initializing durevcode agent...');
        await this.registerPlugin(new DurevcodePlugin());
        this.log.info('durevengine plugin registered');
        const opencode = new OpencodePlugin();
        await this.registerPlugin(opencode);
        this.log.info('opencode plugin registered');
        await this.registerPlugin(new ClaudeCodePlugin(opencode));
        this.log.info('claudecode plugin registered');
        await this.registerPlugin(new DseekPlugin(opencode));
        this.log.info('dseek plugin registered');
        await this.registerPlugin(new CodexPlugin(opencode));
        this.log.info('codex plugin registered');
        await this.registerPlugin(new ModelsDevPlugin());
        this.log.info('modelsdev plugin registered');
        if (this.cloudruConfig().apiKey) {
            await this.registerPlugin(new CloudRuPlugin());
            this.log.info('cloudru provider plugin registered');
        }
        if (this.gigachatConfig().apiKey) {
            await this.registerPlugin(new GigaChatPlugin());
            this.log.info('gigachat provider plugin registered');
        }
        await this.registerPlugin(new HuggingFacePlugin());
        this.log.info('huggingface provider plugin registered');
        await this.registerPlugin(new TelegramBotPlugin());
        this.log.info('Telegram plugin registered');
        const telegram = this.getPlugin<TelegramBotPlugin>(PLUGIN_NAMES.TELEGRAM);
        if (telegram) this.decorateTelegram(telegram);
        if (this.config.whisper?.enabled === true) {
            await this.registerPlugin(new WhisperPlugin());
            this.log.info('whisper plugin registered');
        }
    }

    private numericEnv(name: string, fallback: number, min: number, max: number): number {
        const raw = process.env[name];
        if (!raw) return fallback;
        const parsed = Number(raw.trim());
        if (!Number.isFinite(parsed)) return fallback;
        return Math.min(max, Math.max(min, parsed));
    }

    private cloudruConfig(): CloudRuConfig {
        const configured: Partial<CloudRuConfig> = this.config.cloudru || {};
        return {
            ...configured,
            apiKey: configured.apiKey || process.env.CLOUDRU_API_KEY || '',
            baseUrl: configured.baseUrl || process.env.CLOUDRU_BASE_URL,
            chatUrl: configured.chatUrl || process.env.CLOUDRU_CHAT_URL,
            modelsUrl: configured.modelsUrl || process.env.CLOUDRU_MODELS_URL,
            model: configured.model || process.env.CLOUDRU_MODEL || this.config.engineModel || CLOUDRU_DEFAULT_MODEL,
            maxTokens: configured.maxTokens ?? this.numericEnv('CLOUDRU_MAX_TOKENS', 2500, 1, 100000),
            temperature: configured.temperature ?? this.numericEnv('CLOUDRU_TEMPERATURE', 0.5, 0, 2),
            topP: configured.topP ?? this.numericEnv('CLOUDRU_TOP_P', 0.95, 0, 1),
            presencePenalty: configured.presencePenalty ?? this.numericEnv('CLOUDRU_PRESENCE_PENALTY', 0, -2, 2),
            frequencyPenalty: configured.frequencyPenalty ?? (process.env.CLOUDRU_FREQUENCY_PENALTY
                ? this.numericEnv('CLOUDRU_FREQUENCY_PENALTY', 0, -2, 2)
                : undefined),
            timeoutMs: configured.timeoutMs ?? this.config.engineTimeoutMs ?? this.numericEnv('CLOUDRU_TIMEOUT_MS', 60000, 1000, 300000),
        };
    }

    private autoEngineProvider(): DurevengineProvider {
        const configured = normalizeEngineProvider(this.config.engineProvider);
        return configured ?? 'modelsdev';
    }

    private engineProviderKind(): DurevengineProvider {
        return this.activeProvider;
    }

    private providerPluginReady(kind: DurevengineProvider = this.engineProviderKind()): boolean {
        const name = kind === 'cloudru'
            ? PLUGIN_NAMES.CLOUDRU
            : kind === 'gigachat'
                ? PLUGIN_NAMES.GIGACHAT
                : kind === 'modelsdev'
                    ? PLUGIN_NAMES.MODELSDEV
                    : PLUGIN_NAMES.HUGGINGFACE;
        return !!this.getPlugin(name);
    }

    private huggingfaceConfig(): HuggingFaceConfig {
        const configured: Partial<HuggingFaceConfig> = this.config.huggingface || {};
        return {
            ...configured,
            model: configured.model || process.env.HUGGINGFACE_MODEL || process.env.DUREVCODE_ENGINE_MODEL || HUGGINGFACE_DEFAULT_MODEL,
            device: configured.device || (process.env.HUGGINGFACE_DEVICE as HuggingFaceConfig['device']) || 'auto',
            dtype: configured.dtype || (process.env.HUGGINGFACE_DTYPE as HuggingFaceConfig['dtype']) || 'q4',
            cacheDir: configured.cacheDir || process.env.HUGGINGFACE_CACHE_DIR,
            localFilesOnly: configured.localFilesOnly ?? ['1', 'true', 'yes', 'on'].includes((process.env.HUGGINGFACE_LOCAL_ONLY || '').trim().toLowerCase()),
            maxTokens: configured.maxTokens ?? this.numericEnv('HUGGINGFACE_MAX_TOKENS', 512, 1, 32768),
            temperature: configured.temperature ?? this.numericEnv('HUGGINGFACE_TEMPERATURE', 0.2, 0, 2),
            topP: configured.topP ?? this.numericEnv('HUGGINGFACE_TOP_P', 0.95, 0, 1),
            timeoutMs: configured.timeoutMs ?? this.config.engineTimeoutMs ?? this.numericEnv('HUGGINGFACE_TIMEOUT_MS', 120000, 1000, 600000),
        };
    }

    private gigachatConfig(): GigaChatConfig {
        const configured: Partial<GigaChatConfig> = this.config.gigachat || {};
        return {
            ...configured,
            apiKey: configured.apiKey || process.env.GIGACHAT_API_KEY || '',
            scope: configured.scope || process.env.GIGACHAT_SCOPE,
            model: configured.model || process.env.GIGACHAT_MODEL || this.config.engineModel || GIGACHAT_DEFAULT_MODEL,
            maxTokens: configured.maxTokens ?? this.numericEnv('GIGACHAT_MAX_TOKENS', 2500, 1, 100000),
            temperature: configured.temperature ?? this.numericEnv('GIGACHAT_TEMPERATURE', 0.5, 0, 2),
            topP: configured.topP ?? this.numericEnv('GIGACHAT_TOP_P', 0.95, 0, 1),
            presencePenalty: configured.presencePenalty ?? this.numericEnv('GIGACHAT_PRESENCE_PENALTY', 0, -2, 2),
            authUrl: configured.authUrl || process.env.GIGACHAT_AUTH_URL,
            apiUrl: configured.apiUrl || process.env.GIGACHAT_API_URL,
            modelsUrl: configured.modelsUrl || process.env.GIGACHAT_MODELS_URL,
            authScheme: configured.authScheme || process.env.GIGACHAT_AUTH_SCHEME || 'Basic',
            timeoutMs: configured.timeoutMs ?? this.config.engineTimeoutMs,
        };
    }

    private engineToolMode(): 'auto' | 'native' | 'text' | undefined {
        const raw = this.config.engineToolMode || process.env.DUREVCODE_ENGINE_TOOL_MODE;
        return raw === 'native' || raw === 'text' || raw === 'auto' ? raw : undefined;
    }

    private claudeCodeConfig(): ClaudeCodeConfig {
        const configured: Partial<ClaudeCodeConfig> = this.config.claudecode || {};
        const mode = configured.permissionMode || process.env.DUREVCODE_CLAUDECODE_PERMISSION_MODE;
        const permissionMode = mode === 'auto' || mode === 'bypassPermissions' || mode === 'manual'
            || mode === 'dontAsk' || mode === 'plan' ? mode : 'acceptEdits';
        return {
            ...configured,
            binPath: configured.binPath || process.env.DUREVCODE_CLAUDECODE_BIN || 'claude',
            model: configured.model || process.env.DUREVCODE_CLAUDECODE_MODEL || 'opencode-go/claude-haiku-5-5',
            permissionMode,
            allowedTools: configured.allowedTools
                || process.env.DUREVCODE_CLAUDECODE_ALLOWED_TOOLS
                || 'Read,Write,Edit,Glob,Grep,Bash,Skill',
            disallowedTools: configured.disallowedTools
                || process.env.DUREVCODE_CLAUDECODE_DISALLOWED_TOOLS
                || undefined,
            secretGuard: configured.secretGuard ?? (process.env.DUREVCODE_CLAUDECODE_SECRET_GUARD !== '0'),
            permissionBridge: configured.permissionBridge ?? (process.env.DUREVCODE_CLAUDECODE_PERMISSION_BRIDGE !== '0'),
            ...(configured.ragServer || process.env.DUREVCODE_RAG_SERVER
                ? { ragServer: configured.ragServer || process.env.DUREVCODE_RAG_SERVER }
                : {}),
            ...(configured.ragMemoryFile || process.env.DUREVCODE_RAG_MEMORY_FILE
                ? { ragMemoryFile: configured.ragMemoryFile || process.env.DUREVCODE_RAG_MEMORY_FILE }
                : {}),
            ...(configured.ragNode || process.env.DUREVCODE_RAG_NODE
                ? { ragNode: configured.ragNode || process.env.DUREVCODE_RAG_NODE }
                : {}),
            permissionTimeoutMs: configured.permissionTimeoutMs
                ?? this.numericEnv('DUREVCODE_CLAUDECODE_PERMISSION_TIMEOUT_MS', 300000, 1000, 1800000),
            timeoutMs: configured.timeoutMs
                ?? this.config.engineTimeoutMs
                ?? this.numericEnv('DUREVCODE_CLAUDECODE_TIMEOUT_MS', 300000, 1000, 1800000),
            ...(configured.maxTimeoutMs || process.env.DUREVCODE_CLAUDECODE_MAX_TIMEOUT_MS
                ? { maxTimeoutMs: configured.maxTimeoutMs ?? this.numericEnv('DUREVCODE_CLAUDECODE_MAX_TIMEOUT_MS', 1800000, 100, 86400000) }
                : {}),
            maxTurns: configured.maxTurns
                ?? this.numericEnv('DUREVCODE_CLAUDECODE_MAX_TURNS', 30, 1, 200),
            statePath: configured.statePath
                || process.env.DUREVCODE_CLAUDECODE_STATE_PATH
                || join(homedir(), '.local', 'share', 'durevcode', 'claudecode.json'),
            eventDir: configured.eventDir
                || process.env.DUREVCODE_CLAUDECODE_EVENT_DIR
                || join(homedir(), '.local', 'share', 'durevcode', 'claudecode-events'),
            settings: configured.settings || process.env.DUREVCODE_CLAUDECODE_SETTINGS || undefined,
            watchExternal: configured.watchExternal ?? true,
            watchRoot: configured.watchRoot || process.env.DUREVCODE_DIR || process.cwd(),
            projectsDir: configured.projectsDir
                || process.env.DUREVCODE_CLAUDECODE_PROJECTS_DIR
                || join(homedir(), '.claude', 'projects'),
            watchPollMs: configured.watchPollMs ?? 1000,
            watchAll: configured.watchAll ?? false,
            watchBackfillMinutes: configured.watchBackfillMinutes ?? 0,
            continueExternal: configured.continueExternal ?? true,
            externalIdleMs: configured.externalIdleMs ?? 15000,
        };
    }

    private dseekConfig(): DseekConfig {
        const configured: Partial<DseekConfig> = this.config.dseek || {};
        const rawMaxTokens = configured.maxTokens ?? Number(process.env.DUREVCODE_DSEEK_MAX_TOKENS);
        return {
            ...configured,
            binPath: configured.binPath || process.env.DUREVCODE_DSEEK_BIN || process.env.DUREVCODE_DSH_BIN || 'dsh',
            profile: configured.profile || process.env.DUREVCODE_DSEEK_PROFILE || 'sdk',
            model: configured.model || process.env.DUREVCODE_DSEEK_MODEL || 'opencode-go/deepseek-v4.1-flash',
            permissionMode: configured.permissionMode
                || (process.env.DUREVCODE_DSEEK_PERMISSION_MODE as DseekConfig['permissionMode'])
                || 'workspace-write',
            timeoutMs: configured.timeoutMs
                ?? this.config.engineTimeoutMs
                ?? this.numericEnv('DUREVCODE_DSEEK_TIMEOUT_MS', 300000, 100, 1800000),
            ...(configured.maxTimeoutMs || process.env.DUREVCODE_DSEEK_MAX_TIMEOUT_MS
                ? { maxTimeoutMs: configured.maxTimeoutMs ?? this.numericEnv('DUREVCODE_DSEEK_MAX_TIMEOUT_MS', 1800000, 100, 86400000) }
                : {}),
            permissionTimeoutMs: configured.permissionTimeoutMs
                ?? this.numericEnv('DUREVCODE_DSEEK_PERMISSION_TIMEOUT_MS', 300000, 100, 1800000),
            ...(Number.isFinite(Number(rawMaxTokens)) && Number(rawMaxTokens) > 0
                ? { maxTokens: Math.floor(Number(rawMaxTokens)) }
                : {}),
            statePath: configured.statePath
                || process.env.DUREVCODE_DSEEK_STATE_PATH
                || join(homedir(), '.local', 'share', 'durevcode', 'dseek.json'),
            eventDir: configured.eventDir
                || process.env.DUREVCODE_DSEEK_EVENT_DIR
                || join(homedir(), '.local', 'share', 'durevcode', 'dseek-events'),
            ...(configured.dshHome || process.env.DUREVCODE_DSEEK_HOME || process.env.DSH_HOME
                ? { dshHome: configured.dshHome || process.env.DUREVCODE_DSEEK_HOME || process.env.DSH_HOME }
                : {}),
            secretGuard: configured.secretGuard ?? (process.env.DUREVCODE_DSEEK_SECRET_GUARD !== '0'),
            ...(configured.ragServer || process.env.DUREVCODE_RAG_SERVER
                ? { ragServer: configured.ragServer || process.env.DUREVCODE_RAG_SERVER }
                : {}),
            ...(configured.ragMemoryFile || process.env.DUREVCODE_RAG_MEMORY_FILE
                ? { ragMemoryFile: configured.ragMemoryFile || process.env.DUREVCODE_RAG_MEMORY_FILE }
                : {}),
            ...(configured.ragNode || process.env.DUREVCODE_RAG_NODE
                ? { ragNode: configured.ragNode || process.env.DUREVCODE_RAG_NODE }
                : {}),
            watchExternal: configured.watchExternal ?? (process.env.DUREVCODE_DSEEK_WATCH !== '0'),
            watchRoot: configured.watchRoot || process.env.DUREVCODE_DIR || process.cwd(),
            ...(configured.sessionsDir || process.env.DUREVCODE_DSEEK_SESSIONS_DIR
                ? { sessionsDir: configured.sessionsDir || process.env.DUREVCODE_DSEEK_SESSIONS_DIR }
                : {}),
            watchPollMs: configured.watchPollMs ?? this.numericEnv('DUREVCODE_DSEEK_WATCH_POLL_MS', 1000, 250, 60000),
            watchAll: configured.watchAll ?? (process.env.DUREVCODE_DSEEK_WATCH_ALL === '1'),
            watchBackfillMinutes: configured.watchBackfillMinutes
                ?? this.numericEnv('DUREVCODE_DSEEK_WATCH_BACKFILL_MIN', 0, 0, 43200),
        };
    }

    private codexConfig(): CodexConfig {
        const configured: Partial<CodexConfig> = this.config.codex || {};
        return {
            ...configured,
            binPath: configured.binPath || process.env.DUREVCODE_CODEX_BIN || 'codex',
            model: configured.model || process.env.DUREVCODE_CODEX_MODEL || 'opencode-go/gpt-6-luna',
            effort: normalizeCodexEffort(configured.effort || process.env.DUREVCODE_CODEX_EFFORT),
            permissionMode: configured.permissionMode
                || (process.env.DUREVCODE_CODEX_PERMISSION_MODE as CodexConfig['permissionMode'])
                || 'workspace-write',
            timeoutMs: configured.timeoutMs
                ?? this.numericEnv('DUREVCODE_CODEX_TIMEOUT_MS', 300000, 100, 1800000),
            ...(configured.maxTimeoutMs || process.env.DUREVCODE_CODEX_MAX_TIMEOUT_MS
                ? { maxTimeoutMs: configured.maxTimeoutMs ?? this.numericEnv('DUREVCODE_CODEX_MAX_TIMEOUT_MS', 1800000, 100, 86400000) }
                : {}),
            secretGuard: configured.secretGuard ?? (process.env.DUREVCODE_CODEX_SECRET_GUARD !== '0'),
            approvalBridge: configured.approvalBridge ?? (process.env.DUREVCODE_CODEX_APPROVAL_BRIDGE !== '0'),
            permissionTimeoutMs: configured.permissionTimeoutMs
                ?? this.numericEnv('DUREVCODE_CODEX_PERMISSION_TIMEOUT_MS', 300000, 100, 1800000),
            statePath: configured.statePath
                || process.env.DUREVCODE_CODEX_STATE_PATH
                || join(homedir(), '.local', 'share', 'durevcode', 'codex.json'),
            eventDir: configured.eventDir
                || process.env.DUREVCODE_CODEX_EVENT_DIR
                || join(homedir(), '.local', 'share', 'durevcode', 'codex-events'),
            ...(configured.codexHome || process.env.DUREVCODE_CODEX_HOME || process.env.CODEX_HOME
                ? { codexHome: configured.codexHome || process.env.DUREVCODE_CODEX_HOME || process.env.CODEX_HOME }
                : {}),
            watchExternal: configured.watchExternal ?? (process.env.DUREVCODE_CODEX_WATCH !== '0'),
            watchRoot: configured.watchRoot || process.env.DUREVCODE_DIR || process.cwd(),
            ...(configured.sessionsDir || process.env.DUREVCODE_CODEX_SESSIONS_DIR
                ? { sessionsDir: configured.sessionsDir || process.env.DUREVCODE_CODEX_SESSIONS_DIR }
                : {}),
            watchPollMs: configured.watchPollMs ?? this.numericEnv('DUREVCODE_CODEX_WATCH_POLL_MS', 1000, 250, 60000),
            watchAll: configured.watchAll ?? (process.env.DUREVCODE_CODEX_WATCH_ALL === '1'),
            watchBackfillMinutes: configured.watchBackfillMinutes
                ?? this.numericEnv('DUREVCODE_CODEX_WATCH_BACKFILL_MIN', 0, 0, 43200),
        };
    }

    private engineConfig(): Record<string, unknown> {
        const kind = this.engineProviderKind();
        const providerModel = kind === 'cloudru'
            ? this.cloudruConfig().model
            : kind === 'gigachat'
                ? this.gigachatConfig().model
                : kind === 'modelsdev'
                    ? this.config.engineModel || ''
                    : this.huggingfaceConfig().model;
        return {
            model: this.config.engineModel || providerModel,
            chatProvider: this.engineProvider,
            chatProviderName: kind,
            toolMode: this.engineToolMode(),
            engineStatePath: this.config.engineStatePath || process.env.DUREVCODE_ENGINE_STATE_PATH,
            permissionsPath: this.config.permissionsPath
                || process.env.DUREVCODE_PERMISSIONS_PATH
                || join(homedir(), '.local', 'share', 'durevcode', 'permissions.db'),
            chatTimeoutMs: this.config.engineTimeoutMs ?? 180000,
            searchEndpoints: DUREV_SEARCH_ENDPOINTS,
        };
    }

    private perTopicEngineEnabled(): boolean {
        return this.config.durevcode.perTopicEngine === true;
    }

    private perTopicEngineKinds(): DurevengineKind[] {
        return [...ENGINE_KINDS];
    }

    private engineKindOf(state?: Pick<WatchedSession, 'engine'> | null): DurevengineKind {
        if (this.perTopicEngineEnabled() && state?.engine) return state.engine;
        return this.activeEngine;
    }

    private sessionLog(sessionId: string, engine?: DurevengineKind) {
        return this.log.child({ sessionId, engine: engine ?? this.activeEngine });
    }

    private engineProviderOf(state?: Pick<WatchedSession, 'engine' | 'engineProvider'> | null): DurevengineProvider {
        if (this.engineKindOf(state) === 'durevengine') return this.activeProvider;
        if (this.perTopicEngineEnabled() && state?.engineProvider) return state.engineProvider;
        return this.activeProvider;
    }

    private engineForKind(kind: DurevengineKind): OpencodePlugin {
        const name = enginePluginName(kind);
        const plugin = this.getPlugin<OpencodePlugin>(name);
        if (!plugin) throw new Error(`${kind} engine plugin is not available`);
        this.enginePluginKeys.set(plugin as object, this.engineKeyOf(kind, this.activeProvider));
        return plugin;
    }

    private cacheKey(source: object): string {
        return this.enginePluginKeys.get(source) ?? this.engineIdentity();
    }

    private engine(state?: Pick<WatchedSession, 'engine'> | null): OpencodePlugin {
        return this.engineForKind(this.engineKindOf(state));
    }

    private engineOrNull(state?: Pick<WatchedSession, 'engine'> | null): OpencodePlugin | null {
        try {
            return this.engine(state);
        } catch {
            return null;
        }
    }

    private engineForState<T extends object>(state: WatchedSession | null | undefined, fallback: T): OpencodePlugin | T {
        const candidate = state ? this.engineOrNull(state) : this.engineOrNull();
        if (!candidate) return fallback;
        const real = typeof (candidate as { sendPrompt?: unknown }).sendPrompt === 'function'
            || typeof (candidate as { subscribeEvents?: unknown }).subscribeEvents === 'function';
        return real ? candidate : fallback;
    }

    private engineFor(state: WatchedSession): OpencodePlugin {
        return this.engine(state);
    }

    private isAccessEngine(kind: DurevengineKind = this.activeEngine): boolean {
        return engineDescriptor(kind).accessEngine !== null;
    }

    private isEngineActive(kind: DurevengineKind = this.activeEngine): boolean {
        return this.isPluginActive(enginePluginName(kind));
    }

    private loadEngineSelection(): void {
        const explicitEngine = normalizeEngineKind(this.config.engine) !== undefined;
        const explicitProvider = normalizeEngineProvider(this.config.engineProvider) !== undefined;
        if (explicitEngine && explicitProvider) return;
        try {
            if (!existsSync(this.config.durevcode.statePath)) return;
            const parsed: unknown = JSON.parse(readFileSync(this.config.durevcode.statePath, 'utf8'));
            const state = parsed as { engine?: unknown; engineProvider?: unknown } | null;
            if (!explicitEngine) {
                const restored = normalizeEngineKind(state?.engine);
                if (restored) this.activeEngine = restored;
            }
            if (!explicitProvider) {
                const restored = normalizeEngineProvider(state?.engineProvider);
                if (restored) this.activeProvider = restored;
            }
        } catch {
        }
    }

    private isStaleEngineState(state: WatchedSession): boolean {
        return typeof state.engineEpoch === 'number' && state.engineEpoch !== this.engineEpoch;
    }

    private engineIdentity(state?: Pick<WatchedSession, 'engine' | 'engineProvider'> | null): string {
        return this.engineKeyOf(this.engineKindOf(state), this.engineProviderOf(state));
    }

    private engineKeyOf(kind: DurevengineKind, provider: DurevengineProvider): string {
        return `${kind}:${provider}`;
    }

    private async listModelsCached(source: Pick<OpencodePlugin, 'listModels'>): Promise<ModelApiInfo[]> {
        const key = this.cacheKey(source as object);
        const epoch = this.catalogEpoch;
        const cached = this.modelCatalogCache.get(key);
        if (cached && cached.epoch === epoch && Date.now() - cached.at < CATALOG_CACHE_MS) return cached.models;
        const pending = this.modelCatalogInFlight.get(key);
        if (pending) return pending;
        const load = (async () => {
            const loaded = await source.listModels();
            const filtered = loaded.filter((model) =>
                model
                && typeof model.id === 'string'
                && model.id.length > 0
                && model.enabled !== false
                && model.status !== 'deprecated');
            let models = filtered.length === loaded.length ? loaded : filtered;
            if (source instanceof OpencodePlugin) {
                try {
                    const inference = await fetchOpenCodeInferenceModels();
                    if (inference.length > 0) models = mergeInferenceModels(models, inference);
                } catch {
                }
            }
            if (this.catalogEpoch === epoch) this.modelCatalogCache.set(key, { at: Date.now(), epoch, models });
            return models;
        })();
        this.modelCatalogInFlight.set(key, load);
        try {
            return await load;
        } finally {
            if (this.modelCatalogInFlight.get(key) === load) this.modelCatalogInFlight.delete(key);
        }
    }

    private async listProvidersCached(
        engine: {
            listProviders?: () => Promise<Array<{ id: string; name?: string; activation?: string }>>;
        } | null,
    ): Promise<Array<{ id: string; name?: string; activation?: string }>> {
        const listProviders = engine?.listProviders;
        if (typeof listProviders !== 'function' || !engine) return [];
        const key = this.cacheKey(engine);
        const epoch = this.catalogEpoch;
        const cached = this.providerCatalogCache.get(key);
        if (cached && cached.epoch === epoch && Date.now() - cached.at < CATALOG_CACHE_MS) return cached.providers;
        const pending = this.providerCatalogInFlight.get(key);
        if (pending) return pending;
        const load = (async () => {
            const providers = await listProviders.call(engine);
            if (this.catalogEpoch === epoch) this.providerCatalogCache.set(key, { at: Date.now(), epoch, providers });
            return providers;
        })();
        this.providerCatalogInFlight.set(key, load);
        try {
            return await load;
        } finally {
            if (this.providerCatalogInFlight.get(key) === load) this.providerCatalogInFlight.delete(key);
        }
    }

    private normalizeModelForEngine(model: string, models: ModelApiInfo[]): string | null {
        const current = modelRef(model);
        const bareId = (id: string): string => (id.includes('/') ? id.slice(id.lastIndexOf('/') + 1) : id);
        const currentId = bareId(current.id);
        const matched = currentId.length > 0
            && models.some((candidate) => candidate && typeof candidate.id === 'string' && bareId(candidate.id) === currentId);
        if (matched) return null;
        const fallback = models.find((candidate) => candidate && typeof candidate.providerID === 'string' && candidate.providerID.length > 0)
            ?? models[0];
        if (!fallback || typeof fallback.id !== 'string' || !fallback.providerID) return null;
        const variant = variantForModel(fallback, current.variant);
        return JSON.stringify({
            id: fallback.id,
            providerID: fallback.providerID,
            ...(variant ? { variant } : {}),
        });
    }

    private preferredModelVariant(
        kind: DurevengineKind,
        model: ModelApiInfo,
        current = '',
    ): string {
        const available = modelVariantIds(model);
        if (available.length === 0) return '';
        if (current && available.includes(current)) return current;
        const label = `${model.id} ${model.name ?? ''}`.toLowerCase();
        const wanted = (kind === 'codex' ? this.codexConfig().effort.toLowerCase() : '')
            || engineDescriptor(kind).preferredVariant
            || (label.includes('claude') ? 'low' : label.includes('deepseek') ? 'max' : '');
        if (!wanted) return '';
        return available.find((id) => id.toLowerCase() === wanted)
            ?? available.find((id) => id.toLowerCase().includes(wanted))
            ?? '';
    }

    private normalizeCatalogModels(models: ReadonlyArray<ModelApiInfo>): ModelApiInfo[] {
        return models.map((model) => {
            const providerID = typeof model.providerID === 'string' ? model.providerID : '';
            const prefix = providerID ? `${providerID}/` : '';
            if (!prefix || !model.id.startsWith(prefix)) return model;
            return { ...model, id: model.id.slice(prefix.length) };
        });
    }

    private modelsForState(state: WatchedSession, models: ReadonlyArray<ModelApiInfo>): ModelApiInfo[] {
        return this.engineKindOf(state) === 'durevengine' ? this.normalizeCatalogModels(models) : [...models];
    }

    private configuredDefaultModel(
        category: ModelAccessCategory | undefined,
        models: ReadonlyArray<ModelApiInfo>,
    ): ModelApiInfo | null {
        if (!category) return null;
        const raw = this.config.modelDefaults?.[category];
        const target = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
        if (!target) return null;
        const bare = (id: string): string => (id.includes('/') ? id.slice(id.lastIndexOf('/') + 1) : id);
        const exact = models.find((model) => {
            const providerID = String(model.providerID).toLowerCase();
            const id = model.id.toLowerCase();
            return `${providerID}/${id}` === target
                || id === target
                || `${providerID}/${bare(id)}` === target;
        });
        if (exact) return exact;
        return models.find((model) =>
            `${model.id} ${model.name ?? ''}`.toLowerCase().includes(target)) ?? null;
    }

    private codexModelTarget(raw: string): { id: string; providerID: string; variant: string } | null {
        const value = String(raw || '').trim();
        if (!value) return null;
        const ref = modelRef(value);
        if (!ref.id) return null;
        let id = ref.id;
        let providerID = '';
        let variant = ref.variant;
        try {
            const parsed: unknown = JSON.parse(value);
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                const record = parsed as Record<string, unknown>;
                if (typeof record.providerID === 'string') providerID = record.providerID.trim();
                if (!variant && typeof record.variant === 'string') variant = record.variant.trim();
            }
        } catch {
        }
        if (!providerID) {
            const slash = id.lastIndexOf('/');
            if (slash > 0) {
                providerID = id.slice(0, slash);
                id = id.slice(slash + 1);
            }
        }
        if (!id) return null;
        return { id, providerID, variant };
    }

    private configuredCodexModel(models: ReadonlyArray<ModelApiInfo>): { model: ModelApiInfo; variant: string } | null {
        if (models.length === 0) return null;
        const target = this.codexModelTarget(this.codexConfig().model);
        if (!target) return null;
        const bare = (id: string): string => (id.includes('/') ? id.slice(id.lastIndexOf('/') + 1) : id);
        const wantedId = bare(target.id).toLowerCase();
        const wantedProvider = target.providerID.toLowerCase();
        const match = models.find((model) => {
            const id = bare(String(model.id || '')).toLowerCase();
            const provider = String(model.providerID || '').toLowerCase();
            return id === wantedId && (!wantedProvider || provider === wantedProvider);
        }) ?? models.find((model) => {
            const label = `${model.id} ${model.name ?? ''}`.toLowerCase();
            const provider = String(model.providerID || '').toLowerCase();
            return label.includes(wantedId) && (!wantedProvider || provider === wantedProvider);
        }) ?? models.find((model) => bare(String(model.id || '')).toLowerCase() === wantedId);
        return match ? { model: match, variant: target.variant } : null;
    }

    private defaultAccessCategory(
        kind: DurevengineKind,
        provider: DurevengineProvider,
        filter?: string | null,
    ): ModelAccessCategory | undefined {
        const access = kind === 'durevengine' ? provider === 'modelsdev' : this.isAccessEngine(kind);
        if (!access) return undefined;
        if (isModelAccessCategory(filter)) return this.normalizeAccessCategory(kind, filter);
        if (filter === 'opencode-go') return 'go';
        if (filter === 'opencode') return this.normalizeAccessCategory(kind, 'personal');
        return this.normalizeAccessCategory(kind, 'go');
    }

    private engineDefaultModel(
        kind: DurevengineKind,
        provider: DurevengineProvider,
        models: ReadonlyArray<ModelApiInfo>,
        category?: ModelAccessCategory,
    ): { id: string; providerID: string; variant?: string } | null {
        const usable = models.filter((model) =>
            model
            && typeof model.id === 'string'
            && model.id.length > 0
            && typeof model.providerID === 'string'
            && model.providerID.length > 0);
        if (usable.length === 0) return null;
        const go = usable.filter((model) => model.providerID === 'opencode-go');
        const text = (model: ModelApiInfo): string => `${model.id} ${model.name ?? ''}`.toLowerCase();
        const find = (pool: ModelApiInfo[], needle: string): ModelApiInfo | undefined =>
            pool.find((model) => model.id === needle)
            ?? pool.find((model) => text(model).includes(needle));
        const ref = (model: ModelApiInfo | undefined, currentVariant = ''): { id: string; providerID: string; variant?: string } | null => {
            if (!model) return null;
            const providerID = String(model.providerID);
            const prefix = `${providerID}/`;
            const id = providerID && model.id.startsWith(prefix) ? model.id.slice(prefix.length) : model.id;
            const variant = this.preferredModelVariant(kind, model, currentVariant);
            return { id, providerID, ...(variant ? { variant } : {}) };
        };
        const configured = this.configuredDefaultModel(category, usable);
        if (configured) return ref(configured);
        if (category === 'free') {
            const free = filterModelsByAccess(usable, 'free', this.accessEngineKind(kind));
            if (free.length > 0) return ref(free[0]);
        }
        if (category === 'personal') {
            const api = filterModelsByAccess(usable, 'personal', this.accessEngineKind(kind));
            const paid = api.filter((model) => !modelIsFree(model));
            if (paid.length > 0) return ref(paid[0]);
            if (api.length > 0) return ref(api[0]);
        }
        const family = engineModelFamily(kind, provider);
        if (family === 'claude') {
            const exact = find(go, 'claude-haiku-5-5') ?? find(usable, 'claude-haiku-5-5');
            const haiku = go.find((model) => text(model).includes('haiku'))
                ?? usable.find((model) => text(model).includes('haiku'));
            const claude = go.find((model) => text(model).includes('claude'))
                ?? usable.find((model) => text(model).includes('claude'));
            return ref(exact ?? haiku ?? claude ?? go[0] ?? usable[0]);
        }
        if (family === 'deepseek') {
            const flash1017 = go.find((model) => {
                const label = text(model);
                return label.includes('deepseek') && label.includes('v4.1') && label.includes('flash') && label.includes('1017');
            });
            const exact = flash1017
                ?? find(go, 'deepseek-v4.1-flash')
                ?? find(usable, 'deepseek-v4.1-flash');
            const deepseek = go.find((model) => text(model).includes('deepseek'))
                ?? usable.find((model) => text(model).includes('deepseek'));
            return ref(exact ?? deepseek ?? go[0] ?? usable[0]);
        }
        if (family === 'codex') {
            const configuredCodex = this.configuredCodexModel(usable);
            if (configuredCodex) return ref(configuredCodex.model, configuredCodex.variant);
            const luna = (model: ModelApiInfo): boolean => /gpt[-_/\s]?6[-_/\s]?luna/i.test(text(model));
            const exact = go.find(luna)
                ?? usable.find(luna)
                ?? find(go, 'gpt-6-luna')
                ?? find(usable, 'gpt-6-luna');
            const gpt = go.find((model) => /gpt|codex/i.test(text(model)))
                ?? usable.find((model) => /gpt|codex/i.test(text(model)));
            return ref(exact ?? gpt ?? go[0] ?? usable[0]);
        }
        return ref(usable.find((model) => model.providerID === provider) ?? usable[0]);
    }

    private async applyEngineDefaultModel(
        kind: DurevengineKind,
        provider: DurevengineProvider,
        engine: Pick<OpencodePlugin, 'listModels' | 'setModel'>,
        row: SessionRow,
        category?: ModelAccessCategory,
    ): Promise<{ id: string; providerID: string; variant?: string } | null> {
        if (typeof engine.listModels !== 'function' || typeof engine.setModel !== 'function') return null;
        let models: ModelApiInfo[];
        try {
            models = await this.listModelsCached(engine);
        } catch (error) {
            this.log.debug(`Durevcode engine default catalog skipped (engine=${kind}):`, errorText(error));
            return null;
        }
        if (kind === 'durevengine') models = this.normalizeCatalogModels(models);
        const picked = this.engineDefaultModel(kind, provider, models, category);
        if (!picked) return null;
        const current = this.sessionModelTarget(String(row.model || ''));
        if (
            current
            && current.id === picked.id
            && current.providerID === picked.providerID
            && (current.variant || '') === (picked.variant || '')
        ) {
            return picked;
        }
        try {
            const ok = await engine.setModel(row.id, picked);
            if (!ok) return null;
        } catch (error) {
            this.log.debug(`Durevcode engine default model skipped (engine=${kind} session=${row.id}):`, errorText(error));
            return null;
        }
        this.stampModelByEngine.set(kind, picked.id);
        this.lastStampModel = picked.id;
        return picked;
    }

    private async applyEngineModels(
        target: Pick<OpencodePlugin, 'listModels' | 'setModel'> | null,
        rows: SessionRow[],
    ): Promise<void> {
        if (!target || typeof target.listModels !== 'function' || typeof target.setModel !== 'function') return;
        let models: ModelApiInfo[];
        try {
            models = await this.listModelsCached(target);
        } catch (error) {
            this.log.debug('Durevcode engine model catalog failed:', errorText(error));
            return;
        }
        models = this.normalizeCatalogModels(models);
        if (models.length === 0) return;
        const affected = new Map<string, string>();
        for (const row of rows) {
            const next = this.normalizeModelForEngine(row.model, models);
            if (!next) continue;
            row.model = next;
            affected.set(row.id, next);
        }
        if (affected.size === 0) return;
        for (const state of this.watched.values()) {
            const next = affected.get(state.session.id);
            if (!next) continue;
            state.session = { ...state.session, model: next };
        }
        for (const [id, next] of affected) {
            try {
                await target.setModel(id, JSON.parse(next) as { id: string; providerID: string; variant?: string });
            } catch (error) {
                this.log.debug(`Durevcode engine model apply skipped (session=${id}): ${errorText(error)}`);
            }
        }
    }

    private missingTopicKey(sessionId: string, threadId: number | null): string {
        return `${sessionId}:${threadId ?? 'none'}`;
    }

    private isMissingTopicSuppressed(sessionId: string): boolean {
        const threadId = this.persisted[sessionId]?.threadId ?? null;
        return Date.now() < (this.missingTopicUntil.get(this.missingTopicKey(sessionId, threadId)) ?? 0);
    }

    private hasTopicBinding(sessionId: string): boolean {
        const threadId = this.persisted[sessionId]?.threadId;
        return (
            typeof threadId === 'number'
            && !this.tombstonedSessions.has(sessionId)
            && !this.isMissingTopicSuppressed(sessionId)
        );
    }

    private automaticSessionCreationBlocked(): boolean {
        return this.activeEngine === 'durevengine' || Date.now() < this.attachSuppressedUntil;
    }

    private requestedEngineFromText(text: string): DurevengineKind | null {
        const match = /^\/(?:engine|eng)(?:@[A-Za-z0-9_]+)?\s+([^\s]+)/i.exec(String(text || '').trim());
        if (!match) return null;
        return normalizeEngineKind(match[1]) ?? null;
    }

    private providerForKind(kind: DurevengineKind): DurevengineProvider | null {
        if (kind !== 'durevengine') return this.activeProvider;
        const current = this.engineProviderKind();
        return this.providerPluginReady(current) ? current : null;
    }

    private suppressMissingTopic(sessionId: string, threadId: number | null): void {
        const key = this.missingTopicKey(sessionId, threadId);
        const now = Date.now();
        const first = now >= (this.missingTopicUntil.get(key) ?? 0);
        this.missingTopicUntil.delete(key);
        this.missingTopicUntil.set(key, now + MISSING_TOPIC_BACKOFF_MS);
        this.evictOldestEntries(this.missingTopicUntil, TOMBSTONE_CAP);
        const entry = this.persisted[sessionId];
        if (entry && (entry.contextMessageId !== null || entry.pinnedThreadId !== null)) {
            entry.contextMessageId = null;
            entry.pinnedThreadId = null;
            entry.lastSeen = now;
            this.savePersisted();
        }
        const watched = this.watched.get(sessionId);
        if (watched) {
            watched.contextMessageId = null;
            watched.pinnedThreadId = null;
        }
        if (first) {
            this.log.warn(
                `Durevcode topic ${threadId} is gone for session ${sessionId}; attach is paused for ` +
                    `${Math.round(MISSING_TOPIC_BACKOFF_MS / 60_000)} min. No replacement topic was created.`,
            );
        }
    }

    private async listSessionsOnce(
        source: Pick<OpencodePlugin, 'listSessions'> | null,
        limit = Math.max(AUTO_PICK_WINDOW_MIN, (this.config.durevcode.maxSessions ?? 0) * AUTO_PICK_WINDOW_MULT),
    ): Promise<SessionRow[]> {
        if (!source || typeof source.listSessions !== 'function') return [];
        const key = source as object;
        const cached = this.sessionListCache.get(key);
        if (cached && Date.now() - cached.at < SESSION_LIST_TTL_MS) return cached.rows;
        const pending = this.sessionListInFlight.get(key);
        if (pending) return pending;
        const load = (async () => {
            const rows = await source.listSessions(this.config.durevcode.directory, limit);
            const owned = await readOwnedProviderSessionIds();
            const visible = owned.size > 0 ? rows.filter((row) => !owned.has(row.id)) : rows;
            this.sessionListCache.set(key, { rows: visible, at: Date.now() });
            return visible;
        })();
        this.sessionListInFlight.set(key, load);
        try {
            return await load;
        } finally {
            if (this.sessionListInFlight.get(key) === load) this.sessionListInFlight.delete(key);
        }
    }

    private async listSessionsForSwitch(
        source: Pick<OpencodePlugin, 'listSessions'> | null,
        limit: number,
    ): Promise<SessionRow[]> {
        if (!source || typeof source.listSessions !== 'function') return [];
        try {
            return await this.listSessionsOnce(source, limit);
        } catch (error) {
            this.log.debug('Durevcode engine session list failed:', errorText(error));
            return [];
        }
    }

    private cachedSessionRows(source: Pick<OpencodePlugin, 'listSessions'> | null): SessionRow[] | null {
        if (!source || typeof source.listSessions !== 'function') return null;
        return this.sessionListCache.get(source as object)?.rows ?? null;
    }

    private setSessionRows(source: Pick<OpencodePlugin, 'listSessions'> | null, rows: SessionRow[]): void {
        if (!source || typeof source.listSessions !== 'function') return;
        this.sessionListCache.set(source as object, { rows, at: Date.now() });
    }

    private mergeSessionRows(...groups: SessionRow[][]): SessionRow[] {
        const byId = new Map<string, SessionRow>();
        for (const group of groups) {
            for (const row of group) {
                if (!byId.has(row.id)) byId.set(row.id, row);
            }
        }
        return [...byId.values()];
    }

    private noteSessionCreated(source: object | null, row: SessionRow): void {
        if (!source) return;
        const cached = this.sessionListCache.get(source);
        if (!cached || cached.rows.some((entry) => entry.id === row.id)) return;
        cached.rows.unshift(row);
        const limit = Math.max(AUTO_PICK_WINDOW_MIN, (this.config.durevcode.maxSessions ?? 0) * AUTO_PICK_WINDOW_MULT);
        if (cached.rows.length > limit) cached.rows.length = limit;
    }

    private async sessionsToCarryOver(
        source: Pick<OpencodePlugin, 'listSessions' | 'getSession'> | null,
        previousEngineKey: string,
        listed?: SessionRow[],
    ): Promise<SessionRow[]> {
        if (!source || typeof source.listSessions !== 'function') return [];
        const max = Math.max(0, this.config.durevcode.maxSessions ?? 0);
        if (max === 0) return [];
        const ids: string[] = [];
        const add = (id: unknown): void => {
            if (typeof id === 'string' && id.length > 0 && !ids.includes(id)) ids.push(id);
        };
        for (const id of this.explicitSessionIds()) add(id);
        for (const id of this.watched.keys()) add(id);
        for (const id of this.plainLanes.values()) add(id);
        for (const [id, entry] of Object.entries(this.persisted)) {
            if (entry.threadId === null || entry.threadId === undefined) continue;
            if (this.tombstonedSessions.has(id)) continue;
            if (entry.engineKey !== undefined && entry.engineKey !== previousEngineKey) continue;
            add(id);
        }
        let latest = listed;
        if (latest === undefined) {
            latest = [];
            try {
                latest = await this.listSessionsOnce(
                    source,
                    Math.max(AUTO_PICK_WINDOW_MIN, max * AUTO_PICK_WINDOW_MULT),
                );
            } catch (error) {
                this.log.debug('Durevcode engine session carry-over list failed:', errorText(error));
            }
        }
        const byId = new Map(latest.map((row) => [row.id, row]));
        for (const row of latest) {
            if (!isSubagentSession(row) && !this.managedSubagents.has(row.id)) add(row.id);
        }
        const rows: SessionRow[] = [];
        for (const id of ids) {
            const known = byId.get(id);
            if (known) {
                if (!isSubagentSession(known) && !this.managedSubagents.has(known.id)) rows.push(known);
                continue;
            }
            try {
                const row = await source.getSession(id);
                if (row && !isSubagentSession(row) && !this.managedSubagents.has(row.id)) rows.push(row);
            } catch (error) {
                this.log.debug(`Durevcode engine carry-over skipped session ${id}: ${errorText(error)}`);
            }
        }
        return rows;
    }

    private async carrySessionsToEngine(
        target: (Pick<OpencodePlugin, 'getSession'> & { importSessions?: (rows: SessionRow[]) => number }) | null,
        rows: SessionRow[],
        targetEngineKey: string,
        listed?: SessionRow[],
    ): Promise<Set<string>> {
        const carried = new Set<string>();
        if (!target || rows.length === 0) return carried;
        let importedAll = false;
        if (typeof target.importSessions === 'function') {
            try {
                const imported = target.importSessions(rows);
                importedAll = imported === rows.length;
                if (imported > 0) this.log.info(`Durevcode carried ${imported} session(s) into the active engine.`);
            } catch (error) {
                this.log.warn(`Durevcode engine session import failed: ${errorText(error)}`);
            }
        }
        const knownIds = listed && listed.length > 0 ? new Set(listed.map((row) => row.id)) : null;
        let rekeyed = false;
        for (const row of rows) {
            if (!importedAll) {
                const known = knownIds?.has(row.id) ?? false;
                if (!known) {
                    try {
                        if (!(await target.getSession(row.id))) continue;
                    } catch {
                        continue;
                    }
                }
            }
            carried.add(row.id);
            const entry = this.persisted[row.id];
            if (entry && entry.engineKey !== targetEngineKey) {
                entry.engineKey = targetEngineKey;
                rekeyed = true;
            }
        }
        if (rekeyed) this.savePersisted();
        return carried;
    }

    private async rekeyPersistedSessionsToEngine(
        target: Pick<OpencodePlugin, 'listSessions' | 'getSession'> | null,
        engineKey: string,
        listed?: SessionRow[],
    ): Promise<void> {
        if (!target) return;
        let ids = new Set<string>();
        if (listed) {
            ids = new Set(listed.map((row) => row.id));
        } else if (typeof target.listSessions === 'function') {
            try {
                const rows = await this.listSessionsOnce(
                    target,
                    Math.max(AUTO_PICK_WINDOW_MIN, Object.keys(this.persisted).length + 20),
                );
                ids = new Set(rows.map((row) => row.id));
            } catch (error) {
                this.log.debug('Durevcode engine rekey session list failed:', errorText(error));
            }
        }
        let changed = false;
        for (const [id, entry] of Object.entries(this.persisted)) {
            if (entry.engineKey === engineKey || this.tombstonedSessions.has(id)) continue;
            if (ids.size > 0) {
                if (!ids.has(id)) continue;
            } else {
                try {
                    if (!(await target.getSession(id))) continue;
                } catch {
                    continue;
                }
            }
            entry.engineKey = engineKey;
            changed = true;
        }
        if (changed) this.savePersisted();
    }

    private noticeEngine(state?: Pick<WatchedSession, 'engine'> | null): DurevengineKind {
        return this.engineKindOf(state);
    }

    private stripPersistedReplayState(entry: PersistedSession, previousEngineKey = this.engineIdentity()): void {
        delete entry.knownParts;
        delete entry.knownEventSig;
        delete entry.knownPerms;
        delete entry.pending;
        delete entry.delivered;
        delete entry.partials;
        delete entry.promptAt;
        if (!entry.engineKey) entry.engineKey = previousEngineKey;
    }

    private resetEngineRuntimeState(options?: { invalidatePersisted?: boolean; previousEngineKey?: string }): void {
        for (const state of this.watched.values()) this.dropSessionRefs(state.session.id);
        this.watched.clear();
        this.laneStamps.clear();
        this.sessionTicks.clear();
        this.sessionTickLive.clear();
        this.sessionTickStuck.clear();
        this.sessionTickAt.clear();
        this.sessionTickSeq.clear();
        this.serverEventChains.clear();
        this.eventSources.clear();
        for (const timer of this.wakeTimers.values()) clearTimeout(timer);
        this.wakeTimers.clear();
        for (const timer of this.liveWakeTimers.values()) clearTimeout(timer);
        this.liveWakeTimers.clear();
        for (const timer of this.reconcileTimers.values()) clearTimeout(timer);
        this.reconcileTimers.clear();
        this.gatedPermissionsAt.clear();
        this.interactiveThreads.clear();
        this.boundVerifyCache.clear();
        this.lastSessionAgents.clear();
        this.deadStrikes.clear();
        this.goneStrikes.clear();
        this.serverOutageNoticed = false;
        this.storeOutageNoticed = false;
        if (options?.invalidatePersisted) {
            for (const entry of Object.values(this.persisted)) {
                this.stripPersistedReplayState(entry, options.previousEngineKey);
            }
        }
        const now = Date.now();
        this.engineEpoch += 1;
        this.engineSwitchedAt = now;
        this.engineReplayFloorAt = now;
        this.attachSuppressedUntil = now + DurevcodeAgent.ENGINE_SWITCH_ATTACH_SUPPRESS_MS;
        this.pruneSuppressedUntil = now + DurevcodeAgent.ENGINE_SWITCH_PRUNE_SUPPRESS_MS;
    }

    private readyProviderKinds(): DurevengineProvider[] {
        const kinds: DurevengineProvider[] = [];
        for (const provider of DUREVENGINE_PROVIDERS) {
            if (!isEngineProvider(provider.id) || kinds.includes(provider.id)) continue;
            if (provider.id === 'modelsdev' && !this.getPlugin(PLUGIN_NAMES.OPENCODE)) continue;
            if (!this.providerPluginReady(provider.id)) continue;
            kinds.push(provider.id);
        }
        return kinds;
    }

    private async buildEngineProvider(kind: DurevengineProvider): Promise<ChatProvider | null> {
        if (kind === 'cloudru') {
            const plugin = this.getPlugin<CloudRuPlugin>(PLUGIN_NAMES.CLOUDRU);
            if (!plugin) return null;
            const config = this.cloudruConfig();
            await this.activatePlugin(PLUGIN_NAMES.CLOUDRU, config);
            return createCloudRuProvider(plugin, config.model);
        }
        if (kind === 'gigachat') {
            const plugin = this.getPlugin<GigaChatPlugin>(PLUGIN_NAMES.GIGACHAT);
            if (!plugin) return null;
            const config = this.gigachatConfig();
            await this.activatePlugin(PLUGIN_NAMES.GIGACHAT, config);
            return createGigaChatProvider(plugin, config.model);
        }
        if (kind === 'huggingface') {
            const plugin = this.getPlugin<HuggingFacePlugin>(PLUGIN_NAMES.HUGGINGFACE);
            if (!plugin) return null;
            const config = this.huggingfaceConfig();
            await this.activatePlugin(PLUGIN_NAMES.HUGGINGFACE, config);
            return createHuggingFaceProvider(plugin, config.model);
        }
        const opencode = this.getPlugin<OpencodePlugin>(PLUGIN_NAMES.OPENCODE);
        const modelsdev = this.getPlugin<ModelsDevPlugin>(PLUGIN_NAMES.MODELSDEV);
        if (!opencode || !modelsdev) return null;
        await this.activatePlugin(PLUGIN_NAMES.MODELSDEV, {});
        const lifecycle = opencode as OpencodePlugin & { isSuspended?: () => boolean; resume?: () => Promise<boolean> };
        if (lifecycle.isSuspended?.()) await lifecycle.resume?.();
        return createModelsDevProvider(opencode, modelsdev, this.config.engineModel, {
            directory: this.config.durevcode.directory,
            timeoutMs: this.config.engineTimeoutMs,
            toolMode: this.engineToolMode(),
        });
    }

    private async initializeEngines(): Promise<void> {
        if (this.enginesInitialized) return;
        await this.activatePlugin(PLUGIN_NAMES.OPENCODE, this.config.opencode);
        await this.activatePlugin(PLUGIN_NAMES.CLAUDECODE, this.claudeCodeConfig());
        await this.activatePlugin(PLUGIN_NAMES.DSEEK, this.dseekConfig());
        await this.activatePlugin(PLUGIN_NAMES.CODEX, this.codexConfig());
        for (const kind of this.readyProviderKinds()) {
            try {
                const provider = await this.buildEngineProvider(kind);
                if (provider) this.engineProviders.set(kind, provider);
            } catch (error) {
                this.log.debug(`Durevcode provider ${kind} initialization failed:`, errorText(error));
            }
        }
        if (!this.engineProviders.has(this.activeProvider)) {
            const fallback = [...this.engineProviders.keys()][0];
            if (fallback) this.activeProvider = fallback;
        }
        this.engineProvider = this.engineProviders.get(this.activeProvider) ?? null;
        await this.activatePlugin(PLUGIN_NAMES.DUREVENGINE, this.engineConfig());
        this.enginesInitialized = true;
    }

    private async prefetchEngineSessionLists(): Promise<void> {
        const window = Math.max(AUTO_PICK_WINDOW_MIN, (this.config.durevcode.maxSessions ?? 0) * AUTO_PICK_WINDOW_MULT);
        for (const name of [PLUGIN_NAMES.OPENCODE, PLUGIN_NAMES.CLAUDECODE, PLUGIN_NAMES.DSEEK, PLUGIN_NAMES.CODEX, PLUGIN_NAMES.DUREVENGINE]) {
            const plugin = this.getPlugin<OpencodePlugin>(name);
            if (!plugin) continue;
            try {
                await this.listSessionsOnce(plugin, window);
            } catch (error) {
                this.log.debug(`Durevcode ${name} session list prefetch failed:`, errorText(error));
            }
        }
    }

    private rekeyPersistedToEngineCache(): void {
        const key = this.engineIdentity();
        const rows = this.cachedSessionRows(this.engineOrNull()) ?? [];
        const ids = new Set([...rows.map((row) => row.id), ...this.watched.keys()]);
        let changed = false;
        for (const [id, entry] of Object.entries(this.persisted)) {
            if (!ids.has(id) || entry.engineKey === key) continue;
            if (this.perTopicEngineEnabled() && entry.engine && entry.engine !== this.activeEngine) continue;
            entry.engineKey = key;
            changed = true;
        }
        if (changed) this.savePersisted();
    }

    private async activateEngine(kind: DurevengineKind, provider?: DurevengineProvider): Promise<void> {
        if (!this.enginesInitialized) await this.initializeEngines();
        const previousEngine = this.activeEngine;
        const previousEngineKey = this.engineIdentity();
        const previousProvider = this.activeProvider;
        const previousProviderPlugin = this.engineProvider;
        const requestedProvider = provider ?? this.activeProvider;
        const runtimeChanged = previousEngine !== kind;
        if (kind === 'durevengine') {
            let chosen = this.engineProviders.get(requestedProvider);
            let providerChanged = false;
            if (!chosen) {
                const fallback = [...this.engineProviders.keys()][0];
                if (!fallback) throw new Error('No DurevEngine chat provider is available');
                chosen = this.engineProviders.get(fallback) ?? undefined;
                if (!chosen) throw new Error('No DurevEngine chat provider is available');
                providerChanged = this.activeProvider !== fallback;
                this.activeProvider = fallback;
            } else if (this.activeProvider !== requestedProvider) {
                providerChanged = true;
                this.activeProvider = requestedProvider;
            }
            this.engineProvider = chosen;
            if (providerChanged) {
                try {
                    await this.activatePlugin(PLUGIN_NAMES.DUREVENGINE, this.engineConfig());
                } catch (error) {
                    this.activeProvider = previousProvider;
                    this.engineProvider = previousProviderPlugin;
                    throw error;
                }
                this.catalogEpoch += 1;
                this.modelCatalogCache.clear();
                this.modelCatalogInFlight.clear();
                this.providerCatalogCache.clear();
                this.providerCatalogInFlight.clear();
            }
        }
        if (this.perTopicEngineEnabled()) {
            const now = Date.now();
            this.activeEngine = kind;
            if (kind === 'durevengine') {
                for (const state of this.watched.values()) {
                    if (state.engine !== 'durevengine') continue;
                    state.engineProvider = this.activeProvider;
                }
                for (const entry of Object.values(this.persisted)) {
                    if (entry.engine !== 'durevengine') continue;
                    entry.engineProvider = this.activeProvider;
                    entry.engineKey = this.engineKeyOf('durevengine', this.activeProvider);
                }
            }
            if (kind !== 'durevengine') this.enginePickFloorAt = now;
            this.lastStampProvider = kind === 'durevengine' ? this.providerLabel(en, this.activeProvider) : '';
            this.lastStampModel = kind === 'durevengine'
                ? this.defaultStampModel()
                : this.stampModelByEngine.get(kind) ?? '';
            this.bindEngineEvents();
            this.savePersisted();
            return;
        }
        if (runtimeChanged && this.runtimeStarted) {
            const busy = [...this.watched.values()].some((state) =>
                state.promptQueue.length > 0
                || state.confirming !== null
                || state.cliRun !== null
                || state.pending.length > 0
                || state.pendingTodos
                || state.liveTool !== null
                || state.thinkingActive
                || this.isTurnStreaming(state));
            if (busy) throw new Error('engine switch blocked: a turn is still running');
            const handoffs = await this.collectEngineHandoffs(previousEngine);
            for (const [id, handoff] of handoffs) {
                const entry = this.persisted[id];
                if (!entry) continue;
                entry.handoff = handoff.text;
                entry.handoffFrom = handoff.from;
            }
            this.resetEngineRuntimeState({ invalidatePersisted: true, previousEngineKey });
        }
        const now = Date.now();
        this.activeEngine = kind;
        if (kind === 'durevengine' && previousEngine === 'opencode') {
            await this.carrySessionsIntoEngine(previousEngineKey, `${kind}:${this.engineProviderKind()}`);
        }
        if (kind !== 'durevengine') this.enginePickFloorAt = now;
        this.engineReplayFloorAt = now;
        this.lastStampProvider = kind === 'durevengine' ? this.providerLabel(en, this.activeProvider) : '';
        this.lastStampModel = kind === 'durevengine'
            ? this.defaultStampModel()
            : this.stampModelByEngine.get(kind) ?? '';
        this.rekeyPersistedToEngineCache();
        this.bindEngineEvents();
        this.savePersisted();
    }

    private async carrySessionsIntoEngine(previousEngineKey: string, targetEngineKey: string): Promise<void> {
        const source = this.getPlugin<OpencodePlugin>(PLUGIN_NAMES.OPENCODE);
        const target = this.getPlugin<DurevcodePlugin>(PLUGIN_NAMES.DUREVENGINE);
        if (!source || !target || typeof target.importSessions !== 'function') return;
        const window = Math.max(AUTO_PICK_WINDOW_MIN, (this.config.durevcode.maxSessions ?? 0) * AUTO_PICK_WINDOW_MULT);
        const sourceListed = this.cachedSessionRows(source) ?? (await this.listSessionsForSwitch(source, window));
        const rows = await this.sessionsToCarryOver(source, previousEngineKey, sourceListed);
        if (rows.length === 0) return;
        await this.applyEngineModels(target, rows);
        const targetListed = this.cachedSessionRows(target) ?? (await this.listSessionsForSwitch(target, window));
        const carried = await this.carrySessionsToEngine(target, rows, targetEngineKey, targetListed);
        if (carried.size === 0) return;
        this.setSessionRows(target, this.mergeSessionRows(targetListed ?? [], rows.filter((row) => carried.has(row.id))));
    }

    private eventStreamHealthyFor(state: WatchedSession): boolean {
        const status = this.eventSources.get(this.engineKindOf(state))?.status();
        return Boolean(status && status.transport !== 'none' && status.state === 'connected');
    }

    private sessionPollDelay(state: WatchedSession): number {
        return sessionPollDelayMs(state, this.config.durevcode.pollMs, {
            eventStreamConnected: this.eventStreamHealthyFor(state),
        });
    }

    private requestEngineReconciliation(kind: DurevengineKind): void {
        if (this.agentStopping) return;
        for (const state of this.watched.values()) {
            if (this.engineKindOf(state) !== kind) continue;
            state.nextPollAt = 0;
        }
        if (this.reconcileTimers.has(kind)) return;
        const timer = setTimeout(() => {
            this.reconcileTimers.delete(kind);
            if (this.agentStopping) return;
            void this.pollSchedule().catch((error) => this.log.error('Durevcode reconcile poll failed:', error));
        }, 25);
        timer.unref?.();
        this.reconcileTimers.set(kind, timer);
    }

    private bindEngineEvents(): void {
        for (const unsub of this.eventUnsubs) unsub();
        this.eventUnsubs = [];
        this.eventSources.clear();
        const kinds = this.perTopicEngineEnabled() ? this.perTopicEngineKinds() : [this.activeEngine];
        for (const kind of kinds) {
            let engine: OpencodePlugin | null = null;
            try {
                engine = this.engineOrNull({ engine: kind });
            } catch (error) {
                this.log.error('Durevcode engine event binding failed:', errorText(error));
            }
            if (!engine) continue;
            const source = engine;
            const epoch = this.engineEpoch;
            const handleEvent = (event: OpencodeServerEvent): void => {
                if (this.engineEpoch !== epoch || this.agentStopping) return;
                if (event.type === ENGINE_RESYNC_EVENT) {
                    this.requestEngineReconciliation(kind);
                    return;
                }
                const telegram = this.getPlugin<TelegramBotPlugin>(PLUGIN_NAMES.TELEGRAM);
                if (!telegram) return;
                this.queueServerEvent(telegram, epoch, event, kind);
                this.wakeSessionForEvent(event);
            };
            let reportedAt = 0;
            const subscription = openEngineEventSource(source, {
                onEvent: handleEvent,
                onStatusChange: (status, previousState: EngineEventState) => {
                    if (this.engineEpoch !== epoch || this.agentStopping) return;
                    if (status.state === 'reconnecting'
                        || (status.state === 'connected' && previousState === 'reconnecting')) {
                        this.requestEngineReconciliation(kind);
                    }
                },
                onError: (error) => {
                    const now = Date.now();
                    if (now - reportedAt < 30000) return;
                    reportedAt = now;
                    this.log.debug(
                        'Durevcode engine event source unavailable, polling stays active:',
                        errorText(error),
                    );
                },
            });
            this.eventSources.set(kind, subscription);
            this.eventUnsubs.push(subscription.close);
        }
    }

    private queueServerEvent(
        telegram: TelegramBotPlugin,
        epoch: number,
        event: OpencodeServerEvent,
        kind?: DurevengineKind,
    ): void {
        const sessionId = serverEventSessionId(event);
        const deliver = (): Promise<void> => {
            if (this.engineEpoch !== epoch || this.agentStopping) return Promise.resolve();
            return this.handleServerEvent(telegram, event, kind);
        };
        let task: Promise<void>;
        if (sessionId) {
            const previous = this.serverEventChains.get(sessionId) ?? Promise.resolve();
            task = previous.then(deliver)
                .catch((error) => this.log.error('Durevcode server event failed:', error));
            this.serverEventChains.set(sessionId, task);
            void task.then(() => {
                if (this.serverEventChains.get(sessionId) === task) this.serverEventChains.delete(sessionId);
            });
        } else {
            task = deliver()
                .catch((error) => this.log.error('Durevcode server event failed:', error));
        }
        this.serverEventInFlight.add(task);
        const cleanup = (): void => {
            this.serverEventInFlight.delete(task);
        };
        void task.then(cleanup, cleanup);
    }

    private async switchEngine(
        telegram: TelegramBotPlugin,
        query: CallbackQuery,
        target: DurevengineKind,
    ): Promise<void> {
        const pack = this.lp(this.queryScope(query));
        const messageId = query.message?.message_id;
        const chatId = query.message?.chat.id ?? this.chatId();
        const state = this.callbackTarget(query, true);
        const note = this.callbackNote(telegram, query, 'engine', state);
        if (this.perTopicEngineEnabled()) {
            const scoped = this.callbackEngineState(query);
            if (scoped) {
                const wait = Math.max(
                    this.chatBackoffMs(this.chatIdOf(scoped)),
                    this.telegramFloodWaitMs(telegram),
                );
                if (wait > 0) {
                    await note(pack.ACK_RATE_LIMITED);
                    return;
                }
                const switchKey = this.engineSwitchKey(scoped);
                const switching = this.engineSwitchChains.has(switchKey) || this.engineSwitchTargets.has(switchKey);
                if (!switching && this.engineKindOf(scoped) === target) {
                    const plugin = this.engineOrNull({ engine: target });
                    const provider = this.providerForKind(target);
                    if (plugin && provider) {
                        const category = this.defaultAccessCategory(target, provider, scoped.modelProviderFilter);
                        const defaultModel = await this.applyEngineDefaultModel(target, provider, plugin, scoped.session, category);
                        if (defaultModel) {
                            scoped.session = { ...scoped.session, model: JSON.stringify(defaultModel) };
                            if (category) scoped.modelProviderFilter = modelAccessCategoryFor(defaultModel, this.accessEngineKind(target));
                        }
                        this.rememberStampState(scoped);
                    }
                    scoped.engineMenuPage = 0;
                    await note(pack.ENGINE_ALREADY_ACTIVE);
                    if (typeof messageId === 'number') {
                        await this.renderEngineSwitchCard(telegram, scoped, messageId);
                    }
                    return;
                }
                await note(pack.engineSwitching(target));
                await this.queueEngineSwitch(
                    telegram,
                    scoped,
                    target,
                    typeof messageId === 'number' ? messageId : null,
                );
                return;
            }
        }
        await note();
        if (target === this.activeEngine) {
            if (state) await this.syncTopicEngineMark(telegram, state, true, true);
            await note(pack.ENGINE_ALREADY_ACTIVE);
            return;
        }
        if (target !== 'durevengine') {
            try {
                await this.activateEngine(target);
                this.savePersisted();
                await note(pack.engineSwitched(target));
                if (typeof messageId === 'number') {
                    await this.editEngineTextCard(
                        telegram,
                        chatId,
                        messageId,
                        this.engineCardText(pack, state ?? undefined),
                        this.engineMarkup(pack, state ?? undefined),
                        state,
                    );
                }
            } catch (error) {
                this.log.error(`Durevcode engine switch to ${target} failed:`, errorText(error));
                await note(pack.ENGINE_SWITCH_FAILED);
            }
            return;
        }
        let provider = this.engineProviderKind();
        if (!this.providerPluginReady(provider)) {
            const alternatives: DurevengineProvider[] = ['modelsdev', 'cloudru', 'gigachat', 'huggingface'];
            const found = alternatives.find((candidate) => candidate !== provider && this.providerPluginReady(candidate));
            if (!found) {
                await note(pack.ENGINE_NOT_READY);
                return;
            }
            provider = found;
        }
        try {
            await this.activateEngine('durevengine', provider);
            this.savePersisted();
            await note(pack.engineSwitched('durevengine'));
            if (typeof messageId === 'number') {
                await this.editEngineTextCard(
                    telegram,
                    chatId,
                    messageId,
                    this.engineCardText(pack, state ?? undefined),
                    this.engineMarkup(pack, state ?? undefined),
                    state,
                );
            }
        } catch (error) {
            this.log.error('Durevcode engine selection failed:', errorText(error));
            await note(pack.ENGINE_SWITCH_FAILED);
        }
    }

    private async switchEngineByCommand(
        telegram: TelegramBotPlugin,
        state: WatchedSession,
        target: DurevengineKind,
    ): Promise<void> {
        const pack = this.lp(this.stateScope(state));
        if (this.perTopicEngineEnabled()) {
            await this.switchSessionEngine(
                telegram,
                state,
                target,
                (text) => this.safePriorityReply(telegram, state, text ?? pack.ENGINE_SWITCH_FAILED),
            );
            return;
        }
        if (target === this.activeEngine) {
            await this.syncTopicEngineMark(telegram, state, true, true);
            await this.safePriorityReply(telegram, state, pack.ENGINE_ALREADY_ACTIVE);
            return;
        }
        let provider = this.engineProviderKind();
        if (target === 'durevengine' && !this.providerPluginReady(provider)) {
            const alternatives: DurevengineProvider[] = ['modelsdev', 'cloudru', 'gigachat', 'huggingface'];
            const found = alternatives.find((candidate) => candidate !== provider && this.providerPluginReady(candidate));
            if (!found) {
                await this.safePriorityReply(telegram, state, pack.ENGINE_NOT_READY);
                return;
            }
            provider = found;
        }
        try {
            await this.activateEngine(target, target === 'durevengine' ? provider : undefined);
            this.savePersisted();
            await this.safePriorityReply(telegram, state, pack.engineSwitched(target));
        } catch (error) {
            this.log.error(`Durevcode engine switch to ${target} failed:`, errorText(error));
            await this.safePriorityReply(telegram, state, pack.ENGINE_SWITCH_FAILED);
        }
    }

    private engineSwitchKey(state: WatchedSession): string {
        return `${this.chatIdOf(state)}:${state.threadId ?? 'dm'}`;
    }

    private telegramFloodWaitMs(telegram: TelegramBotPlugin): number {
        const read = (telegram as unknown as { getFloodWaitMs?: () => number }).getFloodWaitMs;
        return typeof read === 'function' ? read.call(telegram) : 0;
    }

    private scheduleEngineSwitchIndicator(
        telegram: TelegramBotPlugin,
        state: WatchedSession,
        messageId: number,
    ): void {
        const key = `${this.engineSwitchKey(state)}:${messageId}`;
        const existing = this.engineSwitchIndicatorTimers.get(key);
        if (existing) clearTimeout(existing);
        const timer = setTimeout(() => {
            this.engineSwitchIndicatorTimers.delete(key);
            if (this.agentStopping) return;
            void this.renderEngineSwitchCard(telegram, this.currentSwitchState(state), messageId)
                .catch((error) => this.log.debug('Durevcode engine switch indicator failed:', errorText(error)));
        }, 60);
        timer.unref?.();
        this.engineSwitchIndicatorTimers.set(key, timer);
    }

    private cancelEngineSwitchIndicator(state: WatchedSession, messageId: number): void {
        const key = `${this.engineSwitchKey(state)}:${messageId}`;
        const timer = this.engineSwitchIndicatorTimers.get(key);
        if (!timer) return;
        clearTimeout(timer);
        this.engineSwitchIndicatorTimers.delete(key);
    }

    private currentSwitchState(state: WatchedSession): WatchedSession {
        if (state.threadId !== null) {
            const byThread = this.findSessionByThread(state.threadId);
            if (byThread) return byThread;
        }
        if (state.laneChatId !== null) {
            const bound = this.plainLanes.get(state.laneChatId);
            const byLane = bound ? this.watched.get(bound) : null;
            if (byLane) return byLane;
        }
        return this.watched.get(state.session.id) ?? state;
    }

    private async queueEngineSwitch(
        telegram: TelegramBotPlugin,
        state: WatchedSession,
        target: DurevengineKind,
        messageId: number | null,
    ): Promise<void> {
        const key = this.engineSwitchKey(state);
        this.engineSwitchTargets.set(key, { target, messageId, at: Date.now() });
        if (messageId !== null) this.scheduleEngineSwitchIndicator(telegram, state, messageId);
        const previous = this.engineSwitchChains.get(key) ?? Promise.resolve();
        const run = previous.then(async () => {
            for (;;) {
                if (this.agentStopping) return;
                const first = this.engineSwitchTargets.get(key);
                if (!first) return;
                await new Promise<void>((resolve) => {
                    const timer = setTimeout(resolve, ENGINE_SWITCH_DEBOUNCE_MS);
                    timer.unref?.();
                });
                if (this.agentStopping) return;
                const pending = this.engineSwitchTargets.get(key) ?? first;
                this.engineSwitchTargets.delete(key);
                const current = this.currentSwitchState(state);
                if (this.engineKindOf(current) === pending.target) {
                    if (pending.messageId !== null && !this.agentStopping) {
                        await this.renderEngineSwitchCard(telegram, current, pending.messageId);
                    }
                    continue;
                }
                if (this.agentStopping) return;
                const wait = Math.max(
                    this.chatBackoffMs(this.chatIdOf(current)),
                    this.telegramFloodWaitMs(telegram),
                );
                if (wait > 0) {
                    if (!this.engineSwitchTargets.has(key)) this.engineSwitchTargets.set(key, pending);
                    await new Promise<void>((resolve) => {
                        const timer = setTimeout(resolve, wait + 500);
                        timer.unref?.();
                    });
                    continue;
                }
                const note = (text?: string): Promise<void> => {
                    if (!text) return Promise.resolve();
                    return this.safePriorityReply(telegram, current, text, null, 'interactive');
                };
                this.engineSwitchActive.set(key, pending.target);
                try {
                    await this.switchSessionEngine(
                        telegram,
                        current,
                        pending.target,
                        note,
                        false,
                    );
                } catch (error) {
                    this.log.error('Durevcode engine switch failed:', errorText(error));
                } finally {
                    if (this.engineSwitchActive.get(key) === pending.target) this.engineSwitchActive.delete(key);
                }
                if (!this.engineSwitchTargets.has(key) && pending.messageId !== null) {
                    const after = this.currentSwitchState(current);
                    this.cancelEngineSwitchIndicator(after, pending.messageId);
                    void this.renderEngineSwitchCard(telegram, after, pending.messageId)
                        .catch((error) => this.log.debug('Durevcode engine switch card failed:', errorText(error)));
                }
            }
        }).catch((error) => {
            this.log.error('Durevcode engine switch queue failed:', errorText(error));
        });
        const tail = run.then(() => undefined, () => undefined);
        this.engineSwitchChains.set(key, tail);
        try {
            await tail;
        } finally {
            if (this.engineSwitchChains.get(key) === tail) this.engineSwitchChains.delete(key);
        }
    }

    private async renderEngineSwitchCard(
        telegram: TelegramBotPlugin,
        state: WatchedSession,
        messageId: number,
    ): Promise<void> {
        const key = `${this.engineSwitchKey(state)}:${messageId}`;
        this.engineSwitchCardPending.set(key, { state, messageId });
        if (this.engineSwitchCardEditing.has(key)) return;
        this.engineSwitchCardEditing.add(key);
        try {
            for (;;) {
                const pending = this.engineSwitchCardPending.get(key);
                if (!pending) break;
                this.engineSwitchCardPending.delete(key);
                const content = await this.engineMenuContent(pending.state);
                await this.editEngineTextCard(
                    telegram,
                    this.chatIdOf(pending.state),
                    pending.messageId,
                    content.text,
                    content.markup,
                    pending.state,
                );
            }
        } finally {
            this.engineSwitchCardEditing.delete(key);
        }
    }

    private async switchSessionEngine(
        telegram: TelegramBotPlugin,
        state: WatchedSession,
        target: DurevengineKind,
        note: (text?: string) => Promise<void>,
        notifySuccess = true,
    ): Promise<boolean> {
        const pack = this.lp(this.stateScope(state));
        if (target === this.engineKindOf(state)) {
            await this.syncTopicEngineMark(telegram, state, true, true);
            await note(pack.ENGINE_ALREADY_ACTIVE);
            return false;
        }
        const busy = state.confirming !== null
            || state.liveTool !== null
            || state.pending.length > 0
            || state.pendingTodos
            || this.isTurnBusy(state);
        if (busy) {
            await note(pack.ENGINE_SWITCH_FAILED);
            return false;
        }
        const provider = this.providerForKind(target);
        if (!provider) {
            await note(pack.ENGINE_NOT_READY);
            return false;
        }
        const targetPlugin = this.engineOrNull({ engine: target });
        if (!targetPlugin || typeof targetPlugin.createSession !== 'function') {
            await note(pack.ENGINE_NOT_READY);
            return false;
        }
        const oldId = state.session.id;
        const oldEngine = state.engine;
        let handoff: { from: DurevengineKind; text: string } | null = null;
        if (this.engineHandoffEnabled) {
            const oldPlugin = this.engineOrNull({ engine: oldEngine });
            const handoffText = await this.collectEngineHandoff(oldPlugin, oldId, oldEngine);
            if (handoffText) handoff = { from: oldEngine, text: handoffText };
        }
        const directory = state.session.directory || this.config.durevcode.directory;
        let created: SessionRow | null = null;
        try {
            created = await targetPlugin.createSession(directory);
        } catch (error) {
            this.log.error(`Durevcode topic engine switch create failed (${target}):`, errorText(error));
            await note(pack.ENGINE_SWITCH_FAILED);
            return false;
        }
        if (!created || typeof created.id !== 'string' || created.id.length === 0) {
            await note(pack.ENGINE_SWITCH_FAILED);
            return false;
        }
        const category = this.defaultAccessCategory(target, provider, state.modelProviderFilter);
        const defaultModel = await this.applyEngineDefaultModel(target, provider, targetPlugin, created, category);
        if (defaultModel) created = { ...created, model: JSON.stringify(defaultModel) };
        if (state.session.title && typeof targetPlugin.renameSession === 'function') {
            const title = state.session.title;
            created = { ...created, title };
            void targetPlugin.renameSession(created.id, title).catch((error) => {
                this.log.debug('Durevcode engine switch rename failed:', errorText(error));
            });
        }
        const oldEntry = this.persisted[oldId];
        const engineKey = this.engineKeyOf(target, provider);
        const entry: PersistedSession = {
            ...(oldEntry ?? {
                threadId: state.threadId,
                contextMessageId: null,
                pinnedThreadId: null,
                lastSeen: Date.now(),
            }),
            threadId: state.threadId ?? oldEntry?.threadId ?? null,
            lastSeen: Date.now(),
            engineKey,
            engine: target,
            engineProvider: provider,
            userNamed: true,
            ...(handoff ? { handoff: handoff.text, handoffFrom: handoff.from } : {}),
        };
        this.stripPersistedReplayState(entry, engineKey);
        entry.stopMessageId = undefined;
        entry.questMsgs = undefined;
        this.persisted[created.id] = entry;
        let next: WatchedSession;
        try {
            next = await this.attachSession(
                telegram,
                created,
                state.threadId ?? undefined,
                state.userId ?? undefined,
                state.laneChatId ?? undefined,
                true,
                target,
                provider,
                'interactive',
                true,
                state.stopButtonOn,
            );
        } catch (error) {
            delete this.persisted[created.id];
            try {
                await targetPlugin.deleteSession?.(created.id);
            } catch {
            }
            this.log.error(`Durevcode topic engine switch attach failed (${target}):`, errorText(error));
            await note(pack.ENGINE_SWITCH_FAILED);
            return false;
        }
        if (category && defaultModel) {
            next.modelProviderFilter = modelAccessCategoryFor(defaultModel, this.accessEngineKind(target));
        }
        if (state.promptQueue.length > 0) {
            next.promptQueue = state.promptQueue.slice();
            next.promptQueueAt = (state.promptQueueAt ?? []).slice();
            next.promptQueueKeys = (state.promptQueueKeys ?? []).slice();
            const lane = this.promptLane.get(oldId);
            if (lane) this.promptLane.set(next.session.id, lane.slice());
        }
        if (state.confirming) {
            const pending = state.confirming;
            const lane = this.promptLane.get(next.session.id) ?? [];
            lane.unshift(pending.lane ?? { replyTo: null, mention: '', uid: 0, chatId: this.config.durevcode.chatId });
            this.promptLane.set(next.session.id, lane);
            this.unshiftPrompt(next, pending.text, pending.at ?? pending.since, pending.key ?? '');
        }
        this.watched.delete(oldId);
        this.dropSessionRefs(oldId);
        delete this.persisted[oldId];
        this.markTombstoned(oldId);
        this.markRetired(oldId);
        const oldPlugin = this.engineOrNull({ engine: oldEngine });
        if (oldPlugin && oldEngine !== target) {
            const interrupt = oldPlugin.interruptSession?.(oldId);
            if (interrupt) void interrupt.catch(() => undefined);
        }
        for (const [tag, tagEntry] of [...this.topicTags]) {
            if (tagEntry.sessionId === oldId) {
                this.topicTags.set(tag, { ...tagEntry, sessionId: created.id, at: Date.now() });
            }
        }
        for (const [chatId, boundId] of [...this.plainLanes]) {
            if (boundId === oldId) this.plainLanes.set(chatId, created.id);
        }
        next.userNamed = true;
        if (handoff) {
            next.engineHandoff = handoff.text;
            next.engineHandoffFrom = handoff.from;
        }
        this.watched.set(created.id, next);
        if (next.threadId !== null) {
            this.persistThreadBinding(created.id, next.threadId, true);
            this.prunePersistedThreadRivals(created.id, next.threadId);
        }
        this.rememberStampState(next);
        this.savePersisted();
        if (notifySuccess) await note(pack.engineSwitched(target));
        this.log.info(`Durevcode switched session ${oldId} to ${created.id} (engine=${target}, provider=${provider}).`);
        return true;
    }

    private providerLabel(pack: BotLangPack, kind: DurevengineProvider = this.engineProviderKind()): string {
        if (kind === 'cloudru') return pack.ENGINE_PROVIDER_CLOUDRU_LABEL;
        if (kind === 'gigachat') return pack.ENGINE_PROVIDER_GIGACHAT_LABEL;
        if (kind === 'modelsdev') return pack.ENGINE_PROVIDER_MODELSDEV_LABEL;
        return pack.ENGINE_PROVIDER_HUGGINGFACE_LABEL;
    }

    private cleanStampPart(value: string): string {
        return value.replace(/\s+/g, ' ').trim();
    }

    private defaultStampModel(): string {
        const configured = this.engineConfig().model;
        if (typeof configured === 'string' && configured.trim()) return configured.trim();
        return this.cleanStampPart(this.engineProvider?.defaultModel || '');
    }

    private stampKey(chatId: number | string, threadId: number | null | undefined): string {
        return `${String(chatId)}:${threadId ?? 'dm'}`;
    }

    private engineStampLabel(kind: DurevengineKind = this.activeEngine): string {
        return enPack[engineDescriptor(kind).labelKey];
    }

    private stampProviderLabel(
        providerID: string,
        state?: Pick<WatchedSession, 'engine' | 'engineProvider'> | null,
        category?: ModelAccessCategory,
    ): string {
        const id = this.cleanStampPart(providerID);
        if (!id) return '';
        if (this.engineKindOf(state) === 'durevengine') {
            return isEngineProvider(id) ? this.providerLabel(enPack, id) : id;
        }
        if (id === 'opencode-go') {
            if (category === 'free') return `${enPack.ENGINE_OPENCODE_LABEL} Free`;
            return this.goPlanLabel() || `${enPack.ENGINE_OPENCODE_LABEL} Go`;
        }
        if (id === 'opencode') {
            return category === 'free' ? `${enPack.ENGINE_OPENCODE_LABEL} Free` : `${enPack.ENGINE_OPENCODE_LABEL} API`;
        }
        const plugin = this.engineOrNull(state);
        const catalog = plugin ? this.providerCatalogCache.get(this.cacheKey(plugin as object)) : undefined;
        const provider = catalog?.providers.find((item) => item.id === id);
        return provider ? this.cleanStampPart(this.openCodeProviderLabel(provider)) : id;
    }

    private stampAccessCategory(
        providerID: string,
        modelID: string,
        state?: Pick<WatchedSession, 'engine' | 'engineProvider'> | null,
    ): ModelAccessCategory | undefined {
        const stateKind = this.engineKindOf(state);
        if (stateKind !== 'opencode' && stateKind !== 'dseek' && stateKind !== 'codex') return undefined;
        const catalog = this.cachedModelCatalog(state);
        if (!catalog || catalog.length === 0) return undefined;
        const bare = (id: string): string => (id.includes('/') ? id.slice(id.lastIndexOf('/') + 1) : id);
        const id = bare(this.cleanStampPart(modelID));
        if (!id) return undefined;
        const provider = this.cleanStampPart(providerID);
        const model = catalog.find((item) =>
            bare(String(item.id)) === id && (!provider || item.providerID === provider))
            ?? catalog.find((item) => bare(String(item.id)) === id);
        return model ? modelAccessCategory(model) : undefined;
    }

    private stampInfo(
        providerID: string,
        modelID: string,
        state?: Pick<WatchedSession, 'engine' | 'engineProvider'> | null,
    ): RuntimeStampInfo {
        const kind = this.engineKindOf(state);
        const source = modelID || this.stampModelByEngine.get(kind) || this.lastStampModel || '';
        const model = this.cleanStampPart(displayModel(source));
        const category = kind === 'opencode' || kind === 'dseek' || kind === 'codex'
            ? this.stampAccessCategory(providerID, model, state)
            : undefined;
        const provider = this.stampProviderLabel(
            kind === 'durevengine' ? this.engineProviderOf(state) : providerID,
            state,
            category,
        );
        return {
            engine: this.engineStampLabel(kind),
            provider,
            model,
        };
    }

    private stampForState(state: WatchedSession): RuntimeStampInfo {
        const raw = typeof state.session.model === 'string' ? state.session.model.trim() : '';
        const target = this.sessionModelTarget(raw);
        const modelID = target?.id || displayModel(raw);
        const providerID = target?.providerID || this.modelProviderOf(state);
        return this.stampInfo(providerID, modelID, state);
    }

    private rememberMessageStampInfo(chatId: number | string, messageId: number, info: RuntimeStampInfo): void {
        this.messageStamps.set(`${String(chatId)}:${messageId}`, info);
        while (this.messageStamps.size > 4000) {
            const oldest = this.messageStamps.keys().next();
            if (oldest.done) break;
            this.messageStamps.delete(oldest.value);
        }
    }

    private rememberMessageStamp(chatId: number | string, messageId: number, state: WatchedSession): void {
        this.rememberMessageStampInfo(chatId, messageId, this.stampForState(state));
    }

    private rememberStampState(state: WatchedSession): void {
        const raw = typeof state.session.model === 'string' ? state.session.model.trim() : '';
        const model = displayModel(raw);
        if (model) {
            this.lastStampModel = model;
            this.stampModelByEngine.set(state.engine, model);
        }
        if (raw) {
            try {
                const parsed: unknown = JSON.parse(raw);
                if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                    const providerID = (parsed as Record<string, unknown>).providerID;
                    if (typeof providerID === 'string' && providerID.trim()) {
                        this.lastStampProvider = providerID.trim();
                    }
                }
            } catch {
            }
        }
        const info = this.stampForState(state);
        this.laneStamps.set(this.stampKey(this.chatIdOf(state), state.threadId), info);
        this.evictOldestEntries(this.laneStamps, 2000);
        this.syncCardStamps(state, info);
    }

    private syncCardStamps(state: WatchedSession, info: RuntimeStampInfo): void {
        const chatId = this.chatIdOf(state);
        const cardIds = [state.contextMessageId, state.modelCardMessageId, state.stopMessageId, state.thinkingMessageId];
        for (const id of cardIds) {
            if (typeof id === 'number' && id > 0) this.rememberMessageStampInfo(chatId, id, info);
        }
    }

    private currentStampInfo(): RuntimeStampInfo {
        if (this.activeEngine === 'durevengine') {
            const configured = this.engineConfig().model;
            const modelSource = this.lastStampModel
                || (typeof configured === 'string' ? configured : '')
                || this.engineProvider?.defaultModel
                || '';
            return this.stampInfo(this.activeProvider, modelSource);
        }
        const newest = this.newestWatchedState();
        if (newest) {
            const info = this.stampForState(newest);
            if (info.provider && info.model) return info;
        }
        return this.stampInfo(
            this.cleanStampPart(this.lastStampProvider),
            this.stampModelByEngine.get(this.activeEngine) || this.stampModelByEngine.get('opencode') || '',
        );
    }

    private newestWatchedState(): WatchedSession | null {
        let best: WatchedSession | null = null;
        let bestAt = -1;
        for (const state of this.watched.values()) {
            const at = Math.max(state.session.time_updated, state.session.time_created);
            if (at < bestAt) continue;
            best = state;
            bestAt = at;
        }
        return best;
    }

    private runtimeStamp(html: boolean, info?: RuntimeStampInfo): string {
        const resolved = info ?? this.currentStampInfo();
        const line = [resolved.engine, resolved.provider, resolved.model]
            .map((part) => this.cleanStampPart(part || ''))
            .filter((part) => part.length > 0)
            .map((part) => truncate(part, 80))
            .join(', ');
        if (!line) return '';
        return html ? `<i>${escapeHtml(line)}</i>` : line;
    }

    private stripRuntimeStamp(text: string, html: boolean): string {
        const label = `(?:${enPack.ENGINE_DUREVENGINE_LABEL}|${enPack.ENGINE_OPENCODE_LABEL}|${enPack.ENGINE_CLAUDECODE_LABEL}|${enPack.ENGINE_DSEEK_LABEL}|${enPack.ENGINE_CODEX_LABEL})`;
        if (html) {
            return text.replace(new RegExp(`\\n{0,2}<i>${label}(?:, [^\\n<]*)?<\\/i>\\s*$`), '').trimEnd();
        }
        return text.replace(new RegExp(`\\n{0,2}${label}(?:, [^\\n]*)?$`), '').trimEnd();
    }

    private withRuntimeStamp(text: string, html: boolean, info?: RuntimeStampInfo): string {
        const base = this.stripRuntimeStamp(text, html);
        if (this.config.durevcode.runtimeStamp === false) return base;
        const stamp = this.runtimeStamp(html, info);
        return stamp ? `${base}\n\n${stamp}` : base;
    }

    private runtimeStampLine(info?: RuntimeStampInfo): string {
        if (this.config.durevcode.runtimeStamp === false) return '';
        return this.runtimeStamp(true, info);
    }

    private pacedCallTimeoutMs(): number {
        const configured = this.config.durevcode.telegramCallTimeoutMs;
        if (typeof configured === 'number' && Number.isFinite(configured) && configured > 0) return configured;
        return TELEGRAM_CALL_TIMEOUT_MS;
    }

    private withPacedCallTimeout<T>(call: Promise<T>): Promise<T> {
        const timeoutMs = this.pacedCallTimeoutMs();
        return new Promise<T>((resolve, reject) => {
            let settled = false;
            const timer = setTimeout(() => {
                if (settled) return;
                settled = true;
                reject(new Error(`Telegram call timed out after ${timeoutMs}ms`));
            }, timeoutMs);
            timer.unref?.();
            call.then(
                (value) => {
                    if (settled) return;
                    settled = true;
                    clearTimeout(timer);
                    resolve(value);
                },
                (error) => {
                    if (settled) return;
                    settled = true;
                    clearTimeout(timer);
                    reject(error);
                },
            );
        });
    }

    private async pacedTelegram<T>(
        chatId: number | string | undefined | null,
        call: () => Promise<T>,
        priority: ChatPacerPriority = 'background',
        method?: ChatMutationClass,
        onDequeue?: () => void,
    ): Promise<T> {
        if (chatId === undefined || chatId === null) return call();
        return this.chatPacer.run(chatId, priority, method, async () => {
            onDequeue?.();
            try {
                return await this.withPacedCallTimeout(call());
            } catch (error) {
                if (isRateLimitError(error)) this.chatPacer.noteRateLimit(chatId, getRetryAfterSec(error) ?? 10);
                throw error;
            }
        });
    }

    private async dispatchSendMessage(
        original: TelegramOriginals['sendMessage'],
        params: SendMessageParams,
        priority: ChatPacerPriority,
    ): Promise<Message> {
        const html = params.parse_mode === 'HTML';
        const chatId = params.chat_id ?? this.config.durevcode.chatId;
        const info = this.laneStamps.get(this.stampKey(chatId, params.message_thread_id ?? null));
        return this.pacedTelegram(params.chat_id, async () => {
            const message = await original({ ...params, text: this.withRuntimeStamp(params.text, html, info) });
            if (info) this.rememberMessageStampInfo(chatId, message.message_id, info);
            return message;
        }, priority, 'send');
    }

    private async dispatchEditMessageText(
        original: TelegramOriginals['editMessageText'],
        params: EditMessageTextParams,
        priority: ChatPacerPriority,
    ): Promise<Message | boolean> {
        const chatId = params.chat_id;
        if (chatId === undefined || chatId === null) {
            return original({ ...params, text: this.withRuntimeStamp(String(params.text ?? ''), params.parse_mode === 'HTML') });
        }
        const key = `${String(chatId)}:${params.message_id}`;
        const pending = this.pendingCardEdits.get(key);
        if (pending) {
            pending.params = { ...params, chat_id: chatId };
            return pending.result;
        }
        let resolveResult: (value: Message | boolean) => void = () => undefined;
        let rejectResult: (error: unknown) => void = () => undefined;
        const result = new Promise<Message | boolean>((resolve, reject) => {
            resolveResult = resolve;
            rejectResult = reject;
        });
        const entry: PendingCardEdit = { params: { ...params, chat_id: chatId }, priority, result };
        this.pendingCardEdits.set(key, entry);
        void this.pacedTelegram(chatId, () => {
            const current = entry.params;
            const html = current.parse_mode === 'HTML';
            const threadId = (current as { message_thread_id?: number }).message_thread_id ?? null;
            const info = this.messageStamps.get(key) ?? this.laneStamps.get(this.stampKey(chatId, threadId));
            return original({ ...current, text: this.withRuntimeStamp(String(current.text ?? ''), html, info) });
        }, priority, 'edit', () => {
            if (this.pendingCardEdits.get(key) === entry) this.pendingCardEdits.delete(key);
        }).then(resolveResult, rejectResult).finally(() => {
            if (this.pendingCardEdits.get(key) === entry) this.pendingCardEdits.delete(key);
        });
        return result;
    }

    private async interactiveSendMessage(telegram: TelegramBotPlugin, params: SendMessageParams): Promise<Message> {
        const originals = this.telegramOriginals.get(telegram);
        if (!originals) return telegram.sendMessage(params);
        return this.dispatchSendMessage(originals.sendMessage, params, 'interactive');
    }

    private async interactiveEditMessageText(
        telegram: TelegramBotPlugin,
        params: EditMessageTextParams,
    ): Promise<Message | boolean> {
        const originals = this.telegramOriginals.get(telegram);
        if (!originals) return telegram.editMessageText(params);
        return this.dispatchEditMessageText(originals.editMessageText, params, 'interactive');
    }

    private async interactiveEditMessageReplyMarkup(
        telegram: TelegramBotPlugin,
        params: EditMessageReplyMarkupParams,
    ): Promise<Message | boolean> {
        const originals = this.telegramOriginals.get(telegram);
        if (!originals) return telegram.editMessageReplyMarkup(params);
        return this.pacedTelegram(params.chat_id, () => originals.editMessageReplyMarkup(params), 'interactive');
    }

    private async interactivePinChatMessage(
        telegram: TelegramBotPlugin,
        params: PinChatMessageParams,
    ): Promise<boolean> {
        const originals = this.telegramOriginals.get(telegram);
        if (!originals) return telegram.pinChatMessage(params);
        return this.pacedTelegram(params.chat_id, () => originals.pinChatMessage(params), 'interactive');
    }

    private decorateTelegram(telegram: TelegramBotPlugin): void {
        if (this.decoratedTelegram.has(telegram)) return;
        this.decoratedTelegram.add(telegram);
        const sendMessage = telegram.sendMessage.bind(telegram);
        const editMessageText = telegram.editMessageText.bind(telegram);
        const editMessageReplyMarkup = telegram.editMessageReplyMarkup.bind(telegram);
        const pinChatMessage = telegram.pinChatMessage.bind(telegram);
        const editForumTopic = typeof telegram.editForumTopic === 'function'
            ? telegram.editForumTopic.bind(telegram)
            : undefined;
        this.telegramOriginals.set(telegram, {
            sendMessage,
            editMessageText,
            editMessageReplyMarkup,
            pinChatMessage,
            ...(editForumTopic ? { editForumTopic } : {}),
        });
        telegram.sendMessage = (params: SendMessageParams): Promise<Message> =>
            this.dispatchSendMessage(sendMessage, params, 'background');
        telegram.editMessageText = (params: EditMessageTextParams): Promise<Message | boolean> =>
            this.dispatchEditMessageText(editMessageText, params, 'background');
        telegram.editMessageReplyMarkup = (params: EditMessageReplyMarkupParams): Promise<Message | boolean> =>
            this.pacedTelegram(params.chat_id, () => editMessageReplyMarkup(params));
        telegram.pinChatMessage = (params: PinChatMessageParams): Promise<boolean> =>
            this.pacedTelegram(params.chat_id, () => pinChatMessage(params));
        if (editForumTopic) {
            telegram.editForumTopic = (params: EditForumTopicParams): Promise<boolean> =>
                this.pacedTelegram(params.chat_id, () => editForumTopic(params));
        }
    }

    private engineCardText(pack: BotLangPack, state?: WatchedSession): string {
        const target = state ?? this.newestWatchedState();
        const kind = this.engineKindOf(target);
        const info = this.currentStampInfo();
        const stateModel = target ? displayModel(String(target.session.model || '')) : '';
        const model = stateModel || info.model;
        let current: string;
        if (this.isAccessEngine(kind)) {
            const category = this.openCodeModelCategory(target, this.cachedModelCatalog(target));
            current = `${this.accessEngineLabel(pack, kind)} (${this.accessCategoryName(category)})`;
        } else {
            current = `${pack.ENGINE_DUREVENGINE_LABEL} (${this.providerLabel(pack, this.engineProviderOf(target))})`;
        }
        return [
            pack.ENGINE_CARD_TITLE,
            `${pack.ENGINE_CURRENT}: ${[current, model ? `· ${model}` : ''].filter(Boolean).join(' ')}`,
            ...(this.isAccessEngine(kind) ? ['', this.accessHint(pack, kind)] : []),
            pack.ENGINE_CARD_HINT,
        ].join('\n');
    }

    private accessEngineLabel(pack: BotLangPack, kind: DurevengineKind = this.activeEngine): string {
        return pack[engineDescriptor(kind).labelKey];
    }

    private accessEngineKind(kind: DurevengineKind = this.activeEngine): ModelAccessEngine {
        return engineDescriptor(kind).accessEngine ?? 'opencode';
    }

    private accessCategoryKind(
        state?: Pick<WatchedSession, 'engine' | 'engineProvider'> | null,
    ): ModelAccessEngine | null {
        const kind = this.engineKindOf(state);
        if (this.isAccessEngine(kind)) return this.accessEngineKind(kind);
        if (kind === 'durevengine' && this.engineProviderOf(state) === 'modelsdev') return 'opencode';
        return null;
    }

    private normalizeAccessCategory(
        kind: DurevengineKind,
        category: ModelAccessCategory,
    ): ModelAccessCategory {
        return modelAccessCategories(this.accessEngineKind(kind)).includes(category) ? category : 'personal';
    }

    private accessCategoryName(category: ModelAccessCategory): string {
        return MODEL_ACCESS_NAMES[category];
    }

    private accessHint(pack: BotLangPack, kind: DurevengineKind = this.activeEngine): string {
        return pack[engineDescriptor(kind).accessHintKey];
    }

    private enginePickerLabel(pack: BotLangPack, kind: DurevengineKind): string {
        const descriptor = engineDescriptor(kind);
        const label = pack[descriptor.labelKey];
        return descriptor.iconEmoji ? `${descriptor.iconEmoji} ${label}` : label;
    }

    private engineMarkup(pack: BotLangPack, state?: WatchedSession): InlineKeyboardMarkup {
        const target = state ?? this.newestWatchedState();
        const kind = this.engineKindOf(target);
        const rows: InlineKeyboardMarkup['inline_keyboard'] = ENGINE_KINDS.map((item) => {
            const label = this.enginePickerLabel(pack, item);
            return [{
                text: item === kind ? `${EMOJI.check} ${label}` : label,
                callback_data: `engine:${item}`,
            }];
        });
        const categoryEngine = this.accessCategoryKind(target);
        if (categoryEngine) {
            const category = this.openCodeModelCategory(target, this.cachedModelCatalog(target));
            rows.push(modelAccessCategories(categoryEngine).map((item) => ({
                text: `${item === category ? `${EMOJI.check} ` : ''}${this.accessCategoryName(item)}`,
                callback_data: `ocp:${item}`,
            })));
        }
        return { inline_keyboard: rows };
    }

    private engineMenuRows(pack: BotLangPack, kind: DurevengineKind): InlineKeyboardButton[][] {
        const engines: Array<{ kind: DurevengineKind; label: string }> = ENGINE_KINDS.map((item) => ({
            kind: item,
            label: this.enginePickerLabel(pack, item),
        }));
        return engines.map((item) => ([{
            text: `${item.kind === kind ? `${EMOJI.check} ` : ''}${item.label}`,
            callback_data: `eng:${item.kind}`,
        }]));
    }

    private engineMenuProviderRows(
        pack: BotLangPack,
        state: WatchedSession,
        models: ReadonlyArray<ModelApiInfo>,
    ): InlineKeyboardButton[][] {
        const kind = this.engineKindOf(state);
        const rows: InlineKeyboardButton[][] = [];
        if (!this.isAccessEngine(kind)) {
            const active = this.engineProviderOf(state);
            const buttons = DUREVENGINE_PROVIDERS
                .map((provider) => provider.id)
                .filter(isEngineProvider)
                .map((provider) => ({
                    text: `${provider === active ? `${EMOJI.check} ` : ''}${this.providerLabel(pack, provider)}`,
                    callback_data: `engp:b:${provider}`,
                }));
            for (let index = 0; index < buttons.length; index += 2) rows.push(buttons.slice(index, index + 2));
        }
        const categoryEngine = this.accessCategoryKind(state);
        if (categoryEngine) {
            const category = this.openCodeModelCategory(state, models);
            const counts = countModelsByAccess(models, categoryEngine);
            rows.push(modelAccessCategories(categoryEngine).map((item) => ({
                text: `${item === category ? `${EMOJI.check} ` : ''}${this.accessCategoryName(item)} (${counts[item]})`,
                callback_data: `engp:a:${item}`,
            })));
        }
        return rows;
    }

    private async engineMenuContent(state: WatchedSession): Promise<{ text: string; markup: InlineKeyboardMarkup }> {
        const pack = this.lp(this.stateScope(state));
        const kind = this.engineKindOf(state);
        const switchKey = this.engineSwitchKey(state);
        const pendingTarget = this.engineSwitchTargets.get(switchKey)?.target ?? this.engineSwitchActive.get(switchKey);
        const switching = pendingTarget && pendingTarget !== kind ? pendingTarget : undefined;
        const engine = this.engineOrNull(state);
        let models: ModelApiInfo[] = [];
        if (engine) {
            try {
                models = await this.listModelsCached(engine);
            } catch (error) {
                this.log.debug('Durevcode engine menu catalog failed:', errorText(error));
            }
        }
        if (kind === 'durevengine') models = this.normalizeCatalogModels(models);
        const visible = this.modelCardModels(state, models);
        const selection = this.modelCardSelection(state, models);
        const ordered = this.modelsWithCurrentFirst(visible, selection.id, selection.providerID);
        const pages = Math.max(1, Math.ceil(ordered.length / ENGINE_MENU_MODEL_PAGE));
        const requested = state.engineMenuPage ?? 0;
        const page = Math.min(Math.max(0, Math.trunc(requested)), pages - 1);
        state.engineMenuPage = page;
        const pageModels = ordered.slice(page * ENGINE_MENU_MODEL_PAGE, (page + 1) * ENGINE_MENU_MODEL_PAGE);
        const modelMarkup = pack.modelCardMarkup(
            pageModels,
            selection.id,
            selection.variant,
            selection.providerID,
            this.duplicateModelIds(models),
        );
        const modelRows = modelMarkup.inline_keyboard.map((row) => row.map((button) => {
            const data = String(button.callback_data ?? '');
            if (data.startsWith('modelp:')) return { ...button, callback_data: `engm:${data.slice('modelp:'.length)}` };
            if (data.startsWith('modelvariant:')) return { ...button, callback_data: `engv:${data.slice('modelvariant:'.length)}` };
            return button;
        }));
        const rows: InlineKeyboardButton[][] = [
            ...this.engineMenuRows(pack, kind),
            ...this.engineMenuProviderRows(pack, state, models),
            ...modelRows,
        ];
        if (pages > 1) {
            const navigation: InlineKeyboardButton[] = [];
            if (page > 0) navigation.push({ text: '‹', callback_data: `engpg:${page - 1}` });
            navigation.push({ text: `${page + 1}/${pages}`, callback_data: `engpg:${page}` });
            if (page + 1 < pages) navigation.push({ text: '›', callback_data: `engpg:${page + 1}` });
            rows.push(navigation);
        }
        const current = models.find((model) =>
            model.id === selection.id && (!selection.providerID || model.providerID === selection.providerID));
        const modelName = current?.name || selection.id || '—';
        const categoryEngine = this.accessCategoryKind(state);
        const category = this.openCodeModelCategory(state, models);
        const engineProvider = this.isAccessEngine(kind)
            ? this.accessCategoryName(category)
            : this.providerLabel(pack, this.engineProviderOf(state));
        const modelProvider = categoryEngine
            ? this.accessCategoryName(category)
            : this.modelProviderMenuLabel(pack, state, models);
        const effort = selection.variant ? ` · ${selection.variant.toUpperCase()}` : '';
        const lines = [
            pack.ENGINE_CARD_TITLE,
            `${pack.ENGINE_CURRENT}: ${this.engineStampLabel(kind)} (${engineProvider}) · ${truncate(modelName, 60)}${effort}`,
            ...(switching ? [pack.engineSwitching(switching)] : []),
            `${modelProvider} · ${pack.modelCount(visible.length)}`,
            '',
            pack.ENGINE_MENU_HINT,
        ];
        if (models.length === 0) lines.push('', pack.NO_MODELS_AVAILABLE);
        return { text: lines.join('\n'), markup: { inline_keyboard: rows } };
    }

    private async sendEngineCard(telegram: TelegramBotPlugin, state: WatchedSession): Promise<void> {
        state.engineMenuPage = 0;
        const content = await this.engineMenuContent(state);
        await this.safePriorityReply(telegram, state, content.text, content.markup, 'interactive');
    }

    private async applyEngineMenuProvider(
        telegram: TelegramBotPlugin,
        state: WatchedSession,
        mode: 'a' | 'b',
        token: string,
    ): Promise<void> {
        const pack = this.lp(this.stateScope(state));
        if (mode === 'a') {
            if (!isModelAccessCategory(token)) return;
            const categoryEngine = this.accessCategoryKind(state);
            if (!categoryEngine || !modelAccessCategories(categoryEngine).includes(token)) {
                await this.safePriorityReply(telegram, state, pack.OUTDATED_ASK_AGAIN, null, 'interactive');
                return;
            }
            state.modelProviderFilter = token;
            state.engineMenuPage = 0;
            state.modelCardPage = 0;
            this.savePersistedCoalesced();
            return;
        }
        if (!isEngineProvider(token)) return;
        if (this.engineKindOf(state) !== 'durevengine') {
            await this.safePriorityReply(telegram, state, pack.PROVIDER_OPENCODE_HINT, null, 'interactive');
            return;
        }
        if (!this.providerPluginReady(token)) {
            await this.safePriorityReply(telegram, state, pack.ENGINE_NOT_READY, null, 'interactive');
            return;
        }
        try {
            await this.activateEngine('durevengine', token);
        } catch (error) {
            this.log.error('Durevcode engine menu provider switch failed:', errorText(error));
            await this.safePriorityReply(telegram, state, pack.PROVIDER_SWITCH_FAILED, null, 'interactive');
            return;
        }
        state.engine = 'durevengine';
        state.engineProvider = token;
        const engine = this.engineOrNull({ engine: 'durevengine' });
        const category = token === 'modelsdev'
            ? this.defaultAccessCategory('durevengine', token, state.modelProviderFilter)
            : undefined;
        const picked = engine
            ? await this.applyEngineDefaultModel('durevengine', token, engine, state.session, category)
            : null;
        if (picked) state.session = { ...state.session, model: JSON.stringify(picked) };
        const pickedCategory = category && picked
            ? modelAccessCategoryFor(picked, this.accessEngineKind('durevengine'))
            : undefined;
        state.modelProviderFilter = pickedCategory
            ?? picked?.providerID
            ?? this.defaultModelProviderFilter('durevengine', token)
            ?? undefined;
        state.engineMenuPage = 0;
        state.modelCardPage = 0;
        this.rememberStampState(state);
        this.savePersistedCoalesced();
    }

    private async applyEngineMenuModel(
        telegram: TelegramBotPlugin,
        query: CallbackQuery,
        state: WatchedSession,
        modelKey: string | null,
        variant: string | null,
    ): Promise<boolean> {
        const engine = this.engineOrNull(state);
        if (!engine) return false;
        let models: ModelApiInfo[];
        try {
            models = await this.listModelsCached(engine);
        } catch (error) {
            this.log.debug('Durevcode engine menu model list failed:', errorText(error));
            return false;
        }
        models = this.modelsForState(state, models);
        let picked: ModelApiInfo | undefined;
        if (modelKey) {
            picked = models.find((model) => modelCallbackKey(model.providerID, model.id) === modelKey);
        } else {
            const current = this.sessionModelTarget(String(state.session.model || ''));
            picked = current
                ? models.find((model) => model.id === current.id && (!current.providerID || model.providerID === current.providerID))
                : undefined;
        }
        if (!picked) return false;
        state.engineMenuPage = 0;
        const note = this.callbackNote(telegram, query, 'engine menu', state, true);
        await this.switchSessionModel(
            telegram,
            engine,
            state,
            variant ? null : picked.id,
            variant ?? '',
            query.message?.message_id ?? null,
            note,
            picked.providerID,
            false,
        );
        return true;
    }

    private providerMarkup(
        pack: BotLangPack,
        providers: ReadonlyArray<{ id: string }> = DUREVENGINE_PROVIDERS,
        state?: WatchedSession,
    ): InlineKeyboardMarkup | undefined {
        if (this.engineKindOf(state) !== 'durevengine') return undefined;
        const kinds: DurevengineProvider[] = [];
        for (const provider of providers) {
            if (isEngineProvider(provider.id) && !kinds.includes(provider.id)) kinds.push(provider.id);
        }
        if (kinds.length === 0) return undefined;
        const active = this.engineProviderOf(state);
        return {
            inline_keyboard: kinds.map((kind) => ([{
                text: kind === active ? `✅ ${this.providerLabel(pack, kind)}` : this.providerLabel(pack, kind),
                callback_data: `provider:${kind}`,
            }])),
        };
    }

    private goPlanLabel(): string {
        const plan = (process.env.OPENCODE_GO_PLAN || '').trim().toLowerCase();
        const brand = enPack.ENGINE_OPENCODE_LABEL;
        if (plan === 'go') return `${brand} Go`;
        if (plan === 'go-plus' || plan === 'go_plus' || plan === 'plus') return `${brand} Go Plus`;
        if (plan === 'go-teams' || plan === 'go_teams' || plan === 'teams') return `${brand} Go Teams`;
        return '';
    }

    private openCodeProviderLabel(provider: { id: string; name?: string }): string {
        const apiName = this.cleanStampPart(provider.name || '');
        if (provider.id === 'opencode-go') {
            return this.goPlanLabel() || apiName || `${enPack.ENGINE_OPENCODE_LABEL} Go`;
        }
        if (provider.id === 'opencode') return `${enPack.ENGINE_OPENCODE_LABEL} API`;
        return apiName || provider.id;
    }

    private modelProviderEntries(
        providers: ReadonlyArray<{ id: string; name?: string; activation?: string }>,
    ): Array<{ id: string; name?: string; activation?: string }> {
        const byId = new Map<string, { id: string; name?: string; activation?: string }>();
        for (const provider of providers) {
            if (!provider || typeof provider.id !== 'string' || !provider.id) continue;
            byId.set(provider.id, { ...provider });
        }
        const go = byId.get('opencode-go');
        byId.set('opencode-go', { ...(go ?? { id: 'opencode-go' }), id: 'opencode-go' });
        const free = byId.get('opencode');
        byId.set('opencode', { ...(free ?? { id: 'opencode' }), id: 'opencode' });
        const rest = [...byId.values()].filter((provider) => provider.id !== 'opencode-go' && provider.id !== 'opencode');
        return [byId.get('opencode-go')!, byId.get('opencode')!, ...rest];
    }

    private providerEntriesFromModels(models: ReadonlyArray<ModelApiInfo>): Array<{ id: string; name?: string }> {
        const seen = new Set<string>();
        const out: Array<{ id: string; name?: string }> = [];
        for (const model of models) {
            const id = typeof model.providerID === 'string' ? model.providerID.trim() : '';
            if (!id || seen.has(id)) continue;
            seen.add(id);
            out.push({ id });
        }
        return out;
    }

    private defaultModelProviderFilter(kind: DurevengineKind = this.activeEngine, provider: DurevengineProvider = this.activeProvider): string | null {
        if (kind === 'durevengine' && provider === 'modelsdev') return 'opencode-go';
        return null;
    }

    private modelProviderFilterFor(state: WatchedSession, models: ReadonlyArray<ModelApiInfo>): string | null {
        const kind = this.engineKindOf(state);
        if (this.isAccessEngine(kind)) return null;
        const filter = state.modelProviderFilter === undefined
            ? this.defaultModelProviderFilter(kind, this.engineProviderOf(state))
            : state.modelProviderFilter;
        if (typeof filter !== 'string' || !filter || isModelAccessCategory(filter)) return null;
        if (state.modelProviderFilter === undefined && !models.some((model) => model.providerID === filter)) return null;
        return filter;
    }

    private modelProviderMenuLabel(
        pack: BotLangPack,
        state: WatchedSession,
        models: ReadonlyArray<ModelApiInfo>,
    ): string {
        const filter = this.modelProviderFilterFor(state, models);
        if (!filter) return pack.ALL_MODELS_LABEL;
        const provider = this.providerEntriesFromModels(models).find((entry) => entry.id === filter);
        return provider ? this.openCodeProviderLabel(provider) : filter;
    }

    private openCodeModelCategory(
        state?: WatchedSession | null,
        models?: ReadonlyArray<ModelApiInfo>,
    ): ModelAccessCategory {
        const kind = this.engineKindOf(state);
        const engine = this.accessEngineKind(kind);
        const raw = state?.modelProviderFilter;
        if (isModelAccessCategory(raw)) return this.normalizeAccessCategory(kind, raw);
        if (raw === 'opencode-go') return 'go';
        if (raw === 'opencode') return this.normalizeAccessCategory(kind, 'personal');
        if (raw) return 'personal';
        if (models && models.length > 0) {
            const counts = countModelsByAccess(models, engine);
            for (const category of modelAccessCategories(engine)) {
                if (counts[category] > 0) return category;
            }
        }
        return 'go';
    }

    private openCodeAccessLabel(pack: BotLangPack, category: ModelAccessCategory, kind: DurevengineKind = this.activeEngine): string {
        return `${this.accessEngineLabel(pack, kind)} ${this.accessCategoryName(category)}`;
    }

    private cachedModelCatalog(state?: Pick<WatchedSession, 'engine'> | null): ModelApiInfo[] | undefined {
        const plugin = this.engineOrNull(state);
        if (!plugin) return undefined;
        const cached = this.modelCatalogCache.get(this.cacheKey(plugin as object));
        return cached && cached.epoch === this.catalogEpoch ? cached.models : undefined;
    }

    private cachedProviderCatalog(state?: WatchedSession | null): Array<{ id: string; name?: string; activation?: string }> | undefined {
        const plugin = this.engineOrNull(state);
        if (!plugin) return undefined;
        const cached = this.providerCatalogCache.get(this.cacheKey(plugin as object));
        return cached && cached.epoch === this.catalogEpoch ? cached.providers : undefined;
    }

    private modelCardModels(state: WatchedSession, models: ModelApiInfo[]): ModelApiInfo[] {
        const categoryEngine = this.accessCategoryKind(state);
        if (categoryEngine) {
            return this.filterModelQuery(state, filterModelsByAccess(models, this.openCodeModelCategory(state, models), categoryEngine));
        }
        const filter = this.modelProviderFilterFor(state, models);
        if (!filter) return models;
        let visible = models.filter((model) => model.providerID === filter);
        if (visible.length === 0) return models;
        const selection = this.modelCardSelection(state, models);
        const current = models.find((model) =>
            model.id === selection.id && (!selection.providerID || model.providerID === selection.providerID));
        if (current && !visible.some((model) => model === current)) visible = [...visible, current];
        return this.filterModelQuery(state, visible);
    }

    private filterModelQuery(state: WatchedSession, models: ModelApiInfo[]): ModelApiInfo[] {
        const query = state.modelCardQuery?.trim().toLowerCase();
        if (!query) return models;
        const tokens = query.split(/\s+/).filter((token) => token.length > 0);
        if (tokens.length === 0) return models;
        return models.filter((model) => {
            const text = `${model.id} ${model.providerID ?? ''} ${model.name ?? ''}`.toLowerCase();
            return tokens.every((token) => text.includes(token));
        });
    }

    private openCodeCategoryRow(
        state: WatchedSession,
        models: ReadonlyArray<ModelApiInfo>,
        counts: Record<ModelAccessCategory, number> | null = null,
    ): InlineKeyboardButton[] {
        const current = this.openCodeModelCategory(state, models);
        const kind = this.engineKindOf(state);
        const engine = this.accessEngineKind(kind);
        const effective = counts ?? countModelsByAccess(models, engine);
        return modelAccessCategories(engine).map((category) => ({
            text: `${category === current ? `${EMOJI.check} ` : ''}${this.accessCategoryName(category)}${effective ? ` (${effective[category]})` : ''}`,
            callback_data: `ocp:${category}`,
        }));
    }

    private withOpenCodeCategoryRow(
        markup: InlineKeyboardMarkup,
        state: WatchedSession,
        models: ReadonlyArray<ModelApiInfo>,
    ): InlineKeyboardMarkup {
        if (!this.accessCategoryKind(state)) return markup;
        markup.inline_keyboard.unshift(this.openCodeCategoryRow(state, models));
        return markup;
    }

    private openCodeCategoryFromToken(token: string, kind: DurevengineKind = this.activeEngine): ModelAccessCategory | null {
        if (isModelAccessCategory(token)) return this.normalizeAccessCategory(kind, token);
        if (token === 'all') return 'go';
        const providerID = providerCallbackId(token);
        if (providerID === 'opencode-go') return 'go';
        if (providerID === 'opencode') return this.normalizeAccessCategory(kind, 'personal');
        return providerID ? 'personal' : null;
    }

    private opencodeProviderMarkup(
        providers: ReadonlyArray<{ id: string; name?: string }>,
        current: string | null,
        page: number,
        pages: number,
    ): InlineKeyboardMarkup {
        const rows: InlineKeyboardMarkup['inline_keyboard'] = providers.map((provider) => ([{
            text: `${provider.id === current ? '✅ ' : ''}${truncate(this.openCodeProviderLabel(provider), 32)}`,
            callback_data: `ocp:${providerCallbackToken(provider.id)}`,
        }]));
        if (pages > 1) {
            const navigation: InlineKeyboardMarkup['inline_keyboard'][number] = [];
            if (page > 0) navigation.push({ text: '‹', callback_data: `ocpg:${page - 1}` });
            navigation.push({ text: `${page + 1}/${pages}`, callback_data: `ocpg:${page}` });
            if (page + 1 < pages) navigation.push({ text: '›', callback_data: `ocpg:${page + 1}` });
            rows.push(navigation);
        }
        return { inline_keyboard: rows };
    }

    private async deliverProviderCard(
        telegram: TelegramBotPlugin,
        state: WatchedSession,
        text: string,
        markup: InlineKeyboardMarkup | undefined,
        messageId: number | null,
    ): Promise<void> {
        if (messageId !== null) {
            try {
                await this.interactiveEditMessageText(telegram, {
                    chat_id: this.chatIdOf(state),
                    message_id: messageId,
                    text: wellFormed(text),
                    parse_mode: 'HTML',
                    ...(markup ? { reply_markup: markup } : {}),
                });
                return;
            } catch (error) {
                if (isMessageNotModifiedError(error)) return;
                if (!isMessageGoneError(error)) {
                    this.log.debug('Durevcode provider card edit failed:', errorText(error));
                }
            }
        }
        await this.safePriorityReply(telegram, state, text, markup, 'interactive');
    }

    private async sendProviderCard(
        telegram: TelegramBotPlugin,
        state: WatchedSession,
        page = 0,
        messageId: number | null = null,
    ): Promise<void> {
        const pack = this.lp(this.stateScope(state));
        const kind = this.engineKindOf(state);
        if (kind !== 'durevengine') {
            await this.sendOpenCodeAccessCard(telegram, state, messageId);
            return;
        }
        if (this.engineProviderOf(state) === 'modelsdev') {
            await this.sendModelProviderCard(telegram, state, page, messageId);
            return;
        }
        const engine = this.engineOrNull(state) as (OpencodePlugin & {
            listProviders?: () => Promise<Array<{ id: string; name?: string; activation?: string }>>;
        }) | null;
        let providers: Array<{ id: string; name?: string; activation?: string }> = [];
        try {
            providers = await this.listProvidersCached(engine);
        } catch (error) {
            this.log.debug('Durevcode DurevEngine providers list failed:', errorText(error));
        }
        if (providers.length === 0) {
            await this.safePriorityReply(telegram, state, pack.ENGINE_NOT_READY, null, 'interactive');
            return;
        }
        const active = this.engineProviderOf(state);
        const shown = providers.slice(0, 60);
        const lines = shown.map((provider, index) => {
            const name = isEngineProvider(provider.id) ? this.providerLabel(pack, provider.id) : (provider.name || provider.id);
            const mark = provider.id === active ? '✅ ' : '';
            const status = provider.activation ? ` — ${escapeHtml(provider.activation)}` : '';
            return `${mark}${index + 1}. ${escapeHtml(name)}${status}`;
        });
        const hidden = providers.length - shown.length;
        await this.safePriorityReply(telegram, state, [
            `<b>${escapeHtml(pack.PROVIDER_CARD_TITLE)}</b>`,
            `${pack.ENGINE_CURRENT}: ${pack.ENGINE_DUREVENGINE_LABEL} (${providers.length})`,
            ...lines,
            ...(hidden > 0 ? [pack.providerListMore(hidden)] : []),
            '',
            pack.PROVIDER_CARD_HINT,
        ].join('\n'), this.providerMarkup(pack, providers, state), 'interactive');
    }

    private async sendOpenCodeAccessCard(
        telegram: TelegramBotPlugin,
        state: WatchedSession,
        messageId: number | null = null,
    ): Promise<void> {
        const pack = this.lp(this.stateScope(state));
        const kind = this.engineKindOf(state);
        const engine = this.engineOrNull(state);
        let models: ModelApiInfo[] = [];
        let failed = false;
        if (engine) {
            try {
                models = await this.listModelsCached(engine);
            } catch (error) {
                failed = true;
                this.log.debug(`Durevcode ${this.accessEngineLabel(pack, kind)} access models failed:`, errorText(error));
            }
        } else {
            failed = true;
        }
        const counts = failed ? null : countModelsByAccess(models, this.accessEngineKind(kind));
        const current = this.openCodeModelCategory(state, models);
        const title = pack[engineDescriptor(kind).accessTitleKey];
        const lines = [
            `<b>${escapeHtml(title)}</b>`,
            `${EMOJI.check} ${escapeHtml(this.openCodeAccessLabel(pack, current, kind))}${counts ? ` · ${counts[current]}` : ''}`,
            '',
            this.accessHint(pack, kind),
        ];
        if (failed) lines.push('', pack.COULD_NOT_LOAD_MODELS);
        await this.deliverProviderCard(
            telegram,
            state,
            lines.join('\n'),
            { inline_keyboard: [this.openCodeCategoryRow(state, models, counts)] },
            messageId,
        );
    }

    private async sendModelProviderCard(
        telegram: TelegramBotPlugin,
        state: WatchedSession,
        page = 0,
        messageId: number | null = null,
    ): Promise<void> {
        const pack = this.lp(this.stateScope(state));
        const engine = this.engineOrNull(state);
        if (!engine) {
            await this.safePriorityReply(telegram, state, pack.ENGINE_NOT_READY, null, 'interactive');
            return;
        }
        let base: ReadonlyArray<{ id: string; name?: string; activation?: string }> = [];
        try {
            base = this.providerEntriesFromModels(await this.listModelsCached(engine));
        } catch (error) {
            this.log.debug('Durevcode DurevEngine provider models failed:', errorText(error));
        }
        const providers = this.modelProviderEntries(base);
        if (providers.length === 0) {
            await this.safePriorityReply(telegram, state, pack.ENGINE_NOT_READY, null, 'interactive');
            return;
        }
        const pages = Math.max(1, Math.ceil(providers.length / PROVIDER_PAGE_SIZE));
        const currentPage = Math.min(Math.max(0, Math.trunc(page)), pages - 1);
        const start = currentPage * PROVIDER_PAGE_SIZE;
        const pageProviders = providers.slice(start, start + PROVIDER_PAGE_SIZE);
        const desired = state.modelProviderFilter === undefined
            ? this.defaultModelProviderFilter(this.engineKindOf(state), this.engineProviderOf(state))
            : state.modelProviderFilter;
        const current = desired && providers.some((provider) => provider.id === desired) ? desired : null;
        const activeProvider = current === null ? undefined : providers.find((provider) => provider.id === current);
        const activeName = current === null
            ? ''
            : (activeProvider ? this.openCodeProviderLabel(activeProvider) : current);
        const lines = [
            `<b>${escapeHtml(`${pack.ENGINE_DUREVENGINE_LABEL} · ${pack.ENGINE_PROVIDER_MODELSDEV_LABEL}`)}</b>`,
            ...(activeName ? [`✅ ${escapeHtml(activeName)}`] : []),
            '',
            pack.MODEL_PROVIDER_HINT,
        ];
        const markup = this.opencodeProviderMarkup(pageProviders, current, currentPage, pages);
        const backends = this.providerMarkup(pack, DUREVENGINE_PROVIDERS, state);
        if (backends) {
            markup.inline_keyboard.push(...backends.inline_keyboard.map((row) => row.map((button) => ({
                ...button,
                text: `⚙️ ${button.text}`,
            }))));
        }
        await this.deliverProviderCard(telegram, state, lines.join('\n'), markup, messageId);
    }

    private async sendLimitsCard(
        telegram: TelegramBotPlugin,
        opencode: Partial<Pick<OpencodePlugin, 'getUsageLimits'>>,
        state: WatchedSession,
    ): Promise<void> {
        if (typeof opencode.getUsageLimits !== 'function') {
            await this.safePriorityReply(telegram, state, this.lp(this.stateScope(state)).ENGINE_NOT_READY, null, 'interactive');
            return;
        }
        let info: Awaited<ReturnType<OpencodePlugin['getUsageLimits']>> = null;
        try {
            info = await opencode.getUsageLimits();
        } catch (error) {
            this.log.debug('Durevcode usage limits failed:', errorText(error));
        }
        if (!info) {
            const pack = this.lp(this.stateScope(state));
            await this.safePriorityReply(
                telegram,
                state,
                `No active ${pack.ENGINE_OPENCODE_LABEL} Console session is available for usage limits.`,
                null,
                'interactive',
            );
            return;
        }
        const planProvider = this.cachedProviderCatalog(state)
            ?.find((item) => item.id === 'opencode-go');
        const planLabel = this.cleanStampPart(planProvider?.name || '') || this.goPlanLabel();
        if (
            typeof telegram.sendRichMessage === 'function'
            && !(this.isForumLane(state) && state.threadId === null)
        ) {
            try {
                await telegram.sendRichMessage({
                    chat_id: this.chatIdOf(state),
                    message_thread_id: this.isForumLane(state) ? (state.threadId ?? undefined) : undefined,
                    rich_message: { markdown: formatUsageLimitsRich(info, planLabel) },
                    disable_notification: true,
                });
                return;
            } catch (error) {
                this.log.debug('Durevcode rich limits card failed:', errorText(error));
            }
        }
        await this.safePriorityReply(telegram, state, formatUsageLimits(info, planLabel), null, 'interactive');
    }

    private async sendUsageCard(
        telegram: TelegramBotPlugin,
        state: WatchedSession,
    ): Promise<void> {
        const en = this.lp(this.stateScope(state));
        const states = [...this.watched.values()];
        let totals: UsageAmounts = usageOf(null);
        let cost = 0;
        const engines = new Map<DurevengineKind, { label: string; sessions: number; tokens: number; cost: number }>();
        const sessions = states.map((item) => {
            const usage = this.usageTotalsOf(item);
            const itemCost = this.estimatedCostOf(item);
            totals = addUsage(totals, usage);
            cost += itemCost;
            const kind = this.engineKindOf(item);
            const label = this.enginePickerLabel(en, kind);
            const engine = engines.get(kind) ?? { label, sessions: 0, tokens: 0, cost: 0 };
            const tokens = usageTokens(usage);
            engine.sessions += 1;
            engine.tokens += tokens;
            engine.cost += itemCost;
            engines.set(kind, engine);
            return {
                title: item.appliedTopicName || item.session.title || item.session.id,
                engine: label,
                tokens,
                cost: itemCost,
                at: item.session.time_updated,
            };
        }).sort((left, right) => right.at - left.at);
        const budgetUsd = this.config.durevcode.dailyBudgetUsd;
        const text = en.usageCardText({
            watched: states.length,
            active: states.filter((item) => !item.turnComplete).length,
            tokensIn: totals.input,
            tokensOut: totals.output,
            reasoning: totals.reasoning,
            cacheRead: totals.cacheRead,
            cacheWrite: totals.cacheWrite,
            cost,
            ...(budgetUsd && budgetUsd > 0 ? { budgetUsd } : {}),
            engines: [...engines.values()],
            sessions: sessions.map((item) => ({ title: item.title, engine: item.engine, tokens: item.tokens, cost: item.cost })),
        });
        await this.safePriorityReply(telegram, state, text, null, 'interactive');
    }

    private async sendSkillsCard(
        telegram: TelegramBotPlugin,
        opencode: Partial<Pick<OpencodePlugin, 'listSkills'>>,
        state: WatchedSession,
    ): Promise<void> {
        const pack = this.lp(this.stateScope(state));
        if (typeof opencode.listSkills !== 'function') {
            await this.safePriorityReply(telegram, state, pack.ENGINE_NOT_READY, null, 'interactive');
            return;
        }
        let skills: Awaited<ReturnType<OpencodePlugin['listSkills']>> = [];
        try {
            skills = await opencode.listSkills();
        } catch (error) {
            this.log.debug('Durevcode skills list failed:', errorText(error));
        }
        if (skills.length === 0) {
            await this.safePriorityReply(telegram, state, pack.NO_SKILLS_LOADED, null, 'interactive');
            return;
        }
        const lines = skills.slice(0, 40).map((skill) => {
            const name = skill.name || skill.id;
            const description = skill.description ? ` — ${truncate(skill.description, 140)}` : '';
            return `• <b>${escapeHtml(name)}</b>${escapeHtml(description)}`;
        });
        const hidden = skills.length - lines.length;
        await this.safePriorityReply(
            telegram,
            state,
            [
                `<b>${pack.ENGINE_OPENCODE_LABEL} skills</b> (${skills.length})`,
                ...lines,
                ...(hidden > 0 ? [`… ${hidden} more`] : []),
            ].join('\n'),
            null,
            'interactive',
        );
    }

    private async resetSession(
        telegram: TelegramBotPlugin,
        opencode: Pick<OpencodePlugin, 'createSession' | 'renameSession'> & Partial<Pick<OpencodePlugin, 'interruptSession' | 'setModel' | 'setAgent' | 'deleteSession'>>,
        state: WatchedSession,
        options?: { handoff?: string; handoffFrom?: DurevengineKind; compact?: boolean },
    ): Promise<void> {
        const pack = this.lp(this.stateScope(state));
        const oldId = state.session.id;
        await opencode.interruptSession?.(oldId).catch(() => undefined);
        let created: SessionRow;
        try {
            created = await opencode.createSession(state.session.directory || this.config.durevcode.directory);
        } catch (error) {
            this.log.debug('Durevcode session reset create failed:', errorText(error));
            await this.safePriorityReply(telegram, state, this.lp(this.stateScope(state)).SESSION_RESET_CREATE_FAILED);
            return;
        }
        try {
            await opencode.renameSession(created.id, state.session.title);
        } catch (error) {
            this.log.debug('Durevcode session reset rename failed:', errorText(error));
        }
        let next: WatchedSession;
        try {
            next = await this.attachSession(
                telegram,
                created,
                state.threadId ?? undefined,
                state.laneUserId,
                state.laneChatId ?? undefined,
                false,
                state.engine,
                state.engineProvider,
            );
        } catch (error) {
            this.log.debug('Durevcode session reset attach failed:', errorText(error));
            await opencode.deleteSession?.(created.id).catch(() => undefined);
            await this.safePriorityReply(telegram, state, this.lp(this.stateScope(state)).SESSION_RESET_ATTACH_FAILED);
            return;
        }
        next.buildMode = state.buildMode;
        next.sessionAgent = state.sessionAgent;
        next.modelProviderFilter = state.modelProviderFilter;
        next.modelCardPage = 0;
        const modelTarget = this.sessionModelTarget(state.session.model);
        if (modelTarget && typeof opencode.setModel === 'function') {
            try {
                await opencode.setModel(next.session.id, {
                    id: modelTarget.id,
                    providerID: modelTarget.providerID,
                    ...(modelTarget.variant ? { variant: modelTarget.variant } : {}),
                });
            } catch (error) {
                this.log.debug('Durevcode session reset model failed:', errorText(error));
            }
        }
        if (next.sessionAgent && typeof opencode.setAgent === 'function') {
            try {
                await opencode.setAgent(next.session.id, next.sessionAgent);
            } catch (error) {
                this.log.debug('Durevcode session reset agent failed:', errorText(error));
            }
        }
        this.watched.delete(oldId);
        this.dropSessionRefs(oldId);
        delete this.persisted[oldId];
        this.markTombstoned(oldId);
        this.markRetired(oldId);
        for (const [tag, entry] of [...this.topicTags]) {
            if (entry.sessionId === oldId) {
                this.topicTags.set(tag, { ...entry, sessionId: next.session.id, at: Date.now() });
            }
        }
        for (const [chatId, boundId] of [...this.plainLanes]) {
            if (boundId === oldId) this.plainLanes.set(chatId, next.session.id);
        }
        this.watched.set(next.session.id, next);
        if (state.threadId !== null) {
            this.persistThreadBinding(next.session.id, state.threadId, state.userNamed);
            this.prunePersistedThreadRivals(next.session.id, state.threadId);
        }
        if (options?.handoff) {
            next.engineHandoff = options.handoff;
            next.engineHandoffFrom = options.handoffFrom ?? this.engineKindOf(state);
            const entry = this.persisted[next.session.id];
            if (entry) {
                entry.handoff = options.handoff;
                entry.handoffFrom = next.engineHandoffFrom;
            }
        }
        this.savePersisted();
        await this.safePriorityReply(
            telegram,
            state,
            options?.compact
                ? pack.compactDone(pack.sessionTagOf(next.session.id))
                : `Session reset. New session: <code>${escapeHtml(pack.sessionTagOf(next.session.id))}</code>`,
        );
    }

    private async handleCompactCommand(
        telegram: TelegramBotPlugin,
        opencode: Pick<OpencodePlugin, 'createSession' | 'renameSession'> & Partial<Pick<OpencodePlugin, 'interruptSession' | 'setModel' | 'setAgent' | 'deleteSession' | 'readEvents'>>,
        state: WatchedSession,
    ): Promise<void> {
        const pack = this.lp(this.stateScope(state));
        const kind = this.engineKindOf(state);
        const summary = await this.collectEngineHandoff(opencode, state.session.id, kind, true);
        if (!summary) {
            await this.safePriorityReply(telegram, state, pack.COMPACT_NOTHING);
            return;
        }
        await this.resetSession(telegram, opencode, state, { handoff: summary, handoffFrom: kind, compact: true });
    }

    private async handlePresetCommand(
        telegram: TelegramBotPlugin,
        opencode: Partial<Pick<OpencodePlugin, 'setModel' | 'setAgent'>>,
        state: WatchedSession,
        text: string,
    ): Promise<void> {
        const en = this.lp(this.stateScope(state));
        const parts = text.trim().split(/\s+/).slice(1);
        const action = (parts[0] || 'list').toLowerCase();
        const scope = this.stateScope(state);
        const presets = this.modelPresets[scope] ?? {};
        if (action === 'list' || parts.length === 0) {
            const names = Object.keys(presets).sort();
            await this.safePriorityReply(telegram, state, names.length > 0 ? en.presetListText(names) : en.PRESET_NONE);
            return;
        }
        if (action === 'save') {
            const name = (parts[1] || '').trim().toLowerCase();
            if (!/^[a-z0-9_-]{1,24}$/.test(name)) {
                await this.safePriorityReply(telegram, state, en.PRESET_USAGE);
                return;
            }
            const model = state.session.model;
            if (!modelRef(model).id) {
                await this.safePriorityReply(telegram, state, en.PRESET_NO_MODEL);
                return;
            }
            const bucket = this.modelPresets[scope] ?? (this.modelPresets[scope] = {});
            if (Object.keys(bucket).length >= 20 && !bucket[name]) {
                await this.safePriorityReply(telegram, state, en.PRESET_USAGE);
                return;
            }
            bucket[name] = {
                model,
                buildMode: state.buildMode,
                ...(state.sessionAgent ? { agent: state.sessionAgent } : {}),
            };
            this.savePersisted();
            await this.safePriorityReply(telegram, state, en.presetSaved(name, displayModel(model)));
            return;
        }
        const name = action;
        const preset = presets[name];
        if (!preset) {
            await this.safePriorityReply(telegram, state, en.presetMissing(name));
            return;
        }
        const target = this.sessionModelTarget(preset.model);
        if (target && typeof opencode.setModel === 'function') {
            try {
                const switched = await opencode.setModel(state.session.id, {
                    id: target.id,
                    providerID: target.providerID,
                    ...(target.variant ? { variant: target.variant } : {}),
                });
                if (!switched) {
                    await this.safePriorityReply(telegram, state, en.OUTDATED_ASK_AGAIN);
                    return;
                }
            } catch (error) {
                if (isRateLimitError(error)) {
                    this.absorbRateLimit('model-switch', error, 'preset apply', state.session.id);
                    return;
                }
                this.log.debug('Durevcode preset model apply failed:', errorText(error));
                await this.safePriorityReply(telegram, state, en.MODEL_SWITCH_FAILED);
                return;
            }
        }
        state.session = { ...state.session, model: preset.model };
        state.buildMode = preset.buildMode;
        if (preset.agent && typeof opencode.setAgent === 'function') {
            try {
                await opencode.setAgent(state.session.id, preset.agent);
            } catch (error) {
                this.log.debug('Durevcode preset agent apply failed:', errorText(error));
            }
            state.sessionAgent = preset.agent;
        }
        state.limitChecked = false;
        this.rememberStampState(state);
        this.savePersisted();
        await this.safePriorityReply(telegram, state, en.presetApplied(name, displayModel(preset.model)));
    }

    private async switchProvider(
        telegram: TelegramBotPlugin,
        query: CallbackQuery,
        target: DurevengineProvider,
    ): Promise<void> {
        const pack = this.lp(this.queryScope(query));
        await this.ackCallback(telegram, query, 'provider');
        const state = this.callbackTarget(query, true);
        if (!state) return;
        if (this.engineKindOf(state) !== 'durevengine') {
            await this.safePriorityReply(telegram, state, pack.PROVIDER_OPENCODE_HINT);
            return;
        }
        const messageId = query.message?.message_id;
        if (this.engineProviderKind() === target) {
            await this.safePriorityReply(telegram, state, pack.PROVIDER_ALREADY_ACTIVE);
            return;
        }
        if (!this.providerPluginReady(target)) {
            await this.safePriorityReply(telegram, state, pack.ENGINE_NOT_READY);
            return;
        }
        const label = this.providerLabel(pack, target);
        try {
            await this.activateEngine('durevengine', target);
            for (const st of this.watched.values()) {
                if (st.engine === 'durevengine') st.engineProvider = target;
            }
            for (const entry of Object.values(this.persisted)) {
                if (entry.engine === 'durevengine') {
                    entry.engineProvider = target;
                    entry.engineKey = this.engineKeyOf('durevengine', target);
                }
            }
            state.modelProviderFilter = undefined;
            state.modelCardPage = 0;
            this.savePersisted();
            await this.safePriorityReply(telegram, state, pack.providerSwitched(label));
            if (typeof messageId === 'number') {
                await this.editEngineTextCard(
                    telegram,
                    this.chatIdOf(state),
                    messageId,
                    this.engineCardText(pack, state),
                    this.providerMarkup(pack, DUREVENGINE_PROVIDERS, state),
                    state,
                );
            }
        } catch (error) {
            this.log.error('Durevcode provider switch failed:', errorText(error));
            await this.safePriorityReply(telegram, state, pack.PROVIDER_SWITCH_FAILED);
        }
    }

    private async setupBotCommands(telegram: TelegramBotPlugin): Promise<void> {
        const pack = this.lp('');
        const commands: BotCommand[] = [
            { command: 'stop', description: pack.CMD_DESC_STOP },
            { command: 'status', description: pack.CMD_DESC_STATUS },
            { command: 'engine', description: pack.CMD_DESC_ENGINE },
            { command: 'providers', description: pack.CMD_DESC_PROVIDERS },
            { command: 'limits', description: `Show active ${pack.ENGINE_OPENCODE_LABEL} Go limits` },
            { command: 'usage', description: pack.CMD_DESC_USAGE },
            { command: 'skills', description: 'List skills loaded from .opencode' },
            { command: 'reset', description: 'Start a fresh session in this topic' },
            { command: 'compact', description: pack.CMD_DESC_COMPACT },
            { command: 'preset', description: pack.CMD_DESC_PRESET },
            { command: 'mode', description: pack.CMD_DESC_MODE },
            { command: 'models', description: pack.CMD_DESC_MODELS },
            { command: 'settings', description: pack.CMD_DESC_SETTINGS },
            { command: 'langs', description: pack.CMD_DESC_LANGS },
            { command: 'subagent', description: pack.CMD_DESC_SUBAGENT },
            { command: 'subagents', description: pack.CMD_DESC_SUBAGENTS },
            { command: 'sessions', description: pack.CMD_DESC_SESSIONS },
            { command: 'handoff', description: pack.CMD_DESC_HANDOFF },
            { command: 'doctor', description: pack.CMD_DESC_DOCTOR },
            { command: 'help', description: pack.CMD_DESC_HELP },
        ];
        try {
            await telegram.setMyCommands({ commands });
            const chats = [this.config.durevcode.chatId];
            const botChatId = this.config.durevcode.botChatId;
            if (botChatId !== undefined && botChatId !== this.config.durevcode.chatId) chats.push(botChatId);
            let scoped = 0;
            for (const chatId of chats) {
                try {
                    await telegram.setMyCommands({ commands, scope: { type: 'chat', chat_id: chatId } });
                    scoped += 1;
                } catch (error) {
                    this.log.warn(`Durevcode bot menu chat scope failed (chat=${chatId}): ${errorText(error)}.`);
                }
            }
            this.log.info(`Durevcode bot menu: ${commands.length} commands registered (default + ${scoped} chat scopes)`);
        } catch (error) {
            this.log.warn(`Durevcode bot menu registration failed: ${errorText(error)}.`);
        }
    }

    protected async onStart(): Promise<void> {
        this.log.info('Starting durevcode agent...');
        this.agentStopping = false;

        this.loadEngineSelection();
        await this.initializeEngines();
        const engine = this.engine();
        await this.waitForOpencode(engine);
        if (this.activeEngine === 'opencode') {
            this.log.info(`Durevcode opencode source: ${opencodeSourceDisplay(this.config.opencode.baseUrl)}`);
        } else if (this.activeEngine === 'claudecode') {
            this.log.info(`Durevcode engine: claudecode; bin: ${this.claudeCodeConfig().binPath}`);
        } else if (this.activeEngine === 'dseek') {
            const plugin = this.engineOrNull({ engine: 'dseek' }) as unknown as { resolvedBinPath?: () => string } | null;
            this.log.info(`Durevcode engine: dseek; bin: ${plugin?.resolvedBinPath?.() ?? this.dseekConfig().binPath}`);
        } else if (this.activeEngine === 'codex') {
            const plugin = this.engineOrNull({ engine: 'codex' }) as unknown as { resolvedBinPath?: () => string } | null;
            this.log.info(`Durevcode engine: codex; bin: ${plugin?.resolvedBinPath?.() ?? this.codexConfig().binPath}`);
        } else {
            this.log.info(`Durevcode engine: durevengine; provider: ${this.engineProviderKind()}`);
        }

        if (!this.isPluginActive(PLUGIN_NAMES.TELEGRAM)) {
            await this.activatePlugin(PLUGIN_NAMES.TELEGRAM, this.config.telegram);
        }
        const telegram = this.getPlugin<TelegramBotPlugin>(PLUGIN_NAMES.TELEGRAM);
        if (!telegram) {
            throw new Error('Telegram Bot plugin is not available');
        }
        await this.waitForTelegram(telegram);
        const me = await telegram.getMe();
        this.log.info(`Durevcode bot: @${me.username ?? me.id}`);
        await this.setupBotCommands(telegram);

        if (this.config.whisper?.enabled === true && !this.isPluginActive(PLUGIN_NAMES.WHISPER)) {
            await this.activatePlugin(PLUGIN_NAMES.WHISPER, this.config.whisper);
            this.log.info('Durevcode whisper: voice transcription enabled');
        }
        this.applyChatModeConfig();
        this.loadPersisted();
        this.applySettingsOverrides();
        await this.prefetchEngineSessionLists();
        await this.syncSessions();
        const demanded = this.explicitSessionIds();
        if (demanded.length > 0 && this.watched.size === 0) {
            throw new Error(`None of the requested sessions found: ${demanded.join(', ')}`);
        }
        this.runtimeStarted = true;
        this.inboundSub = telegram.onMessage((message) => {
            const activeEngine = this.engineOrNull();
            if (!activeEngine) return;
            void this.queueInbound(telegram, activeEngine, message);
        });
        this.callbackSub = telegram.onCallbackQuery((query) => {
            if (this.agentStopping) return;
            const activeEngine = this.engineOrNull();
            if (!activeEngine) return;
            const task = this.handleCallback(telegram, activeEngine, query)
                .catch((error) => this.log.error('Durevcode callback failed:', error));
            this.callbackInFlight.add(task);
            void task.then(
                () => this.callbackInFlight.delete(task),
                () => this.callbackInFlight.delete(task),
            );
        });
        this.pollSub = telegram.onPoll((poll) => this.handlePollCount(poll));
        this.pollAnswerSub = telegram.onPollAnswer((answer) => {
            if (this.agentStopping) return;
            const task = this.handlePollAnswer(answer).catch((error) => this.log.error('Durevcode poll answer failed:', error));
            this.pollAnswerInFlight.add(task);
            void task.then(
                () => this.pollAnswerInFlight.delete(task),
                () => this.pollAnswerInFlight.delete(task),
            );
        });
        this.bindEngineEvents();

        this.pollTimer = setInterval(() => {
            void this.pollSchedule().catch((error) => this.log.error('Durevcode poll failed:', error));
        }, this.config.durevcode.pollMs);
        this.typingTimer = setInterval(() => {
            void this.typingTick().catch((error) => this.log.error('Durevcode typing tick failed:', error));
        }, TYPING_TICK_MS);
        await this.pollTick();
        this.reportStartupDoctor();

        const maxSessions = this.config.durevcode.maxSessions;
        this.log.info(
            `Durevcode watching ${this.watched.size} session(s) (limit ${maxSessions}; deleted sessions are skipped).`,
        );
    }

    private async drainInFlight(ms: number): Promise<void> {
        const deadline = Date.now() + ms;
        const activeTicks = () => [...this.sessionTicks].some((id) => {
            const startedAt = this.sessionTickAt.get(id);
            return startedAt !== undefined && Date.now() - startedAt < 30000;
        });
        while ((this.pollInFlight || this.typingTickBusy || activeTicks()) && Date.now() < deadline) {
            await new Promise<void>((resolve) => {
                const timer = setTimeout(resolve, 50);
                timer.unref?.();
            });
        }
        const pending: Array<Promise<unknown>> = [
            ...this.inboundChains.values(),
            ...this.callbackInFlight,
            ...this.serverEventInFlight,
            ...this.pollAnswerInFlight,
            ...this.engineSwitchChains.values(),
            ...this.backgroundTasks,
        ];
        await Promise.race([
            Promise.allSettled(pending).then(() => undefined),
            new Promise<void>((resolve) => {
                const timer = setTimeout(resolve, Math.max(0, deadline - Date.now()));
                timer.unref?.();
            }),
        ]);
    }

    protected async onStop(): Promise<void> {
        this.log.info('Stopping durevcode agent...');
        this.agentStopping = true;
        this.runtimeStarted = false;
        await this.drainInFlight(5000);
        if (this.persistedSaveTimer !== null) {
            clearTimeout(this.persistedSaveTimer);
            this.persistedSaveTimer = null;
        }
        this.savePersisted();
        await this.flushPersisted();
        if (this.typingTimer) {
            clearInterval(this.typingTimer);
            this.typingTimer = null;
        }
        if (this.pollTimer) {
            clearInterval(this.pollTimer);
            this.pollTimer = null;
        }
        this.watched.clear();
        this.inboundChains.clear();
        this.inboundEnqueues.clear();
        this.callbackInFlight.clear();
        this.serverEventInFlight.clear();
        this.pollAnswerInFlight.clear();
        this.promptLane.clear();
        this.promptTracking.clear();
        this.contendedRuns = [];
        this.subagentMessages.clear();
        this.benchProgressLeases.clear();
        this.lastSessionAgents.clear();
        this.lastTasks.clear();
        this.lastVoiceStats.clear();
        this.abandonedTools.clear();
        this.managedSubagents.clear();
        this.seenInbound.clear();
        this.seenCallbacks.clear();
        this.topicTags.clear();
        this.tombstonedSessions.clear();
        this.retiredSessions.clear();
        this.plainLanes.clear();
        this.settingsOverrides = {};
        this.settingsScopes = {};
        this.topicEngineMarks.clear();
        this.topicProbedAt.clear();
        this.threadRetryAt.clear();
        this.missingTopicUntil.clear();
        this.rejectedTopicIcons.clear();
        this.closedWarnedAt.clear();
        this.deadStrikes.clear();
        this.goneStrikes.clear();
        this.whipDebugAt.clear();
        this.submittedPrompts = [];
        this.partialSends.clear();
        this.thoughtArchives.clear();
        this.thoughtDocBusy.clear();
        this.memberGrant.clear();
        this.adminGrant.clear();
        this.engineSwitchActive.clear();
        this.modelCatalogCache.clear();
        this.modelCatalogInFlight.clear();
        this.providerCatalogCache.clear();
        this.providerCatalogInFlight.clear();
        this.sessionListCache = new WeakMap();
        this.sessionListInFlight = new WeakMap();
        this.enginePluginKeys = new WeakMap();
        this.eventAttribution = new WeakMap();
        this.stampModelByEngine.clear();
        this.lastStampModel = '';
        this.lastStampProvider = '';
        for (const timer of this.engineSwitchIndicatorTimers.values()) clearTimeout(timer);
        this.engineSwitchIndicatorTimers.clear();
        this.engineSwitchTargets.clear();
        this.engineSwitchChains.clear();
        this.permReplies.clear();
        this.questReplies.clear();
        this.questPicks.clear();
        this.questPolls.clear();
        this.creatingThreads.clear();
        this.resolvingQuestions.clear();
        for (const renderTimer of this.thinkingRenderTimers.values()) clearTimeout(renderTimer);
        this.thinkingRenderTimers.clear();
        for (const retryTimer of this.thoughtPaintRetryTimers.values()) clearTimeout(retryTimer);
        this.thoughtPaintRetryTimers.clear();
        for (const retryTimer of this.thoughtRetryTimers) clearTimeout(retryTimer);
        this.thoughtRetryTimers.clear();
        for (const telegram of [...this.decoratedTelegram]) {
            const originals = this.telegramOriginals.get(telegram);
            if (!originals) continue;
            telegram.sendMessage = originals.sendMessage;
            telegram.editMessageText = originals.editMessageText;
            telegram.editMessageReplyMarkup = originals.editMessageReplyMarkup;
            telegram.pinChatMessage = originals.pinChatMessage;
            if (originals.editForumTopic) telegram.editForumTopic = originals.editForumTopic;
            this.telegramOriginals.delete(telegram);
        }
        this.decoratedTelegram.clear();
        this.sessionTicks.clear();
        this.sessionTickLive.clear();
        this.sessionTickStuck.clear();
        this.sessionTickAt.clear();
        this.sessionTickSeq.clear();
        this.pollRuns = 0;
        this.pollInFlight = false;
        this.pollLastAt = 0;
        this.pollLastMs = 0;
        this.pollLastSessions = 0;
        this.maintenanceInFlight.clear();
        this.backgroundTasks.clear();
        this.serverEventChains.clear();
        for (const timer of this.wakeTimers.values()) clearTimeout(timer);
        this.wakeTimers.clear();
        for (const timer of this.liveWakeTimers.values()) clearTimeout(timer);
        this.liveWakeTimers.clear();
        for (const timer of this.reconcileTimers.values()) clearTimeout(timer);
        this.reconcileTimers.clear();
        this.pollDurations = [];
        this.pollErrorCount = 0;
        this.engineHealth.clear();
        if (this.inboundSub) {
            const telegram = this.getPlugin<TelegramBotPlugin>(PLUGIN_NAMES.TELEGRAM);
            if (telegram) telegram.offUpdate(this.inboundSub);
            this.inboundSub = null;
        }
        if (this.callbackSub) {
            const telegram = this.getPlugin<TelegramBotPlugin>(PLUGIN_NAMES.TELEGRAM);
            if (telegram) telegram.offUpdate(this.callbackSub);
            this.callbackSub = null;
        }
        if (this.pollSub) {
            const telegram = this.getPlugin<TelegramBotPlugin>(PLUGIN_NAMES.TELEGRAM);
            if (telegram) telegram.offUpdate(this.pollSub);
            this.pollSub = null;
        }
        if (this.pollAnswerSub) {
            const telegram = this.getPlugin<TelegramBotPlugin>(PLUGIN_NAMES.TELEGRAM);
            if (telegram) telegram.offUpdate(this.pollAnswerSub);
            this.pollAnswerSub = null;
        }
        for (const unsub of this.eventUnsubs) unsub();
        this.eventUnsubs = [];
        this.eventSources.clear();
        if (this.isPluginActive(PLUGIN_NAMES.TELEGRAM)) {
            await this.deactivatePlugin(PLUGIN_NAMES.TELEGRAM);
        }
        if (this.isPluginActive(PLUGIN_NAMES.OPENCODE)) {
            await this.deactivatePlugin(PLUGIN_NAMES.OPENCODE);
        }
        if (this.isPluginActive(PLUGIN_NAMES.MODELSDEV)) {
            await this.deactivatePlugin(PLUGIN_NAMES.MODELSDEV);
        }
        if (this.isPluginActive(PLUGIN_NAMES.DUREVENGINE)) {
            await this.deactivatePlugin(PLUGIN_NAMES.DUREVENGINE);
        }
        if (this.isPluginActive(PLUGIN_NAMES.DSEEK)) {
            await this.deactivatePlugin(PLUGIN_NAMES.DSEEK);
        }
        if (this.isPluginActive(PLUGIN_NAMES.CODEX)) {
            await this.deactivatePlugin(PLUGIN_NAMES.CODEX);
        }
        this.log.info('durevcode stopped');
    }

    private async waitForOpencode(opencode: OpencodePlugin): Promise<void> {
        const maxAttempts = 10;
        let lastError: unknown = null;
        try {
            await opencode.ensureServer();
        } catch {
        }
        for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
            try {
                await opencode.health();
                this.engineHealth.set('opencode', { ok: true, at: Date.now(), error: null });
                return;
            } catch (error) {
                lastError = error;
                this.engineHealth.set('opencode', {
                    ok: false,
                    at: Date.now(),
                    error: error instanceof Error ? error.message : String(error),
                });
                this.log.info(`opencode server not ready, attempt ${attempt}/${maxAttempts}`);
            }
            if (attempt < maxAttempts) {
                await new Promise((resolve) => setTimeout(resolve, 2000));
            }
        }
        const detail = lastError instanceof Error ? `: ${lastError.message}` : '';
        throw new Error(
            `opencode server not ready after ${maxAttempts} attempts${detail}. ` +
                'Start it with: opencode serve --port 4096',
        );
    }

    private async waitForTelegram(telegram: TelegramBotPlugin): Promise<void> {
        const maxAttempts = 10;
        let lastError: unknown = null;
        for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
            try {
                await telegram.waitForReady(5000);
                return;
            } catch (error) {
                lastError = error;
            }
            try {
                const me = await telegram.getMe();
                if (me) return;
            } catch (error) {
                lastError = error;
                this.log.info(`Telegram bot not ready, attempt ${attempt}/${maxAttempts}`);
            }
            if (attempt < maxAttempts) {
                await new Promise((resolve) => setTimeout(resolve, 2000));
            }
        }
        const detail = lastError instanceof Error ? `: ${lastError.message}` : '';
        throw new Error(
            `Telegram Bot plugin not ready after ${maxAttempts} attempts${detail}. ` +
                'Check TELEGRAM_BOT_API_TOKEN with: curl https://api.telegram.org/bot<token>/getMe',
        );
    }

    private loadPersisted(): void {
        this.persisted = {};
        try {
            if (!existsSync(this.config.durevcode.statePath)) return;
            const parsed: unknown = JSON.parse(readFileSync(this.config.durevcode.statePath, 'utf8'));
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
            const rawHandoffEnabled = (parsed as Record<string, unknown>).engineHandoffEnabled;
            if (typeof rawHandoffEnabled === 'boolean' && this.config.durevcode.engineHandoff !== false) {
                this.engineHandoffEnabled = rawHandoffEnabled;
            }
            const rawPickFloor = (parsed as Record<string, unknown>).enginePickFloorAt;
            const storedPickFloor =
                typeof rawPickFloor === 'number' && Number.isFinite(rawPickFloor) && rawPickFloor > 0
                    ? rawPickFloor
                    : null;
            if (storedPickFloor !== null) this.enginePickFloorAt = storedPickFloor;
            const rawStampModels = (parsed as Record<string, unknown>).stampModels;
            if (rawStampModels && typeof rawStampModels === 'object' && !Array.isArray(rawStampModels)) {
                for (const [kind, model] of Object.entries(rawStampModels as Record<string, unknown>)) {
                    if (!isEngineKind(kind)) continue;
                    if (typeof model !== 'string' || model.length === 0) continue;
                    this.stampModelByEngine.set(kind, model.slice(0, 120));
                }
            }
            this.lastStampModel = this.stampModelByEngine.get(this.activeEngine) ?? '';
            const rawSeen = (parsed as Record<string, unknown>).seenInbound;
            if (Array.isArray(rawSeen)) {
                for (const key of rawSeen.slice(-MAX_SEEN_INBOUND)) {
                    if (typeof key === 'string' && key.length > 0) this.seenInbound.add(key);
                }
            }
            const rawSeenCallbacks = (parsed as Record<string, unknown>).seenCallbacks;
            if (Array.isArray(rawSeenCallbacks)) {
                for (const key of rawSeenCallbacks.slice(-MAX_SEEN_INBOUND)) {
                    if (typeof key === 'string' && key.length > 0) this.seenCallbacks.add(key);
                }
            }
            const rawManaged = (parsed as Record<string, unknown>).managedSubagents;
            if (Array.isArray(rawManaged)) {
                for (const id of rawManaged.slice(-MANAGED_SUBAGENT_CAP)) {
                    if (typeof id === 'string' && id.length > 0) this.managedSubagents.add(id);
                }
            }
            const rawSettings = (parsed as Record<string, unknown>).settings;
            if (rawSettings && typeof rawSettings === 'object' && !Array.isArray(rawSettings)) {
                const legacy = sanitizeSettings(rawSettings as Record<string, unknown>);
                const botScope = this.scopeKeyOf(this.config.durevcode.botChatId ?? this.config.durevcode.chatId, null);
                for (const [key, value] of Object.entries(legacy)) {
                    if (SETTING_GLOBAL_KEYS.has(key)) {
                        this.settingsOverrides[key] = value;
                    } else {
                        const scoped = this.settingsScopes[botScope] ?? (this.settingsScopes[botScope] = {});
                        scoped[key] = value;
                    }
                }
            }
            const rawSettingsScopes = (parsed as Record<string, unknown>).settingsScopes;
            if (rawSettingsScopes && typeof rawSettingsScopes === 'object' && !Array.isArray(rawSettingsScopes)) {
                for (const [scope, record] of Object.entries(rawSettingsScopes as Record<string, unknown>)) {
                    if (record && typeof record === 'object' && !Array.isArray(record)) {
                        this.settingsScopes[scope] = sanitizeSettings(record as Record<string, unknown>);
                    }
                }
            }
            const rawPresets = (parsed as Record<string, unknown>).presets;
            if (rawPresets && typeof rawPresets === 'object' && !Array.isArray(rawPresets)) {
                const cleanPresets: Record<string, Record<string, { model: string; buildMode: boolean; agent?: string }>> = {};
                for (const [scope, bucket] of Object.entries(rawPresets as Record<string, unknown>)) {
                    if (!bucket || typeof bucket !== 'object' || Array.isArray(bucket)) continue;
                    const entries: Record<string, { model: string; buildMode: boolean; agent?: string }> = {};
                    for (const [name, value] of Object.entries(bucket as Record<string, unknown>)) {
                        if (!/^[a-z0-9_-]{1,24}$/.test(name)) continue;
                        const record = value && typeof value === 'object' && !Array.isArray(value)
                            ? value as Record<string, unknown>
                            : {};
                        if (typeof record.model !== 'string' || !record.model.trim()) continue;
                        entries[name] = {
                            model: record.model.slice(0, 500),
                            buildMode: record.buildMode !== false,
                            ...(typeof record.agent === 'string' && record.agent ? { agent: record.agent.slice(0, 100) } : {}),
                        };
                    }
                    if (Object.keys(entries).length > 0) cleanPresets[scope] = entries;
                }
                this.modelPresets = cleanPresets;
            }
            const rawPlainLanes = (parsed as Record<string, unknown>).plainLanes;
            if (this.plainLanes.size === 0 && rawPlainLanes && typeof rawPlainLanes === 'object' && !Array.isArray(rawPlainLanes)) {
                for (const [key, sessionId] of Object.entries(rawPlainLanes as Record<string, unknown>)) {
                    const chatId = Number.parseInt(key, 10);
                    if (
                        Number.isFinite(chatId) &&
                        typeof sessionId === 'string' &&
                        /^[A-Za-z0-9._-]{1,200}$/.test(sessionId)
                    ) {
                        this.plainLanes.set(chatId, sessionId);
                    }
                }
            }
            const rawPlainLanesLegacy = (parsed as Record<string, unknown>).plainLane;
            if (this.plainLanes.size === 0 && rawPlainLanesLegacy && typeof rawPlainLanesLegacy === 'object' && !Array.isArray(rawPlainLanesLegacy)) {
                const lane = rawPlainLanesLegacy as Record<string, unknown>;
                const chatId = typeof lane.chatId === 'number' && Number.isFinite(lane.chatId) ? lane.chatId : null;
                const sessionId = typeof lane.sessionId === 'string' && /^[A-Za-z0-9._-]{1,200}$/.test(lane.sessionId)
                    ? lane.sessionId
                    : null;
                if (chatId !== null && sessionId !== null) this.plainLanes.set(chatId, sessionId);
            }
            if (this.plainLanes.has(this.config.durevcode.chatId) && this.config.durevcode.botEnabled !== false) {
                this.plainChatMode = true;
                this.threadsEnabled = false;
            }
            const sessions = (parsed as Record<string, unknown>).sessions;
            if (!sessions || typeof sessions !== 'object' || Array.isArray(sessions)) return;
            for (const [id, entry] of Object.entries(sessions as Record<string, unknown>)) {
                if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
                const record = entry as Record<string, unknown>;
                const threadId = typeof record.threadId === 'number' ? record.threadId : null;
                const contextMessageId =
                    typeof record.contextMessageId === 'number' ? record.contextMessageId : null;
                const pinnedThreadId =
                    typeof record.pinnedThreadId === 'number' ? record.pinnedThreadId : null;
                if (
                    threadId === null
                    && contextMessageId === null
                    && this.plainLaneChatOfSession(id) === null
                ) continue;
                let cursor: Record<string, number> | undefined;
                const rawCursor = record.knownParts;
                if (rawCursor && typeof rawCursor === 'object' && !Array.isArray(rawCursor)) {
                    const valid = Object.entries(rawCursor as Record<string, unknown>).filter(
                        (entry): entry is [string, number] =>
                            typeof entry[1] === 'number' && Number.isFinite(entry[1]),
                    );
                    if (valid.length > 0) cursor = Object.fromEntries(valid.slice(-PERSISTED_CURSOR_CAP));
                }
                let sigs: Record<string, string> | undefined;
                const rawSigs = record.knownEventSig;
                if (rawSigs && typeof rawSigs === 'object' && !Array.isArray(rawSigs)) {
                    const valid = Object.entries(rawSigs as Record<string, unknown>).filter(
                        (entry): entry is [string, string] =>
                            typeof entry[1] === 'string' && entry[1].length > 0 && entry[1].length <= 2000,
                    );
                    if (valid.length > 0) {
                        sigs = Object.fromEntries(
                            valid.slice(-PERSISTED_CURSOR_CAP).map(([key, sig]) => [key, normalizeEventSignature(sig)]),
                        );
                    }
                }
                const rawPending = record.pending;
                let pending: StoredPendingPart[] | undefined;
                if (Array.isArray(rawPending)) {
                    const valid: StoredPendingPart[] = [];
                    for (const pair of (rawPending as unknown[]).slice(-PENDING_PERSIST_CAP)) {
                        if (!pair || typeof pair !== 'object') continue;
                        const rec = pair as Record<string, unknown>;
                        if (typeof rec.key !== 'string' || rec.key.length === 0) continue;
                        const event = rec.event;
                        if (!isStoredRadarEvent(event)) continue;
                        valid.push({ key: rec.key, event });
                    }
                    if (valid.length > 0) pending = valid;
                }
                const rawDelivered = record.delivered;
                let delivered: StoredDeliveredPart[] | undefined;
                if (Array.isArray(rawDelivered)) {
                    const validDelivered: StoredDeliveredPart[] = [];
                    for (const entry of (rawDelivered as unknown[]).slice(-DELIVERED_KEYS_CAP)) {
                        if (!entry || typeof entry !== 'object') continue;
                        const rec = entry as Record<string, unknown>;
                        if (typeof rec.key !== 'string' || rec.key.length === 0) continue;
                        if (typeof rec.at !== 'number' || !Number.isFinite(rec.at) || rec.at <= 0) continue;
                        validDelivered.push({ key: rec.key, at: rec.at });
                    }
                    if (validDelivered.length > 0) delivered = validDelivered;
                }
                const rawPartials = record.partials;
                let partials: StoredPartialSend[] | undefined;
                if (Array.isArray(rawPartials)) {
                    const validPartials: StoredPartialSend[] = [];
                    for (const entry of (rawPartials as unknown[]).slice(-PARTIALS_PERSIST_CAP)) {
                        if (!entry || typeof entry !== 'object') continue;
                        const rec = entry as Record<string, unknown>;
                        if (typeof rec.sig !== 'string' || rec.sig.length === 0) continue;
                        if (
                            typeof rec.firstId !== 'number' || !Number.isFinite(rec.firstId) ||
                            typeof rec.delivered !== 'number' || !Number.isFinite(rec.delivered) ||
                            typeof rec.total !== 'number' || !Number.isFinite(rec.total) ||
                            typeof rec.at !== 'number' || !Number.isFinite(rec.at)
                        ) continue;
                        validPartials.push({ sig: rec.sig, firstId: rec.firstId, delivered: rec.delivered, total: rec.total, at: rec.at });
                    }
                    if (validPartials.length > 0) partials = validPartials;
                }
                let promptQueue: string[] | undefined;
                const rawPromptQueue = record.promptQueue;
                if (Array.isArray(rawPromptQueue)) {
                    const valid = (rawPromptQueue as unknown[])
                        .slice(-MAX_QUEUED_PROMPTS)
                        .filter((text): text is string => typeof text === 'string' && text.trim().length > 0)
                        .map((text) => text.slice(0, PERSISTED_PROMPT_CAP));
                    if (valid.length > 0) promptQueue = valid;
                }
                let promptQueueAt: number[] | undefined;
                let promptQueueKeys: string[] | undefined;
                if (promptQueue) {
                    const rawPromptQueueAt = record.promptQueueAt;
                    if (Array.isArray(rawPromptQueueAt)) {
                        const valid = (rawPromptQueueAt as unknown[])
                            .slice(0, promptQueue.length)
                            .map((at) => (typeof at === 'number' && Number.isFinite(at) && at > 0 ? at : 0));
                        while (valid.length < promptQueue.length) valid.push(0);
                        if (valid.some((at) => at > 0)) promptQueueAt = valid;
                    }
                    const rawPromptQueueKeys = record.promptQueueKeys;
                    if (Array.isArray(rawPromptQueueKeys)) {
                        const valid = (rawPromptQueueKeys as unknown[])
                            .slice(0, promptQueue.length)
                            .map((key) => (typeof key === 'string' ? key.slice(0, 32) : ''));
                        while (valid.length < promptQueue.length) valid.push('');
                        if (valid.some((key) => key !== '')) promptQueueKeys = valid;
                    }
                }
                let promptLane: PersistedSession['promptLane'] | undefined;
                const rawPromptLane = record.promptLane;
                if (promptQueue && Array.isArray(rawPromptLane)) {
                    const valid: NonNullable<PersistedSession['promptLane']> = [];
                    for (const entry of (rawPromptLane as unknown[]).slice(-MAX_QUEUED_PROMPTS)) {
                        if (!entry || typeof entry !== 'object') continue;
                        const rec = entry as Record<string, unknown>;
                        const replyTo = typeof rec.replyTo === 'number' && Number.isFinite(rec.replyTo) ? rec.replyTo : null;
                        const mention = typeof rec.mention === 'string' ? rec.mention.slice(0, 100) : '';
                        const uid = typeof rec.uid === 'number' && Number.isFinite(rec.uid) ? rec.uid : undefined;
                        const chatId = typeof rec.chatId === 'number' && Number.isFinite(rec.chatId) ? rec.chatId : undefined;
                        valid.push({
                            replyTo,
                            mention,
                            ...(uid !== undefined ? { uid } : {}),
                            ...(chatId !== undefined ? { chatId } : {}),
                        });
                    }
                    if (valid.length > 0) promptLane = valid;
                }
                const rawQuestMsgs = record.questMsgs;
                let questRefs: Array<{ msgId: number; reqId: string; questions?: string[]; pollId?: string; pollLabels?: string[]; finToken?: string; pollMultiple?: boolean; authorUid?: number; votersTracked?: boolean; voters?: Array<[number, number[]]>; votes?: number[] }> | undefined;
                if (Array.isArray(rawQuestMsgs)) {
                    const validQuests: Array<{ msgId: number; reqId: string; questions?: string[]; pollId?: string; pollLabels?: string[]; finToken?: string; pollMultiple?: boolean; authorUid?: number; votersTracked?: boolean; voters?: Array<[number, number[]]>; votes?: number[] }> = [];
                    for (const entry of (rawQuestMsgs as unknown[]).slice(-8)) {
                        if (!entry || typeof entry !== 'object') continue;
                        const rec = entry as Record<string, unknown>;
                        if (typeof rec.msgId !== 'number' || !Number.isFinite(rec.msgId) || rec.msgId <= 0) continue;
                        if (typeof rec.reqId !== 'string' || rec.reqId.length === 0) continue;
                        const questions = Array.isArray(rec.questions)
                            ? (rec.questions as unknown[]).slice(0, 8).filter((q): q is string => typeof q === 'string').map((q) => q.slice(0, PERSISTED_QUESTION_TEXT_CAP))
                            : undefined;
                        const pollId = typeof rec.pollId === 'string' && rec.pollId.length > 0 ? rec.pollId : undefined;
                        const pollLabels = pollId !== undefined && Array.isArray(rec.pollLabels)
                            ? (rec.pollLabels as unknown[]).slice(0, POLL_OPTIONS_MAX).filter((l): l is string => typeof l === 'string' && l.length > 0).map((l) => l.slice(0, POLL_OPTION_CHARS))
                            : undefined;
                        const finToken = pollId !== undefined && typeof rec.finToken === 'string' && rec.finToken.length > 0 ? rec.finToken : undefined;
                        const pollMultiple = pollId !== undefined && rec.pollMultiple === true ? true : undefined;
                        const authorUid = typeof rec.authorUid === 'number' && Number.isFinite(rec.authorUid) && rec.authorUid > 0 ? rec.authorUid : undefined;
                        const votersTracked = pollId !== undefined && rec.votersTracked === true;
                        let voters: Array<[number, number[]]> | undefined;
                        if (pollId !== undefined && Array.isArray(rec.voters)) {
                            const validVoters: Array<[number, number[]]> = [];
                            for (const item of (rec.voters as unknown[]).slice(-200)) {
                                if (!Array.isArray(item) || item.length !== 2) continue;
                                const [uid, ids] = item;
                                if (typeof uid !== 'number' || !Number.isFinite(uid) || uid <= 0 || !Array.isArray(ids)) continue;
                                const clean = (ids as unknown[])
                                    .filter((id): id is number => typeof id === 'number' && Number.isInteger(id) && id >= 0 && id < POLL_OPTIONS_MAX)
                                    .slice(0, POLL_OPTIONS_MAX);
                                validVoters.push([Math.floor(uid), clean]);
                            }
                            if (validVoters.length > 0) voters = validVoters;
                        }
                        let votes: number[] | undefined;
                        if (pollId !== undefined && Array.isArray(rec.votes)) {
                            const validVotes = (rec.votes as unknown[])
                                .slice(0, POLL_OPTIONS_MAX)
                                .map((count) => (typeof count === 'number' && Number.isFinite(count) && count >= 0 ? Math.floor(count) : 0));
                            if (validVotes.some((count) => count > 0)) votes = validVotes;
                        }
                        validQuests.push({
                            msgId: rec.msgId,
                            reqId: rec.reqId,
                            ...(questions && questions.length > 0 ? { questions } : {}),
                            ...(authorUid ? { authorUid } : {}),
                            ...(pollId !== undefined && pollLabels !== undefined && pollLabels.length >= POLL_OPTIONS_MIN ? {
                                pollId,
                                pollLabels,
                                ...(finToken ? { finToken } : {}),
                                ...(pollMultiple ? { pollMultiple } : {}),
                                ...(votersTracked ? { votersTracked: true } : {}),
                                ...(voters ? { voters } : {}),
                                ...(votes ? { votes } : {}),
                            } : {}),
                        });
                    }
                    if (validQuests.length > 0) questRefs = validQuests;
                }
                const handoffFrom = normalizeEngineKind(record.handoffFrom);
                let handoffApplied: EngineHandoffApplied | undefined;
                if (record.handoffApplied && typeof record.handoffApplied === 'object' && !Array.isArray(record.handoffApplied)) {
                    const applied = record.handoffApplied as Record<string, unknown>;
                    const from = normalizeEngineKind(applied.from);
                    const chars = typeof applied.chars === 'number' && Number.isFinite(applied.chars) && applied.chars >= 0
                        ? Math.floor(applied.chars)
                        : null;
                    const at = typeof applied.at === 'number' && Number.isFinite(applied.at) && applied.at > 0 ? applied.at : null;
                    if (from && chars !== null && at !== null) handoffApplied = { from, chars, at };
                }
                this.persisted[id] = {
                    ...(typeof record.engineKey === 'string' && record.engineKey.length > 0
                        ? { engineKey: record.engineKey.slice(0, 80) }
                        : {}),
                    ...(typeof record.handoff === 'string' && record.handoff.trim()
                        ? { handoff: record.handoff.slice(0, HANDOFF_MAX_CHARS), ...(handoffFrom ? { handoffFrom } : {}) }
                        : {}),
                    ...(handoffApplied ? { handoffApplied } : {}),
                    threadId,
                    contextMessageId,
                    pinnedThreadId,
                    lastSeen: typeof record.lastSeen === 'number' ? record.lastSeen : 0,
                    ...(typeof record.buildMode === 'boolean' ? { buildMode: record.buildMode } : {}),
                    ...(typeof record.appliedTopicName === 'string' && record.appliedTopicName.length > 0
                        ? { appliedTopicName: record.appliedTopicName.slice(0, 200) }
                        : {}),
                    ...(record.userNamed === true ? { userNamed: true } : {}),
                    ...(cursor ? { knownParts: cursor } : {}),
                    ...(sigs ? { knownEventSig: sigs } : {}),
                    ...(Array.isArray(record.knownPerms)
                        ? {
                            knownPerms: (record.knownPerms as unknown[])
                                .filter((x): x is string => typeof x === 'string' && x.length > 0)
                                .slice(-PERSISTED_CURSOR_CAP),
                        }
                        : {}),
                    ...(typeof record.stopMessageId === 'number' && Number.isFinite(record.stopMessageId)
                        ? { stopMessageId: record.stopMessageId }
                        : {}),
                    ...(typeof record.promptAt === 'number' && Number.isFinite(record.promptAt) && record.promptAt > 0
                        ? { promptAt: record.promptAt }
                        : {}),
                    ...(pending ? { pending } : {}),
                    ...(delivered ? { delivered } : {}),
                    ...(partials ? { partials } : {}),
                    ...(promptQueue ? { promptQueue } : {}),
                    ...(promptQueueAt ? { promptQueueAt } : {}),
                    ...(promptQueueKeys ? { promptQueueKeys } : {}),
                    ...(promptLane ? { promptLane } : {}),
                    ...(questRefs ? { questMsgs: questRefs } : {}),
                };
                if (threadId !== null && !this.tombstonedSessions.has(id)) {
                    this.topicTags.set(en.sessionTagOf(id), { sessionId: id, threadId, at: typeof record.lastSeen === 'number' ? record.lastSeen : 0 });
                }
            }
            for (const [id, entry] of Object.entries(this.persisted)) {
                const applied = entry.appliedTopicName;
                if (typeof applied !== 'string' || applied.length === 0) continue;
                const tag = tagFromTopicName(applied);
                if (tag === null || tag === en.sessionTagOf(id)) continue;
                delete entry.appliedTopicName;
                entry.userNamed = false;
                this.log.warn(
                    `Durevcode dropped a topic name that belongs to another session ` +
                        `(session=${id} tag=${tag}); its own name is restored on the next sync.`,
                );
            }
            const rawTombstones = (parsed as Record<string, unknown>).tombstones;
            if (rawTombstones && typeof rawTombstones === 'object' && !Array.isArray(rawTombstones)) {
                for (const [id, markedAt] of Object.entries(rawTombstones as Record<string, unknown>)) {
                    if (typeof markedAt !== 'number' || !Number.isFinite(markedAt)) continue;
                    this.tombstonedSessions.set(id, markedAt);
                }
                this.evictOldestEntries(this.tombstonedSessions, TOMBSTONE_CAP);
            }
            const rawRetired = (parsed as Record<string, unknown>).retired;
            if (rawRetired && typeof rawRetired === 'object' && !Array.isArray(rawRetired)) {
                const cutoff = Date.now() - RETIRED_SESSION_MS;
                for (const [id, markedAt] of Object.entries(rawRetired as Record<string, unknown>)) {
                    if (typeof markedAt !== 'number' || !Number.isFinite(markedAt) || markedAt < cutoff) continue;
                    this.retiredSessions.set(id, markedAt);
                }
                this.evictOldestEntries(this.retiredSessions, TOMBSTONE_CAP);
            }
            const rawTopics = (parsed as Record<string, unknown>).topics;
            if (rawTopics && typeof rawTopics === 'object' && !Array.isArray(rawTopics)) {
                for (const [tag, entry] of Object.entries(rawTopics as Record<string, unknown>)) {
                    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
                    const record = entry as Record<string, unknown>;
                    if (
                        typeof record.sessionId !== 'string' || record.sessionId.length === 0 ||
                        typeof record.threadId !== 'number' || !Number.isFinite(record.threadId)
                    ) continue;
                    this.topicTags.set(tag, {
                        sessionId: record.sessionId,
                        threadId: record.threadId,
                        at: typeof record.at === 'number' && Number.isFinite(record.at) ? record.at : 0,
                    });
                }
                this.evictOldestByAt(this.topicTags, TOPIC_TAG_CAP, (entry) => entry.at);
            }
            for (const [tag, entry] of [...this.topicTags]) {
                if (this.tombstonedSessions.has(entry.sessionId)) this.topicTags.delete(tag);
            }
            const winnerByThread = new Map<number, string>();
            for (const [id, entry] of Object.entries(this.persisted)) {
                if (entry.threadId === null) continue;
                const winner = winnerByThread.get(entry.threadId);
                if (winner === undefined) {
                    winnerByThread.set(entry.threadId, id);
                } else if (entry.lastSeen >= (this.persisted[winner]?.lastSeen ?? 0)) {
                    delete this.persisted[winner];
                    winnerByThread.set(entry.threadId, id);
                } else {
                    delete this.persisted[id];
                }
            }
            for (const [tag, entry] of [...this.topicTags]) {
                const owner = winnerByThread.get(entry.threadId);
                if (owner !== undefined && owner !== entry.sessionId) this.topicTags.delete(tag);
            }
            this.pruneTopicTags();
            if (storedPickFloor === null && Object.keys(this.persisted).length > 0) {
                this.enginePickFloorAt = Date.now();
            }
        } catch (error) {
            const path = this.config.durevcode.statePath;
            const backup = `${path}.corrupt-${Date.now()}`;
            try {
                if (existsSync(path)) renameSync(path, backup);
                this.log.warn(`Durevcode state load failed; corrupt file preserved at ${backup}: ${errorText(error)}`);
            } catch (renameError) {
                this.log.warn(`Durevcode state load failed and could not preserve the file: ${errorText(renameError)}`);
            }
            this.persisted = {};
        }
    }

    private persistedFromState(state: WatchedSession): PersistedSession {
        const cursor = [...state.knownParts.entries()].slice(-PERSISTED_CURSOR_CAP);
        const sigCursor = [...state.knownEventSig.entries()]
            .slice(-PERSISTED_CURSOR_CAP)
            .map((pair) => [pair[0], pair[1].slice(0, PERSISTED_SIG_CAP_CHARS)] as [string, string]);
        const idxToKey = new Map<number, string>();
        for (const [key, idx] of state.pendingKeys ?? new Map<string, number>()) idxToKey.set(idx, key);
        const pendingPairs: StoredPendingPart[] = [];
        (state.pending ?? []).forEach((event, idx) => {
            const key = idxToKey.get(idx);
            if (key) pendingPairs.push({ key, event });
        });
        const partials: StoredPartialSend[] = [...this.partialSends.entries()]
            .filter(([sig]) => sig.startsWith(`${this.chatIdOf(state)}:${state.threadId ?? 'dm'}:`))
            .map(([sig, entry]) => ({ sig, ...entry }))
            .slice(-PARTIALS_PERSIST_CAP);
        const deliveredCutoff = Date.now() - PENDING_RESTORE_TTL_MS;
        const deliveredCursor: StoredDeliveredPart[] = [...(state.deliveredKeys ?? new Map<string, number>()).entries()]
            .filter(([, at]) => at >= deliveredCutoff)
            .slice(-DELIVERED_KEYS_CAP)
            .map(([key, at]) => ({ key, at }));
        const questRefs: Array<{ msgId: number; reqId: string; questions?: string[]; pollId?: string; pollLabels?: string[]; finToken?: string; pollMultiple?: boolean; authorUid?: number; votersTracked?: boolean; voters?: Array<[number, number[]]>; votes?: number[] }> = [];
        for (const [msgId, ref] of this.questReplies) {
            if (ref.sessionId === state.session.id) {
                const questions = ref.questions
                    .slice(0, 8)
                    .map((item) => (typeof item.question === 'string' ? item.question : ''))
                    .filter((question) => question.length > 0)
                    .map((question) => question.slice(0, PERSISTED_QUESTION_TEXT_CAP));
                const poll = ref.pollId ? this.questPolls.get(ref.pollId) : undefined;
                questRefs.push({
                    msgId,
                    reqId: ref.reqId,
                    ...(questions.length > 0 ? { questions } : {}),
                    ...(ref.authorUid ? { authorUid: ref.authorUid } : {}),
                    ...(ref.pollId && poll ? {
                        pollId: ref.pollId,
                        pollLabels: poll.labels,
                        ...(poll.finToken ? { finToken: poll.finToken } : {}),
                        ...(poll.questions[0]?.multiple === true ? { pollMultiple: true } : {}),
                        ...(poll.authorUid ? { authorUid: poll.authorUid } : {}),
                        ...(poll.votersTracked ? { votersTracked: true } : {}),
                        ...(poll.voters && poll.voters.size > 0 ? {
                            voters: [...poll.voters.entries()]
                                .slice(-200)
                                .map(([uid, ids]) => [uid, ids.slice(0, POLL_OPTIONS_MAX)] as [number, number[]]),
                        } : {}),
                        ...(poll.votes && poll.votes.length > 0 ? { votes: poll.votes.slice(0, POLL_OPTIONS_MAX) } : {}),
                    } : {}),
                });
            }
        }
        const resolvedProvider = this.engineProviderOf(state);
        const promptQueue = (state.promptQueue ?? [])
            .slice(0, MAX_QUEUED_PROMPTS)
            .map((text) => text.slice(0, PERSISTED_PROMPT_CAP));
        const promptQueueAt = (state.promptQueueAt ?? [])
            .slice(0, promptQueue.length)
            .map((at) => (typeof at === 'number' && Number.isFinite(at) && at > 0 ? at : 0));
        const promptQueueKeys = (state.promptQueueKeys ?? [])
            .slice(0, promptQueue.length)
            .map((key) => (typeof key === 'string' ? key.slice(0, 32) : ''));
        const promptLane = (this.promptLane.get(state.session.id) ?? [])
            .slice(0, promptQueue.length)
            .map((entry) => ({
                replyTo: typeof entry.replyTo === 'number' ? entry.replyTo : null,
                mention: typeof entry.mention === 'string' ? entry.mention.slice(0, 100) : '',
                ...(typeof entry.uid === 'number' ? { uid: entry.uid } : {}),
                ...(typeof entry.chatId === 'number' ? { chatId: entry.chatId } : {}),
            }));
        return {
            engineKey: this.engineKeyOf(state.engine, resolvedProvider),
            engine: state.engine,
            engineProvider: resolvedProvider,
            threadId: state.threadId ?? (this.isForumLane(state) ? (this.persisted[state.session.id]?.threadId ?? null) : null),
            contextMessageId: state.contextMessageId,
            pinnedThreadId: state.pinnedThreadId,
            lastSeen: Date.now(),
            ...(state.appliedTopicName ? { appliedTopicName: state.appliedTopicName } : {}),
            ...(state.userNamed ? { userNamed: true } : {}),
            ...(state.buildMode ? {} : { buildMode: false }),
            ...(cursor.length > 0 ? { knownParts: Object.fromEntries(cursor) } : {}),
            ...(sigCursor.length > 0 ? { knownEventSig: Object.fromEntries(sigCursor) } : {}),
            ...(state.knownPerms.length > 0 ? { knownPerms: state.knownPerms } : {}),
            ...(state.engineHandoff
                ? {
                    handoff: state.engineHandoff.slice(0, HANDOFF_MAX_CHARS),
                    ...(state.engineHandoffFrom ? { handoffFrom: state.engineHandoffFrom } : {}),
                }
                : {}),
            ...(state.engineHandoffApplied ? { handoffApplied: { ...state.engineHandoffApplied } } : {}),
            ...(state.stopMessageId !== null ? { stopMessageId: state.stopMessageId } : {}),
            ...(state.lastPromptAt > 0 ? { promptAt: state.lastPromptAt } : {}),
            ...(pendingPairs.length > 0 ? { pending: pendingPairs.slice(-PENDING_PERSIST_CAP) } : {}),
            ...(deliveredCursor.length > 0 ? { delivered: deliveredCursor } : {}),
            ...(partials.length > 0 ? { partials } : {}),
            ...(promptQueue.length > 0 ? { promptQueue } : {}),
            ...(promptQueueAt.length > 0 ? { promptQueueAt } : {}),
            ...(promptQueueKeys.length > 0 ? { promptQueueKeys } : {}),
            ...(promptLane.length > 0 ? { promptLane } : {}),
            ...(questRefs.length > 0 ? { questMsgs: questRefs.slice(-8) } : {}),
        };
    }

    private collectPersistedSessions(): Record<string, PersistedSession> {
        const cutoff = Date.now() - PERSISTED_TTL_MS;
        const sessions: Record<string, PersistedSession> = {};
        for (const [id, entry] of Object.entries(this.persisted)) {
            if (entry.lastSeen >= cutoff) sessions[id] = entry;
        }
        for (const [id, state] of this.watched) {
            sessions[id] = this.persistedFromState(state);
        }
        return sessions;
    }

    private applyPersistedSessions(sessions: Record<string, PersistedSession>): void {
        this.persisted = sessions;
        const now = Date.now();
        for (const [id, entry] of Object.entries(sessions)) {
            if (!entry.engine) {
                const fromKey = normalizeEngineKind(String(entry.engineKey ?? '').split(':')[0]);
                if (fromKey) entry.engine = fromKey;
            }
            if (!entry.engineProvider) {
                const fromKey = normalizeEngineProvider(String(entry.engineKey ?? '').split(':')[1] ?? '');
                if (fromKey) entry.engineProvider = fromKey;
            }
            if (entry.threadId === null) continue;
            const tag = en.sessionTagOf(id);
            const existing = this.topicTags.get(tag);
            if (existing?.sessionId === id && existing.threadId === entry.threadId) continue;
            this.topicTags.set(tag, { sessionId: id, threadId: entry.threadId, at: now });
        }
        this.pruneTopicTags();
        this.evictOldestByAt(this.topicTags, TOPIC_TAG_CAP, (entry) => entry.at);
    }

    private serializePersisted(sessions: Record<string, PersistedSession>): string {
        return JSON.stringify({
            version: 1,
            engine: this.activeEngine,
            engineProvider: this.activeProvider,
            enginePickFloorAt: this.enginePickFloorAt,
            sessions,
            seenInbound: [...this.seenInbound].slice(-MAX_SEEN_INBOUND),
            seenCallbacks: [...this.seenCallbacks].slice(-MAX_SEEN_INBOUND),
            managedSubagents: [...this.managedSubagents].slice(-MANAGED_SUBAGENT_CAP),
            tombstones: Object.fromEntries([...this.tombstonedSessions.entries()].slice(-TOMBSTONE_CAP)),
            retired: Object.fromEntries([...this.retiredSessions.entries()].slice(-TOMBSTONE_CAP)),
            topics: Object.fromEntries([...this.topicTags.entries()]),
            stampModels: Object.fromEntries(this.stampModelByEngine),
            settings: this.settingsOverrides,
            settingsScopes: this.settingsScopes,
            presets: this.modelPresets,
            engineHandoffEnabled: this.engineHandoffEnabled,
            plainLanes: Object.fromEntries([...this.plainLanes.entries()].map(([chatId, sessionId]) => [String(chatId), sessionId])),
        });
    }

    private persistedSnapshot(): string {
        const sessions = this.collectPersistedSessions();
        this.applyPersistedSessions(sessions);
        return this.serializePersisted(sessions);
    }

    private savePersisted(): void {
        this.lastPersistedSave = Date.now();
        if (this.persistedSaveTimer !== null) {
            clearTimeout(this.persistedSaveTimer);
            this.persistedSaveTimer = null;
        }
        const seq = ++this.persistSeq;
        this.persistPending = null;
        try {
            writeAtomic(this.config.durevcode.statePath, this.persistedSnapshot());
            this.persistApplied = seq;
        } catch (error) {
            this.log.warn('Durevcode state save failed:', errorText(error));
        }
    }

    private savePersistedAsync(): void {
        this.lastPersistedSave = Date.now();
        let entry: { seq: number; payload: string };
        try {
            entry = { seq: ++this.persistSeq, payload: this.persistedSnapshot() };
        } catch (error) {
            this.log.warn('Durevcode state save failed:', errorText(error));
            return;
        }
        this.persistPending = entry;
        if (this.persistWriting) return;
        this.persistWriting = true;
        void this.drainPersisted();
    }

    private async drainPersisted(): Promise<void> {
        try {
            while (this.persistPending !== null) {
                const entry = this.persistPending;
                this.persistPending = null;
                if (entry.seq <= this.persistApplied) continue;
                await this.writePersisted(entry);
            }
        } finally {
            this.persistWriting = false;
            const waiters = this.persistWaiters;
            this.persistWaiters = [];
            for (const resolve of waiters) resolve();
        }
    }

    private async writePersisted(entry: { seq: number; payload: string }): Promise<void> {
        const path = this.config.durevcode.statePath;
        const tmp = `${path}.tmp${process.pid}.${entry.seq}`;
        try {
            await fsPromises.mkdir(dirname(path), { recursive: true });
            const handle = await fsPromises.open(tmp, 'w', 0o600);
            try {
                await handle.writeFile(entry.payload, 'utf8');
                await handle.sync();
            } finally {
                await handle.close();
            }
            if (entry.seq <= this.persistApplied) {
                await fsPromises.unlink(tmp).catch(() => {});
                return;
            }
            renameSync(tmp, path);
            this.persistApplied = entry.seq;
            this.persistFailures = 0;
        } catch (error) {
            await fsPromises.unlink(tmp).catch(() => {});
            this.log.warn('Durevcode state save failed:', errorText(error));
            if (this.persistFailures < 3) {
                this.persistFailures += 1;
                const timer = setTimeout(() => {
                    if (this.agentStopping) return;
                    if (this.persistPending === null && entry.seq > this.persistApplied) this.persistPending = entry;
                    void this.drainPersisted();
                }, 1000 * this.persistFailures);
                timer.unref();
            }
        }
    }

    async flushPersisted(): Promise<void> {
        if (!this.persistWriting) return;
        await new Promise<void>((resolve) => this.persistWaiters.push(resolve));
    }

    private savePersistedCoalesced(): void {
        if (this.persistedSaveTimer !== null) return;
        if (Date.now() - this.lastPersistedSave >= PERSISTED_SAVE_COALESCE_MS) {
            this.savePersistedAsync();
            return;
        }
        const timer = setTimeout(() => {
            this.persistedSaveTimer = null;
            this.savePersistedAsync();
        }, PERSISTED_SAVE_COALESCE_MS);
        this.persistedSaveTimer = timer;
        timer.unref();
    }

    private flushCoalescedSave(): void {
        this.savePersisted();
    }

    private explicitSessionIds(): string[] {
        const explicit = [...(this.config.durevcode.sessionIds ?? [])];
        if (this.config.durevcode.sessionId && !explicit.includes(this.config.durevcode.sessionId)) {
            explicit.push(this.config.durevcode.sessionId);
        }
        return selectSessionIds(explicit, [], this.config.durevcode.maxSessions);
    }

    private async resolveSessionIds(): Promise<string[]> {
        const opencode = this.engineOrNull();
        if (!opencode) return [];
        const explicit = this.explicitSessionIds();
        if (explicit.length > 0) {
            this.reapTombstones(explicit);
            return explicit.filter((id) => !this.tombstonedSessions.has(id));
        }
        const max = this.config.durevcode.maxSessions;
        const window = Math.max(AUTO_PICK_WINDOW_MIN, max * AUTO_PICK_WINDOW_MULT);
        const latest = await this.listSessionsOnce(opencode, window);
        this.reapTombstones(latest.map((entry) => entry.id));
        const available = latest.filter((entry) =>
            !this.tombstonedSessions.has(entry.id) && !this.retiredSessions.has(entry.id)
            && !this.managedSubagents.has(entry.id)
            && !this.isMissingTopicSuppressed(entry.id));
        for (const entry of available) this.lastSessionAgents.set(entry.id, entry.agent ?? '');
        this.evictOldestEntries(this.lastSessionAgents, LAST_SESSION_AGENT_CAP);
        const candidates = this.activeEngine === 'durevengine'
            ? available.filter((entry) => this.hasTopicBinding(entry.id) || this.plainLaneChatOfSession(entry.id) !== null)
            : available;
        const boundFirst = candidates
            .filter((entry) => this.hasTopicBinding(entry.id) || this.plainLaneChatOfSession(entry.id) !== null)
            .map((entry) => entry.id);
        const boundSet = new Set(boundFirst);
        const fresh = [
            ...boundFirst,
            ...rankSessionIds(candidates.filter((entry) => !boundSet.has(entry.id)), max),
        ].slice(0, Math.max(0, max));
        const bound = await this.boundSessionIds(opencode, fresh);
        return [...fresh, ...bound].slice(0, Math.max(0, max));
    }

    private async boundSessionIds(opencode: Pick<OpencodePlugin, 'getSession'>, fresh: string[]): Promise<string[]> {
        const max = this.config.durevcode.maxSessions;
        if (max <= 0) return [];
        const freshSet = new Set(fresh);
        const watchedOwner = new Map<number, string>();
        for (const [liveId, live] of this.watched) {
            if (live.threadId !== null) watchedOwner.set(live.threadId, liveId);
        }
        const candidates = Object.entries(this.persisted)
            .filter(([id, entry]) =>
                entry.threadId !== null && !freshSet.has(id) && !this.tombstonedSessions.has(id)
                && !this.retiredSessions.has(id)
                && (!this.perTopicEngineEnabled() || !entry.engine || entry.engine === this.activeEngine)
                && !this.isMissingTopicSuppressed(id))
            .filter(([id, entry]) => {
                if (typeof entry.threadId !== 'number') return false;
                const owner = watchedOwner.get(entry.threadId);
                return owner === undefined || owner === id;
            })
            .sort((a, b) => b[1].lastSeen - a[1].lastSeen)
            .slice(0, Math.max(1, max * BOUND_REVIEW_MULT))
            .map(([id]) => id);
        if (candidates.length === 0) return [];
        const rows: Array<SessionRow | null> = [];
        for (let i = 0; i < candidates.length; i += BOUND_VERIFY_CONCURRENCY) {
            rows.push(...(await Promise.all(candidates.slice(i, i + BOUND_VERIFY_CONCURRENCY).map((id) => this.verifiedSessionRow(opencode, id)))));
        }
        const claimedThreads = new Set<number>();
        const active: Array<{ id: string; updated: number }> = [];
        for (let i = 0; i < candidates.length; i += 1) {
            const entry = this.persisted[candidates[i]];
            const row = rows[i];
            if (!row || !entry) continue;
            if (entry.threadId === null) continue;
            const activeOwner = watchedOwner.get(entry.threadId);
            if ((activeOwner !== undefined && activeOwner !== candidates[i]) || claimedThreads.has(entry.threadId)) continue;
            this.lastSessionAgents.set(candidates[i], row.agent ?? '');
            this.evictOldestEntries(this.lastSessionAgents, LAST_SESSION_AGENT_CAP);
            if (!hasSessionWork(row)) continue;
            if (row.time_updated > entry.lastSeen) {
                claimedThreads.add(entry.threadId);
                active.push({ id: candidates[i], updated: row.time_updated });
            }
        }
        active.sort((a, b) => b.updated - a.updated);
        const activeIds = active.map((entry) => entry.id);
        const activeSet = new Set(activeIds);
        const resting: string[] = [];
        for (let i = 0; i < candidates.length && activeIds.length + resting.length < max; i += 1) {
            const id = candidates[i];
            if (activeSet.has(id)) continue;
            const entry = this.persisted[id];
            const row = rows[i];
            if (!row || !entry) continue;
            if (entry.threadId === null) continue;
            const restingOwner = watchedOwner.get(entry.threadId);
            if ((restingOwner !== undefined && restingOwner !== id) || claimedThreads.has(entry.threadId)) continue;
            if (!hasSessionWork(row)) continue;
            claimedThreads.add(entry.threadId);
            resting.push(id);
        }
        return [...activeIds, ...resting];
    }

    private async verifiedSessionRow(opencode: Pick<OpencodePlugin, 'getSession'>, id: string): Promise<SessionRow | null> {
        const cached = this.boundVerifyCache.get(id);
        const now = Date.now();
        if (cached && now - cached.at < BOUND_VERIFY_TTL_MS) return cached.row;
        let row: SessionRow | null = null;
        try {
            row = await opencode.getSession(id);
        } catch (error) {
            this.log.debug('Durevcode bound session check failed:', errorText(error));
            return null;
        }
        this.boundVerifyCache.set(id, { row, at: now });
        this.evictOldestEntries(this.boundVerifyCache, BOUND_VERIFY_CACHE_CAP);
        return row;
    }

    private markTombstoned(sessionId: string): void {
        this.tombstonedSessions.delete(sessionId);
        this.tombstonedSessions.set(sessionId, Date.now());
        this.evictOldestEntries(this.tombstonedSessions, TOMBSTONE_CAP);
    }

    private markRetired(sessionId: string): void {
        this.retiredSessions.delete(sessionId);
        this.retiredSessions.set(sessionId, Date.now());
        this.evictOldestEntries(this.retiredSessions, TOMBSTONE_CAP);
    }

    private reapTombstones(liveIds: string[]): void {
        if (this.tombstonedSessions.size === 0) return;
        const live = new Set(liveIds);
        const now = Date.now();
        for (const [id, markedAt] of [...this.tombstonedSessions]) {
            if (live.has(id)) continue;
            if (now - markedAt < TOMBSTONE_GRACE_MS) continue;
            this.tombstonedSessions.delete(id);
        }
    }

    private async pruneDeadBindings(opencode: OpencodePlugin, liveIds: Set<string>): Promise<void> {
        if (Date.now() < this.pruneSuppressedUntil) return;
        const engineKey = this.engineIdentity();
        const candidates = Object.entries(this.persisted)
            .filter(([, entry]) => entry.engineKey === undefined || entry.engineKey === engineKey)
            .filter(([id, entry]) => entry.threadId !== null && !liveIds.has(id) && !this.watched.has(id))
            .filter(([id]) => !this.tombstonedSessions.has(id));
        if (candidates.length === 0) return;
        let pruned = 0;
        for (const [id] of candidates.slice(0, DEAD_PRUNE_PER_TICK)) {
            try {
                const session = await opencode.getSession(id);
                if (session) {
                    this.deadStrikes.delete(id);
                    continue;
                }
                const strikes = (this.deadStrikes.get(id) ?? 0) + 1;
                if (strikes < DEAD_STRIKES) {
                    this.deadStrikes.set(id, strikes);
                    continue;
                }
                this.deadStrikes.delete(id);
                delete this.persisted[id];
                this.dropSessionRefs(id);
                pruned += 1;
            } catch (error) {
                this.log.debug('Durevcode dead binding check failed:', errorText(error));
                return;
            }
        }
        if (pruned === 0) return;
        this.savePersisted();
        this.log.warn(
            `Durevcode pruned ${pruned} persisted topic binding(s) whose opencode session no longer exists ` +
                `so their topics can be reused.`,
        );
    }

    private async ensureThreadId(
        telegram: TelegramBotPlugin,
        state: Pick<WatchedSession, 'session' | 'laneChatId' | 'engine' | 'appliedTopicName'> & { threadId: number | null },
        allowCreate = true,
    ): Promise<number | null> {
        if (state.threadId !== null) return state.threadId;
        if (!this.isForumLane(state)) return null;
        if (!this.settingBool('newTopics', this.scopeKeyOf(this.chatIdOf(state), null))) return null;
        if (Date.now() < (this.threadRetryAt.get(state.session.id) ?? 0)) return null;
        const tag = en.sessionTagOf(state.session.id);
        const known = this.topicTags.get(tag);
        if (known && known.sessionId === state.session.id && !this.tombstonedSessions.has(state.session.id)) {
            state.threadId = known.threadId;
            this.persistThreadBinding(state.session.id, known.threadId);
            this.log.info(
                `Durevcode reused existing topic ${known.threadId} for session ${state.session.id} ` +
                    `(binding was lost, tag ${tag}).`,
            );
            return state.threadId;
        }
        if (!allowCreate) return null;
        const engine = this.engineKindOf(state);
        const iconId = topicIconCustomEmojiId(engine);
        const name = formatTopicName(state.session.title, state.session.id, engine);
        const attempted: Array<{ icon: boolean; error: unknown }> = [];
        for (const withIcon of this.rejectedTopicIcons.has(iconId) ? [false] : [true, false]) {
            try {
                const topic = await telegram.createForumTopic({
                    chat_id: this.chatIdOf(state),
                    name,
                    ...(withIcon ? { icon_custom_emoji_id: iconId } : {}),
                });
                state.threadId = topic.message_thread_id;
                state.appliedTopicName = name;
                this.threadRetryAt.delete(state.session.id);
                this.persistThreadBinding(state.session.id, topic.message_thread_id);
                if (!withIcon) {
                    this.rejectedTopicIcons.add(iconId);
                    this.log.warn(`Durevcode topic icon rejected, created plain topic (session=${state.session.id}, icon=${iconId}).`);
                }
                return state.threadId;
            } catch (error) {
                if (isRateLimitError(error)) {
                    throw error;
                }
                attempted.push({ icon: withIcon, error });
            }
        }
        const detail = attempted.length > 0 && attempted[attempted.length - 1].error instanceof Error
            ? (attempted[attempted.length - 1].error as Error).message.slice(0, 160)
            : 'unknown error';
        this.threadRetryAt.set(state.session.id, Date.now() + THREAD_RETRY_MS);
        this.log.warn(
            `Durevcode forum topic creation failed, retrying later (session=${state.session.id}): ${detail}`,
        );
        if (Date.now() - this.threadNoticeAt >= THREAD_NOTICE_MS) {
            this.threadNoticeAt = Date.now();
            this.logServiceNotice(
                `${icon('warn')} Cannot create forum topics (${escapeHtml(detail)}). ` +
                    `Sessions stay silent until a topic exists — grant the bot Manage Topics.`,
            );
        }
        return null;
    }

    private persistThreadBinding(sessionId: string, threadId: number, userNamed?: boolean): void {
        if (this.tombstonedSessions.has(sessionId)) return;
        this.deadStrikes.delete(sessionId);
        const existing = this.persisted[sessionId];
        this.persisted[sessionId] = {
            ...(existing ?? {}),
            threadId,
            contextMessageId: existing?.contextMessageId ?? null,
            pinnedThreadId: existing?.pinnedThreadId ?? null,
            lastSeen: Date.now(),
            engineKey: existing?.engineKey ?? this.engineIdentity(),
            engine: this.watched.get(sessionId)?.engine ?? existing?.engine,
            engineProvider: this.watched.get(sessionId)?.engineProvider ?? existing?.engineProvider,
            ...(userNamed !== undefined ? { userNamed } : existing?.userNamed === true ? { userNamed: true } : {}),
        };
        this.savePersisted();
    }

    private async deliverMessage(
        telegram: TelegramBotPlugin,
        state: WatchedSession,
        text: string,
        markup?: InlineKeyboardMarkup,
        opts?: { force?: boolean; replyTo?: number; priority?: ChatPacerPriority },
    ): Promise<number> {
        const chatId = this.chatIdOf(state);
        if (this.isForumLane(state) && state.threadId === null) {
            throw new Error('Durevcode topic missing: refusing to post into General');
        }
        if (!opts?.force && this.chatBackoffMs(chatId) > 0) {
            throw backoffGateError('Too Many Requests: durevcode backoff active');
        }
        if (Date.now() < this.upstreamBackoffUntil) {
            throw backoffGateError('Telegram upstream backoff active');
        }
        this.rememberStampState(state);
        const base = this.stripRuntimeStamp(text, true);
        const stamp = this.runtimeStampLine(this.stampForState(state));
        const parts = splitTelegramHtml(base, Math.max(2000, TELEGRAM_TEXT_LIMIT - stamp.length - 4));
        const scope = `${this.chatIdOf(state)}:${state.threadId ?? 'dm'}`;
        const sig = `${scope}:${deliverySignature(text)}`;
        const legacySig = `${scope}:${legacyDeliverySignature(text)}`;
        for (const [key, pending] of this.partialSends) {
            if (Date.now() - pending.at > DELIVERY_DEDUP_MS) this.partialSends.delete(key);
        }
        const prior = this.partialSends.get(sig) ?? this.partialSends.get(legacySig);
        const resumable = prior !== undefined && prior.total === parts.length && prior.delivered > 0;
        let firstId: number | null = resumable ? prior.firstId : null;
        const start = resumable ? Math.min(prior.delivered, parts.length) : 0;
        const sendOne = async (part: string, withMarkup: boolean, replyToId?: number): Promise<number> => {
            try {
                const payload: SendMessageParams = {
                    chat_id: chatId,
                    message_thread_id: this.isForumLane(state) ? (state.threadId ?? undefined) : undefined,
                    text: wellFormed(part),
                    parse_mode: 'HTML',
                    ...(withMarkup && markup ? { reply_markup: markup } : {}),
                    disable_notification: true,
                    ...(replyToId !== undefined ? { reply_parameters: { message_id: replyToId, allow_sending_without_reply: true } } : {}),
                };
                const message = opts?.priority === 'interactive'
                    ? await this.interactiveSendMessage(telegram, payload)
                    : await telegram.sendMessage(payload);
                this.goneStrikes.delete(state.session.id);
                this.rememberMessageStamp(chatId, message.message_id, state);
                return message.message_id;
            } catch (error) {
                if (isReplyGoneError(error) && replyToId !== undefined) {
                    return sendOne(part, withMarkup, undefined);
                }
                if (isRateLimitError(error)) {
                    const waitSec = getRetryAfterSec(error) ?? 10;
                    this.chatPacer.noteRateLimit(chatId, waitSec);
                }
                if (isThreadClosedError(error)) {
                    const thread = state.threadId ?? 0;
                    const last = this.closedWarnedAt.get(thread) ?? 0;
                    if (Date.now() - last > TOPIC_CLOSED_WARN_MS) {
                        this.closedWarnedAt.set(thread, Date.now());
                        this.evictOldestByAt(this.closedWarnedAt, CLOSED_WARN_CAP, (at) => at);
                        this.log.warn(
                            `Durevcode topic ${thread} is closed; session ${state.session.id} kept. ` +
                                `Reopen the topic to resume.`,
                        );
                    }
                }
                if (state.threadId !== null && isThreadGoneError(error)) {
                    await this.markTopicGoneSuspect(telegram, state);
                }
                throw error;
            }
        };
        for (let i = start; i < parts.length; i += 1) {
            if (!opts?.force && this.chatBackoffMs(chatId) > 0) {
                throw backoffGateError('Too Many Requests: durevcode backoff active');
            }
            const replyOnly = opts?.replyTo !== undefined && i === start && !resumable;
            const id = await sendOne(parts[i], i === 0, replyOnly ? opts.replyTo : undefined);
            if (i === 0) firstId = id;
            if (i + 1 < parts.length && firstId !== null) {
                this.partialSends.set(sig, { firstId, delivered: i + 1, total: parts.length, at: Date.now() });
                this.persistPartialSend(state, sig);
            }
        }
        this.forgetPartialSend(state, sig);
        return firstId!;
    }

    private persistPartialSend(state: WatchedSession, sig: string): void {
        const progress = this.partialSends.get(sig);
        if (!progress) return;
        const entry = this.persisted[state.session.id];
        if (!entry) return;
        const list = (entry.partials ?? []).filter((p) => p.sig !== sig);
        list.push({ sig, ...progress });
        entry.partials = list.slice(-PARTIALS_PERSIST_CAP);
        this.savePersistedCoalesced();
    }

    private forgetPartialSend(state: WatchedSession, sig: string): void {
        this.partialSends.delete(sig);
        const entry = this.persisted[state.session.id];
        if (!entry?.partials || !entry.partials.some((p) => p.sig === sig)) return;
        const rest = entry.partials.filter((p) => p.sig !== sig);
        if (rest.length > 0) entry.partials = rest;
        else delete entry.partials;
        this.savePersisted();
    }

    private usageTotalsOf(state: WatchedSession): UsageAmounts {
        const hasAccumulated = state.usageIn !== undefined
            || state.usageOut !== undefined
            || state.usageReasoning !== undefined;
        return usageOf({
            input: state.usageIn ?? state.session.tokens_input,
            output: state.usageOut ?? state.session.tokens_output,
            reasoning: state.usageReasoning ?? state.session.tokens_reasoning,
            cacheRead: hasAccumulated ? 0 : (state.snapshot?.cacheRead ?? 0),
            cacheWrite: hasAccumulated ? 0 : (state.snapshot?.cacheWrite ?? 0),
        });
    }

    private modelInfoForState(state: WatchedSession): ModelApiInfo | undefined {
        const modelId = displayModel(state.session.model);
        if (!modelId) return undefined;
        let models = this.cachedModelCatalog(state);
        if (!models || models.length === 0) {
            models = [...this.modelCatalogCache.values()].find((entry) => entry.epoch === this.catalogEpoch)?.models;
        }
        if (!models || models.length === 0) return undefined;
        const providerID = this.modelProviderOf(state);
        return models.find((model) => model.id === modelId && (!providerID || model.providerID === providerID))
            ?? models.find((model) => model.id === modelId);
    }

    private estimatedCostOf(state: WatchedSession): number {
        const native = state.session.cost > 0 ? state.session.cost : (state.usageStepCost ?? 0);
        if (native > 0) return native;
        const model = this.modelInfoForState(state);
        if (!model) return 0;
        const hasAccumulated = state.usageIn !== undefined
            || state.usageOut !== undefined
            || state.usageReasoning !== undefined;
        if (!hasAccumulated && state.snapshot) {
            return estimateUsageCost(model, usageOf({
                input: state.snapshot.input,
                output: state.snapshot.output,
                reasoning: state.snapshot.reasoning,
                cacheRead: state.snapshot.cacheRead,
                cacheWrite: state.snapshot.cacheWrite,
            })) ?? 0;
        }
        return estimateUsageCost(model, this.usageTotalsOf(state)) ?? 0;
    }

    private renderContextText(state: WatchedSession): string {
        const snapshot = state.snapshot;
        const usage = this.usageTotalsOf(state);
        const cumulative = usageTokens(usage);
        return formatContextPin({
            cumulative,
            cumulativeOnly: snapshot === null,
            occupancy: snapshot ? snapshot.input + snapshot.cacheRead + snapshot.cacheWrite : cumulative,
            input: snapshot ? snapshot.input : (state.usageIn ?? state.session.tokens_input),
            output: snapshot ? snapshot.output : (state.usageOut ?? state.session.tokens_output),
            reasoning: snapshot ? snapshot.reasoning : (state.usageReasoning ?? state.session.tokens_reasoning),
            cacheRead: snapshot ? snapshot.cacheRead : 0,
            cacheWrite: snapshot ? snapshot.cacheWrite : 0,
            limit: state.contextLimit,
            cost: this.estimatedCostOf(state),
            mode: state.buildMode ? 'Build' : 'Plan',
        });
    }

    private async pinContextMessage(
        telegram: TelegramBotPlugin,
        state: WatchedSession,
        priority: ChatPacerPriority = 'background',
    ): Promise<'ok' | 'gone' | 'rights' | 'failed'> {
        if (this.isSideBotLane(state)) return 'failed';
        if (state.contextMessageId === null) return 'failed';
        if (this.chatBackoffMs(this.chatIdOf(state)) > 0) return 'failed';
        try {
            const params: PinChatMessageParams = {
                chat_id: this.chatIdOf(state),
                message_id: state.contextMessageId,
                disable_notification: true,
            };
            if (priority === 'interactive') await this.interactivePinChatMessage(telegram, params);
            else await telegram.pinChatMessage(params);
            return 'ok';
        } catch (error) {
            if (isMessageGoneError(error)) {
                this.log.debug(
                    `Durevcode context pin gone, will resend (chat=${this.config.durevcode.chatId} thread=${state.threadId} ` +
                        `message=${state.contextMessageId} session=${state.session.id}).`,
                );
                return 'gone';
            }
            if (isPinRightsError(error)) {
                this.log.warn(
                    `Durevcode context pin failed ` +
                        `(chat=${this.config.durevcode.chatId} thread=${state.threadId} ` +
                        `message=${state.contextMessageId} session=${state.session.id}): ` +
                        `${errorText(error)}. ` +
                        `Give the bot the Pin Messages (can_pin_messages) admin right.`,
                );
                return 'rights';
            }
            this.log.debug('Durevcode context pin failed:', errorText(error));
            return 'failed';
        }
    }

    private schedulePinRetry(
        telegram: TelegramBotPlugin,
        state: WatchedSession,
        attempt: number,
        targetLane: number | null = state.laneChatId,
    ): void {
        if (attempt > 2) return;
        const delay = Math.max(4000, this.chatBackoffMs(targetLane ?? this.config.durevcode.chatId) + 1000);
        const timer = setTimeout(() => {
            if (state.pinSending) return;
            if (!this.watched.has(state.session.id) || state.contextMessageId === null) return;
            void this.withInteractionLane(state, targetLane, () => this.pinContextMessage(telegram, state)).then((pinned) => {
                if (pinned === 'failed') this.schedulePinRetry(telegram, state, attempt + 1, targetLane);
            }).catch((error) => this.log.debug('Durevcode context pin retry failed:', errorText(error)));
        }, delay);
        timer.unref();
    }

    private async sendFreshPin(telegram: TelegramBotPlugin, state: WatchedSession): Promise<boolean> {
        if (this.isSideBotLane(state)) return false;
        if (this.isMissingTopicSuppressed(state.session.id)) return false;
        if (this.isForumLane(state) && state.threadId === null) {
            this.log.debug(
                `Durevcode context card deferred, no topic yet (session=${state.session.id} thread=${state.threadId}).`,
            );
            return false;
        }
        if (state.pinSending) return false;
        state.pinSending = true;
        try {
            const pinText = this.renderContextText(state);
            const want = this.wantStopButton(state);
            state.contextMessageId = await this.deliverMessage(
                telegram,
                state,
                pinText,
                want ? this.stopMarkup(state) : undefined,
            );
            state.lastContextRendered = pinText;
            state.lastContextStamp = this.runtimeStampLine(this.stampForState(state));
            state.lastContextEditAt = Date.now();
            state.pinnedThreadId = state.threadId;
            state.consecutiveFailures = 0;
            state.stopButtonOn = want;
            await this.discardStopControl(telegram, state);
            this.savePersisted();
            await this.pinContextMessage(telegram, state);
            await this.syncStopKeyboard(telegram, state);
            return true;
        } finally {
            state.pinSending = false;
        }
    }

    private async applyGatedPermissions(sessionId: string, kind: DurevengineKind = this.activeEngine): Promise<void> {
        if (!this.isEngineActive(kind)) return;
        const ruleset = gatedPermissionRules(kind);
        if (ruleset.length === 0) return;
        const opencode = this.engineOrNull({ engine: kind });
        if (!opencode || typeof opencode.setSessionPermissions !== 'function') return;
        const patchRules = async (rules: SessionPermissionRule[]): Promise<boolean> => {
            try {
                return await opencode.setSessionPermissions(sessionId, rules);
            } catch (error) {
                const core = rules.filter((rule) => CORE_GATED_PERMISSION_NAMES.has(rule.permission));
                if (core.length === rules.length) throw error;
                return opencode.setSessionPermissions(sessionId, core);
            }
        };
        let current: SessionPermissionRule[] | null = null;
        if (typeof opencode.getSessionPermissions === 'function') {
            try {
                current = await opencode.getSessionPermissions(sessionId);
            } catch {
                current = null;
            }
        }
        const missing = current
            ? ruleset.filter((rule) => !current?.some((existing) => (
                existing.permission === rule.permission
                && existing.pattern === rule.pattern
                && existing.action === rule.action
            )))
            : ruleset;
        if (missing.length === 0) return;
        if (!current) {
            const appliedAt = this.gatedPermissionsAt.get(sessionId) ?? 0;
            if (Date.now() - appliedAt < GATED_PERMISSION_TTL_MS) return;
        }
        try {
            const ok = await patchRules(missing);
            if (ok) this.gatedPermissionsAt.set(sessionId, Date.now());
            else this.log.warn(`Durevcode permissions not applied, session gone (${sessionId}).`);
        } catch (error) {
            this.log.warn('Durevcode permissions failed:', errorText(error));
        }
    }

    private attaching = new Map<string, Promise<WatchedSession>>();

    private async attachSession(
        telegram: TelegramBotPlugin,
        session: SessionRow,
        existingThreadId?: number,
        userId?: number | null,
        laneChatId?: number,
        allowCreate = true,
        engineKind?: DurevengineKind,
        engineProvider?: DurevengineProvider,
        priority: ChatPacerPriority = 'background',
        reusePin = false,
        stopButtonOn?: boolean,
    ): Promise<WatchedSession> {
        const attachKey = `${session.id}:${existingThreadId ?? 'none'}`;
        const inFlight = this.attaching.get(attachKey);
        if (inFlight) return inFlight;
        const tracked = this.watched.get(session.id);
        if (tracked) return tracked;
        const run = this.doAttachSession(
            telegram,
            session,
            existingThreadId,
            userId,
            laneChatId,
            allowCreate,
            engineKind,
            engineProvider,
            priority,
            reusePin,
            stopButtonOn,
        );
        run.then(() => undefined, () => undefined);
        this.attaching.set(attachKey, run);
        try {
            return await run;
        } finally {
            this.attaching.delete(attachKey);
        }
    }

    private async doAttachSession(
        telegram: TelegramBotPlugin,
        session: SessionRow,
        existingThreadId?: number,
        userId?: number | null,
        laneChatId?: number,
        allowCreate = true,
        engineKind?: DurevengineKind,
        engineProvider?: DurevengineProvider,
        priority: ChatPacerPriority = 'background',
        reusePin = false,
        stopButtonOn?: boolean,
    ): Promise<WatchedSession> {
        const stored = this.persisted[session.id];
        const engine = engineKind
            ?? (this.perTopicEngineEnabled() ? stored?.engine : undefined)
            ?? this.activeEngine;
        const provider = engine === 'durevengine'
            ? this.activeProvider
            : engineProvider
                ?? (this.perTopicEngineEnabled() ? stored?.engineProvider : undefined)
                ?? this.activeProvider;
        const engineStamp = {
            engineKey: this.engineKeyOf(engine, provider),
            engine,
            engineProvider: provider,
        };
        const cursorUsable = stored === undefined
            || stored.engineKey === undefined
            || stored.engineKey === engineStamp.engineKey;
        if (stored) {
            stored.engine = engine;
            stored.engineProvider = provider;
            stored.engineKey = engineStamp.engineKey;
        } else {
            this.persisted[session.id] = {
                threadId: existingThreadId ?? null,
                contextMessageId: null,
                pinnedThreadId: null,
                lastSeen: Date.now(),
                ...engineStamp,
            };
        }
        const external = session.external === true;
        let activityAt = 0;
        if (!external) {
            try {
                const plugin = this.getPlugin<OpencodePlugin>(enginePluginName(engine));
                const activity = plugin?.lastActivityAt?.(session.id);
                if (typeof activity === 'number' && Number.isFinite(activity) && activity > 0) activityAt = activity;
            } catch (error) {
                this.log.debug('Durevcode session activity probe failed:', errorText(error));
            }
        }
        const baselineAt = external ? 0 : Math.max(session.time_updated, session.time_created, activityAt);
        const state: WatchedSession = {
            session,
            laneChatId: laneChatId ?? null,
            laneStamp: 0,
            userId: userId ?? null,
            contextMessageId: stored?.contextMessageId ?? null,
            pinnedThreadId: stored?.pinnedThreadId ?? null,
            threadId: this.threadsEnabled ? (stored?.threadId ?? null) : null,
            appliedTopicName: null,
            userNamed: stored?.userNamed ?? false,
            buildMode: stored?.buildMode ?? true,
            engine,
            engineProvider: provider,
            engineEpoch: this.engineEpoch,
            knownParts: new Map(),
            seenPartKeys: new Set(),
            knownEventSig: new Map(),
            todos: [],
            recentTools: [],
            lastResult: null,
            lastText: '',
            answerSinceTool: false,
            turnPending: false,
            turnTextSeen: false,
            toolCalls: 0,
            startedAt: Date.now(),
            baselineAt,
            replayFloorAt: baselineAt,
            replayFloorSealed: false,
            lastEventAt: 0,
            lastReconciliationAt: 0,
            nativeActive: false,
            nativeActiveAt: 0,
            lastPromptAt: stored?.promptAt ?? 0,
            finalizedAt: 0,
            nextPollAt: 0,
            lastContextRendered: '',
            lastContextStamp: '',
            lastContextEditAt: 0,
            lastEventMessageAt: 0,
            pendingRetryAt: 0,
            droppedEvents: 0,
            lastTypingAt: 0,
            contextLimit: null,
            snapshot: null,
            limitChecked: false,
            limitRetryAt: 0,
            pending: [],
            pendingKeys: new Map(),
            engineHandoff: typeof stored?.handoff === 'string' && stored.handoff.trim() ? stored.handoff : null,
            engineHandoffFrom: isEngineKind(stored?.handoffFrom) ? stored.handoffFrom : null,
            engineHandoffApplied: stored?.handoffApplied ? { ...stored.handoffApplied } : null,
            liveTool: null,
            liveCandidates: new Map(),
            pendingTodos: false,
            flushing: false,
            recentDelivered: [],
            deliveredKeys: new Map(),
            needsTodoBaseline: false,
            needsEventBaseline: true,
            promptQueue: [],
            promptQueueAt: [],
            promptQueueKeys: [],
            promptBusyNotified: false,
            promptBusySince: 0,
            promptErrorText: null,
            promptPumping: false,
            promptHeld: false,
            cliRun: null,
            stopButtonOn: stopButtonOn ?? false,
            stopMessageId: stored?.stopMessageId ?? null,
            stopControlSending: false,
            stopControlAttemptAt: 0,
            pinSending: false,
            stopControlText: null,
            stopControlAt: 0,
            stopRetireRetryAt: 0,
            thinkingMessageId: null,
            modelCardMessageId: null,
            thinkingText: '',
            thinkingRendered: '',
            thinkingAt: 0,
            thinkingActive: false,
            thinkingSince: null,
            reasoningSnapshotSeq: null,
            reasoningStoreSeq: null,
            thinkingOrdinal: -1,
            thinkingStreamMessageId: null,
            thinkingTypedLen: 0,
            thinkingPaintChars: 0,
            thinkingTypeMs: THINKING_TYPE_PACE_MS,
            thinkingDeltaAt: 0,
            thinkingRateCps: THINKING_TYPE_SPEED_CPS,
            thinkingRateChars: 0,
            thinkingPainting: false,
            thinkingPaintEpoch: 0,
            thinkingFolded: true,
            serverErrorText: null,
            serverErrorAt: 0,
            serverErrorMsgId: null,
            serverRetryKey: null,
            freeLimitGated: false,
            freeLimitNagAt: 0,
            stoppedAt: 0,
            stopping: false,
            lastStopMsgAt: 0,
            lastFinishMsgAt: 0,
            lastFinishNoticeTurn: 0,
            priorityReplies: [],
            confirming: null,
            promptNextAttemptAt: 0,
            knownPerms: [],
            permTick: 0,
            knownQuestions: [],
            questTick: 0,
            consecutiveFailures: 0,
            missingReads: 0,
            finalized: false,
            autoNudges: 0,
            lastNudgeAt: 0,
            whipArmedAt: 0,
            turnComplete: false,
            turnFinishedAt: 0,
            lastAutoFinishBlock: '',
            stoppedByUser: false,
            sessionAgent: '',
            modeSynced: false,
            lastStepErrorAt: 0,
            lastStepNoticeAt: 0,
            turnReplyTo: null,
            turnMention: '',
            turnUserId: 0,
            digestTurn: false,
            laneReplyTo: null,
            laneMention: '',
            laneUserId: 0,
            lastLaneConsumeAt: 0,
        };
        if (existingThreadId !== undefined) {
            state.threadId = this.threadsEnabled ? existingThreadId : null;
        }
        this.rememberStampState(state);
        await this.ensureThreadId(telegram, state, allowCreate);
        if (state.threadId !== null) this.topicProbedAt.set(session.id, Date.now());
        const storedCursor = cursorUsable ? stored?.knownParts : undefined;
        if (storedCursor) {
            for (const [key, time] of Object.entries(storedCursor)) state.knownParts.set(key, time);
        }
        const storedSigs = cursorUsable ? stored?.knownEventSig : undefined;
        if (storedSigs) {
            for (const [key, sig] of Object.entries(storedSigs)) state.knownEventSig.set(key, normalizeEventSignature(sig));
        }
        state.knownPerms = cursorUsable ? [...new Set(stored?.knownPerms ?? [])].slice(-PERSISTED_CURSOR_CAP) : [];
        const storedDelivered = cursorUsable ? stored?.delivered : undefined;
        if (Array.isArray(storedDelivered)) {
            const deliveredCutoff = Date.now() - PENDING_RESTORE_TTL_MS;
            for (const entry of storedDelivered) {
                if (typeof entry?.key !== 'string' || entry.key.length === 0) continue;
                if (typeof entry.at !== 'number' || entry.at < deliveredCutoff) continue;
                const prev = state.deliveredKeys.get(entry.key);
                if (prev === undefined || prev < entry.at) state.deliveredKeys.set(entry.key, entry.at);
            }
        }
        const storedPending = stored?.pending;
        if (Array.isArray(storedPending) && Date.now() - (stored?.lastSeen ?? 0) < PENDING_RESTORE_TTL_MS) {
            for (const pair of storedPending) {
                const event = pair?.event;
                if (typeof pair?.key !== 'string' || pair.key.length === 0) continue;
                if (!event || typeof event.kind !== 'string') continue;
                if (state.pendingKeys.has(pair.key)) continue;
                const eventTime = typeof event.time === 'number' && event.time > 0 ? event.time : 0;
                const deliveredAt = state.deliveredKeys.get(pair.key);
                if (deliveredAt !== undefined && deliveredAt >= eventTime) continue;
                state.pendingKeys.set(pair.key, state.pending.length);
                state.pending.push(event);
                if (!state.knownParts.has(pair.key)) {
                    state.knownParts.set(pair.key, typeof event.time === 'number' && event.time > 0 ? event.time : Date.now());
                }
            }
        }
        const storedPartials = stored?.partials;
        if (Array.isArray(storedPartials)) {
            for (const partial of storedPartials) {
                if (typeof partial?.sig !== 'string' || partial.sig.length === 0) continue;
                if (Date.now() - partial.at >= DELIVERY_DEDUP_MS) continue;
                this.partialSends.set(partial.sig, { firstId: partial.firstId, delivered: partial.delivered, total: partial.total, at: partial.at });
            }
        }
        const storedQuestMsgs = stored?.questMsgs;
        if (Array.isArray(storedQuestMsgs)) {
            for (const refRecord of storedQuestMsgs) {
                if (typeof refRecord?.msgId !== 'number' || refRecord.msgId <= 0) continue;
                if (typeof refRecord?.reqId !== 'string' || refRecord.reqId.length === 0) continue;
                const savedStrings = Array.isArray(refRecord?.questions)
                    ? refRecord.questions.slice(0, 8).filter((q): q is string => typeof q === 'string').map((q) => q.slice(0, PERSISTED_QUESTION_TEXT_CAP))
                    : [];
                const pollRestored = refRecord.pollId && Array.isArray(refRecord.pollLabels) && refRecord.pollLabels.length >= POLL_OPTIONS_MIN;
                const questions: QuestionRequest['questions'] = savedStrings.map((question, idx) => {
                    if (pollRestored && idx === 0) {
                        return {
                            question,
                            options: (refRecord.pollLabels as string[]).map((label) => ({ label })),
                            ...(refRecord.pollMultiple === true ? { multiple: true } : {}),
                        };
                    }
                    return { question, options: [], multiple: false };
                });
                this.questReplies.set(refRecord.msgId, {
                    sessionId: session.id,
                    reqId: refRecord.reqId,
                    questions,
                    ...(refRecord.pollId ? { pollId: refRecord.pollId } : {}),
                    ...(refRecord.authorUid ? { authorUid: refRecord.authorUid } : {}),
                });
                if (!state.knownQuestions.includes(refRecord.reqId)) state.knownQuestions.push(refRecord.reqId);
                if (refRecord.pollId && Array.isArray(refRecord.pollLabels) && refRecord.pollLabels.length >= POLL_OPTIONS_MIN) {
                    const voters = new Map(refRecord.voters ?? []);
                    const votes = Array.isArray(refRecord.votes) ? refRecord.votes.slice(0, POLL_OPTIONS_MAX) : [];
                    const fallback = refRecord.votersTracked === true && voters.size === 0 && votes.some((count) => count > 0);
                    if (fallback) {
                        this.log.warn(
                            `Durevcode poll ${refRecord.pollId} resumed without tracked voters; using aggregate counts.`,
                        );
                    }
                    this.questPolls.set(refRecord.pollId, {
                        sessionId: session.id,
                        reqId: refRecord.reqId,
                        msgId: refRecord.msgId,
                        questions,
                        labels: refRecord.pollLabels,
                        voters,
                        ...(votes.length > 0 ? { votes } : {}),
                        ...(refRecord.votersTracked === true && !fallback ? { votersTracked: true } : {}),
                        ...(refRecord.finToken ? { finToken: refRecord.finToken } : {}),
                        ...(refRecord.authorUid ? { authorUid: refRecord.authorUid } : {}),
                    });
                }
            }
        }
        if (stored && Array.isArray(stored.promptQueue) && stored.promptQueue.length > 0) {
            state.promptQueue = stored.promptQueue.slice(0, MAX_QUEUED_PROMPTS);
            const storedAt = Array.isArray(stored.promptQueueAt) ? stored.promptQueueAt : [];
            state.promptQueueAt = state.promptQueue.map((_text, idx) => {
                const at = storedAt[idx];
                return typeof at === 'number' && Number.isFinite(at) && at > 0 ? at : 0;
            });
            const storedKeys = Array.isArray(stored.promptQueueKeys) ? stored.promptQueueKeys : [];
            state.promptQueueKeys = state.promptQueue.map((_text, idx) => {
                const key = storedKeys[idx];
                return typeof key === 'string' ? key.slice(0, 32) : '';
            });
            const storedLane = stored.promptLane;
            if (Array.isArray(storedLane) && storedLane.length > 0) {
                this.promptLane.set(
                    session.id,
                    storedLane.slice(0, state.promptQueue.length).map((entry) => ({
                        replyTo: entry.replyTo,
                        mention: entry.mention,
                        ...(typeof entry.uid === 'number' ? { uid: entry.uid } : {}),
                        ...(typeof entry.chatId === 'number' ? { chatId: entry.chatId } : {}),
                    })),
                );
            }
            state.turnPending = true;
            const cutoff = Date.now() - PROMPT_QUEUE_TTL_MS;
            let expired = 0;
            let expiredText = '';
            while (state.promptQueue.length > 0 && state.promptQueueAt[0] > 0 && state.promptQueueAt[0] < cutoff) {
                if (!expiredText) expiredText = state.promptQueue[0].replace(/\s+/g, ' ').trim().slice(0, 80);
                this.shiftPrompt(state);
                this.consumeLaneHead(state);
                expired += 1;
            }
            if (expired > 0) {
                this.log.warn(`Durevcode dropped ${expired} expired queued prompt(s) (session=${session.id}).`);
                await this.safeReply(
                    telegram,
                    state,
                    this.lp(this.stateScope(state)).promptFailed(
                        `queued prompt expired (24h) after restart: ${expiredText}`,
                    ),
                );
            }
            if (state.promptQueue.length === 0) state.turnPending = false;
            const replay = this.engineOrNull({ engine });
            if (replay && typeof replay.readEvents === 'function') {
                try {
                    const events = await replay.readEvents(session.id, 500);
                    this.dropQueueEchoes(state, events, stored?.lastSeen ?? 0);
                } catch (error) {
                    this.log.debug('Durevcode queued prompt echo check failed:', errorText(error));
                }
            }
        }
        state.needsTodoBaseline = state.knownParts.size > 0;
        await this.applyGatedPermissions(session.id, engine);
        if (state.threadId !== null) {
            const hadThread = existingThreadId !== undefined || (stored?.threadId ?? null) !== null;
            const reused = hadThread && stored?.threadId === state.threadId ? stored?.appliedTopicName : undefined;
            if (typeof reused === 'string' && reused.length > 0) {
                state.appliedTopicName = reused;
                state.userNamed = stored?.userNamed ?? false;
            } else if (hadThread && stored?.threadId === state.threadId) {
                state.appliedTopicName = null;
                state.userNamed = stored?.userNamed ?? false;
            } else if (existingThreadId !== undefined) {
                state.appliedTopicName = null;
                state.userNamed = true;
            } else {
                state.appliedTopicName = state.appliedTopicName
                    ?? formatTopicName(state.session.title, state.session.id, engine);
                state.userNamed = false;
            }
        }
        if (!this.isSideBotLane(state) && this.chatBackoffMs(this.chatIdOf(state)) <= 0) {
            if (state.contextMessageId === null || state.pinnedThreadId !== state.threadId) {
                await this.sendFreshPin(telegram, state);
            } else {
                let usable = true;
                if (!reusePin && allowCreate) {
                    const pinResult = await this.pinContextMessage(telegram, state, priority);
                    if (pinResult === 'gone') {
                        state.contextMessageId = null;
                        state.pinnedThreadId = null;
                        usable = false;
                        await this.sendFreshPin(telegram, state);
                    }
                }
                const reusedPin = state.contextMessageId;
                if (usable && reusedPin !== null && (allowCreate || reusePin)) {
                    const want = this.wantStopButton(state);
                    const needsMarkup = !reusePin || want || (stopButtonOn ?? false) !== want;
                    if (needsMarkup) {
                        try {
                            const markupParams: EditMessageReplyMarkupParams = {
                                chat_id: this.chatIdOf(state),
                                message_id: reusedPin,
                                reply_markup: want ? this.stopMarkup(state) : EMPTY_INLINE_MARKUP,
                            };
                            if (priority === 'interactive') await this.interactiveEditMessageReplyMarkup(telegram, markupParams);
                            else await telegram.editMessageReplyMarkup(markupParams);
                            state.stopButtonOn = want;
                        } catch (error) {
                            if (isMessageNotModifiedError(error)) {
                                state.stopButtonOn = want;
                            } else {
                                state.stopButtonOn = false;
                                if (!isMessageGoneError(error)) {
                                    this.log.debug('Durevcode stop button reset failed:', errorText(error));
                                }
                            }
                        }
                    } else {
                        state.stopButtonOn = want;
                    }
                }
            }
        }
        this.persisted[session.id] = this.persistedFromState(state);
        this.savePersisted();
        this.log.info(`Durevcode attached session ${session.id} (${session.title.slice(0, 60)})`);
        void this.syncSessionMode(telegram, state, !reusePin)
            .catch((error) => this.log.debug('Durevcode mode sync failed:', errorText(error)));
        return state;
    }

    private async syncSessionMode(
        telegram: TelegramBotPlugin,
        state: WatchedSession,
        refreshContext = true,
    ): Promise<void> {
        if (state.modeSynced) return;
        const opencode = this.engineOrNull(state);
        if (!opencode || typeof opencode.setAgent !== 'function' || typeof opencode.listAgents !== 'function') return;
        let agents: { build: string; plan: string };
        try {
            const list = await opencode.listAgents();
            if (list.length === 0) return;
            agents = pickModeAgents(list);
        } catch (error) {
            this.log.debug('Durevcode agent list failed:', errorText(error));
            return;
        }
        const wanted = state.buildMode ? agents.build : agents.plan;
        const current = this.sessionAgentOf(state);
        if (current === wanted) {
            state.sessionAgent = wanted;
            state.modeSynced = true;
            return;
        }
        let switched = false;
        try {
            switched = await opencode.setAgent(state.session.id, wanted);
        } catch (error) {
            this.log.debug('Durevcode mode sync failed:', errorText(error));
            return;
        }
        if (!switched) return;
        state.sessionAgent = wanted;
        state.modeSynced = true;
        this.savePersisted();
        this.log.info(
            `Durevcode session ${state.session.id} mode ${state.buildMode ? 'Build' : 'Plan'} applied (agent=${wanted}).`,
        );
        if (refreshContext && state.contextMessageId !== null) await this.refreshContext(telegram, state);
    }

    private sessionAgentOf(state: WatchedSession): string {
        if (state.sessionAgent) return state.sessionAgent;
        const fromList = this.lastSessionAgents.get(state.session.id);
        return fromList ?? '';
    }

    private async syncSessions(): Promise<void> {
        if (this.agentStopping) return;
        const telegram = this.getPlugin<TelegramBotPlugin>(PLUGIN_NAMES.TELEGRAM);
        const opencode = this.engineOrNull();
        if (!telegram || !opencode) return;
        let ids: string[] = [];
        try {
            ids = await this.resolveSessionIds();
            if (this.plainChatMode) {
                const boundId = this.plainLanes.get(this.config.durevcode.chatId) ?? null;
                const picked = boundId !== null
                    && (this.watched.has(boundId) || ids.includes(boundId) || this.persisted[boundId] !== undefined)
                    ? boundId
                    : ids[0] ?? null;
                ids = picked ? [picked] : [];
            }
        } catch (error) {
            this.log.debug('Durevcode session list failed:', errorText(error));
            return;
        }
        if (ids.length === 0 && this.watched.size === 0) {
            this.log.debug(`Durevcode: no sessions yet for directory: ${this.config.durevcode.directory}`);
            if (Date.now() - this.directoryNoticeAt >= DIRECTORY_NOTICE_MS) {
                this.directoryNoticeAt = Date.now();
                this.log.warn(
                    `Durevcode: 0 opencode sessions for directory "${this.config.durevcode.directory}". ` +
                        `If your sessions live elsewhere, set DUREVCODE_DIR (defaults to process.cwd()).`,
                );
            }
        }
        await this.pruneDeadBindings(opencode, new Set(ids));
        const boundSnapshot = new Set(ids.filter((id) => {
            const entry = this.persisted[id];
            return entry !== undefined && entry.threadId !== null;
        }));
        const seen = new Set<string>();
        const explicit = new Set(this.explicitSessionIds());
        let attachedThisPass = 0;
        for (const id of ids) {
            if (this.agentStopping) return;
            seen.add(id);
            if (this.retiredSessions.has(id)) continue;
            if (this.watched.has(id)) continue;
            if (this.sessionTicks.has(id)) continue;
            let session: SessionRow | null = null;
            try {
                session = await opencode.getSession(id);
            } catch (error) {
                this.log.debug('Durevcode session read failed:', errorText(error));
                continue;
            }
            if (!session) continue;
            if (
                this.isAccessEngine()
                && !this.plainChatMode
                && this.threadsEnabled
                && this.enginePickFloorAt > 0
                && !explicit.has(id)
                && !this.hasTopicBinding(id)
                && this.plainLaneChatOfSession(id) === null
                && Math.max(session.time_updated, session.time_created) < this.enginePickFloorAt
            ) {
                if (!this.pickSkipNoticedAt.has(id)) {
                    this.pickSkipNoticedAt.set(id, Date.now());
                    this.evictOldestEntries(this.pickSkipNoticedAt, TOMBSTONE_CAP);
                    this.log.debug(
                        `Durevcode session ${id} predates the engine switch; skipped instead of creating a topic.`,
                    );
                }
                continue;
            }
            if (
                this.activeEngine === 'durevengine'
                && !this.hasTopicBinding(id)
                && this.plainLaneChatOfSession(id) === null
            ) {
                this.log.debug(`Durevcode DurevEngine session ${id} has no existing topic; skipped instead of creating one.`);
                continue;
            }
            if (
                !this.plainChatMode
                && !this.hasTopicBinding(id)
                && this.plainLaneChatOfSession(id) === null
                && !this.settingBool('newTopics', this.scopeKeyOf(this.config.durevcode.chatId, null))
            ) {
                this.log.debug(`Durevcode session ${id} has no topic and new topics are disabled; skipped.`);
                continue;
            }
            if (boundSnapshot.has(id)) {
                const pre = this.persisted[id];
                if (!pre || pre.threadId === null) {
                    this.log.debug(`Durevcode attach skipped for session ${id}: its topic binding was dropped during this pass.`);
                    continue;
                }
            }
            if (attachedThisPass > 0) await this.boundaryGap(900, 400);
            try {
                const epoch = this.engineEpoch;
                const state = await this.attachSession(
                    telegram,
                    session,
                    undefined,
                    undefined,
                    this.plainLaneChatOfSession(id) ?? undefined,
                    Date.now() >= this.attachSuppressedUntil,
                );
                if (this.engineEpoch !== epoch) {
                    this.log.debug(`Durevcode attach for session ${id} dropped after an engine switch.`);
                    continue;
                }
                this.watched.set(id, state);
                attachedThisPass += 1;
                if (state.threadId !== null) {
                    this.resolveThreadRival(state);
                    this.prunePersistedThreadRivals(id, state.threadId);
                }
                this.savePersisted();
            } catch (error) {
                if (this.tombstonedSessions.has(id)) {
                    this.log.info(
                        `Durevcode attach stopped for session ${id}: its topic was deleted, ` +
                            `the session was dropped on purpose (not an error).`,
                    );
                    continue;
                }
                if (isThreadGoneError(error) || isThreadClosedError(error)) {
                    this.suppressMissingTopic(id, this.persisted[id]?.threadId ?? null);
                    this.log.debug(`Durevcode attach paused for session ${id} (topic gone or closed): ${errorText(error)}`);
                    continue;
                }
                this.log.error(`Durevcode attach failed for session ${id}:`, error);
            }
        }
        if (this.perTopicEngineEnabled()) {
            const max = this.config.durevcode.maxSessions;
            const window = Math.max(AUTO_PICK_WINDOW_MIN, max * AUTO_PICK_WINDOW_MULT);
            for (const kind of this.perTopicEngineKinds()) {
                if (kind === this.activeEngine) continue;
                const plugin = this.engineOrNull({ engine: kind });
                if (!plugin) continue;
                let rows: SessionRow[] = [];
                try {
                    rows = await this.listSessionsForSwitch(plugin, window);
                } catch (error) {
                    this.log.debug(`Durevcode ${kind} session restore list failed:`, errorText(error));
                    continue;
                }
                for (const row of rows) {
                    if (this.agentStopping) return;
                    const entry = this.persisted[row.id];
                    if (!entry) continue;
                    const laneChat = this.plainLaneChatOfSession(row.id);
                    if (entry.threadId === null && laneChat === null) continue;
                    if (entry.engine && entry.engine !== kind) continue;
                    if (this.watched.has(row.id)) {
                        seen.add(row.id);
                        continue;
                    }
                    if (this.sessionTicks.has(row.id)) continue;
                    if (this.tombstonedSessions.has(row.id) || this.retiredSessions.has(row.id)) continue;
                    if (attachedThisPass > 0) await this.boundaryGap(900, 400);
                    try {
                        const state = await this.attachSession(
                            telegram,
                            row,
                            entry.threadId ?? undefined,
                            undefined,
                            laneChat ?? undefined,
                            true,
                            kind,
                            entry.engineProvider,
                        );
                        this.watched.set(row.id, state);
                        seen.add(row.id);
                        attachedThisPass += 1;
                        if (state.threadId !== null) {
                            this.resolveThreadRival(state);
                            this.prunePersistedThreadRivals(row.id, state.threadId);
                        }
                        this.savePersisted();
                        this.log.info(`Durevcode restored topic session ${row.id} (engine=${kind}).`);
                    } catch (error) {
                        if (isThreadGoneError(error) || isThreadClosedError(error)) {
                            this.suppressMissingTopic(row.id, entry.threadId ?? null);
                            continue;
                        }
                        this.log.error(`Durevcode ${kind} session restore failed (${row.id}):`, error);
                    }
                }
            }
        }
        const now = Date.now();
        for (const [id, state] of this.watched) {
            if (seen.has(id)) continue;
            if (this.perTopicEngineEnabled() && state.engine !== this.activeEngine) continue;
            if (this.plainLaneChatOfSession(state.session.id) !== null) continue;
            if (this.sessionTicks.has(id)) continue;
            if (isUserActiveWatch(state, now)) continue;
            if (!state.finalized && !isStaleEmptyWatch(state, now)) continue;
            this.watched.delete(id);
            this.dropSessionRefs(id);
            this.log.info(`Durevcode detached session ${id} (out of auto-pick window)`);
        }
        for (const sessionId of this.plainLanes.values()) {
            if (this.watched.has(sessionId)) seen.add(sessionId);
        }
        this.evictWatchedOverflow(seen);
    }

    private evictWatchedOverflow(seen: Set<string>): void {
        const limit = Math.max(0, this.config.durevcode.maxSessions);
        if (limit === 0 || this.watched.size <= limit) return;
        if (this.explicitSessionIds().length > 0) return;
        const now = Date.now();
        const busyInteractive = (state: WatchedSession): boolean =>
            !state.turnComplete ||
            this.hasActiveDispatch(state) ||
            state.stopping ||
            state.knownPerms.length > 0 ||
            state.knownQuestions.length > 0 ||
            (state.lastEventAt !== 0 && now - state.lastEventAt < WORKING_RECENCY_MS) ||
            hasUnfinishedLiveTool(state, now) ||
            state.pending.length > 0 ||
            isUserActiveWatch(state, now) ||
            (state.lastEventAt === 0 && state.lastPromptAt === 0 && now - state.startedAt < PROMPT_LAND_GRACE_MS);
        const rank = (state: WatchedSession): number[] => [
            state.finalized ? 0 : 1,
            isStaleEmptyWatch(state, now) ? 0 : 1,
            state.threadId === null ? 0 : 1,
            state.lastEventAt || state.startedAt,
        ];
        const over = this.watched.size - limit;
        const candidates = [...this.watched.entries()]
            .filter(([id, state]) => !seen.has(id) && !this.sessionTicks.has(id) && !busyInteractive(state))
            .sort((a, b) => {
                const ra = rank(a[1]);
                const rb = rank(b[1]);
                for (let i = 0; i < ra.length; i += 1) {
                    if (ra[i] !== rb[i]) return ra[i] - rb[i];
                }
                return a[0].localeCompare(b[0]);
            });
        let evicted = 0;
        for (const [id] of candidates) {
            if (over - evicted <= 0) break;
            this.watched.delete(id);
            this.dropSessionRefs(id);
            evicted += 1;
            this.log.info(`Durevcode evicted session ${id} (watch limit ${limit})`);
        }
        if (evicted > 0) {
            this.savePersisted();
            this.log.warn(
                `Durevcode evicted ${evicted} watched session(s) above the limit ` +
                    `(${this.watched.size}/${limit} watched now).`,
            );
        }
    }

    private applyEvent(state: WatchedSession, event: RadarEvent): void {
        if (state.finalized) {
            if (event.kind === 'step') return;
            if (event.time <= state.finalizedAt) return;
        }
        state.lastEventAt = Date.now();
        state.autoNudges = 0;
        state.lastNudgeAt = 0;
        state.whipArmedAt = 0;
        if (state.finalized) {
            state.finalized = false;
            state.finalizedAt = 0;
        }
        if (
            (event.kind === 'text' || event.kind === 'tool' || event.kind === 'reasoning')
            && state.turnComplete
            && event.time > state.turnFinishedAt
        ) {
            state.turnComplete = false;
            state.turnFinishedAt = 0;
        }
        switch (event.kind) {
            case 'text': {
                const cleaned = stripDirectiveLines(event.text);
                if (cleaned !== event.text) event.text = cleaned;
                state.turnPending = false;
                state.turnTextSeen = event.text !== '';
                state.lastText = event.text;
                state.answerSinceTool = event.text !== '';
                break;
            }
            case 'tool': {
                state.turnPending = false;
                state.answerSinceTool = false;
                const toolState = toToolState(event.status);
                state.recentTools.push({ text: event.summary, state: toolState });
                if (state.recentTools.length > 6) {
                    state.recentTools.splice(0, state.recentTools.length - 6);
                }
                if (event.output && (toolState === 'ok' || toolState === 'fail')) {
                    state.lastResult = { tool: event.tool, ok: toolState === 'ok', text: event.output };
                }
                break;
            }
            case 'step': {
                if (event.cost > 0) state.usageStepCost = (state.usageStepCost ?? 0) + event.cost;
                if (typeof event.tokensIn === 'number' && event.tokensIn > 0) {
                    state.usageIn = (state.usageIn ?? 0) + event.tokensIn;
                }
                if (typeof event.tokensOut === 'number' && event.tokensOut > 0) {
                    state.usageOut = (state.usageOut ?? 0) + event.tokensOut;
                }
                const finish = event.finish.trim().toLowerCase();
                state.turnPending = false;
                if (finish === 'stop') {
                    if (!state.turnTextSeen) {
                        state.lastText = '';
                        state.answerSinceTool = false;
                    }
                    state.turnComplete = true;
                    state.turnFinishedAt = event.time > 0 ? event.time : Date.now();
                    state.lastStepErrorAt = 0;
                    if (state.liveTool && !state.liveTool.done) {
                        state.liveTool.done = true;
                        if (state.liveTool.event.kind === 'tool') {
                            state.liveTool.event = { ...state.liveTool.event, status: 'stopped' };
                        }
                    }
                    state.liveCandidates.clear();
                } else {
                    state.turnComplete = false;
                    state.turnFinishedAt = 0;
                    if (finish === 'tool-calls') state.answerSinceTool = false;
                }
                break;
            }
            case 'reasoning':
                state.turnPending = false;
                break;
            case 'user':
                state.turnPending = false;
                state.turnComplete = false;
                state.turnFinishedAt = 0;
                state.lastAutoFinishBlock = '';
                state.answerSinceTool = false;

                state.stoppedByUser = false;
                state.lastStepErrorAt = 0;
                break;
        }
    }

    private findSessionByThread(threadId: number): WatchedSession | null {
        for (const state of this.watched.values()) {
            if (state.threadId === threadId) return state;
        }
        return null;
    }

    private findPersistedSessionIdByThread(threadId: number): string | null {
        for (const [id, entry] of Object.entries(this.persisted)) {
            if (entry?.threadId === threadId && !this.watched.has(id)) return id;
        }
        return null;
    }

    private findRecoveredSessionIdByThread(threadId: number): string | null {
        for (const entry of this.topicTags.values()) {
            if (entry.threadId !== threadId) continue;
            if (this.tombstonedSessions.has(entry.sessionId)) continue;
            const bound = this.persisted[entry.sessionId]?.threadId ?? null;
            if (bound !== null && bound !== threadId) continue;
            if (this.plainLaneChatOfSession(entry.sessionId) !== null) continue;
            const live = this.watched.get(entry.sessionId);
            if (live && live.threadId !== null && live.threadId !== threadId) continue;
            return entry.sessionId;
        }
        return null;
    }

    private topicTagStale(entry: { sessionId: string; threadId: number }): boolean {
        if (this.tombstonedSessions.has(entry.sessionId)) return true;
        if (this.isMissingTopicSuppressed(entry.sessionId)) return true;
        const bound = this.persisted[entry.sessionId]?.threadId ?? null;
        if (bound !== null && bound !== entry.threadId) return true;
        const live = this.watched.get(entry.sessionId);
        return live !== undefined && live.threadId !== null && live.threadId !== entry.threadId;
    }

    private pruneTopicTags(): void {
        for (const [tag, entry] of [...this.topicTags]) {
            const canonical = en.sessionTagOf(entry.sessionId);
            if (this.topicTagStale(entry)) {
                this.topicTags.delete(tag);
                continue;
            }
            if (tag === canonical) continue;
            const owner = this.topicTags.get(canonical);
            this.topicTags.delete(tag);
            if (owner === undefined || (owner.sessionId === entry.sessionId && this.topicTagStale(owner))) {
                this.topicTags.set(canonical, { ...entry });
            }
        }
    }

    private dropSessionRefs(sessionId: string): void {
        for (const [key, childId] of [...this.subagentMessages]) {
            const run = this.contendedRuns.find((entry) => entry.sessionId === childId);
            if (!run || run.ownerId === sessionId) this.subagentMessages.delete(key);
        }
        for (const run of this.contendedRuns) {
            if (run.ownerId !== sessionId || run.finished) continue;
            const engine = this.engineOrNull({ engine: run.engine });
            if (!engine?.interruptSession) continue;
            void engine.interruptSession(run.sessionId).catch((error) => {
                this.log.debug('Durevcode orphan subagent interrupt failed:', errorText(error));
            });
        }
        this.contendedRuns = this.contendedRuns.filter((run) => run.ownerId !== sessionId);
        const renderTimer = this.thinkingRenderTimers.get(sessionId);
        if (renderTimer) {
            clearTimeout(renderTimer);
            this.thinkingRenderTimers.delete(sessionId);
        }
        const liveTimer = this.liveWakeTimers.get(sessionId);
        if (liveTimer) {
            clearTimeout(liveTimer);
            this.liveWakeTimers.delete(sessionId);
        }
        const paintRetry = this.thoughtPaintRetryTimers.get(`p${sessionId}`);
        if (paintRetry) {
            clearTimeout(paintRetry);
            this.thoughtPaintRetryTimers.delete(`p${sessionId}`);
        }
        this.lastSessionAgents.delete(sessionId);
        this.lastTasks.delete(sessionId);
        this.lastVoiceStats.delete(sessionId);
        this.topicProbedAt.delete(sessionId);
        this.promptLane.delete(sessionId);
        this.promptTracking.delete(sessionId);
        this.threadRetryAt.delete(sessionId);
        this.thinkingEpoch.delete(sessionId);
        for (const token of [...this.abandonedTools.keys()]) {
            if (token.startsWith(`${sessionId}|`)) this.abandonedTools.delete(token);
        }
        this.goneStrikes.delete(sessionId);
        this.deadStrikes.delete(sessionId);
        this.whipDebugAt.delete(sessionId);
        for (const [messageId, ref] of this.permReplies) {
            if (ref.sessionId === sessionId) this.permReplies.delete(messageId);
        }
        this.dropSessionQuestionRefs(sessionId);
    }

    private async dropSessionEverywhere(state: WatchedSession, deleteRemote: boolean): Promise<string> {
        const sessionId = state.session.id;
        this.watched.delete(sessionId);
        delete this.persisted[sessionId];
        this.dropSessionRefs(sessionId);
        this.markTombstoned(sessionId);
        if (!deleteRemote) return 'kept';
        const opencode = this.engineOrNull(state);
        if (typeof opencode?.deleteSession !== 'function') {
            return 'no-deleteSession';
        }
        try {
            const deleted = await opencode.deleteSession(sessionId);
            return deleted ? 'deleted' : 'already-gone';
        } catch (error) {
            this.log.warn(
                `Durevcode opencode deleteSession(${sessionId}) failed: ` +
                    `${error instanceof Error ? error.message : String(error)}`,
            );
            return 'failed';
        }
    }

    private async markTopicGoneSuspect(
        telegram: TelegramBotPlugin,
        state: WatchedSession,
    ): Promise<void> {
        if (
            Date.now() - this.engineSwitchedAt < DurevcodeAgent.ENGINE_SWITCH_SETTLE_MS
            || Date.now() < this.attachSuppressedUntil
        ) return;
        const key = state.session.id;
        const strikes = (this.goneStrikes.get(key) ?? 0) + 1;
        if (strikes < TOPIC_GONE_STRIKES) {
            this.goneStrikes.set(key, strikes);
            this.log.warn(
                `Durevcode topic ${state.threadId} looks gone for session ${key} ` +
                    `(strike ${strikes}/${TOPIC_GONE_STRIKES}); waiting for another signal.`,
            );
            return;
        }
        this.goneStrikes.delete(key);
        await this.onTopicGone(telegram, state);
    }

    private async onTopicGone(telegram: TelegramBotPlugin, state: WatchedSession): Promise<void> {
        const sessionId = state.session.id;
        const threadId = state.threadId;
        state.threadId = null;
        state.contextMessageId = null;
        state.pinnedThreadId = null;
        state.consecutiveFailures = 0;
        state.promptQueue = [];
        state.promptQueueAt = [];
        state.promptQueueKeys = [];
        this.promptLane.delete(sessionId);
        this.promptTracking.delete(sessionId);
        state.turnReplyTo = null;
        state.turnMention = '';
        state.turnUserId = 0;
        state.laneReplyTo = null;
        state.laneMention = '';
        state.laneUserId = 0;
        state.confirming = null;
        state.liveTool = null;
        state.pending = [];
        state.pendingKeys.clear();
        state.pendingTodos = false;
        state.droppedEvents = 0;
        const outcome = await this.dropSessionEverywhere(state, this.config.durevcode.deleteOnTopicGone === true);
        if (threadId !== null) {
            this.closedWarnedAt.delete(threadId);
            for (const [tag, entry] of [...this.topicTags]) {
                if (entry.threadId === threadId || entry.sessionId === sessionId) this.topicTags.delete(tag);
            }
        }
        if (outcome === 'failed' || outcome === 'no-deleteSession') {
            this.tombstonedSessions.delete(sessionId);
            if (threadId !== null) {
                this.persistThreadBinding(sessionId, threadId);
                const tag = en.sessionTagOf(sessionId);
                this.topicTags.set(tag, { sessionId, threadId, at: Date.now() });
            }
        }
        this.savePersisted();
        this.log.warn(
            `Durevcode topic gone (chat=${this.config.durevcode.chatId} thread=${threadId} session=${sessionId}): ` +
                `opencode session ${outcome}` +
                `${outcome === 'failed' ? '; binding and topic link kept for reuse' : ''}` +
                `${outcome === 'kept' ? '; data kept on the opencode server (set DUREVCODE_DELETE_ON_TOPIC_GONE=1 to enable deletion)' : ''}. ` +
                `No notice was sent because the topic is gone and posting into General is not allowed. ` +
                `Write in a fresh topic to start a new session.`,
        );
    }

    private prunePersistedThreadRivals(keepId: string, threadId: number): void {
        let pruned = false;
        for (const [id, entry] of Object.entries(this.persisted)) {
            if (id !== keepId && entry?.threadId === threadId) {
                delete this.persisted[id];
                pruned = true;
            }
        }
        if (pruned) this.savePersisted();
    }

    private resolveThreadRival(state: WatchedSession): void {
        if (state.threadId === null) return;
        const rival = [...this.watched.entries()].find(
            ([id, other]) => id !== state.session.id && other.threadId === state.threadId,
        );
        if (!rival) return;
        const [rivalId, rivalState] = rival;
        const stateNewer = state.session.time_updated >= rivalState.session.time_updated;
        const loserId = stateNewer ? rivalId : state.session.id;
        this.watched.delete(loserId);
        this.dropSessionRefs(loserId);
        const loserEntry = this.persisted[loserId];
        if (loserEntry) loserEntry.threadId = null;
        const loserTag = en.sessionTagOf(loserId);
        const loserTagEntry = this.topicTags.get(loserTag);
        if (loserTagEntry?.sessionId === loserId) this.topicTags.delete(loserTag);
        this.savePersisted();
        this.log.warn(
            `Durevcode resolved duplicate binding for topic ${state.threadId}: ` +
                `detached ${loserId}, kept ${stateNewer ? state.session.id : rivalId}`,
        );
    }

    private async safeReply(telegram: TelegramBotPlugin, state: WatchedSession, text: string, depth = 0): Promise<void> {
        const targetLane = state.laneChatId;
        try {
            await this.deliverMessage(telegram, state, text);
        } catch (error) {
            if (isAmbiguousDeliveryError(error)) {
                this.log.warn(`Durevcode reply delivery is uncertain and was not retried (session=${state.session.id}): ${errorText(error)}`);
                return;
            }
            if (depth >= 3) {
                this.log.warn(`Durevcode reply dropped after ${depth} retries (session=${state.session.id}): ${errorText(error)}`);
                return;
            }
            this.log.debug(`Durevcode reply failed (attempt ${depth + 1}):`, errorText(error));
            const retryMs = isRateLimitError(error)
                ? this.delayAfterRateLimit(getRetryAfterSec(error) ?? 5, 300)
                : this.quietRetryDelay(2400 * (depth + 1), 400);
            if (isRateLimitError(error)) this.governor.note429('topic-send', getRetryAfterSec(error) ?? 5);
            const timer = setTimeout(() => {
                if (this.watched.get(state.session.id) !== state) return;
                void this.withInteractionLane(state, targetLane, () => this.safeReply(telegram, state, text, depth + 1));
            }, retryMs);
            timer.unref?.();
        }
    }

    private async safeErrorReply(telegram: TelegramBotPlugin, state: WatchedSession, text: string): Promise<void> {
        try {
            await this.deliverMessage(telegram, state, text, undefined, { force: true });
        } catch (error) {
            this.log.debug('Durevcode error reply failed, scheduling retry:', errorText(error));
            await this.safeReply(telegram, state, text);
        }
    }

    private absorbRateLimit(scope: string, error: unknown, label: string, sessionId: string): number {
        if (isBackoffGateSignal(error)) return 0;
        const waitSec = getRetryAfterSec(error) ?? 10;
        const chatId = ENGINE_RATE_SCOPES.has(scope) ? null : this.chatIdForSession(sessionId);
        if (chatId === null) {
            this.rateLimitedUntil = Math.max(this.rateLimitedUntil, Date.now() + waitSec * 1000 + 1000);
        } else {
            this.chatPacer.noteRateLimit(chatId, waitSec);
        }
        this.governor.note429(scope, waitSec);
        this.log.warn(`Durevcode ${label} rate limited, retry after ${waitSec}s (session=${sessionId}).`);
        return waitSec;
    }

    private evictOldestEntries<K>(collection: { size: number; keys(): IterableIterator<K>; delete(key: K): boolean }, cap: number): void {
        while (collection.size > cap) {
            const oldest = collection.keys().next();
            if (oldest.done === true) break;
            collection.delete(oldest.value);
        }
    }

    private evictOldestByAt<K, V>(map: Map<K, V>, cap: number, keyAt: (value: V) => number): void {
        while (map.size > cap) {
            let oldestKey: K | null = null;
            let oldestAt = Number.POSITIVE_INFINITY;
            for (const [key, value] of map) {
                const at = keyAt(value);
                if (at < oldestAt) {
                    oldestAt = at;
                    oldestKey = key;
                }
            }
            if (oldestKey === null) break;
            map.delete(oldestKey);
        }
    }

    private delayAfterRateLimit(waitSec: number, jitterMs: number): number {
        return (waitSec + 1) * 1000 + this.governor.uniform(jitterMs);
    }

    private quietRetryDelay(baseMs: number, jitterMs: number): number {
        return baseMs + this.governor.uniform(jitterMs);
    }

    private rememberDelivery(state: WatchedSession, sig: string, key?: string): void {
        state.recentDelivered.push({ sig, at: Date.now(), ...(key !== undefined ? { key } : {}) });
        if (state.recentDelivered.length > DELIVERY_DEDUP_KEEP) {
            state.recentDelivered.splice(0, state.recentDelivered.length - DELIVERY_DEDUP_KEEP);
        }
    }

    private rememberDeliveredKeys(state: WatchedSession, keys: Array<string | undefined>): void {
        const at = Date.now();
        let changed = false;
        for (const key of keys) {
            if (key === undefined) continue;
            state.deliveredKeys.set(key, at);
            changed = true;
        }
        if (!changed) return;
        this.evictOldestEntries(state.deliveredKeys, DELIVERED_KEYS_CAP);
    }

    private dropFlushedEvents(
        state: WatchedSession,
        flushed: RadarEvent[],
        flushedTodos: boolean,
        flushedTodosRef: TodoItem[],
        flushedKeys: Array<string | undefined>,
        batchSig: string,
    ): void {
        this.rememberDeliveredKeys(state, flushedKeys);
        const flushedSet = new Set(flushed);
        const flushedFlags = state.pending.map((entry) => flushedSet.has(entry));
        const oldIdxToKey = new Map<number, string>();
        for (const [key, oldIdx] of state.pendingKeys) oldIdxToKey.set(oldIdx, key);
        const survived: RadarEvent[] = [];
        const survivedKeys = new Map<string, number>();
        for (let idx = 0; idx < state.pending.length; idx += 1) {
            if (flushedFlags[idx]) continue;
            survived.push(state.pending[idx]);
            const key = oldIdxToKey.get(idx);
            if (key !== undefined) survivedKeys.set(key, survived.length - 1);
        }
        state.pending = survived;
        state.pendingKeys = survivedKeys;
        if (flushedTodos && state.todos === flushedTodosRef) state.pendingTodos = false;
        state.lastEventMessageAt = Date.now();
        state.droppedEvents = 0;
        this.rememberDelivery(state, batchSig);
        this.savePersistedCoalesced();
    }

    private async deliverFreshPart(telegram: TelegramBotPlugin, state: WatchedSession, part: string, replyTo?: number, key?: string): Promise<void> {
        const sig = deliverySignature(part);
        const now = Date.now();
        state.recentDelivered = state.recentDelivered.filter((entry) => now - entry.at < DELIVERY_DEDUP_MS);
        if (state.recentDelivered.some((entry) => entry.sig === sig && (key === undefined || entry.key === key))) return;
        const sendOpts: { replyTo?: number } = {};
        if (replyTo !== undefined) sendOpts.replyTo = replyTo;
        await this.deliverMessage(telegram, state, part, undefined, sendOpts);
        this.rememberDelivery(state, sig, key);
    }

    private queuePriorityReply(state: WatchedSession, text: string, markup: InlineKeyboardMarkup | null = null): void {
        if (state.priorityReplies.length >= MAX_PRIORITY_REPLIES) {
            state.priorityReplies.shift();
            this.log.warn(`Durevcode priority reply queue overflow, dropping oldest (session=${state.session.id}).`);
        }
        state.priorityReplies.push({ text, markup });
    }

    private async safePriorityReply(
        telegram: TelegramBotPlugin,
        state: WatchedSession,
        text: string,
        markup: InlineKeyboardMarkup | null = null,
        priority: ChatPacerPriority = 'background',
    ): Promise<void> {
        try {
            await this.deliverMessage(telegram, state, text, markup ?? undefined, { force: true, priority });
            return;
        } catch (error) {
            if (isRateLimitError(error) || isUpstreamServerError(error)) {
                this.queuePriorityReply(state, text, markup);
                return;
            }
            this.log.debug('Durevcode priority reply failed:', errorText(error));
        }
    }

    private async editEngineTextCard(
        telegram: TelegramBotPlugin,
        chatId: number,
        messageId: number,
        text: string,
        markup?: InlineKeyboardMarkup,
        state?: WatchedSession | null,
    ): Promise<void> {
        this.rememberMessageStampInfo(chatId, messageId, state ? this.stampForState(state) : this.currentStampInfo());
        try {
            await this.interactiveEditMessageText(telegram, {
                chat_id: chatId,
                message_id: messageId,
                text: wellFormed(text),
                parse_mode: 'HTML',
                ...(markup ? { reply_markup: markup } : {}),
            });
        } catch (error) {
            if (isMessageNotModifiedError(error) || isMessageGoneError(error)) return;
            this.log.debug('Durevcode engine card edit failed:', errorText(error));
        }
    }

    private async flushPriorityReplies(telegram: TelegramBotPlugin, state: WatchedSession): Promise<void> {
        while (state.priorityReplies.length > 0) {
            if (this.chatBackoffMs(this.chatIdOf(state)) > 0 || Date.now() < this.upstreamBackoffUntil) return;
            const part = state.priorityReplies.shift() as { text: string; markup: InlineKeyboardMarkup | null };
            try {
                await this.deliverMessage(telegram, state, part.text, part.markup ?? undefined);
            } catch (error) {
                if (isRateLimitError(error)) {
                    this.absorbRateLimit('topic-send', error, 'priority reply', state.session.id);
                    state.priorityReplies.unshift(part);
                    return;
                }
                if (isUpstreamServerError(error)) {
                    state.priorityReplies.unshift(part);
                    return;
                }
                this.log.debug('Durevcode priority reply dropped:', errorText(error));
            }
        }
    }

    private async stoppedNotice(
        telegram: TelegramBotPlugin,
        state: WatchedSession,
        now = Date.now(),
    ): Promise<void> {
        const en = this.lp(this.stateScope(state));
        if (now - state.lastStopMsgAt < STOP_DEDUP_MS) return;
        state.lastStopMsgAt = now;
        this.endFanoutGroup(state);
        await this.safePriorityReply(telegram, state, en.STOPPED_AGAIN);
    }

    private async finishNotice(
        telegram: TelegramBotPlugin,
        state: WatchedSession,
        now = Date.now(),
    ): Promise<void> {
        const scope = this.stateScope(state);
        if (!this.settingBool('finishNotices', scope)) return;
        const en = this.lp(scope);
        if (this.stopQuiet(state)) return;
        if (now - this.engineSwitchedAt < DurevcodeAgent.ENGINE_SWITCH_SETTLE_MS) return;
        const turn = state.turnFinishedAt;
        if (turn > 0) {
            if (state.lastFinishNoticeTurn === turn) return;
        } else if (now - state.lastFinishMsgAt < FINISH_DEDUP_MS) {
            return;
        }
        state.lastFinishNoticeTurn = turn;
        state.lastFinishMsgAt = now;
        this.endFanoutGroup(state);
        await this.safePriorityReply(telegram, state, en.FINISHED_AGAIN);
    }

    private slowThinking(state: WatchedSession): void {
        state.thinkingTypeMs = Math.min(THINKING_TYPE_PACE_MAX_MS, Math.max(THINKING_TYPE_PACE_MS, Math.round(state.thinkingTypeMs * 1.3)));
    }

    private completeQueueHead(state: WatchedSession, head: string, laneBefore: PromptAttribution | undefined): PromptAttribution {
        const stillHead = state.promptQueue[0] === head;
        if (stillHead) this.shiftPrompt(state);
        const laneNow = this.promptLane.get(state.session.id)?.[0];
        const laneIntact = laneBefore === undefined ? stillHead : laneNow === laneBefore;
        if (!laneIntact) return laneBefore ?? { replyTo: null, mention: '', uid: 0, chatId: this.config.durevcode.chatId };
        return this.consumeLaneHead(state);
    }

    private dropQueueEchoes(state: WatchedSession, events: SessionEvent[], _since = 0): void {
        if (state.promptQueue.length === 0) return;
        const scope = this.stateScope(state);
        const directive = this.explicitChatLang(scope) ? this.lp(scope).promptLangDirective() : '';
        const marker = directive ? `[${directive}]` : '';
        const strip = (text: string): string => {
            const trimmed = text.trim();
            return trimmed
                .split('\n')
                .filter((line) => {
                    const value = line.trim();
                    return !(marker && value === marker) && !/^\[(?:durevcode:)?[0-9a-f]{16}\]$/.test(value);
                })
                .join('\n')
                .trim();
        };
        const markerRe = /^\[(?:durevcode:)?([0-9a-f]{16})\]$/;
        const seenKeys = new Set<string>();
        const seen = new Map<string, number[]>();
        for (const { event } of events) {
            if (event.kind !== 'user') continue;
            for (const line of event.text.split('\n')) {
                const match = markerRe.exec(line.trim());
                if (match) seenKeys.add(match[1]);
            }
            const text = strip(event.text);
            const times = seen.get(text) ?? [];
            times.push(event.time);
            seen.set(text, times);
        }
        let pruned = 0;
        while (state.promptQueue.length > 0) {
            const key = this.promptKeys(state)[0];
            if (key && seenKeys.has(key)) {
                this.shiftPrompt(state);
                this.consumeLaneHead(state);
                pruned += 1;
                continue;
            }
            const text = strip(state.promptQueue[0]);
            const queuedAt = this.promptTimes(state)[0];
            if (queuedAt === undefined || queuedAt <= 0) break;
            const floor = queuedAt - 1000;
            const times = seen.get(text) ?? [];
            const index = times.findIndex((time) => time >= floor);
            if (index < 0) break;
            times.splice(index, 1);
            this.shiftPrompt(state);
            this.consumeLaneHead(state);
            pruned += 1;
        }
        if (pruned > 0) {
            this.log.warn(`Durevcode pruned ${pruned} already-sent queued prompt(s) (session=${state.session.id}).`);
        }
        if (state.promptQueue.length === 0) state.turnPending = false;
    }

    private consumeLaneHead(state: WatchedSession): PromptAttribution {
        const lane = this.promptLane.get(state.session.id);
        const head = lane?.shift();
        if (lane && lane.length === 0) this.promptLane.delete(state.session.id);
        if (head?.chatId !== undefined) {
            const prev = state.laneChatId;
            const next = head.chatId === this.config.durevcode.chatId ? null : head.chatId;
            if (next !== prev && !this.laneCrossesSideBot(prev, next)) this.rehomeLaneCards(state);
            state.laneChatId = next;
            state.laneStamp += 1;
            state.lastLaneConsumeAt = Date.now();
        }
        return head ?? { replyTo: null, mention: '' };
    }

    private trackPrompt(state: WatchedSession, text: string, attribution: PromptAttribution, at = Date.now()): void {
        const en = this.lp(this.stateScope(state));
        const now = Date.now();
        state.serverErrorText = null;
        state.serverErrorAt = 0;
        state.serverErrorMsgId = null;
        state.serverRetryKey = null;
        let pending = true;
        const deliveries = this.echoDeliveries.get(state.session.id);
        if (deliveries) {
            for (let i = deliveries.length - 1; i >= 0; i -= 1) {
                const delivery = deliveries[i];
                if ((delivery.text !== text && stripPromptDirectiveEcho(delivery.text) !== text) || delivery.time < at - 2000) continue;
                at = delivery.time;
                pending = false;
                deliveries.splice(i, 1);
                if (deliveries.length === 0) this.echoDeliveries.delete(state.session.id);
                break;
            }
        }
        const tracked = (this.promptTracking.get(state.session.id) ?? []).filter(
            (entry) => now - entry.at < PROMPT_TRACK_TTL_MS,
        );
        const digest = text.startsWith(en.DIGEST_PROMPT_PREFIX);
        tracked.push({ text, attribution, at, pending, digest });
        this.promptTracking.set(state.session.id, tracked);
        state.digestTurn = digest;
    }

    private acceptEchoAttribution(state: WatchedSession, text: string, eventTime = Date.now()): boolean {
        const tracked = this.promptTracking.get(state.session.id);
        if (!tracked || tracked.length === 0) return false;
        const echo = stripPromptDirectiveEcho(text);
        const probe = echo.slice(0, 200);
        const matched = tracked.find((entry) => !entry.consumed && (entry.text === echo || entry.text.slice(0, 200) === probe));
        if (!matched) return false;
        matched.consumed = true;
        matched.pending = false;
        if (eventTime > matched.at) matched.at = eventTime;
        state.digestTurn = matched.digest === true;
        state.turnReplyTo = matched.attribution.replyTo;
        state.turnMention = matched.attribution.mention;
        state.turnUserId = matched.attribution.uid ?? 0;
        return true;
    }

    private recordEchoDelivery(state: WatchedSession, text: string, time: number): void {
        const list = this.echoDeliveries.get(state.session.id) ?? [];
        list.push({ text, time });
        if (list.length > 8) list.shift();
        this.echoDeliveries.set(state.session.id, list);
    }

    private trackExternalPart(state: WatchedSession, at: number): void {
        const now = Date.now();
        const tracked = (this.promptTracking.get(state.session.id) ?? []).filter(
            (entry) => now - entry.at < PROMPT_TRACK_TTL_MS,
        );
        tracked.push({ text: '', attribution: { replyTo: null, mention: '' }, at, consumed: true });
        this.promptTracking.set(state.session.id, tracked);
    }

    private timelineAttribution(state: WatchedSession, eventTime: number): PromptAttribution {
        const tracked = this.promptTracking.get(state.session.id);
        if (!tracked || tracked.length === 0) return { replyTo: state.turnReplyTo, mention: state.turnMention };
        let matched: TrackedPrompt | null = null;
        for (const entry of tracked) {
            if (entry.pending) continue;
            if (entry.at > eventTime) break;
            matched = entry;
        }
        if (!matched) return { replyTo: state.turnReplyTo, mention: state.turnMention };
        return matched.attribution;
    }

    private handleUserEvent(state: WatchedSession, event: Extract<RadarEvent, { kind: 'user' }>): boolean {
        if (this.acceptEchoAttribution(state, event.text, event.time)) return true;
        if (this.isSelfSubmitted(state.session.id, event.text, Date.now())) {
            this.recordEchoDelivery(state, event.text, event.time);
            return true;
        }
        this.trackExternalPart(state, event.time);
        state.digestTurn = false;
        state.turnReplyTo = null;
        state.turnMention = '';
        state.turnUserId = 0;
        return false;
    }

    private leadAttribution(events: RadarEvent[]): PromptAttribution {
        for (const event of events) {
            const attached = this.eventAttribution.get(event);
            if (attached && (attached.replyTo !== null || attached.mention !== '')) return attached;
        }
        return { replyTo: null, mention: '' };
    }

    private answerLead(lead: PromptAttribution, scope: string): string {
        const en = this.lp(scope);
        if (!this.settingBool('leadMention', scope) || !lead.mention) return '';
        return en.answerLeadHtml(lead.mention, lead.uid);
    }

    private quotedTarget(lead: PromptAttribution, scope: string): number | undefined {
        return this.settingBool('quoteReplies', scope) ? lead.replyTo ?? undefined : undefined;
    }

    private promptFingerprint(text: string): string {
        return text.toLowerCase().replace(/[^\p{L}\p{N}@#_]+/gu, ' ').trim().replace(/\s+/g, ' ');
    }

    private fanoutFingerprint(state: WatchedSession, text: string): string {
        return `${this.stateScope(state)}|${this.promptFingerprint(text)}`;
    }

    private sweepFanout(): void {
        const now = Date.now();
        for (const [id, group] of this.fanoutGroups) if (now - group.at > FANOUT_TTL_MS) this.fanoutGroups.delete(id);
        for (const [id, follow] of this.fanoutFollows) if (now - follow.at > FANOUT_TTL_MS) this.fanoutFollows.delete(id);
    }

    private beginAnswerFanout(state: WatchedSession, head: string): void {
        const en = this.lp(this.stateScope(state));
        if (!this.settingBool('answerFanout', this.stateScope(state))) return;
        if (head === en.AUTO_CONTINUE_TEXT) return;
        const fingerprint = this.fanoutFingerprint(state, head);
        const group = this.fanoutGroups.get(state.session.id);
        if (group) {
            if (group.fingerprint === fingerprint) {
                group.at = Date.now();
                group.primed = true;
                return;
            }
            this.dissolveFanoutFollowSet(group.followers);
            this.fanoutGroups.delete(state.session.id);
        }
        this.fanoutGroups.set(state.session.id, { fingerprint, followers: new Set(), holds: [], primed: false, at: Date.now() });
    }

    private dissolveFanoutFollowSet(followers: Set<string>): void {
        for (const sessionId of followers) {
            const follow = this.fanoutFollows.get(sessionId);
            if (follow === undefined) continue;
            this.fanoutFollows.delete(sessionId);
            this.log.debug(`Durevcode fanout dissolved for follower (session=${sessionId}).`);
        }
    }

    private findFanoutPrimary(state: WatchedSession, fingerprint: string): string | null {
        for (const [primary, group] of this.fanoutGroups) {
            if (primary === state.session.id) continue;
            if (group.fingerprint !== fingerprint) continue;
            if (group.followers.size >= FANOUT_MAX_FOLLOWERS) continue;
            return primary;
        }
        return null;
    }

    private async joinAnswerFanout(telegram: TelegramBotPlugin, state: WatchedSession, primary: string, fingerprint: string): Promise<void> {
        const group = this.fanoutGroups.get(primary);
        if (!group) return;
        if (this.fanoutGroups.has(state.session.id)) this.fanoutGroups.delete(state.session.id);
        const laneHead = this.promptLane.get(state.session.id)?.[0];
        const attribution: PromptAttribution = laneHead
            ? { replyTo: laneHead.replyTo, mention: laneHead.mention, uid: laneHead.uid, chatId: laneHead.chatId }
            : { replyTo: null, mention: '' };
        this.fanoutFollows.set(state.session.id, { primary, fingerprint, attribution, at: Date.now() });
        group.followers.add(state.session.id);
        this.log.info(`Durevcode fanout joined (follower=${state.session.id} primary=${primary}).`);
        try {
        const en = this.lp(this.stateScope(state));
            await this.safeReply(
                telegram,
                state,
                en.FANOUT_COPIED_ELSEWHERE,
            );
        } catch (error) {
            this.log.debug('Durevcode fanout join notice failed:', errorText(error));
        }
    }

    private endFanoutGroup(state: WatchedSession, discardHeld = true): void {
        state.promptHeld = false;
        const group = this.fanoutGroups.get(state.session.id);
        if (!group) return;
        this.fanoutGroups.delete(state.session.id);
        this.dissolveFanoutFollowSet(group.followers);
        if (!discardHeld) return;
        for (const sessionId of group.followers) {
            const followerState = this.watched.get(sessionId);
            if (!followerState) continue;
            while (followerState.promptQueue[0] && this.fanoutFingerprint(followerState, followerState.promptQueue[0]) === group.fingerprint) {
                this.shiftPrompt(followerState);
                this.consumeLaneHead(followerState);
            }
        }
        while (state.promptQueue[0] && this.fanoutFingerprint(state, state.promptQueue[0]) === group.fingerprint) {
            this.shiftPrompt(state);
            this.consumeLaneHead(state);
        }
        this.log.debug(`Durevcode fanout group ended (session=${state.session.id}, held duplicates discarded).`);
    }

    private dissolveFanoutFollow(state: WatchedSession): void {
        const follow = this.fanoutFollows.get(state.session.id);
        if (!follow) return;
        this.fanoutFollows.delete(state.session.id);
        const group = this.fanoutGroups.get(follow.primary);
        group?.followers.delete(state.session.id);
        const heldHead = state.promptQueue[0];
        if (heldHead) this.fanoutBounce.set(state.session.id, this.fanoutFingerprint(state, heldHead));
        this.log.debug(`Durevcode fanout dissolved on follower activity (session=${state.session.id}).`);
    }

    private async mirrorAnswerToFollowers(telegram: TelegramBotPlugin, state: WatchedSession, answer: string): Promise<void> {
        const group = this.fanoutGroups.get(state.session.id);
        if (!group || group.followers.size === 0) return;
        for (const sessionId of [...group.followers]) {
            const follow = this.fanoutFollows.get(sessionId);
            const followerState = this.watched.get(sessionId);
            if (!follow || follow.primary !== state.session.id || !followerState) {
                this.fanoutFollows.delete(sessionId);
                group.followers.delete(sessionId);
                continue;
            }
            try {
                const followerScope = this.stateScope(followerState);
                const leadText = this.answerLead(follow.attribution, followerScope);
                const text = leadText ? `${leadText} ${answer}` : answer;
                await this.deliverFreshPart(telegram, followerState, text, this.quotedTarget(follow.attribution, followerScope));
            } catch (error) {
                this.log.debug('Durevcode fanout mirror failed:', errorText(error));
                this.fanoutFollows.delete(sessionId);
                group.followers.delete(sessionId);
            }
        }
    }

    private replyMentionOf(message: Message): string {
        const from = message.from;
        if (!from) return '';
        if (typeof from.username === 'string' && from.username.length > 0) return `@${from.username}`;
        return [from.first_name, from.last_name].filter((part) => typeof part === 'string').join(' ').trim();
    }

    private inboundLaneKey(message: Message): string {
        const thread = message.message_thread_id;
        return thread === undefined || thread === null
            ? `${message.chat.id}`
            : `${message.chat.id}:${thread}`;
    }

    private queueInbound(
        telegram: TelegramBotPlugin,
        opencode: Pick<OpencodePlugin, 'replyPermission' | 'replyQuestion' | 'createSession' | 'sendPrompt' | 'getSession' | 'renameSession' | 'listModels'> & Partial<Pick<OpencodePlugin, 'interruptSession' | 'listAgents' | 'setAgent'>>,
        message: Message,
    ): Promise<void> {
        const key = this.inboundLaneKey(message);
        const previous = this.inboundChains.get(key) ?? Promise.resolve();
        const next = previous
            .then(() => this.handleInbound(telegram, opencode, message))
            .catch(async (error) => {
                this.log.error('Durevcode inbound failed:', error);
                if (this.agentStopping) return;
                await new Promise<void>((resolve) => {
                    const timer = setTimeout(resolve, 1000);
                    timer.unref?.();
                });
                const retryEngine = this.engineOrNull();
                if (!retryEngine) return;
                await this.handleInbound(telegram, retryEngine, message).catch((retryError) => {
                    this.log.error('Durevcode inbound retry failed:', retryError);
                });
            });
        this.inboundChains.set(key, next);
        const settle = (): void => {
            if (this.inboundChains.get(key) === next) this.inboundChains.delete(key);
        };
        void next.then(settle, settle);
        return next;
    }

    private async handleInbound(
        telegram: TelegramBotPlugin,
        opencode: Pick<OpencodePlugin, 'replyPermission' | 'replyQuestion' | 'createSession' | 'sendPrompt' | 'getSession' | 'renameSession' | 'listModels'> & Partial<Pick<OpencodePlugin, 'interruptSession' | 'listAgents' | 'setAgent'>>,
        message: Message,
    ): Promise<void> {
        if (this.agentStopping) return;
        const seenKey = typeof message.message_id === 'number' ? `${message.chat.id}:${message.message_id}` : '';
        if (seenKey) {
            if (this.seenInbound.has(seenKey) || this.inboundInFlight.has(seenKey)) return;
            this.inboundInFlight.add(seenKey);
        }
        try {
            await this.processInbound(telegram, opencode, message);
            if (seenKey) {
                this.seenInbound.add(seenKey);
                this.evictOldestEntries(this.seenInbound, MAX_SEEN_INBOUND);
            }
        } finally {
            if (seenKey) this.inboundInFlight.delete(seenKey);
        }
    }

    private async processInbound(
        telegram: TelegramBotPlugin,
        opencode: Pick<OpencodePlugin, 'replyPermission' | 'replyQuestion' | 'createSession' | 'sendPrompt' | 'getSession' | 'renameSession' | 'listModels'> & Partial<Pick<OpencodePlugin, 'interruptSession' | 'listAgents' | 'setAgent' | 'listSessions' | 'readEvents'>>,
        message: Message,
    ): Promise<void> {
        const from = message.from;
        if (!from || from.is_bot) return;
        if (!this.isManagedChat(message.chat.id)) {
            this.log.debug(`Durevcode inbound ignored: foreign chat ${message.chat.id} message ${message.message_id}.`);
            return;
        }
        const threadId = message.message_thread_id ?? null;
        if (threadId === null) {
            if (this.config.durevcode.botEnabled === false) {
                this.log.debug(
                    `Durevcode inbound ignored: no topic and DUREVCODE_BOT_ENABLED=0 (message=${message.message_id}).`,
                );
                return;
            }
            if (message.is_topic_message === true) {
                this.log.debug(
                    `Durevcode inbound ignored: topic flag without id (message=${message.message_id}).`,
                );
                return;
            }
            await this.inboundPlainChat(telegram, opencode, message.chat.id, message);
            return;
        }
        if (message.chat.id !== this.config.durevcode.chatId) {
            this.log.debug(
                `Durevcode inbound ignored: topical message outside the forum lane (chat=${message.chat.id} thread=${threadId}).`,
            );
            return;
        }
        this.interactiveThreads.add(threadId);
        try {
            const state = this.findSessionByThread(threadId);
            if (!state) {
                if (await this.rebindForeignEngineThread(telegram, opencode, message, threadId)) return;
                await this.handleUnknownThread(telegram, opencode, message, threadId);
                return;
            }
            await this.routeSessionInbound(telegram, opencode, state, message, threadId);
        } finally {
            this.interactiveThreads.delete(threadId);
        }
    }

    private chatIdOf(state: Pick<WatchedSession, 'laneChatId'>): number {
        return state.laneChatId ?? this.config.durevcode.chatId;
    }

    private chatIdForSession(sessionId: string | null | undefined): number | null {
        if (!sessionId) return null;
        const state = this.watched.get(sessionId);
        return state ? this.chatIdOf(state) : null;
    }

    private sessionChatId(sessionId: string | null | undefined): number {
        return this.chatIdForSession(sessionId) ?? this.config.durevcode.chatId;
    }

    private chatBackoffMs(chatId: number | string | null | undefined): number {
        const global = Math.max(0, this.rateLimitedUntil - Date.now());
        if (chatId === null || chatId === undefined) return global;
        return Math.max(global, this.chatPacer.penaltyMsLeft(chatId));
    }

    private isForumLaneChat(chatId: number): boolean {
        return chatId === this.config.durevcode.chatId && this.threadsEnabled && !this.plainChatMode;
    }

    private isForumLane(state: Pick<WatchedSession, 'laneChatId'>): boolean {
        return this.isForumLaneChat(state.laneChatId ?? this.config.durevcode.chatId);
    }

    private isManagedChat(chatId: number): boolean {
        return chatId === this.config.durevcode.chatId || chatId === this.config.durevcode.botChatId;
    }

    private isSideBotLane(state: Pick<WatchedSession, 'laneChatId'>): boolean {
        const botChatId = this.config.durevcode.botChatId;
        return botChatId !== undefined && this.chatIdOf(state) === botChatId;
    }

    private laneCrossesSideBot(prev: number | null, next: number | null): boolean {
        const botChatId = this.config.durevcode.botChatId;
        if (botChatId === undefined) return false;
        const from = prev ?? this.config.durevcode.chatId;
        const to = next ?? this.config.durevcode.chatId;
        return (from === botChatId) !== (to === botChatId);
    }

    private rehomeLaneCards(state: WatchedSession): void {
        state.contextMessageId = null;
        state.stopMessageId = null;
        state.thinkingMessageId = null;
        state.modelCardMessageId = null;
        state.stopButtonOn = false;
        state.lastContextRendered = '';
        state.lastContextStamp = '';
    }

    private async withInteractionLane<T>(
        state: WatchedSession,
        laneChatId: number | null,
        run: () => Promise<T>,
    ): Promise<T> {
        const prev = state.laneChatId;
        if ((prev ?? this.config.durevcode.chatId) === (laneChatId ?? this.config.durevcode.chatId)) return run();
        const before = state.lastLaneConsumeAt;
        if (!this.laneCrossesSideBot(prev, laneChatId)) this.rehomeLaneCards(state);
        state.laneChatId = laneChatId;
        try {
            return await run();
        } finally {
            if (state.lastLaneConsumeAt === before) state.laneChatId = prev;
        }
    }

    private isTurnStreaming(state: WatchedSession): boolean {
        return this.hasActiveDispatch(state)
            || state.thinkingActive
            || hasUnfinishedLiveTool(state, Date.now())
            || (state.turnComplete === false && Date.now() - state.lastEventAt < WORKING_RECENCY_MS);
    }

    private isTurnBusy(state: WatchedSession): boolean {
        return state.cliRun !== null
            || state.thinkingActive
            || hasUnfinishedLiveTool(state, Date.now())
            || (state.turnComplete === false && Date.now() - state.lastEventAt < WORKING_RECENCY_MS);
    }

    private laneSettled(state: WatchedSession): boolean {
        if (state.finalized) return true;
        if (state.stopping || state.stoppedByUser || this.stopQuiet(state)) return true;
        if (this.isTurnStreaming(state)) return false;
        if (this.autoContinueArmed(state)) return false;
        if (state.pending.length > 0 || state.pendingTodos) return false;
        if (state.knownQuestions.length > 0 || state.knownPerms.length > 0) return false;
        if (this.contendedRuns.some((run) => run.ownerId === state.session.id && !run.finished)) return false;
        return true;
    }

    private autoContinueArmed(state: WatchedSession): boolean {
        if (this.autoContinueMs() === 0) return false;
        if (state.turnComplete) return false;
        if (state.lastStepErrorAt !== 0) return false;
        if (state.thinkingActive) return false;
        const maxNudges = this.config.durevcode.autoContinueMax ?? AUTO_CONTINUE_DEFAULT_MAX;
        if (state.autoNudges >= maxNudges) return false;
        return state.toolCalls > 0 || state.lastText !== '';
    }

    private async inboundPlainChat(
        telegram: TelegramBotPlugin,
        opencode: Pick<OpencodePlugin, 'replyPermission' | 'replyQuestion' | 'createSession' | 'sendPrompt' | 'getSession' | 'renameSession' | 'listModels'> & Partial<Pick<OpencodePlugin, 'interruptSession' | 'listAgents' | 'setAgent'>>,
        chatId: number,
        message: Message,
    ): Promise<void> {
        const from = message.from;
        if (!from || from.is_bot) return;
        if (!(await this.isUserPermitted(telegram, from.id))) {
            this.log.warn(`Durevcode plain chat denied for user ${from.id} (chat=${chatId}).`);
            return;
        }
        if (chatId === this.config.durevcode.chatId) {
            if (this.activeEngine === 'durevengine') {
                this.log.debug(
                    `Durevcode no-topic message ignored in forum chat while DurevEngine is active; ` +
                        `send it in an existing topic (message=${message.message_id}).`,
                );
                return;
            }
            this.activatePlainChat();
        }
        const text = (message.text || message.caption || '').trim();
        if (!text && !hasMediaMessage(message)) {
            this.log.debug(
                `Durevcode plain chat ignored: empty provider message (message=${message.message_id}).`,
            );
            return;
        }
        const state = await this.ensurePlainLane(telegram, opencode, chatId, from.id);
        if (!state) {
            this.log.warn(
                `Durevcode plain chat: no session to bind (chat=${chatId} message=${message.message_id}).`,
            );
            return;
        }
        await this.routeSessionInbound(telegram, opencode, state, message, null);
    }

    private activatePlainChat(): void {
        if (this.plainChatMode) return;
        this.plainChatMode = true;
        this.threadsEnabled = false;
        this.log.info(
            `Durevcode plain chat detected for chat ${this.config.durevcode.chatId}: it has no topics, the lane binds one session.`,
        );
    }

    private plainLaneOnly(state: WatchedSession): boolean {
        if (!this.plainChatMode) return false;
        const boundId = this.plainLanes.get(this.config.durevcode.chatId) ?? null;
        return boundId !== null && boundId !== state.session.id;
    }

    private plainLaneChatOfSession(sessionId: string): number | null {
        for (const [chatId, bound] of this.plainLanes) {
            if (bound === sessionId) return chatId;
        }
        return null;
    }

    private bindPlainLane(chatId: number, sessionId: string): void {
        if (this.plainLanes.get(chatId) === sessionId) return;
        this.plainLanes.set(chatId, sessionId);
        this.savePersisted();
        this.log.info(`Durevcode plain chat ${chatId} bound to session ${sessionId}.`);
    }

    private async ensurePlainLane(
        telegram: TelegramBotPlugin,
        opencode: Pick<OpencodePlugin, 'replyPermission' | 'replyQuestion' | 'createSession' | 'sendPrompt' | 'getSession' | 'renameSession' | 'listModels'> & Partial<Pick<OpencodePlugin, 'interruptSession' | 'listAgents' | 'setAgent'>>,
        chatId: number,
        userId: number,
    ): Promise<WatchedSession | null> {
        const boundId = this.plainLanes.get(chatId) ?? null;
        if (boundId !== null) {
            const boundState = this.watched.get(boundId) ?? null;
            if (boundState) return boundState;
            const rebound = await this.attachPlainLaneSession(telegram, opencode, boundId, chatId, userId);
            if (rebound) {
                this.bindPlainLane(chatId, rebound.session.id);
                return rebound;
            }
        }
        const first = [...this.watched.values()][0] ?? null;
        if (first) {
            this.bindPlainLane(chatId, first.session.id);
            return first;
        }
        for (const id of await this.resolveSessionIds()) {
            const attached = await this.attachPlainLaneSession(telegram, opencode, id, chatId, userId);
            if (attached) {
                this.bindPlainLane(chatId, attached.session.id);
                return attached;
            }
        }
        if (this.settingBool('watchOnly', this.scopeKeyOf(chatId, null))) {
            const now = Date.now();
            if (now - this.plainLaneWarnAt >= PLAIN_LANE_WARN_TTL_MS) {
                this.plainLaneWarnAt = now;
                this.log.warn('Durevcode plain chat: watch only is on and there is no session to bind.');
            }
            return null;
        }
        if (this.automaticSessionCreationBlocked()) {
            this.log.warn(
                `Durevcode plain chat ${chatId} has no session to bind and automatic session creation is disabled; ` +
                    `the message was ignored.`,
            );
            return null;
        }
        try {
            const created = await opencode.createSession(this.config.durevcode.directory);
            this.noteSessionCreated(opencode, created);
            const fresh = await this.attachSession(telegram, created, undefined, userId, chatId);
            this.watched.set(created.id, fresh);
            this.bindPlainLane(chatId, created.id);
            this.log.info(`Durevcode plain chat created session ${created.id}.`);
            return fresh;
        } catch (error) {
            this.log.warn(`Durevcode plain chat session creation failed: ${errorText(error)}`);
            return null;
        }
    }

    private async attachPlainLaneSession(
        telegram: TelegramBotPlugin,
        opencode: Pick<OpencodePlugin, 'getSession'>,
        sessionId: string,
        chatId: number,
        userId: number,
    ): Promise<WatchedSession | null> {
        const tracked = this.watched.get(sessionId);
        if (tracked) return tracked;
        const entry = this.persisted[sessionId];
        const kind = this.perTopicEngineEnabled()
            ? entry?.engine
            : undefined;
        const plugin = (kind ? this.engineOrNull({ engine: kind }) : null) ?? opencode;
        let row: SessionRow | null = null;
        try {
            row = await plugin.getSession(sessionId);
        } catch (error) {
            let lastError: unknown = error;
            await new Promise<void>((resolve) => {
                const timer = setTimeout(resolve, 250);
                timer.unref?.();
            });
            try {
                row = await plugin.getSession(sessionId);
            } catch (retryError) {
                lastError = retryError;
            }
            if (!row) {
                const strikes = (this.deadStrikes.get(sessionId) ?? 0) + 1;
                this.deadStrikes.set(sessionId, strikes);
                this.log.debug(
                    `Durevcode plain lane attach read failed (${strikes}/${DEAD_STRIKES}): ${errorText(lastError)}`,
                );
                if (strikes >= DEAD_STRIKES && this.plainLanes.get(chatId) === sessionId) {
                    this.deadStrikes.delete(sessionId);
                    this.plainLanes.delete(chatId);
                    this.savePersisted();
                    this.log.warn(`Durevcode plain lane binding dropped: session ${sessionId} is unreachable.`);
                }
                return null;
            }
        }
        this.deadStrikes.delete(sessionId);
        if (!row || isSubagentSession(row)) {
            this.log.debug(`Durevcode plain lane attach: session ${sessionId} is unknown.`);
            return null;
        }
        const state = await this.attachSession(
            telegram,
            row,
            undefined,
            userId,
            chatId,
            true,
            kind,
            entry?.engineProvider,
        );
        this.watched.set(row.id, state);
        this.savePersisted();
        return state;
    }

    private async switchPlainLane(
        telegram: TelegramBotPlugin,
        opencode: Pick<OpencodePlugin, 'getSession'>,
        chatId: number,
        sessionId: string,
        userId: number | null,
    ): Promise<void> {
        const en = this.lp(this.scopeKeyOf(chatId, null));
        const id = sessionId.trim();
        if (id === '' || id.length > 200) return;
        if (this.plainLanes.get(chatId) === id && this.watched.has(id)) return;
        const entry = this.persisted[id];
        const kind = this.perTopicEngineEnabled() ? entry?.engine : undefined;
        const plugin = (kind ? this.engineOrNull({ engine: kind }) : null) ?? opencode;
        let row: SessionRow | null = null;
        try {
            row = await plugin.getSession(id);
        } catch (error) {
            this.log.debug(`Durevcode plain lane switch read failed: ${errorText(error)}`);
        }
        if (!row || isSubagentSession(row)) return;
        const title = (row.title || '').trim() || en.sessionTagOf(row.id);
        try {
            const tracked = this.watched.get(row.id) ?? null;
            const state = tracked ?? await this.attachPlainLaneSession(telegram, opencode, row.id, chatId, userId ?? 0);
            if (!state) {
                this.log.warn(`Durevcode plain lane switch failed: session ${row.id} did not attach.`);
                return;
            }
            this.bindPlainLane(chatId, row.id);
            const lane = chatId === this.config.durevcode.chatId ? null : chatId;
            const prevLane = state.laneChatId;
            if ((prevLane ?? this.config.durevcode.chatId) !== (lane ?? this.config.durevcode.chatId) && !this.laneCrossesSideBot(prevLane, lane)) this.rehomeLaneCards(state);
            state.laneChatId = lane;
            state.laneStamp += 1;
            if (tracked) await this.refreshSwitchedPin(telegram, state);
            await this.deliverMessage(
                telegram,
                state,
                en.switchedTo(title, en.sessionTagOf(row.id)),
            );
        } catch (error) {
            this.log.debug(`Durevcode plain lane switch failed: ${errorText(error)}`);
        }
    }

    private async refreshSwitchedPin(telegram: TelegramBotPlugin, state: WatchedSession): Promise<void> {
        const before = state.contextMessageId;
        try {
            await this.refreshContext(telegram, state);
        } catch (error) {
            this.log.debug(`Durevcode lane switch card refresh failed (session=${state.session.id}): ${errorText(error)}`);
            return;
        }
        if (before === null || state.contextMessageId === null) return;
        if (before !== state.contextMessageId) return;
        try {
            await this.pinContextMessage(telegram, state);
        } catch (error) {
            this.log.debug(`Durevcode lane switch pin failed (session=${state.session.id}): ${errorText(error)}`);
        }
    }

    private async routeSessionInbound(
        telegram: TelegramBotPlugin,
        _engineArg: Pick<OpencodePlugin, 'replyPermission' | 'replyQuestion' | 'createSession' | 'sendPrompt' | 'getSession' | 'renameSession' | 'listModels'> & Partial<Pick<OpencodePlugin, 'interruptSession' | 'listAgents' | 'setAgent' | 'listSessions' | 'readEvents'>>,
        state: WatchedSession,
        message: Message,
        threadId: number | null,
    ): Promise<void> {
        const opencode = this.engineForState(state, _engineArg);
        const from = message.from;
        if (!from || from.is_bot) return;
        const tag = `thread=${threadId ?? 'dm'}`;
        if (!(await this.isUserPermitted(telegram, from.id))) {
            this.log.warn(
                `Durevcode inbound denied for user ${from.id} (session=${state.session.id} ${tag}).`,
            );
            return;
        }
        if (message.forum_topic_edited) {
            await this.inboundTopicRename(opencode, state, message.forum_topic_edited.name);
            return;
        }
        const text = (message.text || message.caption || '').trim();
        const replyTo = message.reply_to_message?.message_id;
        state.laneReplyTo = typeof message.message_id === 'number' ? message.message_id : null;
        state.laneMention = this.replyMentionOf(message);
        state.laneUserId = from.id;
        const lane = threadId === null ? message.chat.id : null;
        if (lane === state.laneChatId) state.laneStamp += 1;
        const prevLane = state.laneChatId;
        if (
            (prevLane ?? this.config.durevcode.chatId) !== (lane ?? this.config.durevcode.chatId)
            && this.laneSettled(state)
        ) {
            if (!this.laneCrossesSideBot(prevLane, lane)) this.rehomeLaneCards(state);
            state.laneChatId = lane;
        }
        if (await this.withInteractionLane(state, lane, () => this.dispatchInboxCommand(telegram, opencode, state, text, replyTo))) {
            return;
        }
        if (this.settingBool('watchOnly', this.scopeKeyOf(message.chat.id, threadId))) {
            if (message.voice) {
                await this.withInteractionLane(state, lane, () => this.inboundVoice(telegram, state, message));
                this.log.debug(`Durevcode plain mode: transcript posted, no prompt (session=${state.session.id} message=${message.message_id}).`);
                return;
            }
            this.log.debug(`Durevcode plain mode: ignored (session=${state.session.id} ${tag} message=${message.message_id}).`);
            return;
        }
        if (text && replyTo !== undefined) {
            const run = this.subagentReplyTarget(message.chat.id, replyTo);
            if (run) {
                await this.continueSubagent(telegram, opencode, state, run, text, state.laneReplyTo ?? replyTo, from.id);
                return;
            }
        }
        if (hasMediaMessage(message)) {
            const before = state.promptQueue.length;
            await this.withInteractionLane(state, lane, () => this.inboundMediaMessage(telegram, state, message, text));
            const inboundMark = Date.now();
            await this.pumpPrompts(telegram, opencode, state);
            this.log.info(
                `Durevcode inbound pump took ${Date.now() - inboundMark}ms (session=${state.session.id} ${tag} queue=${state.promptQueue.length}).`,
            );
            if (state.promptQueue.length > before) await this.syncStopKeyboard(telegram, state);
            return;
        }
        if (!text) {
            this.log.debug(
                `Durevcode inbound ignored: empty text (session=${state.session.id} ${tag} message=${message.message_id}).`,
            );
            return;
        }
        this.enqueuePrompt(state, text, lane, this.inboundSourceKey(message));
        this.log.debug(
            `Durevcode prompt queued (session=${state.session.id} ${tag} queue=${state.promptQueue.length}).`,
        );
        const inboundMark = Date.now();
        await this.pumpPrompts(telegram, opencode, state);
        this.log.info(
            `Durevcode inbound pump took ${Date.now() - inboundMark}ms (session=${state.session.id} ${tag} queue=${state.promptQueue.length}).`,
        );
        const syncMark = Date.now();
        await this.syncStopKeyboard(telegram, state);
        this.log.info(
            `Durevcode inbound sync took ${Date.now() - syncMark}ms (session=${state.session.id} ${tag}).`,
        );
    }

    private async dispatchInboxCommand(
        telegram: TelegramBotPlugin,
        opencode: Pick<OpencodePlugin, 'replyPermission' | 'replyQuestion' | 'createSession' | 'sendPrompt' | 'getSession' | 'renameSession' | 'listModels'> & Partial<Pick<OpencodePlugin, 'interruptSession' | 'listAgents' | 'setAgent' | 'getUsageLimits' | 'listSkills' | 'deleteSession' | 'setModel' | 'listSessions' | 'readEvents'>>,
        state: WatchedSession,
        text: string,
        replyTo: number | undefined,
    ): Promise<boolean> {
        const command = text.split(/\s+/)[0]?.toLowerCase().split('@')[0];
        if (command === '/stop') {
            await this.stopActiveTarget(telegram, opencode, state);
            return true;
        }
        if (command === '/mode') {
            if (!(await this.adminCardGate(telegram, state))) return true;
            await this.sendModeCard(telegram, opencode, state);
            return true;
        }
        if (command === '/models' || command === '/model') {
            if (!(await this.adminCardGate(telegram, state))) return true;
            const query = text.trim().split(/\s+/).slice(1).join(' ').trim();
            state.modelCardQuery = query.length > 0 ? query : undefined;
            state.modelCardPage = 0;
            await this.sendModelCard(telegram, opencode, state);
            return true;
        }
        if (command === '/status') {
            await this.sendStatusCard(telegram, state);
            return true;
        }
        if (command === '/handoff') {
            await this.handleHandoffCommand(telegram, state, text);
            return true;
        }
        if (command === '/doctor') {
            if (!(await this.adminCardGate(telegram, state))) return true;
            const checks = this.doctorChecks();
            const warningCount = checks.filter((check) => check.status === 'warn').length;
            const failCount = checks.filter((check) => check.status === 'fail').length;
            await this.safeReply(
                telegram,
                state,
                this.lp(this.stateScope(state)).doctorReportText({ now: Date.now(), checks, warningCount, failCount }),
            );
            return true;
        }
        if (command === '/engine') {
            if (!(await this.adminCardGate(telegram, state))) return true;
            const target = text.trim().split(/\s+/)[1]?.toLowerCase().split('@')[0] ?? '';
            if (target === 'durevengine' || target === 'durevcode') {
                await this.switchEngineByCommand(telegram, state, 'durevengine');
                return true;
            }
            if (target === 'opencode') {
                await this.switchEngineByCommand(telegram, state, 'opencode');
                return true;
            }
            if (target === 'claudecode' || target === 'claude' || target === 'claude-code') {
                await this.switchEngineByCommand(telegram, state, 'claudecode');
                return true;
            }
            if (target === 'dseek' || target === 'dsh' || target === 'deepseek' || target === 'deepseek-harness' || target === 'deepseekharness') {
                await this.switchEngineByCommand(telegram, state, 'dseek');
                return true;
            }
            if (target === 'codex' || target === 'codex-cli') {
                await this.switchEngineByCommand(telegram, state, 'codex');
                return true;
            }
            await this.sendEngineCard(telegram, state);
            return true;
        }
        if (command === '/providers' || command === '/provider') {
            if (!(await this.adminCardGate(telegram, state))) return true;
            await this.sendProviderCard(telegram, state);
            return true;
        }
        if (command === '/limits') {
            if (!(await this.adminCardGate(telegram, state))) return true;
            await this.sendLimitsCard(telegram, opencode, state);
            return true;
        }
        if (command === '/usage') {
            if (!(await this.adminCardGate(telegram, state))) return true;
            await this.sendUsageCard(telegram, state);
            return true;
        }
        if (command === '/skills') {
            if (!(await this.adminCardGate(telegram, state))) return true;
            await this.sendSkillsCard(telegram, opencode, state);
            return true;
        }
        if (command === '/reset' || command === '/new') {
            if (!(await this.adminCardGate(telegram, state))) return true;
            await this.resetSession(telegram, opencode, state);
            return true;
        }
        if (command === '/compact') {
            if (!(await this.adminCardGate(telegram, state))) return true;
            await this.handleCompactCommand(telegram, opencode, state);
            return true;
        }
        if (command === '/preset') {
            if (!(await this.adminCardGate(telegram, state))) return true;
            await this.handlePresetCommand(telegram, opencode, state, text);
            return true;
        }
        if (command === '/sessions') {
            if (!(await this.adminCardGate(telegram, state))) return true;
            await this.sendSessionsCard(telegram, state);
            return true;
        }
        if (command === '/settings') {
            if (!(await this.adminCardGate(telegram, state))) return true;
            await this.sendSettingsCard(telegram, state);
            return true;
        }
        if (command === '/langs' || command === '/lang') {
            if (!(await this.adminCardGate(telegram, state))) return true;
            await this.sendLangsCard(telegram, state);
            return true;
        }
        if (command === '/help') {
            await this.safeReply(telegram, state, this.lp(this.stateScope(state)).helpCardText());
            return true;
        }
        if (command === '/subagents') {
            await this.sendSubagentsCard(telegram, opencode, state);
            return true;
        }
        if (command === '/subagent') {
            if (this.settingBool('watchOnly', this.stateScope(state))) return false;
            const task = text.split(/\s+/).slice(1).join(' ').trim();
            const scope = this.stateScope(state);
            if (task.length === 0) {
                await this.safeReply(telegram, state, this.lp(scope).SUBAGENT_HINT);
                return true;
            }
            if (typeof opencode.createSession !== 'function') return false;
            const attached: PromptAttribution = {
                replyTo: state.laneReplyTo,
                mention: state.laneMention,
                uid: state.laneUserId,
                chatId: state.laneChatId ?? this.config.durevcode.chatId,
            };
            state.laneReplyTo = null;
            state.laneMention = '';
            state.laneUserId = 0;
            if (await this.launchSubagent(telegram, opencode, state, task, attached)) return true;
            await this.safeReply(telegram, state, this.lp(scope).SUBAGENT_FALLBACK);
            const wasEmpty = state.promptQueue.length === 0;
            state.laneReplyTo = attached.replyTo;
            state.laneMention = attached.mention;
            state.laneUserId = attached.uid ?? 0;
            this.enqueuePrompt(state, task, attached.chatId);
            state.laneReplyTo = null;
            state.laneMention = '';
            state.laneUserId = 0;
            state.stoppedAt = 0;
            state.stoppedByUser = false;
            this.lastTasks.set(state.session.id, { text: task, at: Date.now() });
            if (wasEmpty) this.beginAnswerFanout(state, task);
            this.submittedPrompts.push({ session: state.session.id, text: task, at: Date.now() });
            if (this.submittedPrompts.length > MAX_SUBMITTED_PROMPTS) {
                this.submittedPrompts.splice(0, this.submittedPrompts.length - MAX_SUBMITTED_PROMPTS);
            }
            await this.pumpPrompts(telegram, opencode, state);
            return true;
        }
        if (replyTo !== undefined) {
            const pendingPerm = this.permReplies.get(replyTo);
            if (pendingPerm && pendingPerm.sessionId === state.session.id && (command === '/allow' || command === '/deny')) {
                await this.answerPermission(telegram, opencode, state, pendingPerm.permId, replyTo, command === '/allow' ? 'once' : 'reject');
                return true;
            }
            const pendingQuest = this.questReplies.get(replyTo);
            if (pendingQuest && pendingQuest.sessionId === state.session.id && text) {
                await this.answerQuestionText(telegram, opencode, state, pendingQuest, text);
                return true;
            }
        }
        if (!this.naturalTextCommandsEnabled()) return false;
        if (this.matchVoiceStop(text)) {
            this.log.debug(`Durevcode voice command: stop by text (session=${state.session.id}).`);
            await this.stopActiveTarget(telegram, opencode, state);
            return true;
        }
        const spoken = this.matchCardCommand(text);
        if (spoken === 'status') {
            await this.sendStatusCard(telegram, state);
            return true;
        }
        if (spoken === 'sessions') {
            if (!(await this.adminCardGate(telegram, state))) return true;
            await this.sendSessionsCard(telegram, state);
            return true;
        }
        if (spoken === 'settings') {
            if (!(await this.adminCardGate(telegram, state))) return true;
            await this.sendSettingsCard(telegram, state);
            return true;
        }
        if (spoken === 'models') {
            if (!(await this.adminCardGate(telegram, state))) return true;
            await this.sendModelCard(telegram, opencode, state);
            return true;
        }
        if (spoken === 'mode') {
            if (!(await this.adminCardGate(telegram, state))) return true;
            await this.sendModeCard(telegram, opencode, state);
            return true;
        }
        return false;
    }

    private matchCardCommand(text: string): 'mode' | 'models' | 'status' | 'settings' | 'sessions' | null {
        const normalized = text.trim().replace(/[?!.…]+$/, '').replace(/\s+/g, ' ').toLowerCase();
        const tokens = normalized.split(' ').filter((token) => token.length > 0);
        if (tokens.length === 0 || tokens.length > 5) return null;
        if (SESSIONS_CARD_ROOTS.some((root) => tokens.some((token) => token.startsWith(root)))) return 'sessions';
        if (tokens.some((token) => MODELS_CARD_ROOTS.some((root) => token.startsWith(root)))) return 'models';
        if (tokens.some((token) => MODE_CARD_ROOTS.some((root) => token.startsWith(root)))) return 'mode';
        if (tokens.some((token) => STATUS_CARD_ROOTS.some((root) => token.startsWith(root)))) return 'status';
        if (tokens.some((token) => SETTINGS_CARD_ROOTS.some((root) => token.startsWith(root)))) return 'settings';
        return null;
    }

    private cleanVoiceToken(token: string): string {
        return token.toLowerCase().replace(/^[^a-zа-яё0-9]+|[^a-zа-яё0-9]+$/g, '');
    }

    private matchVoiceStop(text: string): boolean {
        const normalized = text.trim().replace(/[?!.…]+$/, '').replace(/\s+/g, ' ').toLowerCase();
        const tokens = normalized.split(' ').filter((token) => token.length > 0);
        return tokens.slice(0, 2).some((token) => VOICE_STOP_WORDS.includes(this.cleanVoiceToken(token)));
    }

    private spokenModelOrdinalIndex(token: string): number | null {
        const clean = this.cleanVoiceToken(token);
        if (/^[0-9]+$/.test(clean)) {
            const index = Number.parseInt(clean, 10) - 1;
            return index >= 0 && index < 19 ? index : null;
        }
        for (const [root, index] of MODEL_PICK_ORDINALS) {
            if (clean.startsWith(root)) return index;
        }
        return null;
    }

    private modelNameToken(model: ModelApiInfo, token: string): boolean {
        const clean = token.toLowerCase().replace(/[^a-z0-9]+/g, '');
        if (clean.length < 4) return false;
        const name = `${model.name || model.id}`.toLowerCase().replace(/[^a-z0-9]+/g, '');
        const id = model.id.toLowerCase().replace(/[^a-z0-9]+/g, '');
        return name.startsWith(clean) || id.startsWith(clean);
    }

    private spokenModelIndex(text: string, entries: ModelApiInfo[]): number | null {
        const normalized = text.trim().replace(/[?!.…]+$/, '').replace(/\s+/g, ' ').toLowerCase();
        const tokens = normalized.split(' ').filter((token) => token.length > 0);
        if (tokens.length === 0 || tokens.length > 6) return null;
        const ordinal = tokens.map((token) => this.spokenModelOrdinalIndex(token)).find((index) => index !== null) ?? null;
        const anchored = tokens.some((token) => MODEL_PICK_ANCHORS.some((root) => token.startsWith(root)));
        const bareOrdinal =
            (tokens.length === 1 && ordinal !== null) ||
            (tokens.length === 2 && ordinal !== null &&
                tokens.some((token) => NUMBER_VOICE_FILLERS.includes(this.cleanVoiceToken(token))));
        if (!anchored && !bareOrdinal) return null;
        if (ordinal !== null) return ordinal < entries.length ? ordinal : null;
        if (!anchored) return null;
        const nameIndex = entries.findIndex((model) => tokens.some((token) => this.modelNameToken(model, token)));
        return nameIndex >= 0 ? nameIndex : null;
    }

    private async voicePickModel(
        telegram: TelegramBotPlugin,
        opencode: Pick<OpencodePlugin, 'setModel' | 'listModels'> & Partial<Pick<OpencodePlugin, 'getModelLimit'>>,
        state: WatchedSession,
        text: string,
    ): Promise<boolean> {
        const en = this.lp(this.stateScope(state));
        if (state.modelCardMessageId === null) return false;
        if (!(await this.isForumAdmin(telegram, state.laneUserId))) {
            await this.adminCardGate(telegram, state);
            return true;
        }
        let models: ModelApiInfo[];
        try {
            models = await this.listModelsCached(opencode);
        } catch (error) {
            this.log.debug('Durevcode model voice list failed:', errorText(error));
            return false;
        }
        const entries = en.modelCardEntries(models, displayModel(state.session.model), this.modelProviderOf(state));
        const index = this.spokenModelIndex(text, entries);
        const picked = index !== null ? entries[index] : undefined;
        if (index === null || !picked) return false;
        this.log.debug(`Durevcode voice command: model pick #${index + 1} of ${entries.length} (session=${state.session.id}).`);
        await this.switchSessionModel(telegram, opencode, state, picked.id, '', state.modelCardMessageId, async (noteText?: string) => {
            await this.safeReply(telegram, state, noteText ?? en.modelSwitched(picked.id));
        });
        return true;
    }

    private matchVoiceContinue(text: string): boolean {
        const normalized = text.trim().replace(/[?!.…]+$/, '').replace(/\s+/g, ' ').toLowerCase();
        const tokens = normalized.split(' ').filter((token) => token.length > 0);
        return tokens.slice(0, 2).some((token) => VOICE_CONTINUE_ROOTS.some((root) => token.startsWith(root)));
    }

    private hasRunningWork(state: WatchedSession): boolean {
        return !state.turnComplete
            || state.promptQueue.length > 0
            || state.confirming !== null
            || state.cliRun !== null
            || state.pending.length > 0
            || state.pendingTodos
            || state.liveTool !== null;
    }

    private async voiceContinueTask(
        telegram: TelegramBotPlugin,
        opencode: Pick<OpencodePlugin, 'sendPrompt'>,
        state: WatchedSession,
    ): Promise<boolean> {
        const en = this.lp(this.stateScope(state));
        const last = this.lastTasks.get(state.session.id);
        if (!last || last.text.trim() === '') {
            await this.safeReply(telegram, state, en.CONTINUE_NOTHING);
            return true;
        }
        this.log.debug(`Durevcode voice command: continue (session=${state.session.id}).`);
        this.enqueuePrompt(state, last.text);
        await this.safeReply(telegram, state, en.CONTINUE_QUEUED);
        return true;
    }

    private voicePermDecision(text: string): 'allow' | 'deny' | null {
        const normalized = text.trim().replace(/[?!.…]+$/, '').replace(/\s+/g, ' ').toLowerCase();
        const tokens = normalized.split(' ').filter((token) => token.length > 0);
        const head = tokens.slice(0, 2).map((token) => this.cleanVoiceToken(token));
        if (head.some((token) => VOICE_PERM_DENY.includes(token))) return 'deny';
        if (head.some((token) => VOICE_PERM_ALLOW.includes(token))) return 'allow';
        return null;
    }

    private spokenQuestionOption(question: QuestionRequest['questions'][number], text: string): string | null {
        const options = question?.options ?? [];
        if (options.length === 0) return null;
        const ordinal = this.spokenModelOrdinalIndex(text);
        if (ordinal !== null) return ordinal < options.length ? options[ordinal].label : null;
        const normalized = text.trim().replace(/[?!.…]+$/, '').replace(/\s+/g, ' ').toLowerCase();
        const tokens = normalized.split(' ').filter((token) => token.length > 0).map((token) => this.cleanVoiceToken(token));
        if (tokens.length === 0 || tokens.length > 3) return null;
        for (const option of options) {
            const label = option.label.trim().toLowerCase();
            const firstWord = label.split(/[ ,;]+/)[0] ?? '';
            const candidates = [this.cleanVoiceToken(label), this.cleanVoiceToken(firstWord)];
            for (const candidate of candidates) {
                if (candidate === '') continue;
                if (tokens.includes(candidate)) return option.label;
                if (candidate.length >= 3 && tokens.some((token) => token.startsWith(candidate))) return option.label;
            }
        }
        return null;
    }

    private async voiceAnswerCards(
        telegram: TelegramBotPlugin,
        opencode: Pick<OpencodePlugin, 'replyPermission' | 'replyQuestion'>,
        state: WatchedSession,
        replyTo: number | undefined,
        text: string,
    ): Promise<boolean> {
        const en = this.lp(this.stateScope(state));
        if (replyTo === undefined) return false;
        const pendingPerm = this.permReplies.get(replyTo);
        if (pendingPerm && pendingPerm.sessionId === state.session.id) {
            const decision = this.voicePermDecision(text);
            if (decision === 'allow') {
                await this.answerPermission(telegram, opencode, state, pendingPerm.permId, replyTo, 'once');
                return true;
            }
            if (decision === 'deny') {
                await this.answerPermission(telegram, opencode, state, pendingPerm.permId, replyTo, 'reject');
                return true;
            }
            await this.safeReply(telegram, state, en.PERM_DECIDE_HINT);
            return true;
        }
        const pendingQuest = this.questReplies.get(replyTo);
        if (pendingQuest && pendingQuest.sessionId === state.session.id) {
            if (pendingQuest.authorUid && pendingQuest.authorUid > 0 && state.laneUserId !== pendingQuest.authorUid
                && !(await this.isForumAdmin(telegram, state.laneUserId))) {
                await this.safeReply(telegram, state, en.ADMIN_GATE_GENERIC);
                return true;
            }
            if (pendingQuest.questions.length === 1) {
                const label = this.spokenQuestionOption(pendingQuest.questions[0], text);
                if (label !== null) {
                    this.log.debug(`Durevcode voice command: question option (session=${state.session.id}).`);
                    await this.resolveQuestion(telegram, opencode, state, pendingQuest, [[label]]);
                    return true;
                }
            }
            await this.answerQuestionText(telegram, opencode, state, pendingQuest, text);
            return true;
        }
        return false;
    }

    private async rebindForeignEngineThread(
        telegram: TelegramBotPlugin,
        opencode: Pick<OpencodePlugin, 'createSession' | 'sendPrompt' | 'getSession' | 'listModels' | 'replyPermission' | 'replyQuestion' | 'renameSession'> & Partial<Pick<OpencodePlugin, 'interruptSession'>>,
        message: Message,
        threadId: number,
    ): Promise<boolean> {
        if (typeof opencode.createSession !== 'function') return false;
        const from = message.from;
        if (!from || from.is_bot) return false;
        if (!(await this.isUserPermitted(telegram, from.id))) {
            this.log.warn(`Durevcode foreign-engine rebind denied for user ${from.id} (thread=${threadId}).`);
            return true;
        }
        const oldId = this.findPersistedSessionIdByThread(threadId);
        if (!oldId) return false;
        const stored = this.persisted[oldId];
        if (this.perTopicEngineEnabled() && stored?.engine) return false;
        const engineKey = this.engineIdentity();
        if (!stored?.engineKey || stored.engineKey === engineKey) return false;
        let created: Awaited<ReturnType<OpencodePlugin['createSession']>> | null = null;
        let readFailed = false;
        try {
            const existing = await opencode.getSession(oldId);
            if (existing) created = existing as Awaited<ReturnType<OpencodePlugin['createSession']>>;
        } catch (error) {
            readFailed = true;
            this.log.warn(`Durevcode foreign-engine session read failed (session=${oldId}): ${errorText(error)}`);
        }
        if (!created && !readFailed) {
            const recoveredId = this.findRecoveredSessionIdByThread(threadId);
            if (recoveredId) {
                try {
                    const recovered = await opencode.getSession(recoveredId);
                    if (recovered) created = recovered as Awaited<ReturnType<OpencodePlugin['createSession']>>;
                } catch (error) {
                    readFailed = true;
                    this.log.warn(`Durevcode foreign-engine recovery read failed (session=${recoveredId}): ${errorText(error)}`);
                }
            }
        }
        if (readFailed) {
            try {
                await telegram.sendMessage({
                    chat_id: this.chatId(),
                    message_thread_id: threadId,
                    text: this.lp(this.scopeKeyOf(this.chatId(), threadId)).TOPIC_RESTORE_FAILED,
                    disable_notification: true,
                });
            } catch {
            }
            return true;
        }
        if (!created || typeof created.id !== 'string' || created.id.length === 0) {
            try {
                created = await opencode.createSession(this.config.durevcode.directory);
            } catch (error) {
                this.log.warn(
                    `Durevcode topic ${threadId} belongs to session ${oldId} from another engine; ` +
                        `a fresh session could not be created: ${errorText(error)}`,
                );
                try {
                    await telegram.sendMessage({
                        chat_id: this.chatId(),
                        message_thread_id: threadId,
                        text: this.lp(this.scopeKeyOf(this.chatId(), threadId)).TOPIC_SESSION_CREATE_FAILED,
                        disable_notification: true,
                    });
                } catch {
                }
                return true;
            }
            this.log.info(
                `Durevcode topic ${threadId} belongs to session ${oldId} from another engine; ` +
                    `created fresh session ${created.id} in the active engine.`,
            );
        }
        if (created.id !== oldId) {
            delete this.persisted[oldId];
        }
        this.persisted[created.id] = {
            ...stored,
            threadId,
            lastSeen: Date.now(),
            engineKey,
            ...(stored.appliedTopicName !== undefined ? { appliedTopicName: stored.appliedTopicName } : {}),
            userNamed: true,
        };
        this.boundVerifyCache.delete(oldId);
        this.sessionTicks.delete(oldId);
        this.deadStrikes.delete(oldId);
        this.goneStrikes.delete(oldId);
        this.tombstonedSessions.delete(oldId);
        for (const [tag, entry] of [...this.topicTags]) {
            if (entry.sessionId === oldId) this.topicTags.set(tag, { ...entry, sessionId: created.id, at: Date.now() });
        }
        for (const [chatId, boundId] of [...this.plainLanes]) {
            if (boundId === oldId) this.plainLanes.set(chatId, created.id);
        }
        this.savePersisted();
        let state: WatchedSession;
        try {
            state = await this.attachSession(telegram, created as SessionRow, threadId, from.id);
        } catch (error) {
            this.log.warn(`Durevcode engine rebind attach failed (session=${created.id} thread=${threadId}): ${errorText(error)}`);
            return false;
        }
        this.watched.set(created.id, state);
        this.log.info(`Durevcode rebound topic ${threadId} from ${oldId} to ${created.id} after engine switch.`);
        this.creatingThreads.set(threadId, []);
        await this.drainCreatingThread(telegram, opencode, state, threadId, message);
        return true;
    }

    private async handleUnknownThread(
        telegram: TelegramBotPlugin,
        opencode: Pick<OpencodePlugin, 'createSession' | 'sendPrompt' | 'getSession' | 'listModels' | 'replyPermission' | 'replyQuestion' | 'renameSession'> & Partial<Pick<OpencodePlugin, 'interruptSession'>> & Partial<{ deleteSession: (id: string) => Promise<boolean> }>,
        message: Message,
        threadId: number,
    ): Promise<void> {
        const en = this.lp(this.scopeKeyOf(message.chat?.id, threadId));
        if (Date.now() < this.attachSuppressedUntil && !this.interactiveThreads.has(threadId)) {
            this.log.debug(`Durevcode unknown topic ignored during engine-switch attach window (thread=${threadId}).`);
            return;
        }
        if (!this.isForumLaneChat(message.chat.id)) {
            this.log.debug(`Durevcode unknown topic ignored: not a forum lane (chat=${message.chat.id} thread=${threadId}).`);
            return;
        }
        if (threadId === 1) {
            this.log.debug(`Durevcode unknown topic ignored: general topic (message=${message.message_id}).`);
            return;
        }
        const inboundScope = this.scopeKeyOf(message.chat.id, threadId);
        if (!this.settingBool('newTopics', inboundScope)) {
            this.log.debug(`Durevcode unknown topic ignored: new topics disabled (thread=${threadId}).`);
            return;
        }
        if (this.settingBool('watchOnly', inboundScope)) {
            this.log.debug(`Durevcode plain mode: new topic session not created (thread=${threadId}).`);
            return;
        }
        const from = message.from;
        if (!from || from.is_bot) return;
        if (!(await this.isUserPermitted(telegram, from.id))) {
            this.log.warn(`Durevcode new-topic denied for user ${from.id} (thread=${threadId}).`);
            return;
        }
        const replyTo = message.reply_to_message?.message_id;
        if (replyTo !== undefined && this.permReplies.has(replyTo)) {
            this.log.debug(`Durevcode unknown topic ignored: permission reply (thread=${threadId}).`);
            return;
        }
        const text = (message.text || message.caption || '').trim();
        if (!text && !hasMediaMessage(message)) {
            this.log.debug(`Durevcode unknown topic ignored: empty text (thread=${threadId} message=${message.message_id}).`);
            return;
        }
        const pending = this.creatingThreads.get(threadId);
        if (pending) {
            pending.push(message);
            return;
        }
        const requestedEngine = this.requestedEngineFromText(text);
        if (requestedEngine && !(await this.isForumAdmin(telegram, from.id))) {
            this.log.warn(`Durevcode new-topic engine selection denied for user ${from.id} (thread=${threadId}).`);
            try {
                await telegram.sendMessage({
                    chat_id: this.chatId(),
                    message_thread_id: threadId,
                    text: en.ADMIN_ONLY_ENGINE,
                    disable_notification: true,
                });
            } catch {
            }
            return;
        }
        this.creatingThreads.set(threadId, []);
        try {
            const reboundId = this.findPersistedSessionIdByThread(threadId);
            const reboundEntry = reboundId ? this.persisted[reboundId] : undefined;
            const preferredKind = requestedEngine
                ?? (this.perTopicEngineEnabled() ? reboundEntry?.engine : undefined)
                ?? null;
            if (reboundId) {
                const reboundKind = this.perTopicEngineEnabled() && reboundEntry?.engine
                    ? reboundEntry.engine
                    : this.activeEngine;
                const reboundEngine = this.engineOrNull({ engine: reboundKind }) ?? opencode;
                let existing: SessionRow | null = null;
                try {
                    existing = await reboundEngine.getSession(reboundId);
                } catch (error) {
                    this.log.debug('Durevcode rebind read failed:', errorText(error));
                    throw error;
                }
                if (!existing) {
                    const strikes = (this.deadStrikes.get(reboundId) ?? 0) + 1;
                    if (strikes < DEAD_STRIKES) {
                        this.deadStrikes.set(reboundId, strikes);
                        this.log.warn(
                            `Durevcode session ${reboundId} unreadable for topic ${threadId} ` +
                                `(strike ${strikes}/${DEAD_STRIKES}); keeping the binding, retry on the next message.`,
                        );
                        return;
                    }
                    this.deadStrikes.delete(reboundId);
                    delete this.persisted[reboundId];
                    this.markTombstoned(reboundId);
                    for (const [tag, entry] of [...this.topicTags]) {
                        if (entry.sessionId === reboundId) this.topicTags.delete(tag);
                    }
                    this.savePersisted();
                    this.log.warn(`Durevcode dropped stale topic binding: session ${reboundId} is gone, thread ${threadId} will get a fresh one`);
                } else if (!this.watched.has(existing.id)) {
                    const state = await this.attachSession(
                        telegram,
                        existing,
                        threadId,
                        from.id,
                        undefined,
                        true,
                        reboundKind,
                        reboundEntry?.engineProvider,
                    );
                    this.watched.set(existing.id, state);
                    this.prunePersistedThreadRivals(existing.id, threadId);
                    this.savePersisted();
                    this.log.info(`Durevcode rebound session ${existing.id} to topic ${threadId}`);
                    await this.drainCreatingThread(telegram, reboundEngine, state, threadId, message);
                    return;
                } else {
                    const state = this.watched.get(existing.id)!;
                    if (state.threadId !== null && state.threadId !== threadId) {
                        this.log.warn(
                            `Durevcode topic ${threadId} points at session ${existing.id}, but that session is ` +
                                `already bound to topic ${state.threadId}; the stale link was dropped.`,
                        );
                        delete this.persisted[existing.id];
                        this.savePersisted();
                    } else {
                        if (state.threadId === null) {
                            this.log.info(`Durevcode rebinds watched session ${existing.id} to topic ${threadId}`);
                            state.threadId = threadId;
                            state.userNamed = true;
                            this.persistThreadBinding(existing.id, threadId, true);
                            this.prunePersistedThreadRivals(existing.id, threadId);
                            this.savePersisted();
                            this.log.info(`Durevcode restored topic ${threadId} for watched session ${existing.id}`);
                        }
                        await this.drainCreatingThread(telegram, this.engineOrNull(state) ?? reboundEngine, state, threadId, message);
                        return;
                    }
                }
            }
            const recoveredId = this.findRecoveredSessionIdByThread(threadId);
            if (recoveredId) {
                const recoveredEntry = this.persisted[recoveredId];
                const recoveredKind = this.perTopicEngineEnabled() && recoveredEntry?.engine
                    ? recoveredEntry.engine
                    : this.activeEngine;
                const recoveredEngine = this.engineOrNull({ engine: recoveredKind }) ?? opencode;
                let recovered: SessionRow | null = null;
                try {
                    recovered = await recoveredEngine.getSession(recoveredId);
                } catch (error) {
                    this.log.debug('Durevcode topic recovery read failed:', errorText(error));
                    try {
                        await telegram.sendMessage({
                            chat_id: this.chatId(),
                            message_thread_id: threadId,
                            text: en.TOPIC_RESTORE_FAILED,
                            disable_notification: true,
                        });
                    } catch {
                    }
                    return;
                }
                if (recovered) {
                    const tracked = this.watched.get(recovered.id);
                    const hijack = tracked !== undefined
                        && (tracked.threadId !== null
                            ? tracked.threadId !== threadId
                            : this.plainLaneChatOfSession(recovered.id) !== null);
                    if (hijack) {
                        this.log.warn(
                            `Durevcode topic ${threadId} still maps to session ${recovered.id}, but that session ` +
                                `is already watched elsewhere; the stale link was ignored instead of posting there.`,
                        );
                    } else {
                        const state = await this.attachSession(
                            telegram,
                            recovered,
                            threadId,
                            from.id,
                            undefined,
                            true,
                            recoveredKind,
                            recoveredEntry?.engineProvider,
                        );
                        if (state.threadId !== null && state.threadId !== threadId) {
                            this.log.warn(
                                `Durevcode topic ${threadId} still maps to session ${recovered.id}, but that session ` +
                                    `is bound to topic ${state.threadId}; the stale link was ignored instead of posting there.`,
                            );
                        } else {
                            state.threadId = threadId;
                            state.userNamed = true;
                            this.watched.set(recovered.id, state);
                            this.persistThreadBinding(recovered.id, threadId, true);
                            this.prunePersistedThreadRivals(recovered.id, threadId);
                            this.savePersisted();
                            this.log.info(`Durevcode recovered session ${recovered.id} for topic ${threadId} (tag map)`);
                            await this.drainCreatingThread(telegram, recoveredEngine, state, threadId, message);
                            return;
                        }
                    }
                }
            }
            const targetKind = preferredKind ?? this.activeEngine;
            const explicitTarget = preferredKind !== null;
            const targetProvider = this.providerForKind(targetKind);
            if (!targetProvider) {
                this.log.warn(
                    `Durevcode new-topic session for engine ${targetKind} is not ready ` +
                        `(thread=${threadId}); no session was created.`,
                );
                try {
                    await telegram.sendMessage({
                        chat_id: this.chatId(),
                        message_thread_id: threadId,
                        text: en.ENGINE_NOT_READY,
                        disable_notification: true,
                    });
                } catch {
                }
                return;
            }
            if (!explicitTarget && this.automaticSessionCreationBlocked()) {
                this.log.warn(
                    `Durevcode new-topic session creation is disabled for the active engine ` +
                        `(thread=${threadId}); no session was created.`,
                );
                return;
            }
            const targetEngine = this.engineOrNull({ engine: targetKind }) ?? opencode;
            let session = await targetEngine.createSession(this.config.durevcode.directory);
            this.noteSessionCreated(targetEngine, session);
            const modelEngine = targetEngine as Pick<OpencodePlugin, 'listModels'> & Partial<Pick<OpencodePlugin, 'setModel'>>;
            if (targetKind === 'codex' && typeof modelEngine.setModel === 'function') {
                const category = this.defaultAccessCategory(targetKind, targetProvider);
                const defaultModel = await this.applyEngineDefaultModel(
                    targetKind,
                    targetProvider,
                    modelEngine as Pick<OpencodePlugin, 'listModels' | 'setModel'>,
                    session,
                    category,
                );
                if (defaultModel) session = { ...session, model: JSON.stringify(defaultModel) };
            }
            let state: WatchedSession;
            try {
                state = await this.attachSession(
                    telegram,
                    session,
                    threadId,
                    from.id,
                    undefined,
                    true,
                    targetKind,
                    targetProvider,
                );
            } catch (attachError) {
                try {
                    await targetEngine.deleteSession?.(session.id);
                } catch {
                }
                throw attachError;
            }
            state.userNamed = true;
            this.watched.set(session.id, state);
            this.persistThreadBinding(session.id, threadId, true);
            this.prunePersistedThreadRivals(session.id, threadId);
            this.savePersisted();
            this.log.info(`Durevcode created session ${session.id} for new topic ${threadId} (engine=${targetKind})`);
            await this.drainCreatingThread(telegram, targetEngine, state, threadId, message);
        } catch (error) {
            if (isThreadGoneError(error) || isThreadClosedError(error)) {
                this.log.debug(`Durevcode new topic unusable (thread=${threadId}): ${errorText(error)}`);
                return;
            }
            this.log.error(`Durevcode new-topic session create failed (thread=${threadId}):`, error);
            try {
                await telegram.sendMessage({
                    chat_id: this.chatId(),
                    message_thread_id: threadId,
                    text: en.TOPIC_SESSION_CREATE_FAILED,
                    disable_notification: true,
                });
            } catch {
            }
        } finally {
            this.creatingThreads.delete(threadId);
        }
    }

    private async drainCreatingThread(
        telegram: TelegramBotPlugin,
        opencode: Pick<OpencodePlugin, 'replyPermission' | 'replyQuestion' | 'createSession' | 'sendPrompt' | 'getSession' | 'renameSession' | 'listModels'> & Partial<Pick<OpencodePlugin, 'interruptSession' | 'listAgents' | 'setAgent'>>,
        state: WatchedSession,
        threadId: number,
        first: Message,
    ): Promise<void> {
        let batch = [first];
        while (true) {
            for (const queuedMessage of batch) {
                try {
                    const author = queuedMessage.from;
                    if (author && (author.is_bot || !(await this.isUserPermitted(telegram, author.id)))) {
                        this.log.warn(
                            `Durevcode queued message denied for user ${author.id ?? 'unknown'} ` +
                                `(session=${state.session.id} thread=${threadId} message=${queuedMessage.message_id}).`,
                        );
                        continue;
                    }
                    state.laneReplyTo = typeof queuedMessage.message_id === 'number' ? queuedMessage.message_id : null;
                    state.laneMention = this.replyMentionOf(queuedMessage);
                    state.laneUserId = queuedMessage.from && typeof queuedMessage.from.id === 'number' ? queuedMessage.from.id : 0;
                    if (state.laneChatId === null) state.laneStamp += 1;
                    const queuedText = (queuedMessage.text || queuedMessage.caption || '').trim();
                    if (hasMediaMessage(queuedMessage)) {
                        await this.withInteractionLane(state, null, () => this.inboundMediaMessage(telegram, state, queuedMessage, queuedText));
                    } else if (queuedText) {
                        const queuedReplyTo = queuedMessage.reply_to_message?.message_id;
                        if (await this.withInteractionLane(state, null, () => this.dispatchInboxCommand(telegram, opencode, state, queuedText, queuedReplyTo))) {
                            continue;
                        }
                        this.enqueuePrompt(state, queuedText, null, this.inboundSourceKey(queuedMessage));
                    }
                } catch (error) {
                    this.log.warn(
                        `Durevcode queued message failed (session=${state.session.id} thread=${threadId} message=${queuedMessage.message_id}): ${errorText(error)}`,
                    );
                }
            }
            const late = this.creatingThreads.get(threadId);
            if (!late) break;
            batch = late.splice(0);
            if (batch.length === 0) {
                this.creatingThreads.delete(threadId);
                break;
            }
        }
        await this.pumpPrompts(telegram, opencode, state);
    }

    private promptTimes(state: WatchedSession): number[] {
        if (!Array.isArray(state.promptQueueAt)) state.promptQueueAt = [];
        while (state.promptQueueAt.length < state.promptQueue.length) state.promptQueueAt.push(0);
        if (state.promptQueueAt.length > state.promptQueue.length) state.promptQueueAt.length = state.promptQueue.length;
        return state.promptQueueAt;
    }

    private promptKeys(state: WatchedSession): string[] {
        if (!Array.isArray(state.promptQueueKeys)) state.promptQueueKeys = [];
        while (state.promptQueueKeys.length < state.promptQueue.length) state.promptQueueKeys.push('');
        if (state.promptQueueKeys.length > state.promptQueue.length) state.promptQueueKeys.length = state.promptQueue.length;
        return state.promptQueueKeys;
    }

    private promptMarker(key: string): string {
        return key ? `[durevcode:${key}]` : '';
    }

    private pushPrompt(state: WatchedSession, text: string, at = Date.now(), key = ''): void {
        const times = this.promptTimes(state);
        const keys = this.promptKeys(state);
        state.promptQueue.push(text);
        times.push(at);
        keys.push(key);
    }

    private shiftPrompt(state: WatchedSession): string | undefined {
        this.promptTimes(state).shift();
        this.promptKeys(state).shift();
        return state.promptQueue.shift();
    }

    private shiftPromptMeta(state: WatchedSession): { at: number; key: string } {
        const at = this.promptTimes(state).shift() ?? 0;
        const key = this.promptKeys(state).shift() ?? '';
        return { at, key };
    }

    private unshiftPrompt(state: WatchedSession, text: string, at = Date.now(), key = ''): void {
        const times = this.promptTimes(state);
        const keys = this.promptKeys(state);
        state.promptQueue.unshift(text);
        times.unshift(at);
        keys.unshift(key);
    }

    private clearPrompts(state: WatchedSession, count?: number): void {
        const take = count === undefined ? state.promptQueue.length : Math.max(0, Math.min(count, state.promptQueue.length));
        const times = this.promptTimes(state);
        const keys = this.promptKeys(state);
        state.promptQueue.splice(0, take);
        times.splice(0, take);
        keys.splice(0, take);
    }

    private inboundSourceKey(message: Message): string | undefined {
        const chatId = (message as { chat?: { id?: number } }).chat?.id;
        return typeof message.message_id === 'number' && typeof chatId === 'number'
            ? `${chatId}:${message.message_id}`
            : undefined;
    }

    private enqueuePrompt(state: WatchedSession, text: string, laneChatId?: number | null, sourceKey?: string): void {
        if (sourceKey) {
            const previous = this.inboundEnqueues.get(sourceKey);
            if (previous !== undefined && Date.now() - previous < INBOUND_ENQUEUE_TTL_MS) return;
            this.inboundEnqueues.set(sourceKey, Date.now());
            this.evictOldestEntries(this.inboundEnqueues, INBOUND_ENQUEUE_CAP);
            if (!this.seenInbound.has(sourceKey)) {
                this.seenInbound.add(sourceKey);
                this.evictOldestEntries(this.seenInbound, MAX_SEEN_INBOUND);
            }
        }
        state.pendingRetryAt = 0;
        if (this.settingBool('answerFanout', this.stateScope(state)) && state.promptQueue.length > 0) {
            this.dissolveFanoutFollow(state);
        }
        if (state.promptQueue.length >= MAX_QUEUED_PROMPTS) {
            this.shiftPrompt(state);
            this.consumeLaneHead(state);
            state.queueNotice = 'queue full';
            this.log.warn(`Durevcode prompt queue full, dropping oldest prompt (session=${state.session.id}).`);
        }
        const turnChatId = laneChatId === undefined
            ? (state.laneChatId ?? this.config.durevcode.chatId)
            : (laneChatId ?? this.config.durevcode.chatId);
        const attribution: PromptAttribution = {
            replyTo: state.laneReplyTo,
            mention: state.laneMention,
            uid: state.laneUserId,
            chatId: turnChatId,
        };
        state.laneReplyTo = null;
        state.laneMention = '';
        state.laneUserId = 0;
        const lane = this.promptLane.get(state.session.id);
        if (lane) lane.push(attribution);
        else this.promptLane.set(state.session.id, [attribution]);
        const wasEmpty = state.promptQueue.length === 0;
        const pack = this.lp(this.stateScope(state));
        if (wasEmpty && text !== pack.AUTO_CONTINUE_TEXT) {
            state.toolCalls = 0;
            state.lastText = '';
            state.answerSinceTool = false;
            state.lastStopMsgAt = 0;
        }
        const promptKey = createHash('sha256')
            .update(`${state.session.id}\0${Date.now()}\0${randomUUID()}\0${text}`)
            .digest('hex')
            .slice(0, 16);
        this.pushPrompt(state, text, Date.now(), promptKey);
        state.stoppedAt = 0;
        state.stoppedByUser = false;
        state.turnPending = true;
        state.turnTextSeen = false;
        state.answerSinceTool = false;
        this.lastTasks.set(state.session.id, { text, at: Date.now() });
        if (wasEmpty) this.beginAnswerFanout(state, text);
        this.submittedPrompts.push({ session: state.session.id, text, at: Date.now() });
        if (this.submittedPrompts.length > MAX_SUBMITTED_PROMPTS) {
            this.submittedPrompts.splice(0, this.submittedPrompts.length - MAX_SUBMITTED_PROMPTS);
        }
        if (wasEmpty) {
            state.promptBusyNotified = false;
            state.promptBusySince = 0;
        }
        this.savePersistedCoalesced();
    }

    private pruneInbox(dir: string): void {
        let entries: string[];
        try {
            entries = readdirSync(dir);
        } catch {
            return;
        }
        if (entries.length <= INBOX_MAX_FILES) {
            let total = 0;
            for (const name of entries) {
                try {
                    total += statSync(join(dir, name)).size;
                } catch {
                }
            }
            if (total <= INBOX_MAX_BYTES) return;
        }
        const withTime = entries
            .map((name) => {
                try {
                    const stat = statSync(join(dir, name));
                    return { name, mtime: stat.mtimeMs, size: stat.size };
                } catch {
                    return null;
                }
            })
            .filter((e): e is { name: string; mtime: number; size: number } => e !== null)
            .sort((a, b) => a.mtime - b.mtime);
        let count = withTime.length;
        let bytes = withTime.reduce((sum, entry) => sum + entry.size, 0);
        for (const stale of withTime) {
            if (count <= INBOX_MAX_FILES && bytes <= INBOX_MAX_BYTES) break;
            try {
                unlinkSync(join(dir, stale.name));
                count -= 1;
                bytes -= stale.size;
            } catch {
            }
        }
    }

    private async inboundMediaMessage(
        telegram: TelegramBotPlugin,
        state: WatchedSession,
        message: Message,
        caption: string,
    ): Promise<void> {
        const en = this.lp(this.stateScope(state));
        if (message.document) {
            await this.inboundDocument(telegram, state, message, caption);
            return;
        }
        if (message.photo && message.photo.length > 0) {
            const best = message.photo.reduce((a, b) =>
                (a.width * a.height > b.width * b.height ? a : b),
            );
            await this.inboundMedia(
                telegram,
                state,
                best.file_id,
                best.file_size,
                `photo_${best.width}x${best.height}.jpg`,
                caption,
                'photo',
                this.inboundSourceKey(message),
            );
            return;
        }
        if (message.video) {
            await this.inboundMedia(
                telegram,
                state,
                message.video.file_id,
                message.video.file_size,
                message.video.file_name || 'video.mp4',
                caption,
                'video',
                this.inboundSourceKey(message),
            );
            return;
        }
        if (message.animation) {
            await this.inboundMedia(
                telegram,
                state,
                message.animation.file_id,
                message.animation.file_size,
                message.animation.file_name || 'animation.gif',
                caption,
                'animation',
                this.inboundSourceKey(message),
            );
            return;
        }
        if (message.voice) {
            await this.inboundVoice(telegram, state, message);
            return;
        }
        const label = message.video_note ? 'Video notes' : message.audio ? 'Audio' : 'Stickers';
        await this.safeReply(
            telegram,
            state,
            en.mediaUnparsed(label),
        );
    }

    private async inboundVoice(
        telegram: TelegramBotPlugin,
        state: WatchedSession,
        message: Message,
    ): Promise<void> {
        const en = this.lp(this.stateScope(state));
        const voice = message.voice;
        if (!voice) return;
        const voiceScope = this.scopeKeyOf(message.chat?.id, message.message_thread_id ?? null);
        const whisper = this.settingBool('voice', voiceScope)
            ? await this.ensureWhisper(true)
            : undefined;
        if (!whisper) {
            await this.safeReply(
                telegram,
                state,
                en.VOICE_OFF_NOTICE,
            );
            return;
        }
        if (voice.file_size !== undefined && voice.file_size > MEDIA_MAX_BYTES) {
            await this.rejectOversizedMedia(telegram, state, '', this.inboundSourceKey(message));
            return;
        }
        const language = String(this.settingValue('voiceLang', voiceScope));
        const options = language !== 'auto' ? { language } : undefined;
        try {
            await this.safeReply(telegram, state, en.VOICE_TRANSCRIBING);
            const buffer = await this.downloadToBuffer(telegram, state, voice.file_id, 'voice');
            if (!buffer) return;
            const result = await whisper.transcribeBuffer(
                {
                    buffer,
                    filename: `voice_${message.message_id}.ogg`,
                    mime: voice.mime_type || 'audio/ogg',
                },
                options,
            );
            const text = result.text.trim();
            if (text === '') {
                await this.safeReply(telegram, state, en.VOICE_EMPTY);
                return;
            }
            const attribution: PromptAttribution = {
                replyTo: state.laneReplyTo,
                mention: state.laneMention,
                uid: state.laneUserId,
            };
            await this.deliverFreshPart(
                telegram,
                state,
                en.transcriptEcho(text),
                this.quotedTarget(attribution, voiceScope),
            );
            this.lastVoiceStats.set(state.session.id, { audioSec: result.audioSec, processingMs: result.processingMs, model: result.model, at: Date.now() });
            const opencode = this.engineOrNull(state);
            const naturalCommands = this.naturalTextCommandsEnabled();
            if (naturalCommands && opencode && this.matchVoiceStop(text)) {
                this.log.debug(`Durevcode voice command: stop (session=${state.session.id}).`);
                await this.stopActiveTarget(telegram, opencode, state);
                return;
            }
            if (naturalCommands && opencode && await this.voiceAnswerCards(telegram, opencode, state, message.reply_to_message?.message_id, text)) {
                return;
            }
            if (naturalCommands && opencode && await this.voicePickModel(telegram, opencode, state, text)) {
                return;
            }
            const spoken = naturalCommands ? this.matchCardCommand(text) : null;
            if (spoken !== null && opencode) {
                if (spoken !== 'status' && !(await this.adminCardGate(telegram, state))) {
                    return;
                }
                if (spoken === 'status') {
                    this.log.debug(`Durevcode voice command: status card (session=${state.session.id}).`);
                    await this.sendStatusCard(telegram, state);
                } else if (spoken === 'settings') {
                    this.log.debug(`Durevcode voice command: settings card (session=${state.session.id}).`);
                    await this.sendSettingsCard(telegram, state);
                } else if (spoken === 'models') {
                    this.log.debug(`Durevcode voice command: model card (session=${state.session.id}).`);
                    await this.sendModelCard(telegram, opencode, state);
                } else {
                    this.log.debug(`Durevcode voice command: mode card (session=${state.session.id}).`);
                    await this.sendModeCard(telegram, opencode, state);
                }
                return;
            }
            if (this.settingBool('watchOnly', voiceScope)) {
                this.log.debug(`Durevcode plain mode: transcript posted without prompting (session=${state.session.id}).`);
                return;
            }
            if (naturalCommands && opencode && this.matchVoiceContinue(text) && !this.hasRunningWork(state)) {
                await this.voiceContinueTask(telegram, opencode, state);
                return;
            }
            this.enqueuePrompt(state, text, undefined, this.inboundSourceKey(message));
        } catch (error) {
            this.log.error('Durevcode voice transcription failed:', errorText(error));
            await this.safeReply(telegram, state, en.VOICE_FAILED);
        }
    }

    private async rejectOversizedMedia(
        telegram: TelegramBotPlugin,
        state: WatchedSession,
        caption: string,
        sourceKey?: string,
    ): Promise<void> {
        const en = this.lp(this.stateScope(state));
        if (caption.trim()) {
            this.enqueuePrompt(state, `${caption}\n\n[attachment dropped: media over 20 MB]`, undefined, sourceKey);
            return;
        }
        await this.safeReply(telegram, state, en.MEDIA_TOO_LARGE);
    }

    private async downloadToBuffer(
        telegram: TelegramBotPlugin,
        state: WatchedSession,
        fileId: string,
        label: string,
    ): Promise<Buffer | null> {
        const en = this.lp(this.stateScope(state));
        try {
            const data = await telegram.downloadFile(fileId);
            return Buffer.isBuffer(data) ? data : Buffer.from(String(data));
        } catch (error) {
            this.log.debug(`Durevcode ${label} download failed:`, errorText(error));
            await this.safeReply(telegram, state, en.FILE_DOWNLOAD_FAILED);
            return null;
        }
    }

    private async inboundMedia(
        telegram: TelegramBotPlugin,
        state: WatchedSession,
        fileId: string,
        fileSize: number | undefined,
        rawName: string,
        caption: string,
        kind: string,
        sourceKey?: string,
    ): Promise<void> {
        const en = this.lp(this.stateScope(state));
        if (fileSize !== undefined && fileSize > MEDIA_MAX_BYTES) {
            await this.rejectOversizedMedia(telegram, state, caption, sourceKey);
            return;
        }
        const buffer = await this.downloadToBuffer(telegram, state, fileId, 'media');
        if (!buffer) return;
        if (buffer.length > MEDIA_MAX_BYTES) {
            buffer.fill(0);
            await this.rejectOversizedMedia(telegram, state, caption, sourceKey);
            return;
        }
        const name = sanitizeInboxName(rawName, `${kind}_file.bin`);
        const dir = join(this.config.durevcode.directory, INBOX_DIR);
        try {
            mkdirSync(dir, { recursive: true });
        } catch (error) {
            this.log.debug('Durevcode inbox mkdir failed:', errorText(error));
            await this.safeReply(telegram, state, en.FILE_STORE_FAILED);
            return;
        }
        this.pruneInbox(dir);
        const stored = `${state.session.id.slice(0, 12)}_${Date.now()}_${name}`;
        const rel = `${INBOX_DIR}/${stored}`;
        try {
            writeAtomic(join(dir, stored), buffer);
        } catch (error) {
            this.log.debug('Durevcode inbox write failed:', errorText(error));
            await this.safeReply(telegram, state, en.FILE_STORE_FAILED);
            return;
        } finally {
            buffer.fill(0);
        }
        this.enqueuePrompt(
            state,
            withCaption(caption, `[file ${name}] saved to ${rel}. Read it with the read tool and analyse it.`),
            undefined,
            sourceKey,
        );
    }

    private async inboundDocument(
        telegram: TelegramBotPlugin,
        state: WatchedSession,
        message: Message,
        caption: string,
    ): Promise<void> {
        const en = this.lp(this.stateScope(state));
        const document = message.document;
        if (!document) return;
        if (document.mime_type?.startsWith('image/')) {
            await this.inboundMedia(
                telegram,
                state,
                document.file_id,
                document.file_size,
                document.file_name || 'image',
                caption,
                'image',
                this.inboundSourceKey(message),
            );
            return;
        }
        if (document.mime_type?.startsWith('video/') || document.mime_type === 'application/pdf') {
            await this.inboundMedia(
                telegram,
                state,
                document.file_id,
                document.file_size,
                document.file_name || (document.mime_type === 'application/pdf' ? 'document.pdf' : 'video.mp4'),
                caption,
                'document',
                this.inboundSourceKey(message),
            );
            return;
        }
        if (document.file_size !== undefined && document.file_size > DOC_MAX_BYTES) {
            await this.safeReply(telegram, state, en.FILE_TOO_LARGE);
            return;
        }
        const buffer = await this.downloadToBuffer(telegram, state, document.file_id, 'document');
        if (!buffer) return;
        if (buffer.length > DOC_MAX_BYTES || buffer.includes(0)) {
            await this.safeReply(telegram, state, en.ONLY_TEXT_FILES);
            return;
        }
        let content = buffer.toString('utf8');
        if (content.length > DOC_MAX_CHARS) {
            content = `${content.slice(0, DOC_MAX_CHARS)}\n… (truncated, first ${DOC_MAX_CHARS} chars)`;
        }
        const name = document.file_name || 'file';
        this.enqueuePrompt(
            state,
            withCaption(caption, `[file ${name}]\n${content}`),
            undefined,
            this.inboundSourceKey(message),
        );
    }

    private async startCliRun(
        telegram: TelegramBotPlugin,
        opencode: Partial<Pick<OpencodePlugin, 'spawnRun'>>,
        state: WatchedSession,
        text: string,
        announce: boolean,
        unlandedSec: number | null,
        promptKey = '',
        promptText = '',
    ): Promise<boolean> {
        const en = this.lp(this.stateScope(state));
        if (typeof opencode.spawnRun !== 'function') return false;
        const child = opencode.spawnRun(
            state.session.id,
            promptText || this.promptWithLang(this.stateScope(state), text, promptKey),
        );
        state.cliRun = child;
        state.lastPromptAt = Date.now();
        child.on('exit', (code: unknown) => {
            if (state.cliRun === child) state.cliRun = null;
            if (typeof code === 'number' && code !== 0) {
                void this.safeReply(telegram, state, en.cliFailed(code));
            }
        });
        child.on('error', (cause: unknown) => {
            this.log.warn(`Durevcode CLI run failed to spawn (session=${state.session.id}): ${errorText(cause)}.`);
            if (state.cliRun === child) {
                state.cliRun = null;
                void this.safeReply(telegram, state, en.CLI_SPAWN_FAILED);
            }
        });
        this.log.info(
            `Durevcode prompt executing via CLI fallback (session=${state.session.id})` +
                (unlandedSec === null ? '.' : ` after ${unlandedSec}s unlanded.`),
        );
        if (announce) {
            await this.safeReply(
                telegram,
                state,
                en.CLI_FALLBACK_NOTICE,
            );
        }
        state.turnComplete = false;
        state.turnFinishedAt = 0;
        state.lastAutoFinishBlock = '';
        await this.ensureStopControl(telegram, state);
        return true;
    }

    private async notePromptBusy(telegram: TelegramBotPlugin, state: WatchedSession): Promise<void> {
        const nowMs = Date.now();
        state.promptNextAttemptAt = nowMs + PROMPT_BUSY_BACKOFF_MS;
        if (!state.promptBusySince) state.promptBusySince = nowMs;
        if (!state.promptBusyNotified && nowMs - state.promptBusySince >= PROMPT_BUSY_BACKOFF_MS) {
        const en = this.lp(this.stateScope(state));
            state.promptBusyNotified = true;
            await this.safeReply(telegram, state, en.PROMPT_BUSY);
        }
    }

    private resetPromptLane(state: WatchedSession): void {
        state.promptBusyNotified = false;
        state.promptBusySince = 0;
        state.promptErrorText = null;
        state.promptNextAttemptAt = 0;
    }

    private async pumpPrompts(
        telegram: TelegramBotPlugin,
        _engineArg: Pick<OpencodePlugin, 'sendPrompt'> & Partial<Pick<OpencodePlugin, 'ensureServer' | 'spawnRun' | 'createSession' | 'setAgent' | 'setModel'>>,
        state: WatchedSession,
    ): Promise<void> {
        const opencode = this.engineForState(state, _engineArg);
        const en = this.lp(this.stateScope(state));
        if (state.promptQueue.length === 0) return;
        if (state.queueNotice) {
            const notice = state.queueNotice;
            state.queueNotice = null;
            await this.safeReply(telegram, state, en.promptFailed(notice));
        }
        const pumpMark = Date.now();
        if (Date.now() < state.promptNextAttemptAt) return;
        if (state.cliRun) {
            await this.notePromptBusy(telegram, state);
            return;
        }
        const head = state.promptQueue[0];
        const laneBefore = this.promptLane.get(state.session.id)?.[0];
        const headLane = laneBefore;
        const headLaneChat = headLane?.chatId ?? this.config.durevcode.chatId;
        const laneContended = (state.laneChatId ?? this.config.durevcode.chatId) !== headLaneChat;
        const userContended = this.settingBool('subagentUsers', this.stateScope(state))
            && (headLane?.uid ?? 0) !== 0
            && state.turnUserId !== 0
            && headLane?.uid !== state.turnUserId;
        if (
            this.isTurnStreaming(state)
            && (laneContended || (userContended && this.isTurnBusy(state)))
            && typeof opencode.createSession === 'function'
        ) {
            if (await this.spawnContendedRun(telegram, opencode, state, head)) return;
        }
        const stopStamp = state.stoppedAt;
        if (this.settingBool('answerFanout', this.stateScope(state))) {
            this.sweepFanout();
            if (this.fanoutFollows.has(state.session.id)) return;
            const fingerprint = this.fanoutFingerprint(state, head);
            const ownGroup = this.fanoutGroups.get(state.session.id);
            if (
                ownGroup
                && ownGroup.primed
                && head !== en.AUTO_CONTINUE_TEXT
                && ownGroup.fingerprint === fingerprint
                && ownGroup.followers.size + ownGroup.holds.length < FANOUT_MAX_FOLLOWERS
            ) {
                if (!state.promptHeld) {
                    const laneHead = this.promptLane.get(state.session.id)?.[0];
                    ownGroup.holds.push(laneHead
                        ? { replyTo: laneHead.replyTo, mention: laneHead.mention, uid: laneHead.uid, chatId: laneHead.chatId }
                        : { replyTo: null, mention: '' });
                    state.promptHeld = true;
                    const note = this.settingBool('leadMention', this.stateScope(state)) ? en.FANOUT_HOLD_TAGGED : en.FANOUT_HOLD_QUIET;
                    try {
                        await this.safeReply(telegram, state, note);
                    } catch (error) {
                        this.log.debug('Durevcode fanout hold notice failed:', errorText(error));
                    }
                }
                return;
            }
            const bounceHit = this.fanoutBounce.get(state.session.id) === fingerprint;
            this.fanoutBounce.delete(state.session.id);
            if (!bounceHit) {
                const primary = this.findFanoutPrimary(state, fingerprint);
                if (primary !== null) {
                    await this.joinAnswerFanout(telegram, state, primary, fingerprint);
                    return;
                }
            }
        }
        const headKey = this.promptKeys(state)[0] ?? '';
        let handoffText = this.handoffPrefix(state);
        if (state.engineHandoff && this.engineKindOf(state) === 'durevengine') {
            const seedHistory = (opencode as unknown as {
                seedHistory?: (sessionId: string, messages: ReturnType<typeof parseHandoffMessages>) => boolean;
            }).seedHistory;
            if (typeof seedHistory === 'function') {
                try {
                    if (seedHistory.call(opencode, state.session.id, parseHandoffMessages(state.engineHandoff))) {
                        handoffText = '';
                    }
                } catch (error) {
                    this.log.debug('Durevcode handoff history seed failed:', errorText(error));
                }
            }
        }
        const headPrompt = this.promptWithLang(
            this.stateScope(state),
            handoffText ? `${handoffText}\n\n${head}` : head,
            headKey,
        );
        if (this.config.opencode.cliFirst === true && !state.promptPumping) {
            const cliPostedAt = Date.now();
            state.promptPumping = true;
            try {
                if (await this.startCliRun(telegram, opencode, state, head, false, null, headKey, headPrompt)) {
                    this.applyEngineHandoff(state);
                    const attached = this.completeQueueHead(state, head, laneBefore);
                    state.promptHeld = false;
                    state.turnReplyTo = attached.replyTo;
                    state.turnMention = attached.mention;
                    state.turnUserId = attached.uid ?? 0;
                    this.trackPrompt(state, head, attached, cliPostedAt);
                    this.resetPromptLane(state);
                    this.beginAnswerFanout(state, head);
                    this.savePersisted();
                    return;
                }
            } catch (error) {
                this.log.debug('Durevcode CLI-first spawn failed, trying server:', errorText(error));
            } finally {
                state.promptPumping = false;
            }
        }
        if (state.promptPumping) return;
        state.promptPumping = true;
        try {
            const postedAt = Date.now();
            const headAt = this.promptTimes(state)[0] ?? postedAt;
            const receipt: Awaited<ReturnType<OpencodePlugin['sendPrompt']>> = await opencode.sendPrompt(
                state.session.id,
                headPrompt,
            );
            if (receipt.busy) {
                this.endFanoutGroup(state, false);
                await this.notePromptBusy(telegram, state);
                return;
            }
            if (!receipt.admitted) {
                this.endFanoutGroup(state);
                this.completeQueueHead(state, head, laneBefore);
                this.resetPromptLane(state);
                this.savePersistedCoalesced();
                await this.safeReply(telegram, state, en.promptFailed('the session is not available'));
                return;
            }
            this.applyEngineHandoff(state);
            const attached = this.completeQueueHead(state, head, laneBefore);
            state.promptHeld = false;
            state.turnComplete = false;
            state.turnFinishedAt = 0;
            state.lastAutoFinishBlock = '';
            state.turnReplyTo = attached.replyTo;
            state.turnMention = attached.mention;
            state.turnUserId = attached.uid ?? 0;
            this.trackPrompt(state, head, attached, postedAt);
            this.resetPromptLane(state);
            this.beginAnswerFanout(state, head);
            state.confirming =
                state.stoppedAt === stopStamp && receipt.messageId !== undefined
                    ? { messageId: receipt.messageId, text: head, since: Date.now(), notified: false, lane: attached, ...(headKey ? { key: headKey } : {}), at: headAt }
                    : null;
            this.savePersisted();
            state.lastPromptAt = Date.now();
            state.promptErrorText = null;
            this.log.info(`Durevcode prompt sent (session=${state.session.id} thread=${state.threadId}) in ${Date.now() - pumpMark}ms.`);
            await this.ensureStopControl(telegram, state);
            return;
        } catch (error) {
            const errText = error instanceof Error ? error.message.slice(0, 200) : 'unknown error';
            if (isRateLimitError(error)) {
                const waitSec = getRetryAfterSec(error) ?? 10;
                if (state.promptErrorText !== 'ratelimit') {
                    state.promptErrorText = 'ratelimit';
                    await this.safeReply(
                        telegram,
                        state,
                        en.rateLimitedRetry(waitSec),
                    );
                }
                this.absorbRateLimit('prompt-send', error, 'prompt', state.session.id);
                state.promptNextAttemptAt = Date.now() + this.delayAfterRateLimit(waitSec, 400);
                return;
            }
            if (isPermanentPromptError(error)) {
                this.completeQueueHead(state, head, laneBefore);
                this.resetPromptLane(state);
                this.endFanoutGroup(state);
                this.savePersistedCoalesced();
                await this.safeReply(
                    telegram,
                    state,
                    en.promptFailed(errText),
                );
                return;
            }
            const ambiguous = /timeout|timed out|\b50[0-4]\b|bad gateway|gateway timeout|service unavailable/i.test(errText);
            if (ambiguous) {
                this.completeQueueHead(state, head, laneBefore);
                this.resetPromptLane(state);
                this.endFanoutGroup(state);
                this.savePersistedCoalesced();
                await this.safeReply(telegram, state, en.promptFailed(errText));
                return;
            }
            state.promptNextAttemptAt = Date.now() + PROMPT_TRANSIENT_BACKOFF_MS;
            if (state.promptErrorText !== errText) {
                state.promptErrorText = errText;
                await this.safeReply(
                    telegram,
                    state,
                    en.opencodeRetry(errText, this.noticeEngine(state)),
                );
            }
            try {
                await opencode.ensureServer?.();
            } catch {
            }
            this.log.warn(
                `Durevcode prompt transient failure, keeping it queued (session=${state.session.id}):`,
                errorText(error),
            );
        } finally {
            state.promptPumping = false;
        }
    }

    private stopMarkup(state: WatchedSession): InlineKeyboardMarkup {
        const en = this.lp(this.stateScope(state));
        return en.stopMarkup(state.session.id);
    }

    private modeMarkup(build: boolean, scope: string): InlineKeyboardMarkup {
        const en = this.lp(scope);
        return en.modeMarkup(build, this.settingBool('watchOnly', scope));
    }

    private modelProviderOf(state: WatchedSession): string {
        const raw = typeof state.session.model === 'string' ? state.session.model.trim() : '';
        if (!raw) return '';
        return this.sessionModelTarget(raw)?.providerID ?? '';
    }

    private sessionModelTarget(raw: string): { id: string; providerID: string; variant: string } | null {
        const value = typeof raw === 'string' ? raw.trim() : '';
        if (!value) return null;
        const ref = modelRef(value);
        if (!ref.id) return null;
        let id = ref.id;
        let providerID = '';
        let variant = ref.variant;
        try {
            const parsed: unknown = JSON.parse(value);
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                const record = parsed as Record<string, unknown>;
                if (typeof record.providerID === 'string') providerID = record.providerID.trim();
                if (!variant && typeof record.variant === 'string') variant = record.variant;
            }
        } catch {
        }
        if (!providerID) {
            const slash = id.lastIndexOf('/');
            if (slash <= 0) return null;
            providerID = id.slice(0, slash);
            id = id.slice(slash + 1);
        }
        if (!id || !providerID) return null;
        return { id, providerID, variant };
    }

    private async resolveSubagentModel(
        opencode: Partial<Pick<OpencodePlugin, 'listModels'>>,
        state: WatchedSession,
    ): Promise<{ id: string; providerID: string; variant: string } | null> {
        const raw = typeof state.session.model === 'string' ? state.session.model : '';
        const direct = this.sessionModelTarget(raw);
        if (direct) return direct;
        const id = displayModel(raw);
        const listModels = opencode.listModels;
        if (!id || typeof listModels !== 'function') return null;
        let models: ModelApiInfo[] = [];
        try {
            models = await this.listModelsCached({ listModels: () => listModels.call(opencode) });
        } catch (error) {
            this.log.debug('Durevcode subagent model catalog failed:', errorText(error));
            return null;
        }
        const preferred = this.modelProviderOf(state);
        const match = models.find((model) => model.id === id && (!preferred || model.providerID === preferred))
            ?? models.find((model) => model.id === id);
        if (!match || typeof match.providerID !== 'string' || !match.providerID) return null;
        return { id: match.id, providerID: match.providerID, variant: modelVariant(raw) };
    }

    private modelCardText(
        state: WatchedSession,
        currentId: string,
        currentVariant: string,
        models: ModelApiInfo[] | undefined,
    ): string {
        const pack = this.lp(this.stateScope(state));
        const base = pack.modelCardText(currentId, currentVariant, models, this.modelProviderOf(state));
        const kind = this.engineKindOf(state);
        if (!this.isAccessEngine(kind)) return base;
        const list = models ?? [];
        const category = this.openCodeModelCategory(state, list);
        return `${base}\n${pack.modelAccessLine(this.openCodeAccessLabel(pack, category, kind), countModelsByAccess(list, this.accessEngineKind(kind))[category])}`;
    }

    private modelCardMarkup(
        models: ModelApiInfo[],
        currentId: string,
        currentVariant: string,
        page = 0,
        pages = 1,
        currentProviderID = '',
        duplicateIds: ReadonlySet<string> = new Set<string>(),
    ): InlineKeyboardMarkup {
        const markup = en.modelCardMarkup(models, currentId, currentVariant, currentProviderID, duplicateIds);
        if (pages > 1) {
            const navigation: InlineKeyboardMarkup['inline_keyboard'][number] = [];
            if (page > 0) navigation.push({ text: '‹', callback_data: `mpage:${page - 1}` });
            navigation.push({ text: `${page + 1}/${pages}`, callback_data: `mpage:${page}` });
            if (page + 1 < pages) navigation.push({ text: '›', callback_data: `mpage:${page + 1}` });
            markup.inline_keyboard.push(navigation);
        }
        return markup;
    }

    private duplicateModelIds(models: ModelApiInfo[]): Set<string> {
        const seen = new Set<string>();
        const duplicates = new Set<string>();
        for (const model of models) {
            if (seen.has(model.id)) duplicates.add(model.id);
            else seen.add(model.id);
        }
        return duplicates;
    }

    private preferredModelMatch(
        state: WatchedSession,
        matches: ModelApiInfo[],
        models: ReadonlyArray<ModelApiInfo>,
    ): ModelApiInfo | undefined {
        const categoryEngine = this.accessCategoryKind(state);
        if (categoryEngine) {
            const category = this.openCodeModelCategory(state, models);
            return filterModelsByAccess(matches, category, categoryEngine)[0];
        }
        const filter = this.modelProviderFilterFor(state, models);
        return filter ? matches.find((model) => model.providerID === filter) : undefined;
    }

    private modelsWithCurrentFirst(
        models: ReadonlyArray<ModelApiInfo>,
        currentId: string,
        currentProviderID: string,
    ): ModelApiInfo[] {
        if (!currentId) return [...models];
        const index = models.findIndex((model) =>
            model.id === currentId && (!currentProviderID || model.providerID === currentProviderID));
        if (index <= 0) return [...models];
        const ordered = [...models];
        const [current] = ordered.splice(index, 1);
        ordered.unshift(current);
        return ordered;
    }

    private modelCardSelection(state: WatchedSession, models: ModelApiInfo[]): { id: string; variant: string; providerID: string } {
        const storedId = displayModel(state.session.model);
        const variant = modelVariant(state.session.model);
        const providerID = this.modelProviderOf(state);
        if (models.length === 0) return { id: storedId, variant, providerID };
        const matches = models.filter((model) => model.id === storedId && (!providerID || model.providerID === providerID));
        if (matches.length > 0) {
            const chosen = providerID ? matches[0] : (this.preferredModelMatch(state, matches, models) ?? matches[0]);
            return { id: chosen.id, variant, providerID: chosen.providerID || providerID };
        }
        if (this.engineKindOf(state) === 'durevengine') return { id: models[0].id, variant: '', providerID: models[0].providerID || providerID };
        return { id: storedId, variant, providerID };
    }

    private async spawnContendedRun(
        telegram: TelegramBotPlugin,
        opencode: Pick<OpencodePlugin, 'sendPrompt'> & Partial<Pick<OpencodePlugin, 'createSession' | 'setAgent' | 'setModel'>>,
        state: WatchedSession,
        head: string,
    ): Promise<boolean> {
        const lane = this.promptLane.get(state.session.id);
        const attached: PromptAttribution = lane?.shift() ?? { replyTo: null, mention: '' };
        if (lane && lane.length === 0) this.promptLane.delete(state.session.id);
        const headMeta = this.shiftPromptMeta(state);
        state.promptQueue.shift();
        if (await this.launchSubagent(telegram, opencode, state, head, attached, headMeta.key)) {
            this.savePersisted();
            return true;
        }
        this.unshiftPrompt(state, head, headMeta.at, headMeta.key);
        const laneBack = this.promptLane.get(state.session.id);
        if (laneBack) laneBack.unshift(attached);
        else this.promptLane.set(state.session.id, [attached]);
        return false;
    }

    private async launchSubagent(
        telegram: TelegramBotPlugin,
        opencode: Pick<OpencodePlugin, 'sendPrompt'> & Partial<Pick<OpencodePlugin, 'createSession' | 'setAgent' | 'setModel' | 'listModels' | 'deleteSession'>>,
        state: WatchedSession,
        task: string,
        attached: PromptAttribution,
        promptKey = '',
    ): Promise<boolean> {
        if (typeof opencode.createSession !== 'function') return false;
        const activeRuns = this.contendedRuns.filter((entry) => entry.ownerId === state.session.id && !entry.finished).length;
        if (activeRuns >= SUBAGENT_PARALLEL_CAP) {
            this.log.debug(`Durevcode subagent parallel cap reached (${activeRuns}), prompt stays queued (session=${state.session.id}).`);
            return false;
        }
        let child: SessionRow;
        try {
            const created = await opencode.createSession(state.session.directory || '.');
            if (!created) return false;
            child = created;
        } catch (error) {
            this.log.debug('Durevcode contended session create failed:', errorText(error));
            return false;
        }
        const run: ContendedRun = {
            ownerId: state.session.id,
            sessionId: child.id,
            task,
            laneChatId: attached.chatId === undefined
                ? state.laneChatId
                : (attached.chatId === this.config.durevcode.chatId ? null : attached.chatId),
            threadId: state.threadId,
            replyTo: attached.replyTo,
            uid: attached.uid ?? 0,
            thinkingMessageId: null,
            thinkingSince: null,
            thinkingText: '',
            thinkingPaintedAt: 0,
            createdAt: Date.now(),
            lastEventAt: Date.now(),
            lastText: '',
            toolCalls: 0,
            turnComplete: false,
            seenPartKeys: new Map(),
            engine: this.engineKindOf(state),
            receiptId: null,
            landed: false,
            dispatchMessageId: null,
            pendingText: '',
            finished: false,
            finishedAt: 0,
        };
        if (state.session.agent && typeof opencode.setAgent === 'function') {
            try {
                await opencode.setAgent(run.sessionId, state.session.agent);
            } catch (error) {
                this.log.debug('Durevcode subagent agent sync failed:', errorText(error));
            }
        }
        const modelTarget = await this.resolveSubagentModel(opencode, state);
        if (modelTarget && typeof opencode.setModel === 'function') {
            let applied = false;
            try {
                applied = await opencode.setModel(run.sessionId, {
                    id: modelTarget.id,
                    providerID: modelTarget.providerID,
                    ...(modelTarget.variant ? { variant: modelTarget.variant } : {}),
                });
            } catch (error) {
                this.log.debug('Durevcode subagent model sync failed:', errorText(error));
            }
            if (!applied) {
                await opencode.deleteSession?.(run.sessionId).catch(() => undefined);
                this.log.warn(`Durevcode subagent model could not be applied (session=${run.sessionId}).`);
                return false;
            }
        }
        try {
            const receipt = await opencode.sendPrompt(run.sessionId, this.promptWithLang(this.runScopeOf(run), task, promptKey));
            if (!receipt.admitted || receipt.busy) throw new Error('subagent session did not admit the prompt');
            run.receiptId = receipt.messageId ?? null;
        } catch (error) {
            this.log.warn('Durevcode subagent prompt failed:', errorText(error));
            await opencode.deleteSession?.(run.sessionId).catch(() => undefined);
            return false;
        }
        this.contendedRuns.push(run);
        this.managedSubagents.add(run.sessionId);
        this.evictOldestEntries(this.managedSubagents, MANAGED_SUBAGENT_CAP);
        this.log.info(`Durevcode contended prompt routed to a parallel subagent (session=${state.session.id} subagent=${run.sessionId}).`);
        const parallel = this.contendedRuns.filter((entry) => entry.ownerId === state.session.id && !entry.finished).length;
        const runPack = this.lp(this.runScopeOf(run));
        run.dispatchMessageId = (await this.subagentSend(
            telegram,
            run,
            runPack.subagentDispatched(parallel),
            true,
            runPack.subagentStopMarkup(run.sessionId),
        )).firstId;
        return true;
    }

    private async subagentSend(
        telegram: TelegramBotPlugin,
        run: ContendedRun,
        text: string,
        quiet = false,
        markup?: InlineKeyboardMarkup,
    ): Promise<{ firstId: number | null; delivered: number; total: number; remaining?: string }> {
        const chatId = run.laneChatId ?? this.config.durevcode.chatId;
        const send = async (part: string, replyTo: number | null, withMarkup: boolean): Promise<number | undefined> => {
            const sent = await telegram.sendMessage({
                chat_id: chatId,
                ...(run.laneChatId === null && run.threadId !== null ? { message_thread_id: run.threadId } : {}),
                ...(replyTo !== null ? { reply_parameters: { message_id: replyTo, allow_sending_without_reply: true } } : {}),
                text: wellFormed(part),
                parse_mode: 'HTML',
                ...(quiet ? { disable_notification: true } : {}),
                ...(withMarkup ? { reply_markup: markup } : {}),
            });
            return sent.message_id;
        };
        const tag = this.lp(this.runScopeOf(run)).SUBAGENT_TAG;
        const parts = splitTelegramHtml(text, STAMPED_TEXT_LIMIT - SUBAGENT_TAG_GAP.length - tag.length);
        let firstMessageId: number | null = null;
        let delivered = 0;
        for (let i = 0; i < parts.length; i += 1) {
            const replyTo = i === 0 ? run.replyTo : null;
            const withMarkup = i === 0 && markup !== undefined;
            try {
                const sent = await send(`${parts[i]}${SUBAGENT_TAG_GAP}${tag}`, replyTo, withMarkup);
                if (sent !== undefined) {
                    this.trackSubagentMessage(chatId, sent, run.sessionId);
                    if (i === 0) firstMessageId = sent;
                    delivered += 1;
                }
            } catch (error) {
                if (isRateLimitError(error)) {
                    this.absorbRateLimit('topic-send', error, 'subagent send', run.ownerId);
                    return { firstId: firstMessageId, delivered, total: parts.length, remaining: parts.slice(i).join('') };
                }
                if (isReplyGoneError(error) && replyTo !== null) {
                    try {
                        const sent = await send(`${parts[i]}${SUBAGENT_TAG_GAP}${tag}`, null, withMarkup);
                        if (sent !== undefined) {
                            this.trackSubagentMessage(chatId, sent, run.sessionId);
                            if (i === 0) firstMessageId = sent;
                            delivered += 1;
                        }
                        continue;
                    } catch (retryError) {
                        this.log.debug('Durevcode subagent resend failed:', errorText(retryError));
                    }
                    return { firstId: firstMessageId, delivered, total: parts.length, remaining: parts.slice(i).join('') };
                }
                this.log.debug('Durevcode subagent send failed:', errorText(error));
                return { firstId: firstMessageId, delivered, total: parts.length, remaining: parts.slice(i).join('') };
            }
        }
        return { firstId: firstMessageId, delivered, total: parts.length };
    }

    private trackSubagentMessage(chatId: number, messageId: number, sessionId: string): void {
        this.subagentMessages.set(`${chatId}:${messageId}`, sessionId);
        this.evictOldestEntries(this.subagentMessages, SUBAGENT_MESSAGE_MAP_CAP);
    }

    private subagentReplyTarget(chatId: number, replyTo: number): ContendedRun | null {
        const sessionId = this.subagentMessages.get(`${chatId}:${replyTo}`);
        if (sessionId === undefined) return null;
        return this.contendedRuns.find((run) => run.sessionId === sessionId && !run.nativeTranscript) ?? null;
    }

    private async continueSubagent(
        telegram: TelegramBotPlugin,
        opencode: Pick<OpencodePlugin, 'sendPrompt'>,
        state: WatchedSession,
        run: ContendedRun,
        text: string,
        replyTo: number,
        uid: number,
    ): Promise<void> {
        const scope = this.runScopeOf(run);
        const pack = this.lp(scope);
        const wasFinished = run.finished;
        const previousFinishedAt = run.finishedAt;
        if (run.finished) {
            run.finished = false;
            run.finishedAt = 0;
            run.turnComplete = false;
            run.landed = false;
            run.receiptId = null;
            run.createdAt = Date.now();
            run.lastEventAt = Date.now();
            run.lastText = '';
            run.toolCalls = 0;
            run.thinkingMessageId = null;
            run.thinkingSince = null;
            run.thinkingText = '';
            run.thinkingPaintedAt = 0;
            run.pendingText = '';
            run.seenPartKeys.clear();
        }
        run.replyTo = replyTo;
        if (uid > 0) run.uid = uid;
        try {
            const receipt = await opencode.sendPrompt(run.sessionId, this.promptWithLang(scope, text));
            if (!receipt.admitted || receipt.busy) throw new Error('subagent session did not admit the prompt');
            run.receiptId = receipt.messageId ?? null;
        } catch (error) {
            if (wasFinished) {
                run.finished = true;
                run.finishedAt = previousFinishedAt;
                run.turnComplete = true;
            }
            this.log.warn(`Durevcode subagent follow-up failed (subagent=${run.sessionId}): ${errorText(error)}`);
            await this.safeReply(telegram, state, pack.SUBAGENT_CONTINUE_FAILED);
            return;
        }
        this.log.info(`Durevcode subagent follow-up queued (owner=${state.session.id} subagent=${run.sessionId}).`);
        await this.subagentSend(telegram, run, pack.SUBAGENT_CONTINUED, true);
    }

    private async nudgeSubagent(
        telegram: TelegramBotPlugin,
        opencode: Pick<OpencodePlugin, 'sendPrompt'>,
        run: ContendedRun,
    ): Promise<void> {
        const scope = this.runScopeOf(run);
        const pack = this.lp(scope);
        try {
            const receipt = await opencode.sendPrompt(run.sessionId, this.promptWithLang(scope, pack.AUTO_CONTINUE_TEXT));
            if (!receipt.admitted || receipt.busy) throw new Error('subagent session did not admit the prompt');
            run.receiptId = receipt.messageId ?? null;
            run.landed = false;
            run.lastEventAt = Date.now();
        } catch (error) {
            this.log.debug('Durevcode subagent nudge failed:', errorText(error));
            await this.subagentSend(telegram, run, pack.SUBAGENT_CONTINUE_FAILED);
        }
    }

    private async sendSubagentsCard(
        telegram: TelegramBotPlugin,
        opencode: Partial<Pick<OpencodePlugin, 'listSessions' | 'readEvents'>>,
        state: WatchedSession,
    ): Promise<void> {
        const pack = this.lp(this.stateScope(state));
        const runs = this.contendedRuns.filter((run) => run.ownerId === state.session.id && !run.finished);
        const runIds = new Set(runs.map((run) => run.sessionId));
        const natives: SessionRow[] = [];
        for (const row of await this.nativeSubagents(opencode, state)) {
            if (runIds.has(row.id)) continue;
            if (await this.nativeSubagentRunning(opencode, row)) natives.push(row);
        }
        if (runs.length === 0 && natives.length === 0) {
            await this.safeReply(telegram, state, pack.SUBAGENTS_EMPTY);
            return;
        }
        const now = Date.now();
        const entries = [
            ...runs.map((run) => ({
                tag: pack.sessionTagOf(run.sessionId),
                task: run.task,
                ageSec: Math.max(1, Math.round((now - run.createdAt) / 1000)),
                tools: run.toolCalls,
            })),
            ...natives.map((row) => ({
                tag: pack.sessionTagOf(row.id),
                task: row.title || row.id,
                ageSec: Math.max(1, Math.round((now - row.time_created) / 1000)),
                engine: true,
            })),
        ];
        const markup = {
            inline_keyboard: runs.filter((run) => !run.nativeTranscript).map((run) => {
                const tag = pack.sessionTagOf(run.sessionId);
                return [
                    { text: `${pack.SUBAGENT_CONTINUE_BUTTON} · ${tag}`, callback_data: `subgo:${run.sessionId}` },
                    { text: `${pack.SUBAGENT_STOP_BUTTON} · ${tag}`, callback_data: `substop:${run.sessionId}` },
                ];
            }),
        };
        for (const row of natives) {
            const tag = pack.sessionTagOf(row.id);
            markup.inline_keyboard.push([{
                text: `${pack.SUBAGENT_STOP_BUTTON} · ${tag}`,
                callback_data: `substop:${row.id}`,
            }]);
        }
        try {
            await this.deliverMessage(
                telegram,
                state,
                wellFormed(pack.subagentsCardText(entries)),
                markup,
                { priority: 'interactive' },
            );
        } catch (error) {
            this.log.debug('Durevcode subagents card send failed:', errorText(error));
        }
    }

    private async nativeSubagents(
        opencode: Partial<Pick<OpencodePlugin, 'listSessions'>>,
        state: WatchedSession,
        maxAgeMs = 0,
    ): Promise<SessionRow[]> {
        if (typeof opencode.listSessions !== 'function') return [];
        let rows: SessionRow[];
        try {
            rows = await opencode.listSessions(
                state.session.directory || this.config.durevcode.directory,
                Math.max(NATIVE_SUBAGENT_SCAN_LIMIT, (this.config.durevcode.maxSessions ?? 0) * AUTO_PICK_WINDOW_MULT),
            );
        } catch (error) {
            this.log.debug('Durevcode native subagent list failed:', errorText(error));
            return [];
        }
        const cutoff = maxAgeMs > 0 ? Date.now() - maxAgeMs : 0;
        return rows
            .filter((row) => row.id !== state.session.id && row.parent_id === state.session.id
                && (cutoff === 0 || row.time_updated >= cutoff))
            .slice(0, SUBAGENT_PARALLEL_CAP);
    }

    private async nativeSubagentRunning(opencode: Partial<Pick<OpencodePlugin, 'readEvents'>>, row: SessionRow): Promise<boolean> {
        const fresh = Date.now() - row.time_updated < 120_000;
        if (typeof opencode.readEvents !== 'function') return fresh;
        try {
            const pairs = await opencode.readEvents(row.id, 40);
            const last = pairs.length > 0 ? pairs[pairs.length - 1].event : null;
            if (!last) return fresh;
            const lastTime = typeof last.time === 'number' ? last.time : 0;
            const stale = Date.now() - Math.max(row.time_updated || 0, lastTime) > SUBAGENT_STALE_MS;
            if (last.kind === 'step') {
                return last.finish.trim().toLowerCase() === 'tool-calls' && fresh;
            }
            if (last.kind === 'tool') {
                return toToolState(last.status) === 'running' ? !stale : fresh;
            }
            return fresh;
        } catch {
            return fresh;
        }
    }

    private async hasActiveNativeSubagents(state: WatchedSession): Promise<boolean> {
        const now = Date.now();
        if (state.nativeActiveAt > 0 && now - state.nativeActiveAt < 5000) return state.nativeActive;
        const opencode = this.engineOrNull(state);
        if (!opencode) {
            state.nativeActive = false;
            state.nativeActiveAt = now;
            return false;
        }
        const rows = await this.nativeSubagents(opencode, state);
        let active = false;
        for (const row of rows) {
            if (await this.nativeSubagentRunning(opencode, row)) {
                active = true;
                break;
            }
        }
        state.nativeActive = active;
        state.nativeActiveAt = now;
        return active;
    }

    private subagentThinkingCard(run: ContendedRun, pack: BotLangPack): string {
        return `${formatThinking(run.thinkingText, thinkingHead(pack.THINKING_LABEL))}${SUBAGENT_TAG_GAP}${pack.SUBAGENT_TAG}`;
    }

    private async paintSubagentThinking(telegram: TelegramBotPlugin, run: ContendedRun): Promise<void> {
        if (this.chatBackoffMs(this.chatIdOf(run)) > 0) return;
        if (!this.reasoningStreamOn()) return;
        if (run.thinkingMessageId !== null) {
            if (!this.reasoningRepaintOn()) return;
            if (Date.now() - run.thinkingPaintedAt < SUBAGENT_THINKING_REPAINT_MS) return;
            if (!this.governor.canSpend('topic-edit')) return;
        }
        const pack = this.lp(this.runScopeOf(run));
        const chatId = run.laneChatId ?? this.config.durevcode.chatId;
        const text = wellFormed(this.subagentThinkingCard(run, pack));
        if (run.thinkingMessageId === null) {
            try {
                const sent = await telegram.sendMessage({
                    chat_id: chatId,
                    ...(run.laneChatId === null && run.threadId !== null ? { message_thread_id: run.threadId } : {}),
                    ...(run.replyTo !== null ? { reply_parameters: { message_id: run.replyTo, allow_sending_without_reply: true } } : {}),
                    text,
                    parse_mode: 'HTML',
                    disable_notification: true,
                });
                run.thinkingMessageId = sent.message_id;
                run.thinkingPaintedAt = Date.now();
                this.trackSubagentMessage(chatId, sent.message_id, run.sessionId);
            } catch (error) {
                if (isRateLimitError(error)) this.absorbRateLimit('topic-send', error, 'subagent thinking', run.ownerId);
                else this.log.debug('Durevcode subagent thinking paint failed:', errorText(error));
            }
            return;
        }
        try {
            await telegram.editMessageText({ chat_id: chatId, message_id: run.thinkingMessageId, text, parse_mode: 'HTML' });
            run.thinkingPaintedAt = Date.now();
        } catch (error) {
            if (isMessageNotModifiedError(error)) return;
            if (isMessageGoneError(error)) {
                run.thinkingMessageId = null;
                return;
            }
            if (isRateLimitError(error)) this.absorbRateLimit('topic-edit', error, 'subagent thinking', run.ownerId);
            else this.log.debug('Durevcode subagent thinking edit failed:', errorText(error));
        }
    }

    private async foldSubagentThinking(telegram: TelegramBotPlugin, run: ContendedRun): Promise<void> {
        const id = run.thinkingMessageId;
        if (id === null) return;
        run.thinkingMessageId = null;
        run.thinkingPaintedAt = 0;
        const pack = this.lp(this.runScopeOf(run));
        const ms = Date.now() - (run.thinkingSince ?? run.createdAt);
        const text = `${formatThoughtArchive(ms, run.thinkingText, pack.THOUGHT_LABEL)}${SUBAGENT_TAG_GAP}${pack.SUBAGENT_TAG}`;
        const chatId = run.laneChatId ?? this.config.durevcode.chatId;
        try {
            await telegram.editMessageText({ chat_id: chatId, message_id: id, text: wellFormed(text), parse_mode: 'HTML' });
        } catch (error) {
            if (isMessageNotModifiedError(error) || isMessageGoneError(error)) return;
            if (isRateLimitError(error)) this.absorbRateLimit('topic-edit', error, 'subagent thought', run.ownerId);
            else this.log.debug('Durevcode subagent thought fold failed:', errorText(error));
        }
    }

    private async resetSubagentStopMarkup(telegram: TelegramBotPlugin, run: ContendedRun): Promise<void> {
        if (run.dispatchMessageId === null) return;
        try {
            await telegram.editMessageReplyMarkup({
                chat_id: run.laneChatId ?? this.config.durevcode.chatId,
                message_id: run.dispatchMessageId,
                reply_markup: EMPTY_INLINE_MARKUP,
            });
        } catch (error) {
            if (!isMessageNotModifiedError(error) && !isMessageGoneError(error)) {
                this.log.debug('Durevcode subagent stop card reset failed:', errorText(error));
            }
        }
    }

    private async failContendedRun(
        telegram: TelegramBotPlugin,
        run: ContendedRun,
        text: string,
    ): Promise<void> {
        if (run.finished) return;
        const owner = this.watched.get(run.ownerId);
        const opencode = owner ? this.engineOrNull(owner) : this.engineOrNull({ engine: run.engine });
        if (!run.nativeTranscript && opencode?.interruptSession) {
            try {
                await opencode.interruptSession(run.sessionId);
            } catch (error) {
                this.log.debug('Durevcode failed subagent interrupt failed:', errorText(error));
            }
        }
        run.finished = true;
        run.finishedAt = Date.now();
        run.turnComplete = true;
        await this.foldSubagentThinking(telegram, run);
        const pack = this.lp(this.runScopeOf(run));
        await this.subagentSend(telegram, run, pack.modelErrorNotice(text, this.noticeEngine(owner)));
        await this.resetSubagentStopMarkup(telegram, run);
        if (owner && opencode) await this.pumpPrompts(telegram, opencode, owner);
    }

    private async flushContendedRun(
        telegram: TelegramBotPlugin,
        opencode: OpencodePlugin,
        state: WatchedSession,
        run: ContendedRun,
    ): Promise<void> {
        if (!run.landed) {
            if (run.receiptId === null || Date.now() - run.createdAt > CONFIRM_TIMEOUT_MS) {
                run.landed = true;
            } else {
                try {
                    run.landed = await opencode.hasMessage(run.sessionId, run.receiptId);
                } catch (error) {
                    this.log.debug('Durevcode subagent confirm failed:', errorText(error));
                }
                if (!run.landed) return;
            }
        }
        if (run.pendingText) {
            const queued = await this.subagentSend(telegram, run, run.pendingText);
            if (queued.remaining) {
                run.pendingText = queued.remaining;
                return;
            }
            run.pendingText = '';
        }
        let pairs: SessionEvent[] = [];
        try {
            pairs = await opencode.readEvents(run.sessionId, EVENT_READ_LIMIT);
        } catch (error) {
            this.log.debug('Durevcode subagent parts read failed:', errorText(error));
            return;
        }
        for (const { key, event } of pairs) {
            const known = run.seenPartKeys.get(key);
            if (known !== undefined && known >= event.time) continue;
            run.seenPartKeys.set(key, event.time);
            if (run.seenPartKeys.size > 2000) {
                for (const stale of [...run.seenPartKeys.keys()].slice(0, 500)) run.seenPartKeys.delete(stale);
            }
            if (!run.nativeTranscript && event.time <= run.createdAt) continue;
            run.lastEventAt = Date.now();
            if (event.kind === 'reasoning') {
                if (run.thinkingSince === null) run.thinkingSince = Date.now();
                run.thinkingText = event.delta ? `${run.thinkingText}${event.text}` : event.text;
                await this.paintSubagentThinking(telegram, run);
            }
            if (event.kind === 'text') {
                const previous = run.lastText;
                const nextText = event.text;
                const delta = previous && nextText.startsWith(previous) ? nextText.slice(previous.length) : nextText;
                run.lastText = nextText;
                run.lastEventAt = Date.now();
                const delivery = delta
                    ? await this.subagentSend(telegram, run, markdownToTelegramHtml(delta))
                    : { delivered: 0, total: 0, remaining: '' };
                if (delivery.remaining) {
                    run.pendingText = delivery.remaining;
                    return;
                }
                if (this.chatBackoffMs(this.chatIdOf(run)) > 0) return;
            }
            if (event.kind === 'tool' && (event.status === 'ok' || event.status === 'fail')) {
                run.toolCalls += 1;
                run.lastEventAt = Date.now();
            }
            if (event.kind === 'step' && event.finish.trim().toLowerCase() === 'stop') {
                run.turnComplete = true;
            }
            if (event.kind === 'step' && isAbnormalStepFinish(event.finish)) {
                await this.failContendedRun(telegram, run, stepFinishText(event.finish));
                return;
            }
        }
        if (run.turnComplete && !run.finished) {
            run.finished = true;
            run.finishedAt = Date.now();
            this.log.info(`Durevcode subagent finished (owner=${run.ownerId} subagent=${run.sessionId}).`);
            await this.foldSubagentThinking(telegram, run);
            const runScope = this.runScopeOf(run);
            const en = this.lp(runScope);
            if (this.settingBool('finishNotices', runScope)) {
                await this.subagentSend(telegram, run, en.SUBAGENT_FINISHED);
            }
            await this.pumpPrompts(telegram, opencode, state);
        }
    }

    private async flushContendedRuns(telegram: TelegramBotPlugin, state: WatchedSession): Promise<void> {
        const runs = this.contendedRuns.filter((run) => run.ownerId === state.session.id);
        if (runs.length === 0) return;
        const opencode = this.engineOrNull(state);
        if (!opencode || typeof opencode.readEvents !== 'function') return;
        for (const run of [...runs]) {
            if (run.finished) continue;
            if (Date.now() - Math.max(run.lastEventAt, run.createdAt) > SUBAGENT_STALE_MS) {
                await this.failContendedRun(telegram, run, stepFinishText('timeout'));
                continue;
            }
            if (this.chatBackoffMs(this.chatIdOf(state)) > 0 || Date.now() < this.upstreamBackoffUntil) return;
            await this.flushContendedRun(telegram, opencode, state, run);
        }
        const now = Date.now();
        this.contendedRuns = this.contendedRuns.filter(
            (run) => run.ownerId !== state.session.id
                || !run.finished
                || now - run.finishedAt < SUBAGENT_RETENTION_MS,
        );
    }

    private async interruptContendedRuns(telegram: TelegramBotPlugin, state: WatchedSession): Promise<number> {
        const lane = state.laneChatId ?? this.config.durevcode.chatId;
        const hits = this.contendedRuns.filter(
            (run) => run.ownerId === state.session.id && !run.finished
                && (run.laneChatId ?? this.config.durevcode.chatId) === lane,
        );
        if (hits.length === 0) return 0;
        const opencode = this.engineOrNull(state);
        for (const run of hits) {
            try {
                await opencode?.interruptSession(run.sessionId);
            } catch (error) {
                this.log.debug('Durevcode subagent interrupt failed:', errorText(error));
            }
            run.finished = true;
            run.finishedAt = Date.now();
            await this.foldSubagentThinking(telegram, run);
            await this.resetSubagentStopMarkup(telegram, run);
        }
        await this.subagentSend(telegram, hits[0], this.lp(this.runScopeOf(hits[0])).SUBAGENT_STOPPED);
        return hits.length;
    }

    private async interruptNativeSubagents(
        telegram: TelegramBotPlugin,
        opencode: Partial<Pick<OpencodePlugin, 'interruptSession' | 'listSessions' | 'readEvents'>>,
        state: WatchedSession,
        announce = true,
    ): Promise<number> {
        if (typeof opencode.listSessions !== 'function' || typeof opencode.interruptSession !== 'function') return 0;
        const rows = await this.nativeSubagents(opencode, state);
        let stopped = 0;
        for (const row of rows) {
            if (!(await this.nativeSubagentRunning(opencode, row))) continue;
            try {
                const interrupted = await opencode.interruptSession(row.id);
                if (interrupted === true) stopped += 1;
            } catch (error) {
                this.log.debug('Durevcode native subagent interrupt failed:', errorText(error));
            }
        }
        if (stopped > 0 && announce) {
            await this.safePriorityReply(telegram, state, this.lp(this.stateScope(state)).SUBAGENT_STOPPED);
        }
        return stopped;
    }

    private async stopActiveTarget(
        telegram: TelegramBotPlugin,
        opencode: Partial<Pick<OpencodePlugin, 'interruptSession' | 'listSessions' | 'readEvents'>>,
        state: WatchedSession,
    ): Promise<void> {
        const managed = await this.interruptContendedRuns(telegram, state);
        const native = await this.interruptNativeSubagents(telegram, opencode, state, managed === 0);
        if (managed + native > 0) return;
        await this.stopSession(telegram, opencode, state);
    }


    private async sendModelCard(
        telegram: TelegramBotPlugin,
        opencode: Pick<OpencodePlugin, 'listModels'>,
        state: WatchedSession,
        page: number | null = null,
        messageId: number | null = null,
    ): Promise<void> {
        const en = this.lp(this.stateScope(state));
        let models: ModelApiInfo[];
        try {
            models = await this.listModelsCached(opencode);
        } catch (error) {
            this.log.debug('Durevcode model list failed:', errorText(error));
            await this.safeReply(telegram, state, en.COULD_NOT_LOAD_MODELS);
            return;
        }
        models = this.modelsForState(state, models);
        const allModels = models;
        const visibleModels = this.modelCardModels(state, allModels);
        if (visibleModels.length === 0) {
            await this.safeReply(telegram, state, en.NO_MODELS_AVAILABLE);
            return;
        }
        const { id: currentId, variant: currentVariant, providerID: currentProviderID } = this.modelCardSelection(state, allModels);
        const orderedModels = this.modelsWithCurrentFirst(visibleModels, currentId, currentProviderID);
        const pages = Math.max(1, Math.ceil(orderedModels.length / MODEL_PAGE_SIZE));
        const requested = page ?? 0;
        const currentPage = Math.min(Math.max(0, Math.trunc(requested)), pages - 1);
        const start = currentPage * MODEL_PAGE_SIZE;
        const pageModels = orderedModels.slice(start, start + MODEL_PAGE_SIZE);
        state.modelCardPage = currentPage;
        if (messageId !== null) {
            await this.editModelCard(telegram, state, allModels, messageId, currentPage);
            return;
        }
        const text = this.modelCardText(state, currentId, currentVariant, allModels);
        const markup = this.withOpenCodeCategoryRow(this.modelCardMarkup(
            pageModels,
            currentId,
            currentVariant,
            currentPage,
            pages,
            currentProviderID,
            this.duplicateModelIds(allModels),
        ), state, allModels);
        try {
            state.modelCardMessageId = await this.deliverMessage(telegram, state, text, markup, { priority: 'interactive' });
        } catch (error) {
            this.log.debug('Durevcode model card failed:', errorText(error));
        }
    }

    private async editModelCard(
        telegram: TelegramBotPlugin,
        state: WatchedSession,
        models: ModelApiInfo[],
        messageId: number | null,
        page: number | null = null,
    ): Promise<void> {
        const target = messageId ?? state.modelCardMessageId;
        const allModels = this.modelsForState(state, models);
        const visibleModels = this.modelCardModels(state, allModels);
        const { id: currentId, variant: currentVariant, providerID: currentProviderID } = this.modelCardSelection(state, allModels);
        const orderedModels = this.modelsWithCurrentFirst(visibleModels, currentId, currentProviderID);
        const pages = Math.max(1, Math.ceil(orderedModels.length / MODEL_PAGE_SIZE));
        const requested = page ?? 0;
        const currentPage = Math.min(Math.max(0, Math.trunc(requested)), pages - 1);
        const start = currentPage * MODEL_PAGE_SIZE;
        const pageModels = orderedModels.slice(start, start + MODEL_PAGE_SIZE);
        state.modelCardPage = currentPage;
        const text = this.modelCardText(state, currentId, currentVariant, allModels);
        const markup = this.withOpenCodeCategoryRow(this.modelCardMarkup(
            pageModels,
            currentId,
            currentVariant,
            currentPage,
            pages,
            currentProviderID,
            this.duplicateModelIds(allModels),
        ), state, allModels);
        if (target !== null) {
            try {
                await this.interactiveEditMessageText(telegram, {
                    chat_id: this.chatIdOf(state),
                    message_id: target,
                    text: wellFormed(text),
                    parse_mode: 'HTML',
                    reply_markup: markup,
                });
                state.modelCardMessageId = target;
                return;
            } catch (error) {
                if (isMessageNotModifiedError(error)) {
                    state.modelCardMessageId = target;
                    return;
                }
                if (isMessageGoneError(error)) state.modelCardMessageId = null;
                this.log.debug('Durevcode model card edit failed:', errorText(error));
            }
        }
        try {
            state.modelCardMessageId = await this.deliverMessage(telegram, state, text, markup);
            return;
        } catch {
        }
        await this.safePriorityReply(telegram, state, text, markup);
    }

    private doctorBinaryPresent(value: string): boolean {
        return checkDoctorBinaryPresent(value);
    }

    private doctorChecks(): DoctorCheckView[] {
        return collectDoctorChecks({
            statePath: this.config.durevcode.statePath,
            chatId: this.config.durevcode.chatId,
            allowedUsers: this.config.durevcode.allowedUsers,
            permissionsPath: this.config.permissionsPath,
            engineStatePath: this.config.engineStatePath,
            opencodeBinPath: this.config.opencode.binPath,
            activeEngine: this.activeEngine,
            watched: this.watched,
            eventSources: this.eventSources,
            engineHealth: this.engineHealth,
            contendedRuns: this.contendedRuns,
            serverEventInFlight: this.serverEventInFlight,
            wakeTimers: this.wakeTimers,
            liveWakeTimers: this.liveWakeTimers,
            upstreamBackoffUntil: this.upstreamBackoffUntil,
            chatBackoffMs: (chatId) => this.chatBackoffMs(chatId),
            engineKindOf: (state) => this.engineKindOf(state as Pick<WatchedSession, 'engine'> | null | undefined),
            engineOrNull: (state) => this.engineOrNull(state as Pick<WatchedSession, 'engine' | 'engineProvider'> | null | undefined),
            claudeCodeConfig: () => this.claudeCodeConfig(),
            dseekConfig: () => this.dseekConfig(),
            codexConfig: () => this.codexConfig(),
            binaryPresent: (value) => this.doctorBinaryPresent(value),
        });
    }

    private reportStartupDoctor(): void {
        try {
            const checks = this.doctorChecks();
            const problems = checks.filter((check) => check.status !== 'ok');
            if (problems.length === 0) {
                this.log.info('Durevcode doctor: all checks passed.');
                return;
            }
            this.log.warn(
                `Durevcode doctor: ${problems.length} warning(s)/failure(s): `
                + problems.map((check) => `${check.id}=${check.status} (${check.detail})`).join('; '),
            );
        } catch (error) {
            this.log.warn('Durevcode doctor startup check failed:', errorText(error));
        }
    }

    private statusCardText(state: WatchedSession): string {
        const en = this.lp(this.stateScope(state));
        const session = state.session;
        const kind = this.engineKindOf(state);
        const source = this.eventSources.get(kind)?.status();
        const eventSource = source
            ? {
                transport: source.transport,
                state: source.state,
                reconnects: source.reconnects,
                replayedEvents: source.replayedEvents,
                resyncs: source.resyncs,
                serverEpoch: source.serverEpoch,
                lastEventAt: source.lastEventAt,
                lastEventType: source.lastEventType,
                lastError: source.lastError ? truncate(source.lastError, 100) : null,
                lastErrorAt: source.lastErrorAt,
            }
            : null;
        let watcher: {
            mode: string;
            lastTickAt: number;
            lastWatchAt: number;
            watchError?: string | null;
            files?: number;
            pendingFiles?: number;
            deliveryLagMs?: number;
        } | null = null;
        try {
            const engine = this.engineOrNull({ engine: kind }) as
                | {
                    watcherStatus?: () => {
                        mode: string;
                        lastTickAt: number;
                        lastWatchAt: number;
                        watchError?: string | null;
                        files?: number;
                        pendingFiles?: number;
                        deliveryLagMs?: number;
                    } | null;
                }
                | null;
            watcher = engine?.watcherStatus?.() ?? null;
        } catch {
            watcher = null;
        }
        const health = this.engineHealth.get(kind) ?? null;
        let activeCount = 0;
        for (const item of this.watched.values()) {
            if (!item.turnComplete) activeCount += 1;
        }
        return en.statusCardText({
            now: Date.now(),
            bootAt: this.bootAt,
            rateLimitedUntil: Math.max(this.rateLimitedUntil, Date.now() + this.chatPacer.penaltyMsLeft(this.chatIdOf(state))),
            upstreamBackoffUntil: this.upstreamBackoffUntil,
            opencodeBaseUrl: this.config.opencode.baseUrl,
            whisper: this.config.whisper,
            voice: this.lastVoiceStats.get(session.id) ?? null,
            title: state.appliedTopicName ?? session.title,
            sessionTag: en.sessionTagOf(session.id),
            modelRefText: displayModel(session.model),
            variantText: modelVariant(session.model),
            buildMode: state.buildMode,
            sessionAgent: state.sessionAgent,
            turnComplete: state.turnComplete,
            lastEventAt: state.lastEventAt,
            promptQueueLength: state.promptQueue.length,
            cost: session.cost,
            snapshot: state.snapshot,
            contextLimit: state.contextLimit,
            eventSource,
            pollMs: this.config.durevcode.pollMs,
            pollLastAt: this.pollLastAt,
            pollLastMs: this.pollLastMs,
            pollLastSessions: this.pollLastSessions,
            pollP95Ms: this.pollP95Ms(),
            pollErrors: this.pollErrorCount,
            watchedCount: this.watched.size,
            activeCount,
            pendingEvents: state.pending.length,
            inFlightEvents: this.serverEventInFlight.size,
            watcher,
            health: health ? { ok: health.ok, at: health.at, error: health.error } : null,
            handoff: {
                enabled: this.engineHandoffEnabled,
                ...(state.engineHandoff
                    ? { pendingFrom: state.engineHandoffFrom ?? state.engine, pendingChars: state.engineHandoff.length }
                    : {}),
                ...(state.engineHandoffApplied
                    ? {
                        appliedFrom: state.engineHandoffApplied.from,
                        appliedChars: state.engineHandoffApplied.chars,
                        appliedAt: state.engineHandoffApplied.at,
                    }
                    : {}),
            },
        });
    }

    private statusCardMarkup(state: WatchedSession): InlineKeyboardMarkup {
        const en = this.lp(this.stateScope(state));
        return en.statusCardMarkup(state.session.id);
    }

    private async sendStatusCard(
        telegram: TelegramBotPlugin,
        state: WatchedSession,
    ): Promise<void> {
        const text = this.statusCardText(state);
        const markup = this.statusCardMarkup(state);
        try {
            await this.deliverMessage(telegram, state, text, markup, { priority: 'interactive' });
        } catch (error) {
            this.log.debug('Durevcode status card send failed:', errorText(error));
        }
    }

    private async editStatusCard(
        telegram: TelegramBotPlugin,
        state: WatchedSession,
        messageId: number | null,
    ): Promise<void> {
        if (messageId === null) return;
        try {
            await this.interactiveEditMessageText(telegram, {
                chat_id: this.chatIdOf(state),
                message_id: messageId,
                text: wellFormed(this.statusCardText(state)),
                parse_mode: 'HTML',
                reply_markup: this.statusCardMarkup(state),
            });
        } catch (error) {
            if (isMessageNotModifiedError(error)) return;
            if (isRateLimitError(error)) {
                this.absorbRateLimit('topic-edit', error, 'status card', state.session.id);
                return;
            }
            this.log.debug('Durevcode status card edit failed:', errorText(error));
        }
    }

    private sortedWatched(): WatchedSession[] {
        return [...this.watched.values()].sort((a, b) => {
            if (a.turnComplete !== b.turnComplete) return a.turnComplete ? 1 : -1;
            return b.session.time_updated - a.session.time_updated;
        });
    }

    private sessionRowLabelOf(session: SessionRow, mark: WatchedSession | null, scope: string): string {
        const en = this.lp(scope);
        const occupancy = mark?.snapshot
            ? mark.snapshot.input + mark.snapshot.cacheRead + mark.snapshot.cacheWrite
            : session.tokens_input + session.tokens_output + session.tokens_reasoning;
        const title = mark?.appliedTopicName ?? session.title;
        const cost = mark ? this.estimatedCostOf(mark) : session.cost;
        return en.sessionRowLabel(title, mark !== null && !mark.turnComplete, occupancy, cost);
    }

    private sessionsCardPairs(extras: SessionRow[]): Array<{ session: SessionRow; mark: WatchedSession | null }> {
        const pairs: Array<{ session: SessionRow; mark: WatchedSession | null }> = this.sortedWatched()
            .map((state) => ({ session: state.session as SessionRow, mark: state as WatchedSession | null }));
        const known = new Set(pairs.map((pair) => pair.session.id));
        for (const row of extras) {
            if (known.has(row.id) || isSubagentSession(row)) continue;
            known.add(row.id);
            pairs.push({ session: row, mark: null });
        }
        pairs.sort((a, b) => {
            const aRunning = a.mark !== null && !a.mark.turnComplete;
            const bRunning = b.mark !== null && !b.mark.turnComplete;
            if (aRunning !== bRunning) return aRunning ? -1 : 1;
            return b.session.time_updated - a.session.time_updated;
        });
        return pairs;
    }

    private sessionsCardText(extras: SessionRow[] = [], scope: string): string {
        const en = this.lp(scope);
        const pairs = this.sessionsCardPairs(extras);
        const rows = pairs.map((pair, index) => `${index + 1}. ${escapeHtml(this.sessionRowLabelOf(pair.session, pair.mark, scope))}`);
        return en.sessionsCardText(rows, pairs.length, this.plainChatMode);
    }

    private sessionsCardMarkup(extras: SessionRow[] = [], scope: string): InlineKeyboardMarkup {
        const rows = this.sessionsCardPairs(extras).map((pair) => [{
            text: this.sessionRowLabelOf(pair.session, pair.mark, scope),
            callback_data: `session:${pair.session.id}`,
        }]);
        return { inline_keyboard: rows };
    }

    private async plainSessionExtras(): Promise<SessionRow[]> {
        const opencode = this.engineOrNull();
        if (!opencode) return [];
        let ids: string[] = [];
        try {
            ids = await this.resolveSessionIds();
        } catch (error) {
            this.log.debug('Durevcode plain sessions lookup failed:', errorText(error));
            return [];
        }
        const need = ids.filter((id) => !this.watched.has(id)).slice(0, this.config.durevcode.maxSessions);
        const rows: SessionRow[] = [];
        for (const id of need) {
            try {
                const row = await opencode.getSession(id);
                if (row) rows.push(row);
            } catch (error) {
                this.log.debug(`Durevcode plain session preview failed (${id}):`, errorText(error));
            }
        }
        return rows;
    }

    private async sendSessionsCard(telegram: TelegramBotPlugin, state: WatchedSession): Promise<void> {
        try {
            const extras = this.plainChatMode ? await this.plainSessionExtras() : [];
            const scope = this.stateScope(state);
            await this.deliverMessage(
                telegram,
                state,
                wellFormed(this.sessionsCardText(extras, scope)),
                this.sessionsCardMarkup(extras, scope),
                { priority: 'interactive' },
            );
        } catch (error) {
            this.log.debug('Durevcode sessions card send failed:', errorText(error));
        }
    }

    private async deliverFocusStatus(
        telegram: TelegramBotPlugin,
        query: CallbackQuery,
        target: WatchedSession,
    ): Promise<void> {
        const threadId = query.message?.message_thread_id ?? target.threadId;
        const chatId = query.message?.chat.id ?? this.chatIdOf(target);
        try {
            await this.interactiveSendMessage(telegram, {
                chat_id: chatId,
                ...(this.isForumLaneChat(chatId) && threadId !== null ? { message_thread_id: threadId } : {}),
                text: wellFormed(this.statusCardText(target)),
                parse_mode: 'HTML',
                reply_markup: this.statusCardMarkup(target),
            });
        } catch (error) {
            this.log.debug('Durevcode session focus card send failed:', errorText(error));
        }
    }


    private scopeKeyOf(chatId: number | null | undefined, threadId: number | null | undefined): string {
        if (!chatId) return '';
        return threadId ? `t${chatId}:${threadId}` : `c${chatId}`;
    }

    private stateScope(state: Pick<WatchedSession, 'laneChatId'> & { threadId: number | null }): string {
        return this.scopeKeyOf(this.chatIdOf(state), state.threadId);
    }

    private queryScope(query: CallbackQuery): string {
        return this.scopeKeyOf(query.message?.chat.id, query.message?.message_thread_id ?? null);
    }

    private chatLang(scope: string): string {
        const scoped = scope === '' ? undefined : this.settingsScopes[scope]?.chatLang;
        return scoped === 'en' || scoped === 'ru' || scoped === 'zh' || scoped === 'hi' ? scoped : botLangOf();
    }

    private lp(scope: string): BotLangPack {
        const code = this.chatLang(scope);
        return code === 'ru' ? ruPack : code === 'zh' ? zhPack : code === 'hi' ? hiPack : enPack;
    }

    private runScopeOf(run: ContendedRun): string {
        if (run.laneChatId !== null) return this.scopeKeyOf(run.laneChatId, null);
        return this.scopeKeyOf(this.config.durevcode.chatId, run.threadId);
    }

    private explicitChatLang(scope: string): 'en' | 'ru' | 'zh' | 'hi' | undefined {
        const scoped = scope === '' ? undefined : this.settingsScopes[scope]?.chatLang;
        return scoped === 'en' || scoped === 'ru' || scoped === 'zh' || scoped === 'hi' ? scoped : undefined;
    }

    private promptWithLang(scope: string, text: string, key = ''): string {
        const base = this.explicitChatLang(scope)
            ? `[${this.lp(scope).promptLangDirective()}]\n\n${text}\n\n[${this.lp(scope).promptLangDirective()}]`
            : text;
        const marker = this.promptMarker(key);
        return marker ? `${base}\n\n${marker}` : base;
    }

    private handoffPrefix(state: WatchedSession): string {
        if (!state.engineHandoff) return '';
        const from = state.engineHandoffFrom ?? 'engine';
        return `[durevcode-handoff from=${from}]\n${state.engineHandoff}\n[/durevcode-handoff]`;
    }

    private clearEngineHandoff(state: WatchedSession): void {
        if (!state.engineHandoff) return;
        state.engineHandoff = null;
        state.engineHandoffFrom = null;
        const entry = this.persisted[state.session.id];
        if (entry) {
            delete entry.handoff;
            delete entry.handoffFrom;
        }
        this.savePersistedCoalesced();
    }

    private applyEngineHandoff(state: WatchedSession): EngineHandoffApplied | null {
        if (!state.engineHandoff) return null;
        const applied: EngineHandoffApplied = {
            from: state.engineHandoffFrom ?? state.engine,
            chars: state.engineHandoff.length,
            at: Date.now(),
        };
        state.engineHandoff = null;
        state.engineHandoffFrom = null;
        state.engineHandoffApplied = applied;
        const entry = this.persisted[state.session.id];
        if (entry) {
            delete entry.handoff;
            delete entry.handoffFrom;
            entry.handoffApplied = applied;
        }
        this.savePersistedCoalesced();
        return applied;
    }

    private async handleHandoffCommand(
        telegram: TelegramBotPlugin,
        state: WatchedSession,
        text: string,
    ): Promise<void> {
        const pack = this.lp(this.stateScope(state));
        const arg = text.trim().split(/\s+/)[1]?.toLowerCase().split('@')[0] ?? '';
        if (arg === 'off' || arg === 'on') {
            if (!(await this.adminCardGate(telegram, state))) return;
            this.engineHandoffEnabled = arg === 'on';
            this.savePersisted();
            await this.safeReply(telegram, state, this.engineHandoffEnabled ? pack.HANDOFF_ENABLED : pack.HANDOFF_DISABLED);
            return;
        }
        if (arg === 'clear') {
            if (!(await this.adminCardGate(telegram, state))) return;
            const hadPending = Boolean(state.engineHandoff);
            this.clearEngineHandoff(state);
            await this.safeReply(telegram, state, hadPending ? pack.HANDOFF_CLEARED : pack.HANDOFF_NOTHING_PENDING);
            return;
        }
        if (arg && arg !== 'show') {
            await this.safeReply(telegram, state, pack.HANDOFF_USAGE);
            return;
        }
        await this.safeReply(telegram, state, pack.handoffShowText({
            enabled: this.engineHandoffEnabled,
            ...(state.engineHandoff
                ? { pendingFrom: state.engineHandoffFrom ?? state.engine, pendingChars: state.engineHandoff.length }
                : {}),
            applied: state.engineHandoffApplied,
            now: Date.now(),
        }));
    }

    private async collectEngineHandoff(
        plugin: Partial<Pick<OpencodePlugin, 'readEvents'>> | null,
        sessionId: string,
        from: DurevengineKind,
        force = false,
    ): Promise<string | null> {
        if (!this.engineHandoffEnabled && !force) return null;
        if (!plugin || typeof plugin.readEvents !== 'function') return null;
        let pairs: SessionEvent[];
        try {
            pairs = await plugin.readEvents(sessionId, 200);
        } catch (error) {
            this.log.debug(`Durevcode handoff read failed (session=${sessionId}, engine=${from}):`, errorText(error));
            return null;
        }
        const entries: Array<{ role: 'user' | 'assistant' | 'tool' | 'files'; text: string; at: number }> = [];
        for (const { event } of pairs) {
            if (event.kind === 'user') {
                entries.push({ role: 'user', text: event.text, at: event.time });
            } else if (event.kind === 'text') {
                const last = entries[entries.length - 1];
                if (last && last.role === 'assistant') last.text += event.text;
                else entries.push({ role: 'assistant', text: event.text, at: event.time });
            } else if (event.kind === 'tool') {
                if (event.tool === 'question') continue;
                const detail = event.summary || event.output;
                entries.push({
                    role: 'tool',
                    text: `${event.tool} [${event.status}]${detail ? `: ${detail}` : ''}`,
                    at: event.time,
                });
            } else if (event.kind === 'files' && event.files.length > 0) {
                entries.push({ role: 'files', text: event.files.slice(0, 12).join(', '), at: event.time });
            }
        }
        const lines: string[] = [];
        let chars = 0;
        let count = 0;
        for (let index = entries.length - 1; index >= 0 && count < HANDOFF_MAX_ENTRIES; index -= 1) {
            const entry = entries[index];
            const body = entry.text.replace(/\s+/g, ' ').trim();
            if (!body) continue;
            const clipped = body.length > HANDOFF_ENTRY_CHARS ? `${body.slice(0, HANDOFF_ENTRY_CHARS - 1)}…` : body;
            const label = entry.role === 'user'
                ? 'User'
                : entry.role === 'assistant'
                    ? 'Assistant'
                    : entry.role === 'tool'
                        ? 'Tool'
                        : 'Files';
            const line = `${label}: ${clipped}`;
            if (chars + line.length + 1 > HANDOFF_MAX_CHARS) break;
            lines.unshift(line);
            chars += line.length + 1;
            count += 1;
        }
        if (lines.length === 0) return null;
        return lines.join('\n');
    }

    private async collectEngineHandoffs(previousKind: DurevengineKind): Promise<Map<string, { from: DurevengineKind; text: string }>> {
        const result = new Map<string, { from: DurevengineKind; text: string }>();
        if (!this.engineHandoffEnabled) return result;
        const states = [...this.watched.values()];
        for (const state of states) {
            const from = state.engine ?? previousKind;
            const plugin = this.engineOrNull({ engine: from });
            const text = await this.collectEngineHandoff(plugin, state.session.id, from);
            if (text) result.set(state.session.id, { from, text });
        }
        return result;
    }

    private settingRawValue(key: string): boolean | number | string {
        const voice = this.config.whisper;
        switch (key) {
            case 'lang': {
                const code = this.config.durevcode.lang;
                return code === 'ru' || code === 'zh' || code === 'hi' ? code : 'en';
            }
            case 'chatLang': return this.config.durevcode.chatLang ?? 'bot';
            case 'watchOnly': return this.config.durevcode.watchOnly === true;
            case 'twoColumns': return this.config.durevcode.twoColumns === true;
            case 'leadMention': return this.config.durevcode.leadMention !== false;
            case 'quoteReplies': return this.config.durevcode.quoteReplies !== false;
            case 'autoFinish': return this.config.durevcode.autoFinish !== false;
            case 'finishNotices': return this.config.durevcode.finishNotices !== false;
            case 'answerFanout': return this.config.durevcode.answerFanout === true;
            case 'subagentUsers': return this.config.durevcode.subagentUsers !== false;
            case 'newTopics': return this.config.durevcode.newTopics !== false;
            case 'voice': return voice?.enabled === true;
            case 'voiceLang': return voice?.language ?? 'auto';
            case 'voiceServer': return voice?.autoServe !== false;
            case 'voiceThreads': return String(voice?.threads ?? 8);
            default: return '';
        }
    }

    private settingValue(key: string, scope: string): boolean | number | string {
        if (scope !== '' && !SETTING_GLOBAL_KEYS.has(key)) {
            const scoped = this.settingsScopes[scope]?.[key];
            if (scoped !== undefined) return scoped;
        }
        const global = this.settingsOverrides[key];
        if (global !== undefined) return global;
        return this.settingRawValue(key);
    }

    private settingBool(key: string, scope: string): boolean {
        return this.settingValue(key, scope) === true;
    }

    private naturalTextCommandsEnabled(): boolean {
        return this.config.durevcode.textCommands !== false;
    }

    private ensureWhisperConfig(): NonNullable<DurevcodeConfig['whisper']> {
        if (!this.config.whisper) this.config.whisper = { enabled: false };
        return this.config.whisper;
    }

    private patchWhisperPlugin(patch: { language?: string; threads?: number; autoServe?: boolean }): void {
        const plugin = this.getPlugin<WhisperPlugin>(PLUGIN_NAMES.WHISPER);
        if (!plugin) return;
        void plugin.applySettings(patch).catch((error) => this.log.debug('Durevcode whisper settings patch failed:', errorText(error)));
    }

    private applySetting(key: string, value: boolean | number | string): void {
        const opts = this.ensureWhisperConfig();
        switch (key) {
            case 'lang': {
                const code = value === 'ru' || value === 'zh' || value === 'hi' ? value : 'en';
                this.config.durevcode.lang = code;
                setBotLang(code);
                break;
            }
            case 'watchOnly':
                this.config.durevcode.watchOnly = value === true;
                break;
            case 'leadMention':
                this.config.durevcode.leadMention = value !== false;
                break;
            case 'quoteReplies':
                this.config.durevcode.quoteReplies = value !== false;
                break;
            case 'autoFinish':
                this.config.durevcode.autoFinish = value !== false;
                break;
            case 'finishNotices':
                this.config.durevcode.finishNotices = value !== false;
                break;
            case 'answerFanout':
                this.config.durevcode.answerFanout = value === true;
                break;
            case 'subagentUsers':
                this.config.durevcode.subagentUsers = value !== false;
                break;
            case 'newTopics':
                this.config.durevcode.newTopics = value !== false;
                break;
            case 'voice':
                opts.enabled = value === true;
                break;
            case 'voiceLang':
                opts.language = String(value);
                this.patchWhisperPlugin({ language: String(value) });
                break;
            case 'voiceServer':
                opts.autoServe = value !== false;
                this.patchWhisperPlugin({ autoServe: value !== false });
                break;
            case 'voiceThreads': {
                const threads = Number.parseInt(String(value), 10);
                if (Number.isFinite(threads) && threads > 0) {
                    opts.threads = threads;
                    this.patchWhisperPlugin({ threads });
                }
                break;
            }
            default:
                break;
        }
    }

    private applySettingsOverrides(): void {
        for (const [key, value] of Object.entries(this.settingsOverrides)) {
            this.applySetting(key, value);
        }
    }

    private async applySettingToggle(key: string, scope: string, target?: boolean | number | string): Promise<string | null> {
        if (key === 'reset') {
            if (scope !== '') {
                delete this.settingsScopes[scope];
            } else {
                this.settingsOverrides = {};
                for (const def of SETTINGS_DEFS) {
                    this.applySetting(def.key, this.settingsBaseline[def.key]);
                }
            }
            this.savePersistedCoalesced();
            return this.lp(scope).SETTINGS_DEFAULTS_RESTORED;
        }
        const def = SETTINGS_DEFS.find((item) => item.key === key);
        if (!def) return null;
        const current = this.settingValue(key, scope);
        let next: boolean | number | string;
        if (def.bool) {
            next = current === true ? false : true;
        } else if (def.values) {
            const list = def.values;
            const wanted = target === undefined ? null : String(target);
            next = wanted !== null && list.includes(wanted) ? wanted : list[(list.indexOf(String(current)) + 1) % list.length];
        } else {
            return null;
        }
        if (SETTING_GLOBAL_KEYS.has(key)) {
            this.settingsOverrides[key] = next;
            this.applySetting(key, next);
        } else if (scope !== '') {
            const scoped = this.settingsScopes[scope] ?? (this.settingsScopes[scope] = {});
            scoped[key] = next;
        }
        this.savePersistedCoalesced();
        const en = this.lp(scope);
        return en.settingEcho(en.settingsLabel(def.key), this.settingDisplay(def, scope));
    }

    private settingDisplay(def: SettingDef, scope: string): string {
        const en = this.lp(scope);
        return settingDisplayText(en, def, this.settingValue(def.key, scope), botLangOf());
    }

    private settingsCardText(scope: string): string {
        const en = this.lp(scope);
        return buildSettingsCardText(
            en,
            scope.startsWith('t'),
            (key) => this.settingValue(key, scope),
            botLangOf(),
        );
    }

    private settingButtons(scope: string): InlineKeyboardButton[] {
        const en = this.lp(scope);
        return buildSettingButtons(en, (key) => this.settingValue(key, scope), botLangOf());
    }

    private settingsCardMarkup(scope: string): InlineKeyboardMarkup {
        return buildSettingsCardMarkup(
            this.settingButtons(scope),
            this.settingBool('twoColumns', scope),
        );
    }

    private relabeledSettingsMarkup(scope: string, current: InlineKeyboardButton[][] | undefined): InlineKeyboardMarkup {
        const buttons = this.settingButtons(scope);
        const fallback = buildSettingsCardMarkup(buttons, this.settingBool('twoColumns', scope));
        return relabelButtons(current, buttons, fallback);
    }

    private async sendSettingsCard(telegram: TelegramBotPlugin, state: WatchedSession): Promise<void> {
        try {
            const scope = this.stateScope(state);
            await this.deliverMessage(
                telegram,
                state,
                wellFormed(this.settingsCardText(scope)),
                this.settingsCardMarkup(scope),
                { priority: 'interactive' },
            );
        } catch (error) {
            this.log.debug('Durevcode settings card send failed:', errorText(error));
        }
    }

    private async editSettingsCard(
        telegram: TelegramBotPlugin,
        state: WatchedSession,
        messageId: number | null,
        currentKeyboard?: InlineKeyboardButton[][],
    ): Promise<void> {
        if (messageId === null) return;
        try {
            const scope = this.stateScope(state);
            await this.interactiveEditMessageText(telegram, {
                chat_id: this.chatIdOf(state),
                message_id: messageId,
                text: wellFormed(this.settingsCardText(scope)),
                parse_mode: 'HTML',
                reply_markup: this.relabeledSettingsMarkup(scope, currentKeyboard),
            });
        } catch (error) {
            if (isMessageNotModifiedError(error)) return;
            if (isRateLimitError(error)) {
                this.absorbRateLimit('topic-edit', error, 'settings card', state.session.id);
                return;
            }
            this.log.debug('Durevcode settings card edit failed:', errorText(error));
        }
    }

    private langButtons(scope: string): InlineKeyboardButton[] {
        const en = this.lp(scope);
        return buildLangButtons(en, (key) => this.settingValue(key, scope));
    }

    private langsCardText(scope: string): string {
        const en = this.lp(scope);
        return buildLangsCardText(
            en,
            scope.startsWith('t'),
            (key) => this.settingValue(key, scope),
            botLangOf(),
        );
    }

    private langsCardMarkup(scope: string): InlineKeyboardMarkup {
        return buildLangsCardMarkup(this.langButtons(scope));
    }

    private relabeledLangsMarkup(scope: string, current: InlineKeyboardButton[][] | undefined): InlineKeyboardMarkup {
        const buttons = this.langButtons(scope);
        return relabelButtons(current, buttons, buildLangsCardMarkup(buttons));
    }

    private async sendLangsCard(telegram: TelegramBotPlugin, state: WatchedSession): Promise<void> {
        try {
            const scope = this.stateScope(state);
            await this.deliverMessage(
                telegram,
                state,
                wellFormed(this.langsCardText(scope)),
                this.langsCardMarkup(scope),
                { priority: 'interactive' },
            );
        } catch (error) {
            this.log.debug('Durevcode langs card send failed:', errorText(error));
        }
    }

    private async editLangsCard(
        telegram: TelegramBotPlugin,
        state: WatchedSession,
        messageId: number | null,
        currentKeyboard?: InlineKeyboardButton[][],
    ): Promise<void> {
        if (messageId === null) return;
        try {
            const scope = this.stateScope(state);
            await this.interactiveEditMessageText(telegram, {
                chat_id: this.chatIdOf(state),
                message_id: messageId,
                text: wellFormed(this.langsCardText(scope)),
                parse_mode: 'HTML',
                reply_markup: this.relabeledLangsMarkup(scope, currentKeyboard),
            });
        } catch (error) {
            if (isMessageNotModifiedError(error)) return;
            if (isRateLimitError(error)) {
                this.absorbRateLimit('topic-edit', error, 'langs card', state.session.id);
                return;
            }
            this.log.debug('Durevcode langs card edit failed:', errorText(error));
        }
    }

    private async ensureWhisper(force = false): Promise<WhisperPlugin | null> {
        const existing = this.getPlugin<WhisperPlugin>(PLUGIN_NAMES.WHISPER);
        if (existing) return existing;
        const whisper = this.config.whisper;
        if ((!this.config.whisper?.enabled && !force) || !whisper?.modelPath) return null;
        if (this.whisperActivating) return this.whisperActivating;
        this.whisperActivating = (async () => {
            try {
                await this.registerPlugin(new WhisperPlugin());
                await this.activatePlugin(PLUGIN_NAMES.WHISPER, whisper);
                this.log.info('Durevcode whisper: plugin activated on demand (settings)');
            } catch (error) {
                this.log.debug('Durevcode whisper plugin activation failed:', errorText(error));
            } finally {
                this.whisperActivating = null;
            }
            return this.getPlugin<WhisperPlugin>(PLUGIN_NAMES.WHISPER) ?? null;
        })();
        return this.whisperActivating;
    }

    private async sendModeCard(
        telegram: TelegramBotPlugin,
        opencode: Partial<Pick<OpencodePlugin, 'listAgents'>> | null | undefined,
        state: WatchedSession,
    ): Promise<void> {
        const agents = await this.loadModeAgents(opencode);
        const text = this.modeCardText(state, agents);
        await this.safePriorityReply(telegram, state, text, this.modeMarkup(state.buildMode, this.stateScope(state)), 'interactive');
    }

    private modeCardText(state: WatchedSession, agents: { build: string; plan: string } | null): string {
        const en = this.lp(this.stateScope(state));
        const current = this.modeAgentName(agents, state.buildMode) || state.sessionAgent;
        return en.modeCardText({ build: state.buildMode, current, plain: this.settingBool('watchOnly', this.stateScope(state)) });
    }

    private async loadModeAgents(
        opencode: Partial<Pick<OpencodePlugin, 'listAgents'>> | null | undefined,
    ): Promise<{ build: string; plan: string } | null> {
        if (!opencode || typeof opencode.listAgents !== 'function') return null;
        try {
            const agents = await opencode.listAgents();
            if (agents.length === 0) return null;
            return pickModeAgents(agents);
        } catch (error) {
            this.log.debug('Durevcode agent list failed:', errorText(error));
            return null;
        }
    }

    private modeAgentName(agents: { build: string; plan: string } | null, build: boolean): string {
        if (!agents) return '';
        const id = build ? agents.build : agents.plan;
        return id || '';
    }

    private async applyRenderMode(
        telegram: TelegramBotPlugin,
        opencode: Partial<Pick<OpencodePlugin, 'listAgents' | 'setAgent'>> | null | undefined,
        query: CallbackQuery,
        state: WatchedSession,
        build: boolean,
    ): Promise<void> {
        const en = this.lp(this.stateScope(state));
        await this.ackCallback(telegram, query, 'mode');
        if (state.buildMode === build) return;
        const target = await this.loadModeAgents(opencode);
        const agentId = build ? target?.build : target?.plan;
        if (!opencode || typeof opencode.setAgent !== 'function' || !agentId) {
            await this.safePriorityReply(telegram, state, en.MODE_NO_AGENT_CONTROL);
            return;
        }
        let switched = false;
        try {
            switched = await opencode.setAgent(state.session.id, agentId);
        } catch (error) {
            this.log.debug('Durevcode mode switch failed:', errorText(error));
            await this.safePriorityReply(telegram, state, en.MODE_SWITCH_FAILED);
            return;
        }
        if (!switched) {
            await this.safePriorityReply(telegram, state, en.MODE_SWITCH_GONE);
            return;
        }
        state.buildMode = build;
        state.sessionAgent = agentId;
        state.modeSynced = true;
        this.savePersisted();
        await this.refreshModeCard(telegram, opencode, query, state, target);
        await this.safePriorityReply(
            telegram,
            state,
            en.modeSwitched(build, agentId),
        );
        if (!build) this.abandonLiveTool(state);
        if (state.contextMessageId !== null) await this.refreshContext(telegram, state);
        await this.syncStopKeyboard(telegram, state);
    }

    private async refreshModeCard(
        telegram: TelegramBotPlugin,
        opencode: Partial<Pick<OpencodePlugin, 'listAgents'>> | null | undefined,
        query: CallbackQuery,
        state: WatchedSession,
        loadedAgents?: { build: string; plan: string } | null,
    ): Promise<void> {
        const cardId = query.message?.message_id;
        if (typeof cardId !== 'number') return;
        const agents = loadedAgents !== undefined ? loadedAgents : await this.loadModeAgents(opencode);
        const text = this.modeCardText(state, agents);
        try {
            await this.interactiveEditMessageText(telegram, {
                chat_id: this.chatIdOf(state),
                message_id: cardId,
                text: wellFormed(text),
                parse_mode: 'HTML',
                reply_markup: this.modeMarkup(state.buildMode, this.stateScope(state)),
            });
        } catch (error) {
            if (isMessageGoneError(error)) {
                try {
                    await this.deliverMessage(telegram, state, text, this.modeMarkup(state.buildMode, this.stateScope(state)));
                } catch (resendError) {
                    this.log.debug('Durevcode mode card resend failed:', errorText(resendError));
                }
                return;
            }
            this.log.debug('Durevcode mode card edit failed:', errorText(error));
        }
    }

    private async applyModelSelection(
        telegram: TelegramBotPlugin,
        opencode: Pick<OpencodePlugin, 'setModel' | 'listModels'> & Partial<Pick<OpencodePlugin, 'getModelLimit'>>,
        query: CallbackQuery,
        state: WatchedSession,
        modelId: string | null,
        variant: string,
        providerID?: string,
        note?: (text?: string) => Promise<void>,
    ): Promise<void> {
        const notify = note ?? this.callbackNote(telegram, query, 'model', state);
        await this.switchSessionModel(telegram, opencode, state, modelId, variant, query.message?.message_id ?? null, notify, providerID);
    }

    private async switchSessionModel(
        telegram: TelegramBotPlugin,
        opencode: Pick<OpencodePlugin, 'setModel' | 'listModels'> & Partial<Pick<OpencodePlugin, 'getModelLimit'>>,
        state: WatchedSession,
        modelId: string | null,
        variant: string,
        cardMessageId: number | null,
        note: (text?: string) => Promise<void>,
        providerID?: string,
        renderCard = true,
    ): Promise<void> {
        const en = this.lp(this.stateScope(state));
        const currentRef = modelRef(state.session.model);
        if (modelId === null && !currentRef.id) {
            await note(en.NO_MODEL_YET);
            return;
        }
        let models: ModelApiInfo[];
        try {
            models = await this.listModelsCached(opencode);
        } catch (error) {
            this.log.debug('Durevcode model list failed:', errorText(error));
            await note();
            await this.safePriorityReply(telegram, state, en.COULD_NOT_LOAD_MODELS);
            return;
        }
        models = this.modelsForState(state, models);
        const wanted = modelId ?? currentRef.id;
        const picked = (providerID ? models.find((model) => model.id === wanted && model.providerID === providerID) : undefined)
            ?? models.find((model) => model.id === wanted);
        if (!picked || !picked.providerID) {
            await note(en.OUTDATED_ASK_AGAIN);
            return;
        }
        const currentVariant = modelVariant(state.session.model);
        if (modelId === null) {
            if (!modelVariantIds(picked).includes(variant)) {
                await note(en.EFFORT_NOT_OFFERED);
                return;
            }
            if (currentRef.variant === variant) {
                await note(en.ALREADY_SET);
                return;
            }
        }
        const nextVariant = modelId === null
            ? variant
            : this.preferredModelVariant(this.engineKindOf(state), picked, currentVariant);
        const nextModel = { id: picked.id, providerID: picked.providerID, ...(nextVariant ? { variant: nextVariant } : {}) };
        await note();
        if (currentRef.id === picked.id && currentVariant === nextVariant) {
            this.rememberStampState(state);
            return;
        }
        let switched = false;
        try {
            switched = await opencode.setModel(state.session.id, nextModel);
        } catch (error) {
            if (isRateLimitError(error)) {
                this.absorbRateLimit('model-switch', error, 'model switch', state.session.id);
                return;
            }
            this.log.debug('Durevcode model switch failed:', errorText(error));
            await this.safePriorityReply(telegram, state, en.MODEL_SWITCH_FAILED);
            return;
        }
        if (!switched) {
            await note();
            await this.safePriorityReply(telegram, state, en.OUTDATED_ASK_AGAIN);
            return;
        }
        state.session = { ...state.session, model: JSON.stringify(nextModel) };
        this.rememberStampState(state);
        this.savePersisted();
        if (modelId !== null) {
            state.limitChecked = false;
            state.limitRetryAt = 0;
        }
        state.modelCardPage = 0;
        if (renderCard) await this.editModelCard(telegram, state, models, cardMessageId);
        void (async () => {
            if (modelId !== null) {
                const getLimit = opencode.getModelLimit;
                if (typeof getLimit === 'function') {
                    await this.refreshContextLimit({ getModelLimit: (id: string) => getLimit.call(opencode, id) }, state);
                }
            }
            if (state.contextMessageId !== null) await this.refreshContext(telegram, state);
        })().catch((error) => {
            this.log.debug('Durevcode model context refresh failed:', errorText(error));
        });
        if (modelId === null && renderCard) {
            await this.safePriorityReply(telegram, state, en.effortSet(variant, picked.id));
        }
    }

    private chatId(): number {
        return this.config.durevcode.chatId;
    }

    private async ensureStopControl(telegram: TelegramBotPlugin, state: WatchedSession): Promise<void> {
        if (state.stopMessageId !== null || state.stopControlSending) return;
        if (state.finalized) return;
        if (Date.now() - state.stopControlAttemptAt < STOP_CONTROL_REPOST_MS) return;
        if (this.chatBackoffMs(this.chatIdOf(state)) > 0) return;
        state.stopControlAttemptAt = Date.now();
        state.stopControlSending = true;
        try {
            const text = this.renderStopControlText(state);
            state.stopMessageId = await this.deliverMessage(
                telegram,
                state,
                text,
                this.stopMarkup(state),
            );
            state.stopControlText = text;
            state.stopControlAt = Date.now();
            this.log.info(`Durevcode stop control posted (session=${state.session.id} msg=${state.stopMessageId}).`);
        } catch (error) {
            this.log.debug('Durevcode stop control failed:', errorText(error));
        } finally {
            state.stopControlSending = false;
        }
    }

    private renderStopControlText(state: WatchedSession): string {
        const en = this.lp(this.stateScope(state));
        return en.stopControlText(state.buildMode);
    }

    private async updateStopControlText(telegram: TelegramBotPlugin, state: WatchedSession): Promise<void> {
        if (state.stopMessageId === null) return;
        if (this.chatBackoffMs(this.chatIdOf(state)) > 0) return;
        if (Date.now() < state.stopControlAt + STOP_CONTROL_PACE_MS) return;
        const text = this.renderStopControlText(state);
        if (text === state.stopControlText) return;
        try {
            await telegram.editMessageText({
                chat_id: this.chatIdOf(state),
                message_id: state.stopMessageId,
                text: wellFormed(text),
                parse_mode: 'HTML',
                reply_markup: this.stopMarkup(state),
            });
            state.stopControlText = text;
            state.stopControlAt = Date.now();
            this.log.info(`Durevcode stop control updated (session=${state.session.id}).`);
        } catch (error) {
            if (isMessageNotModifiedError(error)) {
                state.stopControlText = text;
                return;
            }
            if (isMessageGoneError(error)) {
                this.clearStopControlState(state);
                this.log.info(`Durevcode stop control gone, will repost (session=${state.session.id}).`);
                return;
            }
            if (isRateLimitError(error)) {
                this.absorbRateLimit('topic-markup', error, 'stop control', state.session.id);
                return;
            }
            this.log.debug('Durevcode stop control update failed:', errorText(error));
        }
    }

    private async syncThinkingMessage(telegram: TelegramBotPlugin, state: WatchedSession): Promise<void> {
        if (state.liveTool) return;
        if (!state.thinkingActive && state.thinkingMessageId === null) return;
        if (state.thinkingMessageId === null) {
            await this.paintThinkingText(telegram, state, state.thinkingText);
            this.armThinkingType(state);
            return;
        }
        this.armThinkingType(state);
    }

    private async clearThinkingMessage(telegram: TelegramBotPlugin, state: WatchedSession): Promise<void> {
        const id = state.thinkingMessageId;
        const since = state.thinkingSince ?? Date.now();
        const text = state.thinkingText;
        state.thinkingMessageId = null;
        state.thinkingText = '';
        state.thinkingRendered = '';
        state.thinkingActive = false;
        state.thinkingSince = null;
        state.thinkingOrdinal = -1;
        state.thinkingStreamMessageId = null;
        state.thinkingTypedLen = 0;
        state.thinkingPaintChars = 0;
        state.thinkingDeltaAt = 0;
        state.thinkingTypeMs = THINKING_TYPE_PACE_MS;
        state.thinkingRateCps = THINKING_TYPE_SPEED_CPS;
        state.thinkingRateChars = 0;
        state.thinkingFolded = true;
        const pendingRender = this.thinkingRenderTimers.get(state.session.id);
        if (pendingRender) {
            clearTimeout(pendingRender);
            this.thinkingRenderTimers.delete(state.session.id);
        }
        this.thinkingEpoch.set(state.session.id, (this.thinkingEpoch.get(state.session.id) ?? 0) + 1);
        this.governor.refill('topic-edit');
        this.governor.refill('topic-markup');
        if (id === null) {
            if (text.trim()) await this.postUnpaintedThought(telegram, state, since, text);
            return;
        }
        await this.sendThought(telegram, state.session.id, id, since, text, 0);
    }

    private async postUnpaintedThought(
        telegram: TelegramBotPlugin,
        state: WatchedSession,
        since: number,
        text: string,
    ): Promise<void> {
        const scope = this.stateScope(state);
        const fullHtml = wellFormed(formatThoughtArchive(Date.now() - since, text, this.lp(scope).THOUGHT_LABEL));
        try {
            const messageId = await this.deliverMessage(telegram, state, fullHtml, undefined, { force: true });
            this.registerThoughtArchive(state.session.id, messageId, fullHtml, text);
            this.log.info(`Durevcode thought posted without a live bubble (session=${state.session.id}).`);
        } catch (error) {
            if (isBackoffGateSignal(error)) return;
            this.log.debug('Durevcode unpainted thought post failed:', errorText(error));
        }
    }

    private thoughtFoldMarkup(messageId: number, scope: string): { inline_keyboard: Array<Array<{ text: string; callback_data: string }>> } {
        const en = this.lp(scope);
        return {
            inline_keyboard: [
                [{
                    text: en.THOUGHT_FULL_TEXT_BUTTON,
                    callback_data: `thinkdoc:${messageId}`,
                }],
            ],
        };
    }

    private boundaryGap(minMs: number, jitterMs: number): Promise<void> {
        return new Promise((resolve) => {
            const timer = setTimeout(resolve, this.pressurePaced(minMs) + this.governor.uniform(jitterMs));
            timer.unref?.();
        });
    }

    private pressurePaced(ms: number): number {
        return Math.round(ms * (1 + this.governor.pressure()));
    }

    private async waitForIdlePainter(state: WatchedSession | null, timeoutMs = 2000): Promise<void> {
        const deadline = Date.now() + timeoutMs;
        for (let i = 0; state && state.thinkingPainting && i < 80 && Date.now() < deadline; i++) {
            await new Promise((resolve) => setTimeout(resolve, 50));
        }
    }

    private scheduleThoughtPaintRetry(
        key: string,
        state: WatchedSession | null,
        attempts: number,
        apply: () => Promise<boolean>,
        floorDelay = 0,
    ): void {
        const existing = this.thoughtPaintRetryTimers.get(key);
        if (existing) clearTimeout(existing);
        const delay = Math.max(
            1200,
            floorDelay,
            this.chatBackoffMs(state === null ? this.chatId() : this.chatIdOf(state)) + 800,
        ) + this.governor.uniform(300);
        const timer = setTimeout(() => {
            this.thoughtPaintRetryTimers.delete(key);
            if (attempts <= 0 || this.agentStopping) return;
            void this.waitForIdlePainter(state).then(async () => {
                if (this.agentStopping) return;
                const ok = await apply();
                if (!ok && attempts > 1) {
                    this.scheduleThoughtPaintRetry(key, state, attempts - 1, apply);
                }
            }).catch((error) => {
                this.log.debug('Durevcode thought paint retry failed:', errorText(error));
            });
        }, delay);
        timer.unref?.();
        this.thoughtPaintRetryTimers.set(key, timer);
    }

    private registerThoughtArchive(sessionId: string, messageId: number, fullHtml: string, fullText: string): void {
        const chatId = this.watched.get(sessionId)?.laneChatId ?? this.config.durevcode.chatId;
        const key = `${chatId}:${messageId}`;
        this.thoughtArchives.delete(key);
        this.thoughtArchives.set(key, { sessionId, fullHtml, fullText });
        this.evictOldestEntries(this.thoughtArchives, MAX_THOUGHT_ARCHIVES);
    }

    private scheduleThoughtRetry(run: () => void, delayMs: number): void {
        const timer = setTimeout(() => {
            this.thoughtRetryTimers.delete(timer);
            run();
        }, delayMs);
        timer.unref?.();
        this.thoughtRetryTimers.add(timer);
    }

    private async sendThought(
        telegram: TelegramBotPlugin,
        sessionId: string,
        messageId: number,
        since: number,
        text: string,
        attempt: number,
    ): Promise<void> {
        const markState = this.watched.get(sessionId);
        const scope = markState ? this.stateScope(markState) : '';
        const fullHtml = wellFormed(formatThoughtArchive(Date.now() - since, text, this.lp(scope).THOUGHT_LABEL));
        const markup = this.thoughtFoldMarkup(messageId, scope);
        const chatId = this.watched.get(sessionId)?.laneChatId ?? this.config.durevcode.chatId;
        try {
            await telegram.editMessageText({
                chat_id: chatId,
                message_id: messageId,
                text: fullHtml,
                parse_mode: 'HTML',
                reply_markup: markup,
            });
            this.registerThoughtArchive(sessionId, messageId, fullHtml, text);
            this.log.info(`Durevcode thought finalized (session=${sessionId} folded=true).`);
        } catch (error) {
            if (isMessageNotModifiedError(error)) {
                this.registerThoughtArchive(sessionId, messageId, fullHtml, text);
                this.log.info(`Durevcode thought finalized already (session=${sessionId} folded=true).`);
                return;
            }
            if (isMessageGoneError(error)) return;
            if (isRateLimitError(error)) {
                const waitSec = this.absorbRateLimit('topic-edit', error, 'thought', sessionId);
                if (attempt < 4) {
                    this.scheduleThoughtRetry(() => {
                        void this.sendThought(telegram, sessionId, messageId, since, text, attempt + 1);
                    }, waitSec * 1000 + 600 + this.governor.fullJitter(400, attempt, 1600));
                }
                return;
            }
            this.log.debug('Durevcode thought finalize failed:', errorText(error));
            if (attempt < 4) {
                this.scheduleThoughtRetry(() => {
                    void this.sendThought(telegram, sessionId, messageId, since, text, attempt + 1);
                }, Math.max(1800, this.chatBackoffMs(this.sessionChatId(sessionId)) + 800) + this.governor.fullJitter(600, attempt, 1800));
            }
        }
    }

    private async applyThoughtDoc(
        telegram: TelegramBotPlugin,
        query: CallbackQuery,
        messageId: number,
        dismiss: (text?: string) => Promise<void>,
    ): Promise<void> {
        const en = this.lp(this.queryScope(query));
        const chatId = query.message?.chat.id ?? this.chatId();
        const entry = messageId > 0 ? this.thoughtArchives.get(`${chatId}:${messageId}`) : undefined;
        const mid = query.message?.message_id;
        const live = entry ? null : mid !== undefined
            ? [...this.watched.values()].find((s) => s.thinkingMessageId === mid) ?? null
            : null;
        const fullText = entry ? entry.fullText : live ? live.thinkingText : '';
        if (!fullText) {
            await dismiss(en.OUTDATED_ASK_AGAIN);
            return;
        }
        if (this.chatBackoffMs(query.message?.chat.id ?? this.chatId()) > 0) {
            await dismiss(en.ACK_RATE_LIMITED);
            return;
        }
        const docKey = entry ? messageId : mid ?? 0;
        if (this.thoughtDocBusy.has(docKey)) {
            await dismiss(en.ACK_ON_ITS_WAY);
            return;
        }
        this.thoughtDocBusy.add(docKey);
        try {
            const chatId = this.watched.get(entry?.sessionId ?? live?.session.id ?? '')?.laneChatId ?? query.message?.chat.id ?? this.config.durevcode.chatId;
            const threadId = query.message?.message_thread_id ?? (live || (entry ? this.watched.get(entry.sessionId) : null))?.threadId ?? null;
            try {
                await telegram.sendDocument({
                    chat_id: chatId,
                    ...(threadId !== null && threadId !== undefined ? { message_thread_id: threadId } : {}),
                    disable_notification: true,
                    document: {
                        filename: `durevcode-thought-${entry ? messageId : live?.session.id ?? 'live'}-${Date.now()}.txt`,
                        source: Buffer.from(fullText, 'utf8'),
                    },
                });
                await dismiss();
            } catch (error) {
                if (isRateLimitError(error)) {
                    const waitSec = this.absorbRateLimit(
                        'thought-doc',
                        error,
                        'thought document',
                        entry?.sessionId ?? live?.session.id ?? 'unknown',
                    );
                    await dismiss(en.rateLimitedRetry(waitSec));
                    return;
                }
                this.log.debug('Durevcode thought document failed:', errorText(error));
                await dismiss(en.THOUGHT_DOC_FAILED);
                await this.sendThoughtTextFallback(telegram, chatId, threadId, fullText);
            }
        } finally {
            this.thoughtDocBusy.delete(docKey);
        }
    }

    private async sendThoughtTextFallback(
        telegram: TelegramBotPlugin,
        chatId: number,
        threadId: number | null | undefined,
        text: string,
    ): Promise<void> {
        const chunks: string[] = [];
        let rest = text;
        while (rest.length > 0) {
            let cut = Math.min(rest.length, THOUGHT_DOC_CHUNK_CHARS);
            if (cut < rest.length) {
                const nl = rest.lastIndexOf('\n', cut);
                if (nl > THOUGHT_DOC_CHUNK_CHARS - 800) cut = nl + 1;
            }
            chunks.push(rest.slice(0, cut));
            rest = rest.slice(cut);
        }
        if (chunks.length === 0) return;
        for (const chunk of chunks) {
            try {
                await telegram.sendMessage({
                    chat_id: chatId,
                    ...(threadId != null ? { message_thread_id: threadId } : {}),
                    text: chunk,
                    disable_notification: true,
                });
            } catch (error) {
                if (isRateLimitError(error)) this.absorbRateLimit('topic-send', error, 'thought text fallback', 'unknown');
                this.log.debug('Durevcode thought text fallback failed:', errorText(error));
                return;
            }
        }
    }

    private clearStopControlState(state: WatchedSession): void {
        state.stopMessageId = null;
        state.stopControlText = null;
        state.stopRetireRetryAt = 0;
        state.stopControlAttemptAt = 0;
    }

    private async discardStopControl(telegram: TelegramBotPlugin, state: WatchedSession): Promise<void> {
        if (state.stopMessageId === null) {
            this.clearStopControlState(state);
            return;
        }
        const controlId = state.stopMessageId;
        if (typeof telegram.deleteMessage === 'function') {
            try {
                await telegram.deleteMessage({
                    chat_id: this.chatIdOf(state),
                    message_id: controlId,
                });
                this.clearStopControlState(state);
                this.log.info(`Durevcode stop control deleted (session=${state.session.id} control=${controlId}).`);
                return;
            } catch (error) {
                if (isMessageNotModifiedError(error) || isMessageGoneError(error)) {
                    this.clearStopControlState(state);
                    this.log.info(`Durevcode stop control retired (session=${state.session.id} control=${controlId}).`);
                    return;
                }
                if (isRateLimitError(error)) {
                    const waitSec = this.absorbRateLimit('topic-markup', error, 'stop control retire', state.session.id);
                    state.stopRetireRetryAt = Date.now() + this.delayAfterRateLimit(waitSec, 300);
                    return;
                }
                this.log.debug('Durevcode stop control delete failed:', errorText(error));
                const retryMs = this.quietRetryDelay(STOP_RETIRE_FAIL_RETRY_MS, 400);
                state.stopRetireRetryAt = Date.now() + retryMs;
                this.log.debug(
                    `Durevcode stop control retire deferred (session=${state.session.id} control=${controlId} retryMs=${retryMs}).`,
                );
                return;
            }
        }
        try {
            await telegram.editMessageReplyMarkup({
                chat_id: this.chatIdOf(state),
                message_id: controlId,
                reply_markup: EMPTY_INLINE_MARKUP,
            });
            this.clearStopControlState(state);
            this.log.info(`Durevcode stop control retired (session=${state.session.id} control=${controlId}).`);
        } catch (error) {
            if (isMessageNotModifiedError(error)) {
                this.clearStopControlState(state);
                this.log.info(`Durevcode stop control retired (session=${state.session.id} control=${controlId}).`);
                return;
            }
            if (isRateLimitError(error)) {
                const waitSec = this.absorbRateLimit('topic-markup', error, 'stop control retire', state.session.id);
                state.stopRetireRetryAt = Date.now() + this.delayAfterRateLimit(waitSec, 300);
                return;
            }
            if (isMessageGoneError(error)) {
                this.clearStopControlState(state);
                this.log.debug(`Durevcode stop control retired on gone message (session=${state.session.id} control=${controlId}).`);
                return;
            }
            this.log.debug('Durevcode stop control retire failed:', errorText(error));
            const retryMs = this.quietRetryDelay(STOP_RETIRE_FAIL_RETRY_MS, 400);
            state.stopRetireRetryAt = Date.now() + retryMs;
            this.log.debug(
                `Durevcode stop control retire deferred (session=${state.session.id} control=${controlId} retryMs=${retryMs}).`,
            );
        }
    }

    private async syncStopKeyboard(telegram: TelegramBotPlugin, state: WatchedSession): Promise<void> {
        const want = this.wantStopButton(state);
        if (want) {
            await this.ensureStopControl(telegram, state);
            await this.updateStopControlText(telegram, state);
        } else if (state.stopMessageId !== null) {
            if (state.promptQueue.length > 0) return;
            if (Date.now() - state.lastPromptAt < STOP_DISPATCH_RECENCY_MS) {
                return;
            }
            if (state.stopRetireRetryAt > Date.now()) return;
            if (!state.finalized && !this.stopQuiet(state)) return;
            await this.discardStopControl(telegram, state);
        }
        if (state.contextMessageId === null) return;
        if (this.chatBackoffMs(this.chatIdOf(state)) > 0) return;
        if (want === state.stopButtonOn) return;
        if (!this.governor.canSpend('topic-markup')) return;
        try {
            await telegram.editMessageReplyMarkup({
                chat_id: this.chatIdOf(state),
                message_id: state.contextMessageId,
                reply_markup: want ? this.stopMarkup(state) : EMPTY_INLINE_MARKUP,
            });
            state.stopButtonOn = want;
            this.governor.spend('topic-markup');
            this.log.info(`Durevcode stop button ${want ? 'shown' : 'hidden'} (session=${state.session.id}).`);
        } catch (error) {
            if (isMessageNotModifiedError(error)) {
                state.stopButtonOn = want;
                this.governor.spend('topic-markup');
                return;
            }
            if (isRateLimitError(error)) {
                this.absorbRateLimit('topic-markup', error, 'stop button', state.session.id);
                return;
            }
            this.log.debug('Durevcode stop button sync failed:', errorText(error));
        }
    }

    private async stopSession(
        telegram: TelegramBotPlugin,
        opencode: Partial<Pick<OpencodePlugin, 'interruptSession'>>,
        state: WatchedSession,
    ): Promise<boolean> {
        if (state.stopping) return false;
        state.stopping = true;
        try {
            const now = Date.now();
            state.stoppedAt = now;
            state.stoppedByUser = true;
            state.turnComplete = false;
            state.turnFinishedAt = 0;
            state.turnPending = false;
            state.turnTextSeen = false;
            const queued = state.promptQueue.length;
            const confirming = state.confirming;
            const cliRun = state.cliRun;
            const sessionId = state.session.id;
            if (typeof opencode.interruptSession === 'function') {
                void opencode.interruptSession(sessionId).then(
                    (interrupted) => {
                        this.log.info(`Durevcode stopped session ${sessionId} (interrupt=${interrupted}).`);
                    },
                    (error) => {
                        this.log.debug('Durevcode interrupt failed:', errorText(error));
                    },
                );
            }
            if (cliRun) {
                try {
                    cliRun.kill('SIGTERM');
                } catch (error) {
                    this.log.debug('Durevcode CLI stop failed:', errorText(error));
                }
                if (state.cliRun === cliRun) state.cliRun = null;
            }
            if (queued > 0) this.clearPrompts(state, queued);
            this.promptLane.delete(state.session.id);
            if (confirming && state.confirming === confirming) state.confirming = null;
            state.pending = [];
            state.pendingKeys.clear();
            state.droppedEvents = 0;
            void this.finalizeLiveCard(telegram, state)
                .catch((error) => this.log.debug('Durevcode live card finalize failed:', errorText(error)));
            state.liveTool = null;
            state.liveCandidates.clear();
            state.pendingTodos = false;
            this.resetPromptLane(state);
            state.lastText = '';
            state.toolCalls = 0;
            state.lastEventAt = 0;
            state.lastPromptAt = Date.now();
            state.finalizedAt = 0;
            this.savePersisted();
            const bounded = (call: Promise<void>): Promise<void> => Promise.race([
                call,
                new Promise<void>((resolve) => {
                    const timer = setTimeout(resolve, 3000);
                    timer.unref?.();
                }),
            ]);
            await bounded(this.disarmSessionQuestions(telegram, state));
            await bounded(this.clearThinkingMessage(telegram, state));
            await this.boundaryGap(400, 500);
            await bounded(this.syncStopKeyboard(telegram, state));
            await bounded(this.stoppedNotice(telegram, state, now));
            return true;
        } finally {
            state.stopping = false;
        }
    }

    private async disarmReplyKeyboards(
        telegram: TelegramBotPlugin,
        messageIds: number[],
        label: string,
        sessionId: string,
        targetChatId?: number,
    ): Promise<boolean> {
        if (messageIds.length === 0) return true;
        const chatId = targetChatId ?? this.watched.get(sessionId)?.laneChatId ?? this.config.durevcode.chatId;
        if (this.chatBackoffMs(chatId) > 0) return false;
        let settled = true;
        for (const messageId of messageIds) {
            try {
                await telegram.editMessageReplyMarkup({
                    chat_id: chatId,
                    message_id: messageId,
                    reply_markup: EMPTY_INLINE_MARKUP,
                });
            } catch (error) {
                if (isRateLimitError(error)) {
                    this.absorbRateLimit('topic-markup', error, label, sessionId);
                    return false;
                }
                if (!isMessageNotModifiedError(error) && !isMessageGoneError(error)) {
                    settled = false;
                    this.log.debug(`Durevcode ${label} failed:`, errorText(error));
                }
            }
        }
        return settled;
    }

    private permissionReminderMs(): number {
        const raw = Number(process.env.DUREVCODE_PERMISSION_REMINDER_MS);
        return Number.isFinite(raw) && raw >= 0 ? raw : 180000;
    }

    private async pollPermissions(
        telegram: TelegramBotPlugin,
        opencode: Pick<OpencodePlugin, 'listPermissions' | 'replyPermission'>,
        state: WatchedSession,
    ): Promise<void> {
        const en = this.lp(this.stateScope(state));
        state.permTick = 0;
        let current: PermissionRequest[];
        try {
            current = await opencode.listPermissions(state.session.id);
        } catch (error) {
            this.log.debug('Durevcode permissions read failed:', errorText(error));
            return;
        }
        const alive = new Set<string>();
        const seen = state.permSeenAt ?? (state.permSeenAt = {});
        const reminded = state.permReminded ?? (state.permReminded = new Set<string>());
        const reminderMs = this.permissionReminderMs();
        const now = Date.now();
        for (const request of current) {
            alive.add(request.id);
            if (!state.knownPerms.includes(request.id)) seen[request.id] = now;
            if (state.knownPerms.includes(request.id)) {
                const firstSeen = seen[request.id] ?? now;
                seen[request.id] = firstSeen;
                if (reminderMs > 0 && now - firstSeen >= reminderMs && !reminded.has(request.id)) {
                    reminded.add(request.id);
                    const lines = [en.PERMISSION_REMINDER_TITLE, `<b>${escapeHtml(request.action)}</b>`];
                    if (request.resources.length > 0) {
                        lines.push(`<code>${escapeHtml(truncate(request.resources.join('\n'), 500))}</code>`);
                    }
                    if (request.message) {
                        lines.push(escapeHtml(truncate(request.message, 200)));
                    }
                    try {
                        const sentId = await this.deliverMessage(
                            telegram,
                            state,
                            lines.join('\n'),
                            this.permKeyboard(request.id, this.stateScope(state)),
                        );
                        this.permReplies.set(sentId, { sessionId: state.session.id, permId: request.id });
                    } catch (error) {
                        this.log.debug('Durevcode permission reminder failed:', errorText(error));
                    }
                }
                continue;
            }
            if (!state.buildMode && isFileModifyingTool(request.action)) {
                try {
                    await opencode.replyPermission(state.session.id, request.id, 'reject');
                    state.knownPerms.push(request.id);
                } catch (error) {
                    this.log.debug('Durevcode plain-mode deny failed, will retry:', errorText(error));
                }
                continue;
            }
            const lines = [en.PERMISSION_NEEDED_TITLE, `<b>${escapeHtml(request.action)}</b>`];
            if (request.resources.length > 0) {
                lines.push(`<code>${escapeHtml(truncate(request.resources.join('\n'), 500))}</code>`);
            }
            if (request.message) {
                lines.push(escapeHtml(truncate(request.message, 200)));
            }
            try {
                const sentId = await this.deliverMessage(
                    telegram,
                    state,
                    lines.join('\n'),
                    this.permKeyboard(request.id, this.stateScope(state)),
                );
                state.knownPerms.push(request.id);
                seen[request.id] = now;
                this.permReplies.set(sentId, { sessionId: state.session.id, permId: request.id });
            } catch (error) {
                this.log.debug('Durevcode permission notice failed, will retry:', errorText(error));
            }
        }
        state.knownPerms = state.knownPerms.filter((id) => alive.has(id));
        for (const id of Object.keys(seen)) {
            if (!alive.has(id)) {
                delete seen[id];
                reminded.delete(id);
            }
        }
        const deadPermMsgIds: number[] = [];
        for (const [messageId, ref] of this.permReplies) {
            if (ref.sessionId === state.session.id && !alive.has(ref.permId)) deadPermMsgIds.push(messageId);
        }
        if (await this.disarmReplyKeyboards(telegram, deadPermMsgIds, 'permission disarm', state.session.id)) {
            for (const messageId of deadPermMsgIds) this.permReplies.delete(messageId);
        }
    }

    private permKeyboard(permId: string, scope: string): InlineKeyboardMarkup {
        const order: PermissionDecision[] = ['always', 'once', 'reject'];
        const en = this.lp(scope);
        return {
            inline_keyboard: [order.map((decision) => ({
                text: `${en.PERMISSION_DECISION_ICONS[decision]} ${en.PERMISSION_DECISION_LABELS[decision]}`,
                callback_data: `p${permId}:${decision}`,
            }))],
        };
    }

    private async answerPermission(
        telegram: TelegramBotPlugin,
        opencode: Pick<OpencodePlugin, 'replyPermission'>,
        state: WatchedSession,
        permId: string,
        replyTo: number,
        decision: PermissionDecision,
    ): Promise<void> {
        const en = this.lp(this.stateScope(state));
        const permKey = `perm:${state.session.id}:${permId}`;
        if (this.resolvingQuestions.has(permKey)) return;
        this.resolvingQuestions.add(permKey);
        try {
            try {
                const resolved = await opencode.replyPermission(state.session.id, permId, decision);
                this.permReplies.delete(replyTo);
                if (this.chatBackoffMs(this.chatIdOf(state)) <= 0) {
                    try {
                        await telegram.editMessageReplyMarkup({
                            chat_id: this.chatIdOf(state),
                            message_id: replyTo,
                            reply_markup: EMPTY_INLINE_MARKUP,
                        });
                    } catch (error) {
                        if (isRateLimitError(error)) {
                            this.absorbRateLimit('topic-markup', error, 'permission cleanup', state.session.id);
                        } else {
                            this.log.debug('Durevcode permission keyboard cleanup failed:', errorText(error));
                        }
                    }
                }
                state.knownPerms = state.knownPerms.filter((id) => id !== permId);
                await this.safeReply(telegram, state, resolved ? en.permissionDecisionText(decision) : en.ALREADY_RESOLVED);
            } catch (error) {
                if (isRateLimitError(error)) {
                    this.absorbRateLimit('topic-send', error, 'permission', state.session.id);
                    return;
                }
                this.log.warn('Durevcode permission reply failed:', errorText(error));
                await this.safeReply(telegram, state, en.DECISION_SEND_FAILED);
            }
        } finally {
            this.resolvingQuestions.delete(permKey);
        }
    }

    private questKeyboard(ctx: QuestionPick, scope: string): InlineKeyboardMarkup {
        const en = this.lp(scope);
        const rows: InlineKeyboardMarkup['inline_keyboard'] = [];
        ctx.questions.forEach((item, qIdx) => {
            item.options.forEach((option, oIdx) => {
                const picked = (ctx.picks[qIdx] || []).includes(option.label);
                rows.push([{ text: `${picked ? `${EMOJI.check} ` : ''}${truncate(option.label, 60)}`, callback_data: `q${ctx.token}:${qIdx}:${oIdx}` }]);
            });
        });
        if (questionDoneRow(ctx.questions)) {
            const answered = ctx.picks.filter((picked) => picked.length > 0).length;
            rows.push([{
                text: ctx.questions.length > 1 ? en.questDoneLabel(answered, ctx.questions.length) : en.QUEST_DONE,
                callback_data: `q${ctx.token}:done`,
            }]);
        }
        return { inline_keyboard: rows };
    }

    private async pollQuestions(
        telegram: TelegramBotPlugin,
        opencode: Pick<OpencodePlugin, 'listQuestions'>,
        state: WatchedSession,
    ): Promise<void> {
        state.questTick = (state.questTick + 1) % 3;
        if (state.questTick !== 0) return;
        let current: QuestionRequest[];
        try {
            current = await opencode.listQuestions(state.session.id);
        } catch (error) {
            this.log.debug('Durevcode questions read failed:', errorText(error));
            return;
        }
        const alive = new Set<string>();
        for (const request of current) {
            if (request.questions.length === 0) continue;
            alive.add(request.id);
            if (state.knownQuestions.includes(request.id)) continue;
            const draft = this.nativeQuestionsOn() ? this.questionPollDraft(request) : null;
            const finToken = String((this.questSeq += 1));
            const attribution = this.timelineAttribution(state, Date.now());
            const authorUid = state.turnUserId > 0 ? state.turnUserId : (attribution.uid ?? 0);
            let sentId = 0;
            let pollId: string | null = null;
            try {
                if (draft) {
                    const sent = await this.sendQuestionPoll(telegram, state, draft, finToken);
                    sentId = sent.msgId;
                    pollId = sent.pollId;
                    if (!pollId) this.log.debug('Durevcode question poll returned no poll id (session=' + state.session.id + ').');
                } else {
                    const token = finToken;
                    const ctx: QuestionPick = {
                        sessionId: state.session.id,
                        reqId: request.id,
                        questions: request.questions,
                        picks: request.questions.map(() => []),
                        msgId: 0,
                        token,
                        ...(authorUid > 0 ? { authorUid } : {}),
                    };
                    sentId = await this.deliverMessage(telegram, state, formatQuestion(request), this.questKeyboard(ctx, this.stateScope(state)));
                    ctx.msgId = sentId;
                    this.questPicks.set(token, ctx);
                }
            } catch (error) {
                if (isRateLimitError(error)) {
                    this.absorbRateLimit('topic-send', error, 'question poll', state.session.id);
                    return;
                }
                this.log.debug('Durevcode question notice failed, will retry:', errorText(error));
                continue;
            }
            state.knownQuestions.push(request.id);
            this.questReplies.set(sentId, {
                sessionId: state.session.id,
                reqId: request.id,
                questions: request.questions,
                ...(draft && pollId ? { pollId } : {}),
                ...(authorUid > 0 ? { authorUid } : {}),
            });
            if (draft && pollId) {
                this.questPolls.set(pollId, {
                    sessionId: state.session.id,
                    reqId: request.id,
                    msgId: sentId,
                    questions: request.questions,
                    labels: draft.labels,
                    finToken,
                    voters: new Map(),
                    ...(this.config.durevcode.allowedUsers.length > 0 ? { votersTracked: true } : {}),
                    ...(authorUid > 0 ? { authorUid } : {}),
                });
            }
            const staleQuestionIds: number[] = [];
            for (const [msgId, ref] of this.questReplies) {
                if (ref.sessionId === state.session.id && ref.reqId === request.id && msgId !== sentId) staleQuestionIds.push(msgId);
            }
            for (const msgId of staleQuestionIds) {
                for (const [pickToken, pickCtx] of this.questPicks) {
                    if (pickCtx.sessionId === state.session.id && pickCtx.reqId === request.id && pickCtx.msgId === msgId) this.questPicks.delete(pickToken);
                }
            }
            if (staleQuestionIds.length > 0) {
                const split = this.splitQuestionMsgIds(staleQuestionIds);
                for (const poll of split.polls) await this.stopPollQuiet(telegram, state, poll.msgId, poll.pollId);
                for (const poll of split.polls) this.questReplies.delete(poll.msgId);
                if (await this.disarmReplyKeyboards(telegram, split.cards, 'stale question replace', state.session.id)) {
                    for (const msgId of split.cards) this.questReplies.delete(msgId);
                } else if (split.cards.length > 0) {
                    this.scheduleStaleQuestionDisarm(telegram, state, split.cards, 0);
                }
            }
        }
        state.knownQuestions = state.knownQuestions.filter((id) => alive.has(id));
        const deadQuestionMsgIds: number[] = [];
        const deadReqIds = new Set<string>();
        for (const [messageId, ref] of this.questReplies) {
            if (ref.sessionId === state.session.id && !alive.has(ref.reqId)) {
                deadQuestionMsgIds.push(messageId);
                deadReqIds.add(ref.reqId);
            }
        }
        if (deadQuestionMsgIds.length > 0) {
            const split = this.splitQuestionMsgIds(deadQuestionMsgIds);
            for (const poll of split.polls) await this.stopPollQuiet(telegram, state, poll.msgId, poll.pollId);
            for (const poll of split.polls) this.questReplies.delete(poll.msgId);
            if (await this.disarmReplyKeyboards(telegram, split.cards, 'question disarm', state.session.id)) {
                for (const messageId of split.cards) this.questReplies.delete(messageId);
            }
            for (const reqId of deadReqIds) this.dropQuestionRefs(state.session.id, reqId);
        }
    }

    private nativeQuestionsOn(): boolean {
        return this.config.durevcode.nativeQuestions === true;
    }

    private questionPollDraft(request: QuestionRequest): { question: string; labels: string[]; multiple: boolean } | null {
        if (request.questions.length !== 1) return null;
        const item = request.questions[0];
        const question = truncate(`${item.header ? `${item.header}: ` : ''}${item.question}`.trim(), POLL_QUESTION_CHARS);
        if (!question) return null;
        const labels: string[] = [];
        for (const option of item.options) {
            const label = truncate(option.label, POLL_OPTION_CHARS);
            if (label && !labels.includes(label)) labels.push(label);
        }
        if (labels.length < POLL_OPTIONS_MIN || labels.length > POLL_OPTIONS_MAX) return null;
        return { question, labels, multiple: item.multiple === true };
    }

    private async sendQuestionPoll(
        telegram: TelegramBotPlugin,
        state: WatchedSession,
        draft: { question: string; labels: string[]; multiple: boolean },
        finToken: string,
    ): Promise<{ msgId: number; pollId: string | null }> {
        const en = this.lp(this.stateScope(state));
        const message = await telegram.sendPoll({
            chat_id: this.chatIdOf(state),
            ...(this.isForumLane(state) && state.threadId !== null ? { message_thread_id: state.threadId } : {}),
            question: draft.question,
            options: draft.labels,
            type: 'regular',
            is_anonymous: true,
            ...(draft.multiple ? { allows_multiple_answers: true } : {}),
            reply_markup: {
                inline_keyboard: [[{ text: en.POLL_FINISH_BUTTON, callback_data: `pollfin:${finToken}` }]],
            },
            disable_notification: true,
        });
        const pollId = (message as unknown as { poll?: { id?: string } }).poll?.id ?? null;
        return { msgId: message.message_id, pollId };
    }

    private splitQuestionMsgIds(messageIds: number[]): { cards: number[]; polls: Array<{ msgId: number; pollId: string }> } {
        const cards: number[] = [];
        const polls: Array<{ msgId: number; pollId: string }> = [];
        for (const msgId of messageIds) {
            const pollId = this.questReplies.get(msgId)?.pollId;
            if (pollId) polls.push({ msgId, pollId });
            else cards.push(msgId);
        }
        return { cards, polls };
    }

    private async stopPollQuiet(telegram: TelegramBotPlugin, state: WatchedSession, msgId: number, pollId: string): Promise<void> {
        const known = this.questPolls.get(pollId);
        this.questPolls.delete(pollId);
        if (known?.closed) return;
        try {
            await telegram.stopPoll({ chat_id: this.chatIdOf(state), message_id: msgId });
        } catch (error) {
            this.log.debug('Durevcode poll stop failed:', errorText(error));
        }
    }

    private handlePollCount(poll: { id: string; options?: Array<{ voter_count?: number }> }): void {
        const tracked = this.questPolls.get(poll.id);
        if (!tracked || tracked.closed) return;
        const counts = (poll.options ?? []).map((option) => (typeof option.voter_count === 'number' && option.voter_count > 0 ? option.voter_count : 0));
        if (counts.length > 0) tracked.votes = counts;
    }

    private async handlePollAnswer(answer: PollAnswer): Promise<void> {
        const tracked = this.questPolls.get(answer.poll_id);
        if (!tracked || tracked.closed) return;
        const allowed = this.config.durevcode.allowedUsers;
        if (allowed.length === 0 && !tracked.votersTracked) return;
        const userId = answer.user?.id;
        if (typeof userId !== 'number' || userId <= 0) return;
        if (allowed.length > 0) {
            if (!allowed.includes(userId)) return;
        } else {
            const telegram = this.getPlugin<TelegramBotPlugin>(PLUGIN_NAMES.TELEGRAM);
            if (!telegram || !(await this.isUserPermitted(telegram, userId))) return;
        }
        const voters = tracked.voters ?? (tracked.voters = new Map());
        if (this.config.durevcode.allowedUsers.length > 0) tracked.votersTracked = true;
        if (answer.option_ids.length === 0) {
            voters.delete(userId);
        } else if (!voters.has(userId) && voters.size >= POLL_VOTERS_CAP) {
            tracked.votersTracked = false;
            voters.clear();
            this.log.warn(`Durevcode poll ${answer.poll_id} exceeded ${POLL_VOTERS_CAP} tracked voters; using aggregate counts.`);
        } else {
            voters.set(userId, answer.option_ids.filter((id) => Number.isInteger(id) && id >= 0 && id < POLL_OPTIONS_MAX));
        }
        this.savePersistedCoalesced();
    }

    private pollVoteLabels(tracked: PollRef, options?: Array<{ voter_count?: number }>): string[] {
        const voterCounts = tracked.votersTracked
            ? tracked.labels.map((_label, idx) =>
                [...(tracked.voters ?? new Map<number, number[]>()).values()].filter((ids) => ids.includes(idx)).length)
            : null;
        const source = voterCounts ?? (options && options.length > 0
            ? options.map((option) => (typeof option.voter_count === 'number' && option.voter_count > 0 ? option.voter_count : 0))
            : (tracked.votes ?? []).map((count) => (count > 0 ? count : 0)));
        const voted = source
            .map((count, idx) => ({ idx, count }))
            .filter((entry) => entry.count > 0 && typeof tracked.labels[entry.idx] === 'string' && tracked.labels[entry.idx].length > 0);
        if (voted.length === 0) return [];
        if (tracked.questions[0]?.multiple === true) return voted.map((entry) => tracked.labels[entry.idx]);
        const sorted = [...voted].sort((a, b) => b.count - a.count || a.idx - b.idx);
        if (sorted.length > 1 && sorted[0].count === sorted[1].count) {
            return [voted.map((entry) => `${tracked.labels[entry.idx]} (${entry.count})`).join(', ')];
        }
        return [tracked.labels[sorted[0].idx]];
    }

    private async finishPoll(
        telegram: TelegramBotPlugin,
        opencode: Pick<OpencodePlugin, 'replyQuestion'>,
        query: CallbackQuery,
        token: string,
        dismiss: (text?: string) => Promise<void>,
    ): Promise<void> {
        const en = this.lp(this.queryScope(query));
        const found = [...this.questPolls.entries()].find(([, ref]) => ref.finToken === token);
        if (!found) {
            await dismiss(en.OUTDATED_ASK_AGAIN);
            return;
        }
        const [pollId, tracked] = found;
        if (tracked.closed) {
            this.questPolls.delete(pollId);
            await dismiss(en.OUTDATED_ASK_AGAIN);
            return;
        }
        const state = this.watched.get(tracked.sessionId);
        if (!state) {
            this.questPolls.delete(pollId);
            await dismiss();
            return;
        }
        if (tracked.authorUid && tracked.authorUid > 0 && query.from?.id !== tracked.authorUid) {
            if (!(await this.isForumAdmin(telegram, query.from?.id))) {
                await dismiss(en.POLL_AUTHOR_ONLY);
                return;
            }
        }
        if (this.resolvingQuestions.has(tracked.reqId)) {
            await dismiss();
            return;
        }
        await dismiss();
        let finalOptions: Array<{ voter_count?: number }> | undefined;
        try {
            const stopped = await telegram.stopPoll({ chat_id: this.chatIdOf(state), message_id: tracked.msgId });
            finalOptions = (stopped as unknown as { options?: Array<{ voter_count?: number }> }).options;
        } catch (error) {
            if (isRateLimitError(error)) {
                const waitSec = this.absorbRateLimit('topic-edit', error, 'question poll', tracked.sessionId);
                await dismiss(en.rateLimitedRetry(waitSec));
                return;
            }
            this.log.debug('Durevcode poll finish failed:', errorText(error));
            return;
        }
        tracked.closed = true;
        const labels = this.pollVoteLabels(tracked, finalOptions);
        const liveRef = this.questReplies.get(tracked.msgId);
        const questions = liveRef && liveRef.reqId === tracked.reqId ? liveRef.questions : tracked.questions;
        const ref = { sessionId: tracked.sessionId, reqId: tracked.reqId, questions, pollId };
        if (labels.length === 0) {
            if ((tracked.restarts ?? 0) < POLL_RESTART_LIMIT
                && await this.repostQuestionPoll(telegram, state, pollId, tracked)) {
                return;
            }
            await this.resolveQuestion(telegram, opencode, state, ref, [[en.POLL_NO_VOTES]]);
            return;
        }
        await this.resolveQuestion(telegram, opencode, state, ref, [labels]);
    }

    private async repostQuestionPoll(
        telegram: TelegramBotPlugin,
        state: WatchedSession,
        pollId: string,
        tracked: PollRef,
    ): Promise<boolean> {
        const en = this.lp(this.stateScope(state));
        const item = tracked.questions[0];
        const question = truncate(
            `${item?.header ? `${item.header}: ` : ''}${item?.question ?? ''}`.trim(),
            POLL_QUESTION_CHARS,
        );
        if (!question || tracked.labels.length < POLL_OPTIONS_MIN) return false;
        const finToken = String((this.questSeq += 1));
        let sent: { msgId: number; pollId: string | null };
        try {
            sent = await this.sendQuestionPoll(telegram, state, {
                question,
                labels: tracked.labels,
                multiple: item?.multiple === true,
            }, finToken);
        } catch (error) {
            if (isRateLimitError(error)) {
                this.absorbRateLimit('topic-send', error, 'question poll', state.session.id);
            } else {
                this.log.debug('Durevcode poll repost failed:', errorText(error));
            }
            return false;
        }
        if (!sent.pollId) return false;
        this.questPolls.delete(pollId);
        this.questReplies.delete(tracked.msgId);
        this.questPolls.set(sent.pollId, {
            ...tracked,
            msgId: sent.msgId,
            finToken,
            votes: undefined,
            voters: new Map(),
            closed: false,
            restarts: (tracked.restarts ?? 0) + 1,
        });
        this.questReplies.set(sent.msgId, {
            sessionId: tracked.sessionId,
            reqId: tracked.reqId,
            questions: tracked.questions,
            pollId: sent.pollId,
            ...(tracked.authorUid ? { authorUid: tracked.authorUid } : {}),
        });
        this.savePersistedCoalesced();
        await this.safeReply(telegram, state, en.POLL_RESTARTED);
        return true;
    }

    private scheduleStaleQuestionDisarm(
        telegram: TelegramBotPlugin,
        state: WatchedSession,
        messageIds: number[],
        attempt: number,
        targetChatId = this.chatIdOf(state),
    ): void {
        if (messageIds.length === 0 || attempt >= QUESTION_DISARM_RETRIES) return;
        const timer = setTimeout(() => {
            void this.settleStaleQuestionDisarm(telegram, state, messageIds, attempt + 1, targetChatId)
                .catch((error) => this.log.debug('Durevcode stale question disarm failed:', errorText(error)));
        }, QUESTION_DISARM_RETRY_MS);
        timer.unref?.();
    }

    private async settleStaleQuestionDisarm(
        telegram: TelegramBotPlugin,
        state: WatchedSession,
        messageIds: number[],
        attempt: number,
        targetChatId: number,
    ): Promise<void> {
        if (this.watched.get(state.session.id) !== state) return;
        const freshIds = messageIds.filter((msgId) => this.questReplies.has(msgId));
        if (freshIds.length === 0) return;
        if (!(await this.disarmReplyKeyboards(telegram, freshIds, 'stale question replace', state.session.id, targetChatId))) {
            this.scheduleStaleQuestionDisarm(telegram, state, freshIds, attempt, targetChatId);
            return;
        }
        for (const msgId of freshIds) this.questReplies.delete(msgId);
    }

    private dropQuestionRefs(sessionId: string, reqId: string): void {
        for (const [token, ctx] of this.questPicks) {
            if (ctx.sessionId === sessionId && ctx.reqId === reqId) this.questPicks.delete(token);
        }
        for (const [messageId, ref] of this.questReplies) {
            if (ref.sessionId === sessionId && ref.reqId === reqId) {
                if (ref.pollId) this.questPolls.delete(ref.pollId);
                this.questReplies.delete(messageId);
            }
        }
    }

    private async disarmSessionQuestions(telegram: TelegramBotPlugin, state: WatchedSession): Promise<void> {
        const sessionId = state.session.id;
        const msgIds: number[] = [];
        for (const [messageId, ref] of this.questReplies) {
            if (ref.sessionId === sessionId) msgIds.push(messageId);
        }
        if (msgIds.length === 0 && state.knownQuestions.length === 0 && this.questPicks.size === 0) return;
        state.knownQuestions = [];
        const split = this.splitQuestionMsgIds(msgIds);
        for (const poll of split.polls) await this.stopPollQuiet(telegram, state, poll.msgId, poll.pollId);
        for (const poll of split.polls) this.questReplies.delete(poll.msgId);
        if (await this.disarmReplyKeyboards(telegram, split.cards, 'question disarm', state.session.id)) {
            this.dropSessionQuestionRefs(sessionId);
        }
    }

    private dropSessionQuestionRefs(sessionId: string): void {
        for (const [messageId, ref] of this.questReplies) {
            if (ref.sessionId === sessionId) {
                if (ref.pollId) this.questPolls.delete(ref.pollId);
                this.questReplies.delete(messageId);
            }
        }
        for (const [token, ctx] of this.questPicks) {
            if (ctx.sessionId === sessionId) this.questPicks.delete(token);
        }
    }

    private async resolveQuestion(
        telegram: TelegramBotPlugin,
        opencode: Pick<OpencodePlugin, 'replyQuestion'>,
        state: WatchedSession,
        ref: QuestionReply,
        answers: string[][],
    ): Promise<void> {
        const en = this.lp(this.stateScope(state));
        if (this.resolvingQuestions.has(ref.reqId)) return;
        this.resolvingQuestions.add(ref.reqId);
        const reply = (): Promise<boolean> => opencode.replyQuestion(state.session.id, ref.reqId, answers);
        const failOut = async (error: unknown): Promise<void> => {
            this.log.debug('Durevcode question reply failed:', errorText(error));
            await this.safeReply(telegram, state, en.ANSWER_SEND_FAILED);
            this.resolvingQuestions.delete(ref.reqId);
        };
        let resolved: boolean;
        try {
            resolved = await reply();
        } catch (error) {
            if (isRateLimitError(error)) {
                this.absorbRateLimit('topic-send', error, 'question', state.session.id);
                this.resolvingQuestions.delete(ref.reqId);
                return;
            }
            if (!isUpstreamServerError(error)) {
                await failOut(error);
                return;
            }
            await this.boundaryGap(400, 500);
            try {
                resolved = await reply();
            } catch (retryError) {
                await failOut(retryError);
                return;
            }
        }
        state.knownQuestions = state.knownQuestions.filter((id) => id !== ref.reqId);
        const request: QuestionRequest = { id: ref.reqId, sessionID: state.session.id, questions: ref.questions };
        let questMsgId: number | null = null;
        let questPollId: string | null = null;
        for (const [messageId, live] of this.questReplies) {
            if (live.sessionId === state.session.id && live.reqId === ref.reqId) {
                questMsgId = messageId;
                questPollId = live.pollId ?? null;
                break;
            }
        }
        if (!resolved) {
            this.log.debug(`Durevcode question gone on server (session=${state.session.id} req=${ref.reqId}).`);
            const deadMsgIds: number[] = [];
            for (const [messageId, live] of this.questReplies) {
                if (live.sessionId === state.session.id && live.reqId === ref.reqId) deadMsgIds.push(messageId);
            }
            const split = this.splitQuestionMsgIds(deadMsgIds);
            for (const poll of split.polls) await this.stopPollQuiet(telegram, state, poll.msgId, poll.pollId);
            for (const poll of split.polls) this.questReplies.delete(poll.msgId);
            if (await this.disarmReplyKeyboards(telegram, split.cards, 'question disarm', state.session.id)) {
                for (const messageId of split.cards) this.questReplies.delete(messageId);
            }
            this.dropQuestionRefs(state.session.id, ref.reqId);
            this.resolvingQuestions.delete(ref.reqId);
            return;
        }
        const text = formatQuestionResolved(request, answers);
        if (questPollId && questMsgId !== null) {
            await this.stopPollQuiet(telegram, state, questMsgId, questPollId);
            await this.safeReply(telegram, state, text);
            this.dropQuestionRefs(state.session.id, ref.reqId);
            this.resolvingQuestions.delete(ref.reqId);
            return;
        }
        const settled = await this.editQuestionMessage(telegram, state, request, text, true);
        if (settled) this.dropQuestionRefs(state.session.id, ref.reqId);
        this.resolvingQuestions.delete(ref.reqId);
    }

    private async editQuestionMessage(
        telegram: TelegramBotPlugin,
        state: WatchedSession,
        request: QuestionRequest,
        text: string,
        resolved = true,
    ): Promise<boolean> {
        let msgId: number | null = null;
        for (const [messageId, ref] of this.questReplies) {
            if (ref.sessionId === request.sessionID && ref.reqId === request.id) {
                msgId = messageId;
                break;
            }
        }
        if (msgId === null) {
            if (!resolved) return true;
            await this.safeReply(telegram, state, text);
            return true;
        }
        if (this.chatBackoffMs(this.chatIdOf(state)) > 0) return false;
        try {
            await telegram.editMessageText({
                chat_id: this.chatIdOf(state),
                message_id: msgId,
                text: wellFormed(text),
                parse_mode: 'HTML',
                reply_markup: EMPTY_INLINE_MARKUP,
            });
            return true;
        } catch (error) {
            if (isMessageNotModifiedError(error) || isMessageGoneError(error)) return true;
            if (isRateLimitError(error)) {
                this.absorbRateLimit('topic-edit', error, 'question resolve', request.sessionID);
                return false;
            }
            this.log.debug('Durevcode question resolve edit failed:', errorText(error));
            if (!resolved) return true;
            await this.safeReply(telegram, state, text);
            return false;
        }
    }

    private async reportStepFailure(
        telegram: TelegramBotPlugin,
        state: WatchedSession,
        finish: string,
    ): Promise<void> {
        const en = this.lp(this.stateScope(state));
        if (state.finalized) return;
        state.lastStepErrorAt = Date.now();
        const text = stepFinishText(finish);
        this.log.warn(`Durevcode step failed (session=${state.session.id}): ${text}`);
        if (Date.now() - state.lastStepNoticeAt < STEP_FAILURE_NOTICE_DEDUP_MS) {
            await this.finalizeSession(telegram, state);
            return;
        }
        state.lastStepNoticeAt = Date.now();
        await this.flushEvents(telegram, state);
        const fresh = Date.now() - state.serverErrorAt <= MODEL_ERROR_DETAIL_MS
            ? state.serverErrorText
            : null;
        if (fresh && en.isFreeLimitError(fresh)) {
            state.freeLimitGated = true;
            state.freeLimitNagAt = Date.now();
        }
        const engine = this.noticeEngine(state);
        const detail = en.modelErrorNotice(fresh ?? '', engine);
        const reason = finish === 'error' ? detail : `${text} — ${detail}`;
        try {
            await this.deliverMessage(
                telegram,
                state,
                en.turnStoppedByServer(reason, engine),
            );
        } catch (error) {
            this.log.debug('Durevcode step failure notice failed:', errorText(error));
        }
        await this.finalizeSession(telegram, state);
    }

    private syncLiveReasoning(event: OpencodeServerEvent): void {
        if (!event || typeof event !== 'object') return;
        const record = event as unknown as Record<string, unknown>;
        if (record.type === 'sync' || record.type === SERVER_PART_UPDATED_EVENT || record.type === SERVER_PART_UPDATED_SYNC_EVENT) {
            this.applyServerReasoningPart(event);
            return;
        }
        if (record.type === SERVER_REASONING_STARTED_EVENT) {
            this.applyReasoningStreamStart(record);
            return;
        }
        if (record.type === SERVER_REASONING_DELTA_EVENT) {
            this.applyReasoningStreamDelta(record);
        }
    }

    private applyServerReasoningPart(event: OpencodeServerEvent): void {
        const payload = unwrapServerPartEvent(event);
        if (!payload) return;
        const state = this.watched.get(payload.sessionID);
        if (!state) return;
        const part = payload.part;
        if (!part || typeof part !== 'object' || Array.isArray(part)) return;
        const record = part as Record<string, unknown>;
        if (record.type !== 'reasoning') return;
        const text = typeof record.text === 'string' ? record.text.trim() : '';
        if (!text) return;
        if (state.liveTool) return;
        const seq = typeof record.seq === 'string' ? reasoningEventSeq(record.seq) : null;
        if (seq !== null) {
            if (state.reasoningStoreSeq !== null && seq < state.reasoningStoreSeq) return;
            state.reasoningSnapshotSeq = Math.max(state.reasoningSnapshotSeq ?? 0, seq);
        }
        if (text === state.thinkingText) return;
        state.thinkingText = text;
        state.thinkingActive = true;
        if (state.thinkingSince === null) state.thinkingSince = Date.now();
        state.thinkingDeltaAt = Date.now();
        state.lastEventAt = Date.now();
        this.armThinkingType(state);
    }

    private applyReasoningStreamStart(record: Record<string, unknown>): void {
        const data = record.data as Record<string, unknown> | undefined;
        const sessionId = data && typeof data.sessionID === 'string' ? data.sessionID : null;
        if (!sessionId) return;
        const state = this.watched.get(sessionId);
        if (!state || state.liveTool) return;
        state.thinkingActive = true;
        if (state.thinkingSince === null) state.thinkingSince = Date.now();
        state.thinkingDeltaAt = Date.now();
        state.thinkingRateCps = THINKING_TYPE_SPEED_CPS;
        state.thinkingRateChars = 0;
        state.lastEventAt = Date.now();
        this.armThinkingType(state);
    }

    private applyReasoningStreamDelta(record: Record<string, unknown>): void {
        const data = record.data as Record<string, unknown> | undefined;
        const sessionId = data && typeof data.sessionID === 'string' ? data.sessionID : null;
        if (!sessionId) return;
        const state = this.watched.get(sessionId);
        if (!state || state.liveTool) return;
        const delta = data && typeof data.delta === 'string' ? data.delta : '';
        if (!delta) return;
        const messageId = data && typeof data.assistantMessageID === 'string' ? data.assistantMessageID : '';
        if (!messageId) return;
        const ordinal = data && typeof data.ordinal === 'number' ? data.ordinal : 0;
        if (state.thinkingStreamMessageId !== null && messageId < state.thinkingStreamMessageId) return;
        if (state.thinkingStreamMessageId !== messageId) {
            state.thinkingStreamMessageId = messageId;
            state.thinkingOrdinal = -1;
            state.thinkingText = '';
        }
        if (ordinal < state.thinkingOrdinal) return;
        state.thinkingOrdinal = ordinal;
        state.thinkingText += delta;
        state.thinkingActive = true;
        if (state.thinkingSince === null) state.thinkingSince = Date.now();
        const streamNow = Date.now();
        state.thinkingRateChars += delta.length;
        if (state.thinkingDeltaAt > 0) {
            const streamGap = streamNow - state.thinkingDeltaAt;
            if (streamGap > THINKING_TYPE_IDLE_MS) {
                state.thinkingRateChars = 0;
            } else if (streamGap >= 1000) {
                const instantCps = (state.thinkingRateChars * 1000) / streamGap;
                state.thinkingRateCps = Math.max(4, Math.min(80, state.thinkingRateCps * 0.5 + instantCps * 0.5));
                state.thinkingRateChars = 0;
            }
        }
        state.thinkingDeltaAt = streamNow;
        state.lastEventAt = Date.now();
        this.armThinkingType(state);
    }

    private armThinkingType(state: WatchedSession): void {
        if (this.thinkingRenderTimers.has(state.session.id)) return;
        if (!this.watched.get(state.session.id)) return;
        if (!state.thinkingActive && state.thinkingMessageId === null) return;
        const pendingBubble = state.thinkingMessageId !== null;
        const paceFloor = !pendingBubble ? 0 : (state.thinkingFolded ? THINKING_TOPIC_FOLDED_PACE_MS : THINKING_EXPANDED_PACE_MS);
        const base = Math.max(state.thinkingTypeMs, paceFloor);
        const timer = setTimeout(() => {
            this.thinkingRenderTimers.delete(state.session.id);
            void this.typeThinkingStep(state)
                .catch((error) => this.log.debug('Durevcode thinking type failed:', errorText(error)));
        }, base + this.governor.uniform(Math.round(base * 0.3)));
        timer.unref?.();
        this.thinkingRenderTimers.set(state.session.id, timer);
    }

    private thinkingTypeAlive(state: WatchedSession): boolean {
        if (!state.thinkingActive && state.thinkingMessageId === null) return false;
        if (state.thinkingText.length > state.thinkingTypedLen) return true;
        return Date.now() - state.thinkingDeltaAt < THINKING_TYPE_IDLE_MS;
    }

    private async typeThinkingStep(state: WatchedSession): Promise<void> {
        if (!this.thinkingTypeAlive(state)) return;
        const telegram = this.getPlugin<TelegramBotPlugin>(PLUGIN_NAMES.TELEGRAM);
        if (!telegram || !this.watched.get(state.session.id)) return;
        this.armThinkingType(state);
        if (state.liveTool) return;
        const text = state.thinkingText;
        if (!text) return;
        if (state.thinkingFolded) {
            await this.paintThinkingText(telegram, state, text);
            return;
        }
        if (state.thinkingTypedLen > text.length) state.thinkingTypedLen = text.length;
        let targetLen: number;
        if (state.thinkingTypedLen === 0) {
            targetLen = text.length;
        } else {
            const backlog = text.length - state.thinkingTypedLen;
            if (backlog === 0) return;
            if (backlog >= THINKING_CATCHUP_CHARS) {
                targetLen = text.length;
            } else {
                const step = Math.min(
                    backlog,
                    Math.max(2, Math.round((state.thinkingRateCps * THINKING_TYPE_STEP_HEADROOM * state.thinkingTypeMs) / 1000)),
                );
                targetLen = state.thinkingTypedLen + step;
                if (targetLen < text.length) {
                    const snapCap = Math.min(text.length, targetLen + Math.round(step * 0.6));
                    const snap = text.lastIndexOf(' ', snapCap);
                    if (snap > state.thinkingTypedLen + 2 && snap >= targetLen) targetLen = snap;
                }
            }
        }
        await this.paintThinkingText(telegram, state, text.slice(0, Math.min(text.length, targetLen)));
    }

    private async settleThinkingPaint(
        state: WatchedSession,
        text: string,
        rawText: string,
        folded: boolean,
        spend: boolean,
        gain: boolean,
    ): Promise<void> {
        state.thinkingRendered = text;
        state.thinkingPaintChars = rawText.length;
        if (!folded) state.thinkingTypedLen = rawText.length;
        state.thinkingAt = Date.now();
        if (spend) this.governor.spend('topic-edit');
        if (gain) {
            state.thinkingTypeMs = Math.max(THINKING_TOPIC_FOLDED_PACE_MS, Math.round(state.thinkingTypeMs * 0.92));
        }
    }

    private thinkingPaceMs(state: WatchedSession): number {
        const floor = state.thinkingFolded ? THINKING_TOPIC_FOLDED_PACE_MS : THINKING_EXPANDED_PACE_MS;
        let paceMs = this.pressurePaced(floor);
        if (this.governor.budget('topic-edit') * 3 < this.governor.capacity('topic-edit')) paceMs *= 2;
        return paceMs;
    }

    private reasoningStreamOn(): boolean {
        return this.config.durevcode.reasoningStream !== false;
    }

    private reasoningRepaintOn(): boolean {
        return this.config.durevcode.reasoningRepaint !== false;
    }

    private liveToolRepaintOn(): boolean {
        return this.config.durevcode.liveToolRepaint !== false;
    }

    private async paintThinkingText(telegram: TelegramBotPlugin, state: WatchedSession, rawText: string, force = false): Promise<boolean> {
        const paintEpoch = this.thinkingEpoch.get(state.session.id) ?? 0;
        if (state.thinkingPainting && state.thinkingPaintEpoch === paintEpoch) return false;
        if (this.chatBackoffMs(this.chatIdOf(state)) > 0) return false;
        if (!force && this.chatPacer.backlog(this.chatIdOf(state)) > 2) return false;
        if (!force && !this.governor.canSpend('topic-edit')) return false;
        if (!force && !this.reasoningStreamOn()) return false;
        if (!force && state.thinkingMessageId !== null && !this.reasoningRepaintOn()) return false;
        state.thinkingPainting = true;
        state.thinkingPaintEpoch = paintEpoch;
        const folded = state.thinkingFolded;
        const en = this.lp(this.stateScope(state));
        const head = thinkingHead(en.THINKING_LABEL);
        const bubbleHead = folded && this.reasoningRepaintOn()
            ? formatThinkingFolded(Date.now() - (state.thinkingSince ?? Date.now()), state.thinkingText.length, head, en.CHARS_LABEL)
            : head;
        const text = formatThinking(rawText, bubbleHead);
        try {
            if (state.thinkingMessageId === null) {
                const epoch = this.thinkingEpoch.get(state.session.id) ?? 0;
                const sinceAt = state.thinkingSince ?? Date.now();
                try {
                    state.thinkingMessageId = await this.deliverMessage(telegram, state, text, undefined, { force: true });
                    if ((this.thinkingEpoch.get(state.session.id) ?? 0) !== epoch) {
                        const orphanId = state.thinkingMessageId;
                        state.thinkingMessageId = null;
                        state.thinkingActive = false;
                        await this.sendThought(telegram, state.session.id, orphanId, sinceAt, rawText, 0);
                        return false;
                    }
                    await this.settleThinkingPaint(state, text, rawText, folded, false, true);
                    this.log.info(`Durevcode thinking posted (session=${state.session.id}).`);
                    return true;
                } catch (error) {
                    if (isBackoffGateSignal(error)) return false;
                    if (isRateLimitError(error)) {
                        this.governor.note429('topic-send', getRetryAfterSec(error) ?? 10);
                    }
                    this.slowThinking(state);
                    this.log.debug('Durevcode thinking post failed:', errorText(error));
                    this.scheduleThoughtPaintRetry(
                        `p${state.session.id}`,
                        state,
                        4,
                        () => {
                            if (!state.thinkingActive || state.thinkingText.length === 0) return Promise.resolve(true);
                            return this.paintThinkingText(telegram, state, state.thinkingText, true);
                        },
                        isRateLimitError(error) ? (getRetryAfterSec(error) ?? 10) * 1000 + 600 : 0,
                    );
                    return false;
                }
            }
            if (text === state.thinkingRendered) return true;
            const typedStep = rawText.length < state.thinkingText.length && state.thinkingText.startsWith(rawText);
            const deltaChars = state.thinkingFolded
                ? (this.config.durevcode.foldedThinkingDeltaChars ?? 0)
                : (this.config.durevcode.thinkingDeltaChars ?? 0);
            if (!force && !typedStep && deltaChars > 0) {
                const grown = rawText.length - state.thinkingPaintChars;
                const newLine = grown > 0 && rawText.slice(state.thinkingPaintChars).includes('\n');
                if (Math.abs(grown) < deltaChars && !newLine) return false;
            }
            if (!force && Date.now() - state.thinkingAt < this.thinkingPaceMs(state)) return false;
            const editEpoch = this.thinkingEpoch.get(state.session.id) ?? 0;
            const editingId = state.thinkingMessageId;
            const editingSince = state.thinkingSince ?? Date.now();
            try {
                await telegram.editMessageText({
                    chat_id: this.chatIdOf(state),
                    message_id: editingId,
                    text: wellFormed(text),
                    parse_mode: 'HTML',
                });
                if ((this.thinkingEpoch.get(state.session.id) ?? 0) !== editEpoch) {
                    await this.sendThought(telegram, state.session.id, editingId, editingSince, rawText, 0);
                    return false;
                }
                await this.settleThinkingPaint(state, text, rawText, folded, true, true);
                return true;
            } catch (error) {
                if (isMessageNotModifiedError(error)) {
                    await this.settleThinkingPaint(state, text, rawText, folded, true, false);
                    return true;
                }
                if (isMessageGoneError(error)) {
                    state.thinkingMessageId = null;
                    state.thinkingRendered = '';
                    state.thinkingTypedLen = 0;
                    state.thinkingPaintChars = 0;
                    return false;
                }
                if (isRateLimitError(error)) {
                    const waitSec = this.absorbRateLimit('topic-edit', error, 'thinking post', state.session.id);
                    state.thinkingTypeMs = Math.min(THINKING_TYPE_PACE_MAX_MS, Math.max(THINKING_TYPE_PACE_MS, waitSec * 1000));
                    return false;
                }
                this.slowThinking(state);
                this.log.debug('Durevcode thinking update failed:', errorText(error));
                return false;
            }
        } finally {
            if (state.thinkingPaintEpoch === paintEpoch) state.thinkingPainting = false;
        }
    }

    private async handleServerEvent(
        telegram: TelegramBotPlugin,
        event: OpencodeServerEvent,
        kind?: DurevengineKind,
    ): Promise<void> {
        if (!event) return;
        if (event.type === SERVER_PART_UPDATED_EVENT || event.type === SERVER_PART_UPDATED_SYNC_EVENT || event.type === 'sync'
            || event.type === SERVER_REASONING_DELTA_EVENT || event.type === SERVER_REASONING_STARTED_EVENT) {
            if (event.type === SERVER_PART_UPDATED_EVENT || event.type === SERVER_PART_UPDATED_SYNC_EVENT || event.type === 'sync') {
                const payload = unwrapServerPartEvent(event);
                const state = payload ? this.watched.get(payload.sessionID) : undefined;
                const pair = payload ? serverPartToRadarEvent(payload.part) : null;
                if (state && pair) {
                    const applied = await this.processSessionEvent(telegram, state, pair.key, pair.event);
                    this.syncLiveReasoning(event);
                    if (applied) this.scheduleLiveSessionTick(state);
                    return;
                }
                if (payload && pair
                    && await this.handleNativeTranscriptEvent(telegram, payload.sessionID, pair.key, pair.event, kind)) {
                    this.syncLiveReasoning(event);
                    return;
                }
            }
            this.syncLiveReasoning(event);
            return;
        }
        if (event.type === SERVER_RETRY_EVENT) {
            await this.handleServerRetry(telegram, event);
            return;
        }
        if (!SERVER_ERROR_EVENTS.has(event.type)) return;
        const sessionId = serverEventSessionId(event);
        if (!sessionId) return;
        const raw = serverEventError(event);
        if (isAbortedServerError(raw)) return;
        const text = serverErrorText(raw);
        if (!text) return;
        const run = this.contendedRuns.find((entry) => entry.sessionId === sessionId && !entry.finished);
        if (run) {
            this.sessionLog(sessionId, kind).warn(`Durevcode server error (subagent=${sessionId}): ${text.slice(0, 200)}`);
            await this.failContendedRun(telegram, run, text);
            return;
        }
        const state = this.watched.get(sessionId);
        if (!state) return;
        const now = Date.now();
        const messageId = serverEventAssistantMessageId(event);
        const duplicate = serverErrorIsDuplicate(state, text, messageId, now, SERVER_ERROR_DEDUP_MS);
        state.serverErrorText = text;
        state.serverErrorAt = now;
        if (messageId !== null) state.serverErrorMsgId = messageId;
        const scope = this.stateScope(state);
        if (this.lp(scope).isFreeLimitError(text)) {
            state.freeLimitGated = true;
            state.freeLimitNagAt = now;
        }
        this.sessionLog(sessionId, kind).warn(`Durevcode server error (session=${sessionId}): ${text.slice(0, 200)}`);
        if (!duplicate) {
            const en = this.lp(this.stateScope(state));
            const engine = this.noticeEngine(state);
            await this.flushEvents(telegram, state);
            await this.safeErrorReply(
                telegram,
                state,
                en.opencodeModelError(en.modelErrorNotice(text, engine), engine),
            );
        }
        await this.finalizeSession(telegram, state);
    }

    private async handleNativeTranscriptEvent(
        telegram: TelegramBotPlugin,
        childId: string,
        _key: string,
        _event: RadarEvent,
        kind?: DurevengineKind,
    ): Promise<boolean> {
        let run = this.contendedRuns.find((entry) => entry.sessionId === childId);
        let owner = run ? this.watched.get(run.ownerId) : undefined;
        if (!run) {
            const engineKind = kind ?? this.activeEngine;
            if (engineKind !== 'claudecode' && engineKind !== 'dseek') return false;
            const plugin = this.engineOrNull({ engine: engineKind }) ?? this.engineOrNull();
            if (!plugin || typeof plugin.getSession !== 'function') return false;
            let row: SessionRow | null = null;
            try {
                row = await plugin.getSession(childId);
            } catch {
                return false;
            }
            if (!row || !row.parent_id) return false;
            owner = this.watched.get(row.parent_id);
            if (!owner || this.engineKindOf(owner) !== engineKind) return false;
            const pack = this.lp(this.stateScope(owner));
            run = {
                ownerId: owner.session.id,
                sessionId: childId,
                task: row.title || pack.sessionTagOf(childId),
                laneChatId: owner.laneChatId,
                threadId: owner.threadId,
                replyTo: owner.laneReplyTo ?? null,
                uid: owner.turnUserId || owner.laneUserId || 0,
                thinkingMessageId: null,
                thinkingSince: null,
                thinkingText: '',
                thinkingPaintedAt: 0,
                createdAt: Date.now(),
                lastEventAt: Date.now(),
                lastText: '',
                toolCalls: 0,
                turnComplete: false,
                seenPartKeys: new Map(),
                engine: engineKind,
                receiptId: null,
                landed: true,
                dispatchMessageId: null,
                pendingText: '',
                finished: false,
                finishedAt: 0,
                nativeTranscript: true,
            };
            this.contendedRuns.push(run);
        }
        if (!owner) return false;
        const plugin = this.engineOrNull(owner);
        if (!plugin || typeof plugin.readEvents !== 'function') return false;
        await this.flushContendedRun(telegram, plugin, owner, run);
        return true;
    }

    private async handleServerRetry(telegram: TelegramBotPlugin, event: OpencodeServerEvent): Promise<void> {
        const sessionId = serverEventSessionId(event);
        if (!sessionId) return;
        const state = this.watched.get(sessionId);
        if (!state || state.finalized) return;
        const raw = serverEventError(event);
        if (isAbortedServerError(raw)) return;
        const payload = (event.data ?? event.properties) as unknown as Record<string, unknown> | undefined;
        const attempt = typeof payload?.attempt === 'number' && Number.isFinite(payload.attempt) ? payload.attempt : 0;
        const at = typeof payload?.at === 'number' && Number.isFinite(payload.at) ? payload.at : 0;
        const text = serverErrorText(raw);
        const now = Date.now();
        const waitSec = at > now ? Math.max(1, Math.round((at - now) / 1000)) : null;
        const messageId = serverEventAssistantMessageId(event);
        const key = `${messageId ?? ''}|${attempt}|${text}`;
        if (state.serverRetryKey === key) return;
        state.serverRetryKey = key;
        if (text) {
            state.serverErrorText = text;
            state.serverErrorAt = now;
            if (messageId !== null) state.serverErrorMsgId = messageId;
        }
        if (text && this.lp(this.stateScope(state)).isFreeLimitError(text)) {
            state.freeLimitGated = true;
            state.freeLimitNagAt = now;
        }
        this.log.warn(`Durevcode server retry (session=${sessionId} attempt=${attempt}): ${text.slice(0, 200)}`);
        const en = this.lp(this.stateScope(state));
        await this.flushEvents(telegram, state);
        await this.safeErrorReply(
            telegram,
            state,
            en.opencodeRetryNotice(attempt, waitSec, text, this.noticeEngine(state)),
        );
    }

    private async ackCallback(
        telegram: TelegramBotPlugin,
        query: CallbackQuery,
        label: string,
        text?: string,
    ): Promise<void> {
        const plain = text ? plainToastText(text) : '';
        const answer = (): Promise<unknown> => telegram.answerCallbackQuery({ callback_query_id: query.id, ...(plain ? { text: plain } : {}) });
        try {
            await answer();
            return;
        } catch (error) {
            if (!isUpstreamServerError(error)) {
                this.log.debug(`Durevcode ${label} ack failed:`, errorText(error));
                return;
            }
        }
        await this.boundaryGap(400, 500);
        try {
            await answer();
        } catch (error) {
            this.log.debug(`Durevcode ${label} ack retry failed:`, errorText(error));
        }
    }

    private callbackNote(
        telegram: TelegramBotPlugin,
        query: CallbackQuery,
        label: string,
        state: WatchedSession | null,
        alreadyAcked = false,
    ): (text?: string) => Promise<void> {
        let acked = alreadyAcked;
        return async (text?: string): Promise<void> => {
            if (!acked) {
                acked = true;
                await this.ackCallback(telegram, query, label, text);
                return;
            }
            if (!text) return;
            if (state) {
                await this.safePriorityReply(telegram, state, text, null, 'interactive');
                return;
            }
            await this.notifyQueryChat(telegram, query, text);
        };
    }

    private async notifyQueryChat(
        telegram: TelegramBotPlugin,
        query: CallbackQuery,
        text: string,
    ): Promise<void> {
        const chatId = query.message?.chat.id;
        if (chatId === undefined) return;
        try {
            await telegram.sendMessage({
                chat_id: chatId,
                ...(query.message?.message_thread_id !== undefined
                    ? { message_thread_id: query.message.message_thread_id }
                    : {}),
                text: wellFormed(text),
                parse_mode: 'HTML',
                disable_notification: true,
            });
        } catch (error) {
            this.log.debug('Durevcode callback notice failed:', errorText(error));
        }
    }

    private async gateCallback(
        query: CallbackQuery,
        what: string,
        dismiss: (text?: string) => Promise<void>,
        detail = '',
    ): Promise<boolean> {
        const gate = this.callbackGate(query, what, detail);
        if (gate === 'silent') return false;
        if (gate === 'deny') {
            await dismiss();
            return false;
        }
        return true;
    }

    private isAllowedUser(userId: number): boolean {
        const allowed = this.config.durevcode.allowedUsers;
        return allowed.length === 0 || allowed.includes(userId);
    }

    private async isUserPermitted(telegram: TelegramBotPlugin, userId: number): Promise<boolean> {
        const allowed = this.config.durevcode.allowedUsers;
        if (allowed.length > 0) return allowed.includes(userId);
        if (this.config.durevcode.chatId >= 0) return true;
        return this.isForumMember(telegram, userId);
    }

    private async isForumMember(telegram: TelegramBotPlugin, userId: number | undefined): Promise<boolean> {
        if (typeof userId !== 'number' || userId <= 0) return false;
        const allowed = this.config.durevcode.allowedUsers;
        if (allowed.length > 0 && allowed.includes(userId)) return true;
        const cached = this.memberGrant.get(userId);
        const now = Date.now();
        if (cached && now - cached.at < ADMIN_CACHE_TTL_MS) return cached.ok;
        let ok = false;
        try {
            const member = await telegram.getChatMember({ chat_id: this.chatId(), user_id: userId });
            const restrictedMember = member.status === 'restricted'
                ? (member as { is_member?: boolean }).is_member === true
                : false;
            ok = member.status === 'creator' || member.status === 'administrator'
                || member.status === 'member' || restrictedMember;
        } catch (error) {
            this.log.debug(`Durevcode member check failed for ${userId}:`, errorText(error));
            return false;
        }
        if (!ok && this.config.durevcode.botChatId !== undefined) {
            try {
                const member = await telegram.getChatMember({ chat_id: this.config.durevcode.botChatId, user_id: userId });
                ok = member.status === 'member' || member.status === 'creator' || member.status === 'administrator';
            } catch (error) {
                this.log.debug(`Durevcode bot lane member check failed for ${userId}:`, errorText(error));
            }
        }
        this.memberGrant.set(userId, { ok, at: now });
        for (const [key, entry] of this.memberGrant) {
            if (now - entry.at < ADMIN_CACHE_TTL_MS) continue;
            this.memberGrant.delete(key);
        }
        return ok;
    }

    private async isForumAdmin(telegram: TelegramBotPlugin, userId: number | undefined): Promise<boolean> {
        if (typeof userId !== 'number' || userId <= 0) return false;
        const allowed = this.config.durevcode.allowedUsers;
        if (allowed.length > 0 && allowed.includes(userId)) return true;
        const cached = this.adminGrant.get(userId);
        const now = Date.now();
        if (cached && now - cached.at < ADMIN_CACHE_TTL_MS) return cached.ok;
        let ok = false;
        try {
            const member = await telegram.getChatMember({ chat_id: this.chatId(), user_id: userId });
            ok = member.status === 'creator' || member.status === 'administrator';
        } catch (error) {
            this.log.debug(`Durevcode admin check failed for ${userId}:`, errorText(error));
            return false;
        }
        if (!ok && this.config.durevcode.botChatId !== undefined) {
            try {
                const member = await telegram.getChatMember({ chat_id: this.config.durevcode.botChatId, user_id: userId });
                const chat = await telegram.getChat({ chat_id: this.config.durevcode.botChatId });
                const administrator = member.status === 'creator' || member.status === 'administrator';
                ok = administrator || (chat.type === 'private' && member.status === 'member');
            } catch (error) {
                this.log.debug(`Durevcode bot lane admin check failed for ${userId}:`, errorText(error));
            }
        }
        this.adminGrant.set(userId, { ok, at: now });
        for (const [key, entry] of this.adminGrant) {
            if (now - entry.at < ADMIN_CACHE_TTL_MS) continue;
            this.adminGrant.delete(key);
        }
        return ok;
    }

    private adminGateText(scope: string): string {
        return this.lp(scope).ADMIN_GATE_GENERIC;
    }

    private async adminCardGate(telegram: TelegramBotPlugin, state: WatchedSession): Promise<boolean> {
        if (await this.isForumAdmin(telegram, state.laneUserId)) return true;
        await this.safePriorityReply(telegram, state, this.adminGateText(this.stateScope(state)));
        return false;
    }

    private callbackGate(query: CallbackQuery, what: string, detail = ''): 'ok' | 'silent' | 'deny' {
        const from = query.from;
        if (!from || from.is_bot) return 'silent';
        if (query.message && !this.isManagedChat(query.message.chat.id)) return 'silent';
        if (!this.isAllowedUser(from.id)) {
            this.log.warn(`Durevcode ${what} denied for user ${from.id}${detail}.`);
            return 'deny';
        }
        return 'ok';
    }

    private callbackEngineState(query: CallbackQuery): WatchedSession | null {
        const threadId = query.message?.message_thread_id ?? null;
        if (threadId !== null && threadId !== 1) {
            const state = this.findSessionByThread(threadId);
            if (state) return state;
        }
        const chatId = query.message?.chat.id ?? null;
        if (chatId !== null && !this.isForumLaneChat(chatId)) {
            const bound = this.plainLanes.get(chatId);
            if (bound !== undefined) return this.watched.get(bound) ?? null;
        }
        return null;
    }

    private callbackTarget(query: CallbackQuery, fallbackFirst = false): WatchedSession | null {
        const chatId = query.message?.chat.id ?? null;
        const threadId = query.message?.message_thread_id ?? null;
        if (threadId === null) {
            if (!fallbackFirst) return null;
            if (chatId !== null) {
                const laneSession = this.plainLanes.get(chatId);
                if (laneSession !== undefined) {
                    const laneState = this.watched.get(laneSession) ?? null;
                    if (laneState) return laneState;
                }
            }
            return [...this.watched.values()][0] ?? null;
        }
        return this.findSessionByThread(threadId);
    }

    private async handleCallback(
        telegram: TelegramBotPlugin,
        engineArg: Pick<OpencodePlugin, 'replyQuestion' | 'setModel' | 'listModels' | 'replyPermission' | 'listPermissions' | 'getSession' | 'sendPrompt'> & Partial<Pick<OpencodePlugin, 'interruptSession' | 'getModelLimit' | 'listAgents' | 'setAgent' | 'listSessions' | 'readEvents'>>,
        query: CallbackQuery,
    ): Promise<void> {
        const state = this.callbackEngineState(query);
        const previousLane = state?.laneChatId;
        const callbackChatId = query.message?.chat.id;
        let temporaryLane = false;
        if (state && callbackChatId !== undefined) {
            const nextLane = callbackChatId === this.config.durevcode.chatId && this.isForumLaneChat(callbackChatId)
                ? null
                : callbackChatId;
            if (nextLane !== state.laneChatId) {
                if (this.laneSettled(state)) {
                    if (!this.laneCrossesSideBot(state.laneChatId, nextLane)) this.rehomeLaneCards(state);
                    state.laneChatId = nextLane;
                    state.laneStamp += 1;
                } else {
                    state.laneChatId = nextLane;
                    state.laneStamp += 1;
                    temporaryLane = true;
                }
            }
        }
        const appliedLane = state?.laneChatId;
        const appliedStamp = state?.laneStamp;
        try {
            await this.handleCallbackInner(telegram, engineArg, query);
        } finally {
            if (state && temporaryLane && state.laneChatId === appliedLane && state.laneStamp === appliedStamp) {
                state.laneChatId = previousLane ?? null;
                state.laneStamp += 1;
            }
        }
    }

    private async handleCallbackInner(
        telegram: TelegramBotPlugin,
        engineArg: Pick<OpencodePlugin, 'replyQuestion' | 'setModel' | 'listModels' | 'replyPermission' | 'listPermissions' | 'getSession' | 'sendPrompt'> & Partial<Pick<OpencodePlugin, 'interruptSession' | 'getModelLimit' | 'listAgents' | 'setAgent' | 'listSessions' | 'readEvents'>>,
        query: CallbackQuery,
    ): Promise<void> {
        const en = this.lp(this.queryScope(query));
        const dismiss = (text?: string): Promise<void> => this.ackCallback(telegram, query, 'callback', text);
        if (!query.from || query.from.is_bot) return;
        if (!(await this.isUserPermitted(telegram, query.from.id))) {
            this.log.warn(`Durevcode callback denied for user ${query.from.id}.`);
            await dismiss();
            return;
        }
        if (this.seenCallbacks.has(query.id)) {
            await dismiss();
            return;
        }
        this.seenCallbacks.add(query.id);
        this.evictOldestEntries(this.seenCallbacks, MAX_SEEN_INBOUND);
        const callbackState = this.callbackEngineState(query);
        const opencode = callbackState ? this.engineForState(callbackState, engineArg) : engineArg;
        const data = query.data || '';
        const stopMatch = data.match(/^stop:(.+)$/);
        if (stopMatch) {
            if (!(await this.gateCallback(query, 'stop', dismiss, ` (session=${stopMatch[1]})`))) return;
            const state = this.watched.get(stopMatch[1]);
            if (!state) {
                await dismiss(en.OUTDATED_ASK_AGAIN);
                return;
            }
            await dismiss();
            await this.stopActiveTarget(telegram, this.engineOrNull(state) ?? opencode, state);
            return;
        }
        const subGoMatch = data.match(/^subgo:(.+)$/);
        if (subGoMatch) {
            if (!(await this.gateCallback(query, 'subagent', dismiss, ` (subagent=${subGoMatch[1]})`))) return;
            const run = this.contendedRuns.find((entry) => entry.sessionId === subGoMatch[1]);
            if (!run || run.finished) {
                await dismiss(en.SUBAGENT_GONE);
                return;
            }
            await dismiss();
            const owner = this.watched.get(run.ownerId);
            await this.nudgeSubagent(telegram, owner ? (this.engineOrNull(owner) ?? opencode) : opencode, run);
            return;
        }
        const subStopMatch = data.match(/^substop:(.+)$/);
        if (subStopMatch) {
            if (!(await this.gateCallback(query, 'stop', dismiss, ` (subagent=${subStopMatch[1]})`))) return;
            const run = this.contendedRuns.find((entry) => entry.sessionId === subStopMatch[1]);
            if (!run || run.finished) {
                const target = callbackState ?? this.callbackTarget(query, true);
                const engine = target ? (this.engineOrNull(target) ?? opencode) : opencode;
                let native: SessionRow | undefined;
                if (target) {
                    for (const row of await this.nativeSubagents(engine, target)) {
                        if (row.id === subStopMatch[1] && await this.nativeSubagentRunning(engine, row)) {
                            native = row;
                            break;
                        }
                    }
                }
                if (!target || !native) {
                    await dismiss(en.OUTDATED_ASK_AGAIN);
                    return;
                }
                await dismiss();
                try {
                    await engine.interruptSession?.(native.id);
                } catch (error) {
                    this.log.debug('Durevcode native subagent interrupt failed:', errorText(error));
                }
                await this.safeReply(telegram, target, this.lp(this.stateScope(target)).SUBAGENT_STOPPED);
                return;
            }
            await dismiss();
            try {
                await opencode.interruptSession?.(run.sessionId);
            } catch (error) {
                this.log.debug('Durevcode subagent interrupt failed:', errorText(error));
            }
            run.finished = true;
            run.finishedAt = Date.now();
            await this.foldSubagentThinking(telegram, run);
            await this.subagentSend(telegram, run, this.lp(this.runScopeOf(run)).SUBAGENT_STOPPED);
            await this.resetSubagentStopMarkup(telegram, run);
            return;
        }
        const docMatch = data.match(/^thinkdoc:(\d{1,10})$/);
        if (docMatch) {
            if (!(await this.gateCallback(query, 'thought doc', dismiss))) return;
            await this.applyThoughtDoc(telegram, query, Number(docMatch[1]), dismiss);
            return;
        }
        const pollFinMatch = data.match(/^pollfin:(\d{1,10})$/);
        if (pollFinMatch) {
            if (!(await this.gateCallback(query, 'question', dismiss))) return;
            await this.finishPoll(telegram, opencode, query, pollFinMatch[1], dismiss);
            return;
        }
        const engineMenuMatch = data.match(/^eng:(durevengine|opencode|claudecode|dseek|codex)$/);
        if (engineMenuMatch) {
            if (!(await this.gateCallback(query, 'engine', dismiss))) return;
            if (!(await this.isForumAdmin(telegram, query.from?.id))) {
                await dismiss(this.lp(this.queryScope(query)).ADMIN_ONLY_ENGINE);
                return;
            }
            await this.switchEngine(telegram, query, engineMenuMatch[1] as DurevengineKind);
            return;
        }
        const engineMenuProviderMatch = data.match(/^engp:([ab]):([A-Za-z0-9_-]{1,30})$/);
        if (engineMenuProviderMatch) {
            if (!(await this.gateCallback(query, 'engine menu', dismiss))) return;
            if (!(await this.isForumAdmin(telegram, query.from?.id))) {
                await dismiss(this.lp(this.queryScope(query)).ADMIN_ONLY_ENGINE);
                return;
            }
            const state = this.callbackTarget(query, true);
            if (!state) {
                await dismiss(en.OUTDATED_ASK_AGAIN);
                return;
            }
            await dismiss();
            await this.applyEngineMenuProvider(telegram, state, engineMenuProviderMatch[1] as 'a' | 'b', engineMenuProviderMatch[2]);
            const messageId = query.message?.message_id;
            if (typeof messageId === 'number') await this.renderEngineSwitchCard(telegram, state, messageId);
            return;
        }
        const engineMenuModelMatch = data.match(/^engm:([A-Za-z0-9_-]{12})$/);
        if (engineMenuModelMatch) {
            if (!(await this.gateCallback(query, 'engine menu', dismiss))) return;
            if (!(await this.isForumAdmin(telegram, query.from?.id))) {
                await dismiss(this.lp(this.queryScope(query)).ADMIN_ONLY_ENGINE);
                return;
            }
            const state = this.callbackTarget(query, true);
            if (!state) {
                await dismiss(en.OUTDATED_ASK_AGAIN);
                return;
            }
            await dismiss();
            const applied = await this.applyEngineMenuModel(telegram, query, state, engineMenuModelMatch[1], null);
            if (!applied) await this.safePriorityReply(telegram, state, en.OUTDATED_ASK_AGAIN, null, 'interactive');
            const messageId = query.message?.message_id;
            if (typeof messageId === 'number') await this.renderEngineSwitchCard(telegram, state, messageId);
            return;
        }
        const engineMenuVariantMatch = data.match(/^engv:([A-Za-z0-9._:/@+~=-]{1,50})$/);
        if (engineMenuVariantMatch) {
            if (!(await this.gateCallback(query, 'engine menu', dismiss))) return;
            if (!(await this.isForumAdmin(telegram, query.from?.id))) {
                await dismiss(this.lp(this.queryScope(query)).ADMIN_ONLY_ENGINE);
                return;
            }
            const state = this.callbackTarget(query, true);
            if (!state) {
                await dismiss(en.OUTDATED_ASK_AGAIN);
                return;
            }
            await dismiss();
            const applied = await this.applyEngineMenuModel(telegram, query, state, null, engineMenuVariantMatch[1]);
            if (!applied) await this.safePriorityReply(telegram, state, en.OUTDATED_ASK_AGAIN, null, 'interactive');
            const messageId = query.message?.message_id;
            if (typeof messageId === 'number') await this.renderEngineSwitchCard(telegram, state, messageId);
            return;
        }
        const engineMenuPageMatch = data.match(/^engpg:(\d{1,3})$/);
        if (engineMenuPageMatch) {
            if (!(await this.gateCallback(query, 'engine menu', dismiss))) return;
            if (!(await this.isForumAdmin(telegram, query.from?.id))) {
                await dismiss(this.lp(this.queryScope(query)).ADMIN_ONLY_ENGINE);
                return;
            }
            const state = this.callbackTarget(query, true);
            if (!state) {
                await dismiss(en.OUTDATED_ASK_AGAIN);
                return;
            }
            await dismiss();
            state.engineMenuPage = Number(engineMenuPageMatch[1]);
            const messageId = query.message?.message_id;
            if (typeof messageId === 'number') await this.renderEngineSwitchCard(telegram, state, messageId);
            return;
        }
        const engineMatch = data.match(/^engine:([a-z0-9-]+)$/);
        if (engineMatch) {
            if (!(await this.gateCallback(query, 'engine', dismiss))) return;
            if (!(await this.isForumAdmin(telegram, query.from?.id))) {
                await dismiss(this.lp(this.queryScope(query)).ADMIN_ONLY_ENGINE);
                return;
            }
            const target = normalizeEngineKind(engineMatch[1]);
            if (!target) {
                await dismiss(en.OUTDATED_ASK_AGAIN);
                return;
            }
            await this.switchEngine(telegram, query, target);
            return;
        }
        const providerMatch = data.match(/^provider:(cloudru|gigachat|huggingface|modelsdev)$/);
        if (providerMatch) {
            if (!(await this.gateCallback(query, 'provider', dismiss))) return;
            if (!(await this.isForumAdmin(telegram, query.from?.id))) {
                await dismiss(this.lp(this.queryScope(query)).ADMIN_ONLY_ENGINE);
                return;
            }
            await this.switchProvider(telegram, query, providerMatch[1] as DurevengineProvider);
            return;
        }
        const modeMatch = data.match(/^mode:(plan|plain|build|observer)$/);
        if (modeMatch) {
            if (!(await this.gateCallback(query, 'mode', dismiss))) return;
            if (!(await this.isForumAdmin(telegram, query.from?.id))) {
                await dismiss(en.ADMIN_ONLY_MODES);
                return;
            }
            const target = this.callbackTarget(query, true);
            if (!target) {
                await dismiss(en.OUTDATED_ASK_AGAIN);
                return;
            }
            if (modeMatch[1] === 'observer') {
                const applied = await this.applySettingToggle('watchOnly', this.queryScope(query));
                await dismiss(applied ?? 'Watch only toggle failed.');
                await this.refreshModeCard(telegram, opencode, query, target);
                return;
            }
            await this.applyRenderMode(telegram, opencode, query, target, modeMatch[1] === 'build');
            return;
        }
        const statusMatch = data.match(/^status:([A-Za-z0-9._-]{1,50})$/);
        if (statusMatch) {
            if (!(await this.gateCallback(query, 'status', dismiss))) return;
            const target = this.callbackTarget(query, true);
            if (!target || target.session.id !== statusMatch[1]) {
                await dismiss(en.OUTDATED_ASK_AGAIN);
                return;
            }
            await dismiss();
            await this.editStatusCard(telegram, target, query.message?.message_id ?? null);
            return;
        }
        const focusMatch = data.match(/^session:([A-Za-z0-9._-]{1,56})$/);
        if (focusMatch) {
            if (!(await this.gateCallback(query, 'session pickup', dismiss))) return;
            if (!(await this.isForumAdmin(telegram, query.from?.id))) {
                await dismiss(en.ADMIN_ONLY_SESSION_CARDS);
                return;
            }
            const queryChatId = query.message?.chat.id ?? this.config.durevcode.chatId;
            if (this.plainLanes.has(queryChatId) || this.plainChatMode) {
                const laneChatId = this.plainLanes.has(queryChatId) ? queryChatId : this.config.durevcode.chatId;
                await dismiss();
                await this.switchPlainLane(telegram, opencode, laneChatId, focusMatch[1], query.from?.id ?? null);
                return;
            }
            const target = this.watched.get(focusMatch[1]);
            if (!target) {
                await dismiss(en.OUTDATED_ASK_AGAIN);
                return;
            }
            await dismiss();
            await this.deliverFocusStatus(telegram, query, target);
            return;
        }
        const setMatch = data.match(/^set:([A-Za-z0-9_]{1,20})$/);
        if (setMatch) {
            if (!(await this.gateCallback(query, 'settings', dismiss))) return;
            if (!(await this.isForumAdmin(telegram, query.from?.id))) {
                await dismiss(en.ADMIN_ONLY_SETTINGS);
                return;
            }
            const target = this.callbackTarget(query, true);
            if (!target) {
                await dismiss(en.OUTDATED_ASK_AGAIN);
                return;
            }
            const applied = await this.applySettingToggle(setMatch[1], this.queryScope(query));
            await dismiss(applied ?? 'Unknown setting.');
            const existingKeyboard = (query.message?.reply_markup as { inline_keyboard?: InlineKeyboardButton[][] } | undefined)?.inline_keyboard;
            await this.editSettingsCard(
                telegram,
                target,
                query.message?.message_id ?? null,
                Array.isArray(existingKeyboard) ? existingKeyboard : undefined,
            );
            return;
        }
        const langMatch = data.match(/^lang:(bot|chat)(?::([A-Za-z]{2,5}))?$/);
        if (langMatch) {
            if (!(await this.gateCallback(query, 'settings', dismiss))) return;
            if (!(await this.isForumAdmin(telegram, query.from?.id))) {
                await dismiss(en.ADMIN_ONLY_SETTINGS);
                return;
            }
            const target = this.callbackTarget(query, true);
            if (!target) {
                await dismiss(en.OUTDATED_ASK_AGAIN);
                return;
            }
            const key = langMatch[1] === 'bot' ? 'lang' : 'chatLang';
            const applied = await this.applySettingToggle(key, this.queryScope(query), langMatch[2]);
            await dismiss(applied ?? 'Unknown setting.');
            const existingKeyboard = (query.message?.reply_markup as { inline_keyboard?: InlineKeyboardButton[][] } | undefined)?.inline_keyboard;
            await this.editLangsCard(
                telegram,
                target,
                query.message?.message_id ?? null,
                Array.isArray(existingKeyboard) ? existingKeyboard : undefined,
            );
            return;
        }
        const openCodePageMatch = data.match(/^ocpg:(\d{1,3})$/);
        if (openCodePageMatch) {
            if (!(await this.gateCallback(query, 'provider', dismiss))) return;
            if (!(await this.isForumAdmin(telegram, query.from?.id))) {
                await dismiss(this.lp(this.queryScope(query)).ADMIN_ONLY_ENGINE);
                return;
            }
            const target = this.callbackTarget(query, true);
            if (!target) {
                await dismiss(en.OUTDATED_ASK_AGAIN);
                return;
            }
            await dismiss();
            await this.sendProviderCard(telegram, target, Number(openCodePageMatch[1]), query.message?.message_id ?? null);
            return;
        }
        const openCodeProviderMatch = data.match(/^ocp:([A-Za-z0-9_-]{1,60}|all)$/);
        if (openCodeProviderMatch) {
            if (!(await this.gateCallback(query, 'provider', dismiss))) return;
            if (!(await this.isForumAdmin(telegram, query.from?.id))) {
                await dismiss(this.lp(this.queryScope(query)).ADMIN_ONLY_ENGINE);
                return;
            }
            const target = this.callbackTarget(query, true);
            if (!target) {
                await dismiss(en.OUTDATED_ASK_AGAIN);
                return;
            }
            await dismiss();
            const token = openCodeProviderMatch[1];
            let models: ModelApiInfo[];
            try {
                models = await this.listModelsCached(opencode);
            } catch (error) {
                this.log.debug('Durevcode OpenCode provider models failed:', errorText(error));
                await this.safePriorityReply(telegram, target, en.COULD_NOT_LOAD_MODELS, null, 'interactive');
                return;
            }
            models = this.modelsForState(target, models);
            if (
                this.accessCategoryKind(target)
                && (this.isAccessEngine(this.engineKindOf(target)) || isModelAccessCategory(token))
            ) {
                const kind = this.engineKindOf(target);
                const category = this.openCodeCategoryFromToken(token, kind);
                if (!category) return;
                const categoryModels = filterModelsByAccess(models, category, this.accessEngineKind(kind));
                if (categoryModels.length === 0) {
                    await this.safePriorityReply(telegram, target, en.NO_MODELS_AVAILABLE, null, 'interactive');
                    return;
                }
                target.modelProviderFilter = category;
                target.modelCardPage = 0;
                await this.editModelCard(telegram, target, categoryModels, query.message?.message_id ?? null);
                return;
            }
            if (this.engineProviderKind() !== 'modelsdev') {
                await this.safePriorityReply(telegram, target, en.PROVIDER_OPENCODE_HINT, null, 'interactive');
                return;
            }
            const filter = token === 'all' ? null : providerCallbackId(token);
            if (token !== 'all' && filter === null) return;
            const allModels = models;
            if (filter !== null) models = models.filter((model) => model.providerID === filter);
            const currentId = displayModel(String(target.session.model || ''));
            const currentModel = allModels.find((model) => model.id === currentId);
            if (currentModel && !models.some((model) => model.id === currentId)) models = [...models, currentModel];
            if (models.length === 0) {
                await this.safePriorityReply(telegram, target, en.NO_MODELS_AVAILABLE, null, 'interactive');
                return;
            }
            target.modelProviderFilter = filter;
            target.modelCardPage = 0;
            await this.editModelCard(telegram, target, models, query.message?.message_id ?? null);
            return;
        }
        const modelPageMatch = data.match(/^mpage:(\d{1,3})$/);
        if (modelPageMatch) {
            if (!(await this.gateCallback(query, 'model', dismiss))) return;
            if (!(await this.isForumAdmin(telegram, query.from?.id))) {
                await dismiss(en.ADMIN_ONLY_MODELS);
                return;
            }
            const target = this.callbackTarget(query, true);
            if (!target) {
                await dismiss(en.OUTDATED_ASK_AGAIN);
                return;
            }
            await dismiss();
            await this.sendModelCard(telegram, opencode, target, Number(modelPageMatch[1]), query.message?.message_id ?? null);
            return;
        }
        const modelKeyMatch = data.match(/^modelp:([A-Za-z0-9_-]{12})$/);
        if (modelKeyMatch) {
            if (!(await this.gateCallback(query, 'model', dismiss))) return;
            if (!(await this.isForumAdmin(telegram, query.from?.id))) {
                await dismiss(en.ADMIN_ONLY_MODELS);
                return;
            }
            const target = this.callbackTarget(query, true);
            if (!target) {
                await dismiss(en.OUTDATED_ASK_AGAIN);
                return;
            }
            await dismiss();
            const notify = this.callbackNote(telegram, query, 'model', target, true);
            let models: ModelApiInfo[];
            try {
                models = await this.listModelsCached(opencode);
            } catch (error) {
                this.log.debug('Durevcode model list failed:', errorText(error));
                await this.safePriorityReply(telegram, target, en.COULD_NOT_LOAD_MODELS, null, 'interactive');
                return;
            }
            models = this.modelsForState(target, models);
            const picked = models.find((model) => modelCallbackKey(model.providerID, model.id) === modelKeyMatch[1]);
            if (!picked) {
                await this.safePriorityReply(telegram, target, en.OUTDATED_ASK_AGAIN, null, 'interactive');
                return;
            }
            await this.applyModelSelection(telegram, opencode, query, target, picked.id, '', picked.providerID, notify);
            return;
        }
        const modelMatch = data.match(/^model:([A-Za-z0-9._:/@+~=-]{1,57})$/);
        if (modelMatch) {
            if (!(await this.gateCallback(query, 'model', dismiss))) return;
            if (!(await this.isForumAdmin(telegram, query.from?.id))) {
                await dismiss(en.ADMIN_ONLY_MODELS);
                return;
            }
            const target = this.callbackTarget(query, true);
            if (!target) {
                await dismiss(en.OUTDATED_ASK_AGAIN);
                return;
            }
            await this.applyModelSelection(telegram, opencode, query, target, modelMatch[1], '');
            return;
        }
        const variantMatch = data.match(/^modelvariant:([A-Za-z0-9._:/@+~=-]{1,50})$/);
        if (variantMatch) {
            if (!(await this.gateCallback(query, 'model', dismiss))) return;
            if (!(await this.isForumAdmin(telegram, query.from?.id))) {
                await dismiss(en.ADMIN_ONLY_MODELS);
                return;
            }
            const target = this.callbackTarget(query, true);
            if (!target) {
                await dismiss(en.OUTDATED_ASK_AGAIN);
                return;
            }
            await this.applyModelSelection(telegram, opencode, query, target, null, variantMatch[1]);
            return;
        }
        const permMatch = data.match(/^p(per_[A-Za-z0-9_-]{1,56}):(always|once|reject)$/);
        if (permMatch) {
            if (!(await this.gateCallback(query, 'permission', dismiss))) return;
            const permId = permMatch[1];
            const permState = this.callbackTarget(query);
            if (!permState) {
                await dismiss(en.OUTDATED_ASK_AGAIN);
                return;
            }
            let pending: PermissionRequest[];
            try {
                pending = await opencode.listPermissions(permState.session.id);
            } catch (error) {
                this.log.debug('Durevcode permission recheck failed:', errorText(error));
                await dismiss();
                return;
            }
            if (!pending.some((item) => item.id === permId)) {
                await dismiss(en.OUTDATED_ASK_AGAIN);
                return;
            }
            await dismiss();
            await this.answerPermission(
                telegram,
                opencode,
                permState,
                permId,
                query.message?.message_id ?? 0,
                permMatch[2] as PermissionDecision,
            );
            return;
        }
        const match = data.match(/^q(\d+):(done|\d+:\d+)$/);
        if (!match) {
            await dismiss();
            return;
        }
        const ctx = this.questPicks.get(match[1]);
        if (!ctx) {
            await dismiss(en.OUTDATED_ASK_AGAIN);
            return;
        }
            if (!(await this.gateCallback(query, 'question', dismiss, ` (session=${ctx.sessionId})`))) return;
        if (ctx.authorUid && ctx.authorUid > 0 && query.from?.id !== ctx.authorUid
            && !(await this.isForumAdmin(telegram, query.from?.id))) {
            await dismiss(en.ADMIN_GATE_GENERIC);
            return;
        }
        const state = this.watched.get(ctx.sessionId);
        if (!state) {
            this.questPicks.delete(match[1]);
            await dismiss();
            return;
        }
        if (match[2] === 'done') {
            const complete = questionPicksComplete(ctx.questions.map((_item, i) => ctx.picks[i] ?? []));
            if (!complete) {
                await dismiss(en.ANSWER_ALL_QUESTIONS);
                return;
            }
            await dismiss();
            await this.resolveQuestion(telegram, opencode, state, { sessionId: ctx.sessionId, reqId: ctx.reqId, questions: ctx.questions }, ctx.picks);
            return;
        }
        const [qIdxRaw, oIdxRaw] = match[2].split(':');
        const qIdx = Number.parseInt(qIdxRaw, 10);
        const oIdx = Number.parseInt(oIdxRaw, 10);
        const item = ctx.questions[qIdx];
        const option = item?.options[oIdx];
        if (!item || !option) {
            await dismiss();
            return;
        }
        if (instantResolveQuestion(ctx.questions)) {
            await dismiss();
            await this.resolveQuestion(
                telegram,
                opencode,
                state,
                { sessionId: ctx.sessionId, reqId: ctx.reqId, questions: ctx.questions },
                ctx.questions.map((q, i) => (i === qIdx ? [option.label] : [])),
            );
            return;
        }
        if (!item.multiple) {
            ctx.picks[qIdx] = [option.label];
        } else {
            const picked = ctx.picks[qIdx] || [];
            ctx.picks[qIdx] = picked.includes(option.label) ? picked.filter((l) => l !== option.label) : [...picked, option.label];
        }
        await dismiss();
        if (this.chatBackoffMs(this.chatIdOf(state)) > 0) return;
        try {
            await telegram.editMessageReplyMarkup({
                chat_id: this.chatIdOf(state),
                message_id: ctx.msgId,
                reply_markup: this.questKeyboard(ctx, this.stateScope(state)),
            });
        } catch (error) {
            if (isRateLimitError(error)) {
                this.absorbRateLimit('topic-markup', error, 'question toggle', ctx.sessionId);
                return;
            }
            this.log.debug('Durevcode question toggle failed:', errorText(error));
        }
    }

    private async answerQuestionText(
        telegram: TelegramBotPlugin,
        opencode: Pick<OpencodePlugin, 'replyQuestion'>,
        state: WatchedSession,
        ref: QuestionReply,
        text: string,
    ): Promise<void> {
        const en = this.lp(this.stateScope(state));
        if (ref.authorUid && ref.authorUid > 0 && state.laneUserId !== ref.authorUid
            && !(await this.isForumAdmin(telegram, state.laneUserId))) {
            await this.safeReply(telegram, state, en.ADMIN_GATE_GENERIC);
            return;
        }
        if (ref.questions.length === 0) {
            await this.safeReply(telegram, state, en.QUESTION_OUTDATED);
            return;
        }
        if (ref.questions.length !== 1) {
            await this.safeReply(telegram, state, en.QUESTION_FREE_TEXT_ONLY);
            return;
        }
        await this.resolveQuestion(telegram, opencode, state, ref, [[text]]);
    }

    private async typingTick(): Promise<void> {
        const telegram = this.getPlugin<TelegramBotPlugin>(PLUGIN_NAMES.TELEGRAM);
        if (!telegram || this.agentStopping) return;
        if (this.typingTickBusy) return;
        this.typingTickBusy = true;
        try {
            await Promise.allSettled([...this.watched.values()].map(async (state) => {
                if (this.agentStopping) return;
                try {
                    await this.sendProgressTyping(telegram, state);
                } catch (error) {
                    this.log.debug('Durevcode typing tick failed:', errorText(error));
                }
            }));
        } finally {
            this.typingTickBusy = false;
        }
    }

    private wakeSessionForEvent(event: OpencodeServerEvent): void {
        if (this.agentStopping) return;
        const sessionId = serverEventSessionId(event);
        if (!sessionId) return;
        const state = this.watched.get(sessionId);
        if (!state || this.wakeTimers.has(sessionId)) return;
        const now = Date.now();
        const delay = pendingWakeDelayMs(state.nextPollAt, now, this.config.durevcode.pollMs);
        if (delay === null) return;
        const timer = setTimeout(() => {
            this.wakeTimers.delete(sessionId);
            if (this.agentStopping || this.watched.get(sessionId) !== state) return;
            const telegram = this.getPlugin<TelegramBotPlugin>(PLUGIN_NAMES.TELEGRAM);
            const opencode = this.engineOrNull(state);
            if (!telegram || !opencode) return;
            const at = Date.now();
            state.nextPollAt = at + this.sessionPollDelay(state);
            void this.pollSession(telegram, opencode, state)
                .catch((error) => this.log.error('Durevcode wake poll failed:', error));
        }, delay);
        timer.unref?.();
        this.wakeTimers.set(sessionId, timer);
    }

    private scheduleLiveSessionTick(state: WatchedSession): void {
        if (this.agentStopping) return;
        const sessionId = state.session.id;
        if (this.liveWakeTimers.has(sessionId) || this.wakeTimers.has(sessionId)) return;
        if (pendingWakeDelayMs(state.nextPollAt, Date.now(), this.config.durevcode.pollMs) !== null) return;
        const timer = setTimeout(() => {
            this.liveWakeTimers.delete(sessionId);
            if (this.agentStopping || this.watched.get(sessionId) !== state) return;
            if (this.sessionTicks.has(sessionId)) {
                this.scheduleLiveSessionTick(state);
                return;
            }
            const telegram = this.getPlugin<TelegramBotPlugin>(PLUGIN_NAMES.TELEGRAM);
            const opencode = this.engineOrNull(state);
            if (!telegram || !opencode) return;
            const staleAfter = Math.max(this.config.durevcode.pollMs * SSE_RECONCILE_MULTIPLIER, 5000);
            const stale = this.eventStreamHealthyFor(state)
                && Date.now() - state.lastReconciliationAt >= staleAfter;
            void this.pollSession(telegram, opencode, state, stale ? undefined : { skipEventRead: true })
                .catch((error) => this.log.error('Durevcode live render failed:', error));
        }, WAKE_DEBOUNCE_MS);
        timer.unref?.();
        this.liveWakeTimers.set(sessionId, timer);
    }

    private async pollSchedule(): Promise<void> {
        const telegram = this.getPlugin<TelegramBotPlugin>(PLUGIN_NAMES.TELEGRAM);
        const opencode = this.engineOrNull();
        if (!telegram || !opencode) return;
        if (this.agentStopping) return;
        if (Date.now() - this.engineSwitchedAt < DurevcodeAgent.ENGINE_SWITCH_SETTLE_MS) return;
        this.startPollMaintenance(telegram, opencode);
        const now = Date.now();
        const due = [...this.watched.values()].filter((state) => state.nextPollAt <= now);
        if (due.length === 0) return;
        const startedAt = Date.now();
        this.pollRuns += 1;
        this.pollInFlight = true;
        try {
            const ticks = due.map((state) => {
                state.nextPollAt = now + this.sessionPollDelay(state);
                return this.pollSession(telegram, opencode, state);
            });
            await Promise.allSettled(ticks);
        } finally {
            this.pollRuns -= 1;
            this.pollInFlight = this.pollRuns > 0;
            this.pollLastAt = Date.now();
            this.pollLastMs = this.pollLastAt - startedAt;
            this.pollLastSessions = due.length;
            this.recordPollDuration(this.pollLastMs);
        }
    }

    private async pollTick(): Promise<void> {
        const telegram = this.getPlugin<TelegramBotPlugin>(PLUGIN_NAMES.TELEGRAM);
        const opencode = this.engineOrNull();
        if (!telegram || !opencode) return;
        if (this.agentStopping) return;
        if (Date.now() - this.engineSwitchedAt < DurevcodeAgent.ENGINE_SWITCH_SETTLE_MS) return;
        const states = [...this.watched.values()];
        const startedAt = Date.now();
        this.pollRuns += 1;
        this.pollInFlight = true;
        try {
            const now = Date.now();
            const ticks = states.map((state) => {
                state.nextPollAt = now + this.sessionPollDelay(state);
                return this.pollSession(telegram, opencode, state);
            });
            this.startPollMaintenance(telegram, opencode);
            await Promise.allSettled(ticks);
        } finally {
            this.pollRuns -= 1;
            this.pollInFlight = this.pollRuns > 0;
            this.pollLastAt = Date.now();
            this.pollLastMs = this.pollLastAt - startedAt;
            this.pollLastSessions = states.length;
            this.recordPollDuration(this.pollLastMs);
        }
    }

    private recordPollDuration(ms: number): void {
        if (!Number.isFinite(ms) || ms < 0) return;
        this.pollDurations.push(Math.round(ms));
        if (this.pollDurations.length > 100) this.pollDurations.splice(0, this.pollDurations.length - 100);
    }

    private pollP95Ms(): number {
        if (this.pollDurations.length === 0) return 0;
        const sorted = [...this.pollDurations].sort((a, b) => a - b);
        const index = Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1);
        return sorted[Math.max(0, index)];
    }

    private startPollMaintenance(telegram: TelegramBotPlugin, opencode: OpencodePlugin): void {
        this.launchBackgroundTask('health', 'health check', () => this.checkServerHealth(opencode));
        this.launchBackgroundTask('probe', 'topic probe', () => this.probeWatchedTopics(telegram));
        this.launchBackgroundTask('sync', 'session sync', () => this.syncSessions());
    }

    private launchBackgroundTask(key: string, label: string, run: () => Promise<void>): void {
        if (this.agentStopping || this.maintenanceInFlight.has(key)) return;
        const task = run().catch((error) => {
            this.log.error(`Durevcode ${label} failed:`, error);
        });
        this.maintenanceInFlight.set(key, task);
        this.backgroundTasks.add(task);
        const cleanup = (): void => {
            if (this.maintenanceInFlight.get(key) === task) this.maintenanceInFlight.delete(key);
            this.backgroundTasks.delete(task);
        };
        void task.then(cleanup, cleanup);
    }

    private async settleBackgroundTasks(): Promise<void> {
        while (this.backgroundTasks.size > 0) {
            await Promise.allSettled([...this.backgroundTasks]);
        }
    }

    private async pollSession(
        telegram: TelegramBotPlugin,
        _opencode: OpencodePlugin,
        state: WatchedSession,
        options?: { skipEventRead?: boolean },
    ): Promise<void> {
        if (this.agentStopping) return;
        const sessionId = state.session.id;
        const timeoutMs = optionalPositiveInt(process.env.DUREVCODE_SESSION_TICK_TIMEOUT_MS, SESSION_TICK_TIMEOUT_MS);
        if (this.sessionTicks.has(sessionId)) {
            const liveSeq = this.sessionTickLive.get(sessionId);
            const startedAt = this.sessionTickAt.get(sessionId);
            const age = startedAt !== undefined ? Date.now() - startedAt : 0;
            if (liveSeq !== undefined) {
                if (age < timeoutMs * 2) {
                    if (age >= timeoutMs && !this.sessionTickStuck.has(sessionId)) {
                        this.sessionTickStuck.add(sessionId);
                        this.log.warn(`Durevcode session tick for ${sessionId} exceeded ${timeoutMs}ms; waiting for it to finish.`);
                    }
                    return;
                }
                this.sessionTickStuck.add(sessionId);
                this.log.warn(
                    `Durevcode session tick for ${sessionId} is stuck for ${age}ms; starting a replacement tick and abandoning the old one.`,
                );
            } else {
                if (startedAt === undefined) return;
                if (age < timeoutMs) return;
                this.sessionTicks.delete(sessionId);
                this.sessionTickAt.delete(sessionId);
            }
        }
        this.sessionTickStuck.delete(sessionId);
        const seq = (this.sessionTickSeq.get(sessionId) ?? 0) + 1;
        this.sessionTickSeq.set(sessionId, seq);
        this.sessionTicks.add(sessionId);
        this.sessionTickLive.set(sessionId, seq);
        this.sessionTickAt.set(sessionId, Date.now());
        try {
            await this.runSessionTick(telegram, this.engineForState(state, _opencode), state, options);
        } finally {
            if (this.sessionTickLive.get(sessionId) === seq) this.sessionTickLive.delete(sessionId);
            if (this.sessionTickSeq.get(sessionId) === seq) {
                this.sessionTicks.delete(sessionId);
                this.sessionTickAt.delete(sessionId);
            }
        }
    }

    private async runSessionTick(
        telegram: TelegramBotPlugin,
        opencode: OpencodePlugin,
        state: WatchedSession,
        options?: { skipEventRead?: boolean },
    ): Promise<void> {
        if (this.agentStopping) return;
        if (this.isStaleEngineState(state)) return;
        if (this.plainLaneOnly(state)) return;
        if (
            this.engineKindOf(state) === 'durevengine'
            && state.threadId === null
            && this.plainLaneChatOfSession(state.session.id) === null
        ) {
            this.log.debug(`Durevcode DurevEngine session ${state.session.id} has no existing topic; no topic was created.`);
            return;
        }
        const tickMark = Date.now();
        try {
            if (options?.skipEventRead) {
                await this.updateLiveSession(telegram, state);
            } else {
                if (state.threadId === null) {
                    await this.ensureThreadId(telegram, state, Date.now() >= this.attachSuppressedUntil);
                }
                await this.updateSession(telegram, state, options);
                if (Date.now() - state.nativeActiveAt >= 5000) {
                    await this.hasActiveNativeSubagents(state).catch((error) => {
                        this.log.debug('Durevcode native subagent activity check failed:', errorText(error));
                    });
                }
                await this.flushContendedRuns(telegram, state);
                if (![...this.watched.values()].includes(state)) return;
                await this.pumpPrompts(telegram, opencode, state);
                await this.syncStopKeyboard(telegram, state);
                await this.pollPermissions(telegram, opencode, state);
                await this.pollQuestions(telegram, opencode, state);
                if (!state.modeSynced) await this.syncSessionMode(telegram, state);
                if (Date.now() - (this.gatedPermissionsAt.get(state.session.id) ?? 0) > GATED_PERMISSION_TTL_MS) {
                    void this.applyGatedPermissions(state.session.id, state.engine).catch((error) => {
                        this.log.debug('Durevcode permission refresh failed:', errorText(error));
                    });
                }
            }
        } catch (error) {
            if (!options?.skipEventRead) this.pollErrorCount += 1;
            this.log.error(`Durevcode update failed for session ${state.session.id}:`, error);
        }
        const tickMs = Date.now() - tickMark;
        if (tickMs > SLOW_TICK_MS) {
            const now = Date.now();
            if (now - (this.slowTickNoticedAt.get(state.session.id) ?? 0) >= SLOW_TICK_NOTICE_MS) {
                this.slowTickNoticedAt.set(state.session.id, now);
                this.evictOldestEntries(this.slowTickNoticedAt, TOMBSTONE_CAP);
                this.log.warn(`Durevcode slow session tick ${tickMs}ms (session=${state.session.id}).`);
            }
        }
    }

    private async checkServerHealth(
        opencode: Pick<OpencodePlugin, 'health' | 'storeError'>,
        kind: DurevengineKind = this.activeEngine,
    ): Promise<void> {
        if (this.agentStopping) return;
        try {
            await opencode.health();
            if (this.agentStopping) return;
            this.engineHealth.set(kind, { ok: true, at: Date.now(), error: null });
        } catch (error) {
            this.engineHealth.set(kind, {
                ok: false,
                at: Date.now(),
                error: String(errorText(error)),
            });
            if (this.serverOutageNoticed) return;
            this.log.warn(`Durevcode opencode server unreachable, retrying (source=${opencodeSourceDisplay(this.config.opencode.baseUrl)}).`);
            this.logServiceNotice(
                `${icon('warn')} opencode server unreachable, prompts are queued. Start it with: opencode serve --port 4096`,
            );
            this.serverOutageNoticed = true;
            return;
        }
        if (this.serverOutageNoticed) {
            this.serverOutageNoticed = false;
            this.logServiceNotice(`${checkIcon()} opencode server is back, streaming resumed.`);
        }
        const storeErr = typeof opencode.storeError === 'function' ? opencode.storeError() : null;
        if (storeErr) {
            this.engineHealth.set(kind, { ok: true, at: Date.now(), error: storeErr });
        } else {
            this.engineHealth.set(kind, { ok: true, at: Date.now(), error: null });
        }
        if (storeErr) {
            if (!this.storeOutageNoticed) {
                this.storeOutageNoticed = true;
                this.log.warn(`Durevcode opencode database unavailable: ${storeErr}`);
                this.logServiceNotice(`${icon('warn')} opencode database unavailable (${escapeHtml(storeErr)}). Streaming is degraded.`);
            }
        } else if (this.storeOutageNoticed) {
            this.storeOutageNoticed = false;
            this.logServiceNotice(`${checkIcon()} opencode database is back, streaming resumed.`);
        }
    }

    private logServiceNotice(text: string): boolean {
        this.log.warn(`Durevcode service notice: ${text.replace(/<[^>]+>/g, '')}`);
        return true;
    }

    private async inboundTopicRename(
        opencode: Pick<OpencodePlugin, 'renameSession'>,
        state: WatchedSession,
        rawName: string | undefined,
    ): Promise<void> {
        const name = (rawName || '').replace(/\s+/g, ' ').trim();
        if (!name) return;
        if (name === state.appliedTopicName) return;
        const tag = tagFromTopicName(name);
        if (tag !== null && tag !== sessionTagOf(state.session.id)) {
            this.log.debug(
                `Durevcode ignored a topic name that carries another session tag ` +
                    `(session=${state.session.id} thread=${state.threadId} tag=${tag}).`,
            );
            return;
        }
        state.userNamed = true;
        const title = parseTopicTitle(name, state.session.id, this.engineKindOf(state));
        let renamed = false;
        try {
            renamed = await opencode.renameSession(state.session.id, title);
        } catch (error) {
            this.log.debug('Durevcode topic rename failed:', errorText(error));
            this.savePersisted();
            return;
        }
        if (renamed) {
            state.session = { ...state.session, title };
            state.appliedTopicName = name;
        }
        this.savePersisted();
    }

    private async syncTopicName(telegram: TelegramBotPlugin, state: WatchedSession): Promise<void> {
        if (!this.isForumLane(state) || state.threadId === null) return;
        if (state.userNamed) return;
        if (this.chatBackoffMs(this.chatIdOf(state)) > 0) return;
        const edit = (telegram as unknown as { editForumTopic?: unknown }).editForumTopic;
        if (typeof edit !== 'function') return;
        const name = formatTopicName(state.session.title, state.session.id, this.engineKindOf(state));
        if (name === state.appliedTopicName) return;
        try {
            await telegram.editForumTopic({
                chat_id: this.chatIdOf(state),
                message_thread_id: state.threadId,
                name,
            });
            state.appliedTopicName = name;
            this.savePersisted();
            this.log.info(`Durevcode topic renamed (session=${state.session.id} thread=${state.threadId}): ${name.slice(0, 80)}`);
        } catch (error) {
            if (isTopicNotModifiedError(error)) {
                state.appliedTopicName = name;
                this.savePersisted();
                return;
            }
            if (isRateLimitError(error)) {
                this.absorbRateLimit('topic-rename', error, 'topic rename', state.session.id);
                return;
            }
            this.log.debug('Durevcode topic rename failed:', errorText(error));
        }
    }

    private async syncTopicEngineMark(
        telegram: TelegramBotPlugin,
        state: WatchedSession,
        rename: boolean,
        force = false,
    ): Promise<void> {
        if (!this.isForumLane(state) || state.threadId === null) return;
        if (this.chatBackoffMs(this.chatIdOf(state)) > 0) return;
        const edit = (telegram as unknown as { editForumTopic?: unknown }).editForumTopic;
        if (typeof edit !== 'function') return;
        const engine = this.engineKindOf(state);
        const key = `${state.session.id}:${state.threadId}`;
        if (!force && this.topicEngineMarks.get(key) === engine) return;
        const iconId = topicIconCustomEmojiId(engine);
        const base = rename && state.appliedTopicName ? state.appliedTopicName : undefined;
        const iconName = base !== undefined ? markTopicName(base, engine) : undefined;
        const currentName = state.appliedTopicName;
        const call = async (withIcon: boolean, name: string | undefined): Promise<void> => {
            const withName = name !== undefined && name !== currentName;
            if (!withIcon && !withName) return;
            await telegram.editForumTopic({
                chat_id: this.chatIdOf(state),
                message_thread_id: state.threadId as number,
                ...(withName ? { name } : {}),
                ...(withIcon ? { icon_custom_emoji_id: iconId } : {}),
            });
        };
        const commit = (name: string | undefined): void => {
            this.topicEngineMarks.set(key, engine);
            if (this.topicEngineMarks.size > 512) {
                for (const stale of [...this.topicEngineMarks.keys()].slice(0, 128)) this.topicEngineMarks.delete(stale);
            }
            if (name !== undefined) state.appliedTopicName = name;
            this.savePersisted();
        };
        const iconAllowed = !this.rejectedTopicIcons.has(iconId);
        try {
            if (iconAllowed) {
                await call(true, iconName);
            } else {
                await call(false, iconName);
            }
            commit(iconName);
            this.log.info(`Durevcode topic engine mark applied (session=${state.session.id} thread=${state.threadId} engine=${engine}).`);
        } catch (error) {
            if (isTopicNotModifiedError(error)) {
                commit(iconName);
                return;
            }
            if (isRateLimitError(error)) {
                this.absorbRateLimit('topic-mark', error, 'topic engine mark', state.session.id);
                return;
            }
            if (isThreadGoneError(error) || isThreadClosedError(error)) return;
            if (!iconAllowed) {
                this.log.debug('Durevcode topic engine mark failed:', errorText(error));
                return;
            }
            this.rejectedTopicIcons.add(iconId);
            try {
                await call(false, iconName);
                commit(iconName);
                this.log.warn(`Durevcode topic icon rejected, title kept plain (session=${state.session.id}, icon=${iconId}).`);
            } catch (retry) {
                if (isTopicNotModifiedError(retry)) {
                    commit(iconName);
                    return;
                }
                this.log.debug('Durevcode topic engine mark failed:', errorText(retry));
            }
        }
    }

    private async checkConfirm(
        telegram: TelegramBotPlugin,
        opencode: Pick<OpencodePlugin, 'hasMessage'> & Partial<Pick<OpencodePlugin, 'spawnRun' | 'storeError'>>,
        state: WatchedSession,
    ): Promise<void> {
        const en = this.lp(this.stateScope(state));
        const pending = state.confirming;
        if (!pending) return;
        if (opencode.storeError?.()) return;
        let landed = false;
        try {
            landed = await opencode.hasMessage(state.session.id, pending.messageId);
        } catch (error) {
            this.log.debug('Durevcode prompt confirm failed:', errorText(error));
            return;
        }
        if (landed) {
            state.confirming = null;
            this.log.info(`Durevcode prompt landed (session=${state.session.id} message=${pending.messageId}).`);
            return;
        }
        if (Date.now() - pending.since < CONFIRM_TIMEOUT_MS) return;
        state.confirming = null;
        if (state.stoppedByUser) {
            this.log.debug(
                `Durevcode dropped a stalled prompt cancelled while it was confirming ` +
                    `(session=${state.session.id} message=${pending.messageId}).`,
            );
            return;
        }
        if (this.config.opencode.cliFallback !== false) {
            try {
                if (await this.startCliRun(telegram, opencode, state, pending.text, true, Math.round((Date.now() - pending.since) / 1000), pending.key ?? '')) return;
            } catch (error) {
                this.log.debug('Durevcode CLI fallback failed:', errorText(error));
            }
        }
        const lane = this.promptLane.get(state.session.id) ?? [];
        lane.unshift(pending.lane ?? { replyTo: null, mention: '', uid: 0, chatId: this.config.durevcode.chatId });
        this.promptLane.set(state.session.id, lane);
        this.unshiftPrompt(state, pending.text, pending.at ?? pending.since, pending.key ?? '');
        this.savePersisted();
        this.log.error(
            `Durevcode prompt stalled: server accepted but is not processing it ` +
                `(session=${state.session.id} message=${pending.messageId}). ` +
                `Check the opencode serve log for "Failed to drain Session".`,
        );
        if (!pending.notified) {
            pending.notified = true;
            await this.safeReply(
                telegram,
                state,
                en.DRAIN_STALL_NOTICE,
            );
        }
    }

    private async updateLiveSession(telegram: TelegramBotPlugin, state: WatchedSession): Promise<void> {
        if (this.agentStopping || this.isStaleEngineState(state) || this.plainLaneOnly(state)) return;
        if (this.isForumLane(state) && state.threadId === null) return;
        if (state.finalized) {
            await this.flushEvents(telegram, state);
            if ((state.stopMessageId !== null || state.stopButtonOn) && this.chatBackoffMs(this.chatIdOf(state)) <= 0) {
                await this.syncStopKeyboard(telegram, state);
            }
            return;
        }
        await this.flushEvents(telegram, state);
        await this.syncLiveTool(telegram, state);
        if (this.chatBackoffMs(this.chatIdOf(state)) <= 0) await this.updateContext(telegram, state);
        if (state.turnComplete && await this.autoFinishIfDone(telegram, state)) return;
        await this.freeLimitNagTick(telegram, state);
        if (state.freeLimitGated) {
            await this.sendProgressTyping(telegram, state);
            await this.syncStopKeyboard(telegram, state);
            return;
        }
        await this.sendProgressTyping(telegram, state);
        await this.syncStopKeyboard(telegram, state);
        await this.syncThinkingMessage(telegram, state);
    }

    private async processSessionEvent(
        telegram: TelegramBotPlugin,
        state: WatchedSession,
        key: string,
        event: RadarEvent,
    ): Promise<boolean> {
        const known = state.knownParts.get(key);
        if (known !== undefined && known >= event.time) return false;
        const sig = eventSignature(event);
        const firstSeen = known === undefined;
        const wasEverSeen = state.seenPartKeys.has(key);
        state.seenPartKeys.add(key);
        if (state.seenPartKeys.size > 5000) {
            for (const stale of [...state.seenPartKeys].slice(0, 1000)) state.seenPartKeys.delete(stale);
        }
        state.knownParts.set(key, event.time);
        if (state.knownParts.size > 2000) {
            const oldest = [...state.knownParts.keys()].slice(0, 500);
            for (const stale of oldest) {
                state.knownParts.delete(stale);
                state.knownEventSig.delete(stale);
            }
        }
        if (this.engineReplayFloorAt > 0 && event.time <= this.engineReplayFloorAt) {
            state.knownEventSig.set(key, sig);
            return false;
        }
        if (this.stopQuiet(state)) return false;
        if (state.needsEventBaseline && event.time <= state.baselineAt) {
            state.knownEventSig.set(key, sig);
            return false;
        }
        if (state.replayFloorSealed && event.time <= state.replayFloorAt
            && (wasEverSeen || state.finalized)) {
            state.knownEventSig.set(key, sig);
            return false;
        }
        if (state.finalized && event.time <= state.finalizedAt) {
            state.knownEventSig.set(key, sig);
            return false;
        }
        const prevSig = state.knownEventSig.get(key);
        state.knownEventSig.set(key, sig);
        if (!firstSeen && prevSig === sig) {
            state.lastEventAt = Date.now();
            return false;
        }
        if (event.kind === 'reasoning') {
            this.applyEvent(state, event);
            state.thinkingActive = true;
            if (state.thinkingSince === null) state.thinkingSince = Date.now();
            const seq = reasoningEventSeq(key);
            const covered = event.delta && state.reasoningSnapshotSeq !== null
                && (seq ?? Number.MAX_SAFE_INTEGER) <= state.reasoningSnapshotSeq;
            if (!covered) {
                state.thinkingText = event.delta ? `${state.thinkingText}${event.text}` : event.text;
            }
            if (seq !== null) state.reasoningStoreSeq = Math.max(state.reasoningStoreSeq ?? 0, seq);
            state.thinkingDeltaAt = Date.now();
            this.armThinkingType(state);
            return true;
        }
        if (event.kind === 'tool') {
            if (firstSeen && !wasEverSeen) state.toolCalls += 1;
            if (event.tool === 'question') return false;
        }
        if (event.kind === 'user') {
            if (this.handleUserEvent(state, event)) return false;
        }
        this.applyEvent(state, event);
        if (event.kind === 'step') {
            if (isAbnormalStepFinish(event.finish)) await this.reportStepFailure(telegram, state, event.finish);
            return true;
        }
        if (event.kind === 'tool' && (event.status === 'running' || state.liveTool?.key === key || state.liveCandidates.has(key))) {
            this.routeLiveTool(state, key, event);
            return true;
        }
        if (event.kind === 'tool' && event.status !== 'running' && state.liveTool
            && state.liveTool.event.kind === 'tool'
            && event.tool === state.liveTool.event.tool
            && event.summary === state.liveTool.event.summary) {
            if (
                this.activeEngine === 'durevengine'
                && state.liveTool.messageId === null
                && !state.liveTool.done
            ) {
                state.liveTool.event = event;
                state.liveTool.done = true;
                return true;
            }
            state.liveTool = null;
        }
        this.requeueToolEvent(state, key, event);
        return true;
    }

    private async updateSession(
        telegram: TelegramBotPlugin,
        state: WatchedSession,
        options?: { skipEventRead?: boolean },
    ): Promise<void> {
        if (this.plainLaneOnly(state)) return;
        const opencode = this.engineOrNull(state);
        if (!opencode) return;

        let fresh: SessionRow | null = null;
        try {
            fresh = await opencode.getSession(state.session.id);
        } catch (error) {
            this.log.debug('Durevcode session read failed:', errorText(error));
            return;
        }
        if (!fresh) {
            state.missingReads += 1;
            if (state.missingReads >= 3) {
                this.log.warn(
                    `Durevcode session ${state.session.id} is gone in opencode ` +
                        `(thread=${state.threadId}), skipping it after ${state.missingReads} empty reads.`,
                );
                this.markTombstoned(state.session.id);
                this.watched.delete(state.session.id);
                delete this.persisted[state.session.id];
                this.dropSessionRefs(state.session.id);
                this.savePersisted();
            }
            return;
        }
        state.missingReads = 0;
        state.session = fresh;
        this.rememberStampState(state);
        await this.syncTopicName(telegram, state);
        await this.syncTopicEngineMark(telegram, state, true);
        await this.checkConfirm(telegram, opencode, state);

        let pairs: SessionEvent[] = [];
        if (!options?.skipEventRead) {
            try {
                pairs = await opencode.readEvents(state.session.id, EVENT_READ_LIMIT);
                state.lastReconciliationAt = Date.now();
            } catch (error) {
                this.pollErrorCount += 1;
                this.log.debug('Durevcode parts read failed:', errorText(error));
                return;
            }
        }

        let newestEventTime = state.replayFloorAt;
        for (const { key, event } of pairs) {
            const known = state.knownParts.get(key);
            if (known !== undefined && known >= event.time) continue;
            if (event.time > newestEventTime) newestEventTime = event.time;
            await this.processSessionEvent(telegram, state, key, event);
        }
        if (!options?.skipEventRead) {
            if (newestEventTime > state.replayFloorAt) state.replayFloorAt = newestEventTime;
            state.replayFloorSealed = true;
            state.needsEventBaseline = false;
        }

        if (state.finalized) {
            await this.flushEvents(telegram, state);
            if ((state.stopMessageId !== null || state.stopButtonOn) && this.chatBackoffMs(this.chatIdOf(state)) <= 0) {
                const stopBefore = state.stopMessageId;
                const buttonBefore = state.stopButtonOn;
                await this.syncStopKeyboard(telegram, state);
                if (state.stopMessageId !== stopBefore || state.stopButtonOn !== buttonBefore) {
                    this.savePersistedCoalesced();
                }
            }
            return;
        }

        try {
            const todos = (await opencode.readTodos(state.session.id))
                .slice(0, 12)
                .map((t) => ({ content: t.content, state: toTodoState(t.status) }));
            if (this.stopQuiet(state)) {
                state.todos = todos;
                state.needsTodoBaseline = false;
                state.pendingTodos = false;
            } else if (state.needsTodoBaseline) {
                state.todos = todos;
                state.needsTodoBaseline = false;
            } else if (JSON.stringify(todos) !== JSON.stringify(state.todos)) {
                state.todos = todos;
                state.pendingTodos = true;
            }
        } catch (error) {
            this.log.debug('Durevcode todos read failed:', errorText(error));
        }

        await this.flushEvents(telegram, state);
        await this.syncLiveTool(telegram, state);
        await this.refreshContextLimit(opencode, state);
        await this.refreshSnapshot(opencode, state);
        await this.updateContext(telegram, state);

        const idleFor = Date.now() - state.lastEventAt;
        const hasWork = state.toolCalls > 0 || state.lastText !== '';
        const autoMs = this.autoContinueMs();
        const maxNudges = this.config.durevcode.autoContinueMax ?? AUTO_CONTINUE_DEFAULT_MAX;
        const quietFor = Date.now() - Math.max(state.lastEventAt, state.lastNudgeAt);
        const canNudge = autoMs > 0 && hasWork && !state.turnComplete && !state.turnPending && state.autoNudges < maxNudges;

        if (process.env.DUREVCODE_WHIP_DEBUG === '1' && Date.now() - (this.whipDebugAt.get(state.session.id) ?? 0) > 5000) {
            this.whipDebugAt.set(state.session.id, Date.now());
            this.log.info(
                `Durevcode whip debug (session=${state.session.id}): quiet=${Date.now() - Math.max(state.lastEventAt, state.lastNudgeAt)}ms hasWork=${hasWork} turnComplete=${state.turnComplete} finalized=${state.finalized} nudges=${state.autoNudges} armed=${Date.now() - state.whipArmedAt < WHIP_ARMED_TTL_MS} liveTool=${state.liveTool ? (state.liveTool.event.kind === 'tool' ? state.liveTool.event.tool : state.liveTool.event.kind) : 'null'} thinking=${state.thinkingActive} pending=${state.pending.length} todos=${state.pendingTodos} perms=${state.knownPerms.length} questions=${state.knownQuestions.length} stopping=${state.stopping} stoppedByUser=${state.stoppedByUser} stoppedAtAge=${Date.now() - state.stoppedAt} confirming=${state.confirming === null ? 'null' : state.confirming.text} cliRun=${state.cliRun === null ? 'null' : 'run'} queue=${state.promptQueue.length} rateLimit=${this.chatBackoffMs(this.chatIdOf(state)) > 0}`,
            );
        }

        if (await this.autoFinishIfDone(telegram, state)) return;

        if (!state.finalized && canNudge && quietFor >= autoMs) {
            if (await this.autoContinue(telegram, opencode, state)) return;
        }

        if (!state.finalized && !state.turnPending && !canNudge && idleFor >= this.config.durevcode.idleSec * 1000 && hasWork && state.promptQueue.length === 0) {
            if (this.chatBackoffMs(this.chatIdOf(state)) > 0 || Date.now() < this.upstreamBackoffUntil) return;
            if (hasUnfinishedLiveTool(state, Date.now()) || state.liveCandidates.size > 0) return;
            if (this.contendedRuns.some((run) => run.ownerId === state.session.id && !run.finished)) return;
            if (await this.hasActiveNativeSubagents(state)) return;
            await this.finalizeSession(telegram, state);
            if (state.lastText !== '' && state.knownQuestions.length === 0 && state.knownPerms.length === 0) {
                await this.finishNotice(telegram, state);
            }
            return;
        }

        await this.freeLimitNagTick(telegram, state);
        if (state.freeLimitGated) {
            await this.sendProgressTyping(telegram, state);
            await this.syncStopKeyboard(telegram, state);
            return;
        }

        await this.sendProgressTyping(telegram, state);
        await this.syncStopKeyboard(telegram, state);
        await this.syncThinkingMessage(telegram, state);
    }

    private async probeWatchedTopics(telegram: TelegramBotPlugin): Promise<void> {
        if (this.agentStopping || !this.threadsEnabled) return;
        if (Date.now() < this.rateLimitedUntil) return;
        const now = Date.now();
        for (const [sessionId, state] of [...this.watched]) {
            if (this.agentStopping) return;
            if (state.threadId === null) continue;
            if (!this.isForumLane(state)) continue;
            if (this.chatBackoffMs(this.chatIdOf(state)) > 0) continue;
            if (now - (this.topicProbedAt.get(sessionId) ?? 0) < TOPIC_PROBE_MS) continue;
            if (!this.consumeTypingBudget()) continue;
            this.topicProbedAt.set(sessionId, now);
            try {
                await telegram.sendChatAction({
                    chat_id: this.chatIdOf(state),
                    message_thread_id: state.threadId,
                    action: 'typing',
                });
                this.goneStrikes.delete(state.session.id);
            } catch (error) {
                if (isThreadGoneError(error)) {
                    await this.markTopicGoneSuspect(telegram, state);
                    continue;
                }
                if (isRateLimitError(error)) {
                    this.absorbRateLimit('topic-send', error, 'topic probe', sessionId);
                    return;
                }
                this.log.debug(
                    `Durevcode topic probe failed (session=${sessionId}):`,
                    errorText(error),
                );
            }
        }
    }

    private hasActiveDispatch(state: WatchedSession): boolean {
        return state.promptQueue.length > 0 || state.cliRun !== null || state.confirming !== null;
    }

    private stopQuiet(state: WatchedSession): boolean {
        return Date.now() - state.stoppedAt < STOP_QUIET_MS;
    }

    private isSessionActive(state: WatchedSession): boolean {
        if (state.finalized) return false;
        if (state.stopping) return false;
        if (this.contendedRuns.some((run) => run.ownerId === state.session.id && !run.finished)) return true;
        if (this.hasActiveDispatch(state)) return true;
        if (this.stopQuiet(state)) return false;
        if (state.knownPerms.length > 0) return false;
        if (state.knownQuestions.length > 0) return false;
        if (state.pending.length > 0 || state.pendingTodos) return true;
        if (hasUnfinishedLiveTool(state, Date.now())) return true;
        return Date.now() - state.lastEventAt < WORKING_RECENCY_MS;
    }

    private wantStopButton(state: WatchedSession): boolean {
        if (state.finalized) return false;
        if (state.nativeActive) return true;
        if (this.contendedRuns.some((run) => run.ownerId === state.session.id && !run.finished)) return true;
        if (this.hasActiveDispatch(state)) return true;
        if (this.stopQuiet(state)) return false;
        if (state.pending.length > 0 || state.pendingTodos) return true;
        if (Date.now() - state.lastEventAt < WORKING_RECENCY_MS) return true;
        if (state.toolCalls > 0 || state.lastText !== '') return true;
        return false;
    }

    private consumeTypingBudget(): boolean {
        const now = Date.now();
        this.typingStamps = this.typingStamps.filter((at) => now - at < 60_000);
        if (this.typingStamps.length >= TYPING_BUDGET_PER_MIN) return false;
        this.typingStamps.push(now);
        return true;
    }

    private async sendProgressTyping(
        telegram: TelegramBotPlugin,
        state: WatchedSession,
    ): Promise<void> {
        if (this.config.durevcode.typingEnabled === false) return;
        if (this.isForumLane(state) && state.threadId === null) return;
        if (!this.isSessionActive(state)) return;
        if (this.chatBackoffMs(this.chatIdOf(state)) > 0) return;
        if (Date.now() - state.lastTypingAt < TYPING_COOLDOWN_MS) return;
        if (!this.consumeTypingBudget()) return;
        try {
            await telegram.sendChatAction({
                chat_id: this.chatIdOf(state),
                message_thread_id: this.isForumLane(state) ? (state.threadId ?? undefined) : undefined,
                action: 'typing',
            });
            state.lastTypingAt = Date.now();
            this.goneStrikes.delete(state.session.id);
        } catch (error) {
            if (isRateLimitError(error)) {
                this.absorbRateLimit('typing', error, 'typing', state.session.id);
                return;
            }
            if (state.threadId !== null && isThreadGoneError(error)) {
                await this.markTopicGoneSuspect(telegram, state);
                return;
            }
            this.log.debug('Durevcode typing failed:', errorText(error));
        }
    }

    private async refreshContextLimit(
        opencode: Pick<OpencodePlugin, 'getModelLimit'>,
        state: WatchedSession,
    ): Promise<void> {
        if (state.limitChecked) return;
        if (Date.now() < state.limitRetryAt) return;
        try {
            state.contextLimit = await opencode.getModelLimit(displayModel(state.session.model));
            state.limitChecked = true;
        } catch (error) {
            this.log.debug('Durevcode context limit failed:', errorText(error));
            state.contextLimit = null;
            state.limitRetryAt = Date.now() + CONTEXT_LIMIT_RETRY_MS;
        }
    }

    private async refreshSnapshot(
        opencode: Pick<OpencodePlugin, 'readContextSnapshot'>,
        state: WatchedSession,
    ): Promise<void> {
        try {
            state.snapshot = await opencode.readContextSnapshot(state.session.id);
        } catch (error) {
            this.log.debug('Durevcode context snapshot failed:', errorText(error));
            state.snapshot = null;
        }
    }

    private async refreshContext(telegram: TelegramBotPlugin, state: WatchedSession): Promise<void> {
        state.lastContextEditAt = 0;
        await this.updateContext(telegram, state);
    }

    private async updateContext(telegram: TelegramBotPlugin, state: WatchedSession): Promise<void> {
        if (this.isForumLane(state) && state.threadId === null) return;
        if (this.isSideBotLane(state)) return;
        if (this.chatBackoffMs(this.chatIdOf(state)) > 0) return;
        const budget = this.config.durevcode.dailyBudgetUsd;
        if (budget && budget > 0) {
            const day = new Date().toISOString().slice(0, 10);
            if (this.budgetWarnedDay !== day) {
                const total = [...this.watched.values()].reduce((sum, item) => sum + this.estimatedCostOf(item), 0);
                if (total >= budget) {
                    this.budgetWarnedDay = day;
                    await this.safeReply(telegram, state, this.lp(this.stateScope(state)).usageBudgetWarning(total, budget));
                }
            }
        }
        const text = this.renderContextText(state);
        const stamp = this.runtimeStampLine(this.stampForState(state));
        if (text === state.lastContextRendered && stamp === state.lastContextStamp) return;
        if (Date.now() - state.lastContextEditAt < CONTEXT_THROTTLE_MS && state.contextMessageId !== null) return;
        const want = this.wantStopButton(state);
        try {
            if (state.contextMessageId === null) {
                if (!(await this.sendFreshPin(telegram, state))) return;
            } else {
                if (this.chatPacer.backlog(this.chatIdOf(state)) > 2) return;
                if (this.chatPacer.delayMs(this.chatIdOf(state)) > CONTEXT_BACKLOG_SKIP_MS) return;
                this.rememberMessageStampInfo(this.chatIdOf(state), state.contextMessageId, this.stampForState(state));
                await telegram.editMessageText({
                    chat_id: this.chatIdOf(state),
                    message_id: state.contextMessageId,
                    text: wellFormed(text),
                    parse_mode: 'HTML',
                    reply_markup: want ? this.stopMarkup(state) : EMPTY_INLINE_MARKUP,
                });
                state.stopButtonOn = want;
            }
            state.lastContextRendered = text;
            state.lastContextStamp = stamp;
            state.lastContextEditAt = Date.now();
            state.consecutiveFailures = 0;
        } catch (error) {
            if (isMessageNotModifiedError(error)) {
                state.lastContextRendered = text;
                state.lastContextStamp = stamp;
                state.lastContextEditAt = Date.now();
                state.consecutiveFailures = 0;
                state.stopButtonOn = want;
                return;
            }
            if (isRateLimitError(error)) {
                this.absorbRateLimit('topic-edit', error, 'context', state.session.id);
                return;
            }
            if (isUpstreamServerError(error)) {
                state.lastContextEditAt = Date.now();
                this.log.debug(
                    `Durevcode context edit hit a transport error, keeping the pinned message ` +
                        `(session=${state.session.id}): ${errorText(error)}`,
                );
                return;
            }
            if (isMessageGoneError(error)) {
                this.log.warn(
                    `Durevcode context message gone, starting fresh ` +
                        `(chat=${this.config.durevcode.chatId} thread=${state.threadId} ` +
                        `message=${state.contextMessageId} session=${state.session.id}).`,
                );
                state.contextMessageId = null;
                state.consecutiveFailures = 0;
                this.savePersisted();
                await this.sendFreshPin(telegram, state);
                return;
            }
            if (state.threadId !== null && isThreadGoneError(error)) {
                await this.markTopicGoneSuspect(telegram, state);
                return;
            }
            state.consecutiveFailures += 1;
            if (state.consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
                this.log.warn(
                    `Durevcode context message unreachable, starting fresh ` +
                        `(chat=${this.config.durevcode.chatId} thread=${state.threadId} ` +
                        `message=${state.contextMessageId} session=${state.session.id}). ` +
                        `Check that the chat/topic exists and the bot can post there.`,
                );
                state.contextMessageId = null;
                state.consecutiveFailures = 0;
                this.savePersisted();
            } else {
                this.log.debug('Durevcode context update failed:', error);
            }
        }
    }

    private routeLiveTool(state: WatchedSession, key: string, event: RadarEvent): void {
        if (event.kind !== 'tool') return;
        const done = event.status !== 'running';
        const bench = isBenchShellTool(event);
        const live = state.liveTool;
        if (live && live.key === key) {
            live.event = event;
            live.done = done;
            if (done) this.abandonedTools.delete(`${state.session.id}|${key}`);
            return;
        }
        if (!done && !live) {
            if (bench || this.engineKindOf(state) === 'durevengine') {
                this.openLiveTool(state, key, event, Date.now());
                return;
            }
            const candidate = state.liveCandidates.get(key);
            if (candidate) {
                if (event.output !== candidate.event.output || event.summary !== candidate.event.summary) {
                    state.liveCandidates.delete(key);
                    this.openLiveTool(state, key, event, candidate.at);
                }
                return;
            }
            state.liveCandidates.set(key, { event, at: Date.now() });
            return;
        }
        if (done && !live) {
            const candidate = state.liveCandidates.get(key);
            if (candidate) {
                state.liveCandidates.delete(key);
                this.requeueToolEvent(state, key, event);
                return;
            }
        }
        this.requeueToolEvent(state, key, event);
    }

    private openLiveTool(state: WatchedSession, key: string, event: RadarEvent, startedAt: number): void {
        if (!state.buildMode) {
            this.requeueToolEvent(state, key, event);
            return;
        }
        const abandonToken = `${state.session.id}|${key}`;
        const abandonAt = this.abandonedTools.get(abandonToken);
        if (abandonAt !== undefined) {
            if (Date.now() - abandonAt < LIVE_ABANDON_COOLDOWN_MS) {
                this.requeueToolEvent(state, key, event);
                return;
            }
            this.abandonedTools.delete(abandonToken);
        }
        const pendingIdx = state.pendingKeys.get(key);
        if (pendingIdx !== undefined && pendingIdx < state.pending.length) {
            state.pending.splice(pendingIdx, 1);
            state.pendingKeys.delete(key);
            for (const [k, i] of state.pendingKeys) {
                if (i > pendingIdx) state.pendingKeys.set(k, i - 1);
            }
        }
        state.liveTool = {
            key,
            messageId: null,
            event,
            done: false,
            lastText: '',
            lastEditAt: 0,
            startedAt,
            failCount: 0,
            contentDirty: true,
        };
    }

    private promoteLiveCandidates(state: WatchedSession): void {
        if (state.liveTool || !state.buildMode) return;
        const now = Date.now();
        for (const [key, candidate] of state.liveCandidates) {
            if (now - candidate.at < LIVE_OPEN_AFTER_MS) continue;
            state.liveCandidates.delete(key);
            this.openLiveTool(state, key, candidate.event, candidate.at);
            return;
        }
    }

    private requeueToolEvent(state: WatchedSession, key: string, event: RadarEvent): void {
        const queuedIdx = state.pendingKeys.get(key);
        if (queuedIdx !== undefined && queuedIdx < state.pending.length) {
            const previous = this.eventAttribution.get(state.pending[queuedIdx]);
            if (previous) this.eventAttribution.set(event, previous);
            state.pending[queuedIdx] = event;
        } else {
            if (state.pending.length >= MAX_PENDING_EVENTS) {
                const cut = state.pending.length - MAX_PENDING_EVENTS + 1;
                const idxToKey = new Map<number, string>();
                for (const [queuedKey, idx] of state.pendingKeys) idxToKey.set(idx, queuedKey);
                state.pending.splice(0, cut);
                state.droppedEvents = (state.droppedEvents ?? 0) + cut;
                state.pendingKeys.clear();
                for (let idx = 0; idx < state.pending.length; idx += 1) {
                    const queuedKey = idxToKey.get(idx + cut);
                    if (queuedKey !== undefined) state.pendingKeys.set(queuedKey, idx);
                }
            }
            this.eventAttribution.set(event, this.timelineAttribution(state, event.time));
            state.pendingKeys.set(key, state.pending.length);
            state.pending.push(event);
        }
    }

    private abandonLiveTool(state: WatchedSession): void {
        const live = state.liveTool;
        if (!live) return;
        state.liveTool = null;
        this.abandonedTools.set(`${state.session.id}|${live.key}`, Date.now());
        if (this.abandonedTools.size > 512) {
            for (const [token, at] of this.abandonedTools) {
                if (Date.now() - at >= LIVE_ABANDON_COOLDOWN_MS) this.abandonedTools.delete(token);
            }
        }
        this.requeueToolEvent(state, live.key, live.event);
        this.log.debug(`Durevcode live tool abandoned, event requeued (session=${state.session.id}).`);
    }

    private async finalizeLiveCard(telegram: TelegramBotPlugin, state: WatchedSession): Promise<void> {
        const live = state.liveTool;
        if (!live || live.messageId === null || !live.event) return;
        if (this.chatBackoffMs(this.chatIdOf(state)) > 0) return;
        const stoppedEvent = live.event.kind === 'tool' ? { ...live.event, status: 'stopped' } : live.event;
        const text = formatLiveTool(
            stoppedEvent,
            Math.max(0, Math.floor((Date.now() - live.startedAt) / 1000)),
            this.lp(this.stateScope(state)).PLAN_LABEL,
            live.progressText ?? '',
        );
        if (!text) return;
        try {
            await telegram.editMessageText({
                chat_id: this.chatIdOf(state),
                message_id: live.messageId,
                text: wellFormed(text),
                parse_mode: 'HTML',
            });
        } catch (error) {
            if (!isMessageNotModifiedError(error) && !isMessageGoneError(error)) {
                this.log.debug('Durevcode live card final edit failed:', errorText(error));
            }
        }
    }

    private claimSharedBenchProgress(path: string, sessionId: string): boolean {
        const owner = this.benchProgressLeases.get(path);
        if (owner === undefined || owner === sessionId) {
            this.benchProgressLeases.set(path, sessionId);
            return true;
        }
        const ownerState = this.watched.get(owner);
        if (!ownerState || !ownerState.liveTool || ownerState.liveTool.done || !isBenchShellTool(ownerState.liveTool.event)) {
            this.benchProgressLeases.set(path, sessionId);
            return true;
        }
        return false;
    }

    private async syncLiveTool(telegram: TelegramBotPlugin, state: WatchedSession): Promise<void> {
        this.promoteLiveCandidates(state);
        const live = state.liveTool;
        if (!live) return;
        if (!live.done && Date.now() - live.startedAt > LIVE_TOOL_ABANDON_MS) {
            this.log.warn(
                `Durevcode live tool ${live.event.kind === 'tool' ? live.event.tool : live.event.kind} timed out ` +
                    `(session=${state.session.id}); releasing the card.`,
            );
            this.abandonLiveTool(state);
            return;
        }
        if (!state.buildMode) {
            this.abandonLiveTool(state);
            return;
        }
        const contentSig = liveContentSignature(live.event);
        if (contentSig !== live.lastContentSig) {
            live.lastContentSig = contentSig;
            live.contentDirty = true;
        }
        if (this.chatBackoffMs(this.chatIdOf(state)) > 0) return;
        if (!live.done && this.chatPacer.backlog(this.chatIdOf(state)) > 2) return;
        const now = Date.now();
        if (!live.done && this.liveToolRepaintOn() && isBenchShellTool(live.event)) {
            if (now - (live.progressAt ?? 0) >= BENCH_PROGRESS_READ_MS) {
                live.progressAt = now;
                const shared = sharedBenchProgressPath();
                const ownPaths = benchProgressPaths(state.session.id).filter((path) => path !== shared);
                let progress = ownPaths.length > 0 ? await readBenchProgress(ownPaths, live.startedAt - 10_000) : null;
                if (!progress && this.claimSharedBenchProgress(shared, state.session.id)) {
                    const sharedProgress = await readBenchProgress([shared], live.startedAt);
                    if (sharedProgress && sharedProgress.state === 'running') progress = sharedProgress;
                }
                if (progress) {
                    const key = benchProgressKey(progress);
                    if (key !== live.progressKey) {
                        live.progressKey = key;
                        live.progressText = formatBenchProgress(progress);
                        live.progressDirty = true;
                    }
                }
            }
        }
        if (!live.done && live.messageId !== null && (!this.liveToolRepaintOn() || (!live.progressDirty && !live.contentDirty && now - live.lastEditAt < LIVE_TIME_EDIT_MS))) return;
        const text = formatLiveTool(
            live.event,
            Math.max(0, Math.floor((now - live.startedAt) / 1000)),
            this.lp(this.stateScope(state)).PLAN_LABEL,
            live.progressText ?? '',
        );
        if (!text) {
            if (live.done) state.liveTool = null;
            return;
        }
        if (text === live.lastText) {
            live.progressDirty = false;
            live.contentDirty = false;
            if (live.done) state.liveTool = null;
            return;
        }
        const editThrottle = live.progressDirty ? BENCH_PROGRESS_EDIT_MS : LIVE_CONTENT_EDIT_MS;
        if (now - live.lastEditAt < editThrottle && !live.done) return;
        if (live.messageId === null) {
            if (live.posting) return;
            live.posting = true;
            const posting = state.liveTool;
            try {
                await this.clearThinkingMessage(telegram, state);
                if (state.liveTool !== posting) { live.posting = false; return; }
                live.messageId = await this.deliverMessage(telegram, state, text);
                if (state.liveTool !== posting) { live.posting = false; return; }
                live.lastText = text;
                live.lastEditAt = Date.now();
                live.failCount = 0;
                live.progressDirty = false;
                live.contentDirty = false;
                live.posting = false;
                if (live.done) state.liveTool = null;
            } catch (error) {
                live.posting = false;
                if (isBackoffGateSignal(error)) return;
                live.lastEditAt = Date.now();
                live.failCount += 1;
                this.log.debug('Durevcode live tool post failed:', errorText(error));
                if (live.failCount >= MAX_LIVE_FAILURES) this.abandonLiveTool(state);
            }
            return;
        }
        try {
            await telegram.editMessageText({
                chat_id: this.chatIdOf(state),
                message_id: live.messageId,
                text: wellFormed(text),
                parse_mode: 'HTML',
            });
            if (state.liveTool !== live) return;
            live.lastText = text;
            live.lastEditAt = Date.now();
            live.failCount = 0;
            live.progressDirty = false;
            live.contentDirty = false;
            if (live.done) state.liveTool = null;
        } catch (error) {
            if (isBackoffGateSignal(error)) return;
            if (isMessageNotModifiedError(error)) {
                live.lastText = text;
                live.lastEditAt = Date.now();
                live.failCount = 0;
                live.progressDirty = false;
                live.contentDirty = false;
                if (live.done) state.liveTool = null;
                return;
            }
            if (isRateLimitError(error)) {
                this.absorbRateLimit('topic-edit', error, 'live tool', state.session.id);
                return;
            }
            if (isMessageGoneError(error)) {
                live.messageId = null;
                live.failCount = 0;
                this.log.debug('Durevcode live tool message gone, will repost.');
                return;
            }
            live.failCount += 1;
            this.log.debug('Durevcode live tool edit failed:', errorText(error));
            if (live.failCount >= MAX_LIVE_FAILURES) this.abandonLiveTool(state);
        }
    }

    private async flushEvents(telegram: TelegramBotPlugin, state: WatchedSession): Promise<void> {
        if (state.flushing) return;
        state.flushing = true;
        try {
            await this.runFlushEvents(telegram, state);
            if (this.persistedSaveTimer !== null) this.flushCoalescedSave();
        } finally {
            state.flushing = false;
        }
    }

    private async runFlushEvents(telegram: TelegramBotPlugin, state: WatchedSession): Promise<void> {
        await this.flushPriorityReplies(telegram, state);
        if (this.chatBackoffMs(this.chatIdOf(state)) > 0) return;
        if (Date.now() < state.pendingRetryAt) return;
        const dropped = state.droppedEvents ?? 0;
        if (state.pending.length === 0 && !state.pendingTodos && dropped === 0) return;
        const todos = state.pendingTodos ? state.todos : null;
        const body = formatConsoleBatch(state.pending, todos, this.lp(this.stateScope(state)).PLAN_LABEL);
        const text = [dropped > 0 ? this.lp(this.stateScope(state)).outputDropped(dropped) : '', body]
            .filter((part) => part !== '')
            .join('\n');
        if (!text) {
            state.pending = [];
            state.pendingKeys.clear();
            state.pendingTodos = false;
            state.droppedEvents = 0;
            return;
        }
        const now = Date.now();
        state.recentDelivered = state.recentDelivered.filter((entry) => now - entry.at < DELIVERY_DEDUP_MS);
        const batchSig = deliverySignature(
            `${[...state.pendingKeys.keys()].sort().join(',')}|${text}${state.pendingTodos ? '|todos' : ''}`,
        );
        if (state.recentDelivered.some((entry) => entry.sig === batchSig)) {
            this.log.warn(`Durevcode duplicate batch suppressed (session=${state.session.id}).`);
            state.pending = [];
            state.pendingKeys.clear();
            state.pendingTodos = false;
            state.droppedEvents = 0;
            return;
        }
        const urgentDurevTool = this.engineKindOf(state) === 'durevengine'
            && state.pending.some((event) => event.kind === 'tool');
        if (!urgentDurevTool && Date.now() - state.lastEventMessageAt < this.pressurePaced(EVENT_THROTTLE_MS)) return;
        const flushed = state.pending.slice();
        const flushedTodos = state.pendingTodos;
        const flushedTodosRef = state.todos;
        const flushedCount = flushed.length + (flushedTodos ? 1 : 0);
        const flushedIdxToKey = new Map<number, string>();
        for (const [key, idx] of state.pendingKeys) flushedIdxToKey.set(idx, key);
        const flushedKeys = flushed.map((_, idx) => flushedIdxToKey.get(idx));
        try {
            const flushMark = Date.now();
            const substantive = flushed.some(
                (event) => event.kind === 'text' || event.kind === 'files' || (event.kind === 'tool' && event.output !== ''),
            );
            const { text: answer, command: stopCommand } = takeStopCommand(text);
            if (answer && !state.digestTurn) {
                const lead = this.leadAttribution(flushed);
                const scope = this.stateScope(state);
                const group = this.settingBool('answerFanout', scope) ? this.fanoutGroups.get(state.session.id) : undefined;
                const extraLeads: PromptAttribution[] = [];
                if (group && this.settingBool('leadMention', scope)) {
                    for (const sessionId of [...group.followers]) {
                        const follow = this.fanoutFollows.get(sessionId);
                        if (follow && follow.primary === state.session.id) {
                            extraLeads.push(follow.attribution);
                        } else {
                            this.fanoutFollows.delete(sessionId);
                            group.followers.delete(sessionId);
                        }
                    }
                    for (const hold of group.holds) extraLeads.push(hold);
                }
                const leadText = [this.answerLead(lead, scope), ...extraLeads.map((item) => this.answerLead(item, scope))].filter((part) => part !== '').join(' ');
                const answerText = leadText ? `${leadText} ${answer}` : answer;
                await this.deliverFreshPart(
                    telegram,
                    state,
                    answerText,
                    this.quotedTarget(lead, scope),
                    flushedKeys.filter((key): key is string => typeof key === 'string').join(','),
                );
                if (extraLeads.length === 0) await this.mirrorAnswerToFollowers(telegram, state, answer);
            }
            if (stopCommand && !state.digestTurn) {
                await this.deliverFreshPart(telegram, state, stopCommand);
                const opencode = this.engineOrNull(state);
                await this.stopActiveTarget(telegram, opencode ?? {}, state);
            }
            this.rememberDeliveredKeys(state, flushedKeys);
            this.log.info(
                `Durevcode events delivered (session=${state.session.id} count=${flushedCount} in ${Date.now() - flushMark}ms).`,
            );
            const flushedSet = new Set(flushed);
            const flushedFlags = state.pending.map((entry) => flushedSet.has(entry));
            const oldIdxToKey = new Map<number, string>();
            for (const [key, oldIdx] of state.pendingKeys) oldIdxToKey.set(oldIdx, key);
            const survived: RadarEvent[] = [];
            const survivedKeys = new Map<string, number>();
            for (let idx = 0; idx < state.pending.length; idx += 1) {
                if (flushedFlags[idx]) continue;
                survived.push(state.pending[idx]);
                const key = oldIdxToKey.get(idx);
                if (key !== undefined) survivedKeys.set(key, survived.length - 1);
            }
            state.pending = survived;
            state.pendingKeys = survivedKeys;
            if (flushedTodos && state.todos === flushedTodosRef) state.pendingTodos = false;
            state.lastEventMessageAt = Date.now();
            state.pendingRetryAt = 0;
            state.droppedEvents = 0;
            this.upstreamFailures = 0;
            this.rememberDelivery(state, batchSig);
            this.savePersistedCoalesced();
            if (substantive) await this.clearThinkingMessage(telegram, state);
        } catch (error) {
            if (isBackoffGateSignal(error)) return;
            if (isAmbiguousDeliveryError(error) && !isUpstreamServerError(error)) {
                this.log.warn(
                    `Durevcode event delivery is uncertain and was not retried ` +
                        `(session=${state.session.id}): ${errorText(error)}`,
                );
                this.dropFlushedEvents(state, flushed, flushedTodos, flushedTodosRef, flushedKeys, batchSig);
                return;
            }
            if (isThreadClosedError(error)) {
                state.pendingRetryAt = Date.now() + 60_000;
                this.log.warn(`Durevcode topic closed, retrying delivery later (session=${state.session.id}).`);
                return;
            }
            if (error instanceof Error && error.message.includes('Durevcode topic missing')) {
                state.pendingRetryAt = Date.now() + 60_000;
                this.log.warn(`Durevcode topic missing, new topics are disabled; retrying later (session=${state.session.id}).`);
                return;
            }
            if (isRateLimitError(error)) {
                this.absorbRateLimit('topic-send', error, 'events', state.session.id);
            } else {
                if (isUpstreamServerError(error)) {
                    this.upstreamFailures += 1;
                    const backoffMs = Math.min(UPSTREAM_BACKOFF_MAX_MS, 1000 * 2 ** Math.min(this.upstreamFailures, 6));
                    this.upstreamBackoffUntil = Math.max(this.upstreamBackoffUntil, Date.now() + backoffMs);
                    this.log.warn(
                        `Durevcode telegram upstream failed (${this.upstreamFailures} in a row), backing off ${backoffMs}ms (session=${state.session.id}): ${errorText(error)}`,
                    );
                    return;
                }
                this.log.debug('Durevcode events send failed:', errorText(error));
            }
        }
    }

    private autoContinueMs(): number {
        const raw = this.config.durevcode.autoContinueSec;
        if (raw === undefined) return 0;
        const parsed = Math.floor(raw * 1000);
        if (!Number.isFinite(parsed) || parsed <= 0) return 0;
        return Math.max(parsed, AUTO_CONTINUE_MIN_MS);
    }

    private autoContinueBlocked(state: WatchedSession): boolean {
        if (state.session.external === true) return true;
        if (state.finalized) return true;
        if (state.lastStepErrorAt !== 0) return true;
        if (state.promptQueue.length > 0) return true;
        if (state.cliRun) return true;
        if (state.confirming) return true;
        if (state.stopping) return true;
        if (state.stoppedByUser) return true;
        if (this.stopQuiet(state)) return true;
        if (state.pending.length > 0 || state.pendingTodos) return true;
        if (hasUnfinishedLiveTool(state, Date.now())) return true;
        if (state.thinkingActive && Date.now() - state.lastEventAt < this.autoContinueMs()) return true;
        if (state.knownPerms.length > 0) return true;
        if (state.knownQuestions.length > 0) return true;
        return false;
    }

    private async autoContinue(
        telegram: TelegramBotPlugin,
        opencode: Pick<OpencodePlugin, 'sendPrompt'>,
        state: WatchedSession,
    ): Promise<boolean> {
        const en = this.lp(this.stateScope(state));
        if (this.autoContinueBlocked(state)) return false;
        const armed = Date.now() - state.whipArmedAt < WHIP_ARMED_TTL_MS;
        state.autoNudges += 1;
        state.lastNudgeAt = Date.now();
        state.turnComplete = false;
        state.turnFinishedAt = 0;
        if (!armed) {
            state.whipArmedAt = Date.now();
            state.laneReplyTo = null;
            state.laneMention = '';
            state.turnReplyTo = null;
            state.turnMention = '';
            this.enqueuePrompt(state, en.AUTO_CONTINUE_TEXT);
        }
        this.log.info(
            `Durevcode auto-continue #${state.autoNudges} after quiet stretch (session=${state.session.id} thread=${state.threadId}).`,
        );
        await this.pumpPrompts(telegram, opencode, state);
        state.turnPending = false;
        await this.sendWhipSticker(telegram, state);
        return true;
    }

    private async sendWhipSticker(
        telegram: TelegramBotPlugin,
        state: WatchedSession,
    ): Promise<void> {
        const sticker = this.config.durevcode.whipSticker ?? WHIP_STICKER_DEFAULT;
        const emojiId = this.config.durevcode.whipEmojiId ?? WHIP_EMOJI_DEFAULT;
        if (this.isForumLane(state) && state.threadId === null) return;
        if (this.chatBackoffMs(this.chatIdOf(state)) > 0) return;
        try {
            if (emojiId) {
                await telegram.sendMessage({
                    chat_id: this.chatIdOf(state),
                    message_thread_id: this.isForumLane(state) ? (state.threadId ?? undefined) : undefined,
                    text: '🤨',
                    entities: [{ offset: 0, length: 2, type: 'custom_emoji', custom_emoji_id: emojiId }],
                    disable_notification: true,
                });
            } else {
                await telegram.sendSticker({
                    chat_id: this.chatIdOf(state),
                    message_thread_id: this.isForumLane(state) ? (state.threadId ?? undefined) : undefined,
                    sticker,
                    disable_notification: true,
                });
            }
        } catch (error) {
            if (isRateLimitError(error)) {
                this.absorbRateLimit('whip', error, 'whip sticker', state.session.id);
                return;
            }
            if (state.threadId !== null && isThreadGoneError(error)) {
                await this.markTopicGoneSuspect(telegram, state);
                return;
            }
            this.log.debug('Durevcode whip sticker failed:', errorText(error));
        }
    }

    private async freeLimitNagTick(telegram: TelegramBotPlugin, state: WatchedSession): Promise<void> {
        if (!state.freeLimitGated) return;
        if (Date.now() < state.serverErrorAt + MODEL_ERROR_DETAIL_MS) {
            if (state.lastEventAt > state.serverErrorAt) {
                state.freeLimitGated = false;
                return;
            }
        } else {
            state.freeLimitGated = false;
            return;
        }
        const now = Date.now();
        if (now - state.freeLimitNagAt < FREE_LIMIT_NAG_MS) return;
        state.freeLimitNagAt = now;
        const en = this.lp(this.stateScope(state));
        const engine = this.noticeEngine(state);
        const notice = `${en.opencodeModelError(en.modelErrorNotice(state.serverErrorText ?? '', engine), engine)}`;
        await this.safeReply(telegram, state, notice);
        await this.sendWhipSticker(telegram, state);
    }

    private async autoFinishIfDone(telegram: TelegramBotPlugin, state: WatchedSession): Promise<boolean> {
        const block = (reason: string): false => {
            if (state.turnComplete && state.lastAutoFinishBlock !== reason) {
                state.lastAutoFinishBlock = reason;
                this.log.debug(`Durevcode auto-finish waiting (session=${state.session.id} reason=${reason}).`);
            }
            return false;
        };
        if (!this.settingBool('autoFinish', this.stateScope(state))) return block('disabled');
        if (Date.now() - this.engineSwitchedAt < DurevcodeAgent.ENGINE_SWITCH_SETTLE_MS) return block('engine-settle');
        if (state.turnPending) return block('turn-pending');
        if (!state.turnComplete) {
            state.lastAutoFinishBlock = '';
            return false;
        }
        if (state.lastText === '') return block('no-answer');
        if (this.engineKindOf(state) === 'durevengine' && !state.answerSinceTool) return block('no-answer-after-tool');
        if (state.finalized || state.stopping) return block('already-closed');
        if (state.promptQueue.length > 0 || state.confirming || state.cliRun) return block('active-dispatch');
        if (state.pending.length > 0 || state.pendingTodos) return block('pending-delivery');
        if (hasUnfinishedLiveTool(state, Date.now())) return block('live-tool');
        if (state.knownQuestions.length > 0 || state.knownPerms.length > 0) return block('user-input');
        if (this.contendedRuns.some((run) => run.ownerId === state.session.id && !run.finished)) return block('subagent-run');
        if (await this.hasActiveNativeSubagents(state)) return block('native-subagent');
        if (this.stopQuiet(state)) return block('stop-quiet');
        if (this.chatBackoffMs(this.chatIdOf(state)) > 0) return block('chat-backoff');
        state.lastAutoFinishBlock = '';
        this.log.info(`Durevcode finished a turn on its own (session=${state.session.id} thread=${state.threadId}).`);
        await this.finalizeSession(telegram, state);
        await this.finishNotice(telegram, state);
        return true;
    }

    private async finalizeSession(
        telegram: TelegramBotPlugin,
        state: WatchedSession,
    ): Promise<void> {
        state.finalized = true;
        state.finalizedAt = Date.now();
        state.turnPending = false;
        void this.finalizeLiveCard(telegram, state)
            .catch((error) => this.log.debug('Durevcode live card finalize failed:', errorText(error)));
        state.liveTool = null;
        state.liveCandidates.clear();
        this.endFanoutGroup(state);
        this.resetPromptLane(state);
        this.log.info(`Durevcode finalized session ${state.session.id}`);
        await this.clearThinkingMessage(telegram, state);
        await this.boundaryGap(400, 500);
        await this.refreshContext(telegram, state);
        await this.boundaryGap(400, 500);
        await this.syncStopKeyboard(telegram, state);
        this.savePersisted();
    }
}
