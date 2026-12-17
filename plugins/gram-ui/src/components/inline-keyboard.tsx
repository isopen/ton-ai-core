import { h } from '@ton-ai/atom/jsx-runtime';
import { getLogger } from '@ton-ai/gram-debug';
import { hasTmd, parseTmdAst } from '@ton-ai/tmd';
import { buttonStyleClass, isInactiveButtonData, isButtonInactive, decodeButtonAction } from '../utils.js';
import { useContentFeatures } from '../content-config.js';
import { TextAst, plainTextAst } from './text-pipeline.js';

const kbLog = getLogger('gram-ui:kb');
const kbLoggedSigs = new Set<string>();

export interface KbButton {
  text: string;
  kind: 'callback' | 'url' | 'plain' | 'disabled';

  data?: string;
  url?: string;
  styleClass?: string;
}

function buttonFromEntry(b: any): KbButton {
  const text = String(b.text ?? '');
  const styleClass = buttonStyleClass(b.style);
  const type = b.type && typeof b.type === 'object' ? b.type : null;
  if (type) {
    switch (type._) {
      case 'inlineButtonTypeDisabled':
        return { text, kind: 'disabled', styleClass };
      case 'inlineButtonTypeCallback':
        return { text, kind: 'callback', data: toBase64(type.data), styleClass };
      case 'inlineButtonTypeUrl':
      case 'inlineButtonTypeWebView':
      case 'buttonTypeSimpleWebView':
        return { text, kind: 'url', url: String(type.url || ''), styleClass };
      default:
        return { text, kind: 'plain', styleClass };
    }
  }
  if (b.url) return { text, kind: 'url', url: String(b.url), styleClass };
  if (b.data !== undefined || b._ === 'keyboardButtonCallback') {
    return { text, kind: 'callback', data: toBase64(b.data), styleClass };
  }
  return { text, kind: 'plain', styleClass };
}

export function normalizeReplyMarkup(rm: any): KbButton[][] | null {
  if (!rm) return null;
  const rowsSrc = Array.isArray(rm.rows) ? rm.rows : Array.isArray(rm.inline_keyboard) ? rm.inline_keyboard : null;
  if (!rowsSrc) return null;
  const rows: KbButton[][] = [];
  for (const row of rowsSrc) {
    const btnsSrc = Array.isArray(row?.buttons) ? row.buttons : Array.isArray(row) ? row : null;
    if (!btnsSrc) continue;
    const btns: KbButton[] = [];
    for (const b of btnsSrc) {
      if (!b) continue;
      if (!b.text && b.data === undefined && !b.url && !(b.type && typeof b.type === 'object')) continue;
      btns.push(buttonFromEntry(b));
    }
    if (btns.length) rows.push(btns);
  }
  return rows.length ? rows : null;
}

function toBase64(data: any): string {
  if (data == null) return '';
  if (typeof data === 'string') return data;
  const bytes = data instanceof Uint8Array ? data : Array.isArray(data) ? data : null;
  if (!bytes) return String(data);
  let bin = '';
  for (const byte of bytes) bin += String.fromCharCode(byte & 0xff);
  try { return btoa(bin); } catch { return ''; }
}

function ButtonText({ text, documentUrls, documentSources }: { text: string; documentUrls?: Record<string, string>; documentSources?: Record<number | string, string> }) {
  const ast = hasTmd(text) ? parseTmdAst(text) : plainTextAst(text);
  const ctx = {
    documentUrls: documentUrls || {},
    documentSources,
    emojiSize: 16,
    fontScaled: true,
    emojiVariant: 'button' as const,
    emojiWrapperClass: 'kb-emoji-std',
    emojiBoxStyle: 'display:inline-flex;align-items:center;vertical-align:middle;margin:0 2px',
    customEmojiClass: 'md-emoji-custom',
    paths: false,
  };
  return h(TextAst as any, { nodes: ast, ctx });
}
export function InlineKeyboard({ rows, onButton, documentUrls, documentSources, inactiveButtons, messageId }: { rows: KbButton[][] | null; onButton?: (b: KbButton, e?: any) => void; documentUrls?: Record<string, string>; documentSources?: Record<number | string, string>; inactiveButtons?: Record<string, true>; messageId?: number | string }) {
  const features = useContentFeatures();
  if (!rows || rows.length === 0 || features.keyboards === false) return null;
  const kbSig = String(messageId ?? '') + '|' + rows.map((row) => row.map((b) => {
    if (b.kind === 'disabled') return 'disabled';
    if (b.kind === 'url') return 'url';
    if (b.kind !== 'callback' || !b.data) return 'plain';
    return decodeButtonAction(b.data) || '?';
  }).join(',')).join(';');
  if (!kbLoggedSigs.has(kbSig)) {
    kbLoggedSigs.add(kbSig);
    kbLog.info('[kb-btns] msg=' + String(messageId ?? '') + ' actions=[' + rows.map((row) => row.map((b) => {
      if (b.kind === 'disabled') return 'disabled';
      if (b.kind === 'url') return 'url';
      if (b.kind !== 'callback' || !b.data) return 'plain';
      return decodeButtonAction(b.data) || '?';
    }).join(',')).join(' | ') + ']');
  }
  return (
    <div class="MessageBubble__kb">
      {rows.map((row, i) => (
        <div class="MessageBubble__kb-row" key={'kbr' + i}>
          {row.map((b, j) => {
            const inactive = b.kind === 'disabled' || (b.kind === 'callback' && !!b.data && (isInactiveButtonData(b.data) || isButtonInactive(inactiveButtons, messageId ?? '', b.data)));
            return (
              <button
                key={'kbb' + j}
                class={'MessageBubble__kb-btn' + (b.styleClass || '') + (inactive ? ' is-inactive' : '')}
                type="button"
                disabled={inactive}
                onClick={(e: any) => { if (!inactive) onButton?.(b, e); }}
              ><ButtonText text={b.text} documentUrls={documentUrls} documentSources={documentSources} /></button>
            );
          })}
        </div>
      ))}
    </div>
  );
}
