/**
 * 程序化战斗 BGM：全部用 WebAudio 现场合成，不加载任何音频素材文件。
 *
 * 设计取舍：
 * - 气质是「蒸汽朋克机械、稀疏、不抢戏」：BGM 是背景不是主角，玩家必须还能听清打击音效，
 *   所以基准音量压到 0.18，整轨再走一个 3.5kHz 低通，磨掉高频贴「旧机器」的听感。
 * - 调性 A 小调、96 BPM、4/4，两小节 = 16 个八分音符一循环（STEP_SECONDS × 16 = 5s）。
 * - 调度用 lookahead：定时器只负责把未来 0.3s 内的音符按 ctx.currentTime 排进时间轴，
 *   绝不在定时器回调里直接 start/stop 发声 —— 那样受主线程抖动影响，会卡顿和漂移。
 * - 金属感来自**非谐模态比例**（1 / 2.76 / 5.4 过带通），不来自波形；
 *   主音一律不用方波（这游戏已经被批过「太电子」）。
 * - 所有失败路径（没有 AudioContext、节点创建抛错、context 挂起）一律静默：不抛错、不打印。
 *   node 环境（单测 / SSG）里本模块等价于一台静音的播放机。
 *
 * **'map'（跑图）场景故意留空**：跑图曲由用户自己提供。play('map') 只切场景并停掉战斗循环，
 * 不排任何音符；将来接入时只需在这里换成采样播放器（AudioBufferSourceNode + 循环）或另写一套配方，
 * 战斗循环与调度器都不用改。文案见 MAP_SCENE_TODO。
 */

export type MusicScene = 'battle' | 'boss' | 'map';

export interface Bgm {
  /** 切到某个场景的循环；同场景重复调用无效（不会叠两轨）。 */
  play(scene: MusicScene): void;
  /** 停循环（淡出，不硬切）。 */
  stop(): void;
  /** 总开关；关掉立刻静音。 */
  setEnabled(on: boolean): void;
  get enabled(): boolean;
  /** 首次用户手势里调用：创建/恢复 AudioContext。重复调用安全。 */
  unlock(): void;
  /** 0..1，相对内部基准音量。 */
  setVolume(v: number): void;
  /** 当前场景（没在播返回 null），给测试和调试用。 */
  get scene(): MusicScene | null;
  dispose(): void;
}

/**
 * 三个场景各有自己的速度与循环长度：
 * - battle 96 BPM / 16 步：原战斗曲
 * - boss 132 BPM / 16 步：更快、更暗，低音换到 F1，金属片上三全音
 * - map 66 BPM / 8 步：环境垫底，无打击，只在第 5 步敲一声远钟
 */
const SCENE_BPM: Record<MusicScene, number> = { battle: 96, boss: 132, map: 66 };
const SCENE_LOOP_STEPS: Record<MusicScene, number> = { battle: 16, boss: 16, map: 8 };
/** 每个场景的整轨音量系数：跑图要更轻，别盖过界面操作音。 */
const SCENE_GAIN: Record<MusicScene, number> = { battle: 1, boss: 1.15, map: 0.7 };

function stepSecondsFor(scene: MusicScene): number {
  return 60 / SCENE_BPM[scene] / 2;
}

function loopSecondsFor(scene: MusicScene): number {
  return stepSecondsFor(scene) * SCENE_LOOP_STEPS[scene];
}

/** 跑图场景现在的说明（早先留白，M3 补了程序化环境音）。 */
export const MAP_SCENE_TODO =
  'map（跑图）场景已接入程序化环境音：66 BPM、无打击、远钟点缀；若日后换成 CC0 采样，替换 scheduleMapStep 即可，调度器不用改。';

/** 战斗曲速度（BPM）。 */
const BPM = 96;
/** 每步（八分音符）的时长秒数，测试要用。 */
export const STEP_SECONDS = 60 / BPM / 2;
/** 一个循环有多少步（= 4/4 两小节），测试要用。 */
export const LOOP_STEPS = 16;

