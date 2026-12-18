import { h } from '@ton-ai/atom/jsx-runtime';
import { getLogger, isEnabled } from '@ton-ai/gram-debug';
import type { ImageSpec, MessageReaction } from '../types.js';
import type { ButtonNoticeData } from './button-notice.js';
import type { KbButton } from './inline-keyboard.js';
import type { MediaViewerItem } from './media-viewer.js';
import { MessageShell, type MessageDeliveryStatus, type MessageInteractions, type MessageReactionConfig, type MessageCommentsConfig, type MessageShellLayout } from './message-shell.js';
import { MessageFooter } from './message-footer.js';
import { effectiveOut, fwdFromLabel, isGiftMessage, msgStatus, resolveMessageContent, type MessageContentDescriptor } from './message-model.js';
import { formatMessageTime, senderColor, getMediaType, buildDocumentThumb, isInactiveButtonData, buttonBubbleRel } from '../utils.js';
import { buildImageSpec } from './photo-spec.js';
import { TextMessageBody, useTextBubbleMode } from './message-bubble.js';
import { GiftCard } from './gift-card.js';
import { GiftBubble } from './gift-bubble.js';
import { StickerBubble } from './sticker-bubble.js';
import { DiceContent } from './dice-bubble.js';
import { PollBody, pollBubbleStyle } from './poll-bubble.js';
import { PhotoContent, photoBubbleWidth } from './photo-bubble.js';
import { MediaPlayerBody, mediaPlayerBubbleStyle } from './media-player.js';
import { VideoMessageBody, videoMessageBubbleStyle } from './video-message.js';
import { VoiceBubbleBody } from './voice-bubble.js';
import { GeoContent } from './geo-bubble.js';
import { WebPageBubble } from './link-preview.js';
import { LocalMediaContent } from './local-media-bubble.js';
import { MediaCollage, type MediaCollageItem } from './media-collage.js';

const kbLog = getLogger('gram-ui:kb');
const fallbackLog = getLogger('gram-ui:fallback');
const giftLog = getLogger('gram-ui:gift');

const loggedMsgTypes = new Set<string>();

function handleKbButton(button: { kind: 'callback' | 'url' | 'plain' | 'disabled'; text?: string; data?: string; url?: string }, messageId: number | string, e?: any) {
  kbLog.info('[onKbButton] click msg=' + messageId + ' kind=' + button.kind + ' data=' + String(button.data).slice(0, 60));
  if (button.kind === 'disabled') {
    kbLog.info('[onKbButton] protocol-disabled skipped msg=' + messageId);
    return;
  }
  if (button.kind === 'url' && button.url) {
    window.open(button.url, '_blank', 'noopener');
    return;
  }
  if (button.kind === 'callback' && button.data) {
    if (isInactiveButtonData(button.data)) {
      kbLog.info('[onKbButton] inactive noop skipped msg=' + messageId);
      return;
    }
    kbLog.info('[onKbButton] dispatch tg-bot-callback msg=' + messageId + ' data=' + String(button.data).slice(0, 60));
    window.dispatchEvent(new CustomEvent('tg-bot-callback', { detail: { messageId, data: button.data, text: button.text, rel: buttonBubbleRel(e) } }));
    return;
  }
  kbLog.warn('[onKbButton] ignored kind=' + button.kind + ' msg=' + messageId + ' hasData=' + !!button.data);
}

export interface MessageViewData {
  documentUrl?: string;
  progress?: number;
  documentSource?: string;
  photoSource?: string;
  photoSources?: Record<number, string>;
  emojiUrls: Record<number, string>;
  documentSources?: Record<number | string, string>;
  richProgress?: Record<number | string, number>;
  inactiveButtons?: Record<string, true>;
  buttonNotice?: ButtonNoticeData | null;
  rowUrls: Record<number, string>;
  rowProgress: Record<number, number>;
  rowSources: Record<number, string>;
  reactionUrls: Record<string, string>;
}

