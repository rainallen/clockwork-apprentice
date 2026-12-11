import { describe, expect, it } from 'vitest';
import {
  ENEMY_TEMPLATES,
  enemyPartyFor,
  spawnColumns,
  type EnemyTier,
  type EnemyTemplate,
} from '../src/battle/enemies';
import { SKILLS } from '../src/battle/skills';
import { BOARD_H, BOARD_W } from '../src/core/grid';
import type { SkillId } from '../src/core/types';

/**
 * M4 敌方数据的护栏测试。
 * 这些模板是数据表 + 一个按 seed 展开站位的纯函数，最常出的错是
 * 「id 重了 / 技能 id 拼错 / 数值越界 / 站位重叠或越界 / 同 seed 不可复现」。
 */

const TIERS: readonly EnemyTier[] = ['boss', 'elite', 'normal'];

/** 覆盖多组 seed：0、正负、大数，确保取模/位运算没写歪。 */
const SEEDS: readonly number[] = [0, 1, 7, 42, 1234, 0x7fffffff, -9, 123456789];

/** 板面内所有单位必须互不重叠的键。 */
function tileKeys(party: Array<{ x: number; y: number }>): string[] {
  return party.map((unit) => `${unit.x},${unit.y}`);
}

function byTier(tier: EnemyTier): ReadonlyArray<readonly [string, EnemyTemplate]> {
  return Object.entries(ENEMY_TEMPLATES).filter(([, template]) => template.tier === tier);
}

function templateOf(templateId: string): EnemyTemplate {
  const template = ENEMY_TEMPLATES[templateId];
  if (!template) throw new Error(`站位引用了不存在的模板 ${templateId}`);
  return template;
}

describe('ENEMY_TEMPLATES 数量与分布', () => {
  it('1 boss / 2 elite / ≥3 normal，且 id 唯一、键与 id 一致', () => {
    const all = Object.entries(ENEMY_TEMPLATES);
    expect(byTier('boss')).toHaveLength(1);
    expect(byTier('elite')).toHaveLength(2);
    expect(byTier('normal').length).toBeGreaterThanOrEqual(3);

    const ids = all.map(([, template]) => template.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const [key, template] of all) {
      expect(template.id).toBe(key);
    }
  });

  it('每个模板都有名字、蓝图与机制说明', () => {
    for (const [key, template] of Object.entries(ENEMY_TEMPLATES)) {
      expect(template.name.trim(), `${key} 缺名字`).not.toBe('');
      expect(template.blueprint.trim(), `${key} 缺蓝图`).not.toBe('');
      expect(template.gimmick.trim(), `${key} 缺 gimmick`).not.toBe('');
    }
  });

  it('机制梗按题目要求落地：BOSS 是加压/泄压，拆解者删牌，哨塔列锁定', () => {
    const boss = ENEMY_TEMPLATES['boss-boiler-colossus'];
    expect(boss?.name).toBe('锅炉巨像');
    expect(boss?.gimmick).toContain('加压');
    expect(boss?.gimmick).toContain('泄压');

    const dismantler = ENEMY_TEMPLATES['elite-dismantler'];
    expect(dismantler?.name).toBe('拆解者');
    expect(dismantler?.gimmick).toContain('删除');

    const watchtower = ENEMY_TEMPLATES['elite-watchtower'];
    expect(watchtower?.name).toBe('巡逻哨塔');
    expect(watchtower?.gimmick).toContain('列');
    expect(watchtower?.gimmick).toContain('14');
  });
});

