import { createHash } from 'node:crypto';

const TIMESTAMP_HEADING = /^##\s+(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z)\s*$/;
const HEADING = /^##\s+(.+?)\s*$/;
const META_LINE = /^<!--\s*rag\s*(\{.*\})\s*-->\s*$/;
const DATE_ONLY = /\b(20\d{2}-\d{2}-\d{2})\b/;
const CJK = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/;

const STOPWORDS = new Set([
    'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'for', 'from', 'has', 'have', 'he', 'her', 'his',
    'i', 'in', 'is', 'it', 'its', 'me', 'my', 'of', 'on', 'or', 'our', 'she', 'that', 'the', 'their',
    'them', 'they', 'this', 'to', 'was', 'we', 'were', 'will', 'with', 'you', 'your',
    'без', 'был', 'была', 'были', 'быть', 'в', 'во', 'вот', 'вы', 'где', 'да', 'для', 'до', 'его',
    'ее', 'если', 'есть', 'еще', 'же', 'за', 'здесь', 'и', 'из', 'или', 'им', 'их', 'к', 'как',
    'ко', 'когда', 'кто', 'ли', 'мне', 'мы', 'на', 'над', 'не', 'него', 'нее', 'нет', 'ни', 'но',
    'ну', 'о', 'об', 'он', 'она', 'они', 'оно', 'от', 'по', 'при', 'с', 'со', 'так', 'также',
    'там', 'те', 'то', 'того', 'тоже', 'той', 'только', 'том', 'ты', 'у', 'уже', 'что', 'чтобы',
    'эта', 'эти', 'это', 'этот', 'я',
]);

const BM25_K1 = 1.2;
const BM25_B = 0.75;
const DEFAULT_LIMIT = 8;
const DEFAULT_MAX_TOKENS = 4000;
const MAX_QUERY_CHARS = 2000;

export function hashText(text) {
    return createHash('sha256').update(String(text)).digest('hex').slice(0, 16);
}

export function normalizeText(text) {
    return String(text)
        .normalize('NFKC')
        .toLowerCase()
        .replace(/ё/g, 'е')
        .replace(/\s+/g, ' ')
        .trim();
}

export function estimateTokens(text) {
    let ascii = 0;
    let nonAscii = 0;
    for (const char of String(text)) {
        if ((char.codePointAt(0) ?? 0) < 128) ascii += 1;
        else nonAscii += 1;
    }
    return Math.max(1, Math.ceil(ascii / 4 + nonAscii / 1.5));
}

function parseDate(value) {
    if (!value) return null;
    const direct = Date.parse(value);
    if (Number.isFinite(direct)) return new Date(direct).toISOString();
    const dateOnly = String(value).match(DATE_ONLY);
    if (dateOnly) {
        const parsed = Date.parse(`${dateOnly[1]}T00:00:00.000Z`);
        if (Number.isFinite(parsed)) return new Date(parsed).toISOString();
    }
    return null;
}

function readMetadata(lines) {
    const metadata = {};
    const body = [];
    for (const line of lines) {
        const match = line.match(META_LINE);
        if (!match) {
            body.push(line);
            continue;
        }
        try {
            const parsed = JSON.parse(match[1]);
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                for (const [key, value] of Object.entries(parsed)) {
                    if (value !== undefined && value !== null) metadata[key] = value;
                }
            }
        } catch {
        }
    }
    return { metadata, body };
}

function stringArray(value) {
    if (!Array.isArray(value)) return [];
    return [...new Set(value
        .filter((item) => typeof item === 'string')
        .map((item) => item.trim())
        .filter(Boolean))];
}

