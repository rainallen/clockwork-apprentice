/**
 * 卡牌系统的**类型契约**（M2）。
 *
 * 这里只放类型与纯数值函数，不放具体卡牌内容——内容（哪些牌、每套蓝图的牌库）
 * 在 battle/blueprints.ts，牌库操作在 battle/deck.ts，队列时序在 battle/timing.ts。
 * 这样四块可以并行写而不互相覆盖。
 */

/** 卡牌 id：不做成字面量联合，内容表可以自由增删；非法 id 在存档解析处拒绝。 */
export type CardId = string;

/** 一张牌的效果。数值都是「一级牌」的基准值，二级牌走 scaleEffect。 */
export type CardEffect =
  /** 单体伤害，可带推撞。range 为曼哈顿距离。 */
  | { kind: 'damage'; amount: number; range: number; push: number }
  /** 弃牌触发：伤害 = base + perCard × 自己弃牌堆张数（打出瞬间计算）。 */
  | { kind: 'scrapDamage'; base: number; perCard: number; range: number; push: number }
  /** 治疗（可指向自己）。 */
  | { kind: 'heal'; amount: number; range: number }
  /** 位移突进：先朝目标移动至多 distance 格，再打一下。 */
  | { kind: 'dash'; distance: number; amount: number; range: number }
  /** 纯机动：自己走 distance 格（可选落点）。 */
  | { kind: 'selfmove'; distance: number }
  /** 时序·插队：把自己在本轮队列里提前 steps 位。 */
  | { kind: 'hasten'; steps: number }
  /** 时序·推后：把目标敌人在本轮队列里推后 steps 位。 */
  | { kind: 'delay'; steps: number; range: number }
  /** 回收：把弃牌堆整堆洗回牌库（打出去的这张随后才进弃牌堆，不受影响）。 */
  | { kind: 'recycle' };

/** 牌的选目标方式。none=直接打出（时序/机动类）。 */
export type CardTargetKind = 'enemy' | 'ally' | 'self' | 'none';

export interface CardDef {
  id: CardId;
  name: string;
  /** 一级牌的说明。 */
  desc: string;
  /** 二级牌的说明（升级后显示这句）。 */
  upgradedDesc?: string;
  target: CardTargetKind;
  effect: CardEffect;
}

/** 牌在牌库里是「实例」：同一张牌可以有不同等级（M3 的升级/删牌都作用在实例上）。 */
export interface CardInstance {
  id: CardId;
  /** 1=普通，2=升级。 */
  level: 1 | 2;
}

/** 每个单位自己的一套牌：牌库 / 弃牌堆 / 手牌（手牌只在轮到它时存在）。 */
export interface CardPiles {
  deck: CardInstance[];
  discard: CardInstance[];
  hand: CardInstance[];
}

export function createPiles(deck: readonly CardInstance[]): CardPiles {
  return { deck: deck.map((card) => ({ ...card })), discard: [], hand: [] };
}

export function cardInstance(id: CardId, level: 1 | 2 = 1): CardInstance {
  return { id, level };
}

/** 升级系数：二级牌的伤害/治疗 +50%，时序位移 +1 位。 */
export const UPGRADE_DAMAGE_SCALE = 1.5;

/**
 * 按等级换算实际数值。只有伤害/治疗会变；时序与距离不变
 * （否则升级会顺带改走位，玩家算不准）。
 */
export function scaleEffect(effect: CardEffect, level: 1 | 2): CardEffect {
  if (level === 1) return effect;
  switch (effect.kind) {
    case 'damage':
      return { ...effect, amount: Math.round(effect.amount * UPGRADE_DAMAGE_SCALE) };
    // 弃牌触发只放大基础值：perCard 是成长曲线，升级把曲线抬一档会滚雪球
    case 'scrapDamage':
      return { ...effect, base: Math.round(effect.base * UPGRADE_DAMAGE_SCALE) };
    case 'heal':
      return { ...effect, amount: Math.round(effect.amount * UPGRADE_DAMAGE_SCALE) };
    case 'dash':
      return { ...effect, amount: Math.round(effect.amount * UPGRADE_DAMAGE_SCALE) };
    default:
      return effect;
  }
}

/** 牌的显示名：升级后加一个「+」。 */
export function cardLabel(def: CardDef, level: 1 | 2): string {
  return level === 2 ? `${def.name}+` : def.name;
}

/** 牌的显示说明。 */
export function cardDesc(def: CardDef, level: 1 | 2): string {
  return level === 2 ? (def.upgradedDesc ?? def.desc) : def.desc;
}
