import { BOARD_H, manhattan, tileKey, type Vec2 } from '../core/grid';
import type { BattleState, EnemyIntent, UnitState } from '../core/types';
import { cardDef } from './cards';
import { createRng } from './deck';
import { ENEMY_TEMPLATES } from './enemies';
import { blocksTile } from './terrainState';
import { isAlive } from './skills';

/**
 * M4 敌方 gimmick 的结算层：锅炉巨像的加压 / 拆解者的删牌 / 巡逻哨塔的锁列。
 *
 * 机制真相只有这一处：enemies.ts 的 gimmick 文案是给玩家看的描述，这里是它的
 * 可执行版本。规则刻意与文案一字不差，测试逐条钉死。
 *
 * 全部是纯状态函数：不认识渲染、音频与 UI；演出事件用返回值带出去，
 * 由 app/game.ts 投放（音画同帧是装配层的事）。
 */

/** 泄压爆发：全场每名我方单位受到的伤害。 */
export const VENT_DAMAGE = 12;
/** 加压层数上限；满了之后下一次行动泄压爆发。 */
export const PRESSURE_MAX = 3;
/** 每损失这么多生命，泄掉一层。 */
export const PRESSURE_RELEASE_PER = 20;
/** 哨塔锁定价：站在锁定格的我方单位在哨塔行动时受到的伤害。 */
export const LOCKFIRE_DAMAGE = 14;

/** 一次 gimmick 打击的结果：可能命中多个目标（泄压是全场 AoE）。 */
export interface GimmickStrike {
  ok: boolean;
  /** 一句话结果，直接给 toast。 */
  log: string;
  hits: Array<{
    unitId: string;
    /** 结算时受击者所在格（飘字用）。 */
    tile: Vec2;
    damage: number;
    killed: boolean;
  }>;
}

/** 结算过程中的「演出事件」：纯数据，装配层据此播音效 / 弹提示。 */
export type GimmickSideEffect =
  | { kind: 'pressure-up'; unitId: string; stacks: number }
  | { kind: 'pressure-release'; unitId: string; stacks: number }
  | { kind: 'dismantle'; unitId: string; targetUnitId: string; cardId: string; cardName: string };

function findEnemy(state: BattleState, enemyId: string): UnitState | undefined {
  const unit = state.units.find((candidate) => candidate.id === enemyId);
  return unit && unit.team === 'enemy' && isAlive(unit) ? unit : undefined;
}

/**
 * 敌方单位开始行动时的 gimmick 钩子（在规划意图之前调用）。
 *
 * 锅炉巨像：先泄压、再加压。顺序是故意的——「每损失 20 生命泄压一层」是玩家
 * 的反制手段，先结算泄压才能保证「打满 20 就能推迟一次爆发」这个承诺兑现。
 */
export function beginEnemyActivation(state: BattleState, enemyId: string): GimmickSideEffect[] {
  const enemy = findEnemy(state, enemyId);
  if (!enemy || enemy.gimmick !== 'pressure') return [];

  const events: GimmickSideEffect[] = [];
  const layersDue = Math.floor((enemy.maxHp - enemy.hp) / PRESSURE_RELEASE_PER);
  const pending = Math.max(0, layersDue - (enemy.pressureReleased ?? 0));
  const released = Math.min(pending, enemy.pressure ?? 0);
  if (released > 0) {
    enemy.pressure = (enemy.pressure ?? 0) - released;
    enemy.pressureReleased = (enemy.pressureReleased ?? 0) + released;
    events.push({ kind: 'pressure-release', unitId: enemy.id, stacks: enemy.pressure ?? 0 });
  }

  // 每两轮加压一层：在它自己的偶数轮行动时涨；已满 3 层就不再涨（等爆发）。
  if (state.turn % 2 === 0 && (enemy.pressure ?? 0) < PRESSURE_MAX) {
    enemy.pressure = (enemy.pressure ?? 0) + 1;
    events.push({ kind: 'pressure-up', unitId: enemy.id, stacks: enemy.pressure ?? 0 });
  }

  return events;
}

/**
 * 执行 gimmick 意图（intent.kind = vent / lockfire）。
 * 普通攻击意图不走这里，仍由 enemyAI.executeIntent → applySkill 结算。
 */
export function executeGimmickIntent(
  state: BattleState,
  enemyId: string,
  intent: EnemyIntent,
): GimmickStrike {
  const enemy = findEnemy(state, enemyId);
  if (!enemy) return { ok: false, log: '攻击者不在场上', hits: [] };

  if (intent.kind === 'vent') {
    const hits: GimmickStrike['hits'] = [];
    for (const unit of state.units) {
      if (unit.team !== 'player' || !isAlive(unit)) continue;
      const damage = Math.min(VENT_DAMAGE, unit.hp);
      unit.hp -= damage;
      hits.push({ unitId: unit.id, tile: { ...unit.pos }, damage, killed: !isAlive(unit) });
    }
    // 爆发把压力清空，重新攒；pressureReleased 保留——已经泄掉的层不能因爆发重复计数
    enemy.pressure = 0;
    return {
      ok: true,
      log: `${enemy.name} 泄压爆发！全场受 ${VENT_DAMAGE} 伤害`,
      hits,
    };
  }

  if (intent.kind === 'lockfire') {
    const targetId = intent.targetUnitId;
    const target = targetId ? state.units.find((unit) => unit.id === targetId) : undefined;
    const locked = enemy.lockedTile;
    // 执行时刻再校验一次：目标必须还活着并站在锁定格上（读档/走位后意图可能过期）
    if (!target || !isAlive(target) || target.team !== 'player' || !locked
      || target.pos.x !== locked.x || target.pos.y !== locked.y) {
      return { ok: false, log: `${enemy.name} 的锁定落空了`, hits: [] };
    }
    const damage = Math.min(LOCKFIRE_DAMAGE, target.hp);
    target.hp -= damage;
    return {
      ok: true,
      log: `${enemy.name} 锁定射击 → ${target.name} 受 ${damage} 伤害`,
      hits: [{ unitId: target.id, tile: { ...target.pos }, damage, killed: !isAlive(target) }],
    };
  }

  return { ok: false, log: '这不是 gimmick 意图', hits: [] };
}

