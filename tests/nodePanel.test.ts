// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createNodePanel } from '../src/ui/nodePanel';

function setup(): {
  root: HTMLElement;
  panel: ReturnType<typeof createNodePanel>;
  onChoose: ReturnType<typeof vi.fn<(value: string) => void>>;
  onClose: ReturnType<typeof vi.fn<() => void>>;
} {
  const root = document.createElement('div');
  document.body.append(root);
  const onChoose = vi.fn<(value: string) => void>();
  const onClose = vi.fn<() => void>();
  const panel = createNodePanel(root, { onChoose, onClose });
  return { root, panel, onChoose, onClose };
}

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('节点面板', () => {
  it('初始隐藏，show 后渲染标题/正文/按钮', () => {
    const { root, panel } = setup();
    expect(panel.visible).toBe(false);

    panel.show({
      title: '锈蚀的供能管',
      text: '管壁在渗气。',
      actions: [
        { value: 'a', label: '拆下来换钱', hint: '+20 金币' },
        { value: 'b', label: '绕过它', hint: '无事发生' },
      ],
    });

    expect(panel.visible).toBe(true);
    expect(root.querySelector('.node-panel-title')?.textContent).toBe('锈蚀的供能管');
    expect(root.querySelector('.node-panel-text')?.textContent).toBe('管壁在渗气。');
    expect(root.querySelectorAll('.node-action')).toHaveLength(2);
    expect(root.querySelector('.node-action-hint')?.textContent).toBe('+20 金币');
  });

  it('点选项回传 value 并自动收起', () => {
    const { root, panel, onChoose } = setup();
    panel.show({
      title: 't',
      actions: [
        { value: 'a', label: 'A' },
        { value: 'b', label: 'B' },
      ],
    });

    const buttons = root.querySelectorAll<HTMLButtonElement>('.node-action');
    buttons[1]?.click();
    expect(onChoose).toHaveBeenCalledWith('b');
    expect(panel.visible).toBe(false);
  });

  it('disabled 的选项点不动', () => {
    const { root, panel, onChoose } = setup();
    panel.show({ title: 't', actions: [{ value: 'a', label: '贵', disabled: true }] });

    const button = root.querySelector<HTMLButtonElement>('.node-action');
    expect(button?.disabled).toBe(true);
    button?.click();
    expect(onChoose).not.toHaveBeenCalled();
  });

  it('给了 closeLabel 才有关闭按钮，点它触发 onClose', () => {
    const { root, panel, onClose } = setup();
    panel.show({ title: 't', actions: [{ value: 'a', label: 'A' }] });
    const close = root.querySelector<HTMLButtonElement>('.node-panel-close');
    expect(close?.hidden).toBe(true);

    panel.show({ title: 't', actions: [{ value: 'a', label: 'A' }], closeLabel: '先不买' });
    expect(close?.hidden).toBe(false);
    close?.click();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(panel.visible).toBe(false);
  });

  it('Esc 也能关闭（有 closeLabel 时）', () => {
    const { panel, onClose } = setup();
    panel.show({ title: 't', actions: [{ value: 'a', label: 'A' }], closeLabel: '关闭' });
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('没有正文时不渲染空段落', () => {
    const { root, panel } = setup();
    panel.show({ title: 't', actions: [{ value: 'a', label: 'A' }] });
    const text = root.querySelector<HTMLElement>('.node-panel-text');
    expect(text?.hidden).toBe(true);
  });
});
