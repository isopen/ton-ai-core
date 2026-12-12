/**
 * @jest-environment jsdom
 */
import { fetchStories } from '../src/app/gram-utils';

function peerStoriesPage(peerId: number, storyId: number, extra: Record<string, any> = {}): any {
  return {
    _: 'stories.allStories',
    state: 'state-' + peerId,
    peer_stories: [{
      _: 'peerStories',
      peer: { _: 'peerUser', user_id: peerId },
      max_read_id: 0,
      stories: [{ _: 'storyItem', id: storyId, date: storyId * 100, media: { _: 'messageMediaPhoto', photo: { id: 'p' + storyId, sizes: [] } } }],
    }],
    users: [{ id: peerId, first_name: 'User' + peerId, access_hash: 42 }],
    chats: [],
    ...extra,
  };
}

function emptyPage(state: string): any {
  return { _: 'stories.allStories', state, peer_stories: [], users: [], chats: [] };
}

function makeState(getAllStories: any): { s: any; setStoriesCalls: any[][]; logs: string[] } {
  const setStoriesCalls: any[][] = [];
  const logs: string[] = [];
  const s: any = {
    tgService: { current: { getAllStories } },
    tgui: {
      current: {
        state: { selfUserId: '999' },
        setStories: (stories: any[]) => setStoriesCalls.push(stories),
        dispatch: () => {},
        addLog: (text: string) => logs.push(text),
      },
    },
    storiesFetchRef: { current: { inFlight: false, lastAt: 0, pendingForce: false, pendingTimer: null } },
  };
  return { s, setStoriesCalls, logs };
}

