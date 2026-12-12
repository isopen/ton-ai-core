export interface GovernorClassConfig {
    cost: number;
    capacity: number;
    failLimit: number;
    failBaseMs: number;
    failFactor: number;
    failCapMs: number;
}

export const GOVERNOR_CLASS_DEFAULTS: Record<string, GovernorClassConfig> = {
    'topic-edit': { cost: 1, capacity: 120, failLimit: 4, failBaseMs: 2400, failFactor: 1.5, failCapMs: 8000 },
    'topic-send': { cost: 1, capacity: 24, failLimit: 4, failBaseMs: 1000, failFactor: 2, failCapMs: 20000 },
    'topic-markup': { cost: 1, capacity: 8, failLimit: 4, failBaseMs: 3000, failFactor: 1.6, failCapMs: 30000 },
    draft: { cost: 1, capacity: 60, failLimit: 4, failBaseMs: 2000, failFactor: 1, failCapMs: 2000 },
};

export interface FailOutcome {
    parked: boolean;
    waitMs: number;
    attempt: number;
}

export type ChatPacerPriority = 'interactive' | 'background';
export type ChatMutationClass = 'send' | 'edit';

export interface ChatPacerOptions {
    windowMs: number;
    groupLimit: number;
    privateLimit: number;
    groupGapMs: number;
    privateGapMs: number;
    interactiveReserve: number;
    interactiveGapMs: number;
    methodShare: number;
}

export const CHAT_PACER_DEFAULTS: ChatPacerOptions = {
    windowMs: 60_000,
    groupLimit: 18,
    privateLimit: 26,
    groupGapMs: 1000,
    privateGapMs: 600,
    interactiveReserve: 0,
    interactiveGapMs: 0,
    methodShare: 0.75,
};

function chatPacerSleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
        const timer = setTimeout(resolve, ms);
        timer.unref?.();
    });
}

export class TelegramChatPacer {
    private readonly options: ChatPacerOptions;
    private readonly stamps = new Map<string, number[]>();
    private readonly methodStamps = new Map<string, Partial<Record<ChatMutationClass, number[]>>>();
    private readonly penalties = new Map<string, number>();
    private readonly queues = new Map<string, Promise<void>>();
    private readonly pending = new Map<string, number>();
    private readonly backgroundActive = new Map<string, number>();
    private readonly backgroundWaiters = new Map<string, Array<() => void>>();
    private readonly interactiveWaiting = new Map<string, number>();
    private generation = 0;

    constructor(
        private readonly now: () => number = Date.now,
        private readonly sleep: (ms: number) => Promise<void> = chatPacerSleep,
        options: Partial<ChatPacerOptions> = {},
    ) {
        this.options = { ...CHAT_PACER_DEFAULTS, ...options };
    }

    private key(chatId: number | string): string {
        return String(chatId).trim();
    }

    private limits(chatId: number | string): { max: number; gapMs: number } {
        const numeric = typeof chatId === 'number' ? chatId : Number(chatId);
        const group = Number.isFinite(numeric) && numeric < 0;
        return group
            ? { max: Math.max(1, this.options.groupLimit), gapMs: Math.max(0, this.options.groupGapMs) }
            : { max: Math.max(1, this.options.privateLimit), gapMs: Math.max(0, this.options.privateGapMs) };
    }

    private limitFor(chatId: number | string, priority: ChatPacerPriority): number {
        const max = this.limits(chatId).max;
        if (priority === 'interactive') return max;
        const reserve = Math.min(Math.max(0, this.options.interactiveReserve), Math.max(0, max - 1));
        return Math.max(1, max - reserve);
    }

    private recent(key: string, now: number): number[] {
        const list = (this.stamps.get(key) ?? []).filter((at) => now - at < this.options.windowMs);
        if (list.length === 0) this.stamps.delete(key);
        else this.stamps.set(key, list);
        return list;
    }

    private recentMethod(key: string, method: ChatMutationClass, now: number): number[] {
        const bucket = this.methodStamps.get(key);
        const list = (bucket?.[method] ?? []).filter((at) => now - at < this.options.windowMs);
        if (list.length === 0) {
            if (!bucket) return list;
            delete bucket[method];
            if (!bucket.send && !bucket.edit) this.methodStamps.delete(key);
            return list;
        }
        if (bucket) bucket[method] = list;
        return list;
    }

    private methodCeiling(chatId: number | string, method: ChatMutationClass): number | null {
        const share = Math.min(1, Math.max(0.5, this.options.methodShare));
        if (share >= 1) return null;
        return Math.max(1, Math.floor(this.limits(chatId).max * share));
    }

    private record(key: string, method: ChatMutationClass | undefined, now: number): void {
        const recent = this.recent(key, now);
        recent.push(now);
        this.stamps.set(key, recent);
        if (!method) return;
        const bucket = this.methodStamps.get(key) ?? {};
        const list = (bucket[method] ?? []).filter((at) => now - at < this.options.windowMs);
        list.push(now);
        bucket[method] = list;
        this.methodStamps.set(key, bucket);
    }

