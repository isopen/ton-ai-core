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
import {
    EngineKind,
    DoctorReportInput,
    HandoffShowInput,
    StatusCardInput,
    ENGINE_LABELS,
    engineErrorName,
    formatTokenShort,
    langSectionLine,
    opencodeSourceDisplay,
    settingRow,
    shortUptime,
    UsageCardInput,
} from './index';

export * from './index';

export const AUTO_CONTINUE_TEXT = '继续';
export const CMD_DESC_COMPACT = '将本主题上下文压缩到新会话';
export const CMD_DESC_PRESET = '保存或应用本主题的模型预设';
export const PRESET_USAGE = '使用 /preset save <名称>、/preset <名称> 或 /preset list。';
export const PRESET_NONE = '本主题还没有保存预设。';
export const PRESET_NO_MODEL = '请先选择模型，再保存预设。';
export function presetSaved(name: string, model: string): string {
    return `预设已保存：${escapeHtml(name)} (${escapeHtml(model)})`;
}
export function presetApplied(name: string, model: string): string {
    return `预设已应用：${escapeHtml(name)} (${escapeHtml(model)})`;
}
export function presetMissing(name: string): string {
    return `未找到预设：${escapeHtml(name)}`;
}
export function presetListText(names: string[]): string {
    return [`${icon('cache')} <b>预设</b>`, ...names.map((name) => `• ${escapeHtml(name)}`)].join('\n');
}
export const COMPACT_NOTHING = '暂无可压缩的上下文。';
export const PERMISSION_REMINDER_TITLE = `${icon('question')} 权限仍在等待确认`;
export const CMD_DESC_USAGE = '显示令牌与费用用量';
export const DIGEST_PROMPT_PREFIX = '后台子代理任务已完成。';
export const COULD_NOT_LOAD_MODELS = '无法加载模型，请重试。';
export const NO_MODELS_AVAILABLE = '暂无可用模型。';
export const QUEST_DONE = '完成';
export const NO_MODEL_YET = '尚未选择模型 — 请从上方列表中选择。';
export const OUTDATED_ASK_AGAIN = '已过期，请重新提问。';
export const EFFORT_NOT_OFFERED = '该模型不提供此推理力度选项。';
export const ALREADY_SET = '已设置。';
export const MODEL_SWITCH_FAILED = '无法切换模型，请重试。';
export const MODE_PLAN_LABEL = '计划';
export const MODE_BUILD_LABEL = '构建';
export const SETTINGS_DEFAULTS_RESTORED = '已恢复默认设置。';
export const ADMIN_ONLY_MODES = '只有论坛管理员可以更改模式。';
export const ADMIN_ONLY_SESSION_CARDS = '只有论坛管理员可以调取会话卡片。';
export const ADMIN_ONLY_SETTINGS = '只有论坛管理员可以更改设置。';
export const ADMIN_ONLY_MODELS = '只有论坛管理员可以更改模型。';
export const ADMIN_ONLY_ENGINE = '只有论坛管理员可以切换引擎。';
export const ENGINE_CARD_TITLE = `${icon('bot')} <b>代理引擎</b>`;
export const ENGINE_CURRENT = '当前引擎';
export const ENGINE_DUREVENGINE_LABEL = ENGINE_LABELS.durevengine;
export const ENGINE_OPENCODE_LABEL = ENGINE_LABELS.opencode;
export const ENGINE_CLAUDECODE_LABEL = ENGINE_LABELS.claudecode;
export const ENGINE_DSEEK_LABEL = ENGINE_LABELS.dseek;
export const ENGINE_CODEX_LABEL = ENGINE_LABELS.codex;
export const ENGINE_PROVIDER_CLOUDRU_LABEL = 'Cloud.ru';
export const ENGINE_PROVIDER_GIGACHAT_LABEL = 'GigaChat';
export const ENGINE_PROVIDER_HUGGINGFACE_LABEL = 'Hugging Face';
export const ENGINE_PROVIDER_MODELSDEV_LABEL = 'Models Dev';
export const ENGINE_CARD_HINT = '切换会保留所有会话和设置。模型用 /models 选择。';
export const ENGINE_MENU_HINT = '先在下方选择引擎，再选择提供商和模型。切换会保留会话和设置。';
export const ALL_MODELS_LABEL = '全部模型';
export const modelCount = (count: number): string => `模型：${count}`;
export const ENGINE_ALREADY_ACTIVE = '该选项已处于活动状态。';
export const ENGINE_NOT_READY = `${icon('warn')} 提供商未配置 — 请设置 CLOUDRU_API_KEY/GIGACHAT_API_KEY，或使用本地 Hugging Face。`;
export const ENGINE_SWITCH_FAILED = `${icon('fail')} 无法切换引擎，请重试。`;
export const PROVIDER_CARD_TITLE = 'DurevEngine 提供商';
export const PROVIDER_CARD_HINT = '选择 DurevEngine 使用的模型提供商。切换提供商会保留会话和设置。';
export const MODEL_PROVIDER_HINT = '上方按钮用于筛选模型列表；齿轮按钮用于切换 DurevEngine 后端。';
export const MODEL_ACCESS_LABEL = '访问权限';
export const modelAccessLine = (label: string, count: number): string =>
    `${MODEL_ACCESS_LABEL}: <b>${escapeHtml(label)}</b> · ${count} 个模型`;
