import {
    BACKENDS,
    COMPARISON_BASIS,
    DEFAULT_FRAMES,
    DEFAULT_PER_PACK,
    DEFAULT_SIZE,
    INTERLEAVE_CHUNK,
    METRICS,
    PHASE_REPEATS,
    RENDER_BASIS,
    SAMPLE_RENDERS,
    buildFiles,
    countWins,
    comparisonPair,
    defaultPacks,
    engineFileCost,
    formatMs,
    metricFileCost,
    metricMedian,
    renderFileCost,
    stat,
} from './bench-core.js';
import { getBackendInfo } from './backend-info.js';

export const API_VERSION = 2;
export const REPORT_SCHEMA = 'tgs-bench/2';

function positive(value, fallback) {
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? n : fallback;
}

function integer(value, fallback, min, max) {
    const n = Math.floor(Number(value));
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

export function normalizeConfig(input = {}) {
    const raw = input && typeof input === 'object' ? input : {};
    const mode = raw.mode === 'all' ? 'all' : 'packs';
    const packs = mode === 'all'
        ? []
        : (Array.isArray(raw.packs)
            ? raw.packs.filter((pack) => typeof pack === 'string' && pack.length > 0)
            : defaultPacks());

    let backends = BACKENDS.slice();
    if (Array.isArray(raw.backends) && raw.backends.length > 0) {
        backends = BACKENDS.filter((name) => raw.backends.includes(name));
        if (!backends.length) throw new Error('no known backends requested');
    }

    const backendOrder = raw.backendOrder === 'default' || raw.backendOrder === 'reverse'
        ? raw.backendOrder : 'auto';

    return {
        mode,
        packs,
        wholePacks: raw.wholePacks !== false,
        perPack: integer(raw.perPack, DEFAULT_PER_PACK, 1, 500),
        limit: integer(raw.limit, 0, 0, Number.MAX_SAFE_INTEGER),
        px: positive(raw.px, DEFAULT_SIZE),
        frames: integer(raw.frames, DEFAULT_FRAMES, 1, 120),
        sampleRenders: integer(raw.sampleRenders, SAMPLE_RENDERS, 1, 1000),
        interleaveChunk: integer(raw.interleaveChunk, INTERLEAVE_CHUNK, 1, 4096),
        phaseRepeats: integer(raw.phaseRepeats, PHASE_REPEATS, 1, 9),
        backends,
        backendOrder,
        files: Array.isArray(raw.files) ? raw.files.filter((f) => typeof f === 'string' && f.length > 0) : [],
        metrics: Array.isArray(raw.metrics) ? METRICS.filter((m) => raw.metrics.includes(m)) : [],
        basis: raw.basis === RENDER_BASIS ? RENDER_BASIS : 'engine',
        label: typeof raw.label === 'string' ? raw.label.slice(0, 200) : '',
    };
}

export function selectFiles(config) {
    const normalized = normalizeConfig(config);
    const selected = normalized.mode === 'all' ? null : normalized.packs;
    const perPack = normalized.mode === 'packs' && !normalized.wholePacks ? normalized.perPack : 0;
    let files;
    if (normalized.files.length) {
        files = buildFiles(null, 0).filter((f) => normalized.files.some((q) => f.file.includes(q)));
    } else {
        files = buildFiles(selected, perPack);
    }
    return normalized.limit > 0 ? files.slice(0, normalized.limit) : files;
}

export function buildEnvironment() {
    const nav = typeof navigator !== 'undefined' ? navigator : {};
    return {
        userAgent: typeof nav.userAgent === 'string' ? nav.userAgent : '',
        devicePixelRatio: typeof globalThis.devicePixelRatio === 'number' ? globalThis.devicePixelRatio : null,
        hardwareConcurrency: Number.isFinite(nav.hardwareConcurrency) ? nav.hardwareConcurrency : null,
        href: typeof location !== 'undefined' ? location.href : '',
        timeOrigin: typeof performance !== 'undefined' && Number.isFinite(performance.timeOrigin) ? performance.timeOrigin : null,
        wasm: getBackendInfo(),
    };
}

function advantage(tgsMs, tlottieMs) {
    if (!(tgsMs > 0) || !(tlottieMs > 0)) return null;
    return (tlottieMs / tgsMs - 1) * 100;
}

function fasterOf(tgsMs, tlottieMs) {
    if (!(tgsMs > 0) || !(tlottieMs > 0)) return null;
    if (tgsMs < tlottieMs) return 'tgs';
    if (tgsMs > tlottieMs) return 'tlottie';
    return 'tie';
}

function pairedAdvantage(deltaMs, baselineMs) {
    if (!(baselineMs > 0) || !Number.isFinite(deltaMs)) return null;
    return (-deltaMs / baselineMs) * 100;
}

function engineMedian(row) {
    const source = row && typeof row === 'object' ? row : {};
    const parse = Number(source.parse && source.parse.median);
    const render = Number(source.render && source.render.median);
    if (Number.isFinite(parse) && Number.isFinite(render)) return parse + render;
    const total = Number(source.total && source.total.median);
    if (Number.isFinite(total)) return total;
    return Number(source.render && source.render.median) || 0;
}

function groupByPack(rows) {
    const groups = new Map();
    for (const row of Array.isArray(rows) ? rows : []) {
        const list = groups.get(row.pack);
        if (list) list.push(row);
        else groups.set(row.pack, [row]);
    }
    return groups;
}

function isSignificant(wins, losses, compared) {
    if (compared <= 0) return false;
    return Math.abs(wins / compared - 0.5) > 1.96 * 0.5 / Math.sqrt(compared);
}

function pairedStats(rowsA, rowsB, costOf = engineFileCost) {
    const otherByFile = new Map((Array.isArray(rowsB) ? rowsB : []).map((row) => [row.file, costOf(row)]));
    const mine = [];
    const other = [];
    const deltas = [];
    let wins = 0;
    let losses = 0;
    for (const row of Array.isArray(rowsA) ? rowsA : []) {
        const theirs = otherByFile.get(row.file);
        const ours = costOf(row);
        if (!Number.isFinite(theirs) || !Number.isFinite(ours)) continue;
        mine.push(ours);
        other.push(theirs);
        deltas.push(ours - theirs);
        if (ours < theirs) wins += 1;
        else if (ours > theirs) losses += 1;
    }
    const compared = deltas.length;
    const tgsMs = stat(mine).median;
    const tlottieMs = stat(other).median;
    const deltaMedian = stat(deltas).median;
    return {
        filesCompared: compared,
        tgsMs,
        tlottieMs,
        pairedDeltaMs: deltaMedian,
        pairedAdvantagePct: pairedAdvantage(deltaMedian, tlottieMs),
        winRate: compared ? wins / compared : 0,
        significant: isSignificant(wins, losses, compared),
    };
}

function verdictOf(stats, tgsMs, tlottieMs) {
    if (stats.filesCompared > 0) {
        if (stats.pairedDeltaMs < 0) return 'tgs';
        if (stats.pairedDeltaMs > 0) return 'tlottie';
        return 'tie';
    }
    return fasterOf(tgsMs, tlottieMs);
}

function alphaParity(rowsA, rowsB) {
    const byFile = new Map((Array.isArray(rowsA) ? rowsA : []).map((row) => [row.file, row]));
    const deltas = [];
    for (const row of Array.isArray(rowsB) ? rowsB : []) {
        const mine = byFile.get(row.file);
        if (!mine) continue;
        const a = Number(mine.alphaSum);
        const b = Number(row.alphaSum);
        if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
        const base = Math.max(a, b);
        if (base <= 0) continue;
        deltas.push((Math.abs(a - b) / base) * 100);
    }
    if (!deltas.length) return null;
    const s = stat(deltas);
    return {
        files: deltas.length,
        medianAlphaDeltaPct: s.median,
        p95AlphaDeltaPct: s.p95,
        maxAlphaDeltaPct: s.max,
        filesOver10Pct: deltas.filter((d) => d > 10).length,
    };
}

export function buildComparison(results, config = {}) {
    const available = Object.keys(results || {}).filter((name) => results[name] && Array.isArray(results[name].perFile));
    const requested = Array.isArray(config && config.backends) && config.backends.length
        ? config.backends.filter((name) => available.includes(name))
        : available;
    const pair = comparisonPair(requested) || (available.length >= 2 ? [available[0], available[1]] : null);
    if (!pair) return null;
    const aName = pair[0];
    const bName = pair[1];
    const a = results[aName];
    const b = results[bName];
    const fasterLabel = (value) => (value === 'tgs' ? aName : value === 'tlottie' ? bName : value);

    const selectedMetrics = Array.isArray(config && config.metrics) && config.metrics.length
        ? config.metrics
        : null;
    const renderBasis = config && config.basis === RENDER_BASIS;
    const costOf = selectedMetrics
        ? (row) => metricFileCost(row, selectedMetrics)
        : (renderBasis ? renderFileCost : engineFileCost);
    const basisLabel = selectedMetrics
        ? selectedMetrics.join('+')
        : (renderBasis ? RENDER_BASIS : COMPARISON_BASIS);
    const packCost = (row) => {
        if (!row) return null;
        if (!selectedMetrics) return renderBasis ? row.render.median : engineMedian(row);
        let sum = 0;
        for (const metric of selectedMetrics) {
            if (metric === 'load') sum += Number(row.unpack && row.unpack.median) || 0;
            else if (metric === 'parse') sum += Number(row.parse && row.parse.median) || 0;
            else if (metric === 'render') sum += Number(row.render && row.render.median) || 0;
        }
        return sum;
    };
    const tgsMedianMs = a.summary.render.median;
    const tlottieMedianMs = b.summary.render.median;
    const tgsTotalMs = selectedMetrics
        ? metricMedian(a.summary, selectedMetrics)
        : (renderBasis ? tgsMedianMs : engineMedian(a.summary));
    const tlottieTotalMs = selectedMetrics
        ? metricMedian(b.summary, selectedMetrics)
        : (renderBasis ? tlottieMedianMs : engineMedian(b.summary));
    const tgsUnpackMs = Number(a.summary.unpack && a.summary.unpack.median) || 0;
    const tlottieUnpackMs = Number(b.summary.unpack && b.summary.unpack.median) || 0;
    const paired = pairedStats(a.perFile, b.perFile, costOf);
    const aByPack = groupByPack(a.perFile);
    const bByPack = groupByPack(b.perFile);
    const byPack = new Map((b.perPack || []).map((row) => [row.pack, row]));
    const perPack = (a.perPack || []).map((row) => {
        const other = byPack.get(row.pack);
        const tgsMs = packCost(row);
        const tlottieMs = other ? packCost(other) : null;
        const stats = pairedStats(aByPack.get(row.pack) || [], bByPack.get(row.pack) || [], costOf);
        const advantagePct = stats.filesCompared ? stats.pairedAdvantagePct : advantage(tgsMs, tlottieMs);
        return {
            pack: row.pack,
            files: row.files,
            tgsMs,
            tlottieMs,
            filesCompared: stats.filesCompared,
            pairedDeltaMs: stats.pairedDeltaMs,
            winRate: stats.winRate,
            significant: stats.significant,
            tgsAdvantagePct: advantagePct,
            faster: fasterLabel(verdictOf(stats, tgsMs, tlottieMs)),
        };
    });

    return {
        ...countWins(a.perFile, b.perFile, costOf),
        backends: [aName, bName],
        comparisonBasis: basisLabel,
        tgsMedianMs,
        tlottieMedianMs,
        renderAdvantagePct: advantage(tgsMedianMs, tlottieMedianMs),
        tgsTotalMs,
        tlottieTotalMs,
        tgsAdvantagePct: paired.filesCompared ? paired.pairedAdvantagePct : advantage(tgsTotalMs, tlottieTotalMs),
        faster: fasterLabel(verdictOf(paired, tgsTotalMs, tlottieTotalMs)),
        paired: {
            filesCompared: paired.filesCompared,
            tgsMs: paired.tgsMs,
            tlottieMs: paired.tlottieMs,
            pairedDeltaMs: paired.pairedDeltaMs,
            winRate: paired.winRate,
            significant: paired.significant,
        },
        unpack: {
            tgsMs: tgsUnpackMs,
            tlottieMs: tlottieUnpackMs,
            advantagePct: advantage(tgsUnpackMs, tlottieUnpackMs),
        },
        perPack,
        parity: alphaParity(a.perFile, b.perFile),
        parityPairs: parityPairs(results),
    };
}

export function parityPairs(results) {
    const names = Object.keys(results || {}).filter((name) => Array.isArray(results[name].perFile));
    const out = {};
    for (let i = 0; i < names.length; i++) {
        for (let j = i + 1; j < names.length; j++) {
            const parity = alphaParity(results[names[i]].perFile, results[names[j]].perFile);
            if (parity) out[names[i] + '|' + names[j]] = parity;
        }
    }
    return out;
}

export function completedFiles(results) {
    const values = Object.values(results || {})
        .map((row) => Number(row && row.done))
        .filter((value) => Number.isFinite(value));
    return values.length ? Math.min(...values) : 0;
}

export function progressTotals(report) {
    const rows = Object.values(report && report.backends ? report.backends : {});
    const engines = rows.length || 1;
    const files = Math.max(0, Math.floor(Number(report && report.files) || 0));
    const total = files * engines;
    const done = rows.reduce((sum, row) => {
        const value = Number(row && row.done);
        return sum + (Number.isFinite(value) && value > 0 ? Math.min(files, value) : 0);
    }, 0);
    return { done: Math.min(total, done), total };
}

export function makeReport({ runId, source, config, fileCount, results, environment, startedAt, finishedAt, durationMs, cancelled, warnings }) {
    return {
        schema: REPORT_SCHEMA,
        version: API_VERSION,
        runId: runId || '',
        source: source || '',
        label: config.label,
        config,
        environment,
        startedAt,
        finishedAt,
        durationMs,
        cancelled: Boolean(cancelled),
        files: Number(fileCount) || 0,
        completed: completedFiles(results),
        backends: results,
        comparison: buildComparison(results, config),
        parityPairs: parityPairs(results),
        warnings: Array.isArray(warnings) ? warnings : [],
    };
}

export function formatReportSummary(report) {
    if (!report) return '';
    const config = report.config || {};
    const head = (config.mode || 'packs') + ' · ' + report.files + ' files · ' + (config.px || 0)
        + ' px · ' + (config.frames || 0) + ' frames/file';
    const comparison = report.comparison;
    if (!comparison) {
        const one = (config.backends || []).map((name) => {
            const summary = (report.backends && report.backends[name] && report.backends[name].summary) || {};
            const total = Number(summary.total && summary.total.median);
            return name + ' ' + formatMs(Number.isFinite(total) && total > 0 ? total : summary.render?.median)
                + ' (render ' + formatMs(summary.render?.median) + ')';
        }).join(' · ');
        return head + ' · ' + one;
    }
    const basis = comparison.comparisonBasis || 'parse+render';
    const renderBasis = basis === RENDER_BASIS;
    const basisName = renderBasis ? 'render' : basis === COMPARISON_BASIS ? 'engine' : basis;
    const pairNames = Array.isArray(comparison.backends) && comparison.backends.length === 2
        ? comparison.backends
        : ['tgs', 'tlottie'];
    const pct = Number.isFinite(comparison.tgsAdvantagePct)
        ? ' · ' + pairNames[0] + ' ' + (comparison.tgsAdvantagePct >= 0 ? '+' : '') + comparison.tgsAdvantagePct.toFixed(1)
            + '% vs ' + pairNames[1] + ' (' + basis + ')'
        : '';
    const renderAdvantage = !renderBasis && Number.isFinite(comparison.renderAdvantagePct)
        ? ' · render ' + formatMs(comparison.tgsMedianMs) + '/' + formatMs(comparison.tlottieMedianMs)
        : '';
    const unpack = comparison.unpack
        ? ' · unpack ' + formatMs(comparison.unpack.tgsMs) + '/' + formatMs(comparison.unpack.tlottieMs)
        : '';
    const parity = comparison.parity
        ? ' · parity ' + comparison.parity.medianAlphaDeltaPct.toFixed(2)
            + '%/' + comparison.parity.p95AlphaDeltaPct.toFixed(1) + '%'
        : '';
    return head
        + ' · ' + basisName + ' ' + pairNames[0] + ' ' + formatMs(comparison.tgsTotalMs)
        + ' · ' + pairNames[1] + ' ' + formatMs(comparison.tlottieTotalMs)
        + ' · faster ' + (comparison.faster || 'n/a')
        + ' · wins ' + comparison.wins + '/' + comparison.losses
        + pct
        + renderAdvantage
        + unpack
        + parity;
}
