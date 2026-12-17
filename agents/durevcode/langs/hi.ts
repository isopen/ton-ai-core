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

export const AUTO_CONTINUE_TEXT = 'जारी रखें';
export const CMD_DESC_COMPACT = 'इस विषय के संदर्भ को नए सत्र में संक्षिप्त करें';
export const CMD_DESC_PRESET = 'इस विषय के लिए मॉडल प्रीसेट सहेजें या लागू करें';
export const PRESET_USAGE = '/preset save <नाम>, /preset <नाम>, या /preset list का उपयोग करें।';
export const PRESET_NONE = 'इस विषय के लिए अभी कोई प्रीसेट नहीं है।';
export const PRESET_NO_MODEL = 'पहले एक मॉडल चुनें, फिर प्रीसेट सहेजें।';
export function presetSaved(name: string, model: string): string {
    return `प्रीसेट सहेजा गया: ${escapeHtml(name)} (${escapeHtml(model)})`;
}
export function presetApplied(name: string, model: string): string {
    return `प्रीसेट लागू हुआ: ${escapeHtml(name)} (${escapeHtml(model)})`;
}
export function presetMissing(name: string): string {
    return `प्रीसेट नहीं मिला: ${escapeHtml(name)}`;
}
export function presetListText(names: string[]): string {
    return [`${icon('cache')} <b>प्रीसेट</b>`, ...names.map((name) => `• ${escapeHtml(name)}`)].join('\n');
}
export const COMPACT_NOTHING = 'अभी संक्षिप्त करने के लिए कुछ नहीं है।';
export const PERMISSION_REMINDER_TITLE = `${icon('question')} अनुमति अभी भी प्रतीक्षारत है`;
export const CMD_DESC_USAGE = 'टोकन और लागत उपयोग दिखाएँ';
export const DIGEST_PROMPT_PREFIX = 'बैकग्राउंड सबएजेंट कार्य पूरा हुआ।';
export const COULD_NOT_LOAD_MODELS = 'मॉडल लोड नहीं हो सके, फिर से कोशिश करें।';
export const NO_MODELS_AVAILABLE = 'कोई मॉडल उपलब्ध नहीं है।';
export const QUEST_DONE = 'पूर्ण';
export const NO_MODEL_YET = 'अभी कोई मॉडल नहीं चुना गया — ऊपर की सूची से चुनें।';
export const OUTDATED_ASK_AGAIN = 'पुराना हो गया, फिर से पूछें।';
export const EFFORT_NOT_OFFERED = 'यह प्रयास स्तर इस मॉडल के लिए पेश नहीं किया जाता।';
export const ALREADY_SET = 'पहले से सेट है।';
export const MODEL_SWITCH_FAILED = 'मॉडल बदला नहीं जा सका, फिर कोशिश करें।';
export const MODE_PLAN_LABEL = 'योजना';
export const MODE_BUILD_LABEL = 'बिल्ड';
export const SETTINGS_DEFAULTS_RESTORED = 'डिफ़ॉल्ट पुनर्स्थापित किए गए।';
export const ADMIN_ONLY_MODES = 'केवल फोरम एडमिन ही मोड बदल सकते हैं।';
export const ADMIN_ONLY_SESSION_CARDS = 'केवल फोरम एडमिन ही सेशन कार्ड खोल सकते हैं।';
export const ADMIN_ONLY_SETTINGS = 'केवल फोरम एडमिन ही सेटिंग्स बदल सकते हैं।';
export const ADMIN_ONLY_MODELS = 'केवल फोरम एडमिन ही मॉडल बदल सकते हैं।';
export const ADMIN_ONLY_ENGINE = 'केवल फोरम एडमिन ही इंजन बदल सकते हैं।';
export const ENGINE_CARD_TITLE = `${icon('bot')} <b>एजेंट इंजन</b>`;
export const ENGINE_CURRENT = 'सक्रिय इंजन';
export const ENGINE_DUREVENGINE_LABEL = ENGINE_LABELS.durevengine;
export const ENGINE_OPENCODE_LABEL = ENGINE_LABELS.opencode;
export const ENGINE_CLAUDECODE_LABEL = ENGINE_LABELS.claudecode;
export const ENGINE_DSEEK_LABEL = ENGINE_LABELS.dseek;
export const ENGINE_CODEX_LABEL = ENGINE_LABELS.codex;
export const ENGINE_PROVIDER_CLOUDRU_LABEL = 'Cloud.ru';
export const ENGINE_PROVIDER_GIGACHAT_LABEL = 'GigaChat';
export const ENGINE_PROVIDER_HUGGINGFACE_LABEL = 'Hugging Face';
export const ENGINE_PROVIDER_MODELSDEV_LABEL = 'Models Dev';
export const ENGINE_CARD_HINT = 'बदलने पर सभी सत्र और सेटिंग्स बनी रहती हैं। मॉडल /models से चुनें।';
export const ENGINE_MENU_HINT = 'नीचे इंजन, फिर प्रदाता और मॉडल चुनें। बदलने पर सत्र और सेटिंग्स बनी रहती हैं।';
export const ALL_MODELS_LABEL = 'सभी मॉडल';
export const modelCount = (count: number): string => `मॉडल: ${count}`;
export const ENGINE_ALREADY_ACTIVE = 'यह विकल्प पहले से सक्रिय है।';
export const ENGINE_NOT_READY = `${icon('warn')} प्रदाता कॉन्फ़िगर नहीं है — CLOUDRU_API_KEY/GIGACHAT_API_KEY सेट करें, या लोकल Hugging Face उपयोग करें।`;
export const ENGINE_SWITCH_FAILED = `${icon('fail')} इंजन नहीं बदला जा सका, फिर कोशिश करें।`;
export const PROVIDER_CARD_TITLE = 'DurevEngine प्रदाता';
export const PROVIDER_CARD_HINT = 'चुनें कि DurevEngine किस मॉडल प्रदाता का उपयोग करे। प्रदाता बदलने से सत्र और सेटिंग्स बने रहते हैं।';
export const MODEL_PROVIDER_HINT = 'ऊपर के बटन मॉडल सूची फ़िल्टर करते हैं; गियर बटन DurevEngine बैकएंड बदलते हैं।';
export const MODEL_ACCESS_LABEL = 'एक्सेस';
export const modelAccessLine = (label: string, count: number): string =>
    `${MODEL_ACCESS_LABEL}: <b>${escapeHtml(label)}</b> · ${count} मॉडल`;
