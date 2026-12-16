import type { SessionPermissionRule } from '@ton-ai/opencode';

export type SecurityEngineKind = 'durevengine' | 'opencode' | 'claudecode' | 'dseek';

export const GATED_PERMISSION_RULES: ReadonlyArray<SessionPermissionRule> = [
    { permission: 'edit', pattern: '*', action: 'ask' },
    { permission: 'external_directory', pattern: '*', action: 'ask' },
    { permission: 'bash', pattern: '*', action: 'ask' },
    { permission: 'webfetch', pattern: '*', action: 'ask' },
];

export const CORE_GATED_PERMISSION_NAMES: ReadonlySet<string> = new Set([
    'edit',
    'external_directory',
    'bash',
]);

export const OPENCODE_SECRET_GUARD_RULES: ReadonlyArray<SessionPermissionRule> = [
    { permission: 'read', pattern: '*.env', action: 'deny' },
    { permission: 'read', pattern: '*.env.*', action: 'deny' },
    { permission: 'read', pattern: '*.env.example', action: 'allow' },
    { permission: 'edit', pattern: '*.env', action: 'deny' },
    { permission: 'edit', pattern: '*.env.*', action: 'deny' },
    { permission: 'edit', pattern: '*.env.example', action: 'allow' },
];

export interface EngineSecurityCapabilities {
    nativeSecretGuard: boolean;
    shellControl: boolean;
    trustedRoots: boolean;
    sessionPermissionRules: boolean;
    cliPermissionMode: boolean;
    toolAllowDeny: boolean;
}

export function engineSecurityCapabilities(kind: SecurityEngineKind): EngineSecurityCapabilities {
    if (kind === 'durevengine') {
        return {
            nativeSecretGuard: true,
            shellControl: true,
            trustedRoots: true,
            sessionPermissionRules: false,
            cliPermissionMode: false,
            toolAllowDeny: false,
        };
    }
    if (kind === 'claudecode') {
        return {
            nativeSecretGuard: false,
            shellControl: false,
            trustedRoots: false,
            sessionPermissionRules: false,
            cliPermissionMode: true,
            toolAllowDeny: true,
        };
    }
    if (kind === 'dseek') {
        return {
            nativeSecretGuard: false,
            shellControl: false,
            trustedRoots: false,
            sessionPermissionRules: false,
            cliPermissionMode: true,
            toolAllowDeny: false,
        };
    }
    return {
        nativeSecretGuard: true,
        shellControl: false,
        trustedRoots: false,
        sessionPermissionRules: true,
        cliPermissionMode: false,
        toolAllowDeny: false,
    };
}

export function gatedPermissionRules(kind: SecurityEngineKind): SessionPermissionRule[] {
    if (!engineSecurityCapabilities(kind).sessionPermissionRules) return [];
    return [...GATED_PERMISSION_RULES, ...OPENCODE_SECRET_GUARD_RULES].map((rule) => ({ ...rule }));
}