function finalizeEntry(current) {
    const { metadata, body } = readMetadata(current.body);
    const text = body.join('\n').trim();
    const title = String(current.title || metadata.title || '').trim();
    const timestamp = parseDate(current.timestamp)
        || parseDate(metadata.timestamp)
        || parseDate(title)
        || null;
    const raw = current.lines.join('\n').trimEnd();
    const id = typeof metadata.id === 'string' && metadata.id.trim()
        ? metadata.id.trim()
        : `${timestamp ? timestamp.replace(/[-:.TZ]/g, '') : 'entry'}-${hashText(raw).slice(0, 8)}`;
    return {
        id,
        timestamp,
        timestampMs: timestamp ? Date.parse(timestamp) : 0,
        title,
        body: text,
        bodyHash: hashText(normalizeText(text)),
        raw,
        hash: hashText(normalizeText(`${title}\n${text}`)),
        key: typeof metadata.key === 'string' ? metadata.key.trim() : '',
        tags: stringArray(metadata.tags),
        kind: typeof metadata.kind === 'string' ? metadata.kind.trim() : '',
        scope: typeof metadata.scope === 'string' ? metadata.scope.trim() : '',
        supersedes: stringArray(metadata.supersedes),
        stale: false,
        staleReason: '',
        metadata,
    };
}

export function parseMemory(text) {
    const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
    const entries = [];
    const preamble = [];
    let current = null;
    let seenTimestamp = false;

    const flush = () => {
        if (!current) return;
        entries.push(finalizeEntry(current));
        current = null;
    };

    for (const line of lines) {
        const timestampMatch = line.match(TIMESTAMP_HEADING);
        if (timestampMatch) {
            flush();
            seenTimestamp = true;
            current = {
                timestamp: timestampMatch[1],
                title: '',
                lines: [line],
                body: [],
            };
            continue;
        }

        const headingMatch = line.match(HEADING);
        if (headingMatch) {
            if (!seenTimestamp) {
                flush();
                current = {
                    timestamp: null,
                    title: headingMatch[1],
                    lines: [line],
                    body: [],
                };
                continue;
            }
            if (current && current.timestamp && !current.title && current.body.join('').trim() === '') {
                current.title = headingMatch[1];
                current.lines.push(line);
                continue;
            }
            if (current) {
                current.lines.push(line);
                current.body.push(line);
                continue;
            }
        }

        if (current) {
            current.lines.push(line);
            current.body.push(line);
        } else {
            preamble.push(line);
        }
    }

    flush();
    markSuperseded(entries);
    return { preamble: preamble.join('\n').trim(), entries };
}

function markStale(entry, reason) {
    if (!entry || entry.stale) return;
    entry.stale = true;
    entry.staleReason = reason;
}

export function applyEntrySupersession(entries, entry) {
    for (const other of entries) {
        if (other === entry) continue;
        const sameId = other.id === entry.id;
        const sameKey = entry.key && other.key === entry.key;
        const explicit = entry.supersedes.includes(other.id)
            || (other.key && entry.supersedes.includes(other.key));
        if (sameId || sameKey || explicit) markStale(other, `superseded by ${entry.id}`);
    }
}

function markSuperseded(entries) {
    const byId = new Map();
    const latestByKey = new Map();
    for (const entry of entries) {
        const previous = byId.get(entry.id);
        if (previous && previous !== entry) markStale(previous, `superseded by ${entry.id}`);
        byId.set(entry.id, entry);
        if (entry.key) latestByKey.set(entry.key, entry);
    }
    for (const entry of entries) {
        if (entry.key && latestByKey.get(entry.key) !== entry) {
            markStale(entry, `superseded by ${latestByKey.get(entry.key).id}`);
        }
    }
    for (const entry of entries) {
        for (const reference of entry.supersedes) {
            const target = byId.get(reference) || latestByKey.get(reference);
            if (target && target !== entry) markStale(target, `superseded by ${entry.id}`);
        }
    }
}

function stemToken(token) {
    if (token.length < 4 || !/[а-я]/i.test(token)) return token;
    const stripped = token.replace(/(ами|ями|ого|его|ому|ему|ыми|ими|ей|ам|ям|ах|ях|ов|ев|ия|ию|ии|ью|ья|ье|ой|ый|ий|ая|яя|ое|ее|ы|и|а|я|о|е|у|ю|ь)$/u, '');
    return stripped.length >= 3 ? stripped : token;
}

function addToken(tokens, token) {
    if (!token) return;
    if (token.length < 2 && !/\d/.test(token)) return;
    if (STOPWORDS.has(token)) return;
    tokens.push(token);
    const stemmed = stemToken(token);
    if (stemmed !== token) tokens.push(stemmed);
}

