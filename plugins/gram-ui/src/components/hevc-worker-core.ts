import { HevcPlayback } from '@ton-ai/hevc';
import type { HevcFrame, HevcOutput } from '@ton-ai/hevc';

export type HevcWorkerPost = (msg: any, transfer?: Transferable[]) => void;

const PRESENT_MARGIN_MS = 50;
const TICK_MS = 40;
const PUMP_BUDGET_MS = 25;
const PUMP_MAX_FRAMES = 24;

export class HevcWorkerCore {
    private playback: HevcPlayback | null = null;
    private post: HevcWorkerPost;
    private clock = 0;
    private playing = false;
    private lastPostedPts = -1;
    private timer: ReturnType<typeof setInterval> | null = null;
    private pending = new Uint8Array(0);
    private pendingLength = 0;
    private streaming = false;
    private output: HevcOutput = 'rgba';
    private lastSeekAt = -Infinity;

    constructor(post: HevcWorkerPost) {
        this.post = post;
    }

    openStream(output: HevcOutput = 'rgba'): void {
        this.close();
        this.streaming = true;
        this.output = output;
        this.pending = new Uint8Array(0);
        this.pendingLength = 0;
    }

    open(bytes: Uint8Array, output: HevcOutput = 'rgba'): boolean {
        this.openStream(output);
        this.append(bytes);
        return this.playback !== null;
    }

    append(chunk: Uint8Array): void {
        if (!this.streaming || !chunk.length) return;
        if (!this.playback) {
            const needed = this.pendingLength + chunk.length;
            if (needed > this.pending.length) {
                const capacity = Math.max(needed, this.pending.length * 2, 256 * 1024);
                const grown = new Uint8Array(capacity);
                grown.set(this.pending.subarray(0, this.pendingLength));
                this.pending = grown;
            }
            this.pending.set(chunk, this.pendingLength);
            this.pendingLength = needed;
            const playback = HevcPlayback.createStream(this.pending.subarray(0, this.pendingLength));
            if (!playback) return;
            this.pending = new Uint8Array(0);
            this.pendingLength = 0;
            this.playback = playback;
            playback.setOutput(this.output);
            this.post({ type: 'ready', width: playback.width, height: playback.height, durationMs: playback.durationMs });
        } else {
            this.playback.appendBytes(chunk);
        }
        this.pump();
    }

    end(): void {
        if (!this.playback) {
            this.post({ type: 'failed' });
            return;
        }
        this.playback.endStream();
        this.pump();
    }

    setPlaying(playing: boolean): void {
        this.playing = playing;
        if (playing) this.start();
        else this.stop();
    }

    setClock(ms: number): void {
        this.clock = ms;
        this.pump();
    }

    seek(ms: number): void {
        this.clock = ms;
        this.lastPostedPts = -1;
        this.lastSeekAt = ms;
        const playback = this.playback;
        if (!playback) return;
        playback.seek(ms);
        if (this.playing) this.pump();
        else this.pumpPausedSeek(playback);
    }

    private pumpPausedSeek(playback: HevcPlayback): void {
        let best: HevcFrame | null = null;
        for (let i = 0; i < 4096; i += 1) {
            if (playback.queueLength() > 0) {
                const due = playback.takeDue(this.clock);
                if (due) {
                    best = due;
                    continue;
                }
                break;
            }
            const pushed = playback.decodeMore();
            if (pushed === 0 && playback.queueLength() === 0) break;
        }
        if (best) {
            this.lastPostedPts = best.pts;
            this.postFrame(best);
        }
    }

    close(): void {
        this.stop();
        this.playback?.dispose();
        this.playback = null;
        this.lastPostedPts = -1;
        this.pending = new Uint8Array(0);
        this.pendingLength = 0;
        this.streaming = false;
    }

    private start(): void {
        if (this.timer) return;
        this.timer = setInterval(() => this.pump(), TICK_MS);
    }

    private stop(): void {
        if (!this.timer) return;
        clearInterval(this.timer);
        this.timer = null;
    }

    private pump(): void {
        const playback = this.playback;
        if (!playback || !this.playing) return;
        if (this.lastPostedPts >= 0 && this.clock - this.lastPostedPts > 1500 && this.clock - this.lastSeekAt > 2000) {
            this.lastSeekAt = this.clock;
            playback.seek(this.clock);
            this.lastPostedPts = -1;
            this.post({ type: 'resync', at: this.clock });
        }
        const deadline = performance.now() + PUMP_BUDGET_MS;
        for (let i = 0; i < PUMP_MAX_FRAMES; i += 1) {
            if (i > 0 && performance.now() >= deadline) return;
            const pushed = playback.decodeMore();
            let any = false;
            const dueLimit = this.lastPostedPts < 0 ? this.clock + 1000 : this.clock + PRESENT_MARGIN_MS;
            for (;;) {
                const due = playback.takeDue(dueLimit);
                if (!due) break;
                this.postFrame(due);
                any = true;
            }
            if (pushed === 0 && !any) return;
        }
    }

    private postFrame(frame: { pts: number; width: number; height: number; yuv?: Uint8Array; rgba?: Uint8Array; chromaWidth?: number; chromaHeight?: number }): void {
        this.lastPostedPts = frame.pts;
        if (frame.yuv) {
            const buffer = frame.yuv.buffer;
            this.post({ type: 'frame', pts: frame.pts, width: frame.width, height: frame.height, yuv: frame.yuv, chromaWidth: frame.chromaWidth, chromaHeight: frame.chromaHeight }, buffer instanceof ArrayBuffer ? [buffer] : []);
        } else if (frame.rgba) {
            const buffer = frame.rgba.buffer;
            this.post({ type: 'frame', pts: frame.pts, width: frame.width, height: frame.height, rgba: frame.rgba }, buffer instanceof ArrayBuffer ? [buffer] : []);
        }
    }
}
