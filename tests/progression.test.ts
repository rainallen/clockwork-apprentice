import { describe, expect, it } from 'vitest';
import { createMeta, tryUnlock } from '../src/meta/unlocks';
import { availableBlueprints, filterPartyByUnlocks, settleRun } from '../src/meta/progression';
import { createRun } from '../src/run/runState';

describe('局外解锁与跑图的接线', () => {
  it('一局胜利按 60 + 4×节点 给点数，并把 runs/nodesCleared 记上', () => {
    const meta = createMeta();
    const run = createRun(3);
    run.clearedNodeIds = ['a', 'b', 'c', 'd', 'e'];

    const outcome = settleRun(meta, run, true);
    expect(outcome.pointsGained).toBe(60 + 4 * 5);
    expect(outcome.meta.points).toBe(80);
    expect(outcome.meta.runs).toBe(1);
    expect(outcome.meta.nodesCleared).toBe(5);
    // 纯函数：原 meta 不变
    expect(meta.points).toBe(0);
    expect(meta.runs).toBe(0);
  });

  it('失败也给点数（10 + 2×节点），连败不会毫无进展', () => {
    const meta = createMeta();
    const run = createRun(4);
    run.clearedNodeIds = ['a', 'b'];

    const outcome = settleRun(meta, run, false);
    expect(outcome.pointsGained).toBe(10 + 2 * 2);
    expect(outcome.meta.points).toBe(14);
  });

  it('默认只有主角与齿轮崽能上，哨兵要解锁后才进队伍', () => {
    const run = createRun(5);
    expect(run.party.map((member) => member.blueprint)).toContain('sentry');

    filterPartyByUnlocks(run, createMeta());
    const blueprints = run.party.map((member) => member.blueprint);
    expect(blueprints).toEqual(['apprentice', 'gearling']);
    expect(blueprints).not.toContain('sentry');
  });

  it('解锁哨兵之后它能重新进队', () => {
    const run = createRun(6);
    let meta = createMeta();
    // 攒够 30 点再解锁哨兵
    meta = settleRun(meta, run, true).meta;
    meta = settleRun(meta, run, true).meta;
    const unlocked = tryUnlock(meta, 'blueprint', 'sentry');
    expect(unlocked.ok).toBe(true);

    filterPartyByUnlocks(run, unlocked.meta);
    expect(run.party.map((member) => member.blueprint)).toContain('sentry');
    expect(availableBlueprints(unlocked.meta)).toContain('sentry');
  });

  it('解锁表坏掉（一个人都不剩）时至少保留 1 个成员，不会出现空队伍', () => {
    const run = createRun(7);
    const emptyMeta = { ...createMeta(), unlockedBlueprints: ['nonexistent'] };

    filterPartyByUnlocks(run, emptyMeta);
    expect(run.party).toHaveLength(1);
  });
});
