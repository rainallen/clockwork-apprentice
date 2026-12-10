import type { Vec2 } from './grid';

export type Team = 'player' | 'enemy';

export interface UnitState {
  id: string;
  name: string;
  team: Team;
  /** 蓝图 id：局内成长（牌组）与局外解锁都挂在蓝图这一层。 */
  blueprint: string;
  pos: Vec2;
  hp: number;
  maxHp: number;
  moveRange: number;
  /** M0 的极简行动标记：本回合是否已行动。M1 会被次序队列取代。 */
  acted: boolean;
}

export interface BattleState {
  version: typeof STATE_VERSION;
  turn: number;
  units: UnitState[];
}

export const STATE_VERSION = 1;
