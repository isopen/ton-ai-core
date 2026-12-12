import { interpolateKeyframes } from './keyframes.js';
import { bezierLength, bezierSplit, bezierTAtLength, type CubicBezierSeg } from './bezier.js';
import { buildEasing, easingValue } from './easing.js';
import type {
    ParsedAnimation, ParsedLayer, ParsedShape, ParsedAsset, ParsedTransform, ParsedProperty, ParsedText, TextKeyframe,
} from './types.js';
import { MatteType, LayerType, MaskMode } from './types.js';
import { hasAnimatedProperties } from './static-check.js';
import type { ParsedMask } from './types.js';

const TS_PROF = typeof location !== 'undefined' && /[?&]tsprof=1/.test(location.search);
const tsProf = {
    frames: 0, ms: 0, walkMs: 0, paintMs: 0, fills: 0, strokes: 0,
    buffers: 0, layers: 0, shapeHit: 0, shapeMiss: 0, readbacks: 0,
};

function tsProfFlush() {
    if (!TS_PROF || tsProf.frames === 0 || tsProf.frames % 1000 !== 0) return;
    console.error('TSPROF ' + JSON.stringify(tsProf));
}

const EPSILON = 0.000001;
const DASH_TOLERANCE = 0.1;
const DASH_ITER_CAP = 10000;
const STAR_POINTS_CAP = 10000;
const SQRT_2 = Math.SQRT2;
const MAX_PARENT_DEPTH = 64;

function vCompare(a: number, b: number): boolean {
    return Math.abs(a - b) < EPSILON;
}

function vIsZero(a: number): boolean {
    return Math.abs(a) <= EPSILON;
}

