import { describe, expect, it } from 'vitest';
import { createFeedback, type FeedbackLayer, type HitInput } from '../src/render/feedback';
import { PALETTE } from '../src/render/palette';

const DT = 1 / 60;

function makeHit(overrides: Partial<HitInput> = {}): HitInput {
  return {
    unitId: 'e-rustmite-a',
    tile: { x: 3, y: 4 },
    damage: 7,
    heal: 0,
    killed: false,
    miss: false,
    strength: 0.5,
    ...overrides,
  };
}

/** 数冻结了多少帧，并返回第一帧解冻的时长（-1 = 一直冻着）。 */
function countFrozen(layer: FeedbackLayer, limit = 120): { frames: number; resumed: number } {
  for (let i = 0; i < limit; i += 1) {
    const allowed = layer.step(DT);
    if (allowed !== 0) return { frames: i, resumed: allowed };
  }
  return { frames: -1, resumed: -1 };
}

interface StubCtx {
  ctx: CanvasRenderingContext2D;
  calls: string[];
  texts: string[];
  /** 每次 fillText 的落笔信息（含描边底色），用来区分「真字」和阴影。 */
  filled: { text: string; x: number; y: number; fillStyle: string }[];
}

/** 只记录调用，不做真绘制：node 环境没有 canvas。 */
function makeStubCtx(): StubCtx {
  const calls: string[] = [];
  const texts: string[] = [];
  const filled: StubCtx['filled'] = [];
  const ctx = {
    font: '',
    textAlign: 'start',
    textBaseline: 'alphabetic',
    fillStyle: '#000000',
    globalAlpha: 1,
    save(): void {
      calls.push('save');
    },
    restore(): void {
      calls.push('restore');
    },
    fillText(text: string, x: number, y: number): void {
      calls.push('fillText');
      texts.push(`${text}@${Math.round(x)},${Math.round(y)}`);
      filled.push({ text, x, y, fillStyle: String(ctx.fillStyle) });
    },
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls, texts, filled };
}

describe('受击反馈：顿帧', () => {
  it('命中后 step 返回 0，冻结结束时返还正常 dt', () => {
    const layer = createFeedback();
    layer.hit(makeHit({ strength: 0.5 }));

    const { frames, resumed } = countFrozen(layer);
    expect(frames).toBeGreaterThanOrEqual(2);
    expect(frames).toBeLessThanOrEqual(6);
    expect(resumed).toBeCloseTo(DT, 10);
    // 解冻后连续帧都放行
    expect(layer.step(DT)).toBe(DT);
  });

  it('杀击冻得比普通命中久', () => {
    const normal = createFeedback();
    normal.hit(makeHit({ strength: 0.5 }));
    const killed = createFeedback();
    killed.hit(makeHit({ strength: 0.5, killed: true, damage: 99 }));

    expect(countFrozen(killed).frames).toBeGreaterThan(countFrozen(normal).frames);
  });

  it('关掉顿帧后立即放行', () => {
    const layer = createFeedback();
    layer.setOptions({ hitStop: false });
    layer.hit(makeHit());
    expect(layer.step(DT)).toBe(DT);
  });

  it('落空不冻帧', () => {
    const layer = createFeedback();
    layer.hit(makeHit({ miss: true, damage: 0 }));
    expect(layer.step(DT)).toBe(DT);
  });
});

describe('受击反馈：屏幕震动', () => {
  it('shake 关闭时偏移恒为 0', () => {
    const layer = createFeedback();
    layer.setOptions({ shake: false });
    layer.hit(makeHit({ strength: 1 }));
    expect(layer.shakeOffset()).toEqual({ x: 0, y: 0 });
    for (let i = 0; i < 30; i += 1) {
      layer.step(DT);
      expect(layer.shakeOffset()).toEqual({ x: 0, y: 0 });
    }
  });

  it('shake 开启时偏移非零，推进两秒后收敛回 0', () => {
    const layer = createFeedback();
    layer.hit(makeHit({ strength: 1 }));
    const first = layer.shakeOffset();
    expect(Math.abs(first.x) + Math.abs(first.y)).toBeGreaterThan(0);

    for (let i = 0; i < 120; i += 1) layer.step(DT);
    expect(layer.shakeOffset()).toEqual({ x: 0, y: 0 });
    expect(layer.busy).toBe(false);
  });

  it('强度越大晃得越远', () => {
    const light = createFeedback();
    light.hit(makeHit({ strength: 0 }));
    const heavy = createFeedback();
    heavy.hit(makeHit({ strength: 1, damage: 40 }));

    const dist = (layer: FeedbackLayer): number => {
      const p = layer.shakeOffset();
      return Math.hypot(p.x, p.y);
    };
    expect(dist(heavy)).toBeGreaterThan(dist(light));
  });

  it('落空不晃', () => {
    const layer = createFeedback();
    layer.hit(makeHit({ miss: true, damage: 0 }));
    expect(layer.shakeOffset()).toEqual({ x: 0, y: 0 });
  });
});

