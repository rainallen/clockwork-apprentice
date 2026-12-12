import type { EnemyGimmick, SkillId } from '../core/types';
import { BOARD_H } from '../core/grid';
import { createRng } from './deck';

/**
 * M4 敌方单位数据：普通 / 精英 / BOSS 三档模板，以及按档位生成一场战斗的站位。
 *
 * 设计文档 Q6 的「每个敌人是一个机制梗」落在这里：每个模板的 gimmick 就是它
 * 唯一那一条记忆点，数值与技能围绕那一条服务，不堆第二套机制。
 * Q18（主角倒下=整局失败）不改变敌人规则，只要求 BOSS 的爆发别一次打穿主角。
 *
 * 数据层只管「是什么」，不认渲染与战斗结算；模板展开成单位由装配方完成。
 */

export type EnemyTier = 'normal' | 'elite' | 'boss';

export interface EnemyTemplate {
  /** 单位 id 前缀，例如 'boss-boiler-colossus'。 */
  id: string;
  name: string;
  /** 蓝图 id，用于选 sprite 与属性来源；自创蓝图用 'boiler-colossus' 这类新 id 即可。 */
  blueprint: string;
  tier: EnemyTier;
  hp: number;
  speed: number;
  moveRange: number;
  /** 只能用已有 SkillId。 */
  skills: SkillId[];
  /** 一句话机制说明，给 BOSS 名牌 UI 显示。 */
  gimmick: string;
  /** 机制梗的机器可读键；结算逻辑按它分流（battle/gimmicks.ts）。普通单位不挂。 */
  gimmickKey?: EnemyGimmick;
}

/**
 * 全部敌方模板。键与模板的 id 一致（模板 id 同时是「单位 id 前缀」）。
 * 数值区间对齐设计文档 Q22 的中数字骨架，并给同档位留出可调空间。
 */
export const ENEMY_TEMPLATES: Record<string, EnemyTemplate> = {
  'boss-boiler-colossus': {
    id: 'boss-boiler-colossus',
    name: '锅炉巨像',
    blueprint: 'boiler-colossus',
    tier: 'boss',
    hp: 72,
    speed: 6,
    moveRange: 2,
    skills: ['ram', 'claw'],
    gimmick: '每两轮加压一层，3 层满则全场 12 伤害；被攻击时加压层数不减少，但每损失 20 点生命会泄压一层',
    gimmickKey: 'pressure',
  },
  'elite-dismantler': {
    id: 'elite-dismantler',
    name: '拆解者',
    blueprint: 'dismantler',
    tier: 'elite',
    hp: 36,
    speed: 11,
    moveRange: 3,
    skills: ['claw'],
    gimmick: '每次命中永久删除目标牌库里随机 1 张牌（本场有效）',
    gimmickKey: 'dismantle',
  },
  'elite-watchtower': {
    id: 'elite-watchtower',
    name: '巡逻哨塔',
    blueprint: 'watchtower',
    tier: 'elite',
    hp: 44,
    speed: 7,
    moveRange: 0,
    skills: ['bolt'],
    gimmick: '每轮锁定自己所在列的一格，站在该格的我方单位在它行动时受 14 伤害',
    gimmickKey: 'lockcolumn',
  },
  'normal-rustmite': {
    id: 'normal-rustmite',
    name: '锈蚀虫',
    blueprint: 'rustmite',
    tier: 'normal',
    hp: 14,
    speed: 10,
    moveRange: 3,
    skills: ['bite'],
    gimmick: '贴脸啃咬：相邻一格 6 点伤害，逼你先处理最近的威胁',
  },
  'normal-cograt': {
    id: 'normal-cograt',
    name: '齿轮鼠',
    blueprint: 'cograt',
    tier: 'normal',
    hp: 10,
    speed: 18,
    moveRange: 4,
    skills: ['claw'],
    gimmick: '全表最快：速度 18 抢在所有人之前动，脆但很难被先手清掉',
  },
  'normal-boiler': {
    id: 'normal-boiler',
    name: '锅炉壳',
    blueprint: 'boiler',
    tier: 'normal',
    hp: 20,
    speed: 6,
    moveRange: 2,
    skills: ['ram'],
    gimmick: '慢速肉盾：撞击带推开，把站位不紧的我方单位顶出队形',
  },
};

