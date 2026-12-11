import { describe, expect, it } from 'vitest';
import { BOARD_H, BOARD_W } from '../src/core/grid';
import {
  PROP_HP,
  TERRAINS,
  blocksMovement,
  enemySpawnRows,
  pickTerrainFor,
  propSpawnsOf,
  tilesOf,
} from '../src/battle/terrain';
import type { TerrainTemplate, TileKind } from '../src/battle/terrain';
import type { NodeKind } from '../src/run/types';

/** 5 张模板 id 是固定契约，装配方直接按 id 指定。 */
const TERRAIN_IDS = ['yard', 'boiler-room', 'pipe-rows', 'scrap-yard', 'arena'] as const;

/** layout 允许的字符集合。 */
const ALLOWED_CHARS = new Set(['.', '#', 'c', 'p', 'v']);

/** 物件字符。 */
const PROP_CHARS = new Set(['c', 'p', 'v']);

const NODE_KINDS: readonly NodeKind[] = ['battle', 'event', 'shop', 'craftsman'];

function terrainOf(id: string): TerrainTemplate {
  const template = TERRAINS[id];
  if (!template) throw new Error(`缺少地形模板：${id}`);
  return template;
}

/** 模板里的物件字符坐标（"x,y"）。 */
function propCoords(template: TerrainTemplate): string[] {
  const coords: string[] = [];
  template.layout.forEach((row, y) => {
    Array.from(row).forEach((char, x) => {
      if (PROP_CHARS.has(char)) coords.push(`${x},${y}`);
    });
  });
  return coords;
}

/** 模板里某个字符出现的次数。 */
function countChar(template: TerrainTemplate, char: string): number {
  let count = 0;
  for (const row of template.layout) {
    count += Array.from(row).filter((candidate) => candidate === char).length;
  }
  return count;
}

/** 期望的格子种类（测试侧独立实现，不复用被测逻辑）。 */
function expectedTile(char: string): TileKind {
  if (char === '#') return 'wall';
  if (PROP_CHARS.has(char)) return 'prop';
  return 'floor';
}

describe('terrain 模板', () => {
  it('5 张模板都存在，id 与 name 都填了', () => {
    expect(Object.keys(TERRAINS).sort()).toEqual([...TERRAIN_IDS].sort());
    for (const id of TERRAIN_IDS) {
      const template = terrainOf(id);
      expect(template.id).toBe(id);
      expect(template.name.length).toBeGreaterThan(0);
    }
  });

  it('每张 layout 恰好 6 行、每行 8 字符、字符都在允许集合内', () => {
    for (const id of TERRAIN_IDS) {
      const template = terrainOf(id);
      expect(template.layout).toHaveLength(BOARD_H);
      for (const row of template.layout) {
        expect(row).toHaveLength(BOARD_W);
        for (const char of Array.from(row)) {
          expect(ALLOWED_CHARS.has(char)).toBe(true);
        }
      }
    }
  });

  it('我方出生区（x 0..2）不得出现墙', () => {
    for (const id of TERRAIN_IDS) {
      const template = terrainOf(id);
      template.layout.forEach((row, y) => {
        const allyZone = Array.from(row).slice(0, 3);
        expect(allyZone.includes('#'), `${id} 第 ${y} 行我方出生区有墙`).toBe(false);
      });
    }
  });

  it('敌方出生区（x 6..7）不得出现墙或物件', () => {
    for (const id of TERRAIN_IDS) {
      const template = terrainOf(id);
      template.layout.forEach((row, y) => {
        for (const char of Array.from(row).slice(6)) {
          expect(char === '#', `${id} 第 ${y} 行敌方出生区有墙`).toBe(false);
          expect(PROP_CHARS.has(char), `${id} 第 ${y} 行敌方出生区有物件`).toBe(false);
        }
      });
    }
  });

  it('yard 几乎无遮挡（物件 ≤ 1）', () => {
    expect(propCoords(terrainOf('yard')).length).toBeLessThanOrEqual(1);
  });

  it('boiler-room 中央两台蒸汽阀 + 少量墙', () => {
    const template = terrainOf('boiler-room');
    const valves = propSpawnsOf(template).filter((spawn) => spawn.kind === 'valve');
    expect(valves).toHaveLength(2);
    // 两台阀门都在中央两列（x 3..4），并排在通路中间。
    for (const valve of valves) expect([3, 4]).toContain(valve.x);
    const walls = countChar(template, '#');
    expect(walls).toBeGreaterThan(0);
    expect(walls).toBeLessThanOrEqual(3);
  });

  it('pipe-rows 是墙交错 + 1~2 个物件', () => {
    const template = terrainOf('pipe-rows');
    expect(countChar(template, '#')).toBeGreaterThanOrEqual(3);
    const props = propCoords(template).length;
    expect(props).toBeGreaterThanOrEqual(1);
    expect(props).toBeLessThanOrEqual(2);
  });

  it('scrap-yard 的木箱数量在 5~8 之间', () => {
    const crates = countChar(terrainOf('scrap-yard'), 'c');
    expect(crates).toBeGreaterThanOrEqual(5);
    expect(crates).toBeLessThanOrEqual(8);
  });

  it('arena 的物件数 ≥ 4 且中央开阔', () => {
    const template = terrainOf('arena');
    expect(propCoords(template).length).toBeGreaterThanOrEqual(4);
    // 中央区（x 3..4, y 2..3）必须是平地。
    const tiles = tilesOf(template);
    for (let y = 2; y <= 3; y += 1) {
      for (let x = 3; x <= 4; x += 1) {
        expect(tiles[y]?.[x]).toBe('floor');
      }
    }
  });
});