function colorToStyle(color: any, alpha = 1): string {
    if (typeof color === 'number') {
        const n = color < 0 ? 0xFFFFFFFF + color + 1 : color;
        const r = (n >> 16) & 0xff;
        const g = (n >> 8) & 0xff;
        const b = n & 0xff;
        return `rgba(${r},${g},${b},${alpha})`;
    }
    if (Array.isArray(color)) {
        const r = Math.round(color[0] * 255);
        const g = Math.round(color[1] * 255);
        const b = Math.round(color[2] * 255);
        const a = color.length > 3 ? color[3] * alpha : alpha;
        return `rgba(${r},${g},${b},${a})`;
    }
    if (typeof color === 'string') {
        const m = color.match(/^#?([0-9a-f]{6})$/i);
        if (m) {
            const n = parseInt(m[1], 16);
            return `rgba(${(n >> 16) & 0xff},${(n >> 8) & 0xff},${n & 0xff},${alpha})`;
        }
    }
    return color || '#000';
}

export type Mat3 = [number, number, number, number, number, number];

export function matTranslate(x: number, y: number): Mat3 {
    return [1, 0, 0, 1, x, y];
}

function matScale(sx: number, sy: number): Mat3 {
    return [sx, 0, 0, sy, 0, 0];
}

function matRotate(deg: number): Mat3 {
    const r = (deg * Math.PI) / 180;
    const c = Math.cos(r);
    const s = Math.sin(r);
    return [c, s, -s, c, 0, 0];
}

export function matMul(m1: Mat3, m2: Mat3): Mat3 {
    return [
        m1[0] * m2[0] + m1[2] * m2[1],
        m1[1] * m2[0] + m1[3] * m2[1],
        m1[0] * m2[2] + m1[2] * m2[3],
        m1[1] * m2[2] + m1[3] * m2[3],
        m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
        m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
    ];
}

function matApply(m: Mat3, x: number, y: number): [number, number] {
    return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

export function matScaleOf(m: Mat3): number {
    return Math.hypot(m[0] + m[2], m[1] + m[3]) / SQRT_2;
}

function matIsUniform(m: Mat3): boolean {
    const sx = Math.hypot(m[0], m[1]);
    const sy = Math.hypot(m[2], m[3]);
    const ref = Math.max(1, sx, sy);
    if (Math.abs(sx - sy) > 1e-6 * ref) return false;
    return Math.abs(m[0] * m[2] + m[1] * m[3]) <= 1e-6 * ref * ref;
}

function clamp01(v: number): number {
    return v < 0 ? 0 : v > 1 ? 1 : v;
}

function positionAngle(prop: any, frame: number): number {
    if (!prop || !prop.animated || !prop.keyframes || prop.keyframes.length === 0) return 0;
    const kfs = prop.keyframes;
    const first = kfs[0];
    const last = kfs[kfs.length - 1];
    if (frame <= first.t) return 0;
    const lastEnd = last.endFrame ?? last.t;
    if (frame >= lastEnd) return 0;

    let lo = 0;
    let hi = kfs.length - 1;
    while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const kf = kfs[mid];
        const next = kfs[mid + 1];
        const end = kf.endFrame ?? (next ? next.t : kf.t);
        if (frame < kf.t) {
            hi = mid - 1;
        } else if (frame >= end) {
            lo = mid + 1;
        } else {
            if (!kf.to || !kf.ti) return 0;
            const start = Array.isArray(kf.s) ? kf.s : undefined;
            const endVal = Array.isArray(kf.e) ? kf.e : undefined;
            if (!start || !endVal) return 0;
            const duration = Math.max(end - kf.t, 1e-6);
            let progress = clamp01((frame - kf.t) / duration);
            let easing = kf.easing;
            if (!easing && (kf.o || kf.i)) easing = buildEasing(kf.o, kf.i);
            if (easing) progress = easingValue(easing, progress);
            const seg: CubicBezierSeg = {
                p0: [start[0], start[1]],
                p1: [start[0] + kf.to[0], start[1] + kf.to[1]],
                p2: [endVal[0] + kf.ti[0], endVal[1] + kf.ti[1]],
                p3: [endVal[0], endVal[1]],
            };
            const len = bezierLength(seg);
            if (len < 1e-6) return 0;

            const t = bezierTAtLength(seg, progress * len, len);
            const mt = 1 - t;
            const d = t * t;
            const a = -mt * mt;
            const b = 1 - 4 * t + 3 * d;
            const c = 2 * t - 3 * d;
            const dx = a * seg.p0[0] + b * seg.p1[0] + c * seg.p2[0] + d * seg.p3[0];
            const dy = a * seg.p0[1] + b * seg.p1[1] + c * seg.p2[1] + d * seg.p3[1];
            return Math.atan2(dy, dx) * (180 / Math.PI);
        }
    }
    return 0;
}

const staticTransformCache = new WeakMap<object, Mat3>();

function propIsStatic(prop: any): boolean {
    if (!prop || typeof prop !== 'object') return true;
    return !prop.animated && !prop.x && !prop.y;
}

function transformIsStatic(tr: any): boolean {
    return propIsStatic(tr?.position) && propIsStatic(tr?.rotation) && propIsStatic(tr?.scale)
        && propIsStatic(tr?.anchor) && propIsStatic(tr?.skew) && propIsStatic(tr?.skewAxis);
}

export function matFromTransform(tr: any, frame: number, autoOrient = false): Mat3 {
    if (!autoOrient && tr && typeof tr === 'object') {
        const cached = staticTransformCache.get(tr);
        if (cached) return cached;
    }
    const pos = resolveProp(tr?.position, frame, [0, 0]);
    let rot = toNumber(resolveProp(tr?.rotation, frame, 0));
    if (autoOrient) rot += positionAngle(tr?.position, frame);
    const sc = resolveProp(tr?.scale, frame, [100, 100]);
    const sx = Array.isArray(sc) ? toNumber(sc[0]) : toNumber(sc);
    const sy = Array.isArray(sc) ? toNumber(sc[1]) : toNumber(sc);
    const anc = resolveProp(tr?.anchor, frame, [0, 0]);
    let m = matTranslate(toNumber(pos[0]), toNumber(pos[1]));
    m = matMul(m, matRotate(rot));
    const skew = toNumber(resolveProp(tr?.skew, frame, 0));
    if (!vIsZero(skew)) {
        const axis = (toNumber(resolveProp(tr?.skewAxis, frame, 0)) * Math.PI) / 180;
        const t = Math.tan((skew * Math.PI) / 180);
        const c = Math.cos(axis);
        const s = Math.sin(axis);
        const shear: Mat3 = [1 - t * s * c, -t * s * s, t * c * c, 1 + t * s * c, 0, 0];
        m = matMul(m, shear);
    }
    m = matMul(m, matScale(sx / 100, sy / 100));
    m = matMul(m, matTranslate(-toNumber(anc[0]), -toNumber(anc[1])));
    if (!autoOrient && tr && typeof tr === 'object' && transformIsStatic(tr)) staticTransformCache.set(tr, m);
    return m;
}

function transformRectBounds(m: Mat3, x: number, y: number, w: number, h: number): [number, number, number, number] {
    const p1 = matApply(m, x, y);
    const p2 = matApply(m, x + w, y);
    const p3 = matApply(m, x + w, y + h);
    const p4 = matApply(m, x, y + h);
    const minX = Math.min(p1[0], p2[0], p3[0], p4[0]);
    const minY = Math.min(p1[1], p2[1], p3[1], p4[1]);
    const maxX = Math.max(p1[0], p2[0], p3[0], p4[0]);
    const maxY = Math.max(p1[1], p2[1], p3[1], p4[1]);
    return [minX, minY, maxX - minX, maxY - minY];
}

function intersectRect(a: Rect, b: Rect): Rect | null {
    const x = Math.max(a.x, b.x);
    const y = Math.max(a.y, b.y);
    const w = Math.min(a.x + a.w, b.x + b.w) - x;
    const h = Math.min(a.y + a.h, b.y + b.h) - y;
    if (w <= 0 || h <= 0) return null;
    return { x, y, w, h };
}

export interface PathCmd {
    type: 'M' | 'L' | 'C' | 'Z';
    pts?: number[];
}

export interface Rect {
    x: number;
    y: number;
    w: number;
    h: number;
}

const BEZIER_MAGIC = 0.5522847498;

function vertsToCmds(verts: any[], closed: boolean): PathCmd[] {
    if (!verts || verts.length === 0) return [];
    const cmds: PathCmd[] = [];
    for (let i = 0; i < verts.length; i++) {
        const v = verts[i];
        if (i === 0) {
            cmds.push({ type: 'M', pts: [v.v[0], v.v[1]] });
        } else {
            const prev = verts[i - 1];
            cmds.push({
                type: 'C',
                pts: [prev.v[0] + prev.o[0], prev.v[1] + prev.o[1], v.v[0] + v.i[0], v.v[1] + v.i[1], v.v[0], v.v[1]],
            });
        }
    }
    if (closed && verts.length > 1) {
        const first = verts[0];
        const last = verts[verts.length - 1];
        cmds.push({
            type: 'C',
            pts: [last.v[0] + last.o[0], last.v[1] + last.o[1], first.v[0] + first.i[0], first.v[1] + first.i[1], first.v[0], first.v[1]],
        });
        cmds.push({ type: 'Z' });
    }
    return cmds;
}

function rectToVerts(p: number[], s: number[], r: number): any[] {
    const cx = p[0], cy = p[1];
    const w = s[0] / 2, h = s[1] / 2;
    const cr = Math.min(r || 0, w, h);
    const left = cx - w, right = cx + w, top = cy - h, bottom = cy + h;
    if (cr <= 0) {
        return [
            { v: [right, top], i: [0, 0], o: [0, 0] },
            { v: [right, bottom], i: [0, 0], o: [0, 0] },
            { v: [left, bottom], i: [0, 0], o: [0, 0] },
            { v: [left, top], i: [0, 0], o: [0, 0] },
        ];
    }
    const k = cr * BEZIER_MAGIC;
    return [
        { v: [right, top + cr], i: [0, -k], o: [0, k] },
        { v: [right, bottom - cr], i: [0, -k], o: [0, k] },
        { v: [right - cr, bottom], i: [k, 0], o: [-k, 0] },
        { v: [left + cr, bottom], i: [-k, 0], o: [-k, 0] },
        { v: [left, bottom - cr], i: [0, k], o: [0, -k] },
        { v: [left, top + cr], i: [0, k], o: [0, -k] },
        { v: [left + cr, top], i: [-k, 0], o: [k, 0] },
        { v: [right - cr, top], i: [k, 0], o: [k, 0] },
    ];
}

function ellipseToVerts(p: number[], s: number[]): any[] {
    const cx = p[0], cy = p[1];
    const rx = s[0] / 2, ry = s[1] / 2;
    const kx = rx * BEZIER_MAGIC, ky = ry * BEZIER_MAGIC;
    return [
        { v: [cx, cy - ry], i: [-kx, 0], o: [kx, 0] },
        { v: [cx + rx, cy], i: [0, -ky], o: [0, ky] },
        { v: [cx, cy + ry], i: [kx, 0], o: [-kx, 0] },
        { v: [cx - rx, cy], i: [0, ky], o: [0, -ky] },
    ];
}

function starToVerts(shape: ParsedShape, frame: number): any[] {
    const rawPoints = toNumber(resolveProp(shape.points, frame, 5));
    if (!Number.isFinite(rawPoints) || rawPoints <= 0) return [];
    const points = Math.min(STAR_POINTS_CAP, rawPoints);
    const innerR = toNumber(resolveProp(shape.innerRadius, frame, 0));
    const outerR = toNumber(resolveProp(shape.outerRadius, frame, 0));
    const innerRoundness = toNumber(resolveProp(shape.innerRoundness, frame, 0)) / 100;
    const outerRoundness = toNumber(resolveProp(shape.outerRoundness, frame, 0)) / 100;
    const rotation = toNumber(resolveProp(shape.rotation, frame, 0));
    const pos = resolveProp(shape.position, frame, [0, 0]);
    const cx = toNumber(pos && pos[0]);
    const cy = toNumber(pos && pos[1]);
    const angleDir = 1;

    const verts: any[] = [];
    if (shape.starType === 2) {
        const POLYGON_MAGIC_NUMBER = 0.25;
        const currentStart = ((0 - 90) * Math.PI) / 180;
        let currentAngle = currentStart;
        const anglePerPoint = (2 * Math.PI) / Math.floor(points);
        const numPoints = Math.floor(points);
        const roundness = innerRoundness || outerRoundness || 0;
        let x = outerR * Math.cos(currentAngle);
        let y = outerR * Math.sin(currentAngle);
        currentAngle += anglePerPoint * angleDir;
        verts.push({ v: [x, y], i: [0, 0], o: [0, 0] });
        const hasRoundness = !vIsZero(roundness);
        for (let i = 0; i < numPoints; i++) {
            const previousX = x;
            const previousY = y;
            x = outerR * Math.cos(currentAngle);
            y = outerR * Math.sin(currentAngle);
            if (hasRoundness) {
                const cp1Theta = Math.atan2(previousY, previousX) - (Math.PI / 2) * angleDir;
                const cp1Dx = Math.cos(cp1Theta);
                const cp1Dy = Math.sin(cp1Theta);
                const cp2Theta = Math.atan2(y, x) - (Math.PI / 2) * angleDir;
                const cp2Dx = Math.cos(cp2Theta);
                const cp2Dy = Math.sin(cp2Theta);
                const cp1x = outerR * roundness * POLYGON_MAGIC_NUMBER * cp1Dx;
                const cp1y = outerR * roundness * POLYGON_MAGIC_NUMBER * cp1Dy;
                const cp2x = outerR * roundness * POLYGON_MAGIC_NUMBER * cp2Dx;
                const cp2y = outerR * roundness * POLYGON_MAGIC_NUMBER * cp2Dy;
                verts[verts.length - 1].o = [-cp1x, -cp1y];
                verts.push({ v: [x, y], i: [cp2x, cp2y], o: [0, 0] });
            } else {
                verts.push({ v: [x, y], i: [0, 0], o: [0, 0] });
            }
            currentAngle += anglePerPoint * angleDir;
        }
    } else {
        const POLYSTAR_MAGIC_NUMBER = 0.47829 / 0.28;
        let currentAngle = ((0 - 90) * Math.PI) / 180;
        let x = 0;
        let y = 0;
        let partialPointRadius = 0;
        const anglePerPoint = (2 * Math.PI) / points;
        const halfAnglePerPoint = anglePerPoint / 2;
        const partialPointAmount = points - Math.floor(points);
        let longSegment = false;
        const numPoints = Math.ceil(points) * 2;
        const hasRoundness = !vIsZero(innerRoundness) || !vIsZero(outerRoundness);

        if (!vCompare(partialPointAmount, 0)) {
            currentAngle += halfAnglePerPoint * (1 - partialPointAmount) * angleDir;
        }
        if (!vCompare(partialPointAmount, 0)) {
            partialPointRadius = innerR + partialPointAmount * (outerR - innerR);
            x = partialPointRadius * Math.cos(currentAngle);
            y = partialPointRadius * Math.sin(currentAngle);
            currentAngle += (anglePerPoint * partialPointAmount) / 2 * angleDir;
        } else {
            x = outerR * Math.cos(currentAngle);
            y = outerR * Math.sin(currentAngle);
            currentAngle += halfAnglePerPoint * angleDir;
        }

        verts.push({ v: [x, y], i: [0, 0], o: [0, 0] });
        for (let i = 0; i < numPoints; i++) {
            let radius = longSegment ? outerR : innerR;
            let dTheta = halfAnglePerPoint;
            if (!vCompare(partialPointRadius, 0) && i === numPoints - 2) {
                dTheta = (anglePerPoint * partialPointAmount) / 2;
            }
            if (!vCompare(partialPointRadius, 0) && i === numPoints - 1) {
                radius = partialPointRadius;
            }
            const previousX = x;
            const previousY = y;
            x = radius * Math.cos(currentAngle);
            y = radius * Math.sin(currentAngle);
            if (hasRoundness) {
                const cp1Theta = Math.atan2(previousY, previousX) - (Math.PI / 2) * angleDir;
                const cp1Dx = Math.cos(cp1Theta);
                const cp1Dy = Math.sin(cp1Theta);
                const cp2Theta = Math.atan2(y, x) - (Math.PI / 2) * angleDir;
                const cp2Dx = Math.cos(cp2Theta);
                const cp2Dy = Math.sin(cp2Theta);
                const cp1Roundness = longSegment ? innerRoundness : outerRoundness;
                const cp2Roundness = longSegment ? outerRoundness : innerRoundness;
                const cp1Radius = longSegment ? innerR : outerR;
                const cp2Radius = longSegment ? outerR : innerR;
                let cp1x = (cp1Radius * cp1Roundness * POLYSTAR_MAGIC_NUMBER * cp1Dx) / points;
                let cp1y = (cp1Radius * cp1Roundness * POLYSTAR_MAGIC_NUMBER * cp1Dy) / points;
                let cp2x = (cp2Radius * cp2Roundness * POLYSTAR_MAGIC_NUMBER * cp2Dx) / points;
                let cp2y = (cp2Radius * cp2Roundness * POLYSTAR_MAGIC_NUMBER * cp2Dy) / points;
                if (!vCompare(partialPointAmount, 0) && (i === 0 || i === numPoints - 1)) {
                    cp1x *= partialPointAmount;
                    cp1y *= partialPointAmount;
                    cp2x *= partialPointAmount;
                    cp2y *= partialPointAmount;
                }
                verts[verts.length - 1].o = [-cp1x, -cp1y];
                verts.push({ v: [x, y], i: [cp2x, cp2y], o: [0, 0] });
            } else {
                verts.push({ v: [x, y], i: [0, 0], o: [0, 0] });
            }
            currentAngle += dTheta * angleDir;
            longSegment = !longSegment;
        }
    }

    const b = (rotation * Math.PI) / 180;
    const s = Math.sin(b);
    const c = Math.cos(b);
    for (const vtx of verts) {
        const px = vtx.v[0];
        const py = vtx.v[1];
        vtx.v[0] = c * px - s * py + cx;
        vtx.v[1] = s * px + c * py + cy;
        const ix = vtx.i[0];
        const iy = vtx.i[1];
        vtx.i[0] = c * ix - s * iy;
        vtx.i[1] = s * ix + c * iy;
        const ox = vtx.o[0];
        const oy = vtx.o[1];
        vtx.o[0] = c * ox - s * oy;
        vtx.o[1] = s * ox + c * oy;
    }
    return verts;
}

function drawCmds(ctx: CanvasRenderingContext2D, cmds: PathCmd[]) {
    for (const cmd of cmds) {
        if (cmd.type === 'M') {
            ctx.moveTo(cmd.pts![0], cmd.pts![1]);
        } else if (cmd.type === 'L') {
            ctx.lineTo(cmd.pts![0], cmd.pts![1]);
        } else if (cmd.type === 'C') {
            ctx.bezierCurveTo(cmd.pts![0], cmd.pts![1], cmd.pts![2], cmd.pts![3], cmd.pts![4], cmd.pts![5]);
        } else if (cmd.type === 'Z') {
            ctx.closePath();
        }
    }
}

const HAS_PATH2D = typeof Path2D !== 'undefined';
const PATH2D_PROP = Symbol('tgsPath2D');
let scratchMatrix: any = null;

function matrixTransform(m: Mat3): any {
    if (!scratchMatrix) scratchMatrix = typeof DOMMatrix !== 'undefined' ? new DOMMatrix() : { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
    scratchMatrix.a = m[0];
    scratchMatrix.b = m[1];
    scratchMatrix.c = m[2];
    scratchMatrix.d = m[3];
    scratchMatrix.e = m[4];
    scratchMatrix.f = m[5];
    return scratchMatrix;
}

function localPath(cmds: PathCmd[]): Path2D {
    const cached = (cmds as any)[PATH2D_PROP];
    if (cached) return cached;
    const path = new Path2D();
    for (const cmd of cmds) {
        if (cmd.type === 'M') path.moveTo(cmd.pts![0], cmd.pts![1]);
        else if (cmd.type === 'L') path.lineTo(cmd.pts![0], cmd.pts![1]);
        else if (cmd.type === 'C') path.bezierCurveTo(cmd.pts![0], cmd.pts![1], cmd.pts![2], cmd.pts![3], cmd.pts![4], cmd.pts![5]);
        else if (cmd.type === 'Z') path.closePath();
    }
    (cmds as any)[PATH2D_PROP] = path;
    return path;
}

function drawCmdsTransformed(ctx: CanvasRenderingContext2D, cmds: PathCmd[], m: Mat3): boolean {
    let drew = false;
    for (const cmd of cmds) {
        if (cmd.type === 'Z') {
            ctx.closePath();
            continue;
        }
        const p = cmd.pts!;
        if (cmd.type === 'M') {
            ctx.moveTo(m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5]);
        } else if (cmd.type === 'L') {
            ctx.lineTo(m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5]);
        } else if (cmd.type === 'C') {
            ctx.bezierCurveTo(
                m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5],
                m[0] * p[2] + m[2] * p[3] + m[4], m[1] * p[2] + m[3] * p[3] + m[5],
                m[0] * p[4] + m[2] * p[5] + m[4], m[1] * p[4] + m[3] * p[5] + m[5],
            );
        }
        drew = true;
    }
    return drew;
}

