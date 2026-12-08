import { createLocalRegistry } from './bench-registry-local.js';

const ENDPOINT = 'benchRegistry';

function webApp() {
    if (typeof window === 'undefined' || !window.Telegram || !window.Telegram.WebApp) return null;
    return window.Telegram.WebApp;
}

function bridge() {
    const tg = webApp();
    return tg && tg.Serverless && typeof tg.Serverless.call === 'function' ? tg : null;
}

function initDataAvailable() {
    const tg = webApp();
    return Boolean(tg && typeof tg.initData === 'string' && tg.initData.length > 0);
}

export function registryMode() {
    return initDataAvailable() && bridge() ? 'cloud' : 'local';
}

export function registryAvailable() {
    try {
        return typeof localStorage !== 'undefined' || registryMode() === 'cloud';
    } catch {
        return registryMode() === 'cloud';
    }
}

function registryBody(action, payload, source) {
    const data = payload && typeof payload === 'object' ? payload : { id: payload };
    return { ...data, action, source };
}

export function callRegistry(action, payload = {}) {
    const tg = bridge();
    if (!tg || !initDataAvailable()) return Promise.reject(new Error('Mini App init data unavailable'));
    return new Promise((resolve, reject) => {
        try {
            tg.Serverless.call(ENDPOINT, registryBody(action, payload, 'ui'), (err, result) => {
                if (err) {
                    const e = new Error(err.message || err.type || 'registry call failed');
                    e.type = err.type;
                    e.parameters = err.parameters;
                    reject(e);
                } else {
                    resolve(result);
                }
            });
        } catch (e) {
            reject(e);
        }
    });
}

function stamp(value) {
    if (value instanceof Date) return value.getTime();
    const numeric = Number(value);
    if (Number.isFinite(numeric) && numeric > 0) return numeric;
    const parsed = Date.parse(String(value || ''));
    return Number.isFinite(parsed) ? parsed : 0;
}

function sorted(rows) {
    return rows.slice()
        .sort((a, b) => stamp(b.updatedAt) - stamp(a.updatedAt))
        .slice(0, 80);
}

function pickNewer(cloudRow, localRow) {
    if (!cloudRow) return localRow;
    if (!localRow) return cloudRow;
    return stamp(localRow.updatedAt) > stamp(cloudRow.updatedAt) ? localRow : cloudRow;
}

export function createBrowserRegistry(options = {}) {
    const source = options.source === 'cli' ? 'cli' : 'ui';
    const injectedCall = typeof options.call === 'function' ? options.call : null;
    const local = createLocalRegistry(source);
    const errors = [];
    const noteError = (action, e) => {
        if (errors.length < 10) errors.push(action + ': ' + (e && e.message ? e.message : String(e)));
    };
    const cloudReady = () => Boolean(injectedCall) || (initDataAvailable() && Boolean(bridge()));
    const cloud = (action, payload) => {
        if (injectedCall) {
            return Promise.resolve().then(() => injectedCall(registryBody(action, payload, source))).then((result) => {
                if (result && result.ok === false) {
                    throw new Error(result.error || result.message || 'CLI registry call failed');
                }
                return result;
            });
        }
        if (!cloudReady()) return Promise.reject(new Error('cloud registry unavailable'));
        return callRegistry(action, payload);
    };
    const bestEffort = (action, payload) => cloud(action, payload).catch((e) => {
        noteError(action, e);
        return null;
    });
    const inFlight = new Set();
    const pending = new Map();
    const coalesceCloud = (lane, action, payload) => {
        if (!cloudReady()) return Promise.reject(new Error('cloud registry unavailable'));
        pending.set(lane, { action, payload });
        if (inFlight.has(lane)) return Promise.resolve(null);
        inFlight.add(lane);
        const pump = async () => {
            let last = null;
            while (pending.has(lane)) {
                const next = pending.get(lane);
                pending.delete(lane);
                try {
                    last = await cloud(next.action, next.payload);
                } catch (e) {
                    noteError(next.action, e);
                    last = null;
                }
            }
            inFlight.delete(lane);
            return last;
        };
        return pump();
    };
    const required = async (action, payload) => {
        if (!cloudReady()) return null;
        try {
            return await cloud(action, payload);
        } catch (e) {
            noteError(action, e);
            throw e;
        }
    };

    return {
        source,
        errors,
        drainErrors() {
            return errors.splice(0, errors.length);
        },
        async start(run) {
            const result = await local.start(run);
            await bestEffort('start', run);
            return result;
        },
        async progress(run) {
            const cloudResult = await coalesceCloud('progress', 'progress', run)
                .catch((e) => { noteError('progress', e); return null; });
            const result = await local.progress(run);
            if (cloudResult && cloudResult.stale) return { ...result, stale: true };
            return result;
        },
        async heartbeat(run) {
            const id = String((run && run.id) || '');
            if (!id) return null;
            return coalesceCloud('progress', 'heartbeat', { id })
                .catch((e) => { noteError('heartbeat', e); return null; });
        },
        async resume(run) {
            const result = await local.resume(run);
            await bestEffort('resume', run);
            return result;
        },
        async status(id) {
            const localRow = await local.status(id);
            if (cloudReady()) {
                try {
                    const remote = await cloud('status', { id });
                    if (remote && remote.state) {
                        if (remote.cancelRequested || remote.state === 'cancelled' || remote.state === 'error') return remote;
                        if (localRow && localRow.cancelRequested) return localRow;
                        return remote;
                    }
                } catch (e) {
                    noteError('status', e);
                }
            }
            return localRow;
        },
        async finish(run) {
            const result = await local.finish(run);
            const cloudResult = await bestEffort('finish', run);
            if (cloudResult && cloudResult.stale) return { ...result, stale: true };
            return result;
        },
        async list() {
            const localRows = await local.list();
            const result = await required('list', {});
            if (!result) return sorted(localRows);
            const cloudRows = result && Array.isArray(result.rows) ? result.rows : [];
            const byId = new Map(cloudRows.map((row) => [row.id, row]));
            for (const row of localRows) {
                byId.set(row.id, pickNewer(byId.get(row.id), row));
            }
            return sorted([...byId.values()]);
        },
        async detail(id) {
            const localDetail = await local.detail(id);
            if (!cloudReady()) return localDetail;
            try {
                const remote = await cloud('detail', { id });
                return (remote && remote.detail) || localDetail;
            } catch (e) {
                noteError('detail', e);
                return localDetail;
            }
        },
        async cancel(id) {
            await required('cancel', { id });
            return local.cancel(id);
        },
        async clear(options) {
            await required('clear', options || {});
            return local.clear(options);
        },
    };
}
