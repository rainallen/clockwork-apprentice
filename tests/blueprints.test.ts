import { describe, expect, it } from 'vitest';
import { BLUEPRINTS, CARDS, blueprintDeck } from '../src/battle/blueprints';
import { UPGRADE_DAMAGE_SCALE, type CardDef, type CardEffect } from '../src/core/cards';

/**
 * 静态内容的护栏测试：牌表与蓝图都是数据，最容易出的错是
 * 「id 拼错 / 数值越界 / 蓝图引用不存在的牌 / 牌库被调用方改脏」。
 */

const ALLOWED_KINDS: readonly CardEffect['kind'][] = [
  'damage',
  'scrapDamage',
  'heal',
  'dash',
  'selfmove',
  'hasten',
  'delay',
  'recycle',
];

const ALL_CARDS: ReadonlyArray<readonly [string, CardDef]> = Object.entries(CARDS);

/** 每张牌按「效果 → 应有的选目标方式」查表（设计文档 Q22 之外的目标一致性）。 */
function expectedTarget(kind: CardEffect['kind']): CardDef['target'] {
  switch (kind) {
    case 'damage':
    case 'scrapDamage':
    case 'dash':
    case 'delay':
      return 'enemy';
    case 'heal':
      return 'ally';
    case 'selfmove':
    case 'hasten':
    case 'recycle':
      return 'none';
  }
}

describe('牌表 CARDS', () => {
  it('10-14 张牌，id 与键一致', () => {
    expect(ALL_CARDS.length).toBeGreaterThanOrEqual(10);
    expect(ALL_CARDS.length).toBeLessThanOrEqual(14);
    for (const [key, def] of ALL_CARDS) {
      expect(def.id).toBe(key);
      expect(key).toMatch(/^[a-z]+(-[a-z]+)*$/);
    }
  });

  it('每张牌都有中文名、一级说明与二级说明', () => {
    for (const [key, def] of ALL_CARDS) {
      expect(def.name.trim(), `${key} 缺名字`).not.toBe('');
      expect(def.desc.trim(), `${key} 缺 desc`).not.toBe('');
      expect(def.upgradedDesc?.trim(), `${key} 缺 upgradedDesc`).not.toBe('');
    }
  });

  it('效果 kind 只在允许的 8 种里，且 target 与效果一致', () => {
    for (const [key, def] of ALL_CARDS) {
      expect(ALLOWED_KINDS, `${key} 的 kind 非法`).toContain(def.effect.kind);
      expect(def.target, `${key} 的 target 与效果不一致`).toBe(expectedTarget(def.effect.kind));
    }
  });

  it('二级说明里的数值 = 一级数值 × 1.5 取整（与 scaleEffect 一致）', () => {
    for (const [key, def] of ALL_CARDS) {
      const effect = def.effect;
      if (effect.kind !== 'damage' && effect.kind !== 'heal' && effect.kind !== 'dash') continue;
      const upgraded = Math.round(effect.amount * UPGRADE_DAMAGE_SCALE);
      expect(def.upgradedDesc, `${key} 的二级数值应为 ${upgraded}`).toContain(String(upgraded));
    }
  });

  it('数值都在 Q22 区间内', () => {
    for (const [key, def] of ALL_CARDS) {
      const effect = def.effect;
      switch (effect.kind) {
        case 'damage':
          expect(effect.amount, `${key} 伤害越界`).toBeGreaterThanOrEqual(4);
          expect(effect.amount, `${key} 伤害越界`).toBeLessThanOrEqual(15);
          expect(effect.range, `${key} 射程越界`).toBeGreaterThanOrEqual(1);
          expect(effect.range, `${key} 射程越界`).toBeLessThanOrEqual(3);
          expect(effect.push, `${key} 推撞越界`).toBeGreaterThanOrEqual(0);
          expect(effect.push, `${key} 推撞越界`).toBeLessThanOrEqual(1);
          break;
        case 'scrapDamage':
          // 弃牌触发：基础值低于同级直伤（后期靠弃牌堆滚起来），perCard 是成长曲线
          expect(effect.base, `${key} 基础伤害越界`).toBeGreaterThanOrEqual(3);
          expect(effect.base, `${key} 基础伤害越界`).toBeLessThanOrEqual(6);
          expect(effect.perCard, `${key} 每张弃牌加成越界`).toBeGreaterThanOrEqual(1);
          expect(effect.perCard, `${key} 每张弃牌加成越界`).toBeLessThanOrEqual(2);
          expect(effect.range, `${key} 射程越界`).toBeGreaterThanOrEqual(1);
          expect(effect.range, `${key} 射程越界`).toBeLessThanOrEqual(3);
          expect(effect.push, `${key} 推撞越界`).toBeGreaterThanOrEqual(0);
          expect(effect.push, `${key} 推撞越界`).toBeLessThanOrEqual(1);
          break;
        case 'recycle':
          break;
        case 'heal':
          expect(effect.amount, `${key} 治疗越界`).toBeGreaterThanOrEqual(4);
          expect(effect.amount, `${key} 治疗越界`).toBeLessThanOrEqual(10);
          expect(effect.range, `${key} 射程越界`).toBeGreaterThanOrEqual(1);
          expect(effect.range, `${key} 射程越界`).toBeLessThanOrEqual(3);
          break;
        case 'dash':
          expect(effect.amount, `${key} 突进伤害越界`).toBeGreaterThanOrEqual(4);
          expect(effect.amount, `${key} 突进伤害越界`).toBeLessThanOrEqual(15);
          expect(effect.distance, `${key} 突进距离越界`).toBeGreaterThanOrEqual(1);
          expect(effect.distance, `${key} 突进距离越界`).toBeLessThanOrEqual(3);
          expect(effect.range, `${key} 突进射程越界`).toBeGreaterThanOrEqual(1);
          expect(effect.range, `${key} 突进射程越界`).toBeLessThanOrEqual(3);
          break;
        case 'selfmove':
          expect(effect.distance, `${key} 位移越界`).toBeGreaterThanOrEqual(1);
          expect(effect.distance, `${key} 位移越界`).toBeLessThanOrEqual(3);
          break;
        case 'hasten':
          expect(effect.steps, `${key} 插队步数越界`).toBeGreaterThanOrEqual(1);
          expect(effect.steps, `${key} 插队步数越界`).toBeLessThanOrEqual(2);
          break;
        case 'delay':
          expect(effect.steps, `${key} 推后步数越界`).toBeGreaterThanOrEqual(1);
          expect(effect.steps, `${key} 推后步数越界`).toBeLessThanOrEqual(2);
          expect(effect.range, `${key} 推后射程越界`).toBeGreaterThanOrEqual(1);
          expect(effect.range, `${key} 推后射程越界`).toBeLessThanOrEqual(3);
          break;
      }
    }
  });
});

