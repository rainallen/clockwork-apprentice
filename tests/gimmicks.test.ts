import { describe, expect, it } from 'vitest';
import {
  createBattleFromParty,
  createInitialBattle,
  findUnit,
  settleParty,
  startingDeck,
} from '../src/battle/battleState';
import { executeIntent, planEnemyAction, refreshIntents, warningTiles } from '../src/battle/enemyAI';
import {
  PRESSURE_MAX,
  LOCKFIRE_DAMAGE,
  VENT_DAMAGE,
  afterEnemyHit,
  applyRoundStart,
  beginEnemyActivation,
  executeGimmickIntent,
  lockedTiles,
} from '../src/battle/gimmicks';
import type { CardInstance } from '../src/core/cards';
import { vec } from '../src/core/grid';
import type { RunMember } from '../src/run/types';
import { deserializeBattle, serializeBattle } from '../src/save/save';

const BOSS_ID = 'boss-boiler-colossus-0';

/** 三个满血成员的跑图队伍（牌库用蓝图的起步牌库）。 */
function makeParty(): RunMember[] {
  return (['apprentice', 'gearling', 'sentry'] as const).map((blueprint) => ({
    unitId: `u-${blueprint}`,
    blueprint,
    deck: startingDeck(blueprint),
    hp: 40,
    maxHp: 40,
  }));
}

function bossBattle(): ReturnType<typeof createBattleFromParty> {
  return createBattleFromParty(makeParty(), 42, { tier: 'boss' });
}

describe('锅炉巨像：加压节奏', () => {
  it('奇数轮不加压，偶数轮 +1，轮内重复触发不叠加', () => {
    const state = bossBattle();
    const boss = findUnit(state, BOSS_ID);
    if (!boss) throw new Error('BOSS 没生成');

    state.turn = 1;
    expect(beginEnemyActivation(state, boss.id)).toHaveLength(0);

    state.turn = 2;
    let events = beginEnemyActivation(state, boss.id);
    expect(events.some((e) => e.kind === 'pressure-up' && e.stacks === 1)).toBe(true);
    expect(boss.pressure).toBe(1);

    state.turn = 3;
    expect(beginEnemyActivation(state, boss.id)).toHaveLength(0);

    state.turn = 4;
    events = beginEnemyActivation(state, boss.id);
    expect(events.some((e) => e.kind === 'pressure-up' && e.stacks === 2)).toBe(true);

    state.turn = 6;
    events = beginEnemyActivation(state, boss.id);
    expect(events.some((e) => e.kind === 'pressure-up' && e.stacks === 3)).toBe(true);
    expect(boss.pressure).toBe(PRESSURE_MAX);

    // 同一轮重复调用（防御 refresh 重入）不再涨
    expect(beginEnemyActivation(state, boss.id).some((e) => e.kind === 'pressure-up')).toBe(false);
    expect(boss.pressure).toBe(PRESSURE_MAX);
  });

  it('先泄后加：带着 20 点失血进偶数轮，泄压先结算再加压——这次的失血记在加压之前', () => {
    const state = bossBattle();
    const boss = findUnit(state, BOSS_ID);
    if (!boss) throw new Error('BOSS 没生成');

    boss.pressure = 0;
    boss.pressureReleased = 0;
    boss.hp = boss.maxHp - 20;
    state.turn = 2;

    const events = beginEnemyActivation(state, boss.id);
    // 先泄后加的可区分结果：失血在「压力 0」时泄了个空（不记账），
    // 然后偶数轮照常加压 → pressure 1 / pressureReleased 0。
    // 若顺序反了（先加后泄），结果会是 pressure 0 / pressureReleased 1。
    expect(boss.pressure).toBe(1);
    expect(boss.pressureReleased).toBe(0);
    expect(events.some((e) => e.kind === 'pressure-up' && e.stacks === 1)).toBe(true);
    expect(events.some((e) => e.kind === 'pressure-release')).toBe(false);
  });

  it('满 3 层后掉 20 血泄一层，爆发被推迟成普通攻击', () => {
    const state = bossBattle();
    const boss = findUnit(state, BOSS_ID);
    if (!boss) throw new Error('BOSS 没生成');

    boss.pressure = PRESSURE_MAX;
    boss.pressureReleased = 0;
    boss.hp = boss.maxHp - 20;
    state.turn = 7; // 奇数轮：不加压，只泄压

    const events = beginEnemyActivation(state, boss.id);
    expect(boss.pressure).toBe(PRESSURE_MAX - 1);
    expect(events.some((e) => e.kind === 'pressure-release' && e.stacks === PRESSURE_MAX - 1)).toBe(true);

    refreshIntents(state);
    const plan = planEnemyAction(state, boss.id);
    expect(plan).not.toBeNull();
    expect(plan?.intent.kind).toBeUndefined(); // 不是 vent，按普通技能规划
  });
});

