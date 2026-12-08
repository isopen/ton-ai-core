import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { OPENCODE_SERVER_DEFAULT_URL } from '../src/types';

function sourceFiles(dir: string, out: string[] = []): string[] {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === 'node_modules' || entry.name === 'dist') continue;
        const full = join(dir, entry.name);
        if (entry.isDirectory()) sourceFiles(full, out);
        else if (entry.name.endsWith('.ts')) out.push(full);
    }
    return out;
}

describe('opencode plugin stays server-only', () => {
    test('contains no models.dev URLs or catalog helpers', () => {
        expect(OPENCODE_SERVER_DEFAULT_URL).toBe('http://127.0.0.1:4096');

        const files = sourceFiles(join(__dirname, '..', 'src'));
        expect(files.length).toBeGreaterThan(0);
        for (const file of files) {
            const source = readFileSync(file, 'utf8');
            expect({ file, match: source.includes('models.dev') }).toEqual({ file, match: false });
            expect({ file, match: source.includes('MODELS_DEV') }).toEqual({ file, match: false });
            expect({ file, match: source.includes('parseModelsDevCatalog') }).toEqual({ file, match: false });
        }
    });
});
