/**
 * M3 跑图：**局内状态与奖励结算**。
 *
 * 分工：地图生成在 run/mapGen.ts，事件内容在 run/events.ts，商店在 run/shop.ts，
 * 地图界面在 ui/mapView.ts。这些模块只通过 run/types.ts 的类型与 RunEffect 通信，
 * 由本文件统一改状态——UI 与内容模块只「提议」效果，不自己改血量/金币/牌库。
 *
 * 约定：
 * - 随机只走 seed + rngTick 派生的 createRng，不碰 Math.random，存档才能复现。
 * - 本文件不碰 DOM、不写 storage、不 console；存档读写交给 app/runStorage.ts。
 * - deserializeRun 与 save/save.ts 一样严格：version 或任何字段不合法都返回 null。
 */

import { BLUEPRINTS, CARDS, blueprintDeck } from '../battle/blueprints';
import { createRng } from '../battle/deck';
import { cardInstance, type CardInstance } from '../core/cards';
import { findNode, generateRunMap, nextChoices } from './mapGen';
import {
  MAX_RUN_LAYERS,
  MAX_RUN_NODES,
  RUN_VERSION,
  type MapNode,
  type NodeKind,
  type RunEffect,
  type RunEffectOutcome,
  type RunMap,
  type RunMember,
  type RunState,
} from './types';

/** 每局固定的三名成员；unitId 与 battleState 的种子单位对齐，战斗层直接接得上。 */
const RUN_PARTY: readonly { unitId: string; blueprint: string }[] = [
  { unitId: 'u-apprentice', blueprint: 'apprentice' },
  { unitId: 'u-gearling', blueprint: 'gearling' },
  { unitId: 'u-sentry', blueprint: 'sentry' },
];

/** 每层最多几个节点（与地图生成一致，存档校验也用它）。 */
const MAX_LAYER_NODES = 4;

/** 非负整数校验（seed/rngTick/layer/gold 等计数字段共用）。 */
function isNonNegativeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNodeKind(value: unknown): value is NodeKind {
  return value === 'battle' || value === 'event' || value === 'shop' || value === 'craftsman' || value === 'elite';
}

/** 卡牌 id 是否在静态卡表里（内容表是唯一真相）。 */
function isCardId(value: unknown): value is string {
  return typeof value === 'string' && value in CARDS;
}

/** 生成一个非负随机种子（只在 createRun 没给 seed 时用）。 */
function randomSeed(): number {
  return Math.floor(Math.random() * 0x100000000);
}

/** 把外部传来的 seed 规范化成非负整数；非法值退回随机，避免地图生成器收到 NaN。 */
function normalizeSeed(seed: number): number {
  if (!Number.isFinite(seed)) return randomSeed();
  return Math.max(0, Math.floor(seed));
}

/** 成员的显示名：优先蓝图中文名，找不到就退回 unitId。 */
function memberName(member: RunMember): string {
  return BLUEPRINTS[member.blueprint]?.name ?? member.unitId;
}

/** 牌的显示名：优先卡表中文名，找不到就退回 id。 */
function cardName(id: string): string {
  return CARDS[id]?.name ?? id;
}

/**
 * 新开一局跑图：生成地图、按蓝图建三人队伍。
 * 队伍血量满、牌库是蓝图自带牌库的副本（改局内牌库不会污染静态内容）。
 */
export function createRun(seed?: number): RunState {
  const runSeed = seed === undefined ? randomSeed() : normalizeSeed(seed);
  const map = generateRunMap(runSeed);

  const party: RunMember[] = RUN_PARTY.map(({ unitId, blueprint }) => {
    const definition = BLUEPRINTS[blueprint];
    if (definition === undefined) throw new Error(`未知蓝图：${blueprint}`);
    return {
      unitId,
      blueprint,
      deck: blueprintDeck(blueprint),
      hp: definition.hp,
      maxHp: definition.hp,
    };
  });

  return {
    version: RUN_VERSION,
    seed: runSeed,
    rngTick: 0,
    map,
    layer: 0,
    currentNodeId: null,
    clearedNodeIds: [],
    party,
    gold: 0,
  };
}

/** 队伍里某个成员的牌库（找不到返回 undefined）；UI 与集成方常用。 */
export function memberOf(run: RunState, unitId: string): RunMember | undefined {
  return run.party.find((member) => member.unitId === unitId);
}