export interface MessageViewHandlers {
  onKbButton: (button: KbButton, messageId: number | string, e?: any) => void;
  onRichButton: (data: string, messageId: number | string, e?: any) => void;
  onReact?: (emoji: string, adding: boolean) => void;
  onOpenPhoto?: (image: ImageSpec, index: number) => void;
  onOpenViewer?: (item: MediaViewerItem) => void;
  onOpenPeer?: (peer: any) => void;
  onOpenAlbum?: (items: MediaViewerItem[], index: number) => void;
}

export interface MessageRenderContext {
  layout: MessageShellLayout;
  footer: any;
  interactions: MessageInteractions;
  content: MessageContentDescriptor;
  data: MessageViewData;
  handlers: MessageViewHandlers;
  album?: any[];
}

export interface MessageContentRendererProps {
  m: any;
  content: MessageContentDescriptor;
  ctx: MessageRenderContext;
}

export type MessageContentRenderer = (props: MessageContentRendererProps) => any;

export interface MessageViewProps {
  m: any;
  album?: any[];
  sameSenderPrev: boolean;
  sameSenderNext: boolean;
  isGroup: boolean;
  readOutboxMaxId?: number;
  documentUrl?: string;
  progress?: number;
  documentSource?: string;
  photoSource?: string;
  photoSources?: Record<number, string>;
  emojiUrls?: Record<number, string>;
  documentSources?: Record<number | string, string>;
  inactiveButtons?: Record<string, true>;
  buttonNotice?: ButtonNoticeData | null;
  selfPeer?: boolean;
  reactions?: MessageReaction[];
  onOpenPeer?: (peer: any) => void;
  onReact?: (emoji: string, adding: boolean) => void;
  onOpenPhoto?: (image: ImageSpec, index: number) => void;
  onOpenViewer?: (item: MediaViewerItem) => void;
  onOpenAlbum?: (items: MediaViewerItem[], index: number) => void;
  richProgress?: Record<number | string, number>;
  reactionUrls?: Record<string, string>;
  reactionConfig?: MessageReactionConfig;
  comments?: MessageCommentsConfig;
  onOpenComments?: (messageId: number | string) => void;
  avatarUrls?: Record<string, string>;
  footerExtra?: any;
}

function TextMessageRenderer({ m, content, ctx }: MessageContentRendererProps) {
  const text = content.text;
  const { isRich, isTmd, emojiOnly } = useTextBubbleMode(text, m.richMessage, m.entities);
  const modifiers = [
    'MessageBubble_text',
    isRich ? 'MessageBubble_rich' : '',
    isTmd ? 'MessageBubble_tmd' : '',
    emojiOnly ? 'MessageBubble_emojiOnly' : '',
  ].filter(Boolean);
  return (
    <MessageShell
      id={m.id}
      layout={ctx.layout}
      variant="bubble"
      bubble={{ base: 'MessageBubble', modifiers }}
      footer={isTmd ? undefined : ctx.footer}
    >
      <TextMessageBody
        text={text}
        time={ctx.layout.timeStr}
        out={ctx.layout.out}
        status={ctx.layout.status}
        entities={m.entities}
        documentUrls={ctx.data.emojiUrls}
        documentSources={ctx.data.documentSources}
        messageId={m.id}
        replyMarkup={m.replyMarkup}
        richMessage={m.richMessage}
        richDocumentUrls={ctx.data.emojiUrls}
        documentProgress={ctx.data.richProgress}
        inactiveButtons={ctx.data.inactiveButtons}
        buttonNotice={ctx.data.buttonNotice}
        onKbButton={ctx.handlers.onKbButton}
        onRichButton={ctx.handlers.onRichButton}
        onOpenPhoto={ctx.handlers.onOpenPhoto}
        views={ctx.layout.views}
        footer={isTmd ? ctx.footer : undefined}
      />
    </MessageShell>
  );
}

