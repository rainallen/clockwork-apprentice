import { describe, expect, it } from 'vitest';
import { MAX_PARTICLES, createParticles } from '../src/render/particles';

interface FillRectCall {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 只用记录调用的桩 ctx：node 环境没有真 Canvas。 */
function createStubCtx(): {
  ctx: CanvasRenderingContext2D;
  calls: string[];
  rects: FillRectCall[];
  styles: string[];
} {
  const calls: string[] = [];
  const rects: FillRectCall[] = [];
  const styles: string[] = [];
  const stub = {
    globalAlpha: 1,
    fillStyle: '',
    fillRect(x: number, y: number, w: number, h: number): void {
      calls.push('fillRect');
      rects.push({ x, y, w, h });
      styles.push(this.fillStyle);
    },
    save(): void {
      calls.push('save');
    },
    restore(): void {
      calls.push('restore');
    },
  };
  return { ctx: stub as unknown as CanvasRenderingContext2D, calls, rects, styles };
}

const PLAYER_COLORS = new Set(['#b07d2b', '#e5b95c', '#8d99a4']);
const ENEMY_COLORS = new Set(['#8a3a1c', '#c56a37', '#59636d', '#ffd479']);

describe('particles', () => {
  it('burst 后 count 大于 0 且不超过硬上限', () => {
    const layer = createParticles();
    layer.burst({ tile: { x: 2, y: 3 }, team: 'player' });
    expect(layer.count).toBeGreaterThan(0);
    expect(layer.count).toBeLessThanOrEqual(MAX_PARTICLES);
    // 默认强度落在 16–20 颗
    expect(layer.count).toBeGreaterThanOrEqual(16);
    expect(layer.count).toBeLessThanOrEqual(20);
  });

  it('strength=1 时粒子数约 26–28 颗', () => {
    const layer = createParticles();
    layer.burst({ tile: { x: 1, y: 1 }, team: 'enemy', strength: 1 });
    expect(layer.count).toBeGreaterThanOrEqual(26);
    expect(layer.count).toBeLessThanOrEqual(28);
  });

  it('update 推进 1 秒后 count 回到 0（寿命结束）', () => {
    const layer = createParticles();
    layer.burst({ tile: { x: 0, y: 0 }, team: 'player', strength: 1 });
    layer.update(1);
    expect(layer.count).toBe(0);
  });

  it('逐帧推进 1 秒也能清空（分步积分不攒尸体）', () => {
    const layer = createParticles();
    layer.burst({ tile: { x: 3, y: 2 }, team: 'enemy' });
    for (let i = 0; i < 60; i += 1) layer.update(1 / 60);
    expect(layer.count).toBe(0);
  });

  it('连续 burst 50 次 count 不超过硬上限', () => {
    const layer = createParticles();
    for (let i = 0; i < 50; i += 1) {
      layer.burst({ tile: { x: i % 8, y: i % 6 }, team: i % 2 === 0 ? 'player' : 'enemy', strength: 1 });
      expect(layer.count).toBeLessThanOrEqual(MAX_PARTICLES);
    }
    expect(layer.count).toBeGreaterThan(0);
  });

  it('update 之后可以继续复用池子，数量仍受上限约束', () => {
    const layer = createParticles();
    for (let i = 0; i < 20; i += 1) {
      layer.burst({ tile: { x: 1, y: 1 }, team: 'player', strength: 1 });
      layer.update(1);
    }
    expect(layer.count).toBe(0);
    layer.burst({ tile: { x: 1, y: 1 }, team: 'player' });
    expect(layer.count).toBeGreaterThan(0);
    expect(layer.count).toBeLessThanOrEqual(MAX_PARTICLES);
  });

  it('count=0 时 draw 不调用任何绘制方法', () => {
    const layer = createParticles();
    const { ctx, calls } = createStubCtx();
    layer.draw(ctx, 32);
    expect(calls).toHaveLength(0);
  });

  it('有粒子时 draw 调用 fillRect，尺寸是 2–3px 整数方块', () => {
    const layer = createParticles();
    const { ctx, rects, calls } = createStubCtx();
    layer.burst({ tile: { x: 4, y: 5 }, team: 'player' });
    layer.update(1 / 60);
    layer.draw(ctx, 32);

    expect(calls).toContain('fillRect');
    expect(rects.length).toBeGreaterThan(0);
    for (const rect of rects) {
      expect(rect.w).toBe(Math.round(rect.w));
      expect(rect.w).toBeGreaterThanOrEqual(2);
      expect(rect.w).toBeLessThanOrEqual(3);
      expect(rect.h).toBe(rect.w);
      // 生死同帧：都在起始格附近，不会画到无名处
      expect(Number.isFinite(rect.x)).toBe(true);
      expect(Number.isFinite(rect.y)).toBe(true);
    }
    // 用完 alpha 要还原，不能污染后面的 UI 绘制
    expect(calls).toContain('save');
    expect(calls).toContain('restore');
  });

  it('颜色只从色板取：我方黄铜系，敌方铁锈系 + 火星', () => {
    const layer = createParticles();
    const { ctx, styles } = createStubCtx();
    layer.burst({ tile: { x: 2, y: 2 }, team: 'player' });
    layer.draw(ctx, 32);
    for (const style of styles) expect(PLAYER_COLORS.has(style)).toBe(true);

    layer.reset();
    const enemy = createParticles();
    const stub = createStubCtx();
    enemy.burst({ tile: { x: 2, y: 2 }, team: 'enemy' });
    enemy.draw(stub.ctx, 32);
    for (const style of stub.styles) expect(ENEMY_COLORS.has(style)).toBe(true);
  });

  it('reset 后 count 为 0', () => {
    const layer = createParticles();
    layer.burst({ tile: { x: 6, y: 4 }, team: 'enemy', strength: 1 });
    expect(layer.count).toBeGreaterThan(0);
    layer.reset();
    expect(layer.count).toBe(0);
  });

  it('dt 非法值不会炸：0/负数/NaN 都当没发生', () => {
    const layer = createParticles();
    layer.burst({ tile: { x: 1, y: 1 }, team: 'player' });
    const before = layer.count;
    layer.update(0);
    layer.update(-1);
    layer.update(Number.NaN);
    expect(layer.count).toBe(before);
  });
});
