import { InlineKeyboardMarkup } from '@ton-ai/telegram-bot-api';
import { ModelApiInfo, PermissionDecision } from '@ton-ai/opencode';
import {
    EMOJI,
    checkIcon,
    describeModelCapabilities,
    escapeHtml,
    formatModelContext,
    hourglassIcon,
    icon,
    modelVariantIds,
    rocketIcon,
    truncate,
} from '../formatter';
import { ENGINE_LABELS, EngineKind, DoctorReportInput, HandoffShowInput, StatusCardInput, UsageCardInput, engineErrorName, formatTokenShort, langSectionLine, opencodeSourceDisplay, settingRow, shortUptime } from './index';

export * from './index';

export const AUTO_CONTINUE_TEXT = 'Continue';
export const CMD_DESC_COMPACT = 'Compact this topic into a fresh session';
export const CMD_DESC_PRESET = 'Save or apply a model preset for this topic';
export const PRESET_USAGE = 'Use /preset save <name>, /preset <name>, or /preset list.';
export const PRESET_NONE = 'No presets saved for this topic yet.';
export const PRESET_NO_MODEL = 'Pick a model first, then save the preset.';
export function presetSaved(name: string, model: string): string {
    return `Preset saved: ${escapeHtml(name)} (${escapeHtml(model)})`;
}
export function presetApplied(name: string, model: string): string {
    return `Preset applied: ${escapeHtml(name)} (${escapeHtml(model)})`;
}
export function presetMissing(name: string): string {
    return `Preset not found: ${escapeHtml(name)}`;
}
export function presetListText(names: string[]): string {
    return [`${icon('cache')} <b>Presets</b>`, ...names.map((name) => `• ${escapeHtml(name)}`)].join('\n');
}
export const COMPACT_NOTHING = 'Nothing to compact yet.';
export const PERMISSION_REMINDER_TITLE = `${icon('question')} Permission still waiting`;
export const CMD_DESC_USAGE = 'Show token and cost usage';
export const DIGEST_PROMPT_PREFIX = 'Background subagent task finished.';
export const COULD_NOT_LOAD_MODELS = 'Could not load models, try again.';
export const NO_MODELS_AVAILABLE = 'No models available.';
export const QUEST_DONE = 'Done';
export const NO_MODEL_YET = 'No model yet, pick one above.';
export const OUTDATED_ASK_AGAIN = 'Outdated, ask again.';
export const EFFORT_NOT_OFFERED = 'That effort is not offered for this model.';
export const ALREADY_SET = 'Already set.';
export const MODEL_SWITCH_FAILED = 'Could not switch model, try again.';
export const MODE_PLAN_LABEL = 'Plan';
export const MODE_BUILD_LABEL = 'Build';
export const SETTINGS_DEFAULTS_RESTORED = 'Defaults restored.';
export const ADMIN_ONLY_MODES = 'Only forum admins can change modes.';
export const ADMIN_ONLY_SESSION_CARDS = 'Only forum admins can pull session cards.';
export const ADMIN_ONLY_SETTINGS = 'Only forum admins can change settings.';
export const ADMIN_ONLY_MODELS = 'Only forum admins can change models.';
export const ADMIN_ONLY_ENGINE = 'Only forum admins can switch engines.';
export const ENGINE_CARD_TITLE = `${icon('bot')} <b>Agent engine</b>`;
export const ENGINE_CURRENT = 'Active engine';
export const ENGINE_DUREVENGINE_LABEL = ENGINE_LABELS.durevengine;
export const ENGINE_OPENCODE_LABEL = ENGINE_LABELS.opencode;
export const ENGINE_CLAUDECODE_LABEL = ENGINE_LABELS.claudecode;
export const ENGINE_DSEEK_LABEL = ENGINE_LABELS.dseek;
export const ENGINE_CODEX_LABEL = ENGINE_LABELS.codex;
export const ENGINE_PROVIDER_CLOUDRU_LABEL = 'Cloud.ru';
export const ENGINE_PROVIDER_GIGACHAT_LABEL = 'GigaChat';
export const ENGINE_PROVIDER_HUGGINGFACE_LABEL = 'Hugging Face';
export const ENGINE_PROVIDER_MODELSDEV_LABEL = 'Models Dev';
export const ENGINE_CARD_HINT = 'Switching keeps all sessions and settings. Choose models with /models. Hugging Face runs locally for engine smoke tests.';
export const ENGINE_MENU_HINT = 'Choose an engine, then a provider, then a model below. Switching keeps sessions and settings.';
export const ALL_MODELS_LABEL = 'All models';
export const modelCount = (count: number): string => `${count} ${count === 1 ? 'model' : 'models'}`;
export const ENGINE_ALREADY_ACTIVE = 'This option is already active.';
export const ENGINE_NOT_READY = `${icon('warn')} Provider is not configured — set CLOUDRU_API_KEY/GIGACHAT_API_KEY, or use Hugging Face local provider.`;
export const ENGINE_SWITCH_FAILED = `${icon('fail')} Could not switch engine, try again.`;
export const PROVIDER_CARD_TITLE = 'DurevEngine provider';
export const PROVIDER_CARD_HINT = 'Choose which model provider DurevEngine uses. Switching provider keeps sessions and settings.';
export const MODEL_PROVIDER_HINT = 'Top buttons filter the model list; gear buttons switch the DurevEngine backend.';
export const MODEL_ACCESS_LABEL = 'Access';
export const modelAccessLine = (label: string, count: number): string =>
    `${MODEL_ACCESS_LABEL}: <b>${escapeHtml(label)}</b> · ${count} ${count === 1 ? 'model' : 'models'}`;
