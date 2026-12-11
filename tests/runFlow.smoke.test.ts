// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { Game } from '../src/app/game';
import { RUN_STORAGE_KEY } from '../src/app/keys';
import { createRunFlow } from '../src/app/runFlow';
import { BOARD_PX_H, BOARD_PX_W } from '../src/render/viewport';

/**
 * 跑图接线冒烟：地图能出来、起点能进（战斗节点），并且跑图存档跟着写。
 * 这里只验接线；地图生成/状态规则由各自单测覆盖。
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

beforeEach(() => {
  localStorage.clear();
  document.body.innerHTML = '';
  HTMLCanvasElement.prototype.getContext = (() => makeContextStub()) as never;
  HTMLCanvasElement.prototype.getBoundingClientRect = (() =>
    ({ left: 0, top: 0, width: BOARD_PX_W, height: BOARD_PX_H }) as DOMRect) as never;
  globalThis.requestAnimationFrame = ((callback: FrameRequestCallback): number => {
    void callback;
    return 1;
  }) as typeof requestAnimationFrame;
  globalThis.cancelAnimationFrame = (() => {}) as typeof cancelAnimationFrame;
});

describe('跑图接线', () => {
  it('启动就亮出地图，起点只有 1 个可选节点', () => {
    const root = document.createElement('div');
    document.body.append(root);

    const flow = createRunFlow(root);
    const game = new Game(root, flow.gameOptions());
    flow.attach(game);
    flow.start();

    const map = root.querySelector<HTMLElement>('.map-view');
    expect(map?.hidden).toBe(false);
    expect(root.querySelectorAll('.map-node[data-state="available"]')).toHaveLength(1);
    expect(root.querySelectorAll('.map-layer').length).toBeGreaterThanOrEqual(4);
  });

  it('点起点进入战斗节点：地图收起、跑图存档记下当前节点', () => {
    const root = document.createElement('div');
    document.body.append(root);

    const flow = createRunFlow(root);
    const game = new Game(root, flow.gameOptions());
    flow.attach(game);
    flow.start();

    const start = root.querySelector<HTMLButtonElement>('.map-node[data-state="available"]');
    expect(start).not.toBeNull();
    if (!start) return;
    start.click();

    expect(root.querySelector<HTMLElement>('.map-view')?.hidden).toBe(true);

    const raw = localStorage.getItem(RUN_STORAGE_KEY);
    expect(raw).not.toBeNull();
    const run = JSON.parse(raw ?? '{}') as { currentNodeId?: string | null; layer?: number };
    expect(run.currentNodeId).toBe(start.dataset.nodeId);
    expect(run.layer).toBe(0);
  });
});
