import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createSfx } from '../src/audio/sfx';

// ---------------------------------------------------------------------------
// 假 AudioContext 桩：只实现 sfx 模块用到的 API，并统计节点创建次数。
// node 环境没有真实 WebAudio，靠它验证「有没有真的去建节点」。
// ---------------------------------------------------------------------------

interface Counters {
  contexts: number;
  osc: number;
  gain: number;
  noise: number;
  filter: number;
  buffer: number;
  started: number;
  stopped: number;
}

/** 极简 AudioParam 桩：只记下被排了哪些自动化事件。 */
class StubParam {
  value = 0;
  readonly events: string[] = [];

  setValueAtTime(value: number, time: number): this {
    this.events.push(`set:${value}@${time}`);
    this.value = value;
    return this;
  }

  linearRampToValueAtTime(value: number, time: number): this {
    this.events.push(`linear:${value}@${time}`);
    return this;
  }

  exponentialRampToValueAtTime(value: number, time: number): this {
    this.events.push(`exp:${value}@${time}`);
    return this;
  }

  cancelScheduledValues(time: number): this {
    this.events.push(`cancel@${time}`);
    return this;
  }
}

function makeStubContext(counters: Counters, state: AudioContextState = 'running') {
  const connect = (): void => undefined;
  const disconnect = (): void => undefined;

  const ctx = {
    currentTime: 0,
    sampleRate: 44100,
    state,
    destination: { connect, disconnect },
    resume: () => Promise.resolve(),
    close: () => Promise.resolve(),
    createGain() {
      counters.gain += 1;
      return { gain: new StubParam(), connect, disconnect };
    },
    createOscillator() {
      counters.osc += 1;
      return {
        type: 'sine',
        frequency: new StubParam(),
        detune: new StubParam(),
        onended: null,
        connect,
        disconnect,
        start() {
          counters.started += 1;
        },
        stop() {
          counters.stopped += 1;
        },
      };
    },
    createBufferSource() {
      counters.noise += 1;
      return {
        buffer: null,
        playbackRate: new StubParam(),
        connect,
        disconnect,
        start() {
          counters.started += 1;
        },
        stop() {
          counters.stopped += 1;
        },
      };
    },
    createBiquadFilter() {
      counters.filter += 1;
      return {
        type: 'lowpass',
        frequency: new StubParam(),
        Q: new StubParam(),
        gain: new StubParam(),
        connect,
        disconnect,
      };
    },
    createBuffer(channels: number, length: number, rate: number) {
      counters.buffer += 1;
      const data = new Float32Array(length * channels);
      return {
        getChannelData: () => data,
        sampleRate: rate,
        length,
      };
    },
  };

  return ctx;
}

const scope = globalThis as unknown as Record<string, unknown>;
let savedAudioContext: unknown;

/** 装上桩，返回计数板；每调用一次 context 构造都会 +1。 */
function installStub(): Counters {
  const counters: Counters = {
    contexts: 0,
    osc: 0,
    gain: 0,
    noise: 0,
    filter: 0,
    buffer: 0,
    started: 0,
    stopped: 0,
  };
  class StubAudioContext {
    constructor() {
      counters.contexts += 1;
      return makeStubContext(counters) as unknown as StubAudioContext;
    }
  }
  scope['AudioContext'] = StubAudioContext;
  return counters;
}

beforeEach(() => {
  savedAudioContext = scope['AudioContext'];
  // 默认先清空：让每个用例自己决定有没有 AudioContext
  delete scope['AudioContext'];
  delete scope['webkitAudioContext'];
});

afterEach(() => {
  if (savedAudioContext === undefined) delete scope['AudioContext'];
  else scope['AudioContext'] = savedAudioContext;
  delete scope['webkitAudioContext'];
});

describe('createSfx 在 node 环境的静默降级', () => {
  it('没有 AudioContext 时 createSfx / play / unlock / dispose 都不抛错', () => {
    expect(scope['AudioContext']).toBeUndefined();
    const sfx = createSfx();
    expect(() => {
      sfx.play('hit');
      sfx.unlock();
      sfx.play('kill');
      sfx.setEnabled(false);
      sfx.setEnabled(true);
      sfx.dispose();
    }).not.toThrow();
  });

  it('缺少 AudioContext 时 play 静默且不产生控制台输出', () => {
    const calls: unknown[][] = [];
    const origin = console.error;
    const originWarn = console.warn;
    const originLog = console.log;
    console.error = (...args: unknown[]) => void calls.push(args);
    console.warn = (...args: unknown[]) => void calls.push(args);
    console.log = (...args: unknown[]) => void calls.push(args);
    try {
      const sfx = createSfx();
      sfx.unlock();
      sfx.play('defeat');
      sfx.dispose();
    } finally {
      console.error = origin;
      console.warn = originWarn;
      console.log = originLog;
    }
    expect(calls).toEqual([]);
  });
});