function GiftMessageRenderer({ m, content, ctx }: MessageContentRendererProps) {
  const text = content.text;
  const { isRich, isTmd, emojiOnly } = useTextBubbleMode(text, m.richMessage, m.entities);
  const modifiers = [
    isRich ? 'MessageBubble_rich' : '',
    isTmd ? 'MessageBubble_tmd' : '',
    emojiOnly ? 'MessageBubble_emojiOnly' : '',
    'MessageBubble_gift',
  ].filter(Boolean);
  const fromGiftAction = isGiftMessage(m.action);
  const gift = content.gift;
  return (
    <MessageShell
      id={m.id}
      layout={ctx.layout}
      variant="bubble"
      bubble={{ base: 'MessageBubble', modifiers }}
      hideSender={fromGiftAction}
      hideForward={fromGiftAction}
      footer={isTmd ? undefined : ctx.footer}
    >
      <TextMessageBody
        text={text}
        time={ctx.layout.timeStr}
        out={ctx.layout.out}
        status={ctx.layout.status}
        entities={m.entities}
        documentUrls={ctx.data.emojiUrls}
        documentSources={ctx.data.documentSources}
        messageId={m.id}
        replyMarkup={m.replyMarkup}
        richMessage={m.richMessage}
        richDocumentUrls={ctx.data.emojiUrls}
        documentProgress={ctx.data.richProgress}
        inactiveButtons={ctx.data.inactiveButtons}
        buttonNotice={ctx.data.buttonNotice}
        onKbButton={ctx.handlers.onKbButton}
        onRichButton={ctx.handlers.onRichButton}
        onOpenPhoto={ctx.handlers.onOpenPhoto}
        views={ctx.layout.views}
        footer={isTmd ? ctx.footer : undefined}
        media={<GiftCard m={m} gift={gift} comment={content.giftComment || undefined} documentUrl={ctx.data.documentUrl} documentSource={ctx.data.documentSource} photoSource={ctx.data.photoSource} />}
      />
    </MessageShell>
  );
}

function GiftServiceRenderer({ m, ctx }: MessageContentRendererProps) {
  return (
    <MessageShell id={m.id} layout={ctx.layout} variant="service">
      <GiftBubble m={m} documentUrl={ctx.data.documentUrl} documentProgress={ctx.data.progress} documentSource={ctx.data.documentSource} />
    </MessageShell>
  );
}

function StickerRenderer({ m, ctx }: MessageContentRendererProps) {
  return (
    <MessageShell id={m.id} layout={ctx.layout} variant="bare">
      <StickerBubble
        m={m}
        timeStr={ctx.layout.timeStr}
        out={ctx.layout.out}
        status={ctx.layout.status}
        documentUrls={ctx.data.rowUrls}
        documentProgress={ctx.data.rowProgress}
        documentSource={ctx.data.documentSource}
        views={ctx.layout.views}
        footer={ctx.footer}
      />
    </MessageShell>
  );
}

function DiceRenderer({ m, ctx }: MessageContentRendererProps) {
  return (
    <MessageShell
      id={m.id}
      layout={ctx.layout}
      variant="bubble"
      bubble={{ base: 'MessageBubble', modifiers: ['MessageBubble_emojiOnly'], align: false, group: false }}
      footer={ctx.footer}
    >
      <DiceContent m={m} timeStr={ctx.layout.timeStr} out={ctx.layout.out} status={ctx.layout.status} documentSources={ctx.data.documentSources} views={ctx.layout.views} />
    </MessageShell>
  );
}

function PollRenderer({ m, ctx }: MessageContentRendererProps) {
  return (
    <MessageShell
      id={m.id}
      layout={ctx.layout}
      variant="bubble"
      bubble={{ base: 'MessageBubble MessageBubble_poll', style: pollBubbleStyle(m) }}
      footer={ctx.footer}
    >
      <PollBody
        m={m}
        timeStr={ctx.layout.timeStr}
        out={ctx.layout.out}
        status={ctx.layout.status}
        onOpenPhoto={ctx.handlers.onOpenPhoto}
        documentUrls={ctx.data.emojiUrls}
        photoSource={ctx.data.photoSource}
        documentProgress={ctx.data.rowProgress}
        documentSources={ctx.data.documentSources}
        views={ctx.layout.views}
      />
    </MessageShell>
  );
}

