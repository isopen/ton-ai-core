const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');
const extraRoots = [path.resolve(root, '../../plugins/dseek/src'), path.resolve(root, '../../plugins/codex/src')];
const skipDirs = new Set(['node_modules', 'tmp', 'dist', 'scripts']);
const skipFiles = new Set(['console-stamp.ts']);
const consoleAllowed = (rel) =>
    rel === 'index.ts'
    || rel === 'logging.ts'
    || rel.startsWith('harness/');

function walk(dir, files = []) {
    if (!fs.existsSync(dir)) return files;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) {
            if (skipDirs.has(entry.name)) continue;
            walk(path.join(dir, entry.name), files);
            continue;
        }
        if (!entry.isFile()) continue;
        if (!entry.name.endsWith('.ts')) continue;
        files.push(path.join(dir, entry.name));
    }
    return files;
}

function scanFile(file) {
    const rel = path.relative(root, file).replace(/\\/g, '/');
    const printable = rel.startsWith('..') ? path.relative(process.cwd(), file).replace(/\\/g, '/') : rel;
    if (skipFiles.has(path.basename(file))) return [];
    const source = fs.readFileSync(file, 'utf8');
    const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const problems = [];
    const seen = new Set();
    const add = (pos, rule, message) => {
        const key = `${rule}:${pos}`;
        if (seen.has(key)) return;
        seen.add(key);
        const at = sf.getLineAndCharacterOfPosition(pos);
        problems.push(`${printable}:${at.line + 1}:${at.character + 1} ${rule} ${message}`);
    };
    const collectComments = (pos) => {
        for (const range of [
            ...(ts.getLeadingCommentRanges(source, pos) || []),
            ...(ts.getTrailingCommentRanges(source, pos) || []),
        ]) {
            add(range.pos, 'comment', 'code comments are not allowed');
        }
    };
    collectComments(0);
    const visit = (node) => {
        collectComments(node.getFullStart());
        collectComments(node.end);
        if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
            if (ts.isIdentifier(node.expression.expression) && node.expression.expression.text === 'console') {
                if (!consoleAllowed(rel)) {
                    add(node.getStart(sf), 'no-console', `raw console.${node.expression.name.text} call`);
                }
            }
        }
        ts.forEachChild(node, visit);
    };
    visit(sf);
    return problems;
}

const files = [root, ...extraRoots].flatMap((dir) => walk(dir));
const problems = files.flatMap(scanFile);
if (problems.length > 0) {
    console.error(problems.join('\n'));
    process.exit(1);
}
console.log(`lint ok: ${files.length} files checked`);
