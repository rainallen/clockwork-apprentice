/**
 * M4：地形与可破坏场景。
 *
 * 一张地形 = 6 行 × 8 列字符画（见 TerrainTemplate.layout）：
 * '.' 平地  '#' 墙（永久障碍）  'c' 木箱  'p' 铜管  'v' 蒸汽阀。
 *
 * 本文件只有纯数据和纯函数：不 import 战斗状态、不碰 DOM、**不用 Math.random**，
 * 保证同入参恒定同结果（可复现、可存档回放）。
 * 格子几何（BOARD_W/BOARD_H）只从 core/grid 读，本轮不改盘尺寸。
 */
import { BOARD_H, BOARD_W } from '../core/grid';
import type { NodeKind } from '../run/types';

/** 格子种类。prop = 可破坏物件（未破坏时不可通行）。 */
export type TileKind = 'floor' | 'wall' | 'prop';

/** 物件种类：木箱 / 铜管 / 蒸汽阀。 */
export type PropKind = 'crate' | 'pipe' | 'valve';

/** 一张地形布局：layout 是 6 行 × 8 列的字符画。 */
export interface TerrainTemplate {
  id: string;
  name: string;
  /**
   * 6 行，每行 8 个字符：
   * '.' 平地  '#' 墙（永久障碍）  'c' 木箱  'p' 铜管  'v' 蒸汽阀
   */
  layout: string[];
}

/** 每个物件种类的初始 HP（木箱最脆、蒸汽阀最硬）。 */
export const PROP_HP: Record<PropKind, number> = {
  crate: 2,
  pipe: 3,
  valve: 4,
};

/** 物件的显示名（结算日志与提示用）。 */
export const PROP_NAMES: Record<PropKind, string> = {
  crate: '木箱',
  pipe: '铜管',
  valve: '蒸汽阀',
};

/** 敌方出生列（x = BOARD_W - 1 = 7）：每张图都必须空且可通行。 */
const ENEMY_SPAWN_COL = BOARD_W - 1;

/** 物件字符 → 物件种类；非物件字符返回 undefined。 */
function propKindOf(char: string): PropKind | undefined {
  switch (char) {
    case 'c':
      return 'crate';
    case 'p':
      return 'pipe';
    case 'v':
      return 'valve';
    default:
      return undefined;
  }
}

/** 空地：几乎无遮挡，只有一只木箱当掩体（物件 ≤ 1）。 */
const YARD: TerrainTemplate = {
  id: 'yard',
  name: '空地',
  layout: [
    '........',
    '........',
    '....c...',
    '........',
    '........',
    '........',
  ],
};

/** 锅炉房：中央（x 3..4）两台蒸汽阀堵住通路，打爆后开出中间走廊。 */
const BOILER_ROOM: TerrainTemplate = {
  id: 'boiler-room',
  name: '锅炉房',
  layout: [
    '........',
    '....#...',
    '...vv...',
    '........',
    '...#....',
    '........',
  ],
};

/** 管道林：'#' 交错成上/中/下三条走廊，两个铜管当掩体。 */
const PIPE_ROWS: TerrainTemplate = {
  id: 'pipe-rows',
  name: '管道林',
  layout: [
    '........',
    '...#p...',
    '....p#..',
    '........',
    '...#.#..',
    '........',
  ],
};

/** 堆料场：满地木箱（6 个），推撞拆箱是这张图的玩法。 */
const SCRAP_YARD: TerrainTemplate = {
  id: 'scrap-yard',
  name: '堆料场',
  layout: [
    '........',
    '....c...',
    '...cc...',
    '........',
    '...c.c..',
    '....c...',
  ],
};

/** 终局竞技场：四边（x=2 / x=5 上下两排）立 4 根蒸汽阀与铜管支柱，中央开阔。 */
const ARENA: TerrainTemplate = {
  id: 'arena',
  name: '终局竞技场',
  layout: [
    '..v..p..',
    '........',
    '........',
    '........',
    '........',
    '..p..v..',
  ],
};

/** 全部地形模板，键就是 id。 */
export const TERRAINS: Record<string, TerrainTemplate> = {
  yard: YARD,
  'boiler-room': BOILER_ROOM,
  'pipe-rows': PIPE_ROWS,
  'scrap-yard': SCRAP_YARD,
  arena: ARENA,
};

