import { describe, expect, it } from 'vitest';
import { createInitialBattle, findUnit } from '../src/battle/battleState';
import { deserializeBattle, serializeBattle } from '../src/save/save';

describe('save', () => {
  it('序列化 → 反序列化 往返不丢信息', () => {
    const state = createInitialBattle();
    const unit = findUnit(state, 'u-apprentice');
    if (unit) unit.pos = { x: 3, y: 3 };

    const restored = deserializeBattle(serializeBattle(state));
    expect(restored).not.toBeNull();
    expect(restored).toEqual(state);
  });

  it('版本号不符直接拒绝（不静默迁移）', () => {
    const state = createInitialBattle();
    const raw = JSON.parse(serializeBattle(state)) as Record<string, unknown>;
    raw.version = 999;
    expect(deserializeBattle(JSON.stringify(raw))).toBeNull();
  });

  it('坏 JSON / 越界坐标 / 非法血量全部拒绝', () => {
    const state = createInitialBattle();
    const base = JSON.parse(serializeBattle(state)) as {
      units: Array<Record<string, unknown>>;
    };

    expect(deserializeBattle('{not json')).toBeNull();

    const outOfBounds = structuredClone(base);
    outOfBounds.units[0]!.pos = { x: 99, y: 0 };
    expect(deserializeBattle(JSON.stringify(outOfBounds))).toBeNull();

    const badHp = structuredClone(base);
    badHp.units[0]!.hp = 999;
    expect(deserializeBattle(JSON.stringify(badHp))).toBeNull();

    const duplicateIds = structuredClone(base);
    duplicateIds.units[1]!.id = duplicateIds.units[0]!.id;
    expect(deserializeBattle(JSON.stringify(duplicateIds))).toBeNull();
  });

  it('空盘（没有单位）不算合法存档', () => {
    const state = createInitialBattle();
    const raw = JSON.parse(serializeBattle(state)) as Record<string, unknown>;
    raw.units = [];
    expect(deserializeBattle(JSON.stringify(raw))).toBeNull();
  });
});
