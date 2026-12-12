import {
    compositionMatrix, dasher, layerCombinedMatrix, layerVisible, matScaleOf, renderFrame, resolveProp,
    toNumber, transformCmds, walkShapeGroup,
} from './renderer.js';
import type { Mat3, PaintRec, PathCmd, WalkState } from './renderer.js';
import { LayerType, MaskMode } from './types.js';
import type { ParsedAnimation, ParsedLayer, ParsedShape } from './types.js';

const FLATTEN_TOLERANCE = 0.25;
const MAX_FLATTEN_DEPTH = 16;

const VERTEX_SOURCE = `#version 300 es
layout(location = 0) in vec2 a_pos;
uniform vec2 u_viewport;
void main() {
    vec2 p = a_pos / u_viewport * 2.0 - 1.0;
    gl_Position = vec4(p.x, -p.y, 0.0, 1.0);
}`;

const FILL_FRAGMENT_SOURCE = `#version 300 es
precision mediump float;
uniform vec4 u_color;
out vec4 o_color;
void main() {
    o_color = u_color;
}`;

const BATCH_VERTEX_SOURCE = `#version 300 es
layout(location = 0) in vec2 a_pos;
layout(location = 1) in vec4 a_color;
uniform vec2 u_viewport;
out vec4 v_color;
void main() {
    vec2 p = a_pos / u_viewport * 2.0 - 1.0;
    gl_Position = vec4(p.x, -p.y, 0.0, 1.0);
    v_color = a_color;
}`;

const BATCH_FRAGMENT_SOURCE = `#version 300 es
precision mediump float;
in vec4 v_color;
out vec4 o_color;
void main() {
    o_color = v_color;
}`;

const TEXTURE_FRAGMENT_SOURCE = `#version 300 es
precision mediump float;
uniform sampler2D u_texture;
uniform highp vec2 u_viewport;
out vec4 o_color;
void main() {
    vec2 uv = vec2(gl_FragCoord.x / u_viewport.x, 1.0 - gl_FragCoord.y / u_viewport.y);
    o_color = texture(u_texture, uv);
}`;

interface GlResolveTarget {
    msaaFbo: WebGLFramebuffer;
    msaaColor: WebGLRenderbuffer;
    msaaStencil: WebGLRenderbuffer;
    resolveFbo: WebGLFramebuffer;
    width: number;
    height: number;
}

interface GlState {
    gl: WebGL2RenderingContext;
    fillProgram: WebGLProgram;
    fillColor: WebGLUniformLocation | null;
    fillViewport: WebGLUniformLocation | null;
    textureProgram: WebGLProgram;
    textureSampler: WebGLUniformLocation | null;
    textureViewport: WebGLUniformLocation | null;
    batchProgram: WebGLProgram;
    batchViewport: WebGLUniformLocation | null;
    batchBuffer: WebGLBuffer;
    fanBuffer: WebGLBuffer;
    quadBuffer: WebGLBuffer;
    coverBuffer: WebGLBuffer;
    fallbackCanvas: HTMLCanvasElement | null;
    fallbackTexture: WebGLTexture | null;
    fallbackWidth: number;
    fallbackHeight: number;
    width: number;
    height: number;
    resolve: GlResolveTarget | null;
}

const glStates = new WeakMap<HTMLCanvasElement, GlState | null>();

const glRenderStats = {
    gpuFrames: 0, textureFallbackFrames: 0, canvasFallbackFrames: 0, gpuPaints: 0, contexts: 0, initError: '',
    gpuMs: 0, textureFallbackMs: 0, readbackMs: 0, textureCacheHits: 0, textureCacheMisses: 0,
};
let glRendererInfo = '';

export function getGlRendererInfo(): string {
    return glRendererInfo;
}
const glSupportReasons: Record<string, number> = {};

function markUnsupported(reason: string): boolean {
    glSupportReasons[reason] = (glSupportReasons[reason] || 0) + 1;
    return false;
}

export function getGlRenderStats(): typeof glRenderStats & { reasons: Record<string, number> } {
    return { ...glRenderStats, reasons: { ...glSupportReasons } };
}

function compileShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
    const shader = gl.createShader(type);
    if (!shader) throw new Error('GL shader allocation failed');
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        const log = gl.getShaderInfoLog(shader) || 'unknown';
        gl.deleteShader(shader);
        throw new Error('GL shader compile failed: ' + log);
    }
    return shader;
}

function createProgram(gl: WebGL2RenderingContext, vertexSource: string, fragmentSource: string): WebGLProgram {
    const vertex = compileShader(gl, gl.VERTEX_SHADER, vertexSource);
    const fragment = compileShader(gl, gl.FRAGMENT_SHADER, fragmentSource);
    const program = gl.createProgram();
    if (!program) throw new Error('GL program allocation failed');
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.linkProgram(program);
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        const log = gl.getProgramInfoLog(program) || 'unknown';
        gl.deleteProgram(program);
        throw new Error('GL program link failed: ' + log);
    }
    return program;
}

