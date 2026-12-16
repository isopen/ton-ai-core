import { h } from '@ton-ai/atom/jsx-runtime';
import { useRef, useState } from '@ton-ai/atom/hooks';
import { t, tpl, S } from '@ton-ai/gram-lang';
import { Avatar } from '../primitives/avatar.js';
import { PreviewStrip } from '../primitives/preview-strip.js';
import type { AppState } from '../types.js';
import type { Dispatch } from '../state.js';
import { buildPeerBlurThumb, getInitials, getPeerName, peerKeyOf } from '../utils.js';
import { firstUnseenIndex, isEntryUnseen, storyKey, storyMediaKind, storyPhotoUrl } from './stories-utils.js';
import { requestPhoto, warmStoryStreamUrl } from './media-source.js';

const warmedRailStreams = new Set<string>();

function IconPlus() {
  return (
    <svg class="icon" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
  );
}

function IconChevronUp() {
  return (
    <svg class="icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M6 14.5l6-6 6 6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
    </svg>
  );
}

export function StoriesRail({ state, dispatch, storyVideoStreamUrl, sendStory }: { state: AppState; dispatch: Dispatch; storyVideoStreamUrl?: (media: any, key: string, candidateIndex?: number) => string | null; sendStory?: (file: File) => Promise<void> }) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [expanded, setExpanded] = useState(false);
  const visibleStories = state.stories
    .filter((entry) => !entry.hidden)
    .sort((a, b) => Number(!!b.mine) - Number(!!a.mine));
  if (state.sidebarCollapsed || visibleStories.length === 0) return null;
  const storyCount = visibleStories.reduce((sum, entry) => sum + entry.stories.length, 0);
  const countLabel = tpl(S.STORIES_COUNT, { count: storyCount });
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
  const avatarData = (entry: (typeof visibleStories)[number]) => {
    const key = peerKeyOf(entry.peer);
    return {
      key,
      color: entry.peer.avatarUrl ? 'transparent' : (entry.peer.type === 'user' ? '#1a4d8c' : '#2d5a27'),
      blurUrl: entry.peer.blurUrl || (entry.peer.photo ? buildPeerBlurThumb(entry.peer.photo) : undefined),
    };
  };
  const onCreateStory = async (e: any) => {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file || !sendStory) return;
    try {
      await sendStory(file);
    } catch {}
  };
  if (!expanded) {
    const compactEntries = visibleStories.slice(0, 3);
    return (
      <div class="StoriesRail StoriesRail_collapsed" role="region" aria-label={t(S.STORIES_LABEL)}>
        <button
          type="button"
          class="StoriesRail__compact"
          aria-expanded="false"
          aria-label={countLabel}
          onClick={() => setExpanded(true)}
        >
          <span class="StoriesRail__compactAvatars" aria-hidden="true">
            {compactEntries.map((entry, index) => {
              const { key, color, blurUrl } = avatarData(entry);
              const unseen = isEntryUnseen(entry);
              const closeFriends = entry.stories.some((item) => item.closeFriends);
              const ringCls = 'StoriesRail__compactRing'
                + (unseen ? (closeFriends ? ' StoriesRail__compactRing_close' : ' StoriesRail__compactRing_unseen') : '');
              return (
                <span class={ringCls} key={key} style={`z-index:${compactEntries.length - index}`}>
                  <Avatar
                    url={entry.peer.avatarUrl || ''}
                    blurUrl={blurUrl}
                    initial={getInitials(entry.peer)}
                    color={color}
                    size="small"
                    source={state.avatarSources?.[key]}
                  />
                </span>
              );
            })}
          </span>
          <span class="StoriesRail__compactLabel">{countLabel}</span>
        </button>
      </div>
    );
  }
  return (
    <div class="StoriesRail StoriesRail_expanded" role="region" aria-label={t(S.STORIES_LABEL)}>
      <div class="StoriesRail__header">
        <span class="StoriesRail__title">{countLabel}</span>
        <button
          type="button"
          class="StoriesRail__collapse"
          aria-label={t(S.STORIES_COLLAPSE)}
          title={t(S.STORIES_COLLAPSE)}
          onClick={() => setExpanded(false)}
        >
          <IconChevronUp />
        </button>
      </div>
      <PreviewStrip as="ul" className="StoriesRail__list" tabIndex={0} scrollbar>
        {visibleStories.map((entry) => {
          const { key, color, blurUrl } = avatarData(entry);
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
                  {entry.live ? <span class="StoriesRail__live">{t(S.STORY_LIVE)}</span> : null}
                  {loading ? <span class="StoriesRail__spinner" aria-hidden="true" /> : null}
                </span>
                <span class="StoriesRail__name">{name}</span>
              </button>
              {entry.mine && sendStory ? (
                <button type="button" class="StoriesRail__add" aria-label={t(S.STORY_ADD)} onClick={() => fileInputRef.current?.click()}>
                  <IconPlus />
                </button>
              ) : null}
            </li>
          );
        })}
      </PreviewStrip>
      {sendStory ? (
        <input ref={fileInputRef} class="StoriesRail__file" type="file" accept="image/*,video/*" onChange={onCreateStory} />
      ) : null}
    </div>
  );
}
