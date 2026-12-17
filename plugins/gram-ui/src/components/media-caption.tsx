import { h, Fragment } from '@ton-ai/atom/jsx-runtime';
import { EmojiText } from './emoji-text.js';
import { MessageMeta } from './message-shell.js';

export interface MediaCaptionProps {
  text?: string;
  entities?: any;
  documentUrls?: Record<number | string, string>;

  documentSources?: Record<number | string, string>;
  timeStr: string;
  out: boolean;
  status: 'pending' | 'sent' | 'delivered' | 'read';
  views?: number;
}

export function MediaCaption({ text, entities, documentUrls, documentSources, timeStr, out, status, views }: MediaCaptionProps) {
  if (!text) return null;
  return (
    <>
      <div class="MessageBubble__text"><EmojiText text={text} entities={entities} documentUrls={documentUrls || {}} documentSources={documentSources} /></div>
      <MessageMeta time={timeStr} out={out} status={status} views={views} />
    </>
  );
}
