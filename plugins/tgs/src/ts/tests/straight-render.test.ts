import { strict as assert } from 'assert';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = join(__dirname, '..', '..', '..', '..', '..');
const GLUE = join(ROOT, 'plugins', 'tgs', 'src', 'rust', 'wasm', 'tgs_wasm.js');
const FIXTURE = join(__dirname, 'fixtures', 'emoji_shock.json');

function runModule(lines: string[]): string {
    return execFileSync(process.execPath, ['--input-type=module', '-e', lines.join('\n')], {
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
    }).trim();
}

describe('tgs WASM straight render', () => {
    test('renderStraight matches premultiplied output unpremultiplied in JS', () => {
        const stdout = runModule([
            `import { readFileSync } from 'node:fs';`,
            `const glue = await import(${JSON.stringify(pathToFileURL(GLUE).href)});`,
            `const json = readFileSync(${JSON.stringify(FIXTURE)}, 'utf8');`,
            `const inv = new Uint32Array(256);`,
            `for (let a = 1; a < 256; a++) inv[a] = Math.round((255 * 65536) / a);`,
            `const unpremul = (src, dst) => {`,
            `  for (let i = 0; i < src.length; i += 4) {`,
            `    const a = src[i + 3];`,
            `    if (a === 255) { dst[i] = src[i]; dst[i + 1] = src[i + 1]; dst[i + 2] = src[i + 2]; dst[i + 3] = 255; }`,
            `    else if (a === 0) { dst[i] = 0; dst[i + 1] = 0; dst[i + 2] = 0; dst[i + 3] = 0; }`,
            `    else {`,
            `      const f = inv[a];`,
            `      const r = (src[i] * f) >> 16, g = (src[i + 1] * f) >> 16, b = (src[i + 2] * f) >> 16;`,
            `      dst[i] = r > 255 ? 255 : r; dst[i + 1] = g > 255 ? 255 : g; dst[i + 2] = b > 255 ? 255 : b; dst[i + 3] = a;`,
            `    }`,
            `  }`,
            `};`,
            `let frames = 0, badFrames = 0, badBytes = 0;`,
            `for (const px of [32, 64]) {`,
            `  for (const frame of [0, 7, 31]) {`,
            `    const r = new glue.TgsRender(json, px, px);`,
            `    const len = px * px * 4;`,
            `    r.render(frame, px, px);`,
            `    const premul = new Uint8Array(glue.getMemory().buffer, r.data_ptr(), len).slice();`,
            `    const expected = new Uint8Array(len);`,
            `    unpremul(premul, expected);`,
            `    r.renderStraight(frame, px, px);`,
            `    const actual = new Uint8Array(glue.getMemory().buffer, r.data_ptr(), r.data_len());`,
            `    let diff = 0;`,
            `    for (let i = 0; i < len; i++) if (expected[i] !== actual[i]) diff++;`,
            `    frames++; if (diff) { badFrames++; badBytes += diff; }`,
            `    r.free?.();`,
            `  }`,
            `}`,
            `console.log(JSON.stringify({ frames, badFrames, badBytes }));`,
        ]);
        assert.deepEqual(JSON.parse(stdout), { frames: 6, badFrames: 0, badBytes: 0 });
    });

    test('i32 pointer export matches the legacy straight ABI byte for byte', () => {
        const stdout = runModule([
            `import { readFileSync } from 'node:fs';`,
            `const glue = await import(${JSON.stringify(pathToFileURL(GLUE).href)});`,
            `const json = readFileSync(${JSON.stringify(FIXTURE)}, 'utf8');`,
            `const unpack = (v) => ({ ptr: Number(v & 0xffffffffn), len: Number((v >> 32n) & 0xffffffffn) });`,
            `let frames = 0, bad = 0;`,
            `for (const [w, h] of [[64, 64], [31, 17]]) {`,
            `  for (const frame of [0, 7]) {`,
            `    const r = new glue.TgsRender(json, w, h);`,
            `    const ex = glue.getExports();`,
            `    if (typeof ex.tgs_render_straight !== 'function' || typeof ex.tgs_render_straight_ptr !== 'function') throw new Error('missing ABI');`,
            `    const legacy = unpack(ex.tgs_render_straight(r._handle, frame, w, h));`,
            `    const a = new Uint8Array(glue.getMemory().buffer, legacy.ptr, legacy.len).slice();`,
            `    const ptr = ex.tgs_render_straight_ptr(r._handle, frame, w, h);`,
            `    const b = new Uint8Array(glue.getMemory().buffer, ptr, w * h * 4).slice();`,
            `    if (a.length !== b.length) bad++;`,
            `    else for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) { bad++; break; }`,
            `    r.renderStraight(frame, w, h);`,
            `    if (r.data_ptr() !== ptr || r.data_len() !== w * h * 4) bad++;`,
            `    frames++; r.free?.();`,
            `  }`,
            `}`,
            `console.log(JSON.stringify({ frames, bad }));`,
        ]);
        assert.deepEqual(JSON.parse(stdout), { frames: 4, bad: 0 });
    });

    test('sequential straight renders keep the premultiplied frame cache intact', () => {
        const stdout = runModule([
            `import { readFileSync } from 'node:fs';`,
            `const glue = await import(${JSON.stringify(pathToFileURL(GLUE).href)});`,
            `const json = readFileSync(${JSON.stringify(FIXTURE)}, 'utf8');`,
            `const r = new glue.TgsRender(json, 64, 64);`,
            `const snap = () => new Uint8Array(glue.getMemory().buffer, r.data_ptr(), r.data_len()).slice();`,
            `r.renderStraight(7, 64, 64); const a = snap();`,
            `r.renderStraight(7, 64, 64); const b = snap();`,
            `r.renderStraight(31, 64, 64); const c = snap();`,
            `r.renderStraight(7, 64, 64); const d = snap();`,
            `r.render(7, 64, 64); const premul = snap();`,
            `r.renderStraight(7, 64, 64); const e = snap();`,
            `const eq = (x, y) => x.length === y.length && x.every((v, i) => v === y[i]);`,
            `console.log(JSON.stringify({ repeat: eq(a, b), revisited: eq(a, d), changed: !eq(a, c), reconverted: eq(a, e), alphaMid: premul.some((v, i) => i % 4 === 3 && v > 0 && v < 255) }));`,
            `r.free?.();`,
        ]);
        assert.deepEqual(JSON.parse(stdout), {
            repeat: true,
            revisited: true,
            changed: true,
            reconverted: true,
            alphaMid: true,
        });
    });

    test('frame_bytes_straight matches the JS unpremultiply of the premultiplied output', () => {
        const stdout = runModule([
            `import { readFileSync } from 'node:fs';`,
            `const glue = await import(${JSON.stringify(pathToFileURL(GLUE).href)});`,
            `const json = readFileSync(${JSON.stringify(FIXTURE)}, 'utf8');`,
            `const inv = new Uint32Array(256);`,
            `for (let a = 1; a < 256; a++) inv[a] = Math.round((255 * 65536) / a);`,
            `const unpremul = (src, dst) => {`,
            `  for (let i = 0; i < src.length; i += 4) {`,
            `    const a = src[i + 3];`,
            `    if (a === 255) { dst[i] = src[i]; dst[i + 1] = src[i + 1]; dst[i + 2] = src[i + 2]; dst[i + 3] = 255; }`,
            `    else if (a === 0) { dst[i] = 0; dst[i + 1] = 0; dst[i + 2] = 0; dst[i + 3] = 0; }`,
            `    else {`,
            `      const f = inv[a];`,
            `      const r = (src[i] * f) >> 16, g = (src[i + 1] * f) >> 16, b = (src[i + 2] * f) >> 16;`,
            `      dst[i] = r > 255 ? 255 : r; dst[i + 1] = g > 255 ? 255 : g; dst[i + 2] = b > 255 ? 255 : b; dst[i + 3] = a;`,
            `    }`,
            `  }`,
            `};`,
            `let frames = 0, badFrames = 0, badBytes = 0;`,
            `for (const px of [32, 64]) {`,
            `  for (const frame of [0, 7, 31]) {`,
            `    const r = new glue.TgsRender(json, px, px);`,
            `    const len = px * px * 4;`,
            `    r.render(frame, px, px);`,
            `    const premul = new Uint8Array(glue.getMemory().buffer, r.data_ptr(), len).slice();`,
            `    const expected = new Uint8Array(len);`,
            `    unpremul(premul, expected);`,
            `    const actual = r.frame_bytes_straight(frame, px, px);`,
            `    let diff = 0;`,
            `    for (let i = 0; i < len; i++) if (expected[i] !== actual[i]) diff++;`,
            `    frames++; if (diff) { badFrames++; badBytes += diff; }`,
            `    r.free?.();`,
            `  }`,
            `}`,
            `console.log(JSON.stringify({ frames, badFrames, badBytes }));`,
        ]);
        assert.deepEqual(JSON.parse(stdout), { frames: 6, badFrames: 0, badBytes: 0 });
    });
});