/** 非终点的常规地图池（按哈希三选一）。 */
const BASE_TERRAINS: readonly TerrainTemplate[] = [YARD, BOILER_ROOM, PIPE_ROWS];

/** 解析成按行的格子种类矩阵（prop 也返回 'prop'）。 */
export function tilesOf(template: TerrainTemplate): TileKind[][] {
  return template.layout.map((row) => Array.from(row, kindOfChar));
}

/** 单字符 → 格子种类；'.' 与意外字符都当平地，坏模板不该炸掉整场战斗。 */
function kindOfChar(char: string): TileKind {
  if (char === '#') return 'wall';
  if (propKindOf(char) !== undefined) return 'prop';
  return 'floor';
}

/** 解析出所有物件的初始位置与种类（坐标是格坐标）。 */
export function propSpawnsOf(template: TerrainTemplate): Array<{ x: number; y: number; kind: PropKind; hp: number }> {
  const spawns: Array<{ x: number; y: number; kind: PropKind; hp: number }> = [];
  template.layout.forEach((row, y) => {
    Array.from(row).forEach((char, x) => {
      const kind = propKindOf(char);
      if (kind === undefined) return;
      spawns.push({ x, y, kind, hp: PROP_HP[kind] });
    });
  });
  return spawns;
}

/** 该格子是否阻挡移动（wall 与未破坏的 prop 都挡；floor 不挡）。 */
export function blocksMovement(kind: TileKind): boolean {
  return kind !== 'floor';
}

/** nodeId 的字符和：只用来和 seed 混哈希，不参与别的规则。 */
function charSum(text: string): number {
  let sum = 0;
  for (let index = 0; index < text.length; index += 1) {
    sum += text.charCodeAt(index);
  }
  return sum;
}

/**
 * 确定性哈希：(seed + nodeId 字符和) 过一遍 32 位位混合。
 * 纯整数运算，跨平台/跨会话稳定；同入参恒定同结果。
 */
function pickHash(seed: number, nodeId: string): number {
  let hash = (Math.trunc(seed) + charSum(nodeId)) >>> 0;
  hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b);
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
  return (hash ^ (hash >>> 16)) >>> 0;
}

/**
 * 按节点信息选地形：可复现，同入参恒定同结果。
 *
 * 规则：
 * - 终点层（layer === layerCount - 1）→ arena；
 * - 否则用 seed + nodeId 字符和的确定性哈希在 yard / boiler-room / pipe-rows 里取一张；
 * - 战斗节点且层数偏后（layer >= layerCount - 3）时，另用一组哈希比特给 50% 概率改取
 *   scrap-yard（精英战用；装配方之后会显式指定地形）。
 */
export function pickTerrainFor(input: {
  nodeKind: NodeKind;
  layer: number;
  layerCount: number;
  nodeId: string;
  seed: number;
}): TerrainTemplate {
  const { nodeKind, layer, layerCount, nodeId, seed } = input;

  // 终点层固定竞技场（与节点类型无关）。
  if (layerCount > 0 && layer === layerCount - 1) return ARENA;

  const hash = pickHash(seed, nodeId);

  // 晚期精英战：用另一套盐值算哈希，避免和下面的三选一共用同一段比特。
  if (nodeKind === 'battle' && layer >= layerCount - 3) {
    const eliteRoll = pickHash(seed ^ 0x5f356495, nodeId);
    if ((eliteRoll & 1) === 0) return SCRAP_YARD;
  }

  const picked = BASE_TERRAINS[hash % BASE_TERRAINS.length];
  // BASE_TERRAINS 非空且下标取模，这里不可能为空；仅为让类型收窄（noUncheckedIndexedAccess）。
  return picked ?? YARD;
}

/**
 * 第 7 列（x = BOARD_W - 1）是敌方出生列：返回这一列在**所有模板**里都是空地板的行号。
 * 供测试与装配断言「敌方能在这些行落位」。
 */
export function enemySpawnRows(): number[] {
  const templates = Object.values(TERRAINS);
  const rows: number[] = [];
  for (let y = 0; y < BOARD_H; y += 1) {
    const cleanEverywhere = templates.every((template) => {
      const row = tilesOf(template)[y];
      const kind = row?.[ENEMY_SPAWN_COL];
      return kind === 'floor';
    });
    if (cleanEverywhere) rows.push(y);
  }
  return rows;
}
