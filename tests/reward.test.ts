import { describe, expect, it } from 'vitest';
import {
  battleRewardGold,
  createRun,
  ELITE_GOLD_BONUS,
  rollRewardCards,
} from '../src/run/runState';

describe('战斗金币奖励', () => {
  it('普通奖励落在 18-30 区间，精英在其基础上 +12', () => {
    const run = createRun(7);
    const normal = battleRewardGold(run, false);
    expect(normal).toBeGreaterThanOrEqual(18);
    expect(normal).toBeLessThanOrEqual(30);

    const elite = battleRewardGold(run, true);
    expect(elite).toBe(normal + ELITE_GOLD_BONUS);
  });

  it('同 seed 同起始 tick 重放结果一致（存档可复现）', () => {
    const a = createRun(7);
    const b = createRun(7);
    expect(battleRewardGold(a, true)).toBe(battleRewardGold(b, true));
  });

  it('每次结算 rngTick +1（下次随机源跟着变）', () => {
    const run = createRun(7);
    const before = run.rngTick;
    battleRewardGold(run, false);
    expect(run.rngTick).toBe(before + 1);
  });
});

describe('奖励三选一：精英保底二级牌', () => {
  it('upgraded: 1 时末尾一张是二级，其余仍是一级', () => {
    const run = createRun(7);
    const cards = rollRewardCards(run, 3, undefined, { upgraded: 1 });
    expect(cards).toHaveLength(3);
    const levels = cards.map((card) => card.level);
    expect(levels[0]).toBe(1);
    expect(levels[1]).toBe(1);
    expect(levels[2]).toBe(2);
  });

  it('不传 options 时全部一级（普通战斗不受影响）', () => {
    const run = createRun(7);
    const cards = rollRewardCards(run, 3);
    for (const card of cards) expect(card.level).toBe(1);
  });

  it('upgraded 超过张数时夹到张数，不越界', () => {
    const run = createRun(7);
    const cards = rollRewardCards(run, 2, undefined, { upgraded: 99 });
    expect(cards).toHaveLength(2);
    for (const card of cards) expect(card.level).toBe(2);
  });

  it('同 seed 重放抽到同一批牌（确定性）', () => {
    const a = createRun(7);
    const b = createRun(7);
    const x = rollRewardCards(a, 3, undefined, { upgraded: 1 });
    const y = rollRewardCards(b, 3, undefined, { upgraded: 1 });
    expect(x.map((card) => `${card.id}:${card.level}`)).toEqual(y.map((card) => `${card.id}:${card.level}`));
  });
});
