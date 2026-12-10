import { inBounds, vec } from '../core/grid';
import { STATE_VERSION, type BattleState, type Team, type UnitState } from '../core/types';

/** 存档是纯数据：序列化结果稳定（不含时间戳），方便测试与 diff。 */
export function serializeBattle(state: BattleState): string {
  return JSON.stringify(state, null, 2);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * 解析并校验存档。任何字段不合法都返回 null（调用方给用户提示，不要静默吞掉坏档）。
 * 校验范围：版本号、单位唯一 id、坐标在盘内、hp 在 0..maxHp、整数 moveRange。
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
  const seenIds = new Set<string>();
  for (const rawUnit of parsed.units) {
    const unit = readUnit(rawUnit);
    if (!unit || seenIds.has(unit.id)) return null;
    seenIds.add(unit.id);
    units.push(unit);
  }

  return { version: STATE_VERSION, turn: parsed.turn, units };
}

function readUnit(value: unknown): UnitState | null {
  if (!isRecord(value)) return null;

  const { id, name, team, blueprint, pos, hp, maxHp, moveRange, acted } = value;
  if (typeof id !== 'string' || id.length === 0) return null;
  if (typeof name !== 'string' || name.length === 0) return null;
  if (!isTeam(team)) return null;
  if (typeof blueprint !== 'string') return null;

  if (!isRecord(pos)) return null;
  if (typeof pos.x !== 'number' || typeof pos.y !== 'number') return null;
  const position = vec(pos.x, pos.y);
  if (!inBounds(position)) return null;

  if (typeof hp !== 'number' || typeof maxHp !== 'number') return null;
  if (!Number.isFinite(hp) || !Number.isFinite(maxHp)) return null;
  if (maxHp <= 0 || hp < 0 || hp > maxHp) return null;

  if (typeof moveRange !== 'number' || !Number.isInteger(moveRange) || moveRange < 0) return null;
  if (typeof acted !== 'boolean') return null;

  return {
    id,
    name,
    team,
    blueprint,
    pos: position,
    hp,
    maxHp,
    moveRange,
    acted,
  };
}

function isTeam(value: unknown): value is Team {
  return value === 'player' || value === 'enemy';
}
