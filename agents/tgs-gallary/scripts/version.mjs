import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const scripts = fileURLToPath(new URL('.', import.meta.url));
const agent = resolve(scripts, '..');

export function parseVersion(text) {
    const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(text || '').trim());
    if (!match) return null;
    return [Number(match[1]), Number(match[2]), Number(match[3])];
}

export function nextVersion(text) {
    const v = parseVersion(text);
    if (!v) throw new Error('invalid version: ' + JSON.stringify(text));
    return v[0] + '.' + v[1] + '.' + (v[2] + 1);
}

export function writeVersionFile(agentDir, version) {
    const clean = parseVersion(version);
    if (!clean) throw new Error('invalid version: ' + JSON.stringify(version));
    const builtAt = new Date().toISOString();
    const body = [
        "export const APP_VERSION = '" + version + "';",
        "export const BUILD_AT = '" + builtAt + "';",
        '',
    ].join('\n');
    mkdirSync(join(agentDir, 'app'), { recursive: true });
    writeFileSync(join(agentDir, 'app', 'version.js'), body);
    return { version, builtAt };
}

function main() {
    const pkgPath = join(agent, 'package.json');
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
    const version = nextVersion(pkg.version || '0.0.0');
    pkg.version = version;
    writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n');
    writeVersionFile(agent, version);
    console.log('app version bumped to ' + version);
}

const entry = process.argv[1] ? pathToFileURL(process.argv[1]).href : '';
if (entry && import.meta.url === entry) {
    main();
}
