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

export function stampAgentVersion(agentDir) {
    const pkg = JSON.parse(readFileSync(join(agentDir, 'package.json'), 'utf8'));
    return writeVersionFile(agentDir, pkg.version || '0.0.0');
}

function main() {
    const stamped = stampAgentVersion(agent);
    console.log('app version stamped (' + stamped.version + ')');
}

const entry = process.argv[1] ? pathToFileURL(process.argv[1]).href : '';
if (entry && import.meta.url === entry) {
    main();
}
