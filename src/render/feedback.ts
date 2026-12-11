import { PALETTE } from './palette';

/**
 * 受击反馈：顿帧、屏幕震动、伤害飘字、命中闪白。
 * 纯视觉逻辑，不读写战斗状态：调用方命中时喂一个 hit，循环里取 step 的返回值当逻辑 dt。
 */

export interface FeedbackOptions {
  /** 屏幕震动开关（晕动症用户要能关）。 */
  shake: boolean;
  /** 顿帧开关。 */
  hitStop: boolean;
  /** 伤害飘字开关。 */
  numbers: boolean;
}

export interface HitInput {
  /** 受击单位 id（同一单位连续受击时飘字要错开）。 */
  unitId: string;
  /** 世界格坐标（格，不是像素）：飘字起点用受击者所在格。 */
  tile: { x: number; y: number };
  damage: number;
  heal: number;
  /** 这次攻击是否击杀。 */
  killed: boolean;
  /** 是否落空（够不着/被挡）。 */
  miss: boolean;
  /** 本次反馈强度 0..1，由调用方按伤害/技能给定；用于晃动幅度。 */
  strength: number;
}

export interface FeedbackLayer {
  /** 命中时调用一次。 */
  hit(input: HitInput): void;
  /** 每帧推进；返回「游戏逻辑本帧可用的 dt」——顿帧期间返回 0。 */
  step(dt: number): number;
  /** 当前叠加到整个棋盘绘制上的像素偏移（震动）。 */
  shakeOffset(): { x: number; y: number };
  /** 画飘字（在单位之后、结算遮罩之前调用）。tile 是每格像素尺寸。 */
  draw(ctx: CanvasRenderingContext2D, tile: number): void;
  setOptions(options: Partial<FeedbackOptions>): void;
  get options(): FeedbackOptions;
  /** 换局面/读档时清空。 */
  reset(): void;
  /** 是否还在放（有飘字或震动未衰减完）。 */
  get busy(): boolean;
  /** 0..1 的当前闪白强度，供渲染层给单位染色。 */
  flashOf(unitId: string): number;
}

/** 顿帧基准 80ms（用户实测 60ms 偏轻），重击加到 100ms；击杀再补 40ms。 */
const HITSTOP_BASE = 0.08;
const HITSTOP_STRENGTH = 0.03;
const HITSTOP_KILL = 0.04;

/** 震动 120ms 起、满强度 180ms。 */
const SHAKE_TIME_BASE = 0.12;
const SHAKE_TIME_STRENGTH = 0.06;
const SHAKE_AMP_BASE = 2;
const SHAKE_AMP_STRENGTH = 4;
const SHAKE_RAD_PER_SEC = 55;

/** 飘字寿命 0.5 秒，后半段淡出。 */
const LABEL_LIFE = 0.5;
const LABEL_FADE_FROM = 0.55;
/** 色板没有绿：治疗单独破例，避免和伤害白、落空灰混淆。 */
const HEAL_COLOR = '#79c46f';

/** 闪白 0.2 秒线性衰减，短到能看出「这一下打到了」，又不糊住血条。 */
const FLASH_TIME = 0.2;

/** 单帧 dt 上限：掉帧/切标签页回来时别让飘字一步跳完。 */
const MAX_STEP = 0.1;

