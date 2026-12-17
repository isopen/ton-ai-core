import { serializePeer } from '@ton-ai/telegram/dist/types';
import {
  toggleReactionList,
  chosenReactionKeys,
  parseReactionKey,
  reactionListsEqual,
} from '@ton-ai/gram-ui';
import type { Message, MessageReaction, PeerInfo, PeerReactionConfig } from '@ton-ai/gram-ui';
import { getLogger } from '@ton-ai/gram-debug';
import type { GramState } from './gram-state';
import { setMessageCache, topicCacheKey, activeTopicId } from './gram-utils';

const log = getLogger('gram-browser:reactions');

const REACTION_CONFIG_TTL_MS = 5 * 60 * 1000;

interface PendingReactionRequest {
  key: string;
  s: GramState;
  peer: PeerInfo;
  peerKey: string;
  msgId: number;
  cacheKey: string;
  optimistic: MessageReaction[];
  desiredKeys: string[];
  confirmed: MessageReaction[];
  lastServer?: MessageReaction[];
  queued: boolean;
  inflight: boolean;
  finished: boolean;
  cancelled?: boolean;
  resetGen: number;
}

const pendingReactions = new Map<string, PendingReactionRequest>();

export function clearPendingReactions(): void {
  for (const entry of pendingReactions.values()) {
    entry.cancelled = true;
    entry.finished = true;
  }
  pendingReactions.clear();
}

export function peerKeyFromRawPeer(peer: any): string {
  if (!peer || typeof peer !== 'object') return '';
  if (peer._ === 'peerUser' && peer.user_id != null) return `user_${peer.user_id}`;
  if (peer._ === 'peerChat' && peer.chat_id != null) return `chat_${peer.chat_id}`;
  if (peer._ === 'peerChannel' && peer.channel_id != null) return `channel_${peer.channel_id}`;
  return '';
}

export function parseServerReactions(raw: any): MessageReaction[] | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  if (raw._ !== 'messageReactions' && !Array.isArray(raw.results)) return undefined;
  const results = Array.isArray(raw.results) ? raw.results : [];
  const out: MessageReaction[] = [];
  for (const rc of results) {
    if (!rc || typeof rc !== 'object') continue;
    const count = Number(rc.count) || 0;
    if (count <= 0) continue;
    const chosen = rc.chosen_order !== undefined && rc.chosen_order !== null;
    const reaction = rc.reaction || {};
    const chosenOrder = chosen ? Number(rc.chosen_order) : undefined;
    if (reaction._ === 'reactionEmoji' && typeof reaction.emoticon === 'string' && reaction.emoticon) {
      out.push({ emoji: reaction.emoticon, count, chosen, ...(chosenOrder !== undefined ? { chosenOrder } : {}) });
    } else if (reaction._ === 'reactionCustomEmoji' && reaction.document_id != null) {
      out.push({ emoji: '', documentId: String(reaction.document_id), count, chosen, ...(chosenOrder !== undefined ? { chosenOrder } : {}) });
    } else if (reaction._ === 'reactionPaid') {
      out.push({ emoji: '⭐', count, chosen: false, paid: true });
    }
  }
  return out;
}

export function parseChatReactions(raw: any): PeerReactionConfig | null {
  if (!raw || typeof raw !== 'object') return null;
  if (raw._ === 'chatReactionsNone') return { enabled: false };
  if (raw._ === 'chatReactionsAll') return { enabled: true, allowCustom: !!raw.allow_custom };
  if (raw._ === 'chatReactionsSome') {
    const allowedEmojis: string[] = [];
    const allowedCustomEmojis: string[] = [];
    for (const r of (Array.isArray(raw.reactions) ? raw.reactions : [])) {
      if (r?._ === 'reactionEmoji' && typeof r.emoticon === 'string' && r.emoticon) allowedEmojis.push(r.emoticon);
      else if (r?._ === 'reactionCustomEmoji' && r.document_id != null) allowedCustomEmojis.push(String(r.document_id));
    }
    return {
      enabled: true,
      allowedEmojis,
      allowedCustomEmojis,
      allowCustom: allowedCustomEmojis.length > 0,
    };
  }
  return null;
}

function markConfigLoaded(s: GramState, peerKey: string): void {
  s.reactionConfigsAtRef?.current?.set(peerKey, Date.now());
}

