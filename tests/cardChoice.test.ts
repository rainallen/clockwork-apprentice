// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createCardChoice,
  type CardChoice,
  type CardChoiceHandlers,
  type CardOptionView,
} from '../src/ui/cardChoice';

function makeOption(overrides: Partial<CardOptionView> = {}): CardOptionView {
  return {
    id: 'strike',
    label: '敲击',
    desc: '造成 4 点伤害',
    hint: '选一个相邻敌人',
    usable: true,
    ...overrides,
  };
}

function makeOptions(count = 3): CardOptionView[] {
  return Array.from({ length: count }, (_unused, index) =>
    makeOption({ id: `card-${index}`, label: `牌 ${index + 1}`, hint: `提示 ${index + 1}` }),
  );
}

interface Harness {
  root: HTMLElement;
  onPick: ReturnType<typeof vi.fn<(index: number) => void>>;
  onSkip: ReturnType<typeof vi.fn<() => void>>;
  onDismiss: ReturnType<typeof vi.fn<() => void>>;
  choice: CardChoice;
  overlay: HTMLElement;
}

function setup(): Harness {
  const root = document.createElement('div');
  root.id = 'app';
  document.body.replaceChildren(root);

  const onPick = vi.fn<(index: number) => void>();
  const onSkip = vi.fn<() => void>();
  const onDismiss = vi.fn<() => void>();
  const handlers: CardChoiceHandlers = { onPick, onSkip, onDismiss };
  const choice = createCardChoice(root, handlers);

  return {
    root,
    onPick,
    onSkip,
    onDismiss,
    choice,
    overlay: root.querySelector<HTMLElement>('.card-choice') as HTMLElement,
  };
}

function press(key: string): void {
  document.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
}

beforeEach(() => {
  document.body.replaceChildren();
});

describe('抽三选一：初始状态', () => {
  it('初始不可见，覆盖层带 hidden 且挂在 root 里', () => {
    const { choice, overlay, root } = setup();
    expect(choice.visible).toBe(false);
    expect(overlay.hasAttribute('hidden')).toBe(true);
    expect(root.contains(overlay)).toBe(true);
  });

  it('覆盖层具备对话框语义', () => {
    const { overlay } = setup();
    expect(overlay.getAttribute('role')).toBe('dialog');
    expect(overlay.getAttribute('aria-modal')).toBe('true');
    const labelledBy = overlay.getAttribute('aria-labelledby');
    expect(labelledBy).toBeTruthy();
    expect(overlay.querySelector(`#${labelledBy}`)?.className).toBe('card-choice-title');
  });
});

describe('抽三选一：展示', () => {
  it('show 后牌数与 options 一致、可见、标题正确', () => {
    const { choice, overlay } = setup();
    choice.show({ title: '抽到三张牌', options: makeOptions(3) });

    expect(choice.visible).toBe(true);
    expect(overlay.hasAttribute('hidden')).toBe(false);
    expect(overlay.querySelectorAll('.card-item')).toHaveLength(3);
    expect(overlay.querySelector('.card-choice-title')?.textContent).toBe('抽到三张牌');
    expect(overlay.querySelectorAll('.card-label')[0]?.textContent).toBe('牌 1');
    expect(overlay.querySelectorAll('.card-hint')[2]?.textContent).toBe('提示 3');
  });

  it('重复 show 覆盖上一次内容，监听不叠加', () => {
    const { choice, overlay, onPick } = setup();
    choice.show({ title: '第一手', options: makeOptions(3) });
    choice.show({ title: '第二手', options: makeOptions(1) });

    expect(overlay.querySelector('.card-choice-title')?.textContent).toBe('第二手');
    expect(overlay.querySelectorAll('.card-item')).toHaveLength(1);
    press('1');
    expect(onPick).toHaveBeenCalledTimes(1);
    press('1');
    expect(onPick).toHaveBeenCalledTimes(2);
  });

  it('1 张牌也允许', () => {
    const { choice, overlay } = setup();
    choice.show({ title: '只有一张', options: makeOptions(1) });
    expect(overlay.querySelectorAll('.card-item')).toHaveLength(1);
  });

  it('data-usable 反映可用性', () => {
    const { choice, overlay } = setup();
    const options = [makeOption({ usable: true }), makeOption({ usable: false })];
    choice.show({ title: '混着来', options });
    const items = overlay.querySelectorAll<HTMLElement>('.card-item');
    expect(items[0]?.dataset.usable).toBe('true');
    expect(items[1]?.dataset.usable).toBe('false');
  });
});