export const OPENCODE_ACCESS_TITLE = 'OpenCode एक्सेस';
export const OPENCODE_ACCESS_HINT = 'Go — सब्सक्रिप्शन। Free — मुफ़्त मॉडल। API — आपकी API कुंजी। /models फ़िल्टर करने के लिए श्रेणी चुनें।';
export const CLAUDE_ACCESS_TITLE = 'ClaudeCode एक्सेस';
export const CLAUDE_ACCESS_HINT = 'Go — सब्सक्रिप्शन के Claude मॉडल। API — आपकी API कुंजी के Claude मॉडल। /models फ़िल्टर करने के लिए श्रेणी चुनें।';
export const DSEEK_ACCESS_TITLE = 'DeepSeek Harness एक्सेस';
export const DSEEK_ACCESS_HINT = 'Go — सब्सक्रिप्शन मॉडल। Free — मुफ़्त मॉडल। API — आपकी API कुंजी। /models फ़िल्टर करने के लिए श्रेणी चुनें।';
export const CODEX_ACCESS_TITLE = 'Codex एक्सेस';
export const CODEX_ACCESS_HINT = 'Go — सब्सक्रिप्शन मॉडल। Free — मुफ़्त मॉडल। API — आपकी API कुंजी। /models फ़िल्टर करने के लिए श्रेणी चुनें।';
export const PROVIDER_ALREADY_ACTIVE = 'यह प्रदाता पहले से सक्रिय है।';
export const PROVIDER_SWITCH_FAILED = `${icon('fail')} प्रदाता बदल नहीं सका, फिर से कोशिश करें।`;
export const PROVIDER_OPENCODE_HINT = 'OpenCode एक्सेस श्रेणी चुनें: Go (सब्सक्रिप्शन), Free (मुफ़्त मॉडल) या API (आपकी API कुंजी)। /models वह श्रेणी दिखाएगा।';
export const providerListMore = (hidden: number): string => `… और ${hidden} — /models से फ़िल्टर करें`;
export const providerSwitched = (label: string): string => `${icon('rocket')} प्रदाता ${label} पर स्विच किया गया।`;
export const engineSwitched = (kind: EngineKind): string =>
    `${icon('rocket')} इंजन बदला गया: ${ENGINE_LABELS[kind]}।`;
export const engineSwitching = (kind: EngineKind): string =>
    `${icon('hourglass')} ${ENGINE_LABELS[kind]} पर स्विच कर रहे हैं…`;
export const ACK_RATE_LIMITED = 'रेट लिमिट लगी है, थोड़ी देर में फिर कोशिश करें।';
export const ACK_ON_ITS_WAY = 'आ रहा है।';
export const ANSWER_ALL_QUESTIONS = 'पहले सभी प्रश्नों के उत्तर दें।';
export const POLL_FINISH_BUTTON = '✅ वोट समाप्त करें';
export const POLL_NO_VOTES = 'पोल बंद — कोई वोट नहीं डाला गया।';
export const POLL_AUTHOR_ONLY = 'केवल प्रश्न का लेखक ही यह वोट समाप्त कर सकता है।';
export const POLL_RESTARTED = 'अभी कोई वोट नहीं — पोल फिर से भेजा गया। वोट करें, फिर Finish दबाएँ।';
export const THOUGHT_FULL_TEXT_BUTTON = '📄 पूरा टेक्स्ट';
export const THOUGHT_DOC_FAILED = `${icon('fail')} दस्तावेज़ अपलोड असफल — पूरा टेक्स्ट संदेशों के रूप में पोस्ट किया जा रहा है।`;
export const PERMISSION_DECISION_LABELS: Record<PermissionDecision, string> = {
    always: 'हमेशा अनुमति दें',
    once: 'एक बार अनुमति दें',
    reject: 'अस्वीकृत',
};
export const SUBAGENT_FINISHED = `${checkIcon()} सबएजेंट ने कार्य पूरा किया।`;
export const SUBAGENT_HINT = 'कमांड के ठीक बाद कार्य लिखें: /subagent <कार्य>।';
export const SUBAGENT_FALLBACK = 'कोई मुफ़्त सब-एजेंट स्लॉट नहीं — कार्य मुख्य सेशन की क़तार में लग गया।';
export const SUBAGENT_STOPPED = `${icon('stop')} समानांतर कार्य रुक गया।`;
export const SUBAGENTS_EMPTY = `${icon('warn')} कोई सक्रिय सबएजेंट नहीं।`;
export const SUBAGENT_CONTINUE_BUTTON = '▶ जारी रखें';
export const SUBAGENT_STOP_BUTTON = '⏹ रोकें';
export const SUBAGENT_CONTINUED = `${icon('rocket')} सबएजेंट को भेज दिया।`;
export const SUBAGENT_CONTINUE_FAILED = `${icon('fail')} सबएजेंट ने संदेश नहीं लिया, फिर कोशिश करें।`;
export const SUBAGENT_GONE = `${icon('warn')} वह सबएजेंट अब उपलब्ध नहीं है।`;
export const SUBAGENT_TAG = '#सबएजेंट';
export const SUBAGENT_ENGINE_LABEL = 'इंजन';
export const FANOUT_COPIED_ELSEWHERE =
    `${hourglassIcon()} वही प्रश्न किसी अन्य टॉपिक में पहले से चल रहा है — उत्तर यहाँ भी कॉपी करूँगा।`;
