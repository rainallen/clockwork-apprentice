import { CARDS } from '../battle/blueprints';
import { SKILLS } from '../battle/skills';
import type { CardId, CardInstance, CardPiles } from '../core/cards';
import { inBounds, vec } from '../core/grid';
import {
  STATE_VERSION,
  type BattleState,
  type BattleTerrain,
  type EnemyIntent,
  type PropState,
  type SkillId,
  type Team,
  type UnitState,
} from '../core/types';

const SKILL_IDS = new Set<string>(Object.keys(SKILLS));

/** 存档是纯数据：序列化结果稳定（不含时间戳），方便测试与 diff。 */
export function serializeBattle(state: BattleState): string {
  return JSON.stringify(state, null, 2);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

/**
 * 解析并校验存档。任何字段不合法都返回 null（调用方给用户提示，不要静默吞掉坏档）。
 * 校验范围：版本号、种子/洗牌计数、单位唯一 id、坐标、血量、速度、技能表、
 * 牌库里的每张牌（id 必须在卡表里、等级只能是 1/2）、队列只引用活着的单位。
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
  if (!isNonNegativeInt(parsed.seed)) return null;
  if (!isNonNegativeInt(parsed.shuffleTick)) return null;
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

  const terrain = readTerrain(parsed.terrain);
  if (parsed.terrain !== undefined && terrain === null) return null;

  return {
    version: STATE_VERSION,
    turn: parsed.turn,
    queue,
    seed: parsed.seed,
    shuffleTick: parsed.shuffleTick,
    ...(terrain ? { terrain } : {}),
    units,
  };
}

/** 地形校验：墙/瓦砾是盘内坐标，物件血量为 0..maxHp 且 id 唯一。 */
function readTerrain(value: unknown): BattleTerrain | null {
  if (value === undefined || value === null) return null;
  if (!isRecord(value)) return null;

  const { id, walls, props, rubble } = value;
  if (typeof id !== 'string' || id.length === 0) return null;
  if (!Array.isArray(walls) || !Array.isArray(rubble) || !Array.isArray(props)) return null;

  const readTiles = (list: unknown[]): string[] | null => {
    const tiles: string[] = [];
    for (const entry of list) {
      const tile = readTileKey(entry);
      if (!tile) return null;
      tiles.push(tile);
    }
    return tiles;
  };

  const wallTiles = readTiles(walls);
  const rubbleTiles = readTiles(rubble);
  if (!wallTiles || !rubbleTiles) return null;

  const seenProps = new Set<string>();
  const propStates: PropState[] = [];
  for (const entry of props) {
    if (!isRecord(entry)) return null;
    const { id: propId, x, y, kind, hp, maxHp } = entry;
    if (typeof propId !== 'string' || propId.length === 0 || seenProps.has(propId)) return null;
    if (typeof x !== 'number' || typeof y !== 'number') return null;
    if (!inBounds(vec(x, y))) return null;
    if (kind !== 'crate' && kind !== 'pipe' && kind !== 'valve') return null;
    if (!isNonNegativeInt(hp) || !isNonNegativeInt(maxHp) || maxHp === 0 || hp > maxHp) return null;
    seenProps.add(propId);
    propStates.push({ id: propId, x, y, kind, hp, maxHp });
  }

  return { id, walls: wallTiles, props: propStates, rubble: rubbleTiles };
}

/** 读一个 `"x,y"` 形式的格子键，越界返回 null。 */
function readTileKey(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const [xText, yText] = value.split(',');
  const x = Number(xText);
  const y = Number(yText);
  if (!Number.isInteger(x) || !Number.isInteger(y)) return null;
  return inBounds(vec(x, y)) ? value : null;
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

  const {
    id, name, team, blueprint, pos, hp, maxHp, speed, moveRange, moved, skills, cards, intent,
    gimmick, pressure, pressureReleased, lockedTile, removedCards,
  } = value;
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
    moved,
  };

  if (skills !== undefined) {
    const list = readSkills(skills);
    if (!list) return null;
    unit.skills = list;
  }

  if (cards !== undefined) {
    const piles = readPiles(cards);
    if (!piles) return null;
    unit.cards = piles;
  }

  if (intent !== undefined) {
    const parsedIntent = readIntent(intent);
    if (!parsedIntent) return null;
    unit.intent = parsedIntent;
  }

  // gimmick 状态（v5）：字段必须与 gimmick 键匹配，防止脏档混进规则之外的状态
  if (gimmick !== undefined) {
    if (gimmick !== 'pressure' && gimmick !== 'dismantle' && gimmick !== 'lockcolumn') return null;
    unit.gimmick = gimmick;
  }
  if (pressure !== undefined) {
    if (unit.gimmick !== 'pressure' || !isNonNegativeInt(pressure) || pressure > 3) return null;
    unit.pressure = pressure;
  }
  if (pressureReleased !== undefined) {
    if (unit.gimmick !== 'pressure' || !isNonNegativeInt(pressureReleased)) return null;
    unit.pressureReleased = pressureReleased;
  }
  if (lockedTile !== undefined) {
    if (unit.gimmick !== 'lockcolumn') return null;
    const tile = readTile(lockedTile);
    if (!tile) return null;
    unit.lockedTile = tile;
  }
  if (removedCards !== undefined) {
    if (unit.gimmick !== 'dismantle') return null;
    const list = readCardList(removedCards);
    if (!list) return null;
    unit.removedCards = list;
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

function readPiles(value: unknown): CardPiles | null {
  if (!isRecord(value)) return null;
  const deck = readCardList(value.deck);
  const discard = readCardList(value.discard);
  const hand = readCardList(value.hand);
  if (!deck || !discard || !hand) return null;
  return { deck, discard, hand };
}

function readCardList(value: unknown): CardInstance[] | null {
  if (!Array.isArray(value)) return null;
  const cards: CardInstance[] = [];
  for (const entry of value) {
    if (!isRecord(entry)) return null;
    const { id, level } = entry;
    if (typeof id !== 'string' || !(id in CARDS)) return null;
    if (level !== 1 && level !== 2) return null;
    cards.push({ id: id as CardId, level });
  }
  return cards;
}

function readIntent(value: unknown): EnemyIntent | null {
  if (!isRecord(value)) return null;
  const { skill, targetUnitId, plannedTile, willHit, kind } = value;
  if (typeof skill !== 'string' || !SKILL_IDS.has(skill)) return null;
  if (typeof willHit !== 'boolean') return null;
  if (kind !== undefined && kind !== 'attack' && kind !== 'vent' && kind !== 'lockfire') return null;
  const tile = readTile(plannedTile);
  if (!tile) return null;

  const intent: EnemyIntent = { skill: skill as SkillId, plannedTile: tile, willHit };
  if (kind !== undefined && kind !== 'attack') intent.kind = kind;

  if (intent.kind === 'vent') {
    // 全场爆发没有单一目标：带 targetUnitId 的 vent 档一律当脏档拒绝
    if (targetUnitId !== undefined) return null;
  } else {
    if (typeof targetUnitId !== 'string' || targetUnitId.length === 0) return null;
    intent.targetUnitId = targetUnitId;
  }
  return intent;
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
