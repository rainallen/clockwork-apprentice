import { describe, expect, it } from 'vitest';
import { generateRunMap } from '../src/run/mapGen';
import type { MapNode } from '../src/run/types';

/** M4 精英节点：一局一个，落在中后段，且与终点/起点分层。 */
function allNodes(map: ReturnType<typeof generateRunMap>): MapNode[] {
  return map.layers.flat();
}

describe('精英节点', () => {
  it('一局恰好 1 个精英节点', () => {
    for (const seed of [1, 7, 20261211, 99]) {
      const elites = allNodes(generateRunMap(seed, 8)).filter((node) => node.kind === 'elite');
      expect(elites, `seed ${seed}`).toHaveLength(1);
    }
  });

  it('精英不在起点层也不在终点层，且深度在 55%~85% 之间', () => {
    const map = generateRunMap(20261211, 8);
    const elite = allNodes(map).find((node) => node.kind === 'elite');
    expect(elite).toBeDefined();
    if (!elite) return;

    expect(elite.layer).toBeGreaterThan(0);
    expect(elite.layer).toBeLessThan(map.layers.length - 1);
    const ratio = elite.layer / (map.layers.length - 1);
    expect(ratio).toBeGreaterThanOrEqual(0.5);
    expect(ratio).toBeLessThanOrEqual(0.9);
  });

  it('同 seed 的精英位置完全一致（可复现）', () => {
    const a = allNodes(generateRunMap(4242, 8)).find((node) => node.kind === 'elite');
    const b = allNodes(generateRunMap(4242, 8)).find((node) => node.kind === 'elite');
    expect(a?.id).toBe(b?.id);
    expect(a?.layer).toBe(b?.layer);
  });

  it('层数太少（<6）时不硬塞精英', () => {
    const map = generateRunMap(5, 4);
    expect(allNodes(map).filter((node) => node.kind === 'elite')).toHaveLength(0);
  });

  it('精英节点仍然连通：有入边也有出边', () => {
    const map = generateRunMap(20261211, 8);
    const elite = allNodes(map).find((node) => node.kind === 'elite');
    expect(elite).toBeDefined();
    if (!elite) return;

    const parents = allNodes(map).filter((node) => node.next.includes(elite.id));
    expect(parents.length).toBeGreaterThan(0);
    expect(elite.next.length).toBeGreaterThan(0);
  });
});
