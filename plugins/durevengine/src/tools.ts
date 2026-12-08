import * as dns from 'dns';
import * as fs from 'fs';
import * as http from 'http';
import * as https from 'https';
import { isIP } from 'net';
import * as path from 'path';
import * as vm from 'vm';
import type { SearchEndpoints } from './types';

const MAX_WEBFETCH_BYTES = 2 * 1024 * 1024;
const MAX_SEARCH_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_GREP_PATTERN_CHARS = 200;
const MAX_GREP_QUANTIFIER = 1000;
const MAX_GREP_REGEX_MS = 150;
const MAX_GREP_TOTAL_MS = 10000;

interface BoundedResponse {
    headers: { get(name: string): string | null };
    body?: {
        getReader(): {
            read(): Promise<{ done: boolean; value?: Uint8Array }>;
            cancel(): Promise<void>;
        };
    } | null;
}

interface GrepFrame {
    lastKey: string | null;
    lastQuantified: boolean;
    lastLazy: boolean;
    lastNested: boolean;
    lastAlternation: boolean;
    prevKey: string | null;
    prevQuantified: boolean;
    groupStart: number;
    alternation: boolean;
    containsQuantified: boolean;
}

function escapeRegExpLiteral(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function newGrepFrame(groupStart: number): GrepFrame {
    return {
        lastKey: null,
        lastQuantified: false,
        lastLazy: false,
        lastNested: false,
        lastAlternation: false,
        prevKey: null,
        prevQuantified: false,
        groupStart,
        alternation: false,
        containsQuantified: false,
    };
}

function safeGrepPattern(pattern: string): boolean {
    if (!pattern || pattern.length > MAX_GREP_PATTERN_CHARS) return false;
    const frames: GrepFrame[] = [newGrepFrame(0)];
    let escaped = false;
    let inClass = false;
    let classStart = 0;
    let classChars = 0;
    const pushAtom = (key: string, nested = false, alternation = false): void => {
        const frame = frames[frames.length - 1];
        frame.prevKey = frame.lastKey;
        frame.prevQuantified = frame.lastQuantified;
        frame.lastKey = key;
        frame.lastQuantified = false;
        frame.lastLazy = false;
        frame.lastNested = nested;
        frame.lastAlternation = alternation;
        if (nested) frame.containsQuantified = true;
    };
    const quantify = (): boolean => {
        const frame = frames[frames.length - 1];
        if (frame.lastKey === null) return false;
        if (frame.lastQuantified) return false;
        if (frame.lastLazy) return false;
        if (frame.lastNested) return false;
        if (frame.lastAlternation) return false;
        if (frame.prevQuantified && frame.prevKey === frame.lastKey) return false;
        frame.lastQuantified = true;
        frame.containsQuantified = true;
        return true;
    };
    for (let i = 0; i < pattern.length; i += 1) {
        const ch = pattern[i];
        if (escaped) {
            if (/[1-9]/.test(ch)) return false;
            pushAtom(pattern.slice(i - 1, i + 1));
            escaped = false;
            continue;
        }
        if (ch === '\\') {
            escaped = true;
            continue;
        }
        if (inClass) {
            if (ch === ']' && classChars > 0) {
                inClass = false;
                pushAtom(pattern.slice(classStart, i + 1));
            } else {
                classChars += 1;
            }
            continue;
        }
        if (ch === '[') {
            inClass = true;
            classStart = i;
            classChars = 0;
            continue;
        }
        if (ch === '(') {
            if (pattern.startsWith('(?', i) && !pattern.startsWith('(?:', i)) return false;
            frames.push(newGrepFrame(i));
            continue;
        }
        if (ch === '|') {
            frames[frames.length - 1].alternation = true;
            continue;
        }
        if (ch === ')') {
            if (frames.length === 1) return false;
            const group = frames.pop() as GrepFrame;
            pushAtom(pattern.slice(group.groupStart, i + 1), group.containsQuantified, group.alternation);
            continue;
        }
        if (ch === '*' || ch === '+' || ch === '?') {
            const frame = frames[frames.length - 1];
            if (ch === '?' && frame.lastQuantified) {
                if (frame.lastLazy) return false;
                frame.lastLazy = true;
                continue;
            }
            if (!quantify()) return false;
            continue;
        }
        if (ch === '{') {
            const match = /^\{(\d+)(?:,(\d*))?\}/.exec(pattern.slice(i));
            if (!match) return false;
            const lower = Number(match[1]);
            const upper = match[2] === undefined ? lower : match[2] === '' ? MAX_GREP_QUANTIFIER : Number(match[2]);
            if (lower > MAX_GREP_QUANTIFIER || upper > MAX_GREP_QUANTIFIER || upper < lower) return false;
            i += match[0].length - 1;
            if (!quantify()) return false;
            continue;
        }
        if (ch === '^' || ch === '$') continue;
        pushAtom(ch);
    }
    return !escaped && !inClass && frames.length === 1;
}

interface GrepVerdict {
    hits: number[];
    timedOut: boolean;
}

function runRegexOnLines(
    runner: { script: vm.Script; context: vm.Context },
    lines: string[],
    budgetMs: number,
): GrepVerdict {
    runner.context.lines = lines;
    try {
        const out = runner.script.runInContext(runner.context, { timeout: Math.max(1, budgetMs) });
        return { hits: Array.isArray(out) ? (out as number[]) : [], timedOut: false };
    } catch (error) {
        if ((error as { code?: string }).code === 'ERR_SCRIPT_EXECUTION_TIMEOUT') {
            return { hits: [], timedOut: true };
        }
        throw error;
    }
}

function createRegexRunner(pattern: string): { script: vm.Script; context: vm.Context } {
    const context = vm.createContext({ pattern, lines: [] as string[] });
    const script = new vm.Script(
        '(function () {'
        + 'const re = new RegExp(pattern);'
        + 'const out = [];'
        + 'for (let i = 0; i < lines.length; i += 1) { if (re.test(lines[i])) out.push(i); }'
        + 'return out;'
        + '})();',
    );
    return { script, context };
}

function expandIpv6Groups(host: string): string[] | null {
    const halves = host.split('::');
    if (halves.length > 2) return null;
    if (halves.length === 1) {
        const parts = halves[0].split(':');
        return parts.length === 8 ? parts : null;
    }
    const left = halves[0] ? halves[0].split(':') : [];
    const right = halves[1] ? halves[1].split(':') : [];
    const missing = 8 - left.length - right.length;
    if (missing < 1) return null;
    return [...left, ...Array.from({ length: missing }, () => '0'), ...right];
}

function mappedIpv4(host: string): string | null {
    if (host.includes('.')) {
        const tail = host.slice(host.lastIndexOf(':') + 1);
        return isIP(tail) === 4 ? tail : null;
    }
    const groups = expandIpv6Groups(host);
    if (!groups) return null;
    if (groups.slice(0, 5).some((group) => parseInt(group, 16) !== 0)) return null;
    if (parseInt(groups[5], 16) !== 0xffff) return null;
    const high = parseInt(groups[6], 16);
    const low = parseInt(groups[7], 16);
    if (!Number.isFinite(high) || !Number.isFinite(low)) return null;
    return `${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`;
}

export async function readBoundedResponse(res: BoundedResponse, maxBytes: number): Promise<string> {
    const declared = Number(res.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > maxBytes) throw new Error('response too large');
    const reader = res.body?.getReader();
    if (!reader) return '';
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
        for (;;) {
            const part = await reader.read();
            if (part.done) break;
            if (!part.value) continue;
            total += part.value.byteLength;
            if (total > maxBytes) throw new Error('response too large');
            chunks.push(part.value);
        }
    } catch (error) {
        await reader.cancel().catch(() => undefined);
        throw error;
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
        merged.set(chunk, offset);
        offset += chunk.byteLength;
    }
    return Buffer.from(merged).toString('utf8');
}