describe('fetchStories', () => {
  test('paginates getAllStories while has_more is set and flags peers from hidden pages as hidden', async () => {
    const calls: any[] = [];
    const getAllStories = jest.fn(async (params?: any) => {
      calls.push(params);
      if (params?.hidden && !params?.next) return peerStoriesPage(444, 6);
      if (params?.next) return peerStoriesPage(222, 4);
      return peerStoriesPage(111, 3, { has_more: true });
    });
    const { s, setStoriesCalls } = makeState(getAllStories);
    await fetchStories(s);
    expect(calls).toEqual([undefined, { next: true, state: 'state-111' }, { hidden: true }]);
    expect(setStoriesCalls.length).toBeGreaterThanOrEqual(2);
    expect(setStoriesCalls[0].map((e: any) => e.peer.id)).toEqual(['111']);
    const lastCall = setStoriesCalls[setStoriesCalls.length - 1];
    expect(lastCall.map((e: any) => e.peer.id).sort()).toEqual(['111', '222', '444']);
    const byId = new Map(lastCall.map((e: any) => [e.peer.id, e]));
    expect(byId.get('444').hidden).toBe(true);
    expect(byId.get('111').hidden).toBeUndefined();
    expect(byId.get('222').hidden).toBeUndefined();
  });

  test('merges changelog user 777000 stories fetched by peer', async () => {
    const getAllStories = jest.fn(async (params?: any) => {
      if (params?.hidden) return emptyPage('hidden-state');
      return peerStoriesPage(111, 3);
    });
    const getChangelogStories = jest.fn(async () => ({
      _: 'stories.peerStories',
      stories: {
        _: 'peerStories',
        peer: { _: 'peerUser', user_id: 777000 },
        max_read_id: 0,
        stories: [{ _: 'storyItem', id: 21, date: 2100, media: { _: 'messageMediaPhoto', photo: { id: 'p21', sizes: [] } } }],
      },
      users: [{ id: 777000, first_name: 'Telegram', access_hash: 999 }],
      chats: [],
    }));
    const { s, setStoriesCalls } = makeState(getAllStories);
    (s.tgService.current as any).getChangelogStories = getChangelogStories;
    await fetchStories(s);
    expect(getChangelogStories).toHaveBeenCalled();
    expect(setStoriesCalls[0].map((e: any) => e.peer.id).sort()).toEqual(['111', '777000']);
  });

  test('resolves the changelog user id from app config and fetches stories for it', async () => {
    const getAllStories = jest.fn(async (params?: any) => {
      if (params?.hidden) return emptyPage('hidden-state');
      return peerStoriesPage(111, 3);
    });
    const getChangelogStories = jest.fn(async () => ({
      _: 'stories.peerStories',
      stories: {
        _: 'peerStories',
        peer: { _: 'peerUser', user_id: 424242 },
        max_read_id: 0,
        stories: [{ _: 'storyItem', id: 31, date: 3100, media: { _: 'messageMediaPhoto', photo: { id: 'p31', sizes: [] } } }],
      },
      users: [{ id: 424242, first_name: 'Telegram', access_hash: 5 }],
      chats: [],
    }));
    const { s, setStoriesCalls } = makeState(getAllStories);
    (s.tgService.current as any).getChangelogStories = getChangelogStories;
    (s.tgService.current as any).callRpc = jest.fn(async (method: string) => {
      if (method !== 'help.getAppConfig') throw new Error('unexpected method');
      return { config: [{ key: 'stories_changelog_user_id', value: { _: 'jsonNumber', value: '424242' } }] };
    });
    await fetchStories(s);
    expect(getChangelogStories).toHaveBeenCalledWith('424242');
    const lastCall = setStoriesCalls[setStoriesCalls.length - 1];
    expect(lastCall.map((e: any) => e.peer.id).sort()).toEqual(['111', '424242']);
  });

  test('merges changelog stories even when getAllStories returned only skipped items for 777000', async () => {
    const getAllStories = jest.fn(async (params?: any) => {
      if (params?.hidden) return emptyPage('hidden-state');
      return {
        _: 'stories.allStories',
        state: 'state-main',
        peer_stories: [
          {
            _: 'peerStories',
            peer: { _: 'peerUser', user_id: 777000 },
            max_read_id: 0,
            stories: [{ _: 'storyItemSkipped', id: 1, date: 100, expire_date: 9999 }],
          },
          peerStoriesPage(111, 3).peer_stories[0],
        ],
        users: [
          { id: 777000, first_name: 'Telegram', access_hash: 999 },
          { id: 111, first_name: 'User111', access_hash: 42 },
        ],
        chats: [],
      };
    });
    const getChangelogStories = jest.fn(async () => ({
      _: 'stories.peerStories',
      stories: {
        _: 'peerStories',
        peer: { _: 'peerUser', user_id: 777000 },
        max_read_id: 0,
        stories: [{ _: 'storyItem', id: 21, date: 2100, media: { _: 'messageMediaPhoto', photo: { id: 'p21', sizes: [] } } }],
      },
      users: [{ id: 777000, first_name: 'Telegram', access_hash: 999 }],
      chats: [],
    }));
    const { s, setStoriesCalls } = makeState(getAllStories);
    (s.tgService.current as any).getChangelogStories = getChangelogStories;
    await fetchStories(s);
    expect(getChangelogStories).toHaveBeenCalled();
    expect(setStoriesCalls[0].map((e: any) => e.peer.id).sort()).toEqual(['111', '777000']);
    const telegram = setStoriesCalls[0].find((e: any) => e.peer.id === '777000');
    expect(telegram.stories.map((story: any) => story.id)).toEqual([21]);
  });

  test('a failing later page keeps the peers collected so far', async () => {
    const getAllStories = jest.fn(async (params?: any) => {
      if (params?.hidden) return emptyPage('hidden-state');
      if (!params?.next) return peerStoriesPage(111, 3, { has_more: true });
      throw new Error('page boom');
    });
    const { s, setStoriesCalls } = makeState(getAllStories);
    await fetchStories(s);
    expect(setStoriesCalls.length).toBeGreaterThanOrEqual(1);
    expect(setStoriesCalls[setStoriesCalls.length - 1].map((e: any) => e.peer.id)).toEqual(['111']);
  });

  test('a failing hidden fetch keeps the main list', async () => {
    const getAllStories = jest.fn(async (params?: any) => {
      if (params?.hidden) throw new Error('hidden boom');
      return peerStoriesPage(111, 3);
    });
    const { s, setStoriesCalls } = makeState(getAllStories);
    await fetchStories(s);
    expect(setStoriesCalls.length).toBe(1);
    expect(setStoriesCalls[0].map((e: any) => e.peer.id)).toEqual(['111']);
  });

  test('a force refresh requested during an in-flight fetch runs again afterwards', async () => {
    let resolveFirst: (v: any) => void = () => {};
    const first = new Promise<any>((resolve) => { resolveFirst = resolve; });
    let mainCalls = 0;
    const getAllStories = jest.fn(async (params?: any) => {
      if (params?.hidden) return emptyPage('hidden-state');
      mainCalls++;
      return mainCalls === 1 ? first : peerStoriesPage(333, 5);
    });
    const { s, setStoriesCalls } = makeState(getAllStories);
    const running = fetchStories(s, { force: true });
    void fetchStories(s, { force: true });
    resolveFirst(peerStoriesPage(111, 3));
    await running;
    for (let i = 0; i < 20 && setStoriesCalls.length < 2; i++) {
      await new Promise((r) => setTimeout(r, 10));
    }
    expect(mainCalls).toBe(2);
    expect(setStoriesCalls.length).toBe(2);
    expect(setStoriesCalls[1].map((e: any) => e.peer.id)).toEqual(['333']);
  });
});
