/**
 * @jest-environment jsdom
 */
import { createCallbacks } from '../src/app/gram-callbacks';

function makeState(downloadFile: any): { s: any; actions: any[] } {
  const actions: any[] = [];
  const s: any = {
    tgService: { current: { downloadFile } },
    tgui: { current: { dispatch: (a: any) => actions.push(a) } },
    storyMediaUrlsRef: { current: new Map<string, string>() },
  };
  return { s, actions };
}

describe('downloadStoryMedia candidate fallback', () => {
  test('a failing candidate falls through to the next document', async () => {
    const originalCreate = (URL as any).createObjectURL;
    (URL as any).createObjectURL = () => 'blob:story-media';
    try {
      const seen: string[] = [];
      const seenOpts: any[] = [];
      const { s, actions } = makeState(async ({ document }: any, opts: any) => {
        seen.push(String(document.id));
        seenOpts.push(opts);
        if (document.id === 'bad') throw new Error('network');
        return { bytes: new Uint8Array([1, 2, 3, 4]) };
      });
      const callbacks = createCallbacks(s, () => ({}));
      const res = await callbacks.downloadStoryMedia!({ document: { id: 'bad', mime_type: 'video/mp4' }, alt_documents: [{ id: 'good', mime_type: 'video/mp4' }] }, 'story:user_1:5');
      expect(seen).toEqual(['bad', 'good']);
      expect(seenOpts).toEqual([{ priority: 32 }, { priority: 32 }]);
      expect(res).toEqual({ codec: '' });
      expect(actions.length).toBe(1);
      expect(actions[0].type).toBe('UPDATE_MESSAGE_DOCUMENT');
      expect(actions[0].messageId).toBe('story:user_1:5');
      expect(actions[0].url).toBe('blob:story-media');
    } finally {
      (URL as any).createObjectURL = originalCreate;
    }
  });

  test('all candidates failing rejects so the viewer can refresh', async () => {
    const { s, actions } = makeState(async () => {
      throw new Error('network');
    });
    const callbacks = createCallbacks(s, () => ({}));
    await expect(callbacks.downloadStoryMedia!({ document: { id: 'bad', mime_type: 'video/mp4' } }, 'story:user_1:5')).rejects.toThrow('network');
    expect(actions.length).toBe(0);
  });
});
