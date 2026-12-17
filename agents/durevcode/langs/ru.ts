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

export const AUTO_CONTINUE_TEXT = 'Продолжить';
export const CMD_DESC_COMPACT = 'Сжать контекст топика в новую сессию';
export const CMD_DESC_PRESET = 'Сохранить или применить пресет модели для топика';
export const PRESET_USAGE = 'Используйте /preset save <имя>, /preset <имя> или /preset list.';
export const PRESET_NONE = 'Для этого топика ещё нет пресетов.';
export const PRESET_NO_MODEL = 'Сначала выберите модель, затем сохраните пресет.';
export function presetSaved(name: string, model: string): string {
    return `Пресет сохранён: ${escapeHtml(name)} (${escapeHtml(model)})`;
}
export function presetApplied(name: string, model: string): string {
    return `Пресет применён: ${escapeHtml(name)} (${escapeHtml(model)})`;
}
export function presetMissing(name: string): string {
    return `Пресет не найден: ${escapeHtml(name)}`;
}
export function presetListText(names: string[]): string {
    return [`${icon('cache')} <b>Пресеты</b>`, ...names.map((name) => `• ${escapeHtml(name)}`)].join('\n');
}
export const COMPACT_NOTHING = 'Пока нечего сжимать.';
export const PERMISSION_REMINDER_TITLE = `${icon('question')} Разрешение всё ещё ожидает ответа`;
export const CMD_DESC_USAGE = 'Показать расход токенов и стоимость';
export const DIGEST_PROMPT_PREFIX = 'Фоновая подзадача сабагента завершена.';
export const COULD_NOT_LOAD_MODELS = 'Не удалось загрузить модели, попробуйте ещё раз.';
export const NO_MODELS_AVAILABLE = 'Доступных моделей нет.';
export const QUEST_DONE = 'Готово';
export const NO_MODEL_YET = 'Модель ещё не выбрана — выберите из списка выше.';
export const OUTDATED_ASK_AGAIN = 'Устарело, спросите заново.';
export const EFFORT_NOT_OFFERED = 'Такой уровень усилий не предлагается этой моделью.';
export const ALREADY_SET = 'Уже установлено.';
export const MODEL_SWITCH_FAILED = 'Не удалось переключить модель, попробуйте ещё раз.';
export const MODE_PLAN_LABEL = 'План';
export const MODE_BUILD_LABEL = 'Билд';
export const SETTINGS_DEFAULTS_RESTORED = 'Настройки по умолчанию восстановлены.';
export const ADMIN_ONLY_MODES = 'Только админы форума могут менять режимы.';
export const ADMIN_ONLY_SESSION_CARDS = 'Только админы форума могут получать карточки сессий.';
export const ADMIN_ONLY_SETTINGS = 'Только админы форума могут менять настройки.';
export const ADMIN_ONLY_MODELS = 'Только админы форума могут менять модели.';
export const ADMIN_ONLY_ENGINE = 'Только админы форума могут менять движок.';
export const ENGINE_CARD_TITLE = `${icon('bot')} <b>Движок агента</b>`;
export const ENGINE_CURRENT = 'Активный движок';
export const ENGINE_DUREVENGINE_LABEL = ENGINE_LABELS.durevengine;
export const ENGINE_OPENCODE_LABEL = ENGINE_LABELS.opencode;
export const ENGINE_CLAUDECODE_LABEL = ENGINE_LABELS.claudecode;
export const ENGINE_DSEEK_LABEL = ENGINE_LABELS.dseek;
export const ENGINE_CODEX_LABEL = ENGINE_LABELS.codex;
export const ENGINE_PROVIDER_CLOUDRU_LABEL = 'Cloud.ru';
export const ENGINE_PROVIDER_GIGACHAT_LABEL = 'GigaChat';
export const ENGINE_PROVIDER_HUGGINGFACE_LABEL = 'Hugging Face';
export const ENGINE_PROVIDER_MODELSDEV_LABEL = 'Models Dev';
export const ENGINE_CARD_HINT = 'При переключении сессии и настройки сохраняются. Модели выбираются командой /models.';
export const ENGINE_MENU_HINT = 'Выберите движок, затем провайдера и модель ниже. Сессии и настройки сохраняются.';
export const ALL_MODELS_LABEL = 'Все модели';
export const modelCount = (count: number): string => `моделей: ${count}`;
export const ENGINE_ALREADY_ACTIVE = 'Этот вариант уже активен.';
export const ENGINE_NOT_READY = `${icon('warn')} Провайдер не настроен — укажите CLOUDRU_API_KEY или GIGACHAT_API_KEY, или используйте локальный Hugging Face.`;
export const ENGINE_SWITCH_FAILED = `${icon('fail')} Не удалось сменить движок, попробуйте ещё раз.`;
export const PROVIDER_CARD_TITLE = 'Провайдер DurevEngine';
export const PROVIDER_CARD_HINT = 'Выбери, какой провайдер моделей использует DurevEngine. Смена провайдера сохраняет сессии и настройки.';
export const MODEL_PROVIDER_HINT = 'Верхние кнопки фильтруют список моделей; кнопки с шестерёнкой переключают бэкенд DurevEngine.';
export const MODEL_ACCESS_LABEL = 'Доступ';
export const modelAccessLine = (label: string, count: number): string =>
    `${MODEL_ACCESS_LABEL}: <b>${escapeHtml(label)}</b> · моделей: ${count}`;
