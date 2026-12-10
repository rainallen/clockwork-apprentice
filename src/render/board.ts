import { BOARD_H, BOARD_W, type Vec2 } from '../core/grid';
import type { BattleState, UnitState } from '../core/types';
import { PALETTE } from './palette';
import { BOARD_PX_H, BOARD_PX_W, TILE } from './viewport';

export interface RenderView {
  hover: Vec2 | null;
  selectedUnitId: string | null;
  reachable: ReadonlySet<string>;
  /** 单位 id → 绘制偏移（世界像素），用于移动补间；只影响画面不改状态。 */
  offsets: ReadonlyMap<string, Vec2>;
}

export function renderBoard(ctx: CanvasRenderingContext2D, state: BattleState, view: RenderView): void {
  ctx.clearRect(0, 0, BOARD_PX_W, BOARD_PX_H);
  ctx.fillStyle = PALETTE.ink;
  ctx.fillRect(0, 0, BOARD_PX_W, BOARD_PX_H);

  drawFloor(ctx);
  drawReachable(ctx, view);
  drawHover(ctx, view);

  for (const unit of state.units) drawUnit(ctx, unit, view);
  drawFrame(ctx);
}

function drawFloor(ctx: CanvasRenderingContext2D): void {
  for (let y = 0; y < BOARD_H; y += 1) {
    for (let x = 0; x < BOARD_W; x += 1) {
      const even = (x + y) % 2 === 0;
      ctx.fillStyle = even ? PALETTE.floorA : PALETTE.floorB;
      ctx.fillRect(x * TILE, y * TILE, TILE, TILE);
      // 1px 格缝，读起来像铁板拼缝
      ctx.fillStyle = PALETTE.grout;
      ctx.fillRect(x * TILE, y * TILE, TILE, 1);
      ctx.fillRect(x * TILE, y * TILE, 1, TILE);
    }
  }
  // 棋盘内圈高光，压住边缘
  ctx.fillStyle = PALETTE.floorEdge;
  ctx.fillRect(0, BOARD_PX_H - 1, BOARD_PX_W, 1);
  ctx.fillRect(BOARD_PX_W - 1, 0, 1, BOARD_PX_H);
}

function drawReachable(ctx: CanvasRenderingContext2D, view: RenderView): void {
  if (view.reachable.size === 0) return;
  ctx.fillStyle = 'rgba(229, 185, 92, 0.16)';
  ctx.strokeStyle = 'rgba(229, 185, 92, 0.55)';
  ctx.lineWidth = 1;
  for (const key of view.reachable) {
    const [xText, yText] = key.split(',');
    const x = Number(xText);
    const y = Number(yText);
    ctx.fillRect(x * TILE + 1, y * TILE + 1, TILE - 2, TILE - 2);
    ctx.strokeRect(x * TILE + 1.5, y * TILE + 1.5, TILE - 3, TILE - 3);
  }
}

function drawHover(ctx: CanvasRenderingContext2D, view: RenderView): void {
  if (!view.hover) return;
  ctx.strokeStyle = PALETTE.paper;
  ctx.lineWidth = 1;
  ctx.strokeRect(view.hover.x * TILE + 0.5, view.hover.y * TILE + 0.5, TILE - 1, TILE - 1);
}

function drawUnit(ctx: CanvasRenderingContext2D, unit: UnitState, view: RenderView): void {
  const offset = view.offsets.get(unit.id);
  const baseX = Math.round(unit.pos.x * TILE + (offset?.x ?? 0));
  const baseY = Math.round(unit.pos.y * TILE + (offset?.y ?? 0));
  const selected = view.selectedUnitId === unit.id;

  if (selected) {
    ctx.strokeStyle = PALETTE.brassLight;
    ctx.lineWidth = 2;
    ctx.strokeRect(baseX + 1, baseY + 1, TILE - 2, TILE - 2);
  }

  ctx.save();
  if (unit.team === 'player' && unit.acted) ctx.globalAlpha = 0.45;

  // 影子 + 身体（22×22，落在格子正中）
  const bodyX = baseX + 5;
  const bodyY = baseY + 6;
  ctx.fillStyle = PALETTE.shadow;
  ctx.fillRect(bodyX + 1, bodyY + 22, 20, 3);

  if (unit.team === 'player') drawPlayerSprite(ctx, bodyX, bodyY);
  else drawEnemySprite(ctx, bodyX, bodyY);

  drawHpBar(ctx, unit, bodyX, bodyY + 24);
  ctx.restore();
}

