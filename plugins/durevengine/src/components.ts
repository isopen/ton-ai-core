import { PluginContext } from '@ton-ai/core';
import { spawn } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
export const DUREV_VERSION = '0.1.0';
const DEFAULT_TIMEOUT_MS = 5000;

export function analyzeDiffTs(text: string): { add: number; del: number; hunks: number; score: number } {
    let add = 0;
    let del = 0;
    let hunks = 0;
    for (const line of text.split('\n')) {
        if (line.startsWith('@@')) {
            hunks += 1;
        } else if (line.startsWith('+++ ') || line.startsWith('--- ')) {
            continue;
        } else if (line.startsWith('+')) {
            add += 1;
        } else if (line.startsWith('-')) {
            del += 1;
        }
    }
    const score = Math.min((add + del) * 2 + hunks * 5, 100);
    return { add, del, hunks, score };
}

export class DurevNative {
    runStat(binaryPath: string, input: { text?: string; file?: string }, timeoutMs: number): Promise<{ add: number; del: number; hunks: number; score: number; version: string } | null> {
        return new Promise((resolve) => {
            let done = false;
            const finish = (v: { add: number; del: number; hunks: number; score: number; version: string } | null) => {
                if (done) return;
                done = true;
                resolve(v);
            };
            const timer = setTimeout(() => {
                try { child.kill(); } catch {}
                finish(null);
            }, timeoutMs);
            const args: string[] = [];
            if (input.file) args.push(input.file);
            let child: any;
            try {
                child = spawn(binaryPath, args, { stdio: ['pipe', 'pipe', 'pipe'] });
            } catch {
                clearTimeout(timer);
                finish(null);
                return;
            }
            let out = '';
            child.stdout?.on('data', (d: any) => { out += String(d); });
            child.on('error', () => {
                clearTimeout(timer);
                finish(null);
            });
            child.on('close', () => {
                clearTimeout(timer);
                finish(parseStatLine(out));
            });
            try {
                if (input.text !== undefined && !input.file) {
                    child.stdin?.write(input.text);
                }
                child.stdin?.end();
            } catch {
                clearTimeout(timer);
                finish(null);
            }
        });
    }

    resolveBinary(configured?: string): string | null {
        const candidates: string[] = [];
        if (configured) candidates.push(configured);
        candidates.push(path.join(__dirname, '..', 'rust', 'target', 'release', 'durev'));
        candidates.push(path.join(process.cwd(), 'plugins', 'durevengine', 'rust', 'target', 'release', 'durev'));
        for (const p of candidates) {
            try {
                fs.accessSync(p, fs.constants.X_OK);
                return p;
            } catch {}
        }
        return null;
    }
}

function parseStatLine(out: string): { add: number; del: number; hunks: number; score: number; version: string } | null {
    const m = out.match(/add=(\d+)\s+del=(\d+)\s+hunks=(\d+)\s+score=(\d+)\s+version=([^\s]+)/);
    if (!m) return null;
    return { add: Number(m[1]), del: Number(m[2]), hunks: Number(m[3]), score: Number(m[4]), version: m[5] };
}

interface QueueEntry {
    run: () => Promise<void>;
    reject: (error: unknown) => void;
}

export class RequestQueue {
    private queue: QueueEntry[] = [];
    private processing = false;
    private activeCount = 0;
    private maxConcurrent: number;

    constructor(maxConcurrent = 3) {
        this.maxConcurrent = maxConcurrent;
    }

    add<T>(task: () => Promise<T>): Promise<T> {
        return new Promise((resolve, reject) => {
            this.queue.push({
                run: async () => {
                    try {
                        resolve(await task());
                    } catch (e) {
                        reject(e);
                    }
                },
                reject,
            });
            this.schedule();
        });
    }

    private schedule(): void {
        if (this.processing) return;
        this.processing = true;
        queueMicrotask(() => {
            this.processing = false;
            this.drain();
        });
    }