export const OPENCODE_ACCESS_TITLE = 'OpenCode access';
export const OPENCODE_ACCESS_HINT = 'Go — subscription plan. Free — free models. API — your API key. Pick a category to filter /models.';
export const CLAUDE_ACCESS_TITLE = 'ClaudeCode access';
export const CLAUDE_ACCESS_HINT = 'Go — Claude models in the subscription. API — Claude models on your API key. Pick a category to filter /models.';
export const DSEEK_ACCESS_TITLE = 'DeepSeek Harness access';
export const DSEEK_ACCESS_HINT = 'Go — subscription models. Free — free models. API — your API key. Pick a category to filter /models.';
export const CODEX_ACCESS_TITLE = 'Codex access';
export const CODEX_ACCESS_HINT = 'Go — subscription models. Free — free models. API — your API key. Pick a category to filter /models.';
export const PROVIDER_ALREADY_ACTIVE = 'This provider is already active.';
export const PROVIDER_SWITCH_FAILED = `${icon('fail')} Could not switch provider, try again.`;
export const PROVIDER_OPENCODE_HINT = 'Pick an OpenCode access category: Go (subscription), Free (free models) or API (your API key). /models shows that category.';
export const providerListMore = (hidden: number): string => `… ${hidden} more — use /models to filter`;
export const providerSwitched = (label: string): string => `${icon('rocket')} Provider switched to ${label}.`;
export const engineSwitched = (kind: EngineKind): string =>
    `${icon('rocket')} Engine switched to ${ENGINE_LABELS[kind]}.`;
export const engineSwitching = (kind: EngineKind): string =>
    `${icon('hourglass')} Switching to ${ENGINE_LABELS[kind]}…`;
export const ACK_RATE_LIMITED = 'Rate limited, try again in a moment.';
export const ACK_ON_ITS_WAY = 'On its way.';
export const ANSWER_ALL_QUESTIONS = 'Answer every question first.';
export const POLL_FINISH_BUTTON = '✅ Finish vote';
export const POLL_NO_VOTES = 'Poll closed — no votes cast.';
export const POLL_AUTHOR_ONLY = 'Only the prompt author can finish this vote.';
export const POLL_RESTARTED = 'No votes yet — the poll was re-sent. Vote, then press Finish again.';
export const THOUGHT_FULL_TEXT_BUTTON = '📄 Full text';
export const THOUGHT_DOC_FAILED = `${icon('fail')} Document upload failed — posting the full text as messages instead.`;
export const PERMISSION_DECISION_LABELS: Record<PermissionDecision, string> = {
    always: 'Always allow',
    once: 'Allow once',
    reject: 'Deny',
};
export const SUBAGENT_FINISHED = `${checkIcon()} Subagent finished the task.`;
export const SUBAGENT_HINT = 'Write the task right after the command: /subagent <task>.';
export const SUBAGENT_FALLBACK = 'No free subagent slot — the task is queued for the main session.';
export const SUBAGENT_STOPPED = `${icon('stop')} Parallel task stopped.`;
export const SUBAGENTS_EMPTY = `${icon('warn')} No active subagents.`;
export const SUBAGENT_CONTINUE_BUTTON = '▶ Continue';
export const SUBAGENT_STOP_BUTTON = '⏹ Stop';
export const SUBAGENT_CONTINUED = `${icon('rocket')} Sent to the subagent.`;
export const SUBAGENT_CONTINUE_FAILED = `${icon('fail')} The subagent did not take the message, try again.`;
export const SUBAGENT_GONE = `${icon('warn')} That subagent is no longer available.`;
export const SUBAGENT_TAG = '#subagent';
export const SUBAGENT_ENGINE_LABEL = 'engine';
export const FANOUT_COPIED_ELSEWHERE =
    `${hourglassIcon()} Same question is already running in another topic — I will copy the answer here too.`;
export const FANOUT_HOLD_TAGGED =
    `${hourglassIcon()} Same question is already being answered in this topic — I will tag you in the shared answer.`;
export const FANOUT_HOLD_QUIET =
    `${hourglassIcon()} Same question is already being answered in this topic — the shared answer will appear here.`;
export const PROMPT_BUSY = `${hourglassIcon()} Session is busy, your prompt is queued.`;
export const DRAIN_STALL_NOTICE =
    `${icon('fail')} The server accepted the prompt but is not processing it. ` +
    'Check the opencode serve log for "Failed to drain Session".';
export const VOICE_OFF_NOTICE =
    `${icon('warn')} Voice transcription is off (set DUREVCODE_WHISPER_ENABLED=1 and DUREVCODE_WHISPER_MODEL) — send text meanwhile.`;
