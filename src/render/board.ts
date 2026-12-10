import { BOARD_H, BOARD_W, type Vec2 } from '../core/grid';
import type { BattleState, UnitState } from '../core/types';
import { isAlive } from '../battle/skills';
import { PALETTE } from './palette';
import { BOARD_PX_H, BOARD_PX_W, TILE } from './viewport';

export interface RenderView {
  hover: Vec2 | null;
  /** 当前行动单位（画高亮框）。 */
  activeUnitId: string | null;
  /** 侧栏正在看的单位（画选中边框）。 */
  selectedUnitId: string | null;
  /** 可移动的格子。 */
  reachable: ReadonlySet<string>;
  /** 已选技能的可打格子。 */
  targets: ReadonlySet<string>;
  /** 敌方意图的落点（他打算站到这）。 */
  intentTiles: ReadonlySet<string>;
  /** 被敌方瞄准的单位所在格。 */
  intentTargets: ReadonlySet<string>;
  /** 单位 id → 绘制偏移（世界像素），用于位移补间；只影响画面不改状态。 */
  offsets: ReadonlyMap<string, Vec2>;
  /** 单位 id → 受击闪白强度（0..1）。 */
  flashes: ReadonlyMap<string, number>;
}

export function renderBoard(ctx: CanvasRenderingContext2D, state: BattleState, view: RenderView): void {
  ctx.clearRect(0, 0, BOARD_PX_W, BOARD_PX_H);
  ctx.fillStyle = PALETTE.ink;
  ctx.fillRect(0, 0, BOARD_PX_W, BOARD_PX_H);

  drawFloor(ctx);
  drawReachable(ctx, view);
  drawTargets(ctx, view);
  drawIntentTiles(ctx, view);
  drawHover(ctx, view);

  for (const unit of state.units) {
    if (isAlive(unit)) drawUnit(ctx, unit, view);
  }

  drawIntentMarks(ctx, view);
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
  forEachTile(view.reachable, (x, y) => {
    ctx.fillRect(x * TILE + 1, y * TILE + 1, TILE - 2, TILE - 2);
    ctx.strokeRect(x * TILE + 1.5, y * TILE + 1.5, TILE - 3, TILE - 3);
  });
}

function drawTargets(ctx: CanvasRenderingContext2D, view: RenderView): void {
  if (view.targets.size === 0) return;
  ctx.fillStyle = 'rgba(163, 36, 42, 0.26)';
  ctx.strokeStyle = 'rgba(224, 138, 138, 0.9)';
  ctx.lineWidth = 2;
  forEachTile(view.targets, (x, y) => {
    ctx.fillRect(x * TILE + 1, y * TILE + 1, TILE - 2, TILE - 2);
    ctx.strokeRect(x * TILE + 2, y * TILE + 2, TILE - 4, TILE - 4);
  });
}

function drawIntentTiles(ctx: CanvasRenderingContext2D, view: RenderView): void {
  if (view.intentTiles.size === 0) return;
  ctx.save();
  ctx.setLineDash([3, 3]);
  ctx.strokeStyle = 'rgba(197, 106, 55, 0.75)';
  ctx.lineWidth = 1;
  forEachTile(view.intentTiles, (x, y) => {
    ctx.strokeRect(x * TILE + 0.5, y * TILE + 0.5, TILE - 1, TILE - 1);
  });
  ctx.restore();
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
  const isActive = view.activeUnitId === unit.id;
  const isSelected = view.selectedUnitId === unit.id;

  if (isSelected) {
    ctx.strokeStyle = PALETTE.brassLight;
    ctx.lineWidth = 2;
    ctx.strokeRect(baseX + 1, baseY + 1, TILE - 2, TILE - 2);
  }

  const dim = unit.team === 'player' && unit.moved && !isActive;
  ctx.save();
  if (dim) ctx.globalAlpha = 0.5;

  // 影子 + 身体（22×22，落在格子正中）
  const bodyX = baseX + 5;
  const bodyY = baseY + 6;
  ctx.fillStyle = PALETTE.shadow;
  ctx.fillRect(bodyX + 1, bodyY + 22, 20, 3);

  if (unit.team === 'player') drawPlayerSprite(ctx, bodyX, bodyY);
  else drawEnemySprite(ctx, bodyX, bodyY);

  drawHpBar(ctx, unit, bodyX, bodyY + 24);
  ctx.restore();

  if (isActive) drawActiveBrackets(ctx, baseX, baseY);

  const flash = view.flashes.get(unit.id) ?? 0;
  if (flash > 0) {
    ctx.fillStyle = `rgba(232, 220, 192, ${(flash * 0.65).toFixed(3)})`;
    ctx.fillRect(baseX + 2, baseY + 2, TILE - 4, TILE - 4);
  }
}

/** 四角小括号标记「现在轮到他」。 */
function drawActiveBrackets(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  const arm = 7;
  ctx.fillStyle = PALETTE.glow;
  ctx.fillRect(x, y, arm, 2);
  ctx.fillRect(x, y, 2, arm);
  ctx.fillRect(x + TILE - arm, y, arm, 2);
  ctx.fillRect(x + TILE - 2, y, 2, arm);
  ctx.fillRect(x, y + TILE - 2, arm, 2);
  ctx.fillRect(x, y + TILE - arm, 2, arm);
  ctx.fillRect(x + TILE - arm, y + TILE - 2, arm, 2);
  ctx.fillRect(x + TILE - 2, y + TILE - arm, 2, arm);
}

/** 被瞄准的单位头顶画一个向下的红色三角。 */
function drawIntentMarks(ctx: CanvasRenderingContext2D, view: RenderView): void {
  if (view.intentTargets.size === 0) return;
  ctx.fillStyle = PALETTE.blood;
  forEachTile(view.intentTargets, (x, y) => {
    const cx = x * TILE + TILE / 2;
    const top = y * TILE + 1;
    ctx.beginPath();
    ctx.moveTo(cx - 4, top);
    ctx.lineTo(cx + 4, top);
    ctx.lineTo(cx, top + 6);
    ctx.closePath();
    ctx.fill();
  });
}

function forEachTile(tiles: ReadonlySet<string>, visit: (x: number, y: number) => void): void {
  for (const key of tiles) {
    const [xText, yText] = key.split(',');
    const x = Number(xText);
    const y = Number(yText);
    if (Number.isInteger(x) && Number.isInteger(y)) visit(x, y);
  }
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