describe('受击反馈：飘字', () => {
  it('有伤害时生成飘字并让 busy 为真', () => {
    const layer = createFeedback();
    expect(layer.busy).toBe(false);
    layer.hit(makeHit({ damage: 7, killed: true }));
    expect(layer.busy).toBe(true);
  });

  it('numbers 关闭时不生成飘字，busy 为 false', () => {
    const layer = createFeedback();
    layer.setOptions({ numbers: false, shake: false, hitStop: false });
    layer.hit(makeHit());
    expect(layer.busy).toBe(false);
    const stub = makeStubCtx();
    layer.draw(stub.ctx, 32);
    expect(stub.calls).toEqual([]);
  });

  it('伤害、治疗、落空各自成文', () => {
    const layer = createFeedback();
    layer.setOptions({ shake: false, hitStop: false });
    layer.hit(makeHit({ damage: 9 }));
    layer.hit(makeHit({ damage: 0, heal: 5 }));
    layer.hit(makeHit({ miss: true, damage: 0 }));

    const stub = makeStubCtx();
    layer.draw(stub.ctx, 32);
    const plain = stub.texts.map((text) => text.split('@')[0]);
    expect(plain).toContain('9');
    expect(plain).toContain('+5');
    expect(plain).toContain('落空');
  });

  it('同一单位连续受击的飘字位置错开', () => {
    const layer = createFeedback();
    layer.setOptions({ shake: false, hitStop: false });
    layer.hit(makeHit({ damage: 3 }));
    layer.hit(makeHit({ damage: 3 }));

    const stub = makeStubCtx();
    layer.draw(stub.ctx, 32);
    // 深色描边底色不算，只看真正填色的那份
    const xs = stub.filled.filter((item) => item.fillStyle === PALETTE.paper).map((item) => item.x);
    expect(xs.length).toBe(2);
    expect(xs[0]).not.toBe(xs[1]);
  });
});

describe('受击反馈：闪白与选项', () => {
  it('命中后 flashOf > 0，0.3 秒后归零', () => {
    const layer = createFeedback();
    layer.hit(makeHit());
    expect(layer.flashOf('e-rustmite-a')).toBeGreaterThan(0);
    expect(layer.flashOf('不存在')).toBe(0);

    for (let i = 0; i < 18; i += 1) layer.step(DT);
    expect(layer.flashOf('e-rustmite-a')).toBe(0);
  });

  it('setOptions 只改传入项且 options 是快照', () => {
    const layer = createFeedback();
    const snapshot = layer.options;
    snapshot.shake = false;
    expect(layer.options.shake).toBe(true);

    layer.setOptions({ shake: false });
    expect(layer.options).toEqual({ shake: false, hitStop: true, numbers: true });
  });
});

describe('受击反馈：reset 与绘制', () => {
  it('reset 清空飘字、闪白、震动与顿帧', () => {
    const layer = createFeedback();
    layer.hit(makeHit({ strength: 1 }));
    expect(layer.busy).toBe(true);
    expect(layer.flashOf('e-rustmite-a')).toBeGreaterThan(0);
    expect(layer.step(DT)).toBe(0);

    layer.reset();
    expect(layer.busy).toBe(false);
    expect(layer.flashOf('e-rustmite-a')).toBe(0);
    expect(layer.shakeOffset()).toEqual({ x: 0, y: 0 });
    expect(layer.step(DT)).toBe(DT);
  });

  it('draw 用桩 ctx 不抛错，且无飘字时不画', () => {
    const layer = createFeedback();
    const empty = makeStubCtx();
    expect(() => layer.draw(empty.ctx, 32)).not.toThrow();
    expect(empty.calls).toEqual([]);

    layer.hit(makeHit({ damage: 12 }));
    const stub = makeStubCtx();
    expect(() => layer.draw(stub.ctx, 32)).not.toThrow();
    expect(stub.calls).toContain('save');
    expect(stub.calls).toContain('fillText');
    expect(stub.calls).toContain('restore');
  });
});