export const FANOUT_HOLD_TAGGED =
    `${hourglassIcon()} वही प्रश्न इसी टॉपिक में उत्तरित हो रहा है — साझा उत्तर में आपको मेंशन करूँगा।`;
export const FANOUT_HOLD_QUIET =
    `${hourglassIcon()} वही प्रश्न इसी टॉपिक में उत्तरित हो रहा है — साझा उत्तर यहाँ दिखेगा।`;
export const PROMPT_BUSY = `${hourglassIcon()} सेशन व्यस्त है, आपका प्रॉम्प्ट कतार में लग गया।`;
export const DRAIN_STALL_NOTICE =
    `${icon('fail')} सर्वर ने प्रॉम्प्ट लिया लेकिन उसे प्रोसेस नहीं कर रहा है। ` +
    'opencode serve लॉग में "Failed to drain Session" देखें।';
export const VOICE_OFF_NOTICE =
    `${icon('warn')} वॉइस ट्रांसक्रिप्शन बंद है (DUREVCODE_WHISPER_ENABLED=1 और DUREVCODE_WHISPER_MODEL सेट करें) — तब तक टेक्स्ट भेजें।`;
export const VOICE_TRANSCRIBING = `${hourglassIcon()} आवाज़ का ट्रांसक्रिप्शन हो रहा है...`;
export const VOICE_EMPTY = `${icon('fail')} वॉइस ट्रांसक्रिप्शन खाली आया।`;
export const VOICE_FAILED = `${icon('fail')} वॉइस ट्रांसक्रिप्शन असफल — इसे टेक्स्ट में भेजें।`;
export const MEDIA_TOO_LARGE = `${icon('denied')} मीडिया बहुत बड़ा है (अधिकतम 20 MB), इसे टेक्स्ट में भेजें।`;
export const FILE_DOWNLOAD_FAILED = `${icon('fail')} फ़ाइल डाउनलोड नहीं हो सकी।`;
export const FILE_STORE_FAILED = `${icon('fail')} फ़ाइल सहेजी नहीं जा सकी।`;
export const FILE_TOO_LARGE = `${icon('denied')} फ़ाइल बहुत बड़ी है, इसे टेक्स्ट में भेजें।`;
export const ONLY_TEXT_FILES = `${icon('denied')} केवल टेक्स्ट फ़ाइलें स्वीकार की जाती हैं।`;
export const CLI_SPAWN_FAILED = `${icon('fail')} CLI प्रक्रिया शुरू नहीं हो सकी, फिर कोशिश की जाएगी।`;
export const CLI_FALLBACK_NOTICE = `${icon('warn')} सर्वर ने प्रॉम्प्ट नहीं लिया, CLI फ़ॉलबैक से चलाया जा रहा है।`;
export const CONTINUE_NOTHING = `${icon('warn')} जारी रखने के लिए कुछ नहीं — पहले कोई कार्य भेजें।`;
export const CONTINUE_QUEUED = `${icon('rocket')} पिछला कार्य फिर से कतार में लग गया।`;
export const PERM_DECIDE_HINT = `${icon('warn')} हाँ या नहीं कहें — या बटन दबाएँ।`;
export const PERMISSION_NEEDED_TITLE = `${icon('question')} अनुमति चाहिए`;
export const ALREADY_RESOLVED = `${icon('warn')} पहले ही निपटा जा चुका है।`;
export const DECISION_SEND_FAILED = `${icon('fail')} निर्णय भेजा नहीं जा सका, फिर कोशिश करें।`;
export const ANSWER_SEND_FAILED = `${icon('fail')} उत्तर भेजा नहीं जा सका, फिर कोशिश करें।`;
export const QUESTION_OUTDATED = `${icon('warn')} यह प्रश्न कार्ड पुराना है — नए कार्ड पर उत्तर दें।`;
export const QUESTION_FREE_TEXT_ONLY =
    `${icon('warn')} किसी विकल्प या "पूर्ण" पर टैप करें — फ्री टेक्स्ट केवल एकल-विकल्प प्रश्नों में चलता है।`;
