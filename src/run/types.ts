/**
 * M3 跑图系统的**类型契约**。
 *
 * 分工：地图生成在 run/mapGen.ts，状态与奖励在 run/runState.ts，
 * 事件内容在 run/events.ts，商店在 run/shop.ts，地图界面在 ui/mapView.ts。
 * 这些模块只通过本文件的类型与 RunEffect 通信，互不 import，才能并行写。
 */
import type { CardInstance, CardId } from '../core/cards';

/** 节点类型：战斗 / 随机事件 / 商店 / 工匠；精英（M4）与 BOSS 战（终点层）。 */
export type NodeKind = 'battle' | 'event' | 'shop' | 'craftsman' | 'elite';

/** 地图上一个节点。x/y 是画图用的归一化坐标（0..1），不参与规则。 */
export interface MapNode {
  id: string;
  /** 第几层（0 起）。 */
  layer: number;
  kind: NodeKind;
  /** 归一化横坐标：同一层内从左到右 0..1。 */
  x: number;
  /** 下一层可去的节点 id（跨层连线）。 */
  next: string[];
}

/** 地图 = 每层的节点列表；layer 0 只有一个起点。 */
export interface RunMap {
  layers: MapNode[][];
}

/** 队伍成员：蓝图 + 当前牌库 + 血量（战斗之间要带过去）。 */
export interface RunMember {
  unitId: string;
  blueprint: string;
  /** 局内牌库（跨战斗保留，M3 的奖励直接改这里）。 */
  deck: CardInstance[];
  hp: number;
  maxHp: number;
  /**
   * M4 战损：这一战被打倒后一直缺席，直到下一个工匠节点修好。
   * 缺席期间不参战（但仍留在队伍与牌库里）。
   */
  downed?: boolean;
}

export interface RunState {
  version: typeof RUN_VERSION;
  seed: number;
  /** 每次随机都 +1，配合 seed 派生随机源，保证存档可复现。 */
  rngTick: number;
  map: RunMap;
  /** 已经走到的层（0 = 还没出发）。 */
  layer: number;
  /** 当前所在节点（还没选就是 null）。 */
  currentNodeId: string | null;
  /** 已完成的节点 id。 */
  clearedNodeIds: string[];
  party: RunMember[];
  gold: number;
}

/** 一次奖励/事件/购买的结算描述。由跑图状态统一执行，避免各模块各自改状态。 */
export type RunEffect =
  | { kind: 'gold'; amount: number }
  | { kind: 'heal'; unitId: string; amount: number }
  | { kind: 'damage'; unitId: string; amount: number }
  | { kind: 'addCard'; unitId: string; card: CardInstance }
  | { kind: 'removeCard'; unitId: string; card: CardInstance }
  | { kind: 'upgradeCard'; unitId: string; card: CardInstance };

/** 结算结果：给 UI 一句话 + 是否真的生效（金币不够、牌不在牌库等）。 */
export interface RunEffectOutcome {
  ok: boolean;
  log: string;
}

/** 一局跑图的节点总数上限：超过就当数据坏掉（防手改存档塞一堆节点）。 */
export const MAX_RUN_NODES = 120;

/** 三层以内还要能接上，层数上限防止无限地图。 */
export const MAX_RUN_LAYERS = 12;

export const RUN_VERSION = 1;

/** 卡牌奖励：从卡表里抽 3 张不重复的给玩家挑。 */
export type RewardOffer = { card: CardId; level: 1 | 2 }[];
