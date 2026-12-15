/**
 * @jest-environment jsdom
 */
import { render } from '@ton-ai/atom';
import { LocalMediaBubble } from '../dist/components/local-media-bubble.js';

function h(type: any, props: Record<string, any> = {}, ...children: any[]): any {
    return { type, props: { ...props }, children: children.flat(), key: (props as any)?.key ?? null };
}

function item(over: Record<string, any> = {}): any {
    return { id: 77, url: 'blob:x', kind: 'photo', width: 100, height: 50, progress: 40, ...over };
}

function msg(items: any[]): any {
    return { id: -5, fromId: null, sender: 'You', date: 0, message: '', out: true, peerId: null, localMedia: { items } };
}

async function mount(m: any): Promise<HTMLElement> {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const Probe: any = () => h(LocalMediaBubble as any, { m, timeStr: '12:00', out: m.out });
    render(Probe, container);
    await new Promise((r) => setTimeout(r, 30));
    return container;
}

describe('LocalMediaBubble', () => {
    test('shows upload progress and dispatches cancel on tap', async () => {
        const events: any[] = [];
        const onCancel = (e: Event) => events.push((e as CustomEvent).detail);
        window.addEventListener('tg-cancel-media', onCancel);
        try {
            const container = await mount(msg([item()]));
            expect(container.querySelector('.local-media__pct')?.textContent).toBe('40%');
            (container.querySelector('.local-media__action') as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true }));
            expect(events).toEqual([{ id: -5, itemId: 77 }]);
            container.remove();
        } finally {
            window.removeEventListener('tg-cancel-media', onCancel);
        }
    });

    test('a failed upload offers retry instead of progress', async () => {
        const events: any[] = [];
        const onRetry = (e: Event) => events.push((e as CustomEvent).detail);
        window.addEventListener('tg-retry-media', onRetry);
        try {
            const container = await mount(msg([item({ kind: 'video', progress: 0, failed: true })]));
            expect(container.querySelector('.local-media__bar')).toBeNull();
            expect(container.querySelector('.local-media__retry')).not.toBeNull();
            (container.querySelector('.local-media__action') as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true }));
            expect(events).toEqual([{ id: -5, itemId: 77 }]);
            container.remove();
        } finally {
            window.removeEventListener('tg-retry-media', onRetry);
        }
    });

    test('several picked files render as one media grid', async () => {
        const container = await mount(msg([item({ id: 1 }), item({ id: 2, kind: 'video' }), item({ id: 3 })]));
        expect(container.querySelector('.local-media_grid_3')).not.toBeNull();
        expect(container.querySelectorAll('.local-media__cell').length).toBe(3);
        container.remove();
    });
});
