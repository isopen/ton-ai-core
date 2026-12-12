import { strict as assert } from 'assert';
import { GOVERNOR_CLASS_DEFAULTS, TelegramChatPacer, TelegramRateGovernor } from '../governor';

describe('durevcode rate governor', () => {
    const clock = () => {
        let now = 1_000_000;
        return {
            now: () => now,
            tick: (ms: number) => { now += ms; },
            at: () => now,
        };
    };

    test('penalties are isolated per class: a draft outage never stops topic paints', () => {
        const t = clock();
        const gov = new TelegramRateGovernor(t.now, Math.random);
        gov.note429('draft', 15);
        assert.ok(gov.penaltyMsLeft('draft') > 14_000, 'the draft class sits in its penalty window');
        assert.equal(gov.penaltyMsLeft('topic-edit'), 0, 'topic edits stay free while drafts are penalized');
        assert.equal(gov.budget('topic-edit'), 120, 'topic budget untouched by the draft outage');
    });

    test('class budget drains on spend and refills per turn', () => {
        const t = clock();
        const cfgs = {
            ...GOVERNOR_CLASS_DEFAULTS,
            probe: { cost: 2, capacity: 2, failLimit: 2, failBaseMs: 4000, failFactor: 2, failCapMs: 30000 },
        };
        const gov = new TelegramRateGovernor(t.now, Math.random, cfgs);
        assert.equal(gov.capacity('probe'), 2);
        assert.ok(gov.canSpend('probe'));
        gov.spend('probe');
        gov.spend('probe');
        assert.equal(gov.budget('probe'), 0, 'the two-shot budget is drained');
        assert.ok(!gov.canSpend('probe'), 'a third spend is refused by budget');
        assert.ok(gov.canSpend('topic-edit'), 'other classes still spend freely');
        gov.refill('probe');
        assert.ok(gov.canSpend('probe'), 'the turn boundary restores the budget');
    });

    test('draft failures pause flat and park after the fail limit', () => {
        const t = clock();
        const gov = new TelegramRateGovernor(t.now, Math.random);
        for (let i = 0; i < 4; i++) {
            const outcome = gov.registerFail('draft');
            assert.equal(outcome.parked, false, `failure ${i + 1} only pauses`);
            assert.equal(outcome.waitMs, 2000, 'the draft pause stays flat at 2s');
        }
        const parked = gov.registerFail('draft');
        assert.equal(parked.parked, true, `failure ${parked.attempt} parks the class`);
        gov.resetFails('draft');
        assert.equal(gov.fails('draft'), 0, 'a success clears the fail counter');
        const next = gov.registerFail('draft');
        assert.equal(next.parked, false, 'a fresh series starts clean after the reset');
    });

    test('topic-edit failures back off progressively up to the cap', () => {
        const t = clock();
        const gov = new TelegramRateGovernor(t.now, Math.random);
        const waits: number[] = [];
        for (let i = 0; i < 4; i++) waits.push(gov.registerFail('topic-edit').waitMs);
        assert.ok(waits[0] === 2400 && waits[1] === 3600 && waits[2] === 5400, `progression grows: ${waits}`);
        assert.ok(waits[3] <= 8000, 'the cap holds the line');
        assert.ok(waits[3] > waits[2], 'still monotonic under the cap');
    });

    test('full jitter stays inside the ceiling for every attempt', () => {
        const t = clock();
        const gov = new TelegramRateGovernor(t.now, () => 0.9999);
        assert.ok(gov.fullJitter(1000, 3, 20_000) <= 20_000, 'the cap fences the exponential');
        const gov0 = new TelegramRateGovernor(t.now, () => 0);
        assert.equal(gov0.fullJitter(1000, 3, 20_000), 0, 'zero rng lands at the floor');
        const govHalf = new TelegramRateGovernor(t.now, () => 0.5);
        assert.equal(govHalf.fullJitter(1000, 0, 20_000), 500, 'the midpoint splits the first attempt');
    });

    test('decorrelated stays anchored at the base and fences the cap', () => {
        const t = clock();
        const gov = new TelegramRateGovernor(t.now, () => 0);
        assert.equal(gov.decorrelated(2400, 4000, 8000), 2400, 'zero rng anchors at the base');
        const govMax = new TelegramRateGovernor(t.now, () => 0.9999);
        const spread = govMax.decorrelated(2400, 4000, 8000);
        assert.ok(spread <= 8000, 'the cap fences the decorrelated spread');
        assert.ok(spread >= 2400, 'the base anchors the floor');
    });

    test('class configs cover the wired scopes with sane capacities', () => {
        assert.equal(GOVERNOR_CLASS_DEFAULTS['topic-edit'].capacity, 120);
        assert.equal(GOVERNOR_CLASS_DEFAULTS['topic-send'].capacity, 24);
        assert.equal(GOVERNOR_CLASS_DEFAULTS['topic-markup'].capacity, 8);
        assert.equal(GOVERNOR_CLASS_DEFAULTS.draft.failBaseMs, 2000, 'draft pauses stay exactly as the resilient lane promises');
        assert.equal(GOVERNOR_CLASS_DEFAULTS.draft.failLimit, 4, 'parking arrives on the 5th failure');
    });

    test('pressure grades the whole system by the worst live penalty', () => {
        const t = clock();
        const gov = new TelegramRateGovernor(t.now, Math.random);
        assert.equal(gov.pressure(), 0, 'a quiet chat sits at zero pressure');
        gov.note429('draft', 30);
        const thirty = gov.pressure();
        assert.ok(thirty > 0.5 && thirty < 0.55, 'a 30s penalty grades around half, got ' + thirty);
        gov.note429('topic-edit', 120);
        assert.equal(gov.pressure(), 1, 'the worst live penalty caps the grade');
        t.tick(62_000);
        const decayed = gov.pressure();
        assert.ok(decayed > 0.9 && decayed < 1, 'the grade decays as the long penalty burns down, got ' + decayed);
        t.tick(59_000);
        assert.equal(gov.pressure(), 0, 'the grade returns to zero when windows pass');
    });

    test('unknown scopes fall back to gentle defaults instead of throwing', () => {
        const t = clock();
        const gov = new TelegramRateGovernor(t.now, Math.random);
        assert.equal(gov.capacity('mystery'), 10);
        assert.ok(gov.canSpend('mystery'));
        gov.spend('mystery');
        assert.equal(gov.budget('mystery'), 9);
    });
});

