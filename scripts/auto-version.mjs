import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { analyzeChangeSemantics } from './auto-version-api.mjs';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = resolve(scriptDir, '..');
const CONFIG_FILE = 'versioning.config.json';
const DEFAULT_WORKSPACES = ['packages/*', 'plugins/*', 'agents/*', 'mcp/*'];
const DEFAULT_MINOR_LINES = 50;
const DEFAULT_MAJOR_LINES = 500;
const BASELINE_FILE = 'ton-ai-version-baseline.json';
const DIFF_EXCLUDES = [
    ':(exclude,glob)**/package-lock.json',
    ':(exclude,glob)**/npm-shrinkwrap.json',
    ':(exclude,glob)**/node_modules/**',
    ':(exclude,glob)**/dist/**',
    ':(exclude,glob)**/target/**',
    ':(exclude,glob)**/*.tgz',
    ':(exclude,glob)**/*.log',
];

export function parseVersion(text) {
    const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(text || '').trim());
    if (!match) return null;
    return [Number(match[1]), Number(match[2]), Number(match[3])];
}

export function bumpSemver(text, level) {
    const parts = parseVersion(text);
    if (!parts) throw new Error(`invalid version: ${JSON.stringify(text)}`);
    if (level === 'major') return `${parts[0] + 1}.0.0`;
    if (level === 'minor') return `${parts[0]}.${parts[1] + 1}.0`;
    if (level === 'patch') return `${parts[0]}.${parts[1]}.${parts[2] + 1}`;
    throw new Error(`invalid bump level: ${level}`);
}

export function classifyVolume(lines, minorAt = DEFAULT_MINOR_LINES, majorAt = DEFAULT_MAJOR_LINES) {
    const volume = Number(lines) || 0;
    if (volume <= 0) return 'none';
    if (volume >= majorAt) return 'major';
    if (volume >= minorAt) return 'minor';
    return 'patch';
}

function positiveNumber(value, fallback, name) {
    if (value === undefined || value === null || value === '') return fallback;
    const number = Number(value);
    if (!Number.isFinite(number) || number <= 0) throw new Error(`${name} must be a positive number`);
    return number;
}

export function loadVersionConfig(root) {
    const file = join(root, CONFIG_FILE);
    let data = {};
    if (existsSync(file)) {
        const parsed = JSON.parse(readFileSync(file, 'utf8'));
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) data = parsed;
    }
    const excludedFiles = Array.isArray(data.exclude) ? data.exclude.map((value) => String(value)).filter(Boolean) : [];
    const workspaces = Array.isArray(data.workspaces) && data.workspaces.length > 0
        ? data.workspaces.map((value) => String(value))
        : [...DEFAULT_WORKSPACES];
    const thresholds = data.thresholds && typeof data.thresholds === 'object' && !Array.isArray(data.thresholds)
        ? data.thresholds
        : {};
    const minorLines = positiveNumber(thresholds.minorLines, DEFAULT_MINOR_LINES, 'thresholds.minorLines');
    const majorLines = positiveNumber(thresholds.majorLines, DEFAULT_MAJOR_LINES, 'thresholds.majorLines');
    if (majorLines < minorLines) throw new Error('thresholds.majorLines must be >= thresholds.minorLines');
    return { workspaces, minorLines, majorLines, exclude: excludedFiles };
}

