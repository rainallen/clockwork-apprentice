import { describe, expect, it } from 'vitest';
import { applyCard } from '../src/battle/cards';
import { CARDS } from '../src/battle/blueprints';
import { createInitialBattle, findUnit } from '../src/battle/battleState';
import { scaleEffect } from '../src/core/cards';
import { vec } from '../src/core/grid';
import type { CardInstance } from '../src/core/cards';

/** 造一场「学徒贴脸锈蚀虫乙」的局，seed 固定保证可复现。 */
function battleWithDiscard(discardCount: number) {
  const state = createInitialBattle();
  state.seed = 1;
  const mite = findUnit(state, 'e-rustmite-b');
  const apprentice = findUnit(state, 'u-apprentice');
  if (!mite || !apprentice?.cards) throw new Error('测试局没生成');
  mite.pos = vec(2, 2); // 学徒 (1,2) 的邻居

  const junk: CardInstance[] = [];
  for (let i = 0; i < discardCount; i += 1) junk.push({ id: 'wrench-strike', level: 1 });
  apprentice.cards.discard = junk;
  return { state, mite, apprentice };
}

describe('弃牌触发：废料重铸', () => {
  it('伤害 = base + perCard × 当前弃牌堆张数（打出瞬间计算）', () => {
    const def = CARDS['scrap-recast'];
    if (!def) throw new Error('卡表里没有 scrap-recast');

    const noDiscard = battleWithDiscard(0);
    const result0 = applyCard(noDiscard.state, 'u-apprentice', def, 1, vec(2, 2));
    expect(result0.ok).toBe(true);
    expect(result0.damage).toBe(3);

    // 弃牌堆 5 张 → 3 + 5 = 8。新开一局保证弃牌堆独立
    const withDiscard = battleWithDiscard(5);
    const result5 = applyCard(withDiscard.state, 'u-apprentice', def, 1, vec(2, 2));
    expect(result5.ok).toBe(true);
    expect(result5.damage).toBe(8);
  });

  it('升级只放大基础值：3 → 5，perCard 曲线不变（与 upgradedDesc 一致）', () => {
    const def = CARDS['scrap-recast'];
    if (!def) throw new Error('卡表里没有 scrap-recast');

    const upgraded = scaleEffect(def.effect, 2);
    expect(upgraded).toEqual({ kind: 'scrapDamage', base: 5, perCard: 1, range: 1, push: 0 });

    const run = battleWithDiscard(4);
    const result = applyCard(run.state, 'u-apprentice', def, 2, vec(2, 2));
    expect(result.ok).toBe(true);
    expect(result.damage).toBe(9); // 5 + 4
  });
});

describe('回收利用', () => {
  it('把弃牌堆整堆洗回牌库，弃牌堆清空，shuffleTick +1', () => {
    const def = CARDS['salvage'];
    if (!def) throw new Error('卡表里没有 salvage');

    const run = battleWithDiscard(3);
    const deckBefore = run.apprentice.cards!.deck.length;
    const tickBefore = run.state.shuffleTick;

    const result = applyCard(run.state, 'u-apprentice', def, 1, null);
    expect(result.ok).toBe(true);
    expect(run.apprentice.cards!.deck.length).toBe(deckBefore + 3);
    expect(run.apprentice.cards!.discard).toHaveLength(0);
    expect(run.state.shuffleTick).toBe(tickBefore + 1);
  });

  it('同 seed 同 tick 重放，洗回后的牌库顺序一致（读档可复现）', () => {
    const def = CARDS['salvage'];
    if (!def) throw new Error('卡表里没有 salvage');

    const a = battleWithDiscard(4);
    const b = battleWithDiscard(4);
    applyCard(a.state, 'u-apprentice', def, 1, null);
    applyCard(b.state, 'u-apprentice', def, 1, null);
    expect(JSON.stringify(a.apprentice.cards!.deck)).toBe(JSON.stringify(b.apprentice.cards!.deck));
  });

  it('弃牌堆为空时安静生效（不洗牌不涨 tick 之外的状态）', () => {
    const def = CARDS['salvage'];
    if (!def) throw new Error('卡表里没有 salvage');

    const run = battleWithDiscard(0);
    const deckBefore = run.apprentice.cards!.deck.length;
    const result = applyCard(run.state, 'u-apprentice', def, 1, null);
    expect(result.ok).toBe(true);
    expect(run.apprentice.cards!.deck.length).toBe(deckBefore);
    expect(run.apprentice.cards!.discard).toHaveLength(0);
    expect(run.state.shuffleTick).toBe(0); // 没洗就没有 tick
  });

  it('新卡随蓝图进卡池：回收利用在学徒起步牌库，废料重铸在齿轮崽起步牌库', () => {
    const apprentice = CARDS['salvage'];
    const gearling = CARDS['scrap-recast'];
    expect(apprentice).toBeDefined();
    expect(gearling).toBeDefined();
    // 起步牌库里有它们（卡池规则：牌随蓝图走）
    expect(createInitialBattle().units.find((u) => u.id === 'u-apprentice')?.cards?.deck.some((c) => c.id === 'salvage')).toBe(true);
    expect(createInitialBattle().units.find((u) => u.id === 'u-gearling')?.cards?.deck.some((c) => c.id === 'scrap-recast')).toBe(true);
  });
});