export const OPENCODE_ACCESS_TITLE = 'Доступ OpenCode';
export const OPENCODE_ACCESS_HINT = 'Go — подписка. Free — бесплатные модели. API — ваш API-ключ. Выберите категорию, чтобы отфильтровать /models.';
export const CLAUDE_ACCESS_TITLE = 'Доступ ClaudeCode';
export const CLAUDE_ACCESS_HINT = 'Go — Claude-модели по подписке. API — Claude-модели по вашему API-ключу. Выберите категорию, чтобы отфильтровать /models.';
export const DSEEK_ACCESS_TITLE = 'Доступ DeepSeek Harness';
export const DSEEK_ACCESS_HINT = 'Go — модели по подписке. Free — бесплатные модели. API — ваш API-ключ. Выберите категорию, чтобы отфильтровать /models.';
export const CODEX_ACCESS_TITLE = 'Доступ Codex';
export const CODEX_ACCESS_HINT = 'Go — модели по подписке. Free — бесплатные модели. API — ваш API-ключ. Выберите категорию, чтобы отфильтровать /models.';
export const PROVIDER_ALREADY_ACTIVE = 'Этот провайдер уже активен.';
export const PROVIDER_SWITCH_FAILED = `${icon('fail')} Не удалось сменить провайдера, попробуй ещё раз.`;
export const PROVIDER_OPENCODE_HINT = 'Выберите категорию доступа OpenCode: Go (подписка), Free (бесплатные модели) или API (ваш API-ключ). /models покажет модели этой категории.';
export const providerListMore = (hidden: number): string => `… ещё ${hidden} — фильтр через /models`;
export const providerSwitched = (label: string): string => `${icon('rocket')} Провайдер переключён на ${label}.`;
export const engineSwitched = (kind: EngineKind): string =>
    `${icon('rocket')} Движок переключён: ${ENGINE_LABELS[kind]}.`;
export const engineSwitching = (kind: EngineKind): string =>
    `${icon('hourglass')} Переключаю на ${ENGINE_LABELS[kind]}…`;
export const ACK_RATE_LIMITED = 'Лимит запросов, попробуйте чуть позже.';
export const ACK_ON_ITS_WAY = 'Принято, выполняю.';
export const ANSWER_ALL_QUESTIONS = 'Сначала ответьте на все вопросы.';
export const POLL_FINISH_BUTTON = '✅ Завершить голосование';
export const POLL_NO_VOTES = 'Опрос закрыт — голосов не было.';
export const POLL_AUTHOR_ONLY = 'Завершить голосование может только автор вопроса.';
export const POLL_RESTARTED = 'Голосов пока нет — опрос отправлен заново. Проголосуйте и нажмите «Завершить» ещё раз.';
export const THOUGHT_FULL_TEXT_BUTTON = '📄 Полный текст';
export const THOUGHT_DOC_FAILED = `${icon('fail')} Не удалось загрузить документ — публикую полный текст сообщениями.`;
export const PERMISSION_DECISION_LABELS: Record<PermissionDecision, string> = {
    always: 'Разрешить всегда',
    once: 'Разрешить один раз',
    reject: 'Запретить',
};
export const SUBAGENT_FINISHED = `${checkIcon()} Сабагент завершил задачу.`;
export const SUBAGENT_HINT = 'Напишите задачу сразу после команды: /subagent <задача>.';
export const SUBAGENT_FALLBACK = 'Свободного слота субагента нет — задача встала в очередь основной сессии.';
export const SUBAGENT_STOPPED = `${icon('stop')} Параллельная задача остановлена.`;
export const SUBAGENTS_EMPTY = `${icon('warn')} Нет активных сабагентов.`;
export const SUBAGENT_CONTINUE_BUTTON = '▶ Продолжить';
export const SUBAGENT_STOP_BUTTON = '⏹ Стоп';
export const SUBAGENT_CONTINUED = `${icon('rocket')} Передано сабагенту.`;
export const SUBAGENT_CONTINUE_FAILED = `${icon('fail')} Сабагент не принял сообщение, попробуйте снова.`;
export const SUBAGENT_GONE = `${icon('warn')} Этот сабагент больше недоступен.`;
export const SUBAGENT_TAG = '#субагент';
export const SUBAGENT_ENGINE_LABEL = 'движок';
export const FANOUT_COPIED_ELSEWHERE =
    `${hourglassIcon()} Тот же вопрос уже выполняется в другом топике — скопирую ответ и сюда.`;
export const FANOUT_HOLD_TAGGED =
    `${hourglassIcon()} Тот же вопрос уже отвечается в этом топике — отмечу вас в общем ответе.`;
export const FANOUT_HOLD_QUIET =
    `${hourglassIcon()} Тот же вопрос уже отвечается в этом топике — общий ответ появится здесь.`;
