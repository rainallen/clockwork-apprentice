import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBgm, LOOP_STEPS, MAP_SCENE_TODO, STEP_SECONDS } from '../src/audio/bgm';

// ---------------------------------------------------------------------------
// 假 AudioContext 桩：只实现 bgm 模块用到的 API，并统计节点创建次数。
// node 环境没有真实 WebAudio，靠它验证「调度器到底有没有把音符排进时间轴」。
// 时间用可推进的时钟模拟 ctx.currentTime，配合伪定时器验证 lookahead。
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

/** 极简 AudioParam 桩：记住最后一次被排到的目标值。 */
class StubParam {
  value = 0;

  setValueAtTime(value: number, _time: number): this {
    this.value = value;
    return this;
  }

  linearRampToValueAtTime(value: number, _time: number): this {
    this.value = value;
    return this;
  }

  exponentialRampToValueAtTime(value: number, _time: number): this {
    this.value = value;
    return this;
  }

  cancelScheduledValues(_time: number): this {
    return this;
  }
}

interface StubState {
  counts: Counters;
  /** 按创建顺序记下所有 gain 参数：第 0 个是 master 总音量。 */
  gains: StubParam[];
  clock: { t: number };
}

function emptyCounters(): Counters {
  return { contexts: 0, osc: 0, gain: 0, noise: 0, filter: 0, buffer: 0, started: 0, stopped: 0 };
}

function makeStubContext(state: StubState, audioState: AudioContextState = 'running') {
  const connect = (): void => undefined;
  const disconnect = (): void => undefined;

  return {
    get currentTime() {
      return state.clock.t;
    },
    sampleRate: 44100,
    state: audioState,
    destination: { connect, disconnect },
    resume: () => Promise.resolve(),
    close: () => Promise.resolve(),
    createGain() {
      state.counts.gain += 1;
      const param = new StubParam();
      state.gains.push(param);
      return { gain: param, connect, disconnect };
    },
    createOscillator() {
      state.counts.osc += 1;
      return {
        type: 'sine',
        frequency: new StubParam(),
        detune: new StubParam(),
        onended: null,
        connect,
        disconnect,
        start() {
          state.counts.started += 1;
        },
        stop() {
          state.counts.stopped += 1;
        },
      };
    },
    createBufferSource() {
      state.counts.noise += 1;
      return {
        buffer: null,
        playbackRate: new StubParam(),
        onended: null,
        connect,
        disconnect,
        start() {
          state.counts.started += 1;
        },
        stop() {
          state.counts.stopped += 1;
        },
      };
    },
    createBiquadFilter() {
      state.counts.filter += 1;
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
      state.counts.buffer += 1;
      const data = new Float32Array(length * channels);
      return { getChannelData: () => data, sampleRate: rate, length };
    },
  };
}

const scope = globalThis as unknown as Record<string, unknown>;
let savedAudioContext: unknown;
let state: StubState;

/** 装上桩；每个用例自己决定装不装。 */
function installStub(): StubState {
  const created: StubState = { counts: emptyCounters(), gains: [], clock: { t: 0 } };
  class StubAudioContext {
    constructor() {
      created.counts.contexts += 1;
      return makeStubContext(created) as unknown as StubAudioContext;
    }
  }
  scope['AudioContext'] = StubAudioContext;
  state = created;
  return created;
}

/** 节点总数：判断「有没有继续排音符」比看单个计数稳。 */
function nodeTotal(counters: Counters): number {
  return counters.osc + counters.noise + counters.gain + counters.filter + counters.buffer;
}

/** 模拟真实时间走动：时钟前进 + 触发一次调度器心跳（120ms）。 */
function run(ms: number): void {
  const TICK = 120;
  for (let elapsed = 0; elapsed < ms; elapsed += TICK) {
    state.clock.t += TICK / 1000;
    vi.advanceTimersByTime(TICK);
  }
}

beforeEach(() => {
  savedAudioContext = scope['AudioContext'];
  // 默认清空：让每个用例自己决定有没有 AudioContext
  delete scope['AudioContext'];
  delete scope['webkitAudioContext'];
  vi.useFakeTimers();
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  if (savedAudioContext === undefined) delete scope['AudioContext'];
  else scope['AudioContext'] = savedAudioContext;
  delete scope['webkitAudioContext'];
});

