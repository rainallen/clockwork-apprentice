import { createPiles, type CardInstance } from '../core/cards';
import { vec, type Vec2 } from '../core/grid';
import {
  STATE_VERSION,
  type BattleState,
  type BattleTerrain,
  type SkillId,
  type Team,
  type UnitState,
} from '../core/types';
import type { RunMember } from '../run/types';
import { BLUEPRINTS, blueprintDeck } from './blueprints';
import { ENEMY_TEMPLATES, enemyPartyFor } from './enemies';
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
 * 站位固定（布阵尚未开放）；跑图模式由 createBattleFromParty 接手。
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

/** 跑图里三个成员进战斗时的站位（布阵尚未开放，站位固定）。 */
const PARTY_POSITIONS: readonly Vec2[] = [vec(1, 2), vec(2, 3), vec(1, 4)];

/**
 * 用跑图队伍开一场战斗：牌库与血量从跑图状态带进来。
 * 若成员不足 3 人（未来战损裁人），只上在场的那几个。
 */
export function createBattleFromParty(
  party: readonly RunMember[],
  seed: number,
  options?: { tier?: 'normal' | 'elite' | 'boss'; terrain?: BattleTerrain },
): BattleState {
  const units: UnitState[] = [];

  party.slice(0, PARTY_POSITIONS.length).forEach((member, index) => {
    const blueprint = BLUEPRINTS[member.blueprint];
    const spot = PARTY_POSITIONS[index] ?? vec(0, 0);
    if (!blueprint || member.hp <= 0) return;
    units.push({
      id: member.unitId,
      name: blueprint.name,
      team: 'player' satisfies Team,
      blueprint: member.blueprint,
      pos: vec(spot.x, spot.y),
      hp: Math.min(member.hp, member.maxHp),
      maxHp: member.maxHp,
      speed: blueprint.speed,
      moveRange: blueprint.moveRange,
      // 跑图牌库带进战斗：deck 就是成员的牌库，弃牌堆清空
      cards: { deck: member.deck.map((card) => ({ ...card })), discard: [], hand: [] },
      moved: false,
    });
  });

  // 敌人按档位从模板生成：普通沿用原阵容，精英/BOSS 用 M4 的新模板
  const tier = options?.tier ?? 'normal';
  if (tier === 'normal') {
    for (const seedUnit of ENEMY_SEEDS) {
      units.push({
        id: seedUnit.id,
        name: seedUnit.name,
        team: 'enemy' satisfies Team,
        blueprint: seedUnit.blueprint,
        pos: vec(seedUnit.x, seedUnit.y),
        hp: seedUnit.hp,
        maxHp: seedUnit.hp,
        speed: seedUnit.speed,
        moveRange: seedUnit.moveRange,
        skills: [...seedUnit.skills],
        moved: false,
      });
    }
  } else {
    for (const [index, spot] of enemyPartyFor(tier, seed).entries()) {
      const template = ENEMY_TEMPLATES[spot.templateId];
      if (!template) continue;
      units.push({
        id: `${template.id}-${index}`,
        name: template.name,
        team: 'enemy' satisfies Team,
        blueprint: template.blueprint,
        pos: vec(spot.x, spot.y),
        hp: template.hp,
        maxHp: template.hp,
        speed: template.speed,
        moveRange: template.moveRange,
        skills: [...template.skills],
        // gimmick 状态按模板键挂上；普通单位没有这个字段
        ...(template.gimmickKey ? { gimmick: template.gimmickKey } : {}),
        ...(template.gimmickKey === 'pressure' ? { pressure: 0, pressureReleased: 0 } : {}),
        moved: false,
      });
    }
  }

  const state: BattleState = {
    version: STATE_VERSION,
    turn: 0,
    queue: [],
    shuffleTick: 0,
    seed,
    ...(options?.terrain ? { terrain: options.terrain } : {}),
    units,
  };
  startRound(state);
  refreshIntents(state);
  return state;
}

/**
 * 战斗结束后把队伍状态收回跑图：
 * 血量取战斗里的当前值，牌库取「牌库 + 弃牌堆 + 手牌」的并集（打出去的牌不会真的消失）。
 * 被拆解者删掉的牌（removedCards）也在这里归还——「本场有效」到结算为止。
 */
export function settleParty(state: BattleState): RunMember[] {
  const members: RunMember[] = [];
  for (const unit of state.units) {
    if (unit.team !== 'player' || !unit.cards) continue;
    const cards = unit.cards;
    const removed = unit.removedCards ?? [];
    members.push({
      unitId: unit.id,
      blueprint: unit.blueprint,
      deck: [...cards.deck, ...cards.discard, ...cards.hand, ...removed].map((card) => ({ ...card })),
      hp: Math.max(0, Math.min(unit.hp, unit.maxHp)),
      maxHp: unit.maxHp,
    });
  }
  return members;
}
