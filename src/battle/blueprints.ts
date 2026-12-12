/**
 * M2 卡牌内容与蓝图（设计文档 Q7 / Q14 / Q16 / Q22）。
 *
 * 这里只有「静态内容」：牌表 + 我方三套蓝图及其自带牌库。
 * - 牌的结算在 battle/cards.ts（另一条并行线），牌库操作在 battle/deck.ts，
 *   队列时序在 battle/timing.ts；本文件不 import 它们，避免互相覆盖。
 * - 类型契约直接复用 core/cards.ts，效果只允许那 8 种 kind（6 基础 + 弃牌触发的 scrapDamage + 回收 recycle）。
 *
 * 数值骨架按 Q22「中数字」：HP 15-40、伤害 4-15、治疗 4-10、射程 1-3、
 * 推撞 0-1、位移 1-3、时序 1-2 步。二级牌数值由 scaleEffect 按 1.5 倍取整，
 * 因此 upgradedDesc 必须与 scaleEffect 的结果一致（见 tests/blueprints.test.ts）。
 */

import { cardInstance, type CardDef, type CardId, type CardInstance } from '../core/cards';

/**
 * 全部卡牌定义，按 id 索引。
 * 每张牌只在这里定义一次；蓝图只是引用 id（可重复），换蓝图=换整套牌（Q14）。
 */
export const CARDS: Record<CardId, CardDef> = {
  'wrench-strike': {
    id: 'wrench-strike',
    name: '扳手击',
    desc: '相邻一格，8 点伤害',
    upgradedDesc: '相邻一格，12 点伤害',
    target: 'enemy',
    effect: { kind: 'damage', amount: 8, range: 1, push: 0 },
  },
  'steam-shove': {
    id: 'steam-shove',
    name: '蒸汽冲击',
    desc: '相邻一格，5 点伤害并推开一格',
    upgradedDesc: '相邻一格，8 点伤害并推开一格',
    target: 'enemy',
    effect: { kind: 'damage', amount: 5, range: 1, push: 1 },
  },
  'heavy-hammer': {
    id: 'heavy-hammer',
    name: '重锤砸击',
    desc: '相邻一格，12 点伤害',
    upgradedDesc: '相邻一格，18 点伤害',
    target: 'enemy',
    effect: { kind: 'damage', amount: 12, range: 1, push: 0 },
  },
  'rivet-volley': {
    id: 'rivet-volley',
    name: '铆钉迸射',
    desc: '三格内单体 6 点伤害',
    upgradedDesc: '三格内单体 9 点伤害',
    target: 'enemy',
    effect: { kind: 'damage', amount: 6, range: 3, push: 0 },
  },
  'spark-shot': {
    id: 'spark-shot',
    name: '火花弹',
    desc: '两格内单体 10 点伤害',
    upgradedDesc: '两格内单体 15 点伤害',
    target: 'enemy',
    effect: { kind: 'damage', amount: 10, range: 2, push: 0 },
  },
  'slide-strike': {
    id: 'slide-strike',
    name: '滑步突刺',
    desc: '冲到三格内目标身边，7 点伤害',
    upgradedDesc: '冲到三格内目标身边，11 点伤害',
    target: 'enemy',
    effect: { kind: 'dash', distance: 2, amount: 7, range: 3 },
  },
  'gear-dash': {
    id: 'gear-dash',
    name: '齿轮疾行',
    desc: '自己移动最多三格',
    upgradedDesc: '自己移动最多三格',
    target: 'none',
    effect: { kind: 'selfmove', distance: 3 },
  },
  'wind-up': {
    id: 'wind-up',
    name: '上紧发条',
    desc: '相邻友军回复 8 点生命',
    upgradedDesc: '相邻友军回复 12 点生命',
    target: 'ally',
    effect: { kind: 'heal', amount: 8, range: 1 },
  },
  'patch-plate': {
    id: 'patch-plate',
    name: '补板',
    desc: '两格内友军回复 6 点生命',
    upgradedDesc: '两格内友军回复 9 点生命',
    target: 'ally',
    effect: { kind: 'heal', amount: 6, range: 2 },
  },
  'brace-plate': {
    id: 'brace-plate',
    name: '铆接护板',
    desc: '相邻友军回复 5 点生命',
    upgradedDesc: '相邻友军回复 8 点生命',
    target: 'ally',
    effect: { kind: 'heal', amount: 5, range: 1 },
  },
  'cut-in': {
    id: 'cut-in',
    name: '抢先上弦',
    desc: '自己在本轮队列里提前 2 位',
    upgradedDesc: '自己在本轮队列里提前 2 位',
    target: 'none',
    effect: { kind: 'hasten', steps: 2 },
  },
  'grit-slip': {
    id: 'grit-slip',
    name: '卡齿',
    desc: '三格内敌人后移 2 位',
    upgradedDesc: '三格内敌人后移 2 位',
    target: 'enemy',
    effect: { kind: 'delay', steps: 2, range: 3 },
  },
  // 弃牌堆互动词条（M4 补）：一张「弃牌触发」的伤害，一张「回收」整堆洗回
  'scrap-recast': {
    id: 'scrap-recast',
    name: '废料重铸',
    desc: '相邻一格，3 点伤害 + 自己弃牌堆每张 1 点',
    upgradedDesc: '相邻一格，5 点伤害 + 自己弃牌堆每张 1 点',
    target: 'enemy',
    effect: { kind: 'scrapDamage', base: 3, perCard: 1, range: 1, push: 0 },
  },
  'salvage': {
    id: 'salvage',
    name: '回收利用',
    desc: '把弃牌堆整堆洗回牌库（打出的这张随后照常进弃牌堆）',
    upgradedDesc: '把弃牌堆整堆洗回牌库（打出的这张随后照常进弃牌堆）',
    target: 'none',
    effect: { kind: 'recycle' },
  },
};