describe('createBgm 在 node 环境的静默降级', () => {
  it('没有 AudioContext 时全流程不抛错且 scene 归 null', () => {
    expect(scope['AudioContext']).toBeUndefined();
    const bgm = createBgm();
    expect(() => {
      bgm.play('battle');
      bgm.play('map');
      bgm.play('battle');
      bgm.stop();
      bgm.setEnabled(false);
      bgm.setEnabled(true);
      bgm.unlock();
      bgm.setVolume(Number.NaN);
      bgm.setVolume(-1);
      bgm.setVolume(2);
      bgm.dispose();
      bgm.dispose();
    }).not.toThrow();
    expect(bgm.scene).toBeNull();
    expect(bgm.enabled).toBe(true);
  });

  it('缺少 AudioContext 时零控制台输出', () => {
    const calls: unknown[][] = [];
    const origin = {
      error: console.error,
      warn: console.warn,
      log: console.log,
      info: console.info,
    };
    console.error = (...args: unknown[]) => void calls.push(args);
    console.warn = (...args: unknown[]) => void calls.push(args);
    console.log = (...args: unknown[]) => void calls.push(args);
    console.info = (...args: unknown[]) => void calls.push(args);
    try {
      const bgm = createBgm();
      bgm.unlock();
      bgm.play('battle');
      bgm.setVolume(0.4);
      bgm.play('map');
      bgm.stop();
      bgm.dispose();
      vi.advanceTimersByTime(1000);
    } finally {
      console.error = origin.error;
      console.warn = origin.warn;
      console.log = origin.log;
      console.info = origin.info;
    }
    expect(calls).toEqual([]);
  });
});

describe('循环结构常量', () => {
  it('STEP_SECONDS = 60/96/2，LOOP_STEPS = 16', () => {
    expect(LOOP_STEPS).toBe(16);
    expect(STEP_SECONDS).toBe(60 / 96 / 2);
    expect(STEP_SECONDS).toBe(0.3125);
    // 两小节 = 16 步 = 5 秒
    expect(LOOP_STEPS * STEP_SECONDS).toBeCloseTo(5, 10);
  });

  it("MAP_SCENE_TODO 是一句可引用的中文说明", () => {
    expect(typeof MAP_SCENE_TODO).toBe('string');
    expect(MAP_SCENE_TODO.length).toBeGreaterThan(10);
    expect(MAP_SCENE_TODO).toContain('map');
  });
});

