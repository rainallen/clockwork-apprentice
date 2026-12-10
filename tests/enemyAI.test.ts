import { describe, expect, it } from 'vitest';
import { createInitialBattle, findUnit } from '../src/battle/battleState';
import { executeIntent, moveAlongPath, planEnemyAction, refreshIntents } from '../src/battle/enemyAI';
import { manhattan, vec } from '../src/core/grid';

describe('敌方意图与行为', () => {
  it('够不着时意图瞄准最近的我方单位，并标出「打不到」', () => {
    const state = createInitialBattle();
    const plan = planEnemyAction(state, 'e-boiler'); // 锅炉壳 (7,4)，移动 2，射程 1
    expect(plan).not.toBeNull();
    if (!plan) return;

    const enemy = findUnit(state, 'e-boiler');
    const target = findUnit(state, plan.intent.targetUnitId);
    expect(enemy).toBeDefined();
    expect(target?.team).toBe('player');
    expect(plan.intent.willHit).toBe(false);
    expect(plan.path.length).toBeGreaterThan(0);

    const before = manhattan(enemy?.pos ?? vec(0, 0), target?.pos ?? vec(0, 0));
    const after = manhattan(plan.intent.plannedTile, target?.pos ?? vec(0, 0));
    expect(after).toBeLessThan(before);
  });

  it('贴脸时意图是「这一下会打中」，执行后真的扣血；同为射程内优先打血少的', () => {
    const state = createInitialBattle();
    const mite = findUnit(state, 'e-rustmite-a');
    const apprentice = findUnit(state, 'u-apprentice');
    const gearling = findUnit(state, 'u-gearling');
    if (!mite || !apprentice || !gearling) return;
    mite.pos = vec(2, 2); // 学徒 (1,2) 与齿轮崽 (2,3) 都是邻居

    const plan = planEnemyAction(state, 'e-rustmite-a');
    expect(plan).not.toBeNull();
    if (!plan) return;
    // 学徒 26 血、齿轮崽 18 血 → 先咬血少的
    expect(plan.intent.targetUnitId).toBe('u-gearling');
    expect(plan.intent.willHit).toBe(true);
    expect(plan.path).toHaveLength(0);

    const hpBefore = gearling.hp;
    const result = executeIntent(state, 'e-rustmite-a', plan.intent);
    expect(result.ok).toBe(true);
    expect(gearling.hp).toBe(hpBefore - 6);
  });

  it('执行时会先沿路线走到射程内再出手', () => {
    const state = createInitialBattle();
    const mite = findUnit(state, 'e-rustmite-a');
    const apprentice = findUnit(state, 'u-apprentice');
    if (!mite || !apprentice) return;
    mite.pos = vec(4, 2); // 与学徒 (1,2) 相距 3，走路 3 格

    const plan = planEnemyAction(state, 'e-rustmite-a');
    expect(plan).not.toBeNull();
    if (!plan) return;

    moveAlongPath(state, 'e-rustmite-a', plan.path);
    expect(manhattan(mite.pos, apprentice.pos)).toBe(1);

    const hpBefore = apprentice.hp;
    const result = executeIntent(state, 'e-rustmite-a', plan.intent);
    expect(result.ok).toBe(true);
    expect(apprentice.hp).toBe(hpBefore - 6);
  });

  it('意图随走位重算：我方全撤开后，同一个敌人就打不到了', () => {
    const state = createInitialBattle();
    const mite = findUnit(state, 'e-rustmite-a');
    const apprentice = findUnit(state, 'u-apprentice');
    const gearling = findUnit(state, 'u-gearling');
    const sentry = findUnit(state, 'u-sentry');
    if (!mite || !apprentice || !gearling || !sentry) return;
    mite.pos = vec(2, 2);

    refreshIntents(state);
    expect(mite.intent?.willHit).toBe(true);

    apprentice.pos = vec(6, 5);
    gearling.pos = vec(7, 5);
    sentry.pos = vec(7, 0); // 移动 3 + 射程 1 也够不着任何一个
    refreshIntents(state);
    expect(mite.intent?.willHit).toBe(false);
  });

  it('意图只挂在敌方身上，我方不会被标记', () => {
    const state = createInitialBattle();
    refreshIntents(state);
    for (const unit of state.units) {
      if (unit.team === 'enemy') expect(unit.intent).toBeDefined();
      else expect(unit.intent).toBeUndefined();
    }
  });

  it('场上没有我方单位时敌人不再有意图（不会空转）', () => {
    const state = createInitialBattle();
    for (const unit of state.units) {
      if (unit.team === 'player') unit.hp = 0;
    }
    refreshIntents(state);
    expect(planEnemyAction(state, 'e-rustmite-a')).toBeNull();
    expect(findUnit(state, 'e-rustmite-a')?.intent).toBeUndefined();
  });
});
