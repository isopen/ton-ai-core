import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import {
    buildIndex,
    estimateTokens,
    formatSearchResults,
    memoryStats,
    parseMemory,
    planCompaction,
    renderMemory,
    searchMemory,
} from './rag-core.mjs';

const SERVER = fileURLToPath(new URL('./server.mjs', import.meta.url));

const SAMPLE = `# RAG Memory

## Контекст
Old project context that should remain readable.

## 2026-01-01T00:00:00.000Z
## OpenCode provider categories
Old provider categories description.
<!-- rag {"id":"old-cat","key":"opencode-categories","tags":["opencode","models"],"kind":"decision","scope":"durevcode"} -->

## 2026-02-01T00:00:00.000Z
## OpenCode provider categories fixed
New provider categories Go Free Personal with counts.
<!-- rag {"id":"new-cat","key":"opencode-categories","tags":["opencode","models"],"kind":"decision","scope":"durevcode"} -->

## 2026-03-01T00:00:00.000Z
## RAG memory BM25 token budget
BM25 ranking keeps retrieval within a token budget and filters stale entries.
<!-- rag {"id":"rag-bm25","tags":["rag","memory"],"kind":"result","scope":"opencode"} -->

## 2026-04-01T00:00:00.000Z
## RAG memory BM25 token budget
BM25 ranking keeps retrieval within a token budget and filters stale entries.
<!-- rag {"id":"rag-bm25-copy","tags":["rag","memory"],"kind":"result","scope":"opencode"} -->

## 2026-05-01T00:00:00.000Z
## Telegram context card
Context card shows model, engine and token usage.
<!-- rag {"id":"telegram-context","tags":["telegram"],"kind":"fact","scope":"durevcode"} -->
`;

test('parses old sections and timestamp entries with metadata', () => {
    const parsed = parseMemory(SAMPLE);
    assert.ok(parsed.entries.length >= 6);
    const oldSection = parsed.entries.find((entry) => entry.title === 'Контекст');
    assert.ok(oldSection);
    assert.match(oldSection.body, /Old project context/);
    const current = parsed.entries.find((entry) => entry.id === 'new-cat');
    assert.ok(current);
    assert.equal(current.title, 'OpenCode provider categories fixed');
    assert.match(current.body, /New provider categories/);
    assert.deepEqual(current.tags, ['opencode', 'models']);
    assert.equal(current.kind, 'decision');
    assert.equal(current.scope, 'durevcode');
    const superseded = parsed.entries.find((entry) => entry.id === 'old-cat');
    assert.equal(superseded.stale, true);
    assert.match(superseded.staleReason, /new-cat/);
});

test('BM25 ranks relevant entries and excludes superseded ones', () => {
    const parsed = parseMemory(SAMPLE);
    const index = buildIndex(parsed.entries);
    const result = searchMemory(index, { query: 'OpenCode provider categories', limit: 5, maxTokens: 2000 });
    assert.ok(result.selected.length > 0);
    assert.equal(result.selected[0].entry.id, 'new-cat');
    assert.ok(!result.selected.some((item) => item.entry.id === 'old-cat'));
    assert.match(formatSearchResults(result), /rag:new-cat/);
});

test('filters by tags and kind', () => {
    const parsed = parseMemory(SAMPLE);
    const index = buildIndex(parsed.entries);
    const tagged = searchMemory(index, { query: 'BM25 token budget', tags: ['rag'], limit: 5 });
    assert.ok(tagged.selected.length > 0);
    assert.ok(tagged.selected.every((item) => item.entry.tags.includes('rag')));
    const facts = searchMemory(index, { query: 'context card', kind: 'fact', limit: 5 });
    assert.ok(facts.selected.some((item) => item.entry.id === 'telegram-context'));
});

test('respects the token budget', () => {
    const parsed = parseMemory(SAMPLE);
    const index = buildIndex(parsed.entries);
    const result = searchMemory(index, { query: 'RAG memory BM25 token budget', limit: 10, maxTokens: 300 });
    assert.ok(result.selected.length > 0);
    assert.ok(result.tokens <= 300 || result.selected.length === 1);
    assert.ok(estimateTokens(formatSearchResults(result)) < 500);
});