interface Label {
  unitId: string;
  /** 格坐标，绘制时再乘 tile。 */
  x: number;
  y: number;
  text: string;
  color: string;
  /** 同格连击时的横向错位（世界像素）。 */
  jitterX: number;
  /** 上浮距离倍率：后出的字飞得更远，避免前后两帧完全重合。 */
  riseScale: number;
  life: number;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function formatDamage(value: number): string {
  const rounded = Math.round(Math.abs(value));
  return rounded > 0 ? String(rounded) : '0';
}

export function createFeedback(): FeedbackLayer {
  const options: FeedbackOptions = { shake: true, hitStop: true, numbers: true };

  let labels: Label[] = [];
  const flashes = new Map<string, number>();

  let freezeLeft = 0;
  let shakeLeft = 0;
  let shakeTotal = 0;
  let shakeAmp = 0;
  let shakePhase = 0;

  /** 同一单位当前还挂着的飘字数，用来决定这次错开多少。 */
  function liveCount(unitId: string): number {
    let count = 0;
    for (const label of labels) {
      if (label.unitId === unitId) count += 1;
    }
    return count;
  }

  function spawnLabel(unitId: string, tileX: number, tileY: number, text: string, color: string): void {
    const index = liveCount(unitId);
    labels.push({
      unitId,
      x: tileX,
      y: tileY,
      text,
      color,
      // -1 / 0 / +1 三个位置轮着来，连击最多三行字互相错开
      jitterX: (index % 3 - 1) * 6,
      riseScale: 1 + 0.15 * Math.min(index, 3),
      life: LABEL_LIFE,
    });
  }

  function advance(dt: number): void {
    if (dt <= 0) return;

    for (const label of labels) label.life -= dt;
    labels = labels.filter((label) => label.life > 0);

    if (flashes.size > 0) {
      const step = dt / FLASH_TIME;
      for (const [unitId, value] of flashes) {
        const next = value - step;
        if (next <= 0) flashes.delete(unitId);
        else flashes.set(unitId, next);
      }
    }

    if (shakeLeft > 0) {
      shakeLeft = Math.max(0, shakeLeft - dt);
      shakePhase += SHAKE_RAD_PER_SEC * dt;
    }
  }

  const layer: FeedbackLayer = {
    hit(input: HitInput): void {
      // 落空没有打击感可给：不冻、不晃、不闪，只留一句灰字提示玩家为什么没造成伤害。
      if (input.miss) {
        if (options.numbers) spawnLabel(input.unitId, input.tile.x, input.tile.y, '落空', PALETTE.steelLight);
        return;
      }

      const strength = clamp01(input.strength);
      const dealt = input.damage > 0;
      const healed = input.heal > 0;

      if (dealt || healed || input.killed) {
        flashes.set(input.unitId, 1);
      }

      if (options.numbers) {
        if (healed) spawnLabel(input.unitId, input.tile.x, input.tile.y, `+${formatDamage(input.heal)}`, HEAL_COLOR);
        if (dealt || input.killed) {
          spawnLabel(input.unitId, input.tile.x, input.tile.y, formatDamage(input.damage), PALETTE.paper);
        }
      }

      if (options.hitStop) {
        const freeze = HITSTOP_BASE + HITSTOP_STRENGTH * strength + (input.killed ? HITSTOP_KILL : 0);
        // 同一瞬间多次命中取最长的一段，而不是累加，否则连击会卡住整段动画。
        freezeLeft = Math.max(freezeLeft, freeze);
      }

      if (options.shake) {
        const duration = SHAKE_TIME_BASE + SHAKE_TIME_STRENGTH * strength;
        const amp = SHAKE_AMP_BASE + SHAKE_AMP_STRENGTH * strength;
        // 弱击不覆盖强击：只有不比当前包络弱才重启，否则轻击会打断重击的大晃。
        const currentAmp = shakeTotal > 0 ? shakeAmp * (shakeLeft / shakeTotal) : 0;
        if (amp >= currentAmp) {
          shakeAmp = amp;
          shakeLeft = duration;
          shakeTotal = duration;
          shakePhase = 0;
        }
      }
    },

    step(dt: number): number {
      const frame = Math.min(MAX_STEP, Math.max(0, Number.isFinite(dt) ? dt : 0));
      // 反馈自身按真实时间走：顿帧期间画面不能僵成静止帧。
      advance(frame);

      if (freezeLeft > 0 && options.hitStop) {
        freezeLeft = Math.max(0, freezeLeft - frame);
        return 0;
      }
      return dt;
    },

    shakeOffset(): { x: number; y: number } {
      if (!options.shake || shakeLeft <= 0 || shakeTotal <= 0) return { x: 0, y: 0 };
      // 二次衰减：开头够狠，结尾干净地回到原点。
      const envelope = shakeLeft / shakeTotal;
      const amp = shakeAmp * envelope * envelope;
      return {
        x: Math.sin(shakePhase) * amp,
        y: Math.cos(shakePhase * 1.7 + 0.6) * amp * 0.7,
      };
    },

    draw(ctx: CanvasRenderingContext2D, tile: number): void {
      if (labels.length === 0) return;
      const px = Number.isFinite(tile) && tile > 0 ? tile : 32;
      const size = Math.max(8, Math.round(px * 0.38));

      ctx.save();
      ctx.font = `${size}px monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      for (const label of labels) {
        const progress = clamp01(1 - label.life / LABEL_LIFE);
        // 起手快、收尾慢，读起来像被打出来的字。
        const rise = px * 0.9 * label.riseScale * (1 - (1 - progress) * (1 - progress));
        const alpha =
          progress <= LABEL_FADE_FROM ? 1 : 1 - (progress - LABEL_FADE_FROM) / (1 - LABEL_FADE_FROM);
        const x = Math.round((label.x + 0.5) * px + label.jitterX);
        const y = Math.round(label.y * px + px * 0.2 - rise);

        ctx.globalAlpha = clamp01(alpha);
        // 先描一层深色底，压在浅色地砖上也读得清
        ctx.fillStyle = PALETTE.ink;
        ctx.fillText(label.text, x + 1, y + 1);
        ctx.fillStyle = label.color;
        ctx.fillText(label.text, x, y);
      }

      ctx.globalAlpha = 1;
      ctx.restore();
    },

    setOptions(patch: Partial<FeedbackOptions>): void {
      if (typeof patch.shake === 'boolean') {
        options.shake = patch.shake;
        // 关掉就立刻归位，别让残留的计时继续标记 busy
        if (!patch.shake) {
          shakeLeft = 0;
          shakeTotal = 0;
          shakeAmp = 0;
        }
      }
      if (typeof patch.hitStop === 'boolean') {
        options.hitStop = patch.hitStop;
        if (!patch.hitStop) freezeLeft = 0;
      }
      if (typeof patch.numbers === 'boolean') options.numbers = patch.numbers;
    },

    get options(): FeedbackOptions {
      return { ...options };
    },

    reset(): void {
      labels = [];
      flashes.clear();
      freezeLeft = 0;
      shakeLeft = 0;
      shakeTotal = 0;
      shakeAmp = 0;
      shakePhase = 0;
    },

    get busy(): boolean {
      return labels.length > 0 || shakeLeft > 0;
    },

    flashOf(unitId: string): number {
      return clamp01(flashes.get(unitId) ?? 0);
    },
  };

  return layer;
}
