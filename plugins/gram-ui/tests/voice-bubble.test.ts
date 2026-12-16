/**
 * @jest-environment jsdom
 */
import { render } from '@ton-ai/atom';
import { VoiceBubble } from '../dist/components/voice-bubble.js';
import { LocalMediaBubble } from '../dist/components/local-media-bubble.js';
import { encodeWaveformBytes } from '../dist/components/voice-format.js';
import { t, S } from '@ton-ai/gram-lang';

function h(type: any, props: Record<string, any> = {}, ...children: any[]): any {
  return { type, props: { ...props }, children: children.flat(), key: (props as any)?.key ?? null };
}

const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));

function voiceMessage(overrides: Record<string, any> = {}) {
  return {
    id: 55,
    date: 1700000000,
    message: '',
    out: false,
    media: {
      _: 'messageMediaDocument',
      document: {
        _: 'document',
        id: 'doc-55',
        access_hash: '1',
        file_reference: 'aa',
        mime_type: 'audio/ogg',
        attributes: [{
          _: 'documentAttributeAudio',
          voice: true,
          duration: 12,
          waveform: Array.from(encodeWaveformBytes([4, 20, 31, 8, 16, 28, 12, 24])).map((b) => b.toString(16).padStart(2, '0')).join(''),
        }],
      },
    },
    ...overrides,
  };
}

function mountVoice(extraProps: Record<string, any> = {}) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const props = {
    m: voiceMessage(),
    timeStr: '12:00',
    out: false,
    status: 'read',
    documentUrl: '',
    ...extraProps,
  };
  const Probe: any = () => h(VoiceBubble as any, props);
  render(Probe, container);
  return container;
}

let playCalls = 0;
let pauseCalls = 0;
const originalPlay = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'play');
const originalPause = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'pause');

beforeEach(() => {
  playCalls = 0;
  pauseCalls = 0;
  Object.defineProperty(HTMLMediaElement.prototype, 'play', {
    configurable: true,
    writable: true,
    value: function () {
      playCalls++;
      return Promise.resolve();
    },
  });
  Object.defineProperty(HTMLMediaElement.prototype, 'pause', {
    configurable: true,
    writable: true,
    value: function () {
      pauseCalls++;
    },
  });
});

afterEach(() => {
  document.body.innerHTML = '';
  if (originalPlay) Object.defineProperty(HTMLMediaElement.prototype, 'play', originalPlay);
  if (originalPause) Object.defineProperty(HTMLMediaElement.prototype, 'pause', originalPause);
});

