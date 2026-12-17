import { describe, expect, test } from '@jest/globals';
import {
    CORE_GATED_PERMISSION_NAMES,
    GATED_PERMISSION_RULES,
    engineSecurityCapabilities,
    gatedPermissionRules,
} from '../permission-policy';

describe('engine security policy matrix', () => {
    test('declares each engine security layer explicitly', () => {
        expect(engineSecurityCapabilities('durevengine')).toEqual({
            nativeSecretGuard: true,
            shellControl: true,
            trustedRoots: true,
            sessionPermissionRules: false,
            cliPermissionMode: false,
            toolAllowDeny: false,
        });
        expect(engineSecurityCapabilities('opencode')).toEqual({
            nativeSecretGuard: true,
            shellControl: false,
            trustedRoots: false,
            sessionPermissionRules: true,
            cliPermissionMode: false,
            toolAllowDeny: false,
        });
        expect(engineSecurityCapabilities('claudecode')).toEqual({
            nativeSecretGuard: false,
            shellControl: false,
            trustedRoots: false,
            sessionPermissionRules: false,
            cliPermissionMode: true,
            toolAllowDeny: true,
        });
        expect(engineSecurityCapabilities('dseek')).toEqual({
            nativeSecretGuard: true,
            shellControl: false,
            trustedRoots: false,
            sessionPermissionRules: false,
            cliPermissionMode: true,
            toolAllowDeny: false,
        });
        expect(engineSecurityCapabilities('codex')).toEqual({
            nativeSecretGuard: false,
            shellControl: false,
            trustedRoots: false,
            sessionPermissionRules: false,
            cliPermissionMode: true,
            toolAllowDeny: false,
        });
    });

    test('applies session rules only where the engine supports them', () => {
        expect(gatedPermissionRules('opencode')).toEqual([
            { permission: 'edit', pattern: '*', action: 'ask' },
            { permission: 'external_directory', pattern: '*', action: 'ask' },
            { permission: 'bash', pattern: '*', action: 'ask' },
            { permission: 'webfetch', pattern: '*', action: 'ask' },
            { permission: 'read', pattern: '*.env', action: 'deny' },
            { permission: 'read', pattern: '*.env.*', action: 'deny' },
            { permission: 'read', pattern: '*.env.example', action: 'allow' },
            { permission: 'edit', pattern: '*.env', action: 'deny' },
            { permission: 'edit', pattern: '*.env.*', action: 'deny' },
            { permission: 'edit', pattern: '*.env.example', action: 'allow' },
        ]);
        expect(gatedPermissionRules('durevengine')).toEqual([]);
        expect(gatedPermissionRules('claudecode')).toEqual([]);
        expect(gatedPermissionRules('dseek')).toEqual([]);
        expect(gatedPermissionRules('codex')).toEqual([]);
        const copy = gatedPermissionRules('opencode');
        copy.pop();
        expect(GATED_PERMISSION_RULES).toHaveLength(4);
        expect([...CORE_GATED_PERMISSION_NAMES].sort()).toEqual(['bash', 'edit', 'external_directory']);
    });

    test('secret guard rules deny secret env files before allowing the example template', () => {
        const rules = gatedPermissionRules('opencode');
        for (const permission of ['read', 'edit']) {
            const matching = rules.filter((rule) => rule.permission === permission);
            const env = matching.findIndex((rule) => rule.pattern === '*.env' && rule.action === 'deny');
            const envAll = matching.findIndex((rule) => rule.pattern === '*.env.*' && rule.action === 'deny');
            const example = matching.findIndex((rule) => rule.pattern === '*.env.example' && rule.action === 'allow');
            expect(env).toBeGreaterThanOrEqual(0);
            expect(envAll).toBeGreaterThan(env);
            expect(example).toBeGreaterThan(envAll);
        }
    });
});
