import type { CardInstance, CardPiles } from './cards';
import type { Vec2 } from './grid';

export type Team = 'player' | 'enemy';

/**
 * M1 的技能是固定几招（M2 换成「每个蓝图自带牌库、轮到时抽三选一」）。
 * id 只是数据键，具体数值与文案在 battle/skills.ts 的表里。
 */
export type SkillId = 'strike' | 'shove' | 'repair' | 'bolt' | 'bite' | 'claw' | 'ram';

/** 技能打谁：enemy=敌对单位，ally=友方单位（不含自己）。 */
export type TargetKind = 'enemy' | 'ally';

export interface SkillDef {
  id: SkillId;
  name: string;
  desc: string;
  /** 曼哈顿距离上限（目标所在格算 1）。 */
  range: number;
  target: TargetKind;
  damage: number;
  heal: number;
  /** 命中后沿「攻击者 → 目标」方向推开的格数；撞到边界或单位就停在原处。 */
  push: number;
}

/**
 * 敌方意图：**内部规划数据**，不直接摊给玩家（设计文档 Q15 修订版）。
 * 对外只暴露 warningTiles ——「这一发真会打中谁」的头顶警示。
 */
export interface EnemyIntent {
  skill: SkillId;
  /** 受击目标；kind='vent'（全场爆发）没有单一目标，缺省。 */
  targetUnitId?: string;
  /** 规划出的落点（移动结束后站这里）。 */
  plannedTile: Vec2;
  /** 站到落点后是否真能打中；false 表示这次行动只是空走。 */
  willHit: boolean;
  /**
   * 机制意图（M4 敌方 gimmick）。缺省 = 普通攻击，走 applySkill；
   * vent/lockfire 由 battle/gimmicks.ts 执行，不走技能表。
   */
  kind?: 'attack' | 'vent' | 'lockfire';
}

/** 敌方机制梗的机器可读键：数据在 enemies.ts，结算在 battle/gimmicks.ts。 */
export type EnemyGimmick = 'pressure' | 'dismantle' | 'lockcolumn';

export interface UnitState {
  id: string;
  name: string;
  team: Team;
  /** 蓝图 id：M2 起牌库挂在蓝图上。 */
  blueprint: string;
  pos: Vec2;
  hp: number;
  maxHp: number;
  /** 速度：决定次序队列里的先后。 */
  speed: number;
  moveRange: number;
  /**
   * 敌方行为表的固定技能（M1 的产物）。我方从 M2 起改成牌库，这里可以为空。
   */
  skills?: SkillId[];
  /**
   * 我方的牌库 / 弃牌堆 / 手牌（M2）。敌方不走卡牌，没有这个字段。
   */
  cards?: CardPiles;
  /** 本次激活内是否已经移动过（移动不结束行动，出招/待机才结束）。 */
  moved: boolean;
  /** 仅敌方有。 */
  intent?: EnemyIntent;
  /** 仅 gimmick 敌人有：挂的是哪条机制梗（M4）。 */
  gimmick?: EnemyGimmick;
  /** 锅炉巨像的加压层数 0..3（gimmick='pressure'）。 */
  pressure?: number;
  /** 已经因「损失 20 生命」泄掉的总层数：从 maxHp-hp 推导时用来去重（gimmick='pressure'）。 */
  pressureReleased?: number;
  /** 巡逻哨塔本轮锁定的格（gimmick='lockcolumn'）。缺省 = 本轮没锁。 */
  lockedTile?: Vec2;
  /** 被拆解者删掉的牌：本场先扣着，战斗结束 settleParty 时归还（gimmick='dismantle'）。 */
  removedCards?: CardInstance[];
}

/** 可破坏物件的种类（与 battle/terrain.ts 的字符对应）。 */
export type TerrainPropKind = 'crate' | 'pipe' | 'valve';

/** 战斗内的一个物件实例：坐标 + 当前血量。 */
export interface PropState {
  id: string;
  x: number;
  y: number;
  kind: TerrainPropKind;
  hp: number;
  maxHp: number;
}

/** 一张战斗地形：墙是常量、物件有血、摧毁后留成可通行的瓦砾。 */
export interface BattleTerrain {
  /** 模板 id（yard / boiler-room / …），存档只用它表示“哪张图”。 */
  id: string;
  /** 墙的格子，`"x,y"`。 */
  walls: string[];
  props: PropState[];
  /** 被摧毁的物件位置，`"x,y"`（保留下来给渲染画瓦砾）。 */
  rubble: string[];
}

export interface BattleState {
  version: typeof STATE_VERSION;
  /** 轮次。 */
  turn: number;
  /** 本轮剩余的行动顺序（单位 id），queue[0] 是当前行动者。 */
  queue: string[];
  /**
   * 洗牌用的递增值：每次「弃牌堆洗回牌库」都 +1，并拿 seed + 该值做随机源，
   * 这样存档读回来能重现同一手牌，而不是每次读档换一手。
   */
  shuffleTick: number;
  /** 每局的洗牌种子（新局随机一次）。 */
  seed: number;
  /** 地形与可破坏场景（M4）。没有地形的战斗（旧测试/教程）可以缺省。 */
  terrain?: BattleTerrain;
  units: UnitState[];
}

/** ongoing=还能打；victory=敌人全灭；defeat=主角倒下或全队覆灭。 */
export type Outcome = 'ongoing' | 'victory' | 'defeat';

/** 主角：他一倒，整局就失败（设计文档 Q18）。 */
export const PROTAGONIST_ID = 'u-apprentice';

/** 状态版本：v5 把敌方 gimmick 状态（加压/锁定格/被拆的牌）写进存档，旧档一律不兼容。 */
export const STATE_VERSION = 5;
