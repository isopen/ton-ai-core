import type { DurevengineKind } from './engine-registry';
import * as enPack from './langs/en';
import * as ruPack from './langs/ru';
import * as zhPack from './langs/zh';
import * as hiPack from './langs/hi';

const LANG_DIRECTIVES: string[] = [enPack, ruPack, zhPack, hiPack].map((pack) => pack.promptLangDirective());
const HANDOFF_BLOCK_RE = /\n?\[durevcode-handoff[^\]]*\]\n[\s\S]*?\n\[\/durevcode-handoff\]\n?/g;
export const HANDOFF_MAX_CHARS = 6000;
export const HANDOFF_MAX_ENTRIES = 40;
export const HANDOFF_ENTRY_CHARS = 500;

export interface EngineHandoffApplied {
    from: DurevengineKind;
    chars: number;
    at: number;
}

export function stripEngineHandoff(text: string): string {
    return text.replace(HANDOFF_BLOCK_RE, '').trim();
}

export function parseHandoffMessages(text: string): Array<{ role: 'user' | 'assistant'; content: string }> {
    const messages: Array<{ role: 'user' | 'assistant'; content: string }> = [];
    for (const rawLine of String(text || '').split('\n')) {
        const line = rawLine.trim();
        if (!line) continue;
        const separator = line.indexOf(': ');
        const label = separator > 0 ? line.slice(0, separator) : '';
        const body = separator > 0 ? line.slice(separator + 2).trim() : line;
        if (!body) continue;
        if (label === 'User') {
            messages.push({ role: 'user', content: body });
        } else if (label === 'Assistant') {
            messages.push({ role: 'assistant', content: body });
        } else if (label === 'Tool' || label === 'Files') {
            const last = messages[messages.length - 1];
            if (last && last.role === 'assistant') last.content = `${last.content}\n${label}: ${body}`.slice(0, 4000);
            else messages.push({ role: 'assistant', content: `${label}: ${body}` });
        }
    }
    return messages.slice(-HANDOFF_MAX_ENTRIES);
}

export function stripPromptDirectiveEcho(text: string): string {
    let out = text.trimEnd().replace(/\n\n\[(?:durevcode:)?[0-9a-f]{16}\]$/, '');
    for (const directive of LANG_DIRECTIVES) {
        const suffix = `\n\n[${directive}]`;
        if (out.endsWith(suffix)) out = out.slice(0, out.length - suffix.length).trimEnd();
        const prefix = `[${directive}]\n\n`;
        if (out.startsWith(prefix)) out = out.slice(prefix.length);
    }
    return out;
}

export function stripDirectiveLines(text: string): string {
    let out = text;
    for (const directive of LANG_DIRECTIVES) {
        const line = `[${directive}]`;
        if (!out.includes(line)) continue;
        out = out
            .replaceAll(`\n\n${line}\n\n`, '\n\n')
            .replaceAll(`\n\n${line}`, '')
            .replaceAll(`${line}\n\n`, '')
            .replaceAll(`\n${line}\n`, '\n')
            .replaceAll(`\n${line}`, '')
            .replaceAll(`${line}\n`, '');
    }
    if (/^\[durevcode:[0-9a-f]{16}\]$/.test(out.trim())) return '';
    out = out.replace(/\s*\n\[durevcode:[0-9a-f]{16}\]\s*$/, '');
    return out;
}
