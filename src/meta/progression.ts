import { BLUEPRINTS } from '../battle/blueprints';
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
