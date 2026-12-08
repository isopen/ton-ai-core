export class RequestQueue {
    private queue: Array<() => Promise<unknown>> = [];
    private processing = false;
    private readonly maxConcurrent: number;
    private activeCount = 0;

    constructor(maxConcurrent = 1) {
        this.maxConcurrent = maxConcurrent;
    }

    add<T>(task: () => Promise<T>): Promise<T> {
        return new Promise<T>((resolve, reject) => {
            this.queue.push(async () => {
                try {
                    resolve(await task());
                } catch (error) {
                    reject(error);
                }
            });
            this.schedule();
        });
    }

    private schedule(): void {
        if (this.processing) return;
        this.processing = true;
        queueMicrotask(() => {
            this.processing = false;
            this.drain();
        });
    }

    private drain(): void {
        while (this.activeCount < this.maxConcurrent && this.queue.length > 0) {
            const task = this.queue.shift()!;
            this.activeCount += 1;
            task().finally(() => {
                this.activeCount -= 1;
                this.drain();
            });
        }
    }

    clear(): void {
        this.queue = [];
    }
}

export class MetricsCollector {
    private requestCount = 0;
    private tokenUsage = { prompt: 0, completion: 0, total: 0 };
    private responseTimes: number[] = [];
    private errors: Array<{ timestamp: number; error: string }> = [];
    private readonly maxErrors = 100;

    recordRequest(duration: number, tokens?: { prompt: number; completion: number }): void {
        this.requestCount += 1;
        this.responseTimes.push(duration);
        if (tokens) {
            this.tokenUsage.prompt += tokens.prompt;
            this.tokenUsage.completion += tokens.completion;
            this.tokenUsage.total += tokens.prompt + tokens.completion;
        }
        if (this.responseTimes.length > 1000) this.responseTimes = this.responseTimes.slice(-1000);
    }

    recordError(error: string): void {
        this.errors.push({ timestamp: Date.now(), error });
        if (this.errors.length > this.maxErrors) this.errors = this.errors.slice(-this.maxErrors);
    }

    getStats() {
        const avgResponseTime = this.responseTimes.length > 0
            ? this.responseTimes.reduce((sum, value) => sum + value, 0) / this.responseTimes.length
            : 0;
        return {
            requestCount: this.requestCount,
            tokenUsage: { ...this.tokenUsage },
            avgResponseTime,
            errorCount: this.errors.length,
            recentErrors: this.errors.slice(-10),
        };
    }

    reset(): void {
        this.requestCount = 0;
        this.tokenUsage = { prompt: 0, completion: 0, total: 0 };
        this.responseTimes = [];
        this.errors = [];
    }
}

export class HuggingFaceComponents {
    readonly requestQueue = new RequestQueue(1);
    readonly metrics = new MetricsCollector();

    cleanup(): void {
        this.requestQueue.clear();
        this.metrics.reset();
    }
}
