/**
 * @jest-environment jsdom
 */
import { render } from '@ton-ai/atom';
import { QrCode } from '../dist/primitives/qr-code.js';
import { QrCodeView } from '../dist/components/qr-code-view.js';

const DATA_URL = 'data:image/png;base64,AA==';

function h(type: any, props: Record<string, any> = {}, ...children: any[]): any {
    return { type, props: { ...props }, children: children.flat(), key: (props as any)?.key ?? null };
}

function mount(node: any): HTMLElement {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const Comp: any = () => node;
    render(Comp, container);
    return container;
}

function box(el: Element | null): HTMLElement {
    expect(el).not.toBeNull();
    return el as HTMLElement;
}

describe('QrCode responsive boxes', () => {
    test('default loaded QR is fluid with a maximum size', () => {
        const c = mount(h(QrCode as any, { value: '', dataUrl: DATA_URL, size: 280, alt: 'QR' }));
        const el = box(c.querySelector('.qr-code.login-qr-wrap'));
        expect(el.style.width).toBe('100%');
        expect(el.style.maxWidth).toBe('280px');
        expect(el.style.aspectRatio).toBe('1');
        c.remove();
    });

    test('default empty QR uses the same fluid box', () => {
        const c = mount(h(QrCode as any, { value: '', size: 280, alt: 'QR' }));
        const el = box(c.querySelector('.qr-code--empty'));
        expect(el.style.width).toBe('100%');
        expect(el.style.maxWidth).toBe('280px');
        expect(el.style.aspectRatio).toBe('1');
        c.remove();
    });

    test('default loading QR uses the same fluid box', () => {
        const c = mount(h(QrCode as any, { value: 'https://example.com', size: 280, alt: 'QR' }));
        const el = box(c.querySelector('.qr-code--loading'));
        expect(el.style.width).toBe('100%');
        expect(el.style.maxWidth).toBe('280px');
        expect(el.style.aspectRatio).toBe('1');
        c.remove();
    });

    test('default error QR uses the same fluid box', () => {
        const c = mount(h(QrCode as any, { value: 'https://example.com', size: 99999, alt: 'QR' }));
        const el = box(c.querySelector('.qr-code--error'));
        expect(el.style.width).toBe('100%');
        expect(el.style.maxWidth).toBe('99999px');
        expect(el.style.aspectRatio).toBe('1');
        c.remove();
    });

    test('small QR keeps its fixed 52px box', () => {
        const c = mount(h(QrCode as any, { value: '', dataUrl: DATA_URL, size: 52, variant: 'small', alt: 'QR' }));
        const el = box(c.querySelector('.qr-code--small'));
        expect(el.style.width).toBe('52px');
        expect(el.style.height).toBe('52px');
        c.remove();
    });
});

describe('small QR timer slot', () => {
    test('reserves the timer slot at the same height as the timer row', () => {
        const c = mount(h(QrCodeView as any, { dispatch: () => {}, variant: 'small' }));
        const button = box(c.querySelector('.login-qr-small'));
        const slot = button.parentElement as HTMLElement;
        expect(slot.style.minHeight).toBe('68px');
        expect(slot.style.gap).toBe('4px');
        c.remove();
    });
});
