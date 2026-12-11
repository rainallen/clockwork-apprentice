import { describe, expect, it } from 'vitest';
import { BLUEPRINTS, CARDS } from '../src/battle/blueprints';
import { rewardPool } from '../src/meta/progression';
import {
  createMeta,
  DEFAULT_UNLOCKED,
  deserializeMeta,
  grantRunResult,
  META_VERSION,
  serializeMeta,
  tryUnlock,
  unlockCost,
  unlockEntries,
  type MetaState,
} from '../src/meta/unlocks';

/** 可解锁蓝图：BLUEPRINTS 里不在默认集合中的那些。 */
const UNLOCKABLE_BLUEPRINTS = Object.keys(BLUEPRINTS).filter(
  (id) => !DEFAULT_UNLOCKED.blueprints.includes(id),
);

/** 给 meta 塞点数，方便测「够/不够」。 */
function withPoints(points: number): MetaState {
  return { ...createMeta(), points };
}

describe('createMeta', () => {
  it('新存档：点数与局数为 0，解锁列表等于默认', () => {
    const meta = createMeta();
    expect(meta.version).toBe(META_VERSION);
    expect(meta.points).toBe(0);
    expect(meta.runs).toBe(0);
    expect(meta.nodesCleared).toBe(0);
    expect(meta.unlockedBlueprints).toEqual(DEFAULT_UNLOCKED.blueprints);
    expect(meta.unlockedCards).toEqual(DEFAULT_UNLOCKED.cards);
  });

  it('默认解锁：蓝图 apprentice + gearling，卡牌为空', () => {
    expect(DEFAULT_UNLOCKED.blueprints).toEqual(['apprentice', 'gearling']);
    expect(DEFAULT_UNLOCKED.cards).toEqual([]);
    // 默认项必须真的存在于内容表里，否则界面会显示不存在的条目。
    for (const id of DEFAULT_UNLOCKED.blueprints) expect(BLUEPRINTS[id]).toBeDefined();
  });

  it('解锁价：蓝图 30 点、卡牌 10 点', () => {
    expect(unlockCost('blueprint')).toBe(30);
    expect(unlockCost('card')).toBe(10);
  });

  it('createMeta 返回的列表是副本，改它不会污染 DEFAULT_UNLOCKED', () => {
    const meta = createMeta();
    meta.unlockedBlueprints.push('sentry');
    expect(DEFAULT_UNLOCKED.blueprints).toEqual(['apprentice', 'gearling']);
  });
});

