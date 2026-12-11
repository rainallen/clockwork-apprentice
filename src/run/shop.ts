import { cardInstance, type CardId } from '../core/cards';
import { CARDS } from '../battle/blueprints';
import { createRng } from '../battle/deck';
import type { RunEffect } from './types';

/**
 * 商店：M3 只做「花金币买一张牌」。
 * 商品生成与购买都只产出 RunEffect，由 runState 统一结算，避免两处改状态。
 */

export interface ShopItem {
  card: CardId;
  level: 1 | 2;
  price: number;
}

export interface ShopOffer {
  items: ShopItem[];
  /** 修补服务：花金币给全队治疗。价格固定，M4 再拆成按人计数。 */
  repair: { price: number; heal: number };
}

const CARD_PRICE = 40;
const UPGRADED_MARKUP = 25;
const REPAIR_PRICE = 30;
const REPAIR_HEAL = 6;

/** 价格：普通 40、二级 65；金币不足以买是 UI 层的事，这里只报价。 */
export function priceOf(level: 1 | 2): number {
  return CARD_PRICE + (level === 2 ? UPGRADED_MARKUP : 0);
}

/**
 * 按 seed+tick 生成 3 个商品（不重复）+ 一项修补服务。
 * `pool` 限定可上架的卡（局外解锁的奖励池）；缺省时退回全部卡表。
 */
export function createShopOffer(seed: number, tick: number, pool?: readonly string[]): ShopOffer {
  const ids = pool ? [...new Set(pool)].filter((id) => id in CARDS) : Object.keys(CARDS);
  const rng = createRng((seed + tick * 7919) >>> 0);
  const stock = [...ids];
  const items: ShopItem[] = [];

  for (let i = 0; i < 3 && stock.length > 0; i += 1) {
    const index = Math.floor(rng() * stock.length) % stock.length;
    const picked = stock.splice(index, 1)[0];
    if (!picked) break;
    // 10% 概率卖升级版，贵一点，给「攒钱」一个理由
    const level: 1 | 2 = rng() < 0.1 ? 2 : 1;
    items.push({ card: picked, level, price: priceOf(level) });
  }

  return { items, repair: { price: REPAIR_PRICE, heal: REPAIR_HEAL } };
}

/** 买一张牌：产出效果（金币不够由 runState 判定为失败）。 */
export function buyCardEffect(unitId: string, item: ShopItem): RunEffect[] {
  return [
    { kind: 'gold', amount: -item.price },
    { kind: 'addCard', unitId, card: cardInstance(item.card, item.level) },
  ];
}

/** 买修补：全队治疗，逐个成员产出 heal。 */
export function buyRepairEffects(unitIds: readonly string[], heal: number): RunEffect[] {
  return unitIds.map((unitId) => ({ kind: 'heal', unitId, amount: heal }));
}
