import { h } from '@ton-ai/atom/jsx-runtime';
import { t, S } from '@ton-ai/gram-lang';
import { Avatar } from '../primitives/avatar.js';
import { CustomScrollbar } from '../primitives/custom-scrollbar.js';
import type { AppState } from '../types.js';
import type { Dispatch } from '../state.js';
import { buildPeerBlurThumb, getInitials, getPeerName, peerKeyOf } from '../utils.js';
import { firstUnseenIndex, isEntryUnseen, storyKey, storyMediaKind, storyPhotoUrl } from './stories-utils.js';
import { requestPhoto, warmStoryStreamUrl } from './media-source.js';

const warmedRailStreams = new Set<string>();

export function StoriesRail({ state, dispatch, storyVideoStreamUrl }: { state: AppState; dispatch: Dispatch; storyVideoStreamUrl?: (media: any, key: string, candidateIndex?: number) => string | null }) {
  const visibleStories = state.stories.filter((entry) => !entry.hidden);
  if (state.sidebarCollapsed || visibleStories.length === 0) return null;
  const onWheel = (e: any) => {
    const el = e.currentTarget as HTMLElement | null;
    if (!el) return;
    const deltaX = typeof e.deltaX === 'number' ? e.deltaX : 0;
    const deltaY = typeof e.deltaY === 'number' ? e.deltaY : 0;
    if (Math.abs(deltaY) <= Math.abs(deltaX)) return;
    const maxScroll = el.scrollWidth - el.clientWidth;
    if (maxScroll <= 0) return;
    const factor = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientWidth || 300 : 1;
    const nextScroll = Math.max(0, Math.min(maxScroll, el.scrollLeft + deltaY * factor));
    if (nextScroll === el.scrollLeft) return;
    e.preventDefault?.();
    el.scrollLeft = nextScroll;
  };
  const prefetchFirstStory = (key: string, entry: (typeof visibleStories)[number]) => {
    const item = entry.stories[firstUnseenIndex(entry)];
    if (!item) return;
    const itemKey = storyKey(key, item.id);
    const kind = storyMediaKind(item);
    if (kind === 'photo') {
      const photo = item.media?.photo;
      if (!photo || photo.failed === true || storyPhotoUrl(photo)) return;
      requestPhoto(photo, itemKey, { largest: true, ctx: 'story', tag: 'Story', priority: 16 });
      return;
    }
    if (kind === 'video' && storyVideoStreamUrl) {
      const stream = storyVideoStreamUrl(item.media, itemKey) || '';
      if (stream) warmStoryStreamUrl(stream, warmedRailStreams);
    }
  };
  return (
    <div class="StoriesRail" role="region" aria-label={t(S.STORIES_LABEL)}>
      <CustomScrollbar horizontal style={{ flex: '0 0 auto' }} onWheel={onWheel}>
        <ul class="StoriesRail__list" tabindex={0}>
          {visibleStories.map((entry) => {
            const key = peerKeyOf(entry.peer);
            const unseen = isEntryUnseen(entry);
            const closeFriends = entry.stories.some((item) => item.closeFriends);
            let loading = false;
            if (state.storyViewer && state.storyViewer.peerKey === key) {
              const current = entry.stories[state.storyViewer.index];
              if (current) {
                const currentKind = storyMediaKind(current);
                if (currentKind === 'photo') loading = !storyPhotoUrl(current.media?.photo) && current.media?.photo?.failed !== true;
                else if (currentKind === 'video') loading = state.storyMediaPending[storyKey(key, current.id)] === true;
              }
            }
            const ringCls = 'StoriesRail__ring'
              + (unseen ? (closeFriends ? ' StoriesRail__ring_close' : ' StoriesRail__ring_unseen') : '')
              + (loading ? ' StoriesRail__ring_loading' : '');
            const name = entry.mine ? t(S.STORY_MY) : getPeerName(entry.peer, state.selfUserId);
            const color = entry.peer.avatarUrl ? 'transparent' : (entry.peer.type === 'user' ? '#1a4d8c' : '#2d5a27');
            const blurUrl = entry.peer.blurUrl || (entry.peer.photo ? buildPeerBlurThumb(entry.peer.photo) : undefined);
            return (
              <li class="StoriesRail__item" key={key}>
                <button
                  type="button"
                  class="StoriesRail__button"
                  data-story-peer={key}
                  aria-label={entry.mine ? `${t(S.STORY_MY)}, ${getPeerName(entry.peer, state.selfUserId)}` : `${name}, ${t(S.STORIES_LABEL)}`}
                  onMouseEnter={() => prefetchFirstStory(key, entry)}
                  onFocus={() => prefetchFirstStory(key, entry)}
                  onClick={() => dispatch({ type: 'SET_STORY_VIEWER', viewer: { peerKey: key, index: firstUnseenIndex(entry) } })}
                >
                  <span class={ringCls}>
                    <Avatar url={entry.peer.avatarUrl || ''} blurUrl={blurUrl} initial={getInitials(entry.peer)} color={color} size="large" source={state.avatarSources?.[key]} />
                    {loading ? <span class="StoriesRail__spinner" aria-hidden="true" /> : null}
                  </span>
                  <span class="StoriesRail__name">{name}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </CustomScrollbar>
    </div>
  );
}
