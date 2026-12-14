import { strict as assert } from 'assert';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const APP_DIR = join(__dirname, '..', 'app');

function runModule(lines: string[]): string {
    return execFileSync(process.execPath, ['--input-type=module', '-e', lines.join('\n')], {
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
    }).trim();
}

describe('gallery renderer backends', () => {
    test('frame mapping respects tgs in_frame and tlottie local frames', () => {
        const stdout = runModule([
            `import { BACKENDS, frameFor } from ${JSON.stringify(pathToFileURL(join(APP_DIR, 'render-backends.js')).href)};`,
            'console.log(JSON.stringify({ backends: BACKENDS, tgs: frameFor("tgs", 7, 3), tlottie: frameFor("tlottie", 7, 3) }));',
        ]);
        assert.deepEqual(JSON.parse(stdout), {
            backends: ['tgs', 'tgs-c', 'tgs-ts', 'tgs-ts-gl', 'tlottie'],
            tgs: 10,
            tlottie: 3,
        });
    });

    test('the WASM identity in reports matches the bytes that are shipped', async () => {
        const buildFile = join(APP_DIR, 'wasm-identity.js');
        const build = readFileSync(buildFile, 'utf8');
        const sha = build.match(/WASM_SHA256 = '([a-f0-9]{64})'/)?.[1];
        const key = build.match(/WASM_CACHE_KEY = '([a-f0-9]{12})'/)?.[1];
        assert.ok(sha, 'generated WASM hash is present');
        assert.equal(key, sha?.slice(0, 12), 'cache key is derived from the hash');
        const actual = createHash('sha256')
            .update(readFileSync(join(APP_DIR, 'vendor', 'tgs', 'tgs_wasm_bg.wasm')))
            .digest('hex');
        assert.equal(sha, actual, 'vendored WASM must match the identity recorded in reports');

        const backendText = readFileSync(join(APP_DIR, 'render-backends.js'), 'utf8');
        assert.match(backendText, /searchParams\.set\('v', WASM_CACHE_KEY\)/, 'stale caches are bypassed');
        assert.match(backendText, /await initTgs\(bytes === null \? undefined : bytes\)/, 'fetched bytes are instantiated');
        assert.match(backendText, /match: actual \? actual === WASM_SHA256 : null/);
    });

    test('both backends copy straight RGBA into the canvas buffer', () => {
        const text = readFileSync(join(APP_DIR, 'render-backends.js'), 'utf8');
        assert.match(text, /renderer\.renderStraight\(frameFor\('tgs', first, localFrame\), px, px\)/);
        assert.match(text, /out\.set\(new Uint8Array\(getMemory\(\)\.buffer, renderer\.data_ptr\(\) >>> 0, renderer\.data_len\(\)\)\)/);
        assert.match(text, /out\.set\(new Uint8Array\(ex\.memory\.buffer, ptr, out\.length\)\)/);
        assert.match(text, /tlottie_drop\(handle\)/);
        assert.ok(!text.includes('unpremulInto'), 'unpremultiply must happen inside the tgs WASM');
    });

    test('the global toggle re-creates cells with the selected backend', () => {
        const text = readFileSync(join(APP_DIR, 'app.js'), 'utf8');
        assert.match(text, /const \[backend, setBackend\] = useState\('tgs'\)/);
        assert.match(text, /\}, \[item\.file, size, px, backend\]\)/);
        assert.match(text, /loadBackend\(backend\)/);
        assert.match(text, /setBackend\('tgs'\)/);
        assert.match(text, /setBackend\('tlottie'\)/);
    });

    test('wasm instances are recycled once the last renderer is freed', () => {
        const text = readFileSync(join(APP_DIR, 'render-backends.js'), 'utf8');
        assert.match(text, /function afterRendererFree\(\)/);
        assert.match(text, /if \(liveRenderers > 0\) liveRenderers -= 1;/);
        assert.match(text, /if \(tgsReady && recycleTgs\(\)\)/);
        assert.match(text, /if \(tgsCReady && recycleTgsC\(\)\)/);
        assert.match(text, /RECYCLE_AFTER_RENDERERS = \d+/);
        assert.match(text, /liveRenderers \+= 1;/);
        assert.match(text, /renderersSinceRecycle \+= 1;/);
    });

    test('the wasm glue recycles an idle instance and re-initializes', () => {
        const stdout = runModule([
            `import init, { liveCount, recycle } from ${JSON.stringify(pathToFileURL(join(APP_DIR, 'vendor', 'tgs-c', 'tgs_wasm.js')).href)};`,
            'await init();',
            'const first = recycle();',
            'const second = recycle();',
            'await init();',
            'console.log(JSON.stringify([first, second, liveCount()]));',
        ]);
        assert.deepEqual(JSON.parse(stdout), [true, false, 0]);
    });

    test('a straight render keeps the premultiplied frame buffer intact', () => {
        const stdout = runModule([
            `import init, { TgsRender } from ${JSON.stringify(pathToFileURL(join(APP_DIR, 'vendor', 'tgs-c', 'tgs_wasm.js')).href)};`,
            'await init();',
            'const anim = { v: "5.9.6", fr: 30, ip: 0, op: 30, w: 100, h: 100, nm: "t", assets: [], layers: [{ ddd: 0, ind: 1, ty: 4, nm: "l", hd: false, ks: { o: { a: 0, k: 100 }, r: { a: 0, k: 0 }, p: { a: 0, k: [50, 50, 0] }, a: { a: 0, k: [0, 0, 0] }, s: { a: 0, k: [100, 100, 100] } }, ip: 0, op: 30, st: 0, bm: 0, sr: 1, shapes: [{ ty: "gr", nm: "gr", np: 2, it: [{ ty: "el", p: { a: 0, k: [50, 50] }, s: { a: 0, k: [40, 40] }, d: 1, nm: "el" }, { ty: "fl", c: { a: 0, k: [0.9, 0.2, 0.1, 1] }, o: { a: 0, k: 100 }, r: 1, nm: "fl" }] }] }] };',
            'const r = new TgsRender(JSON.stringify(anim), 64, 64);',
            'const eq = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);',
            'const s1 = r.frame_bytes_straight(0, 64, 64);',
            'const s2 = r.frame_bytes_straight(0, 64, 64);',
            'const n1 = r.frame_bytes(0, 64, 64);',
            'r.frame_bytes_straight(0, 64, 64);',
            'const n2 = r.frame_bytes(0, 64, 64);',
            'r.free();',
            'console.log(JSON.stringify([eq(s1, s2), eq(n1, n2)]));',
        ]);
        assert.deepEqual(JSON.parse(stdout), [true, true]);
    });
});
