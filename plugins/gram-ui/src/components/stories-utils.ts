import type { PeerInfo, PeerStories, StoryItemView, StoryViewerState } from '../types.js';
import { buildPeerBlurThumb, peerKeyOf } from '../utils.js';

export type StoryMediaKind = 'photo' | 'video' | 'unsupported';

export function storyKey(peerKey: string, storyId: number): string {
  return `story:${peerKey}:${storyId}`;
}

function peerInfoOf(peer: any, users: Map<string, any>, chats: Map<string, any>): PeerInfo | null {
  if (!peer) return null;
  const id = String(peer.user_id ?? peer.chat_id ?? peer.channel_id ?? '');
  if (!id) return null;
  if (peer._ === 'peerUser') {
    const u = users.get(id);
    return {
      type: 'user',
      id,
      accessHash: u?.access_hash != null ? String(u.access_hash) : undefined,
      firstName: u?.first_name,
      lastName: u?.last_name,
      username: u?.username,
      blurUrl: u?.photo ? (buildPeerBlurThumb(u.photo) || undefined) : undefined,
      photoId: u?.photo?.photo_id ? String(u.photo.photo_id) : undefined,
      photo: u?.photo,
    };
  }
  if (peer._ === 'peerChat') {
    const c = chats.get(id);
    return {
      type: 'chat',
      id,
      title: c?.title,
      blurUrl: c?.photo ? (buildPeerBlurThumb(c.photo) || undefined) : undefined,
      photoId: c?.photo?.photo_id ? String(c.photo.photo_id) : undefined,
      photo: c?.photo,
    };
  }
  if (peer._ === 'peerChannel') {
    const c = chats.get(id);
    return {
      type: 'channel',
      id,
      accessHash: c?.access_hash != null ? String(c.access_hash) : undefined,
      title: c?.title,
      username: c?.username,
      blurUrl: c?.photo ? (buildPeerBlurThumb(c.photo) || undefined) : undefined,
      photoId: c?.photo?.photo_id ? String(c.photo.photo_id) : undefined,
      photo: c?.photo,
    };
  }
  return null;
}

export function storyItemFromRaw(raw: any): StoryItemView | null {
  if (!raw || raw._ === 'storyItemDeleted' || typeof raw.id !== 'number') return null;
  if (raw._ === 'storyItemSkipped') {
    if (!raw.live) return null;
    return {
      id: raw.id,
      date: typeof raw.date === 'number' ? raw.date : 0,
      expireDate: typeof raw.expire_date === 'number' ? raw.expire_date : undefined,
      out: false,
      pinned: false,
      closeFriends: false,
      live: true,
    };
  }
  const sent = raw.sent_reaction;
  return {
    id: raw.id,
    date: typeof raw.date === 'number' ? raw.date : 0,
    expireDate: typeof raw.expire_date === 'number' ? raw.expire_date : undefined,
    caption: typeof raw.caption === 'string' && raw.caption ? raw.caption : undefined,
    entities: Array.isArray(raw.entities) ? raw.entities : undefined,
    media: raw.media,
    out: !!raw.out,
    pinned: !!raw.pinned,
    closeFriends: !!raw.close_friends,
    min: !!raw.min,
    viewsCount: typeof raw.views?.count === 'number' ? raw.views.count : undefined,
    sentReaction: sent?._ === 'reactionEmoji' && typeof sent.emoticon === 'string' ? sent.emoticon : undefined,
  };
}