function createGlState(gl: WebGL2RenderingContext): GlState {
    const fillProgram = createProgram(gl, VERTEX_SOURCE, FILL_FRAGMENT_SOURCE);
    const batchProgram = createProgram(gl, BATCH_VERTEX_SOURCE, BATCH_FRAGMENT_SOURCE);
    const textureProgram = createProgram(gl, VERTEX_SOURCE, TEXTURE_FRAGMENT_SOURCE);
    const fanBuffer = gl.createBuffer();
    const quadBuffer = gl.createBuffer();
    const coverBuffer = gl.createBuffer();
    const batchBuffer = gl.createBuffer();
    if (!fanBuffer || !quadBuffer || !coverBuffer || !batchBuffer) throw new Error('GL buffer allocation failed');
    const fallbackTexture = gl.createTexture();
    if (!fallbackTexture) throw new Error('GL texture allocation failed');
    gl.bindTexture(gl.TEXTURE_2D, fallbackTexture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    return {
        gl,
        fillProgram,
        fillColor: gl.getUniformLocation(fillProgram, 'u_color'),
        fillViewport: gl.getUniformLocation(fillProgram, 'u_viewport'),
        textureProgram,
        textureSampler: gl.getUniformLocation(textureProgram, 'u_texture'),
        textureViewport: gl.getUniformLocation(textureProgram, 'u_viewport'),
        batchProgram,
        batchViewport: gl.getUniformLocation(batchProgram, 'u_viewport'),
        batchBuffer,
        fanBuffer,
        quadBuffer,
        coverBuffer,
        fallbackCanvas: null,
        fallbackTexture,
        fallbackWidth: 0,
        fallbackHeight: 0,
        width: 0,
        height: 0,
        resolve: null,
    };
}

function getGlState(canvas: HTMLCanvasElement): GlState | null {
    const known = glStates.get(canvas);
    if (known !== undefined) return known;
    let state: GlState | null = null;
    try {
        const gl = canvas.getContext('webgl2', {
            alpha: true,
            antialias: true,
            depth: false,
            stencil: true,
            premultipliedAlpha: true,
            preserveDrawingBuffer: true,
        }) as WebGL2RenderingContext | null;
        if (gl) {
            state = createGlState(gl);
            glRenderStats.contexts++;
            const debugInfo = gl.getExtension('WEBGL_debug_renderer_info');
            glRendererInfo = debugInfo
                ? String(gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL))
                : String(gl.getParameter(gl.RENDERER));
        } else if (!glRenderStats.initError) {
            glRenderStats.initError = 'webgl2 context unavailable';
        }
    } catch (e) {
        state = null;
        if (!glRenderStats.initError) glRenderStats.initError = e instanceof Error ? e.message : String(e);
    }
    glStates.set(canvas, state);
    return state;
}

function ensureResolveTarget(state: GlState, width: number, height: number): GlResolveTarget | null {
    const gl = state.gl;
    if (state.resolve && state.resolve.width === width && state.resolve.height === height) return state.resolve;
    if (state.resolve) {
        gl.deleteFramebuffer(state.resolve.msaaFbo);
        gl.deleteRenderbuffer(state.resolve.msaaColor);
        gl.deleteRenderbuffer(state.resolve.msaaStencil);
        gl.deleteFramebuffer(state.resolve.resolveFbo);
        state.resolve = null;
    }
    const maxSamplesFor = (format: number): number => {
        try {
            const values = gl.getInternalformatParameter(gl.RENDERBUFFER, format, gl.SAMPLES);
            return values && values.length ? Math.max(...values) : 0;
        } catch {
            return 0;
        }
    };
    const samples = Math.min(4, maxSamplesFor(gl.RGBA8), maxSamplesFor(gl.DEPTH24_STENCIL8));
    if (samples < 1) return null;
    const msaaFbo = gl.createFramebuffer();
    const msaaColor = gl.createRenderbuffer();
    const msaaStencil = gl.createRenderbuffer();
    const resolveFbo = gl.createFramebuffer();
    if (!msaaFbo || !msaaColor || !msaaStencil || !resolveFbo) return null;
    gl.bindFramebuffer(gl.FRAMEBUFFER, msaaFbo);
    gl.bindRenderbuffer(gl.RENDERBUFFER, msaaColor);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.RGBA8, width, height);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, msaaColor);
    gl.bindRenderbuffer(gl.RENDERBUFFER, msaaStencil);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.DEPTH24_STENCIL8, width, height);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT, gl.RENDERBUFFER, msaaStencil);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
        gl.deleteFramebuffer(msaaFbo);
        gl.deleteRenderbuffer(msaaColor);
        gl.deleteRenderbuffer(msaaStencil);
        gl.deleteFramebuffer(resolveFbo);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        return null;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    state.resolve = { msaaFbo, msaaColor, msaaStencil, resolveFbo, width, height };
    return state.resolve;
}

function resizeGlState(state: GlState, width: number, height: number): void {
    const gl = state.gl;
    state.width = width;
    state.height = height;
    gl.viewport(0, 0, width, height);
    gl.bindBuffer(gl.ARRAY_BUFFER, state.quadBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
        0, 0, width, 0, 0, height, width, height,
    ]), gl.DYNAMIC_DRAW);
}

function bindPosition(gl: WebGL2RenderingContext, buffer: WebGLBuffer): void {
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
}

function flattenCubic(
    x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, x3: number, y3: number,
    tolerance: number, out: number[], depth: number,
): void {
    if (depth >= MAX_FLATTEN_DEPTH) {
        out.push(x3, y3);
        return;
    }
    const dx = x3 - x0;
    const dy = y3 - y0;
    const dd = dx * dx + dy * dy;
    let flat: boolean;
    if (dd > 1e-12) {
        const inv = 1 / Math.sqrt(dd);
        const d1 = Math.abs((x1 - x0) * dy - (y1 - y0) * dx) * inv;
        const d2 = Math.abs((x2 - x0) * dy - (y2 - y0) * dx) * inv;
        flat = Math.max(d1, d2) <= tolerance;
    } else {
        flat = Math.max(Math.hypot(x1 - x0, y1 - y0), Math.hypot(x2 - x0, y2 - y0)) <= tolerance;
    }
    if (flat) {
        out.push(x3, y3);
        return;
    }
    const x01 = (x0 + x1) / 2, y01 = (y0 + y1) / 2;
    const x12 = (x1 + x2) / 2, y12 = (y1 + y2) / 2;
    const x23 = (x2 + x3) / 2, y23 = (y2 + y3) / 2;
    const x012 = (x01 + x12) / 2, y012 = (y01 + y12) / 2;
    const x123 = (x12 + x23) / 2, y123 = (y12 + y23) / 2;
    const xm = (x012 + x123) / 2, ym = (y012 + y123) / 2;
    flattenCubic(x0, y0, x01, y01, x012, y012, xm, ym, tolerance, out, depth + 1);
    flattenCubic(xm, ym, x123, y123, x23, y23, x3, y3, tolerance, out, depth + 1);
}

