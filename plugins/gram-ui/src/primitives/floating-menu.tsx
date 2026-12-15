import { h } from '@ton-ai/atom/jsx-runtime';
import { useEffect, useRef, useState } from '@ton-ai/atom/hooks';

export type FloatingMenuPlacement = 'top' | 'bottom' | 'left' | 'right';
export type FloatingMenuAlign = 'start' | 'center' | 'end';

export interface FloatingMenuItem {
    id: string;
    label: string;
    icon?: any;
    disabled?: boolean;
    danger?: boolean;
    hint?: string;
    onSelect?: (id: string) => void;
}

export interface FloatingMenuProps {
    open: boolean;
    anchorRef: { current: HTMLElement | null };
    items: FloatingMenuItem[];
    onClose: () => void;
    placement?: FloatingMenuPlacement;
    align?: FloatingMenuAlign;
    offset?: number;
    width?: number | string;
    className?: string;
    ariaLabel?: string;
    closeOnSelect?: boolean;
}

const EDGE_PADDING = 8;

export function FloatingMenu({
    open,
    anchorRef,
    items,
    onClose,
    placement = 'top',
    align = 'start',
    offset = 8,
    width,
    className = '',
    ariaLabel,
    closeOnSelect = true,
}: FloatingMenuProps) {
    const menuRef = useRef<HTMLDivElement | null>(null);
    const [pos, setPos] = useState<{ left: number; top: number }>({ left: 0, top: 0 });
    const [activeIndex, setActiveIndex] = useState(0);

    useEffect(() => {
        if (!open) return;
        const update = () => {
            const anchor = anchorRef.current;
            const menu = menuRef.current;
            if (!anchor) return;
            const rect = anchor.getBoundingClientRect();
            const mw = menu?.offsetWidth || (typeof width === 'number' ? width : 220);
            const mh = menu?.offsetHeight || 0;
            const vw = window.innerWidth || 0;
            const vh = window.innerHeight || 0;
            let left = rect.left;
            let top = rect.top - mh - offset;
            if (placement === 'bottom') top = rect.bottom + offset;
            else if (placement === 'left') { left = rect.left - mw - offset; top = rect.top; }
            else if (placement === 'right') { left = rect.right + offset; top = rect.top; }
            if (placement === 'top' || placement === 'bottom') {
                if (align === 'center') left = rect.left + rect.width / 2 - mw / 2;
                else if (align === 'end') left = rect.right - mw;
            } else if (align === 'center') {
                top = rect.top + rect.height / 2 - mh / 2;
            } else if (align === 'end') {
                top = rect.bottom - mh;
            }
            if (vw > 0) left = Math.max(EDGE_PADDING, Math.min(left, vw - mw - EDGE_PADDING));
            if (vh > 0) top = Math.max(EDGE_PADDING, Math.min(top, vh - mh - EDGE_PADDING));
            setPos({ left, top });
        };
        update();
        const raf = requestAnimationFrame(update);
        const onPointer = (e: any) => {
            const target = e.target as Node | null;
            if (!target) return;
            if (menuRef.current?.contains(target)) return;
            if (anchorRef.current?.contains(target)) return;
            onClose();
        };
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                e.preventDefault();
                onClose();
                anchorRef.current?.focus();
            }
        };
        document.addEventListener('pointerdown', onPointer, true);
        window.addEventListener('resize', update);
        window.addEventListener('scroll', update, true);
        window.addEventListener('keydown', onKey);
        const first = items.findIndex((item) => !item.disabled);
        setActiveIndex(first < 0 ? 0 : first);
        const focusTimer = setTimeout(() => {
            const node = menuRef.current?.querySelectorAll<HTMLButtonElement>('.FloatingMenu__item:not(:disabled)');
            node?.[0]?.focus({ preventScroll: true });
        }, 0);
        return () => {
            cancelAnimationFrame(raf);
            clearTimeout(focusTimer);
            document.removeEventListener('pointerdown', onPointer, true);
            window.removeEventListener('resize', update);
            window.removeEventListener('scroll', update, true);
            window.removeEventListener('keydown', onKey);
        };
    }, [open, placement, align, offset, width]);

    const enabledIndexes = items.map((item, index) => (item.disabled ? -1 : index)).filter((index) => index >= 0);

    const move = (delta: number) => {
        if (!enabledIndexes.length) return;
        const current = enabledIndexes.indexOf(activeIndex);
        const next = (current + delta + enabledIndexes.length) % enabledIndexes.length;
        setActiveIndex(enabledIndexes[next]);
        const buttons = menuRef.current?.querySelectorAll<HTMLButtonElement>('.FloatingMenu__item');
        buttons?.[enabledIndexes[next]]?.focus({ preventScroll: true });
    };

    const onKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'ArrowDown') {
            e.preventDefault();
            move(1);
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            move(-1);
        } else if (e.key === 'Home') {
            e.preventDefault();
            if (enabledIndexes.length) {
                setActiveIndex(enabledIndexes[0]);
                menuRef.current?.querySelectorAll<HTMLButtonElement>('.FloatingMenu__item')?.[enabledIndexes[0]]?.focus({ preventScroll: true });
            }
        } else if (e.key === 'End') {
            e.preventDefault();
            const last = enabledIndexes[enabledIndexes.length - 1];
            if (last !== undefined) {
                setActiveIndex(last);
                menuRef.current?.querySelectorAll<HTMLButtonElement>('.FloatingMenu__item')?.[last]?.focus({ preventScroll: true });
            }
        } else if (e.key === 'Tab') {
            onClose();
        }
    };

    if (!open) return null;

    let cls = 'FloatingMenu FloatingMenu_' + placement;
    if (className) cls += ' ' + className;
    const style = 'left:' + pos.left + 'px;top:' + pos.top + 'px;' + (width !== undefined ? 'width:' + (typeof width === 'number' ? width + 'px' : width) + ';' : '');

    return (
        <div ref={menuRef} class={cls} role="menu" aria-label={ariaLabel} style={style} onKeyDown={onKeyDown as any}>
            {items.map((item) => (
                <button
                    key={item.id}
                    type="button"
                    role="menuitem"
                    class={'FloatingMenu__item' + (item.danger ? ' is-danger' : '') + (item.disabled ? ' is-disabled' : '')}
                    disabled={item.disabled}
                    aria-disabled={item.disabled ? 'true' : undefined}
                    onClick={(e: any) => {
                        e.stopPropagation();
                        if (item.disabled) return;
                        item.onSelect?.(item.id);
                        if (closeOnSelect) onClose();
                    }}
                >
                    {item.icon ? <span class="FloatingMenu__icon" aria-hidden="true">{item.icon}</span> : null}
                    <span class="FloatingMenu__label">{item.label}</span>
                    {item.hint ? <span class="FloatingMenu__hint">{item.hint}</span> : null}
                </button>
            ))}
        </div>
    );
}