    delayMs(chatId: number | string, priority: ChatPacerPriority = 'background', method?: ChatMutationClass): number {
        const key = this.key(chatId);
        if (!key) return 0;
        const now = this.now();
        const { gapMs } = this.limits(chatId);
        const gap = priority === 'interactive' && this.options.interactiveGapMs > 0
            ? Math.min(gapMs, this.options.interactiveGapMs)
            : gapMs;
        const max = this.limitFor(chatId, priority);
        const recent = this.recent(key, now);
        let wait = Math.max(0, (this.penalties.get(key) ?? 0) - now);
        const last = recent.at(-1);
        if (last !== undefined) wait = Math.max(wait, last + gap - now);
        if (recent.length >= max) wait = Math.max(wait, recent[0] + this.options.windowMs - now);
        if (priority === 'background' && method) {
            const ceiling = this.methodCeiling(chatId, method);
            if (ceiling !== null) {
                const forMethod = this.recentMethod(key, method, now);
                if (forMethod.length >= ceiling) wait = Math.max(wait, forMethod[0] + this.options.windowMs - now);
            }
        }
        return Math.max(0, Math.round(wait));
    }

    async wait(chatId: number | string, priority: ChatPacerPriority = 'background', method?: ChatMutationClass): Promise<void> {
        const key = this.key(chatId);
        if (!key) return;
        this.pending.set(key, (this.pending.get(key) ?? 0) + 1);
        try {
            if (priority === 'background') await this.acquireBackground(key, chatId);
            else this.interactiveWaiting.set(key, (this.interactiveWaiting.get(key) ?? 0) + 1);
            await this.enqueue(key, chatId, priority, method);
        } finally {
            if (priority === 'background') this.releaseBackground(key);
            else this.releaseInteractive(key);
            const left = (this.pending.get(key) ?? 1) - 1;
            if (left > 0) this.pending.set(key, left);
            else this.pending.delete(key);
        }
    }

    async run<T>(
        chatId: number | string,
        priority: ChatPacerPriority,
        method: ChatMutationClass | undefined,
        task: () => Promise<T>,
    ): Promise<T> {
        const key = this.key(chatId);
        if (!key) return task();
        this.pending.set(key, (this.pending.get(key) ?? 0) + 1);
        try {
            if (priority === 'background') await this.acquireBackground(key, chatId);
            else this.interactiveWaiting.set(key, (this.interactiveWaiting.get(key) ?? 0) + 1);
            const result = await this.enqueue(key, chatId, priority, method, task);
            return result as T;
        } finally {
            if (priority === 'background') this.releaseBackground(key);
            else this.releaseInteractive(key);
            const left = (this.pending.get(key) ?? 1) - 1;
            if (left > 0) this.pending.set(key, left);
            else this.pending.delete(key);
        }
    }

    private async enqueue<T>(
        key: string,
        chatId: number | string,
        priority: ChatPacerPriority,
        method?: ChatMutationClass,
        task?: () => Promise<T>,
    ): Promise<T | void> {
        const generation = this.generation;
        const previous = this.queues.get(key) ?? Promise.resolve();
        const run = previous.then(async () => {
            for (;;) {
                if (generation !== this.generation) return task ? task() : undefined;
                const delay = this.delayMs(chatId, priority, method);
                if (delay <= 0) break;
                await this.sleep(delay);
            }
            if (generation !== this.generation) return task ? task() : undefined;
            const now = this.now();
            this.record(key, method, now);
            if ((this.penalties.get(key) ?? 0) <= now) this.penalties.delete(key);
            if (task) return task();
        });
        const tail = run.then(() => undefined, () => undefined);
        this.queues.set(key, tail);
        try {
            return await run;
        } finally {
            if (this.queues.get(key) === tail) this.queues.delete(key);
        }
    }

    private async acquireBackground(key: string, chatId: number | string): Promise<void> {
        for (;;) {
            while ((this.backgroundActive.get(key) ?? 0) > 0 || (this.interactiveWaiting.get(key) ?? 0) > 0) {
                await new Promise<void>((resolve) => {
                    const waiters = this.backgroundWaiters.get(key) ?? [];
                    waiters.push(resolve);
                    this.backgroundWaiters.set(key, waiters);
                });
            }
            const delay = this.delayMs(chatId, 'background');
            if (delay <= 0) break;
            await this.sleep(delay);
        }
        this.backgroundActive.set(key, 1);
    }

    private releaseBackground(key: string): void {
        if ((this.backgroundActive.get(key) ?? 0) > 0) this.backgroundActive.set(key, 0);
        this.admitBackground(key);
    }

    private releaseInteractive(key: string): void {
        const left = (this.interactiveWaiting.get(key) ?? 1) - 1;
        if (left > 0) {
            this.interactiveWaiting.set(key, left);
            return;
        }
        this.interactiveWaiting.delete(key);
        this.admitBackground(key);
    }