/** 齿轮形：黄铜方身 + 四向齿 + 钢芯。 */
function drawPlayerSprite(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  ctx.fillStyle = PALETTE.ink;
  ctx.fillRect(x, y, 22, 22);
  ctx.fillStyle = PALETTE.brassDark;
  ctx.fillRect(x + 1, y + 1, 20, 20);
  ctx.fillStyle = PALETTE.brass;
  ctx.fillRect(x + 3, y + 3, 16, 16);
  ctx.fillStyle = PALETTE.brassLight;
  ctx.fillRect(x + 3, y + 3, 16, 2);
  ctx.fillRect(x + 3, y + 3, 2, 16);
  // 四向齿
  ctx.fillStyle = PALETTE.brass;
  ctx.fillRect(x + 8, y - 2, 6, 3);
  ctx.fillRect(x + 8, y + 21, 6, 3);
  ctx.fillRect(x - 2, y + 8, 3, 6);
  ctx.fillRect(x + 21, y + 8, 3, 6);
  // 钢芯
  ctx.fillStyle = PALETTE.steel;
  ctx.fillRect(x + 8, y + 8, 6, 6);
  ctx.fillStyle = PALETTE.steelLight;
  ctx.fillRect(x + 9, y + 9, 2, 2);
}

/** 锈壳：铁锈梯形身 + 钢眼缝。 */
function drawEnemySprite(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  ctx.fillStyle = PALETTE.ink;
  ctx.fillRect(x + 1, y + 2, 20, 20);
  ctx.fillStyle = PALETTE.rust;
  ctx.fillRect(x + 2, y + 3, 18, 18);
  ctx.fillStyle = PALETTE.rustLight;
  ctx.fillRect(x + 2, y + 3, 18, 3);
  // 下缘收窄，剪影和玩家区分开
  ctx.fillStyle = PALETTE.ink;
  ctx.fillRect(x + 1, y + 20, 4, 2);
  ctx.fillRect(x + 17, y + 20, 4, 2);
  // 钢眼缝
  ctx.fillStyle = PALETTE.steel;
  ctx.fillRect(x + 5, y + 9, 12, 4);
  ctx.fillStyle = PALETTE.glow;
  ctx.fillRect(x + 6, y + 10, 3, 1);
}

function drawHpBar(ctx: CanvasRenderingContext2D, unit: UnitState, x: number, y: number): void {
  const width = 22;
  const ratio = unit.maxHp > 0 ? Math.max(0, Math.min(1, unit.hp / unit.maxHp)) : 0;
  ctx.fillStyle = PALETTE.ink;
  ctx.fillRect(x, y, width, 4);
  ctx.fillStyle = PALETTE.grout;
  ctx.fillRect(x + 1, y + 1, width - 2, 2);
  const fillWidth = Math.round((width - 2) * ratio);
  if (fillWidth > 0) {
    ctx.fillStyle = unit.team === 'player' ? PALETTE.brassLight : PALETTE.blood;
    ctx.fillRect(x + 1, y + 1, fillWidth, 2);
  }
}

function drawFrame(ctx: CanvasRenderingContext2D): void {
  ctx.strokeStyle = PALETTE.brassDark;
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, BOARD_PX_W - 2, BOARD_PX_H - 2);
}
