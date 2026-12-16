import type { OpencodeServerEvent } from '@ton-ai/opencode';
import { subscribeEngineSse } from './engine-sse';

export type EngineEventTransport = 'sse' | 'push' | 'none';
export type EngineEventState = 'connecting' | 'connected' | 'reconnecting' | 'disabled' | 'stopped';

export interface EngineEventStatus {
    transport: EngineEventTransport;
    state: EngineEventState;
    reconnects: number;
    replayedEvents: number;
    resyncs: number;
    serverEpoch: string;
    connectedAt: number;
    lastEventAt: number;
    lastEventType: string;
    lastError: string | null;
    lastErrorAt: number;
}

export interface EngineEventSubscription {
    transport: EngineEventTransport;
    close(): void;
    status(): EngineEventStatus;
}

interface EngineEventTarget {
    eventStreamUrl?: () => string | null;
    eventStreamHeaders?: () => Record<string, string> | null | undefined;
    eventStreamStatus?: () => Partial<EngineEventStatus> | null | undefined;
    subscribeEvents?: (
        handler: (event: OpencodeServerEvent) => void,
        onState?: (status: Partial<EngineEventStatus>) => void,
    ) => () => void;
}

const EVENT_STATES: EngineEventState[] = ['connecting', 'connected', 'reconnecting', 'disabled', 'stopped'];
const EVENT_TRANSPORTS: EngineEventTransport[] = ['sse', 'push', 'none'];

function finiteCount(value: unknown): number | null {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : null;
}

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