export function applyPeerReactionConfigFromFull(s: GramState, peer: PeerInfo, full: any): PeerReactionConfig | null {
  if (!peer || !full || typeof full !== 'object') return null;
  const peerKey = `${peer.type}_${peer.id}`;
  markConfigLoaded(s, peerKey);
  const raw = full.available_reactions;
  if (raw == null) return null;
  const cfg = parseChatReactions(raw);
  if (!cfg) return null;
  s.tgui.current?.dispatch({ type: 'SET_PEER_REACTION_CONFIG', peerKey, config: cfg });
  log.info('[reactions] config peer=' + peerKey + ' kind=' + String(raw._ || '?') + ' enabled=' + cfg.enabled + ' emoji=' + (cfg.allowedEmojis?.length ?? '-') + ' custom=' + (cfg.allowedCustomEmojis?.length ?? '-'));
  return cfg;
}

export async function fetchPeerReactionConfig(s: GramState, peer: PeerInfo, opts: { force?: boolean } = {}): Promise<void> {
  if (!peer || peer.id === '_debug_' || peer.id === '_settings_') return;
  if (peer.type === 'user') return;
  const peerKey = `${peer.type}_${peer.id}`;
  const now = Date.now();
  const at = s.reactionConfigsAtRef?.current?.get(peerKey) || 0;
  if (!opts.force && at && now - at < REACTION_CONFIG_TTL_MS) return;
  const inflight = s.reactionConfigsInFlightRef?.current;
  if (inflight) {
    if (inflight.has(peerKey)) return;
    inflight.add(peerKey);
  }
  const resetGen = s.reactionResetGenRef?.current ?? 0;
  try {
    const svc = s.tgService.current;
    if (!svc) return;
    let full: any = null;
    if (peer.type === 'channel') {
      const accessHash = peer.accessHash != null ? BigInt(peer.accessHash) : 0n;
      const res = await svc.callRpc('channels.getFullChannel', {
        channel: { _: 'inputChannel', channel_id: BigInt(peer.id), access_hash: accessHash },
      });
      full = res?.full_chat;
    } else {
      const res = await svc.callRpc('messages.getFullChat', { chat_id: BigInt(peer.id) });
      full = res?.full_chat;
    }
    if ((s.reactionResetGenRef?.current ?? 0) !== resetGen) return;
    if (full) applyPeerReactionConfigFromFull(s, peer, full);
    else markConfigLoaded(s, peerKey);
  } catch (e: any) {
    log.warn('[reactions] config fetch failed peer=' + peerKey + ': ' + (e?.message || String(e)));
  } finally {
    s.reactionConfigsInFlightRef?.current?.delete(peerKey);
  }
}

function requestReactionDocs(s: GramState, reactions: MessageReaction[]): void {
  const ids: string[] = [];
  for (const r of reactions) if (r.documentId) ids.push(String(r.documentId));
  if (ids.length === 0) return;
  try {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('tg-fetch-custom-emoji', { detail: { ids } }));
    }
  } catch {}
}

function activeCacheKey(s: GramState, peerKey: string): string {
  const sel = s.selectedPeerRef?.current;
  const selKey = sel ? `${sel.type}_${sel.id}` : '';
  if (selKey !== peerKey) return '';
  return topicCacheKey(peerKey, activeTopicId(s, peerKey));
}

export function writeMessageReactions(s: GramState, peerKey: string, msgId: number, reactions: MessageReaction[]): boolean {
  const activeKey = activeCacheKey(s, peerKey);
  const keys: string[] = [];
  for (const k of s.messagesCache.current.keys()) {
    if (k === peerKey || k.startsWith(peerKey + '|t')) keys.push(k);
  }
  let anyChanged = false;
  for (const key of keys) {
    const msgs = s.messagesCache.current.get(key);
    if (!Array.isArray(msgs)) continue;
    let changed = false;
    const next = msgs.map((m) => {
      if (Number(m.id) !== Number(msgId)) return m;
      if (reactionListsEqual(m.reactions, reactions)) return m;
      changed = true;
      return { ...m, reactions };
    });
    if (!changed) continue;
    anyChanged = true;
    setMessageCache(s, key, next);
    if (key === activeKey) {
      s.tgui.current?.dispatch({ type: 'SET_MESSAGE_REACTIONS', messageId: msgId, reactions, peerKey });
    }
  }
  if (anyChanged) requestReactionDocs(s, reactions);
  return anyChanged;
}