describe('unlockEntries', () => {
  it('包含全部可解锁蓝图与全部卡牌，顺序是蓝图在前', () => {
    const entries = unlockEntries(createMeta());
    const expectedIds = [...UNLOCKABLE_BLUEPRINTS, ...Object.keys(CARDS)];

    expect(entries.map((entry) => entry.id)).toEqual(expectedIds);
    expect(entries.filter((entry) => entry.kind === 'blueprint').map((entry) => entry.id)).toEqual(
      UNLOCKABLE_BLUEPRINTS,
    );
    expect(entries.filter((entry) => entry.kind === 'card').length).toBe(Object.keys(CARDS).length);
    // 默认解锁的蓝图不可购买，不应出现在可解锁列表里。
    for (const id of DEFAULT_UNLOCKED.blueprints) {
      expect(entries.some((entry) => entry.id === id)).toBe(false);
    }
  });

  it('条目带中文名与对应轨的单价', () => {
    const entries = unlockEntries(createMeta());
    for (const entry of entries) {
      const expectedName =
        entry.kind === 'blueprint' ? BLUEPRINTS[entry.id]?.name : CARDS[entry.id]?.name;
      expect(entry.name).toBe(expectedName);
      expect(entry.cost).toBe(unlockCost(entry.kind));
    }
  });

  it('点数够 affordable:true、不够 false；卡池内的牌默认就算已解锁', () => {
    const poor = createMeta(); // 0 点
    // M4 语义变更：卡池 = 已解锁蓝图的起步牌 ∪ 显式解锁的卡。
    // 默认蓝图（apprentice/gearling）的牌天然在池里，标 unlocked 防止浪费点数。
    const poorEntries = unlockEntries(poor);
    for (const entry of poorEntries) {
      if (entry.kind === 'blueprint') expect(entry.unlocked).toBe(false);
      else expect(entry.unlocked).toBe(rewardPool(poor).includes(entry.id));
    }
    expect(poorEntries.every((entry) => entry.affordable === false)).toBe(true);

    const rich = withPoints(100);
    expect(unlockEntries(rich).every((entry) => entry.affordable === true)).toBe(true);

    // 只有 10 点：卡牌买得起，蓝图（30）买不起。
    const ten = withPoints(10);
    const tenEntries = unlockEntries(ten);
    for (const entry of tenEntries) {
      expect(entry.affordable).toBe(entry.kind === 'card');
    }

    // 不在默认卡池里的牌（sentry 独有的重锤砸击）默认 locked。
    const heavy = unlockEntries(poor).find((entry) => entry.id === 'heavy-hammer');
    expect(heavy?.unlocked).toBe(false);

    // 显式解锁的卡牌标 unlocked:true。
    const unlocked = { ...rich, unlockedCards: ['heavy-hammer'] };
    const target = unlockEntries(unlocked).find((entry) => entry.id === 'heavy-hammer');
    expect(target?.unlocked).toBe(true);
  });
});

describe('tryUnlock', () => {
  it('点数足够：成功、扣点、列表新增，且不动另一条轨', () => {
    const meta = withPoints(45);
    const result = tryUnlock(meta, 'blueprint', 'sentry');

    expect(result.ok).toBe(true);
    expect(result.meta.points).toBe(15);
    expect(result.meta.unlockedBlueprints).toEqual(['apprentice', 'gearling', 'sentry']);
    expect(result.meta.unlockedCards).toEqual([]);
    expect(result.log.length).toBeGreaterThan(0);

    // 卡牌轨同理，正好花光也算成功。
    const cardResult = tryUnlock(withPoints(10), 'card', 'heavy-hammer');
    expect(cardResult.ok).toBe(true);
    expect(cardResult.meta.points).toBe(0);
    expect(cardResult.meta.unlockedCards).toEqual(['heavy-hammer']);
    expect(cardResult.meta.unlockedBlueprints).toEqual(DEFAULT_UNLOCKED.blueprints);
  });

  it('重复解锁：失败且 meta 不变', () => {
    const meta = withPoints(100);
    // heavy-hammer 只在哨兵的起步牌里，默认卡池没有，第一次能买
    const first = tryUnlock(meta, 'card', 'heavy-hammer');
    expect(first.ok).toBe(true);

    const again = tryUnlock(first.meta, 'card', 'heavy-hammer');
    expect(again.ok).toBe(false);
    expect(again.meta).toBe(first.meta);
    expect(again.meta.points).toBe(90);
  });

  it('卡池里已有的牌（随默认蓝图来的）不卖：失败且 meta 不变', () => {
    const meta = withPoints(100);
    // spark-shot 在齿轮崽的起步牌里，默认就在卡池，单独解锁是浪费点数。
    const result = tryUnlock(meta, 'card', 'spark-shot');
    expect(result.ok).toBe(false);
    expect(result.meta).toBe(meta);
    expect(result.log).toContain('卡池');
  });

  it('点数不足：失败、说明差多少、meta 完全不变', () => {
    const meta = withPoints(25);
    const result = tryUnlock(meta, 'blueprint', 'sentry');

    expect(result.ok).toBe(false);
    expect(result.meta).toBe(meta);
    expect(result.meta.points).toBe(25);
    expect(result.meta.unlockedBlueprints).toEqual(DEFAULT_UNLOCKED.blueprints);
    expect(result.log).toContain('5');
  });

  it('未知 id / 不存在的轨内条目：失败且 meta 不变', () => {
    const meta = withPoints(1000);
    expect(tryUnlock(meta, 'blueprint', 'nope').ok).toBe(false);
    expect(tryUnlock(meta, 'blueprint', 'nope').meta).toBe(meta);
    expect(tryUnlock(meta, 'card', 'nope').ok).toBe(false);
    // 卡牌 id 不能拿去当蓝图解锁。
    expect(tryUnlock(meta, 'blueprint', 'wrench-strike').ok).toBe(false);
    expect(meta.points).toBe(1000);
    expect(meta.unlockedBlueprints).toEqual(DEFAULT_UNLOCKED.blueprints);
    expect(meta.unlockedCards).toEqual([]);
  });
});