export const OPENCODE_ACCESS_TITLE = 'OpenCode 访问权限';
export const OPENCODE_ACCESS_HINT = 'Go — 订阅。Free — 免费模型。API — 你的 API 密钥。选择类别以筛选 /models。';
export const CLAUDE_ACCESS_TITLE = 'ClaudeCode 访问权限';
export const CLAUDE_ACCESS_HINT = 'Go — 订阅中的 Claude 模型。API — 使用你的 API 密钥的 Claude 模型。选择类别以筛选 /models。';
export const DSEEK_ACCESS_TITLE = 'DeepSeek Harness 访问权限';
export const DSEEK_ACCESS_HINT = 'Go — 订阅模型。Free — 免费模型。API — 你的 API 密钥。选择类别以筛选 /models。';
export const CODEX_ACCESS_TITLE = 'Codex 访问权限';
export const CODEX_ACCESS_HINT = 'Go — 订阅模型。Free — 免费模型。API — 你的 API 密钥。选择类别以筛选 /models。';
export const PROVIDER_ALREADY_ACTIVE = '该提供商已处于激活状态。';
export const PROVIDER_SWITCH_FAILED = `${icon('fail')} 无法切换提供商，请重试。`;
export const PROVIDER_OPENCODE_HINT = '选择 OpenCode 访问类别：Go（订阅）、Free（免费模型）或 API（你的 API 密钥）。/models 会显示该类别。';
export const providerListMore = (hidden: number): string => `… 还有 ${hidden} 个 — 用 /models 筛选`;
export const providerSwitched = (label: string): string => `${icon('rocket')} 提供商已切换到 ${label}。`;
export const engineSwitched = (kind: EngineKind): string =>
    `${icon('rocket')} 引擎已切换为 ${ENGINE_LABELS[kind]}。`;
export const engineSwitching = (kind: EngineKind): string =>
    `${icon('hourglass')} 正在切换到 ${ENGINE_LABELS[kind]}…`;
export const ACK_RATE_LIMITED = '请求受限，请稍后再试。';
export const ACK_ON_ITS_WAY = '已收到，马上处理。';
export const ANSWER_ALL_QUESTIONS = '请先回答所有问题。';
export const POLL_FINISH_BUTTON = '✅ 结束投票';
export const POLL_NO_VOTES = '投票已关闭 — 没有收到任何投票。';
export const POLL_AUTHOR_ONLY = '只有提问的作者才能结束此投票。';
export const POLL_RESTARTED = '还没有投票 — 投票已重新发送。请投票后再按“结束投票”。';
export const THOUGHT_FULL_TEXT_BUTTON = '📄 完整文本';
export const THOUGHT_DOC_FAILED = `${icon('fail')} 文档上传失败 — 改用消息发布完整文本。`;
export const PERMISSION_DECISION_LABELS: Record<PermissionDecision, string> = {
    always: '始终允许',
    once: '允许一次',
    reject: '拒绝',
};
export const SUBAGENT_FINISHED = `${checkIcon()} 子代理已完成任务。`;
export const SUBAGENT_HINT = '请在命令后直接写任务：/subagent <任务>。';
export const SUBAGENT_FALLBACK = '没有空闲的子代理槽位——任务已排入主会话队列。';
export const SUBAGENT_STOPPED = `${icon('stop')} 并行任务已停止。`;
export const SUBAGENTS_EMPTY = `${icon('warn')} 没有活跃的子代理。`;
export const SUBAGENT_CONTINUE_BUTTON = '▶ 继续';
export const SUBAGENT_STOP_BUTTON = '⏹ 停止';
export const SUBAGENT_CONTINUED = `${icon('rocket')} 已发送给子代理。`;
export const SUBAGENT_CONTINUE_FAILED = `${icon('fail')} 子代理未接受消息，请重试。`;
export const SUBAGENT_GONE = `${icon('warn')} 该子代理已不可用。`;
export const SUBAGENT_TAG = '#子代理';
export const SUBAGENT_ENGINE_LABEL = '引擎';
export const FANOUT_COPIED_ELSEWHERE =
    `${hourglassIcon()} 同样的问题已在另一个主题中运行 — 我也会把答案复制到这里。`;
export const FANOUT_HOLD_TAGGED =
    `${hourglassIcon()} 同样的问题正在本主题中回答 — 我会在共享答案中提及你。`;
