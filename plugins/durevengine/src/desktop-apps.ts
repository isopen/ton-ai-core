import { spawn, type ChildProcess } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { childEnv } from './components';

export interface DesktopAppCommand {
    command: string;
    args?: string[];
}

export interface DesktopAppResolution {
    id: string;
    name: string;
    command: string;
    args: string[];
    source: 'desktop' | 'path';
}

export interface DesktopAppLookupOptions {
    platform?: string;
    env?: NodeJS.ProcessEnv;
    pathEnv?: string;
    desktopDirs?: string[];
    minScore?: number;
}

export interface DesktopAppLaunchOptions extends DesktopAppLookupOptions {
    spawnFn?: typeof spawn;
    resolved?: DesktopAppResolution;
}

interface DesktopKey {
    value: string;
    weight: number;
}

interface DesktopEntry {
    id: string;
    names: string[];
    russianNames: string[];
    keys: DesktopKey[];
    command: string;
    args: string[];
    source: 'desktop' | 'path';
}

const STOP_WORDS = new Set([
    'app', 'application', 'program', 'programm', 'please', 'the',
    'приложение', 'программа', 'программу', 'пожалуйста', 'можешь', 'можете', 'мог', 'бы',
    'на', 'в', 'системе', 'компьютере', 'компе', 'нем', 'нём',
]);

const FILE_EXTENSIONS = new Set([
    'json', 'jsonc', 'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'sh', 'bash', 'zsh', 'fish',
    'env', 'md', 'mdx', 'txt', 'yaml', 'yml', 'toml', 'ini', 'cfg', 'conf', 'lock', 'log',
    'py', 'rs', 'go', 'java', 'c', 'h', 'cpp', 'hpp', 'cs', 'rb', 'php', 'html', 'htm',
    'css', 'scss', 'sass', 'svg', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'pdf', 'zip',
    'tar', 'gz', 'tgz', 'sql', 'db', 'sqlite', 'xml', 'csv', 'tsv', 'diff', 'patch',
]);

const NON_APP_QUERIES = new Set([
    'test', 'tests', 'testing', 'build', 'builds', 'compile', 'lint', 'typecheck', 'format',
    'deploy', 'deployment', 'install', 'update', 'upgrade', 'server', 'dev server', 'npm test',
    'npm run test', 'run tests', 'package', 'dependencies', 'script', 'scripts', 'migration',
    'migrations', 'benchmark', 'benchmarks', 'ci', 'git status', 'git diff', 'docker',
    'container', 'command', 'shell',
    'тест', 'тесты', 'тестирование', 'сборка', 'сборку', 'собрать', 'компиляция', 'линт',
    'деплой', 'установка', 'обновление', 'сервер', 'скрипт', 'скрипты', 'проверка',
    'проверки', 'зависимости', 'миграции',
]);