test('matches Russian inflections', () => {
    const parsed = parseMemory(`# RAG Memory

## 2026-01-01T00:00:00.000Z
## Категории провайдеров
Модели провайдеров разделены на подписку и бесплатные варианты.
<!-- rag {"id":"russian-models"} -->
`);
    const index = buildIndex(parsed.entries);
    const result = searchMemory(index, { query: 'модель провайдера', limit: 3 });
    assert.equal(result.selected[0]?.entry.id, 'russian-models');
});

test('recency boost prefers the newer entry', () => {
    const parsed = parseMemory(`# RAG Memory

## 2025-01-01T00:00:00.000Z
same ranking term old
<!-- rag {"id":"older"} -->

## 2026-01-01T00:00:00.000Z
same ranking term new
<!-- rag {"id":"newer"} -->
`);
    const index = buildIndex(parsed.entries);
    const result = searchMemory(index, {
        query: 'same ranking term',
        limit: 2,
        recencyWeight: 1,
        recencyHalfLifeDays: 30,
    });
    assert.equal(result.selected[0].entry.id, 'newer');
});

test('compaction plans stale, duplicate and empty drops', () => {
    const parsed = parseMemory(`${SAMPLE}

## 2026-06-01T00:00:00.000Z

## 2026-07-01T00:00:00.000Z
Duplicate of the current categories.
<!-- rag {"id":"dup-cat"} -->
`);
    const plan = planCompaction(parsed.entries);
    const reasons = new Set(plan.drop.map((item) => item.reason));
    assert.ok(reasons.has('superseded'));
    assert.ok(reasons.has('duplicate'));
    assert.ok(reasons.has('empty'));
    assert.ok(plan.keep.some((entry) => entry.id === 'new-cat'));
    const rewritten = renderMemory(parsed.preamble, plan.keep);
    assert.match(rewritten, /^# RAG Memory/);
    assert.match(rewritten, /new-cat|OpenCode provider categories fixed/);
    assert.doesNotMatch(rewritten, /old-cat/);
});

test('stats reports live, stale and duplicate counts', () => {
    const parsed = parseMemory(SAMPLE);
    const index = buildIndex(parsed.entries);
    const stats = memoryStats(parsed, index, SAMPLE.length);
    assert.ok(stats.entries >= 6);
    assert.ok(stats.stale >= 1);
    assert.ok(stats.duplicates >= 1);
    assert.ok(stats.topTags.some(([tag]) => tag === 'rag'));
});

function startServer(file) {
    const child = spawn(process.execPath, [SERVER], {
        env: { ...process.env, RAG_MEMORY_FILE: file },
        stdio: ['pipe', 'pipe', 'pipe'],
    });
    let buffer = '';
    let sequence = 0;
    const pending = new Map();
    child.stdout.setEncoding('utf-8');
    child.stdout.on('data', (chunk) => {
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
            const waiter = pending.get(message.id);
            if (!waiter) continue;
            pending.delete(message.id);
            clearTimeout(waiter.timer);
            if (message.error) waiter.reject(new Error(message.error.message));
            else waiter.resolve(message.result);
        }
    });
    const rpc = (method, params) => new Promise((resolve, reject) => {
        const id = ++sequence;
        const timer = setTimeout(() => {
            pending.delete(id);
            reject(new Error(`timeout waiting for ${method}`));
        }, 5000);
        pending.set(id, { resolve, reject, timer });
        child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
    return { child, rpc };
}

test('MCP server saves, searches, gets stats and compacts in dry-run', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'rag-memory-test-'));
    const file = join(directory, 'memory.md');
    writeFileSync(file, SAMPLE, 'utf-8');
    const { child, rpc } = startServer(file);
    try {
        const initialized = await rpc('initialize', { protocolVersion: '2024-11-05' });
        assert.equal(initialized.serverInfo.name, 'rag-memory');
        assert.equal(initialized.serverInfo.version, '2.0.0');

        const listed = await rpc('tools/list', {});
        assert.deepEqual(listed.tools.map((tool) => tool.name).sort(), [
            'memory_compact',
            'memory_get',
            'memory_save',
            'memory_search',
            'memory_stats',
        ]);

        const saved = await rpc('tools/call', {
            name: 'memory_save',
            arguments: {
                text: 'MCP server smoke test entry with BM25 retrieval.',
                tags: ['rag', 'smoke'],
                kind: 'result',
                scope: 'opencode',
                key: 'mcp-smoke',
            },
        });
        assert.match(saved.content[0].text, /Saved \[rag:/);

        const duplicate = await rpc('tools/call', {
            name: 'memory_save',
            arguments: { text: 'MCP server smoke test entry with BM25 retrieval.' },
        });
        assert.match(duplicate.content[0].text, /Duplicate/);

        const found = await rpc('tools/call', {
            name: 'memory_search',
            arguments: { query: 'MCP server BM25 retrieval', tags: ['smoke'], limit: 3 },
        });
        assert.match(found.content[0].text, /mcp-smoke|MCP server smoke test/);

        const stats = await rpc('tools/call', { name: 'memory_stats', arguments: {} });
        assert.match(stats.content[0].text, /Memory: \d+ entries/);

        const dryRun = await rpc('tools/call', { name: 'memory_compact', arguments: {} });
        assert.match(dryRun.content[0].text, /Dry run/);

        const tail = await rpc('tools/call', { name: 'memory_get', arguments: { entries: 1 } });
        assert.match(tail.content[0].text, /MCP server smoke test entry/);

        const after = readFileSync(file, 'utf-8');
        assert.match(after, /MCP server smoke test entry/);
    } finally {
        child.kill();
        rmSync(directory, { recursive: true, force: true });
    }
});