    private admitBackground(key: string): void {
        if ((this.backgroundActive.get(key) ?? 0) > 0) return;
        if ((this.interactiveWaiting.get(key) ?? 0) > 0) return;
        const waiters = this.backgroundWaiters.get(key);
        if (!waiters || waiters.length === 0) return;
        const next = waiters.shift();
        if (waiters.length === 0) this.backgroundWaiters.delete(key);
        next?.();
    }

    backlog(chatId: number | string): number {
        const key = this.key(chatId);
        if (!key) return 0;
        return this.pending.get(key) ?? 0;
    }

    noteRateLimit(chatId: number | string, retryAfterSec: number): number {
        const key = this.key(chatId);
        if (!key) return 0;
        const waitSec = Number.isFinite(retryAfterSec) ? Math.max(0, Math.round(retryAfterSec)) : 0;
        const until = this.now() + waitSec * 1000 + 500;
        this.penalties.set(key, Math.max(until, this.penalties.get(key) ?? 0));
        return waitSec;
    }

    penaltyMsLeft(chatId: number | string): number {
        const key = this.key(chatId);
        if (!key) return 0;
        return Math.max(0, (this.penalties.get(key) ?? 0) - this.now());
    }

    reset(): void {
        this.generation += 1;
        for (const waiters of this.backgroundWaiters.values()) {
            for (const resolve of waiters) resolve();
        }
        this.backgroundWaiters.clear();
        this.backgroundActive.clear();
        this.interactiveWaiting.clear();
        this.stamps.clear();
        this.methodStamps.clear();
        this.penalties.clear();
        this.queues.clear();
        this.pending.clear();
    }
}

export class TelegramRateGovernor {
    private tokens = new Map<string, number>();
    private penaltyUntil = new Map<string, number>();
    private failCounts = new Map<string, number>();

    constructor(
        private readonly now: () => number = Date.now,
        private readonly rng: () => number = Math.random,
        private readonly configs: Record<string, GovernorClassConfig> = GOVERNOR_CLASS_DEFAULTS,
    ) {}

    private config(scope: string): GovernorClassConfig {
        return this.configs[scope] ?? { cost: 1, capacity: 10, failLimit: 4, failBaseMs: 2000, failFactor: 1.5, failCapMs: 30000 };
    }

    budget(scope: string): number {
        if (!this.tokens.has(scope)) this.tokens.set(scope, this.config(scope).capacity);
        return this.tokens.get(scope) ?? 0;
    }

    capacity(scope: string): number {
        return this.config(scope).capacity;
    }

    refill(scope: string): void {
        this.tokens.set(scope, this.config(scope).capacity);
    }

    spend(scope: string): void {
        const left = this.budget(scope) - this.config(scope).cost;
        this.tokens.set(scope, Math.max(0, left));
    }

    canSpend(scope: string, cost?: number): boolean {
        return this.budget(scope) >= (cost ?? this.config(scope).cost);
    }

    note429(scope: string, retryAfterSec: number, marginMs = 1000): number {
        const wait = Number.isFinite(retryAfterSec) ? Math.max(0, retryAfterSec) : 0;
        const until = this.now() + wait * 1000 + marginMs;
        this.penaltyUntil.set(scope, Math.max(until, this.penaltyUntil.get(scope) ?? 0));
        return until;
    }

    penaltyMsLeft(scope: string): number {
        const until = this.penaltyUntil.get(scope) ?? 0;
        const left = until - this.now();
        return left > 0 ? left : 0;
    }

    pressure(): number {
        let max = 0;
        for (const until of this.penaltyUntil.values()) {
            max = Math.max(max, until - this.now());
        }
        if (max <= 0) return 0;
        return Math.min(1, max / 60000);
    }

    registerFail(scope: string): FailOutcome {
        const attempt = (this.failCounts.get(scope) ?? 0) + 1;
        this.failCounts.set(scope, attempt);
        const cfg = this.config(scope);
        if (attempt > cfg.failLimit) {
            return { parked: true, waitMs: 0, attempt };
        }
        const waitMs = Math.round(Math.min(cfg.failCapMs, cfg.failBaseMs * Math.pow(cfg.failFactor, attempt - 1)));
        return { parked: false, waitMs, attempt };
    }

    resetFails(scope: string): void {
        this.failCounts.delete(scope);
    }

    fails(scope: string): number {
        return this.failCounts.get(scope) ?? 0;
    }

    fullJitter(baseMs: number, attempt: number, capMs: number): number {
        const ceiling = Math.min(capMs, Math.round(baseMs * Math.pow(2, Math.max(0, attempt))));
        return Math.round(this.rng() * ceiling);
    }

    uniform(jitterMs: number): number {
        return Math.round(this.rng() * Math.max(0, jitterMs));
    }

    decorrelated(baseMs: number, prevMs: number, capMs: number): number {
        const low = baseMs;
        const high = Math.min(capMs, Math.round(prevMs * 3));
        return Math.round(low + this.rng() * Math.max(0, high - low));
    }
}
