import { BUILD } from './fixtures/manifest.js';
import { gunzipSync } from './vendor/fflate/fflate.js';

const SHARD_CACHE_MAX = 16;
const DECODED_CACHE_MAX = 256;
const shardCache = new Map();
const decodedCache = new Map();

export function clearShardCache() {
    shardCache.clear();
    decodedCache.clear();
}

const SHARD_FETCH_TIMEOUT_MS = 20000;

export function loadShard(name, signal = null) {
    let pending = shardCache.get(name);
    if (!pending) {
        const timerController = typeof AbortController === 'undefined' ? null : new AbortController();
        const timer = timerController ? setTimeout(() => timerController.abort(), SHARD_FETCH_TIMEOUT_MS) : null;
        const onAbort = () => timerController && timerController.abort();
        if (signal) {
            if (signal.aborted) onAbort();
            else if (signal.addEventListener) signal.addEventListener('abort', onAbort, { once: true });
        }
        pending = fetch(new URL('./fixtures/data/' + name + '?v=' + BUILD, import.meta.url), {
            cache: 'force-cache',
            signal: timerController ? timerController.signal : undefined,
        }).then(async (res) => {
            if (!res.ok) throw new Error('HTTP ' + res.status);
            return new Uint8Array(await res.arrayBuffer());
        }).finally(() => {
            if (timer) clearTimeout(timer);
            if (signal && signal.removeEventListener) signal.removeEventListener('abort', onAbort);
        });
        pending.catch(() => shardCache.delete(name));
        shardCache.set(name, pending);
        if (shardCache.size > SHARD_CACHE_MAX) {
            const oldest = shardCache.keys().next().value;
            shardCache.delete(oldest);
        }
    }
    return pending;
}

export function decodeFixture(buf) {
    if (buf.length > 2 && buf[0] === 0x1f && buf[1] === 0x8b) {
        return new TextDecoder().decode(gunzipSync(buf));
    }
    return new TextDecoder().decode(buf);
}

export async function loadFixture(item) {
    const shard = await loadShard(item.shard);
    return decodeFixture(shard.subarray(item.offset, item.offset + item.size));
}

export async function loadFixtureTimed(item, now = () => performance.now(), signal = null, repeats = 1) {
    const key = item.shard + '\u0000' + item.offset + '\u0000' + item.size;
    const shared = decodedCache.get(key);
    if (shared) return { ...shared };
    const fetchStart = now();
    const shard = await loadShard(item.shard, signal);
    const fetchMs = now() - fetchStart;
    const count = Math.max(1, Math.floor(Number(repeats) || 1));
    const slice = shard.subarray(item.offset, item.offset + item.size);
    const samples = [];
    let json = '';
    for (let i = 0; i < count; i++) {
        const start = now();
        json = decodeFixture(slice);
        samples.push(now() - start);
    }
    const sorted = samples.slice().sort((a, b) => a - b);
    const result = { json, fetchMs, unpackMs: sorted[Math.floor(sorted.length / 2)] };
    decodedCache.set(key, result);
    if (decodedCache.size > DECODED_CACHE_MAX) {
        decodedCache.delete(decodedCache.keys().next().value);
    }
    return { ...result };
}
