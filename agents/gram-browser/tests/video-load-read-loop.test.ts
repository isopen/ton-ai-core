import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const src = readFileSync(join(__dirname, '..', 'src', 'worker', 'telegram-worker.ts'), 'utf8');

describe('download DC connections always have a read loop', () => {
  test('createDcConnection starts the read loop for every created connection', () => {
    const match = /async function createDcConnection\([\s\S]*?\n}/.exec(src);
    expect(match).not.toBeNull();
    expect(match![0]).toContain('createDcConnectionInner');
    expect(match![0]).toContain('startDcReadLoop(entry)');
    expect(match![0]).toContain('return entry');
  });

  test('acquireDcConnection revives a pooled connection whose read loop is not running', () => {
    const match = /async function acquireDcConnection\([\s\S]*?\n}/.exec(src);
    expect(match).not.toBeNull();
    expect(match![0]).toContain('if (!c.readLoopRunning) startDcReadLoop(c)');
  });

  test('warm-created and auth-created connections go through the same wrapper', () => {
    expect(src).not.toMatch(/createDcConnectionInner\((?!dcId)/);
    const calls = src.match(/createDcConnection\(/g) || [];
    expect(calls.length).toBeGreaterThan(1);
    expect(src).toContain('export async function warmDownloadConnections');
  });
});
