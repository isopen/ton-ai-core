import { HuggingFaceComponents } from '../src/components';
import { HuggingFaceSkills } from '../src/skills';
import type { HuggingFaceMessage } from '../src/types';

function context() {
    return {
        logger: { debug: () => undefined, info: () => undefined, warn: () => undefined, error: () => undefined },
        config: {},
        events: { emit: () => undefined, on: () => undefined },
    } as any;
}

function makeApi(generator: (...args: any[]) => any, timeoutMs = 1000): HuggingFaceSkills {
    const api = new HuggingFaceSkills(context(), new HuggingFaceComponents(), { timeoutMs });
    (api as any).getPipeline = async () => generator;
    return api;
}

const messages: HuggingFaceMessage[] = [{ role: 'user', content: 'hello' }];

describe('Hugging Face cancellation and fallback', () => {
    test('abort stops the turn without starting the text-prompt fallback', async () => {
        const controller = new AbortController();
        const generator = jest.fn((_input: unknown) => new Promise((_resolve, reject) => {
            controller.signal.addEventListener('abort', () => reject(new Error('generation aborted')), { once: true });
        }));
        const api = makeApi(generator);
        const pending = api.chatCompletion({ messages, signal: controller.signal });
        controller.abort();

        await expect(pending).rejects.toThrow(/aborted/);
        expect(generator).toHaveBeenCalledTimes(1);
    });

    test('timeout is not retried with a second generation', async () => {
        const generator = jest.fn(() => new Promise(() => undefined));
        const api = makeApi(generator, 20);

        await expect(api.chatCompletion({ messages })).rejects.toThrow(/timeout after 20ms/);
        expect(generator).toHaveBeenCalledTimes(1);
    });

    test('an unsupported chat input still falls back to a plain prompt', async () => {
        const generator = jest.fn()
            .mockRejectedValueOnce(new Error('expected a string prompt'))
            .mockResolvedValueOnce([{ generated_text: 'fallback answer' }]);
        const api = makeApi(generator);

        const result = await api.chatCompletion({ messages });
        expect(generator).toHaveBeenCalledTimes(2);
        expect(result.choices[0].message.content).toBe('fallback answer');
    });
});