/**
 * 战损（M4）：把这一战被打倒的成员标成缺席。
 * 血量会在下一场战斗开打前回满（试玩要求），所以「倒了」这个事实必须单独记，
 * 否则回满血就等于没受伤，战损规则形同虚设。
 */
export function markDowned(run: RunState, unitIds: readonly string[]): void {
  for (const member of run.party) {
    if (unitIds.includes(member.unitId)) {
      member.downed = true;
      member.hp = 0;
    }
  }
}

/** 工匠修好：所有缺席成员归队，血量回满（在工匠节点完成时调用）。 */
export function reviveAll(run: RunState): void {
  for (const member of run.party) {
    member.downed = false;
    member.hp = member.maxHp;
  }
}

/** 下一场能参战的成员（缺席的不上）。 */
export function activeParty(run: RunState): RunMember[] {
  return run.party.filter((member) => member.downed !== true);
}

/**
 * 当前可以去的节点：
 * - 已经进了节点 → 它的 next；
 * - 刚完成节点（currentNodeId 为空但清过节点）→ 从最后完成的节点继续接；
 * - 还没出发 → 起点层（mapGen 的 nextChoices(map, null)）。
 */
export function availableNodes(run: RunState): MapNode[] {
  if (run.currentNodeId !== null) {
    const current = findNode(run.map, run.currentNodeId);
    return current === undefined ? [] : nextChoices(run.map, current);
  }

  const lastClearedId = run.clearedNodeIds[run.clearedNodeIds.length - 1];
  if (lastClearedId !== undefined) {
    const last = findNode(run.map, lastClearedId);
    if (last !== undefined) return nextChoices(run.map, last);
  }

  return nextChoices(run.map, null);
}

/**
 * 进入一个节点：只接受当前可去的节点（不可达/已完成的都给 false，状态不变）。
 * 成功后记录 currentNodeId 与所在层。
 */
export function enterNode(run: RunState, nodeId: string): boolean {
  const target = availableNodes(run).find((node) => node.id === nodeId);
  if (target === undefined) return false;
  if (run.clearedNodeIds.includes(target.id)) return false;
  run.currentNodeId = target.id;
  run.layer = target.layer;
  return true;
}

/**
 * 完成当前节点：记入 clearedNodeIds 并清空 currentNodeId，返回被完成的节点。
 * 没有正在进行的节点（或节点数据坏掉）返回 null，不改状态。
 */
export function completeNode(run: RunState): MapNode | null {
  if (run.currentNodeId === null) return null;
  const node = findNode(run.map, run.currentNodeId);
  if (node === undefined) return null;

  if (!run.clearedNodeIds.includes(node.id)) run.clearedNodeIds.push(node.id);
  run.currentNodeId = null;
  return node;
}

/** 是否已经通关：完成了最后一层的节点。 */
export function isRunFinished(run: RunState): boolean {
  const lastLayer = run.map.layers.length - 1;
  if (lastLayer < 0) return false;
  return run.clearedNodeIds.some((id) => findNode(run.map, id)?.layer === lastLayer);
}

/**
 * 结算一组效果，逐条返回结果。顺序执行（金币扣款在加牌之前生效），
 * 任何一条失败都不回滚之前的成功项——由调用方按结果决定怎么提示。
 */
export function applyEffects(run: RunState, effects: readonly RunEffect[]): RunEffectOutcome[] {
  return effects.map((effect) => applyOne(run, effect));
}

function applyOne(run: RunState, effect: RunEffect): RunEffectOutcome {
  switch (effect.kind) {
    case 'gold':
      return applyGold(run, effect.amount);
    case 'heal':
      return applyHeal(run, effect.unitId, effect.amount);
    case 'damage':
      return applyDamage(run, effect.unitId, effect.amount);
    case 'addCard':
      return applyAddCard(run, effect.unitId, effect.card);
    case 'removeCard':
      return applyRemoveCard(run, effect.unitId, effect.card);
    case 'upgradeCard':
      return applyUpgradeCard(run, effect.unitId, effect.card);
  }
}