describe('createBgm 接上 AudioContext 桩之后', () => {
  it('unlock 前 play 不建任何节点，unlock 后调度器开始排音符', () => {
    const counts = installStub().counts;
    const bgm = createBgm();

    bgm.play('battle'); // 自动播放策略：手势前不建节点
    expect(counts.contexts).toBe(0);
    expect(counts.osc).toBe(0);
    expect(counts.gain).toBe(0);
    expect(counts.filter).toBe(0);

    bgm.unlock();
    expect(counts.contexts).toBe(1);
    expect(counts.osc).toBeGreaterThan(0);
    expect(counts.gain).toBeGreaterThan(0);
    expect(counts.filter).toBeGreaterThan(0);

    // 继续走时间：棘轮咔（噪声源）等后续步要陆续排进来
    const before = nodeTotal(counts);
    const noiseBefore = counts.noise;
    run(1200);
    expect(nodeTotal(counts)).toBeGreaterThan(before);
    expect(counts.noise).toBeGreaterThan(noiseBefore);

    bgm.dispose();
  });

  it('同一场景重复 play 不会叠第二轨', () => {
    const counts = installStub().counts;
    const bgm = createBgm();
    bgm.unlock();
    bgm.play('battle');
    run(1200);

    const before = nodeTotal(counts);
    bgm.play('battle');
    bgm.play('battle');
    bgm.play('battle');
    expect(nodeTotal(counts)).toBe(before); // 没有新建总线 / 没有第二轨

    // 原来那一轨还在正常排音符
    run(1200);
    expect(nodeTotal(counts)).toBeGreaterThan(before);
    bgm.dispose();
  });

  it("play('map') 换成跑图环境音（不再静音），且与战斗曲不同", () => {
    const counts = installStub().counts;
    const bgm = createBgm();
    bgm.unlock();
    bgm.play('battle');
    expect(bgm.scene).toBe('battle');
    run(1200);

    const beforeMap = nodeTotal(counts);
    bgm.play('map');
    expect(bgm.scene).toBe('map');
    run(2400);
    // M3 起跑图场景有程序化垫音与远钟，节点数应当继续增加
    expect(nodeTotal(counts)).toBeGreaterThan(beforeMap);

    const beforeBoss = nodeTotal(counts);
    bgm.play('boss');
    expect(bgm.scene).toBe('boss');
    run(2400);
    // BOSS 曲更快、打击更密，节点总数同样应继续增长
    expect(nodeTotal(counts)).toBeGreaterThan(beforeBoss);
    bgm.dispose();
  });

  it('setEnabled(false) 立刻静音且停止调度，重新开启后恢复', () => {
    const created = installStub();
    const counts = created.counts;
    const bgm = createBgm();
    bgm.unlock();
    const master = created.gains[0];
    expect(master).toBeDefined();
    if (!master) throw new Error('master gain 没建出来');

    bgm.play('battle');
    run(1200);
    const before = nodeTotal(counts);

    bgm.setEnabled(false);
    expect(bgm.enabled).toBe(false);
    expect(master.value).toBe(0); // 斜坡到 0：立刻静音
    run(2400);
    expect(nodeTotal(counts)).toBe(before); // 不留后台空转

    bgm.setEnabled(true);
    expect(bgm.enabled).toBe(true);
    expect(master.value).toBeGreaterThan(0);
    const afterEnable = nodeTotal(counts);
    expect(afterEnable).toBeGreaterThan(before); // 起播立刻排了第一拍
    run(1200);
    expect(nodeTotal(counts)).toBeGreaterThan(afterEnable);
    bgm.dispose();
  });

  it('stop 之后不再排音符，dispose 之后同样静默且可重复调用', () => {
    const counts = installStub().counts;
    const bgm = createBgm();
    bgm.unlock();
    bgm.play('battle');
    run(1200);

    bgm.stop();
    expect(bgm.scene).toBeNull();
    const afterStop = nodeTotal(counts);
    run(2400);
    expect(nodeTotal(counts)).toBe(afterStop);

    // 停完还能重新起播
    bgm.play('battle');
    run(600);
    const afterRestart = nodeTotal(counts);
    expect(afterRestart).toBeGreaterThan(afterStop);

    bgm.dispose();
    expect(bgm.scene).toBeNull();
    const afterDispose = nodeTotal(counts);
    run(2400);
    expect(nodeTotal(counts)).toBe(afterDispose);

    // 重复 dispose 与 dispose 后 play 都安全且不再建节点
    expect(() => bgm.dispose()).not.toThrow();
    expect(() => bgm.play('battle')).not.toThrow();
    expect(nodeTotal(counts)).toBe(afterDispose);
  });

  it('setVolume 把 NaN / 负数 / >1 夹紧到 0..1', () => {
    const created = installStub();
    const bgm = createBgm();
    bgm.unlock();
    const master = created.gains[0];
    expect(master).toBeDefined();
    if (!master) throw new Error('master gain 没建出来');

    expect(() => bgm.setVolume(Number.NaN)).not.toThrow();
    expect(Number.isFinite(master.value)).toBe(true);
    expect(master.value).toBeGreaterThanOrEqual(0);
    expect(master.value).toBeLessThanOrEqual(0.18);

    bgm.setVolume(5); // >1 夹到 1
    const full = master.value;
    expect(full).toBeGreaterThan(0);
    expect(full).toBeLessThanOrEqual(0.18);

    bgm.setVolume(1);
    expect(master.value).toBeCloseTo(full, 10);

    bgm.setVolume(-3); // 负数夹到 0
    expect(master.value).toBe(0);

    bgm.setVolume(0.5); // 正常值线性缩放
    expect(master.value).toBeCloseTo(full * 0.5, 10);

    bgm.dispose();
  });

  it('context 处于 suspended 时 unlock / play 静默不抛错', () => {
    const created: StubState = { counts: emptyCounters(), gains: [], clock: { t: 0 } };
    class SuspendedAudioContext {
      constructor() {
        created.counts.contexts += 1;
        return makeStubContext(created, 'suspended') as unknown as SuspendedAudioContext;
      }
    }
    scope['AudioContext'] = SuspendedAudioContext;
    state = created;

    const bgm = createBgm();
    expect(() => {
      bgm.unlock();
      bgm.play('battle');
      run(600);
      bgm.setEnabled(false);
      bgm.stop();
      bgm.dispose();
    }).not.toThrow();
  });
});
