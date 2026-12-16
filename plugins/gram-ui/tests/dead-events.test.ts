/**
 * @jest-environment jsdom
 */
import { TelegramUI } from '../dist/telegram-ui.js';

function makeUi(overrides: Record<string, any> = {}): { ui: TelegramUI; container: HTMLElement } {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const callbacks: any = {
    sendCode: async () => {},
    signIn: async () => {},
    checkPassword: async () => {},
    signUp: async () => {},
    sendMessage: async () => {},
    loadHistory: async () => {},
    logout: async () => {},
    selectPeer: () => {},
    requestQrCode: async () => {},
    sendTyping: () => {},
    sendTypingCancel: () => {},
    ...overrides,
  };
  const ui = new TelegramUI(container, callbacks);
  return { ui, container };
}

async function tick(): Promise<void> {
  await new Promise((r) => setTimeout(r, 30));
}

describe('dead action feedback', () => {
  test('voice event surfaces unavailable error', async () => {
    const { ui, container } = makeUi();
    try {
      window.dispatchEvent(new CustomEvent('tg-send-voice', { detail: { seconds: 2 } }));
      await tick();
      expect(ui.state.error).toBe('Voice messages are not supported yet');
    } finally {
      ui.destroy();
      document.body.innerHTML = '';
      void container;
    }
  });

  test('voice event forwards recording details to sendVoice callback', async () => {
    const calls: any[] = [];
    const { ui } = makeUi({ sendVoice: (voice: any) => { calls.push(voice); } });
    try {
      const blob = new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/ogg' });
      window.dispatchEvent(new CustomEvent('tg-send-voice', {
        detail: { seconds: 3, blob, mimeType: 'audio/ogg', waveform: [1, 2, 3] },
      }));
      await tick();
      expect(calls).toHaveLength(1);
      expect(calls[0].blob).toBe(blob);
      expect(calls[0].seconds).toBe(3);
      expect(calls[0].mimeType).toBe('audio/ogg');
      expect(calls[0].waveform).toEqual([1, 2, 3]);
      expect(ui.state.error).toBe('');
    } finally {
      ui.destroy();
      document.body.innerHTML = '';
    }
  });

  test('gift event surfaces unavailable error', async () => {
    const { ui } = makeUi();
    try {
      window.dispatchEvent(new CustomEvent('tg-send-gift', { detail: { gift: {} } }));
      await tick();
      expect(ui.state.error).toBe('Star gifts are not supported yet');
    } finally {
      ui.destroy();
      document.body.innerHTML = '';
    }
  });

  test('file and gallery attach are wired, the rest surface unavailable error', async () => {
    const { ui } = makeUi();
    try {
      window.dispatchEvent(new CustomEvent('tg-attach-file'));
      await tick();
      expect(ui.state.error).toBe('');
      window.dispatchEvent(new CustomEvent('tg-attach-gallery'));
      await tick();
      expect(ui.state.error).toBe('');
      for (const kind of ['camera', 'location', 'more']) {
        window.dispatchEvent(new CustomEvent('tg-attach-' + kind));
        await tick();
        expect(ui.state.error).toBe('Attachments are not supported yet');
      }
    } finally {
      ui.destroy();
      document.body.innerHTML = '';
    }
  });
});
