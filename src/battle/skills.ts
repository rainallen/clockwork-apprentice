import { inBounds, manhattan, tileKey, vec, type Vec2 } from '../core/grid';
import type { BattleState, SkillDef, SkillId, UnitState } from '../core/types';
import { blocksTile, damageProp, propAt } from './terrainState';

/** 推撞撞上物件时转给物件的固定冲击（物件 HP 只有 2-4，撞两下就塌）。 */
export const PUSH_IMPACT = 2;

/**
 * M1 技能表。数值按设计文档 Q22「中数字」骨架给：HP 15-40、伤害 4-15。
 * 这里只放「谁都能查」的静态数据，结算逻辑在下面。
 */
export const SKILLS: Record<SkillId, SkillDef> = {
  strike: {
    id: 'strike',
    name: '扳手击',
    desc: '相邻一格，8 点伤害',
    range: 1,
    target: 'enemy',
    damage: 8,
    heal: 0,
    push: 0,
  },
  shove: {
    id: 'shove',
    name: '蒸汽冲击',
    desc: '相邻一格，5 点伤害并推开一格',
    range: 1,
    target: 'enemy',
    damage: 5,
    heal: 0,
    push: 1,
  },
  repair: {
    id: 'repair',
    name: '上紧发条',
    desc: '相邻友军回复 8 点生命',
    range: 1,
    target: 'ally',
    damage: 0,
    heal: 8,
    push: 0,
  },
  bolt: {
    id: 'bolt',
    name: '铆钉迸射',
    desc: '三格内单体 6 点伤害',
    range: 3,
    target: 'enemy',
    damage: 6,
    heal: 0,
    push: 0,
  },
  bite: {
    id: 'bite',
    name: '锈蚀啃咬',
    desc: '相邻一格，6 点伤害',
    range: 1,
    target: 'enemy',
    damage: 6,
    heal: 0,
    push: 0,
  },
  claw: {
    id: 'claw',
    name: '齿轮利爪',
    desc: '相邻一格，9 点伤害',
    range: 1,
    target: 'enemy',
    damage: 9,
    heal: 0,
    push: 0,
  },
  ram: {
    id: 'ram',
    name: '锅炉撞击',
    desc: '相邻一格，7 点伤害并推开一格',
    range: 1,
    target: 'enemy',
    damage: 7,
    heal: 0,
    push: 1,
  },
};

export function skillDef(id: SkillId): SkillDef {
  return SKILLS[id];
}

export function isAlive(unit: UnitState): boolean {
  return unit.hp > 0;
}

export function unitAt(state: BattleState, tile: Vec2): UnitState | undefined {
  return state.units.find((unit) => isAlive(unit) && unit.pos.x === tile.x && unit.pos.y === tile.y);
}

/** 技能此刻合法的目标单位（含距离与阵营判定，不含视线——M1 棋盘没有障碍）。 */
export function validTargets(state: BattleState, unitId: string, skillId: SkillId): UnitState[] {
  const attacker = state.units.find((unit) => unit.id === unitId);
  if (!attacker || !isAlive(attacker)) return [];
  const def = SKILLS[skillId];

  return state.units.filter((candidate) => {
    if (!isAlive(candidate) || candidate.id === attacker.id) return false;
    const hostile = candidate.team !== attacker.team;
    if (def.target === 'enemy' ? !hostile : !(candidate.team === attacker.team)) return false;
    return manhattan(attacker.pos, candidate.pos) <= def.range;
  });
}

/** 技能的合法目标格集合（棋盘高亮用）。 */
export function targetTiles(state: BattleState, unitId: string, skillId: SkillId): Set<string> {
  const tiles = new Set<string>();
  for (const unit of validTargets(state, unitId, skillId)) {
    tiles.add(tileKey(unit.pos));
  }
  return tiles;
}