    private drain(): void {
        while (this.activeCount < this.maxConcurrent && this.queue.length > 0) {
            const entry = this.queue.shift()!;
            this.activeCount++;
            entry.run().finally(() => {
                this.activeCount--;
                this.drain();
            });
        }
    }

    clear(): void {
        const pending = this.queue;
        this.queue = [];
        for (const entry of pending) entry.reject(new Error('request queue cleared'));
    }
}

export class MetricsCollector {
    private requestCount = 0;
    private responseTimes: number[] = [];
    private errors: Array<{ timestamp: number; error: string }> = [];
    private readonly maxErrors = 100;

    recordRequest(duration: number): void {
        this.requestCount++;
        this.responseTimes.push(duration);
        if (this.responseTimes.length > 1000) {
            this.responseTimes = this.responseTimes.slice(-1000);
        }
    }

    recordError(error: string): void {
        this.errors.push({ timestamp: Date.now(), error });
        if (this.errors.length > this.maxErrors) {
            this.errors = this.errors.slice(-this.maxErrors);
        }
    }

    getStats() {
        const avg = this.responseTimes.length > 0
            ? this.responseTimes.reduce((a, b) => a + b, 0) / this.responseTimes.length
            : 0;
        return {
            requestCount: this.requestCount,
            avgResponseTime: avg,
            errorCount: this.errors.length,
            recentErrors: this.errors.slice(-10),
        };
    }

    reset(): void {
        this.requestCount = 0;
        this.responseTimes = [];
        this.errors = [];
    }
}

export interface DurevcodeComponentsOptions {
    permissionsPath?: string | null;
}

export class DurevcodeComponents {
    public requestQueue: RequestQueue;
    public metrics: MetricsCollector;
    public native: DurevNative;
    public sessions: TsSessionStore;
    public events: TsEventLog;
    public permissions: TsPermissionStore;
    public questions: TsQuestionStore;
    public todos: TsTodoStore;
    public always: TsAlwaysStore;
    private context: PluginContext;

    constructor(context: PluginContext, options: DurevcodeComponentsOptions = {}) {
        this.context = context;
        this.requestQueue = new RequestQueue();
        this.metrics = new MetricsCollector();
        this.native = new DurevNative();
        this.sessions = new TsSessionStore();
        this.events = new TsEventLog();
        this.permissions = new TsPermissionStore();
        this.questions = new TsQuestionStore();
        this.todos = new TsTodoStore();
        this.always = new TsAlwaysStore(options.permissionsPath);
        void this.context;
    }

    setPermissionsPath(file?: string | null): void {
        const current = this.always;
        this.always = new TsAlwaysStore(file);
        current.close();
    }

    cleanup(): void {
        this.requestQueue.clear();
        this.metrics.reset();
        this.sessions.clear();
        this.events.clear();
        this.permissions.clear();
        this.questions.clear();
        this.todos.clear();
    }
}

export interface TsSession {
    id: string;
    title: string;
    directory: string;
    model: string;
    created: number;
    updated: number;
}

export class TsSessionStore {
    private items: TsSession[] = [];
    private next = 1;

    create(directory: string, model: string, now: number): TsSession {
        const id = `ses_${String(this.next).padStart(4, '0')}`;
        this.next += 1;
        const s = { id, title: '', directory, model, created: now, updated: now };
        this.items.push(s);
        return { ...s };
    }

    get(id: string): TsSession | null {
        const s = this.items.find((v) => v.id === id);
        return s ? { ...s } : null;
    }

    list(): TsSession[] {
        return this.items.map((s) => ({ ...s }));
    }

    rename(id: string, title: string, now: number): boolean {
        const s = this.items.find((v) => v.id === id);
        if (!s) return false;
        s.title = title;
        s.updated = now;
        return true;
    }

    clear(): void {
        this.items = [];
        this.next = 1;
    }
}

export interface TsEvent {
    key: string;
    kind: string;
    text: string;
    time: number;
}

export class TsEventLog {
    private map = new Map<string, TsEvent[]>();
    private next = 1;

