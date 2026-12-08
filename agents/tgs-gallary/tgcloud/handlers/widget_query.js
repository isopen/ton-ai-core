import { api } from 'sdk';
import { parseCommand } from '../lib/bench-widget-state.js';
import { cancelRun, readRuns, stateFor } from '../lib/bench-snapshot.js';

function answer(query, data) {
    return api.answerWidgetQuery({
        widget_query_id: query.id,
        data: String(data).slice(0, 1000),
    });
}

export default async function (query) {
    const command = parseCommand(query && query.data);
    if (!command) return answer(query, 'Unknown command');

    const ownerId = Number(query && query.from && query.from.id) || 0;
    try {
        let note = '';
        if (command.action === 'cancel') {
            note = await cancelRun(command.id, ownerId) ? 'Cancel requested' : 'Run not available';
        }
        const state = stateFor(await readRuns(), ownerId, command, note);
        const data = JSON.stringify(state);

        await answer(query, data);

        const chatId = query.chat && query.chat.id;
        if (chatId && query.message_id) {
            try {
                await api.editMessageWidgetData({
                    chat_id: chatId,
                    message_id: query.message_id,
                    chat_data: data,
                });
            } catch (e) {
                const description = e && e.description ? e.description : '';
                if (!/message is not modified/i.test(description)) {
                    console.warn('editMessageWidgetData failed:', description || e);
                }
            }
        }
    } catch (e) {
        console.error('widget_query failed:', e);
        try {
            await answer(query, 'Failed');
        } catch (answerError) {
            console.warn('widget_query answer failed:', answerError);
        }
    }
}
