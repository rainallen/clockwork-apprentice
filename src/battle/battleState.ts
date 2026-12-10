import { vec, type Vec2 } from '../core/grid';
import { STATE_VERSION, type BattleState, type Team, type UnitState } from '../core/types';

interface UnitSeed {
  id: string;
  name: string;
  team: Team;
  blueprint: string;
  x: number;
  y: number;
  hp: number;
  moveRange: number;
}

/**
 * M0 的固定开局阵容：主角 + 2 台发条僚机 vs 4 只机械虫。
 * M2 之后蓝图与牌库接上，这套种子会被「蓝图 + 拼装结果」取代。
 */
const SEEDS: readonly UnitSeed[] = [
  { id: 'u-apprentice', name: '钟表学徒', team: 'player', blueprint: 'apprentice', x: 1, y: 2, hp: 26, moveRange: 4 },
  { id: 'u-gearling', name: '齿轮崽', team: 'player', blueprint: 'gearling', x: 2, y: 3, hp: 18, moveRange: 3 },
  { id: 'u-sentry', name: '发条哨兵', team: 'player', blueprint: 'sentry', x: 1, y: 4, hp: 22, moveRange: 2 },
  { id: 'e-rustmite-a', name: '锈蚀虫', team: 'enemy', blueprint: 'rustmite', x: 6, y: 1, hp: 14, moveRange: 3 },
  { id: 'e-rustmite-b', name: '锈蚀虫', team: 'enemy', blueprint: 'rustmite', x: 6, y: 3, hp: 14, moveRange: 3 },
  { id: 'e-cograt-a', name: '齿轮鼠', team: 'enemy', blueprint: 'cograt', x: 7, y: 2, hp: 10, moveRange: 4 },
  { id: 'e-boiler', name: '锅炉壳', team: 'enemy', blueprint: 'boiler', x: 7, y: 4, hp: 20, moveRange: 2 },
];

export function createInitialBattle(): BattleState {
  const units: UnitState[] = SEEDS.map((seed) => ({
    id: seed.id,
    name: seed.name,
    team: seed.team,
    blueprint: seed.blueprint,
    pos: vec(seed.x, seed.y),
    hp: seed.hp,
    maxHp: seed.hp,
    moveRange: seed.moveRange,
    acted: false,
  }));
  return { version: STATE_VERSION, turn: 1, units };
}

export function findUnit(state: BattleState, id: string): UnitState | undefined {
  return state.units.find((unit) => unit.id === id);
}

export function unitAt(state: BattleState, tile: Vec2): UnitState | undefined {
  return state.units.find((unit) => unit.pos.x === tile.x && unit.pos.y === tile.y);
}

export function moveUnit(state: BattleState, id: string, to: Vec2): boolean {
  const unit = findUnit(state, id);
  if (!unit) return false;
  unit.pos = to;
  return true;
}

/**
 * M0 的回合推进：清掉行动标记、回合 +1。
 * M1 会换成次序队列驱动（谁排到、谁行动），这里只是让「移动 → 结束回合 → 再移动」能跑通。
 */
export function endPlayerTurn(state: BattleState): void {
  for (const unit of state.units) unit.acted = false;
  state.turn += 1;
}

export function actedCount(state: BattleState): { acted: number; total: number } {
  const players = state.units.filter((unit) => unit.team === 'player');
  return { acted: players.filter((unit) => unit.acted).length, total: players.length };
}