    append(session: string, kind: string, text: string, time: number): TsEvent {
        const key = `ev_${String(this.next).padStart(4, '0')}`;
        this.next += 1;
        const e = { key, kind, text, time };
        const arr = this.map.get(session) || [];
        arr.push(e);
        if (arr.length > 1200) arr.splice(0, arr.length - 1200);
        this.map.set(session, arr);
        return { ...e };
    }

    read(session: string, limit: number): TsEvent[] {
        const arr = this.map.get(session) || [];
        const slice = limit === 0 || limit >= arr.length ? arr : arr.slice(arr.length - limit);
        return slice.map((e) => ({ ...e }));
    }

    clear(): void {
        this.map.clear();
        this.next = 1;
    }
}

export interface TsPermission {
    id: string;
    action: string;
    resource: string;
}

export class TsPermissionStore {
    private map = new Map<string, TsPermission[]>();
    private decided = new Map<string, 'once' | 'deny'>();
    private resolved = new Map<string, { session: string; action: string; resource: string; decision: 'once' | 'deny' }>();
    private next = 1;

    request(session: string, action: string, resource: string): TsPermission {
        const id = `per_${String(this.next).padStart(4, '0')}`;
        this.next += 1;
        const r = { id, action, resource };
        const arr = this.map.get(session) || [];
        arr.push(r);
        this.map.set(session, arr);
        return { ...r };
    }

    list(session: string): TsPermission[] {
        return (this.map.get(session) || []).map((r) => ({ ...r }));
    }

    reply(session: string, id: string): boolean {
        const arr = this.map.get(session);
        if (!arr) return false;
        const i = arr.findIndex((r) => r.id === id);
        if (i < 0) return false;
        arr.splice(i, 1);
        return true;
    }

    decide(session: string, id: string, decision: 'once' | 'deny'): boolean {
        const record = (this.map.get(session) || []).find((r) => r.id === id);
        if (!record || !this.reply(session, id)) return false;
        this.decided.set(id, decision);
        this.resolved.set(id, { session, action: record.action, resource: record.resource, decision });
        if (this.decided.size > 2000) {
            const oldest = this.decided.keys().next();
            if (!oldest.done) this.decided.delete(oldest.value);
        }
        if (this.resolved.size > 2000) {
            const oldest = this.resolved.keys().next();
            if (!oldest.done) this.resolved.delete(oldest.value);
        }
        return true;
    }

    consume(id: string): 'once' | 'deny' | null {
        const record = this.resolved.get(id);
        this.resolved.delete(id);
        const d = this.decided.get(id) || null;
        if (d) this.decided.delete(id);
        return record ? record.decision : d;
    }

    consumeChecked(session: string, id: string, action: string, resource: string): 'once' | 'deny' | null {
        const record = this.resolved.get(id);
        if (!record) return null;
        if (record.session !== session) return null;
        if (record.action !== action) return null;
        if (record.resource !== resource && record.resource !== '*') return null;
        this.resolved.delete(id);
        this.decided.delete(id);
        return record.decision;
    }

    pending(id: string): boolean {
        for (const arr of this.map.values()) {
            if (arr.some((r) => r.id === id)) return true;
        }
        return false;
    }

    clear(): void {
        this.map.clear();
        this.decided.clear();
        this.resolved.clear();
        this.next = 1;
    }
}

export interface TsQuestionItem {
    question: string;
    options: string[];
    multiple: boolean;
}

export interface TsQuestion {
    id: string;
    items: TsQuestionItem[];
}

export class TsQuestionStore {
    private map = new Map<string, TsQuestion[]>();
    private next = 1;

    ask(session: string, items: TsQuestionItem[]): TsQuestion {
        const id = `que_${String(this.next).padStart(4, '0')}`;
        this.next += 1;
        const r = { id, items: items.map((i) => ({ ...i, options: [...i.options] })) };
        const arr = this.map.get(session) || [];
        arr.push(r);
        this.map.set(session, arr);
        return JSON.parse(JSON.stringify(r));
    }

