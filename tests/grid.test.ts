import { describe, expect, it } from 'vitest';
import { BOARD_H, BOARD_W, inBounds, manhattan, parseTileKey, sameTile, tileKey, vec } from '../src/core/grid';

describe('grid', () => {
  it('inBounds 只认盘内整数格', () => {
    expect(inBounds(vec(0, 0))).toBe(true);
    expect(inBounds(vec(BOARD_W - 1, BOARD_H - 1))).toBe(true);
    expect(inBounds(vec(BOARD_W, 0))).toBe(false);
    expect(inBounds(vec(0, BOARD_H))).toBe(false);
    expect(inBounds(vec(-1, 0))).toBe(false);
    expect(inBounds(vec(1.5, 2))).toBe(false);
  });

  it('tileKey 与 parseTileKey 往返一致', () => {
    const tile = vec(3, 5);
    expect(parseTileKey(tileKey(tile))).toEqual(tile);
  });

  it('parseTileKey 拒绝坏输入', () => {
    expect(parseTileKey('')).toBeNull();
    expect(parseTileKey('1')).toBeNull();
    expect(parseTileKey('a,2')).toBeNull();
    expect(parseTileKey('1,2,3')).toBeNull();
  });

  it('manhattan 与 sameTile 按格算', () => {
    expect(manhattan(vec(0, 0), vec(3, 4))).toBe(7);
    expect(sameTile(vec(1, 1), vec(1, 1))).toBe(true);
    expect(sameTile(vec(1, 1), vec(1, 2))).toBe(false);
    expect(sameTile(null, vec(1, 1))).toBe(false);
  });
});