export function transformCmds(cmds: PathCmd[], m: Mat3): PathCmd[] {
    const out: PathCmd[] = [];
    for (const cmd of cmds) {
        if (cmd.type === 'M') {
            const p = matApply(m, cmd.pts![0], cmd.pts![1]);
            out.push({ type: 'M', pts: [p[0], p[1]] });
        } else if (cmd.type === 'L') {
            const p = matApply(m, cmd.pts![0], cmd.pts![1]);
            out.push({ type: 'L', pts: [p[0], p[1]] });
        } else if (cmd.type === 'C') {
            const c1 = matApply(m, cmd.pts![0], cmd.pts![1]);
            const c2 = matApply(m, cmd.pts![2], cmd.pts![3]);
            const e = matApply(m, cmd.pts![4], cmd.pts![5]);
            out.push({ type: 'C', pts: [c1[0], c1[1], c2[0], c2[1], e[0], e[1]] });
        } else {
            out.push(cmd);
        }
    }
    return out;
}

function reverseVerts(verts: any[]): any[] {
    const out: any[] = [];
    for (let i = verts.length - 1; i >= 0; i--) {
        const v = verts[i];
        out.push({ v: v.v, i: v.o, o: v.i });
    }
    return out;
}

const staticShapeCmds = new WeakMap<ParsedShape, PathCmd[] | null>();
let animatedShapeFrame = NaN;
let animatedShapeCmds = new Map<ParsedShape, PathCmd[] | null>();

function shapeIsStatic(shape: ParsedShape): boolean {
    if (shape.type === 'path') return propIsStatic(shape.vertices);
    if (shape.type === 'ellipse') return propIsStatic(shape.position) && propIsStatic(shape.size);
    if (shape.type === 'rect') {
        return propIsStatic(shape.position) && propIsStatic(shape.size)
            && (shape.rd ? propIsStatic(shape.rd.radius) : propIsStatic(shape.radius) && propIsStatic(shape.roundness));
    }
    if (shape.type === 'star') {
        return propIsStatic(shape.points) && propIsStatic(shape.innerRadius) && propIsStatic(shape.outerRadius)
            && propIsStatic(shape.innerRoundness) && propIsStatic(shape.outerRoundness)
            && propIsStatic(shape.rotation) && propIsStatic(shape.position);
    }
    return false;
}

function shapeCmds(shape: ParsedShape, frame: number): PathCmd[] | null {
    if (shapeIsStatic(shape)) {
        if (staticShapeCmds.has(shape)) {
            tsProf.shapeHit++;
            return staticShapeCmds.get(shape)!;
        }
        const out = shapeCmdsImpl(shape, frame);
        staticShapeCmds.set(shape, out);
        tsProf.shapeMiss++;
        return out;
    }
    if (animatedShapeFrame !== frame) {
        animatedShapeCmds.clear();
        animatedShapeFrame = frame;
    }
    if (animatedShapeCmds.has(shape)) {
        tsProf.shapeHit++;
        return animatedShapeCmds.get(shape)!;
    }
    const out = shapeCmdsImpl(shape, frame);
    animatedShapeCmds.set(shape, out);
    tsProf.shapeMiss++;
    return out;
}

function shapeCmdsImpl(shape: ParsedShape, frame: number): PathCmd[] | null {
    const type = shape.type;

    if (type === 'roundedCorner') return null;

    if (type === 'path') {
        const raw = resolveProp(shape.vertices, frame);
        if (!raw) return null;
        if (typeof raw === 'string') return null;
        const contours: { v: number[][]; i: number[][]; o: number[][]; c: boolean }[] = [];
        if (Array.isArray(raw)) {
            if (raw.length === 0) return null;
            for (const item of raw) {
                if (item && typeof item === 'object' && item.v !== undefined) {
                    contours.push(item as any);
                }
            }
        } else if (raw.v !== undefined) {
            contours.push(raw as any);
        } else {
            return null;
        }
        if (contours.length === 0) return null;
        const cmds: PathCmd[] = [];
        for (const ct of contours) {
            const varr = ct.v as number[][];
            const iarr = ct.i as number[][];
            const oarr = ct.o as number[][];
            if (!varr || varr.length === 0) continue;
            const closed = ct.c !== false;
            const verts: any[] = [];
            for (let j = 0; j < varr.length; j++) {
                verts.push({ v: varr[j], i: (iarr && iarr[j]) || [0, 0], o: (oarr && oarr[j]) || [0, 0] });
            }
            if (verts.length === 0) continue;
            cmds.push(...vertsToCmds(verts, closed));
        }
        if (cmds.length === 0) return null;
        return cmds;
    }

    if (type === 'ellipse') {
        const p = resolveProp(shape.position, frame, [0, 0]);
        const s = resolveProp(shape.size, frame, [100, 100]);
        let verts = ellipseToVerts(p, s);
        if (shape.direction === 3) verts = reverseVerts(verts);
        return vertsToCmds(verts, true);
    }

    if (type === 'rect') {
        const p = resolveProp(shape.position, frame, [0, 0]);
        const s = resolveProp(shape.size, frame, [100, 100]);
        const rd = shape.rd;
        let r = rd
            ? resolveProp(rd.radius, frame, 0)
            : resolveProp(shape.radius, frame, resolveProp(shape.roundness, frame, 0));
        let verts = rectToVerts(p, s, typeof r === 'number' ? r : 0);
        if (shape.direction === 3) verts = reverseVerts(verts);
        return vertsToCmds(verts, true);
    }

    if (type === 'star') {
        return vertsToCmds(starToVerts(shape, frame), true);
    }

    return null;
}

export function resolveProp(prop: any, frame: number, def?: any): any {
    if (prop && typeof prop === 'object' && 'animated' in prop) {
        const v = interpolateKeyframes(prop, frame);
        return v ?? def;
    }
    return prop ?? def;
}

export function toNumber(v: any): number {
    if (typeof v === 'number') return v;
    if (Array.isArray(v)) return v[0] ?? 0;
    return Number(v) || 0;
}

function lineLength(x1: number, y1: number, x2: number, y2: number): number {
    let x = x2 - x1;
    let y = y2 - y1;
    x = x < 0 ? -x : x;
    y = y < 0 ? -y : y;
    return x > y ? x + 0.375 * y : y + 0.375 * x;
}

function pathLength(cmds: PathCmd[]): number {
    let len = 0;
    let prevX = 0, prevY = 0;
    for (const cmd of cmds) {
        if (cmd.type === 'M') {
            prevX = cmd.pts![0];
            prevY = cmd.pts![1];
        } else if (cmd.type === 'L') {
            len += lineLength(prevX, prevY, cmd.pts![0], cmd.pts![1]);
            prevX = cmd.pts![0];
            prevY = cmd.pts![1];
        } else if (cmd.type === 'C') {
            const p = cmd.pts!;
            len += bezierLength({ p0: [prevX, prevY], p1: [p[0], p[1]], p2: [p[2], p[3]], p3: [p[4], p[5]] });
            prevX = p[4];
            prevY = p[5];
        }
    }
    return len;
}

function noloop(start: number, end: number): [number, number] {
    return [Math.min(start, end), Math.max(start, end)];
}

function loop(start: number, end: number): [number, number] {
    return [Math.max(start, end), Math.min(start, end)];
}

function trimSegment(rawStart: number, rawEnd: number, rawOffset: number): [number, number] {
    let start = rawStart / 100;
    let end = rawEnd / 100;
    const offset = (rawOffset % 360) / 360;
    const diff = Math.abs(start - end);
    if (vCompare(diff, 0)) return [0, 0];
    if (vCompare(diff, 1)) return [0, 1];
    if (offset > 0) {
        start += offset;
        end += offset;
        if (start <= 1 && end <= 1) return noloop(start, end);
        if (start > 1 && end > 1) return noloop(start - 1, end - 1);
        return start > 1 ? loop(start - 1, end) : loop(start, end - 1);
    } else {
        start += offset;
        end += offset;
        if (start >= 0 && end >= 0) return noloop(start, end);
        if (start < 0 && end < 0) return noloop(1 + start, 1 + end);
        return start < 0 ? loop(1 + start, end) : loop(start, 1 + end);
    }
}

export function dasher(cmds: PathCmd[], dash: number[]): PathCmd[] {
    const result: PathCmd[] = [];
    const size = 2;
    if (!dash || dash.length === 0) return cmds;
    for (const d of dash) {
        if (!isFinite(d) || d < 0) return cmds;
    }
    if (!dash.some((d) => d > 0)) return cmds;
    let index = 0;
    let currentLength = 0;
    let startNewSegment = true;
    let curPt: [number, number] = [0, 0];
    let discard = false;

    function updateActiveSegment() {
        startNewSegment = true;
        if (discard) {
            discard = false;
            index = (index + 1) % size;
            currentLength = dash[index * 2];
        } else {
            discard = true;
            currentLength = dash[index * 2 + 1];
        }
        if (vIsZero(currentLength)) updateActiveSegment();
    }

    function addLine(p: [number, number]) {
        if (discard) return;
        if (startNewSegment) {
            result.push({ type: 'M', pts: [curPt[0], curPt[1]] });
            startNewSegment = false;
        }
        result.push({ type: 'L', pts: [p[0], p[1]] });
    }

    function addCubic(c1: [number, number], c2: [number, number], e: [number, number]) {
        if (discard) return;
        if (startNewSegment) {
            result.push({ type: 'M', pts: [curPt[0], curPt[1]] });
            startNewSegment = false;
        }
        result.push({ type: 'C', pts: [c1[0], c1[1], c2[0], c2[1], e[0], e[1]] });
    }

    function moveTo(p: [number, number]) {
        discard = false;
        startNewSegment = true;
        curPt = p;
        index = 0;
        currentLength = dash[0];
        if (vIsZero(currentLength)) updateActiveSegment();
    }

    function lineTo(p: [number, number]) {
        const len = lineLength(curPt[0], curPt[1], p[0], p[1]);
        let line = { x1: curPt[0], y1: curPt[1], x2: p[0], y2: p[1] };

        if (len <= currentLength) {
            currentLength -= len;
            addLine(p);
        } else {
            let length = len;
            let iter = 0;
            while (length > currentLength && iter++ < DASH_ITER_CAP) {
                length -= currentLength;
                const t = currentLength / (currentLength + length);
                const splitX = line.x1 + (line.x2 - line.x1) * t;
                const splitY = line.y1 + (line.y2 - line.y1) * t;
                addLine([splitX, splitY]);
                updateActiveSegment();
                line = { x1: splitX, y1: splitY, x2: line.x2, y2: line.y2 };
                curPt = [line.x1, line.y1];
            }
            if (length > DASH_TOLERANCE) {
                currentLength -= length;
                addLine([line.x2, line.y2]);
            }
        }

        if (currentLength < DASH_TOLERANCE) updateActiveSegment();

        curPt = p;
    }

    function cubicTo(c1: [number, number], c2: [number, number], e: [number, number]) {
        let b = { p0: curPt, p1: c1, p2: c2, p3: e };
        let bezLen = bezierLength(b);

        if (bezLen <= currentLength) {
            currentLength -= bezLen;
            addCubic(c1, c2, e);
        } else {
            let iter = 0;
            while (bezLen > currentLength && iter++ < DASH_ITER_CAP) {
                bezLen -= currentLength;
                const t = bezierTAtLength(b, currentLength, bezierLength(b));
                const [left, right] = bezierSplit(b, t);
                addCubic(left.p1, left.p2, left.p3);
                updateActiveSegment();
                b = right;
                curPt = b.p0;
            }
            if (bezLen > DASH_TOLERANCE) {
                currentLength -= bezLen;
                addCubic(b.p1, b.p2, b.p3);
            }
        }

        if (currentLength < DASH_TOLERANCE) updateActiveSegment();

        curPt = e;
    }

    for (const cmd of cmds) {
        if (cmd.type === 'M') {
            moveTo([cmd.pts![0], cmd.pts![1]]);
        } else if (cmd.type === 'L') {
            lineTo([cmd.pts![0], cmd.pts![1]]);
        } else if (cmd.type === 'C') {
            const p = cmd.pts!;
            cubicTo([p[0], p[1]], [p[2], p[3]], [p[4], p[5]]);
        }
    }

    return result;
}