/** 各档位的模板 id 清单（顺序即生成时的轮转顺序，故意写死，便于测试与调参）。 */
const TEMPLATE_IDS: Record<EnemyTier, readonly string[]> = {
  boss: ['boss-boiler-colossus'],
  elite: ['elite-dismantler', 'elite-watchtower'],
  normal: ['normal-rustmite', 'normal-cograt', 'normal-boiler'],
};

/**
 * 把模板展开成生成位置列表时用到的「合法站位区」，供测试断言。
 * 敌方一律站在棋盘右侧：BOSS 独占第 7 列，精英与普通分布在 6..7 列。
 */
export function spawnColumns(tier: EnemyTier): { min: number; max: number } {
  return tier === 'boss' ? { min: 7, max: 7 } : { min: 6, max: 7 };
}

/** 取第 index 个模板 id，超出清单长度就轮转回来（同档位可重复出现）。 */
function cyclePick(ids: readonly string[], index: number): string {
  const id = ids[index % ids.length];
  if (id === undefined) throw new Error('敌方模板清单为空');
  return id;
}

/** 原地 Fisher–Yates，只用传入的 rng，保证同 seed 同结果。 */
function shuffle<T>(list: T[], rng: () => number): T[] {
  for (let i = list.length - 1; i > 0; i -= 1) {
    // rng 约定 0..1，夹一下防止实现返回 1 时越界。
    const j = Math.floor(Math.min(Math.max(rng(), 0), 0.999999) * (i + 1));
    const a = list[i];
    const b = list[j];
    if (a === undefined || b === undefined) continue;
    list[i] = b;
    list[j] = a;
  }
  return list;
}

/** 这一档位出几个单位：BOSS 1 个，精英 2-3 个，普通 4-6 个（Q5 的小盘高密）。 */
function partySize(tier: EnemyTier, rng: () => number): number {
  switch (tier) {
    case 'boss':
      return 1;
    case 'elite':
      return 2 + (rng() < 0.5 ? 0 : 1);
    case 'normal':
      return 4 + Math.floor(Math.min(Math.max(rng(), 0), 0.999999) * 3);
  }
}

/** 棋盘右侧的全部空格，打乱后按顺序取，天然不重叠。 */
function rightSideSlots(tier: EnemyTier, rng: () => number): Array<{ x: number; y: number }> {
  const { min, max } = spawnColumns(tier);
  const slots: Array<{ x: number; y: number }> = [];
  for (let x = min; x <= max; x += 1) {
    for (let y = 0; y < BOARD_H; y += 1) {
      slots.push({ x, y });
    }
  }
  return shuffle(slots, rng);
}

/**
 * 按档位生成一场战斗的敌人站位（1 boss 或 2-3 精英 或 4-6 普通）。
 * 同一个 seed 必得同一结果：随机只走 createRng(seed)，不碰 Math.random。
 */
export function enemyPartyFor(
  tier: EnemyTier,
  seed: number,
): Array<{ templateId: string; x: number; y: number }> {
  const rng = createRng(seed >>> 0);
  const ids = TEMPLATE_IDS[tier];
  const count = partySize(tier, rng);

  if (tier === 'boss') {
    // BOSS 固定第 7 列居中：两个候选格之间按 seed 定一个，避免永远同一个朝向。
    const y = rng() < 0.5 ? 2 : 3;
    return [{ templateId: cyclePick(ids, 0), x: 7, y }];
  }

  // 模板顺序也随 seed 打乱，避免每次都是同一个精英/普通组合。
  const order = shuffle([...ids], rng);
  const slots = rightSideSlots(tier, rng);

  const party: Array<{ templateId: string; x: number; y: number }> = [];
  for (let i = 0; i < count; i += 1) {
    const slot = slots[i];
    if (!slot) break;
    party.push({ templateId: cyclePick(order, i), x: slot.x, y: slot.y });
  }
  return party;
}
