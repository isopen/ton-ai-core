import './console-stamp';
import { spawn as nodeSpawn } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { DurevcodeAgent, DurevcodeConfig, WHIP_EMOJI_DEFAULT } from './agent';
import type { DurevengineKind } from './engine-registry';
import { normalizeEngineKind } from './engine-registry';
import { CHAT_PACER_DEFAULTS } from './governor';
import { CLOUDRU_DEFAULT_MODEL } from '@ton-ai/cloudru';
import { GIGACHAT_DEFAULT_MODEL } from '@ton-ai/gigachat';
import { HUGGINGFACE_DEFAULT_MODEL } from '@ton-ai/huggingface';
import type { HuggingFaceConfig, HuggingFaceDtype } from '@ton-ai/huggingface';
import { OPENCODE_SERVER_DEFAULT_URL } from '@ton-ai/opencode';
import { acquireDurevcodeLock, lockPathFor, releaseDurevcodeLock, sharedChatLockPath, DurevcodeLock } from './lock';
import { AGENT_EVENTS, PLUGIN_EVENTS } from '@ton-ai/core';
import type { McpProcess, McpProcessSpawner, McpServerConfig } from '@ton-ai/core';

function loadDotEnv(): void {
    const file = join(__dirname, '.env');
    if (!existsSync(file)) return;
    for (const line of readFileSync(file, 'utf8').split('\n')) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const eq = trimmed.indexOf('=');
        if (eq <= 0) continue;
        const key = trimmed.slice(0, eq).trim().replace(/^export\s+/, '');
        let value = trimmed.slice(eq + 1).trim();
        if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
            value = value.slice(1, -1);
        } else if (value.length >= 2 && value.startsWith("'") && value.endsWith("'")) {
            value = value.slice(1, -1);
        }
        if (!(key in process.env)) {
            process.env[key] = value;
        }
    }
}

loadDotEnv();

function required(name: string): string {
    const value = process.env[name];
    if (!value) {
        console.error(`Error: ${name} is not set in environment variables`);
        process.exit(1);
    }
    return value;
}

function optionalInt(name: string, fallback: number, min?: number, max?: number): number {
    const raw = process.env[name];
    if (!raw) return fallback;
    if (!/^-?\d+$/.test(raw.trim())) return fallback;
    const parsed = Number.parseInt(raw.trim(), 10);
    if (!Number.isFinite(parsed)) return fallback;
    const bounded = min !== undefined && parsed < min ? min : parsed;
    return max !== undefined && bounded > max ? max : bounded;
}

function optionalFloat(name: string, fallback: number, min?: number, max?: number): number {
    const raw = process.env[name];
    if (!raw) return fallback;
    const parsed = Number(raw.trim());
    if (!Number.isFinite(parsed)) return fallback;
    const bounded = min !== undefined && parsed < min ? min : parsed;
    return max !== undefined && bounded > max ? max : bounded;
}

function optionalFlag(name: string, fallback: boolean): boolean {
    const raw = process.env[name];
    if (raw === undefined || raw.trim() === '') return fallback;
    const value = raw.trim().toLowerCase();
    if (['1', 'true', 'yes', 'on'].includes(value)) return true;
    if (['0', 'false', 'no', 'off'].includes(value)) return false;
    return fallback;
}

function engineKind(): DurevengineKind | undefined {
    return normalizeEngineKind(process.env.DUREVCODE_ENGINE);
}

function claudePermissionMode(): 'acceptEdits' | 'auto' | 'bypassPermissions' | 'manual' | 'dontAsk' | 'plan' {
    const raw = (process.env.DUREVCODE_CLAUDECODE_PERMISSION_MODE || '').trim();
    return raw === 'auto' || raw === 'bypassPermissions' || raw === 'manual'
        || raw === 'dontAsk' || raw === 'plan' ? raw : 'acceptEdits';
}