function fanContour(points: number[], out: number[]): void {
    const count = points.length >> 1;
    if (count < 3) return;
    const x0 = points[0], y0 = points[1];
    for (let i = 1; i < count - 1; i++) {
        out.push(x0, y0, points[i * 2], points[i * 2 + 1], points[i * 2 + 2], points[i * 2 + 3]);
    }
}

const IDENTITY: Mat3 = [1, 0, 0, 1, 0, 0];

function walkContours(cmds: PathCmd[], m: Mat3, onContour: (pts: number[], closed: boolean) => void): void {
    const cur: number[] = [];
    let startX = 0, startY = 0;
    let lastX = 0, lastY = 0;
    const flush = (closed: boolean) => {
        if (cur.length >= 4) onContour(cur, closed);
        cur.length = 0;
    };
    for (const cmd of cmds) {
        const pts = cmd.pts;
        if (cmd.type === 'M') {
            flush(false);
            if (!pts) continue;
            startX = m[0] * pts[0] + m[2] * pts[1] + m[4];
            startY = m[1] * pts[0] + m[3] * pts[1] + m[5];
            cur.push(startX, startY);
            lastX = startX;
            lastY = startY;
        } else if (cmd.type === 'L') {
            if (!pts) continue;
            if (cur.length === 0) cur.push(startX, startY);
            lastX = m[0] * pts[0] + m[2] * pts[1] + m[4];
            lastY = m[1] * pts[0] + m[3] * pts[1] + m[5];
            cur.push(lastX, lastY);
        } else if (cmd.type === 'C') {
            if (!pts || pts.length < 6) continue;
            if (cur.length === 0) cur.push(startX, startY);
            const x1 = m[0] * pts[0] + m[2] * pts[1] + m[4];
            const y1 = m[1] * pts[0] + m[3] * pts[1] + m[5];
            const x2 = m[0] * pts[2] + m[2] * pts[3] + m[4];
            const y2 = m[1] * pts[2] + m[3] * pts[3] + m[5];
            const x3 = m[0] * pts[4] + m[2] * pts[5] + m[4];
            const y3 = m[1] * pts[4] + m[3] * pts[5] + m[5];
            flattenCubic(lastX, lastY, x1, y1, x2, y2, x3, y3, FLATTEN_TOLERANCE, cur, 0);
            lastX = x3;
            lastY = y3;
        } else if (cmd.type === 'Z') {
            flush(true);
            lastX = startX;
            lastY = startY;
        }
    }
    flush(false);
}

function appendFillFan(paint: PaintRec, out: number[]): void {
    for (const item of paint.items) {
        walkContours(item.cmds, item.matrix, (pts) => {
            if (pts.length < 6) return;
            pts.push(pts[0], pts[1]);
            fanContour(pts, out);
        });
    }
}

function pushStrokeSegment(out: number[], x0: number, y0: number, x1: number, y1: number, hw: number): void {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const len = Math.hypot(dx, dy);
    if (len < 1e-9) return;
    const nx = (-dy / len) * hw;
    const ny = (dx / len) * hw;
    out.push(x0 + nx, y0 + ny, x1 + nx, y1 + ny, x1 - nx, y1 - ny);
    out.push(x0 + nx, y0 + ny, x1 - nx, y1 - ny, x0 - nx, y0 - ny);
}

function pushRoundArc(out: number[], cx: number, cy: number, radius: number, a0: number, delta: number): void {
    const steps = Math.max(2, Math.ceil(Math.abs(delta) / 0.4));
    let prevX = cx + Math.cos(a0) * radius;
    let prevY = cy + Math.sin(a0) * radius;
    for (let i = 1; i <= steps; i++) {
        const a = a0 + delta * (i / steps);
        const px = cx + Math.cos(a) * radius;
        const py = cy + Math.sin(a) * radius;
        out.push(cx, cy, prevX, prevY, px, py);
        prevX = px;
        prevY = py;
    }
}

function pushStrokeJoin(
    out: number[], x0: number, y0: number, x1: number, y1: number, x2: number, y2: number,
    hw: number, join: CanvasLineJoin, miterLimit: number,
): void {
    const d0x = x1 - x0, d0y = y1 - y0;
    const d1x = x2 - x1, d1y = y2 - y1;
    const l0 = Math.hypot(d0x, d0y);
    const l1 = Math.hypot(d1x, d1y);
    if (l0 < 1e-9 || l1 < 1e-9) return;
    const u0x = d0x / l0, u0y = d0y / l0;
    const u1x = d1x / l1, u1y = d1y / l1;
    const cross = u0x * u1y - u0y * u1x;
    if (Math.abs(cross) < 1e-6) return;
    const side = cross > 0 ? 1 : -1;
    const n0x = -u0y * side, n0y = u0x * side;
    const n1x = -u1y * side, n1y = u1x * side;
    const ax = x1 + n0x * hw, ay = y1 + n0y * hw;
    const bx = x1 + n1x * hw, by = y1 + n1y * hw;
    if (join === 'round') {
        const a0 = Math.atan2(n0y, n0x);
        const a1 = Math.atan2(n1y, n1x);
        let delta = a1 - a0;
        while (delta > Math.PI) delta -= 2 * Math.PI;
        while (delta < -Math.PI) delta += 2 * Math.PI;
        pushRoundArc(out, x1, y1, hw, a0, delta);
        return;
    }
    if (join === 'miter') {
        const mx = n0x + n1x;
        const my = n0y + n1y;
        const ml = Math.hypot(mx, my);
        if (ml > 1e-6) {
            const cosHalf = (mx / ml) * n0x + (my / ml) * n0y;
            if (cosHalf > 1e-6) {
                const miterLen = hw / cosHalf;
                if (miterLen <= miterLimit * hw) {
                    const px = x1 + (mx / ml) * miterLen;
                    const py = y1 + (my / ml) * miterLen;
                    out.push(x1, y1, ax, ay, px, py);
                    out.push(x1, y1, px, py, bx, by);
                    return;
                }
            }
        }
    }
    out.push(x1, y1, ax, ay, bx, by);
}

