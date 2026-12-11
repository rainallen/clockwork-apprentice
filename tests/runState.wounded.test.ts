import { describe, expect, it } from 'vitest';
import { createRun, activeParty, markDowned, memberOf, reviveAll, deserializeRun, serializeRun } from '../src/run/runState';

/** M4 战损：被打倒的人缺席到下一个工匠节点，回满血不等于没受伤。 */
describe('战损规则', () => {
  it('开局全员在列，没有缺席', () => {
    const run = createRun(11);
    expect(activeParty(run)).toHaveLength(run.party.length);
    expect(run.party.every((member) => member.downed !== true)).toBe(true);
  });

  it('markDowned 把人标成缺席并清空血量，但人还在队伍里（牌库不丢）', () => {
    const run = createRun(12);
    const target = run.party[1];
    expect(target).toBeDefined();
    if (!target) return;
    const deckSize = target.deck.length;

    markDowned(run, [target.unitId]);

    const after = memberOf(run, target.unitId);
    expect(after?.downed).toBe(true);
    expect(after?.hp).toBe(0);
    expect(after?.deck).toHaveLength(deckSize);
    expect(activeParty(run).some((member) => member.unitId === target.unitId)).toBe(false);
  });

  it('多个成员同时倒下都会被标，且不误伤别人', () => {
    const run = createRun(13);
    const ids = run.party.slice(1).map((member) => member.unitId);
    markDowned(run, ids);

    expect(activeParty(run)).toHaveLength(1);
    expect(run.party[0]?.downed).not.toBe(true);
    for (const id of ids) expect(memberOf(run, id)?.downed).toBe(true);
  });

  it('reviveAll 让所有人归队并回满血（工匠修好）', () => {
    const run = createRun(14);
    markDowned(run, run.party.slice(1).map((member) => member.unitId));

    reviveAll(run);

    expect(run.party.every((member) => member.downed !== true)).toBe(true);
    expect(run.party.every((member) => member.hp === member.maxHp)).toBe(true);
    expect(activeParty(run)).toHaveLength(run.party.length);
  });

  it('缺席标记能存进跑图存档并读回来', () => {
    const run = createRun(15);
    const target = run.party[2];
    if (!target) return;
    markDowned(run, [target.unitId]);

    const restored = deserializeRun(serializeRun(run));
    expect(restored).not.toBeNull();
    expect(restored && memberOf(restored, target.unitId)?.downed).toBe(true);
    expect(restored && activeParty(restored)).toHaveLength(run.party.length - 1);
  });

  it('旧存档没有 downed 字段时按「在列」处理（向后兼容）', () => {
    const run = createRun(16);
    const raw = JSON.parse(serializeRun(run)) as { party: Array<Record<string, unknown>> };
    for (const member of raw.party) delete member.downed;

    const restored = deserializeRun(JSON.stringify(raw));
    expect(restored).not.toBeNull();
    expect(restored?.party.every((member) => member.downed !== true)).toBe(true);
  });

  it('downed 字段类型错误时判为坏档', () => {
    const run = createRun(17);
    const raw = JSON.parse(serializeRun(run)) as { party: Array<Record<string, unknown>> };
    const first = raw.party[0];
    expect(first).toBeDefined();
    if (!first) return;
    first.downed = 'yes';

    expect(deserializeRun(JSON.stringify(raw))).toBeNull();
  });
});
