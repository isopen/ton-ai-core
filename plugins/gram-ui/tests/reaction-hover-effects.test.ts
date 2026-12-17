/**
 * @jest-environment jsdom
 */

import fs from 'node:fs';
import path from 'node:path';
import { render } from '@ton-ai/atom';
import {
  REACTION_HOVER_EFFECTS,
  DEFAULT_REACTION_HOVER_EFFECT,
  normalizeReactionHoverEffect,
  resolveReactionHoverEffect,
} from '../dist/reaction-effects.js';
import { defaultState, reducer } from '../dist/state.js';
import { AppContext } from '../dist/app-context.js';
import { SettingsView } from '../dist/components/settings-view.js';
import { MessageReactionTrigger } from '../dist/components/reaction-trigger.js';

if (typeof (global as any).ResizeObserver === 'undefined') {
  (global as any).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

function h(type: any, props: Record<string, any> = {}, ...children: any[]): any {
  const flat: any[] = [];
  const push = (c: any) => {
    if (c == null || c === false || c === true) return;
    if (Array.isArray(c)) { c.forEach(push); return; }
    flat.push(c);
  };
  children.forEach(push);
  const p = { ...props };
  if (children.length > 0) p.children = children.length === 1 ? children[0] : children;
  return { type, props: p, children: flat, key: (props as any)?.key ?? null };
}

function fresh(node: any): any {
  return { ...node, props: { ...node.props }, children: node.children };
}

const cleanups: Array<() => void> = [];

function cleanupRoots(): void {
  for (const fn of cleanups.splice(0)) {
    try { fn(); } catch {}
  }
  document.body.innerHTML = '';
}

function mountRoot(Comp: any): HTMLElement {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const dom = render(Comp, container) as any;
  cleanups.push(() => {
    try { dom?.__atomRoot?.unmount?.(); } catch {}
    container.remove();
  });
  return container;
}

function mount(node: any): HTMLElement {
  const Comp: any = () => fresh(node);
  return mountRoot(Comp);
}

function mountWithEffect(node: any, reactionHoverEffect: string, animationsEnabled = true): HTMLElement {
  const value = {
    theme: 'dark',
    imageQuality: 'max',
    animationsEnabled,
    reactionHoverEffect,
    selfUserId: '',
    selectedPeer: null,
    activeSkill: null,
    pluginSkills: [],
    langCode: 'en',
    dispatch: () => {},
  };
  const Comp: any = () => {
    const child = fresh(node);
    return { type: AppContext.Provider, props: { value, children: child }, children: [child], key: null };
  };
  return mountRoot(Comp);
}

const wait = (ms = 25) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const allowed = ['👍', '🔥', '❤', '😂', '😍', '🎉', '😢', '😡', '🤔', '🙏', '👏', '💯'];

function triggerNode(counter = 0): any {
  return h(MessageReactionTrigger as any, {
    messageId: 8100 + counter,
    reactions: [{ emoji: '👍', count: 1, chosen: true }],
    documentUrls: {},
    allowedEmojis: allowed,
    allowedCustomEmojis: [],
    onReact: () => {},
  });
}

async function openTrigger(root: HTMLElement): Promise<HTMLElement> {
  const wrap = root.querySelector('.tgui-reaction-trigger-wrap') as HTMLElement;
  wrap.dispatchEvent(new MouseEvent('mouseenter'));
  await wait();
  const popover = document.body.querySelector('.tgui-reaction-trigger-popover') as HTMLElement;
  expect(popover).not.toBeNull();
  expect(popover.querySelector('.tgui-rx-effect')).not.toBeNull();
  return popover;
}

describe('reaction hover effect config', () => {
  test('exposes all seven effects, normalizes values and defaults to random', () => {
    expect(REACTION_HOVER_EFFECTS).toEqual(['spring', 'bubble', 'morph', 'popcorn', 'wave', 'gooey', 'molecules']);
    expect(DEFAULT_REACTION_HOVER_EFFECT).toBe('random');
    expect(defaultState().reactionHoverEffect).toBe('random');
    expect(normalizeReactionHoverEffect('molecules')).toBe('molecules');
    expect(normalizeReactionHoverEffect('random')).toBe('random');
    expect(normalizeReactionHoverEffect('nope')).toBe('random');
    expect(normalizeReactionHoverEffect(undefined)).toBe('random');
  });

  test('random selection is uniform over the list and fixed selection bypasses random', () => {
    const seen = REACTION_HOVER_EFFECTS.map((_, i) => resolveReactionHoverEffect('random', () => (i + 0.5) / REACTION_HOVER_EFFECTS.length));
    expect(seen).toEqual(REACTION_HOVER_EFFECTS);
    expect(resolveReactionHoverEffect('random', () => 0)).toBe('spring');
    expect(resolveReactionHoverEffect('random', () => 1)).toBe('molecules');
    expect(resolveReactionHoverEffect('random', () => -5)).toBe('spring');
    expect(resolveReactionHoverEffect('random', () => Number.NaN)).toBe('spring');
    let called = 0;
    expect(resolveReactionHoverEffect('gooey', () => { called++; return 0.9; })).toBe('gooey');
    expect(called).toBe(0);
  });

  test('reducer stores the selected effect and rejects unknown values', () => {
    const base = defaultState();
    const picked = reducer(base, { type: 'SET_REACTION_HOVER_EFFECT', effect: 'wave' });
    expect(picked.reactionHoverEffect).toBe('wave');
    expect(base.reactionHoverEffect).toBe('random');
    expect(reducer(picked, { type: 'SET_REACTION_HOVER_EFFECT', effect: 'wave' })).toBe(picked);
    expect(reducer(picked, { type: 'SET_REACTION_HOVER_EFFECT', effect: 'random' }).reactionHoverEffect).toBe('random');
    expect(reducer(picked, { type: 'SET_REACTION_HOVER_EFFECT', effect: 'broken' as any }).reactionHoverEffect).toBe('random');
  });
});

describe('reaction hover effect settings UI', () => {
  afterEach(() => { cleanupRoots(); });

  test('renders random switch and seven radio options with random selected by default', () => {
    const root = mount(h(SettingsView as any, { state: defaultState(), dispatch: () => {} }));
    const sectionLabel = Array.from(root.querySelectorAll('.tgui-settings-section-label')).find((el) => el.textContent === 'Reaction hover effect');
    expect(sectionLabel).toBeTruthy();
    const randomInput = root.querySelector('input[name="reaction-effect-random"]') as HTMLInputElement;
    expect(randomInput).not.toBeNull();
    expect(randomInput.checked).toBe(true);
    const radios = Array.from(root.querySelectorAll('input[name="reaction-effect"]')) as HTMLInputElement[];
    expect(radios.map((r) => r.value)).toEqual([...REACTION_HOVER_EFFECTS]);
    expect(radios.map((r) => r.closest('label')?.querySelector('.Radio__label')?.textContent)).toEqual([
      'Spring cascade',
      'Bubble tray',
      'Fly-out morph',
      'Popcorn',
      'Wave domino',
      'Gooey droplet',
      'Molecule assembly',
    ]);
    expect(radios.every((r) => !r.checked)).toBe(true);
  });

  test('selecting a radio or toggling random dispatches the setting', () => {
    const actions: any[] = [];
    const root = mount(h(SettingsView as any, { state: defaultState(), dispatch: (a: any) => actions.push(a) }));
    const gooey = root.querySelector('input[name="reaction-effect"][value="gooey"]') as HTMLInputElement;
    (gooey.closest('label') as HTMLElement).click();
    expect(actions).toContainEqual({ type: 'SET_REACTION_HOVER_EFFECT', effect: 'gooey' });
    actions.length = 0;
    const randomInput = root.querySelector('input[name="reaction-effect-random"]') as HTMLInputElement;
    randomInput.click();
    expect(actions).toContainEqual({ type: 'SET_REACTION_HOVER_EFFECT', effect: 'spring' });
  });

  test('shows the fixed effect selected and random off', () => {
    const state = { ...defaultState(), reactionHoverEffect: 'popcorn' as const };
    const root = mount(h(SettingsView as any, { state, dispatch: () => {} }));
    expect((root.querySelector('input[name="reaction-effect-random"]') as HTMLInputElement).checked).toBe(false);
    expect((root.querySelector('input[name="reaction-effect"][value="popcorn"]') as HTMLInputElement).checked).toBe(true);
  });

  test('chat area memo tracks reaction hover effect so settings and channel triggers re-render', async () => {
    const { areChatAreaPropsEqual } = await import('../dist/components/chat-area.js');
    const dispatch = () => {};
    const skills: any[] = [];
    const base = defaultState();
    const a: any = { dispatch, skills, state: base };
    const changed: any = { dispatch, skills, state: { ...base, reactionHoverEffect: 'morph' as const } };
    expect(areChatAreaPropsEqual(a, { dispatch, skills, state: { ...base } })).toBe(true);
    expect(areChatAreaPropsEqual(a, changed)).toBe(false);
  });
});

describe('reaction hover expansion effects', () => {
  afterEach(() => { cleanupRoots(); });

  test('each fixed effect renders on the popover and strip stage', async () => {
    for (let i = 0; i < REACTION_HOVER_EFFECTS.length; i++) {
      const effect = REACTION_HOVER_EFFECTS[i];
      const root = mountWithEffect(triggerNode(i), effect);
      const popover = await openTrigger(root);
      expect(popover.getAttribute('data-reaction-effect')).toBe(effect);
      const wrap = root.querySelector('.tgui-reaction-trigger-wrap') as HTMLElement;
      expect(wrap.getAttribute('data-reaction-effect')).toBe(effect);
      const stage = popover.querySelector('.tgui-rx-effect') as HTMLElement;
      expect(stage).not.toBeNull();
      expect(stage.classList.contains('tgui-rx-effect_' + effect)).toBe(true);
      const buttons = Array.from(stage.querySelectorAll('.tgui-reaction-allowed .tgui-reaction')) as HTMLElement[];
      expect(buttons).toHaveLength(allowed.length - 1);
      expect(buttons[buttons.length - 1].style.getPropertyValue('--rx-i')).toBe('0');
      expect(buttons[0].style.getPropertyValue('--rx-i')).toBe(String(allowed.length - 2));
      cleanupRoots();
    }
  });

  test('morph renders fly-out clones from the trigger slots limited to visible slots', async () => {
    const root = mountWithEffect(triggerNode(20), 'morph');
    const popover = await openTrigger(root);
    const clones = Array.from(popover.querySelectorAll('.tgui-rx-morph-clone')) as HTMLElement[];
    expect(clones).toHaveLength(9);
    expect(clones[0].style.getPropertyValue('--rx-i')).toBe('0');
    expect(clones[8].style.getPropertyValue('--rx-i')).toBe('8');
    expect(clones[0].querySelector('.tgui-reaction__emoji')?.textContent).toBe('🔥');
    const wrap = root.querySelector('.tgui-reaction-trigger-wrap') as HTMLElement;
    expect(wrap.getAttribute('data-reaction-effect')).toBe('morph');
  });

  test('molecules renders converging particles and nuclei for visible slots', async () => {
    const root = mountWithEffect(triggerNode(21), 'molecules');
    const popover = await openTrigger(root);
    const slots = Array.from(popover.querySelectorAll('.tgui-rx-molecule-slot')) as HTMLElement[];
    expect(slots).toHaveLength(9);
    expect(slots[0].querySelectorAll('.tgui-rx-particle')).toHaveLength(9);
    expect(slots[0].querySelector('.tgui-rx-nucleus')).not.toBeNull();
    const firstParticle = slots[0].querySelector('.tgui-rx-particle') as HTMLElement;
    expect(firstParticle.style.getPropertyValue('--rx-px')).toMatch(/^-?\d+px$/);
    expect(firstParticle.style.getPropertyValue('--rx-pc')).toMatch(/^#[0-9a-f]{6}$/);
  });

  test('gooey renders a filtered droplet layer tied to an inline svg filter', async () => {
    const root = mountWithEffect(triggerNode(22), 'gooey');
    const popover = await openTrigger(root);
    const filter = popover.querySelector('filter') as SVGElement;
    expect(filter).not.toBeNull();
    const id = filter.getAttribute('id');
    expect(id).toMatch(/^tgui-rx-gooey-\d+$/);
    const bg = popover.querySelector('.tgui-rx-gooey-bg') as HTMLElement;
    expect(bg).not.toBeNull();
    expect(bg.style.filter).toContain(`url(#${id})`);
  });

  test('popcorn and wave alternate per-slot direction variables', async () => {
    const popcornRoot = mountWithEffect(triggerNode(23), 'popcorn');
    const popcorn = await openTrigger(popcornRoot);
    const popcornButtons = Array.from(popcorn.querySelectorAll('.tgui-reaction-allowed .tgui-reaction')) as HTMLElement[];
    expect(popcornButtons[popcornButtons.length - 1].style.getPropertyValue('--rx-rot')).toBe('12deg');
    expect(popcornButtons[popcornButtons.length - 2].style.getPropertyValue('--rx-rot')).toBe('-12deg');
    cleanupRoots();

    const waveRoot = mountWithEffect(triggerNode(24), 'wave');
    const wave = await openTrigger(waveRoot);
    const waveButtons = Array.from(wave.querySelectorAll('.tgui-reaction-allowed .tgui-reaction')) as HTMLElement[];
    expect(waveButtons[waveButtons.length - 1].style.getPropertyValue('--rx-dir')).toBe('1');
    expect(waveButtons[waveButtons.length - 2].style.getPropertyValue('--rx-dir')).toBe('-1');
  });

  test('closing the vertical preview plays the reverse effect and unmounts after exit', async () => {
    for (const effect of ['spring', 'morph', 'gooey', 'popcorn', 'molecules']) {
      const root = mountWithEffect(triggerNode(40), effect);
      const wrap = root.querySelector('.tgui-reaction-trigger-wrap') as HTMLElement;
      const popover = await openTrigger(root);
      expect(popover.getAttribute('data-reaction-effect')).toBe(effect);
      wrap.dispatchEvent(new MouseEvent('mouseleave'));
      await wait(240);
      const closing = document.body.querySelector('.tgui-reaction-trigger-popover') as HTMLElement;
      expect(closing).not.toBeNull();
      expect(closing.classList.contains('tgui-reaction-trigger-popover_closing')).toBe(true);
      const stage = closing.querySelector('.tgui-rx-effect') as HTMLElement;
      expect(stage.classList.contains('tgui-rx-effect_close')).toBe(true);
      expect(stage.classList.contains('tgui-rx-effect_' + effect)).toBe(true);
      expect(stage.getAttribute('data-reaction-closing')).toBe('true');
      await wait(420);
      expect(document.body.querySelector('.tgui-reaction-trigger-popover')).toBeNull();
      cleanupRoots();
    }
  });

  test('closing with random selected reverses the randomly picked effect', async () => {
    const spy = jest.spyOn(Math, 'random').mockReturnValue(0.999);
    try {
      const root = mountWithEffect(triggerNode(41), 'random');
      const wrap = root.querySelector('.tgui-reaction-trigger-wrap') as HTMLElement;
      const popover = await openTrigger(root);
      expect(popover.getAttribute('data-reaction-effect')).toBe('molecules');
      wrap.dispatchEvent(new MouseEvent('mouseleave'));
      await wait(240);
      const stage = document.body.querySelector('.tgui-rx-effect') as HTMLElement;
      expect(stage.classList.contains('tgui-rx-effect_molecules')).toBe(true);
      expect(stage.classList.contains('tgui-rx-effect_close')).toBe(true);
    } finally {
      spy.mockRestore();
    }
  });

  test('disabling animations closes the vertical preview immediately', async () => {
    const root = mountWithEffect(triggerNode(42), 'morph', false);
    const popover = await openTrigger(root);
    expect(popover.classList.contains('tgui-reaction-trigger-popover_closing')).toBe(false);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await wait();
    expect(document.body.querySelector('.tgui-reaction-trigger-popover')).toBeNull();
  });

  test('default random setting picks a fresh random effect on each hover open', async () => {
    const spy = jest.spyOn(Math, 'random').mockReturnValue(0);
    try {
      const root = mount(triggerNode(25));
      const first = await openTrigger(root);
      expect(first.getAttribute('data-reaction-effect')).toBe('spring');
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await wait();
      spy.mockReturnValue(0.999);
      const second = await openTrigger(root);
      expect(second.getAttribute('data-reaction-effect')).toBe('molecules');
    } finally {
      spy.mockRestore();
    }
  });

  test('styles define every effect animation and disable overlays for reduced motion', () => {
    const css = fs.readFileSync(path.join(process.cwd(), 'plugins/gram-ui/dist/styles.css'), 'utf8');
    for (const effect of REACTION_HOVER_EFFECTS) {
      expect(css).toContain('.tgui-rx-effect_' + effect);
    }
    for (const name of [
      'tgui-rx-spring-stage',
      'tgui-rx-spring-item',
      'tgui-rx-bubble-stage',
      'tgui-rx-bubble-item',
      'tgui-rx-bubble-sheen',
      'tgui-rx-morph-fly',
      'tgui-rx-morph-item',
      'tgui-rx-popcorn-item',
      'tgui-rx-popcorn-glow',
      'tgui-rx-wave-item',
      'tgui-rx-wave-shimmer',
      'tgui-rx-gooey-stretch',
      'tgui-rx-gooey-drop',
      'tgui-rx-gooey-item',
      'tgui-rx-molecule-particle',
      'tgui-rx-molecules-item',
      'tgui-rx-nucleus',
    ]) {
      expect(css).toContain('@keyframes ' + name);
    }
    expect(css).toMatch(/\.tgui-rx-effect \.tgui-reaction-allowed\s*\{[^}]*position:\s*relative[^}]*z-index:\s*1/s);
    const reducedBlocks = [...css.matchAll(/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{(?:[^{}]|\{[^{}]*\})*\}/g)].map((m) => m[0]);
    expect(reducedBlocks.some((block) => block.includes('.tgui-rx-effect'))).toBe(false);
    expect(reducedBlocks.some((block) => block.includes('.tgui-picker_reaction'))).toBe(false);
    expect(css).toMatch(/\[data-animations="off"\] \.tgui-rx-effect_gooey \.tgui-reaction-allowed\s*\{[^}]*background:/s);
    expect(css).toMatch(/\[data-animations="off"\] \.tgui-rx-morph-clones,[\s\S]*?display:\s*none\s*!important/s);
    for (const effect of REACTION_HOVER_EFFECTS) {
      expect(css).toContain('.tgui-rx-effect_close.tgui-rx-effect_' + effect);
    }
    expect(css).toContain('@keyframes tgui-rx-morph-fly-back');
    expect(css).toContain('@keyframes tgui-rx-panel-in');
    expect(css).toContain('@keyframes tgui-rx-panel-out');
    expect(css).toMatch(/\.tgui-rx-effect:not\(\.tgui-rx-effect_gooey\) \.tgui-reaction-allowed\s*\{[^}]*animation:\s*tgui-rx-panel-in/s);
    expect(css).toMatch(/\.tgui-rx-effect_close:not\(\.tgui-rx-effect_gooey\) \.tgui-reaction-allowed\s*\{[^}]*animation-name:\s*tgui-rx-panel-out/s);
    expect(css).toContain('@keyframes tgui-rx-spring-stage-out');
    expect(css).toMatch(/\.tgui-rx-effect_close\.tgui-rx-effect_spring\s*\{[^}]*animation-name:\s*tgui-rx-spring-stage-out/s);
    expect(css).toMatch(/\.tgui-rx-effect_close\.tgui-rx-effect_spring \.tgui-reaction\s*\{[^}]*animation-name:\s*tgui-rx-spring-item-out/s);
    expect(css).toMatch(/\.tgui-reaction-trigger-popover_closing,\s*\.tgui-rx-effect_close\s*\{[^}]*pointer-events:\s*none/s);
  });
});
