/**
 * M4 局外解锁：**跨局持久化的进度模型**（设计文档 Q12）。
 *
 * 首发两条轨（Q12）：
 * - 新僚机蓝图：30 点一条；
 * - 新卡牌：10 点一张，解锁后进奖励池。
 * 新主角（最贵的轨）与遗物/词条留到第一波更新，本文件不涉及。
 *
 * 分工与约定：
 * - 本文件只有纯数据与纯函数：不碰 DOM、不写 storage、不 console；
 *   存档读写交给 app 层，本文件只负责「序列化 / 严格校验」。
 * - 解锁项的内容真相仍是 battle/blueprints.ts 的 BLUEPRINTS / CARDS，
 *   这里只判断「哪些还没默认解锁」，不复制任何数值。
 * - 所有对外函数都不修改入参：返回新的 meta（调用方自己决定何时落盘）。
 * - 点数由 grantRunResult 按局结算给出：胜利 60 + 每节点 4；失败 10 + 每节点 2
 *   （失败也给，避免连败毫无进展）。
 */

import { BLUEPRINTS, blueprintDeck, CARDS } from '../battle/blueprints';

/** 局外存档版本。不合法就整档拒绝（不静默迁移）。 */
export const META_VERSION = 1;

/** 局外进度：跨局持久化的东西。 */
export interface MetaState {
  version: typeof META_VERSION;
  /** 解锁点数：跑图结算给。 */
  points: number;
  /** 已解锁的蓝图 id 与卡牌 id。 */
  unlockedBlueprints: string[];
  unlockedCards: string[];
  /** 完成的局数、累计通过节点数（用于显示进度，不参与解锁判定）。 */
  runs: number;
  nodesCleared: number;
}

/** 解锁轨。两条轨价格不同。 */
export type UnlockKind = 'blueprint' | 'card';

/** 蓝图轨单价。 */
const BLUEPRINT_COST = 30;

/** 卡牌轨单价（卡池解锁后进奖励池）。 */
const CARD_COST = 10;

/** 胜利基础点数。 */
const VICTORY_BASE_POINTS = 60;
/** 胜利时每个通过节点的附加点数。 */
const VICTORY_NODE_POINTS = 4;
/** 失败基础点数（保底，让连败也有进展）。 */
const DEFEAT_BASE_POINTS = 10;
/** 失败时每个通过节点的附加点数。 */
const DEFEAT_NODE_POINTS = 2;

/** 首局就给的蓝图（apprentice 与 gearling），其余靠解锁。 */
export const DEFAULT_UNLOCKED: { blueprints: string[]; cards: string[] } = {
  blueprints: ['apprentice', 'gearling'],
  cards: [],
};

/** 新存档：默认解锁内容见 DEFAULT_UNLOCKED。 */
export function createMeta(): MetaState {
  return {
    version: META_VERSION,
    points: 0,
    unlockedBlueprints: [...DEFAULT_UNLOCKED.blueprints],
    unlockedCards: [...DEFAULT_UNLOCKED.cards],
    runs: 0,
    nodesCleared: 0,
  };
}

/** 解锁要花多少点数（不同轨不同价）。 */
export function unlockCost(kind: UnlockKind): number {
  return kind === 'blueprint' ? BLUEPRINT_COST : CARD_COST;
}

/** 某条轨的显示名（拼日志用）。 */
function kindLabel(kind: UnlockKind): string {
  return kind === 'blueprint' ? '蓝图' : '卡牌';
}

/** 所有可解锁项（蓝图 + 卡牌），按轨分组，供界面渲染。 */
export interface UnlockEntry {
  kind: 'blueprint' | 'card';
  id: string;
  name: string;
  cost: number;
  unlocked: boolean;
  affordable: boolean;
}

/**
 * 卡池成员：已解锁蓝图的起步牌 ∪ 显式解锁的卡牌。
 * 在卡池里的牌不需要再花钱解锁——所以它们在解锁列表里直接标「已解锁」。
 */
function cardsInPool(meta: MetaState): Set<string> {
  const pool = new Set<string>();
  for (const blueprintId of meta.unlockedBlueprints) {
    for (const card of blueprintDeck(blueprintId)) pool.add(card.id);
  }
  for (const cardId of meta.unlockedCards) pool.add(cardId);
  return pool;
}

/**
 * 可解锁项 = BLUEPRINTS 里未默认解锁的蓝图 + CARDS 里**还不在卡池**的卡牌。
 * 顺序固定（蓝图在前、各自按内容表的键序），界面直接渲染即可。
 * affordable 只看点数够不够：已解锁项也照实给出，由界面决定要不要置灰。
 */
export function unlockEntries(meta: MetaState): UnlockEntry[] {
  const entries: UnlockEntry[] = [];

  const ownedBlueprints = new Set(meta.unlockedBlueprints);
  for (const blueprint of Object.values(BLUEPRINTS)) {
    if (DEFAULT_UNLOCKED.blueprints.includes(blueprint.id)) continue;
    const cost = unlockCost('blueprint');
    entries.push({
      kind: 'blueprint',
      id: blueprint.id,
      name: blueprint.name,
      cost,
      unlocked: ownedBlueprints.has(blueprint.id),
      affordable: meta.points >= cost,
    });
  }

  const pool = cardsInPool(meta);
  for (const card of Object.values(CARDS)) {
    const cost = unlockCost('card');
    entries.push({
      kind: 'card',
      id: card.id,
      name: card.name,
      cost,
      // 在卡池里 = 已经可获取，别让玩家花 10 点买已有的东西
      unlocked: pool.has(card.id),
      affordable: meta.points >= cost,
    });
  }

  return entries;
}

