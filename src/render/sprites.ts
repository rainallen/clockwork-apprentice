import { PALETTE, type PaletteKey } from './palette';

/**
 * M5 单位 sprite：程序化像素画。
 *
 * 设计文档 Q6 要求「糙像素」：大颗粒、限制色板、硬边、无圆角无渐变。这里用
 * 16×16 的字符矩阵定义每个蓝图的外形，绘制时按 2× 放大到 32px（正好一格 TILE）。
 * 字符 → 色板键的映射只有 12 个（色板 16 色里地板色不用于单位）。
 *
 * 为什么放代码里而不是图片资产：零外部依赖（发布只带 dist/）、改形即改码、
 * 结构测试能锁住「行数/列数/字符集」，美术升级时整块替换 drawPixelSprite 即可。
 */

/** 一格 sprite 的像素边长（绘制时乘 SPRITE_SCALE 得到 32px = TILE）。 */
export const SPRITE_PIXELS = 16;
export const SPRITE_SCALE = 2;

/** 字符 → 色板键。'.' 表示透明（不画）。 */
const CHAR_COLORS: Record<string, PaletteKey> = {
  k: 'ink', // 描边
  s: 'shadow',
  b: 'brassDark',
  B: 'brass',
  L: 'brassLight',
  r: 'rust',
  R: 'rustLight',
  t: 'steel',
  T: 'steelLight',
  p: 'paper',
  d: 'blood',
  o: 'glow',
};

/** 16 行 × 16 列的像素矩阵；每行必须 16 字符。 */
export type SpriteMatrix = readonly string[];

