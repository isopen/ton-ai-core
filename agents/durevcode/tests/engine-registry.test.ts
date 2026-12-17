import { describe, expect, test } from '@jest/globals';
import {
    ENGINE_KINDS,
    engineDescriptor,
    engineModelFamily,
    enginePluginName,
    engineSecurityCapabilities,
    isEngineKind,
    normalizeEngineKind,
    normalizeEngineProvider,
} from '../engine-registry';
import { engineSecurityCapabilities as policyCapabilities } from '../permission-policy';

describe('engine registry', () => {
    test('lists every engine in menu order with its plugin, labels and security row', () => {
        expect([...ENGINE_KINDS]).toEqual(['durevengine', 'opencode', 'claudecode', 'dseek', 'codex']);
        expect(ENGINE_KINDS.map(enginePluginName)).toEqual(['durevcode', 'opencode', 'claudecode', 'dseek', 'codex']);
        expect(ENGINE_KINDS.map((kind) => engineDescriptor(kind).labelKey)).toEqual([
            'ENGINE_DUREVENGINE_LABEL',
            'ENGINE_OPENCODE_LABEL',
            'ENGINE_CLAUDECODE_LABEL',
            'ENGINE_DSEEK_LABEL',
            'ENGINE_CODEX_LABEL',
        ]);
        expect(engineDescriptor('claudecode').topicIcon).toBe('star');
        expect(engineDescriptor('durevengine').topicIcon).toBe('diamond');
        expect(engineDescriptor('opencode').topicIcon).toBe('robot');
        expect(engineDescriptor('dseek').topicIcon).toBe('robot');
        expect(engineDescriptor('codex').topicIcon).toBe('pumpkin');
        expect(engineDescriptor('durevengine').iconEmoji).toBe('💎');
        expect(engineDescriptor('opencode').iconEmoji).toBe('🤖');
        expect(engineDescriptor('claudecode').iconEmoji).toBe('⭐️');
        expect(engineDescriptor('dseek').iconEmoji).toBe('🤯');
        expect(engineDescriptor('codex').iconEmoji).toBe('🎃');
        expect(engineDescriptor('dseek').nativeSubagentTranscripts).toBe(true);
        expect(engineDescriptor('dseek').externalWatcher).toBe(true);
        expect(engineDescriptor('claudecode').externalWatcher).toBe(true);
        expect(engineDescriptor('codex').externalWatcher).toBe(true);
        expect(engineDescriptor('opencode').externalWatcher).toBe(false);
        expect(ENGINE_KINDS.map((kind) => engineDescriptor(kind).approvalBridge)).toEqual([true, true, true, true, true]);
        expect(ENGINE_KINDS.map((kind) => engineDescriptor(kind).questionBridge)).toEqual([true, true, false, true, true]);
        expect(ENGINE_KINDS.map((kind) => engineDescriptor(kind).costReporting)).toEqual([false, true, true, false, false]);
        expect(engineDescriptor('codex').defaultModel).toBe('opencode-go/gpt-6-luna');
        expect(engineDescriptor('codex').accessEngine).toBe('opencode');
        expect(engineDescriptor('codex').modelFamily).toBe('codex');
        for (const kind of ENGINE_KINDS) {
            expect(engineSecurityCapabilities(kind)).toEqual(policyCapabilities(kind));
        }
    });

    test('normalizes engine aliases and providers', () => {
        for (const kind of ENGINE_KINDS) {
            expect(isEngineKind(kind)).toBe(true);
            expect(normalizeEngineKind(kind)).toBe(kind);
        }
        expect(isEngineKind('claude')).toBe(false);
        expect(normalizeEngineKind('durevcode')).toBe('durevengine');
        expect(normalizeEngineKind('claude-code')).toBe('claudecode');
        expect(normalizeEngineKind('DSH')).toBe('dseek');
        expect(normalizeEngineKind('deepseek-harness')).toBe('dseek');
        expect(normalizeEngineKind('codex-cli')).toBe('codex');
        expect(normalizeEngineKind('unknown')).toBeUndefined();
        expect(normalizeEngineProvider('opencode')).toBe('modelsdev');
        expect(normalizeEngineProvider('cloudru')).toBe('cloudru');
        expect(normalizeEngineProvider('other')).toBeUndefined();
    });

    test('maps default model families and preferred variants', () => {
        expect(engineModelFamily('opencode', 'modelsdev')).toBe('deepseek');
        expect(engineModelFamily('durevengine', 'modelsdev')).toBe('deepseek');
        expect(engineModelFamily('durevengine', 'huggingface')).toBe('default');
        expect(engineModelFamily('claudecode', 'modelsdev')).toBe('claude');
        expect(engineModelFamily('dseek', 'modelsdev')).toBe('deepseek');
        expect(engineModelFamily('codex', 'modelsdev')).toBe('codex');
        expect(engineDescriptor('claudecode').preferredVariant).toBe('low');
        expect(engineDescriptor('codex').preferredVariant).toBe('low');
        expect(engineDescriptor('dseek').defaultModel).toBe('opencode-go/deepseek-v4.1-flash');
        expect(engineDescriptor('claudecode').defaultModel).toBe('opencode-go/claude-haiku-5-5');
    });
});
