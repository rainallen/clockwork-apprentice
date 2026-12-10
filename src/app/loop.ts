/** 逻辑步长：模拟固定 60Hz，与屏幕刷新率解耦（144Hz 和 60Hz 手感一致）。 */
export const STEP_SECONDS = 1 / 60;

/** 单帧最多补 250ms，标签页挂后台再回来不会补帧雪崩。 */
const MAX_FRAME_SECONDS = 0.25;

export interface LoopCallbacks {
  update(dt: number): void;
  render(): void;
}

export class FixedStepLoop {
  private readonly callbacks: LoopCallbacks;
  private accumulator = 0;
  private lastTime = 0;
  private rafId = 0;
  private running = false;

  constructor(callbacks: LoopCallbacks) {
    this.callbacks = callbacks;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.lastTime = performance.now();
    this.accumulator = 0;
    this.rafId = requestAnimationFrame(this.frame);
  }

  stop(): void {
    this.running = false;
    if (this.rafId !== 0) cancelAnimationFrame(this.rafId);
    this.rafId = 0;
  }

  /** 页面重新可见时调用：丢掉积压时间，从当下重新计时。 */
  resetClock(): void {
    this.lastTime = performance.now();
    this.accumulator = 0;
  }

  private readonly frame = (now: number): void => {
    if (!this.running) return;
    const elapsed = Math.min((now - this.lastTime) / 1000, MAX_FRAME_SECONDS);
    this.lastTime = now;
    this.accumulator += elapsed;

    while (this.accumulator >= STEP_SECONDS) {
      this.callbacks.update(STEP_SECONDS);
      this.accumulator -= STEP_SECONDS;
    }

    this.callbacks.render();
    this.rafId = requestAnimationFrame(this.frame);
  };
}
