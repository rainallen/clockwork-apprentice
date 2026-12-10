import { vec, type Vec2 } from '../core/grid';
import { STATE_VERSION, type BattleState, type SkillId, type Team, type UnitState } from '../core/types';
import { refreshIntents } from './enemyAI';
import { startRound } from './queue';

interface UnitSeed {
  id: string;
  name: string;
  team: Team;
  blueprint: string;
  x: number;
  y: number;
  hp: number;
  speed: number;
  moveRange: number;
  skills: SkillId[];
}

/**
 * M1 的固定开局阵容：主角 + 2 台发条僚机 vs 4 只机械造物。
 * 我方每单位 3 招；敌方按行为表各带 1 招（风险 8：简单启发式，不做搜索式 AI）。
 * M2 之后蓝图与牌库接上，这套种子会被「蓝图 + 拼装结果」取代。
 */
const SEEDS: readonly UnitSeed[] = [
  {
    id: 'u-apprentice',
    name: '钟表学徒',
    team: 'player',
    blueprint: 'apprentice',
    x: 1,
    y: 2,
    hp: 26,
    speed: 12,
    moveRange: 4,
    skills: ['strike', 'shove', 'repair'],
  },
  {
    id: 'u-gearling',
    name: '齿轮崽',
    team: 'player',
    blueprint: 'gearling',
    x: 2,
    y: 3,
    hp: 18,
    speed: 16,
    moveRange: 3,
    skills: ['strike', 'bolt', 'shove'],
  },
  {
    id: 'u-sentry',
    name: '发条哨兵',
    team: 'player',
    blueprint: 'sentry',
    x: 1,
    y: 4,
    hp: 22,
    speed: 8,
    moveRange: 2,
    skills: ['bolt', 'shove', 'repair'],
  },
  {
    id: 'e-rustmite-a',
    name: '锈蚀虫',
    team: 'enemy',
    blueprint: 'rustmite',
    x: 6,
    y: 1,
    hp: 14,
    speed: 10,
    moveRange: 3,
    skills: ['bite'],
  },
  {
    id: 'e-rustmite-b',
    name: '锈蚀虫',
    team: 'enemy',
    blueprint: 'rustmite',
    x: 6,
    y: 3,
    hp: 14,
    speed: 10,
    moveRange: 3,
    skills: ['bite'],
  },
  {
    id: 'e-cograt-a',
    name: '齿轮鼠',
    team: 'enemy',
    blueprint: 'cograt',
    x: 7,
    y: 2,
    hp: 10,
    speed: 18,
    moveRange: 4,
    skills: ['claw'],
  },
  {
    id: 'e-boiler',
    name: '锅炉壳',
    team: 'enemy',
    blueprint: 'boiler',
    x: 7,
    y: 4,
    hp: 20,
    speed: 6,
    moveRange: 2,
    skills: ['ram'],
  },
];

/** 建一局新战斗：排好第一轮队列，并算好敌方意图（开局就全公开）。 */
export function createInitialBattle(): BattleState {
  const units: UnitState[] = SEEDS.map((seed) => ({
    id: seed.id,
    name: seed.name,
    team: seed.team,
    blueprint: seed.blueprint,
    pos: vec(seed.x, seed.y),
    hp: seed.hp,
    maxHp: seed.hp,
    speed: seed.speed,
    moveRange: seed.moveRange,
    skills: [...seed.skills],
    moved: false,
  }));

  const state: BattleState = { version: STATE_VERSION, turn: 0, queue: [], units };
  startRound(state);
  refreshIntents(state);
  return state;
}

export function findUnit(state: BattleState, id: string): UnitState | undefined {
  return state.units.find((unit) => unit.id === id);
}

/** 直接改坐标（调用方负责验证可达性）。 */
export function moveUnit(state: BattleState, id: string, to: Vec2): boolean {
  const unit = findUnit(state, id);
  if (!unit) return false;
  unit.pos = to;
  unit.moved = true;
  return true;
}
