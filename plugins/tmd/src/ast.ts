import { Parser } from 'commonmark';
import { parseTmdEntities, remapEntities } from './parser.js';
import { shouldCollapseQuote } from './commonmark.js';

export type TmdAstNode =
  | { kind: 'text'; value: string }
  | { kind: 'br' }
  | { kind: 'customEmoji'; docId: string; alt: string }
  | { kind: 'strong'; children: TmdAstNode[] }
  | { kind: 'emph'; children: TmdAstNode[] }
  | { kind: 'underline'; children: TmdAstNode[] }
  | { kind: 'strike'; children: TmdAstNode[] }
  | { kind: 'spoiler'; children: TmdAstNode[] }
  | { kind: 'code'; children: TmdAstNode[] }
  | { kind: 'link'; href: string; title?: string; children: TmdAstNode[] }
  | { kind: 'image'; src: string; alt: string; title?: string }
  | { kind: 'quote'; collapsed: boolean; collapsible: boolean; children: TmdAstNode[] }
  | { kind: 'codeBlock'; value: string; lang?: string }
  | { kind: 'paragraph'; children: TmdAstNode[] }
  | { kind: 'heading'; level: number; children: TmdAstNode[] }
  | { kind: 'list'; ordered: boolean; start?: number; items: TmdAstNode[][] }
  | { kind: 'hr' }
  | { kind: 'table'; header: TmdAstNode[][]; rows: TmdAstNode[][][] };

export interface TmdAstOptions {
  safe?: boolean;
  entities?: any[];
}

interface ContainerNode {
  children: TmdAstNode[];
}