function pushStrokeCap(out: number[], x0: number, y0: number, x1: number, y1: number, hw: number, cap: CanvasLineCap): void {
    const dx = x1 - x0, dy = y1 - y0;
    const len = Math.hypot(dx, dy);
    if (len < 1e-9) return;
    const ux = dx / len, uy = dy / len;
    const nx = -uy * hw, ny = ux * hw;
    if (cap === 'round') {
        const a0 = Math.atan2(ny, nx);
        let delta = Math.PI;
        const mid0 = a0 + delta / 2;
        if (Math.cos(mid0) * ux + Math.sin(mid0) * uy < 0) delta = -Math.PI;
        pushRoundArc(out, x1, y1, hw, a0, delta);
    } else if (cap === 'square') {
        out.push(x1 + nx, y1 + ny, x1 - nx, y1 - ny, x1 + nx + ux * hw, y1 + ny + uy * hw);
        out.push(x1 - nx, y1 - ny, x1 - nx + ux * hw, y1 - ny + uy * hw, x1 + nx + ux * hw, y1 + ny + uy * hw);
    }
}

function strokeContour(
    pts: number[], closed: boolean, hw: number, cap: CanvasLineCap, join: CanvasLineJoin,
    miterLimit: number, out: number[],
): void {
    const clean: number[] = [];
    for (let i = 0; i < pts.length; i += 2) {
        const n = clean.length;
        if (n >= 2 && Math.abs(clean[n - 2] - pts[i]) < 1e-9 && Math.abs(clean[n - 1] - pts[i + 1]) < 1e-9) continue;
        clean.push(pts[i], pts[i + 1]);
    }
    let count = clean.length >> 1;
    if (closed) {
        while (count > 2 && Math.abs(clean[0] - clean[(count - 1) * 2]) < 1e-9
            && Math.abs(clean[1] - clean[(count - 1) * 2 + 1]) < 1e-9) {
            clean.length -= 2;
            count--;
        }
    }
    if (count < 2) return;
    for (let i = 0; i < count - 1; i++) {
        pushStrokeSegment(out, clean[i * 2], clean[i * 2 + 1], clean[i * 2 + 2], clean[i * 2 + 3], hw);
    }
    if (closed) pushStrokeSegment(out, clean[(count - 1) * 2], clean[(count - 1) * 2 + 1], clean[0], clean[1], hw);
    for (let i = 1; i < count - 1; i++) {
        pushStrokeJoin(
            out, clean[(i - 1) * 2], clean[(i - 1) * 2 + 1], clean[i * 2], clean[i * 2 + 1],
            clean[(i + 1) * 2], clean[(i + 1) * 2 + 1], hw, join, miterLimit,
        );
    }
    if (closed && count > 2) {
        pushStrokeJoin(
            out, clean[(count - 2) * 2], clean[(count - 2) * 2 + 1], clean[(count - 1) * 2],
            clean[(count - 1) * 2 + 1], clean[0], clean[1], hw, join, miterLimit,
        );
        pushStrokeJoin(
            out, clean[(count - 1) * 2], clean[(count - 1) * 2 + 1], clean[0], clean[1],
            clean[2], clean[3], hw, join, miterLimit,
        );
    }
    if (!closed) {
        pushStrokeCap(out, clean[2], clean[3], clean[0], clean[1], hw, cap);
        pushStrokeCap(out, clean[(count - 2) * 2], clean[(count - 2) * 2 + 1], clean[(count - 1) * 2], clean[(count - 1) * 2 + 1], hw, cap);
    }
}

function phaseDash(pattern: number[], offset: number): number[] {
    const period = pattern.reduce((a, b) => a + b, 0);
    if (!(period > 0)) return pattern.slice();
    let off = offset % period;
    if (off < 0) off += period;
    if (off === 0) return pattern.slice();
    const out: number[] = [];
    let idx = 0;
    let first = pattern[0];
    while (off >= first && off > 0) {
        off -= first;
        idx = (idx + 1) % pattern.length;
        first = pattern[idx];
    }
    if (off > 0) {
        out.push(first - off);
        idx = (idx + 1) % pattern.length;
    }
    for (let k = 0; k < pattern.length; k++) out.push(pattern[(idx + k) % pattern.length]);
    return out;
}

function colorToRgba(color: unknown): [number, number, number, number] {
    if (typeof color === 'number') {
        const n = color < 0 ? 0xFFFFFFFF + color + 1 : color;
        return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff, 255];
    }
    if (Array.isArray(color) && color.length >= 3) {
        const r = Math.max(0, Math.min(255, Math.round(Number(color[0]) * 255)));
        const g = Math.max(0, Math.min(255, Math.round(Number(color[1]) * 255)));
        const b = Math.max(0, Math.min(255, Math.round(Number(color[2]) * 255)));
        const a = color.length > 3 ? Math.max(0, Math.min(255, Math.round(Number(color[3]) * 255))) : 255;
        return [r, g, b, a];
    }
    if (typeof color === 'string') {
        const match = color.match(/^#?([0-9a-f]{6})$/i);
        if (match) {
            const n = parseInt(match[1], 16);
            return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff, 255];
        }
    }
    return [0, 0, 0, 255];
}

interface ColorBatch {
    data: number[];
}

function flushColorBatch(state: GlState, batch: ColorBatch): void {
    if (batch.data.length === 0) return;
    const gl = state.gl;
    gl.useProgram(state.batchProgram);
    gl.uniform2f(state.batchViewport, state.width, state.height);
    gl.bindBuffer(gl.ARRAY_BUFFER, state.batchBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(batch.data), gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 24, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 24, 8);
    gl.enable(gl.BLEND);
    gl.drawArrays(gl.TRIANGLES, 0, batch.data.length / 6);
    gl.disableVertexAttribArray(1);
    batch.data.length = 0;
}