/** 基准主音量：比音效低一档，BGM 只负责铺底。setVolume 在此基础上线性缩放。 */
const MASTER_GAIN = 0.18;

/** 调度器心跳：120ms 跑一次。 */
const SCHEDULER_INTERVAL_MS = 120;
/** 每次预排未来多少秒：比心跳长，主线程偶尔卡一下也不会断音。 */
const LOOKAHEAD_SECONDS = 0.3;
/** 起播留一点余量，避免第一拍赶不上 currentTime。 */
const LEAD_SECONDS = 0.05;

/** 指数包络下限（exponentialRamp 不接受 0）。 */
const SILENT = 0.0001;
/** 开关 / 音量变化的淡变时长（秒），避免硬切出「啪」声。 */
const FADE_SECONDS = 0.03;
/** stop 时已排音符的淡出时长（秒）。 */
const STOP_FADE_SECONDS = 0.08;

/** 整轨低通截止（Hz）：磨掉高频，贴旧机器。 */
const BUS_LOWPASS_HZ = 3500;
/** 噪声 buffer 长度（秒）：只用来做几毫秒的棘轮咔。 */
const NOISE_SECONDS = 0.25;

/** drone：锯齿两层，各偏 ±6 音分，过 180Hz 低通。 */
const DRONE_LP_HZ = 180;
const DRONE_CENTS = [6, -6] as const;
const DRONE_GAIN = 0.32;
/** 每个循环换一次根音：A1 / E2 交替，两小节一次「呼吸」。 */
const DRONE_ROOT_A1 = 55;
const DRONE_ROOT_E2 = 82.4;

/** 齿轮棘轮：8~14ms 的高通噪声。音量极低，它是节奏骨架不是鼓。 */
const TICK_SECONDS = 0.011;
const TICK_GAIN = 0.05;
const TICK_HP_HZ = 3200;

/** 小节首拍闷响：正弦 90→55Hz、80ms。 */
const ACCENT_FROM_HZ = 90;
const ACCENT_TO_HZ = 55;
const ACCENT_SECONDS = 0.08;
const ACCENT_GAIN = 0.16;

/** 金属敲击片的非谐模态比例：整数倍听起来是乐音，2.76 / 5.4 才像金属被敲响。 */
const PLATE_RATIOS = [1, 2.76, 5.4] as const;
const PLATE_SECONDS = 0.35;
const PLATE_Q = 6;

/** 第二小节的三音上行动机 A3 / C4 / E4，落在第 9、11、13 步（0 基步号）。 */
const MOTIF: Readonly<Record<number, number>> = { 9: 220, 11: 261.6, 13: 329.6 };
/** 动机不是每轮都响：每 2 轮循环出现 1 次，避免腻。 */
const MOTIF_EVERY_LOOPS = 2;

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

/** 打击类包络：快起音 + 指数衰减。 */
function pluckEnv(param: AudioParam, at: number, dur: number, peak: number, attack: number): void {
  const top = Math.max(0.0002, peak);
  const rise = Math.max(0.001, Math.min(attack, dur * 0.6));
  try {
    param.cancelScheduledValues(at);
    param.setValueAtTime(SILENT, at);
    param.exponentialRampToValueAtTime(top, at + rise);
    param.exponentialRampToValueAtTime(SILENT, at + dur);
  } catch {
    // 包络排不上就不做包络，绝不打断游戏流程
  }
}

/** 长音包络：缓起音 → 保持 → 缓收尾。drone 用它，所以不存在「无限长音」。 */
function holdEnv(
  param: AudioParam,
  at: number,
  dur: number,
  peak: number,
  attack: number,
  release: number,
): void {
  const top = Math.max(0.0002, peak);
  const rise = Math.max(0.001, Math.min(attack, dur * 0.4));
  const fall = Math.max(0.02, Math.min(release, dur * 0.4));
  try {
    param.cancelScheduledValues(at);
    param.setValueAtTime(SILENT, at);
    param.exponentialRampToValueAtTime(top, at + rise);
    param.setValueAtTime(top, at + dur - fall);
    param.exponentialRampToValueAtTime(SILENT, at + dur);
  } catch {
    // 同上：排不上就退化成裸音
  }
}

