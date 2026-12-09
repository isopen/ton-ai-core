#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    applyEntrySupersession,
    buildIndex,
    estimateTokens,
    formatSearchResults,
    formatStats,
    hashText,
    memoryStats,
    normalizeText,
    parseMemory,
    planCompaction,
    renderMemory,
    searchMemory,
} from './rag-core.mjs';

const FALLBACK = path.resolve(import.meta.dirname, '..', '..', 'rag-memory.md');
const MEM_FILE = path.resolve(process.env.RAG_MEMORY_FILE || FALLBACK);
const MAX_SAVE_CHARS = 200000;
const MAX_GET_LINES = 2000;
const MAX_GET_ENTRIES = 50;

let cache = { key: '', parsed: null, index: null, bytes: 0 };

function ensureFile() {
    try {
        fs.mkdirSync(path.dirname(MEM_FILE), { recursive: true });
        if (!fs.existsSync(MEM_FILE)) fs.writeFileSync(MEM_FILE, '# RAG Memory\n', 'utf-8');
    } catch (error) {
        throw new Error(`cannot init memory file: ${error?.message || error}`);
    }
}

function readParsed(force = false) {
    ensureFile();
    const stat = fs.statSync(MEM_FILE);
    const key = `${stat.mtimeMs}:${stat.size}`;
    if (!force && cache.key === key && cache.parsed) return cache;
    const text = fs.readFileSync(MEM_FILE, 'utf-8');
    cache = { key, parsed: parseMemory(text), index: null, bytes: stat.size };
    return cache;
}

function readMemory(force = false) {
    const memory = readParsed(force);
    if (!memory.index) memory.index = buildIndex(memory.parsed.entries);
    return memory;
}

function stringArray(value) {
    if (!Array.isArray(value)) return [];
    return [...new Set(value
        .filter((item) => typeof item === 'string')
        .map((item) => item.trim())
        .filter(Boolean))];
}

function appendMemoryEntry(input, options = {}) {
    const text = String(input || '').trim();
    if (!text) throw new Error('text is empty');
    if (text.length > MAX_SAVE_CHARS) throw new Error(`text is longer than ${MAX_SAVE_CHARS} characters`);

    const memory = readParsed();
    const bodyHash = hashText(normalizeText(text));
    const duplicate = memory.parsed.entries.find((entry) => !entry.stale && entry.bodyHash === bodyHash);
    if (duplicate) return `Duplicate of [rag:${duplicate.id}]; not saved.`;

    const timestamp = new Date().toISOString();
    const tags = stringArray(options.tags);
    const supersedes = stringArray(options.supersedes);
    const metadata = {};
    if (typeof options.id === 'string' && options.id.trim()) metadata.id = options.id.trim();
    if (typeof options.key === 'string' && options.key.trim()) metadata.key = options.key.trim();
    if (tags.length > 0) metadata.tags = tags;
    if (typeof options.kind === 'string' && options.kind.trim()) metadata.kind = options.kind.trim();
    if (typeof options.scope === 'string' && options.scope.trim()) metadata.scope = options.scope.trim();
    if (supersedes.length > 0) metadata.supersedes = supersedes;
    if (!metadata.id) {
        metadata.id = `${timestamp.replace(/[-:.TZ]/g, '')}-${bodyHash.slice(0, 8)}`;
    }

    const metadataLine = Object.keys(metadata).length > 0 ? `<!-- rag ${JSON.stringify(metadata)} -->\n` : '';
    const block = `\n## ${timestamp}\n${metadataLine}${text}\n`;
    const expectedSize = memory.bytes + Buffer.byteLength(block, 'utf-8');
    fs.appendFileSync(MEM_FILE, block, 'utf-8');
    const parsedBlock = parseMemory(block);
    const newEntry = parsedBlock.entries[0];
    const stat = fs.statSync(MEM_FILE);
    if (cache.parsed && newEntry && stat.size === expectedSize) {
        cache.parsed.entries.push(newEntry);
        applyEntrySupersession(cache.parsed.entries, newEntry);
        cache.index = null;
        cache.key = `${stat.mtimeMs}:${stat.size}`;
        cache.bytes = stat.size;
    } else {
        cache = { key: '', parsed: null, index: null, bytes: 0 };
    }
    return `Saved [rag:${metadata.id}] at ${timestamp}.`;
}

function toolSave(args) {
    return appendMemoryEntry(args.text, args);
}

