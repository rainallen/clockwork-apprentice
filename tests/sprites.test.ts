import { describe, expect, it } from 'vitest';
import { BLUEPRINTS } from '../src/battle/blueprints';
import { ENEMY_TEMPLATES } from '../src/battle/enemies';
import { SPRITE_PIXELS, SPRITE_MATRICES, getSprite } from '../src/render/sprites';

/**
 * 像素 sprite 的结构护栏：行列数错了画出来就是碎块，
 * 字符集错了会静默跳像素（颜色对不上色板），所以都用测试钉死。
 */

const VALID_CHARS = new Set(['.', 'k', 's', 'b', 'B', 'L', 'r', 'R', 't', 'T', 'p', 'd', 'o']);

describe('sprite 矩阵结构', () => {
  const entries = Object.entries(SPRITE_MATRICES);

  it('每个 sprite 都是 16×16，字符都在色板映射里', () => {
    expect(entries.length).toBeGreaterThanOrEqual(9);
    for (const [blueprint, matrix] of entries) {
      expect(matrix.length, `${blueprint} 行数不对`).toBe(SPRITE_PIXELS);
      for (const [index, row] of matrix.entries()) {
        expect(row.length, `${blueprint} 第 ${index} 行列数不对`).toBe(SPRITE_PIXELS);
        for (const char of row) {
          expect(VALID_CHARS.has(char), `${blueprint} 第 ${index} 行有非法字符「${char}」`).toBe(true);
        }
      }
    }
  });

  it('每个 sprite 至少有一个非透明像素（不能是空白块）', () => {
    for (const [blueprint, matrix] of entries) {
      const painted = matrix.join('').replace(/\./g, '');
      expect(painted.length, `${blueprint} 是空的`).toBeGreaterThan(30);
    }
  });

  it('每个 sprite 都有 ink 描边（糙像素的硬轮廓）', () => {
    for (const [blueprint, matrix] of entries) {
      expect(matrix.join('').includes('k'), `${blueprint} 缺描边`).toBe(true);
    }
  });

  it('所有能上场的蓝图都有 sprite（玩家蓝图 + 敌方模板蓝图）', () => {
    const ids = new Set<string>([...Object.keys(BLUEPRINTS)]);
    for (const template of Object.values(ENEMY_TEMPLATES)) ids.add(template.blueprint);
    for (const id of ids) {
      expect(getSprite(id), `蓝图 ${id} 缺 sprite`).not.toBeNull();
    }
  });
});