export const FANOUT_HOLD_QUIET =
    `${hourglassIcon()} 同样的问题正在本主题中回答 — 共享答案会显示在这里。`;
export const PROMPT_BUSY = `${hourglassIcon()} 会话正忙，你的请求已排队。`;
export const DRAIN_STALL_NOTICE =
    `${icon('fail')} 服务器已接受请求，但没有处理它。 ` +
    '请检查 opencode serve 日志中的“Failed to drain Session”。';
export const VOICE_OFF_NOTICE =
    `${icon('warn')} 语音转写已关闭（请设置 DUREVCODE_WHISPER_ENABLED=1 和 DUREVCODE_WHISPER_MODEL） — 暂时请发送文本。`;
export const VOICE_TRANSCRIBING = `${hourglassIcon()} 正在转写语音...`;
export const VOICE_EMPTY = `${icon('fail')} 语音转写结果为空。`;
export const VOICE_FAILED = `${icon('fail')} 语音转写失败 — 请以文本形式发送。`;
export const MEDIA_TOO_LARGE = `${icon('denied')} 媒体文件过大（最大 20 MB），请以文本形式发送。`;
export const FILE_DOWNLOAD_FAILED = `${icon('fail')} 无法下载文件。`;
export const FILE_STORE_FAILED = `${icon('fail')} 无法保存文件。`;
export const FILE_TOO_LARGE = `${icon('denied')} 文件过大，请以文本形式发送。`;
export const ONLY_TEXT_FILES = `${icon('denied')} 仅接受文本文件。`;
export const CLI_SPAWN_FAILED = `${icon('fail')} CLI 进程启动失败，将重试。`;
export const CLI_FALLBACK_NOTICE = `${icon('warn')} 服务器未接受该请求，改用 CLI 回退方式运行。`;
export const CONTINUE_NOTHING = `${icon('warn')} 暂无可继续的内容 — 请先发送任务。`;
export const CONTINUE_QUEUED = `${icon('rocket')} 上一个任务已重新排队。`;
export const PERM_DECIDE_HINT = `${icon('warn')} 请回复同意或拒绝 — 或点击按钮。`;
export const PERMISSION_NEEDED_TITLE = `${icon('question')} 需要授权`;
export const ALREADY_RESOLVED = `${icon('warn')} 已经处理过了。`;
export const DECISION_SEND_FAILED = `${icon('fail')} 无法发送决定，请重试。`;
export const ANSWER_SEND_FAILED = `${icon('fail')} 无法发送答案，请重试。`;
export const QUESTION_OUTDATED = `${icon('warn')} 该问题卡片已过期 — 请在最新的卡片上回答。`;
export const QUESTION_FREE_TEXT_ONLY =
    `${icon('warn')} 请点击选项或“完成” — 只有单选问题才支持自由文本。`;
export const MODE_NO_AGENT_CONTROL = `${icon('fail')} 无法切换模式：代理控制不可用。`;
export const MODE_SWITCH_FAILED = `${icon('fail')} 无法切换模式，请重试。`;
export const MODE_SWITCH_GONE = `${icon('fail')} 无法切换模式，会话已消失。`;
export const SETTINGS_RESET_ALL = `${EMOJI.gears} 全部重置`;
export const STOPPED_AGAIN = `${icon('stop')} 已停止，请重新发送任务。`;
export const FINISHED_AGAIN = `${checkIcon()} 完成，请发送下一个任务。`;
export const TOPIC_RESTORE_FAILED = `${icon('fail')} 无法为该主题恢复会话，请重试。`;
export const TOPIC_SESSION_CREATE_FAILED = `${icon('fail')} 无法为该主题创建会话，请重试。`;
export const ADMIN_GATE_GENERIC = `${icon('denied')} 只有论坛管理员可以更改此项。`;
export const THINKING_LABEL = '思考中';
export const THOUGHT_LABEL = '思考';
export const CHARS_LABEL = '字符';
export const PLAN_LABEL = '计划';
export const CMD_DESC_STOP = '中断当前回合';
export const CMD_DESC_STATUS = '显示状态卡片';
export const CMD_DESC_ENGINE = '查看或切换代理引擎';
export const CMD_DESC_PROVIDERS = '查看或切换 DurevEngine 提供商';
export const CMD_DESC_MODE = '运行模式与仅观察';
export const CMD_DESC_MODELS = '列出或切换模型';
export const CMD_DESC_SETTINGS = '实时设置卡片';
export const CMD_DESC_LANGS = '语言设置（也可用 /lang）';
export const CMD_DESC_SUBAGENT = '并行子代理（/subagent <任务>）';
export const CMD_DESC_SUBAGENTS = '活跃子代理列表';
export const CMD_DESC_SESSIONS = '已监视会话列表';
export const CMD_DESC_HANDOFF = '查看或控制切换引擎时的上下文交接';
export const CMD_DESC_DOCTOR = '运行配置与存储自检';
export const CMD_DESC_HELP = '机器人的功能';
export const HANDOFF_ENABLED = `${checkIcon()} 已启用引擎切换上下文交接。`;
export const HANDOFF_DISABLED = `${icon('warn')} 已关闭引擎切换上下文交接。`;
export const HANDOFF_CLEARED = `${checkIcon()} 已清除待交接的上下文。`;
export const HANDOFF_NOTHING_PENDING = `${icon('warn')} 没有待交接的上下文。`;
export const HANDOFF_USAGE = '用法：/handoff [show|clear|off|on]';
export function handoffShowText(input: HandoffShowInput): string {
    const lines = [`${icon('bot')} <b>上下文交接</b> · ${input.enabled ? '开' : '关'}`];
    if (input.pendingFrom && input.pendingChars) {
        lines.push(`待交接：来自 ${escapeHtml(input.pendingFrom)} · ${input.pendingChars} 字符 — 随下一条提示发送。`);
    } else {
        lines.push('待交接：无。');
    }
    if (input.applied) {
        lines.push(`上次已交接：来自 ${escapeHtml(input.applied.from)} · ${input.applied.chars} 字符 · ${shortAgo(input.now, input.applied.at)}`);
    } else {
        lines.push('上次已交接：无。');
    }
    return lines.join('\n');
}

