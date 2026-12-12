import { PROTAGONIST_ID, type BattleState, type Outcome, type UnitState } from '../core/types';
import { applyRoundStart } from './gimmicks';
import { isAlive } from './skills';

/**
 * 次序队列（设计文档 Q13）：每轮按速度排定一条可见队列，轮到谁谁行动；
 * 不做 tick 模拟，纯粹是数组重排——所以卡牌的「推后 / 插队」将来只是改这个数组。
 */
export function livingUnits(state: BattleState): UnitState[] {
  return state.units.filter(isAlive);
}

/** 速度降序；同速按 id 升序，保证同一局重放结果一致。 */
export function buildQueue(units: readonly UnitState[]): string[] {
  return units
    .filter(isAlive)
    .slice()
    .sort((a, b) => (b.speed - a.speed) || (a.id < b.id ? -1 : 1))
    .map((unit) => unit.id);
}

/** 开新一轮：轮次 +1、重排队列、清掉移动标记，并刷新敌方 gimmick 的轮起状态（哨塔锁格）。 */
export function startRound(state: BattleState): void {
  state.turn += 1;
  for (const unit of state.units) unit.moved = false;
  state.queue = buildQueue(state.units);
  applyRoundStart(state);
}

export function activeUnit(state: BattleState): UnitState | undefined {
  const id = state.queue[0];
  if (!id) return undefined;
  return state.units.find((unit) => unit.id === id && isAlive(unit));
}

export function activeUnitId(state: BattleState): string | null {
  return activeUnit(state)?.id ?? null;
}

/** 死了的单位立即退出队列，别让「幽灵行动」把一回合卡住。 */
export function pruneQueue(state: BattleState): void {
  state.queue = state.queue.filter((id) => {
    const unit = state.units.find((candidate) => candidate.id === id);
    return unit !== undefined && isAlive(unit);
  });
}

/**
 * 结束当前行动者：出队、清移动标记；队列空了就开下一轮。
 * 战斗已经分出胜负时不再开新轮（避免胜利后队列自己滚动）。
 */
export function finishActivation(state: BattleState): void {
  const id = state.queue.shift();
  const unit = id ? state.units.find((candidate) => candidate.id === id) : undefined;
  if (unit) unit.moved = false;

  pruneQueue(state);
  if (outcome(state) !== 'ongoing') return;
  if (state.queue.length === 0) startRound(state);
}

/** 胜负判定：主角倒下 = 整局失败；敌人全灭 = 胜利。 */
export function outcome(state: BattleState): Outcome {
  const players = state.units.filter((unit) => unit.team === 'player' && isAlive(unit));
  const enemies = state.units.filter((unit) => unit.team === 'enemy' && isAlive(unit));
  if (enemies.length === 0) return 'victory';

  const protagonist = state.units.find((unit) => unit.id === PROTAGONIST_ID);
  if (!protagonist || !isAlive(protagonist) || players.length === 0) return 'defeat';
  return 'ongoing';
}
