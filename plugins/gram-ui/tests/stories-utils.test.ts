/**
 * @jest-environment jsdom
 */
import { reducer, defaultState } from '../dist/state.js';
import {
  storiesFromAllStories,
  isEntryUnseen,
  firstUnseenIndex,
  dialogStoryInfo,
  resolveNext,
  resolvePrev,
  clampStoryViewer,
  storyMediaKind,
  storyPhotoUrl,
  storyLargePhotoUrl,
  storyThumbPhotoUrl,
  storyThumbSizeType,
  storyVideoDuration,
  storyKey,
  entryByKey,
  storyVideoDocuments,
  guessVideoCodec,
  orderStoryVideoDocuments,
} from '../dist/components/stories-utils.js';

const RAW = {
  _: 'stories.allStories',
  peer_stories: [
    {
      _: 'peerStories',
      peer: { _: 'peerUser', user_id: 111 },
      max_read_id: 5,
      stories: [
        { _: 'storyItem', id: 3, date: 300, expire_date: 999, caption: 'first', media: { _: 'messageMediaPhoto', photo: { id: 'p1', sizes: [] } } },
        {
          _: 'storyItem',
          id: 7,
          date: 700,
          min: true,
          caption: 'second',
          views: { _: 'storyViews', count: 42, views: [], chats: [], users: [] },
          sent_reaction: { _: 'reactionEmoji', emoticon: '❤️' },
          media: { _: 'messageMediaDocument', document: { id: 'd1', mime_type: 'video/mp4', attributes: [{ _: 'documentAttributeVideo', duration: 12 }] } },
        },
        { _: 'storyItemDeleted', id: 9 },
      ],
    },
    {
      _: 'peerStories',
      peer: { _: 'peerChannel', channel_id: 222 },
      stories: [
        { _: 'storyItem', id: 1, date: 100, close_friends: false, media: { _: 'messageMediaPhoto', photo: { id: 'p2', sizes: [] } } },
      ],
    },
    {
      _: 'peerStories',
      peer: { _: 'peerUser', user_id: 999 },
      max_read_id: 4,
      stories: [
        { _: 'storyItem', id: 4, date: 400, out: true, pinned: true, media: { _: 'messageMediaPhoto', photo: { id: 'p3', sizes: [] } } },
      ],
    },
  ],
  users: [
    { id: 111, first_name: 'Anna', last_name: 'Sokolova', username: 'anna', access_hash: 4242, photo: { photo_id: 'ph1' } },
    { id: 999, first_name: 'Me', access_hash: 3131 },
  ],
  chats: [
    { id: 222, title: 'News', access_hash: 777 },
  ],
};

describe('storiesFromAllStories', () => {
  test('transforms entries, filters deleted, puts mine first', () => {
    const entries = storiesFromAllStories(RAW, '999');
    expect(entries.length).toBe(3);
    expect(entries[0].mine).toBe(true);
    expect(entries[0].peer.id).toBe('999');
    const anna = entries.find((e) => e.peer.id === '111')!;
    expect(anna.peer.type).toBe('user');
    expect(anna.peer.accessHash).toBe('4242');
    expect(anna.peer.firstName).toBe('Anna');
    expect(anna.peer.photoId).toBe('ph1');
    expect(anna.maxReadId).toBe(5);
    expect(anna.stories.map((s) => s.id)).toEqual([3, 7]);
    expect(anna.stories[0].min).toBe(false);
    expect(anna.stories[0].expireDate).toBe(999);
    expect(anna.stories[1].min).toBe(true);
    expect(anna.stories[1].sentReaction).toBe('❤️');
    expect(anna.stories[1].viewsCount).toBe(42);
    const channel = entries.find((e) => e.peer.type === 'channel')!;
    expect(channel.peer.title).toBe('News');
    expect(channel.peer.accessHash).toBe('777');
    expect(channel.maxReadId).toBe(0);
  });

  test('returns empty array for not-modified and garbage payloads', () => {
    expect(storiesFromAllStories({ _: 'stories.allStoriesNotModified' }, '')).toEqual([]);
    expect(storiesFromAllStories(null, '')).toEqual([]);
    expect(storiesFromAllStories({}, '')).toEqual([]);
  });
});