describe('抽三选一：点击', () => {
  it('点第 2 张牌回传 index 1', () => {
    const { choice, overlay, onPick } = setup();
    choice.show({ title: '选一张', options: makeOptions(3) });

    const buttons = overlay.querySelectorAll<HTMLButtonElement>('.card-btn');
    buttons[1]?.click();
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(onPick).toHaveBeenCalledWith(1);
  });

  it('不可选的牌 disabled 且点击不触发 onPick', () => {
    const { choice, overlay, onPick } = setup();
    choice.show({
      title: '选一张',
      options: [makeOption({ usable: true }), makeOption({ usable: false })],
    });

    const buttons = overlay.querySelectorAll<HTMLButtonElement>('.card-btn');
    expect(buttons[1]?.disabled).toBe(true);
    // 文案仍然可见，让玩家知道抽到了什么
    expect(buttons[1]?.querySelector('.card-label')?.textContent).toBeTruthy();

    buttons[1]?.click();
    expect(onPick).not.toHaveBeenCalled();
    // 直接派发事件也不能漏过去（组件内部还有一道守卫）
    buttons[1]?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(onPick).not.toHaveBeenCalled();
  });

  it('点「放弃」回传 onSkip 一次', () => {
    const { choice, overlay, onSkip } = setup();
    choice.show({ title: '选一张', options: makeOptions(2) });

    overlay.querySelector<HTMLButtonElement>('.card-skip')?.click();
    expect(onSkip).toHaveBeenCalledTimes(1);
  });
});

describe('抽三选一：隐藏与键盘', () => {
  it('hide 后不可见，按 1 不再触发 onPick', () => {
    const { choice, onPick } = setup();
    choice.show({ title: '选一张', options: makeOptions(3) });
    choice.hide();

    expect(choice.visible).toBe(false);
    press('1');
    expect(onPick).not.toHaveBeenCalled();
  });

  it('可见时按 2 触发 index 1', () => {
    const { choice, onPick } = setup();
    choice.show({ title: '选一张', options: makeOptions(3) });

    press('2');
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(onPick).toHaveBeenCalledWith(1);
  });

  it('按超出牌数的数字不触发', () => {
    const { choice, onPick } = setup();
    choice.show({ title: '选一张', options: makeOptions(1) });

    press('3');
    expect(onPick).not.toHaveBeenCalled();
  });

  it('不可选的牌按数字不触发', () => {
    const { choice, onPick } = setup();
    choice.show({
      title: '选一张',
      options: [makeOption({ usable: false }), makeOption({ usable: true })],
    });

    press('1');
    expect(onPick).not.toHaveBeenCalled();
    press('2');
    expect(onPick).toHaveBeenCalledWith(1);
  });

  it('Esc 只是收起面板（onDismiss），不等于放弃手牌', () => {
    const { choice, onSkip, onDismiss } = setup();
    choice.show({ title: '选一张', options: makeOptions(3) });

    press('Escape');
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(onSkip).not.toHaveBeenCalled();
  });

  it('点 × 同样只收起，不触发放弃', () => {
    const { root, choice, onSkip, onDismiss } = setup();
    choice.show({ title: '选一张', options: makeOptions(3) });

    const close = root.querySelector<HTMLButtonElement>('.card-choice-close');
    expect(close).not.toBeNull();
    close?.click();

    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(onSkip).not.toHaveBeenCalled();
  });

  it('重新 show 后键盘重新生效', () => {
    const { choice, onPick } = setup();
    choice.show({ title: '第一手', options: makeOptions(2) });
    choice.hide();
    choice.show({ title: '第二手', options: makeOptions(2) });

    press('1');
    expect(onPick).toHaveBeenCalledTimes(1);
  });
});
