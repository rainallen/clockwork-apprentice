import { scaleEffect, type CardDef } from '../core/cards';
import { inBounds, manhattan, neighbors, tileKey, vec, type Vec2 } from '../core/grid';
import type { BattleState, UnitState } from '../core/types';
import { CARDS } from './blueprints';
import { createRng, shuffleCards } from './deck';
import { occupiedTiles } from './movement';
import { delayUnit, hastenUnit } from './timing';
import { isAlive, PUSH_IMPACT, unitAt } from './skills';
import { PROP_NAMES } from './terrain';
import { blocksTile, damageProp, propAt } from './terrainState';

/**
 * 卡牌结算：目标合法性 + 效果落地。
 * 规则本身纯函数式改状态，不认识渲染与 UI；调用方负责演出与存档。
 */

export interface CardResult {
  ok: boolean;
  /** 一句话结果，直接给 toast 用。 */
  log: string;
  damage: number;
  heal: number;
  /** 被打死的单位 id。 */
  killed: string | null;
  pushed: number;
  /** 时序词条实际挪动的位数（0 表示没挪成）。 */
  shifted: number;
  /** 突进/机动造成的位移，供移动补间演出。 */
  move?: { unitId: string; from: Vec2; to: Vec2 };
  /** 本次打塌了可破坏物件（途径①：物件是直接目标）。 */
  propDestroyed?: boolean;
}

function fail(log: string): CardResult {
  return { ok: false, log, damage: 0, heal: 0, killed: null, pushed: 0, shifted: 0 };
}

export function cardDef(id: string): CardDef | undefined {
  return CARDS[id];
}

/**
 * 这张牌是否需要玩家先点棋盘选格。
 * 注意：`target: 'none'` 不等于「直接打出」——纯机动牌（齿轮疾行）也是 none，
 * 但它必须选一个落点。漏掉这一条会让「齿轮疾行」永远打不出来。
 */
export function needsTile(def: CardDef): boolean {
  if (def.effect.kind === 'selfmove') return true;
  return def.target === 'enemy' || def.target === 'ally' || def.target === 'self';
}

/** 一张牌此刻所有合法的落点（棋盘高亮用）。none 类牌返回空集合，直接打出。 */
export function cardTiles(state: BattleState, unitId: string, def: CardDef): Set<string> {
  const tiles = new Set<string>();
  const unit = state.units.find((candidate) => candidate.id === unitId);
  if (!unit || !isAlive(unit)) return tiles;

  const effect = scaleEffect(def.effect, 1);
  switch (effect.kind) {
    case 'damage':
    case 'scrapDamage':
    case 'dash': {
      for (const other of state.units) {
        if (!isAlive(other) || other.team === unit.team) continue;
        if (manhattan(unit.pos, other.pos) <= effect.range) tiles.add(tileKey(other.pos));
      }
      // 途径①（M4 拆场景）：可破坏物件在射程内就是直接目标，砸塌开路
      for (const prop of state.terrain?.props ?? []) {
        if (prop.hp > 0 && manhattan(unit.pos, vec(prop.x, prop.y)) <= effect.range) {
          tiles.add(tileKey(vec(prop.x, prop.y)));
        }
      }
      return tiles;
    }
    case 'delay':
      for (const other of state.units) {
        if (!isAlive(other) || other.team === unit.team) continue;
        if (manhattan(unit.pos, other.pos) <= effect.range) tiles.add(tileKey(other.pos));
      }
      return tiles;
    case 'heal':
      for (const other of state.units) {
        if (!isAlive(other) || other.team !== unit.team) continue;
        // 治疗允许指向自己（range 0 的自我修补牌）
        if (other.id === unit.id ? effect.range >= 0 : manhattan(unit.pos, other.pos) <= effect.range) {
          tiles.add(tileKey(other.pos));
        }
      }
      return tiles;
    case 'selfmove':
      return reachableWithin(state, unit, effect.distance);
    case 'hasten':
      return new Set<string>();
    default:
      return tiles;
  }
}