export const SPRITE_MATRICES: Record<string, SpriteMatrix> = {
  // 钟表学徒：黄铜外套 + 纸色脸 + 右手钢扳手
  apprentice: [
    '................',
    '......kkkk......',
    '.....kBBBBk.....',
    '....kBppppBk....',
    '....kBpkkpBk....',
    '....kBppppBk....',
    '.....kBBBBk.....',
    '....kBBBBBBk....',
    '...kBBkBBkBTk...',
    '...kBBkBBkTTk...',
    '....kBBBBBBk....',
    '....kBBBBBBk....',
    '.....kbBBbk.....',
    '.....kb..bk.....',
    '....kbb..bbk....',
    '................',
  ],
  // 齿轮崽：钢色小个子，发光双眼，两侧齿轮齿
  gearling: [
    '................',
    '................',
    '....kkkkkkkk....',
    '...kTTTTTTTTk...',
    '..kTTokTTkoTTk..',
    '..kTTTTTTTTTTk..',
    '..kkTTTTTTTTkk..',
    '.kokTTkkkkTTkok.',
    '..kkTTkTTkTTkk..',
    '....kTTTTTTk....',
    '....ktTTTTtk....',
    '....ktTTTTtk....',
    '...kttk..kttk...',
    '................',
    '................',
    '................',
  ],
  // 发条哨兵：宽肩重甲，铆接护板，中央钢脊
  sentry: [
    '................',
    '...kkkkkkkkkk...',
    '..kttttttttttk..',
    '.kttkttttttkttk.',
    '.ktBkttttttkBtk.',
    '.ktokttTTttkotk.',
    '.kttkttTTTTtkttk',
    '.kttkttTTTTtkttk',
    '.ktokttttttkotk.',
    '.kttkkttttkkttk.',
    '..kkttttttttkk..',
    '...kttttttttk...',
    '...kttk..kttk...',
    '..ktttk..ktttk..',
    '..kkkkk..kkkkk..',
    '................',
  ],
  // 锈蚀虫：贴地爬虫，前钳 + 一条发光眼缝
  rustmite: [
    '................',
    '................',
    '................',
    '..kk........kk..',
    '.krrk......krrk.',
    '.krrrkkkkkkrrrk.',
    '..krrrrrrrrrrk..',
    '..krrokkkkorrk..',
    '..krrrrrrrrrrk..',
    '...krrkkkkrrk...',
    '..krrk....krrk..',
    '.krk........krk.',
    '.kk..........kk.',
    '................',
    '................',
    '................',
  ],
  // 齿轮鼠：小巧敏捷，尖耳 + 发光红眼
  cograt: [
    '................',
    '................',
    '..kk.......kk...',
    '.kRRk.....kRRk..',
    '.kRRRkkkkkRRRk..',
    '..kRRRRRRRRRk...',
    '..kRokRRkoRRk...',
    '..kRRRRRRRRRk...',
    '...kRRRRRRRk....',
    '...kRRkkkRRk....',
    '....kRRRRRk.....',
    '..kkkRRRRRkkk...',
    '...kRk..kRk.....',
    '..kk....kk......',
    '................',
    '................',
  ],
  // 锅炉壳：圆滚滚的压力罐，钢箍 + 血红炉灯
  boiler: [
    '................',
    '................',
    '......kkkk......',
    '.....krrrrk.....',
    '....krrrrrrk....',
    '...krrrrrrrrk...',
    '...krroddorrk...',
    '..krrrrrrrrrrk..',
    '..krrkkkkkkrrk..',
    '..kttttttttttk..',
    '..krrkkkkkkrrk..',
    '..krrrrrrrrrrk..',
    '...krrrrrrrrk...',
    '....kkkkkkkk....',
    '................',
    '................',
  ],
  // 锅炉巨像（BOSS）：双烟囱 + 满腹血芯，占满整格的压迫感
  'boiler-colossus': [
    '.kk.........kk..',
    '.krk.......krk..',
    '.krkk.....kkrk..',
    '..kkkkkkkkkkkk..',
    '.krrrrrrrrrrrrk.',
    '.krrrrroorrrrrk.',
    '.krroddddddorrk.',
    '.krrodLLLLdorrk.',
    '.krroddddddorrk.',
    '.krrrrroorrrrrk.',
    '.krrkkkkkkkkrrk.',
    '.kttttttttttttk.',
    '.krrkkkkkkkkrrk.',
    '.krrk......krrk.',
    '.kkkk......kkkk.',
    '................',
  ],
  // 拆解者（精英）：细长身高，双锯臂，独眼光
  dismantler: [
    '................',
    '......kkkk......',
    '.....krrrrk.....',
    '.....kRokRk.....',
    '.....kRRRRk.....',
    '...kkkRRRRkkk...',
    '..kttkRRRRkttk..',
    '.kTtkkRRRRkkttk.',
    '.kTk.kRRRRk.kTk.',
    '.kkk.kRRRRk.kkk.',
    '.....kRRRRk.....',
    '.....kRRRRk.....',
    '.....kRkkRk.....',
    '.....krk.krk....',
    '....krrk.krrk...',
    '................',
  ],
  // 巡逻哨塔（精英）：三层塔身，发光透镜，四足底座
  watchtower: [
    '...kkkkkkkkkk...',
    '...kLLLLLLLLk...',
    '...kkkkkkkkkk...',
    '..kttttttttttk..',
    '..kttttttttttk..',
    '..kttoooooottk..',
    '..kttoooooottk..',
    '..kttttttttttk..',
    '...kttttttttk...',
    '...kttttttttk...',
    '...kttkttkttk...',
    '...kttkttkttk...',
    '..kttkkttkkttk..',
    '...kttk..kttk...',
    '..ktttk..ktttk..',
    '..kkkkk..kkkkk..',
  ],
};

/** 取蓝图的 sprite；未知蓝图返回 null（调用方走几何块兜底）。 */
export function getSprite(blueprint: string): SpriteMatrix | null {
  return SPRITE_MATRICES[blueprint] ?? null;
}

/**
 * 把 sprite 画到棋盘上：每个非透明字符一个 scale×scale 硬边方块。
 * 坐标是 sprite 左上角的世界像素；不碰 ctx 状态（save/restore 由调用方管）。
 */
export function drawPixelSprite(
  ctx: CanvasRenderingContext2D,
  matrix: SpriteMatrix,
  x: number,
  y: number,
  scale: number = SPRITE_SCALE,
): void {
  for (let row = 0; row < matrix.length; row += 1) {
    const line = matrix[row];
    if (!line) continue;
    for (let col = 0; col < line.length; col += 1) {
      const char = line[col];
      if (!char || char === '.') continue;
      const colorKey = CHAR_COLORS[char];
      if (!colorKey) continue;
      ctx.fillStyle = PALETTE[colorKey];
      ctx.fillRect(x + col * scale, y + row * scale, scale, scale);
    }
  }
}