function dseekPermissionMode(): 'read-only' | 'workspace-write' | 'danger-full-access' {
    const raw = (process.env.DUREVCODE_DSEEK_PERMISSION_MODE || '').trim().toLowerCase();
    if (raw === 'read-only' || raw === 'readonly' || raw === 'plan') return 'read-only';
    if (raw === 'danger-full-access' || raw === 'full-access' || raw === 'full' || raw === 'bypasspermissions') return 'danger-full-access';
    return 'workspace-write';
}

function codexPermissionMode(): 'read-only' | 'workspace-write' | 'danger-full-access' {
    const raw = (process.env.DUREVCODE_CODEX_PERMISSION_MODE || '').trim().toLowerCase();
    if (raw === 'read-only' || raw === 'readonly' || raw === 'plan') return 'read-only';
    if (raw === 'danger-full-access' || raw === 'full-access' || raw === 'full' || raw === 'bypasspermissions') return 'danger-full-access';
    return 'workspace-write';
}

function engineProviderKind(): 'cloudru' | 'gigachat' | 'huggingface' | 'modelsdev' | undefined {
    const raw = (process.env.DUREVCODE_ENGINE_PROVIDER || '').trim().toLowerCase();
    const provider = raw === 'opencode' ? 'modelsdev' : raw;
    return provider === 'cloudru' || provider === 'gigachat' || provider === 'huggingface' || provider === 'modelsdev' ? provider : undefined;
}

function engineToolMode(): 'auto' | 'native' | 'text' | undefined {
    const raw = (process.env.DUREVCODE_ENGINE_TOOL_MODE || '').trim().toLowerCase();
    return raw === 'auto' || raw === 'native' || raw === 'text' ? raw : undefined;
}

function huggingfaceDevice(): HuggingFaceConfig['device'] {
    const raw = (process.env.HUGGINGFACE_DEVICE || '').trim().toLowerCase();
    return raw === 'auto' || raw === 'cpu' || raw === 'wasm' || raw === 'webgpu' || raw === 'gpu' ? raw : undefined;
}

function huggingfaceDtype(): HuggingFaceDtype | undefined {
    const raw = (process.env.HUGGINGFACE_DTYPE || '').trim().toLowerCase();
    return raw === 'auto' || raw === 'fp32' || raw === 'fp16' || raw === 'q8' || raw === 'int8'
        || raw === 'uint8' || raw === 'q4' || raw === 'bnb4' || raw === 'q4f16' ? raw : undefined;
}

function botLang(): 'en' | 'ru' | 'zh' | 'hi' {
    const raw = (process.env.DUREVCODE_LANG || '').trim().toLowerCase();
    return raw === 'ru' || raw === 'zh' || raw === 'hi' ? raw : 'en';
}

function chatLang(): 'bot' | 'en' | 'ru' | 'zh' | 'hi' {
    const raw = (process.env.DUREVCODE_CHAT_LANG || '').trim().toLowerCase();
    return raw === 'en' || raw === 'ru' || raw === 'zh' || raw === 'hi' ? raw : 'bot';
}

function userIdList(): number[] {
    return (process.env.DUREVCODE_ALLOWED_USERS ?? '')
        .split(',')
        .map((id) => id.trim())
        .filter((id) => /^-?\d+$/.test(id))
        .map((id) => Number.parseInt(id, 10))
        .filter((id) => Number.isSafeInteger(id));
}

function sessionIdList(): string[] {
    const single = process.env.DUREVCODE_SESSION_ID?.trim();
    const multiple = (process.env.DUREVCODE_SESSION_IDS ?? '')
        .split(',')
        .map((id) => id.trim())
        .filter((id) => id.length > 0);
    if (single && !multiple.includes(single)) multiple.push(single);
    return multiple;
}

const nodeProcessSpawner: McpProcessSpawner = (command, args, options) =>
    nodeSpawn(command, args, {
        env: { ...process.env, ...(options.env ?? {}) },
        cwd: options.cwd,
        stdio: ['pipe', 'pipe', 'pipe'],
    }) as unknown as McpProcess;

