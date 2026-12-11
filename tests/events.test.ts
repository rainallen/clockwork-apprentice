import { describe, expect, it } from 'vitest';
import { cardInstance, type CardInstance } from '../src/core/cards';
import { CARDS } from '../src/battle/blueprints';
import { drawEvent, formatChoices, EVENTS, type RunEvent } from '../src/run/events';
import type { RunEffect, RunMember } from '../src/run/types';

/** 三个合法单位 id（与事件模块内容约定一致）。 */
const UNIT_IDS = ['u-apprentice', 'u-gearling', 'u-sentry'];

/** 造一个队伍成员，只填本测试关心的字段。 */
function member(unitId: string, blueprint: string): RunMember {
  const deck: CardInstance[] = [cardInstance('wrench-strike')];
  return { unitId, blueprint, deck, hp: 20, maxHp: 26 };
}

/** 真实队伍：主角学徒。 */
const PARTY: RunMember[] = [
  member('u-apprentice', 'apprentice'),
  member('u-gearling', 'gearling'),
  member('u-sentry', 'sentry'),
];

/** 把选项里某类效果的绝对值加起来（与 formatChoices 的口径一致）。 */
function sumOf(effects: readonly RunEffect[], kind: 'gold' | 'heal' | 'damage'): number {
  let total = 0;
  for (const effect of effects) {
    if (effect.kind === 'gold' && kind === 'gold') total += Math.abs(effect.amount);
    if (effect.kind === 'heal' && kind === 'heal') total += Math.abs(effect.amount);
    if (effect.kind === 'damage' && kind === 'damage') total += Math.abs(effect.amount);
  }
  return total;
}

/** 选项里所有效果（不分类型）。 */
function allEffects(): { event: RunEvent; label: string; effect: RunEffect }[] {
  return EVENTS.flatMap((event) =>
    event.choices.flatMap((choice) =>
      choice.effects.map((effect) => ({ event, label: choice.label, effect })),
    ),
  );
}

describe('EVENTS 内容表', () => {
  it('事件数量在 8-12 之间', () => {
    expect(EVENTS.length).toBeGreaterThanOrEqual(8);
    expect(EVENTS.length).toBeLessThanOrEqual(12);
  });

  it('id 唯一、title/text 非空、选项 2-3 个', () => {
    const ids = new Set<string>();
    for (const event of EVENTS) {
      expect(event.id.trim()).not.toBe('');
      expect(event.title.trim()).not.toBe('');
      expect(event.text.trim()).not.toBe('');
      expect(event.choices.length).toBeGreaterThanOrEqual(2);
      expect(event.choices.length).toBeLessThanOrEqual(3);
      ids.add(event.id);
    }
    expect(ids.size).toBe(EVENTS.length);
  });

  it('每个选项的文案非空、effects 非空', () => {
    for (const event of EVENTS) {
      for (const choice of event.choices) {
        expect(choice.label.trim()).not.toBe('');
        expect(choice.effects.length).toBeGreaterThan(0);
      }
    }
  });
});

describe('效果引用合法性', () => {
  it('卡牌效果的 card id 都在 CARDS 里', () => {
    const cardEffects = allEffects().filter(
      ({ effect }) =>
        effect.kind === 'addCard' ||
        effect.kind === 'removeCard' ||
        effect.kind === 'upgradeCard',
    );
    expect(cardEffects.length).toBeGreaterThan(0);
    for (const { effect } of cardEffects) {
      if (effect.kind === 'gold') continue;
      if (effect.kind === 'heal' || effect.kind === 'damage') continue;
      expect(Object.hasOwn(CARDS, effect.card.id)).toBe(true);
      // 事件给/删/升级的都是普通牌，不该凭空造 2 级实例。
      expect(effect.card.level).toBe(1);
    }
  });

  it('unitId 都是三个合法 id 之一', () => {
    const unitEffects = allEffects().filter(({ effect }) => effect.kind !== 'gold');
    expect(unitEffects.length).toBeGreaterThan(0);
    for (const { effect } of unitEffects) {
      if (effect.kind === 'gold') continue;
      expect(UNIT_IDS).toContain(effect.unitId);
    }
  });

  it('只用 RunEffect 的 6 种 kind', () => {
    const kinds = new Set<string>();
    for (const { effect } of allEffects()) kinds.add(effect.kind);
    for (const kind of kinds) {
      expect(['gold', 'heal', 'damage', 'addCard', 'removeCard', 'upgradeCard']).toContain(kind);
    }
  });
});