export function safeJoin(root: string, rel: string): string | null {
    if (!rel || path.isAbsolute(rel)) return null;
    const base = path.resolve(root);
    const full = path.normalize(path.join(base, rel));
    if (full !== base && !full.startsWith(base + path.sep)) return null;
    return full;
}

export interface ToolRoots {
    primary: string;
    project?: string | null;
}

function isDirectory(dir: string): boolean {
    try {
        return fs.statSync(dir).isDirectory();
    } catch {
        return false;
    }
}

export function findProjectRoot(root: string, configured?: string | null): string | null {
    if (configured && configured.trim()) {
        const resolved = path.resolve(configured.trim());
        if (isDirectory(resolved)) return resolved;
    }
    let dir = path.resolve(root);
    for (;;) {
        if (fs.existsSync(path.join(dir, '.git'))) return dir;
        const parent = path.dirname(dir);
        if (!parent || parent === dir) return null;
        dir = parent;
    }
}

function normalizeRoots(root: string | ToolRoots): ToolRoots {
    if (typeof root === 'string') return { primary: path.resolve(root), project: null };
    const primary = path.resolve(root.primary);
    const project = root.project ? path.resolve(root.project) : null;
    return { primary, project: project && project !== primary ? project : null };
}

export function pathInsideRoot(root: string, full: string): boolean {
    const base = path.resolve(root);
    const resolved = path.resolve(full);
    return resolved === base || resolved.startsWith(base + path.sep);
}

