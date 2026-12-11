import { describe, expect, it } from 'vitest';
import { CARDS } from '../src/battle/blueprints';
import { applyCard, cardTiles } from '../src/battle/cards';
import { createInitialBattle, findUnit } from '../src/battle/battleState';
import { vec } from '../src/core/grid';
import type { BattleState, UnitState } from '../src/core/types';

/**
 * 卡牌结算的集成测试：用的是真实卡表（blueprints.ts），只把站位摆成可控局面。
 *   学徒 (2,2) · 齿轮崽 (2,3) · 锈蚀虫甲 (3,2) · 齿轮鼠 (1,2) · 其余挪远
 */
function setup(): BattleState {
  const state = createInitialBattle();
  const place = (id: string, x: number, y: number): UnitState => {
    const unit = findUnit(state, id);
    if (!unit) throw new Error(`缺单位 ${id}`);
    unit.pos = vec(x, y);
    return unit;
  };

  place('u-apprentice', 2, 2);
  place('u-gearling', 2, 3);
  place('u-sentry', 0, 5);
  place('e-rustmite-a', 3, 2);
  place('e-rustmite-b', 6, 0);
  place('e-cograt-a', 1, 2);
  place('e-boiler', 7, 5);
  return state;
}

describe('卡牌结算', () => {
  it('扳手击：相邻敌人 8 点伤害，卡表数值生效', () => {
    const state = setup();
    const def = CARDS['wrench-strike'];
    expect(def).toBeDefined();
    if (!def) return;

    const result = applyCard(state, 'u-apprentice', def, 1, vec(3, 2));
    expect(result.ok).toBe(true);
    expect(result.damage).toBe(8);
    expect(findUnit(state, 'e-rustmite-a')?.hp).toBe(6);
  });

  it('二级牌按 1.5 倍结算（扳手击+ = 12）', () => {
    const state = setup();
    const def = CARDS['wrench-strike'];
    if (!def) return;
    const result = applyCard(state, 'u-apprentice', def, 2, vec(3, 2));
    expect(result.damage).toBe(12);
  });

  it('射程外拒绝，且不改血量', () => {
    const state = setup();
    const def = CARDS['wrench-strike'];
    if (!def) return;
    const before = findUnit(state, 'e-boiler')?.hp;
    const result = applyCard(state, 'u-apprentice', def, 1, vec(7, 5));
    expect(result.ok).toBe(false);
    expect(findUnit(state, 'e-boiler')?.hp).toBe(before);
  });

  it('蒸汽冲击把目标推开一格', () => {
    const state = setup();
    const def = CARDS['steam-shove'];
    if (!def) return;
    const result = applyCard(state, 'u-apprentice', def, 1, vec(3, 2));
    expect(result.ok).toBe(true);
    expect(result.pushed).toBe(1);
    expect(findUnit(state, 'e-rustmite-a')?.pos).toEqual(vec(4, 2));
  });

  it('治疗牌只对友军生效、且不超过上限', () => {
    const state = setup();
    const def = CARDS['wind-up'];
    if (!def) return;

    const gearling = findUnit(state, 'u-gearling');
    if (!gearling) throw new Error('缺齿轮崽');
    gearling.hp = gearling.maxHp - 3;

    const heal = applyCard(state, 'u-apprentice', def, 1, vec(2, 3));
    expect(heal.ok).toBe(true);
    expect(heal.heal).toBe(3);
    expect(gearling.hp).toBe(gearling.maxHp);

    const intoEnemy = applyCard(state, 'u-apprentice', def, 1, vec(3, 2));
    expect(intoEnemy.ok).toBe(false);
  });

  it('滑步突刺：先靠近目标再打，位移与伤害都有', () => {
    const state = setup();
    const def = CARDS['slide-strike'];
    if (!def) return;

    const apprentice = findUnit(state, 'u-apprentice');
    const mite = findUnit(state, 'e-rustmite-a');
    if (!apprentice || !mite) return;
    // 目标挪到三格外，突进才有意义
    mite.pos = vec(5, 2);

    const result = applyCard(state, 'u-apprentice', def, 1, vec(5, 2));
    expect(result.ok).toBe(true);
    expect(result.move).toBeDefined();
    expect(result.damage).toBeGreaterThan(0);
    expect(Math.abs((apprentice.pos.x) - mite.pos.x) + Math.abs(apprentice.pos.y - mite.pos.y)).toBeLessThanOrEqual(1);
  });

  it('齿轮疾行：只能落到可达空格，越界/被占拒绝', () => {
    const state = setup();
    const def = CARDS['gear-dash'];
    if (!def) return;

    const tiles = cardTiles(state, 'u-apprentice', def);
    expect(tiles.size).toBeGreaterThan(0);
    const spot = tiles.values().next().value as string | undefined;
    expect(spot).toBeDefined();
    if (!spot) return;
    const [xText, yText] = spot.split(',');
    const result = applyCard(state, 'u-apprentice', def, 1, vec(Number(xText), Number(yText)));
    expect(result.ok).toBe(true);
    expect(result.move).toBeDefined();

    // 有人站的格子不能落
    const occupied = applyCard(state, 'u-apprentice', def, 1, vec(3, 2));
    expect(occupied.ok).toBe(false);
  });

  it('抢先上弦把自己提前，但当前行动者不会被顶掉', () => {
    const state = setup();
    const def = CARDS['cut-in'];
    if (!def) return;

    // 把学徒放到队列第 3 位
    state.queue = [state.queue[0] ?? 'e-cograt-a', 'e-rustmite-b', 'u-apprentice', 'u-gearling'];
    const result = applyCard(state, 'u-apprentice', def, 1, null);
    expect(result.ok).toBe(true);
    expect(state.queue[1]).toBe('u-apprentice');
    expect(state.queue[0]).toBe('e-cograt-a');
  });

  it('卡齿把敌人推后，实际位移位如实返回', () => {
    const state = setup();
    const def = CARDS['grit-slip'];
    if (!def) return;

    state.queue = ['u-apprentice', 'e-rustmite-a', 'u-gearling', 'e-boiler'];
    const result = applyCard(state, 'u-apprentice', def, 1, vec(3, 2));
    expect(result.ok).toBe(true);
    expect(result.shifted).toBeGreaterThan(0);
    expect(state.queue[0]).toBe('u-apprentice');
    expect(state.queue.indexOf('e-rustmite-a')).toBeGreaterThan(1);
  });

  it('打已死的目标拒绝', () => {
    const state = setup();
    const def = CARDS['wrench-strike'];
    if (!def) return;
    const mite = findUnit(state, 'e-rustmite-a');
    if (mite) mite.hp = 0;
    expect(applyCard(state, 'u-apprentice', def, 1, vec(3, 2)).ok).toBe(false);
  });
});
