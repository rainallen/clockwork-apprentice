/**
 * 程序化音效：全部用 WebAudio 现场合成，不加载任何音频素材文件。
 *
 * 设计取舍：
 * - 音色偏金属 / 机械 / 蒸汽：带通噪声当「锉屑、齿轮咔、风箱气流」，
 *   方波与三角波做短促滑音当「敲击本体」，低通正弦做「闷响」；
 *   刻意避开电子游戏常见的纯正弦「嘀嘀」感。
 * - 每次播放做 ±3% 的音高与时长抖动，同类音效连续触发也不腻。
 * - 同一 kind 在 40ms 内只播一次（一次攻击里多段结算不会叠成爆音），
 *   同时活跃发声单元封顶 24 个。
 * - 所有失败路径（没有 AudioContext、节点创建抛错、context 被挂起）一律静默：
 *   不抛错、不打印。node 环境（单测 / SSG）里模块等价空实现。
 */

export type SfxKind =
  | 'hit' /** 普通命中：金属短击 */
  | 'heavy' /** 重击（大伤害/推撞）：更低更闷 */
  | 'kill' /** 击杀：金属碎裂 + 低频闷响 */
  | 'heal' /** 治疗：发条上紧的棘轮声 */
  | 'move' /** 移动落格：轻踏/齿轮咔一声 */
  | 'turn' /** 回合切换/轮到我方：风箱换气 */
  | 'ui' /** 按钮点击 */
  | 'victory'
  | 'defeat';

export interface Sfx {
  play(kind: SfxKind): void;
  /** 总开关（用户可关）。 */
  setEnabled(on: boolean): void;
  get enabled(): boolean;
  /** 在首次用户手势里调用：创建/恢复 AudioContext。重复调用安全。 */
  unlock(): void;
  /** 卸载（关闭 context）。 */
  dispose(): void;
}

/** 主音量：整体偏低，靠包络与滤波做出力度，避免刺耳。 */
const MASTER_GAIN = 0.3;
/** 同一 kind 的最小间隔（毫秒）。 */
const RATE_LIMIT_MS = 40;
/** 同时活跃的发声单元上限。 */
const MAX_VOICES = 24;
/** 预生成白噪声 buffer 的长度（秒）。 */
const NOISE_SECONDS = 0.4;
/** 指数包络的下限（不能用 0，exponentialRamp 不接受 0）。 */
const SILENT = 0.0001;
/** 开关切换的淡出/淡入时长（秒），避免硬切出「啪」声。 */
const FADE_SECONDS = 0.03;

type Curve = 'decay' | 'swell';

/** 一次播放的发声单元：所有子节点都汇到 out，结束时统一断开。 */
interface Voice {
  readonly ctx: AudioContext;
  readonly out: GainNode;
  readonly t0: number;
}

interface ToneOptions {
  wave?: OscillatorType;
  /** 起始频率（Hz）。 */
  from: number;
  /** 结束频率（Hz）；给了就做指数滑音。 */
  to?: number;
  /** 总时长（秒）。 */
  dur: number;
  /** 峰值增益。 */
  gain?: number;
  /** 起音时间（秒）。 */
  attack?: number;
  /** 低通截止（Hz）。 */
  lp?: number;
  /** 带通中心（Hz），优先级高于 lp。 */
  bp?: number;
  /** 滤波 Q 值。 */
  q?: number;
  /** 相对本次播放起点的延迟（秒）。 */
  delay?: number;
  /** >1 时串一级 tanh 过载，去掉纯净合成器味。 */
  drive?: number;
}

interface HissOptions {
  /** 带通中心频率（Hz），可随 to 扫动。 */
  freq: number;
  to?: number;
  q?: number;
  dur: number;
  gain?: number;
  attack?: number;
  delay?: number;
  type?: BiquadFilterType;
  curve?: Curve;
  /** >1 时串一级 tanh 过载。 */
  drive?: number;
}

/** ±3% 抖动：音高与时长共用，避免机械重复。 */
function wobble(base: number): number {
  return base * (1 + (Math.random() * 2 - 1) * 0.03);
}