export const VOICE_TRANSCRIBING = `${hourglassIcon()} Transcribing the voice...`;
export const VOICE_EMPTY = `${icon('fail')} Voice transcription came back empty.`;
export const VOICE_FAILED = `${icon('fail')} Voice transcription failed — send it as text.`;
export const MEDIA_TOO_LARGE = `${icon('denied')} Media is too large (max 20 MB), send it as text.`;
export const FILE_DOWNLOAD_FAILED = `${icon('fail')} Could not download the file.`;
export const FILE_STORE_FAILED = `${icon('fail')} Could not store the file.`;
export const FILE_TOO_LARGE = `${icon('denied')} File is too large, send it as text.`;
export const ONLY_TEXT_FILES = `${icon('denied')} Only text files are accepted.`;
export const CLI_SPAWN_FAILED = `${icon('fail')} CLI run failed to spawn, will retry.`;
export const CLI_FALLBACK_NOTICE = `${icon('warn')} Server did not take the prompt, running it via CLI fallback.`;
export const CONTINUE_NOTHING = `${icon('warn')} Nothing to continue yet — send a task first.`;
export const CONTINUE_QUEUED = `${icon('rocket')} Previous task is queued again.`;
export const PERM_DECIDE_HINT = `${icon('warn')} Say yes or no — or tap the button.`;
export const PERMISSION_NEEDED_TITLE = `${icon('question')} Permission needed`;
export const ALREADY_RESOLVED = `${icon('warn')} Already resolved.`;
export const DECISION_SEND_FAILED = `${icon('fail')} Could not send the decision, try again.`;
export const ANSWER_SEND_FAILED = `${icon('fail')} Could not send the answer, try again.`;
export const QUESTION_OUTDATED = `${icon('warn')} This question card is outdated — answer on the fresh one.`;
export const QUESTION_FREE_TEXT_ONLY =
    `${icon('warn')} Tap an option or Done — free text fits single questions only.`;
export const MODE_NO_AGENT_CONTROL = `${icon('fail')} Cannot switch mode: agent control is unavailable.`;
export const MODE_SWITCH_FAILED = `${icon('fail')} Could not switch mode, try again.`;
export const MODE_SWITCH_GONE = `${icon('fail')} Could not switch mode, session is gone.`;
export const SETTINGS_RESET_ALL = `${EMOJI.gears} Reset all`;
export const STOPPED_AGAIN = `${icon('stop')} Stopped, send the task again.`;
export const FINISHED_AGAIN = `${checkIcon()} Done, send the next task.`;
export const TOPIC_RESTORE_FAILED = `${icon('fail')} Could not restore the session for this topic, try again.`;
export const TOPIC_SESSION_CREATE_FAILED = `${icon('fail')} Could not create a session for this topic, try again.`;
export const ADMIN_GATE_GENERIC = `${icon('denied')} Only forum admins can change this.`;
export const THINKING_LABEL = 'Thinking';
export const THOUGHT_LABEL = 'Thought';
export const CHARS_LABEL = 'chars';
export const PLAN_LABEL = 'Plan';
export const CMD_DESC_STOP = 'Interrupt the running turn';
export const CMD_DESC_STATUS = 'Show the status card';
export const CMD_DESC_ENGINE = 'List or switch the agent engine';
export const CMD_DESC_PROVIDERS = 'List or switch DurevEngine provider';
export const CMD_DESC_MODE = 'Running mode and watch only';
export const CMD_DESC_MODELS = 'List or switch the model';
export const CMD_DESC_SETTINGS = 'Live settings card';
export const CMD_DESC_LANGS = 'Language settings (also /lang)';
export const CMD_DESC_SUBAGENT = 'Run a parallel subagent (/subagent <task>)';
export const CMD_DESC_SUBAGENTS = 'List active subagents';
export const CMD_DESC_SESSIONS = 'List watched sessions';
export const CMD_DESC_HANDOFF = 'Show or control engine-switch handoff';
export const CMD_DESC_DOCTOR = 'Run configuration and storage self-check';
export const CMD_DESC_HELP = 'What the bot can do';
export const HANDOFF_ENABLED = `${checkIcon()} Engine handoff enabled.`;
export const HANDOFF_DISABLED = `${icon('warn')} Engine handoff disabled.`;
export const HANDOFF_CLEARED = `${checkIcon()} Pending handoff cleared.`;
export const HANDOFF_NOTHING_PENDING = `${icon('warn')} No pending handoff.`;
export const HANDOFF_USAGE = 'Usage: /handoff [show|clear|off|on]';
export function handoffShowText(input: HandoffShowInput): string {
    const lines = [`${icon('bot')} <b>Handoff</b> · ${input.enabled ? 'on' : 'off'}`];
    if (input.pendingFrom && input.pendingChars) {
        lines.push(`Pending: from ${escapeHtml(input.pendingFrom)} · ${input.pendingChars} chars — sent with the next prompt.`);
    } else {
        lines.push('Pending: none.');
    }
    if (input.applied) {
        lines.push(`Last applied: from ${escapeHtml(input.applied.from)} · ${input.applied.chars} chars · ${shortAgo(input.now, input.applied.at)}`);
    } else {
        lines.push('Last applied: none.');
    }
    return lines.join('\n');
}