/** 一次播放会话：总线 + 已排的来源节点，stop 时整体淡出并统一收掉。 */
interface Session {
  readonly ctx: AudioContext;
  readonly bus: GainNode;
  readonly sources: Set<AudioScheduledSourceNode>;
}

class BgmEngine implements Bgm {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private session: Session | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private on = true;
  private volume = 1;
  private current: MusicScene | null = null;
  /** 下一条音符的绝对时间（以 ctx.currentTime 为基准）与全局步号。 */
  private nextStepTime = 0;
  private nextStep = 0;
  /** 白噪声 buffer 按 context 缓存一次，绝不每拍新建。 */
  private noiseCtx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  get enabled(): boolean {
    return this.on;
  }

  get scene(): MusicScene | null {
    return this.current;
  }

  unlock(): void {
    if (!this.ctx) {
      const Ctor = resolveAudioContextCtor();
      if (!Ctor) return; // node 环境：静默降级
      try {
        const ctx = new Ctor();
        const master = ctx.createGain();
        master.gain.value = this.on ? MASTER_GAIN * this.volume : 0;
        master.connect(ctx.destination);
        this.ctx = ctx;
        this.master = master;
      } catch {
        return; // 建不出来（无音频设备等）就保持静默
      }
    }
    const ctx = this.ctx;
    if (!ctx) return;
    tryResume(ctx);
    // 手势到来前排下的场景，现在可以真正起播
    this.syncScheduling();
  }

  play(scene: MusicScene): void {
    if (this.current === scene) return; // 同场景重复调用：绝不叠第二轨
    this.stopSession(); // 切场景先停旧的，避免两轨交叉
    this.current = scene;
    this.syncScheduling();
  }

  stop(): void {
    this.stopSession();
    this.current = null;
  }

  setEnabled(on: boolean): void {
    if (this.on === on) return;
    this.on = on;
    this.applyMaster(); // 30ms 斜坡：立刻静音，但不把尾音切成爆音
    if (on) this.syncScheduling();
    else this.stopSession(); // 关掉就别留定时器在后台空转
  }

  setVolume(v: number): void {
    // NaN / 负数 / >1 一律夹紧到 0..1：调用方（设置页滑杆、存档）不必自己校验
    this.volume = Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0;
    this.applyMaster();
  }

  dispose(): void {
    const ctx = this.ctx;
    this.stopSession(); // 先清定时器 + 淡出，再放掉引用
    this.ctx = null;
    this.master = null;
    this.current = null;
    this.nextStep = 0;
    this.nextStepTime = 0;
    this.on = true;
    this.volume = 1;
    this.noiseCtx = null;
    this.noiseBuffer = null;
    if (!ctx) return;
    try {
      const pending = ctx.close();
      if (pending && typeof pending.catch === 'function') void pending.catch(() => undefined);
    } catch {
      // 关不掉就算了，反正已经不再持有引用
    }
  }

  /** 统一决定「现在该不该跑调度器」：unlock / play / setEnabled 都走这里。 */
  private syncScheduling(): void {
    if (this.on && this.current !== null && this.ctx) this.startSession();
    else this.stopSession();
  }