/** 快起音 + 指数衰减的包络（swell 则先涨后收，用来做吸气/推力）。 */
function shapeGain(
  param: AudioParam,
  at: number,
  dur: number,
  peak: number,
  attack: number,
  curve: Curve,
): void {
  const top = Math.max(0.0002, peak);
  const rise = Math.max(0.001, Math.min(attack, dur * 0.6));
  try {
    param.cancelScheduledValues(at);
    param.setValueAtTime(SILENT, at);
    if (curve === 'swell') {
      // 先涨到 55% 处再收：风箱吸气那种推力感
      param.exponentialRampToValueAtTime(top, at + dur * 0.55);
    } else {
      param.exponentialRampToValueAtTime(top, at + rise);
    }
    param.exponentialRampToValueAtTime(SILENT, at + dur);
  } catch {
    // 包络排不上就不做包络，绝不打断游戏流程
  }
}

/** 白噪声 buffer 缓存：按 context 缓存一次，绝不每次播放新建。 */
let noiseContext: AudioContext | null = null;
let noiseBuffer: AudioBuffer | null = null;

function getNoise(ctx: AudioContext): AudioBuffer | null {
  if (noiseContext === ctx && noiseBuffer) return noiseBuffer;
  try {
    const length = Math.max(1, Math.floor(ctx.sampleRate * NOISE_SECONDS));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i += 1) data[i] = Math.random() * 2 - 1;
    noiseContext = ctx;
    noiseBuffer = buffer;
    return buffer;
  } catch {
    return null;
  }
}

/** 振荡器音：滑音 + 可选滤波 + 包络。 */
function tone(voice: Voice, o: ToneOptions): void {
  const { ctx, out } = voice;
  const at = voice.t0 + (o.delay ?? 0);
  const osc = ctx.createOscillator();
  osc.type = o.wave ?? 'triangle';
  osc.frequency.setValueAtTime(wobble(o.from), at);
  if (o.to !== undefined) {
    osc.frequency.exponentialRampToValueAtTime(wobble(o.to), at + o.dur);
  }

  const env = ctx.createGain();
  shapeGain(env.gain, at, o.dur, o.gain ?? 0.2, o.attack ?? 0.004, 'decay');

  let last: AudioNode = osc;
  if (o.bp !== undefined || o.lp !== undefined) {
    const filter = ctx.createBiquadFilter();
    filter.type = o.bp !== undefined ? 'bandpass' : 'lowpass';
    filter.frequency.setValueAtTime(o.bp ?? o.lp ?? 1200, at);
    filter.Q.setValueAtTime(o.q ?? 1, at);
    last.connect(filter);
    last = filter;
  }
  last.connect(env);
  insertDrive(ctx, env, o.drive ?? 0).connect(out);
  osc.start(at);
  osc.stop(at + o.dur + 0.05);
}

/** 噪声音：带通/低通扫频 + 包络，金属锉屑与蒸汽气流的底色。 */
function hiss(voice: Voice, o: HissOptions): void {
  const { ctx, out } = voice;
  const buffer = getNoise(ctx);
  if (!buffer) return;
  const at = voice.t0 + (o.delay ?? 0);
  const src = ctx.createBufferSource();
  src.buffer = buffer;

  const filter = ctx.createBiquadFilter();
  filter.type = o.type ?? 'bandpass';
  filter.frequency.setValueAtTime(o.freq, at);
  if (o.to !== undefined) {
    filter.frequency.exponentialRampToValueAtTime(Math.max(20, o.to), at + o.dur);
  }
  filter.Q.setValueAtTime(o.q ?? 2, at);

  const env = ctx.createGain();
  shapeGain(env.gain, at, o.dur, o.gain ?? 0.15, o.attack ?? 0.003, o.curve ?? 'decay');

  src.connect(filter);
  filter.connect(env);
  insertDrive(ctx, env, o.drive ?? 0).connect(out);
  src.start(at);
  src.stop(at + o.dur + 0.05);
}

/** 单个音效配方：只负责往 voice 上挂节点，返回总时长（秒）给释放定时器。 */
type Recipe = (voice: Voice) => number;

/**
 * 圆板 / 钟体的模态频率比。**必须是非整数倍**：
 * 整数倍（1:2:3）听上去是乐音，也就是玩家说的「电子嘀嘀」；
 * 2.76 / 5.40 / 8.93 这种不和谐比才是金属被敲响的样子。
 */
