import { createPiles, type CardInstance } from '../core/cards';
import { vec, type Vec2 } from '../core/grid';
import { STATE_VERSION, type BattleState, type SkillId, type Team, type UnitState } from '../core/types';
import { BLUEPRINTS, blueprintDeck } from './blueprints';
import { refreshIntents } from './enemyAI';
import { startRound } from './queue';

interface PlayerSeed {
  id: string;
  /** 蓝图 id：属性、速度、起步牌库都从蓝图取。 */
  blueprint: string;
  x: number;
  y: number;
}

interface EnemySeed {
  id: string;
  name: string;
  blueprint: string;
  x: number;
  y: number;
  hp: number;
  speed: number;
  moveRange: number;
  skills: SkillId[];
}

/**
 * 我方三个单位由蓝图决定属性与牌库（M2 起：局内成长 = 牌组构筑）。
 * 站位仍然固定——跑图与布阵留到 M3。
 */
const PLAYER_SEEDS: readonly PlayerSeed[] = [
  { id: 'u-apprentice', blueprint: 'apprentice', x: 1, y: 2 },
  { id: 'u-gearling', blueprint: 'gearling', x: 2, y: 3 },
  { id: 'u-sentry', blueprint: 'sentry', x: 1, y: 4 },
];

/**
 * 敌方仍走 M1 的「行为表 + 固定技能」：肉鸽的变数留在玩家这边，
 * 敌人先不做牌库，AI 才可控（设计文档风险 8）。
 */
const ENEMY_SEEDS: readonly EnemySeed[] = [
  {
    id: 'e-rustmite-a',
    name: '锈蚀虫',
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
    blueprint: 'boiler',
    x: 7,
    y: 4,
    hp: 20,
    speed: 6,
    moveRange: 2,
    skills: ['ram'],
  },
];

/** 建一局新战斗：蓝图搭出我方与牌库，排好第一轮队列，并算好敌方意图。 */
export function createInitialBattle(): BattleState {
  const units: UnitState[] = [];

  for (const seed of PLAYER_SEEDS) {
    const blueprint = BLUEPRINTS[seed.blueprint];
    if (!blueprint) throw new Error(`未知蓝图：${seed.blueprint}`);
    units.push({
      id: seed.id,
      name: blueprint.name,
      team: 'player' satisfies Team,
      blueprint: seed.blueprint,
      pos: vec(seed.x, seed.y),
      hp: blueprint.hp,
      maxHp: blueprint.hp,
      speed: blueprint.speed,
      moveRange: blueprint.moveRange,
      cards: createPiles(blueprintDeck(seed.blueprint)),
      moved: false,
    });
  }

  for (const seed of ENEMY_SEEDS) {
    units.push({
      id: seed.id,
      name: seed.name,
      team: 'enemy' satisfies Team,
      blueprint: seed.blueprint,
      pos: vec(seed.x, seed.y),
      hp: seed.hp,
      maxHp: seed.hp,
      speed: seed.speed,
      moveRange: seed.moveRange,
      skills: [...seed.skills],
      moved: false,
    });
  }

  const state: BattleState = {
    version: STATE_VERSION,
    turn: 0,
    queue: [],
    shuffleTick: 0,
    seed: Math.floor(Math.random() * 0x7fffffff),
    units,
  };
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

/** 我方的初始牌库（换蓝图/重开一局时用）。 */
export function startingDeck(blueprintId: string): CardInstance[] {
  return blueprintDeck(blueprintId);
}
