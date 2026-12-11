// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Game } from '../src/app/game';
import { BOARD_PX_H, BOARD_PX_W, TILE } from '../src/render/viewport';

/**
 * 冒烟测试：在 jsdom 里真的把 Game 装起来，走一遍「渲染 → 点击 → 敌方节拍」。
 * 单元测试管规则，这里只管接线（HUD 元素、事件、循环）有没有断。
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

function tileCenter(x: number, y: number): { clientX: number; clientY: number } {
  return { clientX: x * TILE + TILE / 2, clientY: y * TILE + TILE / 2 };
}

function tap(canvas: HTMLCanvasElement, x: number, y: number): void {
  const { clientX, clientY } = tileCenter(x, y);
  canvas.dispatchEvent(new MouseEvent('pointerdown', { clientX, clientY, bubbles: true }));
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
  it('装起来就有完整的 HUD：次序队列 7 行、技能栏 3 个按钮、3 个反馈开关', () => {
    const { root, game } = mount();
    game.start();

    expect(root.querySelectorAll('.queue-item')).toHaveLength(7);
    // 开局第一个行动者是齿轮鼠（速度 18），所以技能栏是空的
    expect(root.querySelectorAll('[data-skill]')).toHaveLength(0);
    expect(root.querySelectorAll('[data-toggle]')).toHaveLength(3);
    expect(root.querySelector('[data-turn]')?.textContent).toBe('1');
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
    // 重新挂载后要从存档读回开关状态
    const remount = mount();
    const shake2 = remount.root.querySelector<HTMLInputElement>('[data-toggle="shake"]');
    expect(shake2?.checked).toBe(false);
  });

  it('敌方会自己按节拍行动：齿轮鼠走位后队列推进', () => {
    const { game } = mount();
    game.start();

    advance(6); // 思考 0.4s + 移动 + 间隔，逐帧推过去

    const save = JSON.parse(localStorage.getItem('clockwork-apprentice:save:v2') ?? 'null') as {
      queue: string[];
      units: Array<{ id: string; pos: { x: number; y: number } }>;
    };
    expect(save).not.toBeNull();
    expect(save.queue[0]).not.toBe('e-cograt-a');
    const cograt = save.units.find((unit) => unit.id === 'e-cograt-a');
    expect(cograt?.pos.x).toBeLessThan(7); // 从 (7,2) 朝我方走过来了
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

  it('轮到我方时可以点高亮格移动，移动后再点「待机」换人', () => {
    const { root, game } = mount();
    game.start();

    // 先把敌方那一轮快进掉，直到轮到我方
    for (let i = 0; i < 40; i += 1) {
      const save = JSON.parse(localStorage.getItem('clockwork-apprentice:save:v2') ?? '{}') as {
        queue?: string[];
      };
      if (save.queue?.[0]?.startsWith('u-')) break;
      advance(1);
    }

    const canvas = root.querySelector<HTMLCanvasElement>('canvas.board');
    expect(canvas).not.toBeNull();
    if (!canvas) return;

    expect(root.querySelectorAll('[data-skill]')).toHaveLength(3);

    const before = JSON.parse(localStorage.getItem('clockwork-apprentice:save:v2') ?? '{}') as {
      queue: string[];
      units: Array<{ id: string; pos: { x: number; y: number } }>;
    };
    const activeId = before.queue[0];
    const active = before.units.find((unit) => unit.id === activeId);
    expect(active).toBeDefined();
    if (!active) return;

    // 点自己右边一格（我方起始站位右侧一定是空的），应当移动成功
    tap(canvas, active.pos.x + 1, active.pos.y);
    const afterMove = JSON.parse(localStorage.getItem('clockwork-apprentice:save:v2') ?? '{}') as {
      units: Array<{ id: string; pos: { x: number; y: number } }>;
    };
    const moved = afterMove.units.find((unit) => unit.id === activeId);
    expect(moved?.pos).toEqual({ x: active.pos.x + 1, y: active.pos.y });

    const waitButton = root.querySelector<HTMLButtonElement>('[data-action="wait"]');
    expect(waitButton).not.toBeNull();
    waitButton?.click();

    const afterWait = JSON.parse(localStorage.getItem('clockwork-apprentice:save:v2') ?? '{}') as {
      queue: string[];
    };
    expect(afterWait.queue[0]).not.toBe(activeId);
  });
});
