/**
 * @jest-environment jsdom
 */
import { createCallbacks } from '../src/app/gram-callbacks';
import { createGramState } from '../src/app/gram-state';

jest.mock('../src/utils/gram-db', () => ({
  getGramDb: () => undefined,
}));
jest.mock('../src/utils/db', () => ({
  dbGet: async () => undefined,
  dbSet: async () => undefined,
  dbDel: async () => undefined,
  dbGetMany: async () => ({}),
  dbKeys: async () => [],
  dbListAvatars: async () => [],
  dbDeleteAvatarByOpfsName: async () => undefined,
  dbCompact: async () => undefined,
  dbClearCacheKeepSession: async () => undefined,
  dbWriteFailures: () => 0,
  setEncryptionKey: async () => undefined,
}));

function makeVoiceState(svc: any) {
  const s = createGramState();
  const errors: string[] = [];
  const actions: any[] = [];
  const ui: any = {
    state: { messages: [] as any[], documentUrls: {} as Record<string, string> },
    setMessages: (messages: any[]) => { ui.state.messages = messages; },
    setDialogs: () => {},
    scrollChatToBottom: () => {},
    setError: (message: string) => { errors.push(message); },
    addLog: () => {},
    dispatch: (action: any) => {
      actions.push(action);
      if (action.type === 'UPDATE_MESSAGE_DOCUMENT') ui.state.documentUrls[action.messageId] = action.url;
    },
  };
  s.tgui.current = ui;
  s.tgService.current = svc;
  s.selectedPeerRef.current = { type: 'user', id: '7', accessHash: '99' };
  return { s, ui, errors, actions };
}

describe('sendVoice', () => {
  const origCreate = URL.createObjectURL;
  const origRevoke = URL.revokeObjectURL;

  beforeEach(() => {
    URL.createObjectURL = jest.fn(() => 'blob:voice-local');
    URL.revokeObjectURL = jest.fn();
  });

  afterEach(() => {
    URL.createObjectURL = origCreate;
    URL.revokeObjectURL = origRevoke;
  });

  test('uploads Ogg Opus voice with audio attribute and reconciles the sent message', async () => {
    const rpcCalls: any[] = [];
    const uploads: any[] = [];
    const sends: any[] = [];
    const svc: any = {
      callRpc: async (method: string, params: any) => {
        rpcCalls.push({ method, params });
        return {};
      },
      uploadMediaInput: async (peer: any, rawMedia: any) => {
        uploads.push({ peer, rawMedia });
        return { _: 'inputMediaDocument', id: { _: 'inputDocument', id: 501n, access_hash: 11n, file_reference: new Uint8Array([1, 2]) } };
      },
      sendMediaInput: async (peer: any, media: any, message: string, topMsgId?: number) => {
        sends.push({ peer, media, message, topMsgId });
        return {
          data: {
            _: 'updates',
            updates: [{
              _: 'updateNewMessage',
              message: {
                id: 901,
                date: 1700000000,
                message: '',
                media: {
                  _: 'messageMediaDocument',
                  document: {
                    _: 'document',
                    id: 'doc901',
                    access_hash: '21',
                    file_reference: 'cc',
                    mime_type: 'audio/ogg',
                    attributes: [{ _: 'documentAttributeAudio', voice: true, duration: 4 }],
                  },
                },
              },
            }],
          },
        };
      },
    };
    const { s, ui, errors, actions } = makeVoiceState(svc);
    const cb = createCallbacks(s, () => cb as any);
    const blob = new Blob([new Uint8Array([0x4f, 0x67, 0x67, 0x53, 1, 2, 3])], { type: 'audio/ogg' });
    const pending = cb.sendVoice!({ blob, seconds: 4, mimeType: 'audio/ogg', waveform: [0, 1, 31, 15, 7, 22, 30, 3] });
    const optimistic = ui.state.messages[0];
    expect(optimistic.localMedia.items[0]).toMatchObject({ kind: 'voice', duration: 4, progress: 0, url: 'blob:voice-local' });
    expect(optimistic.id).toBeLessThan(0);
    await pending;

    expect(rpcCalls[0].method).toBe('upload.saveFilePart');
    expect(rpcCalls[0].params.bytes).toBeInstanceOf(Uint8Array);
    expect(uploads).toHaveLength(1);
    const rawMedia = uploads[0].rawMedia;
    expect(rawMedia._).toBe('inputMediaUploadedDocument');
    expect(rawMedia.mime_type).toBe('audio/ogg');
    expect(rawMedia.file.name).toBe('voice.ogg');
    const attr = rawMedia.attributes[0];
    expect(attr._).toBe('documentAttributeAudio');
    expect(attr.voice).toBe(true);
    expect(attr.duration).toBe(4);
    expect(attr.flags).toBe((1 << 10) | (1 << 2));
    expect(attr.waveform).toBeInstanceOf(Uint8Array);
    expect(attr.waveform.length).toBeGreaterThan(0);

    expect(sends).toHaveLength(1);
    expect(sends[0].message).toBe('');
    expect(sends[0].media._).toBe('inputMediaDocument');
    expect(ui.state.messages.some((m: any) => m.id === 901)).toBe(true);
    expect(ui.state.messages.some((m: any) => m.id < 0)).toBe(false);
    expect(ui.state.documentUrls[901]).toBe('blob:voice-local');
    expect(actions.some((a) => a.type === 'UPDATE_MESSAGE_DOCUMENT' && a.messageId === 901)).toBe(true);
    expect(errors).toEqual([]);
  });

  test('marks the optimistic voice bubble failed when send fails', async () => {
    const svc: any = {
      callRpc: async () => ({}),
      uploadMediaInput: async () => ({ _: 'inputMediaDocument', id: { _: 'inputDocument', id: 1n, access_hash: 1n, file_reference: new Uint8Array() } }),
      sendMediaInput: async () => { throw new Error('VOICE_SEND_FAILED'); },
    };
    const { s, ui, errors } = makeVoiceState(svc);
    const cb = createCallbacks(s, () => cb as any);
    const blob = new Blob([new Uint8Array([0x4f, 0x67, 0x67, 0x53, 9])], { type: 'audio/ogg' });
    await cb.sendVoice!({ blob, seconds: 2, mimeType: 'audio/ogg' });
    const optimistic = ui.state.messages.find((m: any) => m.localMedia);
    expect(optimistic).toBeTruthy();
    expect(optimistic.localMedia.items[0].failed).toBe(true);
    expect(errors).toContain('VOICE_SEND_FAILED');
  });

  test('rejects an empty voice recording', async () => {
    const { s } = makeVoiceState({ callRpc: async () => ({}) });
    const cb = createCallbacks(s, () => cb as any);
    await expect(cb.sendVoice!({ blob: new Blob([], { type: 'audio/ogg' }), seconds: 1 })).rejects.toThrow('voice message is empty');
  });
});