/**
 * 敌方一次普通攻击命中后的 gimmick 钩子：拆解者删牌。
 * 只从「牌库」里删（不含手牌与弃牌堆，与 gimmick 文案一致），同一场战斗内不归还；
 * 战斗结束由 battleState.settleParty 把 removedCards 并回牌库（「本场有效」）。
 */
export function afterEnemyHit(
  state: BattleState,
  enemyId: string,
  targetUnitId: string,
): GimmickSideEffect[] {
  const enemy = state.units.find((unit) => unit.id === enemyId);
  if (!enemy || enemy.gimmick !== 'dismantle') return [];

  const target = state.units.find((unit) => unit.id === targetUnitId);
  const deck = target?.cards?.deck;
  if (!target || !deck || deck.length === 0) return [];

  // 随机源由「战局种子 + 洗牌计数 + 轮次 + 当前牌库张数」拼出：同状态必同结果，
  // 且每删一张后张数变化，下一次删除不会复用同一个索引。
  const rng = createRng(
    (state.seed ^ Math.imul(state.shuffleTick + 1, 0x9e3779b9) ^ Math.imul(state.turn, 0x85ebca6b) ^ deck.length) >>> 0,
  );
  const index = Math.min(Math.floor(rng() * deck.length), deck.length - 1);
  const card = deck.splice(index, 1)[0];
  if (!card) return [];

  target.removedCards = [...(target.removedCards ?? []), card];
  const name = cardDef(card.id)?.name ?? card.id;
  return [{
    kind: 'dismantle',
    unitId: enemy.id,
    targetUnitId: target.id,
    cardId: card.id,
    cardName: name,
  }];
}

/**
 * 每轮开始时刷新哨塔的锁定格：锁定「离哨塔最近的我方单位」投影到哨塔所在列的那一格。
 * 锁定格整轮不变——玩家看得见它（棋盘红框），站上去才有事，走开就落空。
 */
export function applyRoundStart(state: BattleState): void {
  for (const unit of state.units) {
    if (unit.team !== 'enemy' || !isAlive(unit) || unit.gimmick !== 'lockcolumn') continue;

    // 找离哨塔最近的我方单位（曼哈顿距离；平手按 id，保证确定性）
    const nearest = state.units
      .filter((candidate) => candidate.team === 'player' && isAlive(candidate))
      .sort((a, b) => {
        const da = manhattan(unit.pos, a.pos);
        const db = manhattan(unit.pos, b.pos);
        return da - db || (a.id < b.id ? -1 : 1);
      })[0];
    if (!nearest) {
      delete unit.lockedTile;
      continue;
    }

    // 列内找一格：优先正对最近我方单位的 y，被墙挡了就上下逐格找最近的可用格
    const targetY = nearest.pos.y;
    let locked: Vec2 | null = null;
    for (let offset = 0; offset < BOARD_H && !locked; offset += 1) {
      for (const y of offset === 0 ? [targetY] : [targetY - offset, targetY + offset]) {
        if (y < 0 || y >= BOARD_H) continue;
        if (blocksTile(state.terrain, unit.pos.x, y)) continue;
        locked = { x: unit.pos.x, y };
        break;
      }
    }

    if (locked) unit.lockedTile = locked;
    else delete unit.lockedTile;
  }
}

/** 当前全部锁定格（渲染画红框用）。 */
export function lockedTiles(state: BattleState): Set<string> {
  const tiles = new Set<string>();
  for (const unit of state.units) {
    if (unit.team !== 'enemy' || !isAlive(unit) || unit.gimmick !== 'lockcolumn') continue;
    if (unit.lockedTile) tiles.add(tileKey(unit.lockedTile));
  }
  return tiles;
}

/** BOSS 加压层数（名牌用）：非加压单位返回 null。 */
export function pressureStacks(unit: UnitState): number | null {
  return unit.gimmick === 'pressure' ? unit.pressure ?? 0 : null;
}

export interface NameplateView {
  unitId: string;
  name: string;
  hp: number;
  maxHp: number;
  stacks?: number;
  gimmick: string;
  elite: boolean;
}

/**
 * 名牌该显示谁：BOSS 优先，其次第一个带 gimmick 的敌人（精英战）。
 * 普通战斗返回 null（名牌整个藏起来）。
 * 机制文案从 enemies.ts 的模板取——内容真相仍然只在 enemies.ts 一处。
 */
export function gimmickNameplate(state: BattleState): NameplateView | null {
  const enemies = state.units.filter((unit) => unit.team === 'enemy' && isAlive(unit) && unit.gimmick);
  const unit = enemies.find((candidate) => candidate.gimmick === 'pressure') ?? enemies[0];
  if (!unit) return null;

  const template = Object.values(ENEMY_TEMPLATES).find((entry) => entry.blueprint === unit.blueprint);
  const view: NameplateView = {
    unitId: unit.id,
    name: unit.name,
    hp: unit.hp,
    maxHp: unit.maxHp,
    gimmick: template?.gimmick ?? '',
    // BOSS 是 pressure；dismantle / lockcolumn 只出现在精英档
    elite: unit.gimmick !== 'pressure',
  };
  const stacks = pressureStacks(unit);
  if (stacks !== null) view.stacks = stacks;
  return view;
}
