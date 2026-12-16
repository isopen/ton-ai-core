import { h } from '@ton-ai/atom/jsx-runtime';
import { useEffect, useRef, useState } from '@ton-ai/atom/hooks';

export type TabsVariant = 'default' | 'underline' | 'segmented' | 'subtab';

export interface TabsItem {
  id: string;
  label?: string;
  icon?: any;
  ariaLabel?: string;
  badge?: string | number;
  disabled?: boolean;
  attrs?: Record<string, any>;
}

export interface TabsProps {
  label: string;
  items: TabsItem[];
  active: string;
  onSelect: (id: string) => void;
  className?: string;
  variant?: TabsVariant;
  tabClassName?: string;
  activeClassName?: string;
  indicator?: boolean;
}

export function Tabs({
  label,
  items,
  active,
  onSelect,
  className,
  variant = 'default',
  tabClassName,
  activeClassName = 'is-active',
  indicator,
}: TabsProps) {
  const navRef = useRef<HTMLElement | null>(null);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [indicatorPos, setIndicatorPos] = useState({ left: 0, width: 0 });
  const showIndicator = indicator ?? variant === 'underline';
  const itemsKey = items.map((item) => item.id + ':' + String(item.label ?? '') + ':' + String(item.badge ?? '')).join('|');

  useEffect(() => {
    if (!showIndicator) return;
    const measure = () => {
      const nav = navRef.current;
      const index = items.findIndex((item) => item.id === active);
      const el = index >= 0 ? tabRefs.current[index] : null;
      if (!nav || !el) return;
      let next = { left: 0, width: 0 };
      try {
        if (typeof document.createRange === 'function') {
          const range = document.createRange();
          range.selectNodeContents(el);
          const rect = range.getBoundingClientRect();
          const navRect = nav.getBoundingClientRect();
          if (rect.width > 0) next = { left: rect.left - navRect.left, width: rect.width };
        }
      } catch {}
      if (!next.width) next = { left: el.offsetLeft, width: el.offsetWidth };
      setIndicatorPos((prev) => (prev.left === next.left && prev.width === next.width ? prev : next));
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [active, showIndicator, itemsKey]);

  const onKeyDown = (e: any) => {
    const key = e?.key;
    if (key !== 'ArrowRight' && key !== 'ArrowLeft' && key !== 'ArrowDown' && key !== 'ArrowUp' && key !== 'Home' && key !== 'End') return;
    const enabled = items.map((item, index) => ({ item, index })).filter(({ item }) => !item.disabled);
    if (enabled.length === 0) return;
    e.preventDefault();
    let pos = enabled.findIndex(({ item }) => item.id === active);
    if (pos < 0) pos = 0;
    if (key === 'Home') pos = 0;
    else if (key === 'End') pos = enabled.length - 1;
    else if (key === 'ArrowRight' || key === 'ArrowDown') pos = (pos + 1) % enabled.length;
    else pos = (pos - 1 + enabled.length) % enabled.length;
    const target = enabled[pos];
    onSelect(target.item.id);
    tabRefs.current[target.index]?.focus();
  };

  const navClass = 'TguiTabs TguiTabs_variant_' + variant + (className ? ' ' + className : '');

  return (
    <nav
      ref={(el: HTMLElement | null) => { navRef.current = el; }}
      class={navClass}
      aria-label={label}
      role="tablist"
      data-variant={variant}
      onKeyDown={onKeyDown as any}
    >
      {items.map((item, index) => {
        const isActive = item.id === active;
        const tabClass = 'TguiTabs__tab'
          + (tabClassName ? ' ' + tabClassName : '')
          + (isActive && activeClassName ? ' ' + activeClassName : '');
        return (
          <button
            key={item.id}
            {...(item.attrs || {})}
            type="button"
            role="tab"
            aria-selected={isActive ? 'true' : 'false'}
            aria-label={item.ariaLabel}
            disabled={item.disabled ? true : undefined}
            tabindex={isActive ? 0 : -1}
            class={tabClass}
            ref={(el: HTMLButtonElement | null) => { tabRefs.current[index] = el; }}
            onClick={() => { if (!item.disabled) onSelect(item.id); }}
          >
            {item.icon ? <span class="TguiTabs__icon">{item.icon}</span> : null}
            {item.label != null ? <span class="TguiTabs__label">{item.label}</span> : null}
            {item.badge != null ? <span class="TguiTabs__badge">{item.badge}</span> : null}
          </button>
        );
      })}
      {showIndicator ? (
        <span class="tab-underline TguiTabs__indicator" style={'left:' + indicatorPos.left + 'px;width:' + indicatorPos.width + 'px'} />
      ) : null}
    </nav>
  );
}
