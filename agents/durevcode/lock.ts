import { closeSync, linkSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, unlinkSync, writeSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export interface DurevcodeLock {
    path: string;
    pid: number;
}

export function lockPathFor(statePath: string): string {
    return `${statePath}.lock`;
}

export function sharedChatLockPath(chatId: number, baseDir?: string): string {
    const dir = baseDir ?? join(homedir(), '.local', 'share', 'durevcode');
    return join(dir, `durevcode-chat-${chatId}.lock`);
}

export function isPidAlive(pid: number): boolean {
    try {
        process.kill(pid, 0);
        return true;
    } catch (error) {
        if ((error as NodeJS.ErrnoException)?.code === 'EPERM') return true;
        return false;
    }
}

function readHolder(lockPath: string): number {
    try {
        const raw = JSON.parse(readFileSync(lockPath, 'utf8')) as { pid?: unknown };
        if (typeof raw.pid === 'number' && Number.isFinite(raw.pid)) return Math.floor(raw.pid);
    } catch {
    }
    return 0;
}

export function acquireDurevcodeLock(lockPath: string): DurevcodeLock {
    mkdirSync(dirname(lockPath), { recursive: true });
    const payload = JSON.stringify({ pid: process.pid, startedAt: Date.now() });
    for (let attempt = 0; attempt < 2; attempt += 1) {
        const tmp = `${lockPath}.${process.pid}.${Date.now()}.${attempt}.tmp`;
        let fd: number | null = null;
        try {
            fd = openSync(tmp, 'wx');
            writeSync(fd, payload);
            closeSync(fd);
            fd = null;
            linkSync(tmp, lockPath);
            return { path: lockPath, pid: process.pid };
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
        } finally {
            if (fd !== null) closeSync(fd);
            try {
                unlinkSync(tmp);
            } catch {
            }
        }
        const holder = readHolder(lockPath);
        if (holder > 0 && holder !== process.pid && isPidAlive(holder)) {
            throw new Error(`durevcode already running (pid ${holder}, lock ${lockPath})`);
        }
        if (holder > 0 && holder !== process.pid) {
            const again = readHolder(lockPath);
            if (again !== holder) continue;
        }
        const takeover = `${lockPath}.${process.pid}.${Date.now()}.stale`;
        try {
            renameSync(lockPath, takeover);
        } catch {
            continue;
        }
        try {
            const takenHolder = readHolder(takeover);
            if (takenHolder > 0 && takenHolder !== process.pid && isPidAlive(takenHolder)) {
                try {
                    linkSync(takeover, lockPath);
                } catch {
                }
                throw new Error(`durevcode already running (pid ${takenHolder}, lock ${lockPath})`);
            }
        } finally {
            try {
                unlinkSync(takeover);
            } catch {
            }
        }
    }
    throw new Error(`durevcode lock is contended: ${lockPath}`);
}

export function releaseDurevcodeLock(lock: DurevcodeLock | null): void {
    if (!lock) return;
    try {
        const raw = JSON.parse(readFileSync(lock.path, 'utf8')) as { pid?: unknown };
        if (raw.pid !== lock.pid) return;
        rmSync(lock.path, { force: true });
    } catch {
    }
}