export const MODE_NO_AGENT_CONTROL = `${icon('fail')} मोड नहीं बदला जा सकता: एजेंट नियंत्रण उपलब्ध नहीं है।`;
export const MODE_SWITCH_FAILED = `${icon('fail')} मोड नहीं बदला जा सका, फिर कोशिश करें।`;
export const MODE_SWITCH_GONE = `${icon('fail')} मोड नहीं बदला जा सका, सेशन गायब है।`;
export const SETTINGS_RESET_ALL = `${EMOJI.gears} सब कुछ रीसेट करें`;
export const STOPPED_AGAIN = `${icon('stop')} रुक गया, कार्य दोबारा भेजें।`;
export const FINISHED_AGAIN = `${checkIcon()} पूरा हुआ, अगला कार्य भेजें।`;
export const TOPIC_RESTORE_FAILED = `${icon('fail')} इस टॉपिक के लिए सेशन बहाल नहीं हो सका, फिर कोशिश करें।`;
export const TOPIC_SESSION_CREATE_FAILED = `${icon('fail')} इस टॉपिक के लिए सेशन नहीं बना, फिर कोशिश करें।`;
export const ADMIN_GATE_GENERIC = `${icon('denied')} यह केवल फोरम एडमिन ही बदल सकते हैं।`;
export const THINKING_LABEL = 'सोच रहा है';
export const THOUGHT_LABEL = 'विचार';
export const CHARS_LABEL = 'वर्ण';
export const PLAN_LABEL = 'योजना';
export const CMD_DESC_STOP = 'चल रहे टर्न को रोकें';
export const CMD_DESC_STATUS = 'स्टेटस कार्ड दिखाएँ';
export const CMD_DESC_ENGINE = 'एजेंट इंजन देखें या बदलें';
export const CMD_DESC_PROVIDERS = 'DurevEngine प्रदाता देखें या बदलें';
export const CMD_DESC_MODE = 'रनिंग मोड और केवल देखें';
export const CMD_DESC_MODELS = 'मॉडल सूची या स्विच';
export const CMD_DESC_SETTINGS = 'लाइव सेटिंग्स कार्ड';
export const CMD_DESC_LANGS = 'भाषा सेटिंग्स (/lang भी)';
export const CMD_DESC_SUBAGENT = 'समानांतर सब-एजेंट (/subagent <कार्य>)';
export const CMD_DESC_SUBAGENTS = 'सक्रिय सबएजेंट की सूची';
export const CMD_DESC_SESSIONS = 'देखे जा रहे सेशन की सूची';
export const CMD_DESC_HANDOFF = 'इंजन बदलने पर कॉन्टेक्स्ट हैंडऑफ़ देखें या नियंत्रित करें';
export const CMD_DESC_DOCTOR = 'कॉन्फ़िगरेशन और स्टोरेज की जाँच चलाएँ';
export const CMD_DESC_HELP = 'बॉट क्या कर सकता है';
export const HANDOFF_ENABLED = `${checkIcon()} इंजन हैंडऑफ़ सक्षम है।`;
export const HANDOFF_DISABLED = `${icon('warn')} इंजन हैंडऑफ़ बंद है।`;
export const HANDOFF_CLEARED = `${checkIcon()} लंबित हैंडऑफ़ साफ़ हुआ।`;
export const HANDOFF_NOTHING_PENDING = `${icon('warn')} कोई लंबित हैंडऑफ़ नहीं है।`;
export const HANDOFF_USAGE = 'उपयोग: /handoff [show|clear|off|on]';
export function handoffShowText(input: HandoffShowInput): string {
    const lines = [`${icon('bot')} <b>हैंडऑफ़</b> · ${input.enabled ? 'चालू' : 'बंद'}`];
    if (input.pendingFrom && input.pendingChars) {
        lines.push(`लंबित: ${escapeHtml(input.pendingFrom)} से · ${input.pendingChars} अक्षर — अगले प्रॉम्प्ट के साथ भेजा जाएगा।`);
    } else {
        lines.push('लंबित: कुछ नहीं।');
    }
    if (input.applied) {
        lines.push(`अंतिम बार लागू: ${escapeHtml(input.applied.from)} से · ${input.applied.chars} अक्षर · ${shortAgo(input.now, input.applied.at)}`);
    } else {
        lines.push('अंतिम बार लागू: नहीं।');
    }
    return lines.join('\n');
}

export function doctorReportText(input: DoctorReportInput): string {
    const labels: Record<string, string> = {
        locks: 'लॉक',
        state: 'स्टेट स्टोर',
        engineStorage: 'इंजन स्टोर',
        permissions: 'परमिशन स्टोर',
        bridge: 'टूल ब्रिज',
        binaries: 'बाइनरी',
        durevengine: ENGINE_LABELS.durevengine,
        opencode: ENGINE_LABELS.opencode,
        claudecode: ENGINE_LABELS.claudecode,
        dseek: ENGINE_LABELS.dseek,
        codex: ENGINE_LABELS.codex,
        eventServer: 'इवेंट SSE',
        eventStream: 'इवेंट स्रोत',
        watcher: 'वॉचर',
        health: 'इंजन हेल्थ',
        queues: 'कतारें',
        env: 'एनवायरनमेंट',
        recovery: 'स्टोर रिकवरी',
    };
    const groups: Record<string, string> = { engines: 'इंजन', system: 'सिस्टम' };
    const activeLabel = 'सक्रिय';
    const summary = input.failCount > 0 ? `${input.failCount} विफल` : input.warningCount > 0 ? `${input.warningCount} चेतावनियाँ` : 'सब ठीक';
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
        'बाकी सब जो आप लिखते हैं वह एजेंट को प्रॉम्प्ट के रूप में जाता है। संदेश का रिप्ली करें — कोट रहेगा, @username का जिक्र करें — जवाब उसे संबोधित होगा।',
    ].join('\n');
}

export function promptLangDirective(): string {
    return 'उपयोगकर्ता किसी भी भाषा में लिखे, विचार और उत्तर हमेशा हिंदी में ही दें; हिंदी ही आपके विचार, बीच के संदेश और अंतिम उत्तर की एकमात्र भाषा है।';
}
export const SETTINGS_LABELS: Record<string, string> = {
    lang: 'बॉट भाषा',
    chatLang: 'चैट भाषा',
    watchOnly: 'केवल निगरानी',
    leadMention: '@लेखक मेंशन',
    quoteReplies: 'उत्तर के कोट',
    autoFinish: 'स्वचालित समाप्ति',
    finishNotices: 'पूर्ण सूचनाएँ',
    answerFanout: 'साझा उत्तर',
    subagentUsers: 'सबएजेंट उपयोगकर्ता',
    newTopics: 'नए टॉपिक',
    voice: 'वॉइस ट्रांसक्रिप्शन',
    voiceLang: 'वॉइस भाषा',
    voiceServer: 'स्थायी Whisper सर्वर',
    voiceThreads: 'Whisper थ्रेड',
    twoColumns: 'दो कॉलम',
};

export function shortAgo(now: number, at: number): string {
    if (at === 0) return 'कभी नहीं';
    const sec = Math.max(1, Math.round((now - at) / 1000));
    if (sec < 60) return `${sec}s पहले`;
    if (sec < 3600) return `${Math.round(sec / 60)}m पहले`;
    if (sec < 172800) return `${Math.round(sec / 3600)}h पहले`;
    return `${Math.round(sec / 86400)}d पहले`;
}

