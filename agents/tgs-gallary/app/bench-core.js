import { PACKS } from './fixtures/manifest.js';
import { FPS_MAX, fileLabel, frameRate } from './gallery-core.js';
import { loadFixtureTimed } from './fixture-loader.js';

export const BACKENDS = ['tgs', 'tgs-c', 'tgs-ts', 'tgs-ts-gl', 'tlottie'];

export function comparisonPair(backends) {
    const list = Array.isArray(backends) ? backends.filter((name) => typeof name === 'string' && name) : [];
    if (list.includes('tgs') && list.includes('tlottie')) return ['tgs', 'tlottie'];
    if (list.includes('tgs')) {
        const other = list.find((name) => name !== 'tgs');
        if (other) return ['tgs', other];
    }
    return list.length >= 2 ? [list[0], list[1]] : null;
}

export const DEFAULT_SIZE = 64;
export const DEFAULT_FRAMES = 12;
export const DEFAULT_PER_PACK = 50;
export const DEFAULT_PACK_COUNT = 5;
export const SAMPLE_RENDERS = 16;
export const WARMUP_RENDERS = 1;
export const INTERLEAVE_CHUNK = 64;
export const PHASE_REPEATS = 5;
export const COMPARISON_BASIS = 'parse+render';
export const RENDER_BASIS = 'render';
export const METRICS = ['load', 'parse', 'render'];

function medianOf(values) {
    const sorted = values.filter(Number.isFinite).slice().sort((a, b) => a - b);
    return sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;
}

export function packOptions() {
    return PACKS.map(([pack, items]) => ({ pack, count: items.length }));
}

export function defaultPacks() {
    return packOptions()
        .slice()
        .sort((a, b) => b.count - a.count || (a.pack < b.pack ? -1 : a.pack > b.pack ? 1 : 0))
        .slice(0, DEFAULT_PACK_COUNT)
        .map((item) => item.pack);
}

export function buildFiles(selected, perPack) {
    const wanted = Array.isArray(selected) ? new Set(selected) : null;
    const limit = Math.max(0, Math.floor(Number(perPack) || 0));
    const files = [];
    for (const [pack, items] of PACKS) {
        if (wanted && !wanted.has(pack)) continue;
        const take = limit > 0 ? Math.min(limit, items.length) : items.length;
        for (let i = 0; i < take; i++) {
            const [id, sticker, fr, shard, offset, size] = items[i];
            files.push({
                pack,
                id,
                fr,
                shard,
                offset,
                size,
                name: fileLabel(pack, sticker, i),
                file: `fixtures/${pack}/${id}.tgs`,
            });
        }
    }
    files.sort((a, b) => (a.shard < b.shard ? -1 : a.shard > b.shard ? 1 : a.offset - b.offset));
    return files;
}

export function stat(values) {
    const list = Array.isArray(values) ? values.filter((v) => Number.isFinite(v)) : [];
    if (!list.length) return { median: 0, p95: 0, avg: 0, min: 0, max: 0 };
    const sorted = list.slice().sort((a, b) => a - b);
    const at = (q) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))];
    let sum = 0;
    for (const v of sorted) sum += v;
    return {
        median: at(0.5),
        p95: at(0.95),
        avg: sum / sorted.length,
        min: sorted[0],
        max: sorted[sorted.length - 1],
    };
}

export function summarize(samples, frames, errors) {
    const fetch = stat(samples && samples.fetch);
    const unpack = stat(samples && samples.unpack);
    const parse = stat(samples && samples.parse);
    const render = stat(samples && samples.render);
    const total = stat(samples && samples.total);
    return {
        fetch,
        unpack,
        parse,
        render,
        total,
        loadMs: unpack.median + parse.median,
        renderFps: render.median > 0 ? Math.min(FPS_MAX, frameRate(1, render.median)) : 0,
        frames: Number(frames) || 0,
        errors: Number(errors) || 0,
    };
}

function totalOf(row) {
    const direct = Number(row && row.totalMs);
    if (Number.isFinite(direct)) return direct;
    const parts = ['unpackMs', 'parseMs', 'renderMs'].map((key) => Number(row && row[key]));
    return parts.reduce((sum, value) => sum + (Number.isFinite(value) ? value : 0), 0);
}

export function formatMs(value) {
    const v = Number(value);
    if (!Number.isFinite(v)) return '—';
    return v < 10 ? v.toFixed(2) + ' ms' : v.toFixed(1) + ' ms';
}