function findPending(peerKey: string, msgId: number): PendingReactionRequest | undefined {
  return pendingReactions.get(`${peerKey}:${msgId}`);
}

export function applyUpdateMessageReactions(s: GramState, upd: any): boolean {
  if (!upd || upd._ !== 'updateMessageReactions') return false;
  const peerKey = peerKeyFromRawPeer(upd.peer);
  const msgId = Number(upd.msg_id) || 0;
  if (!peerKey || !msgId) return false;
  const list = parseServerReactions(upd.reactions) || [];
  const pending = findPending(peerKey, msgId);
  if (pending) {
    pending.confirmed = list;
    pending.lastServer = list;
    return true;
  }
  return writeMessageReactions(s, peerKey, msgId, list);
}

export function extractReactionUpdate(res: any, peerKey: string, msgId: number): MessageReaction[] | undefined {
  if (!res || typeof res !== 'object') return undefined;
  const seen = new WeakSet<object>();
  const visit = (value: any, depth: number): MessageReaction[] | undefined => {
    if (!value || typeof value !== 'object' || depth > 8) return undefined;
    if (seen.has(value)) return undefined;
    seen.add(value);
    if (Array.isArray(value)) {
      for (const item of value) {
        const found = visit(item, depth + 1);
        if (found) return found;
      }
      return undefined;
    }
    const node = value as any;
    if (node._ === 'updateMessageReactions') {
      if (peerKeyFromRawPeer(node.peer) === peerKey && Number(node.msg_id) === Number(msgId)) {
        const parsed = parseServerReactions(node.reactions);
        if (parsed) return parsed;
      }
    }
    if (Array.isArray(node.updates)) {
      const found = visit(node.updates, depth + 1);
      if (found) return found;
    }
    if (node.update && typeof node.update === 'object') {
      const found = visit(node.update, depth + 1);
      if (found) return found;
    }
    for (const key of ['data', 'result']) {
      if (node[key] && typeof node[key] === 'object') {
        const found = visit(node[key], depth + 1);
        if (found) return found;
      }
    }
    return undefined;
  };
  return visit(res, 0);
}