export function tokenize(text) {
    const tokens = [];
    const matches = normalizeText(text).match(/[\p{L}\p{N}]+(?:[._/-][\p{L}\p{N}]+)*/gu) ?? [];
    for (const raw of matches) {
        if (raw.length > 120) continue;
        addToken(tokens, raw);
        if (/[._/-]/.test(raw)) {
            for (const part of raw.split(/[._/-]+/)) addToken(tokens, part);
        }
        if (CJK.test(raw)) {
            const chars = [...raw];
            for (let index = 0; index < chars.length - 1; index += 1) {
                tokens.push(chars[index] + chars[index + 1]);
            }
        }
    }
    return tokens;
}

export function buildIndex(entries) {
    const startedAt = Date.now();
    const docs = [];
    const documentFrequency = new Map();
    let totalLength = 0;

    for (const entry of entries) {
        const tokens = tokenize(`${entry.title}\n${entry.body}\n${entry.tags.join(' ')}`);
        const termFrequency = new Map();
        for (const token of tokens) termFrequency.set(token, (termFrequency.get(token) || 0) + 1);
        const length = tokens.length;
        totalLength += length;
        docs.push({
            entry,
            termFrequency,
            length,
            tokenSet: new Set(termFrequency.keys()),
        });
        for (const token of termFrequency.keys()) {
            documentFrequency.set(token, (documentFrequency.get(token) || 0) + 1);
        }
    }

    return {
        docs,
        documentFrequency,
        averageLength: docs.length > 0 ? totalLength / docs.length : 0,
        builtAt: Date.now(),
        buildMs: Date.now() - startedAt,
        version: 2,
    };
}

function entryText(entry) {
    return normalizeText(`${entry.title}\n${entry.body}\n${entry.tags.join(' ')}`);
}

function entryMatchesFilters(entry, params) {
    if (entry.stale && params.includeSuperseded !== true) return false;
    if (params.kind && entry.kind !== params.kind) return false;
    if (params.scope) {
        const scope = String(params.scope);
        if (entry.scope !== scope && !entry.scope.startsWith(`${scope}:`)) return false;
    }
    const tags = stringArray(params.tags);
    if (tags.length > 0) {
        const all = params.tagMode === 'all';
        const matches = all
            ? tags.every((tag) => entry.tags.includes(tag))
            : tags.some((tag) => entry.tags.includes(tag));
        if (!matches) return false;
    }
    if (params.since && entry.timestampMs > 0) {
        const since = Date.parse(String(params.since));
        if (Number.isFinite(since) && entry.timestampMs < since) return false;
    }
    if (params.until && entry.timestampMs > 0) {
        const until = Date.parse(String(params.until));
        if (Number.isFinite(until) && entry.timestampMs > until) return false;
    }
    return true;
}

function bm25Score(doc, queryTokens, index) {
    let score = 0;
    const total = index.docs.length;
    for (const token of queryTokens) {
        const frequency = doc.termFrequency.get(token) || 0;
        if (frequency === 0) continue;
        const documentFrequency = index.documentFrequency.get(token) || 0;
        const idf = Math.log(1 + (total - documentFrequency + 0.5) / (documentFrequency + 0.5));
        const denominator = frequency + BM25_K1 * (1 - BM25_B + BM25_B * doc.length / (index.averageLength || 1));
        score += idf * (frequency * (BM25_K1 + 1)) / denominator;
    }
    return score;
}

function jaccard(left, right) {
    if (left.size === 0 || right.size === 0) return 0;
    let intersection = 0;
    const [small, large] = left.size <= right.size ? [left, right] : [right, left];
    for (const token of small) if (large.has(token)) intersection += 1;
    return intersection / (left.size + right.size - intersection);
}

function clamp(value, min, max, fallback) {
    const number = Number(value);
    if (!Number.isFinite(number)) return fallback;
    return Math.min(max, Math.max(min, number));
}