/** 金币：正数加、负数扣；扣到不够就失败（绝不把金币扣成负数）。 */
function applyGold(run: RunState, amount: number): RunEffectOutcome {
  if (!Number.isInteger(amount)) return { ok: false, log: `金币变化量不合法：${amount}` };
  if (amount >= 0) {
    run.gold += amount;
    return { ok: true, log: `获得 ${amount} 金币（现有 ${run.gold}）` };
  }

  const cost = -amount;
  if (run.gold < cost) {
    return { ok: false, log: `金币不足：需要 ${cost}，只有 ${run.gold}` };
  }
  run.gold -= cost;
  return { ok: true, log: `花费 ${cost} 金币（剩余 ${run.gold}）` };
}

/** 治疗：血量夹在 0..maxHp，回复量按实际增加量报给 UI。 */
function applyHeal(run: RunState, unitId: string, amount: number): RunEffectOutcome {
  const member = memberOf(run, unitId);
  if (member === undefined) return { ok: false, log: `找不到成员：${unitId}` };
  if (!Number.isInteger(amount) || amount <= 0) {
    return { ok: false, log: `治疗量不合法：${amount}` };
  }

  const before = member.hp;
  member.hp = Math.min(member.maxHp, member.hp + amount);
  const healed = member.hp - before;
  return {
    ok: true,
    log: `${memberName(member)} 回复 ${healed} 点生命（${member.hp}/${member.maxHp}）`,
  };
}

/** 伤害：血量下限 0；打到 0 记为倒下（缺席到下一个工匠节点，M4 战损规则）。 */
function applyDamage(run: RunState, unitId: string, amount: number): RunEffectOutcome {
  const member = memberOf(run, unitId);
  if (member === undefined) return { ok: false, log: `找不到成员：${unitId}` };
  if (!Number.isInteger(amount) || amount <= 0) {
    return { ok: false, log: `伤害量不合法：${amount}` };
  }

  member.hp = Math.max(0, member.hp - amount);
  if (member.hp === 0) {
    return {
      ok: true,
      log: `${memberName(member)} 受到 ${amount} 点伤害，倒下了（到工匠节点可修好）`,
    };
  }
  return {
    ok: true,
    log: `${memberName(member)} 受到 ${amount} 点伤害（${member.hp}/${member.maxHp}）`,
  };
}

/** 把一张效果里的卡牌校验成合法实例；id 必须在卡表里、等级只能是 1/2。 */
function readEffectCard(card: CardInstance): CardInstance | null {
  if (!isRecord(card)) return null;
  const { id, level } = card;
  if (!isCardId(id)) return null;
  if (level !== 1 && level !== 2) return null;
  return { id, level };
}

/** 加牌：在牌库末尾 push 一个副本（不共用静态内容里的实例）。 */
function applyAddCard(
  run: RunState,
  unitId: string,
  card: CardInstance,
): RunEffectOutcome {
  const member = memberOf(run, unitId);
  if (member === undefined) return { ok: false, log: `找不到成员：${unitId}` };
  const copy = readEffectCard(card);
  if (copy === null) return { ok: false, log: '要加入的卡牌不合法（未知卡牌或等级不是 1/2）' };

  member.deck.push({ ...copy });
  return {
    ok: true,
    log: `把「${cardName(copy.id)}」加入 ${memberName(member)} 的牌库（共 ${member.deck.length} 张）`,
  };
}

/** 删牌：按 id + 等级删牌库里的第一张。 */
function applyRemoveCard(
  run: RunState,
  unitId: string,
  card: CardInstance,
): RunEffectOutcome {
  const member = memberOf(run, unitId);
  if (member === undefined) return { ok: false, log: `找不到成员：${unitId}` };
  const target = readEffectCard(card);
  if (target === null) return { ok: false, log: '要删除的卡牌不合法' };

  const index = member.deck.findIndex(
    (candidate) => candidate.id === target.id && candidate.level === target.level,
  );
  if (index < 0) {
    return {
      ok: false,
      log: `${memberName(member)} 的牌库里没有「${cardName(target.id)}」`,
    };
  }

  member.deck.splice(index, 1);
  return {
    ok: true,
    log: `从 ${memberName(member)} 的牌库移除「${cardName(target.id)}」（剩 ${member.deck.length} 张）`,
  };
}

