import type { MessageReaction } from './types.js';

export const PAID_REACTION_KEY = 'paid';

export function reactionKey(r: MessageReaction): string {
  if (r.documentId) return 'custom:' + r.documentId;
  if (r.paid) return PAID_REACTION_KEY;
  return r.emoji;
}

export interface ParsedReactionKey {
  emoji: string;
  documentId?: string;
  paid?: boolean;
}

export function parseReactionKey(key: string): ParsedReactionKey {
  if (key.startsWith('custom:')) {
    const documentId = key.slice('custom:'.length);
    return { emoji: '', documentId };
  }
  if (key === PAID_REACTION_KEY) return { emoji: '⭐', paid: true };
  return { emoji: key };
}

function nextChosenOrder(list: MessageReaction[]): number {
  let max = -1;
  let unknown = 0;
  for (const r of list) {
    if (!r.chosen) continue;
    if (typeof r.chosenOrder === 'number') max = Math.max(max, r.chosenOrder);
    else unknown++;
  }
  return max >= 0 ? max + 1 : unknown;
}

function enforceMaxChosen(base: MessageReaction[], targetKey: string | null, maxChosen: number): void {
  if (!(maxChosen > 0)) return;
  const others = base.filter((r) => r.chosen && !r.paid && reactionKey(r) !== targetKey);
  const allowedOthers = Math.max(0, maxChosen - 1);
  if (others.length <= allowedOthers) return;
  const sorted = others.slice().sort((a, b) => {
    const ao = typeof a.chosenOrder === 'number' ? a.chosenOrder : -1;
    const bo = typeof b.chosenOrder === 'number' ? b.chosenOrder : -1;
    return ao - bo;
  });
  const removeKeys = new Set(sorted.slice(0, others.length - allowedOthers).map(reactionKey));
  for (let i = base.length - 1; i >= 0; i--) {
    const r = base[i];
    if (!r.chosen || r.paid || !removeKeys.has(reactionKey(r))) continue;
    if (r.count <= 1) base.splice(i, 1);
    else base[i] = { ...r, chosen: false, chosenOrder: undefined, count: r.count - 1 };
  }
}

export function toggleReactionList(list: MessageReaction[] | undefined, key: string, opts: { maxChosen?: number } = {}): MessageReaction[] {
  const base = Array.isArray(list) ? list.map((r) => ({ ...r })) : [];
  const parsed = parseReactionKey(key);
  if (parsed.paid) return base;
  const maxChosen = opts.maxChosen ?? 1;
  const idx = base.findIndex((r) => reactionKey(r) === key);
  if (idx >= 0) {
    const current = base[idx];
    if (current.chosen) {
      if (current.count <= 1) base.splice(idx, 1);
      else base[idx] = { ...current, chosen: false, chosenOrder: undefined, count: current.count - 1 };
      return base;
    }
    enforceMaxChosen(base, key, maxChosen);
    const at = base.findIndex((r) => reactionKey(r) === key);
    if (at >= 0) {
      base[at] = { ...base[at], chosen: true, count: base[at].count + 1, chosenOrder: nextChosenOrder(base) };
    }
    return base;
  }
  enforceMaxChosen(base, key, maxChosen);
  base.push({
    emoji: parsed.emoji,
    ...(parsed.documentId ? { documentId: parsed.documentId } : {}),
    count: 1,
    chosen: true,
    chosenOrder: nextChosenOrder(base),
  });
  return base;
}

export function chosenReactionKeys(list: MessageReaction[] | undefined): string[] {
  const items = (list || [])
    .map((r, idx) => ({ r, idx }))
    .filter((x) => x.r.chosen && !x.r.paid);
  items.sort((a, b) => {
    const ao = typeof a.r.chosenOrder === 'number' ? a.r.chosenOrder : a.idx;
    const bo = typeof b.r.chosenOrder === 'number' ? b.r.chosenOrder : b.idx;
    return ao - bo || a.idx - b.idx;
  });
  return items.map((x) => reactionKey(x.r));
}

export function reactionListsEqual(a: MessageReaction[] | undefined, b: MessageReaction[] | undefined): boolean {
  if (a === b) return true;
  const left = Array.isArray(a) ? a : [];
  const right = Array.isArray(b) ? b : [];
  if (left.length !== right.length) return false;
  for (let i = 0; i < left.length; i++) {
    const x = left[i];
    const y = right[i];
    if (x.emoji !== y.emoji || x.count !== y.count || !!x.chosen !== !!y.chosen) return false;
    if ((x.documentId || '') !== (y.documentId || '')) return false;
    if (!!x.paid !== !!y.paid) return false;
    if ((x.chosenOrder ?? 0) !== (y.chosenOrder ?? 0)) return false;
  }
  return true;
}

export function customReactionDocIds(list: MessageReaction[] | undefined): string[] {
  const out: string[] = [];
  for (const r of list || []) {
    if (r.documentId) out.push(String(r.documentId));
    else if (r.emoji) {
      const m = /^custom:(.+)$/.exec(r.emoji);
      if (m) out.push(m[1]);
    }
  }
  return out;
}
