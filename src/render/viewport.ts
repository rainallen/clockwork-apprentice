import { BOARD_H, BOARD_W } from '../core/grid';

/** 一格 32 像素：正好装下设计文档要求的 24×24 / 32×32 sprite，且整数缩放不糊。 */
export const TILE = 32;
export const BOARD_PX_W = BOARD_W * TILE;
export const BOARD_PX_H = BOARD_H * TILE;

const MAX_SCALE = 6;

export interface Viewport {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  /** 世界像素 → CSS 像素的整数倍率。 */
  scale: number;
  cssWidth: number;
  cssHeight: number;
}

export function createViewport(canvas: HTMLCanvasElement): Viewport {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('浏览器不支持 Canvas 2D');
  const viewport: Viewport = { canvas, ctx, scale: 1, cssWidth: BOARD_PX_W, cssHeight: BOARD_PX_H };
  resizeViewport(viewport);
  return viewport;
}

/**
 * 按容器可用面积算整数缩放，再乘 devicePixelRatio 铺 backing store。
 * 世界坐标一直是 0..BOARD_PX_*，绘制代码不用关心屏幕尺寸与 DPR。
 */
export function resizeViewport(viewport: Viewport): void {
  const { canvas, ctx } = viewport;
  const host = canvas.parentElement;
  const hostWidth = host?.clientWidth ?? BOARD_PX_W * MAX_SCALE;
  const hostHeight = host?.clientHeight ?? BOARD_PX_H * MAX_SCALE;

  const fit = Math.min(hostWidth / BOARD_PX_W, hostHeight / BOARD_PX_H);
  const scale = Math.min(MAX_SCALE, Math.max(1, Math.floor(fit)));

  viewport.scale = scale;
  viewport.cssWidth = BOARD_PX_W * scale;
  viewport.cssHeight = BOARD_PX_H * scale;

  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(viewport.cssWidth * dpr);
  canvas.height = Math.round(viewport.cssHeight * dpr);
  canvas.style.width = `${viewport.cssWidth}px`;
  canvas.style.height = `${viewport.cssHeight}px`;

  const backingScaleX = (viewport.cssWidth * dpr) / BOARD_PX_W;
  const backingScaleY = (viewport.cssHeight * dpr) / BOARD_PX_H;
  ctx.setTransform(backingScaleX, 0, 0, backingScaleY, 0, 0);
  ctx.imageSmoothingEnabled = false;
}
