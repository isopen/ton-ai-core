import { strict as assert } from 'assert';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';

const APP_DIR = join(__dirname, '..', 'app');
const LOADER = pathToFileURL(join(APP_DIR, 'fixture-loader.js')).href;

function runModule(lines: string[]): string {
    return execFileSync(process.execPath, ['--input-type=module', '-e', lines.join('\n')], {
        encoding: 'utf8',
        maxBuffer: 8 * 1024 * 1024,
    }).trim();
}

describe('fixture loader', () => {
    test('both backends receive the same decoded fixture and unpack timing', () => {
        const gzip = Array.from(gzipSync(Buffer.from('{"layers":[]}')));
        const stdout = runModule([
            `import { loadFixtureTimed, clearShardCache } from ${JSON.stringify(LOADER)};`,
            `const bytes = new Uint8Array(${JSON.stringify(gzip)});`,
            'let fetches = 0;',
            'globalThis.fetch = async () => { fetches++; return { ok: true, arrayBuffer: async () => bytes.buffer }; };',
            'let clock = 0;',
            'const now = () => { clock += 0.7; return clock; };',
            "const item = { shard: 'shared', offset: 0, size: bytes.length };",
            'const tgs = await loadFixtureTimed(item, now, null, 3);',
            'const tlottie = await loadFixtureTimed(item, now, null, 3);',
            'clearShardCache();',
            'const afterClear = await loadFixtureTimed(item, now, null, 3);',
            'console.log(JSON.stringify({ fetches, json: tgs.json,',
            '  sameJson: tgs.json === tlottie.json, sameUnpack: tgs.unpackMs === tlottie.unpackMs,',
            '  unpackMs: tgs.unpackMs, afterClear: afterClear.json === tgs.json }));',
        ]);
        const result = JSON.parse(stdout);
        assert.equal(result.fetches, 2, 'one fetch per shard generation, not per backend');
        assert.equal(result.json, '{"layers":[]}');
        assert.equal(result.sameJson, true, 'both engines parse the same decoded string');
        assert.equal(result.sameUnpack, true, 'unpack is a shared diagnostic, not a per-backend cost');
        assert.ok(Math.abs(result.unpackMs - 0.7) < 1e-9, 'the median decode sample is shared');
        assert.equal(result.afterClear, true, 'clearing the cache does not change the fixture');
    });
});