describe('锅炉巨像：泄压爆发', () => {
  it('压力满格时意图是全场爆发，执行后每个我方单位 -12，压力清零', () => {
    const state = bossBattle();
    const boss = findUnit(state, BOSS_ID);
    if (!boss) throw new Error('BOSS 没生成');

    boss.pressure = PRESSURE_MAX;
    refreshIntents(state);

    const plan = planEnemyAction(state, boss.id);
    expect(plan?.intent.kind).toBe('vent');
    expect(plan?.intent.targetUnitId).toBeUndefined();
    expect(plan?.intent.willHit).toBe(true);
    expect(plan?.path).toHaveLength(0); // 原地爆发，不挪窝

    const players = state.units.filter((unit) => unit.team === 'player');
    const before = new Map(players.map((unit) => [unit.id, unit.hp] as const));
    const strike = executeGimmickIntent(state, boss.id, plan!.intent);
    expect(strike.ok).toBe(true);
    expect(strike.hits).toHaveLength(players.length);
    for (const unit of players) {
      expect(unit.hp).toBe((before.get(unit.id) ?? 0) - VENT_DAMAGE);
    }
    expect(boss.pressure).toBe(0);
  });

  it('爆发意图的对外警示覆盖所有活着的我方单位', () => {
    const state = bossBattle();
    const boss = findUnit(state, BOSS_ID);
    if (!boss) throw new Error('BOSS 没生成');

    boss.pressure = PRESSURE_MAX;
    refreshIntents(state);
    const warnings = warningTiles(state);
    for (const unit of state.units) {
      if (unit.team !== 'player') continue;
      expect(warnings.has(`${unit.pos.x},${unit.pos.y}`)).toBe(true);
    }
  });

  it('场上没有活口时爆发意图不会亮警示（胜负已定）', () => {
    const state = bossBattle();
    const boss = findUnit(state, BOSS_ID);
    if (!boss) throw new Error('BOSS 没生成');

    boss.pressure = PRESSURE_MAX;
    for (const unit of state.units) {
      if (unit.team === 'player') unit.hp = 0;
    }
    refreshIntents(state);
    expect(planEnemyAction(state, boss.id)?.intent.willHit).toBe(false);
    expect(warningTiles(state).size).toBe(0);
  });
});

