// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Game } from '../src/app/game';
import { SAVE_STORAGE_KEY } from '../src/app/keys';
import { BOARD_PX_H, BOARD_PX_W, TILE } from '../src/render/viewport';

/**
 * 冒烟测试：在 jsdom 里真的把 Game 装起来，走一遍「渲染 → 敌方节拍 → 抽三选一 → 放弃」。
 * 单元测试管规则，这里只管接线（HUD 元素、卡牌面板、事件、循环）有没有断。
 */

function makeContextStub(): CanvasRenderingContext2D {
  const noop = (): void => {};
  return {
    clearRect: noop,
    fillRect: noop,
    strokeRect: noop,
    save: noop,
    restore: noop,
    beginPath: noop,
    moveTo: noop,
    lineTo: noop,
    closePath: noop,
    fill: noop,
    setLineDash: noop,
    setTransform: noop,
    translate: noop,
    fillText: noop,
    strokeStyle: '',
    fillStyle: '',
    lineWidth: 1,
    globalAlpha: 1,
    imageSmoothingEnabled: false,
    font: '',
    textAlign: 'center',
    textBaseline: 'middle',
  } as unknown as CanvasRenderingContext2D;
}

let frames: FrameRequestCallback[] = [];
let clock = 0;

function setupTimers(): void {
  frames = [];
  clock = performance.now();
  globalThis.requestAnimationFrame = ((callback: FrameRequestCallback): number => {
    frames.push(callback);
    return frames.length;
  }) as typeof requestAnimationFrame;
  globalThis.cancelAnimationFrame = (() => {}) as typeof cancelAnimationFrame;
}

/** 推进 n 帧，每帧给 300ms（循环内部会夹到 250ms 固定步长上限）。 */
function advance(n = 1): void {
  for (let i = 0; i < n; i += 1) {
    clock += 300;
    const pending = frames;
    frames = [];
    for (const callback of pending) callback(clock);
  }
}

function mount(): { root: HTMLElement; game: Game } {
  const root = document.createElement('div');
  document.body.append(root);
  const game = new Game(root);
  return { root, game };
}

function save(): { queue: string[]; units: Array<{ id: string; pos: { x: number; y: number }; hp: number }> } {
  return JSON.parse(localStorage.getItem(SAVE_STORAGE_KEY) ?? '{}') as {
    queue: string[];
    units: Array<{ id: string; pos: { x: number; y: number }; hp: number }>;
  };
}

/** 快进到轮到我方行动（队列首位是我方单位）。 */
function advanceToPlayerTurn(): void {
  for (let i = 0; i < 60; i += 1) {
    const state = save();
    if (state.queue?.[0]?.startsWith('u-')) return;
    advance(1);
  }
}

/** 模拟点棋盘某一格。 */
function tap(canvas: HTMLCanvasElement, x: number, y: number): void {
  canvas.dispatchEvent(
    new PointerEvent('pointerdown', {
      clientX: x * TILE + TILE / 2,
      clientY: y * TILE + TILE / 2,
      bubbles: true,
    }),
  );
}

beforeEach(() => {
  localStorage.clear();
  document.body.innerHTML = '';
  HTMLCanvasElement.prototype.getContext = (() => makeContextStub()) as never;
  HTMLCanvasElement.prototype.getBoundingClientRect = (() =>
    ({ left: 0, top: 0, width: BOARD_PX_W, height: BOARD_PX_H }) as DOMRect) as never;
  setupTimers();
});

afterEach(() => {
  document.body.innerHTML = '';
});