export function doctorReportText(input: DoctorReportInput): string {
    const labels: Record<string, string> = {
        locks: 'Locks',
        state: 'State store',
        engineStorage: 'Engine store',
        permissions: 'Permissions',
        bridge: 'Tool bridge',
        binaries: 'Binaries',
        durevengine: ENGINE_LABELS.durevengine,
        opencode: ENGINE_LABELS.opencode,
        claudecode: ENGINE_LABELS.claudecode,
        dseek: ENGINE_LABELS.dseek,
        codex: ENGINE_LABELS.codex,
        eventServer: 'Event SSE',
        eventStream: 'Event source',
        watcher: 'Watcher',
        health: 'Engine health',
        queues: 'Queues',
        env: 'Environment',
        recovery: 'Store recovery',
    };
    const groups: Record<string, string> = { engines: 'Engines', system: 'System' };
    const activeLabel = 'active';
    const summary = input.failCount > 0 ? `${input.failCount} failed` : input.warningCount > 0 ? `${input.warningCount} warnings` : 'all ok';
    const iconOf = (status: string): string => status === 'ok' ? checkIcon() : status === 'warn' ? icon('warn') : icon('fail');
    const lines = [`${icon('toolbox')} <b>Doctor</b> · ${summary}`];
    for (const group of ['engines', 'system']) {
        const items = input.checks.filter((check) => (check.group ?? 'system') === group);
        if (items.length === 0) continue;
        lines.push('');
        lines.push(`${group === 'engines' ? icon('bot') : icon('gears')} <b>${groups[group]}</b>`);
        for (const check of items) {
            const active = check.active ? ` (${activeLabel})` : '';
            lines.push(`${iconOf(check.status)} <b>${escapeHtml(labels[check.id] ?? check.id)}${active}</b>: ${escapeHtml(truncate(check.detail, 300))}`);
        }
    }
    return lines.join('\n');
}

export function helpCardText(): string {
    return [
        `${icon('bot')} <b>Durevcode</b>`,
        '',
        `/stop — ${CMD_DESC_STOP}`,
        `/status — ${CMD_DESC_STATUS}`,
        `/engine — ${CMD_DESC_ENGINE}`,
        `/providers — ${CMD_DESC_PROVIDERS}`,
        `/mode — ${CMD_DESC_MODE}`,
        `/models — ${CMD_DESC_MODELS}`,
        `/settings — ${CMD_DESC_SETTINGS}`,
        `/langs — ${CMD_DESC_LANGS}`,
        `/subagent — ${CMD_DESC_SUBAGENT}`,
        `/subagents — ${CMD_DESC_SUBAGENTS}`,
        `/sessions — ${CMD_DESC_SESSIONS}`,
        `/handoff — ${CMD_DESC_HANDOFF}`,
        `/doctor — ${CMD_DESC_DOCTOR}`,
        `/help — ${CMD_DESC_HELP}`,
        '',
        'Everything else you type goes to the agent as a prompt. Reply to a message to keep the quote, @mention to address the answer.',
    ].join('\n');
}

export function promptLangDirective(): string {
    return 'Think and answer in English regardless of the user\'s language; English is the only language for your reasoning, intermediate messages and the final answer.';
}
export const SETTINGS_LABELS: Record<string, string> = {
    lang: 'Bot language',
    chatLang: 'Chat language',
    watchOnly: 'Watch only',
    leadMention: '@mention leads',
    quoteReplies: 'Reply quotes',
    autoFinish: 'Auto-finish',
    finishNotices: 'Finish notices',
    answerFanout: 'Shared answers',
    subagentUsers: 'Subagent users',
    newTopics: 'New topics',
    voice: 'Voice transcription',
    voiceLang: 'Voice language',
    voiceServer: 'Resident whisper server',
    voiceThreads: 'Whisper threads',
    twoColumns: 'Two columns',
};

export function shortAgo(now: number, at: number): string {
    if (at === 0) return 'never';
    const sec = Math.max(1, Math.round((now - at) / 1000));
    if (sec < 60) return `${sec}s ago`;
    if (sec < 3600) return `${Math.round(sec / 60)}m ago`;
    if (sec < 172800) return `${Math.round(sec / 3600)}h ago`;
    return `${Math.round(sec / 86400)}d ago`;
}

export function subagentDispatched(parallel: number): string {
    const tail = parallel > 1 ? ` ${parallel} tasks are running in parallel.` : '';
    return `${icon('bot')} The task went to a parallel subagent — the answer will appear here.${tail}`;
}

export function switchedTo(title: string, tag: string): string {
    return `${checkIcon()} Switched to <b>${escapeHtml(title)}</b> · ${escapeHtml(tag)}`;
}

export const SESSION_RESET_CREATE_FAILED = `${icon('fail')} Could not create a fresh session.`;
export const SESSION_RESET_ATTACH_FAILED = `${icon('fail')} Could not attach the fresh session.`;
export const NO_SKILLS_LOADED = 'No skills are loaded from .opencode for this project.';

