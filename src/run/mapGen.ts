/**
 * M3 跑图：**分层选路 DAG 的地图生成**。
 *
 * 设计依据（docs/web-tactics-design.md）：
 * - Q11：每层 2-4 个节点选一个往下走，下一层类型可见，竖版图（杀戮尖塔式 DAG）。
 * - Q17：首发四件套节点——战斗 / 随机事件 / 商店 / 工匠。
 * - Q18：工匠节点密度约每 4-5 个节点一个（工匠负责拼装与修复战损），
 *   所以这里保证「任意连续 5 层内至少 1 个工匠」。
 *
 * 生成规则（改这里之前先读一遍，测试是按这些规则断言的）：
 * 1. 层数默认 8，夹在 4..MAX_RUN_LAYERS 之间（非法值 / NaN 走默认夹取）。
 * 2. 第 0 层只有 1 个节点（起点），最后一层只有 1 个节点（暂当关卡末尾，M4 换 BOSS）；
 *    中间每层 2-4 个。
 * 3. 节点 x 是同层均分的归一化横坐标，带一点确定性抖动，保持 0..1。
 * 4. 连线：每个节点至少一条出边（指向下一层），下一层每个节点至少一条入边（无孤立）。
 * 5. 类型分布约 battle 55% / event 25% / shop 12% / craftsman 8%；
 *    起点层与终点层固定 battle；随后按 5 层窗口补工匠，保证密度下限。
 * 6. 总节点数不超过 MAX_RUN_NODES（层数上限下远远不会超，仍留兜底）。
 * 7. 所有随机都来自 createRng(seed)，同 seed 必得同一张图；不碰 Math.random。
 */
import { createRng, type Rng } from '../battle/deck';
import {
  MAX_RUN_LAYERS,
  MAX_RUN_NODES,
  type MapNode,
  type NodeKind,
  type RunMap,
} from './types';

/** 层数默认值。 */
const DEFAULT_LAYER_COUNT = 8;
/** 低于 4 层就没有选路空间，也塞不满一个 5 层工匠窗口。 */
const MIN_LAYER_COUNT = 4;
/** 中间层节点数范围（Q11：每层 2-4 个）。 */
const MIN_LAYER_NODES = 2;
const MAX_LAYER_NODES = 4;
/** 工匠密度窗口（Q18：4-5 个节点一个工匠，这里按层数取 5）。 */
const CRAFTSMAN_WINDOW = 5;
/** 用户在这里选路的宽度抖动上限：只有层内间距的零头，不会打乱左右顺序。 */
const X_JITTER = 0.06;
/** 额外分叉的概率：纯链路太单调，补一点「同层两条路」的取舍感。 */
const EXTRA_EDGE_CHANCE = 0.35;

const CRAFTSMAN: NodeKind = 'craftsman';
const BATTLE: NodeKind = 'battle';

/** 权重表，顺序即累加顺序（总和 1）。 */
const KIND_TABLE: readonly (readonly [NodeKind, number])[] = [
  [BATTLE, 0.55],
  ['event', 0.25],
  ['shop', 0.12],
  [CRAFTSMAN, 0.08],
];

/** 取 [min, max] 内的整数（闭区间），只用于受控参数。 */
function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  const rounded = Math.round(value);
  if (rounded < min) return min;
  if (rounded > max) return max;
  return rounded;
}

