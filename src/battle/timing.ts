/**
 * 时序词条（M2）：把次序队列里的单位提前 / 推后。
 *
 * 设计文档 Q13：次序本身是资源，实现只是数组重排，不做 tick 模拟。
 * 这里全是纯函数——**绝不修改传入数组**，一律返回新数组，方便 UI 层拿旧队列做动画对比。
 *
 * 两条铁律：
 * 1. `queue[0]` 是本轮正在行动的单位，任何操作都不能把它挪走（否则它会「被打断」）；
 * 2. `moved` 记的是**实际**移动了几位，用于提示「推后 1 位」而不是「推后 2 位但其实到底了」。
 */

/** 队列重排结果：新队列 + 实际移动了几位（用于提示「推后 1 位」而不是「推后 2 位但其实到底了」）。 */
export interface QueueShift {
  queue: string[];
  moved: number;
  /** 为什么没完全生效：'none' 正常；'locked' 目标被锁在当前位置（当前行动者）；'missing' 目标不在队列。 */
  blocked: 'none' | 'locked' | 'missing';
}

/** 队列复制一份返回，保证调用方手里的原数组永远不被改动。 */
function unchanged(queue: readonly string[], blocked: QueueShift['blocked'] = 'none'): QueueShift {
  return { queue: queue.slice(), moved: 0, blocked };
}

/** 位移步数是否可用：负数 / 0 / 小数 / NaN / Infinity 一律视为「没有位移」。 */
function isUsableSteps(steps: number): boolean {
  return Number.isInteger(steps) && steps > 0;
}

/** 把自己提前 steps 位：不能越过 queue[0]（当前行动者正在行动，不能被顶掉）。 */
export function hastenUnit(queue: readonly string[], unitId: string, steps: number): QueueShift {
  if (!isUsableSteps(steps)) return unchanged(queue);

  const from = queue.indexOf(unitId);
  // 目标不在队列：可能是已经死了、已被摘掉，调用方需要知道「这一手打空了」。
  if (from < 0) return unchanged(queue, 'missing');
  // 当前行动者自己在行动中，提前没有意义，也不允许。
  if (from === 0) return unchanged(queue, 'locked');

  // 最小只能到 index 1：queue[0] 的位置是禁区。
  const to = Math.max(1, from - steps);
  const moved = from - to;
  if (moved === 0) return unchanged(queue);

  const next = queue.slice();
  const [unit] = next.splice(from, 1);
  if (unit === undefined) return unchanged(queue);
  next.splice(to, 0, unit);
  return { queue: next, moved, blocked: 'none' };
}

/** 把目标推后 steps 位：最多推到最后一位。 */
export function delayUnit(queue: readonly string[], unitId: string, steps: number): QueueShift {
  if (!isUsableSteps(steps)) return unchanged(queue);

  const from = queue.indexOf(unitId);
  if (from < 0) return unchanged(queue, 'missing');
  // 当前行动者已经「正在行动」，推后它等于打断本轮，直接锁死。
  if (from === 0) return unchanged(queue, 'locked');

  const to = Math.min(queue.length - 1, from + steps);
  const moved = to - from;
  if (moved === 0) return unchanged(queue);

  const next = queue.slice();
  const [unit] = next.splice(from, 1);
  if (unit === undefined) return unchanged(queue);
  next.splice(to, 0, unit);
  return { queue: next, moved, blocked: 'none' };
}

/** 把 unitId 插到 afterId 的后面（同队换位用；afterId 是队首时插到 index 1）。 */
export function insertAfter(queue: readonly string[], unitId: string, afterId: string): QueueShift {
  const from = queue.indexOf(unitId);
  const anchor = queue.indexOf(afterId);
  // 任一 id 不在队列：整手牌无效，队列原样返回。
  if (from < 0 || anchor < 0) return unchanged(queue, 'missing');
  // 插到自己后面 = 不动，不算错误。
  if (from === anchor) return unchanged(queue);
  // 当前行动者同样不能被「插队」顶掉自己的位置。
  if (from === 0) return unchanged(queue, 'locked');

  // 先把 unitId 摘出来，再按去掉它之后的锚点位置算落点，避免自己影响索引。
  const rest = queue.filter((_, index) => index !== from);
  const anchorAfterRemoval = anchor > from ? anchor - 1 : anchor;
  const to = anchorAfterRemoval + 1;
  rest.splice(to, 0, unitId);

  return { queue: rest, moved: Math.abs(from - to), blocked: 'none' };
}