export function searchMemory(index, params = {}) {
    const query = String(params.query || '').trim();
    if (!query) throw new Error('query is empty');
    if (query.length > MAX_QUERY_CHARS) throw new Error(`query is longer than ${MAX_QUERY_CHARS} characters`);
    const queryTokens = [...new Set(tokenize(query))];
    if (queryTokens.length === 0) throw new Error('query has no searchable terms');

    const limit = Math.trunc(clamp(params.limit, 1, 50, DEFAULT_LIMIT));
    const maxTokens = Math.trunc(clamp(params.maxTokens, 200, 20000, DEFAULT_MAX_TOKENS));
    const halfLifeDays = clamp(params.recencyHalfLifeDays, 1, 3650, 45);
    const recencyWeight = clamp(params.recencyWeight, 0, 1, 0.15);
    const phrase = normalizeText(query);
    const now = Date.now();
    const candidates = [];

    for (const doc of index.docs) {
        if (!entryMatchesFilters(doc.entry, params)) continue;
        let score = bm25Score(doc, queryTokens, index);
        if (score <= 0) continue;
        const matchedTerms = queryTokens.reduce((count, token) => count + (doc.termFrequency.has(token) ? 1 : 0), 0);
        score *= 0.5 + 0.5 * (matchedTerms / queryTokens.length);
        const text = entryText(doc.entry);
        if (text.includes(phrase)) score *= 1.5;
        if (doc.entry.title && normalizeText(doc.entry.title).includes(phrase)) score *= 1.3;
        for (const tag of stringArray(params.tags)) {
            if (doc.entry.tags.includes(tag)) score *= 1.05;
        }
        const ageDays = doc.entry.timestampMs > 0
            ? Math.max(0, (now - doc.entry.timestampMs) / 86400000)
            : halfLifeDays * 4;
        const recency = Math.exp(-ageDays / halfLifeDays);
        score *= 1 + recencyWeight * recency;
        candidates.push({ doc, entry: doc.entry, score, recency });
    }

    candidates.sort((left, right) => right.score - left.score);
    const selected = [];
    const hashes = new Set();
    const tokenSets = [];
    let usedTokens = 0;

    for (const candidate of candidates) {
        if (selected.length >= limit) break;
        if (hashes.has(candidate.entry.hash)) continue;
        if (tokenSets.some((tokens) => jaccard(tokens, candidate.doc.tokenSet) > 0.85)) continue;
        const remaining = maxTokens - usedTokens;
        if (remaining <= 0) break;
        const rendered = renderEntry(candidate.entry, candidate.score, remaining);
        const cost = estimateTokens(rendered) + 12;
        if (selected.length > 0 && usedTokens + cost > maxTokens) continue;
        selected.push({ ...candidate, rendered, tokens: cost });
        usedTokens += cost;
        hashes.add(candidate.entry.hash);
        tokenSets.push(candidate.doc.tokenSet);
    }

    return {
        query,
        totalMatches: candidates.length,
        selected,
        tokens: usedTokens,
        maxTokens,
        indexBuildMs: index.buildMs,
    };
}

export function truncateToTokens(text, maxTokens) {
    const value = String(text);
    if (estimateTokens(value) <= maxTokens) return value;
    const targetChars = Math.max(40, Math.floor(maxTokens * 2.5));
    if (value.length <= targetChars) return value;
    return `${value.slice(0, targetChars).trimEnd()}\n…`;
}

export function renderEntry(entry, score, maxTokens = DEFAULT_MAX_TOKENS) {
    const header = [
        `[rag:${entry.id}]`,
        entry.timestamp || 'undated',
        entry.kind ? `kind=${entry.kind}` : '',
        entry.scope ? `scope=${entry.scope}` : '',
        entry.tags.length > 0 ? `tags=${entry.tags.join(',')}` : '',
        Number.isFinite(score) ? `score=${score.toFixed(2)}` : '',
    ].filter(Boolean).join(' ');
    const body = [entry.title ? `## ${entry.title}` : '', entry.body].filter(Boolean).join('\n');
    const rendered = `${header}\n${body || '(empty entry)'}`;
    return truncateToTokens(rendered, maxTokens);
}

