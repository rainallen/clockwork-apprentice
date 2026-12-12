import { describe, expect, it } from 'vitest';
import { createInitialBattle, findUnit } from '../src/battle/battleState';
import { executeIntent, moveAlongPath, planEnemyAction, refreshIntents, warningTiles } from '../src/battle/enemyAI';
import { manhattan, vec } from '../src/core/grid';

describe('敌方意图与行为', () => {
  it('够不着时意图瞄准最近的我方单位，并标出「打不到」', () => {
    const state = createInitialBattle();
    const plan = planEnemyAction(state, 'e-boiler'); // 锅炉壳 (7,4)，移动 2，射程 1
    expect(plan).not.toBeNull();
    if (!plan) return;

    const enemy = findUnit(state, 'e-boiler');
    const target = findUnit(state, plan.intent.targetUnitId ?? '');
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

describe('对外情报：只给受击预警', () => {
  it('开局只有「真会被打中」的那一个亮警示，其余敌人一点不透露', () => {
    const state = createInitialBattle();
    refreshIntents(state);
    // 锈蚀虫乙 (6,3) 走 3 格能咬到齿轮崽 (2,3)；其余敌人这轮都够不着
    const warnings = warningTiles(state);
    expect(warnings.size).toBe(1);
    expect(warnings.has('2,3')).toBe(true);
  });

  it('被瞄准且会打中时，只在受害者所在格亮警示', () => {
    const state = createInitialBattle();
    const mite = findUnit(state, 'e-rustmite-a');
    const gearling = findUnit(state, 'u-gearling');
    if (!mite || !gearling) return;
    mite.pos = vec(2, 2); // 学徒与齿轮崽都是邻居，齿轮崽血少 → 瞄他

    refreshIntents(state);
    const warnings = warningTiles(state);
    expect(warnings.has('2,3')).toBe(true); // 齿轮崽 (2,3)
    expect(warnings.has('1,2')).toBe(false); // 学徒没被瞄，不该亮
    expect(warnings.size).toBe(1);
  });

  it('警示只反映「会不会挨打」，不泄露落点与招式', () => {
    const state = createInitialBattle();
    const boiler = findUnit(state, 'e-boiler');
    const apprentice = findUnit(state, 'u-apprentice');
    const gearling = findUnit(state, 'u-gearling');
    const sentry = findUnit(state, 'u-sentry');
    if (!boiler || !apprentice || !gearling || !sentry) return;

    // 只留锅炉壳在场，避免别的敌人也亮警示，干扰断言
    for (const unit of state.units) {
      if (unit.team === 'enemy' && unit.id !== 'e-boiler') unit.hp = 0;
    }
    boiler.pos = vec(2, 2);
    apprentice.pos = vec(0, 5);
    gearling.pos = vec(6, 5);
    sentry.pos = vec(7, 0);

    refreshIntents(state);
    expect(boiler.intent).toBeDefined();
    expect(boiler.intent?.willHit).toBe(false);
    expect(warningTiles(state).size).toBe(0);

    apprentice.pos = vec(1, 2); // 回到锅炉壳旁边
    refreshIntents(state);
    expect(warningTiles(state).has('1,2')).toBe(true);
  });
});