describe('拆解者：命中删牌', () => {
  /** 造一场「锈蚀虫贴脸齿轮崽」的局并打一刀，返回删牌前后牌库的差值与被删的牌。 */
  function dismantleOnce(seed: number): {
    card: CardInstance;
    deckBefore: number;
    deckAfter: number;
  } | null {
    const state = createInitialBattle();
    state.seed = seed;
    const mite = findUnit(state, 'e-rustmite-a');
    if (!mite) return null;
    mite.gimmick = 'dismantle';
    mite.pos = vec(2, 2); // 贴脸齿轮崽 (2,3)
    refreshIntents(state);

    const plan = planEnemyAction(state, mite.id);
    if (!plan || !plan.intent.willHit) return null;
    const gearling = findUnit(state, 'u-gearling');
    if (!gearling?.cards) return null;
    const deckBefore = gearling.cards.deck.length;

    const result = executeIntent(state, mite.id, plan.intent);
    if (!result.ok || result.damage <= 0) return null;
    const events = afterEnemyHit(state, mite.id, 'u-gearling');
    if (events.length !== 1 || events[0]?.kind !== 'dismantle') return null;
    const card = gearling.removedCards?.[0];
    if (!card) return null;
    return { card, deckBefore, deckAfter: gearling.cards.deck.length };
  }

  it('命中后从目标牌库删 1 张，进 removedCards', () => {
    const run = dismantleOnce(99);
    expect(run).not.toBeNull();
    if (!run) return;

    expect(run.deckAfter).toBe(run.deckBefore - 1);

    // 重放一场同 seed 的局：牌库总数与删除前一致（起步牌库允许同 id 重复，逐张比对无意义）
    const state = createInitialBattle();
    state.seed = 99;
    const gearling = findUnit(state, 'u-gearling');
    expect(gearling?.cards?.deck.length).toBe(run.deckBefore);
    expect(gearling?.removedCards).toBeUndefined();
  });

  it('同 seed 重放删到同一张牌（确定性）', () => {
    const a = dismantleOnce(99);
    const b = dismantleOnce(99);
    expect(a?.card.id).toBe(b?.card.id);
    expect(a?.card.level).toBe(b?.card.level);
  });

  it('牌库为空时不删（安静跳过）', () => {
    const state = createInitialBattle();
    const mite = findUnit(state, 'e-rustmite-a');
    const gearling = findUnit(state, 'u-gearling');
    if (!mite || !gearling) throw new Error('测试局没生成');
    mite.gimmick = 'dismantle';
    if (gearling.cards) gearling.cards.deck = [];

    expect(afterEnemyHit(state, mite.id, 'u-gearling')).toHaveLength(0);
    expect(gearling.removedCards).toBeUndefined();
  });

  it('战斗结算把被拆的牌归还牌库（「本场有效」到 settleParty 为止）', () => {
    const state = createInitialBattle();
    state.seed = 99;
    const mite = findUnit(state, 'e-rustmite-a');
    const gearling = findUnit(state, 'u-gearling');
    if (!mite || !gearling?.cards) throw new Error('测试局没生成');
    mite.gimmick = 'dismantle';
    mite.pos = vec(2, 2);
    refreshIntents(state);
    const plan = planEnemyAction(state, mite.id);
    if (!plan) throw new Error('没规划出攻击');
    executeIntent(state, mite.id, plan.intent);
    expect(afterEnemyHit(state, mite.id, 'u-gearling')).toHaveLength(1);

    const totalBefore
      = gearling.cards.deck.length + gearling.cards.discard.length + (gearling.removedCards?.length ?? 0);
    const members = settleParty(state);
    const member = members.find((entry) => entry.unitId === 'u-gearling');
    expect(member?.deck.length).toBe(totalBefore);
  });
});

