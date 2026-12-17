import { HevcFrame, HevcOutput, HevcVideoDecoder, isHevcWasmActive } from './wasm.js';
import { demuxMp4Video, Mp4Sample, Mp4VideoTrack } from './mp4.js';

const HEVC_CODECS = ['hvc1', 'hev1'];
const MAX_QUEUE_FRAMES = 16;
const MAX_PUSHES_PER_CALL = 2;

export class HevcPlayback {
    readonly codec: string;
    readonly width: number;
    readonly height: number;
    readonly durationMs: number;

    private bytes: Uint8Array;
    private byteLength: number;
    private samples: Mp4Sample[];
    private parameterSets: Uint8Array[];
    private dec: HevcVideoDecoder | null = null;
    private nextSample = 0;
    private queue: HevcFrame[] = [];
    private shown: HevcFrame | null = null;
    private flushed = false;
    private disposed = false;
    private streaming = false;
    private fragmented = false;
    private output: HevcOutput = 'rgba';

    private constructor(bytes: Uint8Array, track: Mp4VideoTrack) {
        this.bytes = bytes;
        this.byteLength = bytes.length;
        this.samples = track.samples;
        this.parameterSets = track.parameterSets;
        this.codec = track.codec;
        this.width = track.width;
        this.height = track.height;
        this.durationMs = track.durationMs;
        this.fragmented = track.fragmented === true;
        this.resetDecoder();
    }

    static isSupported(bytes: Uint8Array): boolean {
        if (!isHevcWasmActive()) return false;
        const track = demuxMp4Video(bytes);
        return !!track && HEVC_CODECS.includes(track.codec);
    }

    static create(bytes: Uint8Array): HevcPlayback | null {
        if (!isHevcWasmActive()) return null;
        const track = demuxMp4Video(bytes);
        if (!track || !HEVC_CODECS.includes(track.codec)) return null;
        const playback = new HevcPlayback(bytes, track);
        return playback.dec ? playback : null;
    }

    static createStream(bytes: Uint8Array): HevcPlayback | null {
        if (!isHevcWasmActive()) return null;
        const track = demuxMp4Video(bytes, true);
        if (!track || !HEVC_CODECS.includes(track.codec)) return null;
        const playback = new HevcPlayback(bytes, track);
        if (!playback.dec) return null;
        playback.streaming = true;
        return playback;
    }

    appendBytes(chunk: Uint8Array): number {
        if (this.disposed || !this.dec || !this.streaming || !chunk.length) return 0;
        const needed = this.byteLength + chunk.length;
        if (needed > this.bytes.length) {
            const capacity = Math.max(needed, this.bytes.length * 2, 256 * 1024);
            const grown = new Uint8Array(capacity);
            grown.set(this.bytes.subarray(0, this.byteLength));
            this.bytes = grown;
        }
        this.bytes.set(chunk, this.byteLength);
        this.byteLength = needed;
        if (!this.fragmented && this.samples.length > 0) return 0;
        const track = demuxMp4Video(this.bytes.subarray(0, this.byteLength), true);
        if (!track) return 0;
        const before = this.samples.length;
        this.samples = track.samples;
        this.fragmented = track.fragmented === true;
        return Math.max(0, this.samples.length - before);
    }

    endStream(): void {
        this.streaming = false;
    }

    seek(ms: number): void {
        if (this.disposed) return;
        let index = 0;
        for (let i = 0; i < this.samples.length; i += 1) {
            const sample = this.samples[i];
            if (sample.dtsMs > ms) break;
            if (sample.key) index = i;
        }
        this.dec?.free();
        this.dec = HevcVideoDecoder.create();
        this.dec?.setOutput(this.output);
        this.feedParameterSets();
        this.nextSample = index;
        this.queue = [];
        this.shown = null;
        this.flushed = false;
    }

    frameAt(ms: number): HevcFrame | null {
        if (this.disposed) return null;
        for (let i = 0; i < 256; i += 1) {
            const due = this.takeDue(ms);
            if (due) return due;
            const pushed = this.decodeMore();
            if (pushed === 0 && this.queue.length === 0) break;
        }
        return this.shown;
    }

    decodeMore(): number {
        const dec = this.dec;
        if (!dec) return 0;
        let pushed = 0;
        while (pushed < MAX_PUSHES_PER_CALL && this.queue.length < MAX_QUEUE_FRAMES && this.nextSample < this.samples.length) {
            if (!this.pushNext()) break;
            pushed += 1;
        }
        if (this.nextSample >= this.samples.length && !this.flushed && !this.streaming) {
            this.flushed = true;
            dec.flush();
        }
        this.drain();
        return pushed;
    }

    supportsDirectPresent(): boolean {
        return !!this.dec && this.dec.supportsPendingView();
    }

    decodeAhead(): number {
        const dec = this.dec;
        if (!dec) return 0;
        const pending = dec.pendingCount();
        if (pending < 0) return 0;
        let pushed = 0;
        while (pushed < MAX_PUSHES_PER_CALL && dec.pendingCount() < MAX_QUEUE_FRAMES && this.nextSample < this.samples.length) {
            if (!this.pushSample()) break;
            pushed += 1;
        }
        if (this.nextSample >= this.samples.length && !this.flushed && !this.streaming) {
            this.flushed = true;
            dec.flush();
        }
        return pushed;
    }

    presentDue(ms: number, onFrame: (frame: HevcFrame) => void): number {
        const dec = this.dec;
        if (!dec) return 0;
        let shown = 0;
        while (dec.pendingCount() > 0) {
            if (dec.pendingPts() > ms) break;
            const frame = dec.nextView();
            if (!frame) break;
            onFrame(frame);
            shown += 1;
        }
        return shown;
    }

    takeDue(ms: number): HevcFrame | null {
        if (!this.queue.length) return null;
        const first = this.queue[0];
        if (first.pts > ms) return null;
        this.queue.shift();
        this.shown = first;
        return first;
    }

    queueLength(): number {
        return this.queue.length;
    }

    dispose(): void {
        if (this.disposed) return;
        this.disposed = true;
        this.dec?.free();
        this.dec = null;
        this.queue = [];
        this.shown = null;
    }

    resetDecoder(): void {
        this.dec?.free();
        this.dec = HevcVideoDecoder.create();
        this.dec?.setOutput(this.output);
        this.feedParameterSets();
    }

    setOutput(mode: HevcOutput): void {
        this.output = mode;
        this.dec?.setOutput(mode);
    }

    private feedParameterSets(): void {
        const dec = this.dec;
        if (!dec) return;
        for (const nal of this.parameterSets) dec.pushAnnexB(nal);
    }

    private pushSample(): boolean {
        const dec = this.dec;
        if (!dec) return false;
        const sample = this.samples[this.nextSample];
        if (!sample || sample.offset + sample.size > this.byteLength) return false;
        this.nextSample += 1;
        dec.pushLengthPrefixed(this.bytes.subarray(sample.offset, sample.offset + sample.size), sample.ptsMs);
        return true;
    }

    private pushNext(): boolean {
        if (!this.pushSample()) return false;
        this.drain();
        return true;
    }

    private drain(): void {
        const dec = this.dec;
        if (!dec) return;
        for (let frame = dec.next(); frame; frame = dec.next()) this.queue.push(frame);
    }
}