export const PROMPT_BUSY = `${hourglassIcon()} Сессия занята, ваш запрос в очереди.`;
export const DRAIN_STALL_NOTICE =
    `${icon('fail')} Сервер принял запрос, но не обрабатывает его. ` +
    'Проверьте лог opencode serve на «Failed to drain Session».';
export const VOICE_OFF_NOTICE =
    `${icon('warn')} Расшифровка голосовых выключена (задайте DUREVCODE_WHISPER_ENABLED=1 и DUREVCODE_WHISPER_MODEL) — пока отправляйте текстом.`;
export const VOICE_TRANSCRIBING = `${hourglassIcon()} Расшифровываю голосовое...`;
export const VOICE_EMPTY = `${icon('fail')} Расшифровка голосового оказалась пустой.`;
export const VOICE_FAILED = `${icon('fail')} Не удалось расшифровать голосовое — отправьте текстом.`;
export const MEDIA_TOO_LARGE = `${icon('denied')} Медиа слишком большое (макс. 20 МБ), отправьте текстом.`;
export const FILE_DOWNLOAD_FAILED = `${icon('fail')} Не удалось скачать файл.`;
export const FILE_STORE_FAILED = `${icon('fail')} Не удалось сохранить файл.`;
export const FILE_TOO_LARGE = `${icon('denied')} Файл слишком большой, отправьте текстом.`;
export const ONLY_TEXT_FILES = `${icon('denied')} Принимаются только текстовые файлы.`;
export const CLI_SPAWN_FAILED = `${icon('fail')} Не удалось запустить CLI-процесс, повторю попытку.`;
export const CLI_FALLBACK_NOTICE = `${icon('warn')} Сервер не принял запрос, запускаю через CLI-fallback.`;
export const CONTINUE_NOTHING = `${icon('warn')} Продолжать пока нечего — сначала отправьте задачу.`;
export const CONTINUE_QUEUED = `${icon('rocket')} Предыдущая задача снова в очереди.`;
export const PERM_DECIDE_HINT = `${icon('warn')} Скажите да или нет — или нажмите кнопку.`;
export const PERMISSION_NEEDED_TITLE = `${icon('question')} Требуется разрешение`;
export const ALREADY_RESOLVED = `${icon('warn')} Уже обработано.`;
export const DECISION_SEND_FAILED = `${icon('fail')} Не удалось отправить решение, попробуйте ещё раз.`;
export const ANSWER_SEND_FAILED = `${icon('fail')} Не удалось отправить ответ, попробуйте ещё раз.`;
export const QUESTION_OUTDATED = `${icon('warn')} Эта карточка вопроса устарела — отвечайте на свежую.`;
export const QUESTION_FREE_TEXT_ONLY =
    `${icon('warn')} Нажмите вариант или «Готово» — свободный текст подходит только для одиночных вопросов.`;
export const MODE_NO_AGENT_CONTROL = `${icon('fail')} Не удалось сменить режим: управление агентом недоступно.`;
export const MODE_SWITCH_FAILED = `${icon('fail')} Не удалось сменить режим, попробуйте ещё раз.`;
export const MODE_SWITCH_GONE = `${icon('fail')} Не удалось сменить режим, сессия исчезла.`;
export const SETTINGS_RESET_ALL = `${EMOJI.gears} Сбросить всё`;
export const STOPPED_AGAIN = `${icon('stop')} Остановлено, отправьте задачу заново.`;
export const FINISHED_AGAIN = `${checkIcon()} Готово, отправьте следующую задачу.`;
export const TOPIC_RESTORE_FAILED = `${icon('fail')} Не удалось восстановить сессию для этого топика, попробуйте ещё раз.`;
export const TOPIC_SESSION_CREATE_FAILED = `${icon('fail')} Не удалось создать сессию для этого топика, попробуйте ещё раз.`;
export const ADMIN_GATE_GENERIC = `${icon('denied')} Менять это могут только админы форума.`;
export const THINKING_LABEL = 'Размышляю';
export const THOUGHT_LABEL = 'Размышления';
export const CHARS_LABEL = 'симв.';
export const PLAN_LABEL = 'План';
export const CMD_DESC_STOP = 'Прервать текущий ход';
export const CMD_DESC_STATUS = 'Показать карточку статуса';
export const CMD_DESC_ENGINE = 'Список или смена движка агента';
export const CMD_DESC_PROVIDERS = 'Список или смена провайдера DurevEngine';
export const CMD_DESC_MODE = 'Режим работы и watch only';
export const CMD_DESC_MODELS = 'Список или смена модели';
export const CMD_DESC_SETTINGS = 'Карточка живых настроек';
export const CMD_DESC_LANGS = 'Языковые настройки (также /lang)';
export const CMD_DESC_SUBAGENT = 'Параллельный субагент (/subagent <задача>)';
export const CMD_DESC_SUBAGENTS = 'Список активных сабагентов';
export const CMD_DESC_SESSIONS = 'Список отслеживаемых сессий';
export const CMD_DESC_HANDOFF = 'Показать или настроить перенос контекста при смене движка';
export const CMD_DESC_DOCTOR = 'Проверка конфигурации и хранилищ';
export const CMD_DESC_HELP = 'Что умеет бот';
export const HANDOFF_ENABLED = `${checkIcon()} Перенос контекста между движками включён.`;
export const HANDOFF_DISABLED = `${icon('warn')} Перенос контекста между движками выключен.`;
export const HANDOFF_CLEARED = `${checkIcon()} Ожидающий перенос контекста очищен.`;
export const HANDOFF_NOTHING_PENDING = `${icon('warn')} Нет ожидающего переноса контекста.`;
export const HANDOFF_USAGE = 'Использование: /handoff [show|clear|off|on]';
export function handoffShowText(input: HandoffShowInput): string {
    const lines = [`${icon('bot')} <b>Перенос контекста</b> · ${input.enabled ? 'вкл' : 'выкл'}`];
    if (input.pendingFrom && input.pendingChars) {
        lines.push(`Ожидает: из ${escapeHtml(input.pendingFrom)} · ${input.pendingChars} симв. — уйдёт с первым промптом.`);
    } else {
        lines.push('Ожидает: ничего.');
    }
    if (input.applied) {
        lines.push(`Последний перенос: из ${escapeHtml(input.applied.from)} · ${input.applied.chars} симв. · ${shortAgo(input.now, input.applied.at)}`);
    } else {
        lines.push('Последний перенос: не было.');
    }
    return lines.join('\n');
}