function PhotoRenderer({ m, ctx }: MessageContentRendererProps) {
  const width = photoBubbleWidth(m);
  return (
    <MessageShell
      id={m.id}
      layout={ctx.layout}
      variant="bubble"
      bubble={{ base: 'MessageBubble MessageBubble_photo', style: width ? `width:${width}px` : undefined }}
      footer={ctx.footer}
    >
      <PhotoContent
        m={m}
        timeStr={ctx.layout.timeStr}
        out={ctx.layout.out}
        status={ctx.layout.status}
        cacheSource={ctx.data.photoSource}
        entities={m.entities}
        documentUrls={ctx.data.rowUrls}
        documentSources={ctx.data.documentSources}
        onOpenPhoto={ctx.handlers.onOpenPhoto}
        views={ctx.layout.views}
      />
    </MessageShell>
  );
}

function AnimationRenderer({ m, ctx }: MessageContentRendererProps) {
  return (
    <MessageShell
      id={m.id}
      layout={ctx.layout}
      variant="bubble"
      bubble={{ base: 'MessageBubble MessageBubble_media', style: mediaPlayerBubbleStyle(m, 320) }}
      footer={ctx.footer}
    >
      <MediaPlayerBody
        m={m}
        timeStr={ctx.layout.timeStr}
        out={ctx.layout.out}
        status={ctx.layout.status}
        documentUrls={ctx.data.rowUrls}
        documentProgress={ctx.data.rowProgress}
        documentSources={ctx.data.rowSources}
        onOpenViewer={ctx.handlers.onOpenViewer}
        views={ctx.layout.views}
      />
    </MessageShell>
  );
}

function VideoRenderer({ m, ctx }: MessageContentRendererProps) {
  return (
    <MessageShell
      id={m.id}
      layout={ctx.layout}
      variant="bubble"
      bubble={{ base: 'MessageBubble MessageBubble_media', style: videoMessageBubbleStyle(m, 480, false) }}
      footer={ctx.footer}
    >
      <VideoMessageBody
        m={m}
        timeStr={ctx.layout.timeStr}
        out={ctx.layout.out}
        status={ctx.layout.status}
        documentUrls={ctx.data.rowUrls}
        documentProgress={ctx.data.rowProgress}
        documentSources={ctx.data.rowSources}
        onOpenViewer={ctx.handlers.onOpenViewer}
        views={ctx.layout.views}
      />
    </MessageShell>
  );
}

function VoiceRenderer({ m, ctx }: MessageContentRendererProps) {
  return (
    <MessageShell
      id={m.id}
      layout={ctx.layout}
      variant="bubble"
      bubble={{ base: 'MessageBubble MessageBubble_voice', attrs: { 'data-message-id': m.id } }}
      footer={ctx.footer}
    >
      <VoiceBubbleBody
        m={m}
        timeStr={ctx.layout.timeStr}
        out={ctx.layout.out}
        status={ctx.layout.status}
        documentUrl={ctx.data.documentUrl || ''}
        documentProgress={ctx.data.progress}
        documentSource={ctx.data.documentSource}
        sameSenderPrev={ctx.layout.sameSenderPrev}
        sameSenderNext={ctx.layout.sameSenderNext}
        views={ctx.layout.views}
      />
    </MessageShell>
  );
}

function GeoRenderer({ m, ctx }: MessageContentRendererProps) {
  return (
    <MessageShell
      id={m.id}
      layout={ctx.layout}
      variant="bubble"
      bubble={{ base: 'MessageBubble MessageBubble_geo' }}
      footer={ctx.footer}
    >
      <GeoContent
        m={m}
        timeStr={ctx.layout.timeStr}
        out={ctx.layout.out}
        status={ctx.layout.status}
        entities={m.entities}
        documentUrls={ctx.data.emojiUrls || {}}
        documentSources={ctx.data.documentSources}
        views={ctx.layout.views}
      />
    </MessageShell>
  );
}