    list(session: string): TsQuestion[] {
        return JSON.parse(JSON.stringify(this.map.get(session) || []));
    }

    drop(session: string, id: string): boolean {
        const arr = this.map.get(session);
        if (!arr) return false;
        const i = arr.findIndex((r) => r.id === id);
        if (i < 0) return false;
        arr.splice(i, 1);
        return true;
    }

    reply(session: string, id: string, answers: string[][]): boolean {
        const arr = this.map.get(session);
        if (!arr) return false;
        const i = arr.findIndex((r) => r.id === id);
        if (i < 0) return false;
        const req = arr[i];
        if (!req || answers.length !== req.items.length) return false;
        for (let k = 0; k < req.items.length; k++) {
            const item = req.items[k];
            const a = answers[k] || [];
            if (!item) return false;
            if (!item.multiple && a.length !== 1) return false;
            for (const label of a) {
                if (!item.options.includes(label)) return false;
            }
        }
        arr.splice(i, 1);
        return true;
    }

    clear(): void {
        this.map.clear();
        this.next = 1;
    }
}

export interface TsTodo {
    content: string;
    status: string;
    priority: string;
    position: number;
}

export class TsTodoStore {
    private map = new Map<string, TsTodo[]>();

    put(session: string, contents: string[]): TsTodo[] {
        const items = contents.map((content, i) => ({ content, status: 'pending', priority: 'medium', position: i }));
        this.map.set(session, items);
        return items.map((t) => ({ ...t }));
    }

    list(session: string): TsTodo[] {
        return (this.map.get(session) || []).map((t) => ({ ...t }));
    }

    setDone(session: string, position: number): boolean {
        const arr = this.map.get(session);
        if (!arr) return false;
        const t = arr.find((v) => v.position === position);
        if (!t) return false;
        t.status = 'done';
        return true;
    }

    clear(): void {
        this.map.clear();
    }
}

export type RuleVerdict = 'allow' | 'ask' | 'deny';

export interface PermRule {
    tool: string;
    pattern: string;
    verdict: RuleVerdict;
}

export function wildcardMatch(pattern: string, text: string): boolean {
    let pi = 0;
    let ti = 0;
    let star: number | null = null;
    let mark = 0;
    while (ti < text.length) {
        if (pi < pattern.length && (pattern[pi] === '?' || pattern[pi] === text[ti])) {
            pi += 1;
            ti += 1;
        } else if (pi < pattern.length && pattern[pi] === '*') {
            star = pi;
            mark = ti;
            pi += 1;
        } else if (star !== null) {
            pi = star + 1;
            mark += 1;
            ti = mark;
        } else {
            return false;
        }
    }
    while (pi < pattern.length && pattern[pi] === '*') pi += 1;
    return pi === pattern.length;
}

export function expandHome(pattern: string, home: string): string {
    if (pattern === '~') return home;
    if (pattern.startsWith('~/')) return `${home.replace(/\/$/, '')}/${pattern.slice(2)}`;
    if (pattern.startsWith('$HOME/')) return `${home.replace(/\/$/, '')}/${pattern.slice(6)}`;
    return pattern;
}

export function defaultRules(): PermRule[] {
    return [
        { tool: 'read', pattern: '*', verdict: 'allow' },
        { tool: 'read', pattern: '*.env', verdict: 'deny' },
        { tool: 'read', pattern: '*.env.*', verdict: 'deny' },
        { tool: 'read', pattern: '*.env.example', verdict: 'allow' },
        { tool: 'write', pattern: '*', verdict: 'ask' },
        { tool: 'bash', pattern: '*', verdict: 'ask' },
        { tool: 'app', pattern: '*', verdict: 'ask' },
        { tool: 'external', pattern: '*', verdict: 'ask' },
    ];
}