export function doctorReportText(input: DoctorReportInput): string {
    const labels: Record<string, string> = {
        locks: 'Блокировки',
        state: 'Файл состояния',
        engineStorage: 'Хранилище движка',
        permissions: 'Разрешения',
        bridge: 'Tool bridge',
        binaries: 'Бинарники',
        durevengine: ENGINE_LABELS.durevengine,
        opencode: ENGINE_LABELS.opencode,
        claudecode: ENGINE_LABELS.claudecode,
        dseek: ENGINE_LABELS.dseek,
        codex: ENGINE_LABELS.codex,
        eventServer: 'Событийный SSE',
        eventStream: 'Источник событий',
        watcher: 'Наблюдатель',
        health: 'Health движков',
        queues: 'Очереди',
        env: 'Окружение',
        recovery: 'Восстановление хранилища',
    };
    const groups: Record<string, string> = { engines: 'Движки', system: 'Система' };
    const activeLabel = 'активен';
    const summary = input.failCount > 0 ? `ошибок: ${input.failCount}` : input.warningCount > 0 ? `предупреждений: ${input.warningCount}` : 'всё в порядке';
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
        'Всё остальное, что вы пишете, уходит агенту как промпт. Ответьте на сообщение — сохранится цитата, упомяните @username — ответ будет адресован.',
    ].join('\n');
}

export function promptLangDirective(): string {
    return 'Размышляй и отвечай всегда по-русски, независимо от языка пользователя; русский — единственный язык твоих рассуждений, промежуточных сообщений и ответа.';
}
export const SETTINGS_LABELS: Record<string, string> = {
    lang: 'Язык бота',
    chatLang: 'Язык чата',
    watchOnly: 'Только просмотр',
    leadMention: 'Упоминание автора',
    quoteReplies: 'Цитаты ответов',
    autoFinish: 'Авто-завершение',
    finishNotices: 'Уведомления о завершении',
    answerFanout: 'Общие ответы',
    subagentUsers: 'Пользователи сабагентов',
    newTopics: 'Новые топики',
    voice: 'Расшифровка голосовых',
    voiceLang: 'Язык голосовых',
    voiceServer: 'Резидентный whisper-сервер',
    voiceThreads: 'Потоки Whisper',
    twoColumns: 'Две колонки',
};


export function shortAgo(now: number, at: number): string {
    if (at === 0) return 'никогда';
    const sec = Math.max(1, Math.round((now - at) / 1000));
    if (sec < 60) return `${sec} с назад`;
    if (sec < 3600) return `${Math.round(sec / 60)} мин назад`;
    if (sec < 172800) return `${Math.round(sec / 3600)} ч назад`;
    return `${Math.round(sec / 86400)} д назад`;
}

export function subagentDispatched(parallel: number): string {
    const tail = parallel > 1 ? ` Параллельно идут ещё ${parallel} задач.` : '';
    return `${icon('bot')} Задача ушла параллельному сабагенту — ответ появится здесь.${tail}`;
}

export function switchedTo(title: string, tag: string): string {
    return `${checkIcon()} Переключено на <b>${escapeHtml(title)}</b> · ${escapeHtml(tag)}`;
}

export const SESSION_RESET_CREATE_FAILED = `${icon('fail')} Не удалось создать новую сессию.`;
export const SESSION_RESET_ATTACH_FAILED = `${icon('fail')} Не удалось подключить новую сессию.`;
export const NO_SKILLS_LOADED = 'Для этого проекта из .opencode не загружено ни одного скилла.';

export function rateLimitedRetry(waitSec: number | string): string {
    return `${hourglassIcon()} Лимит запросов, повтор примерно через ${waitSec} с — ваш запрос остаётся в очереди.`;
}