describe('tilesOf / propSpawnsOf', () => {
  it('tilesOf 返回 6×8 且每个字符都对应正确种类', () => {
    for (const id of TERRAIN_IDS) {
      const template = terrainOf(id);
      const tiles = tilesOf(template);
      expect(tiles).toHaveLength(BOARD_H);
      template.layout.forEach((row, y) => {
        const tileRow = tiles[y] ?? [];
        expect(tileRow).toHaveLength(BOARD_W);
        Array.from(row).forEach((char, x) => {
          expect(tileRow[x]).toBe(expectedTile(char));
        });
      });
    }
  });

  it('propSpawnsOf 的坐标在盘内，且与 layout 里的物件字符一一对应', () => {
    for (const id of TERRAIN_IDS) {
      const template = terrainOf(id);
      const spawns = propSpawnsOf(template);
      expect(spawns).toHaveLength(propCoords(template).length);
      for (const spawn of spawns) {
        expect(spawn.x).toBeGreaterThanOrEqual(0);
        expect(spawn.x).toBeLessThan(BOARD_W);
        expect(spawn.y).toBeGreaterThanOrEqual(0);
        expect(spawn.y).toBeLessThan(BOARD_H);
        expect(spawn.hp).toBe(PROP_HP[spawn.kind]);
      }
      const spawnCoords = spawns.map((spawn) => `${spawn.x},${spawn.y}`).sort();
      expect(spawnCoords).toEqual(propCoords(template).sort());
    }
  });

  it('propSpawnsOf 的物件种类与布局字符一致', () => {
    const kindChar: Record<string, string> = { crate: 'c', pipe: 'p', valve: 'v' };
    for (const id of TERRAIN_IDS) {
      const template = terrainOf(id);
      for (const spawn of propSpawnsOf(template)) {
        const row = template.layout[spawn.y] ?? '';
        const char = Array.from(row)[spawn.x];
        expect(char).toBe(kindChar[spawn.kind]);
      }
    }
  });
});

describe('PROP_HP', () => {
  it('三个值都 > 0，且 crate < pipe < valve', () => {
    expect(PROP_HP.crate).toBeGreaterThan(0);
    expect(PROP_HP.pipe).toBeGreaterThan(0);
    expect(PROP_HP.valve).toBeGreaterThan(0);
    expect(PROP_HP.crate).toBeLessThan(PROP_HP.pipe);
    expect(PROP_HP.pipe).toBeLessThan(PROP_HP.valve);
  });
});