describe('ENEMY_TEMPLATES 技能与数值', () => {
  it('skills 非空，且每个 id 都在 SKILLS 表里', () => {
    for (const [key, template] of Object.entries(ENEMY_TEMPLATES)) {
      expect(template.skills.length, `${key} 没有技能`).toBeGreaterThan(0);
      for (const skillId of template.skills) {
        expect(
          Object.prototype.hasOwnProperty.call(SKILLS, skillId),
          `${key} 引用了不存在的技能 ${skillId}`,
        ).toBe(true);
        // 类型上也只能是现有 7 个之一。
        expect(skillId satisfies SkillId).toBe(skillId);
      }
    }
  });

  it('BOSS 用 ram + claw，HP 60-80、速度 5-7、移动 1-2', () => {
    const bosses = byTier('boss');
    expect(bosses).toHaveLength(1);
    const boss = bosses[0]?.[1];
    if (!boss) throw new Error('缺 BOSS 模板');

    expect(boss.skills).toEqual(expect.arrayContaining(['ram', 'claw']));
    expect(boss.hp).toBeGreaterThanOrEqual(60);
    expect(boss.hp).toBeLessThanOrEqual(80);
    expect(boss.speed).toBeGreaterThanOrEqual(5);
    expect(boss.speed).toBeLessThanOrEqual(7);
    expect(boss.moveRange).toBeGreaterThanOrEqual(1);
    expect(boss.moveRange).toBeLessThanOrEqual(2);
  });

  it('精英：拆解者 HP34-40/速10-12/移3/爪，哨塔 HP40-46/速6-8/移0/铆钉', () => {
    const dismantler = ENEMY_TEMPLATES['elite-dismantler'];
    if (!dismantler) throw new Error('缺拆解者');
    expect(dismantler.hp).toBeGreaterThanOrEqual(34);
    expect(dismantler.hp).toBeLessThanOrEqual(40);
    expect(dismantler.speed).toBeGreaterThanOrEqual(10);
    expect(dismantler.speed).toBeLessThanOrEqual(12);
    expect(dismantler.moveRange).toBe(3);
    expect(dismantler.skills).toEqual(['claw']);

    const watchtower = ENEMY_TEMPLATES['elite-watchtower'];
    if (!watchtower) throw new Error('缺巡逻哨塔');
    expect(watchtower.hp).toBeGreaterThanOrEqual(40);
    expect(watchtower.hp).toBeLessThanOrEqual(46);
    expect(watchtower.speed).toBeGreaterThanOrEqual(6);
    expect(watchtower.speed).toBeLessThanOrEqual(8);
    expect(watchtower.moveRange).toBe(0);
    expect(watchtower.skills).toEqual(['bolt']);
  });

  it('普通档沿用现有三个单位的数据', () => {
    const normal = byTier('normal').map(([, template]) => template);
    const names = normal.map((template) => template.name);
    expect(names).toEqual(expect.arrayContaining(['锈蚀虫', '齿轮鼠', '锅炉壳']));

    const rustmite = normal.find((template) => template.blueprint === 'rustmite');
    expect(rustmite?.hp).toBe(14);
    expect(rustmite?.speed).toBe(10);
    expect(rustmite?.moveRange).toBe(3);
    expect(rustmite?.skills).toEqual(['bite']);

    const cograt = normal.find((template) => template.blueprint === 'cograt');
    expect(cograt?.hp).toBe(10);
    expect(cograt?.speed).toBe(18);
    expect(cograt?.moveRange).toBe(4);
    expect(cograt?.skills).toEqual(['claw']);

    const boiler = normal.find((template) => template.blueprint === 'boiler');
    expect(boiler?.hp).toBe(20);
    expect(boiler?.speed).toBe(6);
    expect(boiler?.moveRange).toBe(2);
    expect(boiler?.skills).toEqual(['ram']);
  });

  it('全表数值区间：HP 按档位、移动力 ≤4、速度 >0', () => {
    for (const [key, template] of Object.entries(ENEMY_TEMPLATES)) {
      const hpRange = template.tier === 'boss' ? [60, 80] : template.tier === 'elite' ? [30, 50] : [10, 25];
      expect(template.hp, `${key} HP 越界`).toBeGreaterThanOrEqual(hpRange[0] ?? 0);
      expect(template.hp, `${key} HP 越界`).toBeLessThanOrEqual(hpRange[1] ?? 0);
      expect(template.moveRange, `${key} 移动力越界`).toBeGreaterThanOrEqual(0);
      expect(template.moveRange, `${key} 移动力越界`).toBeLessThanOrEqual(4);
      expect(template.speed, `${key} 速度越界`).toBeGreaterThan(0);
    }
  });
});