/** 升级：把牌库里同 id 且 level 1 的第一张升到 2；找不到 1 级牌就失败。 */
function applyUpgradeCard(
  run: RunState,
  unitId: string,
  card: CardInstance,
): RunEffectOutcome {
  const member = memberOf(run, unitId);
  if (member === undefined) return { ok: false, log: `找不到成员：${unitId}` };
  const target = readEffectCard(card);
  if (target === null) return { ok: false, log: '要升级的卡牌不合法' };

  const entry = member.deck.find(
    (candidate) => candidate.id === target.id && candidate.level === 1,
  );
  if (entry === undefined) {
    return {
      ok: false,
      log: `${memberName(member)} 的牌库里没有可升级的「${cardName(target.id)}」`,
    };
  }

  entry.level = 2;
  return { ok: true, log: `「${cardName(target.id)}」升级为 2 级（${memberName(member)}）` };
}

/**
 * 抽 n 张不重复的卡牌作为奖励候选（默认 3 张，等级都是 1）。
 * 每次调用 rngTick +1，随机源为 createRng(seed + rngTick)，同存档可复现。
 * `pool` 限定可抽的卡（局外解锁的奖励池）；缺省时退回全部卡表。
 * `options.upgraded` 指定保底二级牌的张数（精英战加码用）：抽完后把末尾几张升到 2 级。
 * 池里的 id 不在 CARDS 里的会被过滤；池比请求数小则返回整池。
 */
export function rollRewardCards(
  run: RunState,
  count = 3,
  pool?: readonly string[],
  options?: { upgraded?: number },
): CardInstance[] {
  run.rngTick += 1;
  const rng = createRng(run.seed + run.rngTick);

  const source = pool
    ? [...new Set(pool)].filter((id) => id in CARDS)
    : Object.keys(CARDS);
  const request = Number.isFinite(count) ? Math.floor(count) : 0;
  const target = Math.max(0, Math.min(request, source.length));

  const picked: CardInstance[] = [];
  for (let i = 0; i < target; i += 1) {
    const index = Math.min(Math.floor(rng() * source.length), source.length - 1);
    const id = source.splice(index, 1)[0];
    if (id === undefined) break;
    picked.push(cardInstance(id, 1));
  }

  // 精英加码：末尾几张保底二级（抽几张就最多升几张，不会越界）
  const upgraded = Math.min(Math.max(0, Math.floor(options?.upgraded ?? 0)), picked.length);
  for (let i = picked.length - upgraded; i < picked.length; i += 1) {
    const card = picked[i];
    if (card) card.level = 2;
  }
  return picked;
}

/** 精英战的金币加码（叠加在普通奖励之上）。 */
export const ELITE_GOLD_BONUS = 12;

/**
 * 战斗胜利的金币奖励：普通 18-30，精英再加 12。
 * rngTick +1 后派生随机源，与 rollRewardCards 同一套可复现规则。
 */
export function battleRewardGold(run: RunState, elite: boolean): number {
  run.rngTick += 1;
  const base = 18 + ((run.seed + run.rngTick * 13) % 13);
  return elite ? base + ELITE_GOLD_BONUS : base;
}

/** 序列化：纯数据、稳定输出（不含时间戳），方便测试与 diff。 */
export function serializeRun(run: RunState): string {
  return JSON.stringify(run, null, 2);
}

/**
 * 解析并严格校验存档。version 或任何字段不合法一律返回 null
 * （调用方给用户提示，不要静默吞掉坏档、也不要尝试迁移）。
 */
export function deserializeRun(raw: string): RunState | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(parsed)) return null;

  if (parsed.version !== RUN_VERSION) return null;
  if (!isNonNegativeInt(parsed.seed)) return null;
  if (!isNonNegativeInt(parsed.rngTick)) return null;
  if (!isNonNegativeInt(parsed.layer)) return null;
  if (!isNonNegativeInt(parsed.gold)) return null;

  const map = readMap(parsed.map);
  if (map === null) return null;
  if (parsed.layer >= map.layers.length) return null;

  const party = readParty(parsed.party);
  if (party === null) return null;

  const clearedNodeIds = readCleared(parsed.clearedNodeIds, map);
  if (clearedNodeIds === null) return null;

  const currentNodeId = parsed.currentNodeId;
  if (currentNodeId !== null) {
    if (typeof currentNodeId !== 'string') return null;
    if (findNode(map, currentNodeId) === undefined) return null;
  }

  return {
    version: RUN_VERSION,
    seed: parsed.seed,
    rngTick: parsed.rngTick,
    map,
    layer: parsed.layer,
    currentNodeId,
    clearedNodeIds,
    party,
    gold: parsed.gold,
  };
}