function trimPath(cmds: PathCmd[], start: number, end: number): PathCmd[] {
    if (vCompare(start, end)) return [];
    if ((vCompare(start, 0) && vCompare(end, 1)) || (vCompare(start, 1) && vCompare(end, 0))) {
        return cmds;
    }
    const length = pathLength(cmds);
    if (length <= 0) return [];
    const MAX = Number.MAX_VALUE;
    const dash = start < end
        ? [0, length * start, (end - start) * length, MAX]
        : [length * end, (start - end) * length, (1 - start) * length, MAX];
    return dasher(cmds, dash);
}

export interface CapturedPath {
    cmds: PathCmd[];
    matrix: Mat3;
}

export interface PaintItem {
    cmds: PathCmd[];
    matrix: Mat3;
}

export interface PaintRec {
    shape: ParsedShape;
    items: PaintItem[];
    trims: ParsedShape[];
    matrix: Mat3;
    alpha: number;
}

export interface WalkState {
    paths: CapturedPath[];
    paints: PaintRec[];
    repeatCopies: RepeatCopyRec[];
}

export interface RepeatCopyRec {
    shape: ParsedShape;
    content: ParsedShape[];
    mat: Mat3;
    alpha: number;
}

function repeaterMatrix(tr: ParsedTransform | undefined, frame: number, n: number): Mat3 {
    const pos = tr ? resolveProp(tr.position, frame, [0, 0]) : [0, 0];
    const anchor = tr ? resolveProp(tr.anchor, frame, [0, 0]) : [0, 0];
    const rot = tr ? toNumber(resolveProp(tr.rotation, frame, 0)) : 0;
    const scale = tr ? resolveProp(tr.scale, frame, [100, 100]) : [100, 100];
    const sx = Math.pow(toNumber(scale[0]) / 100, n);
    const sy = Math.pow(toNumber(scale[1]) / 100, n);
    let m = matTranslate(toNumber(pos[0]) * n + toNumber(anchor[0]), toNumber(pos[1]) * n + toNumber(anchor[1]));
    m = matMul(m, matScale(sx, sy));
    m = matMul(m, matRotate(rot * n));
    m = matMul(m, matTranslate(-toNumber(anchor[0]), -toNumber(anchor[1])));
    return m;
}

function maxPropertyNumber(prop: ParsedProperty | undefined, fallback: number): number {
    if (!prop) return fallback;
    let m = fallback;
    const consider = (v: any) => {
        const n = Array.isArray(v) ? v[0] : v;
        if (typeof n === 'number' && Number.isFinite(n) && n > m) m = n;
    };
    consider(prop.value);
    for (const k of prop.keyframes || []) {
        consider(k.s);
        if (k.e !== undefined) consider(k.e);
    }
    return m;
}

const REPEATER_DRAW_BUDGET = 200000;
let repeaterDraws = 0;

function renderRepeatCopies(ctx: CanvasRenderingContext2D, rec: RepeatCopyRec, frame: number) {
    const r = rec.shape;
    const copiesFloat = toNumber(resolveProp(r.copies, frame, 0));
    if (!Number.isFinite(copiesFloat) || copiesFloat <= 0) return;

    const maxCopy = maxPropertyNumber(r.copies, 0);
    const maxCopies = !Number.isFinite(maxCopy) || maxCopy <= 0 ? 0 : Math.min(10000, Math.trunc(maxCopy));
    if (maxCopies <= 0) return;
    const offsetRaw = toNumber(resolveProp(r.copiesOffset, frame, 0));
    const offset = Number.isFinite(offsetRaw) ? offsetRaw : 0;
    const tr = r.transform;
    const so = tr ? toNumber(resolveProp(tr.startOpacity, frame, 100)) / 100 : 1;
    const eo = tr ? toNumber(resolveProp(tr.endOpacity, frame, 100)) / 100 : 1;
    const visible = Math.trunc(copiesFloat);
    for (let i = 0; i < maxCopies; i++) {
        if (repeaterDraws >= REPEATER_DRAW_BUDGET) break;
        repeaterDraws += 1;
        let alpha = rec.alpha * (so + (eo - so) * (i / copiesFloat));
        if (i >= visible) alpha = 0;
        if (alpha <= 0) continue;
        const copyMat = matMul(rec.mat, repeaterMatrix(tr, frame, i + offset));
        const w: WalkState = { paths: [], paints: [], repeatCopies: [] };
        walkShapeGroup(rec.content, frame, copyMat, alpha, w, 0);
        for (const c of w.repeatCopies) renderRepeatCopies(ctx, c, frame);
        drawPaints(ctx, w.paints, frame);
    }
}

export function walkShapeGroup(shapes: ParsedShape[], frame: number, mat: Mat3, alpha: number, walk: WalkState, start: number) {
    for (let i = shapes.length - 1; i >= 0; i--) {
        if (shapes[i].type !== 'repeater') continue;
        walk.repeatCopies.push({ shape: shapes[i], content: shapes.slice(0, i), mat, alpha });
        const after = shapes.slice(i + 1);
        if (after.length > 0) walkShapeGroup(after, frame, mat, alpha, walk, walk.paths.length);
        return;
    }

    const pendingPaints: { shape: ParsedShape; matrix: Mat3; alpha: number; cutoff: number }[] = [];
    const trimEntries: { shape: ParsedShape; geomCount: number }[] = [];

    for (const shape of shapes) {
        const type = shape.type;

        if (type === 'transform') continue;

        if (type === 'group') {
            let gMat = mat;
            let gAlpha = alpha;
            const kids: ParsedShape[] = [];
            for (const child of shape.children || []) {
                if (child.type === 'transform') {
                    gMat = matMul(mat, matFromTransform(child, frame));
                    gAlpha = alpha * (toNumber(resolveProp(child.opacity, frame, 100)) / 100);
                } else {
                    kids.push(child);
                }
            }
            walkShapeGroup(kids, frame, gMat, gAlpha, walk, walk.paths.length);
            continue;
        }

        if (type === 'trim') {
            trimEntries.push({ shape, geomCount: walk.paths.length - start });
            continue;
        }

        if (type === 'fill' || type === 'stroke' || type === 'gradientFill' || type === 'gradientStroke') {
            const paintAlpha = alpha * (toNumber(resolveProp(shape.opacity, frame, 100)) / 100);
            pendingPaints.push({ shape, matrix: mat, alpha: paintAlpha, cutoff: walk.paths.length });
            continue;
        }

        if (type === 'merge') continue;

        const cmds = shapeCmds(shape, frame);
        if (cmds) {
            walk.paths.push({ cmds, matrix: mat });
        }
    }

    for (const p of pendingPaints) {
        const ownCount = p.cutoff - start;
        const items: PaintItem[] = [];
        for (let i = 0; i < ownCount; i++) {
            items.push({ cmds: walk.paths[start + i].cmds, matrix: walk.paths[start + i].matrix });
        }
        for (const te of trimEntries) {
            if (te.geomCount <= 0) continue;
            applyTrimToItems(items, te.shape, frame, Math.min(te.geomCount, ownCount));
        }
        walk.paints.push({ shape: p.shape, items, trims: [], matrix: p.matrix, alpha: p.alpha });
    }
}

function applyTrimToItems(items: PaintItem[], trim: ParsedShape, frame: number, limit: number): void {
    const sRaw = toNumber(resolveProp(trim.start, frame, 0));
    const eRaw = toNumber(resolveProp(trim.end, frame, 100));
    const oRaw = toNumber(resolveProp(trim.offset, frame, 0));
    const [start, end] = trimSegment(sRaw, eRaw, oRaw);
    const scope = items.slice(0, limit);

    if (vCompare(start, end)) {
        for (const it of scope) it.cmds = [];
        return;
    }
    if (vCompare(Math.abs(start - end), 1)) return;

    if (trim.trimMode === 'individually') {
        for (const it of scope) {
            it.cmds = trimPath(it.cmds, start, end);
        }
        return;
    }

    let totalLength = 0;
    for (const it of scope) totalLength += pathLength(it.cmds);
    const startLen = totalLength * start;
    const endLen = totalLength * end;

    if (startLen < endLen) {
        let curLen = 0;
        for (const it of scope) {
            if (curLen > endLen) {
                it.cmds = [];
                continue;
            }
            const len = pathLength(it.cmds);
            if (len <= 0) {
                curLen += len;
                continue;
            }
            if (curLen < startLen && curLen + len < startLen) {
                curLen += len;
                it.cmds = [];
                continue;
            }
            if (startLen <= curLen && endLen >= curLen + len) {
                curLen += len;
                continue;
            }
            const localStart = (startLen > curLen ? startLen - curLen : 0) / len;
            const localEnd = (curLen + len < endLen ? len : endLen - curLen) / len;
            it.cmds = trimPath(it.cmds, localStart, localEnd);
            curLen += len;
        }
        return;
    }

    let acc = 0;
    for (const it of scope) {
        const len = pathLength(it.cmds);
        if (len <= 0) {
            acc += len;
            continue;
        }
        const segStart = acc;
        const segEnd = acc + len;
        acc = segEnd;

        const pieces: Array<[number, number]> = [];
        if (endLen > 0) {
            const a = Math.max(segStart, 0);
            const b = Math.min(segEnd, endLen);
            if (b > a) pieces.push([a - segStart, b - segStart]);
        }
        if (segEnd > startLen && startLen <= totalLength) {
            const a = Math.max(segStart, startLen);
            const b = Math.min(segEnd, totalLength);
            if (b > a) pieces.push([a - segStart, b - segStart]);
        }
        if (pieces.length === 0) {
            it.cmds = [];
            continue;
        }
        let cmds: PathCmd[] = [];
        for (const [ls, le] of pieces) {
            if (le - ls <= 0) continue;
            cmds.push(...trimPath(it.cmds, ls / len, le / len));
        }
        it.cmds = cmds;
    }
}

const colorStyleCache = new Map<number, string>();

function cachedColorStyle(color: any, alpha: number): string {
    let key: number | null = null;
    let colorAlpha = 1;
    if (typeof color === 'number') {
        key = ((color & 0xffffff) << 8) >>> 0;
    } else if (Array.isArray(color) && color.length >= 3) {
        const r = Math.round(color[0] * 255);
        const g = Math.round(color[1] * 255);
        const b = Math.round(color[2] * 255);
        if (color.length > 3) colorAlpha = color[3];
        key = (((r << 16) | (g << 8) | b) << 8) >>> 0;
    }
    if (key === null) return colorToStyle(color, alpha);
    const a = Math.max(0, Math.min(255, Math.round(alpha * colorAlpha * 255)));
    const full = (key | a) >>> 0;
    let style = colorStyleCache.get(full);
    if (style === undefined) {
        if (colorStyleCache.size >= 4096) colorStyleCache.clear();
        style = colorToStyle(color, alpha);
        colorStyleCache.set(full, style);
    }
    return style;
}

function paintColorStyle(paint: PaintRec, frame: number): string {
    return cachedColorStyle(resolveProp(paint.shape.color, frame, [0, 0, 0]), paint.alpha);
}

function addGradientStop(grad: CanvasGradient, off: number, r: number, g: number, b: number, a: number): void {
    if (!Number.isFinite(off) || !Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b) || !Number.isFinite(a)) return;
    const cr = Math.max(0, Math.min(255, Math.round(r)));
    const cg = Math.max(0, Math.min(255, Math.round(g)));
    const cb = Math.max(0, Math.min(255, Math.round(b)));
    const ca = Math.max(0, Math.min(1, a));
    grad.addColorStop(Math.max(0, Math.min(1, off)), `rgba(${cr},${cg},${cb},${ca})`);
}