function ragMcpServers(): Record<string, McpServerConfig> | undefined {
    const server = process.env.DUREVCODE_RAG_SERVER?.trim();
    if (!server) return undefined;
    const command = process.env.DUREVCODE_RAG_NODE?.trim() || process.execPath;
    const memoryFile = process.env.DUREVCODE_RAG_MEMORY_FILE?.trim();
    return {
        'rag-memory': {
            transport: 'stdio',
            spawn: nodeProcessSpawner,
            command,
            args: [server],
            ...(memoryFile ? { env: { RAG_MEMORY_FILE: memoryFile } } : {}),
        },
    };
}

const maxSessionsDefault = optionalInt('DUREVCODE_MAX_SESSIONS', 5, 0, 128);

const config: DurevcodeConfig = {
    name: 'durevcode',
    plugins: {},
    ...(ragMcpServers() ? { mcpServers: ragMcpServers() } : {}),
    telegram: {
        token: process.env.TELEGRAM_BOT_API_TOKEN || '',
        pollingTimeout: 30,
        pollingLimit: 100,
        retryOnError: true,
        maxRetries: 0,
        requestTimeoutMs: optionalInt('TELEGRAM_REQUEST_TIMEOUT_MS', 30000, 1000, 300000),
        proxyUrl: process.env.DUREVCODE_TELEGRAM_PROXY || undefined,
    },
    opencode: {
        baseUrl: process.env.OPENCODE_SERVER_URL || OPENCODE_SERVER_DEFAULT_URL,
        timeoutMs: optionalInt('OPENCODE_TIMEOUT_MS', 10000, 1000, 300000),
        maxRetries: optionalInt('OPENCODE_MAX_RETRIES', 2, 0, 10),
        dbPath: process.env.DUREVCODE_DB_PATH || join(homedir(), '.local', 'share', 'opencode', 'opencode.db'),
        autoServe: optionalFlag('OPENCODE_AUTO_SERVE', true),
        binPath: process.env.OPENCODE_BIN || 'opencode',
        serverUsername: process.env.OPENCODE_SERVER_USERNAME || 'opencode',
        serverPassword: process.env.OPENCODE_SERVER_PASSWORD || '',
        cliFallback: optionalFlag('OPENCODE_CLI_FALLBACK', true),
        cliFirst: optionalFlag('DUREVCODE_CLI_FIRST', false),
    },
    claudecode: {
        binPath: process.env.DUREVCODE_CLAUDECODE_BIN || 'claude',
        model: process.env.DUREVCODE_CLAUDECODE_MODEL || 'opencode-go/claude-haiku-5-5',
        permissionMode: claudePermissionMode(),
        allowedTools: process.env.DUREVCODE_CLAUDECODE_ALLOWED_TOOLS || 'Read,Write,Edit,Glob,Grep,Bash,Skill',
        disallowedTools: process.env.DUREVCODE_CLAUDECODE_DISALLOWED_TOOLS || undefined,
        secretGuard: optionalFlag('DUREVCODE_CLAUDECODE_SECRET_GUARD', true),
        permissionBridge: optionalFlag('DUREVCODE_CLAUDECODE_PERMISSION_BRIDGE', true),
        permissionTimeoutMs: optionalInt('DUREVCODE_CLAUDECODE_PERMISSION_TIMEOUT_MS', 300000, 1000, 1800000),
        timeoutMs: optionalInt('DUREVCODE_CLAUDECODE_TIMEOUT_MS', 300000, 1000, 1800000),
        maxTurns: optionalInt('DUREVCODE_CLAUDECODE_MAX_TURNS', 30, 1, 200),
        statePath: process.env.DUREVCODE_CLAUDECODE_STATE_PATH || join(homedir(), '.local', 'share', 'durevcode', 'claudecode.json'),
        eventDir: process.env.DUREVCODE_CLAUDECODE_EVENT_DIR || join(homedir(), '.local', 'share', 'durevcode', 'claudecode-events'),
        settings: process.env.DUREVCODE_CLAUDECODE_SETTINGS || undefined,
        watchExternal: optionalFlag('DUREVCODE_CLAUDECODE_WATCH', true),
        watchRoot: process.env.DUREVCODE_DIR || process.cwd(),
        projectsDir: process.env.DUREVCODE_CLAUDECODE_PROJECTS_DIR || join(homedir(), '.claude', 'projects'),
        watchPollMs: optionalInt('DUREVCODE_CLAUDECODE_WATCH_POLL_MS', 1000, 250, 60000),
        watchAll: optionalFlag('DUREVCODE_CLAUDECODE_WATCH_ALL', false),
        watchBackfillMinutes: optionalInt('DUREVCODE_CLAUDECODE_WATCH_BACKFILL_MIN', 0, 0, 43200),
        continueExternal: optionalFlag('DUREVCODE_CLAUDECODE_CONTINUE_EXTERNAL', true),
        externalIdleMs: optionalInt('DUREVCODE_CLAUDECODE_EXTERNAL_IDLE_MS', 15000, 1000, 3600000),
    },
    dseek: {
        binPath: process.env.DUREVCODE_DSEEK_BIN || process.env.DUREVCODE_DSH_BIN || 'dsh',
        profile: process.env.DUREVCODE_DSEEK_PROFILE || 'sdk',
        model: process.env.DUREVCODE_DSEEK_MODEL || 'opencode-go/deepseek-v4.1-flash',
        permissionMode: dseekPermissionMode(),
        timeoutMs: optionalInt('DUREVCODE_DSEEK_TIMEOUT_MS', 300000, 100, 1800000),
        permissionTimeoutMs: optionalInt('DUREVCODE_DSEEK_PERMISSION_TIMEOUT_MS', 300000, 100, 1800000),
        ...(process.env.DUREVCODE_DSEEK_MAX_TOKENS
            ? { maxTokens: optionalInt('DUREVCODE_DSEEK_MAX_TOKENS', 0, 0, 1000000) || undefined }
            : {}),
        statePath: process.env.DUREVCODE_DSEEK_STATE_PATH || join(homedir(), '.local', 'share', 'durevcode', 'dseek.json'),
        eventDir: process.env.DUREVCODE_DSEEK_EVENT_DIR || join(homedir(), '.local', 'share', 'durevcode', 'dseek-events'),
        ...(process.env.DUREVCODE_DSEEK_HOME || process.env.DSH_HOME
            ? { dshHome: process.env.DUREVCODE_DSEEK_HOME || process.env.DSH_HOME }
            : {}),
        secretGuard: optionalFlag('DUREVCODE_DSEEK_SECRET_GUARD', true),
        watchExternal: optionalFlag('DUREVCODE_DSEEK_WATCH', true),
        watchRoot: process.env.DUREVCODE_DIR || process.cwd(),
        ...(process.env.DUREVCODE_DSEEK_SESSIONS_DIR
            ? { sessionsDir: process.env.DUREVCODE_DSEEK_SESSIONS_DIR }
            : {}),
        watchPollMs: optionalInt('DUREVCODE_DSEEK_WATCH_POLL_MS', 1000, 250, 60000),
        watchAll: optionalFlag('DUREVCODE_DSEEK_WATCH_ALL', false),
        watchBackfillMinutes: optionalInt('DUREVCODE_DSEEK_WATCH_BACKFILL_MIN', 0, 0, 43200),
    },
    codex: {
        binPath: process.env.DUREVCODE_CODEX_BIN || 'codex',
        model: process.env.DUREVCODE_CODEX_MODEL || 'opencode-go/gpt-6-luna',
        effort: process.env.DUREVCODE_CODEX_EFFORT || 'low',
        permissionMode: codexPermissionMode(),
        timeoutMs: optionalInt('DUREVCODE_CODEX_TIMEOUT_MS', 300000, 100, 1800000),
        secretGuard: optionalFlag('DUREVCODE_CODEX_SECRET_GUARD', true),
        statePath: process.env.DUREVCODE_CODEX_STATE_PATH || join(homedir(), '.local', 'share', 'durevcode', 'codex.json'),
        eventDir: process.env.DUREVCODE_CODEX_EVENT_DIR || join(homedir(), '.local', 'share', 'durevcode', 'codex-events'),
        ...(process.env.DUREVCODE_CODEX_HOME || process.env.CODEX_HOME
            ? { codexHome: process.env.DUREVCODE_CODEX_HOME || process.env.CODEX_HOME }
            : {}),
        watchExternal: optionalFlag('DUREVCODE_CODEX_WATCH', true),
        watchRoot: process.env.DUREVCODE_DIR || process.cwd(),
        ...(process.env.DUREVCODE_CODEX_SESSIONS_DIR?.trim()
            ? { sessionsDir: process.env.DUREVCODE_CODEX_SESSIONS_DIR.trim() }
            : {}),
        watchPollMs: optionalInt('DUREVCODE_CODEX_WATCH_POLL_MS', 1000, 250, 60000),
        watchAll: optionalFlag('DUREVCODE_CODEX_WATCH_ALL', false),
        watchBackfillMinutes: optionalInt('DUREVCODE_CODEX_WATCH_BACKFILL_MIN', 0, 0, 43200),
    },
    durevcode: {
        chatId: Number.parseInt(process.env.DUREVCODE_CHAT_ID || '', 10),
        botChatId: optionalInt('DUREVCODE_BOT_CHAT_ID', 0, Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER) || undefined,
        directory: process.env.DUREVCODE_DIR || process.cwd(),
        allowedUsers: userIdList(),
        sessionId: process.env.DUREVCODE_SESSION_ID || undefined,
        sessionIds: sessionIdList(),
        maxSessions: maxSessionsDefault,
        useThreads: optionalFlag('DUREVCODE_USE_THREADS', true),
        forumEnabled: optionalFlag('DUREVCODE_FORUM_ENABLED', true),
        botEnabled: optionalFlag('DUREVCODE_BOT_ENABLED', true),
        typingEnabled: optionalFlag('DUREVCODE_TYPING', true),
        reasoningStream: optionalFlag('DUREVCODE_REASONING_STREAM', true),
        reasoningRepaint: optionalFlag('DUREVCODE_REASONING_REPAINT', true),
        liveToolRepaint: optionalFlag('DUREVCODE_LIVE_TOOL_REPAINT', true),
        thinkingDeltaChars: optionalInt('DUREVCODE_THINKING_DELTA_CHARS', 0, 0, 10000),
        foldedThinkingDeltaChars: optionalInt('DUREVCODE_FOLDED_THINKING_DELTA_CHARS', 0, 0, 10000),
        telegramPacing: {
            windowMs: optionalInt('DUREVCODE_TG_PACE_WINDOW_MS', CHAT_PACER_DEFAULTS.windowMs, 10000, 600000),
            groupLimit: optionalInt('DUREVCODE_TG_PACE_GROUP_LIMIT', CHAT_PACER_DEFAULTS.groupLimit, 1, 60),
            privateLimit: optionalInt('DUREVCODE_TG_PACE_PRIVATE_LIMIT', CHAT_PACER_DEFAULTS.privateLimit, 1, 60),
            groupGapMs: optionalInt('DUREVCODE_TG_PACE_GROUP_GAP_MS', CHAT_PACER_DEFAULTS.groupGapMs, 0, 60000),
            privateGapMs: optionalInt('DUREVCODE_TG_PACE_PRIVATE_GAP_MS', CHAT_PACER_DEFAULTS.privateGapMs, 0, 60000),
            interactiveReserve: optionalInt('DUREVCODE_TG_PACE_INTERACTIVE_RESERVE', 4, 0, 12),
            interactiveGapMs: optionalInt('DUREVCODE_TG_PACE_INTERACTIVE_GAP_MS', 250, 0, 60000),
            methodShare: optionalFloat('DUREVCODE_TG_PACE_METHOD_SHARE', CHAT_PACER_DEFAULTS.methodShare, 0.5, 1),
        },
        telegramCallTimeoutMs: optionalInt('DUREVCODE_TG_CALL_TIMEOUT_MS', 10000, 1000, 60000),
        leadMention: optionalFlag('DUREVCODE_LEAD_MENTION', true),
        quoteReplies: optionalFlag('DUREVCODE_QUOTE_REPLIES', true),
        answerFanout: optionalFlag('DUREVCODE_ANSWER_FANOUT', false),
        runtimeStamp: optionalFlag('DUREVCODE_RUNTIME_STAMP', true),
        nativeQuestions: optionalFlag('DUREVCODE_NATIVE_QUESTIONS', false),
        lang: botLang(),
        chatLang: chatLang(),
        subagentUsers: optionalFlag('DUREVCODE_SUBAGENT_USERS', true),
        newTopics: optionalFlag('DUREVCODE_NEW_TOPICS', true),
        statePath:
            process.env.DUREVCODE_STATE_PATH ||
            join(homedir(), '.local', 'share', 'durevcode', 'state.json'),
        pollMs: optionalInt('DUREVCODE_POLL_MS', 1000, 100, 3600000),
        pollFanout: optionalInt('DUREVCODE_POLL_FANOUT', 3, 1, 64),
        idleSec: optionalInt('DUREVCODE_IDLE_SEC', 90, 1, 86400),
        autoContinueSec: optionalInt('DUREVCODE_AUTO_CONTINUE_SEC', 60, 0, 86400),
        autoContinueMax: optionalInt('DUREVCODE_AUTO_CONTINUE_MAX', 10, 0, 64),
        whipEmojiId: process.env.DUREVCODE_WHIP_EMOJI !== undefined ? process.env.DUREVCODE_WHIP_EMOJI : WHIP_EMOJI_DEFAULT,
        whipSticker: process.env.DUREVCODE_WHIP_STICKER,
        autoFinish: optionalFlag('DUREVCODE_AUTO_FINISH', true),
        finishNotices: optionalFlag('DUREVCODE_FINISH_NOTICES', true),
        deleteOnTopicGone: optionalFlag('DUREVCODE_DELETE_ON_TOPIC_GONE', false),
        watchOnly: optionalFlag('DUREVCODE_WATCH_ONLY', optionalFlag('DUREVCODE_PLAIN_MODE', false)),
        perTopicEngine: optionalFlag('DUREVCODE_PER_TOPIC_ENGINE', false),
        engineHandoff: optionalFlag('DUREVCODE_ENGINE_HANDOFF', true),
        twoColumns: optionalFlag('DUREVCODE_TWO_COLUMNS', false),
        textCommands: optionalFlag('DUREVCODE_TEXT_COMMANDS', true),
        dailyBudgetUsd: optionalFloat('DUREVCODE_DAILY_BUDGET_USD', 0, 0, 1e9) || undefined,
    },
    engine: engineKind(),
    engineProvider: engineProviderKind(),
    engineModel: process.env.DUREVCODE_ENGINE_MODEL?.trim() || undefined,
    modelDefaults: {
        go: process.env.DUREVCODE_DEFAULT_MODEL_GO?.trim() || undefined,
        free: process.env.DUREVCODE_DEFAULT_MODEL_FREE?.trim() || undefined,
        personal: process.env.DUREVCODE_DEFAULT_MODEL_API?.trim() || undefined,
    },
    engineToolMode: engineToolMode(),
    engineStatePath: process.env.DUREVCODE_ENGINE_STATE_PATH?.trim() || undefined,
    permissionsPath: process.env.DUREVCODE_PERMISSIONS_PATH?.trim() || undefined,
    engineTimeoutMs: optionalInt(
        'DUREVCODE_ENGINE_TIMEOUT_MS',
        optionalInt('CLOUDRU_TIMEOUT_MS', optionalInt('GIGACHAT_TIMEOUT_MS', 180000, 1000, 300000), 1000, 300000),
        1000,
        300000,
    ),
    cloudru: {
        apiKey: process.env.CLOUDRU_API_KEY || '',
        baseUrl: process.env.CLOUDRU_BASE_URL || undefined,
        chatUrl: process.env.CLOUDRU_CHAT_URL || undefined,
        modelsUrl: process.env.CLOUDRU_MODELS_URL || undefined,
        model: process.env.CLOUDRU_MODEL || CLOUDRU_DEFAULT_MODEL,
        maxTokens: optionalInt('CLOUDRU_MAX_TOKENS', 2500, 1, 100000),
        temperature: optionalFloat('CLOUDRU_TEMPERATURE', 0.5, 0, 2),
        topP: optionalFloat('CLOUDRU_TOP_P', 0.95, 0, 1),
        presencePenalty: optionalFloat('CLOUDRU_PRESENCE_PENALTY', 0, -2, 2),
        frequencyPenalty: process.env.CLOUDRU_FREQUENCY_PENALTY
            ? optionalFloat('CLOUDRU_FREQUENCY_PENALTY', 0, -2, 2)
            : undefined,
        timeoutMs: optionalInt('CLOUDRU_TIMEOUT_MS', 60000, 1000, 300000),
    },
    gigachat: {
        apiKey: process.env.GIGACHAT_API_KEY || '',
        scope: process.env.GIGACHAT_SCOPE || undefined,
        model: process.env.GIGACHAT_MODEL || GIGACHAT_DEFAULT_MODEL,
        maxTokens: optionalInt('GIGACHAT_MAX_TOKENS', 2500, 1, 100000),
        temperature: optionalFloat('GIGACHAT_TEMPERATURE', 0.5, 0, 2),
        topP: optionalFloat('GIGACHAT_TOP_P', 0.95, 0, 1),
        presencePenalty: optionalFloat('GIGACHAT_PRESENCE_PENALTY', 0, -2, 2),
        authUrl: process.env.GIGACHAT_AUTH_URL || undefined,
        apiUrl: process.env.GIGACHAT_API_URL || undefined,
        modelsUrl: process.env.GIGACHAT_MODELS_URL || undefined,
        authScheme: process.env.GIGACHAT_AUTH_SCHEME || 'Basic',
        timeoutMs: optionalInt('GIGACHAT_TIMEOUT_MS', 60000, 1000, 300000),
    },
    huggingface: {
        model: process.env.HUGGINGFACE_MODEL || process.env.DUREVCODE_ENGINE_MODEL || undefined,
        device: huggingfaceDevice(),
        dtype: huggingfaceDtype(),
        cacheDir: process.env.HUGGINGFACE_CACHE_DIR || undefined,
        localFilesOnly: optionalFlag('HUGGINGFACE_LOCAL_ONLY', false),
        maxTokens: optionalInt('HUGGINGFACE_MAX_TOKENS', 512, 1, 32768),
        temperature: optionalFloat('HUGGINGFACE_TEMPERATURE', 0.2, 0, 2),
        topP: optionalFloat('HUGGINGFACE_TOP_P', 0.95, 0, 1),
        timeoutMs: optionalInt('HUGGINGFACE_TIMEOUT_MS', 120000, 1000, 600000),
    },
    whisper: {
        enabled: optionalFlag('DUREVCODE_WHISPER_ENABLED', false),
        binaryPath: process.env.DUREVCODE_WHISPER_BIN || 'whisper-cli',
        modelPath:
            process.env.DUREVCODE_WHISPER_MODEL ||
            join(homedir(), '.local', 'share', 'durevcode', 'whisper', 'ggml-base.bin'),
        ffmpegPath: process.env.DUREVCODE_WHISPER_FFMPEG || 'ffmpeg',
        language: process.env.DUREVCODE_WHISPER_LANGUAGE || 'auto',
        threads: optionalInt('DUREVCODE_WHISPER_THREADS', 4, 1, 64),
        gpu: optionalFlag('DUREVCODE_WHISPER_GPU', false),
        maxConcurrent: optionalInt('DUREVCODE_WHISPER_MAX_CONCURRENT', 1, 1, 4),
        timeoutMs: optionalInt('DUREVCODE_WHISPER_TIMEOUT_MS', 120000, 1000, 600000),
        serverUrl: process.env.DUREVCODE_WHISPER_SERVER_URL || undefined,
        serverBin: process.env.DUREVCODE_WHISPER_SERVER_BIN || undefined,
        autoServe: process.env.DUREVCODE_WHISPER_AUTO_SERVE !== '0',
    },
};