/** 结算一张牌。pick 是玩家点的格子；none 类牌传 null。 */
export function applyCard(
  state: BattleState,
  unitId: string,
  def: CardDef,
  level: 1 | 2,
  pick: Vec2 | null,
): CardResult {
  const unit = state.units.find((candidate) => candidate.id === unitId);
  if (!unit || !isAlive(unit)) return fail('这个单位不在场上');
  const effect = scaleEffect(def.effect, level);

  switch (effect.kind) {
    case 'damage':
      return strike(state, unit, effect.amount, effect.range, effect.push, pick, def.name);
    case 'scrapDamage': {
      // 弃牌触发：打出瞬间按当前弃牌堆张数计算（打出去的这张还没进弃牌堆）
      const extra = unit.cards?.discard.length ?? 0;
      return strike(state, unit, effect.base + effect.perCard * extra, effect.range, effect.push, pick, def.name);
    }
    case 'dash':
      return dash(state, unit, effect.distance, effect.amount, effect.range, pick, def.name);
    case 'heal':
      return mend(state, unit, effect.amount, effect.range, pick, def.name);
    case 'selfmove':
      return dashTo(state, unit, effect.distance, pick, def.name);
    case 'hasten':
      return hasten(state, unit, effect.steps, def.name);
    case 'delay':
      return postpone(state, unit, effect.steps, effect.range, pick, def.name);
    case 'recycle':
      return recycle(state, unit, def.name);
    default:
      return fail('这张牌没有可结算的效果');
  }
}

function pickUnit(state: BattleState, pick: Vec2 | null): UnitState | undefined {
  return pick ? unitAt(state, pick) : undefined;
}

function strike(
  state: BattleState,
  attacker: UnitState,
  amount: number,
  range: number,
  push: number,
  pick: Vec2 | null,
  name: string,
): CardResult {
  const target = pickUnit(state, pick);
  if (!target) {
    // 格子上没有单位——若是可破坏物件，把伤害转给它（M4 拆场景途径①）
    if (!pick) return fail('要选一个敌方单位');
    const prop = propAt(state.terrain, pick.x, pick.y);
    if (!prop) return fail('要选一个敌方单位');
    if (manhattan(attacker.pos, pick) > range) return fail('目标不在射程内');

    const damage = Math.min(amount, prop.hp);
    const outcome = damageProp(state.terrain, prop.id, amount);
    return {
      ok: true,
      log: `${attacker.name}「${name}」砸在${PROP_NAMES[prop.kind]}上${
        outcome.destroyed ? `，${PROP_NAMES[prop.kind]}被砸塌了` : `，它受 ${damage} 点`
      }`,
      damage,
      heal: 0,
      killed: null,
      pushed: 0,
      shifted: 0,
      propDestroyed: outcome.destroyed,
    };
  }

  if (!isAlive(target) || target.team === attacker.team) return fail('要选一个敌方单位');
  if (manhattan(attacker.pos, target.pos) > range) return fail('目标不在射程内');

  const damage = Math.min(amount, target.hp);
  target.hp -= damage;
  let pushed = 0;
  if (push > 0 && isAlive(target)) pushed = pushAway(state, attacker.pos, target, push);

  return {
    ok: true,
    log: `${attacker.name}「${name}」→ ${target.name} 受 ${damage} 伤害${pushed > 0 ? `，推开 ${pushed} 格` : ''}`,
    damage,
    heal: 0,
    killed: isAlive(target) ? null : target.id,
    pushed,
    shifted: 0,
  };
}

function mend(
  state: BattleState,
  healer: UnitState,
  amount: number,
  range: number,
  pick: Vec2 | null,
  name: string,
): CardResult {
  const target = pickUnit(state, pick);
  if (!target || !isAlive(target) || target.team !== healer.team) return fail('要选一个友方单位');
  if (target.id !== healer.id && manhattan(healer.pos, target.pos) > range) return fail('目标不在射程内');

  const heal = Math.min(amount, target.maxHp - target.hp);
  if (heal <= 0) return fail(`${target.name} 的生命已经满了`);
  target.hp += heal;
  return {
    ok: true,
    log: `${healer.name}「${name}」→ ${target.name} 回复 ${heal} 点`,
    damage: 0,
    heal,
    killed: null,
    pushed: 0,
    shifted: 0,
  };
}

