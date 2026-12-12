
export const DETAIL_VERSION = 1;
export const DETAIL_MAX_PACKS = 20;
export const DETAIL_MAX_WARNINGS = 10;
export const DETAIL_MAX_CHARS = 12000;

function number(value) {
    const n = Number(value);
    return Number.isFinite(n) ? Math.round(n * 10000) / 10000 : null;
}

function text(value, max) {
    return typeof value === 'string' ? value.slice(0, max) : '';
}

function stats(block) {
    const row = block && typeof block === 'object' ? block : {};
    return {
        median: number(row.median),
        p95: number(row.p95),
        avg: number(row.avg),
        min: number(row.min),
        max: number(row.max),
    };
}

function totalStats(summary) {
    if (summary.total && typeof summary.total === 'object') return stats(summary.total);
    const parts = ['unpack', 'parse', 'render'].map((key) => number(summary[key] && summary[key].median));
    if (!parts.every((value) => value !== null)) return stats(null);
    return {
        median: number(parts.reduce((sum, value) => sum + value, 0)),
        p95: null, avg: null, min: null, max: null,
    };
}

function backend(name, row) {
    const source = row && typeof row === 'object' ? row : {};
    const summary = source.summary && typeof source.summary === 'object' ? source.summary : {};
    return {
        name,
        total: totalStats(summary),
        render: stats(summary.render),
        unpack: stats(summary.unpack),
        parse: stats(summary.parse),
        fetch: stats(summary.fetch),
        loadMs: number(summary.loadMs),
        renderFps: number(summary.renderFps),
        frames: number(summary.frames),
        errors: number(summary.errors),
        initMs: number(source.initMs),
        pageFps: number(source.pageFps),
        done: number(source.done),
    };
}

function wasmInfo(value) {
    const source = value && typeof value === 'object' ? value : {};
    const one = (row) => {
        const item = row && typeof row === 'object' ? row : {};
        return {
            expected: text(item.expected, 16),
            actual: text(item.actual, 16),
            match: typeof item.match === 'boolean' ? item.match : null,
            cacheKey: text(item.cacheKey, 12),
            source: text(item.source, 12),
        };
    };
    return { tgs: source.tgs ? one(source.tgs) : null, tlottie: source.tlottie ? one(source.tlottie) : null };
}

function environment(env) {
    const source = env && typeof env === 'object' ? env : {};
    return {
        userAgent: text(source.userAgent, 160),
        href: text(source.href, 120),
        dpr: number(source.devicePixelRatio),
        cores: number(source.hardwareConcurrency),
        wasm: source.wasm ? wasmInfo(source.wasm) : null,
    };
}

function perPack(comparison) {
    const rows = comparison && Array.isArray(comparison.perPack) ? comparison.perPack : [];
    return rows.slice(0, DETAIL_MAX_PACKS).map((row) => ({
        pack: text(row.pack, 80),
        files: number(row.files),
        tgsMs: number(row.tgsMs),
        tlottieMs: number(row.tlottieMs),
        filesCompared: number(row.filesCompared),
        deltaPct: number(row.tgsAdvantagePct),
        pairedMs: number(row.pairedDeltaMs),
        winRate: number(row.winRate),
        significant: Boolean(row.significant),
        faster: text(row.faster, 10),
    }));
}

function warnings(list) {
    const rows = Array.isArray(list) ? list : [];
    return rows.slice(0, DETAIL_MAX_WARNINGS).map((row) => text(typeof row === 'string' ? row : JSON.stringify(row), 300));
}

function bounded(detail, max) {
    const result = { ...detail };
    const size = () => {
        try {
            return JSON.stringify(result).length;
        } catch {
            return Number.POSITIVE_INFINITY;
        }
    };
    if (size() <= max) return result;
    while (result.perPack.length && size() > max) result.perPack.pop();
    while (result.warnings.length && size() > max) result.warnings.pop();
    result.environment = { userAgent: '', href: '', dpr: null, cores: null, wasm: null };
    if (size() <= max) return result;

    for (const key of ['fetch', 'parse', 'unpack']) {
        for (const item of result.backends) delete item[key];
        if (size() <= max) return result;
    }
    for (const item of result.backends) {
        delete item.loadMs;
        delete item.renderFps;
        delete item.frames;
        delete item.errors;
        delete item.initMs;
        delete item.pageFps;
        delete item.done;
    }
    if (size() <= max) return result;
    for (const item of result.backends) {
        if (!item.render) continue;
        delete item.render.min;
        delete item.render.max;
        delete item.render.avg;
    }
    if (size() <= max) return result;
    result.backends = result.backends.slice(0, 2).map((item) => ({
        name: item.name,
        total: { median: item.total ? item.total.median : null },
        render: { median: item.render ? item.render.median : null },
    }));
    if (size() <= max) return result;
    result.config = {};
    if (size() <= max) return result;
    delete result.startedAt;
    delete result.finishedAt;
    delete result.environment;
    delete result.cancelled;
    return result;
}

export function makeDetail(report, max = DETAIL_MAX_CHARS) {
    if (!report || typeof report !== 'object') return null;
    const results = report.backends && typeof report.backends === 'object' ? report.backends : {};
    const names = Object.keys(results);
    if (!names.length) return null;
    const comparison = report.comparison && typeof report.comparison === 'object' ? report.comparison : {};
    const detail = {
        v: DETAIL_VERSION,
        config: report.config && typeof report.config === 'object' ? report.config : {},
        files: number(report.files),
        durationMs: number(report.durationMs),
        startedAt: text(report.startedAt, 40),
        finishedAt: text(report.finishedAt, 40),
        cancelled: Boolean(report.cancelled),
        backends: names.map((name) => backend(name, results[name])),
        comparison: {
            backends: Array.isArray(comparison.backends) ? comparison.backends.slice(0, 2).map((name) => text(name, 16)) : [],
            wins: number(comparison.wins),
            losses: number(comparison.losses),
            basis: text(comparison.comparisonBasis, 16),
            tgsTotalMs: number(comparison.tgsTotalMs),
            tlottieTotalMs: number(comparison.tlottieTotalMs),
            tgsMedianMs: number(comparison.tgsMedianMs),
            tlottieMedianMs: number(comparison.tlottieMedianMs),
            renderAdvantagePct: number(comparison.renderAdvantagePct),
            tgsAdvantagePct: number(comparison.tgsAdvantagePct),
            paired: {
                deltaMs: number(comparison.paired && comparison.paired.pairedDeltaMs),
                winRate: number(comparison.paired && comparison.paired.winRate),
                significant: Boolean(comparison.paired && comparison.paired.significant),
            },
            unpack: {
                tgsMs: number(comparison.unpack && comparison.unpack.tgsMs),
                tlottieMs: number(comparison.unpack && comparison.unpack.tlottieMs),
                advantagePct: number(comparison.unpack && comparison.unpack.advantagePct),
            },
            faster: text(comparison.faster, 10),
        },
        perPack: perPack(comparison),
        warnings: warnings(report.warnings),
        environment: environment(report.environment),
    };
    return bounded(detail, Number.isFinite(max) && max > 0 ? max : DETAIL_MAX_CHARS);
}
