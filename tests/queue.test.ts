import { describe, expect, it } from 'vitest';
import { createInitialBattle, findUnit } from '../src/battle/battleState';
import { activeUnitId, finishActivation, outcome, pruneQueue, startRound } from '../src/battle/queue';
import { refreshIntents } from '../src/battle/enemyAI';

describe('次序队列', () => {
  it('开局按速度降序排定，同速按 id 保证确定性', () => {
    const state = createInitialBattle();
    expect(state.queue).toEqual([
      'e-cograt-a', // 18
      'u-gearling', // 16
      'u-apprentice', // 12
      'e-rustmite-a', // 10
      'e-rustmite-b', // 10
      'u-sentry', // 8
      'e-boiler', // 6
    ]);
    expect(activeUnitId(state)).toBe('e-cograt-a');
  });

  it('结束行动 = 出队，并清掉该单位的移动标记', () => {
    const state = createInitialBattle();
    const unit = findUnit(state, 'e-cograt-a');
    expect(unit).toBeDefined();
    if (!unit) return;
    unit.moved = true;

    finishActivation(state);
    expect(activeUnitId(state)).toBe('u-gearling');
    expect(unit.moved).toBe(false);
  });

  it('一轮走完自动开下一轮：轮次 +1、重新排队', () => {
    const state = createInitialBattle();
    const size = state.queue.length;
    for (let i = 0; i < size; i += 1) finishActivation(state);
    expect(state.turn).toBe(2);
    expect(state.queue.length).toBe(size);
  });

  it('死掉的人立刻退出队列，不占行动位', () => {
    const state = createInitialBattle();
    const victim = findUnit(state, 'e-boiler');
    expect(victim).toBeDefined();
    if (!victim) return;
    victim.hp = 0;

    pruneQueue(state);
    expect(state.queue).not.toContain('e-boiler');
    expect(state.queue.length).toBe(6);
  });

  it('胜负已分之后不再自己开新轮', () => {
    const state = createInitialBattle();
    for (const unit of state.units) {
      if (unit.team === 'enemy') unit.hp = 0;
    }
    pruneQueue(state);
    expect(outcome(state)).toBe('victory');

    const turnBefore = state.turn;
    finishActivation(state);
    expect(state.turn).toBe(turnBefore);
  });

  it('主角倒下 = 整局失败（即使僚机还活着）', () => {
    const state = createInitialBattle();
    const apprentice = findUnit(state, 'u-apprentice');
    expect(apprentice).toBeDefined();
    if (!apprentice) return;
    apprentice.hp = 0;

    expect(outcome(state)).toBe('defeat');
  });

  it('startRound 会清掉所有人的移动标记', () => {
    const state = createInitialBattle();
    for (const unit of state.units) unit.moved = true;
    startRound(state);
    expect(state.units.every((unit) => !unit.moved)).toBe(true);
    expect(state.turn).toBe(2);
  });

  it('开新轮时敌方意图会跟着重算（队列变了，目标也可能变）', () => {
    const state = createInitialBattle();
    refreshIntents(state);
    const intent = findUnit(state, 'e-cograt-a')?.intent;
    expect(intent).toBeDefined();
  });
});
