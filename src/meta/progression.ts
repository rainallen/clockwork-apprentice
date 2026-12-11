import { BLUEPRINTS, blueprintDeck, CARDS } from '../battle/blueprints';
import { PROTAGONIST_ID } from '../core/types';
import { cardInstance, type CardId } from '../core/cards';
import type { RunMember, RunState } from '../run/types';
import { grantRunResult, type MetaState } from './unlocks';

/**
 * 局外解锁与跑图之间的两条规则：
 * 1. 一局结束按战绩给点数（胜/负都算，避免连败毫无进展）；
 * 2. 开新局时，只有已解锁的蓝图能进队伍（至少留一个人，否则没法玩）。
 */

export interface SettleOutcome {
  meta: MetaState;
  pointsGained: number;
  victory: boolean;
}

/** 结算一局跑图，返回新的 meta（纯函数，不改入参）。 */
export function settleRun(meta: MetaState, run: RunState, victory: boolean): SettleOutcome {
  const result = grantRunResult(meta, { victory, nodesCleared: run.clearedNodeIds.length });
  return { meta: result.meta, pointsGained: result.pointsGained, victory };
}

/**
 * 把未解锁的蓝图从队伍里摘掉（原地改 run.party）。
 * 至少保留 1 个：万一解锁表坏掉/只有主角，也别把玩家锁死在空队伍上。
 */
export function filterPartyByUnlocks(run: RunState, meta: MetaState): void {
  const allowed = new Set(meta.unlockedBlueprints);
  const kept: RunMember[] = run.party.filter((member) => allowed.has(member.blueprint));
  run.party = kept.length > 0 ? kept : run.party.slice(0, 1);
}

/** 目前能用的蓝图 id（给界面显示与断言用）。 */
export function availableBlueprints(meta: MetaState): string[] {
  return Object.keys(BLUEPRINTS).filter((id) => meta.unlockedBlueprints.includes(id));
}

/**
 * 当前的奖励/商店卡池 = 已解锁蓝图的起步牌库 ∪ 显式解锁的卡牌。
 * 规则：牌随蓝图走——你带了这个蓝图，它的整套牌就天然可获取；
 * 单独解锁一张卡（10 点）是把它提前塞进池子的另一条路。
 */
export function rewardPool(meta: MetaState): CardId[] {
  const pool = new Set<CardId>();
  for (const blueprintId of meta.unlockedBlueprints) {
    for (const card of blueprintDeck(blueprintId)) pool.add(card.id);
  }
  for (const cardId of meta.unlockedCards) {
    if (cardId in CARDS) pool.add(cardId);
  }
  return [...pool];
}

/** 一张牌现在是否可获取（在卡池里）。 */
export function isCardAvailable(meta: MetaState, cardId: CardId): boolean {
  return rewardPool(meta).includes(cardId);
}

/**
 * 工匠换装：把某个僚机的蓝图换成另一个已解锁蓝图，并**重置其牌库**
 * 为新蓝图的起步牌库（设计文档 Q14：换蓝图=换整套牌，是真实的取舍）。
 * 主角不可换（unitId 锁定 PROTAGONIST_ID）。返回一句话结果。
 */
export function swapBlueprint(
  run: RunState,
  unitId: string,
  blueprintId: string,
): { ok: boolean; log: string } {
  const member = run.party.find((entry) => entry.unitId === unitId);
  if (!member) return { ok: false, log: `没有这个成员：${unitId}` };
  if (unitId === PROTAGONIST_ID) return { ok: false, log: '主角不能换装' };

  const target = BLUEPRINTS[blueprintId];
  if (!target) return { ok: false, log: `未知蓝图：${blueprintId}` };
  if (member.blueprint === blueprintId) return { ok: false, log: `${target.name}已经是这个蓝图了` };

  const fromName = BLUEPRINTS[member.blueprint]?.name ?? member.blueprint;
  member.blueprint = blueprintId;
  member.maxHp = target.hp;
  member.hp = target.hp;
  member.deck = blueprintDeck(blueprintId).map((card) => cardInstance(card.id, card.level));
  return { ok: true, log: `${unitId} 从「${fromName}」换装成「${target.name}」，牌库已重置` };
}