export function promptFailed(errText: string): string {
    return `${icon('fail')} Запрос не удался: ${escapeHtml(errText)}`;
}

export function outputDropped(count: number): string {
    return `${icon('warn')} ${count} ранних событий потеряно, пока доставка в Telegram была заблокирована.`;
}

export function opencodeRetry(errText: string, engine: EngineKind = 'opencode'): string {
    return `${icon('warn')} Ошибка ${engineErrorName(engine)}: ${escapeHtml(errText)} — повторяю, ваш запрос остаётся в очереди.`;
}

export function opencodeRetryNotice(attempt: number, waitSec: number | null, text: string, engine: EngineKind = 'opencode'): string {
    const label = attempt > 0 ? `повтор ${attempt}` : 'повтор';
    const wait = waitSec !== null && waitSec > 0 ? ` через ~${waitSec} с` : '';
    const reason = text.trim() ? `: ${escapeHtml(truncate(text.trim(), 400))}` : '';
    return `${hourglassIcon()} ${engineErrorName(engine)}, ${label}${wait}${reason}`;
}

export function turnStoppedByServer(reason: string, engine: EngineKind = 'opencode'): string {
    return `${icon('warn')} ${engineErrorName(engine)} остановил ход: ${escapeHtml(reason)}\n\nНапишите снова, чтобы продолжить.`;
}

export function opencodeModelError(text: string, engine: EngineKind = 'opencode'): string {
    return `${icon('warn')} Ошибка ${engineErrorName(engine)}: ${escapeHtml(text)}`;
}

export function explainModelError(text: string, engine: EngineKind = 'opencode'): string {
    const raw = text.trim();
    const name = engineErrorName(engine);
    const has = (pattern: RegExp): boolean => pattern.test(raw);
    if (has(/FreeTierError|free tier can only be used/i)) {
        return engine === 'durevengine'
            ? 'провайдер не принимает модели бесплатного тарифа для внешних клиентов. Выберите модель со своим API-ключом.'
            : 'провайдер не принимает модели бесплатного тарифа для запросов вне клиента OpenCode. '
                + 'Агент управляет локальным сервером opencode, поэтому такие модели отвечают здесь ошибкой HTTP 403. '
                + 'Выберите модель со своим API-ключом или запустите задачу из приложения OpenCode, где free tier разрешён.';
    }
    if (has(/VariantUnavailableError|Variant unavailable/i)) {
        return 'сессия закреплена за вариантом модели, которого у модели нет, поэтому ход не может начаться. '
            + 'Переключите модель в топике, если это повторяется.';
    }
    if (has(/429|rate.?limit|too many requests/i)) {
        return 'провайдер ограничивает частоту запросов к этой модели. Задача сохранена; напишите снова через минуту.';
    }
    if (has(/401|unauthor|forbidden|api key/i)) {
        return 'провайдер отклонил учётные данные этой модели. Исправьте API-ключ модели сессии.';
    }
    if (has(/context length|context_length|maximum context|too many tokens/i)) {
        return 'запрос больше не помещается в контекстное окно модели. Начните для этого топика новую сессию.';
    }
    if (has(/ECONNREFUSED|ENOTFOUND|ETIMEDOUT|socket hang up|fetch failed|failed to fetch|network/i)) {
        return engine === 'durevengine'
            ? 'не удалось связаться с эндпоинтом провайдера. Проверьте сеть и настройки провайдера DurevEngine.'
            : 'не удалось связаться с эндпоинтом провайдера. Проверьте сеть и сервер opencode.';
    }
    if (has(/empty provider response/i)) {
        return 'модель вернула пустой ответ и не дала ответа. Повторите запрос или переключите модель в этом топике.';
    }
    if (!raw) return `${name} не сообщил причину остановки хода.`;
    return 'вызов модели не удался по неясной причине.';
}

export function isFreeLimitError(text: string): boolean {
    return /free (usage )?limit reached|usage limit reached|free (tier )?limit/i.test(text)
        || /FreeTierError|free tier can only be used/i.test(text);
}

export function modelErrorNotice(text: string, engine: EngineKind = 'opencode'): string {
    const raw = text.trim();
    const explanation = explainModelError(raw, engine);
    if (!raw) return explanation;
    return `${explanation}\n\n${engineErrorName(engine)} сказал: ${escapeHtml(truncate(raw, 400))}`;
}

export function mediaUnparsed(label: string): string {
    return `${icon('warn')} ${label} пока не разобрать — отправьте фото, видео, документ или текст.`;
}

export function cliFailed(code: number): string {
    return `${icon('fail')} CLI-процесс завершился с ошибкой (код ${code}).`;
}

export function permissionDecisionText(decision: PermissionDecision): string {
    if (decision === 'reject') return `${icon('denied')} Запрещено.`;
    return `${checkIcon()} ${decision === 'always' ? 'Разрешено всегда.' : 'Разрешено один раз.'}`;
}

export function questDoneLabel(answered: number, total: number): string {
    return `Готово ${answered}/${total}`;
}

