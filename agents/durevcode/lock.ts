import { closeSync, linkSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, unlinkSync, writeSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';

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

function cleanupStaleLockClaims(lockPath: string): void {
    try {
        const prefix = `${basename(lockPath)}.`;
        for (const name of readdirSync(dirname(lockPath))) {
            if (!name.startsWith(prefix)) continue;
            const claimPath = join(dirname(lockPath), name);
            if (name.endsWith('.release')) {
                const pid = readHolder(claimPath);
                if (pid > 0 && pid !== process.pid && isPidAlive(pid)) continue;
            } else if (name.endsWith('.tmp') || name.endsWith('.stale')) {
                const pid = Number(name.slice(prefix.length).split('.')[0]);
                if (Number.isFinite(pid) && pid > 0 && pid !== process.pid && isPidAlive(pid)) continue;
            } else {
                continue;
            }
            try {
                unlinkSync(claimPath);
            } catch {
            }
        }
    } catch {
    }
}

export function acquireDurevcodeLock(lockPath: string): DurevcodeLock {
    mkdirSync(dirname(lockPath), { recursive: true });
    cleanupStaleLockClaims(lockPath);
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
    const claim = `${lock.path}.${lock.pid}.${Date.now()}.release`;
    try {
        renameSync(lock.path, claim);
    } catch {
        return;
    }
    let ours = false;
    try {
        const raw = JSON.parse(readFileSync(claim, 'utf8')) as { pid?: unknown };
        ours = raw.pid === lock.pid;
    } catch {
        ours = false;
    }
    if (!ours) {
        try {
            linkSync(claim, lock.path);
        } catch {
        }
    }
    try {
        unlinkSync(claim);
    } catch {
    }
}
