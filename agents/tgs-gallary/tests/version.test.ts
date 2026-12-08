import { strict as assert } from 'assert';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const AGENT_DIR = join(__dirname, '..');
const APP = join(AGENT_DIR, 'app');
const VERSION_MJS = join(AGENT_DIR, 'scripts', 'version.mjs');
const PKG = join(AGENT_DIR, 'package.json');

function runModule(lines: string[]): string {
    return execFileSync(process.execPath, ['--input-type=module', '-e', lines.join('\n')], {
        encoding: 'utf8',
    }).trim();
}

const url = (path: string) => pathToFileURL(path).href;

describe('tgs-gallary app versioning', () => {
    test('version.js is generated, isolate-clean and matches package.json', () => {
        const versionJs = readFileSync(join(APP, 'version.js'), 'utf8');
        const pkg = JSON.parse(readFileSync(PKG, 'utf8'));
        const match = /export const APP_VERSION = '([^']+)';/.exec(versionJs);
        assert.ok(match, 'version.js must export APP_VERSION');
        assert.equal(match[1], pkg.version, 'app version must match package.json');
        assert.ok(/export const BUILD_AT = '\d{4}-\d{2}-\d{2}T/.test(versionJs), 'version.js must carry a build timestamp');
        for (const bad of [/node:/, /require\s*\(/, /\bprocess\./, /\bBuffer\b/, /__dirname/]) {
            assert.ok(!bad.test(versionJs), `version.js must be browser-safe: ${bad}`);
        }
    });

    test('the page renders the version badge and stamps the footer', () => {
        const appText = readFileSync(join(APP, 'app.js'), 'utf8');
        assert.ok(appText.includes("from './version.js'"), 'app.js must import the generated version');
        assert.ok(appText.includes('APP_VERSION'), 'app.js must use APP_VERSION');
        assert.ok(appText.includes("class: 'ver'"), 'the header must render the version badge');
        assert.ok(appText.includes('BUILD_AT'), 'the badge tooltip must expose the build time');
        assert.ok(appText.includes('WASM_CACHE_KEY'), 'the badge tooltip must expose the wasm build');
        const css = readFileSync(join(APP, 'styles.css'), 'utf8');
        assert.ok(css.includes('.title-row'), 'the title row must layout the badge next to the h1');
        assert.ok(css.includes('.ver'), 'the badge must be styled');
    });

    test('predeploy bumps the version before every deploy', () => {
        const pkg = JSON.parse(readFileSync(PKG, 'utf8'));
        assert.equal(pkg.scripts.predeploy, 'npm run sync && node scripts/version.mjs && npm run check');
        assert.equal(pkg.scripts.version, 'node scripts/version.mjs');
        const sync = readFileSync(join(AGENT_DIR, 'scripts', 'sync.mjs'), 'utf8');
        assert.ok(sync.includes('writeVersionFile'), 'sync must stamp the current version too');
    });

    test('nextVersion bumps the patch component and rejects garbage', () => {
        const stdout = runModule([
            `import { nextVersion, parseVersion } from ${JSON.stringify(url(VERSION_MJS))};`,
            'console.log(JSON.stringify([',
            "  nextVersion('0.1.0'),",
            "  nextVersion('10.20.30'),",
            "  parseVersion('1.2.3'),",
            "  parseVersion('1.2'),",
            "  parseVersion('1.2.3-rc1'),",
            '  (() => { try { nextVersion("x"); return "no-throw"; } catch { return "throws"; } })(),',
            ']));',
        ]);
        assert.deepEqual(JSON.parse(stdout), [
            '0.1.1',
            '10.20.31',
            [1, 2, 3],
            null,
            null,
            'throws',
        ]);
    });

    test('writeVersionFile writes a browser-safe stamp into a target dir', () => {
        const stdout = runModule([
            `import { readFileSync, mkdtempSync } from 'node:fs';`,
            `import { tmpdir } from 'node:os';`,
            `import { join } from 'node:path';`,
            `import { writeVersionFile } from ${JSON.stringify(url(VERSION_MJS))};`,
            'const dir = mkdtempSync(join(tmpdir(), "tgs-ver-"));',
            'const stamp = writeVersionFile(dir, "9.9.9");',
            'const text = readFileSync(join(dir, "app", "version.js"), "utf8");',
            'console.log(JSON.stringify({ dir, stamp, hasVersion: /APP_VERSION = \'9\\.9\\.9\'/.test(text), hasBuildAt: /BUILD_AT = \'\\d{4}-/.test(text), forbidden: [/node:/, /require\\s*\\(/, /\\bprocess\\./, /\\bBuffer\\b/].some((p) => p.test(text)) }));',
        ]);
        const parsed = JSON.parse(stdout);
        assert.ok(/^\d{4}-\d{2}-\d{2}T/.test(parsed.stamp.builtAt), 'builtAt must be an ISO timestamp');
        assert.deepEqual(parsed.stamp, { version: '9.9.9', builtAt: parsed.stamp.builtAt });
        assert.equal(parsed.hasVersion, true);
        assert.equal(parsed.hasBuildAt, true);
        assert.equal(parsed.forbidden, false);
        rmSync(parsed.dir, { recursive: true, force: true });
    });
});