describe('spawnColumns', () => {
  it('BOSS 独占第 7 列，其余档位在 6..7 列', () => {
    expect(spawnColumns('boss')).toEqual({ min: 7, max: 7 });
    for (const tier of ['elite', 'normal'] satisfies EnemyTier[]) {
      const columns = spawnColumns(tier);
      expect(columns.min).toBe(6);
      expect(columns.max).toBe(7);
    }
  });

  it('所有档位的列区间都落在棋盘右侧（x 6..7）', () => {
    for (const tier of TIERS) {
      const columns = spawnColumns(tier);
      expect(columns.min).toBeGreaterThanOrEqual(6);
      expect(columns.max).toBeLessThanOrEqual(7);
      expect(columns.min).toBeLessThanOrEqual(columns.max);
    }
  });
});

describe('enemyPartyFor 阵容与站位', () => {
  it('boss 档：恰好 1 个 BOSS，第 7 列居中（y=2 或 3）', () => {
    for (const seed of SEEDS) {
      const party = enemyPartyFor('boss', seed);
      expect(party).toHaveLength(1);
      const head = party[0];
      if (!head) throw new Error('boss 档没有单位');
      expect(templateOf(head.templateId).tier).toBe('boss');
      expect(head.x).toBe(7);
      expect([2, 3]).toContain(head.y);
    }
  });

  it('elite 档：2-3 个精英，模板 id 都合法', () => {
    for (const seed of SEEDS) {
      const party = enemyPartyFor('elite', seed);
      expect(party.length).toBeGreaterThanOrEqual(2);
      expect(party.length).toBeLessThanOrEqual(3);
      for (const unit of party) {
        expect(templateOf(unit.templateId).tier).toBe('elite');
      }
    }
  });

  it('normal 档：4-6 个普通，模板 id 都合法', () => {
    for (const seed of SEEDS) {
      const party = enemyPartyFor('normal', seed);
      expect(party.length).toBeGreaterThanOrEqual(4);
      expect(party.length).toBeLessThanOrEqual(6);
      for (const unit of party) {
        expect(templateOf(unit.templateId).tier).toBe('normal');
      }
    }
  });

  it('同 seed 两次结果深相等（可复现）', () => {
    for (const tier of TIERS) {
      for (const seed of SEEDS) {
        expect(enemyPartyFor(tier, seed)).toEqual(enemyPartyFor(tier, seed));
      }
    }
  });

  it('不同 seed 的普通档站位至少有一次不同', () => {
    const signatures = new Set(SEEDS.map((seed) => JSON.stringify(enemyPartyFor('normal', seed))));
    expect(signatures.size).toBeGreaterThan(1);
  });

  it('所有档位的站位都在 spawnColumns 内、棋盘内且互不重叠', () => {
    for (const tier of TIERS) {
      const columns = spawnColumns(tier);
      for (const seed of SEEDS) {
        const party = enemyPartyFor(tier, seed);
        for (const unit of party) {
          expect(unit.x, `${tier}/${seed} 站位不在列区间`).toBeGreaterThanOrEqual(columns.min);
          expect(unit.x, `${tier}/${seed} 站位不在列区间`).toBeLessThanOrEqual(columns.max);
          expect(unit.y, `${tier}/${seed} 站位越下界`).toBeGreaterThanOrEqual(0);
          expect(unit.y, `${tier}/${seed} 站位越上界`).toBeLessThan(BOARD_H);
          expect(unit.x, `${tier}/${seed} 站位越右界`).toBeLessThan(BOARD_W);
        }
        const keys = tileKeys(party);
        expect(new Set(keys).size, `${tier}/${seed} 有单位重叠`).toBe(keys.length);
      }
    }
  });

  it('站位都在棋盘右半边（x ≥ 6）', () => {
    for (const tier of TIERS) {
      for (const seed of SEEDS) {
        for (const unit of enemyPartyFor(tier, seed)) {
          expect(unit.x).toBeGreaterThanOrEqual(6);
        }
      }
    }
  });
});