export function isFileLikeRequest(raw: string): boolean {
    const text = String(raw || '').trim();
    if (!text) return true;
    if (/[\\/]/.test(text)) return true;
    if (/^(?:~|\$)/.test(text)) return true;
    if (/^\.\S/.test(text)) return true;
    if (/\bhttps?:\/\//i.test(text)) return true;
    if (/[|&;<>`$]/.test(text)) return true;
    const tail = text.replace(/[)\].,!?;:'"]+$/, '');
    const ext = /\.([A-Za-z0-9]{1,10})$/.exec(tail);
    return !!ext && FILE_EXTENSIONS.has(ext[1].toLowerCase());
}

export function isNonAppRequest(raw: string): boolean {
    const text = String(raw || '').trim();
    if (isFileLikeRequest(text)) return true;
    const normalized = normalizeDesktopLookup(text);
    if (!normalized) return true;
    if (NON_APP_QUERIES.has(normalized)) return true;
    const tokens = normalized.split(' ').filter(Boolean);
    if (tokens.length > 0 && NON_APP_QUERIES.has(tokens[0])) {
        const rest = tokens.slice(1);
        const generic = new Set(['run', 'runs', 'suite', 'folder', 'directory', 'file', 'results', 'запуск', 'папка', 'папку', 'каталог', 'файл', 'результаты']);
        if (rest.every((token) => generic.has(token))) return true;
    }
    if (/^(?:file|файл)(?:\s|$)/.test(normalized) && !/\b(?:manager|менеджер)(?:\s|$)/.test(normalized)) return true;
    return false;
}

const CYRILLIC_TO_LATIN: Record<string, string> = {
    а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y',
    к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f',
    х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
};

const SEARCH_SYNONYMS: Record<string, string[]> = {
    'калькулятор': ['calculator', 'calc'],
    'браузер': ['browser', 'chrome', 'chromium', 'firefox'],
    'веб браузер': ['browser', 'chrome', 'firefox'],
    'файловый менеджер': ['files', 'file manager', 'nautilus'],
    'файлы': ['files', 'file manager', 'nautilus'],
    'проводник': ['files', 'file manager', 'explorer'],
    'настройки': ['settings', 'control center'],
    'параметры': ['settings', 'preferences'],
    'терминал': ['terminal', 'console'],
    'текстовый редактор': ['text editor'],
    'редактор': ['editor'],
    'электронная таблица': ['spreadsheet'],
    'таблица': ['spreadsheet'],
    'презентация': ['presentation'],
    'офисный пакет': ['office'],
    'офис': ['office'],
    'музыка': ['music', 'audio'],
    'видео': ['video', 'player'],
    'просмотрщик изображений': ['image viewer', 'viewer'],
    'почта': ['mail', 'email'],
};

export function normalizeDesktopLookup(value: string): string {
    return String(value || '')
        .toLowerCase()
        .replace(/ё/g, 'е')
        .replace(/[\u2010-\u2015]/g, '-')
        .replace(/[^a-z0-9\u0400-\u04ff]+/g, ' ')
        .trim()
        .split(/\s+/)
        .filter((token) => token && !STOP_WORDS.has(token))
        .join(' ');
}

function splitCamel(raw: string): string[] {
    return String(raw || '')
        .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
        .split(/[^A-Za-z0-9\u0400-\u04ff]+/)
        .filter(Boolean);
}

function tokenize(raw: string): string[] {
    return splitCamel(raw)
        .map((token) => normalizeDesktopLookup(token))
        .flatMap((token) => token.split(' '))
        .filter(Boolean);
}

export function extractDesktopAppIntent(prompt: string): string | null {
    const verb = /(?:^|[\s,;:!-])(?:launch|open|start|run|запусти(?:те)?|запустить|открой(?:те)?|открыть|запускай|открывай)(?=[\s,;:!?.-]|$)/i.exec(prompt || '');
    if (!verb) return null;
    let rest = prompt.slice(verb.index + verb[0].length).trim();
    rest = rest.replace(/^[,;:!\s-]+/, '');
    rest = rest.replace(/^(?:please|пожалуйста)\b[\s,;:!-]*/i, '');
    rest = rest.replace(/(?:^|\s)(?:на компьютере|на компе|в системе|на системе|на нём|на нем)(?=\s|$)/gi, ' ');
    rest = rest.replace(/[,;:\s-]+(?:please|пожалуйста)\s*[?.!;:]*$/i, '');
    rest = rest.replace(/[?.!;:]+$/, '').trim();
    if (!rest || isNonAppRequest(rest)) return null;
    return rest;
}

function lookupOptions(options: DesktopAppLookupOptions): {
    platform: string;
    env: NodeJS.ProcessEnv;
    pathEnv: string;
    desktopDirs: string[];
    minScore: number;
} {
    const env = options.env || process.env;
    const home = env.HOME || process.env.HOME || '';
    const dataHome = env.XDG_DATA_HOME || (home ? path.join(home, '.local', 'share') : '');
    const separator = env.PATH?.includes(';') ? ';' : path.delimiter;
    const dataDirs = (env.XDG_DATA_DIRS || '/usr/local/share:/usr/share')
        .split(separator)
        .filter(Boolean)
        .map((entry) => path.join(entry, 'applications'));
    const desktopDirs = options.desktopDirs || [
        dataHome ? path.join(dataHome, 'applications') : '',
        ...dataDirs,
        '/var/lib/snapd/desktop/applications',
    ].filter(Boolean);
    return {
        platform: options.platform || process.platform,
        env,
        pathEnv: options.pathEnv ?? env.PATH ?? '',
        desktopDirs,
        minScore: typeof options.minScore === 'number' ? options.minScore : 0,
    };
}

function executableAt(command: string, pathEnv: string, platform: string): string | null {
    const candidates = path.isAbsolute(command) || command.includes('/')
        ? [command]
        : platform === 'win32'
            ? [command]
            : pathEnv.split(path.delimiter).filter(Boolean).map((dir) => path.join(dir, command));
    for (const candidate of candidates) {
        try {
            if (platform !== 'win32') {
                fs.accessSync(candidate, fs.constants.X_OK);
                if (!fs.statSync(candidate).isFile()) continue;
            }
            return candidate;
        } catch {
        }
    }
    return null;
}

function splitExec(value: string): string[] {
    const out: string[] = [];
    let current = '';
    let quote: string | null = null;
    let escaped = false;
    for (const ch of value) {
        if (escaped) {
            current += ch;
            escaped = false;
            continue;
        }
        if (ch === '\\') {
            escaped = true;
            continue;
        }
        if (quote) {
            if (ch === quote) quote = null;
            else current += ch;
            continue;
        }
        if (ch === '"' || ch === "'") {
            quote = ch;
            continue;
        }
        if (/\s/.test(ch)) {
            if (current) out.push(current);
            current = '';
            continue;
        }
        current += ch;
    }
    if (current) out.push(current);
    return out;
}

function parseDesktopEntry(file: string, options: ReturnType<typeof lookupOptions>): DesktopEntry | null {
    let text: string;
    try {
        text = fs.readFileSync(file, 'utf8');
    } catch {
        return null;
    }
    const values = new Map<string, string>();
    let inMain = false;
    for (const rawLine of text.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line.startsWith('#')) continue;
        if (line.startsWith('[')) {
            inMain = line === '[Desktop Entry]';
            continue;
        }
        if (!inMain) continue;
        const eq = line.indexOf('=');
        if (eq > 0) values.set(line.slice(0, eq).trim(), line.slice(eq + 1).trim());
    }
    if (values.get('Hidden') === 'true' || values.get('NoDisplay') === 'true' || values.get('Terminal') === 'true') return null;
    const exec = values.get('Exec') || values.get('TryExec') || '';
    if (!exec) return null;
    let argv = splitExec(exec).filter((token) => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(token));
    argv = argv.map((token) => token.replace(/%[fFuUickdDnNvVm]/g, '')).filter(Boolean);
    if (argv.length === 0) return null;
    const command = executableAt(argv[0], options.pathEnv, options.platform);
    if (!command) return null;
    const names: string[] = [];
    const russianNames: string[] = [];
    const keys: DesktopKey[] = [];
    for (const [key, value] of values) {
        if (!value.trim()) continue;
        if (key === 'Name' || key.startsWith('Name[') || key === 'GenericName' || key.startsWith('GenericName[')) {
            names.push(value.trim());
            if (/^Name\[ru(?:\]|[-_])/i.test(key)) russianNames.push(value.trim());
            keys.push({ value: value.trim(), weight: 3 });
        }
        if (key === 'Keywords') {
            for (const keyword of value.split(';')) {
                if (keyword.trim()) keys.push({ value: keyword.trim(), weight: 2 });
            }
        }
    }
    const id = path.basename(file).replace(/\.desktop$/i, '');
    names.push(id);
    keys.push(
        { value: id, weight: 2 },
        { value: argv[0], weight: 1 },
        { value: path.basename(argv[0], path.extname(argv[0])), weight: 1 },
    );
    return { id, names, russianNames, keys, command, args: argv.slice(1), source: 'desktop' };
}

function desktopEntries(options: ReturnType<typeof lookupOptions>): DesktopEntry[] {
    const out: DesktopEntry[] = [];
    const seenFiles = new Set<string>();
    for (const dir of options.desktopDirs) {
        let files: string[];
        try {
            files = fs.readdirSync(dir).filter((name) => name.endsWith('.desktop')).sort();
        } catch {
            continue;
        }
        for (const name of files.slice(0, 2000)) {
            const full = path.join(dir, name);
            if (seenFiles.has(full)) continue;
            seenFiles.add(full);
            const entry = parseDesktopEntry(full, options);
            if (entry) out.push(entry);
        }
    }
    return out;
}

function pathEntries(options: ReturnType<typeof lookupOptions>): DesktopEntry[] {
    const out: DesktopEntry[] = [];
    const seen = new Set<string>();
    for (const dir of options.pathEnv.split(path.delimiter).filter(Boolean)) {
        let names: string[];
        try {
            names = fs.readdirSync(dir).filter((name) => !name.startsWith('.')).sort();
        } catch {
            continue;
        }
        for (const name of names.slice(0, 2000)) {
            if (seen.has(name)) continue;
            const full = path.join(dir, name);
            try {
                if (options.platform !== 'win32') {
                    if (!fs.statSync(full).isFile()) continue;
                    fs.accessSync(full, fs.constants.X_OK);
                }
            } catch {
                continue;
            }
            seen.add(name);
            out.push({
                id: name,
                names: [name],
                russianNames: [],
                keys: [{ value: name, weight: 2 }],
                command: full,
                args: [],
                source: 'path',
            });
        }
    }
    return out;
}

function latinize(value: string): string {
    return String(value || '')
        .split('')
        .map((ch) => CYRILLIC_TO_LATIN[ch.toLowerCase()] ?? ch.toLowerCase())
        .join('');
}

function editDistance(a: string, b: string): number {
    if (a === b) return 0;
    if (!a.length) return b.length;
    if (!b.length) return a.length;
    let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
        const next = [i];
        for (let j = 1; j <= b.length; j++) {
            next[j] = Math.min(
                next[j - 1] + 1,
                prev[j] + 1,
                prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
            );
        }
        prev = next;
    }
    return prev[b.length];
}

function tokensEquivalent(query: string, candidate: string): boolean {
    if (query === candidate) return true;
    if (SEARCH_SYNONYMS[query]?.includes(candidate)) return true;
    const left = latinize(query);
    const right = latinize(candidate);
    if (left === right) return true;
    if (left.length < 5 || right.length < 5) return false;
    const tolerance = Math.max(2, Math.ceil(Math.min(left.length, right.length) / 3));
    return editDistance(left, right) <= tolerance;
}

function expandedQuery(raw: string): { phrase: string; tokens: string[]; expanded: Set<string> } {
    const phrase = normalizeDesktopLookup(raw);
    const tokens = tokenize(raw);
    const expanded = new Set(tokens);
    for (const token of tokens) {
        for (const synonym of SEARCH_SYNONYMS[token] || []) expanded.add(normalizeDesktopLookup(synonym));
    }
    for (const [key, synonyms] of Object.entries(SEARCH_SYNONYMS)) {
        const normalizedKey = normalizeDesktopLookup(key);
        const keyTokens = normalizedKey.split(' ').filter(Boolean);
        if (keyTokens.length > 0 && keyTokens.every((token) => tokens.includes(token))) {
            for (const synonym of synonyms) expanded.add(normalizeDesktopLookup(synonym));
        }
    }
    return { phrase, tokens, expanded };
}

function rankEntry(query: ReturnType<typeof expandedQuery>, entry: DesktopEntry): number {
    if (!query.phrase) return 0;
    let score = 0;
    for (const key of entry.keys) {
        const normalizedKey = normalizeDesktopLookup(key.value);
        if (!normalizedKey) continue;
        let match = 0;
        let covered = 0;
        if (normalizedKey === query.phrase) {
            match = 1000;
        } else {
            const candidateTokens = tokenize(key.value);
            if (candidateTokens.length > 0) {
                covered = query.tokens.filter((token) => candidateTokens.some((candidate) => tokensEquivalent(token, candidate))).length;
                if (query.tokens.length > 0 && covered === query.tokens.length) match = 950;
                else if (candidateTokens.every((token) => query.expanded.has(token))) match = 900;
                else if (candidateTokens.some((token) => query.expanded.has(token))) match = 720;
                else if (covered > 0) match = 640;
            }
        }
        if (match > 0) score = Math.max(score, match + key.weight + covered * 10);
    }
    return score;
}

function displayName(entry: DesktopEntry, raw: string): string {
    if (/[\u0400-\u04ff]/.test(raw || '') && entry.russianNames.length > 0) {
        return entry.russianNames[0];
    }
    return entry.names[0] || entry.id;
}

const CATALOG_TTL_MS = 10_000;
let catalogCache: { key: string; at: number; entries: DesktopEntry[] } | null = null;

function catalogEntries(options: ReturnType<typeof lookupOptions>): DesktopEntry[] {
    const key = [
        options.platform,
        options.pathEnv,
        options.desktopDirs.join(':'),
        options.env.HOME || '',
        options.env.XDG_DATA_HOME || '',
    ].join('|');
    const now = Date.now();
    if (catalogCache && catalogCache.key === key && now - catalogCache.at < CATALOG_TTL_MS) {
        return catalogCache.entries;
    }
    const entries = [...desktopEntries(options), ...pathEntries(options)];
    catalogCache = { key, at: now, entries };
    return entries;
}

export function findDesktopApps(
    raw: string,
    options: DesktopAppLookupOptions = {},
    limit = 8,
): DesktopAppResolution[] {
    const normalized = lookupOptions(options);
    const query = extractDesktopAppIntent(raw) || raw;
    if (isNonAppRequest(query)) return [];
    const entries = catalogEntries(normalized);
    const expanded = expandedQuery(query);
    const ranked = entries
        .map((entry) => ({ entry, score: rankEntry(expanded, entry) }))
        .filter((item) => item.score > 0 && item.score >= normalized.minScore)
        .sort((a, b) => b.score - a.score
            || a.entry.args.length - b.entry.args.length
            || (a.entry.source === b.entry.source ? 0 : a.entry.source === 'desktop' ? -1 : 1)
            || a.entry.id.length - b.entry.id.length);
    const seenCommands = new Set<string>();
    const out: DesktopAppResolution[] = [];
    for (const { entry } of ranked) {
        if (seenCommands.has(entry.command)) continue;
        seenCommands.add(entry.command);
        out.push({
            id: entry.id,
            name: displayName(entry, query),
            command: entry.command,
            args: entry.args,
            source: entry.source,
        });
        if (out.length >= Math.max(1, Math.min(limit, 20))) break;
    }
    return out;
}

export function resolveDesktopApp(raw: string, options: DesktopAppLookupOptions = {}): DesktopAppResolution | null {
    const query = extractDesktopAppIntent(raw) || raw;
    if (isNonAppRequest(query)) return null;
    return findDesktopApps(query, options, 1)[0] || null;
}

export function normalizeDesktopApp(raw: string, options: DesktopAppLookupOptions = {}): string | null {
    return resolveDesktopApp(raw, options)?.id ?? null;
}

export async function launchDesktopApp(
    rawName: string,
    options: DesktopAppLaunchOptions = {},
): Promise<string> {
    const app = options.resolved || resolveDesktopApp(rawName, options);
    if (!app) return `launch_app error: no installed application matches "${rawName}"`;

    const normalized = lookupOptions(options);
    const env = normalized.env;
    if (normalized.platform !== 'win32' && !env.DISPLAY && !env.WAYLAND_DISPLAY) {
        return `launch_app error: no graphical display is available for ${app.name}`;
    }
    const spawnFn = options.spawnFn || spawn;

    return new Promise((resolve) => {
        let settled = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const finish = (value: string): void => {
            if (settled) return;
            settled = true;
            if (timer !== undefined) clearTimeout(timer);
            resolve(value);
        };
        let child: ChildProcess;
        try {
            child = spawnFn(app.command, app.args, {
                env: childEnv(env),
                detached: normalized.platform !== 'win32',
                stdio: 'ignore',
                windowsHide: true,
            });
        } catch (e) {
            finish(`launch_app error: ${e instanceof Error ? e.message : String(e)}`);
            return;
        }
        child.once('error', (e: Error) => finish(`launch_app error: ${e.message}`));
        child.once('exit', (code: number | null) => {
            if (code !== null && code !== 0) finish(`launch_app error: ${app.name} exited with code ${code}`);
        });
        child.once('spawn', () => {
            try { child.unref(); } catch { }
            setTimeout(() => finish(`launched ${app.name} via ${app.command} (pid ${child.pid ?? 'unknown'})`), 200);
        });
        timer = setTimeout(() => {
            if (child.pid) {
                try { child.unref(); } catch { }
                finish(`launched ${app.name} via ${app.command} (pid ${child.pid})`);
            } else {
                finish(`launch_app error: ${app.name} did not start`);
            }
        }, 1500);
    });
}