function appendColored(batch: ColorBatch, vertices: number[], r: number, g: number, b: number, a: number): void {
    for (let i = 0; i < vertices.length; i += 2) {
        batch.data.push(vertices[i], vertices[i + 1], r, g, b, a);
    }
}

function isConvexContour(pts: number[]): boolean {
    const n = pts.length >> 1;
    if (n < 3) return false;
    let sign = 0;
    for (let i = 0; i < n; i++) {
        const x0 = pts[i * 2], y0 = pts[i * 2 + 1];
        const j = (i + 1) % n;
        const k = (i + 2) % n;
        const x1 = pts[j * 2], y1 = pts[j * 2 + 1];
        const x2 = pts[k * 2], y2 = pts[k * 2 + 1];
        const cross = (x1 - x0) * (y2 - y1) - (y1 - y0) * (x2 - x1);
        if (Math.abs(cross) < 1e-9) continue;
        const current = cross > 0 ? 1 : -1;
        if (sign === 0) sign = current;
        else if (current !== sign) return false;
    }
    return sign !== 0;
}

function appendFillFanChecked(paint: PaintRec, out: number[]): { contours: number; convex: boolean } {
    let contours = 0;
    let convex = true;
    for (const item of paint.items) {
        walkContours(item.cmds, item.matrix, (pts) => {
            if (pts.length < 6) return;
            contours++;
            if (convex && !isConvexContour(pts)) convex = false;
            pts.push(pts[0], pts[1]);
            fanContour(pts, out);
        });
    }
    return { contours, convex };
}

function coverStencil(state: GlState, vertices: number[], func: number, ref: number): void {
    const gl = state.gl;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let i = 0; i < vertices.length; i += 2) {
        const x = vertices[i];
        const y = vertices[i + 1];
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
    }
    const x0 = Math.max(0, Math.floor(minX) - 1);
    const y0 = Math.max(0, Math.floor(minY) - 1);
    const x1 = Math.min(state.width, Math.ceil(maxX) + 1);
    const y1 = Math.min(state.height, Math.ceil(maxY) + 1);
    if (x1 <= x0 || y1 <= y0) return;
    gl.colorMask(true, true, true, true);
    gl.enable(gl.BLEND);
    gl.stencilFunc(func, ref, 0xff);
    gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
    bindPosition(gl, state.coverBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([x0, y0, x1, y0, x0, y1, x1, y1]), gl.DYNAMIC_DRAW);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(x0, state.height - y1, x1 - x0, y1 - y0);
    gl.clear(gl.STENCIL_BUFFER_BIT);
    gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.STENCIL_TEST);
}

function drawFillPaint(state: GlState, paint: PaintRec, frame: number, evenodd: boolean, batch: ColorBatch): void {
    const vertices: number[] = [];
    const fan = appendFillFanChecked(paint, vertices);
    if (vertices.length === 0) return;
    glRenderStats.gpuPaints++;
    const gl = state.gl;

    const [r, g, b, ca] = colorToRgba(resolveProp(paint.shape.color, frame, [0, 0, 0]));
    const alpha = paint.alpha * (ca / 255);
    if (!(alpha > 0)) return;

    const pr = (r / 255) * alpha;
    const pg = (g / 255) * alpha;
    const pb = (b / 255) * alpha;
    if (fan.convex && (fan.contours === 1 || alpha >= 1 - 1e-6)) {
        appendColored(batch, vertices, pr, pg, pb, alpha);
        return;
    }
    flushColorBatch(state, batch);

    gl.useProgram(state.fillProgram);
    gl.uniform2f(state.fillViewport, state.width, state.height);
    gl.uniform4f(state.fillColor, pr, pg, pb, alpha);

    bindPosition(gl, state.fanBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(vertices), gl.DYNAMIC_DRAW);

    gl.enable(gl.STENCIL_TEST);
    gl.colorMask(false, false, false, false);
    gl.disable(gl.BLEND);
    gl.stencilFunc(gl.ALWAYS, 0, 0xff);
    if (evenodd) {
        gl.stencilOp(gl.KEEP, gl.KEEP, gl.INVERT);
    } else {
        gl.stencilOpSeparate(gl.FRONT, gl.KEEP, gl.KEEP, gl.INCR_WRAP);
        gl.stencilOpSeparate(gl.BACK, gl.KEEP, gl.KEEP, gl.DECR_WRAP);
    }
    gl.drawArrays(gl.TRIANGLES, 0, vertices.length >> 1);

    coverStencil(state, vertices, gl.NOTEQUAL, 0);
}

