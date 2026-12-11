import { describe, expect, it } from 'vitest';
import { delayUnit, hastenUnit, insertAfter } from '../src/battle/timing';

/** 一条五人队列：a 是本轮当前行动者。 */
function queue(): string[] {
  return ['a', 'b', 'c', 'd', 'e'];
}

describe('时序词条·hastenUnit（把自己提前）', () => {
  it('index 3 提前 1 位 → 到 index 2，moved:1', () => {
    const result = hastenUnit(queue(), 'd', 1);
    expect(result.queue).toEqual(['a', 'b', 'd', 'c', 'e']);
    expect(result.moved).toBe(1);
    expect(result.blocked).toBe('none');
    expect(result.queue[2]).toBe('d');
  });

  it('请求提前 5 位时最多到 index 1，moved 只算实际值', () => {
    const result = hastenUnit(queue(), 'd', 5);
    // 不能越过 queue[0]（a 正在行动），到顶就是 index 1。
    expect(result.queue).toEqual(['a', 'd', 'b', 'c', 'e']);
    expect(result.queue[1]).toBe('d');
    expect(result.queue[0]).toBe('a');
    expect(result.moved).toBe(2);
  });

  it('已经紧跟在队首后面时再提前 = 原位不动，blocked 仍为 none', () => {
    const result = hastenUnit(queue(), 'b', 3);
    expect(result.queue).toEqual(queue());
    expect(result.moved).toBe(0);
    expect(result.blocked).toBe('none');
  });

  it('目标不在队列 → blocked:missing', () => {
    const result = hastenUnit(queue(), 'ghost', 2);
    expect(result.blocked).toBe('missing');
    expect(result.moved).toBe(0);
    expect(result.queue).toEqual(queue());
  });
});

describe('时序词条·delayUnit（把目标推后）', () => {
  it('推后 1 位 → 与后面那位交换', () => {
    const result = delayUnit(queue(), 'b', 1);
    expect(result.queue).toEqual(['a', 'c', 'b', 'd', 'e']);
    expect(result.moved).toBe(1);
    expect(result.blocked).toBe('none');
  });

  it('推后 99 位时最多到最后一位，moved 少于 99', () => {
    const result = delayUnit(queue(), 'b', 99);
    expect(result.queue).toEqual(['a', 'c', 'd', 'e', 'b']);
    expect(result.queue[result.queue.length - 1]).toBe('b');
    expect(result.moved).toBe(3);
    expect(result.moved).toBeLessThan(99);
  });

  it('已经在最后一位时推后 = 原位不动', () => {
    const result = delayUnit(queue(), 'e', 2);
    expect(result.queue).toEqual(queue());
    expect(result.moved).toBe(0);
    expect(result.blocked).toBe('none');
  });

  it('目标不在队列 → blocked:missing', () => {
    const result = delayUnit(queue(), 'ghost', 1);
    expect(result.blocked).toBe('missing');
    expect(result.queue).toEqual(queue());
  });
});

describe('时序词条·当前行动者锁定（queue[0] 不可挪走）', () => {
  it('对 queue[0] 用 hastenUnit → locked、队列不变', () => {
    const result = hastenUnit(queue(), 'a', 3);
    expect(result.blocked).toBe('locked');
    expect(result.moved).toBe(0);
    expect(result.queue).toEqual(queue());
  });

  it('对 queue[0] 用 delayUnit → locked、队列不变', () => {
    const result = delayUnit(queue(), 'a', 3);
    expect(result.blocked).toBe('locked');
    expect(result.moved).toBe(0);
    expect(result.queue).toEqual(queue());
  });

  it('对 queue[0] 用 insertAfter → locked、队列不变', () => {
    const result = insertAfter(queue(), 'a', 'd');
    expect(result.blocked).toBe('locked');
    expect(result.moved).toBe(0);
    expect(result.queue).toEqual(queue());
  });
});

describe('时序词条·insertAfter（插到某人后面）', () => {
  it('正常插入：unitId 落到 afterId 的下一位', () => {
    const result = insertAfter(queue(), 'e', 'b');
    expect(result.queue).toEqual(['a', 'b', 'e', 'c', 'd']);
    expect(result.queue.indexOf('e')).toBe(result.queue.indexOf('b') + 1);
    expect(result.moved).toBe(2);
    expect(result.blocked).toBe('none');
  });

  it('afterId 是队首时插到 index 1', () => {
    const result = insertAfter(queue(), 'd', 'a');
    expect(result.queue).toEqual(['a', 'd', 'b', 'c', 'e']);
    expect(result.queue[0]).toBe('a');
    expect(result.queue[1]).toBe('d');
    expect(result.moved).toBe(2);
  });

  it('插到自己后面 = 原样，不报错', () => {
    const result = insertAfter(queue(), 'c', 'c');
    expect(result.queue).toEqual(queue());
    expect(result.moved).toBe(0);
    expect(result.blocked).toBe('none');
  });

  it('unitId 不存在 → blocked:missing', () => {
    const result = insertAfter(queue(), 'ghost', 'b');
    expect(result.blocked).toBe('missing');
    expect(result.moved).toBe(0);
    expect(result.queue).toEqual(queue());
  });

  it('afterId 不存在 → blocked:missing', () => {
    const result = insertAfter(queue(), 'b', 'ghost');
    expect(result.blocked).toBe('missing');
    expect(result.queue).toEqual(queue());
  });
});

describe('时序词条·边界', () => {
  it('steps ≤ 0 或非整数 → moved:0、blocked:none、队列原样', () => {
    for (const steps of [0, -1, -99, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      const hastened = hastenUnit(queue(), 'd', steps);
      expect(hastened.moved).toBe(0);
      expect(hastened.blocked).toBe('none');
      expect(hastened.queue).toEqual(queue());

      const delayed = delayUnit(queue(), 'd', steps);
      expect(delayed.moved).toBe(0);
      expect(delayed.blocked).toBe('none');
      expect(delayed.queue).toEqual(queue());
    }
  });

  it('空队列不会崩：任何操作都是 missing', () => {
    const empty: string[] = [];
    expect(hastenUnit(empty, 'a', 1).blocked).toBe('missing');
    expect(delayUnit(empty, 'a', 1).blocked).toBe('missing');
    expect(insertAfter(empty, 'a', 'b').blocked).toBe('missing');
    expect(hastenUnit(empty, 'a', 1).queue).toEqual([]);
  });

  it('不可变性：调用后原数组内容与长度不变，且返回的是新数组', () => {
    const original = queue();
    const shifted = [
      hastenUnit(original, 'd', 2),
      hastenUnit(original, 'a', 2),
      delayUnit(original, 'b', 2),
      delayUnit(original, 'a', 2),
      insertAfter(original, 'e', 'a'),
      insertAfter(original, 'ghost', 'a'),
    ];

    for (const result of shifted) {
      expect(original).toEqual(['a', 'b', 'c', 'd', 'e']);
      expect(original).toHaveLength(5);
      expect(result.queue).not.toBe(original);
    }
  });
});