export function isSecretFile(full: string): boolean {
    const base = path.basename(full).toLowerCase();
    if (base === '.env') return true;
    if (!base.startsWith('.env.')) return false;
    return !/^(?:example|sample|template)$/i.test(base.slice(5));
}

export interface ResolvedToolPath {
    full: string;
    real: string;
    outsidePrimary: boolean;
    fromProject: boolean;
}

function realRoot(root: string | null | undefined): string | null {
    if (!root) return null;
    try {
        return fs.realpathSync.native(root);
    } catch {
        return path.resolve(root);
    }
}

function physicalPath(full: string, forWrite: boolean, seen = new Set<string>()): string {
    const absolute = path.resolve(full);
    if (seen.has(absolute)) return absolute;
    seen.add(absolute);
    try {
        return fs.realpathSync.native(absolute);
    } catch {
    }
    let link = '';
    try {
        if (fs.lstatSync(absolute).isSymbolicLink()) link = fs.readlinkSync(absolute);
    } catch {
    }
    if (link) return physicalPath(path.resolve(path.dirname(absolute), link), forWrite, seen);
    if (!forWrite) return absolute;
    const parent = path.dirname(absolute);
    if (parent === absolute) return absolute;
    return path.join(physicalPath(parent, true, seen), path.basename(absolute));
}

function insideAny(base: string | null | undefined, physicalBase: string | null, lexical: string, real: string): boolean {
    if (!base) return false;
    if (physicalBase) {
        if (pathInsideRoot(physicalBase, real)) return true;
        if (physicalBase !== base || real !== lexical) return false;
    }
    return pathInsideRoot(base, lexical);
}

export function resolveToolPath(
    root: string | ToolRoots,
    rel: string,
    options: { forWrite?: boolean } = {},
): ResolvedToolPath | null {
    const roots = normalizeRoots(root);
    const realPrimary = realRoot(roots.primary);
    const realProject = realRoot(roots.project);
    if (!rel) {
        return {
            full: roots.primary,
            real: realPrimary || roots.primary,
            outsidePrimary: false,
            fromProject: false,
        };
    }
    if (path.isAbsolute(rel)) {
        const full = path.normalize(rel);
        const real = physicalPath(full, !!options.forWrite);
        return {
            full,
            real,
            outsidePrimary: !insideAny(roots.primary, realPrimary, full, real),
            fromProject: !!roots.project && insideAny(roots.project, realProject, full, real),
        };
    }
    const clean = rel.replace(/^(?:\.\/)+/, '');
    const bases = [roots.primary, roots.project].filter(
        (base, index, all): base is string => !!base && all.indexOf(base) === index,
    );
    for (const base of bases) {
        const full = path.normalize(path.join(base, clean));
        if (!pathInsideRoot(base, full)) continue;
        if (options.forWrite && !isDirectory(path.dirname(full))) continue;
        if (fs.existsSync(full) || options.forWrite) {
            const real = physicalPath(full, !!options.forWrite);
            return {
                full,
                real,
                outsidePrimary: !insideAny(roots.primary, realPrimary, full, real),
                fromProject: base !== roots.primary,
            };
        }
    }
    const primary = path.normalize(path.join(roots.primary, clean));
    if (!pathInsideRoot(roots.primary, primary)) return null;
    const real = physicalPath(primary, !!options.forWrite);
    return {
        full: primary,
        real,
        outsidePrimary: !insideAny(roots.primary, realPrimary, primary, real),
        fromProject: false,
    };
}

export function globPrefix(pattern: string): string {
    const value = pattern || '';
    let end = 0;
    while (end < value.length && value[end] !== '*' && value[end] !== '?' && value[end] !== '[') end += 1;
    const prefix = value.slice(0, end);
    const slash = prefix.lastIndexOf('/');
    return slash >= 0 ? prefix.slice(0, slash) : '';
}

const SKIP_DIRS = new Set([
    '.git',
    'node_modules',
    'dist',
    'build',
    'target',
    '.cache',
    '.opencode',
]);
const MAX_SCAN_FILES = 4000;
const MAX_FILE_BYTES = 512 * 1024;

