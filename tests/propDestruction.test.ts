import { describe, expect, it } from 'vitest';
import { CARDS } from '../src/battle/blueprints';
import { createInitialBattle, findUnit } from '../src/battle/battleState';
import { applyCard, cardTiles } from '../src/battle/cards';
import { buildTerrain } from '../src/battle/terrainState';
import { TERRAINS, type TerrainTemplate } from '../src/battle/terrain';
import type { CardDef } from '../src/core/cards';
import { vec } from '../src/core/grid';

/**
 * M4 设计文档承诺的拆场景途径①：「可破坏物件被直接选为目标攻击」。
 * 试玩实测发现该途径从未实装（目标格只收单位）——物件只能靠把敌人推进去
 * 才掉血，实战等于破坏不了。这里的测试把途径①钉死。
 */

function cardOf(id: string): CardDef {
  const def = CARDS[id];
  if (!def) throw new Error(`卡表里没有 ${id}`);
  return def;
}

function terrainOf(id: string): TerrainTemplate {
  const template = TERRAINS[id];
  if (!template) throw new Error(`缺少地形模板 ${id}`);
  return template;
}

/** 堆料场 + 学徒站 (3,3)：上方 (3,2) 是木箱，(4,1) 木箱距 3。僚机挪到角落清场。 */
function scrapBattle() {
  const state = createInitialBattle();
  state.terrain = buildTerrain(terrainOf('scrap-yard'));
  const apprentice = findUnit(state, 'u-apprentice');
  if (!apprentice) throw new Error('没有学徒');
  apprentice.pos = vec(3, 3);
  // 齿轮崽默认出生在 (2,3)——本测试要用那一格放物件，先把它挪开
  const gearling = findUnit(state, 'u-gearling');
  if (gearling) gearling.pos = vec(0, 5);
  return state;
}

function propAt2(state: ReturnType<typeof createInitialBattle>, x: number, y: number) {
  const terrain = state.terrain;
  if (!terrain) throw new Error('没有地形');
  return terrain.props.find((prop) => prop.x === x && prop.y === y);
}

describe('途径①：伤害牌直接砸可破坏物件', () => {
  it('cardTiles 把射程内的物件格列为合法目标，射程外不列', () => {
    const state = scrapBattle();
    const tiles = cardTiles(state, 'u-apprentice', cardOf('wrench-strike'));
    // 学徒 (3,3)：上方木箱 (3,2) 相邻在目标里；(4,1) 木箱距离 3，超出射程 1
    expect(tiles.has('3,2')).toBe(true);
    expect(tiles.has('4,1')).toBe(false);
  });

  it('扳手击直接砸相邻木箱：摧毁进瓦砾、伤害按实际削血报', () => {
    const state = scrapBattle();
    expect(propAt2(state, 3, 2)?.hp).toBe(2);

    const result = applyCard(state, 'u-apprentice', cardOf('wrench-strike'), 1, vec(3, 2));
    expect(result.ok).toBe(true);
    expect(result.damage).toBe(2); // 8 点伤害对 2 血木箱，实际削掉 2
    expect(result.propDestroyed).toBe(true);
    expect(propAt2(state, 3, 2)).toBeUndefined();
    expect(state.terrain?.rubble).toContain('3,2');
  });

  it('蒸汽阀 4 血扛得住弱击：3 点伤害第一段剩 1，补一刀才塌', () => {
    const state = scrapBattle();
    const terrain = state.terrain;
    if (!terrain) throw new Error('没有地形');
    // (2,3) 在堆料场里是空地板：放一个蒸汽阀在学徒左边（避开 (3,2) 已有的木箱）
    terrain.props.push({ id: 'test-valve', x: 2, y: 3, kind: 'valve', hp: 4, maxHp: 4 });

    const first = applyCard(state, 'u-apprentice', cardOf('scrap-recast'), 1, vec(2, 3));
    expect(first.ok).toBe(true);
    expect(first.damage).toBe(3);
    expect(first.propDestroyed).toBe(false);
    expect(propAt2(state, 2, 3)?.hp).toBe(1);

    const second = applyCard(state, 'u-apprentice', cardOf('scrap-recast'), 1, vec(2, 3));
    expect(second.ok).toBe(true);
    expect(second.damage).toBe(1);
    expect(second.propDestroyed).toBe(true);
    expect(propAt2(state, 2, 3)).toBeUndefined();
    expect(state.terrain?.rubble).toContain('2,3');
  });

  it('滑步突进可以冲着相邻物件去：砸塌它', () => {
    const state = scrapBattle();
    const result = applyCard(state, 'u-apprentice', cardOf('slide-strike'), 1, vec(3, 2));
    expect(result.ok).toBe(true);
    expect(result.propDestroyed).toBe(true);
    expect(propAt2(state, 3, 2)).toBeUndefined();
  });

  it('卡齿（delay）不把物件当时序目标', () => {
    const state = scrapBattle();
    const tiles = cardTiles(state, 'u-apprentice', cardOf('grit-slip'));
    // (3,2) 木箱虽然相邻且在射程 3 内，但 delay 只对敌人时序生效
    expect(tiles.has('3,2')).toBe(false);
  });
});