export function formatFps(value) {
    const v = Number(value);
    return Number.isFinite(v) && v > 0 ? String(Math.round(v)) : '—';
}

export function nextFrame() {
    return new Promise((resolve) => setTimeout(resolve, 0));
}

export function createPageMeter(now = () => performance.now()) {
    let raf = 0;
    let frames = 0;
    let last = 0;
    let startedAt = 0;

    const tick = (time) => {
        raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(tick) : 0;
        if (last > 0 && time > last) frames += 1;
        last = time;
    };

    return {
        start() {
            if (raf) return;
            frames = 0;
            last = 0;
            startedAt = now();
            if (typeof requestAnimationFrame === 'function') raf = requestAnimationFrame(tick);
        },
        stop() {
            if (raf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(raf);
            raf = 0;
            return frameRate(frames, now() - startedAt);
        },
    };
}

export async function runBackend({
    driver,
    files,
    px,
    frameCount,
    sampleRenders = SAMPLE_RENDERS,
    warmupRenders = WARMUP_RENDERS,
    phaseRepeats = PHASE_REPEATS,
    start = 0,
    end = null,
    readFixture = loadFixtureTimed,
    yieldNow = nextFrame,
    now = () => performance.now(),
    onProgress,
    onCheckpoint,
    shouldStop,
    signal = null,
    resume = null,
    withSummary = true,
    reuseRows = false,
}) {
    const saved = resume && Array.isArray(resume.perFile) ? resume : null;
    const count = Array.isArray(files) ? files.length : 0;
    const perFile = saved ? (reuseRows ? saved.perFile : saved.perFile.slice()) : [];
    const savedDone = saved
        ? Math.min(Math.max(0, Math.floor(Number(saved.done) || 0)), count)
        : 0;
    const first = Math.max(savedDone, Math.min(Math.max(0, Math.floor(start)), count));
    const last = Math.min(count, end === null ? count : Math.max(0, Math.floor(end)));
    let errors = saved ? Math.max(0, Math.floor(Number(saved.errors) || 0)) : 0;
    const framesPerFile = Math.max(1, Math.floor(Number(frameCount) || 1));
    const repeats = Math.max(1, Math.floor(Number(phaseRepeats) || 1));
    const out = new Uint8Array(px * px * 4);
    let processed = 0;
    let done = first;
    let lastReport = 0;

    for (let index = first; index < last; index++) {
        const item = files[index];
        if (shouldStop && shouldStop()) break;
        try {
            const loaded = await readFixture(item, now, signal, repeats);
            if (signal && signal.aborted) break;
            const parseStart = now();
            const renderer = driver.create(loaded.json, px);
            const parseSamples = [now() - parseStart];
            for (let repeat = 1; repeat < repeats; repeat++) {
                const tryStart = now();
                let extra = null;
                try {
                    extra = driver.create(loaded.json, px);
                } catch {
                    break;
                } finally {
                    extra?.free?.();
                }
                parseSamples.push(now() - tryStart);
            }
            const parseMs = medianOf(parseSamples);
            const wanted = Math.max(1, Math.min(framesPerFile, renderer.frames || 1));
            const renders = Math.max(wanted, Math.max(1, Math.floor(Number(sampleRenders) || SAMPLE_RENDERS)));
            const warmups = Math.max(0, Math.floor(Number(warmupRenders) || 0));
            for (let i = 0; i < warmups; i++) renderer.render(0, out);
            const start = now();
            for (let i = 0; i < renders; i++) renderer.render(i % wanted, out);
            const renderMs = (now() - start) / renders;
            const alpha = alphaStats(out);
            const unpackMs = loaded.unpackMs || 0;
            renderer.free?.();
            perFile.push({
                file: item.file,
                pack: item.pack,
                fetchMs: loaded.fetchMs || 0,
                unpackMs,
                parseMs,
                renderMs,
                alphaSum: alpha.sum,
                opaquePx: alpha.opaque,
                paintedPx: alpha.nonzero,
                totalMs: unpackMs + parseMs + renderMs,
                frames: wanted,
            });
        } catch {
            if (signal && signal.aborted) break;
            errors += 1;
        }
        processed += 1;
        done = index + 1;
        const time = now();
        if (onProgress && (time - lastReport >= 200 || done === count)) {
            lastReport = time;
            onProgress(done, count);
            if (onCheckpoint) onCheckpoint({ done, errors, perFile });
        }
        if (processed % 8 === 0) await yieldNow();
    }

    if (onProgress && count > 0) onProgress(done, count);
    if (onCheckpoint) onCheckpoint({ done, errors, perFile });

    if (withSummary === false && !(signal && signal.aborted)) {
        return { summary: null, perFile, perPack: [], done, errors };
    }

    const samples = {
        fetch: perFile.map((row) => Number(row.fetchMs) || 0),
        unpack: perFile.map((row) => Number(row.unpackMs) || 0),
        parse: perFile.map((row) => Number(row.parseMs) || 0),
        render: perFile.map((row) => Number(row.renderMs) || 0),
        total: perFile.map((row) => totalOf(row)),
    };
    const frames = perFile.reduce((sum, row) => sum + (Number(row.frames) || 0), 0);
    const groups = new Map();
    for (const row of perFile) {
        let group = groups.get(row.pack);
        if (!group) {
            group = { pack: row.pack, files: 0, unpack: [], parse: [], render: [], total: [] };
            groups.set(row.pack, group);
        }
        group.files += 1;
        group.unpack.push(Number(row.unpackMs) || 0);
        group.parse.push(Number(row.parseMs) || 0);
        group.render.push(Number(row.renderMs) || 0);
        group.total.push(totalOf(row));
    }
    const perPack = [];
    for (const group of groups.values()) {
        perPack.push({
            pack: group.pack,
            files: group.files,
            unpack: stat(group.unpack),
            parse: stat(group.parse),
            render: stat(group.render),
            total: stat(group.total),
        });
    }
    perPack.sort((a, b) => b.total.median - a.total.median || (a.pack < b.pack ? -1 : 1));
    return { summary: summarize(samples, frames, errors), perFile, perPack, done };
}

export function alphaStats(bytes) {
    const b = bytes || [];
    let sum = 0;
    let opaque = 0;
    let nonzero = 0;
    for (let i = 3; i < b.length; i += 4) {
        const a = b[i];
        sum += a;
        if (a !== 0) {
            nonzero += 1;
            if (a === 255) opaque += 1;
        }
    }
    return { sum, opaque, nonzero };
}

export function engineFileCost(row) {
    const source = row && typeof row === 'object' ? row : {};
    const parse = Number(source.parseMs);
    const render = Number(source.renderMs);
    if (Number.isFinite(parse) && Number.isFinite(render)) return parse + render;
    if (Number.isFinite(render)) return render;
    const total = Number(source.totalMs);
    return Number.isFinite(total) ? total : 0;
}

export function renderFileCost(row) {
    const source = row && typeof row === 'object' ? row : {};
    const render = Number(source.renderMs);
    if (Number.isFinite(render)) return render;
    const total = Number(source.totalMs);
    return Number.isFinite(total) ? total : 0;
}

export function metricFileCost(row, metrics) {
    const source = row && typeof row === 'object' ? row : {};
    const list = Array.isArray(metrics) && metrics.length ? metrics : METRICS;
    let sum = 0;
    for (const metric of list) {
        if (metric === 'load') sum += (Number(source.fetchMs) || 0) + (Number(source.unpackMs) || 0);
        else if (metric === 'parse') sum += Number(source.parseMs) || 0;
        else if (metric === 'render') sum += Number(source.renderMs) || 0;
    }
    return sum;
}

export function metricMedian(summary, metrics) {
    const source = summary && typeof summary === 'object' ? summary : {};
    const list = Array.isArray(metrics) && metrics.length ? metrics : METRICS;
    let sum = 0;
    for (const metric of list) {
        if (metric === 'load') {
            sum += (Number(source.fetch && source.fetch.median) || 0)
                + (Number(source.unpack && source.unpack.median) || 0);
        } else if (metric === 'parse') {
            sum += Number(source.parse && source.parse.median) || 0;
        } else if (metric === 'render') {
            sum += Number(source.render && source.render.median) || 0;
        }
    }
    return sum;
}

export function countWins(perFileA, perFileB, costOf = engineFileCost) {
    const byFile = new Map(perFileB.map((row) => [row.file, costOf(row)]));
    let wins = 0;
    let losses = 0;
    for (const row of perFileA) {
        const other = byFile.get(row.file);
        const mine = costOf(row);
        if (!Number.isFinite(other) || !Number.isFinite(mine)) continue;
        if (mine < other) wins += 1;
        else if (mine > other) losses += 1;
    }
    return { wins, losses };
}