describe('hidden and skipped stories', () => {
  const photoItem = (id: number) => ({ _: 'storyItem', id, date: id * 100, media: { _: 'messageMediaPhoto', photo: { id: 'p' + id, sizes: [] } } });

  test('storyItemSkipped placeholders are filtered out', () => {
    const entries = storiesFromAllStories({
      _: 'stories.allStories',
      peer_stories: [{
        _: 'peerStories',
        peer: { _: 'peerUser', user_id: 111 },
        max_read_id: 0,
        stories: [{ _: 'storyItemSkipped', id: 1, date: 100, expire_date: 999 }, photoItem(3)],
      }],
      users: [{ id: 111, first_name: 'Anna' }],
      chats: [],
    }, '');
    expect(entries[0].stories.map((s) => s.id)).toEqual([3]);
  });

  test('peers from hidden pages are flagged hidden and sorted after visible peers', () => {
    const entries = storiesFromAllStories({
      _: 'stories.allStories',
      peer_stories: [
        { _: 'peerStories', peer: { _: 'peerUser', user_id: 111 }, hidden: true, stories: [photoItem(3)] },
        { _: 'peerStories', peer: { _: 'peerUser', user_id: 222 }, stories: [photoItem(4)] },
      ],
      users: [{ id: 111, first_name: 'Hidden' }, { id: 222, first_name: 'Visible' }],
      chats: [],
    }, '');
    expect(entries.map((e) => e.peer.id)).toEqual(['222', '111']);
    expect(entries[0].hidden).toBeUndefined();
    expect(entries[1].hidden).toBe(true);
  });

  test('navigation skips hidden peers and clamp closes a hidden viewer', () => {
    const entries = storiesFromAllStories({
      _: 'stories.allStories',
      peer_stories: [
        { _: 'peerStories', peer: { _: 'peerUser', user_id: 111 }, stories: [photoItem(3), photoItem(5)] },
        { _: 'peerStories', peer: { _: 'peerUser', user_id: 444 }, hidden: true, stories: [photoItem(6)] },
        { _: 'peerStories', peer: { _: 'peerUser', user_id: 222 }, stories: [photoItem(7)] },
      ],
      users: [{ id: 111, first_name: 'A' }, { id: 444, first_name: 'H' }, { id: 222, first_name: 'B' }],
      chats: [],
    }, '');
    expect(resolveNext(entries, 'user_111', 1)).toEqual({ peerKey: 'user_222', index: 0 });
    expect(resolvePrev(entries, 'user_222', 0)).toEqual({ peerKey: 'user_111', index: 1 });
    expect(clampStoryViewer(entries, { peerKey: 'user_444', index: 0 })).toBeNull();
    expect(resolveNext(entries, 'user_444', 0)).toBeNull();
  });
});

describe('dialogStoryInfo', () => {
  test('unseen entry opens at the first unseen slide with the gradient ring', () => {
    const entries = storiesFromAllStories(RAW, '999');
    expect(dialogStoryInfo(entries, { type: 'user', id: '111' } as any)).toEqual({
      viewer: { peerKey: 'user_111', index: 1 },
      ring: 'unseen',
    });
  });

  test('fully read entry opens at the first slide with the seen ring', () => {
    const entries = storiesFromAllStories(RAW, '999');
    const read = entries.map((e) => e.peer.id === '222' ? { ...e, maxReadId: 1 } : e);
    expect(dialogStoryInfo(read, { type: 'channel', id: '222' } as any)).toEqual({
      viewer: { peerKey: 'channel_222', index: 0 },
      ring: 'seen',
    });
  });

  test('close friends unseen entry gets the close ring', () => {
    const entries = [{
      peer: { type: 'user', id: '111', firstName: 'Anna' },
      maxReadId: 0,
      mine: false,
      stories: [{ id: 3, date: 300, out: false, pinned: false, closeFriends: true, media: {} }],
    }];
    expect(dialogStoryInfo(entries as any, { type: 'user', id: '111' } as any)?.ring).toBe('close');
  });

  test('missing and hidden peers return null', () => {
    const entries = storiesFromAllStories(RAW, '999');
    expect(dialogStoryInfo(entries, { type: 'user', id: '404' } as any)).toBeNull();
    const hidden = entries.map((e) => e.peer.id === '111' ? { ...e, hidden: true } : e);
    expect(dialogStoryInfo(hidden as any, { type: 'user', id: '111' } as any)).toBeNull();
  });
});

