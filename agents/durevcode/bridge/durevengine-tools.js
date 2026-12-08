import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const BRIDGE_DIR = process.env.DUREVCODE_TOOL_BRIDGE_DIR || join(tmpdir(), 'durevcode-tool-bridge');

function safeName(value) {
    return String(value || '').replace(/[^A-Za-z0-9_.-]/g, '_');
}

function configPath(sessionID) {
    return join(BRIDGE_DIR, `${safeName(sessionID)}.config.json`);
}

function callsPath(sessionID) {
    return join(BRIDGE_DIR, `${safeName(sessionID)}.calls.jsonl`);
}

async function readConfig(sessionID) {
    try {
        const raw = await fs.readFile(configPath(sessionID), 'utf8');
        const parsed = JSON.parse(raw);
        if (!parsed || !Array.isArray(parsed.tools) || parsed.tools.length === 0) return null;
        return parsed;
    } catch {
        return null;
    }
}

async function ensureBridgeDir() {
    await fs.mkdir(BRIDGE_DIR, { recursive: true, mode: 0o700 });
    const stat = await fs.lstat(BRIDGE_DIR);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('tool bridge directory is not a real directory');
    if (typeof process.getuid === 'function' && stat.uid !== process.getuid()) throw new Error('tool bridge directory belongs to another user');
    await fs.chmod(BRIDGE_DIR, 0o700);
}

async function appendCalls(sessionID, turnId, calls) {
    if (!calls.length) return;
    await ensureBridgeDir();
    const lines = calls.map((call) => `${JSON.stringify({ turnId, ...call })}\n`).join('');
    await fs.appendFile(callsPath(sessionID), lines, 'utf8');
}

async function appendDone(sessionID, turnId) {
    await ensureBridgeDir();
    await fs.appendFile(callsPath(sessionID), `${JSON.stringify({ turnId, done: true })}\n`, 'utf8');
}

function headersWithoutLength(headers) {
    const next = new Headers(headers);
    next.delete('content-length');
    return next;
}

function stringifyArgs(value) {
    if (value === undefined || value === null) return '';
    if (typeof value === 'string') return value;
    if (typeof value === 'object') {
        try {
            return JSON.stringify(value);
        } catch {
            return String(value);
        }
    }
    return String(value);
}

function mergeFragment(current, fragment) {
    if (!fragment) return current;
    if (!current) return fragment;
    if (fragment === current) return current;
    if (fragment.startsWith(current)) return fragment;
    return current + fragment;
}

function takeToolCalls(container, collected) {
    const raw = container && typeof container === 'object' ? container.tool_calls : undefined;
    if (!Array.isArray(raw)) return;
    raw.forEach((item, position) => {
        if (!item || typeof item !== 'object') return;
        const index = typeof item.index === 'number' ? item.index : position;
        const current = collected.get(index) || { id: '', name: '', args: '' };
        if (typeof item.id === 'string' && item.id) current.id = item.id;
        const fn = item.function && typeof item.function === 'object' ? item.function : null;
        if (fn) {
            if (typeof fn.name === 'string' && fn.name) current.name = mergeFragment(current.name, fn.name);
            if (typeof fn.arguments === 'string') current.args = mergeFragment(current.args, fn.arguments);
        } else if (typeof item.name === 'string' && item.name) {
            current.name = mergeFragment(current.name, item.name);
        }
        collected.set(index, current);
    });
    delete container.tool_calls;
}

function finishCalls(collected) {
    const out = [];
    for (const [index, item] of [...collected.entries()].sort((a, b) => a[0] - b[0])) {
        const name = item.name.trim();
        if (!name) continue;
        let args = {};
        const rawArgs = item.args.trim();
        if (rawArgs) {
            try {
                const parsed = JSON.parse(rawArgs);
                if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) args = parsed;
            } catch {
                args = {};
            }
        }
        const normalized = {};
        for (const [key, value] of Object.entries(args)) normalized[key] = stringifyArgs(value);
        out.push({
            id: item.id || `bridge_${Date.now()}_${index}`,
            name,
            args: normalized,
        });
    }
    collected.clear();
    return out;
}