/** 一套蓝图：属性 + 自带牌库。 */
export interface Blueprint {
  id: string;
  /** 中文显示名。 */
  name: string;
  hp: number;
  /** 速度：决定次序队列先后（现有：学徒 12 / 齿轮崽 16 / 哨兵 8）。 */
  speed: number;
  moveRange: number;
  /** 自带牌库（6-10 张，可重复）。 */
  deck: CardInstance[];
}

/**
 * 我方三套蓝图，按 id 索引：apprentice / gearling / sentry。
 * 属性与 battleState.ts 的现有种子对齐（hp/speed/moveRange 完全一致），
 * 换蓝图时只需改这里的数值，战斗层从蓝图取属性即可。
 */
export const BLUEPRINTS: Record<string, Blueprint> = {
  apprentice: {
    id: 'apprentice',
    name: '钟表学徒',
    hp: 26,
    speed: 12,
    moveRange: 4,
    // 均衡：中距输出 + 两把扳手 + 治疗/调度，回收利用让打出去的牌快点回来。
    deck: [
      cardInstance('wrench-strike'),
      cardInstance('wrench-strike'),
      cardInstance('steam-shove'),
      cardInstance('slide-strike'),
      cardInstance('wind-up'),
      cardInstance('wind-up'),
      cardInstance('patch-plate'),
      cardInstance('cut-in'),
      cardInstance('salvage'),
    ],
  },
  gearling: {
    id: 'gearling',
    name: '齿轮崽',
    hp: 18,
    speed: 16,
    moveRange: 3,
    // 快而脆：远程拉扯 + 突进 + 位移，靠卡齿推后敌人；废料重铸越打越疼。
    deck: [
      cardInstance('rivet-volley'),
      cardInstance('rivet-volley'),
      cardInstance('spark-shot'),
      cardInstance('slide-strike'),
      cardInstance('slide-strike'),
      cardInstance('gear-dash'),
      cardInstance('grit-slip'),
      cardInstance('patch-plate'),
      cardInstance('scrap-recast'),
    ],
  },
  sentry: {
    id: 'sentry',
    name: '发条哨兵',
    hp: 22,
    speed: 8,
    moveRange: 2,
    // 慢而硬：贴身重击 + 护板自愈，射程短但站得住；废料重铸给慢速单位一个越打越疼的输出。
    deck: [
      cardInstance('heavy-hammer'),
      cardInstance('heavy-hammer'),
      cardInstance('wrench-strike'),
      cardInstance('steam-shove'),
      cardInstance('brace-plate'),
      cardInstance('brace-plate'),
      cardInstance('patch-plate'),
      cardInstance('grit-slip'),
      cardInstance('scrap-recast'),
    ],
  },
};

/**
 * 取某蓝图的牌库副本（每次都返回新的实例数组，避免被调用方改脏）。
 * 未知蓝图 id 直接抛错：内容表是静态的，静默返回空牌库只会把问题推到对局里。
 */
export function blueprintDeck(blueprintId: string): CardInstance[] {
  const blueprint = BLUEPRINTS[blueprintId];
  if (!blueprint) throw new Error(`未知蓝图：${blueprintId}`);
  return blueprint.deck.map((card) => ({ ...card }));
}
