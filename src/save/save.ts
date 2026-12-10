import { inBounds, vec } from '../core/grid';
import { STATE_VERSION, type BattleState, type EnemyIntent, type SkillId, type Team, type UnitState } from '../core/types';
import { SKILLS } from '../battle/skills';

const SKILL_IDS = new Set<string>(Object.keys(SKILLS));

/** 存档是纯数据：序列化结果稳定（不含时间戳），方便测试与 diff。 */
export function serializeBattle(state: BattleState): string {
  return JSON.stringify(state, null, 2);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * 解析并校验存档。任何字段不合法都返回 null（调用方给用户提示，不要静默吞掉坏档）。
 * 校验范围：版本号、单位唯一 id、坐标在盘内、hp 在 0..maxHp、速度/移动为整数、
 * 技能 id 在技能表里、队列只引用活着的单位。
 */
export function deserializeBattle(raw: string): BattleState | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(parsed)) return null;
  if (parsed.version !== STATE_VERSION) return null;
  if (typeof parsed.turn !== 'number' || !Number.isInteger(parsed.turn) || parsed.turn < 1) return null;
  if (!Array.isArray(parsed.units) || parsed.units.length === 0) return null;

  const units: UnitState[] = [];
  const ids = new Set<string>();
  for (const rawUnit of parsed.units) {
    const unit = readUnit(rawUnit);
    if (!unit || ids.has(unit.id)) return null;
    ids.add(unit.id);
    units.push(unit);
  }

  const queue = readQueue(parsed.queue, units);
  if (!queue) return null;

  return { version: STATE_VERSION, turn: parsed.turn, queue, units };
}

function readQueue(value: unknown, units: readonly UnitState[]): string[] | null {
  if (!Array.isArray(value)) return null;
  const queue: string[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (typeof entry !== 'string') return null;
    const unit = units.find((candidate) => candidate.id === entry);
    // 队列只能引用活着的单位：死人在队列里会让一回合卡死。
    if (!unit || unit.hp <= 0 || seen.has(entry)) return null;
    seen.add(entry);
    queue.push(entry);
  }
  return queue;
}

function readUnit(value: unknown): UnitState | null {
  if (!isRecord(value)) return null;

  const { id, name, team, blueprint, pos, hp, maxHp, speed, moveRange, skills, moved, intent } = value;
  if (typeof id !== 'string' || id.length === 0) return null;
  if (typeof name !== 'string' || name.length === 0) return null;
  if (!isTeam(team)) return null;
  if (typeof blueprint !== 'string') return null;

  const position = readTile(pos);
  if (!position) return null;

  if (typeof hp !== 'number' || typeof maxHp !== 'number') return null;
  if (!Number.isFinite(hp) || !Number.isFinite(maxHp)) return null;
  if (maxHp <= 0 || hp < 0 || hp > maxHp) return null;

  if (typeof speed !== 'number' || !Number.isInteger(speed) || speed < 1) return null;
  if (typeof moveRange !== 'number' || !Number.isInteger(moveRange) || moveRange < 0) return null;
  if (typeof moved !== 'boolean') return null;

  const skillList = readSkills(skills);
  if (!skillList) return null;

  const unit: UnitState = {
    id,
    name,
    team,
    blueprint,
    pos: position,
    hp,
    maxHp,
    speed,
    moveRange,
    skills: skillList,
    moved,
  };

  if (intent !== undefined) {
    const parsedIntent = readIntent(intent);
    if (!parsedIntent) return null;
    unit.intent = parsedIntent;
  }

  return unit;
}

function readSkills(value: unknown): SkillId[] | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  const result: SkillId[] = [];
  for (const entry of value) {
    if (typeof entry !== 'string' || !SKILL_IDS.has(entry)) return null;
    result.push(entry as SkillId);
  }
  return result;
}

function readIntent(value: unknown): EnemyIntent | null {
  if (!isRecord(value)) return null;
  const { skill, targetUnitId, plannedTile, willHit } = value;
  if (typeof skill !== 'string' || !SKILL_IDS.has(skill)) return null;
  if (typeof targetUnitId !== 'string' || targetUnitId.length === 0) return null;
  if (typeof willHit !== 'boolean') return null;
  const tile = readTile(plannedTile);
  if (!tile) return null;
  return { skill: skill as SkillId, targetUnitId, plannedTile: tile, willHit };
}

function readTile(value: unknown) {
  if (!isRecord(value)) return null;
  if (typeof value.x !== 'number' || typeof value.y !== 'number') return null;
  const position = vec(value.x, value.y);
  return inBounds(position) ? position : null;
}

function isTeam(value: unknown): value is Team {
  return value === 'player' || value === 'enemy';
}