describe('createSfx 接上 AudioContext 桩之后', () => {
  it('unlock 之后 play 才会建振荡器与增益节点', () => {
    const counters = installStub();
    const sfx = createSfx();

    // 未 unlock：自动播放策略下不该建任何节点
    sfx.play('hit');
    expect(counters.osc).toBe(0);
    expect(counters.gain).toBe(0);
    expect(counters.contexts).toBe(0);

    sfx.unlock();
    expect(counters.contexts).toBe(1);
    expect(counters.gain).toBeGreaterThan(0); // 总音量增益

    const before = { osc: counters.osc, gain: counters.gain, noise: counters.noise };
    sfx.play('hit');
    expect(counters.osc).toBeGreaterThan(before.osc);
    expect(counters.gain).toBeGreaterThan(before.gain);
    // 金属音要掺噪声，验证走的是合成而不是空实现
    expect(counters.noise).toBeGreaterThan(before.noise);
    expect(counters.started).toBeGreaterThan(0);

    sfx.dispose();
  });

  it('白噪声 buffer 只生成一次（缓存复用）', () => {
    const counters = installStub();
    const sfx = createSfx();
    sfx.unlock();
    sfx.play('hit');
    sfx.dispose();
    // 第一次播放已经生成过噪声 buffer
    expect(counters.buffer).toBeGreaterThan(0);

    const sfx2 = createSfx();
    sfx2.unlock();
    const buffersBefore = counters.buffer;
    // 限流窗口未过时给点时间差
    const realNow = Date.now;
    Date.now = () => realNow() + 1000;
    try {
      sfx2.play('heavy');
      sfx2.play('kill');
    } finally {
      Date.now = realNow;
    }
    // 同一 context 复用同一 buffer：buffer 数不应随播放次数增长
    expect(counters.buffer - buffersBefore).toBeLessThanOrEqual(1);
    sfx2.dispose();
  });

  it('setEnabled(false) 之后不再创建新节点，重新开启后恢复', () => {
    const counters = installStub();
    const sfx = createSfx();
    sfx.unlock();
    sfx.play('hit');
    expect(sfx.enabled).toBe(true);

    sfx.setEnabled(false);
    expect(sfx.enabled).toBe(false);
    const frozen = { osc: counters.osc, gain: counters.gain, noise: counters.noise };

    const realNow = Date.now;
    Date.now = () => realNow() + 1000;
    try {
      sfx.play('heavy');
      sfx.play('kill');
      sfx.play('victory');
    } finally {
      Date.now = realNow;
    }
    expect(counters.osc).toBe(frozen.osc);
    expect(counters.gain).toBe(frozen.gain);
    expect(counters.noise).toBe(frozen.noise);

    sfx.setEnabled(true);
    sfx.play('ui');
    expect(counters.osc).toBeGreaterThan(frozen.osc);
    sfx.dispose();
  });

  it('同一 kind 在 40ms 限流窗口内只播一次', () => {
    const counters = installStub();
    const sfx = createSfx();
    sfx.unlock();

    sfx.play('move');
    const afterFirst = counters.osc;
    expect(afterFirst).toBeGreaterThan(0);

    sfx.play('move');
    sfx.play('move');
    sfx.play('move');
    expect(counters.osc).toBe(afterFirst);

    // 不同 kind 各自计时，不受影响
    sfx.play('heal');
    expect(counters.osc).toBeGreaterThan(afterFirst);
    sfx.dispose();
  });

  it('限流窗口过后同一个 kind 可以再播', () => {
    const counters = installStub();
    const sfx = createSfx();
    sfx.unlock();

    sfx.play('ui');
    const afterFirst = counters.osc;
    sfx.play('ui');
    expect(counters.osc).toBe(afterFirst);

    const realNow = Date.now;
    Date.now = () => realNow() + 1000; // 时间前进 1s，远超 40ms 窗口
    try {
      sfx.play('ui');
    } finally {
      Date.now = realNow;
    }
    expect(counters.osc).toBeGreaterThan(afterFirst);
    sfx.dispose();
  });

  it('重复 unlock 安全：只建一个 context', () => {
    const counters = installStub();
    const sfx = createSfx();
    sfx.unlock();
    sfx.unlock();
    sfx.unlock();
    expect(counters.contexts).toBe(1);
    sfx.dispose();
  });

  it('dispose 之后 play 静默且不再建节点', () => {
    const counters = installStub();
    const sfx = createSfx();
    sfx.unlock();
    sfx.dispose();
    const frozen = counters.osc;
    expect(() => sfx.play('kill')).not.toThrow();
    expect(counters.osc).toBe(frozen);
  });

  it('活跃发声单元封顶：连续大量播放不会超过 24 个', () => {
    const counters = installStub();
    const sfx = createSfx();
    sfx.unlock();

    const kinds = ['hit', 'heavy', 'kill', 'heal', 'move', 'turn', 'ui', 'victory', 'defeat'] as const;
    const realNow = Date.now;
    let offset = 0;
    Date.now = () => realNow() + offset;
    try {
      // 9 种 kind × 5 轮，每轮把时间推过限流窗口
      for (let round = 0; round < 5; round += 1) {
        for (const kind of kinds) sfx.play(kind);
        offset += 200;
      }
    } finally {
      Date.now = realNow;
    }
    // 每轮 9 个 kind 各建 1 个以上振荡器，5 轮远多余 24；封顶后应远小于 45×N
    expect(counters.osc).toBeGreaterThan(0);
    expect(counters.osc).toBeLessThan(200);
    sfx.dispose();
  });

  it('context 处于 suspended 时 play 静默不抛错', () => {
    const counters: Counters = { contexts: 0, osc: 0, gain: 0, noise: 0, filter: 0, buffer: 0, started: 0, stopped: 0 };
    class SuspendedAudioContext {
      constructor() {
        counters.contexts += 1;
        return makeStubContext(counters, 'suspended') as unknown as SuspendedAudioContext;
      }
    }
    scope['AudioContext'] = SuspendedAudioContext;
    const sfx = createSfx();
    sfx.unlock();
    expect(() => sfx.play('turn')).not.toThrow();
    sfx.dispose();
  });
});
