/**
 * 死亡粒子化：单位倒下时在它那格炸开一把硬边方块碎屑。
 * 纯视觉、不参与玩法判定，因此不读游戏状态、也不用种子随机；
 * 装配方只需在死亡时调一次 burst，每帧 update + draw 即可。
 */
import { BOARD_H, BOARD_W } from '../core/grid';
import { PALETTE } from './palette';

/** 硬上限：再多只是视觉噪音，还会吃掉帧预算。 */
export const MAX_PARTICLES = 400;

/** 坐标用「格」为单位（不是像素），这样改格子尺寸不需要动粒子逻辑。 */
const GRAVITY = 12;
const LIFE_MIN = 0.5;
const LIFE_MAX = 0.8;
/** 允许一点点飞出棋盘，完全出界才回收。 */
const CULL_MARGIN = 1;

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  /** 边长像素：2 或 3，整数保证硬边。 */
  size: number;
  color: string;
}

export interface BurstInput {
  /** 世界格坐标（列、行），不是像素。 */
  tile: { x: number; y: number };
  /** 我方碎屑是黄铜、敌方是铁锈 + 火星。 */
  team: 'player' | 'enemy';
  /** 受击强度 0..1，影响粒子数与初速。 */
  strength?: number;
}

export interface ParticleLayer {
  /** 单位死亡时调用一次：在它所在格炸开 16–28 个 2–3px 的方块。 */
  burst(input: BurstInput): void;
  /** 每帧推进。 */
  update(dt: number): void;
  /** 把粒子画在单位之后、UI 之前。tile 是每格像素尺寸。 */
  draw(ctx: CanvasRenderingContext2D, tile: number): void;
  /** 当前存活粒子数（测试与性能观察用）。 */
  get count(): number;
  reset(): void;
}

const PLAYER_COLORS = [PALETTE.brass, PALETTE.brassLight, PALETTE.steelLight] as const;
const ENEMY_COLORS = [PALETTE.rust, PALETTE.rustLight, PALETTE.steel] as const;

export function createParticles(): ParticleLayer {
  /** 存活粒子；死亡时倒序 splice 并放回池子，避免每帧产生新数组。 */
  const active: Particle[] = [];
  /** 回收池：active + free 的总数就是已分配的粒子对象数。 */
  const free: Particle[] = [];

  function acquire(): Particle | null {
    const recycled = free.pop();
    if (recycled) return recycled;
    if (active.length + free.length >= MAX_PARTICLES) return null;
    return { x: 0, y: 0, vx: 0, vy: 0, age: 0, life: 1, size: 2, color: PALETTE.brass };
  }

  function recycle(index: number): void {
    const dead = active[index];
    if (!dead) return;
    active.splice(index, 1);
    free.push(dead);
  }

  function pickColor(team: 'player' | 'enemy'): string {
    if (team === 'player') return pickOne(PLAYER_COLORS);
    // 少量火星：让敌方碎屑在铁锈里带一点亮，读得出「炸了」。
    if (Math.random() < 0.15) return PALETTE.glow;
    return pickOne(ENEMY_COLORS);
  }

  function burst(input: BurstInput): void {
    const strength = clamp01(input.strength ?? 0);
    // 默认 16–20 颗，满强度 26–28 颗。
    const total = randInt(Math.round(16 + strength * 10), Math.round(20 + strength * 8));
    const originX = input.tile.x + 0.5;
    const originY = input.tile.y + 0.5;

    for (let i = 0; i < total; i += 1) {
      const p = acquire();
      if (!p) return; // 池子满了就丢弃新增，绝不无限增长
      const angle = Math.random() * Math.PI * 2;
      const speed = (2 + Math.random() * 3.5) * (0.7 + strength * 0.6);
      p.x = originX + randRange(-0.12, 0.12);
      p.y = originY + randRange(-0.12, 0.12);
      p.vx = Math.cos(angle) * speed;
      // 整体略偏上：向上炸开比向下更有「爆开」的错觉
      p.vy = Math.sin(angle) * speed - 1.8;
      p.age = 0;
      p.life = randRange(LIFE_MIN, LIFE_MAX);
      p.size = randInt(2, 3);
      p.color = pickColor(input.team);
      active.push(p);
    }
  }

  function update(dt: number): void {
    if (!(dt > 0)) return;
    // 倒序遍历，原地 splice 回收，整个过程不新建数组
    for (let i = active.length - 1; i >= 0; i -= 1) {
      const p = active[i];
      if (!p) continue;
      p.age += dt;
      p.vy += GRAVITY * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.age >= p.life || isOutsideBoard(p.x, p.y)) recycle(i);
    }
  }

  function draw(ctx: CanvasRenderingContext2D, tile: number): void {
    if (!ctx || active.length === 0) return;
    if (!Number.isFinite(tile) || tile <= 0) return;
    ctx.save();
    for (let i = 0; i < active.length; i += 1) {
      const p = active[i];
      if (!p) continue;
      // 末段淡出：不做渐变，靠 globalAlpha 压下去，保持硬边
      const t = p.age / p.life;
      ctx.globalAlpha = t < 0.6 ? 1 : Math.max(0, 1 - (t - 0.6) / 0.4);
      ctx.fillStyle = p.color;
      ctx.fillRect(Math.round(p.x * tile), Math.round(p.y * tile), p.size, p.size);
    }
    ctx.restore();
  }

  function reset(): void {
    for (let i = 0; i < active.length; i += 1) {
      const p = active[i];
      if (p) free.push(p);
    }
    active.length = 0;
  }

  return {
    burst,
    update,
    draw,
    get count(): number {
      return active.length;
    },
    reset,
  };
}

function isOutsideBoard(x: number, y: number): boolean {
  return x < -CULL_MARGIN || x > BOARD_W + CULL_MARGIN || y < -CULL_MARGIN || y > BOARD_H + CULL_MARGIN;
}

function pickOne<T>(items: readonly T[]): T {
  const item = items[Math.floor(Math.random() * items.length)];
  // noUncheckedIndexedAccess：数组非空时一定有值，这里给个兜底只为类型收敛
  return item ?? items[0]!;
}

function randRange(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

/** 闭区间整数。 */
function randInt(min: number, max: number): number {
  return min + Math.floor(Math.random() * (max - min + 1));
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}
