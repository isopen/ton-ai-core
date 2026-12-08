export function jsonText(value: unknown): string {
    if (typeof value === 'string') return value;
    if (Array.isArray(value)) {
        return value.map((item) => {
            if (typeof item === 'string') return item;
            if (item && typeof item === 'object' && typeof (item as Record<string, unknown>).text === 'string') {
                return String((item as Record<string, unknown>).text);
            }
            return jsonText(item);
        }).join('\n');
    }
    try {
        return JSON.stringify(value ?? '');
    } catch {
        return String(value ?? '');
    }
}

export function clip(value: string, limit: number): string {
    const text = String(value || '');
    return text.length > limit ? `${text.slice(0, limit)}…` : text;
}