function paintGradient(ctx: CanvasRenderingContext2D, paint: PaintRec, frame: number, local = false): CanvasGradient | null {
    const g = paint.shape.gradient;
    if (!g) return null;
    const start = resolveProp(g.startPoint, frame, [0, 0]);
    const end = resolveProp(g.endPoint, frame, [0, 0]);
    const s = local
        ? [toNumber(start[0]), toNumber(start[1])]
        : matApply(paint.matrix, toNumber(start[0]), toNumber(start[1]));
    const e = local
        ? [toNumber(end[0]), toNumber(end[1])]
        : matApply(paint.matrix, toNumber(end[0]), toNumber(end[1]));
    let grad: CanvasGradient;
    if (g.type === 2) {
        const r = Math.hypot(e[0] - s[0], e[1] - s[1]);
        if (r <= 0) return null;
        grad = ctx.createRadialGradient(s[0], s[1], 0, s[0], s[1], r);
    } else {
        grad = ctx.createLinearGradient(s[0], s[1], e[0], e[1]);
    }
    const stops = resolveProp(g.stops, frame, []);
    const alpha = paint.alpha;
    if (Array.isArray(stops)) {
        const flat = Array.isArray(stops[0]);
        if (flat) {
            for (const entry of stops) {
                const off = toNumber(entry[0]);
                const a = entry.length > 4 ? toNumber(entry[4]) * alpha : alpha;
                addGradientStop(grad, off, entry[1] * 255, entry[2] * 255, entry[3] * 255, a);
            }
        } else {
            const pointCount = g.colorPoints && g.colorPoints > 0 ? g.colorPoints : 0;
            const total = stops.length;
            let colorLen = -1;
            if (pointCount > 0) {
                if (total === pointCount * 4) colorLen = total;
                else if (total === pointCount * 5) colorLen = -2;
                else if (total > pointCount * 4 && (total - pointCount * 4) % 2 === 0) colorLen = pointCount * 4;
            }
            if (colorLen === -2) {
                for (let i = 0; i + 4 < total; i += 5) {
                    const off = toNumber(stops[i]);
                    const r = Math.round(toNumber(stops[i + 1]) * 255);
                    const g2 = Math.round(toNumber(stops[i + 2]) * 255);
                    const b = Math.round(toNumber(stops[i + 3]) * 255);
                    const a = toNumber(stops[i + 4]) * alpha;
                    addGradientStop(grad, off, r, g2, b, a);
                }
            } else if (colorLen > 0) {
                const alphaStops: Array<[number, number]> = [];
                for (let i = colorLen; i + 1 < total; i += 2) {
                    alphaStops.push([toNumber(stops[i]), toNumber(stops[i + 1])]);
                }
                const sampleAlpha = (pos: number): number => {
                    if (alphaStops.length === 0) return 1;
                    if (pos <= alphaStops[0][0]) return alphaStops[0][1];
                    const last = alphaStops[alphaStops.length - 1];
                    if (pos >= last[0]) return last[1];
                    for (let i = 1; i < alphaStops.length; i++) {
                        const prev = alphaStops[i - 1];
                        const next = alphaStops[i];
                        if (pos <= next[0]) {
                            const span = next[0] - prev[0];
                            if (span <= 0) return prev[1];
                            return prev[1] + (next[1] - prev[1]) * ((pos - prev[0]) / span);
                        }
                    }
                    return last[1];
                };
                for (let i = 0; i + 3 < colorLen; i += 4) {
                    const off = toNumber(stops[i]);
                    const r = Math.round(toNumber(stops[i + 1]) * 255);
                    const g2 = Math.round(toNumber(stops[i + 2]) * 255);
                    const b = Math.round(toNumber(stops[i + 3]) * 255);
                    const a = Math.max(0, Math.min(1, sampleAlpha(off))) * alpha;
                    addGradientStop(grad, off, r, g2, b, a);
                }
            } else {
                let channels = 4;
                if (pointCount > 0 && stops.length % pointCount === 0) {
                    const perPoint = stops.length / pointCount;
                    if (perPoint === 4 || perPoint === 5) channels = perPoint;
                }
                const hasAlpha = channels === 5;
                for (let i = 0; i + 3 < stops.length; i += channels) {
                    const off = toNumber(stops[i]);
                    const r = Math.round(toNumber(stops[i + 1]) * 255);
                    const g2 = Math.round(toNumber(stops[i + 2]) * 255);
                    const b = Math.round(toNumber(stops[i + 3]) * 255);
                    const a = hasAlpha ? toNumber(stops[i + 4]) * alpha : alpha;
                    addGradientStop(grad, off, r, g2, b, a);
                }
            }
        }
    }
    return grad;
}

const localGradientCache = new WeakMap<ParsedShape, { alpha: number; grad: CanvasGradient }>();

function paintGradientLocal(ctx: CanvasRenderingContext2D, paint: PaintRec, frame: number): CanvasGradient | null {
    const g = paint.shape.gradient;
    if (!g) return null;
    const cacheable = propIsStatic(g.startPoint) && propIsStatic(g.endPoint) && propIsStatic(g.stops);
    if (cacheable) {
        const hit = localGradientCache.get(paint.shape);
        if (hit && hit.alpha === paint.alpha) return hit.grad;
    }
    const grad = paintGradient(ctx, paint, frame, true);
    if (grad && cacheable) localGradientCache.set(paint.shape, { alpha: paint.alpha, grad });
    return grad;
}

function paintFillStyle(ctx: CanvasRenderingContext2D, paint: PaintRec, frame: number, local: boolean): void {
    const grad = local ? paintGradientLocal(ctx, paint, frame) : paintGradient(ctx, paint, frame);
    ctx.fillStyle = grad || paintColorStyle(paint, frame);
}

function paintStrokeStyle(ctx: CanvasRenderingContext2D, paint: PaintRec, frame: number, local: boolean): void {
    const grad = local ? paintGradientLocal(ctx, paint, frame) : paintGradient(ctx, paint, frame);
    ctx.strokeStyle = grad || paintColorStyle(paint, frame);
}

function applyStrokeProps(ctx: CanvasRenderingContext2D, paint: PaintRec, frame: number, scale: number): number {
    const width = toNumber(resolveProp(paint.shape.strokeWidth, frame, 0)) * scale;
    if (!(width > 0)) return 0;
    ctx.lineWidth = width;
    const lc = paint.shape.lineCap;
    if (lc != null) ctx.lineCap = (['butt', 'round', 'square'][lc - 1] || 'butt') as CanvasLineCap;
    const lj = paint.shape.lineJoin;
    if (lj != null) ctx.lineJoin = (['miter', 'round', 'bevel'][lj - 1] || 'miter') as CanvasLineJoin;
    if (paint.shape.miterLimit != null) ctx.miterLimit = paint.shape.miterLimit;
    const dashValues: number[] = [];
    let dashOffset = 0;
    if (paint.shape.dashes) {
        for (const d of paint.shape.dashes) {
            const v = toNumber(resolveProp(d.value, frame, 0));
            if (!Number.isFinite(v) || v < 0) {
                dashValues.length = 0;
                break;
            }
            if (d.name === 'o') dashOffset = v * scale;
            else dashValues.push(v * scale);
        }
    }
    let pattern: number[] | null = dashValues.length > 0 ? dashValues : null;
    if (pattern) {
        let noLength = true;
        let noGap = true;
        for (let i = 0; i < pattern.length; i += 2) {
            if (!vIsZero(pattern[i])) noLength = false;
            if (!vIsZero(pattern[i + 1])) noGap = false;
        }
        if (noLength) return 0;
        if (noGap) pattern = null;
    }
    if (pattern) {
        ctx.setLineDash(pattern);
        ctx.lineDashOffset = dashOffset;
        return 2;
    }
    return 1;
}

function drawPaints(ctx: CanvasRenderingContext2D, paints: PaintRec[], frame: number) {
    for (let i = paints.length - 1; i >= 0; i--) {
        const paint = paints[i];
        const type = paint.shape.type;
        const isFill = type === 'fill' || type === 'gradientFill';
        const single = HAS_PATH2D && paint.items.length === 1 && paint.items[0].cmds.length > 0 ? paint.items[0] : null;
        const uniform = single !== null && matIsUniform(single.matrix);
        const fast = single !== null && (isFill ? !paint.shape.gradient || uniform : uniform);
        const m = single ? single.matrix : null;
        const path = single ? localPath(single.cmds) : null;

        if (fast && m) {
            if (isFill) {
                tsProf.fills++;
                paintFillStyle(ctx, paint, frame, true);
                ctx.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
                ctx.fill(path!, paint.shape.fillRule === 'evenodd' ? 'evenodd' : 'nonzero');
            } else {
                tsProf.strokes++;
                paintStrokeStyle(ctx, paint, frame, true);
                const dash = applyStrokeProps(ctx, paint, frame, 1);
                if (dash !== 0) {
                    ctx.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
                    ctx.stroke(path!);
                    if (dash === 2) {
                        ctx.setLineDash([]);
                        ctx.lineDashOffset = 0;
                    }
                }
            }
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            continue;
        }

        let combined: Path2D | null = null;
        let drew = false;
        if (HAS_PATH2D) {
            combined = new Path2D();
            for (const it of paint.items) {
                if (it.cmds.length === 0) continue;
                combined.addPath(localPath(it.cmds), matrixTransform(it.matrix));
                drew = true;
            }
        } else {
            ctx.beginPath();
            for (const it of paint.items) {
                if (it.cmds.length === 0) continue;
                if (drawCmdsTransformed(ctx, it.cmds, it.matrix)) drew = true;
            }
        }
        if (!drew) continue;

        if (isFill) {
            tsProf.fills++;
            paintFillStyle(ctx, paint, frame, false);
            const rule = paint.shape.fillRule === 'evenodd' ? 'evenodd' : 'nonzero';
            if (combined) ctx.fill(combined, rule);
            else ctx.fill(rule);
        } else {
            tsProf.strokes++;
            paintStrokeStyle(ctx, paint, frame, false);
            const dash = applyStrokeProps(ctx, paint, frame, matScaleOf(paint.matrix));
            if (dash === 0) continue;
            if (combined) ctx.stroke(combined);
            else ctx.stroke();
            if (dash === 2) {
                ctx.setLineDash([]);
                ctx.lineDashOffset = 0;
            }
        }
    }
}

const walkPool: WalkState[] = [];

function acquireWalk(): WalkState {
    const walk = walkPool.pop();
    if (!walk) return { paths: [], paints: [], repeatCopies: [] };
    walk.paths.length = 0;
    walk.paints.length = 0;
    walk.repeatCopies.length = 0;
    return walk;
}

function releaseWalk(walk: WalkState): void {
    walk.paths.length = 0;
    walk.paints.length = 0;
    walk.repeatCopies.length = 0;
    if (walkPool.length < 16) walkPool.push(walk);
}

function renderShapes(ctx: CanvasRenderingContext2D, shapes: ParsedShape[], frame: number, mat: Mat3, alpha = 1) {
    const t0 = TS_PROF ? performance.now() : 0;
    const walk = acquireWalk();
    try {
        walkShapeGroup(shapes, frame, mat, alpha, walk, 0);
        const t1 = TS_PROF ? performance.now() : 0;
        for (const copy of walk.repeatCopies) renderRepeatCopies(ctx, copy, frame);
        drawPaints(ctx, walk.paints, frame);
        if (TS_PROF) {
            const t2 = performance.now();
            tsProf.walkMs += t1 - t0;
            tsProf.paintMs += t2 - t1;
        }
    } finally {
        releaseWalk(walk);
    }
}

export function layerVisible(layer: ParsedLayer, frame: number): boolean {
    if (layer.inFrame != null && frame < layer.inFrame) return false;
    if (layer.outFrame != null && frame > layer.outFrame) return false;
    return true;
}

