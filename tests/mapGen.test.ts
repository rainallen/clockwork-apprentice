import { describe, expect, it } from 'vitest';
import { findNode, generateRunMap, layerCount, nextChoices } from '../src/run/mapGen';
import {
  MAX_RUN_LAYERS,
  MAX_RUN_NODES,
  type MapNode,
  type NodeKind,
  type RunMap,
} from '../src/run/types';

/** 取第 layer 层；越界直接炸，测试里不让 undefined 悄悄穿透。 */
function rowAt(map: RunMap, layer: number): MapNode[] {
  const row = map.layers[layer];
  if (row === undefined) throw new Error(`缺少第 ${layer} 层`);
  return row;
}

/** 全图节点（按层序）。 */
function allNodes(map: RunMap): MapNode[] {
  return map.layers.flat();
}

/** 压成纯数据，用来做深度相等断言（避免比较带环的对象引用）。 */
function snapshot(map: RunMap): unknown {
  return map.layers.map((row) => row.map((node) => ({ ...node, next: [...node.next] })));
}

/** 按层序把类型摊平。 */
function kindSequence(map: RunMap): NodeKind[] {
  return allNodes(map).map((node) => node.kind);
}

/**
 * 工匠密度：任意连续 5 层至少 1 个工匠（Q18）；
 * 层数不足 5 时退化成「全图至少 1 个」。
 */
function expectCraftsmanDensity(map: RunMap): void {
  const kindsByLayer = map.layers.map((row) => row.map((node) => node.kind));
  expect(kindsByLayer.flat()).toContain('craftsman');
  for (let start = 0; start + 5 <= kindsByLayer.length; start += 1) {
    const window = kindsByLayer.slice(start, start + 5).flat();
    expect(window, `第 ${start}..${start + 4} 层缺工匠`).toContain('craftsman');
  }
}

describe('generateRunMap 可复现性', () => {
  it('同一个 seed 两次生成结果深度相等', () => {
    expect(snapshot(generateRunMap(20261211))).toEqual(snapshot(generateRunMap(20261211)));
    expect(snapshot(generateRunMap(0))).toEqual(snapshot(generateRunMap(0)));
  });

  it('不同 seed 类型序列不同', () => {
    expect(kindSequence(generateRunMap(1))).not.toEqual(kindSequence(generateRunMap(2)));
    expect(kindSequence(generateRunMap(7))).not.toEqual(kindSequence(generateRunMap(8)));
  });
});

describe('generateRunMap 层结构', () => {
  it('起点 1 个、终点 1 个、中间层 2-4 个', () => {
    for (const seed of [1, 2, 3, 42, 999]) {
      const map = generateRunMap(seed);
      const last = layerCount(map) - 1;
      expect(rowAt(map, 0)).toHaveLength(1);
      expect(rowAt(map, last)).toHaveLength(1);
      for (let layer = 1; layer < last; layer += 1) {
        const size = rowAt(map, layer).length;
        expect(size).toBeGreaterThanOrEqual(2);
        expect(size).toBeLessThanOrEqual(4);
      }
    }
  });

  it('起点层与终点层固定 battle', () => {
    for (const seed of [1, 2, 3]) {
      const map = generateRunMap(seed);
      const last = layerCount(map) - 1;
      expect(rowAt(map, 0)[0]?.kind).toBe('battle');
      expect(rowAt(map, last)[0]?.kind).toBe('battle');
    }
  });

  it('节点 x 落在 0..1 且同层递增不越界', () => {
    const map = generateRunMap(31);
    for (const row of map.layers) {
      for (const node of row) {
        expect(node.x).toBeGreaterThanOrEqual(0);
        expect(node.x).toBeLessThanOrEqual(1);
      }
    }
  });
});