/** 校验整张地图：层数/每层节点数、id 唯一、kind 合法、next 指向下一层且存在。 */
function readMap(value: unknown): RunMap | null {
  if (!isRecord(value)) return null;
  const { layers } = value;
  if (!Array.isArray(layers)) return null;
  if (layers.length < 1 || layers.length > MAX_RUN_LAYERS) return null;

  const ids = new Set<string>();
  const result: MapNode[][] = [];
  let total = 0;

  for (let index = 0; index < layers.length; index += 1) {
    const row = layers[index];
    if (!Array.isArray(row)) return null;
    if (row.length < 1 || row.length > MAX_LAYER_NODES) return null;

    const nodes: MapNode[] = [];
    for (const entry of row) {
      const node = readNode(entry, index);
      if (node === null) return null;
      if (ids.has(node.id)) return null;
      ids.add(node.id);
      nodes.push(node);
      total += 1;
      if (total > MAX_RUN_NODES) return null;
    }
    result.push(nodes);
  }

  const map: RunMap = { layers: result };
  // next 的引用要等全图 id 收齐后才能校验，所以放第二遍。
  for (let index = 0; index < result.length; index += 1) {
    const row = result[index];
    if (row === undefined) return null;
    for (const node of row) {
      for (const nextId of node.next) {
        const target = findNode(map, nextId);
        if (target === undefined) return null;
        if (target.layer !== index + 1) return null;
      }
    }
  }

  return map;
}

/** 校验单个节点：layer 必须与所在层的下标一致（防止手改存档制造越层）。 */
function readNode(value: unknown, layerIndex: number): MapNode | null {
  if (!isRecord(value)) return null;
  const { id, layer, kind, x, next } = value;

  if (typeof id !== 'string' || id.length === 0) return null;
  if (layer !== layerIndex) return null;
  if (!isNodeKind(kind)) return null;
  if (typeof x !== 'number' || !Number.isFinite(x)) return null;
  if (!Array.isArray(next)) return null;

  const nextIds: string[] = [];
  for (const entry of next) {
    if (typeof entry !== 'string') return null;
    nextIds.push(entry);
  }

  return { id, layer: layerIndex, kind, x, next: nextIds };
}

/** 校验队伍：非空、unitId 唯一。 */
function readParty(value: unknown): RunMember[] | null {
  if (!Array.isArray(value) || value.length === 0) return null;

  const members: RunMember[] = [];
  const ids = new Set<string>();
  for (const entry of value) {
    const member = readMember(entry);
    if (member === null) return null;
    if (ids.has(member.unitId)) return null;
    ids.add(member.unitId);
    members.push(member);
  }
  return members;
}

/** 校验单个成员：血量在 0..maxHp，牌库里每张牌的 id 在卡表里、等级为 1|2。 */
function readMember(value: unknown): RunMember | null {
  if (!isRecord(value)) return null;
  const { unitId, blueprint, deck, hp, maxHp, downed } = value;

  if (typeof unitId !== 'string' || unitId.length === 0) return null;
  if (typeof blueprint !== 'string' || blueprint.length === 0) return null;
  if (!isNonNegativeInt(maxHp) || maxHp === 0) return null;
  if (!isNonNegativeInt(hp) || hp > maxHp) return null;
  // 缺席标记可缺省（兼容 M3 的旧跑图存档），一旦存在必须是布尔
  if (downed !== undefined && typeof downed !== 'boolean') return null;

  const cards = readDeck(deck);
  if (cards === null) return null;

  const member: RunMember = { unitId, blueprint, deck: cards, hp, maxHp };
  if (downed === true) member.downed = true;
  return member;
}

/** 校验牌库数组里的每张牌。 */
function readDeck(value: unknown): CardInstance[] | null {
  if (!Array.isArray(value)) return null;

  const cards: CardInstance[] = [];
  for (const entry of value) {
    if (!isRecord(entry)) return null;
    const { id, level } = entry;
    if (!isCardId(id)) return null;
    if (level !== 1 && level !== 2) return null;
    cards.push({ id, level });
  }
  return cards;
}

/** 校验已完成节点：都必须在 map 里，且不能重复。 */
function readCleared(value: unknown, map: RunMap): string[] | null {
  if (!Array.isArray(value)) return null;

  const ids: string[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (typeof entry !== 'string') return null;
    if (seen.has(entry)) return null;
    if (findNode(map, entry) === undefined) return null;
    seen.add(entry);
    ids.push(entry);
  }
  return ids;
}
