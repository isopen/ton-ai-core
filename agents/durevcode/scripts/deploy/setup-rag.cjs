'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ALL_ENGINES = ['opencode', 'claudecode', 'codex', 'dseek', 'durevengine'];

function readText(file, fallback = '') {
    try {
        return fs.readFileSync(file, 'utf-8');
    } catch {
        return fallback;
    }
}

function writeTextAtomic(file, content, mode) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temporary = `${file}.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(temporary, content, 'utf-8');
    if (mode !== undefined) fs.chmodSync(temporary, mode);
    fs.renameSync(temporary, file);
    if (mode !== undefined) fs.chmodSync(file, mode);
}

function buildRagServerEntry(options) {
    const nodePath = options.nodePath || process.execPath;
    const serverPath = options.serverPath;
    const memoryFile = options.memoryFile;
    return {
        command: nodePath,
        args: [serverPath],
        ...(memoryFile ? { env: { RAG_MEMORY_FILE: memoryFile } } : {}),
    };
}

function mergeOpenCodeConfig(filePath, options) {
    let config = {};
    const existing = readText(options.sourceConfigPath || filePath, '');
    if (existing.trim()) {
        const parsed = JSON.parse(existing);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            throw new Error(`opencode config is not a JSON object: ${options.sourceConfigPath || filePath}`);
        }
        config = parsed;
    } else {
        config.$schema = 'https://opencode.ai/config.json';
    }
    const mcp = config.mcp && typeof config.mcp === 'object' && !Array.isArray(config.mcp) ? config.mcp : {};
    const nodePath = options.nodePath || process.execPath;
    mcp['rag-memory'] = {
        type: 'local',
        command: [nodePath, options.serverPath],
        ...(options.memoryFile ? { environment: { RAG_MEMORY_FILE: options.memoryFile } } : {}),
        enabled: true,
    };
    config.mcp = mcp;
    writeTextAtomic(filePath, `${JSON.stringify(config, null, 2)}\n`);
    return config;
}

function tomlString(value) {
    return JSON.stringify(String(value));
}

function mergeCodexConfig(filePath, options) {
    const existing = readText(filePath, '');
    const kept = [];
    let skipping = false;
    for (const line of existing.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (trimmed === '[mcp_servers.rag_memory]') {
            skipping = true;
            continue;
        }
        if (skipping) {
            if (trimmed.startsWith('[')) skipping = false;
            else continue;
        }
        kept.push(line);
    }
    while (kept.length > 0 && kept[kept.length - 1].trim() === '') kept.pop();
    const nodePath = options.nodePath || process.execPath;
    const block = [
        '[mcp_servers.rag_memory]',
        `command = ${tomlString(nodePath)}`,
        `args = [${tomlString(options.serverPath)}]`,
        ...(options.memoryFile ? [`env = { RAG_MEMORY_FILE = ${tomlString(options.memoryFile)} }`] : []),
    ];
    const content = `${[...kept, ...(kept.length > 0 ? [''] : []), ...block].join('\n')}\n`;
    writeTextAtomic(filePath, content);
    return content;
}

function copyRagFiles(projectDir, sourceRagDir) {
    const source = path.resolve(sourceRagDir);
    const target = path.join(projectDir, '.opencode', 'mcp', 'rag-memory');
    for (const name of ['server.mjs', 'rag-core.mjs']) {
        const from = path.join(source, name);
        const to = path.join(target, name);
        if (!fs.existsSync(from)) {
            if (fs.existsSync(to)) continue;
            throw new Error(`rag-memory source file is missing: ${from}`);
        }
        if (fs.existsSync(to)) continue;
        fs.mkdirSync(target, { recursive: true });
        fs.copyFileSync(from, to);
    }
    const memoryFile = path.join(projectDir, '.opencode', 'rag-memory.md');
    if (!fs.existsSync(memoryFile)) {
        fs.mkdirSync(path.dirname(memoryFile), { recursive: true });
        fs.writeFileSync(memoryFile, '# RAG Memory\n', 'utf-8');
    }
}

function mergeEnvFile(filePath, values) {
    const existing = readText(filePath, '');
    const lines = existing.trim() ? existing.replace(/\n+$/, '').split(/\r?\n/) : [];
    const wanted = { ...values };
    const next = [];
    for (const line of lines) {
        const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)=/.exec(line);
        if (match && Object.prototype.hasOwnProperty.call(wanted, match[1])) {
            next.push(`${match[1]}=${wanted[match[1]]}`);
            delete wanted[match[1]];
        } else {
            next.push(line);
        }
    }
    for (const [key, value] of Object.entries(wanted)) next.push(`${key}=${value}`);
    const existingMode = (() => {
        try {
            return fs.statSync(filePath).mode & 0o777;
        } catch {
            return 0o600;
        }
    })();
    writeTextAtomic(filePath, `${next.join('\n')}\n`, existingMode);
    return next;
}

function parseEngines(value) {
    const raw = String(value || 'all').trim().toLowerCase();
    if (!raw || raw === 'all') return [...ALL_ENGINES];
    const list = raw.split(',').map((item) => item.trim()).filter(Boolean);
    for (const engine of list) {
        if (!ALL_ENGINES.includes(engine)) throw new Error(`unknown engine: ${engine}`);
    }
    return [...new Set(list)];
}

function setupRag(options) {
    const projectDir = path.resolve(options.projectDir || process.cwd());
    const writeDir = options.runtimeDir ? path.resolve(options.runtimeDir) : projectDir;
    const durevcodeDir = path.resolve(options.durevcodeDir || path.resolve(__dirname, '..', '..'));
    const nodePath = options.nodePath || process.execPath;
    const engines = Array.isArray(options.engines) ? options.engines : parseEngines(options.engines);
    const sourceRagDir = options.sourceRagDir || path.join(durevcodeDir, '.opencode', 'mcp', 'rag-memory');
    const serverPath = path.join(projectDir, '.opencode', 'mcp', 'rag-memory', 'server.mjs');
    const memoryFile = options.memoryFile || path.join(projectDir, '.opencode', 'rag-memory.md');
    const writeMemoryFile = options.runtimeDir ? path.join(writeDir, '.opencode', 'rag-memory.md') : memoryFile;
    copyRagFiles(writeDir, sourceRagDir);
    fs.mkdirSync(path.dirname(writeMemoryFile), { recursive: true });
    if (!fs.existsSync(writeMemoryFile)) fs.writeFileSync(writeMemoryFile, '# RAG Memory\n', 'utf-8');
    const written = [];
    if (engines.includes('opencode')) {
        const opencodeConfig = path.join(writeDir, '.opencode', 'opencode.json');
        mergeOpenCodeConfig(opencodeConfig, {
            nodePath,
            serverPath,
            memoryFile,
            sourceConfigPath: path.join(projectDir, '.opencode', 'opencode.json'),
        });
        written.push(opencodeConfig);
    }
    if (engines.includes('codex')) {
        const codexHome = options.codexHome || path.join(options.homeDir || process.env.HOME || '', '.codex');
        const codexConfig = path.join(codexHome, 'config.toml');
        mergeCodexConfig(codexConfig, { nodePath, serverPath, memoryFile });
        written.push(codexConfig);
    }
    const env = {
        DUREVCODE_DIR: projectDir,
        DUREVCODE_RAG_SERVER: serverPath,
        DUREVCODE_RAG_NODE: nodePath,
        DUREVCODE_RAG_MEMORY_FILE: memoryFile,
    };
    if (options.envOut) mergeEnvFile(options.envOut, env);
    return { projectDir, serverPath, memoryFile, engines, written, env };
}

function parseArgs(argv) {
    const args = {};
    for (let index = 0; index < argv.length; index += 1) {
        const token = argv[index];
        if (!token.startsWith('--')) continue;
        const key = token.slice(2);
        const value = argv[index + 1];
        if (value === undefined || value.startsWith('--')) {
            args[key] = true;
            continue;
        }
        args[key] = value;
        index += 1;
    }
    return args;
}

function main(argv) {
    const args = parseArgs(argv);
    const options = {
        projectDir: args.project || process.env.DUREVCODE_PROJECT_DIR || process.cwd(),
        durevcodeDir: args['durevcode-dir'] || process.env.DUREVCODE_SOURCE_DIR || undefined,
        nodePath: args.node || process.env.DUREVCODE_RAG_NODE || process.execPath,
        homeDir: args.home || process.env.HOME || undefined,
        codexHome: args['codex-home'] || process.env.CODEX_HOME || undefined,
        engines: parseEngines(args.engines || process.env.DUREVCODE_RAG_ENGINES || 'all'),
        envOut: args['env-out'] || undefined,
        sourceRagDir: args['source-rag-dir'] || undefined,
        runtimeDir: args['runtime-dir'] || undefined,
    };
    const result = setupRag(options);
    if (args.json) {
        process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
        return;
    }
    process.stdout.write(`rag-memory configured for ${result.engines.join(', ')}\n`);
    process.stdout.write(`server: ${result.serverPath}\n`);
    process.stdout.write(`memory: ${result.memoryFile}\n`);
    for (const file of result.written) process.stdout.write(`config: ${file}\n`);
}

module.exports = {
    ALL_ENGINES,
    buildRagServerEntry,
    mergeCodexConfig,
    mergeEnvFile,
    mergeOpenCodeConfig,
    parseEngines,
    setupRag,
};

if (require.main === module) {
    try {
        main(process.argv.slice(2));
    } catch (error) {
        process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
        process.exit(1);
    }
}