describe('蓝图 BLUEPRINTS', () => {
  const EXPECTED_IDS = ['apprentice', 'gearling', 'sentry'];

  it('三套我方蓝图都在，属性对齐现有单位', () => {
    for (const id of EXPECTED_IDS) {
      const blueprint = BLUEPRINTS[id];
      expect(blueprint, `缺蓝图 ${id}`).toBeDefined();
      if (!blueprint) continue;
      expect(blueprint.id).toBe(id);
      expect(blueprint.name.trim()).not.toBe('');
      expect(blueprint.hp).toBeGreaterThanOrEqual(15);
      expect(blueprint.hp).toBeLessThanOrEqual(40);
      expect(blueprint.speed).toBeGreaterThan(0);
      expect(blueprint.moveRange).toBeGreaterThanOrEqual(1);
    }
  });

  it('每套牌库 6-10 张（实际 9），引用的牌都在 CARDS 里', () => {
    for (const id of EXPECTED_IDS) {
      const blueprint = BLUEPRINTS[id];
      if (!blueprint) throw new Error(`缺蓝图 ${id}`);
      expect(blueprint.deck.length).toBeGreaterThanOrEqual(6);
      expect(blueprint.deck.length).toBeLessThanOrEqual(10);
      expect(blueprint.deck.length).toBe(9);
      for (const card of blueprint.deck) {
        expect(Object.prototype.hasOwnProperty.call(CARDS, card.id), `${id} 引用了不存在的牌 ${card.id}`).toBe(true);
        expect([1, 2]).toContain(card.level);
      }
    }
  });

  it('每套 9 张里纯伤害牌不超过 4 张，且至少 1 张非伤害牌', () => {
    for (const id of EXPECTED_IDS) {
      const blueprint = BLUEPRINTS[id];
      if (!blueprint) throw new Error(`缺蓝图 ${id}`);
      const kinds = blueprint.deck.map((card) => CARDS[card.id]?.effect.kind);
      expect(kinds.every((kind) => kind !== undefined), `${id} 有解析不到的牌`).toBe(true);
      const damageCount = kinds.filter((kind) => kind === 'damage').length;
      expect(damageCount, `${id} 纯伤害牌过多`).toBeLessThanOrEqual(4);
      expect(kinds.length - damageCount, `${id} 缺非伤害牌`).toBeGreaterThanOrEqual(1);
    }
  });

  it('蓝图风格：学徒带 hasten、齿轮崽带 delay、哨兵有重击', () => {
    const kindsOf = (id: string): Array<CardEffect['kind'] | undefined> => {
      const blueprint = BLUEPRINTS[id];
      if (!blueprint) throw new Error(`缺蓝图 ${id}`);
      return blueprint.deck.map((card) => CARDS[card.id]?.effect.kind);
    };
    expect(kindsOf('apprentice')).toContain('hasten');
    expect(kindsOf('gearling')).toContain('delay');
    expect(kindsOf('sentry')).toContain('damage');
  });
});

describe('blueprintDeck', () => {
  it('返回牌库副本：改返回值不影响下一次调用', () => {
    const first = blueprintDeck('apprentice');
    expect(first.length).toBe(9);
    const originalId = first[0]?.id;
    const originalLevel = first[0]?.level;

    // 改脏返回的数组：改元素、换 id、push 新牌。
    const head = first[0];
    if (!head) throw new Error('牌库为空');
    head.level = 2;
    head.id = 'grit-slip';
    first.push({ id: 'cut-in', level: 1 });
    first.splice(1, 1);

    const second = blueprintDeck('apprentice');
    expect(second.length).toBe(9);
    expect(second[0]?.id).toBe(originalId);
    expect(second[0]?.level).toBe(originalLevel);
    // 蓝图自身也没被改脏。
    expect(BLUEPRINTS['apprentice']?.deck.length).toBe(9);
    expect(BLUEPRINTS['apprentice']?.deck[0]?.level).toBe(1);
  });

  it('每次调用返回不同数组实例', () => {
    const a = blueprintDeck('sentry');
    const b = blueprintDeck('sentry');
    expect(a).not.toBe(b);
    expect(a[0]).not.toBe(b[0]);
    expect(a).toEqual(b);
  });

  it('未知蓝图 id 直接抛错', () => {
    expect(() => blueprintDeck('no-such-blueprint')).toThrow(/未知蓝图/);
  });
});
