export function parseToolArguments(raw: unknown): Record<string, string> {
    if (raw === null || raw === undefined || raw === '') return {};
    if (typeof raw === 'object') {
        const out: Record<string, string> = {};
        for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
            if (value === null || value === undefined) out[key] = '';
            else if (typeof value === 'string') out[key] = value;
            else out[key] = JSON.stringify(value) ?? '';
        }
        return out;
    }
    try {
        const parsed: unknown = JSON.parse(String(raw));
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            const out: Record<string, string> = {};
            for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
                if (value === null || value === undefined) out[key] = '';
                else if (typeof value === 'string') out[key] = value;
                else out[key] = JSON.stringify(value) ?? '';
            }
            return out;
        }
    } catch {
    }
    return {};
}
