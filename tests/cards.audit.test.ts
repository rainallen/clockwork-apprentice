import { describe, expect, it } from 'vitest';
import { CARDS } from '../src/battle/blueprints';
import { createInitialBattle, findUnit } from '../src/battle/battleState';
import { applyCard, cardTiles, needsTile } from '../src/battle/cards';
import type { BattleState } from '../src/core/types';
import { vec } from '../src/core/grid';

/**
 * 卡表全量审计：每张牌都要能在一张「什么都有」的棋盘上打出去。
 * 这张测试不是为了测具体数值（那张在 cards.test.ts），
 * 而是拦住「某张牌永远打不出来 / 打出来没效果 / 抛异常」这类内容 bug。
 */

/** 一个拥挤的棋盘：我方三个围在身边，敌人四面都有，保证每张牌都有目标。 */
function crowdedBoard(): BattleState {
  const state = createInitialBattle();
  const place = (id: string, x: number, y: number): void => {
    const unit = findUnit(state, id);
    if (!unit) throw new Error(`缺单位 ${id}`);
    unit.pos = vec(x, y);
    // 掉点血，治疗牌才有得治（满血治疗会被正确拒绝）
    if (unit.team === 'player') unit.hp = Math.max(1, unit.maxHp - 6);
  };

  place('u-apprentice', 3, 3);
  place('u-gearling', 3, 2);
  place('u-sentry', 2, 3);
  place('e-rustmite-a', 4, 3);
  place('e-rustmite-b', 3, 4);
  place('e-cograt-a', 2, 2);
  place('e-boiler', 4, 4);

  // 给学徒留两张弃牌：回收词条（salvage）要在有弃牌的局里才能看出效果
  const apprentice = findUnit(state, 'u-apprentice');
  if (apprentice?.cards) {
    apprentice.cards.discard.push({ id: 'wrench-strike', level: 1 });
    apprentice.cards.discard.push({ id: 'cut-in', level: 1 });
  }
  return state;
}

/** 牌堆签名：牌库/弃牌堆/手牌的张数序列（回收词条改变的是牌堆，不是单位或队列）。 */
function pileSignature(state: BattleState): string {
  return state.units
    .map((unit) =>
      unit.cards
        ? `${unit.id}:${unit.cards.deck.length}/${unit.cards.discard.length}/${unit.cards.hand.length}`
        : unit.id,
    )
    .join('|');
}

describe('卡表全量审计', () => {
  const entries = Object.entries(CARDS);

  it('卡表不是空的，且每张牌结构完整', () => {
    expect(entries.length).toBeGreaterThanOrEqual(10);
    for (const [id, def] of entries) {
      expect(def.id).toBe(id);
      expect(def.name.length).toBeGreaterThan(0);
      expect(def.desc.length).toBeGreaterThan(0);
      expect(['enemy', 'ally', 'self', 'none']).toContain(def.target);
    }
  });

  for (const [id, def] of entries) {
    it(`${id}（${def.name}）能在这张棋盘上打出并产生效果`, () => {
      const state = crowdedBoard();
      const before = state.units.map((unit) => `${unit.id}:${unit.hp}:${unit.pos.x},${unit.pos.y}`);
      const queueBefore = state.queue.join(',');

      if (!needsTile(def)) {
        const pilesBefore = pileSignature(state);
        const result = applyCard(state, 'u-apprentice', def, 1, null);
        expect(result.ok).toBe(true);
        // 无目标牌至少要有位移、时序或牌堆变化，否则就是空牌
        const changedSomething
          = result.move !== undefined || result.shifted > 0 || pileSignature(state) !== pilesBefore;
        expect(changedSomething).toBe(true);
        return;
      }

      // 纯机动牌要空位：把学徒挪到左上角空地，否则被四面围住时本来就无路可走
      if (def.effect.kind === 'selfmove') {
        const mover = findUnit(state, 'u-apprentice');
        if (mover) mover.pos = vec(0, 0);
      }

      const tiles = cardTiles(state, 'u-apprentice', def);
      expect(tiles.size).toBeGreaterThan(0);
      const first = [...tiles][0];
      expect(first).toBeDefined();
      if (!first) return;
      const [xText, yText] = first.split(',');
      const target = vec(Number(xText), Number(yText));

      const result = applyCard(state, 'u-apprentice', def, 1, target);
      expect(result.ok).toBe(true);

      const after = state.units.map((unit) => `${unit.id}:${unit.hp}:${unit.pos.x},${unit.pos.y}`);
      const anythingChanged =
        result.damage > 0 ||
        result.heal > 0 ||
        result.pushed > 0 ||
        result.shifted > 0 ||
        result.move !== undefined ||
        before.join('|') !== after.join('|') ||
        queueBefore !== state.queue.join(',');
      expect(anythingChanged).toBe(true);
    });
  }

  it('升级版同样能打出（数值更高，不会因为倍率算出 0）', () => {
    for (const [id, def] of entries) {
      const state = crowdedBoard();
      if (!needsTile(def)) {
        const result = applyCard(state, 'u-apprentice', def, 2, null);
        expect(result.ok, `${id} 二级打不出来`).toBe(true);
        continue;
      }
      const tiles = cardTiles(state, 'u-apprentice', def);
      const first = [...tiles][0];
      if (!first) continue;
      const [xText, yText] = first.split(',');
      const result = applyCard(state, 'u-apprentice', def, 2, vec(Number(xText), Number(yText)));
      expect(result.ok, `${id} 二级打不出来`).toBe(true);
    }
  });
});