const PLATE_RATIOS = [1, 2.76, 5.4, 8.93] as const;

/** 过载：tanh 曲线让噪声和低频长毛，去掉纯净的合成器味。 */
function insertDrive(ctx: AudioContext, node: AudioNode, amount: number): AudioNode {
  if (amount <= 1) return node;
  if (typeof ctx.createWaveShaper !== 'function') return node;
  try {
    const shaper = ctx.createWaveShaper();
    const size = 1024;
    const curve = new Float32Array(size);
    for (let i = 0; i < size; i += 1) {
      const x = (i / (size - 1)) * 2 - 1;
      curve[i] = Math.tanh(x * amount);
    }
    shaper.curve = curve;
    node.connect(shaper);
    return shaper;
  } catch {
    return node;
  }
}

/** 起音瞬态：极短的高通噪声「咔」，一击是否「打实」几乎全靠它。 */
function click(voice: Voice, delay: number, gain: number): void {
  hiss(voice, {
    freq: 4200,
    to: 2400,
    q: 1.1,
    dur: 0.014,
    gain,
    attack: 0.0005,
    delay,
    type: 'highpass',
  });
}

/** 金属击打：按模态比叠几个带通分量，高频分量的衰减更快（真实金属就是这样）。 */
function clang(
  voice: Voice,
  opts: { base: number; dur: number; gain: number; delay?: number; drop?: boolean },
): void {
  for (let i = 0; i < PLATE_RATIOS.length; i += 1) {
    const ratio = PLATE_RATIOS[i];
    if (ratio === undefined) continue;
    const f = opts.base * ratio;
    if (f > 11000) continue;
    tone(voice, {
      wave: 'triangle',
      from: f,
      to: opts.drop ? f * 0.93 : f,
      dur: opts.dur * (1 - i * 0.15),
      gain: opts.gain * (1 - i * 0.19),
      bp: f * 1.04,
      q: 6,
      delay: opts.delay,
      attack: 0.0012,
      drive: i === 0 ? 2.4 : 0,
    });
  }
}