function sameKeys(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function reactionWireList(keys: string[]): Array<Record<string, any>> {
  const out: Array<Record<string, any>> = [];
  for (const key of keys) {
    const parsed = parseReactionKey(key);
    if (parsed.paid) continue;
    if (parsed.documentId) {
      try {
        out.push({ _: 'reactionCustomEmoji', document_id: BigInt(parsed.documentId) });
      } catch {
        out.push({ _: 'reactionCustomEmoji', document_id: parsed.documentId });
      }
    } else if (parsed.emoji) {
      out.push({ _: 'reactionEmoji', emoticon: parsed.emoji });
    }
  }
  return out;
}

function rollbackPending(entry: PendingReactionRequest): void {
  pendingReactions.delete(entry.key);
  entry.finished = true;
  writeMessageReactions(entry.s, entry.peerKey, entry.msgId, entry.confirmed);
}

async function pumpReactionQueue(entry: PendingReactionRequest): Promise<void> {
  if (entry.inflight) return;
  entry.inflight = true;
  try {
    while (entry.queued && !entry.cancelled) {
      entry.queued = false;
      const sentKeys = entry.desiredKeys.slice();
      const svc = entry.s.tgService.current;
      if (!svc) {
        rollbackPending(entry);
        return;
      }
      const params: Record<string, any> = {
        peer: serializePeer(entry.peer),
        msg_id: entry.msgId,
      };
      const reaction = reactionWireList(sentKeys);
      if (reaction.length > 0) params.reaction = reaction;
      try {
        const res = await svc.callRpc('messages.sendReaction', params);
        const stale = () => entry.cancelled || (entry.s.reactionResetGenRef?.current ?? 0) !== entry.resetGen;
        if (stale()) return;
        let serverList = extractReactionUpdate(res, entry.peerKey, entry.msgId);
        if (!serverList) {
          try {
            const fresh = await svc.callRpc('messages.getMessagesReactions', {
              peer: serializePeer(entry.peer),
              id: [entry.msgId],
            });
            if (stale()) return;
            serverList = extractReactionUpdate(fresh, entry.peerKey, entry.msgId);
          } catch {}
        }
        if (stale()) return;
        if (serverList) entry.confirmed = serverList;
        if (entry.queued || !sameKeys(entry.desiredKeys, sentKeys)) continue;
        const finalList = serverList || entry.lastServer || entry.optimistic;
        entry.finished = true;
        pendingReactions.delete(entry.key);
        writeMessageReactions(entry.s, entry.peerKey, entry.msgId, finalList);
        return;
      } catch (e: any) {
        if (entry.cancelled || (entry.s.reactionResetGenRef?.current ?? 0) !== entry.resetGen) return;
        if (entry.queued) continue;
        log.warn('[reactions] sendReaction failed peer=' + entry.peerKey + ' msg=' + entry.msgId + ': ' + (e?.message || String(e)));
        rollbackPending(entry);
        entry.s.tgui.current?.setError?.(String(e?.message || e));
        return;
      }
    }
    if (pendingReactions.get(entry.key) === entry) {
      entry.finished = true;
      pendingReactions.delete(entry.key);
    }
  } finally {
    entry.inflight = false;
    if (!entry.finished && !entry.cancelled && entry.queued && pendingReactions.get(entry.key) === entry) {
      void pumpReactionQueue(entry);
    }
  }
}

function findMessageCache(s: GramState, peerKey: string, msgId: number): { cacheKey: string; message: Message } | null {
  const activeKey = topicCacheKey(peerKey, activeTopicId(s, peerKey));
  const ordered: string[] = [];
  if (s.messagesCache.current.has(activeKey)) ordered.push(activeKey);
  for (const key of s.messagesCache.current.keys()) {
    if (key === peerKey || key.startsWith(peerKey + '|t')) {
      if (!ordered.includes(key)) ordered.push(key);
    }
  }
  for (const key of ordered) {
    const list = s.messagesCache.current.get(key);
    if (!Array.isArray(list)) continue;
    const msg = list.find((m) => Number(m.id) === Number(msgId));
    if (msg) return { cacheKey: key, message: msg };
  }
  return null;
}

export function handleReactionClick(s: GramState, detail: any): boolean {
  const peer = s.selectedPeerRef?.current;
  if (!peer || peer.id === '_debug_' || peer.id === '_settings_') return false;
  const peerKey = `${peer.type}_${peer.id}`;
  if (detail?.peerKey && String(detail.peerKey) !== peerKey) return false;
  const cfg = s.tgui.current?.state?.peerReactionConfigs?.[peerKey];
  if (cfg && cfg.enabled === false) return false;
  const msgId = Number(detail?.messageId);
  if (!Number.isFinite(msgId) || msgId <= 0) return false;
  const emoji = typeof detail?.emoji === 'string' ? detail.emoji : '';
  if (!emoji) return false;
  const found = findMessageCache(s, peerKey, msgId);
  if (!found) {
    log.debug('[reactions] message not in cache peer=' + peerKey + ' msg=' + msgId);
    return false;
  }
  const entryKey = `${peerKey}:${msgId}`;
  let entry = pendingReactions.get(entryKey);
  if (!entry) {
    const base = Array.isArray(found.message.reactions) ? found.message.reactions : [];
    const optimistic = toggleReactionList(base, emoji);
    entry = {
      key: entryKey,
      s,
      peer,
      peerKey,
      msgId,
      cacheKey: found.cacheKey,
      optimistic,
      desiredKeys: chosenReactionKeys(optimistic),
      confirmed: base.map((r) => ({ ...r })),
      queued: false,
      inflight: false,
      finished: false,
      resetGen: s.reactionResetGenRef?.current ?? 0,
    };
    pendingReactions.set(entryKey, entry);
  } else {
    entry.s = s;
    entry.peer = peer;
    entry.optimistic = toggleReactionList(entry.optimistic, emoji);
    entry.desiredKeys = chosenReactionKeys(entry.optimistic);
  }
  entry.queued = true;
  writeMessageReactions(s, peerKey, msgId, entry.optimistic);
  if (!entry.inflight) void pumpReactionQueue(entry);
  return true;
}