export function storiesFromAllStories(raw: any, selfUserId: string): PeerStories[] {
  if (!raw || raw._ !== 'stories.allStories' || !Array.isArray(raw.peer_stories)) return [];
  const users = new Map<string, any>();
  for (const u of raw.users || []) users.set(String(u.id), u);
  const chats = new Map<string, any>();
  for (const c of raw.chats || []) chats.set(String(c.id), c);
  const entries: PeerStories[] = [];
  for (const ps of raw.peer_stories) {
    const peer = peerInfoOf(ps?.peer, users, chats);
    if (!peer) continue;
    const items: StoryItemView[] = [];
    for (const rawItem of ps.stories || []) {
      const item = storyItemFromRaw(rawItem);
      if (item) items.push(item);
    }
    if (items.length === 0) continue;
    const mine = items.some((item) => item.out) || (!!selfUserId && peer.type === 'user' && peer.id === selfUserId);
    const live = items.some((item) => item.live);
    entries.push({
      peer,
      maxReadId: Number(ps.max_read_id) || 0,
      mine,
      ...(live ? { live: true } : {}),
      ...((!!ps.hidden || !!(raw as any).hidden) ? { hidden: true } : {}),
      stories: items,
    });
  }
  const visible = entries.filter((e) => !e.hidden);
  const decorated = visible.map((entry, index) => ({ entry, index }));
  decorated.sort((a, b) => {
    if (a.entry.mine !== b.entry.mine) return a.entry.mine ? -1 : 1;
    const aUnseen = isEntryUnseen(a.entry);
    const bUnseen = isEntryUnseen(b.entry);
    if (aUnseen !== bUnseen) return aUnseen ? -1 : 1;
    const aChangelog = a.entry.peer.type === 'user' && a.entry.peer.id === '777000';
    const bChangelog = b.entry.peer.type === 'user' && b.entry.peer.id === '777000';
    if (aChangelog !== bChangelog) return aChangelog ? -1 : 1;
    return a.index - b.index;
  });
  return [...decorated.map((d) => d.entry), ...entries.filter((e) => e.hidden)];
}

export function isEntryUnseen(entry: PeerStories): boolean {
  if (entry.mine) return false;
  return entry.stories.some((item) => item.id > entry.maxReadId);
}

export function firstUnseenIndex(entry: PeerStories): number {
  if (entry.mine) return 0;
  const index = entry.stories.findIndex((item) => item.id > entry.maxReadId);
  return index >= 0 ? index : 0;
}

export function entryByKey(entries: PeerStories[], peerKey: string): PeerStories | null {
  return entries.find((entry) => peerKeyOf(entry.peer) === peerKey) || null;
}

export type DialogStoryRing = 'unseen' | 'close' | 'seen';

export function dialogStoryInfo(entries: PeerStories[], peer: PeerInfo): { viewer: StoryViewerState; ring: DialogStoryRing } | null {
  const entry = entryByKey(entries, peerKeyOf(peer));
  if (!entry || entry.hidden || entry.stories.length === 0) return null;
  const ring: DialogStoryRing = isEntryUnseen(entry)
    ? (entry.stories.some((item) => item.closeFriends) ? 'close' : 'unseen')
    : 'seen';
  return { viewer: { peerKey: peerKeyOf(peer), index: firstUnseenIndex(entry) }, ring };
}

export function resolveNext(entries: PeerStories[], peerKey: string, index: number): StoryViewerState | null {
  const entryIndex = entries.findIndex((entry) => peerKeyOf(entry.peer) === peerKey);
  if (entryIndex < 0) return null;
  const entry = entries[entryIndex];
  if (entry.hidden) return null;
  if (index < entry.stories.length - 1) return { peerKey, index: index + 1 };
  const next = entries.slice(entryIndex + 1).find((candidate) => !candidate.hidden && candidate.stories.length > 0);
  if (!next) return null;
  return { peerKey: peerKeyOf(next.peer), index: firstUnseenIndex(next) };
}

export function resolvePrev(entries: PeerStories[], peerKey: string, index: number): StoryViewerState {
  const entryIndex = entries.findIndex((entry) => peerKeyOf(entry.peer) === peerKey);
  if (entryIndex < 0) return { peerKey, index: 0 };
  const entry = entries[entryIndex];
  if (entry.hidden) return { peerKey, index: 0 };
  if (index > 0) return { peerKey, index: index - 1 };
  const prev = [...entries.slice(0, entryIndex)].reverse().find((candidate) => !candidate.hidden && candidate.stories.length > 0);
  if (!prev) return { peerKey, index: 0 };
  return { peerKey: peerKeyOf(prev.peer), index: prev.stories.length - 1 };
}

export function clampStoryViewer(entries: PeerStories[], viewer: StoryViewerState | null): StoryViewerState | null {
  if (!viewer) return null;
  const entry = entryByKey(entries, viewer.peerKey);
  if (!entry || entry.hidden || entry.stories.length === 0) return null;
  const last = entry.stories.length - 1;
  if (viewer.index < 0) return { peerKey: viewer.peerKey, index: 0 };
  if (viewer.index > last) return { peerKey: viewer.peerKey, index: last };
  return viewer;
}

