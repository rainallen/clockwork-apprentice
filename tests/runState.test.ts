import { describe, expect, it } from 'vitest';
import { BLUEPRINTS, CARDS } from '../src/battle/blueprints';
import { cardInstance } from '../src/core/cards';
import {
  applyEffects,
  availableNodes,
  completeNode,
  createRun,
  deserializeRun,
  enterNode,
  isRunFinished,
  memberOf,
  rollRewardCards,
  serializeRun,
} from '../src/run/runState';
import { RUN_VERSION, type RunState } from '../src/run/types';

const SEED = 42;

/** 存档里会被测试改坏的字段（只描述用得到的那部分结构）。 */
interface RawRun {
  version: number;
  seed: number;
  rngTick: number;
  layer: number;
  gold: number;
  currentNodeId: string | null;
  clearedNodeIds: string[];
  map: {
    layers: {
      id: string;
      layer: number;
      kind: string;
      x: number;
      next: string[];
    }[][];
  };
  party: {
    unitId: string;
    blueprint: string;
    hp: number;
    maxHp: number;
    deck: { id: string; level: number }[];
  }[];
}

/** 从存档字符串拿一份可随意改坏的对象。 */
function rawOf(run: RunState): RawRun {
  return JSON.parse(serializeRun(run)) as RawRun;
}

describe('runState · 建局', () => {
  it('createRun(42)：三人、每人 9 张牌、layer 0、金币 0，同 seed 深度相等', () => {
    const run = createRun(SEED);

    expect(run.version).toBe(RUN_VERSION);
    expect(run.seed).toBe(SEED);
    expect(run.rngTick).toBe(0);
    expect(run.party).toHaveLength(3);
    expect(run.party.map((member) => member.blueprint)).toEqual([
      'apprentice',
      'gearling',
      'sentry',
    ]);

    const unitIds = new Set(run.party.map((member) => member.unitId));
    expect(unitIds.size).toBe(3);

    for (const member of run.party) {
      expect(member.deck).toHaveLength(9);
      expect(member.hp).toBe(member.maxHp);
      expect(member.maxHp).toBe(BLUEPRINTS[member.blueprint]?.hp);
    }

    expect(run.layer).toBe(0);
    expect(run.gold).toBe(0);
    expect(run.currentNodeId).toBeNull();
    expect(run.clearedNodeIds).toEqual([]);
    expect(run.map.layers.length).toBeGreaterThanOrEqual(4);

    expect(createRun(SEED)).toEqual(run);
    // 不传 seed 也能开局，且种子是非负整数
    const randomRun = createRun();
    expect(Number.isInteger(randomRun.seed)).toBe(true);
    expect(randomRun.seed).toBeGreaterThanOrEqual(0);
  });
});

describe('runState · 选路', () => {
  it('开局只有起点；enterNode 拒绝不可达节点且状态不变', () => {
    const run = createRun(SEED);
    const available = availableNodes(run);
    expect(available).toHaveLength(1);
    expect(available[0]?.layer).toBe(0);

    const before = serializeRun(run);
    const far = run.map.layers[1]?.[0];
    expect(far).toBeDefined();
    expect(enterNode(run, far?.id ?? '')).toBe(false);
    expect(enterNode(run, 'no-such-node')).toBe(false);
    // 起点之外的同层节点也不可达
    expect(enterNode(run, 'n0-1')).toBe(false);

    expect(run.currentNodeId).toBeNull();
    expect(run.layer).toBe(0);
    expect(serializeRun(run)).toBe(before);
  });

  it('进入 → 完成 → 记录 clearedNodeIds，可去节点变成后续节点', () => {
    const run = createRun(SEED);
    const start = availableNodes(run)[0];
    expect(start).toBeDefined();
    if (!start) return;

    expect(start.next.length).toBeGreaterThan(0);
    expect(enterNode(run, start.id)).toBe(true);
    expect(run.currentNodeId).toBe(start.id);
    expect(run.layer).toBe(0);

    expect(completeNode(run)).toEqual(start);
    expect(run.clearedNodeIds).toEqual([start.id]);
    expect(run.currentNodeId).toBeNull();

    const next = availableNodes(run);
    expect(next.map((node) => node.id)).toEqual(start.next);
    expect(next.every((node) => node.layer === 1)).toBe(true);
    // 没有正在进行的节点时再结算返回 null
    expect(completeNode(run)).toBeNull();
  });

  it('一路走到最后一层后 isRunFinished 为 true', () => {
    const run = createRun(SEED);
    let guard = 0;

    while (!isRunFinished(run) && guard < 60) {
      guard += 1;
      const choices = availableNodes(run);
      expect(choices.length).toBeGreaterThan(0);
      const next = choices[0];
      if (!next) break;
      expect(enterNode(run, next.id)).toBe(true);
      expect(completeNode(run)?.id).toBe(next.id);
    }

    expect(isRunFinished(run)).toBe(true);
    expect(run.layer).toBe(run.map.layers.length - 1);
    expect(availableNodes(run)).toEqual([]);
    // 通关后不能再凭空进入节点
    expect(enterNode(run, 'n0-0')).toBe(false);
  });
});

