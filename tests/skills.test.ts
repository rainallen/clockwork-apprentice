import { describe, expect, it } from 'vitest';
import { createInitialBattle, findUnit } from '../src/battle/battleState';
import { applySkill, targetTiles, validTargets } from '../src/battle/skills';
import { vec } from '../src/core/grid';
import type { BattleState } from '../src/core/types';

/**
 * 摆一个可控局面：
 *   学徒 (2,2) · 齿轮崽 (2,3) · 锈蚀虫甲 (3,2) · 哨兵 (0,5)
 *   锈蚀虫乙 (6,0) · 齿轮鼠 (7,0) · 锅炉壳 (7,5)
 */
function setup(): BattleState {
  const state = createInitialBattle();
  const place = (id: string, x: number, y: number): void => {
    const unit = findUnit(state, id);
    if (!unit) throw new Error(`初始阵容缺单位：${id}`);
    unit.pos = vec(x, y);
  };

  place('u-apprentice', 2, 2);
  place('u-gearling', 2, 3);
  place('u-sentry', 0, 5);
  place('e-rustmite-a', 3, 2);
  place('e-rustmite-b', 6, 0);
  place('e-cograt-a', 7, 0);
  place('e-boiler', 7, 5);

  // M2 起我方走牌库，场上默认没有固定技能；这里单独测「技能内核」，
  // 所以给三个我方单位显式装上 M1 的招式表。
  findUnit(state, 'u-apprentice')!.skills = ['strike', 'shove', 'repair'];
  findUnit(state, 'u-gearling')!.skills = ['strike', 'bolt', 'shove'];
  findUnit(state, 'u-sentry')!.skills = ['bolt', 'shove', 'repair'];
  return state;
}

describe('技能结算', () => {
  it('扳手击对相邻敌人造成 8 点伤害', () => {
    const state = setup();
    const target = findUnit(state, 'e-rustmite-a');
    const result = applySkill(state, 'u-apprentice', 'strike', 'e-rustmite-a');
    expect(result.ok).toBe(true);
    expect(result.damage).toBe(8);
    expect(target?.hp).toBe(6);
  });

  it('铆钉迸射三格内可用，更远则拒绝', () => {
    const state = setup();
    const gearling = findUnit(state, 'u-gearling');
    if (!gearling) return;

    // 齿轮崽 (2,3) 到齿轮鼠 (7,0) 相距 8：够不着
    expect(applySkill(state, 'u-gearling', 'bolt', 'e-cograt-a').ok).toBe(false);
    expect(targetTiles(state, 'u-gearling', 'bolt').has('7,0')).toBe(false);

    gearling.pos = vec(5, 1); // 到 (7,0) 相距 3
    expect(targetTiles(state, 'u-gearling', 'bolt').has('7,0')).toBe(true);
    expect(applySkill(state, 'u-gearling', 'bolt', 'e-cograt-a').ok).toBe(true);
  });

  it('治疗只对友军生效，且不会超过上限', () => {
    const state = setup();
    const gearling = findUnit(state, 'u-gearling');
    if (!gearling) return;
    gearling.hp = 15;

    const heal = applySkill(state, 'u-apprentice', 'repair', 'u-gearling');
    expect(heal.ok).toBe(true);
    expect(heal.heal).toBe(3); // 上限 18，15+8 被截到 18
    expect(gearling.hp).toBe(18);

    expect(applySkill(state, 'u-apprentice', 'repair', 'e-rustmite-a').ok).toBe(false);
  });

  it('蒸汽冲击把目标推开一格', () => {
    const state = setup();
    const mite = findUnit(state, 'e-rustmite-a');
    const result = applySkill(state, 'u-apprentice', 'shove', 'e-rustmite-a');
    expect(result.ok).toBe(true);
    expect(result.pushed).toBe(1);
    expect(mite?.pos).toEqual(vec(4, 2));
  });

  it('目标背后是墙时推不动，但伤害照算', () => {
    const state = setup();
    const rat = findUnit(state, 'e-cograt-a');
    const apprentice = findUnit(state, 'u-apprentice');
    if (!rat || !apprentice) return;
    rat.pos = vec(7, 2);
    apprentice.pos = vec(6, 2);

    const result = applySkill(state, 'u-apprentice', 'shove', 'e-cograt-a');
    expect(result.ok).toBe(true);
    expect(result.pushed).toBe(0);
    expect(rat.pos).toEqual(vec(7, 2));
  });

  it('单位没这招就拒绝（防止 UI 拼错 id 绕过限制）', () => {
    const state = setup();
    const result = applySkill(state, 'e-rustmite-a', 'bolt', 'u-apprentice');
    expect(result.ok).toBe(false);
    expect(result.log).toContain('没有这招');
  });

  it('击杀时报告 killed，伤害按剩余血量封顶', () => {
    const state = setup();
    const rat = findUnit(state, 'e-cograt-a');
    const apprentice = findUnit(state, 'u-apprentice');
    if (!rat || !apprentice) return;
    rat.hp = 4;
    rat.pos = vec(1, 2);

    const result = applySkill(state, 'u-apprentice', 'strike', 'e-cograt-a');
    expect(result.damage).toBe(4);
    expect(result.killed).toBe('e-cograt-a');
  });

  it('死亡单位不再是合法目标', () => {
    const state = setup();
    const mite = findUnit(state, 'e-rustmite-a');
    if (!mite) return;
    mite.hp = 0;
    expect(validTargets(state, 'u-apprentice', 'strike')).toHaveLength(0);
  });
});