export function doctorReportText(input: DoctorReportInput): string {
    const labels: Record<string, string> = {
        locks: '锁文件',
        state: '状态文件',
        engineStorage: '引擎存储',
        permissions: '权限存储',
        bridge: '工具桥接',
        binaries: '可执行文件',
        durevengine: ENGINE_LABELS.durevengine,
        opencode: ENGINE_LABELS.opencode,
        claudecode: ENGINE_LABELS.claudecode,
        dseek: ENGINE_LABELS.dseek,
        codex: ENGINE_LABELS.codex,
        eventServer: '事件 SSE',
        eventStream: '事件源',
        watcher: '监视器',
        health: '引擎健康',
        queues: '队列',
        env: '环境变量',
        recovery: '存储恢复',
    };
    const groups: Record<string, string> = { engines: '引擎', system: '系统' };
    const activeLabel = '当前';
    const summary = input.failCount > 0 ? `${input.failCount} 项失败` : input.warningCount > 0 ? `${input.warningCount} 项警告` : '全部正常';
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
        '其余输入都会作为提示词发送给代理。回复消息可保留引用，@用户名可指定答复对象。',
    ].join('\n');
}

export function promptLangDirective(): string {
    return '无论用户使用什么语言，请始终用中文思考和回答；中文是你推理、中间消息和最终答案的唯一语言。';
}
export const SETTINGS_LABELS: Record<string, string> = {
    lang: '机器人语言',
    chatLang: '聊天语言',
    watchOnly: '只读模式',
    leadMention: '@提及作者',
    quoteReplies: '回复引用',
    autoFinish: '自动结束',
    finishNotices: '完成通知',
    answerFanout: '共享答案',
    subagentUsers: '子代理用户',
    newTopics: '新主题',
    voice: '语音转写',
    voiceLang: '语音识别语言',
    voiceServer: '常驻 Whisper 服务器',
    voiceThreads: 'Whisper 线程数',
    twoColumns: '双列按钮',
};

export function shortAgo(now: number, at: number): string {
    if (at === 0) return '从未';
    const sec = Math.max(1, Math.round((now - at) / 1000));
    if (sec < 60) return `${sec} 秒前`;
    if (sec < 3600) return `${Math.round(sec / 60)} 分钟前`;
    if (sec < 172800) return `${Math.round(sec / 3600)} 小时前`;
    return `${Math.round(sec / 86400)} 天前`;
}

export function subagentDispatched(parallel: number): string {
    const tail = parallel > 1 ? ` ${parallel} 个任务正在并行运行。` : '';
    return `${icon('bot')} 任务已交给并行子代理 — 答案将显示在这里。${tail}`;
}

export function switchedTo(title: string, tag: string): string {
    return `${checkIcon()} 已切换到 <b>${escapeHtml(title)}</b> · ${escapeHtml(tag)}`;
}

export const SESSION_RESET_CREATE_FAILED = `${icon('fail')} 无法创建新会话。`;
export const SESSION_RESET_ATTACH_FAILED = `${icon('fail')} 无法接入新会话。`;
export const NO_SKILLS_LOADED = '此项目未从 .opencode 加载任何技能。';

export function rateLimitedRetry(waitSec: number | string): string {
    return `${hourglassIcon()} 请求受限，约 ${waitSec} 秒后重试 — 你的请求仍在队列中。`;
}

export function promptFailed(errText: string): string {
    return `${icon('fail')} 请求失败：${escapeHtml(errText)}`;
}

export function outputDropped(count: number): string {
    return `${icon('warn')} Telegram 投递受阻期间，${count} 条较早的事件已丢失。`;
}

