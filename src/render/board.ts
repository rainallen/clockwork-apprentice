import { BOARD_H, BOARD_W, type Vec2 } from '../core/grid';
import type { BattleState, UnitState } from '../core/types';
import { isAlive } from '../battle/skills';
import { PALETTE } from './palette';
import { drawPixelSprite, getSprite } from './sprites';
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
  /** 哨塔本轮锁定的格（红色角框常驻，站上去在它行动时挨 14）。 */
  lockedTiles?: ReadonlySet<string>;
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
  drawTerrain(ctx, state);
  drawReachable(ctx, view);
  drawTargets(ctx, view);
  drawLockedTiles(ctx, view);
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

/**
 * 地形：墙是深色实心块（带一格硬边），可破坏物件是带血条的小块，
 * 瓦砾画成散落的 2px 碎点。全部只用 16 色板。
 */
function drawTerrain(ctx: CanvasRenderingContext2D, state: BattleState): void {
  const terrain = state.terrain;
  if (!terrain) return;

  for (const wall of terrain.walls) {
    const [xText, yText] = wall.split(',');
    const x = Number(xText);
    const y = Number(yText);
    if (!Number.isInteger(x) || !Number.isInteger(y)) continue;
    ctx.fillStyle = PALETTE.ink;
    ctx.fillRect(x * TILE, y * TILE, TILE, TILE);
    ctx.fillStyle = PALETTE.grout;
    ctx.fillRect(x * TILE + 2, y * TILE + 2, TILE - 4, TILE - 4);
    ctx.fillStyle = PALETTE.steel;
    ctx.fillRect(x * TILE + 4, y * TILE + 4, TILE - 8, 3);
  }

  for (const prop of terrain.props) {
    if (prop.hp <= 0) continue;
    const px = prop.x * TILE;
    const py = prop.y * TILE;
    const color =
      prop.kind === 'crate' ? PALETTE.brassDark : prop.kind === 'pipe' ? PALETTE.rustLight : PALETTE.steelLight;

    ctx.fillStyle = PALETTE.ink;
    ctx.fillRect(px + 6, py + 6, TILE - 12, TILE - 12);
    ctx.fillStyle = color;
    ctx.fillRect(px + 8, py + 8, TILE - 16, TILE - 16);
    // 物件血条：一格小格表示剩余比例，玩家能看出「再撞一下就塌」
    const ratio = prop.maxHp > 0 ? Math.max(0, Math.min(1, prop.hp / prop.maxHp)) : 0;
    ctx.fillStyle = PALETTE.ink;
    ctx.fillRect(px + 8, py + TILE - 7, TILE - 16, 3);
    ctx.fillStyle = PALETTE.glow;
    ctx.fillRect(px + 8, py + TILE - 7, Math.round((TILE - 16) * ratio), 3);
  }

  for (const rubble of terrain.rubble) {
    const [xText, yText] = rubble.split(',');
    const x = Number(xText);
    const y = Number(yText);
    if (!Number.isInteger(x) || !Number.isInteger(y)) continue;
    ctx.fillStyle = PALETTE.grout;
    ctx.fillRect(x * TILE + 10, y * TILE + 12, 4, 3);
    ctx.fillRect(x * TILE + 18, y * TILE + 18, 3, 2);
    ctx.fillRect(x * TILE + 14, y * TILE + 22, 5, 2);
  }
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

/**
 * 哨塔锁定格：红角框常亮 + 淡红底。与「受击预警」的头顶三角区分开——
 * 锁定格是「站在这里才挨打」，玩家看得见、来得及走开。
 */
function drawLockedTiles(ctx: CanvasRenderingContext2D, view: RenderView): void {
  if (!view.lockedTiles || view.lockedTiles.size === 0) return;
  ctx.fillStyle = 'rgba(163, 36, 42, 0.18)';
  forEachTile(view.lockedTiles, (x, y) => {
    ctx.fillRect(x * TILE + 1, y * TILE + 1, TILE - 2, TILE - 2);
  });

  ctx.strokeStyle = PALETTE.blood;
  ctx.lineWidth = 2;
  const arm = 8;
  forEachTile(view.lockedTiles, (x, y) => {
    const px = x * TILE + 2;
    const py = y * TILE + 2;
    const s = TILE - 4;
    ctx.beginPath();
    ctx.moveTo(px + arm, py);
    ctx.lineTo(px, py);
    ctx.lineTo(px, py + arm);
    ctx.moveTo(px + s - arm, py);
    ctx.lineTo(px + s, py);
    ctx.lineTo(px + s, py + arm);
    ctx.moveTo(px + arm, py + s);
    ctx.lineTo(px, py + s);
    ctx.lineTo(px, py + s - arm);
    ctx.moveTo(px + s - arm, py + s);
    ctx.lineTo(px + s, py + s);
    ctx.lineTo(px + s, py + s - arm);
    ctx.stroke();
  });
}

function drawUnit(ctx: CanvasRenderingContext2D, unit: UnitState, view: RenderView): void {
  const offset = view.offsets.get(unit.id);
  const baseX = Math.round(unit.pos.x * TILE + (offset?.x ?? 0));
  const baseY = Math.round(unit.pos.y * TILE + (offset?.y ?? 0));
  const isActive = view.activeUnitId === unit.id;
  const isSelected = view.selectedUnitId === unit.id;
  const sprite = getSprite(unit.blueprint);

  if (isSelected) {
    ctx.strokeStyle = PALETTE.brassLight;
    ctx.lineWidth = 2;
    ctx.strokeRect(baseX + 1, baseY + 1, TILE - 2, TILE - 2);
  }

  const dim = unit.team === 'player' && unit.moved && !isActive;
  const flash = view.flashes.get(unit.id) ?? 0;
  ctx.save();
  if (dim) ctx.globalAlpha = 0.5;

  // 血条抖动只跟闪白的前半段（约 100ms）：读得出「这一下打到了」，又不至于一直在抖
  const jitter = flash > 0.5 ? (Math.round(flash * 37) % 3) - 1 : 0;

  if (sprite) {
    // M5 像素 sprite：16×16×2 正好占满一格。影子压格底，血条画在格内底部
    ctx.fillStyle = PALETTE.shadow;
    ctx.fillRect(baseX + 3, baseY + TILE - 2, TILE - 6, 2);
    drawPixelSprite(ctx, sprite, baseX, baseY);
    drawHpBar(ctx, unit, baseX + 6 + jitter, baseY + TILE - 7, TILE - 12);
  } else {
    // 未知蓝图的兜底：几何块（数据缺失也不能画不出来）
    const style = spriteStyle(unit);
    const size = style.size;
    const bodyX = baseX + Math.floor((TILE - size) / 2);
    const bodyY = baseY + Math.floor((TILE - size) / 2) - 1;

    ctx.fillStyle = PALETTE.shadow;
    ctx.fillRect(bodyX + 1, bodyY + size + 1, size - 2, 3);

    drawSprite(ctx, style, bodyX, bodyY);
    drawHpBar(ctx, unit, bodyX + jitter, bodyY + size + 2, size);
  }
  ctx.restore();

  if (isActive) drawActiveBrackets(ctx, baseX, baseY);

  if (flash > 0) {
    ctx.fillStyle = `rgba(232, 220, 192, ${(flash * 0.65).toFixed(3)})`;
    ctx.fillRect(baseX + 2, baseY + 2, TILE - 4, TILE - 4);
  }
}

/**
 * 兜底用的几何块外形：尺寸 + 三色 + 一个徽记。
 * 已被像素 sprite 取代（M5），只留给「卡表/模板里新加但还没画 sprite」的蓝图。
 */
interface SpriteStyle {
  size: number;
  body: string;
  dark: string;
  trim: string;
  core: string;
  emblem: 'gear' | 'bolt' | 'plate' | 'mite' | 'rat' | 'boiler';
}

const SPRITES: Record<string, SpriteStyle> = {
  apprentice: {
    size: 22,
    body: PALETTE.brass,
    dark: PALETTE.brassDark,
    trim: PALETTE.brassLight,
    core: PALETTE.steel,
    emblem: 'gear',
  },
  gearling: {
    size: 18,
    body: PALETTE.steelLight,
    dark: PALETTE.steel,
    trim: PALETTE.glow,
    core: PALETTE.brassLight,
    emblem: 'bolt',
  },
  sentry: {
    size: 24,
    body: PALETTE.steel,
    dark: PALETTE.grout,
    trim: PALETTE.brass,
    core: PALETTE.steelLight,
    emblem: 'plate',
  },
  rustmite: {
    size: 20,
    body: PALETTE.rust,
    dark: PALETTE.ink,
    trim: PALETTE.rustLight,
    core: PALETTE.glow,
    emblem: 'mite',
  },
  cograt: {
    size: 16,
    body: PALETTE.rustLight,
    dark: PALETTE.rust,
    trim: PALETTE.steel,
    core: PALETTE.glow,
    emblem: 'rat',
  },
  boiler: {
    size: 24,
    body: PALETTE.rust,
    dark: PALETTE.ink,
    trim: PALETTE.steelLight,
    core: PALETTE.blood,
    emblem: 'boiler',
  },
};

function spriteStyle(unit: UnitState): SpriteStyle {
  const found = SPRITES[unit.blueprint];
  if (found) return found;
  // 未知蓝图：退回按阵营的默认外形，不要因为数据缺失就画不出来
  return unit.team === 'player'
    ? { size: 22, body: PALETTE.brass, dark: PALETTE.brassDark, trim: PALETTE.brassLight, core: PALETTE.steel, emblem: 'gear' }
    : { size: 20, body: PALETTE.rust, dark: PALETTE.ink, trim: PALETTE.rustLight, core: PALETTE.glow, emblem: 'mite' };
}

/** 方块本体 + 徽记，全部整数像素硬边，不碰渐变与圆角。 */
function drawSprite(ctx: CanvasRenderingContext2D, style: SpriteStyle, x: number, y: number): void {
  const { size } = style;

  ctx.fillStyle = PALETTE.ink;
  ctx.fillRect(x, y, size, size);
  ctx.fillStyle = style.dark;
  ctx.fillRect(x + 1, y + 1, size - 2, size - 2);
  ctx.fillStyle = style.body;
  ctx.fillRect(x + 2, y + 2, size - 4, size - 4);
  ctx.fillStyle = style.trim;
  ctx.fillRect(x + 2, y + 2, size - 4, 2);

  drawEmblem(ctx, style, x, y);
}

function drawEmblem(ctx: CanvasRenderingContext2D, style: SpriteStyle, x: number, y: number): void {
  const { size } = style;
  const cx = x + Math.floor(size / 2);
  const cy = y + Math.floor(size / 2);

  switch (style.emblem) {
    case 'gear': {
      // 黄铜齿轮：四向齿 + 钢芯
      ctx.fillStyle = style.body;
      ctx.fillRect(cx - 3, y - 2, 6, 3);
      ctx.fillRect(cx - 3, y + size - 1, 6, 3);
      ctx.fillRect(x - 2, cy - 3, 3, 6);
      ctx.fillRect(x + size - 1, cy - 3, 3, 6);
      ctx.fillStyle = style.core;
      ctx.fillRect(cx - 3, cy - 3, 6, 6);
      break;
    }
    case 'bolt': {
      // 斜向铆条 + 亮点：小而快的齿轮崽
      ctx.fillStyle = style.trim;
      ctx.fillRect(cx - 4, cy - 1, 8, 2);
      ctx.fillRect(cx - 1, cy - 4, 2, 8);
      ctx.fillStyle = style.core;
      ctx.fillRect(cx - 1, cy - 1, 2, 2);
      break;
    }
    case 'plate': {
      // 横向护板 + 两颗铆钉：慢而硬的哨兵
      ctx.fillStyle = style.trim;
      ctx.fillRect(x + 2, cy - 3, size - 4, 6);
      ctx.fillStyle = style.core;
      ctx.fillRect(x + 4, cy - 1, 2, 2);
      ctx.fillRect(x + size - 6, cy - 1, 2, 2);
      break;
    }
    case 'mite': {
      // 钢眼缝 + 一点火星：锈蚀虫
      ctx.fillStyle = style.trim;
      ctx.fillRect(x + 4, cy - 2, size - 8, 4);
      ctx.fillStyle = style.core;
      ctx.fillRect(x + 5, cy - 1, 3, 2);
      break;
    }
    case 'rat': {
      // 两只发光眼睛：齿轮鼠
      ctx.fillStyle = PALETTE.ink;
      ctx.fillRect(x + 3, cy - 3, size - 6, 6);
      ctx.fillStyle = style.core;
      ctx.fillRect(x + 5, cy - 1, 2, 2);
      ctx.fillRect(x + size - 7, cy - 1, 2, 2);
      break;
    }
    case 'boiler': {
      // 腰上铁箍 + 一颗红色锅炉灯：锅炉壳
      ctx.fillStyle = style.trim;
      ctx.fillRect(x + 2, cy - 2, size - 4, 5);
      ctx.fillStyle = style.core;
      ctx.fillRect(cx - 2, cy - 1, 4, 3);
      break;
    }
    default: {
      break;
    }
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

function drawHpBar(ctx: CanvasRenderingContext2D, unit: UnitState, x: number, y: number, width: number): void {
  const barWidth = Math.max(16, width);
  const ratio = unit.maxHp > 0 ? Math.max(0, Math.min(1, unit.hp / unit.maxHp)) : 0;
  ctx.fillStyle = PALETTE.ink;
  ctx.fillRect(x, y, barWidth, 4);
  ctx.fillStyle = PALETTE.grout;
  ctx.fillRect(x + 1, y + 1, barWidth - 2, 2);
  const fillWidth = Math.round((barWidth - 2) * ratio);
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
