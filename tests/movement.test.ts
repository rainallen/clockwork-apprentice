import { describe, expect, it } from 'vitest';
import { createInitialBattle, findUnit } from '../src/battle/battleState';
import { occupiedTiles, reachableTiles } from '../src/battle/movement';
import { parseTileKey, tileKey, vec } from '../src/core/grid';

describe('movement', () => {
  it('初始局里每台我方单位都能动，且不含自己脚下那格', () => {
    const state = createInitialBattle();
    for (const unit of state.units.filter((candidate) => candidate.team === 'player')) {
      const reachable = reachableTiles(state, unit.id);
      expect(reachable.size).toBeGreaterThan(0);
      expect(reachable.has(tileKey(unit.pos))).toBe(false);
    }
  });

  it('哨兵（1,4 / 2 格）的可达格都在正交距离 2 以内', () => {
    const state = createInitialBattle();
    const start = vec(1, 4);
    const reachable = reachableTiles(state, 'u-sentry');

    expect(reachable.has('2,4')).toBe(true);
    for (const key of reachable) {
      const tile = parseTileKey(key);
      expect(tile).not.toBeNull();
      if (!tile) continue;
      expect(Math.abs(tile.x - start.x) + Math.abs(tile.y - start.y)).toBeLessThanOrEqual(2);
    }
  });

  it('其他单位占的格不可落脚', () => {
    const state = createInitialBattle();
    const occupied = occupiedTiles(state, 'u-sentry');
    const reachable = reachableTiles(state, 'u-sentry');
    for (const key of occupied) expect(reachable.has(key)).toBe(false);
  });

  it('学徒脚下的格子会把齿轮崽的路线挡住', () => {
    const state = createInitialBattle();
    const apprentice = findUnit(state, 'u-apprentice');
    const gearling = findUnit(state, 'u-gearling');
    expect(apprentice).toBeDefined();
    expect(gearling).toBeDefined();
    if (!apprentice || !gearling) return;

    apprentice.pos = vec(2, 2); // 正上方一格
    const reachable = reachableTiles(state, 'u-gearling');
    expect(reachable.has('2,2')).toBe(false);
  });

  it('未知单位 id 返回空集合而不是抛错', () => {
    const state = createInitialBattle();
    expect(reachableTiles(state, 'nobody').size).toBe(0);
  });
});