function drawStrokePaint(state: GlState, paint: PaintRec, frame: number, batch: ColorBatch): void {
    const gl = state.gl;
    const [r, g, b, ca] = colorToRgba(resolveProp(paint.shape.color, frame, [0, 0, 0]));
    const alpha = paint.alpha * (ca / 255);
    if (!(alpha > 0)) return;
    const scale = matScaleOf(paint.matrix);
    const width = toNumber(resolveProp(paint.shape.strokeWidth, frame, 0)) * scale;
    if (!(width > 0)) return;
    const hw = width / 2;
    const lc = paint.shape.lineCap;
    const lj = paint.shape.lineJoin;
    const cap = (lc != null ? (['butt', 'round', 'square'][lc - 1] || 'butt') : 'butt') as CanvasLineCap;
    const join = (lj != null ? (['miter', 'round', 'bevel'][lj - 1] || 'miter') : 'miter') as CanvasLineJoin;
    const miterLimit = paint.shape.miterLimit ?? 10;
    let dash: number[] | null = null;
    let dashOffset = 0;
    if (paint.shape.dashes) {
        const values: number[] = [];
        for (const d of paint.shape.dashes) {
            const v = toNumber(resolveProp(d.value, frame, 0));
            if (!Number.isFinite(v) || v < 0) {
                values.length = 0;
                break;
            }
            if (d.name === 'o') dashOffset = v * scale;
            else values.push(v * scale);
        }
        if (values.length > 0) {
            let noLength = true;
            let noGap = true;
            for (let i = 0; i < values.length; i += 2) {
                if (Math.abs(values[i]) > 1e-6) noLength = false;
                if (Math.abs(values[i + 1] ?? 0) > 1e-6) noGap = false;
            }
            if (noLength) return;
            if (!noGap) {
                dash = values.length % 2 === 1 ? values.concat(values) : values;
                if (dashOffset) dash = phaseDash(dash, dashOffset);
            }
        }
    }

    const vertices: number[] = [];
    for (const item of paint.items) {
        const deviceCmds = transformCmds(item.cmds, item.matrix);
        const cmds = dash ? dasher(deviceCmds, dash) : deviceCmds;
        walkContours(cmds, IDENTITY, (pts, closed) => {
            strokeContour(pts, closed, hw, cap, join, miterLimit, vertices);
        });
    }
    if (vertices.length === 0) return;
    glRenderStats.gpuPaints++;

    const pr = (r / 255) * alpha;
    const pg = (g / 255) * alpha;
    const pb = (b / 255) * alpha;
    if (alpha >= 1 - 1e-6) {
        appendColored(batch, vertices, pr, pg, pb, alpha);
        return;
    }
    flushColorBatch(state, batch);

    gl.useProgram(state.fillProgram);
    gl.uniform2f(state.fillViewport, state.width, state.height);
    gl.uniform4f(state.fillColor, pr, pg, pb, alpha);
    bindPosition(gl, state.fanBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(vertices), gl.DYNAMIC_DRAW);

    gl.enable(gl.STENCIL_TEST);
    gl.colorMask(false, false, false, false);
    gl.disable(gl.BLEND);
    gl.stencilFunc(gl.ALWAYS, 1, 0xff);
    gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE);
    gl.drawArrays(gl.TRIANGLES, 0, vertices.length >> 1);

    coverStencil(state, vertices, gl.EQUAL, 1);
}

function renderShapesGl(state: GlState, shapes: ParsedShape[], frame: number, matrix: Mat3): void {
    const walk: WalkState = { paths: [], paints: [], repeatCopies: [] };
    walkShapeGroup(shapes, frame, matrix, 1, walk, 0);
    if (walk.repeatCopies.length > 0) return;
    const batch: ColorBatch = { data: [] };
    for (let i = walk.paints.length - 1; i >= 0; i--) {
        const paint = walk.paints[i];
        const type = paint.shape.type;
        if (type === 'fill' || type === 'gradientFill') {
            drawFillPaint(state, paint, frame, paint.shape.fillRule === 'evenodd', batch);
        } else if (type === 'stroke') {
            drawStrokePaint(state, paint, frame, batch);
        }
    }
    flushColorBatch(state, batch);
}

function renderGlLayers(
    state: GlState, layers: ParsedLayer[], frame: number, root: Mat3,
    layerById: Map<number, ParsedLayer>,
): void {
    for (let i = layers.length - 1; i >= 0; i--) {
        const layer = layers[i];
        if (!layer) continue;
        if (layer.matteType || layer.matteTarget) continue;
        if (!layerVisible(layer, frame)) continue;
        if (layer.type === LayerType.Null) continue;
        const matrix = layerCombinedMatrix(layer, frame, layerById, root);
        renderShapesGl(state, layer.shapes || [], frame, matrix);
    }
}

function renderFallbackTexture(state: GlState, anim: ParsedAnimation, frame: number, dpr: number, width: number, height: number): void {
    const gl = state.gl;
    if (!state.fallbackCanvas || state.fallbackWidth !== width || state.fallbackHeight !== height) {
        const canvas = typeof document !== 'undefined'
            ? document.createElement('canvas')
            : (new OffscreenCanvas(width, height) as unknown as HTMLCanvasElement);
        canvas.width = width;
        canvas.height = height;
        state.fallbackCanvas = canvas;
        state.fallbackWidth = width;
        state.fallbackHeight = height;
    }
    const fallback = state.fallbackCanvas;
    fallback.getContext('2d', { willReadFrequently: true });
    renderFrame(fallback, anim, frame, dpr, width / dpr, height / dpr);
    gl.bindTexture(gl.TEXTURE_2D, state.fallbackTexture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, fallback);
    gl.useProgram(state.textureProgram);
    gl.uniform1i(state.textureSampler, 0);
    gl.uniform2f(state.textureViewport, width, height);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, state.fallbackTexture);
    bindPosition(gl, state.quadBuffer);
    gl.enable(gl.BLEND);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindTexture(gl.TEXTURE_2D, null);
}

function shapeTreeUnsupported(shapes: ParsedShape[] | undefined): boolean {
    if (!shapes) return false;
    for (const shape of shapes) {
        if (shape.type === 'repeater') return markUnsupported('repeater');
        if (shape.type === 'gradientStroke' || shape.type === 'gradientFill') return markUnsupported('gradient');
        if (shape.children && shapeTreeUnsupported(shape.children)) return true;
    }
    return false;
}

function computeGlSupport(anim: ParsedAnimation): boolean {
    for (const layer of anim.layers) {
        if (!layer) return markUnsupported('empty-layer');
        if (layer.matteType || layer.matteTarget) return markUnsupported('matte');
        if (layer.blendMode) return markUnsupported('blend');
        if (layer.type === LayerType.Precomp || layer.type === LayerType.Text
            || layer.type === LayerType.Image || layer.type === LayerType.Solid) return markUnsupported('layer-type');
        for (const mask of layer.masks || []) {
            if (mask.mode !== MaskMode.None) return markUnsupported('mask');
        }
        const opacity = layer.transform?.opacity;
        if (opacity && (opacity.animated || toNumber(opacity.value ?? 100) !== 100)) return markUnsupported('opacity');
        if (shapeTreeUnsupported(layer.shapes)) return false;
    }
    return true;
}

