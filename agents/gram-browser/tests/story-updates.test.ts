/**
 * @jest-environment jsdom
 */
import { applyStoryUpdate } from '../src/app/gram-updates';
import { releaseStoryMediaUrls } from '../src/app/gram-utils';

function makeState(): { s: any; actions: any[] } {
  const actions: any[] = [];
  const s: any = {
    tgui: {
      current: {
        dispatch: (a: any) => {
          actions.push(a);
        },
      },
    },
  };
  return { s, actions };
}

describe('applyStoryUpdate', () => {
  test('updateReadStories marks the peer stories as read', () => {
    const { s, actions } = makeState();
    applyStoryUpdate(s, { _: 'updateReadStories', peer: { _: 'peerUser', user_id: 111 }, max_id: 7 });
    expect(actions).toEqual([{ type: 'MARK_STORIES_READ', peerKey: 'user_111', maxId: 7 }]);
  });

  test('updateReadStories supports chats and channels', () => {
    const { s, actions } = makeState();
    applyStoryUpdate(s, { _: 'updateReadStories', peer: { _: 'peerChat', chat_id: 5 }, max_id: 2 });
    applyStoryUpdate(s, { _: 'updateReadStories', peer: { _: 'peerChannel', channel_id: 9 }, max_id: 3 });
    expect(actions).toEqual([
      { type: 'MARK_STORIES_READ', peerKey: 'chat_5', maxId: 2 },
      { type: 'MARK_STORIES_READ', peerKey: 'channel_9', maxId: 3 },
    ]);
  });

  test('updateSentStoryReaction maps emoji and empty reactions', () => {
    const { s, actions } = makeState();
    applyStoryUpdate(s, { _: 'updateSentStoryReaction', peer: { _: 'peerUser', user_id: 111 }, story_id: 4, reaction: { _: 'reactionEmoji', emoticon: '❤️' } });
    applyStoryUpdate(s, { _: 'updateSentStoryReaction', peer: { _: 'peerUser', user_id: 111 }, story_id: 4, reaction: { _: 'reactionEmpty' } });
    expect(actions).toEqual([
      { type: 'SET_STORY_REACTION', peerKey: 'user_111', storyId: 4, emoticon: '❤️' },
      { type: 'SET_STORY_REACTION', peerKey: 'user_111', storyId: 4, emoticon: undefined },
    ]);
  });

  test('updateStory upserts the item with a minimal peer for an unknown peer', () => {
    const { s, actions } = makeState();
    applyStoryUpdate(s, {
      _: 'updateStory',
      peer: { _: 'peerUser', user_id: 111 },
      story: { _: 'storyItem', id: 8, date: 800, media: { _: 'messageMediaPhoto', photo: { id: 'p8', sizes: [] } } },
    });
    expect(actions.length).toBe(1);
    expect(actions[0].type).toBe('UPDATE_STORY_ITEM');
    expect(actions[0].peerKey).toBe('user_111');
    expect(actions[0].storyId).toBe(8);
    expect(actions[0].item.id).toBe(8);
    expect(actions[0].peer).toEqual({ type: 'user', id: '111' });
    expect(actions[0].mine).toBe(false);
  });

  test('updateStory reuses the existing entry peer and deletes on storyItemDeleted', () => {
    const { s, actions } = makeState();
    (s.tgui.current as any).state = {
      selfUserId: '999',
      stories: [{ peer: { type: 'user', id: '111', firstName: 'Anna', photo: { photo_id: 'ph1' } }, maxReadId: 0, mine: false, stories: [] }],
    };
    applyStoryUpdate(s, {
      _: 'updateStory',
      peer: { _: 'peerUser', user_id: 111 },
      story: { _: 'storyItem', id: 9, date: 900, media: { _: 'messageMediaPhoto', photo: { id: 'p9', sizes: [] } } },
    });
    applyStoryUpdate(s, {
      _: 'updateStory',
      peer: { _: 'peerUser', user_id: 111 },
      story: { _: 'storyItemDeleted', id: 9 },
    });
    expect(actions.length).toBe(2);
    expect(actions[0].peer.firstName).toBe('Anna');
    expect(actions[1].item).toBeNull();
    expect(actions[1].storyId).toBe(9);
  });

  test('updateStory preserves the hidden flag of an existing entry', () => {
    const { s, actions } = makeState();
    (s.tgui.current as any).state = {
      selfUserId: '999',
      stories: [{ peer: { type: 'user', id: '111', firstName: 'Anna' }, maxReadId: 0, mine: false, hidden: true, stories: [] }],
    };
    applyStoryUpdate(s, {
      _: 'updateStory',
      peer: { _: 'peerUser', user_id: 111 },
      story: { _: 'storyItem', id: 9, date: 900, media: { _: 'messageMediaPhoto', photo: { id: 'p9', sizes: [] } } },
    });
    expect(actions.length).toBe(1);
    expect(actions[0].hidden).toBe(true);
  });

  test('ignores unrelated updates, malformed peers and missing ui', () => {
    const { s, actions } = makeState();
    applyStoryUpdate(s, { _: 'updateReadStories', peer: { _: 'peerUser', user_id: 111 }, max_id: 7 });
    applyStoryUpdate(s, { _: 'updateReadStories', peer: { _: 'peerUser', user_id: 111 } });
    applyStoryUpdate(s, { _: 'updateNewMessage', peer: { _: 'peerUser', user_id: 111 } });
    applyStoryUpdate(s, { _: 'updateReadStories', peer: { _: 'inputPeerUser', user_id: 111 }, max_id: 7 });
    expect(actions).toEqual([{ type: 'MARK_STORIES_READ', peerKey: 'user_111', maxId: 7 }]);
    expect(() => applyStoryUpdate({ tgui: { current: null } } as any, { _: 'updateReadStories', peer: { _: 'peerUser', user_id: 1 }, max_id: 1 })).not.toThrow();
  });
});

describe('releaseStoryMediaUrls', () => {
  test('revokes every cached story media url and clears the map', () => {
    const revoked: string[] = [];
    const original = (URL as any).revokeObjectURL;
    (URL as any).revokeObjectURL = (url: string) => revoked.push(url);
    try {
      const s: any = { storyMediaUrlsRef: { current: new Map([['story:user_1:3', 'blob:one'], ['story:user_1:7', 'blob:two']]) } };
      releaseStoryMediaUrls(s);
      expect(revoked).toEqual(['blob:one', 'blob:two']);
      expect(s.storyMediaUrlsRef.current.size).toBe(0);
    } finally {
      (URL as any).revokeObjectURL = original;
    }
  });
});