interface WalkOptions {
    maxFiles?: number;
}

function walkFiles(root: string, dir: string, out: string[], options: WalkOptions): void {
    const limit = options.maxFiles ?? MAX_SCAN_FILES;
    if (out.length >= limit) return;
    let entries: fs.Dirent[];
    try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
        return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
        if (out.length >= limit) return;
        if (entry.name.startsWith('.')) continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            if (SKIP_DIRS.has(entry.name)) continue;
            walkFiles(root, full, out, options);
        } else if (entry.isFile()) {
            out.push(path.relative(root, full).split(path.sep).join('/'));
        }
    }
}

interface ScannedFile {
    full: string;
    display: string;
}

function scanToolFiles(root: string | ToolRoots, globPattern: string | undefined, max: number): ScannedFile[] {
    const roots = normalizeRoots(root);
    const bases = [roots.primary, roots.project].filter(
        (base, index, all): base is string => !!base && all.indexOf(base) === index,
    );
    let globRe: RegExp | null = null;
    if (globPattern) {
        try {
            globRe = globToRegExp(globPattern);
        } catch {
            globRe = null;
        }
    }
    const limit = Math.max(1, Math.min(max, 1000));
    const seen = new Set<string>();
    const out: ScannedFile[] = [];
    for (const base of bases) {
        const files: string[] = [];
        walkFiles(base, base, files, { maxFiles: Math.max(MAX_SCAN_FILES, limit * 10) });
        for (const rel of files) {
            if (globRe && !globRe.test(rel)) continue;
            const full = path.resolve(base, rel);
            if (seen.has(full)) continue;
            seen.add(full);
            out.push({ full, display: base === roots.primary ? rel : full });
            if (out.length >= limit) return out;
        }
    }
    return out;
}

export function listDirectory(root: string | ToolRoots, rel: string, max = 300, allowOutside = false): string {
    const resolved = resolveToolPath(root, rel || '.');
    if (!resolved) return 'outside root';
    if (resolved.outsidePrimary && !resolved.fromProject && !allowOutside) return 'outside root';
    try {
        const entries = fs.readdirSync(resolved.full, { withFileTypes: true });
        entries.sort((a, b) => a.name.localeCompare(b.name));
        const rows = entries
            .filter((entry) => entry.isDirectory() || !isSecretFile(path.join(resolved.full, entry.name)))
            .slice(0, Math.max(1, Math.min(max, 1000)))
            .map((entry) => `${entry.isDirectory() ? 'dir' : 'file'} ${entry.name}`);
        return rows.length > 0 ? rows.join('\n') : '(empty)';
    } catch (e) {
        return `list error: ${e instanceof Error ? e.message : String(e)}`;
    }
}

export function globToRegExp(pattern: string): RegExp {
    let source = '';
    for (let i = 0; i < pattern.length; i++) {
        const ch = pattern[i];
        if (ch === '*') {
            if (pattern[i + 1] === '*') {
                source += '.*';
                i += 1;
                if (pattern[i + 1] === '/') {
                    source += '(?:\\/|\\/.*\\/)?';
                    i += 1;
                }
            } else {
                source += '[^/]*';
            }
        } else if (ch === '?') {
            source += '[^/]';
        } else if (ch === '[') {
            const end = pattern.indexOf(']', i + 1);
            if (end > i) {
                source += pattern.slice(i, end + 1);
                i = end;
            } else {
                source += '\\[';
            }
        } else {
            source += ch.replace(/[\\^$.|(){}]/g, '\\$&');
        }
    }
    return new RegExp(`^${source}$`);
}

export function globFiles(root: string | ToolRoots, pattern: string, max = 200): string {
    if (!pattern) return 'empty pattern';
    try {
        globToRegExp(pattern);
    } catch (e) {
        return `glob error: ${e instanceof Error ? e.message : String(e)}`;
    }
    const hits = scanToolFiles(root, pattern, max).filter((hit) => !isSecretFile(hit.full));
    return hits.length > 0 ? hits.map((hit) => hit.display).join('\n') : '(no matches)';
}

