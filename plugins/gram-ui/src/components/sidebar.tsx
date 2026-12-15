import { h, Fragment } from '@ton-ai/atom/jsx-runtime';
import { memo, type ComponentType } from '@ton-ai/atom';
import { useEffect, useCallback, useRef } from '@ton-ai/atom/hooks';
import { CustomScrollbar } from '../primitives/custom-scrollbar.js';
import { Spinner } from '../primitives/spinner.js';
import { DialogItem } from './dialog-item.js';
import { StoriesRail } from './stories-rail.js';
import { dialogStoryInfo } from './stories-utils.js';
import { ConnectionIndicator } from './connection-indicator.js';
import { ActionMenu } from './action-menu.js';
import { ensureEmojiStickers } from './emoji-store.js';
import type { AppState } from '../types.js';
import type { Dispatch } from '../state.js';

function SidebarView({ state, dispatch, storyVideoStreamUrl, sendStory }: { state: AppState; dispatch: Dispatch; storyVideoStreamUrl?: (media: any, key: string, candidateIndex?: number) => string | null; sendStory?: (file: File) => Promise<void> }) {
  const collapsed = state.sidebarCollapsed;

  useEffect(() => {
    ensureEmojiStickers();
  }, []);

  const onBackdropClick = useCallback(() => dispatch({ type: 'SET_SIDEBAR_COLLAPSED', v: true }), [dispatch]);

  const clickCache = useRef(new Map<string, () => void>());
  const getDialogClick = (peer: AppState['dialogs'][number]['peer']) => {
    const key = `${peer.type}_${peer.id}`;
    let fn = clickCache.current.get(key);
    if (!fn) {
      fn = () => {
        dispatch({ type: 'SET_ACTIVE_SKILL', id: null });
        dispatch({ type: 'SET_SELECTED_PEER', peer });
        if (window.innerWidth <= 768) dispatch({ type: 'SET_SIDEBAR_COLLAPSED', v: true });
      };
      clickCache.current.set(key, fn);
    }
    return fn;
  };

  return (
    <>
      <div class={`tgui-sidebar-backdrop${collapsed ? '' : ' tgui-sidebar-backdrop--visible'}`}
        onClick={onBackdropClick}
      />
      <div class={`tgui-sidebar ${collapsed ? 'tgui-sidebar-collapsed' : 'tgui-sidebar-expanded'}`}>
        <div class={`tgui-sidebar-header ${collapsed ? 'tgui-sidebar-header-collapsed' : 'tgui-sidebar-header-expanded'}`}>
          {!collapsed ? <ConnectionIndicator status={state.connectionStatus} /> : null}
          <div class="tgui-sidebar-header-actions">
            <ActionMenu />
          </div>
        </div>
        <StoriesRail state={state} dispatch={dispatch} storyVideoStreamUrl={storyVideoStreamUrl} sendStory={sendStory} />
        <CustomScrollbar className="tgui-sidebar-list">
          {state.dialogs.length === 0
            ? <div class="tgui-sidebar-loader"><Spinner /></div>
            : state.dialogs.length > 0
              ? state.dialogs.map(d => {
                const storyInfo = dialogStoryInfo(state.stories, d.peer);
                return (
                  <DialogItem
                    d={d}
                    selected={state.selectedPeer?.id === d.peer.id && state.selectedPeer?.type === d.peer.type}
                    collapsed={collapsed}
                    key={`${d.peer.type}_${d.peer.id}`}
                    typingText={state.selectedPeer?.id === d.peer.id && state.selectedPeer?.type === d.peer.type ? '' : (state.typingByPeer[`${d.peer.type}_${d.peer.id}`] || '')}
                    selfUserId={state.selfUserId}
                    avatarSource={state.avatarSources?.[`${d.peer.type}_${d.peer.id}`]}
                    documentUrls={state.documentUrls as Record<string, string>}
                    documentSources={state.documentSources}
                    onClick={getDialogClick(d.peer)}
                    onAvatarClick={storyInfo ? () => {
                      dispatch({ type: 'SET_STORY_VIEWER', viewer: storyInfo.viewer });
                      if (window.innerWidth <= 768) dispatch({ type: 'SET_SIDEBAR_COLLAPSED', v: true });
                    } : undefined}
                    storyRing={storyInfo?.ring}
                  />
                );
              })
              : null
          }

        </CustomScrollbar>
      </div>
    </>
  );
}

export const Sidebar = memo(SidebarView as ComponentType, (a, b) =>
  a.dispatch === b.dispatch &&
  a.storyVideoStreamUrl === b.storyVideoStreamUrl &&
  a.sendStory === b.sendStory &&
  a.state.sidebarCollapsed === b.state.sidebarCollapsed &&
  a.state.connectionStatus === b.state.connectionStatus &&
  a.state.dialogs === b.state.dialogs &&
  a.state.stories === b.state.stories &&
  a.state.storyViewer === b.state.storyViewer &&
  a.state.storyMediaPending === b.state.storyMediaPending &&
  a.state.selectedPeer === b.state.selectedPeer &&
  a.state.typingByPeer === b.state.typingByPeer &&
  a.state.selfUserId === b.state.selfUserId &&
  a.state.avatarSources === b.state.avatarSources &&
  a.state.documentUrls === b.state.documentUrls &&
  a.state.documentSources === b.state.documentSources &&
  a.state.langCode === b.state.langCode &&
  a.state.activeSkill === b.state.activeSkill &&
  a.state.pluginSkills === b.state.pluginSkills,
);
