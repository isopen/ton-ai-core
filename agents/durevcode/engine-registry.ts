export type DurevengineKind = 'durevengine' | 'opencode' | 'claudecode' | 'dseek' | 'codex';

export type DurevengineProvider = 'cloudru' | 'gigachat' | 'huggingface' | 'modelsdev';

export type ModelAccessEngine = 'opencode' | 'claudecode';

export type EngineModelFamily = 'default' | 'claude' | 'deepseek' | 'codex';

export type EngineLabelKey =
    | 'ENGINE_DUREVENGINE_LABEL'
    | 'ENGINE_OPENCODE_LABEL'
    | 'ENGINE_CLAUDECODE_LABEL'
    | 'ENGINE_DSEEK_LABEL'
    | 'ENGINE_CODEX_LABEL';

export type EngineAccessHintKey = 'OPENCODE_ACCESS_HINT' | 'CLAUDE_ACCESS_HINT' | 'DSEEK_ACCESS_HINT' | 'CODEX_ACCESS_HINT';

export type EngineAccessTitleKey = 'OPENCODE_ACCESS_TITLE' | 'CLAUDE_ACCESS_TITLE' | 'DSEEK_ACCESS_TITLE' | 'CODEX_ACCESS_TITLE';

export interface EngineSecurityCapabilities {
    nativeSecretGuard: boolean;
    shellControl: boolean;
    trustedRoots: boolean;
    sessionPermissionRules: boolean;
    cliPermissionMode: boolean;
    toolAllowDeny: boolean;
}

export interface EngineDescriptor {
    kind: DurevengineKind;
    pluginName: string;
    defaultModel: string;
    labelKey: EngineLabelKey;
    accessHintKey: EngineAccessHintKey;
    accessTitleKey: EngineAccessTitleKey;
    accessEngine: ModelAccessEngine | null;
    topicIcon: 'star' | 'robot' | 'diamond' | 'pumpkin';
    iconEmoji: string;
    modelFamily: EngineModelFamily;
    preferredVariant: 'low' | 'max' | '';
    nativeSubagentTranscripts: boolean;
    externalWatcher: boolean;
    approvalBridge: boolean;
    questionBridge: boolean;
    costReporting: boolean;
    security: EngineSecurityCapabilities;
}

export const ENGINE_KINDS: ReadonlyArray<DurevengineKind> = ['durevengine', 'opencode', 'claudecode', 'dseek', 'codex'];

const ENGINE_ALIASES: Record<string, DurevengineKind> = {
    durevengine: 'durevengine',
    durevcode: 'durevengine',
    opencode: 'opencode',
    claudecode: 'claudecode',
    claude: 'claudecode',
    'claude-code': 'claudecode',
    dseek: 'dseek',
    dsh: 'dseek',
    deepseek: 'dseek',
    'deepseek-harness': 'dseek',
    deepseekharness: 'dseek',
    codex: 'codex',
    'codex-cli': 'codex',
};