export interface SkillResult {
  ok: boolean;
  /** 一句话结果，直接给 toast/HUD 用。 */
  log: string;
  damage: number;
  heal: number;
  /** 本次被打死的单位 id。 */
  killed: string | null;
  /** 被推开的格数（撞墙/撞人时可能为 0）。 */
  pushed: number;
}

function fail(log: string): SkillResult {
  return { ok: false, log, damage: 0, heal: 0, killed: null, pushed: 0 };
}

/**
 * 结算一次技能。纯状态变更，不认识渲染与 UI。
 * 所有非法情况都返回 ok:false + 一句人话，不抛错（调用方据此提示玩家）。
 */
export function applySkill(
  state: BattleState,
  unitId: string,
  skillId: SkillId,
  targetUnitId: string,
): SkillResult {
  const attacker = state.units.find((unit) => unit.id === unitId);
  if (!attacker || !isAlive(attacker)) return fail('攻击者不在场上');
  const def = SKILLS[skillId];
  // 技能必须真的在这个单位的技能表里，防止 UI 层拼错 id 绕过限制。
  // 我方从 M2 起走牌库，没有 skills 字段 —— 那种情况自然也没有这招。
  if (!(attacker.skills ?? []).includes(skillId)) return fail(`${attacker.name} 没有这招`);

  const target = state.units.find((unit) => unit.id === targetUnitId);
  if (!target || !isAlive(target)) return fail('目标不在场上');
  if (manhattan(attacker.pos, target.pos) > def.range) return fail('目标不在射程内');

  const hostile = target.team !== attacker.team;
  if (def.target === 'enemy' && !hostile) return fail('这招只能打敌人');
  if (def.target === 'ally' && hostile) return fail('这招只能对友军');

  let damage = 0;
  let heal = 0;
  let pushed = 0;

  if (def.damage > 0) {
    damage = Math.min(def.damage, target.hp);
    target.hp -= damage;
  }
  if (def.heal > 0) {
    heal = Math.min(def.heal, target.maxHp - target.hp);
    target.hp += heal;
  }
  if (def.push > 0 && isAlive(target)) {
    pushed = pushAway(state, attacker.pos, target, def.push);
  }

  const killed = isAlive(target) ? null : target.id;
  return { ok: true, log: describe(attacker, def, target, damage, heal, pushed), damage, heal, killed, pushed };
}

function describe(
  attacker: UnitState,
  def: SkillDef,
  target: UnitState,
  damage: number,
  heal: number,
  pushed: number,
): string {
  if (damage > 0) {
    const tail = pushed > 0 ? `，推开 ${pushed} 格` : '';
    return `${attacker.name}「${def.name}」→ ${target.name} 受 ${damage} 伤害${tail}`;
  }
  return `${attacker.name}「${def.name}」→ ${target.name} 回复 ${heal} 点`;
}

/**
 * 把目标沿「攻击者 → 目标」的直线推开，逐格检查边界、单位与地形。
 * 撞上可破坏物件时把冲击转给物件（物件受伤、单位停下），撞墙则原地不动。
 */
function pushAway(state: BattleState, from: Vec2, target: UnitState, steps: number): number {
  const dx = Math.sign(target.pos.x - from.x);
  const dy = Math.sign(target.pos.y - from.y);
  if (dx === 0 && dy === 0) return 0;

  let moved = 0;
  for (let step = 0; step < steps; step += 1) {
    const next = vec(target.pos.x + dx, target.pos.y + dy);
    if (!inBounds(next)) break;
    if (unitAt(state, next)) break;

    const prop = propAt(state.terrain, next.x, next.y);
    if (prop) {
      // 推撞拆场景：物件吃一次固定冲击，单位停在物件前
      damageProp(state.terrain, prop.id, PUSH_IMPACT);
      break;
    }
    if (blocksTile(state.terrain, next.x, next.y)) break;

    target.pos = next;
    moved += 1;
  }
  return moved;
}
