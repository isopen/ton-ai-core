import { BasePlugin, type BasePluginConfig } from '@ton-ai/core';
import { getLogger } from '@ton-ai/gram-debug';
import { parseTgs, configureModelCacheSize, layerInfo } from './parser.js';
import type { ParseOptions } from './parser.js';
import { interpolateKeyframes } from './keyframes.js';
import { setValue, matchKeyPath, Property } from './keypath.js';
import type { PropertyValue } from './keypath.js';
import type { ParsedAnimation, ParsedProperty } from './types.js';
export type {
    TgsAnimation, TgsLayer, TgsShape, TgsAsset, TgsMask, TgsTransform, TgsText,
    TgsValue, TgsEasing, TgsKeyframe, TgsMarker, TgsGradient, TgsDash, TgsTextKeyframe,
    ParsedAnimation, ParsedLayer, ParsedTransform, ParsedProperty, ParsedKeyframe,
    ParsedShape, ParsedAsset, ParsedMask, ParsedText, ParsedGradient, ParsedDash,
    ParsedMarker, LayerInfo, CubicBezierEasing,
} from './types.js';
export type { ParseOptions } from './parser.js';
export type { FrameInfo, PropertyValue } from './keypath.js';
export {
    parseTgs, configureModelCacheSize, layerInfo, analyzeTgsFeatures,
} from './parser.js';
export type { TgsFeatureReport } from './parser.js';
export { interpolateKeyframes, lerpValue, parseValue } from './keyframes.js';
export { hasAnimatedProperties } from './static-check.js';
export { setValue, matchKeyPath, getOverride, Property } from './keypath.js';
export { CubicBezier, buildEasing } from './easing.js';
export { bezierLength, bezierPointAt, bezierTAtLength, bezierSplit } from './bezier.js';
export { renderFrame } from './renderer.js';
export { renderFrameGL } from './gl-renderer.js';
export type { LayerOrder } from './renderer.js';
export {
    LayerType, MatteType, MaskMode, GradientType,
} from './types.js';
export { initTgsWasm, isTgsWasmActive, deinitTgsWasm, enableTgsWasmLogging, isTgsWasmSimd, isWasmSimdSupported } from '../rust/wasm.js';
export { getWasmTgsRenderClass, isTgsNativeRenderActive, wasmCreateTgsRender, wasmRenderTgsFrameBytes, tgsWasmRenderSupports } from '../rust/wasm.js';
export type { TgsWasmRender, TgsWasmRenderClass } from '../rust/wasm.js';

const GZIP_MAGIC: [number, number] = [0x1f, 0x8b];
const MAX_DECOMPRESSED_BYTES = 16 * 1024 * 1024;

export async function inflateTgs(data: Uint8Array): Promise<string> {
    if (data.length < 2 || data[0] !== GZIP_MAGIC[0] || data[1] !== GZIP_MAGIC[1]) {
        return new TextDecoder().decode(data);
    }
    const g: any = globalThis;
    const DecompressionStream = g.DecompressionStream;
    if (!DecompressionStream) {
        throw new Error('DecompressionStream not available in this environment');
    }
    const ds = new DecompressionStream('gzip');
    const reader = ds.readable.getReader();
    const writer = ds.writable.getWriter();

    const writeDone = (async () => {
        await writer.ready;
        await writer.write(data);
        await writer.close();
    })();
    writeDone.catch(() => undefined);
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.length > 0) {
            chunks.push(value);
            total += value.length;
            if (total > MAX_DECOMPRESSED_BYTES) {
                await reader.cancel().catch(() => undefined);
                throw new Error('TGS payload exceeds size limit');
            }
        }
    }
    await writeDone;
    const merged = new Uint8Array(total);
    let off = 0;
    for (const c of chunks) {
        merged.set(c, off);
        off += c.length;
    }
    return new TextDecoder().decode(merged);
}

export async function loadTgs(data: string | Uint8Array, options?: ParseOptions): Promise<ParsedAnimation> {
    const json = typeof data === 'string' ? data : await inflateTgs(data);
    return parseTgs(json, options);
}

export function frameAtPos(animation: ParsedAnimation, pos: number): number {
    if (!Number.isFinite(pos)) pos = 0;
    const total = animation.outFrame - animation.inFrame;
    let frame = animation.inFrame + Math.floor(pos * total);
    if (frame < animation.inFrame) frame = animation.inFrame;
    if (frame > animation.outFrame) frame = animation.outFrame;
    return frame;
}

interface TgsParserConfig extends BasePluginConfig {
    cacheSize?: number;
}

export class TgsPlugin extends BasePlugin<TgsParserConfig> {
    readonly metadata = {
        name: 'tgs',
        version: '0.1.0',
        description: 'TGS (Telegram Lottie) parser and renderer',
    };

    parse(json: string, options?: ParseOptions) {
        return parseTgs(json, options);
    }

    interpolate(property: ParsedProperty, frame: number) {
        return interpolateKeyframes(property, frame);
    }

    setValue(animation: ParsedAnimation, keypath: string, propType: Property, value: PropertyValue): void {
        setValue(animation, keypath, propType, value);
    }

    frameAtPos(animation: ParsedAnimation, pos: number): number {
        return frameAtPos(animation, pos);
    }

    layers(animation: ParsedAnimation) {
        return layerInfo(animation);
    }

    protected async onInit(): Promise<void> {
        const size = this.config?.cacheSize;
        if (typeof size === 'number') configureModelCacheSize(size);
        getLogger('tgs').info('TGS Parser initialized');
    }
}