function toolGet(args = {}) {
    const memory = readParsed();
    const entryLimit = Math.trunc(Number(args.entries));
    if (Number.isFinite(entryLimit) && entryLimit > 0) {
        const count = Math.min(Math.max(1, entryLimit), MAX_GET_ENTRIES);
        const entries = memory.parsed.entries.slice(-count);
        return entries.length > 0 ? entries.map((entry) => entry.raw).join('\n\n') : 'no entries';
    }
    const lines = fs.readFileSync(MEM_FILE, 'utf-8').split('\n');
    const limit = Math.min(Math.max(1, Math.trunc(Number(args.limit) || 200)), MAX_GET_LINES);
    return lines.slice(-limit).join('\n');
}

function toolSearch(args = {}) {
    const memory = readMemory();
    const result = searchMemory(memory.index, args);
    return formatSearchResults(result);
}

function toolStats() {
    const memory = readMemory();
    return formatStats(memoryStats(memory.parsed, memory.index, memory.bytes));
}

function toolCompact(args = {}) {
    const memory = readParsed();
    const plan = planCompaction(memory.parsed.entries, args);
    const reasons = new Map();
    for (const item of plan.drop) reasons.set(item.reason, (reasons.get(item.reason) || 0) + 1);
    const summary = [
        `Entries: ${memory.parsed.entries.length} -> ${plan.keep.length}`,
        `Drop: ${plan.drop.length}${plan.drop.length > 0 ? ` (${[...reasons.entries()].map(([reason, count]) => `${reason}=${count}`).join(', ')})` : ''}`,
        `Estimated tokens: ${estimateTokens(memory.parsed.entries.map((entry) => entry.raw).join('\n'))} -> ${estimateTokens(plan.keep.map((entry) => entry.raw).join('\n'))}`,
    ];
    if (plan.drop.length > 0) {
        const sample = plan.drop.slice(0, 10).map((item) => `${item.entry.id} (${item.reason})`);
        summary.push(`Drop sample: ${sample.join(', ')}${plan.drop.length > sample.length ? ', …' : ''}`);
    }

    if (args.apply !== true || plan.drop.length === 0) {
        summary.push(args.apply === true ? 'Nothing to compact.' : 'Dry run. Pass apply:true to write.');
        return summary.join('\n');
    }

    const backup = `${MEM_FILE}.bak-${new Date().toISOString().replace(/[-:.TZ]/g, '')}`;
    fs.copyFileSync(MEM_FILE, backup);
    const next = renderMemory(memory.parsed.preamble, plan.keep);
    const temporary = `${MEM_FILE}.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(temporary, next, 'utf-8');
    fs.renameSync(temporary, MEM_FILE);
    const stat = fs.statSync(MEM_FILE);
    cache = {
        key: `${stat.mtimeMs}:${stat.size}`,
        parsed: { preamble: memory.parsed.preamble, entries: plan.keep },
        index: null,
        bytes: stat.size,
    };
    summary.push(`Backup: ${backup}`);
    summary.push('Compaction applied.');
    return summary.join('\n');
}

const TOOLS = [
    {
        name: 'memory_save',
        description: 'Append a durable note to RAG memory. Use after each completed step. Exact duplicates are rejected. Optional tags, kind, scope, key and supersedes make later retrieval and compaction reliable.',
        inputSchema: {
            type: 'object',
            properties: {
                text: { type: 'string', description: 'Compact markdown summary: goal, decisions, files, tests, open questions. Do not store secrets or raw logs.' },
                tags: { type: 'array', items: { type: 'string' }, description: 'Optional tags such as durevcode, rag, telegram.' },
                kind: { type: 'string', description: 'Optional kind such as summary, decision, result, fact, task.' },
                scope: { type: 'string', description: 'Optional scope such as project, topic or subsystem.' },
                key: { type: 'string', description: 'Optional stable key. A newer entry with the same key supersedes older ones.' },
                supersedes: { type: 'array', items: { type: 'string' }, description: 'Optional entry ids or keys replaced by this note.' },
                id: { type: 'string', description: 'Optional explicit entry id.' },
            },
            required: ['text'],
        },
    },
    {
        name: 'memory_search',
        description: 'Rank persistent memory with BM25, exact-phrase and recency boosts. Use before starting a task or when a previous decision may matter. Returns top-k entries within a token budget.',
        inputSchema: {
            type: 'object',
            properties: {
                query: { type: 'string', description: 'Search terms, file path, error text or task keywords.' },
                limit: { type: 'number', description: 'Maximum entries to return (1-50, default 8).' },
                maxTokens: { type: 'number', description: 'Approximate output token budget (200-20000, default 4000).' },
                tags: { type: 'array', items: { type: 'string' }, description: 'Optional tags to require.' },
                tagMode: { type: 'string', enum: ['any', 'all'], description: 'Match any or all tags (default any).' },
                kind: { type: 'string', description: 'Optional entry kind filter.' },
                scope: { type: 'string', description: 'Optional scope filter; prefix match with scope:subscope.' },
                since: { type: 'string', description: 'Optional ISO date lower bound.' },
                until: { type: 'string', description: 'Optional ISO date upper bound.' },
                includeSuperseded: { type: 'boolean', description: 'Include entries replaced by newer ones (default false).' },
                recencyHalfLifeDays: { type: 'number', description: 'Recency half-life in days (default 45).' },
                recencyWeight: { type: 'number', description: 'Recency boost weight from 0 to 1 (default 0.15).' },
            },
            required: ['query'],
        },
    },
    {
        name: 'memory_get',
        description: 'Read the tail of persistent memory. Use limit for lines or entries for the last N complete entries.',
        inputSchema: {
            type: 'object',
            properties: {
                limit: { type: 'number', description: 'Max lines from the end (default 200, max 2000).' },
                entries: { type: 'number', description: 'Return the last N complete entries instead of lines (max 50).' },
            },
        },
    },
    {
        name: 'memory_stats',
        description: 'Report memory size, live/stale/duplicate counts, date range, top tags, kinds and index build time.',
        inputSchema: { type: 'object', properties: {} },
    },
    {
        name: 'memory_compact',
        description: 'Plan or apply compaction: drop superseded, duplicate and empty entries. Dry-run by default; apply:true writes a backup and rewrites the memory file.',
        inputSchema: {
            type: 'object',
            properties: {
                apply: { type: 'boolean', description: 'Write the compacted file and create a backup (default false).' },
                keepStale: { type: 'boolean', description: 'Keep entries marked as superseded (default false).' },
                keepDuplicates: { type: 'boolean', description: 'Keep exact duplicate entries (default false).' },
            },
        },
    },
];

function reply(id, result) {
    process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, result })}\n`);
}