describe('数值区间', () => {
  it('金币 ±10~50、治疗 5~12、伤害 3~8', () => {
    const effects = allEffects();
    for (const { event, effect } of effects) {
      if (effect.kind === 'gold') {
        const amount = Math.abs(effect.amount);
        expect(amount, `${event.id} 的金钱`).toBeGreaterThanOrEqual(10);
        expect(amount, `${event.id} 的金钱`).toBeLessThanOrEqual(50);
      }
      if (effect.kind === 'heal') {
        expect(effect.amount, `${event.id} 的治疗`).toBeGreaterThanOrEqual(5);
        expect(effect.amount, `${event.id} 的治疗`).toBeLessThanOrEqual(12);
      }
      if (effect.kind === 'damage') {
        expect(effect.amount, `${event.id} 的伤害`).toBeGreaterThanOrEqual(3);
        expect(effect.amount, `${event.id} 的伤害`).toBeLessThanOrEqual(8);
      }
    }
  });

  it('同一选项内的金币效果合计仍不超过 50', () => {
    for (const event of EVENTS) {
      for (const choice of event.choices) {
        expect(Math.abs(sumOf(choice.effects, 'gold'))).toBeLessThanOrEqual(50);
      }
    }
  });
});

describe('drawEvent', () => {
  it('同一 seed+tick 两次结果相同', () => {
    for (const [seed, tick] of [
      [1, 0],
      [12345, 7],
      [0, 30],
      [0xffffffff, 99],
    ] as const) {
      const a = drawEvent(seed, tick);
      const b = drawEvent(seed, tick);
      expect(a.id).toBe(b.id);
    }
  });

  it('不同 tick 至少能抽到 3 个不同事件（扫 0..30）', () => {
    for (const seed of [0, 1, 7, 12345]) {
      const seen = new Set<string>();
      for (let tick = 0; tick <= 30; tick += 1) seen.add(drawEvent(seed, tick).id);
      expect(seen.size, `seed=${seed}`).toBeGreaterThanOrEqual(3);
    }
  });

  it('抽到的事件都在 EVENTS 里且内容完整', () => {
    const known = new Set(EVENTS.map((event) => event.id));
    for (let tick = 0; tick <= 60; tick += 1) {
      const event = drawEvent(424242, tick);
      expect(known.has(event.id)).toBe(true);
      expect(event.choices.length).toBeGreaterThanOrEqual(2);
    }
  });

  it('足够多的 tick 能覆盖到每一个事件', () => {
    const seen = new Set<string>();
    for (let tick = 0; tick < 400; tick += 1) seen.add(drawEvent(2026, tick).id);
    expect(seen.size).toBe(EVENTS.length);
  });
});

describe('formatChoices', () => {
  it('返回条数等于选项数、每项非空', () => {
    for (const event of EVENTS) {
      const labels = formatChoices(event, PARTY);
      expect(labels.length).toBe(event.choices.length);
      for (const label of labels) {
        expect(label.trim()).not.toBe('');
        // 占位符必须全部被替换掉，残留 { 说明内容写错了。
        expect(label).not.toContain('{');
        expect(label).not.toContain('}');
      }
    }
  });

  it('数值占位符换成该选项效果的合计', () => {
    for (const event of EVENTS) {
      const labels = formatChoices(event, PARTY);
      event.choices.forEach((choice, index) => {
        const label = labels[index];
        expect(label).toBeDefined();
        if (label === undefined) return;
        for (const kind of ['gold', 'heal', 'damage'] as const) {
          if (!choice.label.includes(`{${kind}}`)) continue;
          const total = sumOf(choice.effects, kind);
          expect(total).toBeGreaterThan(0);
          expect(label).toContain(String(total));
        }
      });
    }
  });

  it('队友不在队里时 {unit} 回落为「同伴」', () => {
    const withUnit = EVENTS.filter((event) =>
      event.choices.some((choice) => choice.label.includes('{unit}')),
    );
    expect(withUnit.length).toBeGreaterThan(0);

    const empty = withUnit.flatMap((event) => formatChoices(event, []));
    expect(empty.length).toBeGreaterThan(0);
    for (const label of empty) {
      // 空队伍也要给出可读文案，不能留下空白或抛错。
      expect(label.trim()).not.toBe('');
    }

    const party = withUnit.flatMap((event) => formatChoices(event, PARTY));
    for (const label of party) expect(label).not.toContain('{unit}');
  });

  it('没有占位符的文案原样返回', () => {
    const plain = EVENTS.find((event) =>
      event.choices.some((choice) => !choice.label.includes('{')),
    );
    expect(plain).toBeDefined();
    if (plain === undefined) return;
    const labels = formatChoices(plain, PARTY);
    const plainIndex = plain.choices.findIndex((choice) => !choice.label.includes('{'));
    const choice = plain.choices[plainIndex];
    expect(choice).toBeDefined();
    if (choice === undefined) return;
    expect(labels[plainIndex]).toBe(choice.label);
  });
});
