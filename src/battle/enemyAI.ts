import { inBounds, manhattan, neighbors, tileKey, type Vec2 } from '../core/grid';
import type { BattleState, EnemyIntent, UnitState } from '../core/types';
import { occupiedTiles } from './movement';
import { livingUnits } from './queue';
import { applySkill, isAlive, skillDef, type SkillResult } from './skills';

/**
 * 敌方行为表（风险 8：先做简单启发式 + 脚本化意图，不做搜索式 AI）。
 * 规则只有一条：优先打现在就能打到的（血最少的那个），否则朝最近的我方单位走。
 * 全程确定性——同样的局面永远给出同样的规划，玩家才能靠站位去猜与破。
 */
export interface EnemyPlan {
  intent: EnemyIntent;
  /** 贪心路线（不含起点），供演出用。 */
  path: Vec2[];
}

export function planEnemyAction(state: BattleState, enemyId: string): EnemyPlan | null {
  const enemy = state.units.find((unit) => unit.id === enemyId);
  if (!enemy || !isAlive(enemy) || enemy.team !== 'enemy') return null;

  const skill = pickAttackSkill(enemy);
  if (!skill) return null;

  const players = livingUnits(state).filter((unit) => unit.team === 'player');
  if (players.length === 0) return null;

  const target = pickTarget(enemy, players, skill.range);
  if (!target) return null;

  const path = planPath(state, enemy, target.pos, skill.range);
  const plannedTile = path.length > 0 ? (path[path.length - 1] ?? enemy.pos) : enemy.pos;
  const willHit = manhattan(plannedTile, target.pos) <= skill.range;

  return {
    intent: {
      skill: skill.id,
      targetUnitId: target.id,
      plannedTile,
      willHit,
    },
    path,
  };
}

/** 伤害最高的那一招；同伤害按技能表顺序取第一个。 */
function pickAttackSkill(enemy: UnitState) {
  let best: ReturnType<typeof skillDef> | null = null;
  for (const id of enemy.skills ?? []) {
    const def = skillDef(id);
    if (def.target !== 'enemy') continue;
    if (!best || def.damage > best.damage) best = def;
  }
  return best;
}

/** 能打到的优先（血少优先），否则最近的；平手按 id，保证确定性。 */
function pickTarget(enemy: UnitState, players: readonly UnitState[], range: number): UnitState | null {
  const sorted = players.slice().sort((a, b) => (a.id < b.id ? -1 : 1));
  const inRange = sorted.filter((unit) => manhattan(enemy.pos, unit.pos) <= range);
  if (inRange.length > 0) {
    const byHp = inRange.slice().sort((a, b) => a.hp - b.hp || (a.id < b.id ? -1 : 1));
    return byHp[0] ?? null;
  }
  const byDistance = sorted.slice().sort((a, b) => {
    return manhattan(enemy.pos, a.pos) - manhattan(enemy.pos, b.pos) || (a.id < b.id ? -1 : 1);
  });
  return byDistance[0] ?? null;
}

/** 贪心靠近：每步选「离目标最近且没人站」的相邻格，走到射程内就停。 */
function planPath(state: BattleState, unit: UnitState, goal: Vec2, stopDistance: number): Vec2[] {
  const blocked = occupiedTiles(state, unit.id);
  let current = unit.pos;
  const path: Vec2[] = [];

  for (let step = 0; step < unit.moveRange; step += 1) {
    if (manhattan(current, goal) <= stopDistance) break;
    const next = chooseStep(current, goal, blocked);
    if (!next) break;
    current = next;
    path.push(next);
  }

  return path;
}

function chooseStep(from: Vec2, goal: Vec2, blocked: ReadonlySet<string>): Vec2 | null {
  let best: Vec2 | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;

  for (const candidate of neighbors(from)) {
    if (!inBounds(candidate)) continue;
    if (blocked.has(tileKey(candidate))) continue;
    const distance = manhattan(candidate, goal);
    if (distance < bestDistance) {
      best = candidate;
      bestDistance = distance;
    }
  }

  return best;
}

/** 沿规划路线把敌人挪到位；返回是否有位移。 */
export function moveAlongPath(state: BattleState, enemyId: string, path: readonly Vec2[]): boolean {
  const enemy = state.units.find((unit) => unit.id === enemyId);
  if (!enemy) return false;
  const destination = path[path.length - 1];
  if (!destination) return false;
  enemy.pos = destination;
  enemy.moved = true;
  return true;
}

/** 执行意图里的那一击（移动已在演出里做完）。 */
export function executeIntent(state: BattleState, enemyId: string, intent: EnemyIntent): SkillResult {
  return applySkill(state, enemyId, intent.skill, intent.targetUnitId);
}

/**
 * 重算所有敌方意图。任何状态变化（移动、出招、死亡）之后都调用，
 * 保证内部规划与真结算一致。
 *
 * 注意：意图是**内部数据**，不再直接摊给玩家看——对外只给「会被打到的警示」，
 * 见 warningTiles。想改公开度只改展示层，不要动这里的规划逻辑。
 */
export function refreshIntents(state: BattleState): void {
  for (const unit of state.units) {
    if (unit.team !== 'enemy' || !isAlive(unit)) {
      delete unit.intent;
      continue;
    }
    const plan = planEnemyAction(state, unit.id);
    if (plan) unit.intent = plan.intent;
    else delete unit.intent;
  }
}

/**
 * 对外的唯一情报：如果我方什么都不做，下一发会打中谁的所在格。
 * 只给「会挨打」的警示，不透露敌人用什么招、打算站在哪、够不够得着。
 */
export function warningTiles(state: BattleState): Set<string> {
  const tiles = new Set<string>();
  for (const unit of state.units) {
    const intent = unit.intent;
    if (unit.team !== 'enemy' || !isAlive(unit) || !intent || !intent.willHit) continue;
    const target = state.units.find((candidate) => candidate.id === intent.targetUnitId);
    if (target && isAlive(target)) tiles.add(tileKey(target.pos));
  }
  return tiles;
}