export function subagentDispatched(parallel: number): string {
    const tail = parallel > 1 ? ` ${parallel} कार्य समानांतर में चल रहे हैं।` : '';
    return `${icon('bot')} कार्य समानांतर सबएजेंट को सौंप दिया गया — उत्तर यहाँ दिखेगा।${tail}`;
}

export function switchedTo(title: string, tag: string): string {
    return `${checkIcon()} <b>${escapeHtml(title)}</b> · ${escapeHtml(tag)} पर स्विच हो गया`;
}

export const SESSION_RESET_CREATE_FAILED = `${icon('fail')} नया सत्र नहीं बनाया जा सका।`;
export const SESSION_RESET_ATTACH_FAILED = `${icon('fail')} नए सत्र को जोड़ा नहीं जा सका।`;
export const NO_SKILLS_LOADED = 'इस प्रोजेक्ट के लिए .opencode से कोई स्किल लोड नहीं है।';

export function rateLimitedRetry(waitSec: number | string): string {
    return `${hourglassIcon()} रेट लिमिट, ~${waitSec}s में फिर कोशिश — आपका प्रॉम्प्ट कतार में बना रहता है।`;
}

export function promptFailed(errText: string): string {
    return `${icon('fail')} प्रॉम्प्ट असफल: ${escapeHtml(errText)}`;
}

export function outputDropped(count: number): string {
    return `${icon('warn')} Telegram डिलीवरी ब्लॉक रहने के दौरान ${count} पुराने इवेंट छोड़ दिए गए।`;
}

export function opencodeRetry(errText: string, engine: EngineKind = 'opencode'): string {
    return `${icon('warn')} ${engineErrorName(engine)} त्रुटि: ${escapeHtml(errText)} — फिर कोशिश कर रहा हूँ, आपका प्रॉम्प्ट कतार में बना रहता है।`;
}

export function opencodeRetryNotice(attempt: number, waitSec: number | null, text: string, engine: EngineKind = 'opencode'): string {
    const label = attempt > 0 ? `पुनः प्रयास ${attempt}` : 'पुनः प्रयास';
    const wait = waitSec !== null && waitSec > 0 ? `, ~${waitSec}s में` : '';
    const reason = text.trim() ? `: ${escapeHtml(truncate(text.trim(), 400))}` : '';
    return `${hourglassIcon()} ${engineErrorName(engine)} ${label}${wait}${reason}`;
}

export function turnStoppedByServer(reason: string, engine: EngineKind = 'opencode'): string {
    return `${icon('warn')} ${engineErrorName(engine)} ने यह चरण रोक दिया: ${escapeHtml(reason)}\n\nजारी रखने के लिए दोबारा लिखें।`;
}

export function opencodeModelError(text: string, engine: EngineKind = 'opencode'): string {
    return `${icon('warn')} ${engineErrorName(engine)} त्रुटि: ${escapeHtml(text)}`;
}

export function explainModelError(text: string, engine: EngineKind = 'opencode'): string {
    const raw = text.trim();
    const name = engineErrorName(engine);
    const has = (pattern: RegExp): boolean => pattern.test(raw);
    if (has(/FreeTierError|free tier can only be used/i)) {
        return engine === 'durevengine'
            ? 'प्रदाता बाहरी क्लाइंटों के लिए फ्री-टियर मॉडल स्वीकार नहीं करता। अपनी API कुंजी वाला मॉडल चुनें।'
            : 'प्रदाता OpenCode क्लाइंट के बाहर से आए अनुरोधों पर फ्री-टियर मॉडल स्वीकार नहीं करता। '
                + 'एजेंट स्थानीय opencode सर्वर चलाता है, इसलिए ये मॉडल यहाँ HTTP 403 देते हैं। '
                + 'अपनी API कुंजी वाला मॉडल चुनें, या कार्य को OpenCode ऐप से चलाएँ जहाँ फ्री टियर की अनुमति है।';
    }
    if (has(/VariantUnavailableError|Variant unavailable/i)) {
        return 'सेशन उस मॉडल वेरिएंट से बंधा है जो इस मॉडल पर उपलब्ध नहीं है, इसलिए यह चरण शुरू नहीं हो सकता। '
            + 'बार-बार होने पर टॉपिक में मॉडल बदलें।';
    }
    if (has(/429|rate.?limit|too many requests/i)) {
        return 'प्रदाता इस मॉडल पर अनुरोधों को सीमित कर रहा है। कार्य सुरक्षित है; थोड़ी देर में दोबारा लिखें।';
    }
    if (has(/401|unauthor|forbidden|api key/i)) {
        return 'प्रदाता ने इस मॉडल के क्रेडेंशियल अस्वीकार कर दिए। सेशन मॉडल की API कुंजी ठीक करें।';
    }
    if (has(/context length|context_length|maximum context|too many tokens/i)) {
        return 'अनुरोध अब मॉडल की कॉन्टेक्स्ट विंडो में समाता नहीं। इस टॉपिक के लिए नया सेशन शुरू करें।';
    }
    if (has(/ECONNREFUSED|ENOTFOUND|ETIMEDOUT|socket hang up|fetch failed|failed to fetch|network/i)) {
        return engine === 'durevengine'
            ? 'प्रदाता के एंडपॉइंट तक पहुँच नहीं बन सकी। नेटवर्क और DurevEngine प्रदाता सेटिंग्स जाँचें।'
            : 'प्रदाता के एंडपॉइंट तक पहुँच नहीं बन सकी। नेटवर्क और opencode सर्वर जाँचें।';
    }
    if (has(/empty provider response/i)) {
        return 'मॉडल ने खाली प्रतिक्रिया दी और कोई उत्तर नहीं दिया। दोबारा प्रयास करें या इस टॉपिक में मॉडल बदलें।';
    }
    if (!raw) return `${name} ने यह नहीं बताया कि चरण क्यों रुका।`;
    return 'अज्ञात कारण से मॉडल कॉल विफल हुई।';
}

