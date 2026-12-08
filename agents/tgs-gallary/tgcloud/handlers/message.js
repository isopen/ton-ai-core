import { api } from 'sdk';
import { fixtureStats } from '../lib/fixtures.js';
import { galleryTeaser, galleryWidget } from '../lib/widget.js';
import { benchWidgetHtml } from '../lib/bench-widget.js';
import { buildState, fallbackKeyboard, formatCaption, formatFallbackText } from '../lib/bench-widget-state.js';
import { readRuns } from '../lib/bench-snapshot.js';
import { clearWebhook, getWebhook, maskSecret, sendTestWebhook, setWebhook } from '../lib/bench-webhook.js';

const APP_URL = 'https://app9208241906.tgcloud.ai/';

let widgetsBlocked = false;

function commandOf(value) {
    const text = String(value || '').trim();
    const at = text.indexOf('@');
    const space = text.search(/\s/);
    if (at > 0 && (space < 0 || at < space)) {
        return text.slice(0, at) + (space >= 0 ? text.slice(space) : '');
    }
    return text;
}

function widgetUnavailable(e) {
    const description = e && e.description ? e.description : '';
    return /widget/i.test(description) || /not allowed/i.test(description);
}

function openKeyboard(isPrivate) {
    if (!APP_URL) return undefined;
    return {
        inline_keyboard: [[
            isPrivate
                ? { text: '🖼 Open gallery', web_app: { url: APP_URL } }
                : { text: '🖼 Open gallery', url: APP_URL },
        ]],
    };
}

function monitorKeyboard(isPrivate, state) {
    const markup = fallbackKeyboard(state);
    if (!isPrivate) {
        markup.inline_keyboard = markup.inline_keyboard.map((row) => row.map((button) => (
            button.web_app ? { text: button.text, url: button.web_app.url } : button
        )));
    }
    return markup;
}

export default async function (message) {
    const chatId = message.chat.id;
    const text = commandOf(message.text);
    const isPrivate = message.chat.type === 'private';
    const stats = fixtureStats();
    const keyboard = openKeyboard(isPrivate);
    const reply = (body, options = {}) => api.sendMessage({
        chat_id: chatId,
        text: body,
        ...(keyboard ? { reply_markup: keyboard } : {}),
        ...options,
    });

    if (text === '/start') {
        if (isPrivate && !widgetsBlocked) {
            try {
                await api.sendWidget({
                    chat_id: chatId,
                    html: galleryWidget(stats),
                    caption: `TGS Gallary — ${stats.count} animated emoji in ${stats.packs} packs.`,
                    allow_queries: false,
                });
                return;
            } catch (e) {
                if (widgetUnavailable(e)) widgetsBlocked = true;
                console.warn('sendWidget unavailable, using the button message:', e && e.message ? e.message : e);
            }
        }
        await reply(galleryTeaser(stats), { parse_mode: 'HTML' });
        return;
    }

    if (text === '/bench_hook' || text.indexOf('/bench_hook ') === 0) {
        if (!isPrivate) {
            await reply('Configure the report webhook in a private chat with the bot.');
            return;
        }
        const arg = text.slice('/bench_hook'.length).trim();
        try {
            if (!arg) {
                const hook = await getWebhook(0);
                await reply(hook
                    ? 'Report webhook: ' + hook.url
                        + '\nSecret: ' + hook.secret
                        + '\nLast status: ' + (hook.lastStatus === null ? 'never sent' : hook.lastStatus)
                        + (hook.lastError ? '\nLast error: ' + hook.lastError : '')
                        + '\nUse /bench_hook test to verify delivery.'
                    : 'No report webhook. Usage: /bench_hook https://example.com/hook [bearer secret]');
                return;
            }
            if (arg === 'off' || arg === 'disable') {
                await clearWebhook(0);
                await reply('Report webhook disabled.');
                return;
            }
            if (arg === 'test') {
                await reply('Webhook test: ' + await sendTestWebhook());
                return;
            }
            const parts = arg.split(/\s+/);
            const url = await setWebhook(0, parts[0], parts.slice(1).join(' ').slice(0, 200));
            await reply('Report webhook saved: ' + url
                + (parts.length > 1 ? '\nBearer secret: ' + maskSecret(parts.slice(1).join(' ')) : ''));
        } catch (e) {
            await reply('Invalid webhook: ' + (e && e.message ? e.message : String(e)));
        }
        return;
    }

    if (text === '/bench' || text === '/bench_widget' || text.indexOf('/bench ') === 0) {
        const ownerId = Number(message.from && message.from.id) || 0;
        const state = buildState(await readRuns(), ownerId);
        const markup = monitorKeyboard(isPrivate, state);

        if (isPrivate && !widgetsBlocked) {
            try {
                await api.sendWidget({
                    chat_id: chatId,
                    html: benchWidgetHtml(),
                    caption: formatCaption(state),
                    chat_data: JSON.stringify(state),
                    allow_queries: true,
                });
                return;
            } catch (e) {
                if (widgetUnavailable(e)) widgetsBlocked = true;
                const description = e && e.description ? e.description : '';
                console.warn('bench widget unavailable, using the inline keyboard:', description || e);
            }
        }

        await api.sendMessage({
            chat_id: chatId,
            text: formatFallbackText(state),
            parse_mode: 'HTML',
            disable_web_page_preview: true,
            reply_markup: markup,
        });
        return;
    }

    await reply('Open the Mini App with the button below or from the bot menu: paginated gallery, 50 emoji per page.');
}
