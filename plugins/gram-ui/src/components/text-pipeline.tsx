import { h, Fragment } from '@ton-ai/atom/jsx-runtime';
import { useEffect, useRef, useState } from '@ton-ai/atom/hooks';
import { getLogger } from '@ton-ai/gram-debug';
import { safeHref, type TmdAstNode } from '@ton-ai/tmd';
import { CodeBlock } from '../primitives/code-block.js';
import { AnimatedEmoji } from './emoji-text.js';
import { GlyphEmoji } from './emoji-canvas.js';
import { matchEmojiRuns, getEmojiDocId, normalizeEmoji } from './emoji-store.js';
import { useEmojiMode } from '../content-config.js';
import type { ImageSpec } from '../types.js';

const tmdLog = getLogger('gram-ui:tmd');

const PATH_RE = /(?:\.{0,2}\/)?(?:[\w.@-]+\/)+[\w.@-]+\.[A-Za-z0-9]{1,10}\b/g;
const URL_RE = /(https?:\/\/[^\s<>"']+|www\.[^\s<>"']+)/gi;

export interface AstRenderContext {
  documentUrls?: Record<number | string, string>;
  documentSources?: Record<number | string, string>;
  emojiSize?: number;
  fontScaled?: boolean;
  emojiVariant?: 'document' | 'button' | 'rich';
  emojiWrapperClass?: string;
  emojiBoxStyle?: string;
  customEmojiClass?: string;
  customEmojiEnabled?: boolean;
  hiddenAlt?: boolean;
  sourceForDocId?: (docId: string) => string | undefined;
  paths?: boolean;
  linkify?: boolean;
  inCode?: boolean;
  inLink?: boolean;
  inTable?: boolean;
  onPathClick?: (path: string) => void;
  onOpenPhoto?: (image: ImageSpec, index: number) => void;
  onTableLinkClick?: (raw: string, anchor: HTMLAnchorElement) => void;
}

function docUrlOf(ctx: AstRenderContext, docId: string): string {
  const urls: any = ctx.documentUrls || {};
  if (ctx.emojiVariant === 'rich') return urls['emojipack-' + docId] || urls['emoji-' + docId] || urls[docId] || '';
  return urls['emojipack-' + docId] || urls[docId] || '';
}

function isHiddenEmojiAlt(alt: string): boolean {
  const n = normalizeEmoji(alt || '');
  return n === '🙂' || n === '🫣' || n === '⬛' || n === '';
}

function AstStandardEmoji({ emoji, docId, ctx }: { emoji: string; docId?: string; ctx: AstRenderContext }) {
  const url = docId ? docUrlOf(ctx, docId) : '';
  const size = ctx.emojiSize ?? 20;
  const fontScaled = ctx.fontScaled !== false;
  if (ctx.emojiVariant === 'rich') {
    if (!docId) return h(GlyphEmoji as any, { value: emoji, size, fontScaled });
    const source = ctx.sourceForDocId?.(docId);
    return (
      <span data-doc={docId} style="display:contents">
        <AnimatedEmoji docId={docId} alt={emoji} url={url} size={size} fontScaled={fontScaled} source={source} />
      </span>
    );
  }
  const inner = ctx.emojiVariant === 'button' || docId
    ? h(AnimatedEmoji as any, {
        docId,
        alt: emoji,
        url,
        size,
        fontScaled,
        documentSources: ctx.documentSources,
      })
    : h(GlyphEmoji as any, { value: emoji, size, fontScaled });
  const cls = ctx.emojiWrapperClass || 'tmd-emoji-std';
  const style = ctx.emojiBoxStyle ?? 'display:inline-block;min-width:20px;min-height:20px;vertical-align:middle;margin:0 1px';
  return (
    <span class={cls} data-doc-id={docId ? docId : undefined} data-alt={emoji} style={style}>
      {inner}
    </span>
  );
}

function AstTextView({ value, ctx }: { value: string; ctx: AstRenderContext }) {
  const emojiMode = useEmojiMode();
  const rich = ctx.emojiVariant === 'rich';
  const hiddenAlt = ctx.hiddenAlt !== false && rich;
  if (rich && hiddenAlt && isHiddenEmojiAlt(value.trim())) return null;
  const standardOn = !ctx.inCode
    && emojiMode.enabled
    && emojiMode.standard
    && emojiMode.animated;
  if (ctx.inCode) return <>{value}</>;
  const pathsOn = !!ctx.paths && !ctx.inLink && !ctx.inTable;
  const parts: any[] = [];
  const runs = standardOn ? matchEmojiRuns(value) : [];
  let key = 0;
  const pushPlain = (segment: string) => {
    if (!segment) return;
    if (!pathsOn) {
      if (ctx.linkify && !ctx.inCode && !ctx.inLink) {
        URL_RE.lastIndex = 0;
        let last = 0;
        let m: RegExpExecArray | null;
        let matched = false;
        while ((m = URL_RE.exec(segment)) !== null) {
          matched = true;
          if (m.index > last) parts.push(segment.slice(last, m.index));
          const raw = m[0];
          const trimmed = raw.replace(/[),.;!?]+$/, '');
          const tail = raw.slice(trimmed.length);
          const href = safeHref(trimmed);
          if (href !== '#') {
            parts.push(
              <a key={'u' + key++} class="md-link" href={href} target="_blank" rel="noopener noreferrer">{trimmed}</a>,
            );
          } else {
            parts.push(trimmed);
          }
          if (tail) parts.push(tail);
          last = m.index + raw.length;
          if (raw.length === 0) URL_RE.lastIndex += 1;
        }
        if (!matched) parts.push(segment);
        else if (last < segment.length) parts.push(segment.slice(last));
        return;
      }
      parts.push(segment);
      return;
    }
    PATH_RE.lastIndex = 0;
    let last = 0;
    let m: RegExpExecArray | null;
    let matched = false;
    while ((m = PATH_RE.exec(segment)) !== null) {
      matched = true;
      if (m.index > last) parts.push(segment.slice(last, m.index));
      const chip = m[0];
      parts.push(
        <span
          key={'p' + key++}
          class="md-path"
          role="button"
          tabindex="0"
          onClick={(e: any) => {
            if (e?.preventDefault) e.preventDefault();
            if (e?.stopPropagation) e.stopPropagation();
            ctx.onPathClick?.(chip);
          }}
        >{chip}</span>,
      );
      last = m.index + chip.length;
      if (chip.length === 0) PATH_RE.lastIndex += 1;
    }
    if (!matched) {
      parts.push(segment);
    } else if (last < segment.length) {
      parts.push(segment.slice(last));
    }
  };
  if (runs.length === 1 && runs[0].start === 0 && runs[0].end === value.length && rich && hiddenAlt && isHiddenEmojiAlt(runs[0].emoji)) return null;
  let pos = 0;
  for (const r of runs) {
    if (r.start > pos) pushPlain(value.slice(pos, r.start));
    if (rich && hiddenAlt && isHiddenEmojiAlt(r.emoji)) { pos = r.end; continue; }
    const docId = getEmojiDocId(r.emoji) || undefined;
    parts.push(h(AstStandardEmoji, { key: 'e' + key++, emoji: r.emoji, docId, ctx }));
    pos = r.end;
  }
  if (pos < value.length) {
    const tail = value.slice(pos);
    if (!(rich && hiddenAlt && isHiddenEmojiAlt(tail.trim()))) pushPlain(tail);
  }
  if (parts.length === 0) {
    if (rich) return null;
    return <>{value}</>;
  }
  if (parts.length === 1 && typeof parts[0] === 'string') return <>{parts[0]}</>;
  return <Fragment>{parts}</Fragment>;
}

function AstCustomEmoji({ docId, alt, ctx }: { docId: string; alt: string; ctx: AstRenderContext }) {
  const emojiMode = useEmojiMode();
  const rich = ctx.emojiVariant === 'rich';
  const on = emojiMode.enabled && emojiMode.custom && emojiMode.animated && ctx.customEmojiEnabled !== false;
  const url = docUrlOf(ctx, docId);
  useEffect(() => {
    if (!rich) return;
    if (!emojiMode.enabled || !emojiMode.custom || !emojiMode.animated || url || !docId) return;
    const fire = () => {
      try {
        window.dispatchEvent(new CustomEvent('tg-fetch-custom-emoji', { detail: { ids: [String(docId)] } }));
      } catch {}
    };
    fire();
    const timer = window.setInterval(fire, 2500);
    return () => window.clearInterval(timer);
  }, [rich, docId, url, emojiMode.enabled, emojiMode.custom, emojiMode.animated]);
  if (rich) {
    if (normalizeEmoji(alt || '').startsWith('⬛')) return <span class="rich-ce-dot" data-doc-id={docId} />;
    if (ctx.hiddenAlt !== false && isHiddenEmojiAlt(alt)) return null;
    if (!on) return <>{alt}</>;
    if (String(url).startsWith('blob:ce')) return <img class="rich-ce-img" src={url} alt={alt} draggable={false} />;
    const source = ctx.sourceForDocId?.(docId);
    return (
      <span data-doc={docId} style="display:contents">
        <AnimatedEmoji docId={docId} url={url} alt={alt} size={ctx.emojiSize ?? 20} fontScaled={ctx.fontScaled !== false} source={source} />
      </span>
    );
  }
  const cls = ctx.customEmojiClass || 'md-emoji-custom';
  if (!on) {
    return <span class={cls} data-doc-id={docId} data-alt={alt}>{alt}</span>;
  }
  const style = ctx.emojiVariant === 'button'
    ? 'display:inline-block;vertical-align:middle'
    : 'display:inline-block;width:20px;height:20px;vertical-align:middle';
  return (
    <span class={cls} data-doc-id={docId} data-alt={alt} style={style}>
      <AnimatedEmoji docId={docId} url={url} alt={alt} size={ctx.emojiSize ?? 20} fontScaled={ctx.fontScaled !== false} documentSources={ctx.documentSources} />
    </span>
  );
}

function MarkdownImage({ node, ctx }: { node: Extract<TmdAstNode, { kind: 'image' }>; ctx: AstRenderContext }) {
  const raw = node.src || '';
  const [src, setSrc] = useState(raw);
  const imgRef = useRef<HTMLImageElement | null>(null);
  useEffect(() => {
    setSrc(raw);
    if (!raw || typeof fetch !== 'function') return;
    const kind = raw.startsWith('blob:') ? 'blob' : raw.startsWith('data:') ? 'data' : /^https?:\/\//i.test(raw) ? 'http' : raw.startsWith('//') ? 'proto-rel' : raw.startsWith('/') ? 'root-rel' : 'other';
    if (kind === 'blob' || kind === 'data') return;
    let url = raw.startsWith('//') && typeof location !== 'undefined' ? (location.protocol + raw) : raw;
    if (typeof location !== 'undefined' && url.startsWith(location.origin + '/')) url = url.slice(location.origin.length);
    let cancelled = false;
    let created = '';
    const attempt = (n: number) => {
      fetch(url, { mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer' }).then(async (resp) => {
        if (!resp.ok) throw new Error('HTTP ' + resp.status);
        const blob = await resp.blob();
        const len = Number(resp.headers.get('content-length') || '0');
        if (!blob.size) throw new Error('empty body');
        if (len && blob.size < len) throw new Error('truncated ' + blob.size + '/' + len);
        if (cancelled) return;
        const objUrl = URL.createObjectURL(blob);
        created = objUrl;
        setSrc(objUrl);
      }).catch((err) => {
        if (cancelled) return;
        if (n < 2) attempt(n + 1);
        else tmdLog.warn('[TmdView] md-image full fetch failed, keeping browser load: ' + url.slice(0, 120), err);
      });
    };
    attempt(0);
    return () => {
      cancelled = true;
      if (created) { try { URL.revokeObjectURL(created); } catch {} }
    };
  }, [raw]);

  const onClick = (e: any) => {
    try {
      if (!ctx.onOpenPhoto) return;
      const img = imgRef.current;
      const srcNow = img?.currentSrc || img?.getAttribute('src') || src || raw;
      if (!srcNow) return;
      if (e?.preventDefault) e.preventDefault();
      if (e?.stopPropagation) e.stopPropagation();
      const w = (img?.naturalWidth) || Number(img?.getAttribute('width')) || 0;
      const hh = (img?.naturalHeight) || Number(img?.getAttribute('height')) || 0;
      const source = { url: srcNow, width: w, height: hh };
      const spec: ImageSpec = { id: 'md:' + srcNow, thumbnail: source, medium: source, original: source, width: w, height: hh, maxSizeDownloaded: true };
      ctx.onOpenPhoto(spec, 0);
    } catch (err) {
      tmdLog.error('[TmdView] image click failed', err);
    }
  };

  return <img ref={(el: HTMLImageElement | null) => { imgRef.current = el; }} class="md-image" src={src} alt={node.alt || ''} title={node.title} onClick={ctx.onOpenPhoto ? onClick : undefined} />;
}

function AstQuote({ node, ctx }: { node: Extract<TmdAstNode, { kind: 'quote' }>; ctx: AstRenderContext }) {
  const [collapsed, setCollapsed] = useState(node.collapsed);
  useEffect(() => { setCollapsed(node.collapsed); }, [node.collapsed]);
  const cls = 'md-quote'
    + (node.collapsible ? ' md-quote_collapsible' : '')
    + (node.collapsible && collapsed ? ' md-quote_collapsed' : '');
  const onClick = (e: any) => {
    if (!node.collapsible) return;
    try {
      const target = e?.target as HTMLElement | null;
      if (target && typeof (target as any).closest === 'function') {
        if ((target as any).closest('a[href], button')) return;
      }
      if (e?.stopPropagation) e.stopPropagation();
      setCollapsed((v) => !v);
    } catch {}
  };
  const children = renderAstNodes(node.children, { ...ctx, paths: ctx.paths, inLink: ctx.inLink });
  return (
    <blockquote class={cls} onClick={onClick}>
      {node.collapsible ? <div class="md-quote-content">{children}</div> : children}
    </blockquote>
  );
}

function AstLink({ node, ctx }: { node: Extract<TmdAstNode, { kind: 'link' }>; ctx: AstRenderContext }) {
  const onClick = (e: any) => {
    try {
      if (!ctx.inTable) return;
      const href = node.href || '';
      if (!href.startsWith('#') || href.length < 2) return;
      if (e?.preventDefault) e.preventDefault();
      if (e?.stopPropagation) e.stopPropagation();
      ctx.onTableLinkClick?.(href.slice(1), e?.currentTarget as HTMLAnchorElement);
    } catch (err) {
      tmdLog.error('[TmdView] table click failed', err);
    }
  };
  return (
    <a class="md-link" href={node.href} title={node.title} target="_blank" rel="noopener noreferrer" onClick={ctx.onTableLinkClick ? onClick : undefined}>
      {renderAstNodes(node.children, { ...ctx, inLink: true, paths: false })}
    </a>
  );
}

function AstTable({ node, ctx }: { node: Extract<TmdAstNode, { kind: 'table' }>; ctx: AstRenderContext }) {
  const cellCtx = { ...ctx, inTable: true, paths: false };
  return (
    <table class="md-table">
      <thead>
        <tr>
          {node.header.map((cell, i) => (
            <th key={'th' + i} class="md-th">{renderAstNodes(cell, cellCtx)}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {node.rows.map((row, ri) => (
          <tr key={'tr' + ri}>
            {row.map((cell, ci) => (
              <td key={'td' + ri + '_' + ci} class="md-td">{renderAstNodes(cell, cellCtx)}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function AstList({ node, ctx }: { node: Extract<TmdAstNode, { kind: 'list' }>; ctx: AstRenderContext }) {
  const children = node.items.map((item, i) => (
    <li key={'li' + i} class="md-li">{renderAstNodes(item, ctx)}</li>
  ));
  if (node.ordered) {
    return <ol class="md-list md-list-ordered" start={node.start}>{children}</ol>;
  }
  return <ul class="md-list md-list-bullet">{children}</ul>;
}

function AstNodeView({ node, ctx }: { node: TmdAstNode; ctx: AstRenderContext }) {
  const kids = (children: TmdAstNode[], next?: AstRenderContext) => renderAstNodes(children, next || ctx);
  switch (node.kind) {
    case 'text':
      return <AstTextView value={node.value} ctx={ctx} />;
    case 'br':
      return <br />;
    case 'customEmoji':
      return <AstCustomEmoji docId={node.docId} alt={node.alt} ctx={ctx} />;
    case 'strong':
      return <strong class="md-strong">{kids(node.children)}</strong>;
    case 'emph':
      return <em class="md-em">{kids(node.children)}</em>;
    case 'underline':
      return <u class="md-u">{kids(node.children)}</u>;
    case 'strike':
      return <del class="md-del">{kids(node.children)}</del>;
    case 'spoiler':
      return <span class="md-spoiler">{kids(node.children)}</span>;
    case 'code':
      return <code class="md-code">{kids(node.children, { ...ctx, inCode: true, paths: false })}</code>;
    case 'link':
      return <AstLink node={node} ctx={ctx} />;
    case 'image':
      return <MarkdownImage node={node} ctx={ctx} />;
    case 'quote':
      return <AstQuote node={node} ctx={ctx} />;
    case 'codeBlock':
      return (
        <div class="md-codeblock-slot">
          <CodeBlock code={node.value} lang={node.lang} />
        </div>
      );
    case 'paragraph':
      return <p class="md-p">{kids(node.children)}</p>;
    case 'heading': {
      const lvl = Math.max(1, Math.min(6, node.level || 1));
      const tag = 'h' + lvl;
      return h(tag, { class: `md-h md-h${lvl}` }, kids(node.children));
    }
    case 'list':
      return <AstList node={node} ctx={ctx} />;
    case 'hr':
      return <hr class="md-hr" />;
    case 'table':
      return <AstTable node={node} ctx={ctx} />;
    default:
      return null;
  }
}

export function renderAstNodes(nodes: TmdAstNode[], ctx: AstRenderContext = {}): any {
  return nodes.map((node, i) => h(AstNodeView, { node, ctx, key: 'n' + i }));
}

export function TextAst({ nodes, ctx = {}, className = '' }: { nodes: TmdAstNode[]; ctx?: AstRenderContext; className?: string }) {
  return (
    <span class={className || undefined} style={className ? undefined : 'display:inline-flex;align-items:center;gap:4px;vertical-align:middle;color:inherit;flex-wrap:wrap'}>
      {renderAstNodes(nodes, ctx)}
    </span>
  );
}

export function plainTextAst(text: string): TmdAstNode[] {
  return text ? [{ kind: 'text', value: text }] : [];
}

export function InlineTextAst({ text, ctx }: { text: string; ctx: AstRenderContext }) {
  return <AstTextView value={text} ctx={ctx} />;
}

export { AstCustomEmoji as InlineCustomEmoji };
