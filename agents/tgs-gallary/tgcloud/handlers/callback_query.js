import { api } from 'sdk';
import { fallbackKeyboard, formatFallbackText, parseCommand } from '../lib/bench-widget-state.js';
import { cancelRun, readRuns, stateFor } from '../lib/bench-snapshot.js';

export default async function (query) {
    const command = parseCommand(query && query.data);
    const ack = (text) => api.answerCallbackQuery({
        callback_query_id: query.id,
        text: String(text).slice(0, 100),
    });
    if (!command) return ack('Unknown command');

    const message = query.message || {};
    const chatId = message.chat && message.chat.id;
    const messageId = message.message_id;
    if (!chatId || !messageId) return ack('Message unavailable');

    const ownerId = Number(query && query.from && query.from.id) || 0;
    try {
        let note = '';
        if (command.action === 'cancel') {
            note = await cancelRun(command.id, ownerId) ? 'Cancel requested' : 'Run not available';
        }
        const state = stateFor(await readRuns(), ownerId, command, note);
        try {
            await api.editMessageText({
                chat_id: chatId,
                message_id: messageId,
                text: formatFallbackText(state),
                parse_mode: 'HTML',
                disable_web_page_preview: true,
                reply_markup: fallbackKeyboard(state),
            });
        } catch (e) {
            const description = e && e.description ? e.description : '';
            if (!/message is not modified/i.test(description)) {
                console.warn('editMessageText failed:', description || e);
            }
        }
        return ack(note || 'Updated');
    } catch (e) {
        console.error('callback_query failed:', e);
        try {
            return await ack('Failed');
        } catch (ackError) {
            console.warn('callback_query answer failed:', ackError);
        }
    }
}
