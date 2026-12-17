import type { SessionPermissionRule } from '@ton-ai/opencode';
import {
    engineSecurityCapabilities,
    type DurevengineKind,
    type EngineSecurityCapabilities,
} from './engine-registry';

export { engineSecurityCapabilities };
export type { EngineSecurityCapabilities };

export type SecurityEngineKind = DurevengineKind;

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

export function gatedPermissionRules(kind: SecurityEngineKind): SessionPermissionRule[] {
    if (!engineSecurityCapabilities(kind).sessionPermissionRules) return [];
    return [...GATED_PERMISSION_RULES, ...OPENCODE_SECRET_GUARD_RULES].map((rule) => ({ ...rule }));
}
