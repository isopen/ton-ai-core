import type { WorkerTelegramService } from '@/utils/worker-telegram-service';
import type { TelegramUI, PeerInfo, Dialog, DialogFilterInfo, ArchiveFolder, Message, SelectedTopic, ForumTopic } from '@ton-ai/gram-ui';

export interface DialogNextOffset {
  offsetId: number;
  offsetDate: number;
  offsetPeer: any;
}

export interface GramState {
  sessionIdRef: { current: string };
  tgService: { current: WorkerTelegramService | null };
  tgui: { current: TelegramUI | null };
  loadStringsRef: { current: (code?: string) => Promise<void> };
  selectedPeerRef: { current: PeerInfo | null };
  selectedTopicRef: { current: SelectedTopic | null };
  topicsCacheRef: { current: Map<string, ForumTopic[]> };
  scrollRestoreRef: { current: Map<string, number> };
  messagesCache: { current: Map<string, Message[]> };
  dialogsRef: { current: Dialog[] };
  archivedDialogsRef: { current: Dialog[] };
  archiveFolderRef: { current: ArchiveFolder | null };
  archiveLoadedRef: { current: boolean };
  archiveNextOffsetRef: { current: DialogNextOffset | null };
  archiveFetchRef: { current: Promise<void> | null };
  archivePendingRef: { current: Map<string, number> };
  archiveMoveSeqRef: { current: Map<string, number> };
  dialogFiltersRef: { current: DialogFilterInfo[] };
  dialogFiltersLoadedRef: { current: boolean };
  dialogFiltersFetchRef: { current: Promise<void> | null };
  storiesFetchRef: { current: { inFlight: boolean; lastAt: number; pendingForce?: boolean; pendingTimer?: ReturnType<typeof setTimeout> | null } };
  storyMediaUrlsRef: { current: Map<string, string> };
  reactionConfigsAtRef: { current: Map<string, number> };
  reactionConfigsInFlightRef: { current: Set<string> };
  reactionResetGenRef: { current: number };
  dialogsLoadedRef: { current: boolean };
  typingTimers: { current: Map<string, ReturnType<typeof setTimeout>> };
  typingMap: { current: Map<string, Map<string, { userId: string; userName: string; action: string; ts: number }>> };
  lastDialogTyping: { current: Map<string, string> };
  lastHeaderTyping: { current: string };
  userNameMap: { current: Map<string, string> };
  peerInfoMap: { current: Map<string, { firstName?: string; lastName?: string; username?: string; title?: string }> };
  readOutboxMap: { current: Map<string, number> };
  readInboxMap: { current: Map<string, number> };
  readTopicMap?: { current: Map<string, number> };
  loadingHistoryRef: { current: Set<string> };
  historyInitRef: { current: Set<string> };
  maxFetchedIdRef: { current: Map<string, number> };
  dialogsFlushRef: { current: number | null };
  messageFlushRef: { current: number | null };
  scrollReadRef: { current: ReturnType<typeof setTimeout> | null };
  readRetryTimersRef: { current: ReturnType<typeof setTimeout>[] };
  scrollReadElRef: { current: HTMLElement | null };
  scrollReadHandlerRef: { current: (() => void) | null };
  selfUserIdFetchedRef: { current: boolean };
  orphanedDialogsRef: { current: Map<string, { dialog: Dialog; ts: number }> };
  historyEndRef: { current: Set<string> };
  reloadHistoryRef: { current: (() => void) | null };
  loadStringsSeq: number;
  cleanupFns: (() => void)[];
  cancelDocumentDownloads: () => void;
}

export function createGramState(): GramState {
  return {
    sessionIdRef: { current: '' },
    tgService: { current: null },
    tgui: { current: null },
    loadStringsRef: { current: async () => {} },
    selectedPeerRef: { current: null },
    selectedTopicRef: { current: null },
    topicsCacheRef: { current: new Map() },
    scrollRestoreRef: { current: new Map() },
    messagesCache: { current: new Map() },
    dialogsRef: { current: [] },
    archivedDialogsRef: { current: [] },
    archiveFolderRef: { current: null },
    archiveLoadedRef: { current: false },
    archiveNextOffsetRef: { current: null },
    archiveFetchRef: { current: null },
    archivePendingRef: { current: new Map() },
    archiveMoveSeqRef: { current: new Map() },
    dialogFiltersRef: { current: [] },
    dialogFiltersLoadedRef: { current: false },
    dialogFiltersFetchRef: { current: null },
    storiesFetchRef: { current: { inFlight: false, lastAt: 0 } },
    storyMediaUrlsRef: { current: new Map() },
    reactionConfigsAtRef: { current: new Map() },
    reactionConfigsInFlightRef: { current: new Set() },
    reactionResetGenRef: { current: 0 },
    dialogsLoadedRef: { current: false },
    typingTimers: { current: new Map() },
    typingMap: { current: new Map() },
    lastDialogTyping: { current: new Map() },
    lastHeaderTyping: { current: '' },
    userNameMap: { current: new Map() },
    peerInfoMap: { current: new Map() },
    readOutboxMap: { current: new Map() },
    readInboxMap: { current: new Map() },
    readTopicMap: { current: new Map() },
    loadingHistoryRef: { current: new Set() },
    historyInitRef: { current: new Set() },
    maxFetchedIdRef: { current: new Map() },
    dialogsFlushRef: { current: null },
    messageFlushRef: { current: null },
    scrollReadRef: { current: null },
    readRetryTimersRef: { current: [] },
    scrollReadElRef: { current: null },
    scrollReadHandlerRef: { current: null },
    selfUserIdFetchedRef: { current: false },
    orphanedDialogsRef: { current: new Map() },
    historyEndRef: { current: new Set() },
    reloadHistoryRef: { current: null },
    loadStringsSeq: 0,
    cleanupFns: [],
    cancelDocumentDownloads: () => {},
  };
}