export function secretGuard(): PermRule[] {
    return [
        { tool: 'read', pattern: '*.env', verdict: 'deny' },
        { tool: 'read', pattern: '*.env.*', verdict: 'deny' },
        { tool: 'read', pattern: '*.env.example', verdict: 'allow' },
        { tool: 'write', pattern: '*.env', verdict: 'deny' },
        { tool: 'write', pattern: '*.env.*', verdict: 'deny' },
        { tool: 'write', pattern: '*.env.example', verdict: 'allow' },
        { tool: 'edit', pattern: '*.env', verdict: 'deny' },
        { tool: 'edit', pattern: '*.env.*', verdict: 'deny' },
        { tool: 'edit', pattern: '*.env.example', verdict: 'allow' },
    ];
}

function looksLikeSecretEnvReference(name: string): boolean {
    const base = name.slice(name.lastIndexOf('/') + 1).toLowerCase();
    if (base === '.env') return true;
    if (!base.startsWith('.env.')) return false;
    return !/^(?:example|sample|template)$/i.test(base.slice(5));
}

function numbersToChars(list: string): string {
    const out: string[] = [];
    for (const token of list.split(',')) {
        const raw = token.trim();
        if (!raw) continue;
        const value = /^0x/i.test(raw) ? parseInt(raw.slice(2), 16) : Number(raw);
        if (!Number.isFinite(value) || value < 0 || value > 0x10ffff) return '\u0000';
        out.push(String.fromCharCode(value));
    }
    return out.join('');
}