export function storyMediaKind(item: StoryItemView): StoryMediaKind {
  const media: any = item.media;
  if (!media) return 'unsupported';
  if (media.photo) return 'photo';
  const doc = media.document;
  if (doc) {
    const mime = String(doc.mime_type || '');
    if (mime.startsWith('video/')) return 'video';
  }
  return 'unsupported';
}

const PHOTO_PRIO = ['y', 'x', 'w', 'm', 's', 'a', 'b', 'c', 'd'];

export function storyPhotoUrl(photo: any): string {
  const sizes = Array.isArray(photo?.sizes) ? photo.sizes : [];
  for (const type of PHOTO_PRIO) {
    const found = sizes.find((s: any) => s?.type === type && s.url);
    if (found) return String(found.url);
  }
  const any = sizes.find((s: any) => s?.url);
  return any ? String(any.url) : '';
}

const PHOTO_LARGE_PRIO = ['y', 'w', 'x', 'v', 'u', 'm'];
const PHOTO_THUMB_PRIO = ['s', 'a'];

export function storyLargePhotoUrl(photo: any): string {
  const sizes = Array.isArray(photo?.sizes) ? photo.sizes : [];
  for (const type of PHOTO_LARGE_PRIO) {
    const found = sizes.find((s: any) => s?.type === type && s.url);
    if (found) return String(found.url);
  }
  return '';
}

export function storyThumbPhotoUrl(photo: any): string {
  const sizes = Array.isArray(photo?.sizes) ? photo.sizes : [];
  for (const type of PHOTO_THUMB_PRIO) {
    const found = sizes.find((s: any) => s?.type === type && s.url);
    if (found) return String(found.url);
  }
  return '';
}

export function storyThumbSizeType(photo: any): string {
  const sizes = Array.isArray(photo?.sizes) ? photo.sizes : [];
  for (const type of PHOTO_THUMB_PRIO) {
    const found = sizes.find((s: any) => s?.type === type && !s.url && !s.src && s._ !== 'photoStrippedSize' && s._ !== 'photoCachedSize');
    if (found) return type;
  }
  return '';
}

export function storyVideoDuration(document: any): number | undefined {
  const attrs = Array.isArray(document?.attributes) ? document.attributes : [];
  const found = attrs.find((a: any) => a?._ === 'documentAttributeVideo' && typeof a.duration === 'number');
  return found ? found.duration : undefined;
}

export function storyVideoDocuments(media: any): any[] {
  const docs: any[] = [];
  const main = media?.document;
  if (main) docs.push(main);
  if (Array.isArray(media?.alt_documents)) {
    for (const alt of media.alt_documents) {
      if (alt && !docs.includes(alt)) docs.push(alt);
    }
  }
  return docs;
}

const CODEC_PARAMS: Record<string, string> = {
  avc: 'avc1.42E01E',
  h264: 'avc1.42E01E',
  hvc: 'hvc1',
  hev: 'hvc1',
  h265: 'hvc1',
  vp9: 'vp09.00.10.08',
  vp09: 'vp09.00.10.08',
  av01: 'av01.0.05M.08',
  av1: 'av01.0.05M.08',
};

export function guessVideoCodec(document: any): string {
  const attrs = Array.isArray(document?.attributes) ? document.attributes : [];
  const videoAttr = attrs.find((a: any) => a?._ === 'documentAttributeVideo');
  const raw = String(videoAttr?.video_codec || '').toLowerCase();
  if (!raw) return '';
  for (const [prefix, param] of Object.entries(CODEC_PARAMS)) {
    if (raw.startsWith(prefix) || raw.includes(prefix)) return param;
  }
  return '';
}

export function orderStoryVideoDocuments(media: any, canPlay: (codec: string) => boolean): any[] {
  const docs = storyVideoDocuments(media);
  const rank = (doc: any): number => {
    const codec = guessVideoCodec(doc);
    if (!codec) return 1;
    return canPlay(codec) ? 0 : 2;
  };
  return docs
    .map((doc, index) => ({ doc, index, rank: rank(doc), size: typeof doc?.size === 'number' && doc.size > 0 ? doc.size : Infinity }))
    .sort((a, b) => {
      if (a.rank !== b.rank) return a.rank - b.rank;
      if (a.rank > 0 && a.index !== b.index) return b.index - a.index;
      if (a.size !== b.size) return a.size < b.size ? -1 : 1;
      return a.index - b.index;
    })
    .map((entry) => entry.doc);
}