describe('grantRunResult', () => {
  it('胜利：60 + 每节点 4 点', () => {
    expect(grantRunResult(createMeta(), { victory: true, nodesCleared: 0 }).pointsGained).toBe(60);
    expect(grantRunResult(createMeta(), { victory: true, nodesCleared: 5 }).pointsGained).toBe(80);
  });

  it('失败也给保底：10 + 每节点 2 点，且必定 > 0', () => {
    const zero = grantRunResult(createMeta(), { victory: false, nodesCleared: 0 });
    expect(zero.pointsGained).toBe(10);
    expect(zero.pointsGained).toBeGreaterThan(0);
    expect(grantRunResult(createMeta(), { victory: false, nodesCleared: 7 }).pointsGained).toBe(24);
  });

  it('累计：点数、局数、通过节点数都叠加上去', () => {
    const meta = withPoints(30);
    const first = grantRunResult(meta, { victory: true, nodesCleared: 4 });
    expect(first.meta.points).toBe(30 + 76);
    expect(first.meta.runs).toBe(1);
    expect(first.meta.nodesCleared).toBe(4);

    const second = grantRunResult(first.meta, { victory: false, nodesCleared: 3 });
    expect(second.meta.points).toBe(106 + 16);
    expect(second.meta.runs).toBe(2);
    expect(second.meta.nodesCleared).toBe(7);
  });

  it('负数 / 非整数节点数按下限修正，点数不会是小数或负增长', () => {
    const result = grantRunResult(createMeta(), { victory: true, nodesCleared: -5 });
    expect(result.pointsGained).toBe(60);
    expect(result.meta.nodesCleared).toBe(0);
  });
});

describe('纯函数性', () => {
  it('tryUnlock / grantRunResult / unlockEntries 都不修改入参', () => {
    const meta = withPoints(100);
    meta.unlockedCards = ['wrench-strike'];
    const snapshot = structuredClone(meta);

    tryUnlock(meta, 'blueprint', 'sentry');
    tryUnlock(meta, 'card', 'heavy-hammer');
    grantRunResult(meta, { victory: true, nodesCleared: 6 });
    unlockEntries(meta);

    expect(meta).toEqual(snapshot);
    // 数组也必须是新引用，不能与入参共享。
    const success = tryUnlock(meta, 'card', 'heavy-hammer');
    expect(success.ok).toBe(true);
    expect(success.meta.unlockedCards).not.toBe(meta.unlockedCards);
    expect(success.meta.unlockedCards).toEqual(['wrench-strike', 'heavy-hammer']);
    expect(meta.unlockedCards).toEqual(['wrench-strike']);
  });
});