export function isFreeLimitError(text: string): boolean {
    return /free (usage )?limit reached|usage limit reached|free (tier )?limit/i.test(text)
        || /FreeTierError|free tier can only be used/i.test(text);
}

export function modelErrorNotice(text: string, engine: EngineKind = 'opencode'): string {
    const raw = text.trim();
    const explanation = explainModelError(raw, engine);
    if (!raw) return explanation;
    return `${explanation}\n\n${engineErrorName(engine)} ने कहा: ${escapeHtml(truncate(raw, 400))}`;
}

export function mediaUnparsed(label: string): string {
    return `${icon('warn')} ${label} अभी पार्स नहीं हो सका — फोटो, वीडियो, दस्तावेज़ या टेक्स्ट भेजें।`;
}

export function cliFailed(code: number): string {
    return `${icon('fail')} CLI प्रक्रिया त्रुटि से रुक गई (कोड ${code})।`;
}

export function permissionDecisionText(decision: PermissionDecision): string {
    if (decision === 'reject') return `${icon('denied')} अस्वीकृत।`;
    return `${checkIcon()} ${decision === 'always' ? 'हमेशा के लिए अनुमति दी।' : 'एक बार के लिए अनुमति दी।'}`;
}

export function questDoneLabel(answered: number, total: number): string {
    return `पूर्ण ${answered}/${total}`;
}

export function modelSwitched(id: string): string {
    return `${icon('check')} मॉडल अब <b>${escapeHtml(id)}</b> है।`;
}

export function effortSet(variant: string, modelId: string): string {
    return `प्रयास स्तर: <b>${escapeHtml(modelId)}</b> के लिए <b>${escapeHtml(variant)}</b>।`;
}

export function modeSwitched(build: boolean, agentId: string): string {
    return (
        `मोड: <b>${build ? MODE_BUILD_LABEL : MODE_PLAN_LABEL}</b> — मॉडल अब <b>${escapeHtml(agentId)}</b> के रूप में चलता है और ` +
        `${build ? 'फ़ाइलें बदल सकता है' : 'कुछ भी संपादित नहीं करेगा'}।`
    );
}

export function watchOnlyToggleLabel(plain: boolean): string {
    return `केवल निगरानी · ${settingOnOff(plain)}`;
}

export function settingOnOff(on: boolean): string {
    return on ? 'चालू' : 'बंद';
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
        `मोड: <b>${input.build ? MODE_BUILD_LABEL : MODE_PLAN_LABEL}</b>` +
        `${current}` +
        ' — बदलने के लिए टैप करें।\n' +
        `<b>${MODE_BUILD_LABEL}</b> — मॉडल फ़ाइलें बदल सकता है।\n` +
        `<b>${MODE_PLAN_LABEL}</b> — मॉडल केवल पढ़ता और उत्तर देता है, कोई संपादन नहीं।\n` +
        (input.plain
            ? '"केवल निगरानी" चालू है — टाइप किए प्रॉम्प्ट नज़रअंदाज़ किए जाते हैं; इनपुट वापस पाने के लिए निचली पंक्ति टैप करें।'
            : '"केवल निगरानी" बंद है — निचली पंक्ति बॉट को एक दर्शक बना देती है जो कुछ भी जमा नहीं करता।')
    );
}