function WebPageRenderer({ m, ctx }: MessageContentRendererProps) {
  return (
    <MessageShell id={m.id} layout={ctx.layout} variant="bare">
      <WebPageBubble
        m={m}
        timeStr={ctx.layout.timeStr}
        out={ctx.layout.out}
        status={ctx.layout.status}
        sameSenderPrev={ctx.layout.sameSenderPrev}
        sameSenderNext={ctx.layout.sameSenderNext}
        views={ctx.layout.views}
        footer={ctx.footer}
        senderColor={ctx.layout.senderColor}
        documentUrls={ctx.data.emojiUrls}
        documentSources={ctx.data.documentSources}
        documentProgress={ctx.data.richProgress}
        inactiveButtons={ctx.data.inactiveButtons}
        onRichButton={ctx.handlers.onRichButton}
        onOpenPhoto={ctx.handlers.onOpenPhoto}
      />
    </MessageShell>
  );
}

function LocalRenderer({ m, ctx }: MessageContentRendererProps) {
  const local = m.localMedia;
  const items = Array.isArray(local?.items) ? local.items : [];
  if (items.length === 1 && items[0].kind === 'voice') {
    return (
      <MessageShell
        id={m.id}
        layout={ctx.layout}
        variant="bubble"
        bubble={{ base: 'MessageBubble MessageBubble_voice', attrs: { 'data-message-id': items[0].id } }}
        footer={ctx.footer}
      >
        <VoiceBubbleBody
          m={m}
          timeStr={ctx.layout.timeStr}
          out={ctx.layout.out}
          status={ctx.layout.status}
          localItem={items[0]}
          documentUrl={ctx.data.documentUrl || ''}
          documentProgress={ctx.data.progress}
          documentSource={ctx.data.documentSource}
          views={ctx.layout.views}
        />
      </MessageShell>
    );
  }
  return (
    <MessageShell
      id={m.id}
      layout={ctx.layout}
      variant="bubble"
      bubble={{ base: 'MessageBubble MessageBubble_media MessageBubble_local' }}
      footer={ctx.footer}
    >
      <LocalMediaContent m={m} timeStr={ctx.layout.timeStr} />
    </MessageShell>
  );
}

function AlbumRenderer({ m, ctx }: MessageContentRendererProps) {
  const album = Array.isArray(ctx.album) ? ctx.album : [m];
  const items: MediaCollageItem[] = album.map((mm) => {
    if (getMediaType(mm.media) === 'video') {
      const doc = mm.media?.document;
      const vattr = Array.isArray(doc?.attributes) ? doc.attributes.find((a: any) => a._ === 'documentAttributeVideo') : null;
      const thumb = buildDocumentThumb(doc);
      return {
        m: mm,
        image: null,
        cacheSource: ctx.data.documentSources?.[mm.id] || ctx.data.photoSources?.[mm.id],
        sourceUrl: (ctx.data.emojiUrls as any)?.[mm.id] || '',
        video: {
          duration: vattr?.duration || 0,
          w: vattr?.w || 0,
          h: vattr?.h || 0,
          thumbUrl: thumb?.url || '',
        },
      };
    }
    const img = buildImageSpec(mm);
    const sourceUrl = img?.original?.url || img?.medium?.url || img?.thumbnail?.url || '';
    return { m: mm, image: img, cacheSource: ctx.data.photoSources?.[mm.id] || ctx.data.documentSources?.[mm.id], sourceUrl };
  });
  const viewerItems: MediaViewerItem[] = album.map((mm) => {
    if (getMediaType(mm.media) === 'video') {
      const thumb = buildDocumentThumb(mm.media?.document);
      return { kind: 'video', m: mm, thumbUrl: thumb?.url || '' } as MediaViewerItem;
    }
    const img = buildImageSpec(mm);
    return img ? { kind: 'photo', m: mm, image: img } as MediaViewerItem : null;
  }).filter((x): x is MediaViewerItem => !!x);
  const last = album[album.length - 1] || m;
  const capMsg = album.find((mm) => mm.message) || last;
  const timeStr = formatMessageTime(last.date || m.date);
  const layout: MessageShellLayout = {
    ...ctx.layout,
    timeStr,
    status: ctx.layout.status,
    marginBottom: 8,
    views: typeof last?.views === 'number' ? last.views : ctx.layout.views,
  };
  const openAlbum = (at: number) => {
    if (viewerItems.length > 0) ctx.handlers.onOpenAlbum?.(viewerItems, Math.min(at, viewerItems.length - 1));
  };
  return (
    <MessageShell
      id={m.id}
      layout={layout}
      variant="bubble"
      bubble={{ base: 'MessageBubble MessageBubble_photo MessageBubble_album', align: false, group: false }}
      hideForward={true}
      footer={ctx.footer}
    >
      <MediaCollage
        items={items}
        timeStr={timeStr}
        status={ctx.layout.status}
        caption={capMsg.message || ''}
        captionEntities={capMsg.entities}
        captionDocumentUrls={ctx.data.emojiUrls}
        captionDocumentSources={ctx.data.documentSources}
        onOpenAt={openAlbum}
        out={ctx.layout.out}
        views={ctx.layout.views}
      />
    </MessageShell>
  );
}

