export interface SanitizedChildEnvOptions {
    source?: NodeJS.ProcessEnv;
    allowSecretPrefixes?: string[];
    denyPrefixes?: string[];
    overrides?: Record<string, string | undefined>;
}

const SECRET_KEY_RE = /(?:KEY|TOKEN|SECRET|PASS|AUTH|CREDENTIAL|COOKIE)/i;

const SAFE_KEYS = new Set([
    'SSH_AUTH_SOCK',
    'SSH_AGENT_PID',
    'GPG_AGENT_INFO',
    'GPG_TTY',
    'XDG_RUNTIME_DIR',
    'DBUS_SESSION_BUS_ADDRESS',
]);

const DEFAULT_DENY_PREFIXES = ['TELEGRAM_', 'DUREVCODE_'];

function upperList(values: string[] | undefined): string[] {
    return (values ?? []).map((value) => String(value || '').toUpperCase()).filter((value) => value.length > 0);
}

export function sanitizedChildEnv(options: SanitizedChildEnvOptions = {}): NodeJS.ProcessEnv {
    const source = options.source ?? process.env;
    const allow = upperList(options.allowSecretPrefixes);
    const deny = [...DEFAULT_DENY_PREFIXES, ...upperList(options.denyPrefixes)];
    const env: NodeJS.ProcessEnv = {};
    for (const [key, value] of Object.entries(source)) {
        if (value === undefined) continue;
        const upper = key.toUpperCase();
        if (deny.some((prefix) => upper.startsWith(prefix))) continue;
        if (SECRET_KEY_RE.test(key) && !SAFE_KEYS.has(key) && !allow.some((prefix) => upper.startsWith(prefix))) {
            continue;
        }
        env[key] = value;
    }
    for (const [key, value] of Object.entries(options.overrides ?? {})) {
        if (value === undefined) delete env[key];
        else env[key] = value;
    }
    return env;
}
