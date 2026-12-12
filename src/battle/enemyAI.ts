import { inBounds, manhattan, neighbors, tileKey, type Vec2 } from '../core/grid';
import type { BattleState, EnemyIntent, UnitState } from '../core/types';
import { PRESSURE_MAX } from './gimmicks';
import { occupiedTiles } from './movement';
import { livingUnits } from './queue';
import { applySkill, isAlive, skillDef, type SkillResult } from './skills';

/**
 * 敌方行为表（风险 8：先做简单启发式 + 脚本化意图，不做搜索式 AI）。
 * 规则只有一条：优先打现在就能打到的（血最少的那个），否则朝最近的我方单位走。
 * gimmick 敌人在通用规则之前先走自己的机制分支（battle/gimmicks.ts 是结算真相）。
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

  const players = livingUnits(state).filter((unit) => unit.team === 'player');

  // 锅炉巨像：压力满格 → 下一拍泄压爆发（全场 AoE，不走技能表）。
  // 有活口才谈「会打中」；意图的 skill 字段只是占位，执行时被 kind 分流。
  if (enemy.gimmick === 'pressure' && (enemy.pressure ?? 0) >= PRESSURE_MAX) {
    return {
      intent: {
        skill: enemy.skills?.[0] ?? 'ram',
        plannedTile: { ...enemy.pos },
        willHit: players.length > 0,
        kind: 'vent',
      },
      path: [],
    };
  }

  // 巡逻哨塔：锁定格上有人 → 锁定射击（原地不动）；没人 → 照常按射程找目标。
  if (enemy.gimmick === 'lockcolumn' && enemy.lockedTile) {
    const locked = enemy.lockedTile;
    const marked = players.find((unit) => unit.pos.x === locked.x && unit.pos.y === locked.y);
    if (marked) {
      return {
        intent: {
          skill: enemy.skills?.[0] ?? 'bolt',
          targetUnitId: marked.id,
          plannedTile: { ...enemy.pos },
          willHit: true,
          kind: 'lockfire',
        },
        path: [],
      };
    }
  }

  const skill = pickAttackSkill(enemy);
  if (!skill) return null;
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

/**
 * 贪心靠近：每步选「离目标最近且没人站」的相邻格，走到射程内就停。
 * M4 起地形会挡路，所以用「从目标出发的 BFS 距离」而不是曼哈顿距离——
 * 否则敌人会一头顶在墙上原地打转（墙后目标的可达性只有 BFS 说得清）。
 */
function planPath(state: BattleState, unit: UnitState, goal: Vec2, stopDistance: number): Vec2[] {
  const blocked = occupiedTiles(state, unit.id);
  const distance = bfsFrom(goal, blocked);
  let current = unit.pos;
  const path: Vec2[] = [];

  for (let step = 0; step < unit.moveRange; step += 1) {
    if (manhattan(current, goal) <= stopDistance) break;
    const next = stepDownhill(current, distance, blocked);
    if (!next) break;
    current = next;
    path.push(next);
  }

  return path;
}

/** 从 goal 出发的 BFS（goal 本身可能被目标单位占着，所以不检查它是否可走）。 */
function bfsFrom(goal: Vec2, blocked: ReadonlySet<string>): Map<string, number> {
  const distance = new Map<string, number>();
  const startKey = tileKey(goal);
  distance.set(startKey, 0);
  const queue: Vec2[] = [goal];
  let head = 0;

  while (head < queue.length) {
    const current = queue[head];
    head += 1;
    if (!current) break;
    const base = distance.get(tileKey(current)) ?? 0;
    for (const next of neighbors(current)) {
      if (!inBounds(next)) continue;
      const key = tileKey(next);
      if (distance.has(key)) continue;
      // 目标格自己不走，但它的四邻只要没被占就能穿
      if (blocked.has(key)) continue;
      distance.set(key, base + 1);
      queue.push(next);
    }
  }

  return distance;
}

/** 选一个 BFS 距离更小的相邻格；没有更近的就返回 null（说明走不到）。 */
function stepDownhill(from: Vec2, distance: ReadonlyMap<string, number>, blocked: ReadonlySet<string>): Vec2 | null {
  const here = distance.get(tileKey(from)) ?? Number.POSITIVE_INFINITY;
  let best: Vec2 | null = null;
  let bestDistance = here;

  for (const candidate of neighbors(from)) {
    if (!inBounds(candidate)) continue;
    const key = tileKey(candidate);
    if (blocked.has(key)) continue;
    const value = distance.get(key);
    if (value === undefined) continue;
    if (value < bestDistance) {
      best = candidate;
      bestDistance = value;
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

/** 执行意图里的那一击（移动已在演出里做完）。gimmick 意图（vent/lockfire）由 gimmicks 层执行，不走这里。 */
export function executeIntent(state: BattleState, enemyId: string, intent: EnemyIntent): SkillResult {
  return applySkill(state, enemyId, intent.skill, intent.targetUnitId ?? '');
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

    // 泄压爆发是全场 AoE：所有活着的我方单位都在弹着点上
    if (intent.kind === 'vent') {
      for (const target of state.units) {
        if (target.team === 'player' && isAlive(target)) tiles.add(tileKey(target.pos));
      }
      continue;
    }

    if (!intent.targetUnitId) continue;
    const target = state.units.find((candidate) => candidate.id === intent.targetUnitId);
    if (target && isAlive(target)) tiles.add(tileKey(target.pos));
  }
  return tiles;
}