export function grepFiles(root: string | ToolRoots, query: string, globPattern: string, max = 200): string {
    if (!query) return 'empty query';
    const literal = escapeRegExpLiteral(query);
    const useRegex = safeGrepPattern(query);
    let runner = createRegexRunner(useRegex ? query : literal);
    const limit = Math.max(1, Math.min(max, 1000));
    const deadline = Date.now() + MAX_GREP_TOTAL_MS;
    const rows: string[] = [];
    let truncated = false;
    const files = scanToolFiles(root, globPattern || undefined, max);
    for (const file of files) {
        if (rows.length >= limit) break;
        if (Date.now() >= deadline) {
            truncated = true;
            break;
        }
        if (isSecretFile(file.full)) continue;
        let stat: fs.Stats;
        try {
            stat = fs.statSync(file.full);
        } catch {
            continue;
        }
        if (stat.size > MAX_FILE_BYTES) continue;
        let text: string;
        try {
            text = fs.readFileSync(file.full, 'utf8');
        } catch {
            continue;
        }
        if (text.includes('\u0000')) continue;
        const lines = text.split('\n');
        const budget = Math.min(MAX_GREP_REGEX_MS, deadline - Date.now());
        let verdict: GrepVerdict;
        try {
            verdict = runRegexOnLines(runner, lines, budget);
        } catch {
            runner = createRegexRunner(literal);
            verdict = runRegexOnLines(runner, lines, Math.min(MAX_GREP_REGEX_MS, deadline - Date.now()));
        }
        if (verdict.timedOut) {
            runner = createRegexRunner(literal);
            verdict = runRegexOnLines(runner, lines, Math.min(MAX_GREP_REGEX_MS, deadline - Date.now()));
        }
        if (verdict.timedOut) {
            truncated = true;
            break;
        }
        for (const index of verdict.hits) {
            if (rows.length >= limit) break;
            if (index < 0 || index >= lines.length) continue;
            rows.push(`${file.display}:${index + 1}: ${lines[index].slice(0, 500)}`);
        }
    }
    if (truncated) {
        return rows.length > 0
            ? `${rows.join('\n')}\n(search timed out; results may be incomplete)`
            : '(no matches before the search timeout)';
    }
    return rows.length > 0 ? rows.join('\n') : '(no matches)';
}

export async function grepFilesAsync(root: string | ToolRoots, query: string, globPattern: string, max = 200): Promise<string> {
    if (!query) return 'empty query';
    const literal = escapeRegExpLiteral(query);
    const useRegex = safeGrepPattern(query);
    let runner = createRegexRunner(useRegex ? query : literal);
    const limit = Math.max(1, Math.min(max, 1000));
    const deadline = Date.now() + MAX_GREP_TOTAL_MS;
    const rows: string[] = [];
    let truncated = false;
    const files = scanToolFiles(root, globPattern || undefined, max);
    for (let index = 0; index < files.length; index += 1) {
        const file = files[index];
        if (rows.length >= limit) break;
        if (Date.now() >= deadline) {
            truncated = true;
            break;
        }
        // Yield to the event loop so Telegram updates, streaming and other
        // sessions are not frozen by a large repository scan.
        if (index % 8 === 0) await new Promise<void>((resolve) => setImmediate(resolve));
        if (isSecretFile(file.full)) continue;
        let stat: fs.Stats;
        try {
            stat = await fs.promises.stat(file.full);
        } catch {
            continue;
        }
        if (stat.size > MAX_FILE_BYTES) continue;
        let text: string;
        try {
            text = await fs.promises.readFile(file.full, 'utf8');
        } catch {
            continue;
        }
        if (text.includes('\u0000')) continue;
        const lines = text.split('\n');
        const budget = Math.min(MAX_GREP_REGEX_MS, deadline - Date.now());
        let verdict: GrepVerdict;
        try {
            verdict = runRegexOnLines(runner, lines, budget);
        } catch {
            runner = createRegexRunner(literal);
            verdict = runRegexOnLines(runner, lines, Math.min(MAX_GREP_REGEX_MS, deadline - Date.now()));
        }
        if (verdict.timedOut) {
            runner = createRegexRunner(literal);
            verdict = runRegexOnLines(runner, lines, Math.min(MAX_GREP_REGEX_MS, deadline - Date.now()));
        }
        if (verdict.timedOut) {
            truncated = true;
            break;
        }
        for (const hit of verdict.hits) {
            if (rows.length >= limit) break;
            if (hit < 0 || hit >= lines.length) continue;
            rows.push(`${file.display}:${hit + 1}: ${lines[hit].slice(0, 500)}`);
        }
    }
    if (truncated) {
        return rows.length > 0
            ? `${rows.join('\n')}\n(search timed out; results may be incomplete)`
            : '(no matches before the search timeout)';
    }
    return rows.length > 0 ? rows.join('\n') : '(no matches)';
}

