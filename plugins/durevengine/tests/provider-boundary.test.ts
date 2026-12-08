import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const PLUGIN_ROOT = join(__dirname, '..');

function sourceFiles(dir: string, out: string[] = []): string[] {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) sourceFiles(full, out);
        else if (entry.name.endsWith('.ts') || entry.name.endsWith('.rs')) out.push(full);
    }
    return out;
}

describe('durevengine provider boundary guard', () => {
    test('engine sources contain no provider URLs or local model catalogs', () => {
        const files = [
            ...sourceFiles(join(PLUGIN_ROOT, 'src')),
            ...sourceFiles(join(PLUGIN_ROOT, 'rust', 'src')),
        ];
        expect(files.length).toBeGreaterThan(0);

        const forbidden = [
            /https?:\/\//,
            /\bFREE_MODELS\b/,
            /\bchatUrlFor\b/,
            /\bproviderFor\b/,
            /\bparseModelCatalog\b/,
            /\bdurev_models\b/,
            /\bdurev_chat_url\b/,
            /GigaChat\//,
            /\bmimo-v/,
            /\bspace-bunny\b/,
            /\bmuse-spark\b/,
            /\bnemotron-/,
            /\bkimi-k2/,
            /\bminimax-m2/,
            /\bbig-pickle\b/,
        ];
        for (const file of files) {
            const source = readFileSync(file, 'utf8');
            for (const pattern of forbidden) {
                expect({ file, pattern: pattern.source, match: pattern.test(source) }).toEqual({
                    file,
                    pattern: pattern.source,
                    match: false,
                });
            }
        }
    });
});