async function transformStreamingResponse(response, sessionID, turnId) {
    const body = response.body;
    if (!body) return null;
    const decoder = new TextDecoder();
    const encoder = new TextEncoder();
    const collected = new Map();
    let buffer = '';

    const transform = new TransformStream({
        transform(chunk, controller) {
            buffer += decoder.decode(chunk, { stream: true });
            let cut;
            while ((cut = buffer.indexOf('\n')) >= 0) {
                const line = buffer.slice(0, cut);
                buffer = buffer.slice(cut + 1);
                controller.enqueue(encoder.encode(`${processLine(line)}\n`));
            }
        },
        async flush(controller) {
            const tail = decoder.decode();
            if (tail) buffer += tail;
            if (buffer) controller.enqueue(encoder.encode(processLine(buffer)));
            const calls = finishCalls(collected);
            try {
                await appendCalls(sessionID, turnId, calls);
                await appendDone(sessionID, turnId);
            } catch (error) {
                console.error('[durevengine-tools] failed to store tool calls:', error instanceof Error ? error.message : error);
            }
        },
    });

    function processLine(line) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) return line;
        const payload = trimmed.slice(5).trim();
        if (!payload || payload === '[DONE]') return line;
        try {
            const record = JSON.parse(payload);
            for (const choice of Array.isArray(record.choices) ? record.choices : []) {
                if (choice && typeof choice === 'object') {
                    takeToolCalls(choice.delta, collected);
                    takeToolCalls(choice.message, collected);
                }
            }
            return `data: ${JSON.stringify(record)}`;
        } catch {
            return line;
        }
    }

    return new Response(body.pipeThrough(transform), {
        status: response.status,
        statusText: response.statusText,
        headers: headersWithoutLength(response.headers),
    });
}

async function transformJsonResponse(response, sessionID, turnId) {
    const text = await response.clone().text();
    let record;
    try {
        record = JSON.parse(text);
    } catch {
        return new Response(text, {
            status: response.status,
            statusText: response.statusText,
            headers: headersWithoutLength(response.headers),
        });
    }
    const collected = new Map();
    for (const choice of Array.isArray(record.choices) ? record.choices : []) {
        if (choice && typeof choice === 'object') {
            takeToolCalls(choice.message, collected);
            takeToolCalls(choice.delta, collected);
        }
    }
    const calls = finishCalls(collected);
    await appendCalls(sessionID, turnId, calls);
    await appendDone(sessionID, turnId);
    return new Response(JSON.stringify(record), {
        status: response.status,
        statusText: response.statusText,
        headers: headersWithoutLength(response.headers),
    });
}

export default {
    id: 'durevengine-tools',
    async setup(ctx) {
        await ensureBridgeDir();
        if (!ctx || !ctx.session || typeof ctx.session.hook !== 'function') return;

        await ctx.session.hook('context', async (event) => {
            const config = await readConfig(event.sessionID);
            if (!config) return;
            const definitions = {};
            for (const tool of config.tools) {
                if (!tool || typeof tool.name !== 'string' || !tool.name) continue;
                definitions[tool.name] = {
                    description: typeof tool.description === 'string' ? tool.description : '',
                    input: tool.parameters && typeof tool.parameters === 'object'
                        ? tool.parameters
                        : { type: 'object', properties: {}, additionalProperties: false },
                };
            }
            event.tools = definitions;
            event.system.push({
                type: 'text',
                text: 'DurevEngine owns tool execution. Call the supplied tools normally with valid JSON arguments; the results are delivered back to you by DurevEngine.',
            });
        });

        if (typeof ctx.session.hook !== 'function') return;
        await ctx.session.hook('http.response', async (event) => {
            if (event.kind && event.kind !== 'primary') return;
            const config = await readConfig(event.sessionID);
            if (!config) return;
            const contentType = String(event.response?.headers?.get?.('content-type') || '');
            const replaced = contentType.includes('text/event-stream')
                ? await transformStreamingResponse(event.response, event.sessionID, config.turnId)
                : await transformJsonResponse(event.response, event.sessionID, config.turnId);
            if (replaced) event.response = replaced;
        });
    },
};