  /** 主音量 = 基准音量 × 用户音量（关掉为 0）；用线性斜坡过渡。 */
  private applyMaster(): void {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master) return;
    const target = this.on ? MASTER_GAIN * this.volume : 0;
    try {
      const at = ctx.currentTime;
      master.gain.cancelScheduledValues(at);
      master.gain.setValueAtTime(master.gain.value, at);
      master.gain.linearRampToValueAtTime(target, at + FADE_SECONDS);
    } catch {
      // 调不动音量就按现状播，不再尝试
    }
  }

  private startSession(): void {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master || this.session) return;
    try {
      const bus = ctx.createGain();
      // 每个场景一个整轨音量系数：跑图比战斗轻，别盖过界面音
      bus.gain.value = this.current ? SCENE_GAIN[this.current] : 1;
      // 整轨低通：BGM 的「旧机器」感主要来自这一级
      const lowpass = ctx.createBiquadFilter();
      lowpass.type = 'lowpass';
      lowpass.frequency.setValueAtTime(BUS_LOWPASS_HZ, ctx.currentTime);
      lowpass.Q.setValueAtTime(0.7, ctx.currentTime);
      bus.connect(lowpass);
      lowpass.connect(master);

      this.session = { ctx, bus, sources: new Set() };
      this.nextStep = 0;
      this.nextStepTime = ctx.currentTime + LEAD_SECONDS;
      this.tick(); // 立刻排第一段，别等第一个 120ms 心跳
      this.timer = setInterval(() => this.tick(), SCHEDULER_INTERVAL_MS);
    } catch {
      this.session = null; // 建不起来就当没播
    }
  }

  private stopSession(): void {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
    const session = this.session;
    this.session = null;
    if (!session) return;
    const now = this.ctx ? this.ctx.currentTime : 0;
    try {
      // 总线淡出：已排进时间轴的音符（尤其 5s 长的 drone）也跟着收掉，不会爆音
      session.bus.gain.cancelScheduledValues(now);
      session.bus.gain.setValueAtTime(session.bus.gain.value, now);
      session.bus.gain.linearRampToValueAtTime(0, now + STOP_FADE_SECONDS);
    } catch {
      // 淡出失败也没关系，下面统一 stop 掉来源
    }
    for (const source of session.sources) {
      try {
        source.stop(now + STOP_FADE_SECONDS + 0.01);
      } catch {
        // 已经停过 / 还没 start：忽略
      }
    }
    session.sources.clear();
  }

  /** lookahead 主循环：只往时间轴上排，不在定时器里直接发声。 */
  private tick(): void {
    const ctx = this.ctx;
    const session = this.session;
    if (!ctx || !session || !this.current) return;
    if (!this.on) return;

    const scene = this.current;
    const stepSeconds = stepSecondsFor(scene);
    const horizon = ctx.currentTime + LOOKAHEAD_SECONDS;
    // guard 上限：步长万一被改成 0 也不会变成死循环
    for (let guard = 0; guard < 64 && this.nextStepTime < horizon; guard += 1) {
      this.scheduleStep(session, this.nextStepTime, this.nextStep, scene);
      this.nextStepTime += stepSeconds;
      this.nextStep += 1;
    }
  }

  /** 把一个步号翻译成该响的东西。0 基步号：第 1 步 = 0。 */
  private scheduleStep(session: Session, at: number, step: number, scene: MusicScene): void {
    if (scene === 'map') {
      this.scheduleMapStep(session, at, step);
      return;
    }
    if (scene === 'boss') {
      this.scheduleBossStep(session, at, step);
      return;
    }

    const loopSteps = SCENE_LOOP_STEPS.battle;
    const local = step % loopSteps;
    const loop = Math.floor(step / loopSteps);
    const loopSeconds = loopSecondsFor('battle');

    // 齿轮节拍：奇数步（0 基 1/3/5…/15）咔一声
    if (local % 2 === 1) this.tickGear(session, at);
    // 重音：每小节第一拍（第 1、9 步）
    if (local === 0 || local === 8) this.thump(session, at);
    // drone：每个循环重新起音，方便随时停
    if (local === 0) this.drone(session, at, loop, DRONE_ROOT_A1, DRONE_ROOT_E2, loopSeconds, DRONE_GAIN);
    // 金属动机：只在第二小节的第 9/11/13 步，且每 2 轮循环才出现 1 次
    if (loop % MOTIF_EVERY_LOOPS === 0) {
      const freq = MOTIF[local];
      if (freq !== undefined) this.plate(session, at, freq);
    }
  }

  /**
   * BOSS：132 BPM。
   * 底鼓每拍、齿轮连打、低音 F1/A1 交替（更沉），
   * 金属片走三全音 A3 + D#4 —— 不协和是「Boss 压力」的来源。
   */
  private scheduleBossStep(session: Session, at: number, step: number): void {
    const local = step % SCENE_LOOP_STEPS.boss;
    const loop = Math.floor(step / SCENE_LOOP_STEPS.boss);

    // 每拍都踩：local 0/4/8/12
    if (local % 4 === 0) this.thump(session, at);
    // 齿轮从「隔一步」加密到「每一步一短响」
    this.tickGear(session, at);
    if (local % 2 === 0) this.tickGear(session, at + stepSecondsFor('boss') / 2);

    if (local === 0) {
      // F1 = 43.65Hz，比战斗曲更低更压；第二循环换回 A1 让低音有走向
      const lo = loop % 2 === 0 ? 43.65 : 55;
      const hi = loop % 2 === 0 ? 55 : 65.4;
      this.drone(session, at, loop, lo, hi, loopSecondsFor('boss'), DRONE_GAIN * 1.25);
    }

    // 三全音金属片：A3(220) 与 D#4(311.1) 交替，每轮出现 3 次
    const tritone: Record<number, number> = { 2: 220, 7: 311.1, 13: 220 };
    const freq = tritone[local];
    if (freq !== undefined) this.plate(session, at, freq, 0.5);
  }

  /**
   * 跑图：66 BPM、无打击。
   * 一条很轻的双层正弦垫底（D2/A2 交替），第 5 步一声远钟。
   */
  private scheduleMapStep(session: Session, at: number, step: number): void {
    const loopSteps = SCENE_LOOP_STEPS.map;
    const local = step % loopSteps;
    const loop = Math.floor(step / loopSteps);

    if (local === 0) {
      const root = loop % 2 === 0 ? 73.42 : 110; // D2 / A2
      this.pad(session, at, root, loopSecondsFor('map'));
    }
    // 远钟：第 5 步敲一下，频率低、增益小，只做「有人在修东西」的空间感
    if (local === 4) this.plate(session, at, 146.83, 0.22);
  }

  /** 环境垫音：两层正弦（纯音，不刺耳）+ 低通，长包络铺满整个循环。 */
  private pad(session: Session, at: number, root: number, duration: number): void {
    const { ctx, bus } = session;
    for (const ratio of [1, 1.5] as const) {
      try {
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(root * ratio, at);

        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(600, at);
        filter.Q.setValueAtTime(0.5, at);

        const env = ctx.createGain();
        holdEnv(env.gain, at, duration, 0.09, 0.6, 0.8);

        osc.connect(filter);
        filter.connect(env);
        env.connect(bus);
        osc.start(at);
        osc.stop(at + duration + 0.05);
        this.track(session, osc);
      } catch {
        // 单层失败不影响另一层
      }
    }
  }

  /** 低音 drone：两层锯齿各偏 ±6 音分过 180Hz 低通，根音由场景给定。 */
  private drone(
    session: Session,
    at: number,
    loop: number,
    rootA: number,
    rootB: number,
    loopSeconds: number,
    gain: number,
  ): void {
    const { ctx, bus } = session;
    const root = loop % 2 === 0 ? rootA : rootB;
    for (const cents of DRONE_CENTS) {
      try {
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth'; // 金属感交给滤波与模态，不靠方波
        osc.frequency.setValueAtTime(root, at);
        osc.detune.setValueAtTime(cents, at);

        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(DRONE_LP_HZ, at);
        filter.Q.setValueAtTime(0.8, at);

        const env = ctx.createGain();
        holdEnv(env.gain, at, loopSeconds, gain, 0.25, 0.4);

        osc.connect(filter);
        filter.connect(env);
        env.connect(bus);
        osc.start(at);
        osc.stop(at + loopSeconds + 0.05);
        this.track(session, osc);
      } catch {
        // 单层失败不影响另一层
      }
    }
  }

  /** 齿轮棘轮：极短高通噪声，只是节奏骨架。 */
  private tickGear(session: Session, at: number): void {
    const { ctx, bus } = session;
    try {
      const buffer = this.getNoise(ctx);
      if (!buffer) return;
      const src = ctx.createBufferSource();
      src.buffer = buffer;

      const filter = ctx.createBiquadFilter();
      filter.type = 'highpass';
      filter.frequency.setValueAtTime(TICK_HP_HZ, at);
      filter.Q.setValueAtTime(1.2, at);

      const env = ctx.createGain();
      pluckEnv(env.gain, at, TICK_SECONDS, TICK_GAIN, 0.0008);

      src.connect(filter);
      filter.connect(env);
      env.connect(bus);
      src.start(at);
      src.stop(at + TICK_SECONDS + 0.02);
      this.track(session, src);
    } catch {
      // 单拍失败就少一声，不停整轨
    }
  }

  /** 小节首拍的低频闷响：给机械循环一点重量感。 */
  private thump(session: Session, at: number): void {
    const { ctx, bus } = session;
    try {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(ACCENT_FROM_HZ, at);
      osc.frequency.exponentialRampToValueAtTime(ACCENT_TO_HZ, at + ACCENT_SECONDS);

      const env = ctx.createGain();
      pluckEnv(env.gain, at, ACCENT_SECONDS, ACCENT_GAIN, 0.003);

      osc.connect(env);
      env.connect(bus);
      osc.start(at);
      osc.stop(at + ACCENT_SECONDS + 0.05);
      this.track(session, osc);
    } catch {
      // 少一记重音不影响大局
    }
  }

  /**
   * 金属敲击片：base × 1 / 2.76 / 5.4 各做一层带通（Q≈6），衰减 0.35s。
   * 非谐比例才是「敲钟片」，波形只负责推得动滤波器。
   */
  private plate(session: Session, at: number, base: number, gainScale = 1): void {
    const { ctx, bus } = session;
    for (let i = 0; i < PLATE_RATIOS.length; i += 1) {
      const ratio = PLATE_RATIOS[i];
      if (ratio === undefined) continue;
      const freq = base * ratio;
      if (freq > 9000) continue; // 高了只会变刺耳
      try {
        const osc = ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, at);

        const filter = ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.setValueAtTime(freq, at);
        filter.Q.setValueAtTime(PLATE_Q, at);

        const env = ctx.createGain();
        pluckEnv(env.gain, at, PLATE_SECONDS * (1 - i * 0.15), 0.05 * (1 - i * 0.22) * gainScale, 0.002);

        osc.connect(filter);
        filter.connect(env);
        env.connect(bus);
        osc.start(at);
        osc.stop(at + PLATE_SECONDS + 0.05);
        this.track(session, osc);
      } catch {
        // 某个模态没建成，剩下的照样能听出金属感
      }
    }
  }

  /** 记下来源并在自然结束时摘掉，避免集合无限增长。 */
  private track(session: Session, source: AudioScheduledSourceNode): void {
    session.sources.add(source);
    try {
      source.onended = () => {
        session.sources.delete(source);
      };
    } catch {
      // 个别实现不允许改 onended：留在集合里也无碍，stop 时最多多停一次
    }
  }

  /** 白噪声 buffer：按 context 缓存一次，复用给每一次棘轮咔。 */
  private getNoise(ctx: AudioContext): AudioBuffer | null {
    if (this.noiseCtx === ctx && this.noiseBuffer) return this.noiseBuffer;
    try {
      const length = Math.max(1, Math.floor(ctx.sampleRate * NOISE_SECONDS));
      const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < data.length; i += 1) data[i] = Math.random() * 2 - 1;
      this.noiseCtx = ctx;
      this.noiseBuffer = buffer;
      return buffer;
    } catch {
      return null;
    }
  }
}

export function createBgm(): Bgm {
  return new BgmEngine();
}
