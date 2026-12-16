import { strict as assert } from 'assert';
import { IDLE_POLL_MULTIPLIER, SSE_RECONCILE_MULTIPLIER, WAKE_DEBOUNCE_MS, isBusyPollState, pendingWakeDelayMs, sessionPollDelayMs, SessionPollState } from '../poll-scheduler';

function state(over: Partial<SessionPollState> = {}): SessionPollState {
    return {
        finalized: false,
        stopMessageId: null,
        stopButtonOn: false,
        promptQueue: [],
        cliRun: null,
        confirming: null,
        thinkingActive: false,
        pending: [],
        pendingTodos: false,
        knownQuestions: [],
        knownPerms: [],
        turnPending: false,
        liveTool: null,
        liveCandidates: new Map(),
        priorityReplies: [],
        ...over,
    };
}

describe('poll scheduler', () => {
    test('active and unfinalized sessions keep the base poll cadence', () => {
        assert.equal(isBusyPollState(state()), true);
        assert.equal(sessionPollDelayMs(state(), 1000), 1000);
        assert.equal(sessionPollDelayMs(state({ finalized: true, stopMessageId: 42 }), 1000), 1000);
        assert.equal(sessionPollDelayMs(state({ finalized: true, stopButtonOn: true }), 1000), 1000);
        assert.equal(sessionPollDelayMs(state({ finalized: true, promptQueue: ['x'] }), 1000), 1000);
        assert.equal(sessionPollDelayMs(state({ finalized: true, priorityReplies: [{}] }), 1000), 1000);
    });

    test('settled finalized sessions fall back to the idle backup cadence', () => {
        const idle = state({ finalized: true });
        assert.equal(isBusyPollState(idle), false);
        assert.equal(sessionPollDelayMs(idle, 1000), 1000 * IDLE_POLL_MULTIPLIER);
        assert.equal(sessionPollDelayMs(idle, 250), 250 * IDLE_POLL_MULTIPLIER);
    });

    test('active sessions reconcile slower while a live event stream is connected', () => {
        assert.equal(sessionPollDelayMs(state(), 1000, { eventStreamConnected: true }), 1000 * SSE_RECONCILE_MULTIPLIER);
        assert.equal(sessionPollDelayMs(state(), 1000, { eventStreamConnected: false }), 1000);
        assert.equal(
            sessionPollDelayMs(state({ finalized: true }), 1000, { eventStreamConnected: true }),
            1000 * IDLE_POLL_MULTIPLIER,
            'settled sessions keep their even slower idle backup cadence',
        );
    });

    test('event wakes only accelerate sessions scheduled beyond the normal cadence', () => {
        assert.equal(pendingWakeDelayMs(0, 5000, 1000), 0);
        assert.equal(pendingWakeDelayMs(5000, 5000, 1000), 0);
        assert.equal(pendingWakeDelayMs(5500, 5000, 1000), null);
        assert.equal(pendingWakeDelayMs(6000, 5000, 1000), null);
        assert.equal(pendingWakeDelayMs(10000, 5000, 1000), WAKE_DEBOUNCE_MS);
    });
});
