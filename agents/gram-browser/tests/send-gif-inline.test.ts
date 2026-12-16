/**
 * @jest-environment jsdom
 */
import { createCallbacks } from '../src/app/gram-callbacks';

function makeState(opts: { sendMedia?: (...a: any[]) => Promise<any>; callRpc: (...a: any[]) => Promise<any> }): any {
  const errors: string[] = [];
  const sent: any[][] = [];
  const rpc: Array<{ method: string; params: any }> = [];
  const ui: any = {
    state: { messages: [] as any[] },
    setMessages: (m: any[]) => { ui.state.messages = m; },
    scrollChatToBottom: () => {},
    setDialogs: () => {},
    setError: (e: string) => { errors.push(e); },
    addLog: () => {},
  };
  const s: any = {
    selectedPeerRef: { current: { type: 'user', id: '7', accessHash: '99' } },
    tgui: { current: ui },
    tgService: {
      current: {
        sendMedia: (...a: any[]) => { sent.push(a); return opts.sendMedia ? opts.sendMedia(...a) : Promise.resolve({ data: { _: 'updateShortSentMessage', id: 90, date: 1700000000 } }); },
        callRpc: (method: string, params: any) => {
          rpc.push({ method, params });
          return opts.callRpc(method, params);
        },
      },
    },
    messagesCache: { current: new Map() },
    dialogsRef: { current: [] },
  };
  return { s, ui, errors, sent, rpc };
}

function inlineDoc(): any {
  return {
    _: 'document',
    id: '11',
    access_hash: '22',
    file_reference: 'aabbcc',
    mime_type: 'video/mp4',
    size: 1000,
    attributes: [{ _: 'documentAttributeAnimated' }, { _: 'documentAttributeVideo', w: 320, h: 240 }],
    _inlineQueryId: '9001',
    _inlineResultId: 'r1',
  };
}

describe('inline GIF sending', () => {
  test('sends inline GIF results without via bot and reconciles the message', async () => {
    const sentUpdates = {
      _: 'updates',
      updates: [{
        _: 'updateNewMessage',
        message: {
          id: 88,
          date: 1700000000,
          message: '',
          media: {
            _: 'messageMediaDocument',
            document: {
              _: 'document',
              id: '500',
              access_hash: '600',
              file_reference: 'ccdd',
              mime_type: 'video/mp4',
              attributes: [{ _: 'documentAttributeAnimated' }],
            },
          },
        },
      }],
    };
    const { s, ui, errors, sent, rpc } = makeState({
      callRpc: async (method) => {
        if (method === 'messages.sendInlineBotResult') return sentUpdates;
        throw new Error('unexpected rpc ' + method);
      },
    });
    s.selectedTopicRef = { current: { peerKey: 'user_7', topicId: 42 } };
    const cb = createCallbacks(s, () => cb as any);
    const doc = inlineDoc();
    await cb.sendGif!(doc);
    expect(errors).toEqual([]);
    expect(sent).toHaveLength(0);
    expect(rpc).toHaveLength(1);
    expect(rpc[0].method).toBe('messages.sendInlineBotResult');
    expect(rpc[0].params.hide_via).toBe(true);
    expect(rpc[0].params.flags).toBe(1);
    expect(rpc[0].params.reply_to).toEqual({ _: 'inputReplyToMessage', flags: 1, reply_to_msg_id: 42, top_msg_id: 42 });
    expect(rpc[0].params.query_id).toBe(9001n);
    expect(rpc[0].params.id).toBe('r1');
    expect(ui.state.messages).toHaveLength(1);
    expect(ui.state.messages[0].id).toBe(88);
    expect(ui.state.messages[0].media.document.id).toBe('500');
    expect(doc._inlineQueryId).toBe('9001');
  });

  test('falls back to media send without inline metadata when query expires', async () => {
    const { s, ui, errors, sent, rpc } = makeState({
      callRpc: async () => {
        throw new Error('RPC Error 400: QUERY_ID_INVALID');
      },
      sendMedia: async () => ({ data: { _: 'updateShortSentMessage', id: 89, date: 1700000000 } }),
    });
    const cb = createCallbacks(s, () => cb as any);
    await cb.sendGif!(inlineDoc());
    expect(errors).toEqual([]);
    expect(rpc).toHaveLength(1);
    expect(rpc[0].method).toBe('messages.sendInlineBotResult');
    expect(sent).toHaveLength(1);
    expect(sent[0][1].id).toBe('11');
    expect(sent[0][1]._inlineQueryId).toBeUndefined();
    expect(sent[0][1]._inlineResultId).toBeUndefined();
    expect(ui.state.messages).toHaveLength(1);
    expect(ui.state.messages[0].id).toBe(89);
  });

  test('surfaces inline error without fallback when document has no file reference', async () => {
    const { s, ui, errors, sent } = makeState({
      callRpc: async () => {
        throw new Error('RPC Error 400: RESULT_ID_INVALID');
      },
    });
    const cb = createCallbacks(s, () => cb as any);
    const doc = inlineDoc();
    doc.file_reference = null;
    await cb.sendGif!(doc);
    expect(sent).toHaveLength(0);
    expect(errors).toEqual(['RPC Error 400: RESULT_ID_INVALID']);
    expect(ui.state.messages).toHaveLength(0);
  });
});
