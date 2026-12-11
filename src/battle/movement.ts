import { BOARD_H, BOARD_W, inBounds, neighbors, parseTileKey, tileKey, type Vec2 } from '../core/grid';
import type { BattleState } from '../core/types';
import { terrainOccupiedTiles } from './terrainState';

export function occupiedTiles(state: BattleState, exceptUnitId?: string): Set<string> {
  // 地形（墙 + 未破坏物件）和单位一样挡路：可达格与 AI 路线都靠这一份集合
  const occupied = terrainOccupiedTiles(state.terrain);
  for (const unit of state.units) {
    if (unit.id !== exceptUnitId) occupied.add(tileKey(unit.pos));
  }
  return occupied;
}

/**
 * 可达格：从单位当前位置做 BFS，步数 ≤ moveRange，其他单位占的格视为阻挡（不能穿过，也不能落脚）。
 * 返回的是「可落脚」的格子集合（不含起点）。纯函数，可脱离浏览器测试。
 */
export function reachableTiles(state: BattleState, unitId: string): Set<string> {
  const reachable = new Set<string>();
  const unit = state.units.find((candidate) => candidate.id === unitId);
  if (!unit) return reachable;

  const blocked = occupiedTiles(state, unitId);
  const start: Vec2 = unit.pos;
  const startKey = tileKey(start);
  const distance = new Map<string, number>([[startKey, 0]]);
  const queue: string[] = [startKey];
  let head = 0;

  while (head < queue.length) {
    const currentKey = queue[head];
    head += 1;
    if (currentKey === undefined) break;
    const currentDistance = distance.get(currentKey) ?? 0;
    if (currentDistance >= unit.moveRange) continue;

    const current = parseTileKey(currentKey);
    if (!current) continue;

    for (const next of neighbors(current)) {
      if (!inBounds(next, BOARD_W, BOARD_H)) continue;
      const nextKey = tileKey(next);
      if (blocked.has(nextKey) || distance.has(nextKey)) continue;
      distance.set(nextKey, currentDistance + 1);
      reachable.add(nextKey);
      queue.push(nextKey);
    }
  }

  return reachable;
}