describe('巡逻哨塔：锁列', () => {
  function towerBattle(): ReturnType<typeof createInitialBattle> {
    const state = createInitialBattle();
    const tower = findUnit(state, 'e-rustmite-a');
    if (!tower) throw new Error('测试局没生成');
    tower.gimmick = 'lockcolumn';
    tower.pos = vec(6, 2);
    return state;
  }

  it('轮起时锁定「最近我方单位」投影到哨塔所在列的那一格', () => {
    const state = towerBattle();
    const tower = findUnit(state, 'e-rustmite-a');
    if (!tower) throw new Error('测试局没生成');

    // 学徒 (1,2) 距离 5、齿轮崽 (2,3) 距离 5 —— 平手按 id 取学徒，锁 (6,2)
    applyRoundStartForTest(state);
    expect(tower.lockedTile).toEqual({ x: 6, y: 2 });
    expect(lockedTiles(state).has('6,2')).toBe(true);
  });

  it('锁定格上有人 → 锁定射击意图，执行 -14；人走开 → 回到普通攻击规划', () => {
    const state = towerBattle();
    const tower = findUnit(state, 'e-rustmite-a');
    const apprentice = findUnit(state, 'u-apprentice');
    if (!tower || !apprentice) throw new Error('测试局没生成');

    applyRoundStartForTest(state);
    apprentice.pos = vec(6, 2);
    refreshIntents(state);

    const plan = planEnemyAction(state, tower.id);
    expect(plan?.intent.kind).toBe('lockfire');
    expect(plan?.intent.targetUnitId).toBe('u-apprentice');
    expect(plan?.intent.willHit).toBe(true);
    expect(plan?.path).toHaveLength(0); // 哨塔不挪窝

    const hpBefore = apprentice.hp;
    const strike = executeGimmickIntent(state, tower.id, plan!.intent);
    expect(strike.ok).toBe(true);
    expect(apprentice.hp).toBe(hpBefore - LOCKFIRE_DAMAGE);

    // 走开之后锁定落空：意图回到普通攻击（不再是 lockfire）
    apprentice.pos = vec(1, 2);
    refreshIntents(state);
    const next = planEnemyAction(state, tower.id);
    expect(next?.intent.kind).toBeUndefined();
  });

  it('意图执行时刻目标已不在锁定格上 → 落空（不凭旧意图白打）', () => {
    const state = towerBattle();
    const tower = findUnit(state, 'e-rustmite-a');
    const apprentice = findUnit(state, 'u-apprentice');
    if (!tower || !apprentice) throw new Error('测试局没生成');

    applyRoundStartForTest(state);
    apprentice.pos = vec(6, 2);
    refreshIntents(state);
    const plan = planEnemyAction(state, tower.id);
    expect(plan?.intent.kind).toBe('lockfire');

    // 意图生成后人跑了：执行校验挡下来
    apprentice.pos = vec(0, 0);
    const strike = executeGimmickIntent(state, tower.id, plan!.intent);
    expect(strike.ok).toBe(false);
    expect(strike.hits).toHaveLength(0);
    expect(apprentice.hp).toBe(apprentice.maxHp);
  });
});

describe('gimmick 存档（v5）', () => {
  it('加压状态 roundtrip：pressure / pressureReleased / gimmick 都进档', () => {
    const state = bossBattle();
    const boss = findUnit(state, BOSS_ID);
    if (!boss) throw new Error('BOSS 没生成');
    boss.pressure = 2;
    boss.pressureReleased = 1;

    const parsed = deserializeBattle(serializeBattle(state));
    expect(parsed).not.toBeNull();
    const restored = findUnit(parsed!, BOSS_ID);
    expect(restored?.gimmick).toBe('pressure');
    expect(restored?.pressure).toBe(2);
    expect(restored?.pressureReleased).toBe(1);
  });

  it('vent 意图 roundtrip：kind 保留、不带 targetUnitId；带目标的 vent 档被拒绝', () => {
    const state = bossBattle();
    const boss = findUnit(state, BOSS_ID);
    if (!boss) throw new Error('BOSS 没生成');
    boss.pressure = PRESSURE_MAX;
    boss.intent = { skill: 'ram', plannedTile: { ...boss.pos }, willHit: true, kind: 'vent' };

    const parsed = deserializeBattle(serializeBattle(state));
    expect(parsed).not.toBeNull();
    expect(findUnit(parsed!, BOSS_ID)?.intent?.kind).toBe('vent');
    expect(findUnit(parsed!, BOSS_ID)?.intent?.targetUnitId).toBeUndefined();

    const dirty = JSON.parse(serializeBattle(state)) as Record<string, unknown>;
    const units = dirty.units as Array<Record<string, unknown>>;
    const bossRaw = units.find((unit) => unit.id === BOSS_ID);
    if (bossRaw) (bossRaw.intent as Record<string, unknown>).targetUnitId = 'u-apprentice';
    expect(deserializeBattle(JSON.stringify(dirty))).toBeNull();
  });

  it('v4 旧档直接拒绝（不静默迁移）', () => {
    const state = bossBattle();
    const raw = JSON.parse(serializeBattle(state)) as Record<string, unknown>;
    raw.version = 4;
    expect(deserializeBattle(JSON.stringify(raw))).toBeNull();
  });
});

/** 测试助手：直接触发轮起钩子（绕开 queue，免得连开多轮）。 */
function applyRoundStartForTest(state: ReturnType<typeof createInitialBattle>): void {
  applyRoundStart(state);
}