export function safeHref(href: string): string {
  const t = String(href ?? '').trim();
  if (!t) return '#';
  if (/^(?:javascript|vbscript|file):/i.test(t)) return '#';
  if (/^data:/i.test(t) && !/^data:image\/(?:png|gif|jpeg|webp)/i.test(t)) return '#';
  if (/^(?:https?:|tg:|mailto:|tel:)/i.test(t)) return t;
  if (/^\/\//.test(t)) return t;
  if (/^\//.test(t) || /^#[\w-]*$/.test(t)) return t;
  if (/^(?:[a-z0-9-]+\.)+[a-z]{2,}(?::\d+)?(?:[/?#][^\s]*)?$/i.test(t)) return 'https://' + t;
  return '#';
}

function isPotentiallyUnsafe(url: string): boolean {
  return /^(?:javascript|vbscript|file|data):/i.test(url) && !/^data:image\/(?:png|gif|jpeg|webp)/i.test(url);
}

function appendText(container: TmdAstNode[], value: string, newlineBr: boolean): void {
  if (!value) return;
  if (!newlineBr) {
    container.push({ kind: 'text', value });
    return;
  }
  const parts = value.split('\n');
  for (let i = 0; i < parts.length; i++) {
    if (parts[i]) container.push({ kind: 'text', value: parts[i] });
    if (i < parts.length - 1) container.push({ kind: 'br' });
  }
}

function entityNode(e: any, text: string): (ContainerNode & { kind: TmdAstNode['kind'] }) | null {
  const offset = Number(e.offset);
  const length = Number(e.length);
  const end = Math.min(offset + length, text.length);
  switch (e._) {
    case 'messageEntityBold':
      return { kind: 'strong', children: [] };
    case 'messageEntityItalic':
      return { kind: 'emph', children: [] };
    case 'messageEntityUnderline':
      return { kind: 'underline', children: [] };
    case 'messageEntityStrike':
      return { kind: 'strike', children: [] };
    case 'messageEntitySpoiler':
      return { kind: 'spoiler', children: [] };
    case 'messageEntityCode':
      return { kind: 'code', children: [] };
    case 'messageEntityTextLink':
    case 'messageEntityTextUrl':
      return { kind: 'link', href: safeHref(String(e.url || '#')), children: [] } as any;
    case 'messageEntityUrl':
      return { kind: 'link', href: safeHref(text.slice(offset, end)), children: [] } as any;
    case 'messageEntityEmail':
      return { kind: 'link', href: safeHref('mailto:' + text.slice(offset, end)), children: [] } as any;
    case 'messageEntityPhone':
      return { kind: 'link', href: safeHref('tel:' + text.slice(offset, end)), children: [] } as any;
    case 'messageEntityMention':
      return { kind: 'link', href: safeHref('https://t.me/' + text.slice(offset, end).replace(/^@/, '')), children: [] } as any;
    case 'messageEntityMentionName':
      return e.user_id != null
        ? { kind: 'link', href: safeHref('tg://user?id=' + String(e.user_id)), children: [] } as any
        : null;
    case 'messageEntityBlockquote':
    case 'messageEntityExpandableBlockquote': {
      const covered = end > offset ? text.slice(offset, end) : '';
      const collapsed = shouldCollapseQuote(e._, covered);
      return { kind: 'quote', collapsed, collapsible: collapsed, children: [] } as any;
    }
    default:
      return null;
  }
}

export function entitiesToAst(text: string, entities: any[] = [], opts: { newlineBr?: boolean } = {}): TmdAstNode[] {
  const src = text || '';
  const newlineBr = opts.newlineBr !== false;
  const sorted = [...(entities || [])]
    .filter((e) => e && Number(e.length) > 0 && Number(e.offset) < src.length)
    .sort((a, b) => Number(a.offset) - Number(b.offset) || Number(b.length) - Number(a.length));

  const roots: TmdAstNode[] = [];
  const stack: Array<{ node: any; end: number }> = [];
  let container: TmdAstNode[] = roots;
  let pos = 0;

  const closeUpTo = (limit: number) => {
    while (stack.length > 0 && stack[stack.length - 1].end <= limit) {
      const top = stack.pop()!;
      const stop = Math.min(top.end, limit);
      if (stop > pos) {
        appendText(top.node.children, src.slice(pos, stop), newlineBr);
        pos = stop;
      }
      container = stack.length > 0 ? stack[stack.length - 1].node.children : roots;
    }
  };

  for (const e of sorted) {
    const offset = Number(e.offset);
    const end = Math.min(offset + Number(e.length), src.length);
    if (end <= offset) continue;
    if (offset > pos) {
      closeUpTo(offset);
      if (offset > pos) {
        appendText(container, src.slice(pos, offset), newlineBr);
        pos = offset;
      }
    }
    if (e._ === 'messageEntityCustomEmoji' && e.document_id != null) {
      container.push({ kind: 'customEmoji', docId: String(e.document_id), alt: src.slice(offset, end) });
      pos = end;
      closeUpTo(pos);
      continue;
    }
    if (e._ === 'messageEntityPre') {
      container.push({
        kind: 'codeBlock',
        value: src.slice(offset, end).replace(/\n$/, ''),
        lang: e.language || undefined,
      });
      pos = end;
      closeUpTo(pos);
      continue;
    }
    const node = entityNode(e, src);
    if (!node) continue;
    container.push(node as any);
    stack.push({ node, end });
    container = node.children;
  }
  while (stack.length > 0) {
    const top = stack.pop()!;
    const stop = Math.min(top.end, src.length);
    if (stop > pos) {
      appendText(top.node.children, src.slice(pos, stop), newlineBr);
      pos = stop;
    }
    container = stack.length > 0 ? stack[stack.length - 1].node.children : roots;
  }
  if (pos < src.length) appendText(container, src.slice(pos), newlineBr);
  return roots;
}

export function parseTmdAst(src: string, opts: { foreignEntities?: any[]; newlineBr?: boolean } = {}): TmdAstNode[] {
  const { text, entities, srcToPlain } = parseTmdEntities(src || '');
  const foreign = Array.isArray(opts.foreignEntities) ? opts.foreignEntities : [];
  const merged = [...entities, ...remapEntities(foreign, srcToPlain)];
  return entitiesToAst(text, merged, { newlineBr: opts.newlineBr });
}

function splitTableRow(row: string): string[] {
  const t = row.trim().replace(/^\|/, '').replace(/\|$/, '');
  return t.split('|').map((c) => c.trim());
}

function isTableDelim(line: string): boolean {
  const cells = splitTableRow(line);
  if (cells.length < 1) return false;
  return cells.every((c) => /^:?-+:?$/.test(c));
}

function convertInlineChildren(node: any, safe: boolean, opts: { cell?: boolean } = {}): TmdAstNode[] {
  const out: TmdAstNode[] = [];
  const walk = (n: any) => {
    if (!n) return;
    switch (n.type) {
      case 'document':
      case 'paragraph':
      case 'heading':
      case 'block_quote':
      case 'list':
      case 'item':
        break;
      case 'text':
        out.push({ kind: 'text', value: String(n.literal ?? '') });
        return;
      case 'softbreak':
      case 'linebreak':
        if (opts.cell) {
          out.push({ kind: 'text', value: ' ' });
        } else {
          out.push(n.type === 'linebreak' ? { kind: 'br' } : { kind: 'text', value: '\n' });
        }
        return;
      case 'emph':
        out.push({ kind: 'emph', children: convertInlineChildren(n, safe, opts) });
        return;
      case 'strong':
        out.push({ kind: 'strong', children: convertInlineChildren(n, safe, opts) });
        return;
      case 'code':
        out.push({ kind: 'code', children: [{ kind: 'text', value: String(n.literal ?? '') }] });
        return;
      case 'link': {
        const href = String(n.destination || '');
        const finalHref = !safe || !isPotentiallyUnsafe(href) ? safeHref(href) : '#';
        const node: TmdAstNode = { kind: 'link', href: finalHref, children: convertInlineChildren(n, safe, opts) };
        if (n.title) node.title = String(n.title);
        out.push(node);
        return;
      }
      case 'image': {
        const src = String(n.destination || '');
        const finalSrc = safe && isPotentiallyUnsafe(src) ? '' : safeHref(src);
        const node: TmdAstNode = { kind: 'image', src: finalSrc, alt: '' };
        if (n.title) node.title = String(n.title);
        out.push(node);
        return;
      }
      case 'html_inline':
      case 'html_block':
        out.push({ kind: 'text', value: String(n.literal ?? '') });
        return;
      default:
        break;
    }
    for (let c = n.firstChild; c; c = c.next) walk(c);
  };
  for (let c = node.firstChild; c; c = c.next) walk(c);
  return out;
}

function convertBlockChildren(node: any, safe: boolean): TmdAstNode[] {
  const out: TmdAstNode[] = [];
  for (let c = node.firstChild; c; c = c.next) out.push(...convertBlockNode(c, safe));
  return out;
}

function convertBlockNode(node: any, safe: boolean): TmdAstNode[] {
  switch (node.type) {
    case 'document':
      return convertBlockChildren(node, safe);
    case 'paragraph': {
      const parent = node._parent;
      const gp = parent?._parent;
      const sole = parent && parent._type === 'item' && parent._firstChild === node && !node._next;
      const tight = gp && gp._type === 'list' && ((gp as any)._listData?.tight || sole);
      const children = convertInlineChildren(node, safe);
      if (tight) return children;
      return [{ kind: 'paragraph', children }];
    }
    case 'heading':
      return [{ kind: 'heading', level: Number(node.level) || 1, children: convertInlineChildren(node, safe) }];
    case 'block_quote':
      return [{ kind: 'quote', collapsed: false, collapsible: false, children: convertBlockChildren(node, safe) }];
    case 'list': {
      const ordered = node.listType === 'ordered';
      const items: TmdAstNode[][] = [];
      for (let item = node.firstChild; item; item = item.next) {
        if (item.type !== 'item') continue;
        items.push(convertBlockChildren(item, safe));
      }
      const out: TmdAstNode = { kind: 'list', ordered, items };
      if (ordered && node.listStart != null && node.listStart !== 1) out.start = Number(node.listStart);
      return [out];
    }
    case 'code_block': {
      const words = node.info ? String(node.info).split(/\s+/) : [];
      return [{ kind: 'codeBlock', value: String(node.literal ?? '').replace(/\n$/, ''), lang: words[0] || undefined }];
    }
    case 'thematic_break':
      return [{ kind: 'hr' }];
    case 'html_block':
      return [{ kind: 'text', value: String(node.literal ?? '') }];
    default:
      return convertInlineChildren(node, safe);
  }
}

interface QuoteSub {
  ph: string;
  node: TmdAstNode;
}

function renderQuoteAst(kind: string, inner: string, innerEntities: any[], safe: boolean): TmdAstNode {
  const collapsed = shouldCollapseQuote(kind, inner);
  const children = renderCommonMarkAst(inner, { safe, entities: innerEntities });
  return { kind: 'quote', collapsed, collapsible: collapsed, children };
}

function applyQuotePlaceholders(src: string, entities: any[] | undefined, safe: boolean): { text: string; quotes: QuoteSub[]; entities: any[] } {
  const list = Array.isArray(entities) ? entities : [];
  const quotes = list
    .filter((e: any) => e && (e._ === 'messageEntityBlockquote' || e._ === 'messageEntityExpandableBlockquote') && typeof e.offset === 'number' && typeof e.length === 'number' && e.length > 0 && e.offset < src.length)
    .sort((a: any, b: any) => b.offset - a.offset);
  if (quotes.length === 0) return { text: src, quotes: [], entities: list };
  let text = src;
  let rest = [...list];
  const subs: QuoteSub[] = [];
  for (let qi = 0; qi < quotes.length; qi++) {
    const q: any = quotes[qi];
    const end = Math.min(q.offset + q.length, text.length);
    if (end <= q.offset) continue;
    const inner = text.slice(q.offset, end);
    const ph = '{{QUOTE_' + qi + '}}';
    const innerEmojis = rest.filter((e: any) => e && e._ === 'messageEntityCustomEmoji' && typeof e.offset === 'number' && typeof e.length === 'number' && e.offset >= q.offset && e.offset + e.length <= end);
    rest = rest.filter((e: any) => !(e && e._ === 'messageEntityCustomEmoji' && typeof e.offset === 'number' && typeof e.length === 'number' && e.offset >= q.offset && e.offset + e.length <= end));
    rest = rest.map((e: any) => {
      if (!e || typeof e.offset !== 'number' || typeof e.length !== 'number') return e;
      if (e === q || quotes.indexOf(e) >= 0) return e;
      if (e.offset >= end) {
        const delta = ('\n\n' + ph + '\n\n').length - (end - q.offset);
        return { ...e, offset: e.offset + delta };
      }
      return e;
    });
    const innerEntities = innerEmojis.map((e: any) => ({ ...e, offset: e.offset - q.offset }));
    subs.push({ ph, node: renderQuoteAst(q._, inner, innerEntities, safe) });
    text = text.slice(0, q.offset) + '\n\n' + ph + '\n\n' + text.slice(end);
  }
  return { text, quotes: subs, entities: rest.filter((e: any) => quotes.indexOf(e) < 0) };
}


function mergeTextList(list: TmdAstNode[]): TmdAstNode[] {
  const out: TmdAstNode[] = [];
  for (const node of list) {
    const container = node as any;
    if (Array.isArray(container.children)) container.children = mergeTextList(container.children);
    if (node.kind === 'list') node.items = node.items.map(mergeTextList);
    if (node.kind === 'table') {
      node.header = node.header.map(mergeTextList);
      node.rows = node.rows.map((row) => row.map(mergeTextList));
    }
    if (node.kind === 'text' && node.value === '') continue;
    const prev = out[out.length - 1];
    if (node.kind === 'text' && prev && prev.kind === 'text') {
      out[out.length - 1] = { kind: 'text', value: prev.value + node.value };
    } else {
      out.push(node);
    }
  }
  return out;
}

function expandPlaceholders(nodes: TmdAstNode[], map: Record<string, { docId: string; alt: string }>): TmdAstNode[] {
  if (!map || Object.keys(map).length === 0) return nodes;
  const splitText = (value: string): TmdAstNode[] => {
    const re = /\{\{EMOJI_\d+\}\}/g;
    const out: TmdAstNode[] = [];
    let last = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(value)) !== null) {
      if (m.index > last) out.push({ kind: 'text', value: value.slice(last, m.index) });
      const info = map[m[0]];
      if (info) out.push({ kind: 'customEmoji', docId: info.docId, alt: info.alt });
      else out.push({ kind: 'text', value: m[0] });
      last = m.index + m[0].length;
    }
    if (last < value.length) out.push({ kind: 'text', value: value.slice(last) });
    return out;
  };
  const visitList = (list: TmdAstNode[]): TmdAstNode[] => {
    const out: TmdAstNode[] = [];
    for (const node of list) {
      if (node.kind === 'text' && /\{\{EMOJI_\d+\}\}/.test(node.value)) {
        out.push(...splitText(node.value));
        continue;
      }
      const container = node as any;
      if (Array.isArray(container.children)) container.children = visitList(container.children);
      if (node.kind === 'list') node.items = node.items.map(visitList);
      if (node.kind === 'table') {
        node.header = node.header.map(visitList);
        node.rows = node.rows.map((row) => row.map(visitList));
      }
      out.push(node);
    }
    return out;
  };
  return visitList(nodes);
}

function substituteQuotes(nodes: TmdAstNode[], quotes: QuoteSub[]): TmdAstNode[] {
  if (quotes.length === 0) return nodes;
  const byPh = new Map(quotes.map((q) => [q.ph, q.node]));
  const splitText = (value: string): TmdAstNode[] => {
    const out: TmdAstNode[] = [];
    let rest = value;
    while (rest.length > 0) {
      let best: { at: number; ph: string } | null = null;
      for (const q of quotes) {
        const at = rest.indexOf(q.ph);
        if (at >= 0 && (!best || at < best.at)) best = { at, ph: q.ph };
      }
      if (!best) {
        out.push({ kind: 'text', value: rest });
        break;
      }
      if (best.at > 0) out.push({ kind: 'text', value: rest.slice(0, best.at) });
      out.push(byPh.get(best.ph)!);
      rest = rest.slice(best.at + best.ph.length);
    }
    return out;
  };
  const visitList = (list: TmdAstNode[]): TmdAstNode[] => {
    const out: TmdAstNode[] = [];
    for (const node of list) {
      if (node.kind === 'text' && /\{\{QUOTE_\d+\}\}/.test(node.value)) {
        out.push(...splitText(node.value));
        continue;
      }
      const container = node as any;
      if (node.kind === 'paragraph' && container.children?.length === 1 && container.children[0].kind === 'text' && byPh.has(container.children[0].value)) {
        out.push(byPh.get(container.children[0].value)!);
        continue;
      }
      if (Array.isArray(container.children)) container.children = visitList(container.children);
      if (node.kind === 'list') node.items = node.items.map(visitList);
      if (node.kind === 'table') {
        node.header = node.header.map(visitList);
        node.rows = node.rows.map((row) => row.map(visitList));
      }
      out.push(node);
    }
    return out;
  };
  return visitList(nodes);
}

function parseInlineCellAst(cell: string, safe: boolean): TmdAstNode[] {
  if (!cell) return [];
  try {
    const parser = new Parser();
    const parsed = parser.parse(cell);
    return convertInlineChildren(parsed, safe, { cell: true });
  } catch {
    return [{ kind: 'text', value: cell }];
  }
}

function renderTableBlockAst(header: string[], body: string[][], safe: boolean): TmdAstNode {
  return {
    kind: 'table',
    header: header.map((cell) => parseInlineCellAst(cell || '', safe)),
    rows: body.map((row) => row.map((cell) => parseInlineCellAst(cell || '', safe))),
  };
}

function renderMarkdownAst(src: string, safe: boolean): TmdAstNode[] {
  const lines = src.split('\n');
  let out: TmdAstNode[] = [];
  let buf = '';
  let i = 0;
  const flush = () => {
    if (!buf) return;
    const chunk = buf;
    buf = '';
    try {
      const parser = new Parser();
      const parsed = parser.parse(chunk);
      out.push(...convertBlockNode(parsed, safe));
    } catch {
      out.push({ kind: 'text', value: chunk.trim() });
    }
  };
  while (i < lines.length) {
    if (i + 1 < lines.length && lines[i].includes('|') && isTableDelim(lines[i + 1])) {
      flush();
      const header = splitTableRow(lines[i]);
      i += 2;
      const body: string[][] = [];
      while (i < lines.length && lines[i].includes('|')) {
        if (lines[i].trim() === '') break;
        body.push(splitTableRow(lines[i]));
        i++;
      }
      out.push(renderTableBlockAst(header, body, safe));
      continue;
    }
    buf += lines[i] + '\n';
    i++;
  }
  flush();
  return out;
}

function withEmojiPlaceholders(src: string, entities: any[]): { text: string; map: Record<string, { docId: string; alt: string }> } {
  const emojis = (entities || [])
    .filter((e: any) => e && e._ === 'messageEntityCustomEmoji' && typeof e.offset === 'number' && typeof e.length === 'number')
    .sort((a: any, b: any) => b.offset - a.offset);
  if (emojis.length === 0) return { text: src, map: {} };
  let cur = src;
  const map: Record<string, { docId: string; alt: string }> = {};
  for (let i = 0; i < emojis.length; i++) {
    const e = emojis[i];
    const docId = String(e.document_id);
    const alt = cur.slice(e.offset, e.offset + e.length);
    const ph = '{{EMOJI_' + i + '}}';
    map[ph] = { docId, alt };
    cur = cur.slice(0, e.offset) + ph + cur.slice(e.offset + e.length);
  }
  return { text: cur, map };
}

export function renderCommonMarkAst(src: string, opts: TmdAstOptions = {}): TmdAstNode[] {
  const safe = opts.safe ?? true;
  const applied = applyQuotePlaceholders(src || '', opts.entities, safe);
  const withEmoji = withEmojiPlaceholders(applied.text, applied.entities);
  let nodes = mergeTextList(renderMarkdownAst(withEmoji.text, safe));
  nodes = expandPlaceholders(nodes, withEmoji.map);
  nodes = mergeTextList(substituteQuotes(nodes, applied.quotes));
  return nodes;
}