const glSupportCache = new WeakMap<ParsedAnimation, boolean>();

function supportsGlAnimation(anim: ParsedAnimation): boolean {
    const cached = glSupportCache.get(anim);
    if (cached !== undefined) return cached;
    const supported = computeGlSupport(anim);
    glSupportCache.set(anim, supported);
    return supported;
}

function unpremultiply(pixels: Uint8ClampedArray): void {
    for (let i = 0; i < pixels.length; i += 4) {
        const a = pixels[i + 3];
        if (a === 0 || a === 255) continue;
        const inv = 255 / a;
        pixels[i] = Math.min(255, Math.round(pixels[i] * inv));
        pixels[i + 1] = Math.min(255, Math.round(pixels[i + 1] * inv));
        pixels[i + 2] = Math.min(255, Math.round(pixels[i + 2] * inv));
    }
}

const glFrameCacheIds = new WeakMap<ParsedAnimation, number>();
let nextGlFrameCacheId = 1;

function animCacheId(anim: ParsedAnimation): number {
    let id = glFrameCacheIds.get(anim);
    if (id === undefined) {
        id = nextGlFrameCacheId++;
        glFrameCacheIds.set(anim, id);
    }
    return id;
}
const glFrameCacheEntries = new Map<string, Uint8ClampedArray>();
let glFrameCacheBytes = 0;
const GL_FRAME_CACHE_MAX_BYTES = 96 * 1024 * 1024;

export function renderFrameGLCached(
    canvas: HTMLCanvasElement,
    anim: ParsedAnimation,
    frame: number,
    dpr: number,
    displayW?: number,
    displayH?: number,
    layerOrder: 'default' | 'reversed' = 'default',
    hiddenLayers?: (name?: string) => boolean,
): Uint8ClampedArray | null {
    if (layerOrder !== 'default' || hiddenLayers) {
        return renderFrameGL(canvas, anim, frame, dpr, displayW, displayH, layerOrder, hiddenLayers);
    }
    const dispW = displayW ?? (canvas.clientWidth || anim.width);
    const dispH = displayH ?? (canvas.clientHeight || anim.height);
    if (dispW === 0 || dispH === 0) return null;
    const scale = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
    const width = Math.round(dispW * scale);
    const height = Math.round(dispH * scale);
    const key = `${animCacheId(anim)}:${frame}:${width}x${height}`;
    const hit = glFrameCacheEntries.get(key);
    if (hit) {
        glFrameCacheEntries.delete(key);
        glFrameCacheEntries.set(key, hit);
        return hit;
    }
    const pixels = renderFrameGL(canvas, anim, frame, dpr, displayW, displayH);
    if (!pixels) return null;
    glFrameCacheEntries.set(key, pixels);
    glFrameCacheBytes += pixels.length;
    while (glFrameCacheBytes > GL_FRAME_CACHE_MAX_BYTES) {
        const oldest = glFrameCacheEntries.keys().next().value;
        if (oldest === undefined) break;
        const entry = glFrameCacheEntries.get(oldest)!;
        glFrameCacheEntries.delete(oldest);
        glFrameCacheBytes -= entry.length;
    }
    return pixels;
}

interface GlRenderTarget {
    state: GlState;
    width: number;
    height: number;
}

function renderInto(
    state: GlState,
    anim: ParsedAnimation,
    frame: number,
    dpr: number,
    width: number,
    height: number,
    layerOrder: 'default' | 'reversed',
    hiddenLayers?: (name?: string) => boolean,
): void {
    const gl = state.gl;
    gl.clearColor(0, 0, 0, 0);
    gl.clearStencil(0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);

    const useGl = layerOrder === 'default' && !hiddenLayers && supportsGlAnimation(anim);
    const renderStart = performance.now();
    if (useGl) {
        glRenderStats.gpuFrames++;
        const root = compositionMatrix(anim, width, height);
        const layerById = new Map<number, ParsedLayer>();
        for (const layer of anim.layers) layerById.set(layer.index, layer);
        renderGlLayers(state, anim.layers, frame, root, layerById);
    } else {
        glRenderStats.textureFallbackFrames++;
        renderFallbackTexture(state, anim, frame, dpr, width, height);
    }
    const renderEnd = performance.now();
    if (useGl) glRenderStats.gpuMs += renderEnd - renderStart;
    else glRenderStats.textureFallbackMs += renderEnd - renderStart;
}

function prepareCanvas(canvas: HTMLCanvasElement, dpr: number, displayW?: number, displayH?: number, anim?: ParsedAnimation): { state: GlState; width: number; height: number } | null {
    const dispW = displayW ?? (canvas.clientWidth || anim?.width || 0);
    const dispH = displayH ?? (canvas.clientHeight || anim?.height || 0);
    if (dispW === 0 || dispH === 0) return null;
    const scale = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
    const width = Math.round(dispW * scale);
    const height = Math.round(dispH * scale);
    if (width <= 0 || height <= 0) return null;
    const state = getGlState(canvas);
    if (!state) return null;
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    if (state.width !== width || state.height !== height) resizeGlState(state, width, height);
    return { state, width, height };
}

function renderToGl(
    canvas: HTMLCanvasElement,
    anim: ParsedAnimation,
    frame: number,
    dpr: number,
    displayW?: number,
    displayH?: number,
    layerOrder: 'default' | 'reversed' = 'default',
    hiddenLayers?: (name?: string) => boolean,
): GlRenderTarget | null {
    const prepared = prepareCanvas(canvas, dpr, displayW, displayH, anim);
    if (!prepared) {
        glRenderStats.canvasFallbackFrames++;
        renderFrame(canvas, anim, frame, dpr, displayW, displayH, layerOrder, hiddenLayers);
        return null;
    }
    const { state, width, height } = prepared;
    state.gl.bindFramebuffer(state.gl.FRAMEBUFFER, null);
    renderInto(state, anim, frame, dpr, width, height, layerOrder, hiddenLayers);
    return { state, width, height };
}