export function writeFileAtomic(full: string, content: string): void {
    const dir = path.dirname(full);
    const temp = path.join(dir, `.${path.basename(full)}.${process.pid}.${Date.now()}.tmp`);
    let mode = 0o644;
    try {
        mode = fs.statSync(full).mode & 0o777;
    } catch {
    }
    let fd: number | null = null;
    try {
        fd = fs.openSync(temp, 'wx', mode);
        fs.writeFileSync(fd, content);
        fs.fsyncSync(fd);
        fs.closeSync(fd);
        fd = null;
        fs.renameSync(temp, full);
    } catch (error) {
        if (fd !== null) {
            try {
                fs.closeSync(fd);
            } catch {
            }
        }
        try {
            fs.unlinkSync(temp);
        } catch {
        }
        throw error;
    }
}

export function editFile(root: string | ToolRoots, rel: string, oldText: string, newText: string, all = false, allowOutside = false): string {
    if (!oldText) return 'edit error: old text is empty';
    const resolved = resolveToolPath(root, rel, { forWrite: true });
    if (!resolved) return 'outside root';
    if (resolved.outsidePrimary && !resolved.fromProject && !allowOutside) return 'outside root';
    if (isSecretFile(resolved.real)) return 'edit error: .env files are protected by the secret guard';
    const full = resolved.real;
    let text: string;
    try {
        text = fs.readFileSync(full, 'utf8');
    } catch (e) {
        return `edit error: ${e instanceof Error ? e.message : String(e)}`;
    }
    const count = text.split(oldText).length - 1;
    if (count === 0) return 'edit error: old text not found';
    if (count > 1 && !all) {
        return `edit error: old text matches ${count} places, pass a longer unique fragment or set all=1`;
    }
    const replaced = all ? text.split(oldText).join(newText) : text.replace(oldText, () => newText);
    try {
        writeFileAtomic(full, replaced);
    } catch (e) {
        return `edit error: ${e instanceof Error ? e.message : String(e)}`;
    }
    return `replaced ${all ? count : 1} of ${count} occurrence(s)`;
}

function stripTagBlocks(html: string, names: string[]): string {
    const lower = html.toLowerCase();
    let out = '';
    let cursor = 0;
    for (;;) {
        let open = -1;
        let tag = '';
        for (const name of names) {
            const at = lower.indexOf(`<${name}`, cursor);
            if (at >= 0 && (open < 0 || at < open)) {
                open = at;
                tag = name;
            }
        }
        if (open < 0) {
            out += html.slice(cursor);
            break;
        }
        out += html.slice(cursor, open);
        const close = lower.indexOf(`</${tag}`, open);
        if (close < 0) break;
        const end = lower.indexOf('>', close);
        if (end < 0) break;
        cursor = end + 1;
    }
    return out;
}

export function stripHtml(html: string): string {
    return stripTagBlocks(html, ['script', 'style', 'noscript'])
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/[ \t]{2,}/g, ' ')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

function privateHost(hostname: string): boolean {
    const host = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
    if (!host) return true;
    if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return true;
    if (/^(?:0x[0-9a-f]+|\d+)$/i.test(host)) return true;
    const version = isIP(host);
    if (version === 6) {
        const mapped = mappedIpv4(host);
        if (mapped && privateHost(mapped)) return true;
        if (host === '::' || host === '::1') return true;
        if (/^f[cd][0-9a-f]{2}:/i.test(host)) return true;
        if (/^fe[89ab][0-9a-f]:/i.test(host)) return true;
        if (/^ff[0-9a-f]{2}:/i.test(host)) return true;
        if (/^2001:db8:/i.test(host)) return true;
        if (/^64:ff9b:/i.test(host)) return true;
        if (/^2002:/i.test(host)) return true;
        return false;
    }
    if (version !== 4) return false;
    const parts = host.split('.').map(Number);
    const [a, b, c] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
    if (a === 198 && (b === 18 || b === 19)) return true;
    if (a === 198 && b === 51 && c === 100) return true;
    if (a === 203 && b === 0 && c === 113) return true;
    if (a >= 224) return true;
    return false;
}

interface SensitiveAddress {
    address: string;
    family: number;
}

