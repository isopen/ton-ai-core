
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const AGENT = join(HERE, '..');
const BIN = join(AGENT, '..', '..', 'node_modules', '.bin', 'tgcloud');
const CONTEXT = JSON.stringify({
    cli: true,
    initData: { user: { id: 0, first_name: 'bench-cli' } },
});

function fail() {
    throw new Error('invalid tgcloud result');
}

export function describeFailure(code, stdout, stderr) {
    const strip = (value) => String(value || '').replace(/\x1b\[[0-9;]*m/g, '');
    const cleanLines = (value) => strip(value).split('\n').map((line) => line.trim()).filter(Boolean);
    const out = cleanLines(stdout);
    const err = cleanLines(stderr).filter((line) => line !== 'Running...' && line !== '- Running...');
    const detail = out.findLast((line) => line.startsWith('✗') || /^(Error|TypeError|ReferenceError)/.test(line))
        || err.at(-1) || out.at(-1) || '';
    return 'tgcloud run failed (' + code + '): ' + detail.slice(0, 300);
}

function decodeLiteral(text) {
    let i = 0;
    const ws = () => { while (i < text.length && /\s/.test(text[i])) i++; };

    function readString() {
        const quote = text[i++];
        if (quote !== '"' && quote !== "'") fail();
        let out = '';
        while (i < text.length) {
            const ch = text[i++];
            if (ch === quote) return out;
            if (ch !== '\\') { out += ch; continue; }
            const esc = text[i++];
            if (esc === undefined) fail();
            if (esc === 'n') out += '\n';
            else if (esc === 'r') out += '\r';
            else if (esc === 't') out += '\t';
            else if (esc === 'b') out += '\b';
            else if (esc === 'f') out += '\f';
            else if (esc === 'u') {
                const hex = text.slice(i, i + 4);
                if (!/^[0-9a-fA-F]{4}$/.test(hex)) fail();
                out += String.fromCharCode(parseInt(hex, 16));
                i += 4;
            } else out += esc;
        }
        return fail();
    }

    function readKey() {
        ws();
        if (text[i] === '"' || text[i] === "'") return readString();
        const start = i;
        while (i < text.length && /[A-Za-z0-9_$]/.test(text[i])) i++;
        if (i === start) fail();
        return text.slice(start, i);
    }

    function readValue() {
        ws();
        const ch = text[i];
        if (ch === '"' || ch === "'") return readString();
        if (ch === '{') {
            i++;
            const value = {};
            ws();
            if (text[i] === '}') { i++; return value; }
            while (i < text.length) {
                const key = readKey();
                ws();
                if (text[i] !== ':') fail();
                i++;
                value[key] = readValue();
                ws();
                if (text[i] === ',') {
                    i++;
                    ws();
                    if (text[i] === '}') { i++; return value; }
                    continue;
                }
                if (text[i] === '}') { i++; return value; }
                fail();
            }
            return fail();
        }
        if (ch === '[') {
            i++;
            const value = [];
            ws();
            if (text[i] === ']') { i++; return value; }
            while (i < text.length) {
                value.push(readValue());
                ws();
                if (text[i] === ',') {
                    i++;
                    ws();
                    if (text[i] === ']') { i++; return value; }
                    continue;
                }
                if (text[i] === ']') { i++; return value; }
                fail();
            }
            return fail();
        }
        const match = text.slice(i).match(/^(true|false|null|-?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/);
        if (!match) fail();
        i += match[0].length;
        if (match[0] === 'true') return true;
        if (match[0] === 'false') return false;
        if (match[0] === 'null') return null;
        return Number(match[0]);
    }

    ws();
    const value = readValue();
    ws();
    if (i !== text.length) fail();
    return value;
}

export function parseResult(output) {
    const lines = String(output).replace(/\x1b\[[0-9;]*m/g, '')
        .split('\n').map((line) => line.trim()).filter(Boolean);
    for (let i = lines.length - 1; i >= 0; i--) {
        if (!lines[i].startsWith('< ')) continue;
        const json = lines[i].slice(2)
            .replace(/\s+\d+(?:\.\d+)?(?:ms|s|µs)$/, '').trim();
        try {
            return JSON.parse(json);
        } catch {
            return decodeLiteral(json);
        }
    }
    throw new Error('tgcloud run returned no result: ' + lines.slice(-2).join(' ').slice(0, 200));
}

export function retryAfterMs(error) {
    const match = /retry after (\d+)/i.exec(String(error && error.message ? error.message : error || ''));
    if (!match) return 0;
    return Math.min(Math.max(Number(match[1]), 1), 30) * 1000;
}

export function retryDelayMs(error, random = Math.random) {
    const base = retryAfterMs(error);
    return base ? base + Math.floor(Number(random()) * 3000) : 0;
}

function invoke(payload, attempt = 0, timeoutMs = 25000, signal = null) {
    return new Promise((resolve, reject) => {
        if (signal && signal.aborted) {
            reject(new Error('cancelled'));
            return;
        }
        const child = spawn(process.execPath, [
            BIN, '--no-pager', 'run', 'endpoints/benchRegistry',
            JSON.stringify(payload), '--ctx', CONTEXT,
        ], {
            cwd: AGENT,
            stdio: ['ignore', 'pipe', 'pipe'],
            env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1' },
        });
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', (chunk) => { stdout += chunk.toString(); });
        child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
        const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
        const abort = () => child.kill('SIGKILL');
        if (signal && signal.addEventListener) signal.addEventListener('abort', abort, { once: true });
        child.once('error', (e) => {
            clearTimeout(timer);
            reject(e);
        });
        child.once('close', (code) => {
            clearTimeout(timer);
            if (signal && signal.removeEventListener) signal.removeEventListener('abort', abort);
            if (code !== 0) {
                const error = new Error(describeFailure(code, stdout, stderr));
                const wait = retryDelayMs(error);
                if (wait && attempt + 1 < 4) {
                    setTimeout(() => { invoke(payload, attempt + 1, timeoutMs, signal).then(resolve, reject); }, wait);
                    return;
                }
                reject(error);
                return;
            }
            try {
                resolve(parseResult(stdout));
            } catch (e) {
                reject(e);
            }
        });
    });
}

export function createCliRegistry() {
    let queue = Promise.resolve();
    let statusQueue = Promise.resolve();
    let pendingHeartbeat = null;
    let pendingStatus = null;
    let sealed = false;
    const active = new Set();
    const call = (payload, priority = false) => {
        if (sealed && !priority) return Promise.resolve(null);
        const controller = typeof AbortController === 'undefined' ? null : new AbortController();
        const entry = { controller, priority };
        if (controller) active.add(entry);
        const release = () => { if (controller) active.delete(entry); };
        if (priority) {
            return invoke(payload, 0, 25000, controller ? controller.signal : null).finally(release);
        }
        const next = queue.then(() => invoke(payload, 0, 25000, controller ? controller.signal : null));
        queue = next.catch(() => {});
        return next.finally(release);
    };
    const seal = () => {
        sealed = true;
        for (const entry of active) {
            if (!entry.priority && entry.controller) entry.controller.abort();
        }
    };
    const callStatus = (input) => {
        if (sealed) return Promise.resolve({});
        const id = typeof input === 'string' ? input : input && input.id;
        if (!id) return Promise.resolve({});
        if (pendingStatus) return pendingStatus;
        const next = statusQueue.then(() => invoke({ action: 'status', id }, 0, 8000));
        statusQueue = next.catch(() => {});
        pendingStatus = next.finally(() => { pendingStatus = null; });
        return pendingStatus;
    };
    return {
        source: 'cli',
        start: (run) => call({ action: 'start', ...run }),
        progress: (run) => call({ action: 'progress', ...run }),
        heartbeat: (run) => {
            if (sealed) return Promise.resolve(null);
            if (pendingHeartbeat) return pendingHeartbeat;
            const payload = {
                action: 'heartbeat',
                id: typeof run === 'string' ? run : run && run.id,
            };
            pendingHeartbeat = call(payload).finally(() => { pendingHeartbeat = null; });
            return pendingHeartbeat;
        },
        status: async (id) => (await callStatus(id)) || {},
        finish: (run) => call({ action: 'finish', ...run }, true),
        seal,
        list: async () => {
            const result = await call({ action: 'list' });
            return result && Array.isArray(result.rows) ? result.rows : [];
        },
        cancel: (id) => call({ action: 'cancel', id }),
        clear: (options) => call({ action: 'clear', ...(options || {}) }),
    };
}
