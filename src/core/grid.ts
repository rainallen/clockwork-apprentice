/** 棋盘几何：纯函数，无 DOM、无渲染依赖。 */

export interface Vec2 {
  readonly x: number;
  readonly y: number;
}

/** 棋盘 8 列 × 6 行（设计文档 Q5：约 6×8 小盘，这里按宽 8 高 6 摆）。 */
export const BOARD_W = 8;
export const BOARD_H = 6;

export function vec(x: number, y: number): Vec2 {
  return { x, y };
}

export function inBounds(p: Vec2, w: number = BOARD_W, h: number = BOARD_H): boolean {
  return Number.isInteger(p.x) && Number.isInteger(p.y) && p.x >= 0 && p.y >= 0 && p.x < w && p.y < h;
}

export function sameTile(a: Vec2 | null, b: Vec2 | null): boolean {
  if (!a || !b) return false;
  return a.x === b.x && a.y === b.y;
}

export function tileKey(p: Vec2): string {
  return `${p.x},${p.y}`;
}

export function parseTileKey(key: string): Vec2 | null {
  const parts = key.split(',');
  if (parts.length !== 2) return null;
  const x = Number(parts[0]);
  const y = Number(parts[1]);
  if (!Number.isInteger(x) || !Number.isInteger(y)) return null;
  return vec(x, y);
}

export function manhattan(a: Vec2, b: Vec2): number {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

/** 四邻（不含斜角）：走位按格算，斜走不给。 */
export function neighbors(p: Vec2): Vec2[] {
  return [vec(p.x + 1, p.y), vec(p.x - 1, p.y), vec(p.x, p.y + 1), vec(p.x, p.y - 1)];
}