export function rateLimitedRetry(waitSec: number | string): string {
    return `${hourglassIcon()} Rate limited, retry in ~${waitSec}s — your prompt stays queued.`;
}

export function promptFailed(errText: string): string {
    return `${icon('fail')} Prompt failed: ${escapeHtml(errText)}`;
}

export function outputDropped(count: number): string {
    return `${icon('warn')} ${count} earlier event(s) were dropped while Telegram delivery was blocked.`;
}

export function opencodeRetry(errText: string, engine: EngineKind = 'opencode'): string {
    return `${icon('warn')} ${engineErrorName(engine)} error: ${escapeHtml(errText)} — retrying, your prompt stays queued.`;
}

export function opencodeRetryNotice(attempt: number, waitSec: number | null, text: string, engine: EngineKind = 'opencode'): string {
    const label = attempt > 0 ? `retry ${attempt}` : 'retry';
    const wait = waitSec !== null && waitSec > 0 ? ` in ~${waitSec}s` : '';
    const reason = text.trim() ? `: ${escapeHtml(truncate(text.trim(), 400))}` : '';
    return `${hourglassIcon()} ${engineErrorName(engine)} ${label}${wait}${reason}`;
}

export function turnStoppedByServer(reason: string, engine: EngineKind = 'opencode'): string {
    return `${icon('warn')} ${engineErrorName(engine)} stopped the turn: ${escapeHtml(reason)}\n\nWrite again to continue.`;
}

export function opencodeModelError(text: string, engine: EngineKind = 'opencode'): string {
    return `${icon('warn')} ${engineErrorName(engine)} error: ${escapeHtml(text)}`;
}

export function explainModelError(text: string, engine: EngineKind = 'opencode'): string {
    const raw = text.trim();
    const name = engineErrorName(engine);
    const has = (pattern: RegExp): boolean => pattern.test(raw);
    if (has(/FreeTierError|free tier can only be used/i)) {
        return engine === 'durevengine'
            ? 'the provider refuses free-tier models for external clients. Pick a model with your own API key.'
            : 'the provider refuses free-tier models for requests that do not come from the OpenCode client itself. '
                + 'The agent drives a local opencode server, so those models answer with HTTP 403 here. '
                + 'Pick a model with your own API key, or run the task from the OpenCode app where the free tier is allowed.';
    }
    if (has(/VariantUnavailableError|Variant unavailable/i)) {
        return 'the session is pinned to a model variant the model does not offer, so the turn cannot start. '
            + 'Switch the model in the topic if it repeats.';
    }
    if (has(/429|rate.?limit|too many requests/i)) {
        return 'the provider is rate limiting this model. The task is kept; write again in a minute.';
    }
    if (has(/401|unauthor|forbidden|api key/i)) {
        return 'the provider rejected the credentials for this model. Fix the API key for the session model.';
    }
    if (has(/context length|context_length|maximum context|too many tokens/i)) {
        return 'the request no longer fits the model context window. Start a fresh session for this topic.';
    }
    if (has(/ECONNREFUSED|ENOTFOUND|ETIMEDOUT|socket hang up|fetch failed|failed to fetch|network/i)) {
        return engine === 'durevengine'
            ? 'the provider endpoint could not be reached. Check the network and the DurevEngine provider settings.'
            : 'the provider endpoint could not be reached. Check the network and the opencode server.';
    }
    if (has(/empty provider response/i)) {
        return 'the model returned an empty response and produced no answer. Try again or switch the model in this topic.';
    }
    if (!raw) return `${name} did not report why the turn stopped.`;
    return 'the model call failed for an unclear reason.';
}

export function isFreeLimitError(text: string): boolean {
    return /free (usage )?limit reached|usage limit reached|free (tier )?limit/i.test(text)
        || /FreeTierError|free tier can only be used/i.test(text);
}

export function modelErrorNotice(text: string, engine: EngineKind = 'opencode'): string {
    const raw = text.trim();
    const explanation = explainModelError(raw, engine);
    if (!raw) return explanation;
    return `${explanation}\n\n${engineErrorName(engine)} said: ${escapeHtml(truncate(raw, 400))}`;
}

export function mediaUnparsed(label: string): string {
    return `${icon('warn')} ${label} can't be parsed yet — send a photo, a video, a document, or text.`;
}

export function cliFailed(code: number): string {
    return `${icon('fail')} CLI run failed (exit ${code}).`;
}

export function permissionDecisionText(decision: PermissionDecision): string {
    if (decision === 'reject') return `${icon('denied')} Denied.`;
    return `${checkIcon()} ${decision === 'always' ? 'Allowed always.' : 'Allowed once.'}`;
}

export function questDoneLabel(answered: number, total: number): string {
    return `Done ${answered}/${total}`;
}

export function modelSwitched(id: string): string {
    return `${icon('check')} Model switched to <b>${escapeHtml(id)}</b>.`;
}

export function effortSet(variant: string, modelId: string): string {
    return `Effort: <b>${escapeHtml(variant)}</b> for <b>${escapeHtml(modelId)}</b>.`;
}

