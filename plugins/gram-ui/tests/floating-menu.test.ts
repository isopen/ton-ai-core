/**
 * @jest-environment jsdom
 */
import { render } from '@ton-ai/atom';
import { useState } from '@ton-ai/atom/hooks';
import { FloatingMenu } from '../dist/primitives/floating-menu.js';

function h(type: any, props: Record<string, any> = {}, ...children: any[]): any {
    return { type, props: { ...props }, children: children.flat(), key: (props as any)?.key ?? null };
}

const sleep = (ms = 30) => new Promise((r) => setTimeout(r, ms));

function mount(props: Record<string, any> = {}) {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const anchor = document.createElement('button');
    anchor.textContent = 'anchor';
    document.body.appendChild(anchor);
    anchor.getBoundingClientRect = () => ({ left: 300, top: 400, width: 40, height: 40, right: 340, bottom: 440, x: 300, y: 400, toJSON: () => ({}) });
    const anchorRef = { current: anchor };
    const selected: string[] = [];
    const closed: number[] = [];
    const items = [
        { id: 'a', label: 'Alpha', onSelect: (id: string) => selected.push(id) },
        { id: 'b', label: 'Beta', disabled: true, onSelect: (id: string) => selected.push(id) },
        { id: 'c', label: 'Gamma', onSelect: (id: string) => selected.push(id) },
    ];
    const Host: any = () => {
        const [open, setOpen] = useState(true);
        return h(FloatingMenu, {
            open,
            anchorRef,
            items,
            onClose: () => { closed.push(1); setOpen(false); },
            ...props,
        });
    };
    render(Host, container);
    return { container, selected, closed, anchor };
}

describe('FloatingMenu', () => {
    test('renders items with menu roles when open', async () => {
        const { container } = mount({ width: 220 });
        await sleep();
        const menu = container.querySelector('.FloatingMenu') as HTMLElement;
        expect(menu).not.toBeNull();
        expect(menu.getAttribute('role')).toBe('menu');
        expect(container.querySelectorAll('.FloatingMenu__item').length).toBe(3);
        expect((container.querySelector('.FloatingMenu__item') as HTMLElement).getAttribute('role')).toBe('menuitem');
        container.remove();
    });

    test('positions above the anchor by default and honours offset and align', async () => {
        const { container } = mount({ width: 220, offset: 8 });
        await sleep();
        const menu = container.querySelector('.FloatingMenu') as HTMLElement;
        expect(menu.className).toContain('FloatingMenu_top');
        expect(menu.getAttribute('style')).toContain('left:300px');
        expect(menu.getAttribute('style')).toContain('top:392px');
        container.remove();
    });

    test('placement and align are configurable on every side', async () => {
        const cases: Array<[string, string, string, string]> = [
            ['bottom', 'start', 'left:300px', 'top:448px'],
            ['bottom', 'end', 'left:120px', 'top:448px'],
            ['left', 'start', 'left:72px', 'top:400px'],
            ['right', 'center', 'left:348px', 'top:420px'],
            ['top', 'center', 'left:210px', 'top:392px'],
        ];
        for (const [placement, align, left, top] of cases) {
            const { container } = mount({ width: 220, offset: 8, placement, align });
            await sleep();
            const style = (container.querySelector('.FloatingMenu') as HTMLElement).getAttribute('style') || '';
            expect(style).toContain(left);
            expect(style).toContain(top);
            container.remove();
            document.body.innerHTML = '';
        }
    });

    test('selecting an item calls onSelect and closes', async () => {
        const { container, selected, closed } = mount();
        await sleep();
        const buttons = container.querySelectorAll('.FloatingMenu__item');
        (buttons[0] as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true }));
        await sleep(10);
        expect(selected).toEqual(['a']);
        expect(closed.length).toBe(1);
        container.remove();
    });

    test('a disabled item never selects', async () => {
        const { container, selected } = mount();
        await sleep();
        const buttons = container.querySelectorAll('.FloatingMenu__item');
        (buttons[1] as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true }));
        await sleep(10);
        expect(selected).toEqual([]);
        container.remove();
    });

    test('escape closes the menu and returns focus to the anchor', async () => {
        const { container, closed, anchor } = mount();
        await sleep();
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        await sleep(10);
        expect(closed.length).toBe(1);
        expect(document.activeElement).toBe(anchor);
        container.remove();
    });

    test('arrow keys move focus across enabled items', async () => {
        const { container } = mount();
        await sleep();
        const buttons = container.querySelectorAll('.FloatingMenu__item');
        (buttons[0] as HTMLElement).focus();
        const menu = container.querySelector('.FloatingMenu') as HTMLElement;
        menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
        await sleep(10);
        expect(document.activeElement).toBe(buttons[2]);
        menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
        await sleep(10);
        expect(document.activeElement).toBe(buttons[0]);
        container.remove();
    });
});