export function openEngineEventSource(
    target: unknown,
    options: {
        onEvent: (event: OpencodeServerEvent) => void;
        onError?: (error: unknown) => void;
        onStatusChange?: (status: EngineEventStatus, previousState: EngineEventState) => void;
    },
): EngineEventSubscription {
    const status: EngineEventStatus = {
        transport: 'none',
        state: 'disabled',
        reconnects: 0,
        replayedEvents: 0,
        resyncs: 0,
        serverEpoch: '',
        connectedAt: 0,
        lastEventAt: 0,
        lastEventType: '',
        lastError: null,
        lastErrorAt: 0,
    };
    const candidate = target && typeof target === 'object' ? target as EngineEventTarget : {};
    const closeFns: Array<() => void> = [];
    let closed = false;
    const snapshot = (): EngineEventStatus => ({ ...status });
    const notify = (previous: EngineEventStatus): void => {
        if (
            previous.state === status.state
            && previous.reconnects === status.reconnects
            && previous.lastError === status.lastError
            && previous.lastErrorAt === status.lastErrorAt
            && previous.replayedEvents === status.replayedEvents
            && previous.resyncs === status.resyncs
        ) {
            return;
        }
        options.onStatusChange?.(snapshot(), previous.state);
    };
    const update = (mutate: () => void): void => {
        const previous = snapshot();
        mutate();
        notify(previous);
    };
    const deliver = (event: OpencodeServerEvent): void => {
        if (closed) return;
        status.lastEventAt = Date.now();
        status.lastEventType = event && typeof event.type === 'string' ? event.type : '';
        options.onEvent(event);
    };
    const recordError = (error: unknown): void => {
        update(() => {
            status.lastError = errorMessage(error);
            status.lastErrorAt = Date.now();
        });
    };
    const finish = (): void => {
        if (closed) return;
        closed = true;
        for (const close of closeFns) close();
        update(() => {
            status.state = 'stopped';
        });
    };

    const streamUrl = candidate.eventStreamUrl;
    if (typeof streamUrl === 'function') {
        status.transport = 'sse';
        const headersFn = candidate.eventStreamHeaders;
        const resolveUrl = (): string | null => {
            try {
                const url = streamUrl.call(target);
                return typeof url === 'string' && url.trim() ? url : null;
            } catch (error) {
                recordError(error);
                return null;
            }
        };
        const resolveHeaders = (): Record<string, string> => {
            if (typeof headersFn !== 'function') return {};
            try {
                const value = headersFn.call(target);
                return value && typeof value === 'object' ? { ...value } : {};
            } catch (error) {
                recordError(error);
                return {};
            }
        };
        if (!resolveUrl()) {
            update(() => {
                status.state = 'disabled';
                if (!status.lastError) status.lastError = 'event stream is not available';
            });
            return { transport: 'sse', close: finish, status: snapshot };
        }
        let attempts = 0;
        status.state = 'connecting';
        closeFns.push(subscribeEngineSse({
            resolveUrl,
            resolveHeaders,
            onEvent: deliver,
            onError: (error) => {
                recordError(error);
                options.onError?.(error);
            },
            onMeta: (meta) => {
                if (closed) return;
                update(() => {
                    status.replayedEvents += meta.replayCount;
                    if (meta.resync) status.resyncs += 1;
                    if (meta.epoch) status.serverEpoch = meta.epoch;
                });
            },
            onState: (state) => {
                if (closed) return;
                if (state === 'connecting') {
                    update(() => {
                        attempts += 1;
                        if (attempts > 1) {
                            status.reconnects += 1;
                            status.state = 'reconnecting';
                        } else {
                            status.state = 'connecting';
                        }
                    });
                    return;
                }
                if (state === 'connected') {
                    update(() => {
                        status.state = 'connected';
                        status.connectedAt = Date.now();
                    });
                    return;
                }
                if (state === 'reconnecting') {
                    update(() => {
                        status.state = 'reconnecting';
                    });
                    return;
                }
                if (state === 'stopped') {
                    update(() => {
                        status.state = 'stopped';
                    });
                }
            },
        }));
        return { transport: 'sse', close: finish, status: snapshot };
    }

    const subscribe = candidate.subscribeEvents;
    if (typeof subscribe === 'function') {
        status.transport = 'push';
        const applyIncoming = (incoming: Partial<EngineEventStatus> | null | undefined): boolean => {
            if (!incoming || typeof incoming !== 'object') return false;
            let applied = false;
            update(() => {
                if (typeof incoming.transport === 'string' && EVENT_TRANSPORTS.includes(incoming.transport)) {
                    status.transport = incoming.transport;
                    applied = true;
                }
                if (typeof incoming.state === 'string' && EVENT_STATES.includes(incoming.state)) {
                    status.state = incoming.state;
                    applied = true;
                }
                const reconnects = finiteCount(incoming.reconnects);
                if (reconnects !== null) status.reconnects = reconnects;
                const replayed = finiteCount(incoming.replayedEvents);
                if (replayed !== null) status.replayedEvents = replayed;
                const resyncs = finiteCount(incoming.resyncs);
                if (resyncs !== null) status.resyncs = resyncs;
                if (typeof incoming.serverEpoch === 'string') status.serverEpoch = incoming.serverEpoch;
                const connectedAt = finiteCount(incoming.connectedAt);
                if (connectedAt !== null && connectedAt > 0) status.connectedAt = connectedAt;
                const lastEventAt = finiteCount(incoming.lastEventAt);
                if (lastEventAt !== null && lastEventAt > 0) status.lastEventAt = lastEventAt;
                if (typeof incoming.lastEventType === 'string' && incoming.lastEventType) {
                    status.lastEventType = incoming.lastEventType;
                }
                if (incoming.lastError !== undefined) {
                    status.lastError = incoming.lastError === null ? null : String(incoming.lastError);
                }
                const lastErrorAt = finiteCount(incoming.lastErrorAt);
                if (lastErrorAt !== null && lastErrorAt > 0) status.lastErrorAt = lastErrorAt;
            });
            return applied;
        };
        try {
            const statusFn = candidate.eventStreamStatus;
            if (typeof statusFn === 'function') {
                try {
                    applyIncoming(statusFn.call(target));
                } catch (error) {
                    recordError(error);
                }
            }
            let receivedStatus = false;
            const unsub = subscribe.call(target, deliver, (incoming) => {
                if (closed) return;
                receivedStatus = true;
                applyIncoming(incoming);
            });
            if (typeof unsub === 'function') closeFns.push(unsub);
            if (!receivedStatus) {
                update(() => {
                    if (status.state === 'disabled' || status.state === 'connecting') {
                        status.state = 'connected';
                        if (status.connectedAt <= 0) status.connectedAt = Date.now();
                    }
                });
            }
        } catch (error) {
            update(() => {
                status.lastError = errorMessage(error);
                status.lastErrorAt = Date.now();
                status.state = 'disabled';
            });
            options.onError?.(error);
        }
        return { transport: status.transport, close: finish, status: snapshot };
    }

    return { transport: 'none', close: finish, status: snapshot };
}