export function modeSwitched(build: boolean, agentId: string): string {
    return (
        `Mode: <b>${build ? 'Build' : 'Plan'}</b> — the model now runs as <b>${escapeHtml(agentId)}</b> and ` +
        `${build ? 'may edit files' : 'will not edit anything'}.`
    );
}

export function watchOnlyToggleLabel(plain: boolean): string {
    return `Watch only · ${settingOnOff(plain)}`;
}

export function settingOnOff(on: boolean): string {
    return on ? 'on' : 'off';
}

export function settingsLabel(key: string): string {
    return SETTINGS_LABELS[key] ?? key;
}

export function modeMarkup(build: boolean, plain: boolean): InlineKeyboardMarkup {
    const label = (text: string, active: boolean) => (active ? `${EMOJI.check} ${text}` : text);
    return {
        inline_keyboard: [
            [
                { text: label(MODE_PLAN_LABEL, !build), callback_data: 'mode:plan' },
                { text: label(MODE_BUILD_LABEL, build), callback_data: 'mode:build' },
            ],
            [
                { text: watchOnlyToggleLabel(plain), callback_data: 'mode:observer' },
            ],
        ],
    };
}

export function modeCardText(input: { build: boolean; current: string; plain: boolean }): string {
    const current = input.current ? ` (${escapeHtml(input.current)})` : '';
    return (
        `Mode: <b>${input.build ? 'Build' : 'Plan'}</b>` +
        `${current}` +
        ' — tap to switch.\n' +
        '<b>Build</b> — the model may edit files.\n' +
        '<b>Plan</b> — the model reads and answers only, no edits.\n' +
        (input.plain
            ? 'Watch only is on — typed prompts are ignored; tap the bottom row to resume prompting.'
            : 'Watch only is off — the bottom row turns the bot into a spectator that submits nothing.')
    );
}

export function modelCardText(currentId: string, currentVariant: string, models?: ModelApiInfo[], currentProviderID = ''): string {
    const current = (models ?? []).find((m) => m.id === currentId && (!currentProviderID || m.providerID === currentProviderID))
        ?? (models ?? []).find((m) => m.id === currentId);
    const context = formatModelContext(current?.limit);
    const caps = current ? describeModelCapabilities(current) : [];
    const lines = [`Model: <b>${escapeHtml(currentId || 'default')}</b> — tap to switch.`];
    if (current) {
        lines.push(`Context: <b>${escapeHtml(context || '—')}</b>${caps.length > 0 ? ` | ${escapeHtml(caps.join(', '))}` : ''}`);
    }
    const variants = current ? modelVariantIds(current) : [];
    lines.push(
        `Effort: <b>${escapeHtml(currentVariant || 'default')}</b>` +
            (variants.length > 0 ? ` — options: ${escapeHtml(variants.join(', '))}` : ' — no variants.'),
    );
    return lines.join('\n');
}