describe('telegram chat pacer', () => {
    const pacerClock = () => {
        let now = 1_000_000;
        const sleeps: number[] = [];
        return {
            now: () => now,
            sleeps,
            sleep: async (ms: number) => {
                sleeps.push(ms);
                now += ms;
            },
        };
    };

    test('the first call passes and the next ones keep the group gap', async () => {
        const t = pacerClock();
        const pacer = new TelegramChatPacer(t.now, t.sleep, { groupLimit: 4, groupGapMs: 1000 });
        await pacer.wait(-100);
        assert.deepEqual(t.sleeps, [], 'the first message needs no wait');
        await pacer.wait(-100);
        assert.deepEqual(t.sleeps, [1000], 'the second message waits for the gap');
        assert.equal(pacer.delayMs(-100), 1000, 'the delay is visible before the call');
    });

    test('the window limit holds the chat below the Telegram group ceiling', async () => {
        const t = pacerClock();
        const pacer = new TelegramChatPacer(t.now, t.sleep, { groupLimit: 3, groupGapMs: 1000, windowMs: 60_000 });
        await pacer.wait(-100);
        await pacer.wait(-100);
        await pacer.wait(-100);
        const wait = pacer.delayMs(-100);
        assert.equal(wait, 58_000, 'the fourth message waits for the oldest stamp to age out');
        await pacer.wait(-100);
        assert.equal(t.sleeps.at(-1), 58_000);
        assert.equal(pacer.delayMs(-100), 1000, 'after the window frees a slot only the gap remains');
    });

    test('private chats and groups are paced independently', async () => {
        const t = pacerClock();
        const pacer = new TelegramChatPacer(t.now, t.sleep, {
            groupLimit: 2,
            privateLimit: 5,
            groupGapMs: 1000,
            privateGapMs: 600,
        });
        await pacer.wait(-100);
        await pacer.wait(42);
        assert.deepEqual(t.sleeps, [], 'a fresh private chat is not blocked by a group send');
        await pacer.wait(42);
        assert.deepEqual(t.sleeps, [600], 'the private chat keeps its own shorter gap');
        assert.equal(pacer.delayMs(-100), 400, 'the group keeps its own gap');
    });

    test('a 429 penalty is scoped to the chat that hit it', () => {
        const t = pacerClock();
        const pacer = new TelegramChatPacer(t.now, t.sleep);
        pacer.noteRateLimit(-100, 27);
        assert.equal(pacer.delayMs(-100), 27_500, 'the flooded chat waits for retry_after');
        assert.equal(pacer.delayMs(-200), 0, 'another chat keeps sending');
        assert.equal(pacer.delayMs(42), 0, 'private chats are unaffected');
    });

    test('concurrent callers are serialized instead of sharing one slot', async () => {
        const t = pacerClock();
        const pacer = new TelegramChatPacer(t.now, t.sleep, { groupLimit: 10, groupGapMs: 1000 });
        const calls = [pacer.wait(-100), pacer.wait(-100), pacer.wait(-100)];
        assert.equal(pacer.backlog(-100), 3, 'queued callers are visible to low-priority work');
        await Promise.all(calls);
        assert.deepEqual(t.sleeps, [1000, 1000], 'only one call goes out per gap');
        assert.equal(pacer.backlog(-100), 0, 'the backlog drains with the queue');
    });

    test('a reset does not lose a queued run task', async () => {
        const t = pacerClock();
        const pacer = new TelegramChatPacer(t.now, t.sleep, { groupLimit: 10, groupGapMs: 1000 });
        let markStarted: () => void = () => undefined;
        const started = new Promise<void>((resolve) => { markStarted = resolve; });
        let release: () => void = () => undefined;
        const blocker = new Promise<void>((resolve) => { release = resolve; });
        const first = pacer.run(-100, 'background', undefined, async () => {
            markStarted();
            await blocker;
            return 'first';
        });
        await started;
        const second = pacer.run(-100, 'background', undefined, async () => 'second');
        pacer.reset();
        release();
        assert.equal(await first, 'first');
        assert.equal(await second, 'second', 'the queued task still runs after the reset');
    });

    test('an interactive caller overtakes queued background work', async () => {
        const t = pacerClock();
        const pacer = new TelegramChatPacer(t.now, t.sleep, { groupLimit: 10, groupGapMs: 1000 });
        const order: string[] = [];
        await pacer.wait(-100, 'background');
        const background = (label: string): Promise<void> =>
            pacer.wait(-100, 'background').then(() => {
                order.push(label);
            });
        const interactive = (label: string): Promise<void> =>
            pacer.wait(-100, 'interactive').then(() => {
                order.push(label);
            });
        const b = background('b');
        const c = background('c');
        const d = interactive('d');
        await Promise.all([b, c, d]);
        assert.equal(order[0], 'd', 'the user action overtakes every queued background call');
        assert.equal(order.includes('b') && order.includes('c'), true, 'both background calls still run');
        assert.deepEqual(t.sleeps, [1000, 1000, 1000], 'the minimum gap still applies to every call');
    });

    test('interactive calls use the shorter interactive gap', async () => {
        const t = pacerClock();
        const pacer = new TelegramChatPacer(t.now, t.sleep, {
            groupLimit: 10,
            groupGapMs: 1000,
            interactiveGapMs: 250,
        });
        await pacer.wait(-100, 'interactive');
        await pacer.wait(-100, 'interactive');
        assert.deepEqual(t.sleeps, [250], 'two user actions are not forced a full second apart');
        assert.equal(pacer.delayMs(-100, 'background'), 1000, 'background still keeps the full gap from the last mutation');
    });

    test('background work cannot consume the interactive reserve', async () => {
        const t = pacerClock();
        const pacer = new TelegramChatPacer(t.now, t.sleep, {
            groupLimit: 4,
            groupGapMs: 0,
            windowMs: 60_000,
            interactiveReserve: 2,
        });
        const order: string[] = [];
        await pacer.wait(-100, 'background');
        await pacer.wait(-100, 'background');
        const background = pacer.wait(-100, 'background').then(() => {
            order.push('background');
        });
        const interactive = pacer.wait(-100, 'interactive').then(() => {
            order.push('interactive');
        });
        await Promise.all([background, interactive]);
        assert.deepEqual(order, ['interactive', 'background'], 'the reserved slot stays available for the user');
        assert.equal(t.sleeps[0], 60_000, 'the third background call waits for the window while the interactive one passes');
    });

    test('a background send burst cannot crowd out background edits', async () => {
        const t = pacerClock();
        const pacer = new TelegramChatPacer(t.now, t.sleep, {
            groupLimit: 6,
            groupGapMs: 0,
            windowMs: 60_000,
            interactiveReserve: 0,
            methodShare: 0.5,
        });
        await pacer.wait(-100, 'background', 'send');
        await pacer.wait(-100, 'background', 'send');
        await pacer.wait(-100, 'background', 'send');
        assert.equal(pacer.delayMs(-100, 'background', 'send'), 60_000, 'the fourth send waits for the class ceiling');
        assert.equal(pacer.delayMs(-100, 'background', 'edit'), 0, 'an edit keeps a slot inside the same window');
        await pacer.wait(-100, 'background', 'edit');
        assert.deepEqual(t.sleeps, [], 'the edit went out without waiting for the send ceiling');
    });

    test('the shared window still caps a mixed burst', async () => {
        const t = pacerClock();
        const pacer = new TelegramChatPacer(t.now, t.sleep, {
            groupLimit: 4,
            groupGapMs: 0,
            windowMs: 60_000,
            interactiveReserve: 0,
            methodShare: 0.5,
        });
        await pacer.wait(-100, 'background', 'send');
        await pacer.wait(-100, 'background', 'edit');
        await pacer.wait(-100, 'background', 'send');
        await pacer.wait(-100, 'background', 'edit');
        assert.equal(pacer.delayMs(-100, 'background', 'send'), 60_000, 'class ceilings never raise the combined window');
        assert.equal(pacer.delayMs(-100, 'background', 'edit'), 60_000, 'edits wait for the combined window too');
    });
});
