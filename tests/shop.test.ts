import { describe, expect, it } from 'vitest';
import { CARDS } from '../src/battle/blueprints';
import { buyCardEffect, buyRepairEffects, createShopOffer, priceOf } from '../src/run/shop';

describe('商店', () => {
  it('同 seed+tick 生成同样 3 件商品，卡 id 都在卡表里', () => {
    const a = createShopOffer(42, 1);
    const b = createShopOffer(42, 1);

    expect(a.items).toHaveLength(3);
    expect(a.items).toEqual(b.items);
    for (const item of a.items) {
      expect(Object.keys(CARDS)).toContain(item.card);
      expect(item.price).toBe(priceOf(item.level));
    }
    // 三件不重复
    expect(new Set(a.items.map((item) => item.card)).size).toBe(a.items.length);
  });

  it('不同 tick 会换一批货', () => {
    const a = createShopOffer(7, 1);
    const b = createShopOffer(7, 2);
    expect(a.items.map((item) => item.card)).not.toEqual(b.items.map((item) => item.card));
  });

  it('买牌产出「扣金币 + 加牌」两条效果，价格与报价一致', () => {
    const offer = createShopOffer(1, 1);
    const item = offer.items[0];
    expect(item).toBeDefined();
    if (!item) return;

    const effects = buyCardEffect('u-apprentice', item);
    expect(effects).toHaveLength(2);
    expect(effects[0]).toEqual({ kind: 'gold', amount: -item.price });
    expect(effects[1]?.kind).toBe('addCard');
  });

  it('二级牌更贵', () => {
    expect(priceOf(2)).toBeGreaterThan(priceOf(1));
  });

  it('修补对每个成员各产一条治疗', () => {
    const effects = buyRepairEffects(['a', 'b', 'c'], 6);
    expect(effects).toHaveLength(3);
    expect(effects.every((effect) => effect.kind === 'heal')).toBe(true);
  });
});