export function opencodeRetry(errText: string, engine: EngineKind = 'opencode'): string {
    return `${icon('warn')} ${engineErrorName(engine)} 错误：${escapeHtml(errText)} — 正在重试，你的请求仍在队列中。`;
}

export function opencodeRetryNotice(attempt: number, waitSec: number | null, text: string, engine: EngineKind = 'opencode'): string {
    const label = attempt > 0 ? `第 ${attempt} 次重试` : '重试';
    const wait = waitSec !== null && waitSec > 0 ? `，约 ${waitSec} 秒后` : '';
    const reason = text.trim() ? `：${escapeHtml(truncate(text.trim(), 400))}` : '';
    return `${hourglassIcon()} ${engineErrorName(engine)} ${label}${wait}${reason}`;
}

export function turnStoppedByServer(reason: string, engine: EngineKind = 'opencode'): string {
    return `${icon('warn')} ${engineErrorName(engine)} 停止了本轮：${escapeHtml(reason)}\n\n请再次输入以继续。`;
}

export function opencodeModelError(text: string, engine: EngineKind = 'opencode'): string {
    return `${icon('warn')} ${engineErrorName(engine)} 错误：${escapeHtml(text)}`;
}

export function explainModelError(text: string, engine: EngineKind = 'opencode'): string {
    const raw = text.trim();
    const name = engineErrorName(engine);
    const has = (pattern: RegExp): boolean => pattern.test(raw);
    if (has(/FreeTierError|free tier can only be used/i)) {
        return engine === 'durevengine'
            ? '提供商不接受外部客户端使用免费套餐模型。请选择使用自己 API 密钥的模型。'
            : '提供商不接受来自 OpenCode 客户端之外的请求使用免费套餐模型。 '
                + '代理运行的是本地 opencode 服务器，因此这些模型在这里返回 HTTP 403。 '
                + '请选择使用自己 API 密钥的模型，或在允许免费套餐的 OpenCode 应用中运行任务。';
    }
    if (has(/VariantUnavailableError|Variant unavailable/i)) {
        return '会话绑定的模型变体该模型并不提供，因此本轮无法开始。 '
            + '如果重复出现，请在主题中切换模型。';
    }
    if (has(/429|rate.?limit|too many requests/i)) {
        return '提供商正在限制该模型的请求频率。任务已保留；请稍后再发。';
    }
    if (has(/401|unauthor|forbidden|api key/i)) {
        return '提供商拒绝了该模型的凭据。请修复会话模型的 API 密钥。';
    }
    if (has(/context length|context_length|maximum context|too many tokens/i)) {
        return '请求已超出模型的上下文窗口。请为该主题开启新会话。';
    }
    if (has(/ECONNREFUSED|ENOTFOUND|ETIMEDOUT|socket hang up|fetch failed|failed to fetch|network/i)) {
        return engine === 'durevengine'
            ? '无法连接到提供商端点。请检查网络和 DurevEngine 提供商设置。'
            : '无法连接到提供商端点。请检查网络和 opencode 服务器。';
    }
    if (has(/empty provider response/i)) {
        return '模型返回了空响应，没有给出答案。请重试或在此主题中切换模型。';
    }
    if (!raw) return `${name} 未报告本轮停止的原因。`;
    return '模型调用因不明原因失败。';
}

export function isFreeLimitError(text: string): boolean {
    return /free (usage )?limit reached|usage limit reached|free (tier )?limit/i.test(text)
        || /FreeTierError|free tier can only be used/i.test(text);
}

export function modelErrorNotice(text: string, engine: EngineKind = 'opencode'): string {
    const raw = text.trim();
    const explanation = explainModelError(raw, engine);
    if (!raw) return explanation;
    return `${explanation}\n\n${engineErrorName(engine)} 的回复：${escapeHtml(truncate(raw, 400))}`;
}

export function mediaUnparsed(label: string): string {
    return `${icon('warn')} 暂时无法解析${label} — 请发送照片、视频、文档或文本。`;
}

export function cliFailed(code: number): string {
    return `${icon('fail')} CLI 进程运行失败（退出码 ${code}）。`;
}

export function permissionDecisionText(decision: PermissionDecision): string {
    if (decision === 'reject') return `${icon('denied')} 已拒绝。`;
    return `${checkIcon()} ${decision === 'always' ? '已始终允许。' : '已允许一次。'}`;
}

export function questDoneLabel(answered: number, total: number): string {
    return `已完成 ${answered}/${total}`;
}

export function modelSwitched(id: string): string {
    return `${icon('check')} 模型已切换为 <b>${escapeHtml(id)}</b>。`;
}

export function effortSet(variant: string, modelId: string): string {
    return `推理力度：<b>${escapeHtml(variant)}</b>（模型 <b>${escapeHtml(modelId)}</b>）。`;
}