/** 内容表里的显示名；不存在返回 undefined。 */
function contentName(kind: UnlockKind, id: string): string | undefined {
  return kind === 'blueprint' ? BLUEPRINTS[id]?.name : CARDS[id]?.name;
}

/** 该 id 是否真的「可解锁」（默认解锁的蓝图不卖，避免重复扣点）。 */
function isUnlockable(kind: UnlockKind, id: string): boolean {
  if (kind === 'blueprint') {
    return id in BLUEPRINTS && !DEFAULT_UNLOCKED.blueprints.includes(id);
  }
  return id in CARDS;
}

/** 尝试解锁（纯函数：返回新的 meta，不修改入参）。 */
export function tryUnlock(
  meta: MetaState,
  kind: UnlockKind,
  id: string,
): { ok: boolean; meta: MetaState; log: string } {
  const name = contentName(kind, id);
  if (name === undefined) {
    return { ok: false, meta, log: `未知${kindLabel(kind)}：${id}` };
  }

  const owned = kind === 'blueprint' ? meta.unlockedBlueprints : meta.unlockedCards;
  if (owned.includes(id)) {
    return { ok: false, meta, log: `${name} 已解锁` };
  }

  if (!isUnlockable(kind, id)) {
    return { ok: false, meta, log: `${name} 默认已解锁，无需购买` };
  }

  // 卡牌：已经在卡池里（随蓝图来的）也不卖，防止浪费点数
  if (kind === 'card' && cardsInPool(meta).has(id)) {
    return { ok: false, meta, log: `${name} 已随蓝图进入卡池，无需单独解锁` };
  }

  const cost = unlockCost(kind);
  if (meta.points < cost) {
    return { ok: false, meta, log: `点数不足：需要 ${cost} 点，还差 ${cost - meta.points} 点` };
  }

  const points = meta.points - cost;
  const next: MetaState =
    kind === 'blueprint'
      ? { ...meta, points, unlockedBlueprints: [...meta.unlockedBlueprints, id] }
      : { ...meta, points, unlockedCards: [...meta.unlockedCards, id] };

  return {
    ok: true,
    meta: next,
    log: `解锁 ${kindLabel(kind)}「${name}」：-${cost} 点，剩余 ${points} 点`,
  };
}

/** 把外部传入的计数规范成非负整数（NaN / 负数 / 小数一律当作不合法，退到 0）。 */
function normalizeCount(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.floor(value));
}

/** 一局结束结算：返回新的 meta 与这局拿到的点数。 */
export function grantRunResult(
  meta: MetaState,
  result: { victory: boolean; nodesCleared: number },
): { meta: MetaState; pointsGained: number } {
  const nodes = normalizeCount(result.nodesCleared);
  const pointsGained = result.victory
    ? VICTORY_BASE_POINTS + nodes * VICTORY_NODE_POINTS
    : DEFEAT_BASE_POINTS + nodes * DEFEAT_NODE_POINTS;

  return {
    meta: {
      ...meta,
      points: meta.points + pointsGained,
      runs: meta.runs + 1,
      nodesCleared: meta.nodesCleared + nodes,
    },
    pointsGained,
  };
}

/** 序列化：纯数据、字段顺序固定，方便测试与 diff。 */
export function serializeMeta(meta: MetaState): string {
  return JSON.stringify(meta, null, 2);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

/**
 * 读一个解锁 id 列表：必须是字符串数组、id 必须存在于对应内容表、且不能重复。
 * 任何一条不合法都返回 null（调用方据此判定坏档）。
 */
function readIdList(value: unknown, exists: (id: string) => boolean): string[] | null {
  if (!Array.isArray(value)) return null;
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (typeof entry !== 'string') return null;
    if (!exists(entry)) return null;
    if (seen.has(entry)) return null;
    seen.add(entry);
    ids.push(entry);
  }
  return ids;
}

/**
 * 解析并严格校验局外存档。任何字段不合法都返回 null（调用方给用户提示，不要静默吞掉坏档）。
 * 校验范围：版本号、三个计数字段为非负整数、两个解锁列表的 id 都在内容表里且无重复、
 * 默认解锁项一个都不能缺（缺了说明档被改坏或是别的版本的档）。
 */
export function deserializeMeta(raw: string): MetaState | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(parsed)) return null;
  if (parsed.version !== META_VERSION) return null;
  if (!isNonNegativeInt(parsed.points)) return null;
  if (!isNonNegativeInt(parsed.runs)) return null;
  if (!isNonNegativeInt(parsed.nodesCleared)) return null;

  const unlockedBlueprints = readIdList(parsed.unlockedBlueprints, (id) => id in BLUEPRINTS);
  if (unlockedBlueprints === null) return null;
  const unlockedCards = readIdList(parsed.unlockedCards, (id) => id in CARDS);
  if (unlockedCards === null) return null;

  // 默认解锁项必须都在：缺了说明档不可信，宁可让玩家重来也不要带着残缺内容开跑。
  const blueprintSet = new Set(unlockedBlueprints);
  for (const id of DEFAULT_UNLOCKED.blueprints) {
    if (!blueprintSet.has(id)) return null;
  }
  const cardSet = new Set(unlockedCards);
  for (const id of DEFAULT_UNLOCKED.cards) {
    if (!cardSet.has(id)) return null;
  }

  return {
    version: META_VERSION,
    points: parsed.points,
    unlockedBlueprints,
    unlockedCards,
    runs: parsed.runs,
    nodesCleared: parsed.nodesCleared,
  };
}