describe('rail ordering', () => {
  test('mine, then unread with changelog peer boosted above other unread, then read peers', () => {
    const photo = (id: number) => ({ _: 'storyItem', id, date: id * 100, media: { _: 'messageMediaPhoto', photo: { id: 'p' + id, sizes: [] } } });
    const entries = storiesFromAllStories({
      _: 'stories.allStories',
      peer_stories: [
        { _: 'peerStories', peer: { _: 'peerUser', user_id: 111 }, max_read_id: 10, stories: [photo(10)] },
        { _: 'peerStories', peer: { _: 'peerUser', user_id: 777000 }, max_read_id: 0, stories: [photo(5)] },
        { _: 'peerStories', peer: { _: 'peerUser', user_id: 222 }, max_read_id: 0, stories: [photo(20)] },
        { _: 'peerStories', peer: { _: 'peerUser', user_id: 999 }, max_read_id: 0, stories: [{ ...photo(30), out: true }] },
      ],
      users: [
        { id: 111, first_name: 'Read' },
        { id: 777000, first_name: 'Telegram' },
        { id: 222, first_name: 'Unread' },
        { id: 999, first_name: 'Me' },
      ],
      chats: [],
    }, '999');
    expect(entries.map((e) => e.peer.id)).toEqual(['999', '777000', '222', '111']);
  });

  test('read changelog peer still sits above other read peers', () => {
    const photo = (id: number) => ({ _: 'storyItem', id, date: id * 100, media: { _: 'messageMediaPhoto', photo: { id: 'p' + id, sizes: [] } } });
    const entries = storiesFromAllStories({
      _: 'stories.allStories',
      peer_stories: [
        { _: 'peerStories', peer: { _: 'peerUser', user_id: 111 }, max_read_id: 10, stories: [photo(10)] },
        { _: 'peerStories', peer: { _: 'peerUser', user_id: 777000 }, max_read_id: 5, stories: [photo(5)] },
        { _: 'peerStories', peer: { _: 'peerUser', user_id: 222 }, max_read_id: 0, stories: [photo(20)] },
      ],
      users: [
        { id: 111, first_name: 'Read' },
        { id: 777000, first_name: 'Telegram' },
        { id: 222, first_name: 'Unread' },
      ],
      chats: [],
    }, '');
    expect(entries.map((e) => e.peer.id)).toEqual(['222', '777000', '111']);
  });
});

describe('seen logic', () => {
  test('unseen tracks maxReadId and mine is never unseen', () => {
    const entries = storiesFromAllStories(RAW, '999');
    const anna = entries.find((e) => e.peer.id === '111')!;
    const mine = entries.find((e) => e.mine)!;
    expect(isEntryUnseen(anna)).toBe(true);
    expect(firstUnseenIndex(anna)).toBe(1);
    expect(isEntryUnseen(mine)).toBe(false);
    expect(firstUnseenIndex(mine)).toBe(0);
    const read = { ...anna, maxReadId: 7 };
    expect(isEntryUnseen(read)).toBe(false);
    expect(firstUnseenIndex(read)).toBe(0);
  });
});

