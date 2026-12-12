/**
 * @jest-environment jsdom
 */
import { render } from '@ton-ai/atom';
import { DialogItem } from '../dist/components/dialog-item.js';

function h(type: any, props: Record<string, any> = {}, ...children: any[]): any {
  return { type, props: { ...props }, children: children.flat(), key: (props as any)?.key ?? null };
}

function mountDialogItem(extraProps: Record<string, any> = {}) {
  const calls = { row: 0, avatar: 0 };
  const container = document.createElement('div');
  document.body.appendChild(container);
  const d = {
    peer: { type: 'user', id: '111', firstName: 'Anna', lastName: 'Sokolova' },
    lastMsg: 'hello',
    unreadCount: 0,
    date: 1700000000,
    topMessage: 1,
  };
  const Host: any = () => h(DialogItem as any, {
    d,
    selected: false,
    collapsed: false,
    typingText: '',
    selfUserId: '999',
    ...extraProps,
    onClick: () => { calls.row += 1; },
    ...(extraProps.onAvatarClick !== undefined ? { onAvatarClick: () => { calls.avatar += 1; } } : {}),
  });
  render(Host, container);
  return { container, calls };
}

describe('DialogItem story avatar', () => {
  test('avatar button opens the story without selecting the dialog', async () => {
    const { container, calls } = mountDialogItem({ onAvatarClick: () => {}, storyRing: 'unseen' });
    await new Promise((r) => setTimeout(r, 30));
    const button = container.querySelector('.DialogItem__avatarButton') as HTMLElement;
    expect(button).not.toBeNull();
    expect(button.className).toContain('DialogItem__avatarButton_ring_unseen');
    button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 30));
    expect(calls.avatar).toBe(1);
    expect(calls.row).toBe(0);
    container.remove();
  });

  test('without stories the avatar is plain and clicking it selects the dialog', async () => {
    const { container, calls } = mountDialogItem({});
    await new Promise((r) => setTimeout(r, 30));
    expect(container.querySelector('.DialogItem__avatarButton')).toBeNull();
    const avatar = container.querySelector('.Avatar') as HTMLElement;
    expect(avatar).not.toBeNull();
    avatar.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 30));
    expect(calls.row).toBe(1);
    expect(calls.avatar).toBe(0);
    container.remove();
  });

  test('close and seen rings render their classes', async () => {
    const closeMount = mountDialogItem({ onAvatarClick: () => {}, storyRing: 'close' });
    await new Promise((r) => setTimeout(r, 30));
    expect(closeMount.container.querySelector('.DialogItem__avatarButton')?.className).toContain('ring_close');
    closeMount.container.remove();
    const seenMount = mountDialogItem({ onAvatarClick: () => {}, storyRing: 'seen' });
    await new Promise((r) => setTimeout(r, 30));
    expect(seenMount.container.querySelector('.DialogItem__avatarButton')?.className).toContain('ring_seen');
    seenMount.container.remove();
  });
});