/** 突进：朝目标走最多 distance 格，目标是「冲到身边」——永远停在相邻格。 */
function dash(
  state: BattleState,
  attacker: UnitState,
  distance: number,
  amount: number,
  range: number,
  pick: Vec2 | null,
  name: string,
): CardResult {
  const target = pickUnit(state, pick);
  if (!target) {
    // 格子上没有单位——冲着可破坏物件去（M4 拆场景途径①）
    return dashProp(state, attacker, distance, amount, range, pick, name);
  }
  if (!isAlive(target) || target.team === attacker.team) return fail('要选一个敌方单位');
  if (manhattan(attacker.pos, target.pos) > range) return fail('目标不在突进范围内');

  const from = attacker.pos;
  // 攻击距离固定为 1：突进牌是近战，range 只决定「能瞄多远」
  const path = approachPath(state, attacker, target.pos, 1, distance);
  const stopped = path.length > 0 ? (path[path.length - 1] ?? from) : from;
  const move = path.length > 0 ? { unitId: attacker.id, from, to: stopped } : undefined;
  if (path.length > 0) attacker.pos = stopped;

  if (manhattan(attacker.pos, target.pos) > 1) {
    return {
      ok: true,
      log: `${attacker.name} 冲过去但够不着 ${target.name}`,
      damage: 0,
      heal: 0,
      killed: null,
      pushed: 0,
      shifted: 0,
      ...(move ? { move } : {}),
    };
  }

  const damage = Math.min(amount, target.hp);
  target.hp -= damage;
  return {
    ok: true,
    log: `${attacker.name}「${name}」突进 → ${target.name} 受 ${damage} 伤害`,
    damage,
    heal: 0,
    killed: isAlive(target) ? null : target.id,
    pushed: 0,
    shifted: 0,
    ...(move ? { move } : {}),
  };
}

/**
 * 突进打物件：冲到相邻格再撞一下。路径规则与打单位一致——
 * 被别的物件/单位挡路时冲不到相邻，就「冲过去但够不着」。
 */
function dashProp(
  state: BattleState,
  attacker: UnitState,
  distance: number,
  amount: number,
  range: number,
  pick: Vec2 | null,
  name: string,
): CardResult {
  if (!pick) return fail('要选一个敌方单位');
  const prop = propAt(state.terrain, pick.x, pick.y);
  if (!prop) return fail('要选一个敌方单位');
  if (manhattan(attacker.pos, pick) > range) return fail('目标不在突进范围内');

  const from = attacker.pos;
  // 攻击距离固定为 1：突进是近战，range 只决定「能瞄多远」
  const path = approachPath(state, attacker, pick, 1, distance);
  const stopped = path.length > 0 ? (path[path.length - 1] ?? from) : from;
  const move = path.length > 0 ? { unitId: attacker.id, from, to: stopped } : undefined;
  if (path.length > 0) attacker.pos = stopped;

  if (manhattan(attacker.pos, pick) > 1) {
    return {
      ok: true,
      log: `${attacker.name} 冲过去但够不着${PROP_NAMES[prop.kind]}`,
      damage: 0,
      heal: 0,
      killed: null,
      pushed: 0,
      shifted: 0,
      ...(move ? { move } : {}),
    };
  }

  const damage = Math.min(amount, prop.hp);
  const outcome = damageProp(state.terrain, prop.id, amount);
  return {
    ok: true,
    log: `${attacker.name}「${name}」撞上${PROP_NAMES[prop.kind]}，${
      outcome.destroyed ? '把它砸塌了' : `它受 ${damage} 点`
    }`,
    damage,
    heal: 0,
    killed: null,
    pushed: 0,
    shifted: 0,
    propDestroyed: outcome.destroyed,
    ...(move ? { move } : {}),
  };
}

/** 纯机动：走到 distance 内的空格。 */
function dashTo(
  state: BattleState,
  unit: UnitState,
  distance: number,
  pick: Vec2 | null,
  name: string,
): CardResult {
  if (!pick) return fail('要选一个落点');
  const allowed = reachableWithin(state, unit, distance);
  if (!allowed.has(tileKey(pick))) return fail('落点不在移动范围内');

  const from = unit.pos;
  unit.pos = pick;
  unit.moved = true;
  return {
    ok: true,
    log: `${unit.name}「${name}」移动到 ${pick.x},${pick.y}`,
    damage: 0,
    heal: 0,
    killed: null,
    pushed: 0,
    shifted: 0,
    move: { unitId: unit.id, from, to: pick },
  };
}

/**
 * 回收：把弃牌堆整堆洗回牌库。
 * 随机源走 seed + shuffleTick（与抽牌同一约定），洗过 shuffleTick +1，
 * 读档回来能重现同一副牌的顺序。
 */
