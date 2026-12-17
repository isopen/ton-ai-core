import type { InlineKeyboardButton, InlineKeyboardMarkup } from '@ton-ai/telegram-bot-api';
import type { BotLangPack } from './agent';

export interface SettingDef {
    key: string;
    bool?: boolean;
    values?: string[];
}

export const LANG_SETTING_DEFS: SettingDef[] = [
    { key: 'lang', values: ['en', 'ru', 'zh', 'hi'] },
    { key: 'chatLang', values: ['bot', 'en', 'ru', 'zh', 'hi'] },
];

export const SETTINGS_DEFS: SettingDef[] = [
    ...LANG_SETTING_DEFS,
    { key: 'watchOnly', bool: true },
    { key: 'leadMention', bool: true },
    { key: 'quoteReplies', bool: true },
    { key: 'autoFinish', bool: true },
    { key: 'finishNotices', bool: true },
    { key: 'answerFanout', bool: true },
    { key: 'subagentUsers', bool: true },
    { key: 'newTopics', bool: true },
    { key: 'voice', bool: true },
    { key: 'voiceLang', values: ['auto', 'ru', 'en'] },
    { key: 'voiceServer', bool: true },
    { key: 'voiceThreads', values: ['4', '8', '12', '16'] },
    { key: 'twoColumns', bool: true },
];

export const SETTING_GLOBAL_KEYS: ReadonlySet<string> = new Set(['lang', 'voiceServer', 'voiceThreads', 'newTopics']);

export const LANGUAGE_SETTING_KEYS: ReadonlySet<string> = new Set(LANG_SETTING_DEFS.map((def) => def.key));

export type SettingValue = boolean | number | string;
export type SettingValueOf = (key: string) => SettingValue;

export function sanitizeSettings(raw: Record<string, unknown>): Record<string, SettingValue> {
    const merged: Record<string, unknown> = { ...raw };
    if (merged.watchOnly === undefined && typeof merged.plainMode === 'boolean') {
        merged.watchOnly = merged.plainMode;
    }
    const clean: Record<string, SettingValue> = {};
    for (const def of SETTINGS_DEFS) {
        const value = merged[def.key];
        if (def.bool && typeof value === 'boolean') {
            clean[def.key] = value;
            continue;
        }
        if (def.values) {
            const text = String(value);
            if (def.values.includes(text)) clean[def.key] = text;
        }
    }
    return clean;
}

export function settingDisplayText(
    pack: BotLangPack,
    def: SettingDef,
    value: SettingValue,
    botLang: string,
): string {
    if (def.bool) return pack.settingOnOff(value === true);
    if (def.key === 'chatLang' && value === 'bot') return `bot · ${botLang}`;
    return String(value);
}

export function settingsCardText(
    pack: BotLangPack,
    scopeIsTopic: boolean,
    valueOf: SettingValueOf,
    botLang: string,
): string {
    return pack.settingsCardText(
        SETTINGS_DEFS
            .filter((def) => !LANGUAGE_SETTING_KEYS.has(def.key))
            .map((def) => ({
                label: pack.settingsLabel(def.key),
                display: settingDisplayText(pack, def, valueOf(def.key), botLang),
            })),
        scopeIsTopic ? 'topic' : 'chat',
    );
}

export function settingButtons(
    pack: BotLangPack,
    valueOf: SettingValueOf,
    botLang: string,
): InlineKeyboardButton[] {
    const buttons: InlineKeyboardButton[] = SETTINGS_DEFS
        .filter((def) => !LANGUAGE_SETTING_KEYS.has(def.key))
        .map((def) => ({
            text: `${pack.settingsLabel(def.key)} · ${settingDisplayText(pack, def, valueOf(def.key), botLang)}`,
            callback_data: `set:${def.key}`,
        }));
    buttons.push({ text: pack.SETTINGS_RESET_ALL, callback_data: 'set:reset' });
    return buttons;
}

export function settingsCardMarkup(
    buttons: InlineKeyboardButton[],
    twoColumns: boolean,
): InlineKeyboardMarkup {
    if (!twoColumns) return { inline_keyboard: buttons.map((button) => [button]) };
    const rows: InlineKeyboardButton[][] = [];
    const last = buttons.length > 0 && buttons[buttons.length - 1].callback_data === 'set:reset'
        ? buttons.slice(0, -1)
        : buttons;
    for (let i = 0; i < last.length; i += 2) rows.push(last.slice(i, i + 2));
    if (last.length !== buttons.length) rows.push([buttons[buttons.length - 1]]);
    return { inline_keyboard: rows };
}

export function relabelButtons(
    current: InlineKeyboardButton[][] | undefined,
    buttons: InlineKeyboardButton[],
    fallback: InlineKeyboardMarkup,
): InlineKeyboardMarkup {
    if (!current || current.length === 0) return fallback;
    if (current.flat().length !== buttons.length) return fallback;
    let index = 0;
    return { inline_keyboard: current.map((row) => row.map(() => buttons[index++])) };
}

export function langsCardText(
    pack: BotLangPack,
    scopeIsTopic: boolean,
    valueOf: SettingValueOf,
    botLang: string,
): string {
    return pack.langsCardText(
        LANG_SETTING_DEFS.map((def) => ({
            label: pack.settingsLabel(def.key),
            display: settingDisplayText(pack, def, valueOf(def.key), botLang),
        })),
        scopeIsTopic ? 'topic' : 'chat',
    );
}

export function langButtons(
    pack: BotLangPack,
    valueOf: SettingValueOf,
): InlineKeyboardButton[] {
    const option = (def: SettingDef, code: string): InlineKeyboardButton => {
        const label = pack.LANG_NAMES[code] ?? code;
        return {
            text: code === String(valueOf(def.key)) ? `✅ ${label}` : label,
            callback_data: `lang:${def.key === 'lang' ? 'bot' : 'chat'}:${code}`,
        };
    };
    return [
        ...['en', 'ru', 'zh', 'hi'].map((code) => option(LANG_SETTING_DEFS[0], code)),
        ...['en', 'ru', 'zh', 'hi'].map((code) => option(LANG_SETTING_DEFS[1], code)),
    ];
}

export function langsCardMarkup(buttons: InlineKeyboardButton[]): InlineKeyboardMarkup {
    return { inline_keyboard: [buttons.slice(0, 4), buttons.slice(4)] };
}
