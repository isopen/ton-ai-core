import { h } from '@ton-ai/atom/jsx-runtime';
import { useMemo } from '@ton-ai/atom/hooks';
import { t, S } from '@ton-ai/gram-lang';
import { parseTmdAst, entitiesToAst, renderCommonMarkAst, hasCommonTmd } from '@ton-ai/tmd';
import { getLogger } from '@ton-ai/gram-debug';
import type { ImageSpec } from '../types.js';
import { EmojiText } from './emoji-text.js';
import { renderAstNodes } from './text-pipeline.js';
import { MessageViews } from './message-shell.js';
import { Checkmark } from './checkmark.js';
import { isInactiveButtonData, isButtonInactive, buttonBubbleRel, copyToClipboard } from '../utils.js';
import { useApp } from '../app-context.js';

const tmdLog = getLogger('gram-ui:tmd');

const SERVER_FORMATTED_ENTITIES = new Set([
  'messageEntityBold',
  'messageEntityItalic',
  'messageEntityUnderline',
  'messageEntityStrike',
  'messageEntityCode',
  'messageEntityPre',
  'messageEntityBlockquote',
  'messageEntityExpandableBlockquote',
  'messageEntitySpoiler',
  'messageEntityTextUrl',
  'messageEntityUrl',
  'messageEntityMentionName',
]);


const FORMATTING_ENTITY_TYPES = new Set([
  'messageEntityBold',
  'messageEntityItalic',
  'messageEntityUnderline',
  'messageEntityStrike',
  'messageEntitySpoiler',
  'messageEntityCode',
  'messageEntityPre',
  'messageEntityTextLink',
  'messageEntityTextUrl',
  'messageEntityUrl',
  'messageEntityEmail',
  'messageEntityPhone',
  'messageEntityMention',
  'messageEntityMentionName',
  'messageEntityBlockquote',
  'messageEntityExpandableBlockquote',
]);

export function hasFormattingEntities(entities?: any[]): boolean {
  if (!Array.isArray(entities) || entities.length === 0) return false;
  return entities.some((e) => e && FORMATTING_ENTITY_TYPES.has(e._));
}

export function TmdView({ text, foreignEntities, documentUrls, documentSources, inactiveButtons, className = '', time, status, out, messageId, onOpenPhoto, views, footer, flat = false, entitiesOnly = false, linkify = false }: {
  text: string;
  foreignEntities?: any[];
  documentUrls?: Record<number, string>;
  documentSources?: Record<number | string, string>;
  inactiveButtons?: Record<string, true>;
  className?: string;
  time?: string;
  status?: string;
  out?: boolean;
  messageId?: number | string;
  onOpenPhoto?: (image: ImageSpec, index: number) => void;
  views?: number;
  footer?: any;
  flat?: boolean;
  entitiesOnly?: boolean;
  linkify?: boolean;
}) {
  const { dispatch } = useApp();
  const foreignList = Array.isArray(foreignEntities) ? foreignEntities : [];
  const serverFormatted = foreignList.some((e: any) => SERVER_FORMATTED_ENTITIES.has(e?._));
  const rootClass = 'tmd-body md-body' + (flat ? ' tmd-body_flat' : '') + (className ? ' ' + className : '');

  const ast = useMemo(() => {
    if (!text) return null;
    try {
      if (entitiesOnly || serverFormatted) {
        const outAst = entitiesToAst(text, foreignList);
        tmdLog.info('[TmdView] server entities len=', text.length, 'ents=', foreignList.length);
        return outAst;
      }
      if (hasCommonTmd(text)) {
        const outAst = renderCommonMarkAst(text, { safe: true, entities: foreignList });
        tmdLog.info('[TmdView] commonmark len=', text.length);
        return outAst;
      }
      const outAst = parseTmdAst(text, { foreignEntities: foreignList });
      tmdLog.info('[TmdView] legacy len=', text.length, 'ents=', foreignList.length);
      return outAst;
    } catch (e) {
      tmdLog.error('[TmdView] parse failed, falling back to plain:', e);
      return null;
    }
  }, [text, foreignEntities, serverFormatted, entitiesOnly]);

  const hasTime = typeof time === 'string' && time.length > 0;

  if (!text) return null;

  if (!ast) {
    if (hasTime || footer || flat) {
      return h('div', { class: rootClass },
        h(EmojiText as any, { text, entities: foreignEntities, documentUrls: documentUrls || {}, documentSources } as any),
        footer || null,
        hasTime ? h('div', { class: 'tmd-body__footer' },
          h(MessageViews as any, { views }),
          h('span', { class: 'tmd-body__time' }, time!),
          out ? h(Checkmark as any, { status: status || 'sent', className: 'tmd-body__status' } as any) : null
        ) : null
      );
    }
    return h(EmojiText as any, { text, entities: foreignEntities, documentUrls: documentUrls || {}, documentSources } as any);
  }

  const handlePathClick = (path: string) => {
    copyToClipboard(path).then(() => {
      dispatch({ type: 'SET_ERROR', error: t(S.PATH_COPIED) });
    }).catch((err) => {
      tmdLog.error('[TmdView] path copy failed', err);
    });
  };

  const handleTableLinkClick = (raw: string, anchor: HTMLAnchorElement | null) => {
    try {
      if (messageId == null || messageId === '') return;
      let payload = raw;
      try {
        payload = 'b64:' + btoa(unescape(encodeURIComponent(raw)));
      } catch {}
      if (isInactiveButtonData(raw) || isInactiveButtonData(payload)) {
        tmdLog.info('[TmdView] table inactive noop skipped msg=', String(messageId));
        return;
      }
      if (isButtonInactive(inactiveButtons, messageId, payload)) {
        tmdLog.info('[TmdView] table inactive marked skipped msg=', String(messageId));
        return;
      }
      window.dispatchEvent(new CustomEvent('tg-bot-callback', { detail: { messageId, data: payload, text: anchor?.textContent || raw, rel: buttonBubbleRel({ target: anchor }) } }));
    } catch (err) {
      tmdLog.error('[TmdView] table click failed', err);
    }
  };

  const ctx = {
    documentUrls: documentUrls || {},
    documentSources,
    emojiSize: 20,
    fontScaled: true,
    emojiVariant: 'document' as const,
    emojiWrapperClass: 'tmd-emoji-std',
    customEmojiClass: 'md-emoji-custom',
    paths: !flat,
    linkify,
    onPathClick: handlePathClick,
    onOpenPhoto,
    onTableLinkClick: handleTableLinkClick,
  };

  return h('div', { class: rootClass },
    renderAstNodes(ast, ctx),
    footer || null,
    hasTime ? h('div', { class: 'tmd-body__footer' },
      h(MessageViews as any, { views }),
      h('span', { class: 'tmd-body__time' }, time!),
      out ? h(Checkmark as any, { status: status || 'sent', className: 'tmd-body__status' } as any) : null
    ) : null
  );
}
