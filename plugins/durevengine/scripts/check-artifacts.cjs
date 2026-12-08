#!/usr/bin/env node
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const problems = [];

function mtime(file) {
    try {
        return fs.statSync(file).mtimeMs;
    } catch {
        return 0;
    }
}

function newestIn(dir, extensions) {
    let newest = 0;
    const walk = (current) => {
        let entries;
        try {
            entries = fs.readdirSync(current, { withFileTypes: true });
        } catch {
            return;
        }
        for (const entry of entries) {
            const full = path.join(current, entry.name);
            if (entry.isDirectory()) {
                if (entry.name === 'target' || entry.name === 'node_modules') continue;
                walk(full);
            } else if (extensions.some((ext) => entry.name.endsWith(ext))) {
                newest = Math.max(newest, mtime(full));
            }
        }
    };
    walk(dir);
    return newest;
}

function requireFresh(artifact, sources, hint) {
    const built = mtime(artifact);
    if (built === 0) {
        problems.push(`missing ${path.relative(root, artifact)}`);
        return;
    }
    if (built < sources) {
        const age = Math.round((sources - built) / 1000);
        problems.push(`${path.relative(root, artifact)} is ${age}s older than its sources`);
    }
}

const rustSources = Math.max(
    newestIn(path.join(root, 'rust', 'src'), ['.rs']),
    mtime(path.join(root, 'rust', 'Cargo.toml')),
);
requireFresh(path.join(root, 'rust', 'target', 'release', 'durev'), rustSources, 'npm run build:rust');
requireFresh(path.join(root, 'wasm', 'durev_wasm_bg.wasm'), rustSources, 'npm run build:wasm');
const tsSources = newestIn(path.join(root, 'src'), ['.ts']);
for (const file of ['index.js', 'backend.js', 'skills.js', 'tools.js', 'engine-store.js', 'components.js']) {
    requireFresh(path.join(root, 'dist', file), tsSources, 'npm run build:ts');
}

if (problems.length > 0) {
    console.error('refusing to package stale or missing artifacts:');
    for (const problem of problems) console.error(`- ${problem}`);
    console.error('run: npm run build:all');
    process.exit(1);
}