export function modelSwitched(id: string): string {
    return `${icon('check')} Модель переключена на <b>${escapeHtml(id)}</b>.`;
}

export function effortSet(variant: string, modelId: string): string {
    return `Усилие: <b>${escapeHtml(variant)}</b> для <b>${escapeHtml(modelId)}</b>.`;
}

export function modeSwitched(build: boolean, agentId: string): string {
    return (
        `Режим: <b>${build ? MODE_BUILD_LABEL : MODE_PLAN_LABEL}</b> — модель теперь работает как <b>${escapeHtml(agentId)}</b> и ` +
        `${build ? 'может редактировать файлы' : 'ничего не редактирует'}.`
    );
}

export function settingOnOff(on: boolean): string {
    return on ? 'вкл' : 'выкл';
}

export function settingsLabel(key: string): string {
    return SETTINGS_LABELS[key] ?? key;
}

export function watchOnlyToggleLabel(plain: boolean): string {
    return `Только просмотр · ${settingOnOff(plain)}`;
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
        `Режим: <b>${input.build ? MODE_BUILD_LABEL : MODE_PLAN_LABEL}</b>` +
        `${current}` +
        ' — нажмите, чтобы переключить.\n' +
        `<b>${MODE_BUILD_LABEL}</b> — модель может редактировать файлы.\n` +
        `<b>${MODE_PLAN_LABEL}</b> — модель только читает и отвечает, без правок.\n` +
        (input.plain
            ? '«Только просмотр» включён — текстовые запросы игнорируются; нажмите нижний ряд, чтобы вернуть ввод.'
            : '«Только просмотр» выключен — нижний ряд превращает бота в наблюдателя, который ничего не отправляет.')
    );
}

