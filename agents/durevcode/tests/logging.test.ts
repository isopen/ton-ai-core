import { describe, expect, test } from '@jest/globals';
import { createDurevcodeLogger, redactSecrets } from '../logging';

function captureSink() {
    const lines: Array<{ level: string; args: unknown[] }> = [];
    const sink = {
        log: (...args: unknown[]) => lines.push({ level: 'log', args }),
        warn: (...args: unknown[]) => lines.push({ level: 'warn', args }),
        error: (...args: unknown[]) => lines.push({ level: 'error', args }),
        debug: (...args: unknown[]) => lines.push({ level: 'debug', args }),
    };
    return { lines, sink };
}

describe('durevcode structured logger', () => {
    test('redacts bot tokens, bearer values, API keys and secret env values', () => {
        const previous = process.env.TEST_DUREVCODE_SECRET;
        process.env.TEST_DUREVCODE_SECRET = 'super-secret-value-12345';
        try {
            const text = redactSecrets(
                'token=bot123456:AAH_abcdefghijklmnopqrstuvwxyz Bearer abc.def.ghi sk-abcdefghijklmnop super-secret-value-12345',
            );
            expect(text).not.toContain('AAH_abcdefghijklmnopqrstuvwxyz');
            expect(text).not.toContain('abc.def.ghi');
            expect(text).not.toContain('sk-abcdefghijklmnop');
            expect(text).not.toContain('super-secret-value-12345');
            expect(text).toContain('[redacted]');
        } finally {
            if (previous === undefined) delete process.env.TEST_DUREVCODE_SECRET;
            else process.env.TEST_DUREVCODE_SECRET = previous;
        }
    });

    test('emits leveled messages with child context and respects the configured level', () => {
        const { lines, sink } = captureSink();
        const logger = createDurevcodeLogger({ level: 'info', scope: 'agent', sink });
        logger.debug('hidden debug');
        logger.info('hello');
        logger.warn('careful %s', 'value');
        logger.error('boom');
        expect(lines.map((line) => line.level)).toEqual(['log', 'warn', 'error']);
        expect(String(lines[0].args[0])).toContain('[INFO] [scope=agent] hello');
        expect(lines[1].args).toEqual(['[WARN] [scope=agent] careful %s', 'value']);
        expect(String(lines[2].args[0])).toContain('[ERROR]');

        const child = logger.child({ sessionId: 'ses_1', engine: 'dseek', threadId: 7 });
        child.warn('scoped');
        const scoped = lines.at(-1);
        expect(String(scoped?.args[0])).toContain('[scope=agent engine=dseek session=ses_1 thread=7] scoped');

        const silentSink = captureSink();
        const silent = createDurevcodeLogger({ level: 'silent', sink: silentSink.sink });
        silent.error('quiet');
        expect(silentSink.lines).toEqual([]);
    });

    test('defaults to debug so existing diagnostics stay visible', () => {
        const { lines, sink } = captureSink();
        const previous = process.env.DUREVCODE_LOG_LEVEL;
        delete process.env.DUREVCODE_LOG_LEVEL;
        try {
            const logger = createDurevcodeLogger({ sink });
            logger.debug('visible');
            expect(lines.map((line) => line.level)).toEqual(['debug']);
        } finally {
            if (previous === undefined) delete process.env.DUREVCODE_LOG_LEVEL;
            else process.env.DUREVCODE_LOG_LEVEL = previous;
        }
    });
});
