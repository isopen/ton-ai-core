const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const source = path.join(root, 'bridge', 'durevengine-tools.js');
const target = path.join(root, '.opencode', 'plugins', 'durevengine-tools.js');

fs.mkdirSync(path.dirname(target), { recursive: true });
fs.copyFileSync(source, target);
process.stdout.write(`installed ${path.relative(root, target)}\n`);
