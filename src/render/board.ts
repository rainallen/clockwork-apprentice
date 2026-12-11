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
  /** 会被打到的警示格：只标「会挨打」，不透露敌人走位与招式。 */
  warnings: ReadonlySet<string>;
  /** 单位 id → 绘制偏移（世界像素），用于位移补间；只影响画面不改状态。 */
  offsets: ReadonlyMap<string, Vec2>;
  /** 单位 id → 受击闪白强度（0..1）。 */
  flashes: ReadonlyMap<string, number>;
  /** 屏幕震动偏移（像素），整块棋盘内容一起偏。 */
  shake?: { x: number; y: number };
}

/** 叠在棋盘上的效果层：只依赖结构（有没有 draw），不依赖具体实现。 */
export interface EffectLayers {
  /** 死亡碎屑，画在单位之上。 */
  particles: { draw(ctx: CanvasRenderingContext2D, tile: number): void };
  /** 伤害飘字，画在最上层（碎屑之上）。 */
  feedback: { draw(ctx: CanvasRenderingContext2D, tile: number): void };
}

/** 没有效果层时也要能画（测试、无音效的降级路径都走这里）。 */
const NO_EFFECTS: EffectLayers = {
  particles: { draw: () => {} },
  feedback: { draw: () => {} },
};

export function renderBoard(
  ctx: CanvasRenderingContext2D,
  state: BattleState,
  view: RenderView,
  effects: EffectLayers = NO_EFFECTS,
): void {
  ctx.clearRect(0, 0, BOARD_PX_W, BOARD_PX_H);
  ctx.fillStyle = PALETTE.ink;
  ctx.fillRect(0, 0, BOARD_PX_W, BOARD_PX_H);

  // 震动只偏移「内容」，底噪与清屏留在原位，避免边缘出现撕口
  const shake = view.shake ?? { x: 0, y: 0 };
  ctx.save();
  ctx.translate(Math.round(shake.x), Math.round(shake.y));

  drawFloor(ctx);
  drawReachable(ctx, view);
  drawTargets(ctx, view);
  drawHover(ctx, view);

  for (const unit of state.units) {
    if (isAlive(unit)) drawUnit(ctx, unit, view);
  }

  drawWarnings(ctx, view);
  effects.particles.draw(ctx, TILE);
  effects.feedback.draw(ctx, TILE);
  drawFrame(ctx);

  ctx.restore();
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

  // 血条抖动只跟闪白的前半段（约 100ms）：读得出「这一下打到了」，又不至于一直在抖
  const flash = view.flashes.get(unit.id) ?? 0;
  const jitter = flash > 0.5 ? (Math.round(flash * 37) % 3) - 1 : 0;
  drawHpBar(ctx, unit, bodyX + jitter, bodyY + 24);
  ctx.restore();

  if (isActive) drawActiveBrackets(ctx, baseX, baseY);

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

/** 会被打到的单位头顶画一个向下的红色三角（不透露是谁在瞄、几时会打）。 */
function drawWarnings(ctx: CanvasRenderingContext2D, view: RenderView): void {
  if (view.warnings.size === 0) return;
  ctx.fillStyle = PALETTE.blood;
  forEachTile(view.warnings, (x, y) => {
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