describe('runState · 效果结算', () => {
  it('金币：加 / 扣 / 扣到不足时失败且金币不变', () => {
    const run = createRun(SEED);

    const [gain] = applyEffects(run, [{ kind: 'gold', amount: 30 }]);
    expect(gain?.ok).toBe(true);
    expect(gain?.log.length).toBeGreaterThan(0);
    expect(run.gold).toBe(30);

    const [spend] = applyEffects(run, [{ kind: 'gold', amount: -12 }]);
    expect(spend?.ok).toBe(true);
    expect(run.gold).toBe(18);

    const [fail] = applyEffects(run, [{ kind: 'gold', amount: -100 }]);
    expect(fail?.ok).toBe(false);
    expect(fail?.log).toContain('金币不足');
    expect(run.gold).toBe(18);

    // 0 金币不算失败
    const [zero] = applyEffects(run, [{ kind: 'gold', amount: 0 }]);
    expect(zero?.ok).toBe(true);
    expect(run.gold).toBe(18);
  });

  it('heal 不超过 maxHp；damage 不低于 0；未知成员失败', () => {
    const run = createRun(SEED);
    const member = memberOf(run, 'u-apprentice');
    expect(member).toBeDefined();
    if (!member) return;
    expect(member.maxHp).toBe(26);

    const [hurt] = applyEffects(run, [
      { kind: 'damage', unitId: 'u-apprentice', amount: 5 },
    ]);
    expect(hurt?.ok).toBe(true);
    expect(member.hp).toBe(21);

    const [overheal] = applyEffects(run, [
      { kind: 'heal', unitId: 'u-apprentice', amount: 100 },
    ]);
    expect(overheal?.ok).toBe(true);
    expect(member.hp).toBe(member.maxHp);
    expect(overheal?.log).toContain('26/26');

    const [overkill] = applyEffects(run, [
      { kind: 'damage', unitId: 'u-apprentice', amount: 9999 },
    ]);
    expect(overkill?.ok).toBe(true);
    expect(member.hp).toBe(0);

    const [stillZero] = applyEffects(run, [
      { kind: 'damage', unitId: 'u-apprentice', amount: 4 },
    ]);
    expect(stillZero?.ok).toBe(true);
    expect(member.hp).toBe(0);

    const [unknownHeal] = applyEffects(run, [
      { kind: 'heal', unitId: 'u-nobody', amount: 5 },
    ]);
    const [unknownDamage] = applyEffects(run, [
      { kind: 'damage', unitId: 'u-nobody', amount: 5 },
    ]);
    expect(unknownHeal?.ok).toBe(false);
    expect(unknownDamage?.ok).toBe(false);
  });

  it('addCard / removeCard / upgradeCard 的正反例', () => {
    const run = createRun(SEED);
    const member = memberOf(run, 'u-apprentice');
    expect(member).toBeDefined();
    if (!member) return;

    // ---- addCard ----
    const before = member.deck.length;
    const offered = cardInstance('spark-shot');
    const [added] = applyEffects(run, [
      { kind: 'addCard', unitId: member.unitId, card: offered },
    ]);
    expect(added?.ok).toBe(true);
    expect(member.deck).toHaveLength(before + 1);
    const appended = member.deck[member.deck.length - 1];
    expect(appended).toEqual({ id: 'spark-shot', level: 1 });

    // 牌库里是副本：改传入的实例不影响牌库
    offered.level = 2;
    expect(member.deck[member.deck.length - 1]).toEqual({ id: 'spark-shot', level: 1 });

    // 未知成员 / 未知卡牌 → 失败，牌库不变
    const [badUnit] = applyEffects(run, [
      { kind: 'addCard', unitId: 'u-nobody', card: cardInstance('spark-shot') },
    ]);
    const [badCard] = applyEffects(run, [
      { kind: 'addCard', unitId: member.unitId, card: cardInstance('not-a-card') },
    ]);
    expect(badUnit?.ok).toBe(false);
    expect(badCard?.ok).toBe(false);
    expect(member.deck).toHaveLength(before + 1);

    // ---- removeCard ----
    const [removed] = applyEffects(run, [
      { kind: 'removeCard', unitId: member.unitId, card: cardInstance('spark-shot') },
    ]);
    expect(removed?.ok).toBe(true);
    expect(member.deck).toHaveLength(before);
    expect(member.deck.some((card) => card.id === 'spark-shot')).toBe(false);

    const [removeAgain] = applyEffects(run, [
      { kind: 'removeCard', unitId: member.unitId, card: cardInstance('spark-shot') },
    ]);
    expect(removeAgain?.ok).toBe(false);

    // ---- upgradeCard ----
    // cut-in 在学徒牌库里只有一张 1 级牌
    expect(member.deck.filter((card) => card.id === 'cut-in')).toHaveLength(1);
    const [upgraded] = applyEffects(run, [
      { kind: 'upgradeCard', unitId: member.unitId, card: cardInstance('cut-in') },
    ]);
    expect(upgraded?.ok).toBe(true);
    expect(member.deck.find((card) => card.id === 'cut-in')?.level).toBe(2);

    // 已经是 2 级（没有 1 级同名牌）→ 失败
    const [upgradeAgain] = applyEffects(run, [
      { kind: 'upgradeCard', unitId: member.unitId, card: cardInstance('cut-in') },
    ]);
    expect(upgradeAgain?.ok).toBe(false);

    // 牌库里没有的牌 / 未知卡牌 → 失败
    const [missing] = applyEffects(run, [
      { kind: 'upgradeCard', unitId: member.unitId, card: cardInstance('heavy-hammer') },
    ]);
    const [badUpgrade] = applyEffects(run, [
      { kind: 'upgradeCard', unitId: member.unitId, card: cardInstance('not-a-card') },
    ]);
    expect(missing?.ok).toBe(false);
    expect(badUpgrade?.ok).toBe(false);
  });
});