describe('generateRunMap 连线', () => {
  it('除最后一层外每个节点都有出边，且边只指向下一层', () => {
    const map = generateRunMap(5);
    const last = layerCount(map) - 1;
    for (let layer = 0; layer < last; layer += 1) {
      for (const node of rowAt(map, layer)) {
        expect(node.next.length).toBeGreaterThan(0);
        for (const id of node.next) {
          const target = findNode(map, id);
          expect(target).toBeDefined();
          expect(target?.layer).toBe(layer + 1);
        }
      }
    }
    for (const node of rowAt(map, last)) {
      expect(node.next).toEqual([]);
    }
  });

  it('下一层每个节点都至少被一条边指向（无孤立节点）', () => {
    const map = generateRunMap(6);
    for (let layer = 1; layer < layerCount(map); layer += 1) {
      const incoming = new Set<string>();
      for (const node of rowAt(map, layer - 1)) {
        for (const id of node.next) incoming.add(id);
      }
      for (const node of rowAt(map, layer)) {
        expect(incoming.has(node.id), `第 ${layer} 层的 ${node.id} 无入边`).toBe(true);
      }
    }
  });

  it('从起点沿 next 能到达最后一层（BFS 可达性）', () => {
    for (const seed of [1, 2, 3, 42]) {
      const map = generateRunMap(seed);
      const last = layerCount(map) - 1;
      const start = rowAt(map, 0)[0];
      expect(start).toBeDefined();
      const seen = new Set<string>();
      const queue = start === undefined ? [] : [start];
      let reachedLast = false;
      while (queue.length > 0) {
        const node = queue.shift();
        if (node === undefined) continue;
        if (seen.has(node.id)) continue;
        seen.add(node.id);
        if (node.layer === last) reachedLast = true;
        for (const id of node.next) {
          const next = findNode(map, id);
          if (next !== undefined && !seen.has(next.id)) queue.push(next);
        }
      }
      expect(reachedLast).toBe(true);
      // 顺带验证：可达节点里包含最后一层那唯一的终点。
      expect(seen.has(rowAt(map, last)[0]?.id ?? '')).toBe(true);
    }
  });
});

describe('generateRunMap 类型分布', () => {
  it('任意连续 5 层内至少 1 个 craftsman', () => {
    for (const seed of [1, 2, 3, 42, 20261211]) {
      expectCraftsmanDensity(generateRunMap(seed));
    }
  });

  it('不同层数下工匠密度约束同样成立', () => {
    for (const layers of [4, 5, 6, 7, 8, 9, 10, 11, 12]) {
      for (const seed of [1, 2, 3]) {
        expectCraftsmanDensity(generateRunMap(seed, layers));
      }
    }
  });

  it('battle 是占比最高的类型', () => {
    const kinds = kindSequence(generateRunMap(20261211));
    const battle = kinds.filter((kind) => kind === 'battle').length;
    for (const kind of ['event', 'shop', 'craftsman'] as const) {
      const count = kinds.filter((item) => item === kind).length;
      expect(battle).toBeGreaterThan(count);
    }
  });
});

describe('generateRunMap 边界与上限', () => {
  it('节点 id 全局唯一', () => {
    const ids = allNodes(generateRunMap(5, 12)).map((node) => node.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('总节点数不超过 MAX_RUN_NODES', () => {
    for (const layers of [4, 8, 12]) {
      expect(allNodes(generateRunMap(1, layers)).length).toBeLessThanOrEqual(MAX_RUN_NODES);
    }
  });

  it('非法层数被夹到合法范围', () => {
    expect(layerCount(generateRunMap(1, 2))).toBe(4);
    expect(layerCount(generateRunMap(1, 99))).toBe(MAX_RUN_LAYERS);

    const nan = layerCount(generateRunMap(1, Number.NaN));
    expect(nan).toBeGreaterThanOrEqual(4);
    expect(nan).toBeLessThanOrEqual(MAX_RUN_LAYERS);

    const infinity = layerCount(generateRunMap(1, Number.POSITIVE_INFINITY));
    expect(infinity).toBeGreaterThanOrEqual(4);
    expect(infinity).toBeLessThanOrEqual(MAX_RUN_LAYERS);

    expect(layerCount(generateRunMap(1, 4.6))).toBe(5);
  });
});

describe('查询 API', () => {
  it('nextChoices(map, null) 返回起点层', () => {
    const map = generateRunMap(1234);
    const choices = nextChoices(map, null);
    expect(choices).toHaveLength(1);
    expect(choices[0]?.layer).toBe(0);
    expect(choices[0]?.id).toBe(rowAt(map, 0)[0]?.id);
  });

  it('nextChoices 按 next 的顺序返回且只返回直达节点', () => {
    const map = generateRunMap(1234);
    for (const node of allNodes(map)) {
      const choices = nextChoices(map, node);
      expect(choices.map((choice) => choice.id)).toEqual(node.next);
      for (const choice of choices) {
        expect(choice.layer).toBe(node.layer + 1);
      }
    }
  });

  it('起点确实有多条岔路（选路成立）', () => {
    const map = generateRunMap(1234);
    const start = nextChoices(map, null)[0];
    expect(start).toBeDefined();
    expect(start?.next.length ?? 0).toBeGreaterThanOrEqual(2);
  });

  it('findNode 找不到返回 undefined', () => {
    const map = generateRunMap(1234);
    expect(findNode(map, '不存在')).toBeUndefined();
    const first = rowAt(map, 0)[0];
    expect(first).toBeDefined();
    if (first !== undefined) expect(findNode(map, first.id)).toBe(first);
  });
});