describe('viewer navigation', () => {
  test('resolveNext walks slides then peers at first unseen, ends with null', () => {
    const entries = storiesFromAllStories(RAW, '999');
    expect(resolveNext(entries, 'user_111', 0)).toEqual({ peerKey: 'user_111', index: 1 });
    expect(resolveNext(entries, 'user_111', 1)).toEqual({ peerKey: 'channel_222', index: 0 });
    expect(resolveNext(entries, 'channel_222', 0)).toBeNull();
  });

  test('resolvePrev walks back to last slide of previous peer and restarts at head', () => {
    const entries = storiesFromAllStories(RAW, '999');
    expect(resolvePrev(entries, 'user_111', 1)).toEqual({ peerKey: 'user_111', index: 0 });
    expect(resolvePrev(entries, 'channel_222', 0)).toEqual({ peerKey: 'user_111', index: 1 });
    expect(resolvePrev(entries, 'user_999', 0)).toEqual({ peerKey: 'user_999', index: 0 });
  });

  test('entryByKey finds entry by peer key', () => {
    const entries = storiesFromAllStories(RAW, '999');
    expect(entryByKey(entries, 'user_111')?.peer.username).toBe('anna');
    expect(entryByKey(entries, 'user_404')).toBeNull();
  });

  test('clampStoryViewer keeps valid viewers, clamps the index and closes on missing entries', () => {
    const entries = storiesFromAllStories(RAW, '999');
    const valid = { peerKey: 'user_111', index: 1 };
    expect(clampStoryViewer(entries, valid)).toBe(valid);
    expect(clampStoryViewer(entries, { peerKey: 'user_111', index: 9 })).toEqual({ peerKey: 'user_111', index: 1 });
    expect(clampStoryViewer(entries, { peerKey: 'user_111', index: -3 })).toEqual({ peerKey: 'user_111', index: 0 });
    expect(clampStoryViewer(entries, { peerKey: 'user_404', index: 0 })).toBeNull();
    expect(clampStoryViewer(entries, null)).toBeNull();
    expect(clampStoryViewer([], { peerKey: 'user_111', index: 0 })).toBeNull();
  });
});

