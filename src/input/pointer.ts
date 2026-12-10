import { BOARD_PX_H, BOARD_PX_W, TILE } from '../render/viewport';
import { vec, type Vec2 } from '../core/grid';

export interface PointerHandlers {
  onHover(tile: Vec2 | null): void;
  onTap(tile: Vec2 | null): void;
}

/** 屏幕坐标 → 格坐标。只做缩放换算，不碰游戏状态。 */
export function tileFromEvent(canvas: HTMLCanvasElement, event: PointerEvent): Vec2 | null {
  const rect = canvas.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return null;
  const worldX = ((event.clientX - rect.left) / rect.width) * BOARD_PX_W;
  const worldY = ((event.clientY - rect.top) / rect.height) * BOARD_PX_H;
  const x = Math.floor(worldX / TILE);
  const y = Math.floor(worldY / TILE);
  if (x < 0 || y < 0 || x >= BOARD_PX_W / TILE || y >= BOARD_PX_H / TILE) return null;
  return vec(x, y);
}

export function attachPointer(canvas: HTMLCanvasElement, handlers: PointerHandlers): () => void {
  const handleMove = (event: PointerEvent): void => {
    handlers.onHover(tileFromEvent(canvas, event));
  };
  const handleLeave = (): void => {
    handlers.onHover(null);
  };
  const handleDown = (event: PointerEvent): void => {
    handlers.onTap(tileFromEvent(canvas, event));
  };

  canvas.addEventListener('pointermove', handleMove);
  canvas.addEventListener('pointerleave', handleLeave);
  canvas.addEventListener('pointerdown', handleDown);
  // 触屏下避免长按选中文本/弹出菜单
  canvas.addEventListener('contextmenu', (event) => event.preventDefault());

  return () => {
    canvas.removeEventListener('pointermove', handleMove);
    canvas.removeEventListener('pointerleave', handleLeave);
    canvas.removeEventListener('pointerdown', handleDown);
  };
}
