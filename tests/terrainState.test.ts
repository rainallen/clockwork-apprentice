import { describe, expect, it } from 'vitest';
import { createInitialBattle, findUnit } from '../src/battle/battleState';
import { applySkill } from '../src/battle/skills';
import { applyCard } from '../src/battle/cards';
import { CARDS } from '../src/battle/blueprints';
import { reachableTiles } from '../src/battle/movement';
import { TERRAINS } from '../src/battle/terrain';
import {
  blocksTile,
  buildTerrain,
  damageProp,
  propAt,
  terrainOccupiedTiles,
  wallAt,
} from '../src/battle/terrainState';
import { deserializeBattle, serializeBattle } from '../src/save/save';
import { vec } from '../src/core/grid';
import type { BattleTerrain, BattleState } from '../src/core/types';

/** 造一张只有我们需要的内容的地形，避免被模板细节绑住断言。 */
function customTerrain(): BattleTerrain {
  return {
    id: 'test',
    walls: ['4,2'],
    props: [{ id: 'p0', x: 3, y: 2, kind: 'crate', hp: 2, maxHp: 2 }],
    rubble: [],
  };
}

function stateWithTerrain(terrain?: BattleTerrain): BattleState {
  const state = createInitialBattle();
  state.terrain = terrain;
  return state;
}

describe('地形状态', () => {
  it('从模板生成地形：墙/物件数量与模板一致，瓦砾为空', () => {
    const template = TERRAINS['boiler-room'];
    expect(template).toBeDefined();
    if (!template) return;

    const terrain = buildTerrain(template);
    expect(terrain.id).toBe('boiler-room');
    expect(terrain.rubble).toHaveLength(0);
    expect(terrain.walls.length).toBeGreaterThan(0);
    expect(terrain.props.length).toBeGreaterThan(0);
    for (const prop of terrain.props) {
      expect(prop.hp).toBe(prop.maxHp);
      expect(prop.maxHp).toBeGreaterThan(0);
    }
  });

  it('墙与未破坏物件挡路；摧毁后同一格立刻可通行并记为瓦砾', () => {
    const terrain = customTerrain();
    expect(blocksTile(terrain, 3, 2)).toBe(true);
    expect(blocksTile(terrain, 4, 2)).toBe(true);
    expect(blocksTile(terrain, 0, 0)).toBe(false);

    const prop = propAt(terrain, 3, 2);
    expect(prop).toBeDefined();
    if (!prop) return;

    const hit = damageProp(terrain, prop.id, 1);
    expect(hit.destroyed).toBe(false);
    expect(propAt(terrain, 3, 2)?.hp).toBe(1);

    const finish = damageProp(terrain, prop.id, 5);
    expect(finish.destroyed).toBe(true);
    expect(propAt(terrain, 3, 2)).toBeUndefined();
    expect(blocksTile(terrain, 3, 2)).toBe(false); // 瓦砾可走
    expect(terrain.rubble).toContain('3,2');
  });

  it('terrainOccupiedTiles 汇总墙与物件，不含瓦砾', () => {
    const terrain = customTerrain();
    expect(terrainOccupiedTiles(terrain).has('4,2')).toBe(true);
    expect(terrainOccupiedTiles(terrain).has('3,2')).toBe(true);

    const prop = propAt(terrain, 3, 2);
    if (prop) damageProp(terrain, prop.id, 9);
    expect(terrainOccupiedTiles(terrain).has('3,2')).toBe(false);
  });

  it('可达格绕开地形：被墙围住的单位走不出去', () => {
    const state = stateWithTerrain({
      id: 'walls',
      walls: ['3,2', '2,3', '3,4', '2,2', '2,4'],
      props: [],
      rubble: [],
    });
    const apprentice = findUnit(state, 'u-apprentice');
    expect(apprentice).toBeDefined();
    if (!apprentice) return;
    apprentice.pos = vec(2, 3);

    const reachable = reachableTiles(state, 'u-apprentice');
    expect(reachable.has('2,2')).toBe(false);
    expect(reachable.has('3,2')).toBe(false);
    expect(reachable.has('2,4')).toBe(false);
  });

  it('推撞撞上物件：物件掉血、单位停在原地', () => {
    const state = stateWithTerrain(customTerrain());
    // 锅炉壳带「锅炉撞击（推开一格）」，是现有唯一会推人的技能持有者
    const attacker = findUnit(state, 'e-boiler');
    const victim = findUnit(state, 'u-apprentice');
    expect(attacker).toBeDefined();
    expect(victim).toBeDefined();
    if (!attacker || !victim) return;

    attacker.pos = vec(1, 2);
    victim.pos = vec(2, 2); // 东边 (3,2) 是木箱

    const result = applySkill(state, 'e-boiler', 'ram', 'u-apprentice');
    expect(result.ok).toBe(true);
    expect(result.pushed).toBe(0); // 推在箱子上，人没动
    expect(victim.pos).toEqual(vec(2, 2));
    expect(propAt(state.terrain, 3, 2)).toBeUndefined(); // 2 点冲击正好打爆 2HP 木箱
  });

  it('卡牌的推撞同样拆箱子', () => {
    const state = stateWithTerrain(customTerrain());
    const def = CARDS['steam-shove'];
    expect(def).toBeDefined();
    if (!def) return;

    const attacker = findUnit(state, 'u-apprentice');
    const victim = findUnit(state, 'e-rustmite-a');
    if (!attacker || !victim) return;
    attacker.pos = vec(1, 2);
    victim.pos = vec(2, 2);

    const result = applyCard(state, 'u-apprentice', def, 1, vec(2, 2));
    expect(result.ok).toBe(true);
    expect(wallAt(state.terrain, 4, 2)).toBe(true); // 墙还在
    expect(propAt(state.terrain, 3, 2)).toBeUndefined();
    expect(state.terrain?.rubble).toContain('3,2');
  });

  it('地形能存进战斗存档并读回来（含瓦砾与物件血量）', () => {
    const state = stateWithTerrain(customTerrain());
    const prop = state.terrain ? propAt(state.terrain, 3, 2) : undefined;
    if (prop && state.terrain) damageProp(state.terrain, prop.id, 1);

    const restored = deserializeBattle(serializeBattle(state));
    expect(restored).not.toBeNull();
    expect(restored?.terrain?.id).toBe('test');
    expect(restored?.terrain?.walls).toContain('4,2');
    expect(propAt(restored?.terrain, 3, 2)?.hp).toBe(1);
  });

  it('地形坏档（物件越界/血量超上限/类型非法）一律拒绝', () => {
    const state = stateWithTerrain(customTerrain());
    const base = JSON.parse(serializeBattle(state)) as { terrain: Record<string, unknown> };

    const outOfBounds = structuredClone(base);
    const props = outOfBounds.terrain.props as Array<Record<string, unknown>>;
    if (props[0]) props[0].x = 99;
    expect(deserializeBattle(JSON.stringify(outOfBounds))).toBeNull();

    const badHp = structuredClone(base);
    const props2 = badHp.terrain.props as Array<Record<string, unknown>>;
    if (props2[0]) props2[0].hp = 99;
    expect(deserializeBattle(JSON.stringify(badHp))).toBeNull();

    const badKind = structuredClone(base);
    const props3 = badKind.terrain.props as Array<Record<string, unknown>>;
    if (props3[0]) props3[0].kind = 'table';
    expect(deserializeBattle(JSON.stringify(badKind))).toBeNull();

    const badWall = structuredClone(base);
    (badWall.terrain.walls as string[])[0] = '99,0';
    expect(deserializeBattle(JSON.stringify(badWall))).toBeNull();
  });
});
