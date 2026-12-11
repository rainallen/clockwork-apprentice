// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createHud, type HudHandlers } from '../src/ui/hud';

/**
 * HUD 的按钮接线测试。
 * 回归过一次真 bug：结局横幅的「再来一局」接的是底栏的「新开一局」，
 * 而那条路径要弹 window.confirm；浏览器一旦静默屏蔽对话框，按钮就变成死的。
 */

function setup(overrides: Partial<HudHandlers> = {}): {
  root: HTMLElement;
  calls: { newRun: number; outcomeRestart: number; wait: number };
} {
  const root = document.createElement('div');
  document.body.append(root);

  const calls = { newRun: 0, outcomeRestart: 0, wait: 0 };
  createHud(root, {
    onWait: () => {
      calls.wait += 1;
    },
    onExport: () => {},
    onImport: () => {},
    onShowCards: () => {},
    onNewRun: () => {
      calls.newRun += 1;
    },
    onOutcomeRestart: () => {
      calls.outcomeRestart += 1;
    },
    onToggleFeedback: () => {},
    ...overrides,
  });

  return { root, calls };
}

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('HUD 按钮接线', () => {
  it('结局横幅的「再来一局」走的是不弹确认框的那条路', () => {
    const { root, calls } = setup();
    const restart = root.querySelector<HTMLButtonElement>('[data-outcome-restart]');
    expect(restart).not.toBeNull();
    restart?.click();

    expect(calls.outcomeRestart).toBe(1);
    // 关键断言：绝不能顺手触发底栏那条带 confirm 的路径
    expect(calls.newRun).toBe(0);
  });

  it('底栏「新开一局」仍然走确认路径', () => {
    const { root, calls } = setup();
    const button = root.querySelector<HTMLButtonElement>('[data-action="new-run"]');
    expect(button).not.toBeNull();
    button?.click();
    expect(calls.newRun).toBe(1);
    expect(calls.outcomeRestart).toBe(0);
  });

  it('结局横幅默认隐藏，结算后显示对应文案', () => {
    const root = document.createElement('div');
    document.body.append(root);
    const hud = createHud(root, {
      onWait: () => {},
      onExport: () => {},
      onImport: () => {},
      onShowCards: () => {},
    onNewRun: () => {},
      onOutcomeRestart: () => {},
      onToggleFeedback: () => {},
    });

    const panel = root.querySelector<HTMLElement>('[data-outcome]');
    expect(panel?.hidden).toBe(true);

    hud.setOutcome('victory');
    expect(panel?.hidden).toBe(false);
    expect(root.querySelector('[data-outcome-title]')?.textContent).toBe('战斗胜利');

    hud.setOutcome('ongoing');
    expect(panel?.hidden).toBe(true);
  });

  it('反馈开关会把状态回报给调用方', () => {
    const onToggleFeedback = vi.fn();
    const { root } = setup({ onToggleFeedback });
    const music = root.querySelector<HTMLInputElement>('[data-toggle="sfx"]');
    expect(music).not.toBeNull();
    if (!music) return;

    music.checked = false;
    music.dispatchEvent(new Event('change'));
    expect(onToggleFeedback).toHaveBeenCalledWith('sfx', false);
  });
});