export function modelCardText(currentId: string, currentVariant: string, models?: ModelApiInfo[], currentProviderID = ''): string {
    const current = (models ?? []).find((m) => m.id === currentId && (!currentProviderID || m.providerID === currentProviderID))
        ?? (models ?? []).find((m) => m.id === currentId);
    const context = formatModelContext(current?.limit);
    const caps = current ? describeModelCapabilities(current) : [];
    const lines = [`Модель: <b>${escapeHtml(currentId || 'по умолчанию')}</b> — нажмите, чтобы переключить.`];
    if (current) {
        lines.push(`Контекст: <b>${escapeHtml(context || '—')}</b>${caps.length > 0 ? ` | ${escapeHtml(caps.join(', '))}` : ''}`);
    }
    const variants = current ? modelVariantIds(current) : [];
    lines.push(
        `Усилие: <b>${escapeHtml(currentVariant || 'по умолчанию')}</b>` +
            (variants.length > 0 ? ` — варианты: ${escapeHtml(variants.join(', '))}` : ' — вариантов нет.'),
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
        contextLine = `${icon('inbox')} Контекст <b>${occupancyText}${limitText ? `/${limitText} (${percent}%)` : ''}</b>`;
    } else {
        contextLine = `${icon('inbox')} Контекст <b>—</b>${limitText ? ` · окно ${limitText} (токенов хода ещё нет)` : ''}`;
    }
    const whisper = input.whisper;
    const whisperLine = whisper?.enabled === true
        ? whisper.autoServe === false
            ? 'CLI-транскрибатор'
            : `резидентный сервер ${whisper.serverUrl ?? ''}`
        : 'выкл';
    const lines = [
        `${icon('gears')} <b>Статус</b> · ${escapeHtml(input.title)} · <code>${escapeHtml(input.sessionTag)}</code>`,
        `${icon('bot')} OpenCode ${escapeHtml(opencodeSourceDisplay(input.opencodeBaseUrl))}`,
        `${icon('brain')} Модель <b>${escapeHtml(input.modelRefText)}</b>${input.variantText ? ` (${escapeHtml(input.variantText)})` : ''} · ${input.buildMode ? MODE_BUILD_LABEL : MODE_PLAN_LABEL} · ${escapeHtml(input.sessionAgent)}`,
        contextLine,
        `${icon('active')} ${input.turnComplete ? 'Ожидание' : 'Работа'} · последнее событие ${shortAgo(input.now, input.lastEventAt)} · аптайм ${shortUptime(input.now - input.bootAt)}`,
    ];
    if (input.promptQueueLength > 0) lines.push(`${icon('queued')} Очередь: ${input.promptQueueLength}`);
    if (input.cost > 0) lines.push(`${icon('coin')} $${input.cost.toFixed(2)}`);
    if (input.now < input.rateLimitedUntil) {
        lines.push(`${icon('hourglass')} Лимит запросов до ${new Date(input.rateLimitedUntil).toLocaleTimeString('ru-RU')}`);
    }
    if ((input.upstreamBackoffUntil ?? 0) > input.now) {
        lines.push(`${icon('hourglass')} Бэкофф апстрима до ${new Date(input.upstreamBackoffUntil ?? 0).toLocaleTimeString('ru-RU')}`);
    }
    const event = input.eventSource;
    if (event) {
        const transport = event.transport === 'sse' ? 'SSE' : event.transport === 'push' ? 'push' : 'выкл';
        const stateMap: Record<string, string> = {
            connecting: 'подключение',
            connected: 'подключено',
            reconnecting: 'переподключение',
            disabled: 'выключено',
            stopped: 'остановлено',
        };
        const stateLabel = stateMap[event.state] ?? event.state;
        const last = event.lastEventAt > 0
            ? `${event.lastEventType || 'событие'} ${shortAgo(input.now, event.lastEventAt)}`
            : 'событий ещё нет';
        const error = event.lastError && (event.state === 'reconnecting' || event.state === 'disabled')
            ? ` · ошибка: ${escapeHtml(event.lastError)}`
            : '';
        const replay = (event.replayedEvents ?? 0) > 0 ? ` · повтор ${event.replayedEvents}` : '';
        const resync = (event.resyncs ?? 0) > 0 ? ` · сброс ${event.resyncs}` : '';
        lines.push(`${icon('active')} События: ${transport} · ${stateLabel} · переподключений ${event.reconnects}${replay}${resync} · последнее ${last}${error}`);
    }
    if ((input.pollMs ?? 0) > 0) {
        const pollLast = (input.pollLastAt ?? 0) > 0
            ? `последний ${input.pollLastMs ?? 0}мс (${input.pollLastSessions ?? 0} сесс.) ${shortAgo(input.now, input.pollLastAt ?? 0)}`
            : 'ещё не запускался';
        lines.push(`${icon('timer')} Опрос: ${input.pollMs}мс · ${pollLast} · p95 ${input.pollP95Ms ?? 0}мс · ошибок ${input.pollErrors ?? 0}`);
    }
    if (input.watcher) {
        const watch = input.watcher.lastWatchAt > 0 ? shortAgo(input.now, input.watcher.lastWatchAt) : 'только опрос';
        lines.push(`${icon('timer')} Наблюдатель: ${escapeHtml(input.watcher.mode)} · watch ${watch} · тик ${shortAgo(input.now, input.watcher.lastTickAt)} · файлы ${input.watcher.files ?? 0}/${input.watcher.pendingFiles ?? 0} в ожидании · задержка ${input.watcher.deliveryLagMs ?? 0}мс${input.watcher.watchError ? ` · ошибка: ${escapeHtml(input.watcher.watchError)}` : ''}`);
    }
    if (input.health) {
        const err = input.health.error ? ` · ${escapeHtml(input.health.error)}` : '';
        lines.push(`${icon('active')} Health: ${input.health.ok ? 'ok' : 'ошибка'} · ${shortAgo(input.now, input.health.at)}${err}`);
    }
    if (input.handoff) {
        const parts = [`Перенос: ${input.handoff.enabled ? 'вкл' : 'выкл'}`];
        if (input.handoff.pendingFrom && input.handoff.pendingChars) {
            parts.push(`ожидает ${input.handoff.pendingFrom} ${input.handoff.pendingChars} симв.`);
        }
        if (input.handoff.appliedFrom && input.handoff.appliedChars !== undefined) {
            parts.push(`применён ${input.handoff.appliedFrom} ${input.handoff.appliedChars} симв. ${shortAgo(input.now, input.handoff.appliedAt ?? 0)}`);
        }
        lines.push(`${icon('bot')} ${escapeHtml(parts.join(' · '))}`);
    }
    if (typeof input.watchedCount === 'number') {
        lines.push(`${icon('queued')} Сессии ${input.activeCount ?? 0}/${input.watchedCount} активны · в очереди ${input.pendingEvents ?? 0} · в обработке ${input.inFlightEvents ?? 0}`);
    }
    lines.push(`${icon('toolbox')} Whisper: ${whisperLine} (${whisper?.threads ?? 0} потоков, ${whisper?.language ?? 'авто'})`);
    if (input.voice) {
        lines.push(`${icon('timer')} Последнее голосовое ${input.voice.audioSec.toFixed(0)} с → ${(input.voice.processingMs / 1000).toFixed(1)} с (${shortAgo(input.now, input.voice.at)})`);
    }
    return `${lines.join('\n')}\n`;
}

export function statusCardMarkup(sessionId: string): InlineKeyboardMarkup {
    return { inline_keyboard: [[{ text: `${EMOJI.active} Обновить`, callback_data: `status:${sessionId}` }]] };
}

export function sessionRowLabel(title: string, running: boolean, occupancy: number, cost: number): string {
    const stateMark = running ? `${EMOJI.active} работает` : `${EMOJI.soon} ожидание`;
    return `${title} · ${stateMark} · ${formatTokenShort(occupancy)} ток · $${cost.toFixed(3)}`;
}

export function sessionsCardText(rows: string[], count: number, plain: boolean): string {
    const header = `${icon('cache')} <b>Сессии</b> · ${count} ${plain ? 'доступно' : 'под наблюдением'}`;
    if (rows.length === 0) {
        return `${header}\n${plain ? 'Доступных сессий пока нет.' : 'Отслеживаемых сессий пока нет.'}`;
    }
    return `${header}\n${rows.join('\n')}\n\nНажмите на строку, чтобы ${plain ? 'переключить чат на эту сессию' : 'открыть её карточку статуса'}.\n`;
}

