import { h, Fragment } from '@ton-ai/atom/jsx-runtime';
import { hasTmd } from '@ton-ai/tmd';
import type { ImageSpec } from '../types.js';
import { ButtonNotice, type ButtonNoticeData } from './button-notice.js';
import { InlineKeyboard, normalizeReplyMarkup, type KbButton } from './inline-keyboard.js';
import { RichMessageView } from './rich-message.js';
import { TmdView, hasFormattingEntities } from './tmd-view.js';
import { EmojiText } from './emoji-text.js';
import { matchEmojiRuns } from './emoji-store.js';
import { useContentFeatures, useEmojiMode } from '../content-config.js';
import { MessageFooter } from './message-footer.js';
import { MessageMeta, messageBubbleClass, type MessageDeliveryStatus } from './message-shell.js';
import type { MessageReaction as ReactionEntry } from '../types.js';

function isEmojiOnly(text: string): boolean {
  if (!text) return false;
  const runs = matchEmojiRuns(text);
  if (runs.length === 0) return false;
  let pos = 0;
  for (const r of runs) {
    if (r.start > pos && /\S/.test(text.slice(pos, r.start))) return false;
    pos = r.end;
  }
  return !/\S/.test(text.slice(pos));
}

export function useTextBubbleMode(text: string, richMessage: any, entities?: any[]) {
  const features = useContentFeatures();
  const emojiMode = useEmojiMode();
  const isRich = !!richMessage;
  const isTmd = !isRich && features.markdown !== false && (hasTmd(text) || hasFormattingEntities(entities));
  const emojiOnly = emojiMode.enabled && isEmojiOnly(text) && !isTmd;
  return { features, emojiMode, isRich, isTmd, emojiOnly };
}

export interface TextMessageBodyProps {
  text: string;
  time: string;
  out: boolean;
  status: MessageDeliveryStatus;
  entities?: any[];
  documentUrls?: Record<number, string>;
  documentSources?: Record<number | string, string>;
  messageId?: number | string;
  replyMarkup?: any;
  richMessage?: any;
  richDocumentUrls?: Record<number | string, string>;
  documentProgress?: Record<number | string, number>;
  media?: any;
  inactiveButtons?: Record<string, true>;
  buttonNotice?: ButtonNoticeData | null;
  onKbButton?: (button: KbButton, messageId: number | string, e?: any) => void;
  onRichButton?: (data: string, messageId: number | string, e?: any) => void;
  onOpenPhoto?: (image: ImageSpec, index: number) => void;
  views?: number;
  footer?: any;
}

export function TextMessageBody(props: TextMessageBodyProps) {
  const {
    text,
    time,
    out,
    status,
    entities,
    documentUrls,
    documentSources,
    messageId,
    replyMarkup,
    richMessage,
    richDocumentUrls,
    documentProgress,
    media,
    inactiveButtons,
    buttonNotice,
    onKbButton,
    onRichButton,
    onOpenPhoto,
    views,
    footer,
  } = props;
  const { isTmd } = useTextBubbleMode(text, richMessage, entities);
  return (
    <>
      <div class="MessageBubble__text">
        {richMessage
          ? <RichMessageView
              richMessage={richMessage}
              messageId={messageId ?? ''}
              documentUrls={richDocumentUrls || documentUrls || {}}
              documentSources={documentSources}
              documentProgress={documentProgress}
              inactiveButtons={inactiveButtons}
              onButton={(data: string, e?: any) => onRichButton?.(data, messageId ?? '', e)}
              onOpenPhoto={onOpenPhoto} />
          : isTmd
            ? <TmdView text={text} foreignEntities={entities} documentUrls={documentUrls || {}} documentSources={documentSources} inactiveButtons={inactiveButtons} time={time} status={status} out={out} messageId={messageId ?? ''} onOpenPhoto={onOpenPhoto} views={views} footer={footer} />
            : <EmojiText text={text} entities={entities} documentUrls={documentUrls || {}} documentSources={documentSources} />}
      </div>
      {media ? <div class="MessageBubble__media">{media}</div> : null}
      {buttonNotice ? <ButtonNotice notice={buttonNotice} /> : null}
      <InlineKeyboard
        rows={normalizeReplyMarkup(replyMarkup)}
        documentUrls={richDocumentUrls || documentUrls || {}}
        documentSources={documentSources}
        inactiveButtons={inactiveButtons}
        messageId={messageId ?? ''}
        onButton={(b, e) => onKbButton?.(b, messageId ?? '', e)}
      />
      {isTmd ? null : <MessageMeta time={time} out={out} status={status} views={views} />}
    </>
  );
}

interface MessageBubbleProps {
  text: string;
  time: string;
  out: boolean;
  status: 'pending' | 'sent' | 'delivered' | 'read';
  sameSenderPrev?: boolean;
  sameSenderNext?: boolean;
  className?: string;
  entities?: any[];
  documentUrls?: Record<number, string>;
  documentSources?: Record<number | string, string>;
  reactions?: ReactionEntry[];
  onReact?: (emoji: string) => void;
  reactionUrls?: Record<string, string>;
  messageId?: number | string;
  replyMarkup?: any;
  richMessage?: any;
  richDocumentUrls?: Record<number | string, string>;
  documentProgress?: Record<number | string, number>;

  media?: any;
  inactiveButtons?: Record<string, true>;
  buttonNotice?: ButtonNoticeData | null;
  onKbButton?: (button: KbButton, messageId: number | string, e?: any) => void;

  onRichButton?: (data: string, messageId: number | string, e?: any) => void;
  onOpenPhoto?: (image: ImageSpec, index: number) => void;
  views?: number;
}

export function MessageBubble(props: MessageBubbleProps) {
  const {
    text,
    time,
    out,
    status,
    sameSenderPrev = false,
    sameSenderNext = false,
    className = '',
    reactions,
    onReact,
    reactionUrls,
    messageId,
    documentSources,
    views,
    ...bodyProps
  } = props;
  const { features, isRich, isTmd, emojiOnly } = useTextBubbleMode(text, props.richMessage, props.entities);
  const cls = messageBubbleClass({
    base: 'MessageBubble',
    modifiers: [
      isRich ? 'MessageBubble_rich' : '',
      isTmd ? 'MessageBubble_tmd' : '',
      emojiOnly ? 'MessageBubble_emojiOnly' : '',
      className,
    ],
    out,
    sameSenderPrev,
    sameSenderNext,
  });
  return (
    <div class={cls}>
      <TextMessageBody
        {...bodyProps}
        text={text}
        time={time}
        out={out}
        status={status}
        messageId={messageId}
        documentSources={documentSources}
        views={views}
      />
      {reactions && onReact && features.reactions !== false ? (
        <MessageFooter
          messageId={messageId ?? ''}
          interactions={{
            reactions,
            reactionUrls: reactionUrls || {},
            documentSources,
            onReact: (emoji: string) => onReact(emoji),
          }}
        />
      ) : null}
    </div>
  );
}
