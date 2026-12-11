import { describe, expect, it } from 'vitest';
import { CARDS } from '../src/battle/blueprints';
import { createMeta, tryUnlock } from '../src/meta/unlocks';
import {
  availableBlueprints,
  filterPartyByUnlocks,
  isCardAvailable,
  rewardPool,
  settleRun,
  swapBlueprint,
} from '../src/meta/progression';
import { createRun, rollRewardCards } from '../src/run/runState';
import { createShopOffer } from '../src/run/shop';

describe('局外解锁与跑图的接线', () => {
  it('一局胜利按 60 + 4×节点 给点数，并把 runs/nodesCleared 记上', () => {
    const meta = createMeta();
    const run = createRun(3);
    run.clearedNodeIds = ['a', 'b', 'c', 'd', 'e'];

    const outcome = settleRun(meta, run, true);
    expect(outcome.pointsGained).toBe(60 + 4 * 5);
    expect(outcome.meta.points).toBe(80);
    expect(outcome.meta.runs).toBe(1);
    expect(outcome.meta.nodesCleared).toBe(5);
    // 纯函数：原 meta 不变
    expect(meta.points).toBe(0);
    expect(meta.runs).toBe(0);
  });

  it('失败也给点数（10 + 2×节点），连败不会毫无进展', () => {
    const meta = createMeta();
    const run = createRun(4);
    run.clearedNodeIds = ['a', 'b'];

    const outcome = settleRun(meta, run, false);
    expect(outcome.pointsGained).toBe(10 + 2 * 2);
    expect(outcome.meta.points).toBe(14);
  });

  it('默认只有主角与齿轮崽能上，哨兵要解锁后才进队伍', () => {
    const run = createRun(5);
    expect(run.party.map((member) => member.blueprint)).toContain('sentry');

    filterPartyByUnlocks(run, createMeta());
    const blueprints = run.party.map((member) => member.blueprint);
    expect(blueprints).toEqual(['apprentice', 'gearling']);
    expect(blueprints).not.toContain('sentry');
  });

  it('解锁哨兵之后它能重新进队', () => {
    const run = createRun(6);
    let meta = createMeta();
    // 攒够 30 点再解锁哨兵
    meta = settleRun(meta, run, true).meta;
    meta = settleRun(meta, run, true).meta;
    const unlocked = tryUnlock(meta, 'blueprint', 'sentry');
    expect(unlocked.ok).toBe(true);

    filterPartyByUnlocks(run, unlocked.meta);
    expect(run.party.map((member) => member.blueprint)).toContain('sentry');
    expect(availableBlueprints(unlocked.meta)).toContain('sentry');
  });

  it('解锁表坏掉（一个人都不剩）时至少保留 1 个成员，不会出现空队伍', () => {
    const run = createRun(7);
    const emptyMeta = { ...createMeta(), unlockedBlueprints: ['nonexistent'] };

    filterPartyByUnlocks(run, emptyMeta);
    expect(run.party).toHaveLength(1);
  });
});

describe('奖励卡池（解锁 → 可获取）', () => {
  it('默认卡池 = apprentice ∪ gearling 的起步牌，不含哨兵独有的牌', () => {
    const pool = rewardPool(createMeta());
    // 两个默认蓝图的牌都在
    expect(pool).toContain('wrench-strike');
    expect(pool).toContain('spark-shot');
    expect(pool).toContain('cut-in');
    // 哨兵独有的牌不在
    expect(pool).not.toContain('heavy-hammer');
    expect(pool).not.toContain('brace-plate');
    // 池里的 id 全部是真实卡牌
    for (const id of pool) expect(CARDS[id]).toBeDefined();
  });

  it('解锁哨兵后其独有的牌进池；没解锁蓝图时可以单独买卡提前进池', () => {
    // 默认卡池没有哨兵独有的牌 → 此时可以花 10 点单独买（先买卡、后买蓝图的路线）
    const cardBought = tryUnlock({ ...createMeta(), points: 40 }, 'card', 'brace-plate');
    expect(cardBought.ok).toBe(true);
    expect(isCardAvailable(cardBought.meta, 'brace-plate')).toBe(true);

    // 解锁哨兵（30 点）后，另一张独有牌 heavy-hammer 自动进池
    const bought = tryUnlock(cardBought.meta, 'blueprint', 'sentry');
    expect(bought.ok).toBe(true);
    expect(rewardPool(bought.meta)).toContain('heavy-hammer');
    // 而已经单独买过的 brace-plate 不能再买一次
    expect(tryUnlock(bought.meta, 'card', 'brace-plate').ok).toBe(false);
  });

  it('rollRewardCards 只从池里抽；池比请求数小就返回整池', () => {
    const run = createRun(11);
    const smallPool = ['wrench-strike', 'wind-up'];
    const cards = rollRewardCards(run, 3, smallPool);
    expect(cards).toHaveLength(2); // 池只有 2 张
    for (const card of cards) expect(smallPool).toContain(card.id);

    // 池里的非法 id 会被过滤
    const dirty = rollRewardCards(run, 3, ['wrench-strike', 'not-a-card']);
    for (const card of dirty) expect(card.id).not.toBe('not-a-card');
  });

  it('商店只从池里上架', () => {
    const offer = createShopOffer(7, 1, ['wrench-strike', 'wind-up', 'patch-plate']);
    expect(offer.items.length).toBeGreaterThan(0);
    for (const item of offer.items) {
      expect(['wrench-strike', 'wind-up', 'patch-plate']).toContain(item.card);
    }
  });
});

describe('工匠换装（swapBlueprint）', () => {
  it('换装：蓝图与牌库都换成新蓝图，unitId 不变', () => {
    const run = createRun(12);
    const gearling = run.party.find((member) => member.unitId === 'u-gearling');
    expect(gearling).toBeDefined();
    if (!gearling) return;
    const beforeDeck = gearling.deck.map((card) => card.id);

    const result = swapBlueprint(run, 'u-gearling', 'sentry');
    expect(result.ok).toBe(true);
    expect(gearling.blueprint).toBe('sentry');
    expect(gearling.deck.map((card) => card.id)).not.toEqual(beforeDeck);
    // 换装后血量按新蓝图重置
    expect(gearling.maxHp).toBe(22);
  });

  it('主角不能换装；换回自己当前蓝图被拒绝', () => {
    const run = createRun(13);
    expect(swapBlueprint(run, 'u-apprentice', 'sentry').ok).toBe(false);
    const gearling = run.party.find((member) => member.unitId === 'u-gearling');
    if (!gearling) return;
    expect(swapBlueprint(run, 'u-gearling', 'gearling').ok).toBe(false);
  });

  it('未知成员 / 未知蓝图：失败且状态不变', () => {
    const run = createRun(14);
    const snapshot = structuredClone(run.party.find((member) => member.unitId === 'u-gearling'));
    expect(swapBlueprint(run, 'nobody', 'sentry').ok).toBe(false);
    expect(swapBlueprint(run, 'u-gearling', 'not-a-blueprint').ok).toBe(false);
    expect(run.party.find((member) => member.unitId === 'u-gearling')).toEqual(snapshot);
  });
});