export function modelCardText(currentId: string, currentVariant: string, models?: ModelApiInfo[], currentProviderID = ''): string {
    const current = (models ?? []).find((m) => m.id === currentId && (!currentProviderID || m.providerID === currentProviderID))
        ?? (models ?? []).find((m) => m.id === currentId);
    const context = formatModelContext(current?.limit);
    const caps = current ? describeModelCapabilities(current) : [];
    const lines = [`मॉडल: <b>${escapeHtml(currentId || 'डिफ़ॉल्ट')}</b> — बदलने के लिए टैप करें।`];
    if (current) {
        lines.push(`कॉन्टेक्स्ट: <b>${escapeHtml(context || '—')}</b>${caps.length > 0 ? ` | ${escapeHtml(caps.join(', '))}` : ''}`);
    }
    const variants = current ? modelVariantIds(current) : [];
    lines.push(
        `प्रयास स्तर: <b>${escapeHtml(currentVariant || 'डिफ़ॉल्ट')}</b>` +
            (variants.length > 0 ? ` — विकल्प: ${escapeHtml(variants.join(', '))}` : ' — कोई वेरिएंट नहीं।'),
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
        contextLine = `${icon('inbox')} कॉन्टेक्स्ट <b>${occupancyText}${limitText ? `/${limitText} (${percent}%)` : ''}</b>`;
    } else {
        contextLine = `${icon('inbox')} कॉन्टेक्स्ट <b>—</b>${limitText ? ` · विंडो ${limitText} (इस चरण के टोकन अभी नहीं)` : ''}`;
    }
    const whisper = input.whisper;
    const whisperLine = whisper?.enabled === true
        ? whisper.autoServe === false
            ? 'CLI ट्रांसक्राइबर'
            : `स्थायी सर्वर ${whisper.serverUrl ?? ''}`
        : 'बंद';
    const lines = [
        `${icon('gears')} <b>स्थिति</b> · ${escapeHtml(input.title)} · <code>${escapeHtml(input.sessionTag)}</code>`,
        `${icon('bot')} OpenCode ${escapeHtml(opencodeSourceDisplay(input.opencodeBaseUrl))}`,
        `${icon('brain')} मॉडल <b>${escapeHtml(input.modelRefText)}</b>${input.variantText ? ` (${escapeHtml(input.variantText)})` : ''} · ${input.buildMode ? MODE_BUILD_LABEL : MODE_PLAN_LABEL} · ${escapeHtml(input.sessionAgent)}`,
        contextLine,
        `${icon('active')} ${input.turnComplete ? 'खाली' : 'चल रहा है'} · अंतिम घटना ${shortAgo(input.now, input.lastEventAt)} · अपटाइम ${shortUptime(input.now - input.bootAt)}`,
    ];
    if (input.promptQueueLength > 0) lines.push(`${icon('queued')} कतार: ${input.promptQueueLength}`);
    if (input.cost > 0) lines.push(`${icon('coin')} $${input.cost.toFixed(2)}`);
    if (input.now < input.rateLimitedUntil) {
        lines.push(`${icon('hourglass')} रेट लिमिट ${new Date(input.rateLimitedUntil).toLocaleTimeString('hi-IN')} तक`);
    }
    if ((input.upstreamBackoffUntil ?? 0) > input.now) {
        lines.push(`${icon('hourglass')} अपस्ट्रीम बैकऑफ ${new Date(input.upstreamBackoffUntil ?? 0).toLocaleTimeString('hi-IN')} तक`);
    }
    const event = input.eventSource;
    if (event) {
        const transport = event.transport === 'sse' ? 'SSE' : event.transport === 'push' ? 'push' : 'बंद';
        const stateMap: Record<string, string> = {
            connecting: 'कनेक्ट हो रहा है',
            connected: 'कनेक्टेड',
            reconnecting: 'रीकनेक्ट हो रहा है',
            disabled: 'बंद',
            stopped: 'रुका',
        };
        const stateLabel = stateMap[event.state] ?? event.state;
        const last = event.lastEventAt > 0
            ? `${event.lastEventType || 'इवेंट'} ${shortAgo(input.now, event.lastEventAt)}`
            : 'अभी कोई इवेंट नहीं';
        const error = event.lastError && (event.state === 'reconnecting' || event.state === 'disabled')
            ? ` · त्रुटि: ${escapeHtml(event.lastError)}`
            : '';
        const replay = (event.replayedEvents ?? 0) > 0 ? ` · रीप्ले ${event.replayedEvents}` : '';
        const resync = (event.resyncs ?? 0) > 0 ? ` · रीसिंक ${event.resyncs}` : '';
        lines.push(`${icon('active')} इवेंट: ${transport} · ${stateLabel} · रीकनेक्ट ${event.reconnects}${replay}${resync} · पिछला ${last}${error}`);
    }
    if ((input.pollMs ?? 0) > 0) {
        const pollLast = (input.pollLastAt ?? 0) > 0
            ? `पिछला ${input.pollLastMs ?? 0}ms (${input.pollLastSessions ?? 0} सेशन) ${shortAgo(input.now, input.pollLastAt ?? 0)}`
            : 'अभी चला नहीं';
        lines.push(`${icon('timer')} पोल: ${input.pollMs}ms · ${pollLast} · p95 ${input.pollP95Ms ?? 0}ms · त्रुटियाँ ${input.pollErrors ?? 0}`);
    }
    if (input.watcher) {
        const watch = input.watcher.lastWatchAt > 0 ? shortAgo(input.now, input.watcher.lastWatchAt) : 'केवल पोल';
        lines.push(`${icon('timer')} वॉचर: ${escapeHtml(input.watcher.mode)} · watch ${watch} · टिक ${shortAgo(input.now, input.watcher.lastTickAt)} · फ़ाइलें ${input.watcher.files ?? 0}/${input.watcher.pendingFiles ?? 0} लंबित · लैग ${input.watcher.deliveryLagMs ?? 0}ms${input.watcher.watchError ? ` · त्रुटि: ${escapeHtml(input.watcher.watchError)}` : ''}`);
    }
    if (input.health) {
        const err = input.health.error ? ` · ${escapeHtml(input.health.error)}` : '';
        lines.push(`${icon('active')} हेल्थ: ${input.health.ok ? 'ठीक' : 'विफल'} · ${shortAgo(input.now, input.health.at)}${err}`);
    }
    if (input.handoff) {
        const parts = [`हैंडऑफ़: ${input.handoff.enabled ? 'चालू' : 'बंद'}`];
        if (input.handoff.pendingFrom && input.handoff.pendingChars) {
            parts.push(`लंबित ${input.handoff.pendingFrom} ${input.handoff.pendingChars} अक्षर`);
        }
        if (input.handoff.appliedFrom && input.handoff.appliedChars !== undefined) {
            parts.push(`लागू ${input.handoff.appliedFrom} ${input.handoff.appliedChars} अक्षर ${shortAgo(input.now, input.handoff.appliedAt ?? 0)}`);
        }
        lines.push(`${icon('bot')} ${escapeHtml(parts.join(' · '))}`);
    }
    if (typeof input.watchedCount === 'number') {
        lines.push(`${icon('queued')} सेशन ${input.activeCount ?? 0}/${input.watchedCount} सक्रिय · लंबित ${input.pendingEvents ?? 0} · प्रोसेस में ${input.inFlightEvents ?? 0}`);
    }
    lines.push(`${icon('toolbox')} Whisper: ${whisperLine} (${whisper?.threads ?? 0} थ्रेड, ${whisper?.language ?? 'स्वतः'})`);
    if (input.voice) {
        lines.push(`${icon('timer')} अंतिम वॉइस ${input.voice.audioSec.toFixed(0)}s → ${(input.voice.processingMs / 1000).toFixed(1)}s (${shortAgo(input.now, input.voice.at)})`);
    }
    return `${lines.join('\n')}\n`;
}

export function statusCardMarkup(sessionId: string): InlineKeyboardMarkup {
    return { inline_keyboard: [[{ text: `${EMOJI.active} रिफ्रेश`, callback_data: `status:${sessionId}` }]] };
}

export function sessionRowLabel(title: string, running: boolean, occupancy: number, cost: number): string {
    const stateMark = running ? `${EMOJI.active} चल रहा है` : `${EMOJI.soon} खाली`;
    return `${title} · ${stateMark} · ${formatTokenShort(occupancy)} tok · $${cost.toFixed(3)}`;
}