export function modeSwitched(build: boolean, agentId: string): string {
    return (
        `模式：<b>${build ? MODE_BUILD_LABEL : MODE_PLAN_LABEL}</b> — 模型现在以 <b>${escapeHtml(agentId)}</b> 运行，` +
        `${build ? '可以编辑文件' : '不会编辑任何内容'}。`
    );
}

export function settingOnOff(on: boolean): string {
    return on ? '开' : '关';
}

export function settingsLabel(key: string): string {
    return SETTINGS_LABELS[key] ?? key;
}

export function watchOnlyToggleLabel(plain: boolean): string {
    return `只读模式 · ${settingOnOff(plain)}`;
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
        `模式：<b>${input.build ? MODE_BUILD_LABEL : MODE_PLAN_LABEL}</b>` +
        `${current}` +
        ' — 点击切换。\n' +
        `<b>${MODE_BUILD_LABEL}</b> — 模型可以编辑文件。\n` +
        `<b>${MODE_PLAN_LABEL}</b> — 模型只读取并回答，不做修改。\n` +
        (input.plain
            ? '“只读模式”已开启 — 文本请求会被忽略；点击底部一行恢复输入。'
            : '“只读模式”已关闭 — 底部一行可让机器人变成只旁观的观众，不提交任何内容。')
    );
}

