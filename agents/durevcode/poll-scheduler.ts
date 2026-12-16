export const IDLE_POLL_MULTIPLIER = 5;
export const SSE_RECONCILE_MULTIPLIER = 3;
export const WAKE_DEBOUNCE_MS = 150;

export interface SessionPollState {
    finalized: boolean;
    stopMessageId: number | null;
    stopButtonOn: boolean;
    promptQueue: string[];
    cliRun: unknown;
    confirming: unknown;
    thinkingActive: boolean;
    pending: unknown[];
    pendingTodos: boolean;
    knownQuestions: string[];
    knownPerms: string[];
    turnPending: boolean;
    liveTool: { done: boolean } | null;
    liveCandidates: Map<string, unknown>;
    priorityReplies: unknown[];
}

export function isBusyPollState(state: SessionPollState): boolean {
    if (!state.finalized) return true;
    return state.stopMessageId !== null
        || state.stopButtonOn
        || state.promptQueue.length > 0
        || state.cliRun !== null
        || state.confirming !== null
        || state.thinkingActive
        || state.pending.length > 0
        || state.pendingTodos
        || state.knownQuestions.length > 0
        || state.knownPerms.length > 0
        || state.turnPending
        || (state.liveTool !== null && !state.liveTool.done)
        || state.liveCandidates.size > 0
        || state.priorityReplies.length > 0;
}

export function sessionPollDelayMs(
    state: SessionPollState,
    pollMs: number,
    options?: { eventStreamConnected?: boolean },
): number {
    const base = Math.max(1, Math.floor(pollMs));
    if (!isBusyPollState(state)) return base * IDLE_POLL_MULTIPLIER;
    return options?.eventStreamConnected ? base * SSE_RECONCILE_MULTIPLIER : base;
}

export function pendingWakeDelayMs(nextPollAt: number, now: number, pollMs: number): number | null {
    const until = nextPollAt - now;
    if (until <= 0) return 0;
    const base = Math.max(1, Math.floor(pollMs));
    if (until <= base) return null;
    return Math.min(WAKE_DEBOUNCE_MS, until);
}