describe('media helpers', () => {
  test('storyMediaKind detects photo, video and unsupported', () => {
    expect(storyMediaKind({ media: { photo: {} } } as any)).toBe('photo');
    expect(storyMediaKind({ media: { document: { mime_type: 'video/mp4' } } } as any)).toBe('video');
    expect(storyMediaKind({ media: { document: { mime_type: 'image/webp' } } } as any)).toBe('unsupported');
    expect(storyMediaKind({} as any)).toBe('unsupported');
  });

  test('storyPhotoUrl prefers larger sizes in priority order', () => {
    const photo = { sizes: [{ type: 's', url: 'small' }, { type: 'x', url: 'big' }, { type: 'm', url: 'mid' }] };
    expect(storyPhotoUrl(photo)).toBe('big');
    expect(storyPhotoUrl({ sizes: [{ type: 'q', url: 'only' }] })).toBe('only');
    expect(storyPhotoUrl({ sizes: [] })).toBe('');
    expect(storyPhotoUrl(null)).toBe('');
  });

  test('storyLargePhotoUrl ignores thumb-only sizes and storyThumbPhotoUrl reads small sizes', () => {
    const thumbOnly = { sizes: [{ type: 's', url: 'small' }] };
    expect(storyLargePhotoUrl(thumbOnly)).toBe('');
    expect(storyThumbPhotoUrl(thumbOnly)).toBe('small');
    const both = { sizes: [{ type: 's', url: 'small' }, { type: 'x', url: 'big' }] };
    expect(storyLargePhotoUrl(both)).toBe('big');
    expect(storyThumbPhotoUrl(both)).toBe('small');
    expect(storyLargePhotoUrl({ sizes: [] })).toBe('');
  });

  test('storyThumbSizeType picks the first missing small size and skips inline sizes', () => {
    expect(storyThumbSizeType({ sizes: [{ type: 'x' }, { type: 's' }] })).toBe('s');
    expect(storyThumbSizeType({ sizes: [{ type: 's', url: 'small' }, { type: 'a' }] })).toBe('a');
    expect(storyThumbSizeType({ sizes: [{ _: 'photoStrippedSize', bytes: [1, 2, 3] }] })).toBe('');
    expect(storyThumbSizeType({ sizes: [{ type: 'x' }] })).toBe('');
  });

  test('storyVideoDuration reads documentAttributeVideo', () => {
    expect(storyVideoDuration({ attributes: [{ _: 'documentAttributeVideo', duration: 12 }] })).toBe(12);
    expect(storyVideoDuration({ attributes: [] })).toBeUndefined();
    expect(storyVideoDuration(null)).toBeUndefined();
  });

  test('storyKey builds the media dispatch key', () => {
    expect(storyKey('user_111', 7)).toBe('story:user_111:7');
  });

  test('storyVideoDocuments lists the main document and alt documents', () => {
    const main = { id: 'main' };
    const alt = { id: 'alt' };
    expect(storyVideoDocuments({ document: main, alt_documents: [alt] })).toEqual([main, alt]);
    expect(storyVideoDocuments({ alt_documents: [alt] })).toEqual([alt]);
    expect(storyVideoDocuments({})).toEqual([]);
  });

  test('guessVideoCodec maps the TL video_codec attribute to a canPlayType codec', () => {
    const withCodec = (video_codec: string) => ({ attributes: [{ _: 'documentAttributeVideo', video_codec }] });
    expect(guessVideoCodec(withCodec('h264'))).toBe('avc1.42E01E');
    expect(guessVideoCodec(withCodec('hevc'))).toBe('hvc1');
    expect(guessVideoCodec(withCodec('hvc1'))).toBe('hvc1');
    expect(guessVideoCodec(withCodec('vp09'))).toBe('vp09.00.10.08');
    expect(guessVideoCodec(withCodec(''))).toBe('');
    expect(guessVideoCodec({})).toBe('');
  });

  test('orderStoryVideoDocuments puts the playable document first', () => {
    const hevc = { id: 'hevc', attributes: [{ _: 'documentAttributeVideo', video_codec: 'hevc' }] };
    const h264 = { id: 'h264', attributes: [{ _: 'documentAttributeVideo', video_codec: 'h264' }] };
    const canPlayH264 = (codec: string) => codec.startsWith('avc1');
    expect(orderStoryVideoDocuments({ document: hevc, alt_documents: [h264] }, canPlayH264).map((d) => d.id)).toEqual(['h264', 'hevc']);
    expect(orderStoryVideoDocuments({ document: h264, alt_documents: [hevc] }, canPlayH264).map((d) => d.id)).toEqual(['h264', 'hevc']);
    const unknown = { id: 'unknown' };
    expect(orderStoryVideoDocuments({ document: unknown, alt_documents: [hevc] }, canPlayH264).map((d) => d.id)).toEqual(['unknown', 'hevc']);
    expect(orderStoryVideoDocuments({ document: hevc, alt_documents: [h264] }, () => false).map((d) => d.id)).toEqual(['h264', 'hevc']);
  });

  test('orderStoryVideoDocuments prefers the alt document when both codecs are unknown', () => {
    const main = { id: 'main', size: 1000 };
    const alt = { id: 'alt', size: 9000 };
    expect(orderStoryVideoDocuments({ document: main, alt_documents: [alt] }, () => false).map((d) => d.id)).toEqual(['alt', 'main']);
  });

  test('orderStoryVideoDocuments with unknown codecs tries the smaller document first', () => {
    const big = { id: 'big', size: 9000 };
    const small = { id: 'small', size: 3000 };
    expect(orderStoryVideoDocuments({ document: big, alt_documents: [small] }, () => false).map((d) => d.id)).toEqual(['small', 'big']);
    const noSize = { id: 'nosize' };
    expect(orderStoryVideoDocuments({ document: noSize, alt_documents: [small] }, () => false).map((d) => d.id)).toEqual(['small', 'nosize']);
  });
});