describe('runState · 奖励与存档', () => {
  it('rollRewardCards：3 张不重复、都在卡表里、等级 1，rngTick 递增且可复现', () => {
    const run = createRun(SEED);
    const first = rollRewardCards(run);

    expect(first).toHaveLength(3);
    expect(new Set(first.map((card) => card.id)).size).toBe(3);
    for (const card of first) {
      expect(card.id in CARDS).toBe(true);
      expect(card.level).toBe(1);
    }
    expect(run.rngTick).toBe(1);

    const second = rollRewardCards(run, 2);
    expect(second).toHaveLength(2);
    expect(run.rngTick).toBe(2);

    // n 大于卡表数量时返回全部
    expect(rollRewardCards(run, 999)).toHaveLength(Object.keys(CARDS).length);

    // 同 seed 同 tick 序列复现
    const twin = createRun(SEED);
    expect(rollRewardCards(twin)).toEqual(first);
  });

  it('序列化 → 反序列化往返深度相等', () => {
    const run = createRun(SEED);
    const start = availableNodes(run)[0];
    expect(start).toBeDefined();
    if (!start) return;

    expect(enterNode(run, start.id)).toBe(true);
    applyEffects(run, [{ kind: 'gold', amount: 40 }]);
    applyEffects(run, [
      { kind: 'damage', unitId: 'u-sentry', amount: 7 },
      { kind: 'addCard', unitId: 'u-sentry', card: cardInstance('spark-shot') },
    ]);
    rollRewardCards(run);

    const restored = deserializeRun(serializeRun(run));
    expect(restored).not.toBeNull();
    expect(restored).toEqual(run);
  });

  it('改坏 version / seed / 越层 next / 牌 id 一律返回 null', () => {
    const run = createRun(SEED);

    expect(deserializeRun('{not json')).toBeNull();
    expect(deserializeRun('[]')).toBeNull();
    expect(deserializeRun('null')).toBeNull();

    const badVersion = rawOf(run);
    badVersion.version = 999;
    expect(deserializeRun(JSON.stringify(badVersion))).toBeNull();

    const badSeed = rawOf(run);
    badSeed.seed = -1;
    expect(deserializeRun(JSON.stringify(badSeed))).toBeNull();

    const floatSeed = rawOf(run);
    floatSeed.seed = 1.5;
    expect(deserializeRun(JSON.stringify(floatSeed))).toBeNull();

    const badGold = rawOf(run);
    badGold.gold = -3;
    expect(deserializeRun(JSON.stringify(badGold))).toBeNull();

    // next 指向隔了一层（存在但属于第 2 层）
    const skipLayer = rawOf(run);
    const layer0 = skipLayer.map.layers[0]?.[0];
    const layer2 = skipLayer.map.layers[2]?.[0];
    expect(layer0).toBeDefined();
    expect(layer2).toBeDefined();
    if (layer0 && layer2) {
      layer0.next = [layer2.id];
      expect(deserializeRun(JSON.stringify(skipLayer))).toBeNull();
    }

    // next 指向不存在的节点
    const missingNext = rawOf(run);
    const firstNode = missingNext.map.layers[0]?.[0];
    expect(firstNode).toBeDefined();
    if (firstNode) {
      firstNode.next = ['no-such-node'];
      expect(deserializeRun(JSON.stringify(missingNext))).toBeNull();
    }

    // 牌 id 不在卡表里
    const badCardId = rawOf(run);
    const cardSlot = badCardId.party[0]?.deck[0];
    expect(cardSlot).toBeDefined();
    if (cardSlot) {
      cardSlot.id = 'not-a-card';
      expect(deserializeRun(JSON.stringify(badCardId))).toBeNull();
    }

    // 牌等级不是 1/2
    const badLevel = rawOf(run);
    const levelSlot = badLevel.party[0]?.deck[0];
    if (levelSlot) {
      levelSlot.level = 3;
      expect(deserializeRun(JSON.stringify(badLevel))).toBeNull();
    }

    // hp 超过 maxHp
    const badHp = rawOf(run);
    const member = badHp.party[0];
    if (member) {
      member.hp = member.maxHp + 1;
      expect(deserializeRun(JSON.stringify(badHp))).toBeNull();
    }

    // 队伍 unitId 重复
    const dupParty = rawOf(run);
    const [firstMember, secondMember] = dupParty.party;
    if (firstMember && secondMember) {
      secondMember.unitId = firstMember.unitId;
      expect(deserializeRun(JSON.stringify(dupParty))).toBeNull();
    }

    // 空队伍
    const emptyParty = rawOf(run);
    emptyParty.party = [];
    expect(deserializeRun(JSON.stringify(emptyParty))).toBeNull();

    // clearedNodeIds 引用不存在的节点
    const badCleared = rawOf(run);
    badCleared.clearedNodeIds = ['no-such-node'];
    expect(deserializeRun(JSON.stringify(badCleared))).toBeNull();

    // currentNodeId 引用不存在的节点
    const badCurrent = rawOf(run);
    badCurrent.currentNodeId = 'no-such-node';
    expect(deserializeRun(JSON.stringify(badCurrent))).toBeNull();

    // 节点 kind 非法
    const badKind = rawOf(run);
    const kindNode = badKind.map.layers[0]?.[0];
    if (kindNode) {
      kindNode.kind = 'boss';
      expect(deserializeRun(JSON.stringify(badKind))).toBeNull();
    }

    // 同一层超过 4 个节点
    const wideLayer = rawOf(run);
    const row = wideLayer.map.layers[1];
    if (row && row[0]) {
      wideLayer.map.layers[1] = [
        ...row,
        { ...row[0], id: 'extra-1' },
        { ...row[0], id: 'extra-2' },
        { ...row[0], id: 'extra-3' },
      ];
      expect(deserializeRun(JSON.stringify(wideLayer))).toBeNull();
    }

    // 原存档仍然有效
    expect(deserializeRun(serializeRun(run))).toEqual(run);
  });
});