function git(root, args, envExtra = {}) {
    return execFileSync('git', args, {
        cwd: root,
        encoding: 'utf8',
        env: { ...process.env, ...envExtra },
        stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
}

function isGitRepo(root) {
    try {
        const top = git(root, ['rev-parse', '--show-toplevel']);
        return resolve(top) === resolve(root);
    } catch {
        return false;
    }
}

function gitDir(root) {
    return git(root, ['rev-parse', '--absolute-git-dir']);
}

function hasHead(root) {
    try {
        git(root, ['rev-parse', '--verify', 'HEAD']);
        return true;
    } catch {
        return false;
    }
}

function headTree(root) {
    if (!hasHead(root)) return null;
    return git(root, ['rev-parse', 'HEAD^{tree}']);
}

function treeExists(root, tree) {
    try {
        git(root, ['cat-file', '-e', `${tree}^{tree}`]);
        return true;
    } catch {
        return false;
    }
}

export function snapshotTree(root, scope) {
    const dir = mkdtempSync(join(tmpdir(), 'ton-ai-auto-version-'));
    const index = join(dir, 'index');
    const env = { GIT_INDEX_FILE: index };
    try {
        if (hasHead(root)) git(root, ['read-tree', 'HEAD'], env);
        else git(root, ['read-tree', '--empty'], env);
        if (scope) git(root, ['add', '-A', '--', scope], env);
        else git(root, ['add', '-A'], env);
        return git(root, ['write-tree'], env);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}

export function diffVolume(root, baseTree, currentTree, scope, excludes = []) {
    const excludeSpecs = excludes.map((pattern) => `:(exclude,glob)${pattern}`);
    const output = git(root, ['diff', '--numstat', baseTree, currentTree, '--', scope, ...DIFF_EXCLUDES, ...excludeSpecs]);
    if (!output) return { lines: 0, files: 0 };
    let lines = 0;
    let files = 0;
    for (const row of output.split('\n')) {
        if (!row.trim()) continue;
        const [addedRaw, deletedRaw] = row.split('\t');
        const added = Number(addedRaw);
        const deleted = Number(deletedRaw);
        if (Number.isFinite(added) && Number.isFinite(deleted)) lines += added + deleted;
        else lines += 1;
        files += 1;
    }
    return { lines, files };
}

function baselinePath(root) {
    return join(gitDir(root), BASELINE_FILE);
}

function loadBaseline(root) {
    const file = baselinePath(root);
    if (!existsSync(file)) return {};
    try {
        const parsed = JSON.parse(readFileSync(file, 'utf8'));
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
        return {};
    }
}

function saveBaseline(root, state) {
    const file = baselinePath(root);
    const temporary = `${file}.tmp-${process.pid}`;
    writeFileSync(temporary, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
    renameSync(temporary, file);
}

function workspacePatternMatch(scope, patterns) {
    return patterns.some((pattern) => {
        const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]+');
        return new RegExp(`^${escaped}$`).test(scope);
    });
}

function makeTarget(root, scope) {
    const dir = join(root, scope);
    const pkgPath = join(dir, 'package.json');
    const parts = scope.split('/');
    return {
        key: scope,
        kind: parts[0],
        name: basename(scope),
        dir,
        scope,
        pkgPath,
    };
}

function listTargets(root, config = loadVersionConfig(root)) {
    const found = new Set();
    for (const pattern of config.workspaces) {
        const base = pattern.endsWith('/*') ? pattern.slice(0, -2) : pattern;
        const baseDir = join(root, base);
        if (!existsSync(baseDir)) continue;
        for (const entry of readdirSync(baseDir, { withFileTypes: true })) {
            if (!entry.isDirectory()) continue;
            const scope = `${base}/${entry.name}`;
            if (!workspacePatternMatch(scope, config.workspaces)) continue;
            if (!existsSync(join(root, scope, 'package.json'))) continue;
            found.add(scope);
        }
    }
    return [...found].sort((a, b) => a.localeCompare(b)).map((scope) => makeTarget(root, scope));
}

function resolveTarget(root, targetArg, config = loadVersionConfig(root)) {
    let scope = String(targetArg || '').trim().replace(/\\/g, '/').replace(/\/+$/, '');
    if (scope === 'core') scope = 'packages/core';
    else if (scope.startsWith('plugin:')) scope = `plugins/${scope.slice(7)}`;
    else if (scope.startsWith('agent:')) scope = `agents/${scope.slice(6)}`;
    else if (scope.startsWith('mcp:')) scope = `mcp/${scope.slice(4)}`;
    const pkgPath = join(root, scope, 'package.json');
    if (!scope || !workspacePatternMatch(scope, config.workspaces) || !existsSync(pkgPath)) {
        throw new Error(`not a configured workspace: ${scope || '(empty)'}`);
    }
    return makeTarget(root, scope);
}

function detectTargetFromCwd(root, cwd, config) {
    const rel = relative(resolve(root), resolve(cwd)).split(sep).join('/');
    if (!rel || rel.startsWith('..')) throw new Error('run auto-version from a workspace package directory or pass a workspace path');
    return resolveTarget(root, rel, config);
}

function escapeRegExp(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const LEVEL_RANK = { none: 0, patch: 1, minor: 2, major: 3 };

function normalizeBumpLevel(value) {
    if (value === undefined || value === null || value === '') return null;
    const level = String(value).trim().toLowerCase();
    if (!Object.prototype.hasOwnProperty.call(LEVEL_RANK, level) || level === 'none') {
        throw new Error(`invalid bump level: ${value} (expected major, minor or patch)`);
    }
    return level;
}

function replaceTopLevelVersion(file, oldVersion, newVersion) {
    if (!existsSync(file)) return false;
    const raw = readFileSync(file, 'utf8');
    const re = new RegExp(`("version"\\s*:\\s*")${escapeRegExp(oldVersion)}(")`);
    if (!re.test(raw)) return false;
    writeFileSync(file, raw.replace(re, `$1${newVersion}$2`));
    return true;
}

function listLockFiles(root) {
    const files = [];
    const rootLock = join(root, 'package-lock.json');
    if (existsSync(rootLock)) files.push(rootLock);
    for (const group of ['packages', 'plugins', 'agents', 'mcp']) {
        const base = join(root, group);
        if (!existsSync(base)) continue;
        for (const entry of readdirSync(base, { withFileTypes: true })) {
            if (!entry.isDirectory()) continue;
            for (const name of ['package-lock.json', 'npm-shrinkwrap.json']) {
                const file = join(base, entry.name, name);
                if (existsSync(file)) files.push(file);
            }
        }
    }
    return files;
}

function updateLockFile(root, target, pkg, oldVersion, newVersion) {
    const tgzBase = pkg.name.replace(/^@/, '').replace(/\//g, '-');
    const oldTgz = `${tgzBase}-${oldVersion}.tgz`;
    const newTgz = `${tgzBase}-${newVersion}.tgz`;
    const rootDir = resolve(root);
    for (const file of listLockFiles(root)) {
        const raw = readFileSync(file, 'utf8');
        const text = raw.replaceAll(oldTgz, newTgz);
        let data;
        try {
            data = JSON.parse(text);
        } catch {
            if (text !== raw) writeFileSync(file, text);
            continue;
        }
        let structured = false;
        const setVersion = (obj) => {
            if (obj && typeof obj === 'object' && obj.version === oldVersion) {
                obj.version = newVersion;
                structured = true;
            }
        };
        if (data.packages && typeof data.packages === 'object') {
            setVersion(data.packages[target.scope]);
            for (const [key, entry] of Object.entries(data.packages)) {
                if (!entry || typeof entry !== 'object') continue;
                if (key === `node_modules/${pkg.name}` || key.endsWith(`/node_modules/${pkg.name}`)) {
                    setVersion(entry);
                }
            }
            const lockDir = dirname(resolve(file));
            const isRootLock = lockDir === rootDir;
            const isOwnLock = lockDir === resolve(target.dir);
            if (isOwnLock || (target.scope === 'packages/core' && isRootLock)) {
                setVersion(data.packages['']);
                if (data.version === oldVersion) {
                    data.version = newVersion;
                    structured = true;
                }
            }
        }
        if (data.dependencies && typeof data.dependencies === 'object') {
            setVersion(data.dependencies[pkg.name]);
        }
        if (structured) writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
        else if (text !== raw) writeFileSync(file, text);
    }
}

function updateConfigs(root, target, pkg, oldVersion, newVersion) {
    const configsDir = join(root, 'configs');
    if (!existsSync(configsDir)) return;
    const tgzBase = pkg.name.replace(/^@/, '').replace(/\//g, '-');
    const oldTgz = `${tgzBase}-${oldVersion}.tgz`;
    const newTgz = `${tgzBase}-${newVersion}.tgz`;
    const versionConfigNames = new Set();
    if (target.scope === 'packages/core') versionConfigNames.add('ton-ai-core.json');
    if (target.kind === 'agents') versionConfigNames.add(`${target.name}.json`);
    for (const entry of readdirSync(configsDir, { withFileTypes: true })) {
        if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
        const file = join(configsDir, entry.name);
        const raw = readFileSync(file, 'utf8');
        let text = raw.replaceAll(oldTgz, newTgz);
        if (versionConfigNames.has(entry.name)) {
            const re = new RegExp(`("version"\\s*:\\s*")${escapeRegExp(oldVersion)}(")`);
            text = text.replace(re, `$1${newVersion}$2`);
        }
        if (text !== raw) writeFileSync(file, text);
    }
}

export function applyVersionBump(root, target, pkg, oldVersion, newVersion) {
    replaceTopLevelVersion(target.pkgPath, oldVersion, newVersion);
    if (target.scope === 'packages/core') {
        replaceTopLevelVersion(join(root, 'package.json'), oldVersion, newVersion);
    }
    updateConfigs(root, target, pkg, oldVersion, newVersion);
    updateLockFile(root, target, pkg, oldVersion, newVersion);
}

function thresholdOverride(name, fallback) {
    const raw = process.env[name];
    if (raw === undefined || raw === '') return fallback;
    return positiveNumber(raw, fallback, name);
}

export function autoVersion(options = {}) {
    const root = resolve(options.root || process.env.TON_AI_AUTO_VERSION_ROOT || DEFAULT_ROOT);
    const dryRun = Boolean(options.dryRun);
    if (!isGitRepo(root)) return { skipped: true, reason: 'not a git repository' };
    const config = loadVersionConfig(root);
    if (options.syncBaselines) {
        const state = loadBaseline(root);
        const targets = listTargets(root, config);
        const tree = snapshotTree(root);
        for (const target of targets) {
            const pkg = JSON.parse(readFileSync(target.pkgPath, 'utf8'));
            state[target.key] = {
                version: pkg.version,
                tree,
                updatedAt: new Date().toISOString(),
            };
        }
        if (!dryRun) saveBaseline(root, state);
        return { skipped: false, synced: targets.length };
    }
    const target = options.target
        ? resolveTarget(root, options.target, config)
        : detectTargetFromCwd(root, options.cwd || process.cwd(), config);
    const pkg = JSON.parse(readFileSync(target.pkgPath, 'utf8'));
    const currentVersion = String(pkg.version || '');
    if (!parseVersion(currentVersion)) {
        return { skipped: true, reason: `invalid package version: ${currentVersion}` };
    }
    const explicitLevel = normalizeBumpLevel(options.bumpLevel ?? process.env.TON_AI_VERSION_BUMP);
    if (explicitLevel) {
        const nextVersion = bumpSemver(currentVersion, explicitLevel);
        if (dryRun) {
            return {
                skipped: false,
                dryRun: true,
                changed: true,
                pkgName: pkg.name,
                oldVersion: currentVersion,
                version: nextVersion,
                level: explicitLevel,
                classification: 'explicit',
                details: [],
                lines: 0,
                files: 0,
            };
        }
        applyVersionBump(root, target, pkg, currentVersion, nextVersion);
        const state = loadBaseline(root);
        state[target.key] = {
            version: nextVersion,
            tree: snapshotTree(root, target.scope),
            updatedAt: new Date().toISOString(),
        };
        saveBaseline(root, state);
        return {
            skipped: false,
            changed: true,
            pkgName: pkg.name,
            oldVersion: currentVersion,
            version: nextVersion,
            level: explicitLevel,
            classification: 'explicit',
            details: [],
            lines: 0,
            files: 0,
        };
    }
    const minorAt = thresholdOverride('TON_AI_VERSION_MINOR_LINES', config.minorLines);
    const majorAt = thresholdOverride('TON_AI_VERSION_MAJOR_LINES', config.majorLines);
    const state = loadBaseline(root);
    const record = state[target.key];
    const currentTree = snapshotTree(root, target.scope);
    if (record && record.version && record.version !== currentVersion) {
        if (!dryRun) {
            state[target.key] = { version: currentVersion, tree: currentTree, updatedAt: new Date().toISOString() };
            saveBaseline(root, state);
        }
        return { skipped: false, resetBaseline: true, pkgName: pkg.name, version: currentVersion };
    }
    let baseTree = record && record.tree && treeExists(root, record.tree) ? record.tree : null;
    if (!baseTree) baseTree = headTree(root);
    if (!baseTree) {
        if (!dryRun) {
            state[target.key] = { version: currentVersion, tree: currentTree, updatedAt: new Date().toISOString() };
            saveBaseline(root, state);
        }
        return { skipped: false, initialized: true, pkgName: pkg.name, version: currentVersion };
    }
    const volume = diffVolume(root, baseTree, currentTree, target.scope, config.exclude);
    if (volume.lines <= 0) {
        if (!dryRun) {
            state[target.key] = { version: currentVersion, tree: currentTree, updatedAt: new Date().toISOString() };
            saveBaseline(root, state);
        }
        return { skipped: false, changed: false, pkgName: pkg.name, version: currentVersion, lines: 0, files: 0 };
    }
    const semantics = analyzeChangeSemantics(root, baseTree, currentTree, target, config, DIFF_EXCLUDES);
    let level = semantics.level;
    let classification = 'api';
    let details = semantics.details;
    if (level === 'none') {
        if (!semantics.hasScriptFiles) {
            level = classifyVolume(volume.lines, minorAt, majorAt);
            classification = 'volume-fallback';
            details = [];
        } else {
            level = 'patch';
            classification = 'internal';
            details = [];
        }
    }
    if (level === 'none') {
        if (!dryRun) {
            state[target.key] = { version: currentVersion, tree: currentTree, updatedAt: new Date().toISOString() };
            saveBaseline(root, state);
        }
        return { skipped: false, changed: false, pkgName: pkg.name, version: currentVersion, lines: 0, files: 0 };
    }
    const nextVersion = bumpSemver(currentVersion, level);
    if (dryRun) {
        return {
            skipped: false,
            dryRun: true,
            changed: true,
            pkgName: pkg.name,
            oldVersion: currentVersion,
            version: nextVersion,
            level,
            classification,
            details,
            lines: volume.lines,
            files: volume.files,
        };
    }
    applyVersionBump(root, target, pkg, currentVersion, nextVersion);
    state[target.key] = {
        version: nextVersion,
        tree: snapshotTree(root, target.scope),
        updatedAt: new Date().toISOString(),
    };
    saveBaseline(root, state);
    return {
        skipped: false,
        changed: true,
        pkgName: pkg.name,
        oldVersion: currentVersion,
        version: nextVersion,
        level,
        classification,
        details,
        lines: volume.lines,
        files: volume.files,
    };
}

function main() {
    const args = process.argv.slice(2);
    if (args.includes('--help') || args.includes('-h')) {
        process.stdout.write([
            'Usage: node scripts/auto-version.mjs [<workspace-path>] [--dry-run] [--major|--minor|--patch|--bump=<level>]',
            '       node scripts/auto-version.mjs --sync-baselines',
            '',
            'Workspaces, excludes and fallback thresholds come from versioning.config.json at the repository root.',
            'With no workspace path the target is detected from the current package directory.',
            'Automatic SemVer: removed/changed public exports or package API -> major, added public exports -> minor,',
            'internal-only changes -> patch; volume thresholds are only a fallback for workspaces without script files.',
            'Explicit --major/--minor/--patch/--bump=<level> or TON_AI_VERSION_BUMP overrides automatic classification.',
            'Fallback thresholds can be overridden with TON_AI_VERSION_MINOR_LINES and TON_AI_VERSION_MAJOR_LINES.',
            '',
        ].join('\n'));
        return;
    }
    const dryRun = args.includes('--dry-run');
    const syncBaselines = args.includes('--sync-baselines');
    let explicitBump = null;
    for (const arg of args) {
        if (arg === '--major' || arg === '--minor' || arg === '--patch') explicitBump = arg.slice(2);
        else if (arg.startsWith('--bump=')) explicitBump = arg.slice(7);
    }
    const target = args.find((arg) => !arg.startsWith('--'));
    if (syncBaselines) {
        const result = autoVersion({ syncBaselines: true, dryRun });
        if (result.skipped) return;
        process.stdout.write(`auto-version: baselines synced for ${result.synced} packages\n`);
        return;
    }
    const result = autoVersion({ target, dryRun, bumpLevel: explicitBump });
    if (result.skipped) return;
    if (result.resetBaseline) {
        process.stdout.write(`auto-version: ${result.pkgName} version changed to ${result.version}; baseline reset\n`);
        return;
    }
    if (result.initialized) {
        process.stdout.write(`auto-version: ${result.pkgName} baseline initialized at ${result.version}\n`);
        return;
    }
    if (!result.changed && !result.dryRun) return;
    const verb = result.dryRun ? 'would bump' : 'bumped';
    const details = result.classification === 'api' && result.details.length > 0
        ? `api: ${result.details.slice(0, 4).join('; ')}`
        : result.classification;
    process.stdout.write(
        `auto-version: ${result.pkgName} ${result.oldVersion} -> ${result.version} (${result.level}, ${details}, ${result.lines} lines in ${result.files} files, ${verb})\n`,
    );
}

const entry = process.argv[1] ? pathToFileURL(process.argv[1]).href : '';
if (entry && import.meta.url === entry) {
    try {
        main();
    } catch (error) {
        process.stderr.write(`auto-version: ${error instanceof Error ? error.message : String(error)}\n`);
        process.exitCode = 1;
    }
}
