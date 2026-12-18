import { h } from '@ton-ai/atom/jsx-runtime';
import { memo, type ComponentType } from '@ton-ai/atom';
import { useEffect, useState } from '@ton-ai/atom/hooks';
import type { AppState } from '../types.js';
import type { Dispatch } from '../state.js';
import { SendInput } from './send-input.js';
import { EmojiPicker } from './emoji-picker.js';
import { t, S } from '@ton-ai/gram-lang';

function ChatInputView({ state, dispatch }: { state: AppState; dispatch: Dispatch }) {
  const peer = state.selectedPeer;
  const hidden = !peer || peer.id === '_debug_' || peer.id === '_settings_';
  const placeholder = state.selectedTopic?.kind === 'comments' ? t(S.MESSAGE_COMMENT_PLACEHOLDER) : t(S.CHAT_PLACEHOLDER);

  return (
    <div class={`tgui-chat-input-area${hidden ? ' tgui-chat-input-hidden' : ''}`}>
      <SendInput
        dispatch={dispatch}
        documentUrls={(state.documentUrls || {}) as Record<string, string>}
        placeholder={placeholder}
        onEmojiToggle={() => dispatch({ type: 'SET_EMOJI_PICKER', v: !state.showEmojiPicker })}
      />
      {state.showEmojiPicker ? <EmojiPicker dispatch={dispatch} documentUrls={(state.documentUrls || {}) as Record<string, string>} documentSources={state.documentSources} onClose={() => dispatch({ type: 'SET_EMOJI_PICKER', v: false })} /> : null}
    </div>
  );
}

export const ChatInput = memo(ChatInputView as ComponentType, (a, b) =>
  a.dispatch === b.dispatch &&
  a.state.selectedPeer === b.state.selectedPeer &&
  a.state.selectedTopic === b.state.selectedTopic &&
  a.state.showEmojiPicker === b.state.showEmojiPicker &&
  a.state.documentUrls === b.state.documentUrls &&
  a.state.documentSources === b.state.documentSources &&
  a.state.messageFontSize === b.state.messageFontSize &&
  a.state.langCode === b.state.langCode,
);
