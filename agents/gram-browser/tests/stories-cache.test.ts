/**
 * @jest-environment jsdom
 */
import { pruneExpiredStories, scrubStoriesSnapshot } from '../src/app/gram-utils';

function entry(overrides: Record<string, any> = {}): any {
  return {
    peer: { type: 'user', id: '111', firstName: 'Anna', avatarUrl: 'blob:avatar', photo: { photo_id: 'p1' } },
    maxReadId: 0,
    mine: false,
    stories: [
      {
        id: 3,
        date: 300,
        expireDate: 2000,
        caption: 'cap',
        entities: [{ _: 'messageEntityTextUrl', offset: 0, length: 3, url: 'https://example.com' }],
        media: {
          _: 'messageMediaPhoto',
          photo: { id: 'p1', sizes: [{ type: 'x', url: 'blob:photo' }, { type: 'm', w: 320, h: 480 }] },
        },
      },
    ],
    ...overrides,
  };
}

describe('stories snapshot cache', () => {
  test('expired stories and entries are pruned by expireDate', () => {
    const live = entry();
    const mixed = entry({ stories: [{ ...entry().stories[0], id: 4, expireDate: 500 }, { ...entry().stories[0], id: 8, expireDate: 2000 }] });
    const gone = entry({ stories: [{ ...entry().stories[0], id: 5, expireDate: 500 }] });
    const noExpiry = entry({ stories: [{ ...entry().stories[0], id: 6, expireDate: undefined }] });
    const result = pruneExpiredStories([live, mixed, gone, noExpiry], 1000);
    expect(result.length).toBe(3);
    expect(result[0].stories.map((s) => s.id)).toEqual([3]);
    expect(result[1].stories.map((s) => s.id)).toEqual([8]);
    expect(result[2].stories.map((s) => s.id)).toEqual([6]);
  });

  test('an entry whose stories all expired is dropped', () => {
    const gone = entry({ stories: [{ ...entry().stories[0], expireDate: 10 }] });
    expect(pruneExpiredStories([gone], 1000)).toEqual([]);
  });

  test('snapshot scrubbing drops media urls and avatar urls but keeps ids and entities', () => {
    const source = entry({
      stories: [{
        ...entry().stories[0],
        media: {
          _: 'messageMediaDocument',
          document: {
            id: 'd1',
            mime_type: 'video/mp4',
            thumbs: [{ type: 'w', url: 'blob:thumb' }],
            video_thumbs: [{ type: 'v', url: 'blob:vthumb' }],
          },
        },
      }],
    });
    const [scrubbed] = scrubStoriesSnapshot([source]);
    expect(scrubbed.peer.avatarUrl).toBeUndefined();
    expect(scrubbed.peer.photo).toEqual({ photo_id: 'p1' });
    expect(scrubbed.stories[0].id).toBe(3);
    expect(scrubbed.stories[0].caption).toBe('cap');
    expect(scrubbed.stories[0].entities).toEqual(source.stories[0].entities);
    expect(scrubbed.stories[0].media.document.id).toBe('d1');
    expect(scrubbed.stories[0].media.document.thumbs[0].url).toBeUndefined();
    expect(scrubbed.stories[0].media.document.video_thumbs[0].url).toBeUndefined();
    expect(source.stories[0].media.document.thumbs[0].url).toBe('blob:thumb');
  });

  test('photo size urls are scrubbed while dimensions stay', () => {
    const [scrubbed] = scrubStoriesSnapshot([entry()]);
    expect(scrubbed.stories[0].media.photo.sizes).toEqual([{ type: 'x' }, { type: 'm', w: 320, h: 480 }]);
  });
});