const RECIPES: Record<SfxKind, Recipe> = {
  /** 金属短击：瞬态咔 + 非谐金属分量 + 锉屑气流 + 一点低频实体感。 */
  hit: (voice) => {
    const dur = wobble(0.12);
    click(voice, 0, 0.2);
    clang(voice, { base: wobble(430), dur: dur * 0.85, gain: 0.15, drop: true });
    hiss(voice, { freq: 1800, to: 700, q: 1.5, dur: dur * 0.45, gain: 0.15 });
    tone(voice, { wave: 'triangle', from: 124, to: 74, dur: dur * 0.6, gain: 0.22, lp: 320, attack: 0.002, drive: 1.8 });
    return dur;
  },

  /** 重击：更闷更沉，过载的低频撞击 + 低通噪声推力 + 低钟体。 */
  heavy: (voice) => {
    const dur = wobble(0.38);
    click(voice, 0, 0.22);
    tone(voice, { wave: 'sine', from: 122, to: 44, dur, gain: 0.5, lp: 260, attack: 0.004, drive: 3 });
    hiss(voice, { freq: 420, to: 130, q: 0.9, dur: dur * 0.8, gain: 0.24, type: 'lowpass', drive: 2 });
    clang(voice, { base: 236, dur: 0.2, gain: 0.09, delay: 0.006 });
    return dur;
  },

  /** 击杀：碎裂 —— 两团非谐金属先后炸开，叠一层高频锉屑与过载闷响。 */
  kill: (voice) => {
    const dur = wobble(0.55);
    click(voice, 0, 0.24);
    hiss(voice, { freq: 3600, to: 1200, q: 1.1, dur: 0.22, gain: 0.26, type: 'highpass' });
    clang(voice, { base: 520, dur: 0.3, gain: 0.12, drop: true });
    clang(voice, { base: 880, dur: 0.18, gain: 0.06, delay: 0.05, drop: true });
    tone(voice, { wave: 'sine', from: 96, to: 38, dur, gain: 0.4, lp: 220, delay: 0.02, drive: 2.5 });
    return dur + 0.1;
  },

  /** 治疗：发条上紧 —— 五级棘轮咔，齿轮咬合用噪声 + 低钟体，不用方波（会像电子音）。 */
  heal: (voice) => {
    const steps = [520, 610, 705, 810, 935];
    let total = 0;
    for (let i = 0; i < steps.length; i += 1) {
      const f = steps[i] ?? 520;
      const at = i * 0.062;
      hiss(voice, { freq: 3400, q: 2.2, dur: 0.016, gain: 0.07, delay: at });
      clang(voice, { base: f * 0.5, dur: 0.06, gain: 0.075, delay: at });
      total = at + 0.06;
    }
    return total + 0.1;
  },

  /** 移动落格：齿轮咔 + 很轻的低频脚步。 */
  move: (voice) => {
    const dur = wobble(0.07);
    click(voice, 0, 0.1);
    hiss(voice, { freq: 1200, to: 600, q: 1.3, dur: dur * 0.6, gain: 0.1 });
    tone(voice, { wave: 'triangle', from: 180, to: 118, dur, gain: 0.1, lp: 480 });
    return dur;
  },

  /** 回合切换：风箱换气 —— 低通噪声先吸后排，底下垫一层很低的嗡。 */
  turn: (voice) => {
    const dur = wobble(0.62);
    hiss(voice, { freq: 240, to: 1400, q: 1.1, dur: dur * 0.7, gain: 0.16, attack: 0.09, curve: 'swell' });
    hiss(voice, { freq: 900, to: 280, q: 1.4, dur: dur * 0.8, gain: 0.12, delay: dur * 0.45 });
    tone(voice, { wave: 'triangle', from: 118, to: 92, dur, gain: 0.12, lp: 400, attack: 0.05 });
    return dur + 0.1;
  },

  /** 按钮点击：机械咔嗒 —— 瞬态咔 + 低频闷响，去掉方波（最像「嘀」的就是它）。 */
  ui: (voice) => {
    const dur = wobble(0.05);
    click(voice, 0, 0.16);
    tone(voice, { wave: 'triangle', from: 300, to: 190, dur, gain: 0.1, lp: 760 });
    return dur;
  },

  /** 胜利：上行音阶压暗 + 金属终止音 + 一口蒸汽，避免纯合成音阶的塑料感。 */
  victory: (voice) => {
    const notes = [523, 659, 784, 1047];
    let total = 0;
    for (let i = 0; i < notes.length; i += 1) {
      const f = notes[i] ?? 523;
      const at = i * 0.13;
      tone(voice, { wave: 'triangle', from: f, dur: 0.22, gain: 0.15, lp: 2400, delay: at, attack: 0.008, drive: 1.6 });
      clang(voice, { base: f, dur: 0.12, gain: 0.05, delay: at });
      total = at + 0.22;
    }
    hiss(voice, { freq: 5200, q: 1.2, dur: 0.3, gain: 0.07, delay: 0.39, type: 'highpass' });
    clang(voice, { base: 523, dur: 0.26, gain: 0.07, delay: 0.4 });
    return total + 0.25;
  },

  /** 失败：下行音阶 + 泄气长音，整体闷、收得慢。 */
  defeat: (voice) => {
    const notes = [440, 370, 311, 233];
    let total = 0;
    for (let i = 0; i < notes.length; i += 1) {
      const f = notes[i] ?? 233;
      const at = i * 0.17;
      tone(voice, { wave: 'triangle', from: f, to: f * 0.985, dur: 0.3, gain: 0.14, lp: 1100, delay: at, attack: 0.012, drive: 1.5 });
      total = at + 0.3;
    }
    hiss(voice, { freq: 900, to: 260, q: 0.8, dur: 0.7, gain: 0.12, delay: 0.36, type: 'lowpass' });
    tone(voice, { wave: 'sine', from: 110, to: 58, dur: 0.9, gain: 0.22, lp: 280, delay: 0.5 });
    return Math.max(total, 1.4) + 0.1;
  },
};

type AudioContextCtor = new () => AudioContext;

/**
 * 每次现取构造器，不在模块加载时缓存：
 * 单测会临时往 globalThis 塞桩，提前缓存会取到 null。
 */