export function statusCardText(input: StatusCardInput): string {
    const limit = input.contextLimit;
    const limitText = limit !== null && limit > 0 ? formatTokenShort(limit) : '';
    let contextLine: string;
    if (input.snapshot) {
        const occupancy = input.snapshot.input + input.snapshot.cacheRead + input.snapshot.cacheWrite;
        const occupancyText = formatTokenShort(occupancy);
        const percent = limit !== null && limit > 0 ? Math.min(100, Math.max(0, Math.round((occupancy / limit) * 100))) : null;
        contextLine = `${icon('inbox')} Context <b>${occupancyText}${limitText ? `/${limitText} (${percent}%)` : ''}</b>`;
    } else {
        contextLine = `${icon('inbox')} Context <b>—</b>${limitText ? ` · window ${limitText} (no turn tokens yet)` : ''}`;
    }
    const whisper = input.whisper;
    const whisperLine = whisper?.enabled === true
        ? whisper.autoServe === false
            ? 'CLI transcriber'
            : `resident server ${whisper.serverUrl ?? ''}`
        : 'off';
    const lines = [
        `${icon('gears')} <b>Status</b> · ${escapeHtml(input.title)} · <code>${escapeHtml(input.sessionTag)}</code>`,
        `${icon('bot')} OpenCode ${escapeHtml(opencodeSourceDisplay(input.opencodeBaseUrl))}`,
        `${icon('brain')} Model <b>${escapeHtml(input.modelRefText)}</b>${input.variantText ? ` (${escapeHtml(input.variantText)})` : ''} · ${input.buildMode ? 'Build' : 'Plan'} · ${escapeHtml(input.sessionAgent)}`,
        contextLine,
        `${icon('active')} ${input.turnComplete ? 'Idle' : 'Running'} · last event ${shortAgo(input.now, input.lastEventAt)} · up ${shortUptime(input.now - input.bootAt)}`,
    ];
    if (input.promptQueueLength > 0) lines.push(`${icon('queued')} Queue: ${input.promptQueueLength}`);
    if (input.cost > 0) lines.push(`${icon('coin')} $${input.cost.toFixed(2)}`);
    if (input.now < input.rateLimitedUntil) {
        lines.push(`${icon('hourglass')} Rate limit until ${new Date(input.rateLimitedUntil).toLocaleTimeString('en-GB')}`);
    }
    if ((input.upstreamBackoffUntil ?? 0) > input.now) {
        lines.push(`${icon('hourglass')} Upstream backoff until ${new Date(input.upstreamBackoffUntil ?? 0).toLocaleTimeString('en-GB')}`);
    }
    const event = input.eventSource;
    if (event) {
        const transport = event.transport === 'sse' ? 'SSE' : event.transport === 'push' ? 'push' : 'off';
        const last = event.lastEventAt > 0
            ? `${event.lastEventType || 'event'} ${shortAgo(input.now, event.lastEventAt)}`
            : 'no events yet';
        const error = event.lastError && (event.state === 'reconnecting' || event.state === 'disabled')
            ? ` · error: ${escapeHtml(event.lastError)}`
            : '';
        const replay = (event.replayedEvents ?? 0) > 0 ? ` · replay ${event.replayedEvents}` : '';
        const resync = (event.resyncs ?? 0) > 0 ? ` · resync ${event.resyncs}` : '';
        lines.push(`${icon('active')} Events: ${transport} · ${event.state} · reconnects ${event.reconnects}${replay}${resync} · last ${last}${error}`);
    }
    if ((input.pollMs ?? 0) > 0) {
        const pollLast = (input.pollLastAt ?? 0) > 0
            ? `last ${input.pollLastMs ?? 0}ms (${input.pollLastSessions ?? 0} sess) ${shortAgo(input.now, input.pollLastAt ?? 0)}`
            : 'not run yet';
        lines.push(`${icon('timer')} Poll: ${input.pollMs}ms · ${pollLast} · p95 ${input.pollP95Ms ?? 0}ms · errors ${input.pollErrors ?? 0}`);
    }
    if (input.watcher) {
        const watch = input.watcher.lastWatchAt > 0 ? shortAgo(input.now, input.watcher.lastWatchAt) : 'poll only';
        lines.push(`${icon('timer')} Watcher: ${escapeHtml(input.watcher.mode)} · watch ${watch} · tick ${shortAgo(input.now, input.watcher.lastTickAt)} · files ${input.watcher.files ?? 0}/${input.watcher.pendingFiles ?? 0} pending · lag ${input.watcher.deliveryLagMs ?? 0}ms${input.watcher.watchError ? ` · error: ${escapeHtml(input.watcher.watchError)}` : ''}`);
    }
    if (input.health) {
        const err = input.health.error ? ` · ${escapeHtml(input.health.error)}` : '';
        lines.push(`${icon('active')} Health: ${input.health.ok ? 'ok' : 'failed'} · ${shortAgo(input.now, input.health.at)}${err}`);
    }
    if (input.handoff) {
        const parts = [`Handoff: ${input.handoff.enabled ? 'on' : 'off'}`];
        if (input.handoff.pendingFrom && input.handoff.pendingChars) {
            parts.push(`pending ${input.handoff.pendingFrom} ${input.handoff.pendingChars} chars`);
        }
        if (input.handoff.appliedFrom && input.handoff.appliedChars !== undefined) {
            parts.push(`applied ${input.handoff.appliedFrom} ${input.handoff.appliedChars} chars ${shortAgo(input.now, input.handoff.appliedAt ?? 0)}`);
        }
        lines.push(`${icon('bot')} ${escapeHtml(parts.join(' · '))}`);
    }
    if (typeof input.watchedCount === 'number') {
        lines.push(`${icon('queued')} Sessions ${input.activeCount ?? 0}/${input.watchedCount} active · pending ${input.pendingEvents ?? 0} · in-flight ${input.inFlightEvents ?? 0}`);
    }
    lines.push(`${icon('toolbox')} Whisper: ${whisperLine} (${whisper?.threads ?? 0} threads, ${whisper?.language ?? 'auto'})`);
    if (input.voice) {
        lines.push(`${icon('timer')} Last voice ${input.voice.audioSec.toFixed(0)}s → ${(input.voice.processingMs / 1000).toFixed(1)}s (${shortAgo(input.now, input.voice.at)})`);
    }
    return `${lines.join('\n')}\n`;
}

export function statusCardMarkup(sessionId: string): InlineKeyboardMarkup {
    return { inline_keyboard: [[{ text: `${EMOJI.active} Refresh`, callback_data: `status:${sessionId}` }]] };
}

export function sessionRowLabel(title: string, running: boolean, occupancy: number, cost: number): string {
    const stateMark = running ? `${EMOJI.active} running` : `${EMOJI.soon} idle`;
    return `${title} · ${stateMark} · ${formatTokenShort(occupancy)} tok · $${cost.toFixed(3)}`;
}

export function sessionsCardText(rows: string[], count: number, plain: boolean): string {
    const header = `${icon('cache')} <b>Sessions</b> · ${count} ${plain ? 'available' : 'watched'}`;
    if (rows.length === 0) {
        return `${header}\n${plain ? 'No sessions are available yet.' : 'No sessions are watched yet.'}`;
    }
    return `${header}\n${rows.join('\n')}\n\nTap a row to ${plain ? 'switch the chat to that session' : 'pull its status card'}.\n`;
}