function fail(id, message) {
    process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32603, message: String(message) } })}\n`);
}

function handle(msg) {
    const { id, method, params } = msg || {};
    try {
        if (method === 'initialize') {
            reply(id, {
                protocolVersion: params?.protocolVersion || '2024-11-05',
                capabilities: { tools: {} },
                serverInfo: { name: 'rag-memory', version: '2.0.0' },
                instructions: 'Call memory_search before work and memory_save after each completed step. Prefer compact summaries with tags, kind, scope and stable keys. Use memory_compact dry-run to inspect growth.',
            });
            return;
        }
        if (method === 'ping') {
            reply(id, {});
            return;
        }
        if (method === 'tools/list') {
            reply(id, { tools: TOOLS });
            return;
        }
        if (method === 'tools/call') {
            const name = params?.name;
            const args = params?.arguments || {};
            let text;
            if (name === 'memory_save') text = toolSave(args);
            else if (name === 'memory_get') text = toolGet(args);
            else if (name === 'memory_search') text = toolSearch(args);
            else if (name === 'memory_stats') text = toolStats();
            else if (name === 'memory_compact') text = toolCompact(args);
            else throw new Error(`unknown tool: ${name}`);
            reply(id, { content: [{ type: 'text', text }] });
            return;
        }
        if (id === undefined || id === null) return;
        fail(id, `unknown method: ${method}`);
    } catch (error) {
        if (id === undefined || id === null) return;
        if (method === 'tools/call') {
            reply(id, { content: [{ type: 'text', text: `Error: ${error?.message || error}` }], isError: true });
            return;
        }
        fail(id, error?.message || error);
    }
}

function main() {
    let buffer = '';
    process.stdin.setEncoding('utf-8');
    process.stdin.on('data', (chunk) => {
        buffer += chunk;
        let index;
        while ((index = buffer.indexOf('\n')) >= 0) {
            const line = buffer.slice(0, index).trim();
            buffer = buffer.slice(index + 1);
            if (!line) continue;
            let message;
            try {
                message = JSON.parse(line);
            } catch {
                continue;
            }
            handle(message);
        }
    });
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) main();

export {
    appendMemoryEntry,
    readMemory,
    toolCompact,
    toolGet,
    toolSave,
    toolSearch,
    toolStats,
};
