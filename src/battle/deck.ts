import type { CardInstance, CardPiles } from '../core/cards';

/**
 * 牌库操作（M2）：抽手牌 / 打出 / 弃手牌 / 删牌 / 升级。
 *
 * 所有函数都**原地**改传进来的 piles（集成方只持有一个对象，不搞返回值搬家），
 * 随机只走传入的 rng，不碰 Math.random——这样回放和单元测试才能复现。
 */

/** 0..1 的随机源。 */
export type Rng = () => number;

/**
 * 可复现的随机数（同一 seed 同一序列）。用 mulberry32：
 * 32 位状态加几次位运算，短到能一眼看完，分布对抽牌足够，且跨平台结果一致。
 */
export function createRng(seed: number): Rng {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 交换两项。noUncheckedIndexedAccess 下越界读是 undefined，顺手当了边界保护。 */
function swapAt<T>(list: T[], a: number, b: number): void {
  const first = list[a];
  const second = list[b];
  if (first === undefined || second === undefined) return;
  list[a] = second;
  list[b] = first;
}

/** Fisher–Yates 原地洗牌，只用传入的 rng，保证同 seed 同结果。 */
function shuffle<T>(list: T[], rng: Rng): void {
  for (let i = list.length - 1; i > 0; i -= 1) {
    // rng 约定 0..1，夹一下防止实现返回 1 时越界。
    const j = Math.min(Math.floor(rng() * (i + 1)), i);
    swapAt(list, i, j);
  }
}

/** 洗一个牌堆（回收词条把弃牌堆洗回牌库时用）；与内部洗牌同一条实现。 */
export function shuffleCards(list: CardInstance[], rng: Rng): void {
  shuffle(list, rng);
}

/**
 * 抽手牌：从牌库抽 count 张（默认 3）。牌库不够时把弃牌堆洗回牌库再抽。
 *
 * 不先洗牌——牌库顺序是游戏进程的一部分（升级/删牌后玩家能感觉到顺序变化），
 * 只有真的抽不出来时才动洗牌，并且把剩余牌库一起重洗（弃牌回填后整副重排，
 * 单洗弃牌堆等于让玩家背住牌库尾部顺序）。
 * 洗回后仍不足 count 就抽到多少算多少，不抛错。
 */
export function drawHand(
  piles: CardPiles,
  rng: Rng,
  count = 3,
): {
  drawn: CardInstance[];
  /** 这次抽牌是否发生过「弃牌堆洗回牌库」。 */
  reshuffled: boolean;
} {
  const drawn: CardInstance[] = [];
  let reshuffled = false;
  const target = Math.max(0, Math.floor(count));

  if (target > piles.deck.length && piles.discard.length > 0) {
    reshuffled = true;
    // 原地搬牌，保持 deck/discard 数组身份不变（集成方可能缓存了引用）。
    piles.deck.push(...piles.discard);
    piles.discard.length = 0;
    shuffle(piles.deck, rng);
  }

  while (drawn.length < target) {
    const card = piles.deck.shift();
    if (card === undefined) break;
    drawn.push(card);
    piles.hand.push(card);
  }

  return { drawn, reshuffled };
}

/** 手牌全部进弃牌堆（待机/跳过时用）。 */
export function discardHand(piles: CardPiles): void {
  piles.discard.push(...piles.hand);
  piles.hand.length = 0;
}

/**
 * 打出选中的那张：它进弃牌堆，手里剩下的牌也一起进弃牌堆（抽三选一，其余弃掉）。
 * chosen 必须来自当前 hand；找不到就什么都不做——防止 UI 传了个旧引用把牌复制出来。
 */
export function playCard(piles: CardPiles, chosen: CardInstance): void {
  const index = piles.hand.findIndex(
    (card) => card.id === chosen.id && card.level === chosen.level,
  );
  if (index < 0) return;

  const played = piles.hand.splice(index, 1)[0];
  if (played === undefined) return;
  piles.discard.push(played);
  // 没选的牌也一起弃掉，手牌回到空——下个回合重新抽。
  discardHand(piles);
}

/** 从列表里摘掉第一张同 id 同等级的牌。 */
function takeOut(list: CardInstance[], card: CardInstance): boolean {
  const index = list.findIndex(
    (candidate) => candidate.id === card.id && candidate.level === card.level,
  );
  if (index < 0) return false;
  list.splice(index, 1);
  return true;
}

/**
 * 从牌库或弃牌堆永久移除一张牌（M3 删牌用）。同 id 同等级删第一张。
 * 手牌不处理：它只在轮到时存在，删牌发生在轮间。
 */
export function removeCard(piles: CardPiles, card: CardInstance): boolean {
  return takeOut(piles.deck, card) || takeOut(piles.discard, card);
}

/** 把一张牌升到 2 级（已经是 2 级则返回 false）。只在牌库/弃牌堆里找。 */
export function upgradeCard(piles: CardPiles, card: CardInstance): boolean {
  const listed = piles.deck.find(
    (candidate) => candidate.id === card.id && candidate.level === 1,
  ) ?? piles.discard.find(
    (candidate) => candidate.id === card.id && candidate.level === 1,
  );
  if (listed === undefined) return false;
  // 原地改等级：集成方手里可能就是同一个实例。
  listed.level = 2;
  return true;
}

/** 牌库/弃牌堆/手牌数量。 */
export function pileCounts(piles: CardPiles): { deck: number; discard: number; hand: number } {
  return {
    deck: piles.deck.length,
    discard: piles.discard.length,
    hand: piles.hand.length,
  };
}