const defaultRenderers: Record<string, MessageContentRenderer> = {
  text: TextMessageRenderer,
  gift: GiftMessageRenderer,
  giftService: GiftServiceRenderer,
  stub: TextMessageRenderer,
  local: LocalRenderer,
  sticker: StickerRenderer,
  dice: DiceRenderer,
  poll: PollRenderer,
  photo: PhotoRenderer,
  animation: AnimationRenderer,
  video: VideoRenderer,
  voice: VoiceRenderer,
  geo: GeoRenderer,
  webpage: WebPageRenderer,
  album: AlbumRenderer,
};

const contentRenderers = new Map<string, MessageContentRenderer>(Object.entries(defaultRenderers));

export function registerMessageContentRenderer(kind: string, renderer: MessageContentRenderer): void {
  contentRenderers.set(kind, renderer);
}

export function resolveMessageContentRenderer(kind: string): MessageContentRenderer {
  return contentRenderers.get(kind) || contentRenderers.get('text')!;
}

export function MessageView(props: MessageViewProps) {
  const {
    m,
    album,
    sameSenderPrev,
    sameSenderNext,
    isGroup,
    readOutboxMaxId,
    selfPeer,
    reactions,
    onReact,
    onOpenPeer,
    onOpenPhoto,
    onOpenViewer,
    onOpenAlbum,
    reactionConfig,
    comments,
    onOpenComments,
    avatarUrls,
    footerExtra,
    emojiUrls = {},
  } = props;

  const mediaType = getMediaType(m?.media);
  if (isEnabled('gram-ui:fallback', 'debug') && !loggedMsgTypes.has(String(m.id))) {
    loggedMsgTypes.add(String(m.id));
    fallbackLog.debug('[msg-json] msg=' + m.id + ' ' + JSON.stringify(m));
  }
  if (!loggedMsgTypes.has('gift:' + String(m.id))) {
    loggedMsgTypes.add('gift:' + String(m.id));
    const seen = { gift: isGiftMessage(m.action), via: isGiftMessage(m.action) ? 'action' : 'none' };
    if (seen.gift || m?.media?.webpage) {
      giftLog.info('[gift] msg=' + m.id + ' action=' + String(m.action?._ || '-') + ' via=' + seen.via + ' media=' + String(m.media?._ || '-'));
    }
  }

  const content: MessageContentDescriptor = album && album.length > 1
    ? { ...resolveMessageContent(m), kind: 'album', mediaType }
    : resolveMessageContent(m);

  const last = content.kind === 'album' && album ? album[album.length - 1] : m;
  const replyInfo = last?.replies || m?.replies;
  const effectiveComments = comments ?? (replyInfo?.comments && onOpenComments
    ? {
        count: replyInfo.count,
        recentRepliers: replyInfo.recentRepliers,
        avatarUrls,
        onOpen: () => onOpenComments(last?.id ?? m.id),
      }
    : undefined);
  const timeStr = formatMessageTime(content.kind === 'album' ? (last?.date || m.date) : m.date);
  const out = effectiveOut(m, selfPeer);
  const status: MessageDeliveryStatus = msgStatus(last, readOutboxMaxId, out);
  const senderStr = m.sender || 'U';
  const fwdRaw = m.fwdName || fwdFromLabel(m.fwdFrom);
  const layout: MessageShellLayout = {
    timeStr,
    out,
    status,
    views: typeof last?.views === 'number' ? last.views : (typeof m?.views === 'number' ? m.views : undefined),
    sameSenderPrev,
    sameSenderNext,
    isGroup,
    sender: senderStr,
    senderColor: senderColor(senderStr),
    fwdLabel: fwdRaw || undefined,
    fwdPeerLink: !!(m.fwdPeer && onOpenPeer),
    onOpenPeer: m.fwdPeer && onOpenPeer ? () => onOpenPeer(m.fwdPeer) : undefined,
    marginBottom: sameSenderPrev ? 2 : 8,
  };

  const rowUrls = props.documentUrl ? { [m.id]: props.documentUrl } : {};
  const rowProgress = props.progress != null && props.progress >= 0 ? { [m.id]: props.progress } : {};
  const rowSources = props.documentSource ? { [m.id]: props.documentSource } : {};
  const reactionUrls = props.reactionUrls || emojiUrls || {};
  const interactions: MessageInteractions = {
    reactions,
    reactionUrls,
    documentSources: props.documentSources,
    onReact,
    reactionConfig,
    comments: effectiveComments,
    extra: footerExtra,
  };
  const data: MessageViewData = {
    documentUrl: props.documentUrl,
    progress: props.progress,
    documentSource: props.documentSource,
    photoSource: props.photoSource,
    photoSources: props.photoSources,
    emojiUrls,
    documentSources: props.documentSources,
    richProgress: props.richProgress,
    inactiveButtons: props.inactiveButtons,
    buttonNotice: props.buttonNotice,
    rowUrls,
    rowProgress,
    rowSources,
    reactionUrls,
  };
  const handlers: MessageViewHandlers = {
    onKbButton: handleKbButton,
    onRichButton: (value: string, messageId: number | string, e?: any) => handleKbButton({ kind: 'callback', data: value }, messageId, e),
    onReact,
    onOpenPhoto,
    onOpenViewer,
    onOpenPeer,
    onOpenAlbum,
  };
  const footer = h(MessageFooter, { messageId: m.id, interactions });
  const ctx: MessageRenderContext = { layout, footer, interactions, content, data, handlers, album };
  const Renderer = resolveMessageContentRenderer(content.kind);
  if (content.kind === 'text' && m.media && !['sticker', 'dice', 'poll', 'photo', 'image', 'video', 'webpage', 'geo'].includes(mediaType)) {
    fallbackLog.info('[fallback] msg=' + m.id + ' mediaType=' + mediaType + ' media=' + JSON.stringify(m.media).slice(0, 400));
  }
  if (album && album.length > 1 && !loggedMsgTypes.has('album:' + m.id)) {
    loggedMsgTypes.add('album:' + m.id);
    fallbackLog.info('[types] album row=' + m.id + ' msgs=[' + album.map((mm: any) => mm.id + ':' + getMediaType(mm.media) + ':' + (mm.media?._ || '-') + ':sizes=' + (mm.media?.photo?.sizes?.length || 0)).join(', ') + ']');
  }
  return h(Renderer as any, { m, content, ctx });
}

export const MessageItem = MessageView;