/** 夹到 0..1，x 是画图坐标，越界会让地图画出画布。 */
function clamp01(value: number): number {
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

/** 从 rng 取 [0, length) 的下标；length 必须 ≥1。 */
function pickIndex(rng: Rng, length: number): number {
  const raw = Math.floor(rng() * length);
  if (raw < 0) return 0;
  return raw > length - 1 ? length - 1 : raw;
}

/** 按权重抽一个节点类型。 */
function pickKind(rng: Rng): NodeKind {
  let roll = rng();
  for (const entry of KIND_TABLE) {
    const [kind, weight] = entry;
    if (roll < weight) return kind;
    roll -= weight;
  }
  // 浮点误差兜底：落到最后一项（craftsman 在最后，但概率极低，按 battle 更安全）。
  return BATTLE;
}

/** 节点 id：层号 + 层内序号，全图唯一且好读（存档里能直接定位）。 */
function nodeId(layer: number, index: number): string {
  return `n${layer}-${index}`;
}

/**
 * 规划每层节点数。起点/终点各 1 个，中间 2-4 个；
 * 兜底把总数压到 MAX_RUN_NODES 以内（先削最宽的中间层，不动起点终点）。
 */
function planLayerSizes(rng: Rng, total: number): number[] {
  const sizes: number[] = [];
  for (let layer = 0; layer < total; layer += 1) {
    if (layer === 0 || layer === total - 1) {
      sizes.push(1);
      continue;
    }
    const span = MAX_LAYER_NODES - MIN_LAYER_NODES + 1;
    sizes.push(MIN_LAYER_NODES + pickIndex(rng, span));
  }

  let sum = sizes.reduce((acc, size) => acc + size, 0);
  while (sum > MAX_RUN_NODES) {
    // 找当前最宽的中间层削 1；全削到 2 人宽后总数必然远小于上限，循环会自己停。
    let widest = -1;
    for (let layer = 1; layer + 1 < total; layer += 1) {
      const size = sizes[layer];
      if (size === undefined || size <= MIN_LAYER_NODES) continue;
      if (widest < 0 || size > (sizes[widest] ?? 0)) widest = layer;
    }
    if (widest < 0) break;
    const current = sizes[widest];
    if (current === undefined) break;
    sizes[widest] = current - 1;
    sum -= 1;
  }
  return sizes;
}

/** 窗口 [from, to) 内是否已有工匠。 */
function windowHasCraftsman(kinds: NodeKind[][], from: number, to: number): boolean {
  for (let layer = from; layer < to; layer += 1) {
    const row = kinds[layer];
    if (row === undefined) continue;
    if (row.includes(CRAFTSMAN)) return true;
  }
  return false;
}

/** 把某层的一个节点改成工匠（随机挑一个，不改数量，避免层宽度变化）。 */
function promoteToCraftsman(row: NodeKind[] | undefined, rng: Rng): void {
  if (row === undefined || row.length === 0) return;
  row[pickIndex(rng, row.length)] = CRAFTSMAN;
}

/**
 * 规划每层每个节点的类型。
 * 先按权重随机，再修「连续 5 层无工匠」的窗口：补在该窗口的中间层，
 * 这样一次修补能覆盖多个相邻窗口，也不会动起点/终点层。
 * 最后在中后段挑一个普通战斗升成**精英**（M4）：一局一个，位置固定在 55%~85% 深度。
 */
function planLayerKinds(rng: Rng, sizes: readonly number[], total: number): NodeKind[][] {
  const kinds: NodeKind[][] = [];
  for (let layer = 0; layer < total; layer += 1) {
    const count = sizes[layer] ?? 1;
    const row: NodeKind[] = [];
    for (let index = 0; index < count; index += 1) {
      // 起点层与终点层固定战斗：开场要有战斗，结尾不能是商店。
      const fixedBattle = layer === 0 || layer === total - 1;
      row.push(fixedBattle ? BATTLE : pickKind(rng));
    }
    kinds.push(row);
  }

  for (let start = 0; start + CRAFTSMAN_WINDOW <= total; start += 1) {
    if (windowHasCraftsman(kinds, start, start + CRAFTSMAN_WINDOW)) continue;
    // 窗口中间层（start+2）既在窗口内，也一定是中间层（total≥5 时）。
    const target = clampInt(start + Math.floor(CRAFTSMAN_WINDOW / 2), 1, total - 2);
    promoteToCraftsman(kinds[target], rng);
  }

  // 层数不足以构成 5 层窗口时（如 4 层），至少保证全图有 1 个工匠。
  const hasAny = kinds.some((row) => row.includes(CRAFTSMAN));
  if (!hasAny) {
    const fallback = clampInt(Math.floor(total / 2), 1, total - 2);
    promoteToCraftsman(kinds[fallback], rng);
  }

  // 精英：一局一个，落在 55%~85% 深度那一层的某个普通战斗节点上（M4）
  if (total >= 6) {
    const from = Math.max(1, Math.floor(total * 0.55));
    const to = Math.max(from, Math.floor(total * 0.85));
    const layer = clampInt(from + Math.floor(rng() * (to - from + 1)), 1, total - 2);
    promoteToElite(kinds[layer], rng);
  }

  return kinds;
}

/** 把某层的一个普通战斗升成精英（不改层宽；没有战斗节点就放弃）。 */
function promoteToElite(row: NodeKind[] | undefined, rng: Rng): void {
  if (row === undefined) return;
  const battles = row.map((kind, index) => (kind === BATTLE ? index : -1)).filter((index) => index >= 0);
  if (battles.length === 0) return;
  const pick = battles[Math.floor(rng() * battles.length) % battles.length];
  if (pick === undefined) return;
  row[pick] = 'elite';
}

/**
 * 连相邻两层：先保证「下一层每个节点都有入边」，再保证「本层每个节点都有出边」，
 * 最后按概率补 1 条分叉边。整个过程不产生环——边只从 layer 指向 layer+1。
 */
function connectLayers(from: MapNode[], to: MapNode[], rng: Rng): void {
  const a = from.length;
  const b = to.length;
  if (a === 0 || b === 0) return;

  // edges[i] 是 from[i] 的本层目标序号表（先写序号，最后统一换 id）。
  const edges: number[][] = [];
  for (let i = 0; i < a; i += 1) edges.push([]);

  // 1) 覆盖所有下一层节点：按比例把 b 个目标摊到 a 个来源上。
  for (let j = 0; j < b; j += 1) {
    const i = Math.min(Math.floor((j * a) / b), a - 1);
    edges[i]?.push(j);
  }

  // 2) 覆盖所有来源节点：没人连出去的补一条到按比例对应的目标。
  for (let i = 0; i < a; i += 1) {
    const list = edges[i];
    if (list === undefined || list.length > 0) continue;
    const j = Math.min(Math.floor((i * b) / a), b - 1);
    list.push(j);
  }

  // 3) 额外分叉：给一部分节点多开一条相邻的路，制造同层取舍。
  for (let i = 0; i < a; i += 1) {
    const list = edges[i];
    if (list === undefined) continue;
    if (rng() >= EXTRA_EDGE_CHANCE) continue;
    const base = Math.min(Math.floor((i * b) / a), b - 1);
    const offset = rng() < 0.5 ? -1 : 1;
    const extra = Math.min(Math.max(base + offset, 0), b - 1);
    if (!list.includes(extra)) list.push(extra);
  }

  // 写回：按目标序号排序，保证 next 的顺序稳定（nextChoices 直接沿用这个顺序）。
  for (let i = 0; i < a; i += 1) {
    const node = from[i];
    const list = edges[i];
    if (node === undefined || list === undefined) continue;
    list.sort((left, right) => left - right);
    const next: string[] = [];
    for (const j of list) {
      const target = to[j];
      if (target !== undefined) next.push(target.id);
    }
    node.next = next;
  }
}

/** 层数合法化：默认 8，夹在 4..MAX_RUN_LAYERS，NaN/非数走默认。 */
function resolveLayerCount(layerCount?: number): number {
  // NaN / Infinity 这类没法取整的值，按「没传」处理，回到默认层数。
  if (layerCount === undefined || !Number.isFinite(layerCount)) return DEFAULT_LAYER_COUNT;
  return clampInt(layerCount, MIN_LAYER_COUNT, MAX_RUN_LAYERS);
}

/** 生成一张分层地图。同一个 seed 必须完全可复现。 */
export function generateRunMap(seed: number, layerCount?: number): RunMap {
  const rng = createRng(seed);
  const total = resolveLayerCount(layerCount);

  const sizes = planLayerSizes(rng, total);
  const kinds = planLayerKinds(rng, sizes, total);

  const layers: MapNode[][] = [];
  for (let layer = 0; layer < total; layer += 1) {
    const count = sizes[layer] ?? 1;
    const rowKinds = kinds[layer];
    const nodes: MapNode[] = [];
    for (let index = 0; index < count; index += 1) {
      // 同层均分：单个节点落在 0.5，多个节点落在各自格子的中点。
      const base = (index + 0.5) / count;
      const jitter = (rng() - 0.5) * X_JITTER;
      nodes.push({
        id: nodeId(layer, index),
        layer,
        kind: rowKinds?.[index] ?? BATTLE,
        x: clamp01(base + jitter),
        next: [],
      });
    }
    layers.push(nodes);
  }

  for (let layer = 0; layer + 1 < total; layer += 1) {
    const from = layers[layer];
    const to = layers[layer + 1];
    if (from === undefined || to === undefined) continue;
    connectLayers(from, to, rng);
  }

  return { layers };
}

/** 按 id 找节点，找不到返回 undefined。 */
export function findNode(map: RunMap, id: string): MapNode | undefined {
  for (const layer of map.layers) {
    const found = layer.find((node) => node.id === id);
    if (found !== undefined) return found;
  }
  return undefined;
}

/**
 * 下一站可去节点：from 为 null 表示还没出发（返回第 0 层的起点），
 * 否则返回 from.next 指向的节点（保持 next 的顺序）。
 */
export function nextChoices(map: RunMap, from: MapNode | null): MapNode[] {
  if (from === null) {
    const first = map.layers[0];
    return first === undefined ? [] : [...first];
  }
  const choices: MapNode[] = [];
  for (const id of from.next) {
    const node = findNode(map, id);
    if (node !== undefined) choices.push(node);
  }
  return choices;
}

/** 层数（= map.layers.length）。 */
export function layerCount(map: RunMap): number {
  return map.layers.length;
}