export function sessionsCardText(rows: string[], count: number, plain: boolean): string {
    const header = `${icon('cache')} <b>सेशन</b> · ${count} ${plain ? 'उपलब्ध' : 'निगरानी में'}`;
    if (rows.length === 0) {
        return `${header}\n${plain ? 'अभी कोई सेशन उपलब्ध नहीं।' : 'अभी कोई सेशन निगरानी में नहीं।'}`;
    }
    return `${header}\n${rows.join('\n')}\n\n${plain ? 'चैट को उस सेशन पर ले जाने के लिए' : 'उसका स्थिति कार्ड खोलने के लिए'} किसी पंक्ति पर टैप करें।\n`;
}

export function settingsCardText(rows: Array<{ label: string; display: string }>, where?: 'topic' | 'chat'): string {
    const lines = rows.map((row) => settingRow(row.label, row.display));
    const scope = where === 'topic'
        ? 'ये मान केवल इसी टॉपिक पर लागू होते हैं; Whisper सर्वर/थ्रेड पूरे बॉट पर लागू होते हैं।'
        : where === 'chat'
            ? 'ये मान केवल इसी चैट पर लागू होते हैं; Whisper सर्वर/थ्रेड पूरे बॉट पर लागू होते हैं।'
            : 'ओवरराइड रीस्टार्ट के बाद भी बने रहते हैं।';
    return `${icon('gears')} <b>सेटिंग्स</b>\n${lines.join('\n')}\n\nबदलने के लिए किसी पंक्ति पर टैप करें। ${scope}\n`;
}

export function langsCardText(rows: Array<{ label: string; display: string }>, where?: 'topic' | 'chat'): string {
    const [bot, chat] = rows;
    const lines = [
        langSectionLine('bot', bot?.label ?? 'lang', bot?.display ?? '', 'ऊपर की पंक्ति'),
        langSectionLine('chat', chat?.label ?? 'chatLang', chat?.display ?? '', 'नीचे की पंक्ति'),
    ];
    const scope = where === 'topic'
        ? 'बॉट भाषा पूरे बॉट पर लागू होती है; चैट भाषा केवल इसी टॉपिक पर।'
        : where === 'chat'
            ? 'बॉट भाषा पूरे बॉट पर लागू होती है; चैट भाषा केवल इसी चैट पर।'
            : 'बॉट भाषा पूरे बॉट पर लागू होती है; चैट भाषा टॉपिक या चैट के अनुसार अलग होती है।';
    return `${icon('globe')} <b>भाषाएँ</b>\n\n${lines.join('\n')}\n\nनीचे संबंधित पंक्ति में भाषा चुनें। ${scope}\n`;
}

export function stopControlText(build: boolean): string {
    const mode = build ? MODE_BUILD_LABEL : MODE_PLAN_LABEL;
    return `${rocketIcon()} चल रहा है · ${mode} — कार्य रोकने और दोबारा लिखने के लिए "रोकें" दबाएँ।`;
}

export function stopMarkup(sessionId: string): InlineKeyboardMarkup {
    return { inline_keyboard: [[
        { text: `${EMOJI.coffee} रोकें`, callback_data: `stop:${sessionId}` },
    ]] };
}

export function subagentStopMarkup(sessionId: string): InlineKeyboardMarkup {
    return { inline_keyboard: [[
        { text: `${EMOJI.coffee} रोकें`, callback_data: `substop:${sessionId}` },
    ]] };
}

export function subagentsCardText(entries: Array<{ tag: string; task: string; ageSec: number; tools?: number; engine?: boolean }>): string {
    const lines = [`${icon('bot')} <b>सक्रिय सबएजेंट</b>`];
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
        `${icon('money')} <b>उपयोग</b> · ${input.watched} निगरानी · ${input.active} सक्रिय`,
        `${icon('inbox')} ${input.tokensIn.toLocaleString('en-US')} इनपुट · ${icon('outbox')} ${input.tokensOut.toLocaleString('en-US')} आउटपुट · ${icon('brain')} ${input.reasoning.toLocaleString('en-US')} रीज़निंग`,
        `${icon('cache')} ${input.cacheRead.toLocaleString('en-US')} कैश रीड · ${input.cacheWrite.toLocaleString('en-US')} कैश राइट`,
    ];
    let costLine = `${icon('money')} $${input.cost.toFixed(4)} कुल`;
    if (input.budgetUsd && input.budgetUsd > 0) {
        const percent = Math.min(100, Math.round((input.cost / input.budgetUsd) * 100));
        costLine += ` · बजट $${input.budgetUsd.toFixed(2)} (${percent}%)`;
    }
    lines.push(costLine);
    if (input.engines.length > 0) {
        lines.push('', '<b>इंजन के अनुसार</b>');
        for (const engine of input.engines) {
            lines.push(`• ${escapeHtml(engine.label)}: ${engine.sessions} सत्र · ${formatTokenShort(engine.tokens)} टोकन · $${engine.cost.toFixed(4)}`);
        }
    }
    if (input.sessions.length > 0) {
        lines.push('', '<b>मुख्य सत्र</b>');
        for (const session of input.sessions.slice(0, 8)) {
            lines.push(`• ${escapeHtml(session.title)} (${escapeHtml(session.engine)}): ${formatTokenShort(session.tokens)} टोकन · $${session.cost.toFixed(4)}`);
        }
    }
    lines.push('', 'OpenCode Console कोटा के लिए /limits देखें।');
    return lines.join('\n');
}

export function usageBudgetWarning(cost: number, budget: number): string {
    return `${icon('money')} उपयोग बजट पूरा: $${cost.toFixed(4)} / $${budget.toFixed(2)} (निगरानी सत्र)।`;
}

export function compactDone(tag: string): string {
    return `संदर्भ संक्षिप्त हुआ। नया सत्र: <code>${escapeHtml(tag)}</code>`;
}