export function layerCombinedMatrix(layer: ParsedLayer, frame: number, layerById: Map<number, ParsedLayer>, base: Mat3): Mat3 {
    const chain: Mat3[] = [];
    let parent = layer.parentIndex != null ? layerById.get(layer.parentIndex) : undefined;
    let depth = 0;
    while (parent && depth < MAX_PARENT_DEPTH) {
        chain.push(matFromTransform(parent.transform, frame));
        parent = parent.parentIndex != null ? layerById.get(parent.parentIndex) : undefined;
        depth++;
    }
    let m = base;
    for (let i = chain.length - 1; i >= 0; i--) m = matMul(m, chain[i]);
    m = matMul(m, matFromTransform(layer.transform, frame, layer.autoOrient === 1));
    return m;
}

const bufferPool = new Map<string, HTMLCanvasElement>();

let matteDepth = 0;
const MAX_BUFFER_POOL_PIXELS = 12_000_000;
let bufferPoolPixels = 0;

function getBuffer(w: number, h: number, tag: string): HTMLCanvasElement {
    tsProf.buffers++;
    const key = tag + ':' + w + 'x' + h;
    let c = bufferPool.get(key);
    if (c) {
        bufferPool.delete(key);
        bufferPool.set(key, c);
    } else {
        const el: HTMLCanvasElement | OffscreenCanvas = typeof document !== 'undefined'
            ? document.createElement('canvas')
            : new OffscreenCanvas(w, h);
        el.width = w;
        el.height = h;
        c = el as unknown as HTMLCanvasElement;
        bufferPool.set(key, c);
        bufferPoolPixels += w * h;
        while (bufferPoolPixels > MAX_BUFFER_POOL_PIXELS && bufferPool.size > 1) {
            const oldestKey = bufferPool.keys().next().value;
            if (oldestKey === undefined) break;
            const oldest = bufferPool.get(oldestKey)!;
            bufferPool.delete(oldestKey);
            bufferPoolPixels -= oldest.width * oldest.height;
        }
    }
    return c;
}

export function getBufferPoolStats(): { size: number; pixels: number; maxPixels: number } {
    return { size: bufferPool.size, pixels: bufferPoolPixels, maxPixels: MAX_BUFFER_POOL_PIXELS };
}

function rectOf(x: number, y: number, w: number, h: number): Rect {
    return { x, y, w, h };
}