describe('VoiceBubble', () => {
  test('renders voice bubble with waveform bars and duration', async () => {
    const container = mountVoice();
    await tick();
    expect(container.querySelector('.MessageBubble_voice')).not.toBeNull();
    expect(container.querySelectorAll('.VoiceBubble__bar').length).toBe(8);
    expect(container.querySelector('.VoiceBubble__duration')?.textContent).toBe('0:12');
    expect(container.querySelector('.VoiceBubble__player')?.getAttribute('data-state')).toBe('idle');
    expect(container.querySelector('.VoiceBubble__player')?.getAttribute('aria-label')).toBe(t(S.VOICE_PLAY));
  });

  test('clicking play without a downloaded url requests the document and shows loading', async () => {
    const requests: any[] = [];
    const onDoc = (e: Event) => requests.push((e as CustomEvent).detail);
    window.addEventListener('tg-download-document', onDoc);
    try {
      const container = mountVoice();
      await tick();
      (container.querySelector('.VoiceBubble__player') as HTMLElement).click();
      await tick();
      expect(requests).toHaveLength(1);
      expect(requests[0].messageId).toBe(55);
      expect(requests[0].document.id).toBe('doc-55');
      expect(container.querySelector('.VoiceBubble__player')?.getAttribute('data-state')).toBe('loading');
      expect(container.querySelector('.VoiceBubble__play .Spinner')).not.toBeNull();
    } finally {
      window.removeEventListener('tg-download-document', onDoc);
    }
  });

  test('plays and pauses the audio when url is present', async () => {
    const container = mountVoice({ documentUrl: 'blob:voice-55' });
    await tick();
    const player = container.querySelector('.VoiceBubble__player') as HTMLElement;
    player.click();
    await tick();
    expect(playCalls).toBe(1);
    expect(player.getAttribute('data-state')).toBe('playing');
    expect(player.getAttribute('aria-label')).toBe(t(S.VOICE_PAUSE));
    player.click();
    await tick();
    expect(pauseCalls).toBeGreaterThanOrEqual(1);
    expect(player.getAttribute('data-state')).toBe('idle');
  });

  test('autoplay rejection stays idle so a follow-up click can play', async () => {
    Object.defineProperty(HTMLMediaElement.prototype, 'play', {
      configurable: true,
      writable: true,
      value: function () {
        playCalls++;
        const err: any = new Error('blocked');
        err.name = 'NotAllowedError';
        return Promise.reject(err);
      },
    });
    const container = mountVoice({ documentUrl: 'blob:voice-55' });
    await tick();
    const player = container.querySelector('.VoiceBubble__player') as HTMLElement;
    player.click();
    await tick();
    expect(player.getAttribute('data-state')).toBe('idle');
    expect(player.getAttribute('aria-label')).toBe(t(S.VOICE_PLAY));
  });

  test('audio error switches to retry state and click retries playback', async () => {
    const container = mountVoice({ documentUrl: 'blob:broken-voice' });
    await tick();
    const audio = container.querySelector('audio') as HTMLAudioElement;
    const player = container.querySelector('.VoiceBubble__player') as HTMLElement;
    audio.dispatchEvent(new Event('error'));
    await tick();
    expect(player.getAttribute('data-state')).toBe('error');
    expect(player.getAttribute('aria-label')).toBe(t(S.VOICE_RETRY));
    player.click();
    await tick();
    expect(playCalls).toBe(1);
  });

  test('download failure event clears loading for the matching message', async () => {
    const container = mountVoice();
    await tick();
    (container.querySelector('.VoiceBubble__player') as HTMLElement).click();
    await tick();
    window.dispatchEvent(new CustomEvent('tg-document-download-failed', { detail: { messageId: 55 } }));
    await tick();
    expect(container.querySelector('.VoiceBubble__player')?.getAttribute('data-state')).toBe('error');
  });
});

describe('local voice bubble', () => {
  test('shows upload progress with cancel action', async () => {
    const events: any[] = [];
    const onCancel = (e: Event) => events.push((e as CustomEvent).detail);
    window.addEventListener('tg-cancel-media', onCancel);
    try {
      const m: any = {
        id: -10,
        fromId: null,
        sender: 'You',
        date: 0,
        message: '',
        out: true,
        peerId: null,
        localMedia: { items: [{ id: -11, url: 'blob:local-voice', kind: 'voice', width: 0, height: 0, duration: 4, progress: 45 }] },
      };
      const container = document.createElement('div');
      document.body.appendChild(container);
      const Probe: any = () => h(LocalMediaBubble as any, { m, timeStr: '12:00', out: true });
      render(Probe, container);
      await tick();
      expect(container.querySelector('.VoiceBubble')).not.toBeNull();
      expect(container.querySelector('.VoiceBubble__duration')?.textContent).toBe('0:04');
      const action = container.querySelector('.VoiceBubble__localAction') as HTMLElement;
      expect(action.textContent).toBe('45%');
      action.click();
      expect(events).toEqual([{ id: -10, itemId: -11 }]);
    } finally {
      window.removeEventListener('tg-cancel-media', onCancel);
    }
  });

  test('failed local voice offers retry', async () => {
    const events: any[] = [];
    const onRetry = (e: Event) => events.push((e as CustomEvent).detail);
    window.addEventListener('tg-retry-media', onRetry);
    try {
      const m: any = {
        id: -20,
        fromId: null,
        sender: 'You',
        date: 0,
        message: '',
        out: true,
        peerId: null,
        localMedia: { items: [{ id: -21, url: 'blob:local-voice-2', kind: 'voice', width: 0, height: 0, duration: 3, progress: 0, failed: true }] },
      };
      const container = document.createElement('div');
      document.body.appendChild(container);
      const Probe: any = () => h(LocalMediaBubble as any, { m, timeStr: '12:00', out: true });
      render(Probe, container);
      await tick();
      const action = container.querySelector('.VoiceBubble__localAction') as HTMLElement;
      expect(action.textContent).toBe('!');
      expect(action.classList.contains('is-failed')).toBe(true);
      action.click();
      expect(events).toEqual([{ id: -20, itemId: -21 }]);
    } finally {
      window.removeEventListener('tg-retry-media', onRetry);
    }
  });
});
