/**
 * @jest-environment jsdom
 */
import { render } from '@ton-ai/atom';
import { useState } from '@ton-ai/atom/hooks';
import { ChatArea } from '../dist/components/chat-area.js';

function h(type: any, props: Record<string, any> = {}, ...children: any[]): any {
  return { type, props: { ...props }, children: children.flat(), key: (props as any)?.key ?? null };
}

const ROW_H = 74;
const CLIENT_H = 200;
let SH = 20 * ROW_H;
const IDS = [90, 91, 92, 93, 94, 95, 96, 97, 98, 99, 100, 101];

const settle = (ms = 120) => new Promise((r) => setTimeout(r, ms));

function msg(id: number, out = false): any {
  return { id, fromId: null, sender: out ? 'me' : 'u', date: 1700000000 + id, message: 'm' + id, out, peerId: null };
}

function installLayout() {
  SH = 20 * ROW_H;
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => CLIENT_H });
  Object.defineProperty(HTMLElement.prototype, 'scrollHeight', { configurable: true, get: () => SH });
}

function removeLayout() {
  delete (HTMLElement.prototype as any).clientHeight;
  delete (HTMLElement.prototype as any).scrollHeight;
}

function wireList(list: HTMLElement, ids: number[]) {
  const index = new Map<string, number>();
  ids.forEach((id, i) => index.set(String(id), i));
  let st = 0;
  Object.defineProperty(list, 'scrollTop', {
    configurable: true,
    get: () => st,
    set: (v: number) => {
      st = Math.max(0, Math.min(v, SH - CLIENT_H));
      list.dispatchEvent(new Event('scroll'));
    },
  });
  Object.defineProperty(list, 'clientHeight', { configurable: true, get: () => CLIENT_H });
  Object.defineProperty(list, 'scrollHeight', { configurable: true, get: () => SH });
  const rect = (top: number) => ({ top, bottom: top + ROW_H, height: ROW_H, left: 0, right: 800, width: 800, x: 0, y: top, toJSON: () => ({}) } as any);
  Object.defineProperty(list, 'getBoundingClientRect', { configurable: true, value: () => ({ top: 0, bottom: CLIENT_H, height: CLIENT_H, left: 0, right: 800, width: 800, x: 0, y: 0, toJSON: () => ({}) } as any) });
  const rows = Array.from(list.querySelectorAll<HTMLElement>('.tgui-msg-row'));
  rows.forEach((row) => {
    const m = /^msg-(\d+)$/.exec(row.id);
    const i = m && index.has(m[1]) ? index.get(m[1])! : 0;
    row.getBoundingClientRect = () => rect(i * ROW_H - st);
  });
  return { read: () => st, write: (v: number) => { list.scrollTop = v; } };
}

const PEER = { type: 'user', id: 1 };

function baseState(messages: any[], unreadCount = 0, readInboxMaxId = 0): any {
  return {
    selectedPeer: PEER,
    selectedTopic: null,
    activeSkill: null,
    messages,
    dialogs: [{ peer: PEER, unreadCount, readInboxMaxId }],
    documentUrls: {},
    peerWallpapers: {},
    defaultWallpaper: null,
    loadingMessages: false,
    scrollRestoreKey: null,
  };
}

function mountChatArea(state: any) {
  const container = document.createElement('div');
  container.setAttribute('style', 'display:flex;flex-direction:column;height:600px');
  document.body.appendChild(container);
  let setState: ((v: any) => void) | null = null;
  const Host: any = () => {
    const [st, set] = useState(state);
    setState = set;
    return h(ChatArea as any, { state: st, dispatch: () => {}, skills: [] });
  };
  render(Host, container);
  return { container, update: (v: any) => (setState as any)(v) };
}

describe('chat scroll audit harness', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    installLayout();
  });

  afterEach(() => {
    removeLayout();
    document.body.innerHTML = '';
  });

  test('the down button count updates when new messages arrive while scrolled up', async () => {
    const messages = IDS.map((id) => msg(id));
    const host = mountChatArea(baseState(messages));
    await settle();
    const list = host.container.querySelector('#tg-msg-list-content') as HTMLElement;
    const handle = wireList(list, IDS);
    handle.write(0);
    await settle(320);
    expect(host.container.querySelector('.tgui-goto-bottom')).not.toBeNull();
    expect(host.container.querySelector('.tgui-goto-bottom-count')).toBeNull();

    handle.write(3 * ROW_H);
    await settle(120);
    expect(host.container.querySelector('.tgui-goto-bottom-count')).toBeNull();

    host.update(baseState([...messages, msg(102)]));
    await settle(160);
    expect(Number(host.container.querySelector('.tgui-goto-bottom-count')!.textContent)).toBe(1);

    host.update(baseState([...messages, msg(102), msg(103)]));
    await settle(120);
    expect(Number(host.container.querySelector('.tgui-goto-bottom-count')!.textContent)).toBe(2);

    handle.write(SH - CLIENT_H);
    await settle(160);
    expect(host.container.querySelector('.tgui-goto-bottom')).toBeNull();
    expect(host.container.querySelector('.tgui-goto-bottom-count')).toBeNull();

    handle.write(0);
    await settle(320);
    expect(host.container.querySelector('.tgui-goto-bottom')).not.toBeNull();
    expect(host.container.querySelector('.tgui-goto-bottom-count')).toBeNull();
  });

  test('the jump to the first unread is not snapped to the bottom when the chat is marked read', async () => {
    const messages = Array.from({ length: 20 }, (_, i) => msg(i + 1));
    const host = mountChatArea(baseState(messages, 3, 7));
    await settle();
    const list = host.container.querySelector('#tg-msg-list-content') as HTMLElement;
    const jumped = list.scrollTop;
    expect(jumped).toBeGreaterThan(0);
    expect(jumped).toBeLessThan(SH - CLIENT_H);

    host.update(baseState(messages, 0, 20));
    await settle();
    expect(list.scrollTop).toBe(jumped);
  });
});
