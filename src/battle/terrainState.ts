import type { BattleTerrain, PropState, TerrainPropKind } from '../core/types';
import type { TerrainTemplate } from './terrain';
import { PROP_HP, propSpawnsOf } from './terrain';

/**
 * 战斗内的地形状态：墙是常量、物件有 HP、被摧毁后留成可通行的瓦砾。
 * 纯函数改状态，渲染与 AI 只读。
 */

export const PROP_COLOR_KEY: Record<TerrainPropKind, 'crate' | 'pipe' | 'valve'> = {
  crate: 'crate',
  pipe: 'pipe',
  valve: 'valve',
};

/** 从模板生成一份战斗地形（物件实例化，瓦砾为空）。 */
export function buildTerrain(template: TerrainTemplate): BattleTerrain {
  const walls: string[] = [];
  for (let y = 0; y < template.layout.length; y += 1) {
    const row = template.layout[y] ?? '';
    for (let x = 0; x < row.length; x += 1) {
      if (row[x] === '#') walls.push(`${x},${y}`);
    }
  }

  const props: PropState[] = propSpawnsOf(template).map((spawn, index) => ({
    id: `${template.id}-p${index}`,
    x: spawn.x,
    y: spawn.y,
    kind: spawn.kind,
    hp: spawn.hp,
    maxHp: PROP_HP[spawn.kind],
  }));

  return { id: template.id, walls, props, rubble: [] };
}

export function propAt(terrain: BattleTerrain | undefined, x: number, y: number): PropState | undefined {
  if (!terrain) return undefined;
  return terrain.props.find((prop) => prop.x === x && prop.y === y && prop.hp > 0);
}

export function wallAt(terrain: BattleTerrain | undefined, x: number, y: number): boolean {
  if (!terrain) return false;
  return terrain.walls.includes(`${x},${y}`);
}

/** 这一格能不能走：墙、未破坏的物件都不能。 */
export function blocksTile(terrain: BattleTerrain | undefined, x: number, y: number): boolean {
  if (!terrain) return false;
  return wallAt(terrain, x, y) || propAt(terrain, x, y) !== undefined;
}

/** 所有被地形占掉的格子（给 BFS 与占用判定用）。 */
export function terrainOccupiedTiles(terrain: BattleTerrain | undefined): Set<string> {
  const blocked = new Set<string>();
  if (!terrain) return blocked;
  for (const wall of terrain.walls) blocked.add(wall);
  for (const prop of terrain.props) {
    if (prop.hp > 0) blocked.add(`${prop.x},${prop.y}`);
  }
  return blocked;
}

/**
 * 给物件造成伤害。摧毁时把它从 props 摘掉、坐标记进 rubble ——
 * 这样「能不能走」只看 props 与 walls，瓦砾天然可通行。
 */
export function damageProp(
  terrain: BattleTerrain | undefined,
  propId: string,
  amount: number,
): { destroyed: boolean; prop: PropState | null } {
  if (!terrain || amount <= 0) return { destroyed: false, prop: null };
  const prop = terrain.props.find((candidate) => candidate.id === propId);
  if (!prop || prop.hp <= 0) return { destroyed: false, prop: null };

  prop.hp = Math.max(0, prop.hp - Math.round(amount));
  if (prop.hp > 0) return { destroyed: false, prop };

  terrain.rubble.push(`${prop.x},${prop.y}`);
  terrain.props = terrain.props.filter((candidate) => candidate.id !== propId);
  return { destroyed: true, prop };
}

/** 推撞方向上的下一格是物件时，把伤害转给它（返回值给日志用）。 */
export function propBlockerAt(
  terrain: BattleTerrain | undefined,
  x: number,
  y: number,
): PropState | undefined {
  return propAt(terrain, x, y);
}

/** 地形的可读摘要（日志/测试用）：`id 墙3 物件2 瓦砾1`。 */
export function terrainSummary(terrain: BattleTerrain | undefined): string {
  if (!terrain) return '无地形';
  return `${terrain.id} 墙${terrain.walls.length} 物件${terrain.props.length} 瓦砾${terrain.rubble.length}`;
}