async function resolvePublicAddress(hostname: string, timeoutMs = 5000): Promise<SensitiveAddress[] | string> {
    const host = hostname.replace(/^\[|\]$/g, '');
    const literal = isIP(host);
    if (literal !== 0) {
        if (privateHost(host)) return 'webfetch error: private addresses are blocked';
        return [{ address: host, family: literal }];
    }
    let rows: dns.LookupAddress[];
    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
        const lookup = dns.promises.lookup(host, { all: true, verbatim: true });
        const timeout = new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error('dns lookup timeout')), Math.max(1, Math.min(timeoutMs, 5000)));
            timer.unref?.();
        });
        rows = await Promise.race([lookup, timeout]);
    } catch {
        return 'webfetch error: dns lookup failed';
    } finally {
        if (timer) clearTimeout(timer);
    }
    if (rows.length === 0) return 'webfetch error: dns lookup failed';
    const pinned = rows.map((row) => ({ address: row.address, family: row.family }));
    for (const row of pinned) {
        if (privateHost(row.address)) return 'webfetch error: private addresses are blocked';
    }
    return pinned;
}

interface WebResponse {
    status: number;
    location: string | null;
    contentType: string | null;
    body: Buffer;
}

function requestPinned(target: URL, address: string, signal: AbortSignal): Promise<WebResponse> {
    return new Promise((resolve, reject) => {
        const secure = target.protocol === 'https:';
        const options: https.RequestOptions = {
            host: address,
            port: target.port || (secure ? 443 : 80),
            path: `${target.pathname || '/'}${target.search}`,
            method: 'GET',
            headers: {
                Accept: 'text/html,text/plain,application/json;q=0.9',
                'User-Agent': 'durevcode/0.1',
                Host: target.host,
            },
            signal,
        };
        if (secure) options.servername = target.hostname.replace(/^\[|\]$/g, '');
        const req = (secure ? https : http).request(options, (res) => {
            const status = res.statusCode || 0;
            const location = typeof res.headers.location === 'string' ? res.headers.location : null;
            const rawType = res.headers['content-type'];
            const contentType = typeof rawType === 'string' ? rawType : null;
            if (status < 200 || status >= 300) {
                res.resume();
                resolve({ status, location, contentType, body: Buffer.alloc(0) });
                return;
            }
            const chunks: Buffer[] = [];
            let total = 0;
            let settled = false;
            res.on('data', (chunk: Buffer) => {
                if (settled) return;
                total += chunk.length;
                if (total > MAX_WEBFETCH_BYTES) {
                    settled = true;
                    req.destroy();
                    reject(new Error('response too large'));
                    return;
                }
                chunks.push(chunk);
            });
            res.on('error', (error) => {
                if (settled) return;
                settled = true;
                reject(error);
            });
            res.on('end', () => {
                if (settled) return;
                settled = true;
                resolve({ status, location, contentType, body: Buffer.concat(chunks) });
            });
        });
        req.on('error', reject);
        req.end();
    });
}