export function modelCardText(currentId: string, currentVariant: string, models?: ModelApiInfo[], currentProviderID = ''): string {
    const current = (models ?? []).find((m) => m.id === currentId && (!currentProviderID || m.providerID === currentProviderID))
        ?? (models ?? []).find((m) => m.id === currentId);
    const context = formatModelContext(current?.limit);
    const caps = current ? describeModelCapabilities(current) : [];
    const lines = [`模型：<b>${escapeHtml(currentId || '默认')}</b> — 点击切换。`];
    if (current) {
        lines.push(`上下文：<b>${escapeHtml(context || '—')}</b>${caps.length > 0 ? ` | ${escapeHtml(caps.join('、'))}` : ''}`);
    }
    const variants = current ? modelVariantIds(current) : [];
    lines.push(
        `推理力度：<b>${escapeHtml(currentVariant || '默认')}</b>` +
            (variants.length > 0 ? ` — 选项：${escapeHtml(variants.join('、'))}` : ' — 没有变体。'),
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
        contextLine = `${icon('inbox')} 上下文 <b>${occupancyText}${limitText ? `/${limitText} (${percent}%)` : ''}</b>`;
    } else {
        contextLine = `${icon('inbox')} 上下文 <b>—</b>${limitText ? ` · 窗口 ${limitText}（本轮还没有 token）` : ''}`;
    }
    const whisper = input.whisper;
    const whisperLine = whisper?.enabled === true
        ? whisper.autoServe === false
            ? 'CLI 转写器'
            : `常驻服务器 ${whisper.serverUrl ?? ''}`
        : '关闭';
    const lines = [
        `${icon('gears')} <b>状态</b> · ${escapeHtml(input.title)} · <code>${escapeHtml(input.sessionTag)}</code>`,
        `${icon('bot')} OpenCode ${escapeHtml(opencodeSourceDisplay(input.opencodeBaseUrl))}`,
        `${icon('brain')} 模型 <b>${escapeHtml(input.modelRefText)}</b>${input.variantText ? ` (${escapeHtml(input.variantText)})` : ''} · ${input.buildMode ? MODE_BUILD_LABEL : MODE_PLAN_LABEL} · ${escapeHtml(input.sessionAgent)}`,
        contextLine,
        `${icon('active')} ${input.turnComplete ? '空闲' : '运行中'} · 最后事件 ${shortAgo(input.now, input.lastEventAt)} · 已运行 ${shortUptime(input.now - input.bootAt)}`,
    ];
    if (input.promptQueueLength > 0) lines.push(`${icon('queued')} 队列：${input.promptQueueLength}`);
    if (input.cost > 0) lines.push(`${icon('coin')} $${input.cost.toFixed(2)}`);
    if (input.now < input.rateLimitedUntil) {
        lines.push(`${icon('hourglass')} 请求受限至 ${new Date(input.rateLimitedUntil).toLocaleTimeString('zh-CN')}`);
    }
    if ((input.upstreamBackoffUntil ?? 0) > input.now) {
        lines.push(`${icon('hourglass')} 上游退避至 ${new Date(input.upstreamBackoffUntil ?? 0).toLocaleTimeString('zh-CN')}`);
    }
    const event = input.eventSource;
    if (event) {
        const transport = event.transport === 'sse' ? 'SSE' : event.transport === 'push' ? 'push' : '关闭';
        const stateMap: Record<string, string> = {
            connecting: '连接中',
            connected: '已连接',
            reconnecting: '重连中',
            disabled: '已禁用',
            stopped: '已停止',
        };
        const stateLabel = stateMap[event.state] ?? event.state;
        const last = event.lastEventAt > 0
            ? `${event.lastEventType || '事件'} ${shortAgo(input.now, event.lastEventAt)}`
            : '暂无事件';
        const error = event.lastError && (event.state === 'reconnecting' || event.state === 'disabled')
            ? ` · 错误：${escapeHtml(event.lastError)}`
            : '';
        const replay = (event.replayedEvents ?? 0) > 0 ? ` · 重放 ${event.replayedEvents}` : '';
        const resync = (event.resyncs ?? 0) > 0 ? ` · 重同步 ${event.resyncs}` : '';
        lines.push(`${icon('active')} 事件：${transport} · ${stateLabel} · 重连 ${event.reconnects}${replay}${resync} · 最近 ${last}${error}`);
    }
    if ((input.pollMs ?? 0) > 0) {
        const pollLast = (input.pollLastAt ?? 0) > 0
            ? `上次 ${input.pollLastMs ?? 0}ms（${input.pollLastSessions ?? 0} 个会话）${shortAgo(input.now, input.pollLastAt ?? 0)}`
            : '尚未运行';
        lines.push(`${icon('timer')} 轮询：${input.pollMs}ms · ${pollLast} · p95 ${input.pollP95Ms ?? 0}ms · 错误 ${input.pollErrors ?? 0}`);
    }
    if (input.watcher) {
        const watch = input.watcher.lastWatchAt > 0 ? shortAgo(input.now, input.watcher.lastWatchAt) : '仅轮询';
        lines.push(`${icon('timer')} 监视器：${escapeHtml(input.watcher.mode)} · watch ${watch} · 周期 ${shortAgo(input.now, input.watcher.lastTickAt)} · 文件 ${input.watcher.files ?? 0}/${input.watcher.pendingFiles ?? 0} 待处理 · 延迟 ${input.watcher.deliveryLagMs ?? 0}ms${input.watcher.watchError ? ` · 错误：${escapeHtml(input.watcher.watchError)}` : ''}`);
    }
    if (input.health) {
        const err = input.health.error ? ` · ${escapeHtml(input.health.error)}` : '';
        lines.push(`${icon('active')} 健康：${input.health.ok ? '正常' : '失败'} · ${shortAgo(input.now, input.health.at)}${err}`);
    }
    if (input.handoff) {
        const parts = [`交接：${input.handoff.enabled ? '开启' : '关闭'}`];
        if (input.handoff.pendingFrom && input.handoff.pendingChars) {
            parts.push(`待处理 ${input.handoff.pendingFrom} ${input.handoff.pendingChars} 字符`);
        }
        if (input.handoff.appliedFrom && input.handoff.appliedChars !== undefined) {
            parts.push(`已应用 ${input.handoff.appliedFrom} ${input.handoff.appliedChars} 字符 ${shortAgo(input.now, input.handoff.appliedAt ?? 0)}`);
        }
        lines.push(`${icon('bot')} ${escapeHtml(parts.join(' · '))}`);
    }
    if (typeof input.watchedCount === 'number') {
        lines.push(`${icon('queued')} 会话 ${input.activeCount ?? 0}/${input.watchedCount} 活跃 · 待处理 ${input.pendingEvents ?? 0} · 处理中 ${input.inFlightEvents ?? 0}`);
    }
    lines.push(`${icon('toolbox')} Whisper：${whisperLine}（${whisper?.threads ?? 0} 线程，${whisper?.language ?? '自动'}）`);
    if (input.voice) {
        lines.push(`${icon('timer')} 上次语音 ${input.voice.audioSec.toFixed(0)} 秒 → ${(input.voice.processingMs / 1000).toFixed(1)} 秒（${shortAgo(input.now, input.voice.at)}）`);
    }
    return `${lines.join('\n')}\n`;
}

export function statusCardMarkup(sessionId: string): InlineKeyboardMarkup {
    return { inline_keyboard: [[{ text: `${EMOJI.active} 刷新`, callback_data: `status:${sessionId}` }]] };
}

export function sessionRowLabel(title: string, running: boolean, occupancy: number, cost: number): string {
    const stateMark = running ? `${EMOJI.active} 运行中` : `${EMOJI.soon} 空闲`;
    return `${title} · ${stateMark} · ${formatTokenShort(occupancy)} tok · $${cost.toFixed(3)}`;
}

export function sessionsCardText(rows: string[], count: number, plain: boolean): string {
    const header = `${icon('cache')} <b>会话</b> · ${count} ${plain ? '个可用' : '个受监视'}`;
    if (rows.length === 0) {
        return `${header}\n${plain ? '暂无可用会话。' : '暂无受监视的会话。'}`;
    }
    return `${header}\n${rows.join('\n')}\n\n点击一行以${plain ? '将聊天切换到该会话' : '打开它的状态卡片'}。\n`;
}