export function formatSearchResults(result) {
    if (result.selected.length === 0) {
        return `No matches for "${result.query}" (${result.totalMatches} candidates).`;
    }
    const head = `Found ${result.totalMatches} matches, showing ${result.selected.length} (~${result.tokens} tokens):`;
    return [
        head,
        ...result.selected.map((item) => item.rendered),
    ].join('\n\n');
}

export function memoryStats(parsed, index, fileBytes) {
    const entries = parsed.entries;
    const live = entries.filter((entry) => !entry.stale);
    const stale = entries.filter((entry) => entry.stale);
    const empty = entries.filter((entry) => !entry.title && !entry.body);
    const hashes = new Map();
    for (const entry of entries) {
        if (!entry.title && !entry.body) continue;
        hashes.set(entry.hash, (hashes.get(entry.hash) || 0) + 1);
    }
    const duplicates = [...hashes.values()].filter((count) => count > 1).reduce((sum, count) => sum + count - 1, 0);
    const timestamps = live.map((entry) => entry.timestampMs).filter((value) => value > 0);
    const tagCounts = new Map();
    const kindCounts = new Map();
    for (const entry of live) {
        for (const tag of entry.tags) tagCounts.set(tag, (tagCounts.get(tag) || 0) + 1);
        if (entry.kind) kindCounts.set(entry.kind, (kindCounts.get(entry.kind) || 0) + 1);
    }
    const topTags = [...tagCounts.entries()].sort((left, right) => right[1] - left[1]).slice(0, 20);
    const kinds = [...kindCounts.entries()].sort((left, right) => right[1] - left[1]);
    const chars = entries.reduce((sum, entry) => sum + entry.raw.length, 0);
    return {
        fileBytes,
        entries: entries.length,
        live: live.length,
        stale: stale.length,
        empty: empty.length,
        duplicates,
        chars,
        estimatedTokens: estimateTokens(entries.map((entry) => entry.raw).join('\n')),
        oldest: timestamps.length > 0 ? new Date(Math.min(...timestamps)).toISOString() : null,
        newest: timestamps.length > 0 ? new Date(Math.max(...timestamps)).toISOString() : null,
        topTags,
        kinds,
        indexBuildMs: index.buildMs,
    };
}

export function formatStats(stats) {
    return [
        `Memory: ${stats.entries} entries (${stats.live} live, ${stats.stale} stale, ${stats.empty} empty, ${stats.duplicates} duplicates)`,
        `Size: ${(stats.fileBytes / 1024 / 1024).toFixed(2)} MiB, ~${stats.estimatedTokens} tokens`,
        `Range: ${stats.oldest || 'undated'} .. ${stats.newest || 'undated'}`,
        `Index: ${stats.indexBuildMs} ms`,
        stats.topTags.length > 0 ? `Top tags: ${stats.topTags.map(([tag, count]) => `${tag}(${count})`).join(', ')}` : 'Top tags: none',
        stats.kinds.length > 0 ? `Kinds: ${stats.kinds.map(([kind, count]) => `${kind}(${count})`).join(', ')}` : 'Kinds: none',
    ].join('\n');
}

export function planCompaction(entries, options = {}) {
    const keepStale = options.keepStale === true;
    const keepDuplicates = options.keepDuplicates === true;
    const lastByHash = new Map();
    for (const entry of entries) lastByHash.set(entry.hash, entry);
    const drop = [];
    const keep = [];
    for (const entry of entries) {
        if (!entry.title && !entry.body) {
            drop.push({ entry, reason: 'empty' });
            continue;
        }
        if (entry.stale && !keepStale) {
            drop.push({ entry, reason: 'superseded' });
            continue;
        }
        if (!keepDuplicates && lastByHash.get(entry.hash) !== entry) {
            drop.push({ entry, reason: 'duplicate' });
            continue;
        }
        keep.push(entry);
    }
    return { keep, drop };
}

export function renderMemory(preamble, entries) {
    const header = String(preamble || '').trim() || '# RAG Memory';
    const blocks = entries.map((entry) => entry.raw).filter(Boolean);
    return `${header}\n\n${blocks.join('\n\n')}\n`;
}
