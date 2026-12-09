# rag-memory

Local zero-dependency MCP server for persistent project memory.

## Files

- `server.mjs` — MCP stdio server and file I/O.
- `rag-core.mjs` — parser, BM25 index, ranking, token budget, stats, compaction.
- `test.mjs` — `node --test` suite with MCP smoke and compaction coverage.
- `../../rag-memory.md` — default store, one markdown entry per timestamp.

## Tools

- `memory_save` — append a compact note. Supports `tags`, `kind`, `scope`, `key`, `supersedes`, `id`. Exact duplicate bodies are rejected.
- `memory_search` — BM25 + exact phrase + title/tag + recency ranking. Supports `limit`, `maxTokens`, `tags`, `tagMode`, `kind`, `scope`, `since`, `until`, `includeSuperseded`, `recencyHalfLifeDays`, `recencyWeight`.
- `memory_get` — tail by `limit` lines or by `entries` complete entries.
- `memory_stats` — live/stale/duplicate counts, size, tags, kinds, index time.
- `memory_compact` — dry-run by default; `apply:true` writes a timestamped backup and atomically rewrites the file.

## Entry metadata

New entries may include a hidden metadata line:

```markdown
## 2026-12-04T03:20:34.366Z
<!-- rag {"id":"...","key":"rag-memory-v2","tags":["rag","mcp"],"kind":"result","scope":"opencode"} -->
Summary text...
```

Older entries without metadata remain valid. A newer entry with the same `key` supersedes older ones. `supersedes` accepts entry ids or keys.

## Retrieval

- BM25 with `k1=1.2`, `b=0.75`.
- Query coverage boost, exact phrase boost, title and tag boosts.
- Recency boost with a 45-day default half-life.
- Russian suffix normalization, `ё → е`, CJK bigrams, path-part tokens.
- Near-duplicate suppression in results by content hash and token Jaccard.
- Approximate token budget; entries are truncated before the budget is exceeded.

## Commands

```bash
node --test .opencode/mcp/rag-memory/test.mjs
node --check .opencode/mcp/rag-memory/server.mjs
```

Real-memory benchmark on 3.3 MiB / 3206 entries: parse ~0.28 s, index ~0.58 s, search 10–50 ms after the first build. Warm `memory_save` is ~3 ms; the next search rebuilds the index once (~0.56 s) and then returns to cached latency.

## Claude Code

```bash
claude mcp add rag-memory -s user \
  -e RAG_MEMORY_FILE=/home/user/proj/ton-ai-core/.opencode/rag-memory.md \
  -- /usr/bin/node /home/user/proj/ton-ai-core/.opencode/mcp/rag-memory/server.mjs
```

Use `autoCompactWindow: 100000` or `/autocompact 100000` in Claude Code to keep retrieved context inside the Haiku 5.5 price tier.