export function settingsCardText(rows: Array<{ label: string; display: string }>, where?: 'topic' | 'chat'): string {
    const lines = rows.map((row) => settingRow(row.label, row.display));
    const scope = where === 'topic'
        ? '这些设置仅适用于本主题；Whisper 服务器/线程数对整个机器人生效。'
        : where === 'chat'
            ? '这些设置仅适用于本聊天；Whisper 服务器/线程数对整个机器人生效。'
            : '设置会在重启后保留。';
    return `${icon('gears')} <b>设置</b>\n${lines.join('\n')}\n\n点击一行进行切换。${scope}\n`;
}

export function langsCardText(rows: Array<{ label: string; display: string }>, where?: 'topic' | 'chat'): string {
    const [bot, chat] = rows;
    const lines = [
        langSectionLine('bot', bot?.label ?? 'lang', bot?.display ?? '', '第一行按钮'),
        langSectionLine('chat', chat?.label ?? 'chatLang', chat?.display ?? '', '第二行按钮'),
    ];
    const scope = where === 'topic'
        ? '机器人语言对整个机器人生效；聊天语言仅适用于本主题。'
        : where === 'chat'
            ? '机器人语言对整个机器人生效；聊天语言仅适用于本聊天。'
            : '机器人语言对整个机器人生效；聊天语言按主题或聊天各自生效。';
    return `${icon('globe')} <b>语言</b>\n\n${lines.join('\n')}\n\n请在下方对应的行中选择语言。${scope}\n`;
}

export function stopControlText(build: boolean): string {
    const mode = build ? MODE_BUILD_LABEL : MODE_PLAN_LABEL;
    return `${rocketIcon()} 运行中 · ${mode} — 点击“停止”可中断并重写任务。`;
}

export function stopMarkup(sessionId: string): InlineKeyboardMarkup {
    return { inline_keyboard: [[
        { text: `${EMOJI.coffee} 停止`, callback_data: `stop:${sessionId}` },
    ]] };
}

export function subagentStopMarkup(sessionId: string): InlineKeyboardMarkup {
    return { inline_keyboard: [[
        { text: `${EMOJI.coffee} 停止`, callback_data: `substop:${sessionId}` },
    ]] };
}

export function subagentsCardText(entries: Array<{ tag: string; task: string; ageSec: number; tools?: number; engine?: boolean }>): string {
    const lines = [`${icon('bot')} <b>活跃子代理</b>`];
    for (const entry of entries) {
        const tools = typeof entry.tools === 'number' ? ` · ${entry.tools}` : '';
        const engine = entry.engine ? ` · ${SUBAGENT_ENGINE_LABEL}` : '';
        lines.push(`${escapeHtml(entry.tag)} · ${escapeHtml(truncate(entry.task, 80))} · ${entry.ageSec} 秒${tools}${engine}`);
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
        `${icon('money')} <b>用量</b> · ${input.watched} 个已监控 · ${input.active} 个活跃`,
        `${icon('inbox')} ${input.tokensIn.toLocaleString('en-US')} 输入 · ${icon('outbox')} ${input.tokensOut.toLocaleString('en-US')} 输出 · ${icon('brain')} ${input.reasoning.toLocaleString('en-US')} 推理`,
        `${icon('cache')} ${input.cacheRead.toLocaleString('en-US')} 缓存读 · ${input.cacheWrite.toLocaleString('en-US')} 缓存写`,
    ];
    let costLine = `${icon('money')} $${input.cost.toFixed(4)} 总计`;
    if (input.budgetUsd && input.budgetUsd > 0) {
        const percent = Math.min(100, Math.round((input.cost / input.budgetUsd) * 100));
        costLine += ` · 预算 $${input.budgetUsd.toFixed(2)} (${percent}%)`;
    }
    lines.push(costLine);
    if (input.engines.length > 0) {
        lines.push('', '<b>按引擎</b>');
        for (const engine of input.engines) {
            lines.push(`• ${escapeHtml(engine.label)}: ${engine.sessions} 个会话 · ${formatTokenShort(engine.tokens)} tok · $${engine.cost.toFixed(4)}`);
        }
    }
    if (input.sessions.length > 0) {
        lines.push('', '<b>热门会话</b>');
        for (const session of input.sessions.slice(0, 8)) {
            lines.push(`• ${escapeHtml(session.title)} (${escapeHtml(session.engine)}): ${formatTokenShort(session.tokens)} tok · $${session.cost.toFixed(4)}`);
        }
    }
    lines.push('', '/limits 查看 OpenCode Console 配额。');
    return lines.join('\n');
}

export function usageBudgetWarning(cost: number, budget: number): string {
    return `${icon('money')} 已达到用量预算：$${cost.toFixed(4)} / $${budget.toFixed(2)}（已监控会话）。`;
}

export function compactDone(tag: string): string {
    return `上下文已压缩。新会话：<code>${escapeHtml(tag)}</code>`;
}