describe('Game 冒烟', () => {
  it('装起来就有完整的 HUD：次序队列 7 行、3 个反馈开关、卡牌面板初始隐藏', () => {
    const { root, game } = mount();
    game.start();

    expect(root.querySelectorAll('.queue-item')).toHaveLength(7);
    expect(root.querySelectorAll('[data-toggle]')).toHaveLength(4);
    expect(root.querySelector('.card-choice')?.hasAttribute('hidden')).toBe(true);
    expect(root.querySelector('[data-turn]')?.textContent).toBe('1');
  });

  it('敌方会自己按节拍行动：齿轮鼠走位后队列推进', () => {
    const { game } = mount();
    game.start();

    advance(6);

    const state = save();
    expect(state.queue).toBeDefined();
    expect(state.queue[0]).not.toBe('e-cograt-a');
    const cograt = state.units.find((unit) => unit.id === 'e-cograt-a');
    expect(cograt?.pos.x).toBeLessThan(7);
  });

  it('轮到我方会弹出抽三选一，放弃后换人', () => {
    const { root, game } = mount();
    game.start();
    advanceToPlayerTurn();

    const activeId = save().queue[0];
    expect(activeId?.startsWith('u-')).toBe(true);

    // 面板亮出来，手里三张
    const panel = root.querySelector('.card-choice');
    expect(panel?.hasAttribute('hidden')).toBe(false);
    expect(root.querySelectorAll('.card-item')).toHaveLength(3);

    const skip = root.querySelector<HTMLButtonElement>('.card-skip');
    expect(skip).not.toBeNull();
    skip?.click();

    const after = save();
    expect(after.queue[0]).not.toBe(activeId);
  });

  it('关掉屏幕震动会立刻写进本地设置并回显', () => {
    const { root, game } = mount();
    game.start();

    const shake = root.querySelector<HTMLInputElement>('[data-toggle="shake"]');
    expect(shake).not.toBeNull();
    if (!shake) return;
    expect(shake.checked).toBe(true);

    shake.checked = false;
    shake.dispatchEvent(new Event('change'));

    const raw = localStorage.getItem('clockwork-apprentice:prefs:v1');
    expect(raw).not.toBeNull();
    const prefs = JSON.parse(raw ?? '{}') as { shake?: boolean };
    expect(prefs.shake).toBe(false);

    const remount = mount();
    const shake2 = remount.root.querySelector<HTMLInputElement>('[data-toggle="shake"]');
    expect(shake2?.checked).toBe(false);
  });

  it('免费移动：点可达格会走位，但不消耗这次行动与手牌', () => {
    const { root, game } = mount();
    game.start();
    advanceToPlayerTurn();

    const canvas = root.querySelector<HTMLCanvasElement>('canvas.board');
    expect(canvas).not.toBeNull();
    if (!canvas) return;

    const before = save();
    const activeId = before.queue[0];
    const active = before.units.find((unit) => unit.id === activeId);
    expect(active).toBeDefined();
    if (!active) return;

    // 找一个空邻格（我方起始站位周围必有空格）
    const occupied = new Set(before.units.map((unit) => `${unit.pos.x},${unit.pos.y}`));
    const candidates = [
      { x: active.pos.x + 1, y: active.pos.y },
      { x: active.pos.x - 1, y: active.pos.y },
      { x: active.pos.x, y: active.pos.y + 1 },
      { x: active.pos.x, y: active.pos.y - 1 },
    ].filter((tile) => tile.x >= 0 && tile.x < 8 && tile.y >= 0 && tile.y < 6);
    const target = candidates.find((tile) => !occupied.has(`${tile.x},${tile.y}`));
    expect(target).toBeDefined();
    if (!target) return;

    tap(canvas, target.x, target.y);

    const after = save();
    const moved = after.units.find((unit) => unit.id === activeId);
    expect(moved?.pos).toEqual(target);
    // 行动没结束：还是同一个单位在行动，面板还挂着
    expect(after.queue[0]).toBe(activeId);
    expect(root.querySelector('.card-choice')?.hasAttribute('hidden')).toBe(false);
  });

  it('点 × 收手牌不弃牌，「看牌」能再展开', () => {
    const { root, game } = mount();
    game.start();
    advanceToPlayerTurn();

    const pilesOf = (): { hand: number[]; deck: number; discard: number } => {
      const state = JSON.parse(localStorage.getItem(SAVE_STORAGE_KEY) ?? '{}') as {
        queue: string[];
        units: Array<{ id: string; cards?: { deck: unknown[]; discard: unknown[]; hand: unknown[] } }>;
      };
      const activeId = state.queue[0];
      const unit = state.units.find((candidate) => candidate.id === activeId);
      return {
        hand: (unit?.cards?.hand ?? []).map((_, index) => index),
        deck: unit?.cards?.deck.length ?? 0,
        discard: unit?.cards?.discard.length ?? 0,
      };
    };

    const before = pilesOf();
    expect(before.hand).toHaveLength(3);

    const close = root.querySelector<HTMLButtonElement>('.card-choice-close');
    expect(close).not.toBeNull();
    close?.click();

    // 收起了，但手牌一张没少
    expect(root.querySelector('.card-choice')?.hasAttribute('hidden')).toBe(true);
    const afterDismiss = pilesOf();
    expect(afterDismiss.hand).toHaveLength(3);
    expect(afterDismiss.discard).toBe(before.discard);

    // 「看牌」重新展开
    const showCards = root.querySelector<HTMLButtonElement>('[data-action="cards"]');
    expect(showCards).not.toBeNull();
    showCards?.click();
    expect(root.querySelector('.card-choice')?.hasAttribute('hidden')).toBe(false);
  });

  it('开局会放一次回合帘幕，随后自动收起', async () => {
    const { root, game } = mount();
    game.start();

    const curtain = root.querySelector<HTMLElement>('[data-curtain]');
    expect(curtain).not.toBeNull();
    if (!curtain) return;

    expect(curtain.hidden).toBe(false);
    expect(curtain.textContent ?? '').toContain('第 1 轮');

    // 收起靠真实定时器（700ms），这里不用假时钟，直接等
    await new Promise((resolve) => setTimeout(resolve, 800));
    expect(curtain.hidden).toBe(true);
  });
});