interface GlTextureEntry {
    texture: WebGLTexture;
    width: number;
    height: number;
    bytes: number;
}

const glTextureCache = new Map<string, GlTextureEntry>();
let glTextureCacheBytes = 0;
const GL_TEXTURE_CACHE_MAX_BYTES = 96 * 1024 * 1024;

function evictTextureCache(gl: WebGL2RenderingContext): void {
    while (glTextureCacheBytes > GL_TEXTURE_CACHE_MAX_BYTES && glTextureCache.size > 1) {
        const oldest = glTextureCache.keys().next().value;
        if (oldest === undefined) break;
        const entry = glTextureCache.get(oldest)!;
        gl.deleteTexture(entry.texture);
        glTextureCache.delete(oldest);
        glTextureCacheBytes -= entry.bytes;
    }
}

function renderFrameToTexture(
    state: GlState, anim: ParsedAnimation, frame: number, dpr: number, width: number, height: number,
): GlTextureEntry | null {
    const gl = state.gl;
    const target = ensureResolveTarget(state, width, height);
    if (!target) return null;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.msaaFbo);
    gl.viewport(0, 0, width, height);
    renderInto(state, anim, frame, dpr, width, height, 'default', undefined);
    const texture = gl.createTexture();
    if (!texture) return null;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, target.msaaFbo);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, target.resolveFbo);
    gl.framebufferTexture2D(gl.DRAW_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, null);
    return { texture, width, height, bytes: width * height * 4 };
}

function drawTextureQuad(state: GlState, texture: WebGLTexture): void {
    const gl = state.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, state.width, state.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(state.textureProgram);
    gl.uniform1i(state.textureSampler, 0);
    gl.uniform2f(state.textureViewport, state.width, state.height);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    bindPosition(gl, state.quadBuffer);
    gl.enable(gl.BLEND);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindTexture(gl.TEXTURE_2D, null);
}

export function drawFrameGLCached(
    canvas: HTMLCanvasElement,
    anim: ParsedAnimation,
    frame: number,
    dpr: number,
    displayW?: number,
    displayH?: number,
): boolean {
    const prepared = prepareCanvas(canvas, dpr, displayW, displayH, anim);
    if (!prepared) {
        return drawFrameGL(canvas, anim, frame, dpr, displayW, displayH);
    }
    const { state, width, height } = prepared;
    const key = `${animCacheId(anim)}:${frame}:${width}x${height}`;
    let entry = glTextureCache.get(key);
    if (entry) {
        glTextureCache.delete(key);
        glTextureCache.set(key, entry);
        glRenderStats.textureCacheHits++;
    } else {
        const created = renderFrameToTexture(state, anim, frame, dpr, width, height);
        if (!created) return drawFrameGL(canvas, anim, frame, dpr, displayW, displayH);
        entry = created;
        glTextureCache.set(key, entry);
        glTextureCacheBytes += entry.bytes;
        evictTextureCache(state.gl);
        glRenderStats.textureCacheMisses++;
    }
    drawTextureQuad(state, entry.texture);
    return true;
}

export function drawFrameGL(
    canvas: HTMLCanvasElement,
    anim: ParsedAnimation,
    frame: number,
    dpr: number,
    displayW?: number,
    displayH?: number,
    layerOrder: 'default' | 'reversed' = 'default',
    hiddenLayers?: (name?: string) => boolean,
): boolean {
    return renderToGl(canvas, anim, frame, dpr, displayW, displayH, layerOrder, hiddenLayers) !== null;
}

export function renderFrameGLTextured(
    canvas: HTMLCanvasElement,
    anim: ParsedAnimation,
    frame: number,
    dpr: number,
    displayW?: number,
    displayH?: number,
): Uint8ClampedArray | null {
    if (!drawFrameGLCached(canvas, anim, frame, dpr, displayW, displayH)) {
        return renderFrameGL(canvas, anim, frame, dpr, displayW, displayH);
    }
    const state = getGlState(canvas);
    if (!state) return null;
    const width = state.width;
    const height = state.height;
    const gl = state.gl;
    const raw = new Uint8ClampedArray(width * height * 4);
    const readbackStart = performance.now();
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, raw);
    glRenderStats.readbackMs += performance.now() - readbackStart;
    const rowBytes = width * 4;
    const pixels = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) {
        const src = (height - 1 - y) * rowBytes;
        pixels.set(raw.subarray(src, src + rowBytes), y * rowBytes);
    }
    unpremultiply(pixels);
    return pixels;
}

export function renderFrameGL(
    canvas: HTMLCanvasElement,
    anim: ParsedAnimation,
    frame: number,
    dpr: number,
    displayW?: number,
    displayH?: number,
    layerOrder: 'default' | 'reversed' = 'default',
    hiddenLayers?: (name?: string) => boolean,
): Uint8ClampedArray | null {
    const target = renderToGl(canvas, anim, frame, dpr, displayW, displayH, layerOrder, hiddenLayers);
    if (!target) {
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        return ctx ? ctx.getImageData(0, 0, canvas.width, canvas.height).data : null;
    }
    const gl = target.state.gl;
    const raw = new Uint8ClampedArray(target.width * target.height * 4);
    const readbackStart = performance.now();
    gl.readPixels(0, 0, target.width, target.height, gl.RGBA, gl.UNSIGNED_BYTE, raw);
    glRenderStats.readbackMs += performance.now() - readbackStart;
    const rowBytes = target.width * 4;
    const pixels = new Uint8ClampedArray(target.width * target.height * 4);
    for (let y = 0; y < target.height; y++) {
        const src = (target.height - 1 - y) * rowBytes;
        pixels.set(raw.subarray(src, src + rowBytes), y * rowBytes);
    }
    unpremultiply(pixels);
    return pixels;
}