function recycle(state: BattleState, unit: UnitState, name: string): CardResult {
  const piles = unit.cards;
  const count = piles?.discard.length ?? 0;
  if (!piles || count === 0) {
    return {
      ok: true,
      log: `${unit.name}「${name}」的弃牌堆是空的，什么也没回收`,
      damage: 0,
      heal: 0,
      killed: null,
      pushed: 0,
      shifted: 0,
    };
  }

  const rng = createRng((state.seed + state.shuffleTick) >>> 0);
  state.shuffleTick += 1;
  piles.deck.push(...piles.discard);
  piles.discard.length = 0;
  shuffleCards(piles.deck, rng);
  return {
    ok: true,
    log: `${unit.name}「${name}」把 ${count} 张弃牌洗回牌库`,
    damage: 0,
    heal: 0,
    killed: null,
    pushed: 0,
    shifted: 0,
  };
}

function hasten(state: BattleState, unit: UnitState, steps: number, name: string): CardResult {  const shift = hastenUnit(state.queue, unit.id, steps);
  state.queue = shift.queue;
  const log =
    shift.blocked === 'locked'
      ? `${unit.name} 已经在行动，插队没意义`
      : `${unit.name}「${name}」提前 ${shift.moved} 位`;
  return { ok: true, log, damage: 0, heal: 0, killed: null, pushed: 0, shifted: shift.moved };
}

function postpone(
  state: BattleState,
  unit: UnitState,
  steps: number,
  range: number,
  pick: Vec2 | null,
  name: string,
): CardResult {
  const target = pickUnit(state, pick);
  if (!target || !isAlive(target) || target.team === unit.team) return fail('要选一个敌方单位');
  if (manhattan(unit.pos, target.pos) > range) return fail('目标不在射程内');

  const shift = delayUnit(state.queue, target.id, steps);
  state.queue = shift.queue;
  return {
    ok: true,
    log: `${unit.name}「${name}」→ ${target.name} 推后 ${shift.moved} 位`,
    damage: 0,
    heal: 0,
    killed: null,
    pushed: 0,
    shifted: shift.moved,
  };
}

/** 沿「攻击者 → 目标」逐步靠近，最多 steps 步，站到射程内就停。 */
function approachPath(
  state: BattleState,
  unit: UnitState,
  goal: Vec2,
  stopDistance: number,
  steps: number,
): Vec2[] {
  const blocked = occupiedTiles(state, unit.id);
  let current = unit.pos;
  const path: Vec2[] = [];

  for (let step = 0; step < steps; step += 1) {
    if (manhattan(current, goal) <= stopDistance) break;
    let best: Vec2 | null = null;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (const candidate of neighbors(current)) {
      if (!inBounds(candidate) || blocked.has(tileKey(candidate))) continue;
      const distance = manhattan(candidate, goal);
      if (distance < bestDistance) {
        best = candidate;
        bestDistance = distance;
      }
    }
    if (!best) break;
    current = best;
    path.push(best);
  }
  return path;
}

/** 可达格：BFS 步数 ≤ range，其他单位占格阻挡。 */
function reachableWithin(state: BattleState, unit: UnitState, range: number): Set<string> {
  const blocked = occupiedTiles(state, unit.id);
  const seen = new Map<string, number>([[tileKey(unit.pos), 0]]);
  const result = new Set<string>();
  const queue: Vec2[] = [unit.pos];
  let head = 0;

  while (head < queue.length) {
    const current = queue[head];
    head += 1;
    if (!current) break;
    const distance = seen.get(tileKey(current)) ?? 0;
    if (distance >= range) continue;
    for (const next of neighbors(current)) {
      if (!inBounds(next)) continue;
      const key = tileKey(next);
      if (blocked.has(key) || seen.has(key)) continue;
      seen.set(key, distance + 1);
      result.add(key);
      queue.push(next);
    }
  }
  return result;
}

function pushAway(state: BattleState, from: Vec2, target: UnitState, steps: number): number {
  const dx = Math.sign(target.pos.x - from.x);
  const dy = Math.sign(target.pos.y - from.y);
  if (dx === 0 && dy === 0) return 0;

  let moved = 0;
  for (let step = 0; step < steps; step += 1) {
    const next = { x: target.pos.x + dx, y: target.pos.y + dy };
    if (!inBounds(next) || unitAt(state, next)) break;

    // 撞上可破坏物件：冲击转给物件，人停下（和技能推撞同一条规则）
    const prop = propAt(state.terrain, next.x, next.y);
    if (prop) {
      damageProp(state.terrain, prop.id, PUSH_IMPACT);
      break;
    }
    if (blocksTile(state.terrain, next.x, next.y)) break;

    target.pos = next;
    moved += 1;
  }
  return moved;
}