const ENGINE_DESCRIPTORS: Record<DurevengineKind, EngineDescriptor> = {
    durevengine: {
        kind: 'durevengine',
        pluginName: 'durevcode',
        defaultModel: 'opencode-go/deepseek-v4.1-flash',
        labelKey: 'ENGINE_DUREVENGINE_LABEL',
        accessHintKey: 'OPENCODE_ACCESS_HINT',
        accessTitleKey: 'OPENCODE_ACCESS_TITLE',
        accessEngine: null,
        topicIcon: 'diamond',
        iconEmoji: '💎',
        modelFamily: 'default',
        preferredVariant: '',
        nativeSubagentTranscripts: false,
        externalWatcher: false,
        approvalBridge: true,
        questionBridge: true,
        costReporting: false,
        security: {
            nativeSecretGuard: true,
            shellControl: true,
            trustedRoots: true,
            sessionPermissionRules: false,
            cliPermissionMode: false,
            toolAllowDeny: false,
        },
    },
    opencode: {
        kind: 'opencode',
        pluginName: 'opencode',
        defaultModel: 'opencode-go/deepseek-v4.1-flash',
        labelKey: 'ENGINE_OPENCODE_LABEL',
        accessHintKey: 'OPENCODE_ACCESS_HINT',
        accessTitleKey: 'OPENCODE_ACCESS_TITLE',
        accessEngine: 'opencode',
        topicIcon: 'robot',
        iconEmoji: '🤖',
        modelFamily: 'deepseek',
        preferredVariant: '',
        nativeSubagentTranscripts: false,
        externalWatcher: false,
        approvalBridge: true,
        questionBridge: true,
        costReporting: true,
        security: {
            nativeSecretGuard: true,
            shellControl: false,
            trustedRoots: false,
            sessionPermissionRules: true,
            cliPermissionMode: false,
            toolAllowDeny: false,
        },
    },
    claudecode: {
        kind: 'claudecode',
        pluginName: 'claudecode',
        defaultModel: 'opencode-go/claude-haiku-5-5',
        labelKey: 'ENGINE_CLAUDECODE_LABEL',
        accessHintKey: 'CLAUDE_ACCESS_HINT',
        accessTitleKey: 'CLAUDE_ACCESS_TITLE',
        accessEngine: 'claudecode',
        topicIcon: 'star',
        iconEmoji: '⭐️',
        modelFamily: 'claude',
        preferredVariant: 'low',
        nativeSubagentTranscripts: true,
        externalWatcher: true,
        approvalBridge: true,
        questionBridge: false,
        costReporting: true,
        security: {
            nativeSecretGuard: false,
            shellControl: false,
            trustedRoots: false,
            sessionPermissionRules: false,
            cliPermissionMode: true,
            toolAllowDeny: true,
        },
    },
    dseek: {
        kind: 'dseek',
        pluginName: 'dseek',
        defaultModel: 'opencode-go/deepseek-v4.1-flash',
        labelKey: 'ENGINE_DSEEK_LABEL',
        accessHintKey: 'DSEEK_ACCESS_HINT',
        accessTitleKey: 'DSEEK_ACCESS_TITLE',
        accessEngine: 'opencode',
        topicIcon: 'robot',
        iconEmoji: '🤯',
        modelFamily: 'deepseek',
        preferredVariant: '',
        nativeSubagentTranscripts: true,
        externalWatcher: true,
        approvalBridge: true,
        questionBridge: true,
        costReporting: false,
        security: {
            nativeSecretGuard: true,
            shellControl: false,
            trustedRoots: false,
            sessionPermissionRules: false,
            cliPermissionMode: true,
            toolAllowDeny: false,
        },
    },
    codex: {
        kind: 'codex',
        pluginName: 'codex',
        defaultModel: 'opencode-go/gpt-6-luna',
        labelKey: 'ENGINE_CODEX_LABEL',
        accessHintKey: 'CODEX_ACCESS_HINT',
        accessTitleKey: 'CODEX_ACCESS_TITLE',
        accessEngine: 'opencode',
        topicIcon: 'pumpkin',
        iconEmoji: '🎃',
        modelFamily: 'codex',
        preferredVariant: 'low',
        nativeSubagentTranscripts: true,
        externalWatcher: true,
        approvalBridge: true,
        questionBridge: true,
        costReporting: false,
        security: {
            nativeSecretGuard: false,
            shellControl: false,
            trustedRoots: false,
            sessionPermissionRules: false,
            cliPermissionMode: true,
            toolAllowDeny: false,
        },
    },
};

export function engineDescriptor(kind: DurevengineKind): EngineDescriptor {
    return ENGINE_DESCRIPTORS[kind];
}

export function isEngineKind(value: unknown): value is DurevengineKind {
    return typeof value === 'string' && Object.prototype.hasOwnProperty.call(ENGINE_DESCRIPTORS, value);
}

export function normalizeEngineKind(value: unknown): DurevengineKind | undefined {
    const raw = typeof value === 'string' ? value.trim().toLowerCase() : '';
    if (!raw) return undefined;
    return Object.prototype.hasOwnProperty.call(ENGINE_ALIASES, raw) ? ENGINE_ALIASES[raw] : undefined;
}

export function isEngineProvider(value: unknown): value is DurevengineProvider {
    return value === 'cloudru' || value === 'gigachat' || value === 'huggingface' || value === 'modelsdev';
}

export function normalizeEngineProvider(value: unknown): DurevengineProvider | undefined {
    if (value === 'opencode') return 'modelsdev';
    return isEngineProvider(value) ? value : undefined;
}

export function enginePluginName(kind: DurevengineKind): string {
    return engineDescriptor(kind).pluginName;
}

export function engineSecurityCapabilities(kind: DurevengineKind): EngineSecurityCapabilities {
    return engineDescriptor(kind).security;
}

export function engineModelFamily(kind: DurevengineKind, provider: DurevengineProvider): EngineModelFamily {
    if (kind === 'durevengine') return provider === 'modelsdev' ? 'deepseek' : 'default';
    return engineDescriptor(kind).modelFamily;
}
