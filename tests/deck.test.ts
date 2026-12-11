import { describe, expect, it } from 'vitest';
import { cardInstance, createPiles, type CardPiles } from '../src/core/cards';
import {
  createRng,
  discardHand,
  drawHand,
  pileCounts,
  playCard,
  removeCard,
  upgradeCard,
} from '../src/battle/deck';

/** 一张牌的总量：牌库 + 弃牌堆 + 手牌，用来验守恒。 */
function total(piles: CardPiles): number {
  return piles.deck.length + piles.discard.length + piles.hand.length;
}

/** 造一副指定 id 的牌库。 */
function pilesOf(ids: readonly string[]): CardPiles {
  return createPiles(ids.map((id) => cardInstance(id)));
}

describe('createRng', () => {
  it('同一 seed 两次序列完全相同', () => {
    const a = createRng(12345);
    const b = createRng(12345);
    const seqA = Array.from({ length: 20 }, () => a());
    const seqB = Array.from({ length: 20 }, () => b());
    expect(seqA).toEqual(seqB);
  });

  it('不同 seed 得到不同序列', () => {
    const a = createRng(1);
    const b = createRng(2);
    const seqA = Array.from({ length: 20 }, () => a());
    const seqB = Array.from({ length: 20 }, () => b());
    expect(seqA).not.toEqual(seqB);
  });

  it('输出落在 [0, 1) 区间', () => {
    const rng = createRng(7);
    for (let i = 0; i < 200; i += 1) {
      const value = rng();
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
  });
});

describe('drawHand', () => {
  it('牌库够时抽 3 张：hand 长度 3、deck 少 3、discard 不变、不洗牌', () => {
    const piles = pilesOf(['a', 'b', 'c', 'd', 'e']);
    const result = drawHand(piles, createRng(1));

    expect(result.drawn.length).toBe(3);
    expect(result.reshuffled).toBe(false);
    expect(pileCounts(piles)).toEqual({ deck: 2, discard: 0, hand: 3 });
    // 按当前 deck 顺序抽，不先洗牌。
    expect(result.drawn.map((card) => card.id)).toEqual(['a', 'b', 'c']);
    expect(piles.hand.map((card) => card.id)).toEqual(['a', 'b', 'c']);
  });

  it('牌库只剩 2 张 + 弃牌堆 5 张：洗回后抽满 3 张', () => {
    const piles = pilesOf(['a', 'b']);
    piles.discard.push(cardInstance('c'), cardInstance('d'), cardInstance('e'), cardInstance('f'), cardInstance('g'));

    const result = drawHand(piles, createRng(42));

    expect(result.reshuffled).toBe(true);
    expect(result.drawn.length).toBe(3);
    // 7 张牌守恒：手 3 + 牌库 4 + 弃牌 0。
    expect(pileCounts(piles)).toEqual({ deck: 4, discard: 0, hand: 3 });
    expect(total(piles)).toBe(7);
    const allIds = [...piles.hand, ...piles.deck].map((card) => card.id).sort();
    expect(allIds).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g']);
  });

  it('牌库与弃牌堆都空：抽不到牌，hand 为空，不抛错', () => {
    const piles: CardPiles = { deck: [], discard: [], hand: [] };
    const result = drawHand(piles, createRng(3));

    expect(result.drawn).toEqual([]);
    expect(result.reshuffled).toBe(false);
    expect(pileCounts(piles)).toEqual({ deck: 0, discard: 0, hand: 0 });
  });

  it('洗回后仍不足 count：抽到多少算多少', () => {
    const piles = pilesOf(['a']);
    piles.discard.push(cardInstance('b'));

    const result = drawHand(piles, createRng(5));

    expect(result.reshuffled).toBe(true);
    expect(result.drawn.length).toBe(2);
    expect(pileCounts(piles)).toEqual({ deck: 0, discard: 0, hand: 2 });
  });

  it('弃牌堆为空时不标 reshuffled，也不会空洗牌库', () => {
    const piles = pilesOf(['a', 'b']);
    const result = drawHand(piles, createRng(9));

    expect(result.reshuffled).toBe(false);
    expect(result.drawn.map((card) => card.id)).toEqual(['a', 'b']);
    expect(pileCounts(piles)).toEqual({ deck: 0, discard: 0, hand: 2 });
  });

  it('洗牌可复现：同 seed 两次 drawHand 顺序一致', () => {
    const build = (): CardPiles => {
      const piles = pilesOf(['a', 'b']);
      piles.discard.push(cardInstance('c'), cardInstance('d'), cardInstance('e'), cardInstance('f'));
      return piles;
    };

    const first = build();
    const second = build();
    drawHand(first, createRng(2024));
    drawHand(second, createRng(2024));

    expect(first.hand.map((card) => card.id)).toEqual(second.hand.map((card) => card.id));
    expect(first.deck.map((card) => card.id)).toEqual(second.deck.map((card) => card.id));
  });
});

describe('playCard', () => {
  it('选中的牌与其余手牌都进弃牌堆，hand 清空且总数守恒', () => {
    const piles = pilesOf(['a', 'b', 'c', 'd', 'e']);
    drawHand(piles, createRng(1));
    const chosen = piles.hand[1];
    expect(chosen).toBeDefined();
    if (!chosen) return;
    const before = total(piles);

    playCard(piles, chosen);

    expect(piles.hand).toEqual([]);
    expect(pileCounts(piles)).toEqual({ deck: 2, discard: 3, hand: 0 });
    expect(piles.discard).toContain(chosen);
    expect(total(piles)).toBe(before);
  });

  it('chosen 不在手牌里时什么都不做', () => {
    const piles = pilesOf(['a', 'b', 'c', 'd']);
    drawHand(piles, createRng(1));
    const before = pileCounts(piles);

    playCard(piles, cardInstance('not-in-hand'));

    expect(pileCounts(piles)).toEqual(before);
    expect(piles.hand.length).toBe(3);
  });

  it('同 id 不同等级的牌不算匹配', () => {
    const piles: CardPiles = {
      deck: [],
      discard: [],
      hand: [{ id: 'bolt', level: 1 }],
    };

    playCard(piles, { id: 'bolt', level: 2 });

    expect(piles.hand.length).toBe(1);
    expect(piles.discard).toEqual([]);
  });
});

describe('discardHand', () => {
  it('手牌全进弃牌堆，hand 空、discard 增加', () => {
    const piles = pilesOf(['a', 'b', 'c', 'd', 'e']);
    drawHand(piles, createRng(1));
    const before = total(piles);

    discardHand(piles);

    expect(piles.hand).toEqual([]);
    expect(pileCounts(piles)).toEqual({ deck: 2, discard: 3, hand: 0 });
    expect(total(piles)).toBe(before);
  });

  it('手牌为空时是空操作', () => {
    const piles = pilesOf(['a', 'b']);
    discardHand(piles);
    expect(pileCounts(piles)).toEqual({ deck: 2, discard: 0, hand: 0 });
  });
});

describe('removeCard', () => {
  it('从牌库删掉一张后总数 -1', () => {
    const piles = pilesOf(['a', 'b', 'c']);
    const before = total(piles);
    const target = piles.deck[1];
    expect(target).toBeDefined();
    if (!target) return;

    expect(removeCard(piles, target)).toBe(true);
    expect(total(piles)).toBe(before - 1);
    expect(piles.deck.map((card) => card.id)).toEqual(['a', 'c']);
  });

  it('牌库没有时去弃牌堆删', () => {
    const piles = pilesOf(['a']);
    piles.discard.push(cardInstance('b'), cardInstance('b'));

    expect(removeCard(piles, cardInstance('b'))).toBe(true);
    // 只删第一张同名同级的。
    expect(piles.discard.length).toBe(1);
    expect(piles.deck.length).toBe(1);
  });

  it('不存在的牌返回 false 且不改动牌堆', () => {
    const piles = pilesOf(['a', 'b']);
    const before = pileCounts(piles);

    expect(removeCard(piles, cardInstance('zzz'))).toBe(false);
    expect(pileCounts(piles)).toEqual(before);
  });
});

describe('upgradeCard', () => {
  it('把 1 级升到 2 级；再升返回 false', () => {
    const piles = pilesOf(['a', 'b']);
    const card = piles.deck[0];
    expect(card).toBeDefined();
    if (!card) return;

    expect(upgradeCard(piles, card)).toBe(true);
    expect(card.level).toBe(2);
    // 升级不增删牌。
    expect(pileCounts(piles)).toEqual({ deck: 2, discard: 0, hand: 0 });

    expect(upgradeCard(piles, card)).toBe(false);
    expect(card.level).toBe(2);
  });

  it('只在弃牌堆里也能升级', () => {
    const piles = pilesOf(['a']);
    piles.discard.push(cardInstance('c'));

    expect(upgradeCard(piles, cardInstance('c'))).toBe(true);
    expect(piles.discard[0]?.level).toBe(2);
  });

  it('不存在的牌返回 false', () => {
    const piles = pilesOf(['a']);
    expect(upgradeCard(piles, cardInstance('zzz'))).toBe(false);
    expect(piles.deck[0]?.level).toBe(1);
  });
});

describe('pileCounts', () => {
  it('分别统计牌库、弃牌堆、手牌', () => {
    const piles = pilesOf(['a', 'b', 'c']);
    piles.discard.push(cardInstance('d'));
    piles.hand.push(cardInstance('e'), cardInstance('f'));

    expect(pileCounts(piles)).toEqual({ deck: 3, discard: 1, hand: 2 });
  });
});