export async function fetchWeb(url: string, maxChars: number, timeoutMs: number, signal?: AbortSignal): Promise<string> {
    let parsed: URL;
    try {
        parsed = new URL(url);
    } catch {
        return 'webfetch error: invalid url';
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return 'webfetch error: unsupported scheme';
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const onAbort = () => controller.abort();
    if (signal) {
        if (signal.aborted) {
            clearTimeout(timer);
            return 'webfetch aborted';
        }
        signal.addEventListener('abort', onAbort, { once: true });
    }
    try {
        let target = parsed;
        for (let hop = 0; hop <= 5; hop += 1) {
            if (privateHost(target.hostname)) return 'webfetch error: private addresses are blocked';
            const pinned = await resolvePublicAddress(target.hostname, timeoutMs);
            if (typeof pinned === 'string') return pinned;
            const res = await requestPinned(target, pinned[0].address, controller.signal);
            if (res.status >= 300 && res.status < 400) {
                if (!res.location) return `webfetch failed: ${res.status}`;
                const next = new URL(res.location, target);
                if (next.protocol !== 'http:' && next.protocol !== 'https:') return 'webfetch error: unsupported scheme';
                target = next;
                continue;
            }
            if (res.status < 200 || res.status >= 300) return `webfetch failed: ${res.status}`;
            if (res.body.length > MAX_WEBFETCH_BYTES) return 'webfetch error: response too large';
            const raw = res.body.toString('utf8');
            const text = (res.contentType || '').includes('html') ? stripHtml(raw) : raw;
            return text.slice(0, Math.max(1, maxChars));
        }
        return 'webfetch error: too many redirects';
    } catch (e) {
        return `webfetch error: ${e instanceof Error ? e.message : String(e)}`;
    } finally {
        clearTimeout(timer);
        if (signal) signal.removeEventListener('abort', onAbort);
    }
}

type SearchProviderKind = 'brave' | 'tavily' | 'serper';

interface SearchConfiguredProvider {
    kind: SearchProviderKind;
    url: string;
    key: string;
}

function validEndpoint(raw: string | undefined): string | null {
    if (!raw) return null;
    try {
        const parsed = new URL(raw);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
        return parsed.toString();
    } catch {
        return null;
    }
}

function configuredSearchProviders(endpoints?: SearchEndpoints): SearchConfiguredProvider[] {
    const out: SearchConfiguredProvider[] = [];
    const definitions: Array<{ kind: SearchProviderKind; url: string | null; key: string | undefined }> = [
        { kind: 'brave', url: validEndpoint(endpoints?.brave), key: process.env.BRAVE_SEARCH_API_KEY },
        { kind: 'tavily', url: validEndpoint(endpoints?.tavily), key: process.env.TAVILY_API_KEY },
        { kind: 'serper', url: validEndpoint(endpoints?.serper), key: process.env.SERPER_API_KEY },
    ];
    for (const item of definitions) {
        if (item.url && item.key) out.push({ kind: item.kind, url: item.url, key: item.key });
    }
    return out;
}

export {
    extractDesktopAppIntent,
    findDesktopApps,
    launchDesktopApp,
    normalizeDesktopApp,
    normalizeDesktopLookup,
    resolveDesktopApp,
} from './desktop-apps';
export type {
    DesktopAppLaunchOptions,
    DesktopAppLookupOptions,
    DesktopAppResolution,
} from './desktop-apps';


export async function webSearch(
    query: string,
    maxResults: number,
    timeoutMs: number,
    signal?: AbortSignal,
    endpoints?: SearchEndpoints,
): Promise<string> {
    if (!query) return 'websearch error: empty query';
    const providers = configuredSearchProviders(endpoints);
    if (providers.length === 0) return 'websearch unavailable: configure a search endpoint and API key in the host';
    const selected = providers[0];
    const limit = Math.max(1, Math.min(maxResults, 20));
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const onAbort = () => controller.abort();
    if (signal) {
        if (signal.aborted) {
            clearTimeout(timer);
            return 'websearch aborted';
        }
        signal.addEventListener('abort', onAbort, { once: true });
    }
    try {
        if (selected.kind === 'brave') {
            const url = new URL(selected.url);
            url.searchParams.set('q', query);
            url.searchParams.set('count', String(limit));
            const res = await fetch(url.toString(), {
                headers: { Accept: 'application/json', 'X-Subscription-Token': selected.key },
                signal: controller.signal,
            });
            if (!res.ok) return `websearch failed: ${res.status}`;
            const data = JSON.parse(await readBoundedResponse(res as unknown as BoundedResponse, MAX_SEARCH_RESPONSE_BYTES)) as { web?: { results?: Array<{ title?: string; url?: string; description?: string }> } };
            const rows = (data.web?.results || []).map((r) => `${r.title || r.url || ''}\n${r.url || ''}\n${r.description || ''}`.trim());
            return rows.length > 0 ? rows.join('\n\n') : '(no results)';
        }
        const isTavily = selected.kind === 'tavily';
        const res = await fetch(selected.url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...(isTavily ? {} : { 'X-API-KEY': selected.key }) },
            body: JSON.stringify(isTavily
                ? { api_key: selected.key, query, max_results: limit }
                : { q: query, num: limit }),
            signal: controller.signal,
        });
        if (!res.ok) return `websearch failed: ${res.status}`;
        const data = JSON.parse(await readBoundedResponse(res as unknown as BoundedResponse, MAX_SEARCH_RESPONSE_BYTES)) as {
            results?: Array<{ title?: string; url?: string; content?: string; snippet?: string }>;
            organic?: Array<{ title?: string; link?: string; snippet?: string }>;
        };
        const rows = (isTavily ? data.results || [] : data.organic || []).map((r) =>
            `${r.title || ''}\n${('url' in r ? r.url : 'link' in r ? r.link : '') || ''}\n${'content' in r ? r.content : r.snippet || ''}`.trim(),
        );
        return rows.length > 0 ? rows.join('\n\n') : '(no results)';
    } catch (e) {
        return `websearch error: ${e instanceof Error ? e.message : String(e)}`;
    } finally {
        clearTimeout(timer);
        if (signal) signal.removeEventListener('abort', onAbort);
    }
}