describe('stories reducer', () => {
  function baseState() {
    const entries = storiesFromAllStories(RAW, '999');
    return reducer(defaultState(), { type: 'SET_STORIES', stories: entries });
  }

  test('MARK_STORIES_READ raises maxReadId only for the matching peer', () => {
    const state = reducer(baseState(), { type: 'MARK_STORIES_READ', peerKey: 'user_111', maxId: 7 });
    const anna = entryByKey(state.stories, 'user_111')!;
    expect(anna.maxReadId).toBe(7);
    expect(isEntryUnseen(anna)).toBe(false);
    const channel = entryByKey(state.stories, 'channel_222')!;
    expect(channel.maxReadId).toBe(0);
  });

  test('SET_STORY_REACTION toggles the sent reaction on the item', () => {
    const state = reducer(baseState(), { type: 'SET_STORY_REACTION', peerKey: 'user_111', storyId: 3, emoticon: '❤️' });
    const anna = entryByKey(state.stories, 'user_111')!;
    expect(anna.stories[0].sentReaction).toBe('❤️');
    const cleared = reducer(state, { type: 'SET_STORY_REACTION', peerKey: 'user_111', storyId: 3, emoticon: null });
    expect(entryByKey(cleared.stories, 'user_111')!.stories[0].sentReaction).toBeUndefined();
  });

  test('UPDATE_MESSAGE_PHOTO with story key writes the size url into the story photo', () => {
    const entries = storiesFromAllStories({
      _: 'stories.allStories',
      peer_stories: [{
        _: 'peerStories',
        peer: { _: 'peerUser', user_id: 111 },
        stories: [{
          _: 'storyItem',
          id: 7,
          date: 700,
          media: { _: 'messageMediaPhoto', photo: { id: 'p1', sizes: [{ type: 'x' }] } },
        }],
      }],
      users: [{ id: 111, first_name: 'Anna' }],
      chats: [],
    }, '');
    let state = reducer(defaultState(), { type: 'SET_STORIES', stories: entries });
    state = reducer(state, { type: 'UPDATE_MESSAGE_PHOTO', messageId: 'story:user_111:7', sizeType: 'x', url: 'blob:story-photo' });
    const anna = entryByKey(state.stories, 'user_111')!;
    expect(anna.stories[0].media.photo.sizes[0].url).toBe('blob:story-photo');
  });

  test('UPDATE_STORY_ITEM replaces the matching item only', () => {
    const fresh = {
      id: 3,
      date: 300,
      caption: 'fresh',
      media: { _: 'messageMediaPhoto', photo: { id: 'p1', sizes: [{ type: 'x' }] } },
      out: false,
      pinned: false,
      closeFriends: false,
    };
    const state = reducer(baseState(), { type: 'UPDATE_STORY_ITEM', peerKey: 'user_111', storyId: 3, item: fresh as any });
    const anna = entryByKey(state.stories, 'user_111')!;
    expect(anna.stories[0].caption).toBe('fresh');
    expect(anna.stories[1].id).toBe(7);
  });

  test('UPDATE_STORY_ITEM inserts a new item into an existing entry', () => {
    const fresh = {
      id: 9,
      date: 900,
      media: { _: 'messageMediaPhoto', photo: { id: 'p9', sizes: [] } },
      out: false,
      pinned: false,
      closeFriends: false,
    };
    const state = reducer(baseState(), { type: 'UPDATE_STORY_ITEM', peerKey: 'user_111', storyId: 9, item: fresh as any });
    const anna = entryByKey(state.stories, 'user_111')!;
    expect(anna.stories.map((s) => s.id)).toEqual([3, 7, 9]);
  });

  test('UPDATE_STORY_ITEM creates an entry for a new peer', () => {
    const fresh = {
      id: 5,
      date: 500,
      media: { _: 'messageMediaPhoto', photo: { id: 'p5', sizes: [] } },
      out: false,
      pinned: false,
      closeFriends: false,
    };
    const peer = { type: 'user', id: '555', firstName: 'New' } as any;
    const state = reducer(baseState(), { type: 'UPDATE_STORY_ITEM', peerKey: 'user_555', storyId: 5, item: fresh as any, peer, mine: false });
    const created = entryByKey(state.stories, 'user_555')!;
    expect(created.peer.firstName).toBe('New');
    expect(created.stories.map((s) => s.id)).toEqual([5]);
    expect(state.stories[state.stories.length - 1].peer.id).toBe('555');
  });

  test('UPDATE_STORY_ITEM with null item deletes the story and drops an empty entry', () => {
    const state = reducer(baseState(), { type: 'UPDATE_STORY_ITEM', peerKey: 'user_111', storyId: 3, item: null });
    expect(entryByKey(state.stories, 'user_111')!.stories.map((s) => s.id)).toEqual([7]);
    const emptied = reducer(state, { type: 'UPDATE_STORY_ITEM', peerKey: 'user_111', storyId: 7, item: null });
    expect(entryByKey(emptied.stories, 'user_111')).toBeNull();
  });

  test('UPDATE_MESSAGE_PHOTO_FAILED with story key marks the story photo failed', () => {
    const state = reducer(baseState(), { type: 'UPDATE_MESSAGE_PHOTO_FAILED', messageId: 'story:user_111:3', sizeType: 'x', photoId: 'p1' });
    const anna = entryByKey(state.stories, 'user_111')!;
    expect(anna.stories[0].media.photo.failed).toBe(true);
  });

  test('UPDATE_MESSAGE_DOCUMENT_THUMB with story key writes the thumb url into the story document', () => {
    const entries = [{
      peer: { type: 'user', id: '111', firstName: 'Anna' },
      maxReadId: 0,
      mine: false,
      stories: [{
        id: 7,
        date: 700,
        out: false,
        pinned: false,
        closeFriends: false,
        media: { _: 'messageMediaDocument', document: { id: 'd1', mime_type: 'video/mp4', video_thumbs: [{ type: 'v', w: 320, h: 180 }] } },
      }],
    }];
    let state = reducer(defaultState(), { type: 'SET_STORIES', stories: entries as any });
    state = reducer(state, { type: 'UPDATE_MESSAGE_DOCUMENT_THUMB', messageId: 'story:user_111:7', thumbType: 'v', url: 'blob:story-thumb' });
    const anna = entryByKey(state.stories, 'user_111')!;
    expect(anna.stories[0].media.document.video_thumbs[0].url).toBe('blob:story-thumb');
  });

  test('LOGOUT clears stories and viewer', () => {
    const opened = reducer(baseState(), { type: 'SET_STORY_VIEWER', viewer: { peerKey: 'user_111', index: 0 } });
    const loggedOut = reducer(opened, { type: 'LOGOUT' });
    expect(loggedOut.stories).toEqual([]);
    expect(loggedOut.storyViewer).toBeNull();
  });
});

describe('live stories', () => {
  test('a live skipped item is kept and marks the peer as live', () => {
    const raw = {
      _: 'stories.allStories',
      peer_stories: [
        {
          _: 'peerStories',
          peer: { _: 'peerUser', user_id: 333 },
          max_read_id: 0,
          stories: [
            { _: 'storyItemSkipped', id: 11, date: 1100, expire_date: 9999, live: true },
            { _: 'storyItemSkipped', id: 12, date: 1200, expire_date: 9999 },
          ],
        },
      ],
      users: [{ id: 333, first_name: 'Live', access_hash: 5 }],
      chats: [],
    };
    const entries = storiesFromAllStories(raw, '');
    expect(entries).toHaveLength(1);
    expect(entries[0].live).toBe(true);
    expect(entries[0].stories.map((item) => item.id)).toEqual([11]);
    expect(entries[0].stories[0].live).toBe(true);
  });
});