describe('blocksMovement', () => {
  it('floor 不挡，wall / prop 挡', () => {
    expect(blocksMovement('floor')).toBe(false);
    expect(blocksMovement('wall')).toBe(true);
    expect(blocksMovement('prop')).toBe(true);
  });
});

describe('pickTerrainFor', () => {
  const input = {
    nodeKind: 'battle' as NodeKind,
    layer: 1,
    layerCount: 6,
    nodeId: 'n1-2',
    seed: 12345,
  };

  it('同入参两次结果相同（确定性，不用 Math.random）', () => {
    expect(pickTerrainFor(input)).toBe(pickTerrainFor(input));
    expect(pickTerrainFor(input).id).toBe(pickTerrainFor(input).id);
    // 翻来覆去算几十次也不会飘。
    for (let round = 0; round < 20; round += 1) {
      expect(pickTerrainFor(input).id).toBe(pickTerrainFor(input).id);
    }
  });

  it('终点层恒为 arena', () => {
    for (const nodeKind of NODE_KINDS) {
      for (const seed of [0, 1, 7, 2024, -99]) {
        const node = pickTerrainFor({ nodeKind, layer: 5, layerCount: 6, nodeId: `n-${seed}`, seed });
        expect(node.id).toBe('arena');
      }
    }
    // 单层图：layer 0 就是终点层。
    expect(pickTerrainFor({ ...input, layer: 0, layerCount: 1 }).id).toBe('arena');
  });

  it('非终点层不会返回 arena', () => {
    for (const nodeKind of NODE_KINDS) {
      for (let layerCount = 2; layerCount <= 7; layerCount += 1) {
        for (let layer = 0; layer < layerCount - 1; layer += 1) {
          for (const seed of [0, 3, 99, 777]) {
            const node = pickTerrainFor({ nodeKind, layer, layerCount, nodeId: `n${layer}-${seed}`, seed });
            expect(node.id).not.toBe('arena');
          }
        }
      }
    }
  });

  it('非终点层只会从 4 张常规图里出（含 late-battle 的 scrap-yard）', () => {
    const allowed = new Set(['yard', 'boiler-room', 'pipe-rows', 'scrap-yard']);
    for (const nodeKind of NODE_KINDS) {
      for (const seed of [1, 2, 3, 42]) {
        for (let layer = 0; layer < 4; layer += 1) {
          const node = pickTerrainFor({ nodeKind, layer, layerCount: 6, nodeId: `n-${layer}-${seed}`, seed });
          expect(allowed.has(node.id)).toBe(true);
          expect(TERRAINS[node.id]).toBeDefined();
        }
      }
    }
  });

  it('早期节点不会出 scrap-yard（只留给晚期精英战）', () => {
    for (const nodeKind of NODE_KINDS) {
      for (const seed of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]) {
        const node = pickTerrainFor({ nodeKind, layer: 0, layerCount: 6, nodeId: `early-${seed}`, seed });
        expect(node.id).not.toBe('scrap-yard');
      }
    }
  });

  it('晚期战斗节点在足够多的样本里两种结果都出现（50% 分叉真的存在）', () => {
    const ids = new Set<string>();
    for (let seed = 0; seed < 40; seed += 1) {
      const node = pickTerrainFor({ nodeKind: 'battle', layer: 3, layerCount: 6, nodeId: `elite-${seed}`, seed });
      ids.add(node.id);
    }
    expect(ids.has('scrap-yard')).toBe(true);
    expect(ids.size).toBeGreaterThan(1);
  });
});

describe('enemySpawnRows', () => {
  it('返回的行都能容纳敌人：第 7 列在每张图里都是平地', () => {
    const rows = enemySpawnRows();
    expect(rows.length).toBeGreaterThan(0);
    for (const y of rows) {
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThan(BOARD_H);
      for (const id of TERRAIN_IDS) {
        const kind = tilesOf(terrainOf(id))[y]?.[BOARD_W - 1];
        expect(kind).toBe('floor');
      }
    }
  });

  it('当前所有模板的敌方出生列都干净，所以 6 行全可用', () => {
    expect(enemySpawnRows()).toEqual([0, 1, 2, 3, 4, 5]);
  });
});