export function settingsCardText(rows: Array<{ label: string; display: string }>, where?: 'topic' | 'chat'): string {
    const lines = rows.map((row) => settingRow(row.label, row.display));
    const scope = where === 'topic'
        ? 'Values apply to this topic only; Whisper server/threads stay bot-wide.'
        : where === 'chat'
            ? 'Values apply to this chat only; Whisper server/threads stay bot-wide.'
            : 'Overrides survive restarts.';
    return `${icon('gears')} <b>Settings</b>\n${lines.join('\n')}\n\nTap a row to switch it. ${scope}\n`;
}

export function langsCardText(rows: Array<{ label: string; display: string }>, where?: 'topic' | 'chat'): string {
    const [bot, chat] = rows;
    const lines = [
        langSectionLine('bot', bot?.label ?? 'lang', bot?.display ?? '', 'top row'),
        langSectionLine('chat', chat?.label ?? 'chatLang', chat?.display ?? '', 'bottom row'),
    ];
    const scope = where === 'topic'
        ? 'Bot language applies to the whole bot; Chat language applies to this topic only.'
        : where === 'chat'
            ? 'Bot language applies to the whole bot; Chat language applies to this chat only.'
            : 'Bot language applies to the whole bot; Chat language is per topic or chat.';
    return `${icon('globe')} <b>Languages</b>\n\n${lines.join('\n')}\n\nPick a language in the matching row below. ${scope}\n`;
}

export function stopControlText(build: boolean): string {
    const mode = build ? 'Build' : 'Plan';
    return `${rocketIcon()} Running · ${mode} — tap Stop to interrupt and rewrite the task.`;
}

export function stopMarkup(sessionId: string): InlineKeyboardMarkup {
    return { inline_keyboard: [[
        { text: `${EMOJI.coffee} Stop`, callback_data: `stop:${sessionId}` },
    ]] };
}

export function subagentStopMarkup(sessionId: string): InlineKeyboardMarkup {
    return { inline_keyboard: [[
        { text: `${EMOJI.coffee} Stop`, callback_data: `substop:${sessionId}` },
    ]] };
}

export function subagentsCardText(entries: Array<{ tag: string; task: string; ageSec: number; tools?: number; engine?: boolean }>): string {
    const lines = [`${icon('bot')} <b>Active subagents</b>`];
    for (const entry of entries) {
        const tools = typeof entry.tools === 'number' ? ` · ${entry.tools}` : '';
        const engine = entry.engine ? ` · ${SUBAGENT_ENGINE_LABEL}` : '';
        lines.push(`${escapeHtml(entry.tag)} · ${escapeHtml(truncate(entry.task, 80))} · ${entry.ageSec}s${tools}${engine}`);
    }
    return lines.join('\n');
}

export function subagentsMarkup(sessionIds: string[]): InlineKeyboardMarkup {
    return {
        inline_keyboard: sessionIds.map((id) => ([
            { text: SUBAGENT_CONTINUE_BUTTON, callback_data: `subgo:${id}` },
            { text: SUBAGENT_STOP_BUTTON, callback_data: `substop:${id}` },
        ])),
    };
}

export function usageCardText(input: UsageCardInput): string {
    const lines = [
        `${icon('money')} <b>Usage</b> · ${input.watched} watched · ${input.active} active`,
        `${icon('inbox')} ${input.tokensIn.toLocaleString('en-US')} in · ${icon('outbox')} ${input.tokensOut.toLocaleString('en-US')} out · ${icon('brain')} ${input.reasoning.toLocaleString('en-US')} reasoning`,
        `${icon('cache')} ${input.cacheRead.toLocaleString('en-US')} cache read · ${input.cacheWrite.toLocaleString('en-US')} cache write`,
    ];
    let costLine = `${icon('money')} $${input.cost.toFixed(4)} total`;
    if (input.budgetUsd && input.budgetUsd > 0) {
        const percent = Math.min(100, Math.round((input.cost / input.budgetUsd) * 100));
        costLine += ` · budget $${input.budgetUsd.toFixed(2)} (${percent}%)`;
    }
    lines.push(costLine);
    if (input.engines.length > 0) {
        lines.push('', '<b>By engine</b>');
        for (const engine of input.engines) {
            lines.push(`• ${escapeHtml(engine.label)}: ${engine.sessions} session(s) · ${formatTokenShort(engine.tokens)} tok · $${engine.cost.toFixed(4)}`);
        }
    }
    if (input.sessions.length > 0) {
        lines.push('', '<b>Top sessions</b>');
        for (const session of input.sessions.slice(0, 8)) {
            lines.push(`• ${escapeHtml(session.title)} (${escapeHtml(session.engine)}): ${formatTokenShort(session.tokens)} tok · $${session.cost.toFixed(4)}`);
        }
    }
    lines.push('', 'Use /limits for OpenCode Console quota.');
    return lines.join('\n');
}

export function usageBudgetWarning(cost: number, budget: number): string {
    return `${icon('money')} Usage budget reached: $${cost.toFixed(4)} of $${budget.toFixed(2)} across watched sessions.`;
}

export function compactDone(tag: string): string {
    return `Context compacted. New session: <code>${escapeHtml(tag)}</code>`;
}