test('MCP same key supersedes the previous entry', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'rag-memory-key-'));
    const file = join(directory, 'memory.md');
    writeFileSync(file, '# RAG Memory\n', 'utf-8');
    const { child, rpc } = startServer(file);
    try {
        await rpc('tools/call', {
            name: 'memory_save',
            arguments: { text: 'alphaunique marker one', tags: ['supersede'], kind: 'fact', key: 'same-key' },
        });
        await rpc('tools/call', {
            name: 'memory_save',
            arguments: { text: 'betaunique marker two', tags: ['supersede'], kind: 'fact', key: 'same-key' },
        });
        const live = await rpc('tools/call', {
            name: 'memory_search',
            arguments: { query: 'alphaunique', tags: ['supersede'], limit: 3 },
        });
        assert.match(live.content[0].text, /No matches/);
        const withStale = await rpc('tools/call', {
            name: 'memory_search',
            arguments: { query: 'alphaunique', tags: ['supersede'], limit: 3, includeSuperseded: true },
        });
        assert.match(withStale.content[0].text, /alphaunique/);
        const stats = await rpc('tools/call', { name: 'memory_stats', arguments: {} });
        assert.match(stats.content[0].text, /1 stale/);
    } finally {
        child.kill();
        rmSync(directory, { recursive: true, force: true });
    }
});

test('MCP compaction apply writes a backup and removes stale entries', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'rag-memory-compact-'));
    const file = join(directory, 'memory.md');
    writeFileSync(file, SAMPLE, 'utf-8');
    const { child, rpc } = startServer(file);
    try {
        const compacted = await rpc('tools/call', { name: 'memory_compact', arguments: { apply: true } });
        assert.match(compacted.content[0].text, /Compaction applied/);
        assert.match(compacted.content[0].text, /Backup:/);
        const backups = readdirSync(directory).filter((name) => name.startsWith('memory.md.bak-'));
        assert.equal(backups.length, 1);
        const after = readFileSync(file, 'utf-8');
        assert.doesNotMatch(after, /old-cat/);
        assert.equal((after.match(/rag-bm25/g) || []).length, 1);
        assert.match(after, /new-cat/);
        const found = await rpc('tools/call', {
            name: 'memory_search',
            arguments: { query: 'OpenCode provider categories', limit: 3 },
        });
        assert.match(found.content[0].text, /new-cat/);
    } finally {
        child.kill();
        rmSync(directory, { recursive: true, force: true });
    }
});