async function main(): Promise<void> {
    console.log('Starting durevcode agent...');
    required('TELEGRAM_BOT_API_TOKEN');
    const chatIdRaw = required('DUREVCODE_CHAT_ID');
    if (!/^-?\d+$/.test(chatIdRaw.trim()) || !Number.isSafeInteger(Number.parseInt(chatIdRaw, 10))) {
        console.error('Error: DUREVCODE_CHAT_ID must be an integer chat id');
        process.exit(1);
    }

    const agent = new DurevcodeAgent(config);

    agent.on(AGENT_EVENTS.INITIALIZED, () => {
        console.log('Agent initialized');
    });

    agent.on(AGENT_EVENTS.STARTED, () => {
        console.log('Agent started, streaming opencode session to Telegram...');
    });

    agent.on(AGENT_EVENTS.STOPPED, () => {
        console.log('Agent stopped');
    });

    agent.on(AGENT_EVENTS.ERROR, (error) => {
        console.error('Agent error:', error);
    });

    agent.on(PLUGIN_EVENTS.REGISTERED, (data) => {
        console.log(`Plugin registered: ${data.name}`);
    });

    agent.on(PLUGIN_EVENTS.ACTIVATED, (data) => {
        console.log(`Plugin activated: ${data.name}`);
    });

    agent.on(PLUGIN_EVENTS.DEACTIVATED, (data) => {
        console.log(`Plugin deactivated: ${data.name}`);
    });

    let lock: DurevcodeLock | null = null;
    let chatLock: DurevcodeLock | null = null;
    const releaseLocks = () => {
        releaseDurevcodeLock(chatLock);
        chatLock = null;
        releaseDurevcodeLock(lock);
        lock = null;
    };
    try {
        lock = acquireDurevcodeLock(lockPathFor(config.durevcode.statePath));
        console.log(`Durevcode lock acquired: ${lock.path}`);
        try {
            chatLock = acquireDurevcodeLock(sharedChatLockPath(config.durevcode.chatId));
        } catch (error) {
            releaseDurevcodeLock(lock);
            lock = null;
            throw error;
        }
        console.log(`Durevcode chat lock acquired: ${(chatLock as DurevcodeLock).path}`);
        await agent.start();

        let shuttingDown = false;
        const shutdown = () => {
            if (shuttingDown) {
                releaseLocks();
                process.exit(process.exitCode ?? 0);
            }
            shuttingDown = true;
            console.log('\nShutting down...');
            void agent.stop()
                .catch((error) => {
                    console.error('Agent shutdown failed:', error);
                    process.exitCode = 1;
                })
                .then(() => {
                    releaseLocks();
                    process.exit(process.exitCode ?? 0);
                });
        };

        process.on('SIGINT', shutdown);
        process.on('SIGTERM', shutdown);
    } catch (error) {
        console.error('Failed to start agent:', error);
        releaseLocks();
        process.exit(1);
    }
}

void main().catch(console.error);