function resolveAudioContextCtor(): AudioContextCtor | null {
  const scope = globalThis as unknown as {
    AudioContext?: AudioContextCtor;
    webkitAudioContext?: AudioContextCtor;
  };
  const ctor = scope.AudioContext ?? scope.webkitAudioContext;
  return typeof ctor === 'function' ? ctor : null;
}

/** 静默恢复：失败只吞掉，不抛出也不打印。 */
function tryResume(ctx: AudioContext): void {
  try {
    const pending = ctx.resume();
    if (pending && typeof pending.catch === 'function') {
      void pending.catch(() => undefined);
    }
  } catch {
    // 恢复失败就等下一次 unlock
  }
}

class SfxEngine implements Sfx {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private on = true;
  private voices = 0;
  /** 每种音效上次真正播放的时间戳（限流用）。 */
  private readonly lastAt = new Map<SfxKind, number>();
  /** 释放定时器，dispose 时统一清掉，避免测试/热重载残留。 */
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();

  get enabled(): boolean {
    return this.on;
  }

  setEnabled(on: boolean): void {
    if (this.on === on) return;
    this.on = on;
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master) return;
    try {
      const at = ctx.currentTime;
      // 30ms 斜坡：立刻静音，但不会把尾音硬切成爆音
      master.gain.cancelScheduledValues(at);
      master.gain.setValueAtTime(master.gain.value, at);
      master.gain.linearRampToValueAtTime(on ? MASTER_GAIN : 0, at + FADE_SECONDS);
    } catch {
      // 改不动音量就直接不响，不再尝试
    }
  }

  unlock(): void {
    try {
      if (!this.ctx) {
        const Ctor = resolveAudioContextCtor();
        if (!Ctor) return; // node 环境：静默降级
        const ctx = new Ctor();
        this.ctx = ctx;
        const master = ctx.createGain();
        master.gain.value = this.on ? MASTER_GAIN : 0;
        master.connect(ctx.destination);
        this.master = master;
      }
      tryResume(this.ctx);
    } catch {
      // 建 context 失败（比如无音频设备）就保持静默
    }
  }

  play(kind: SfxKind): void {
    if (!this.on) return;
    const ctx = this.ctx;
    if (!ctx) return; // 还没在用户手势里 unlock：静默丢弃
    const recipe: Recipe | undefined = RECIPES[kind];
    if (!recipe) return;

    // 限流：同一 kind 40ms 内只播一次，防止一次结算叠成爆音
    const now = Date.now();
    const last = this.lastAt.get(kind);
    if (last !== undefined && now >= last && now - last < RATE_LIMIT_MS) return;

    if (this.voices >= MAX_VOICES) return;

    // 挂起时先尝试恢复；恢复是异步的，本次照常调度（不会堆积，限流已兜住）
    if (ctx.state === 'suspended') tryResume(ctx);

    this.lastAt.set(kind, now);
    this.voices += 1;

    let out: GainNode | null = null;
    let released = false;
    const release = (): void => {
      if (released) return;
      released = true;
      this.voices = Math.max(0, this.voices - 1);
      if (!out) return;
      try {
        out.disconnect();
      } catch {
        // 断开失败无所谓，节点会随 GC 回收
      }
    };

    try {
      const gain = ctx.createGain();
      out = gain;
      gain.gain.value = 1;
      gain.connect(this.master ?? ctx.destination);
      const voice: Voice = { ctx, out: gain, t0: ctx.currentTime };
      const dur = recipe(voice);
      const ms = Math.max(80, Math.ceil((dur + 0.2) * 1000));
      const id = setTimeout(() => {
        this.timers.delete(id);
        release();
      }, ms);
      this.timers.add(id);
    } catch {
      release(); // 任何一步失败都静默收尾
    }
  }

  dispose(): void {
    const ctx = this.ctx;
    this.ctx = null;
    this.master = null;
    this.voices = 0;
    this.lastAt.clear();
    for (const id of this.timers) clearTimeout(id);
    this.timers.clear();
    if (noiseContext === ctx) {
      noiseContext = null;
      noiseBuffer = null;
    }
    if (!ctx) return;
    try {
      const pending = ctx.close();
      if (pending && typeof pending.catch === 'function') {
        void pending.catch(() => undefined);
      }
    } catch {
      // 关不掉就算了，反正不再有引用
    }
  }
}

export function createSfx(): Sfx {
  return new SfxEngine();
}