describe('serializeMeta / deserializeMeta', () => {
  it('往返深相等', () => {
    const meta: MetaState = {
      version: META_VERSION,
      points: 42,
      unlockedBlueprints: ['apprentice', 'gearling', 'sentry'],
      unlockedCards: ['wrench-strike', 'grit-slip'],
      runs: 3,
      nodesCleared: 17,
    };
    const restored = deserializeMeta(serializeMeta(meta));
    expect(restored).not.toBeNull();
    expect(restored).toEqual(meta);
  });

  it('新存档也能往返', () => {
    const meta = createMeta();
    expect(deserializeMeta(serializeMeta(meta))).toEqual(meta);
  });

  it('坏 JSON / 非对象直接拒绝', () => {
    expect(deserializeMeta('{not json')).toBeNull();
    expect(deserializeMeta('null')).toBeNull();
    expect(deserializeMeta('[]')).toBeNull();
    expect(deserializeMeta('123')).toBeNull();
  });

  it('版本号不符拒绝（不静默迁移）', () => {
    const raw = JSON.parse(serializeMeta(createMeta())) as Record<string, unknown>;
    raw.version = 999;
    expect(deserializeMeta(JSON.stringify(raw))).toBeNull();
  });

  it('计数字段为负 / 非整数 / 非数字都拒绝', () => {
    const base = JSON.parse(serializeMeta(createMeta())) as Record<string, unknown>;

    for (const field of ['points', 'runs', 'nodesCleared'] as const) {
      const negative = structuredClone(base);
      negative[field] = -1;
      expect(deserializeMeta(JSON.stringify(negative))).toBeNull();

      const fractional = structuredClone(base);
      fractional[field] = 1.5;
      expect(deserializeMeta(JSON.stringify(fractional))).toBeNull();

      const notNumber = structuredClone(base);
      notNumber[field] = '3';
      expect(deserializeMeta(JSON.stringify(notNumber))).toBeNull();
    }
  });

  it('解锁列表里有未知 id 拒绝', () => {
    const base = JSON.parse(serializeMeta(createMeta())) as Record<string, unknown>;

    const badBlueprint = structuredClone(base);
    badBlueprint.unlockedBlueprints = ['apprentice', 'gearling', 'not-a-blueprint'];
    expect(deserializeMeta(JSON.stringify(badBlueprint))).toBeNull();

    const badCard = structuredClone(base);
    badCard.unlockedCards = ['not-a-card'];
    expect(deserializeMeta(JSON.stringify(badCard))).toBeNull();

    // 卡牌 id 混进蓝图列表也要拒绝（两条轨不能串）。
    const crossed = structuredClone(base);
    crossed.unlockedBlueprints = ['apprentice', 'gearling', 'wrench-strike'];
    expect(deserializeMeta(JSON.stringify(crossed))).toBeNull();

    // 列表不是字符串数组也拒绝。
    const notArray = structuredClone(base);
    notArray.unlockedCards = 'wrench-strike';
    expect(deserializeMeta(JSON.stringify(notArray))).toBeNull();

    const notString = structuredClone(base);
    notString.unlockedCards = [42];
    expect(deserializeMeta(JSON.stringify(notString))).toBeNull();
  });

  it('列表项重复拒绝', () => {
    const base = JSON.parse(serializeMeta(createMeta())) as Record<string, unknown>;

    const dupBlueprint = structuredClone(base);
    dupBlueprint.unlockedBlueprints = ['apprentice', 'apprentice', 'gearling'];
    expect(deserializeMeta(JSON.stringify(dupBlueprint))).toBeNull();

    const dupCard = structuredClone(base);
    dupCard.unlockedCards = ['spark-shot', 'spark-shot'];
    expect(deserializeMeta(JSON.stringify(dupCard))).toBeNull();
  });

  it('缺默认解锁项算坏档', () => {
    const base = JSON.parse(serializeMeta(createMeta())) as Record<string, unknown>;

    for (const missing of DEFAULT_UNLOCKED.blueprints) {
      const broken = structuredClone(base);
      broken.unlockedBlueprints = DEFAULT_UNLOCKED.blueprints.filter((id) => id !== missing);
      expect(deserializeMeta(JSON.stringify(broken))).toBeNull();
    }

    // 缺字段同样拒绝。
    const noBlueprints = { ...base };
    delete (noBlueprints as Partial<typeof base>).unlockedBlueprints;
    expect(deserializeMeta(JSON.stringify(noBlueprints))).toBeNull();
  });
});
