import type { Logger } from '@ton-ai/core';

export type DurevcodeLogLevel = 'debug' | 'info' | 'warn' | 'error' | 'silent';

export interface DurevcodeLogContext {
    sessionId?: string;
    engine?: string;
    threadId?: number;
    scope?: string;
}

export interface DurevcodeLogSink {
    log(...args: unknown[]): void;
    warn(...args: unknown[]): void;
    error(...args: unknown[]): void;
    debug(...args: unknown[]): void;
}

export interface DurevcodeLoggerOptions {
    level?: string;
    scope?: string;
    context?: DurevcodeLogContext;
    sink?: DurevcodeLogSink;
}

const LEVEL_ORDER: Record<DurevcodeLogLevel, number> = {
    debug: 10,
    info: 20,
    warn: 30,
    error: 40,
    silent: 99,
};

const SECRET_ENV_KEY = /(?:TOKEN|SECRET|PASSWORD|PASSWD|API_KEY|PRIVATE_KEY|CREDENTIAL)/i;
const SECRET_PATTERNS: ReadonlyArray<[RegExp, string]> = [
    [/bot\d+:[A-Za-z0-9_-]{20,}/g, 'bot[redacted]'],
    [/(Bearer\s+)[A-Za-z0-9._~+/-]+/gi, '$1[redacted]'],
    [/\b(?:sk|pk|rk|hf|gsk|ghp|gho|xox[baprs])[-_][A-Za-z0-9_-]{12,}\b/g, '[redacted]'],
    [/\b[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{20,}\b/g, '[redacted]'],
];

export function normalizeLogLevel(raw: string | undefined): DurevcodeLogLevel {
    const value = String(raw || '').trim().toLowerCase();
    if (value === 'debug' || value === 'info' || value === 'warn' || value === 'error' || value === 'silent') {
        return value;
    }
    return 'debug';
}

function envSecretValues(source: NodeJS.ProcessEnv = process.env): string[] {
    const values: string[] = [];
    for (const [key, value] of Object.entries(source)) {
        if (!value || value.length < 8) continue;
        if (!SECRET_ENV_KEY.test(key)) continue;
        values.push(value);
    }
    return values.sort((a, b) => b.length - a.length);
}

export function redactSecrets(text: string): string {
    let out = String(text ?? '');
    if (!out) return out;
    for (const value of envSecretValues()) {
        if (out.includes(value)) out = out.split(value).join('[redacted]');
    }
    for (const [pattern, replacement] of SECRET_PATTERNS) {
        out = out.replace(pattern, replacement);
    }
    return out;
}

function redactArg(value: unknown): unknown {
    if (typeof value === 'string') return redactSecrets(value);
    if (value instanceof Error) {
        const message = redactSecrets(value.message);
        if (message === value.message) return value;
        const copy = new Error(message);
        copy.name = value.name;
        return copy;
    }
    return value;
}

function formatContext(scope: string, context: DurevcodeLogContext): string {
    const parts: string[] = [];
    const scopeValue = context.scope || scope;
    if (scopeValue) parts.push(`scope=${scopeValue}`);
    if (context.engine) parts.push(`engine=${context.engine}`);
    if (context.sessionId) parts.push(`session=${context.sessionId}`);
    if (context.threadId !== undefined) parts.push(`thread=${context.threadId}`);
    return parts.length > 0 ? `[${parts.join(' ')}] ` : '';
}

export class DurevcodeLogger implements Logger {
    private readonly level: DurevcodeLogLevel;
    private readonly scope: string;
    private readonly context: DurevcodeLogContext;
    private readonly sink: DurevcodeLogSink;

    constructor(options: DurevcodeLoggerOptions = {}) {
        this.level = normalizeLogLevel(options.level ?? process.env.DUREVCODE_LOG_LEVEL);
        this.scope = options.scope || '';
        this.context = options.context ? { ...options.context } : {};
        this.sink = options.sink || {
            log: (...args: unknown[]) => console.log(...args),
            warn: (...args: unknown[]) => console.warn(...args),
            error: (...args: unknown[]) => console.error(...args),
            debug: (...args: unknown[]) => console.debug(...args),
        };
    }

    child(context: DurevcodeLogContext): DurevcodeLogger {
        return new DurevcodeLogger({
            level: this.level,
            scope: this.scope,
            context: { ...this.context, ...context },
            sink: this.sink,
        });
    }

    debug(message: string, ...args: unknown[]): void {
        this.write('debug', 'DEBUG', message, args);
    }

    info(message: string, ...args: unknown[]): void {
        this.write('info', 'INFO', message, args);
    }

    warn(message: string, ...args: unknown[]): void {
        this.write('warn', 'WARN', message, args);
    }

    error(message: string, ...args: unknown[]): void {
        this.write('error', 'ERROR', message, args);
    }

    private write(level: Exclude<DurevcodeLogLevel, 'silent'>, label: string, message: string, args: unknown[]): void {
        if (LEVEL_ORDER[this.level] > LEVEL_ORDER[level]) return;
        const prefix = `[${label}] ${formatContext(this.scope, this.context)}`;
        const text = `${prefix}${redactSecrets(String(message ?? ''))}`;
        const redactedArgs = args.map(redactArg);
        const sink = this.sink;
        if (level === 'error') sink.error(text, ...redactedArgs);
        else if (level === 'warn') sink.warn(text, ...redactedArgs);
        else if (level === 'info') sink.log(text, ...redactedArgs);
        else sink.debug(text, ...redactedArgs);
    }
}

export function createDurevcodeLogger(options: DurevcodeLoggerOptions = {}): DurevcodeLogger {
    return new DurevcodeLogger(options);
}