export function decodeShellEscapes(command: string): string {
    let text = String(command || '');
    text = text.replace(
        /\b(?:bytes|bytearray)\s*\(\s*\[([0-9,\s]+)\]\s*\)/gi,
        (_all, list: string) => numbersToChars(list),
    );
    text = text.replace(
        /\bString\.fromCharCode\s*\(\s*([0-9,\s]+)\s*\)/g,
        (_all, list: string) => numbersToChars(list),
    );
    text = text.replace(
        /(?:''|"")\s*\.\s*join\s*\(\s*chr\(\s*[A-Za-z_]\w*\s*\)\s*for\s+[A-Za-z_]\w*\s+in\s+\[([0-9,\s]+)\]\s*\)/gi,
        (_all, list: string) => numbersToChars(list),
    );
    text = text.replace(
        /\bchr\(\s*(?:0x[0-9a-fA-F]+|\d+)\s*\)(?:\s*\+\s*chr\(\s*(?:0x[0-9a-fA-F]+|\d+)\s*\))+/g,
        (whole) => numbersToChars((whole.match(/0x[0-9a-fA-F]+|\d+/g) || []).join(',')),
    );
    text = text.replace(
        /\bchr\(\s*(0x[0-9a-fA-F]+|\d+)\s*\)/g,
        (_all, num: string) => numbersToChars(num),
    );
    return text
        .replace(/\\x([0-9a-fA-F]{2})/g, (_all, hex: string) => numbersToChars(`0x${hex}`))
        .replace(/\\([0-7]{1,3})/g, (_all, oct: string) => numbersToChars(String(parseInt(oct, 8))))
        .replace(/\\u([0-9a-fA-F]{4})/g, (_all, hex: string) => numbersToChars(`0x${hex}`))
        .replace(/\\(.)/g, '$1')
        .replace(/["'`]/g, '');
}

const OBFUSCATION_MARKER = /\bchr\s*\(|\$'|\\x[0-9a-fA-F]{2}|\\[0-7]{1,3}|\b(?:bytes|bytearray|String\.fromCharCode|fromCharCode)\b|\bjoin\s*\(\s*chr\b|\b(?:base64\s+-[dD]|xxd\s+-r|rev\b)/;

function findSecretEnv(text: string, loose: boolean): boolean {
    if (!loose) {
        const strict = /(?:^|[^\w.-])((?:\S*\/)?\.env(?:\.[A-Za-z0-9_-]+)*)(?=$|[^\w.-])/gi;
        let match: RegExpExecArray | null;
        while ((match = strict.exec(text)) !== null) {
            if (looksLikeSecretEnvReference(match[1])) return true;
        }
        return false;
    }
    const squashed = text.replace(/[\s'"`+${}()[\]\\,;:]/g, '');
    const relaxed = /(\.env(?:\.[A-Za-z0-9_.-]+)?)/gi;
    let match: RegExpExecArray | null;
    while ((match = relaxed.exec(squashed)) !== null) {
        if (looksLikeSecretEnvReference(match[1])) return true;
    }
    return false;
}

export function bashSecretViolation(command: string): string | null {
    const raw = String(command || '');
    const text = decodeShellEscapes(raw);
    if (findSecretEnv(text, false)) return 'denied by policy: .env files are protected by the secret guard';
    if (OBFUSCATION_MARKER.test(raw) && findSecretEnv(text, true)) {
        return 'denied by policy: .env files are protected by the secret guard';
    }
    const recursive = /(?:^|[\s;|&(])(?:[^\s;|&()]*\/)?(?:grep|egrep|fgrep)\b[^\n;|&]*?(?:\s-{1,2}(?:[A-Za-z]*[rR][A-Za-z]*|recursive)\b|\s-d\s+recurse\b)/i;
    if (recursive.test(text)) return 'denied by policy: recursive grep is blocked in bash, use the grep tool';
    const recursiveByDefault = /(?:^|[\s;|&(])(?:[^\s;|&()]*\/)?(?:rg|ag|ack)\b/i;
    if (recursiveByDefault.test(text)) return 'denied by policy: recursive search tools are blocked in bash, use the grep tool';
    return null;
}

export function trustedRootRules(root: string): PermRule[] {
    const clean = root.replace(/\/$/, '');
    return [
        { tool: 'read', pattern: `${clean}/*`, verdict: 'allow' },
        { tool: 'bash', pattern: 'git status', verdict: 'allow' },
        { tool: 'bash', pattern: 'git status *', verdict: 'allow' },
        { tool: 'bash', pattern: 'git diff', verdict: 'allow' },
        { tool: 'bash', pattern: 'git diff *', verdict: 'allow' },
        { tool: 'bash', pattern: 'git log', verdict: 'allow' },
        { tool: 'bash', pattern: 'git log *', verdict: 'allow' },
        { tool: 'bash', pattern: 'ls', verdict: 'allow' },
        { tool: 'bash', pattern: 'ls *', verdict: 'allow' },
        { tool: 'bash', pattern: 'rm *', verdict: 'deny' },
    ];
}

const SHELL_CONTROL = /[;&|`$()<>\n\r]/;

export function hasShellControl(command: string): boolean {
    return SHELL_CONTROL.test(String(command || ''));
}

const SECRET_ENV_KEY = /(?:KEY|TOKEN|SECRET|PASS|AUTH|CREDENTIAL|COOKIE)/i;
// Operational variables whose names happen to contain a guarded substring.
// Removing them breaks ssh/gpg/keyring workflows without protecting a secret.
const SAFE_ENV_KEYS = new Set([
    'SSH_AUTH_SOCK',
    'SSH_AGENT_PID',
    'GPG_AGENT_INFO',
    'GPG_TTY',
    'XDG_RUNTIME_DIR',
    'DBUS_SESSION_BUS_ADDRESS',
]);

export function childEnv(source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
    const env: NodeJS.ProcessEnv = {};
    for (const [key, value] of Object.entries(source)) {
        if (value === undefined) continue;
        if (!SAFE_ENV_KEYS.has(key) && SECRET_ENV_KEY.test(key)) continue;
        env[key] = value;
    }
    return env;
}

export function matchRules(
    rules: PermRule[],
    tool: string,
    inputs: string[],
    home: string,
): RuleVerdict | null {
    let verdict: RuleVerdict | null = null;
    for (const rule of rules) {
        if (rule.tool !== '*' && rule.tool !== tool) continue;
        const pattern = expandHome(rule.pattern, home);
        if (inputs.some((input) => wildcardMatch(pattern, input))) verdict = rule.verdict;
    }
    return verdict;
}

export function evaluateRules(rules: PermRule[], tool: string, input: string, home: string): RuleVerdict {
    const verdict = matchRules(rules, tool, [input], home);
    if (tool === 'bash' && verdict === 'allow' && hasShellControl(input)) return 'ask';
    return verdict || 'ask';
}

export function secretPathViolation(tool: string, input: string): string | null {
    if (tool !== 'read' && tool !== 'write' && tool !== 'edit') return null;
    const base = String(input || '').replace(/\\/g, '/').split('/').filter(Boolean).pop() || '';
    return looksLikeSecretEnvReference(base) ? 'denied by policy: .env files are protected by the secret guard' : null;
}

export function fullChain(root: string, always: Array<{ tool: string; pattern: string }>): PermRule[] {
    return [
        ...defaultRules(),
        ...trustedRootRules(root),
        ...always.map((r) => ({ tool: r.tool, pattern: r.pattern, verdict: 'allow' as RuleVerdict })),
        ...secretGuard(),
    ];
}

export function suggestPattern(tool: string, input: string): string {
    const value = String(input || '').trim();
    if (!value) return '*';
    if (tool === 'bash') return value;
    if (tool === 'app') return value;
    const clean = value.replace(/\/+$/, '') || '/';
    let isDirectory = false;
    try {
        isDirectory = fs.statSync(clean).isDirectory();
    } catch {
    }
    if (isDirectory) return clean === '/' ? '/*' : `${clean}/*`;
    if (!clean.includes('/')) return clean;
    const directory = path.dirname(clean);
    if (!directory || directory === '.') return '*';
    if (directory === '/') return '/*';
    return `${directory}/*`;
}

interface AlwaysRule {
    tool: string;
    pattern: string;
    root: string;
}

export class TsAlwaysStore {
    private items: AlwaysRule[] = [];
    private db: SqliteDatabase | null = null;
    private jsonPath: string | null = null;

    constructor(file?: string | null) {
        if (!file) return;
        this.db = openAlwaysDb(file);
        if (this.db) {
            this.items = this.load();
        } else {
            this.jsonPath = `${file}.json`;
            this.items = this.loadJson();
        }
    }

    private load(): AlwaysRule[] {
        if (!this.db) return this.items;
        try {
            const rows = this.db.prepare('SELECT tool, pattern, root FROM always_rules ORDER BY tool, pattern, root').all();
            const next: AlwaysRule[] = [];
            for (const row of rows) {
                const tool = typeof row.tool === 'string' ? row.tool : '';
                const pattern = typeof row.pattern === 'string' ? row.pattern : '';
                const root = typeof row.root === 'string' ? row.root : '';
                if (tool && pattern) next.push({ tool, pattern, root });
            }
            return next;
        } catch {
            return this.items;
        }
    }

    private loadJson(): AlwaysRule[] {
        if (!this.jsonPath) return this.items;
        try {
            const parsed: unknown = JSON.parse(fs.readFileSync(this.jsonPath, 'utf8'));
            if (!Array.isArray(parsed)) return [];
            const next: AlwaysRule[] = [];
            for (const row of parsed) {
                const tool = typeof row?.tool === 'string' ? row.tool : '';
                const pattern = typeof row?.pattern === 'string' ? row.pattern : '';
                const root = typeof row?.root === 'string' ? row.root : '';
                if (tool && pattern && !next.some((r) => r.tool === tool && r.pattern === pattern && r.root === root)) next.push({ tool, pattern, root });
            }
            return next;
        } catch {
            return [];
        }
    }

    private saveJson(): void {
        if (!this.jsonPath) return;
        try {
            fs.mkdirSync(path.dirname(this.jsonPath), { recursive: true });
            const tmp = `${this.jsonPath}.${process.pid}.tmp`;
            fs.writeFileSync(tmp, JSON.stringify(this.items), 'utf8');
            fs.renameSync(tmp, this.jsonPath);
        } catch {
        }
    }

    add(tool: string, pattern: string, root = ''): void {
        const cleanRoot = root.replace(/\/$/, '');
        if (this.db) {
            try {
                this.db.prepare('INSERT OR REPLACE INTO always_rules (tool, pattern, root) VALUES (?, ?, ?)').run(tool, pattern, cleanRoot);
            } catch {
            }
            this.items = this.load();
            return;
        }
        if (!this.items.some((r) => r.tool === tool && r.pattern === pattern && r.root === cleanRoot)) {
            this.items.push({ tool, pattern, root: cleanRoot });
            this.saveJson();
        }
    }

    list(): Array<{ tool: string; pattern: string }> {
        if (this.db) this.items = this.load();
        return this.items.map((r) => ({ tool: r.tool, pattern: r.pattern }));
    }

    listFor(root: string): Array<{ tool: string; pattern: string; root: string }> {
        if (this.db) this.items = this.load();
        const cleanRoot = root.replace(/\/$/, '');
        return this.items
            .filter((r) => r.root === '' || r.root === cleanRoot)
            .map((r) => ({ ...r }));
    }

    remove(tool: string, pattern: string, root?: string): boolean {
        const cleanRoot = root === undefined ? undefined : root.replace(/\/$/, '');
        if (this.db) {
            this.items = this.load();
            const had = this.items.some((r) => r.tool === tool && r.pattern === pattern && (cleanRoot === undefined || r.root === cleanRoot));
            if (!had) return false;
            try {
                if (cleanRoot === undefined) this.db.prepare('DELETE FROM always_rules WHERE tool = ? AND pattern = ?').run(tool, pattern);
                else this.db.prepare('DELETE FROM always_rules WHERE tool = ? AND pattern = ? AND root = ?').run(tool, pattern, cleanRoot);
            } catch {
            }
            this.items = this.load();
            return !this.items.some((r) => r.tool === tool && r.pattern === pattern && (cleanRoot === undefined || r.root === cleanRoot));
        }
        const i = this.items.findIndex((r) => r.tool === tool && r.pattern === pattern && (cleanRoot === undefined || r.root === cleanRoot));
        if (i < 0) return false;
        this.items.splice(i, 1);
        this.saveJson();
        return true;
    }

    clear(): void {
        if (this.db) {
            try {
                this.db.exec('DELETE FROM always_rules');
            } catch {
            }
        }
        this.items = [];
        this.saveJson();
    }

    close(): void {
        if (!this.db) return;
        try {
            this.db.close();
        } catch {
        }
        this.db = null;
    }
}

interface SqliteStatement {
    run(...args: unknown[]): unknown;
    all(...args: unknown[]): Array<Record<string, unknown>>;
}

interface SqliteDatabase {
    exec(sql: string): void;
    prepare(sql: string): SqliteStatement;
    close(): void;
}

function openAlwaysDb(file: string): SqliteDatabase | null {
    try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        const { DatabaseSync } = require('node:sqlite') as { DatabaseSync: new (name: string) => SqliteDatabase };
        const db = new DatabaseSync(file);
        try {
            fs.chmodSync(file, 0o600);
        } catch {
        }
        db.exec('PRAGMA journal_mode=WAL');
        db.exec('PRAGMA busy_timeout=2000');
        db.exec('CREATE TABLE IF NOT EXISTS always_rules (tool TEXT NOT NULL, pattern TEXT NOT NULL, root TEXT NOT NULL DEFAULT \'\', PRIMARY KEY (tool, pattern, root))');
        const columns = db.prepare('PRAGMA table_info(always_rules)').all();
        if (!columns.some((row) => row.name === 'root')) {
            db.exec('ALTER TABLE always_rules RENAME TO always_rules_legacy');
            db.exec('CREATE TABLE always_rules (tool TEXT NOT NULL, pattern TEXT NOT NULL, root TEXT NOT NULL DEFAULT \'\', PRIMARY KEY (tool, pattern, root))');
            db.exec('INSERT OR IGNORE INTO always_rules (tool, pattern, root) SELECT tool, pattern, \'\' FROM always_rules_legacy');
            db.exec('DROP TABLE always_rules_legacy');
        }
        return db;
    } catch {
        return null;
    }
}