function applyLuma(canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const data = image.data;
    for (let i = 0; i < data.length; i += 4) {
        const a = data[i + 3];
        if (a === 0) continue;
        const lum = Math.trunc(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
        data[i] = 0;
        data[i + 1] = 0;
        data[i + 2] = 0;
        data[i + 3] = lum;
    }
    ctx.putImageData(image, 0, 0);
}

export type LayerOrder = 'default' | 'reversed';

const layerIndexCache = new WeakMap<ParsedLayer[], Map<number, ParsedLayer>>();

function layerIndexMap(layers: ParsedLayer[]): Map<number, ParsedLayer> {
    let map = layerIndexCache.get(layers);
    if (!map) {
        map = new Map<number, ParsedLayer>();
        for (const l of layers) map.set(l.index, l);
        layerIndexCache.set(layers, map);
    }
    return map;
}

function renderCompLayers(
    ctx: CanvasRenderingContext2D,
    layers: ParsedLayer[],
    frame: number,
    base: Mat3,
    parentAlpha: number,
    clipRect: Rect,
    assets: ParsedAsset[],
    anim: ParsedAnimation,
    layerOrder: LayerOrder = 'default',
    hiddenLayers?: (name?: string) => boolean,
) {
    const layerById = layerIndexMap(layers);

    if (layerOrder === 'reversed') {
        const matteFor = new Map<number, ParsedLayer>();
        {
            let matte: ParsedLayer | null = null;
            for (let i = layers.length - 1; i >= 0; i--) {
                const layer = layers[i];
                if (layer.matteType) {
                    matte = layer;
                } else {
                    if (matte) matteFor.set(layer.index, matte);
                    matte = null;
                }
            }
        }

        for (let i = 0; i < layers.length; i++) {
            const layer = layers[i];
            if (layer.matteType) continue;
            if (layer.matteTarget === true && !matteFor.has(layer.index)) continue;
            if (hiddenLayers?.(layer.name)) continue;
            if (!layerVisible(layer, frame)) continue;
            const matte = matteFor.get(layer.index);
            if (matte) {
                if (layerVisible(matte, frame)) {
                    renderMattePair(ctx, matte, layer, frame, base, parentAlpha, clipRect, assets, layerById, anim, layerOrder, hiddenLayers);
                }
            } else {
                renderLayer(ctx, layer, frame, base, parentAlpha, clipRect, assets, layerById, anim, layerOrder, hiddenLayers);
            }
        }
        return;
    }

    let matte: ParsedLayer | null = null;
    for (let i = layers.length - 1; i >= 0; i--) {
        const layer = layers[i];
        if (layer.matteType) {
            matte = layer;
        } else {
            if (!matte && layer.matteTarget === true && !layer.matteType) {
                matte = null;
                continue;
            }
            if (layerVisible(layer, frame) && !hiddenLayers?.(layer.name)) {
                if (matte) {
                    if (layerVisible(matte, frame)) {
                        renderMattePair(ctx, matte, layer, frame, base, parentAlpha, clipRect, assets, layerById, anim, layerOrder, hiddenLayers);
                    }
                } else {
                    renderLayer(ctx, layer, frame, base, parentAlpha, clipRect, assets, layerById, anim, layerOrder, hiddenLayers);
                }
            }
            matte = null;
        }
    }
}

function renderMattePair(
    ctx: CanvasRenderingContext2D,
    matte: ParsedLayer,
    src: ParsedLayer,
    frame: number,
    base: Mat3,
    parentAlpha: number,
    clipRect: Rect,
    assets: ParsedAsset[],
    layerById: Map<number, ParsedLayer>,
    anim: ParsedAnimation,
    layerOrder: LayerOrder = 'default',
    hiddenLayers?: (name?: string) => boolean,
) {
    if (hiddenLayers?.(matte.name)) return;
    const w = Math.max(1, Math.ceil(clipRect.w));
    const h = Math.max(1, Math.ceil(clipRect.h));
    const localClip = rectOf(0, 0, w, h);
    const shifted = matMul(matTranslate(-clipRect.x, -clipRect.y), base);

    ++matteDepth;
    let srcCanvas: HTMLCanvasElement;
    let matteCanvas: HTMLCanvasElement;
    try {
        srcCanvas = getBuffer(w, h, 'matte-src#' + matteDepth);
        const srcCtx = srcCanvas.getContext('2d')!;
        srcCtx.setTransform(1, 0, 0, 1, 0, 0);
        srcCtx.clearRect(0, 0, w, h);
        srcCtx.save();
        srcCtx.beginPath();
        srcCtx.rect(0, 0, w, h);
        srcCtx.clip();
        renderLayer(srcCtx, src, frame, shifted, parentAlpha, localClip, assets, layerById, anim, layerOrder, hiddenLayers);
        srcCtx.restore();

        matteCanvas = getBuffer(w, h, 'matte-layer#' + matteDepth);
        const matteCtx = matteCanvas.getContext('2d')!;
        matteCtx.setTransform(1, 0, 0, 1, 0, 0);
        matteCtx.clearRect(0, 0, w, h);
        matteCtx.save();
        matteCtx.beginPath();
        matteCtx.rect(0, 0, w, h);
        matteCtx.clip();
        renderLayer(matteCtx, matte, frame, shifted, parentAlpha, localClip, assets, layerById, anim, layerOrder, hiddenLayers);
        matteCtx.restore();

        const type = matte.matteType ?? MatteType.None;
        if (type === MatteType.Luma || type === MatteType.LumaInv) {
            applyLuma(srcCanvas);
        }

        matteCtx.globalCompositeOperation = (type === MatteType.Alpha || type === MatteType.Luma)
            ? 'destination-in'
            : 'destination-out';
        matteCtx.drawImage(srcCanvas, 0, 0);
        matteCtx.globalCompositeOperation = 'source-over';

        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.drawImage(matteCanvas, clipRect.x, clipRect.y);
        ctx.restore();
    } finally {
        --matteDepth;
    }
}

function precompChildren(layer: ParsedLayer, assets: ParsedAsset[]): ParsedLayer[] {
    if (layer.refId) {
        const asset = assets.find(a => a.id === layer.refId);
        if (asset && asset.layers) return asset.layers;
    }
    return [];
}

function renderPrecomp(
    ctx: CanvasRenderingContext2D,
    layer: ParsedLayer,
    frame: number,
    m: Mat3,
    opacity: number,
    clipRect: Rect,
    assets: ParsedAsset[],
    layerById: Map<number, ParsedLayer>,
    anim: ParsedAnimation,
    layerOrder: LayerOrder = 'default',
    hiddenLayers?: (name?: string) => boolean,
) {
    const children = precompChildren(layer, assets);

    let mappedFrame: number;
    const tm = layer.timeRemap;
    if (tm) {
        const t = toNumber(interpolateKeyframes(tm, frame));
        const frameDuration = Math.max(anim.outFrame - anim.inFrame, 0);
        mappedFrame = frameDuration > 0 ? Math.round(Math.min(Math.max(t * anim.fps, 0), frameDuration)) : 0;
    } else {
        mappedFrame = frame - (layer.startTime ?? 0);
    }
    mappedFrame = layer.stretch ? Math.trunc(mappedFrame / layer.stretch) : mappedFrame;

    const hasSize = (layer.layerWidth ?? 0) > 0 && (layer.layerHeight ?? 0) > 0;
    let layerClip: Rect | null = clipRect;
    if (hasSize) {
        const [bx, by, bw, bh] = transformRectBounds(m, 0, 0, layer.layerWidth!, layer.layerHeight!);
        layerClip = intersectRect(clipRect, rectOf(bx, by, bw, bh));
    }
    if (!layerClip) return;
    if (precompDepth >= MAX_PRECOMP_DEPTH) return;

    const complexContent = children.length > 1;
    const childAlpha = complexContent ? 1 : opacity;

    precompDepth++;
    try {
        if (!vCompare(opacity, 1) && complexContent) {
            const w = Math.max(1, Math.ceil(layerClip.w));
            const h = Math.max(1, Math.ceil(layerClip.h));
            const buf = getBuffer(w, h, 'precomp#' + precompDepth);
            const bctx = buf.getContext('2d')!;
            bctx.setTransform(1, 0, 0, 1, 0, 0);
            bctx.clearRect(0, 0, w, h);
            bctx.save();
            bctx.beginPath();
            bctx.rect(0, 0, w, h);
            bctx.clip();
            renderCompLayers(
                bctx, children, mappedFrame,
                matMul(matTranslate(-layerClip.x, -layerClip.y), m),
                childAlpha, rectOf(0, 0, w, h), assets, anim, layerOrder, hiddenLayers,
            );
            bctx.restore();
            ctx.save();
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.globalAlpha = opacity;
            ctx.drawImage(buf, layerClip.x, layerClip.y);
            ctx.restore();
            return;
        }

        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.beginPath();
        ctx.rect(layerClip.x, layerClip.y, layerClip.w, layerClip.h);
        ctx.clip();
        renderCompLayers(ctx, children, mappedFrame, m, childAlpha, layerClip, assets, anim, layerOrder, hiddenLayers);
        ctx.restore();
    } finally {
        precompDepth--;
    }
}

const MAX_PRECOMP_DEPTH = 32;
let precompDepth = 0;

const imageBitmaps = new Map<string, ImageBitmap | null>();
const imageDecodes = new Map<string, Promise<ImageBitmap | null>>();
const MAX_IMAGE_BITMAPS = 200;
const MAX_IMAGE_PIXELS = 16 * 1024 * 1024;

function imageCacheKey(a: ParsedAsset): string {
    const p = a.p || '';
    let h = 0x811c9dc5;
    for (let i = 0; i < p.length; i++) {
        h ^= p.charCodeAt(i);
        h = Math.imul(h, 0x01000193);
    }
    return `${a.id}:${p.length}:${(h >>> 0).toString(16)}`;
}

function evictOldestImageCache(): void {
    if (imageBitmaps.size < MAX_IMAGE_BITMAPS) return;
    const oldest = imageBitmaps.keys().next().value;
    if (oldest === undefined) return;
    const bmp = imageBitmaps.get(oldest);
    if (bmp) {
        try { bmp.close(); } catch {}
    }
    imageBitmaps.delete(oldest);
}

function decodeImageAsset(a: ParsedAsset): ImageBitmap | null {
    if (!a.p) return null;
    const key = imageCacheKey(a);
    const cachedBmp = imageBitmaps.get(key);
    if (cachedBmp !== undefined && cachedBmp !== null) {
        imageBitmaps.delete(key);
        imageBitmaps.set(key, cachedBmp);
        return cachedBmp;
    }
    if (imageDecodes.has(key)) return null;
    const raw = a.p;
    const b64 = raw.startsWith('data:') ? raw.slice(raw.indexOf(',') + 1) : raw;
    const p = (async () => {
        try {
            if (typeof createImageBitmap !== 'function' || typeof atob !== 'function') return null;
            const bin = atob(b64);
            const bytes = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
            const bmp = await createImageBitmap(new Blob([bytes]));
            if (bmp.width * bmp.height > MAX_IMAGE_PIXELS) {
                try { bmp.close(); } catch {}
                return null;
            }
            return bmp;
        } catch {
            return null;
        } finally {
            imageDecodes.delete(key);
        }
    })();
    imageDecodes.set(key, p);
    void p.then((b) => { if (b) { evictOldestImageCache(); imageBitmaps.set(key, b); } });
    return null;
}

function renderImage(ctx: CanvasRenderingContext2D, layer: ParsedLayer, m: Mat3, opacity: number, clipRect: Rect, assets: ParsedAsset[]) {
    if (!layer.refId) return;
    const asset = assets.find((a) => a.id === layer.refId);
    if (!asset || !asset.p) return;
    const bmp = decodeImageAsset(asset);
    if (!bmp) return;
    const w = asset.w || bmp.width || 1;
    const h = asset.h || bmp.height || 1;
    if (vCompare(opacity, 1)) {
        ctx.save();
        ctx.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
        ctx.drawImage(bmp, 0, 0, w, h);
        ctx.restore();
        return;
    }
    const bw = Math.max(1, Math.ceil(clipRect.w));
    const bh = Math.max(1, Math.ceil(clipRect.h));
    const buf = getBuffer(bw, bh, 'image');
    const bctx = buf.getContext('2d')!;
    bctx.setTransform(1, 0, 0, 1, 0, 0);
    bctx.clearRect(0, 0, bw, bh);
    bctx.save();
    bctx.beginPath();
    bctx.rect(0, 0, bw, bh);
    bctx.clip();
    const m2 = matMul(matTranslate(-clipRect.x, -clipRect.y), m);
    bctx.setTransform(m2[0], m2[1], m2[2], m2[3], m2[4], m2[5]);
    bctx.drawImage(bmp, 0, 0, w, h);
    bctx.restore();
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = opacity;
    ctx.drawImage(buf, clipRect.x, clipRect.y);
    ctx.restore();
}

function renderSolid(ctx: CanvasRenderingContext2D, layer: ParsedLayer, m: Mat3, opacity: number) {
    const sw = layer.solidWidth ?? 0;
    const sh = layer.solidHeight ?? 0;
    const cmds: PathCmd[] = [
        { type: 'M', pts: [sw, 0] },
        { type: 'L', pts: [sw, sh] },
        { type: 'L', pts: [0, sh] },
        { type: 'L', pts: [0, 0] },
        { type: 'Z' },
    ];
    ctx.beginPath();
    drawCmds(ctx, transformCmds(cmds, m));
    ctx.fillStyle = colorToStyle(layer.solidColor, opacity);
    ctx.fill();
}

interface TextDoc {
    text: string;
    fontSize?: number;
    fontFamily?: string;
    fillColor?: number[];
    justify?: number;
    lineHeight?: number;
    tracking?: number;
    strokeColor?: number[];
    strokeWidth?: number;
}

function textDocAt(text: ParsedText, frame: number): TextDoc {
    const base: TextDoc = {
        text: text.text,
        fontSize: text.fontSize,
        fontFamily: text.fontFamily,
        fillColor: text.fillColor,
        justify: text.justify,
        lineHeight: text.lineHeight,
        tracking: text.tracking,
        strokeColor: text.strokeColor,
        strokeWidth: text.strokeWidth,
    };
    let cur: TextKeyframe | undefined;
    for (const k of text.keyframes ?? []) {
        if (k.at <= frame) cur = k;
        else break;
    }
    if (!cur) return base;
    return {
        text: cur.text != null ? cur.text : base.text,
        fontSize: cur.fontSize ?? base.fontSize,
        fontFamily: cur.fontFamily ?? base.fontFamily,
        fillColor: cur.fillColor ?? base.fillColor,
        justify: cur.justify ?? base.justify,
        lineHeight: cur.lineHeight ?? base.lineHeight,
        tracking: cur.tracking ?? base.tracking,
        strokeColor: cur.strokeColor ?? base.strokeColor,
        strokeWidth: cur.strokeWidth ?? base.strokeWidth,
    };
}

function renderText(ctx: CanvasRenderingContext2D, layer: ParsedLayer, m: Mat3, opacity: number, frame: number) {
    const t = layer.text;
    if (!t || !t.text) return;
    const doc = textDocAt(t, frame);
    const size = doc.fontSize && doc.fontSize > 0 ? doc.fontSize : 24;
    const rawFamily = (doc.fontFamily || '').split(',')[0]?.trim() || '';
    const keep = ['Arial', 'Helvetica', 'Verdana', 'Tahoma', 'Trebuchet MS', 'Times New Roman', 'Georgia', 'Garamond', 'Courier New', 'sans-serif', 'serif', 'monospace'];
    const font = keep.some((f) => f.toLowerCase() === rawFamily.toLowerCase()) ? rawFamily : 'sans-serif';
    ctx.save();
    const base = ctx.getTransform();
    const cm = matMul([base.a, base.b, base.c, base.d, base.e, base.f], m);
    ctx.setTransform(cm[0], cm[1], cm[2], cm[3], cm[4], cm[5]);
    ctx.font = `${size}px ${font}`;
    const justify = doc.justify ?? 0;
    ctx.textAlign = justify === 1 ? 'right' : justify === 2 ? 'center' : 'left';
    ctx.textBaseline = 'middle';
    const lh = doc.lineHeight && doc.lineHeight > 0 ? doc.lineHeight : Math.round(size * 1.2);
    const lines = String(doc.text).split('\n');
    const y0 = -((lines.length - 1) * lh) / 2;
    const strokeW = doc.strokeWidth || 0;
    const hasStroke = strokeW > 0 && !!doc.strokeColor;
    for (let i = 0; i < lines.length; i++) {
        const y = y0 + i * lh;
        if (hasStroke) {
            ctx.strokeStyle = colorToStyle(doc.strokeColor, opacity);
            ctx.lineWidth = strokeW;
            ctx.strokeText(lines[i], 0, y);
        }
        ctx.fillStyle = colorToStyle(doc.fillColor || [1, 1, 1, 1], opacity);
        ctx.fillText(lines[i], 0, y);
    }
    ctx.restore();
}

const BLEND_MAP: Record<number, GlobalCompositeOperation> = {
    1: 'multiply',
    2: 'screen',
    3: 'overlay',
    4: 'darken',
    5: 'lighten',
    6: 'color-dodge',
    7: 'color-burn',
    8: 'hard-light',
    9: 'soft-light',
    10: 'difference',
    11: 'exclusion',
    12: 'hue',
    13: 'saturation',
    14: 'color',
    15: 'luminosity',
    16: 'lighter',
};

function maskPathCmds(mk: ParsedMask, frame: number): PathCmd[] | null {
    const raw = resolveProp(mk.path, frame);
    if (!raw || typeof raw === 'string') return null;
    const contours: any[] = Array.isArray(raw) ? raw : [raw];
    const cmds: PathCmd[] = [];
    for (const ct of contours) {
        if (!ct || ct.v === undefined) continue;
        const closed = ct.c !== false;
        const varr = ct.v;
        const iarr = ct.i;
        const oarr = ct.o;
        if (!Array.isArray(varr)) continue;
        const verts: any[] = [];
        for (let j = 0; j < varr.length; j++) {
            verts.push({ v: varr[j], i: (iarr && iarr[j]) || [0, 0], o: (oarr && oarr[j]) || [0, 0] });
        }
        if (verts.length === 0) continue;
        cmds.push(...vertsToCmds(verts, closed));
    }
    if (cmds.length === 0) return null;
    return cmds;
}

function fillMaskOp(
    mctx: CanvasRenderingContext2D,
    cmds: PathCmd[],
    w: number,
    h: number,
    alpha: number,
): void {
    mctx.globalCompositeOperation = 'source-over';
    mctx.globalAlpha = alpha;
    mctx.fillStyle = '#fff';
    mctx.beginPath();
    drawCmds(mctx, cmds);
    mctx.fill();
    mctx.globalAlpha = 1;
}

function eraseMaskOp(
    mctx: CanvasRenderingContext2D,
    cmds: PathCmd[],
    w: number,
    h: number,
): void {
    mctx.globalCompositeOperation = 'destination-out';
    mctx.globalAlpha = 1;
    mctx.beginPath();
    drawCmds(mctx, cmds);
    mctx.fill();
    mctx.globalAlpha = 1;
    mctx.globalCompositeOperation = 'source-over';
}

function seedFullMask(mctx: CanvasRenderingContext2D, w: number, h: number): void {
    mctx.globalCompositeOperation = 'source-over';
    mctx.globalAlpha = 1;
    mctx.fillStyle = '#fff';
    mctx.fillRect(0, 0, w, h);
}

function intersectMaskOp(
    mctx: CanvasRenderingContext2D,
    cmds: PathCmd[],
    alpha: number,
): void {
    mctx.globalCompositeOperation = 'destination-in';
    mctx.globalAlpha = Math.max(0, Math.min(1, alpha));
    mctx.fillStyle = '#fff';
    mctx.beginPath();
    drawCmds(mctx, cmds);
    mctx.fill();
    mctx.globalAlpha = 1;
    mctx.globalCompositeOperation = 'source-over';
}

function renderLayerWithMasks(
    ctx: CanvasRenderingContext2D,
    layer: ParsedLayer,
    masks: ParsedMask[],
    frame: number,
    base: Mat3,
    parentAlpha: number,
    clipRect: Rect,
    assets: ParsedAsset[],
    layerById: Map<number, ParsedLayer>,
    anim: ParsedAnimation,
    layerOrder: LayerOrder,
    hiddenLayers?: (name?: string) => boolean,
) {
    const w = Math.max(1, Math.ceil(clipRect.w));
    const h = Math.max(1, Math.ceil(clipRect.h));
    const localClip = rectOf(0, 0, w, h);
    const shifted = matMul(matTranslate(-clipRect.x, -clipRect.y), base);

    const tagSuffix = maskNestingDepth > 0 ? '#' + maskNestingDepth : '';
    maskNestingDepth++;
    try {
        renderLayerWithMasksInner(
            ctx, layer, masks, frame, base, parentAlpha, clipRect,
            assets, layerById, anim, layerOrder, hiddenLayers,
            w, h, localClip, shifted, tagSuffix,
        );
    } finally {
        maskNestingDepth--;
    }
}

let maskNestingDepth = 0;

function renderLayerWithMasksInner(
    ctx: CanvasRenderingContext2D,
    layer: ParsedLayer,
    masks: ParsedMask[],
    frame: number,
    base: Mat3,
    parentAlpha: number,
    clipRect: Rect,
    assets: ParsedAsset[],
    layerById: Map<number, ParsedLayer>,
    anim: ParsedAnimation,
    layerOrder: LayerOrder,
    hiddenLayers: ((name?: string) => boolean) | undefined,
    w: number,
    h: number,
    localClip: Rect,
    shifted: Mat3,
    tagSuffix: string,
) {
    const content = getBuffer(w, h, 'mask-src' + tagSuffix);
    const cctx = content.getContext('2d')!;
    cctx.setTransform(1, 0, 0, 1, 0, 0);
    cctx.clearRect(0, 0, w, h);
    cctx.save();
    cctx.beginPath();
    cctx.rect(0, 0, w, h);
    cctx.clip();
    renderLayerInner(cctx, layer, frame, shifted, parentAlpha, localClip, assets, layerById, anim, layerOrder, hiddenLayers);
    cctx.restore();

    const maskCanvas = getBuffer(w, h, 'mask-layer' + tagSuffix);
    const mctx = maskCanvas.getContext('2d')!;
    mctx.setTransform(1, 0, 0, 1, 0, 0);
    mctx.clearRect(0, 0, w, h);

    let seeded = false;
    const layerMat = layerCombinedMatrix(layer, frame, layerById, base);
    const maskShifted = matMul(matTranslate(-clipRect.x, -clipRect.y), layerMat);
    for (const mk of masks) {
        const raw = maskPathCmds(mk, frame);
        if (!raw || raw.length === 0) continue;
        const cmds = transformCmds(raw, maskShifted);
        if (cmds.length === 0) continue;
        const inv = mk.inverted === true;

        if (mk.mode === MaskMode.Subtract) {
            if (!seeded) { seedFullMask(mctx, w, h); seeded = true; }
            eraseMaskOp(mctx, cmds, w, h);
        } else if (mk.mode === MaskMode.Intersect) {
            if (inv) {
                if (!seeded) { seedFullMask(mctx, w, h); seeded = true; }
                eraseMaskOp(mctx, cmds, w, h);
            } else if (!seeded) {
                fillMaskOp(mctx, cmds, w, h, toNumber(resolveProp(mk.opacity, frame, 100)) / 100);
                seeded = true;
            } else {
                intersectMaskOp(mctx, cmds, toNumber(resolveProp(mk.opacity, frame, 100)) / 100);
            }
        } else {
            if (inv) {
                if (!seeded) { seedFullMask(mctx, w, h); seeded = true; }
                eraseMaskOp(mctx, cmds, w, h);
            } else {
                fillMaskOp(mctx, cmds, w, h, toNumber(resolveProp(mk.opacity, frame, 100)) / 100);
                seeded = true;
            }
        }
    }

    if (seeded) {
        cctx.setTransform(1, 0, 0, 1, 0, 0);
        cctx.globalCompositeOperation = 'destination-in';
        cctx.drawImage(maskCanvas, 0, 0);
        cctx.globalCompositeOperation = 'source-over';

        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.drawImage(content, clipRect.x, clipRect.y);
        ctx.restore();
    } else {
        renderLayerInner(ctx, layer, frame, base, parentAlpha, clipRect, assets, layerById, anim, layerOrder, hiddenLayers);
    }
}

function renderLayer(
    ctx: CanvasRenderingContext2D,
    layer: ParsedLayer,
    frame: number,
    base: Mat3,
    parentAlpha: number,
    clipRect: Rect,
    assets: ParsedAsset[],
    layerById: Map<number, ParsedLayer>,
    anim: ParsedAnimation,
    layerOrder: LayerOrder = 'default',
    hiddenLayers?: (name?: string) => boolean,
) {
    if (!layerVisible(layer, frame)) return;

    const masks = (layer.masks || []).filter(mk => mk.mode !== MaskMode.None);
    if (masks.length > 0 && layer.type !== LayerType.Null) {
        renderLayerWithMasks(ctx, layer, masks, frame, base, parentAlpha, clipRect, assets, layerById, anim, layerOrder, hiddenLayers);
        return;
    }

    renderLayerInner(ctx, layer, frame, base, parentAlpha, clipRect, assets, layerById, anim, layerOrder, hiddenLayers);
}

function renderLayerInner(
    ctx: CanvasRenderingContext2D,
    layer: ParsedLayer,
    frame: number,
    base: Mat3,
    parentAlpha: number,
    clipRect: Rect,
    assets: ParsedAsset[],
    layerById: Map<number, ParsedLayer>,
    anim: ParsedAnimation,
    layerOrder: LayerOrder = 'default',
    hiddenLayers?: (name?: string) => boolean,
) {
    if (!layerVisible(layer, frame)) return;
    tsProf.layers++;

    const m = layerCombinedMatrix(layer, frame, layerById, base);

    const opacity = parentAlpha * (toNumber(resolveProp(layer.transform.opacity, frame, 100)) / 100);
    if (vIsZero(opacity)) return;

    const mappedBlend = layer.blendMode ? BLEND_MAP[layer.blendMode] : undefined;
    const prevGco = mappedBlend ? ctx.globalCompositeOperation : null;
    if (mappedBlend) ctx.globalCompositeOperation = mappedBlend;
    try {
        if (layer.type === LayerType.Shape) {
            if (!mappedBlend) {
                renderShapes(ctx, layer.shapes || [], frame, m, opacity);
            } else if (vCompare(opacity, 1)) {
                renderShapes(ctx, layer.shapes || [], frame, m);
            } else {
                const w = Math.max(1, Math.ceil(clipRect.w));
                const h = Math.max(1, Math.ceil(clipRect.h));
                const buf = getBuffer(w, h, 'shape');
                const bctx = buf.getContext('2d')!;
                bctx.setTransform(1, 0, 0, 1, 0, 0);
                bctx.clearRect(0, 0, w, h);
                bctx.save();
                bctx.beginPath();
                bctx.rect(0, 0, w, h);
                bctx.clip();
                renderShapes(bctx, layer.shapes || [], frame, matMul(matTranslate(-clipRect.x, -clipRect.y), m));
                bctx.restore();
                ctx.save();
                ctx.setTransform(1, 0, 0, 1, 0, 0);
                ctx.globalAlpha = opacity;
                ctx.drawImage(buf, clipRect.x, clipRect.y);
                ctx.restore();
            }
        } else if (layer.type === LayerType.Precomp) {
            renderPrecomp(ctx, layer, frame, m, opacity, clipRect, assets, layerById, anim, layerOrder, hiddenLayers);
        } else if (layer.type === LayerType.Solid) {
            renderSolid(ctx, layer, m, opacity);
        } else if (layer.type === LayerType.Text) {
            renderText(ctx, layer, m, opacity, frame);
        } else if (layer.type === LayerType.Image) {
            renderImage(ctx, layer, m, opacity, clipRect, assets);
        }
    } finally {
        if (prevGco !== null && mappedBlend) ctx.globalCompositeOperation = prevGco;
    }
}

const staticAnimCache = new WeakMap<ParsedAnimation, boolean>();
const staticFrameCache = new WeakMap<HTMLCanvasElement, { anim: ParsedAnimation; w: number; h: number }>();

function isStaticAnimation(anim: ParsedAnimation): boolean {
    let v = staticAnimCache.get(anim);
    if (v === undefined) {
        v = !hasAnimatedProperties(anim);
        staticAnimCache.set(anim, v);
    }
    return v;
}

export function renderFrame(
    canvas: HTMLCanvasElement,
    anim: ParsedAnimation,
    frame: number,
    dpr: number,
    displayW?: number,
    displayH?: number,
    layerOrder: LayerOrder = 'default',
    hiddenLayers?: (name?: string) => boolean,
) {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    repeaterDraws = 0;

    const dispW = displayW ?? (canvas.clientWidth || anim.width);
    const dispH = displayH ?? (canvas.clientHeight || anim.height);
    if (dispW === 0 || dispH === 0) return;
    const scale = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;

    const w = Math.round(dispW * scale);
    const h = Math.round(dispH * scale);
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;

    const cacheable = layerOrder === 'default' && !hiddenLayers && isStaticAnimation(anim);
    if (cacheable) {
        const cached = staticFrameCache.get(canvas);
        if (cached && cached.anim === anim && cached.w === w && cached.h === h) return;
    }

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const root = compositionMatrix(anim, canvas.width, canvas.height);
    const clip: Rect = { x: 0, y: 0, w: canvas.width, h: canvas.height };
    const t0 = TS_PROF ? performance.now() : 0;
    renderCompLayers(ctx, anim.layers, frame, root, 1, clip, anim.assets, anim, layerOrder, hiddenLayers);
    if (TS_PROF) {
        tsProf.ms += performance.now() - t0;
        tsProf.frames++;
        tsProfFlush();
    }
    if (cacheable) staticFrameCache.set(canvas, { anim, w, h });
}

const frameCacheIds = new WeakMap<ParsedAnimation, number>();
let nextFrameCacheId = 1;
const frameCacheEntries = new Map<string, ImageData>();
let frameCacheBytes = 0;
const FRAME_CACHE_MAX_BYTES = 32 * 1024 * 1024;

export function renderFrameCached(
    canvas: HTMLCanvasElement,
    anim: ParsedAnimation,
    frame: number,
    dpr: number,
    displayW?: number,
    displayH?: number,
    layerOrder: LayerOrder = 'default',
    hiddenLayers?: (name?: string) => boolean,
): ImageData | null {
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    if (layerOrder !== 'default' || hiddenLayers) {
        renderFrame(canvas, anim, frame, dpr, displayW, displayH, layerOrder, hiddenLayers);
        return ctx.getImageData(0, 0, canvas.width, canvas.height);
    }
    const dispW = displayW ?? (canvas.clientWidth || anim.width);
    const dispH = displayH ?? (canvas.clientHeight || anim.height);
    if (dispW === 0 || dispH === 0) return null;
    const scale = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
    const w = Math.round(dispW * scale);
    const h = Math.round(dispH * scale);
    let id = frameCacheIds.get(anim);
    if (id === undefined) {
        id = nextFrameCacheId++;
        frameCacheIds.set(anim, id);
    }
    const key = `${id}:${frame}:${w}x${h}`;
    const hit = frameCacheEntries.get(key);
    if (hit) {
        frameCacheEntries.delete(key);
        frameCacheEntries.set(key, hit);
        return hit;
    }
    renderFrame(canvas, anim, frame, dpr, displayW, displayH);
    if (canvas.width !== w || canvas.height !== h) return null;
    const data = ctx.getImageData(0, 0, w, h);
    tsProf.readbacks++;
    frameCacheEntries.set(key, data);
    frameCacheBytes += data.data.length;
    while (frameCacheBytes > FRAME_CACHE_MAX_BYTES) {
        const oldest = frameCacheEntries.keys().next().value;
        if (oldest === undefined) break;
        const entry = frameCacheEntries.get(oldest)!;
        frameCacheEntries.delete(oldest);
        frameCacheBytes -= entry.data.length;
    }
    return data;
}

export function compositionMatrix(anim: ParsedAnimation, w: number, h: number): Mat3 {
    const sx = w / anim.width;
    const sy = h / anim.height;
    const scale = Math.min(sx, sy);
    const tx = (w - anim.width * scale) / 2;
    const ty = (h - anim.height * scale) / 2;
    return matMul(matTranslate(tx, ty), matScale(scale, scale));
}
