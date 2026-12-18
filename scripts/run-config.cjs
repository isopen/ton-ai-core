const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const manifestName = process.env.CONFIG || 'gram-browser.json';
const manifestPath = path.join(ROOT, 'configs', manifestName);
const loadManifest = () => JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
let manifest = loadManifest();
function topSplit(body) {
  const parts = [];
  let depth = 0, cur = '';
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c === '(') depth++;
    if (c === ')') depth--;
    if (depth === 0 && body.startsWith('&&', i)) { parts.push(cur.trim()); cur = ''; i++; continue; }
    cur += c;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}
function leaves(name, out) {
  const body = manifest.scripts[name];
  if (!body) throw new Error('unknown script ' + name);
  const parts = topSplit(body);
  const refOf = (p) => {
    const m = /^npm run ([A-Za-z0-9:_-]+)$/.exec(p.trim());
    return m && manifest.scripts[m[1]] ? m[1] : null;
  };
  let i = 0;
  while (i < parts.length && refOf(parts[i])) { leaves(refOf(parts[i]), out); i++; }
  if (i === 0) out.push({ name, body });
  else if (i < parts.length) out.push({ name: name + '#tail', body: parts.slice(i).join(' && ') });
  return out;
}
const target = process.argv[2] || 'rebuild:quick';
const from = process.argv.includes('--from') ? process.argv[process.argv.indexOf('--from') + 1] : null;
let list = leaves(target, []);
if (from) list = list.slice(list.findIndex((l) => l.name === from));
if (process.argv.includes('--print')) { for (const l of list) console.log('### ' + l.name + '\n' + l.body + '\n'); process.exit(0); }
for (const l of list) {
  manifest = loadManifest();
  let body = l.body;
  if (!l.name.endsWith('#tail') && manifest.scripts && typeof manifest.scripts[l.name] === 'string') {
    body = manifest.scripts[l.name];
  }
  console.log('>>> RUN ' + l.name);
  execSync(body, { cwd: ROOT, stdio: 'inherit', shell: '/bin/bash', maxBuffer: 64 * 1024 * 1024 });
}
console.log('DONE ' + target);