export function settingsCardText(rows: Array<{ label: string; display: string }>, where?: 'topic' | 'chat'): string {
    const lines = rows.map((row) => settingRow(row.label, row.display));
    const scope = where === 'topic'
        ? 'Значения действуют только в этом топике; Whisper-сервер/потоки — на весь бот.'
        : where === 'chat'
            ? 'Значения действуют только в этом чате; Whisper-сервер/потоки — на весь бот.'
            : 'Переопределения переживают рестарты.';
    return `${icon('gears')} <b>Настройки</b>\n${lines.join('\n')}\n\nНажмите на строку, чтобы переключить. ${scope}\n`;
}

export function langsCardText(rows: Array<{ label: string; display: string }>, where?: 'topic' | 'chat'): string {
    const [bot, chat] = rows;
    const lines = [
        langSectionLine('bot', bot?.label ?? 'lang', bot?.display ?? '', 'верхний ряд'),
        langSectionLine('chat', chat?.label ?? 'chatLang', chat?.display ?? '', 'нижний ряд'),
    ];
    const scope = where === 'topic'
        ? 'Язык бота — на весь бот; язык чата — только этот топик.'
        : where === 'chat'
            ? 'Язык бота — на весь бот; язык чата — только этот чат.'
            : 'Язык бота — на весь бот; язык чата — по топикам/чатам.';
    return `${icon('globe')} <b>Языки</b>\n\n${lines.join('\n')}\n\nВыберите язык в соответствующем ряду ниже. ${scope}\n`;
}

export function stopControlText(build: boolean): string {
    const mode = build ? MODE_BUILD_LABEL : MODE_PLAN_LABEL;
    return `${rocketIcon()} Работаю · ${mode} — нажмите «Стоп», чтобы прервать и переписать задачу.`;
}

export function stopMarkup(sessionId: string): InlineKeyboardMarkup {
    return { inline_keyboard: [[
        { text: `${EMOJI.coffee} Стоп`, callback_data: `stop:${sessionId}` },
    ]] };
}

export function subagentStopMarkup(sessionId: string): InlineKeyboardMarkup {
    return { inline_keyboard: [[
        { text: `${EMOJI.coffee} Стоп`, callback_data: `substop:${sessionId}` },
    ]] };
}

export function subagentsCardText(entries: Array<{ tag: string; task: string; ageSec: number; tools?: number; engine?: boolean }>): string {
    const lines = [`${icon('bot')} <b>Активные сабагенты</b>`];
    for (const entry of entries) {
        const tools = typeof entry.tools === 'number' ? ` · ${entry.tools}` : '';
        const engine = entry.engine ? ` · ${SUBAGENT_ENGINE_LABEL}` : '';
        lines.push(`${escapeHtml(entry.tag)} · ${escapeHtml(truncate(entry.task, 80))} · ${entry.ageSec} с${tools}${engine}`);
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
        `${icon('money')} <b>Расход</b> · ${input.watched} отслеживается · ${input.active} активных`,
        `${icon('inbox')} ${input.tokensIn.toLocaleString('ru-RU')} вход · ${icon('outbox')} ${input.tokensOut.toLocaleString('ru-RU')} выход · ${icon('brain')} ${input.reasoning.toLocaleString('ru-RU')} размышления`,
        `${icon('cache')} ${input.cacheRead.toLocaleString('ru-RU')} кэш-чтение · ${input.cacheWrite.toLocaleString('ru-RU')} кэш-запись`,
    ];
    let costLine = `${icon('money')} $${input.cost.toFixed(4)} всего`;
    if (input.budgetUsd && input.budgetUsd > 0) {
        const percent = Math.min(100, Math.round((input.cost / input.budgetUsd) * 100));
        costLine += ` · бюджет $${input.budgetUsd.toFixed(2)} (${percent}%)`;
    }
    lines.push(costLine);
    if (input.engines.length > 0) {
        lines.push('', '<b>По движкам</b>');
        for (const engine of input.engines) {
            lines.push(`• ${escapeHtml(engine.label)}: ${engine.sessions} сесс. · ${formatTokenShort(engine.tokens)} ток. · $${engine.cost.toFixed(4)}`);
        }
    }
    if (input.sessions.length > 0) {
        lines.push('', '<b>Топ сессий</b>');
        for (const session of input.sessions.slice(0, 8)) {
            lines.push(`• ${escapeHtml(session.title)} (${escapeHtml(session.engine)}): ${formatTokenShort(session.tokens)} ток. · $${session.cost.toFixed(4)}`);
        }
    }
    lines.push('', '/limits покажет квоты OpenCode Console.');
    return lines.join('\n');
}

export function usageBudgetWarning(cost: number, budget: number): string {
    return `${icon('money')} Достигнут бюджет расхода: $${cost.toFixed(4)} из $${budget.toFixed(2)} по отслеживаемым сессиям.`;
}

export function compactDone(tag: string): string {
    return `Контекст сжат. Новая сессия: <code>${escapeHtml(tag)}</code>`;
}
