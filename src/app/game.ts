import { createInitialBattle, findUnit, moveUnit } from '../battle/battleState';
import { executeIntent, moveAlongPath, planEnemyAction, refreshIntents, warningTiles } from '../battle/enemyAI';
import { reachableTiles } from '../battle/movement';
import { activeUnit, finishActivation, outcome, pruneQueue } from '../battle/queue';
import { applySkill, isAlive, skillDef, targetTiles } from '../battle/skills';
import { createSfx } from '../audio/sfx';
import { tileKey, type Vec2 } from '../core/grid';
import type { BattleState, Outcome, SkillId, UnitState } from '../core/types';
import { attachPointer } from '../input/pointer';
import { renderBoard, type RenderView } from '../render/board';
import { createFeedback } from '../render/feedback';
import { createParticles } from '../render/particles';
import { createViewport, resizeViewport, TILE, type Viewport } from '../render/viewport';
import { deserializeBattle, serializeBattle } from '../save/save';
import { clearStorage, loadFromStorage, saveToStorage } from '../save/storage';
import { createHud, type Hud, type QueueEntry } from '../ui/hud';
import { FixedStepLoop } from './loop';
import { loadFeedbackPrefs, saveFeedbackPrefs, type FeedbackPrefs } from './settings';

const MOVE_ANIM_SECONDS = 0.18;
/** 出手前倾：攻击者朝目标方向顶 2-3px，约 80ms 回位（静止帧也读得出谁在打谁）。 */
const LUNGE_SECONDS = 0.08;
const LUNGE_PIXELS = 3;
/** 敌方行动前的停顿、两次节拍之间的间隔：给玩家看清「他要干什么」。 */
const ENEMY_THINK_SECONDS = 0.4;
const BEAT_GAP_SECONDS = 0.45;
/** 结算停顿：最后一击落地后先让画面静半拍，再弹胜负横幅。 */
const OUTCOME_PAUSE_SECONDS = 0.6;

interface MoveAnimation {
  unitId: string;
  from: Vec2;
  to: Vec2;
  elapsed: number;
}

interface Beat {
  delay: number;
  run: () => void;
  /** 标记「这一拍会亮出胜负横幅」，refresh 靠它避免重复排队。 */
  revealsOutcome?: boolean;
}

/**
 * 唯一的装配点：状态、渲染、输入、HUD、存档在这里接起来。
 * 玩法状态只存在 this.state 里，渲染只读它，不反过来改。
 */
export class Game {
  private readonly hud: Hud;
  private readonly viewport: Viewport;
  private readonly loop: FixedStepLoop;
  private readonly detachPointer: () => void;
  private state: BattleState;
  private hover: Vec2 | null = null;
  /** 侧栏正在看的单位（null=跟随当前行动者）。 */
  private inspectedUnitId: string | null = null;
  private selectedSkill: SkillId | null = null;
  private reachable: Set<string> = new Set();
  private targets: Set<string> = new Set();
  private animation: MoveAnimation | null = null;
  /** 出手前倾的临时位移（纯视觉，和移动补间一样只影响绘制）。 */
  private lunge: { unitId: string; dir: Vec2; elapsed: number } | null = null;
  /** 受击反馈（顿帧/屏震/飘字/闪白）与死亡碎屑：纯视觉，不进存档。 */
  private readonly feedback = createFeedback();
  private readonly particles = createParticles();
  private readonly sfx = createSfx();
  private prefs: FeedbackPrefs = loadFeedbackPrefs();
  private beats: Beat[] = [];
  private beatTimer = 0;
  /** 敌方演出进行中：禁止输入，避免玩家抢在动画里操作。 */
  private enemyActing = false;
  private scheduledFor: string | null = null;
  private lastSaveAt: Date | null = null;
  /** 帘幕只在轮次真正变化时放，避免每次行动都闪。 */
  private lastTurnShown = 0;
  /** 胜负音效只放一次。 */
  private lastOutcome: Outcome = 'ongoing';
  /** 结算停顿结束、横幅真正亮出来。 */
  private outcomeRevealed = false;

  constructor(root: HTMLElement) {
    this.hud = createHud(root, {
      onUseSkill: (id) => this.chooseSkill(id),
      onWait: () => this.waitAction(),
      onExport: () => this.exportSave(),
      onImport: (file) => void this.importSave(file),
      onNewRun: () => this.newRun(),
      onToggleFeedback: (kind, on) => this.toggleFeedback(kind, on),
    });
    this.viewport = createViewport(this.hud.canvas);
    this.applyPrefs();
    this.hud.setFeedbackPrefs(this.prefs);

    const loaded = loadFromStorage();
    this.state = loaded ?? createInitialBattle();
    // 存档里的意图可能来自旧版规划逻辑，读档后统一重算一遍。
    pruneQueue(this.state);
    refreshIntents(this.state);

    this.detachPointer = attachPointer(this.hud.canvas, {
      onHover: (tile) => {
        this.hover = tile;
      },
      onTap: (tile) => this.handleTap(tile),
    });

    // 浏览器要求「用户手势之后」才允许出声：第一次点/按键时解锁一次就够。
    const unlockAudio = (): void => {
      this.sfx.unlock();
      window.removeEventListener('pointerdown', unlockAudio);
      window.removeEventListener('keydown', unlockAudio);
    };
    window.addEventListener('pointerdown', unlockAudio);
    window.addEventListener('keydown', unlockAudio);

    this.loop = new FixedStepLoop({
      update: (dt) => this.update(dt),
      render: () => this.render(),
    });

    window.addEventListener('resize', () => resizeViewport(this.viewport));
    document.addEventListener('visibilitychange', () => this.handleVisibility());

    this.autosave();
    this.refresh();
  }

  start(): void {
    this.loop.start();
  }

  destroy(): void {
    this.loop.stop();
    this.detachPointer();
    this.sfx.dispose();
  }

  // ---- 输入 ----

  private handleTap(tile: Vec2 | null): void {
    if (!tile) {
      this.selectedSkill = null;
      this.inspectedUnitId = null;
      this.refresh();
      return;
    }

    const clicked = this.state.units.find(
      (unit) => isAlive(unit) && unit.pos.x === tile.x && unit.pos.y === tile.y,
    );
    // 点谁就看谁；不改变谁在行动。
    this.inspectedUnitId = clicked?.id ?? null;

    const active = activeUnit(this.state);
    if (outcome(this.state) !== 'ongoing' || !active || active.team !== 'player') {
      this.refresh();
      return;
    }

    if (this.selectedSkill && clicked && this.targets.has(tileKey(tile))) {
      this.castSkill(active, this.selectedSkill, clicked.id);
      return;
    }

    this.selectedSkill = null;
    if (!active.moved && this.reachable.has(tileKey(tile))) {
      this.moveActive(active, tile);
      return;
    }

    this.refresh();
  }

  private chooseSkill(skillId: SkillId): void {
    const active = activeUnit(this.state);
    if (outcome(this.state) !== 'ongoing' || !active || active.team !== 'player') {
      this.hud.notify('现在不是你的行动');
      return;
    }
    this.selectedSkill = skillId;
    this.sfx.play('ui');
    const targets = targetTiles(this.state, active.id, skillId);
    if (targets.size === 0) {
      this.hud.notify(`「${skillDef(skillId).name}」现在没有可打的目标`);
    }
    this.refresh();
  }

  private waitAction(): void {
    const active = activeUnit(this.state);
    if (outcome(this.state) !== 'ongoing' || !active || active.team !== 'player') return;
    this.selectedSkill = null;
    this.sfx.play('ui');
    this.hud.notify(`${active.name} 待机`);
    this.endActivation();
  }

  // ---- 行动结算 ----

  private moveActive(unit: UnitState, to: Vec2): void {
    this.animation = { unitId: unit.id, from: unit.pos, to, elapsed: 0 };
    moveUnit(this.state, unit.id, to);
    this.sfx.play('move');
    // 走位会改变敌人的可达目标——意图必须立刻重算，预告才不骗人。
    refreshIntents(this.state);
    this.autosave();
    this.refresh();
  }

  private castSkill(attacker: UnitState, skillId: SkillId, targetUnitId: string): void {
    // 飘字要落在「被打中的那格」，推撞之后坐标会变，所以先记下来
    const targetTile = findUnit(this.state, targetUnitId)?.pos;
    const skill = skillDef(skillId);
    const result = applySkill(this.state, attacker.id, skillId, targetUnitId);
    this.selectedSkill = null;

    if (!result.ok) {
      this.hud.notify(result.log);
      this.refresh();
      return;
    }

    this.hud.notify(result.log);
    this.playHitFeedback(
      attacker.id,
      targetUnitId,
      targetTile,
      result.damage,
      result.heal,
      result.killed !== null,
      false,
      skill.damage,
    );
    this.endActivation();
  }

  /**
   * 一次命中的全部反馈集中在这里投放：飘字/顿帧/屏震/闪白 + 死亡碎屑。
   * 音效与它同一帧触发（音画同帧），所以也放在这一处。
   */
  private playHitFeedback(
    attackerId: string,
    unitId: string,
    tile: Vec2 | undefined,
    damage: number,
    heal: number,
    killed: boolean,
    miss: boolean,
    skillDamage: number,
  ): void {
    const fallback = findUnit(this.state, unitId)?.pos;
    const at = tile ?? fallback;
    if (!at) return;

    this.startLunge(attackerId, at);

    const strength = miss ? 0 : Math.min(1, Math.max(0, skillDamage / 12));
    this.feedback.hit({
      unitId,
      tile: { x: at.x, y: at.y },
      damage,
      heal,
      killed,
      miss,
      strength,
    });

    if (killed) {
      const victim = findUnit(this.state, unitId);
      this.particles.burst({ tile: { x: at.x, y: at.y }, team: victim?.team ?? 'enemy', strength });
    }

    // 音画同帧：这里和飘字/顿帧是同一个时刻
    if (miss) return;
    if (killed) this.sfx.play('kill');
    else if (heal > 0) this.sfx.play('heal');
    // 技能表最高伤害是 9（齿轮利爪），阈值跟着定在 9，否则重击永远不响
    else if (skillDamage >= 9) this.sfx.play('heavy');
    else this.sfx.play('hit');
  }

  /** 起一次前倾：方向取「攻击者 → 目标」，打空也照样前倾（他确实挥了手）。 */
  private startLunge(attackerId: string, targetTile: Vec2): void {
    const attacker = findUnit(this.state, attackerId);
    if (!attacker) return;
    const dx = Math.sign(targetTile.x - attacker.pos.x);
    const dy = Math.sign(targetTile.y - attacker.pos.y);
    if (dx === 0 && dy === 0) return;
    this.lunge = { unitId: attackerId, dir: { x: dx, y: dy }, elapsed: 0 };
  }

  private endActivation(): void {
    pruneQueue(this.state);
    finishActivation(this.state);
    refreshIntents(this.state);
    this.autosave();
    this.refresh();
  }

  // ---- 敌方回合（节拍队列驱动，不阻塞主循环） ----

  private refresh(): void {
    const current = outcome(this.state);
    const active = activeUnit(this.state);
    const myTurn = current === 'ongoing' && active?.team === 'player';

    this.reachable = new Set();
    if (myTurn && active && !active.moved) {
      this.reachable = reachableTiles(this.state, active.id);
    }

    this.targets = new Set();
    if (myTurn && active && this.selectedSkill) {
      this.targets = targetTiles(this.state, active.id, this.selectedSkill);
    }

    this.hud.setTurn(this.state.turn);
    this.hud.setQueue(this.buildQueueView());
    const inspected = this.inspectedUnit() ?? (this.inspectedUnitId ? null : active);
    this.hud.setInspector(inspected ?? null);
    this.hud.setSkills(myTurn && active ? active.skills.map(skillDef) : [], this.selectedSkill, myTurn);
    this.hud.setSaveTime(this.lastSaveAt);

    // 胜负横幅延迟亮：最后一击的顿帧/碎屑/飘字先演完（结算停顿）
    if (current === 'ongoing') {
      this.hud.setOutcome('ongoing');
    } else if (this.outcomeRevealed) {
      this.hud.setOutcome(current);
    } else if (!this.beats.some((beat) => beat.revealsOutcome)) {
      this.pushBeat(OUTCOME_PAUSE_SECONDS, () => {
        this.outcomeRevealed = true;
        this.hud.setOutcome(current);
      }, true);
    }

    // 轮次真的变了才放帘幕：每轮一次，不是每次行动一次
    if (current === 'ongoing' && this.state.turn !== this.lastTurnShown) {
      this.lastTurnShown = this.state.turn;
      this.hud.flashCurtain(`第 ${this.state.turn} 轮`);
      this.sfx.play('turn');
    }

    if (current !== this.lastOutcome) {
      this.lastOutcome = current;
      if (current === 'victory') this.sfx.play('victory');
      if (current === 'defeat') this.sfx.play('defeat');
    }

    if (current === 'ongoing' && active?.team === 'enemy') this.scheduleEnemy(active.id);
  }

  private buildQueueView(): QueueEntry[] {
    const entries: QueueEntry[] = [];
    for (const id of this.state.queue) {
      const unit = findUnit(this.state, id);
      if (!unit) continue;
      entries.push({
        id: unit.id,
        name: unit.name,
        team: unit.team,
        hp: unit.hp,
        maxHp: unit.maxHp,
        active: this.state.queue[0] === id,
      });
    }
    return entries;
  }

  private inspectedUnit(): UnitState | undefined {
    if (!this.inspectedUnitId) return undefined;
    return findUnit(this.state, this.inspectedUnitId);
  }

  private scheduleEnemy(enemyId: string): void {
    if (this.enemyActing || this.scheduledFor === enemyId) return;
    this.enemyActing = true;
    this.scheduledFor = enemyId;
    this.pushBeat(ENEMY_THINK_SECONDS, () => this.runEnemyTurn(enemyId));
  }

  private runEnemyTurn(enemyId: string): void {
    const plan = planEnemyAction(this.state, enemyId);
    if (!plan) {
      this.finishEnemy(enemyId);
      return;
    }

    const destination = plan.path[plan.path.length - 1];
    const enemy = findUnit(this.state, enemyId);
    if (destination && enemy) {
      this.animation = { unitId: enemyId, from: enemy.pos, to: destination, elapsed: 0 };
      moveAlongPath(this.state, enemyId, plan.path);
      this.pushBeat(MOVE_ANIM_SECONDS, () => this.runEnemyStrike(enemyId, plan.intent));
      return;
    }

    this.runEnemyStrike(enemyId, plan.intent);
  }

  private runEnemyStrike(enemyId: string, intent: NonNullable<UnitState['intent']>): void {
    const targetTile = findUnit(this.state, intent.targetUnitId)?.pos;
    const result = executeIntent(this.state, enemyId, intent);

    if (result.ok) {
      this.hud.notify(result.log);
      this.playHitFeedback(
        enemyId,
        intent.targetUnitId,
        targetTile,
        result.damage,
        result.heal,
        result.killed !== null,
        false,
        result.damage,
      );
    } else {
      const name = findUnit(this.state, enemyId)?.name ?? '敌人';
      this.hud.notify(`${name} 没能打中：${result.log}`);
      this.playHitFeedback(enemyId, intent.targetUnitId, targetTile, 0, 0, false, true, 0);
    }
    pruneQueue(this.state);
    refreshIntents(this.state);
    this.autosave();
    this.hud.setQueue(this.buildQueueView());

    this.pushBeat(BEAT_GAP_SECONDS, () => this.finishEnemy(enemyId));
  }

  private finishEnemy(enemyId: string): void {
    // 只有它还排在最前才推进队列：否则说明状态已经被别的路径推进过。
    if (this.state.queue[0] === enemyId) {
      pruneQueue(this.state);
      finishActivation(this.state);
    }
    this.enemyActing = false;
    this.scheduledFor = null;
    this.animation = null;
    refreshIntents(this.state);
    this.autosave();
    this.refresh();
  }

  private pushBeat(delay: number, run: () => void, revealsOutcome = false): void {
    this.beats.push({ delay, run, revealsOutcome });
  }

  // ---- 反馈开关 ----

  private toggleFeedback(kind: keyof FeedbackPrefs, on: boolean): void {
    this.prefs = { ...this.prefs, [kind]: on };
    saveFeedbackPrefs(this.prefs);
    this.applyPrefs();
    this.hud.setFeedbackPrefs(this.prefs);
    // 打开音效的瞬间就给一声，好让人确认「真的响了」
    this.sfx.play('ui');
  }

  /** 把开关状态灌进反馈层。顿帧不做开关（它不引起晕动）。 */
  private applyPrefs(): void {
    this.feedback.setOptions({ shake: this.prefs.shake, numbers: this.prefs.numbers });
    this.sfx.setEnabled(this.prefs.sfx);
  }

  // ---- 存档 ----

  private autosave(): void {
    const ok = saveToStorage(this.state);
    if (ok) this.lastSaveAt = new Date();
    if (!ok) this.hud.notify('自动存档失败（浏览器禁止本地存储？），请用「导出存档」保留进度');
  }

  private exportSave(): void {
    this.sfx.play('ui');
    const blob = new Blob([serializeBattle(this.state)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `clockwork-save-turn${this.state.turn}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
    this.hud.notify('存档已导出');
  }

  private async importSave(file: File): Promise<void> {
    let raw: string;
    try {
      raw = await file.text();
    } catch {
      this.hud.notify('读不到该文件');
      return;
    }
    const loaded = deserializeBattle(raw);
    if (!loaded) {
      this.hud.notify('存档无效或版本不匹配（当前只支持 v2）');
      return;
    }
    this.state = loaded;
    this.resetTransient();
    pruneQueue(this.state);
    refreshIntents(this.state);
    this.autosave();
    this.refresh();
    this.hud.notify('存档已导入');
  }

  private newRun(): void {
    if (!window.confirm('新开一局会覆盖当前自动存档，确定？')) return;
    clearStorage();
    this.state = createInitialBattle();
    this.resetTransient();
    this.autosave();
    this.refresh();
    this.hud.notify('新一局开始');
  }

  private resetTransient(): void {
    this.beats = [];
    this.beatTimer = 0;
    this.enemyActing = false;
    this.scheduledFor = null;
    this.animation = null;
    this.lunge = null;
    this.feedback.reset();
    this.particles.reset();
    this.lastTurnShown = 0;
    this.lastOutcome = 'ongoing';
    this.outcomeRevealed = false;
    this.selectedSkill = null;
    this.inspectedUnitId = null;
    this.reachable = new Set();
    this.targets = new Set();
  }

  // ---- 循环 ----

  private update(dt: number): void {
    // 顿帧：反馈层吞掉这一帧的逻辑时间，但自身照常推进（画面不能僵成静止帧）
    const logicDt = this.feedback.step(dt);
    if (logicDt <= 0) return;

    this.particles.update(logicDt);

    if (this.animation) {
      this.animation.elapsed += logicDt;
      if (this.animation.elapsed >= MOVE_ANIM_SECONDS) this.animation = null;
    }

    if (this.lunge) {
      this.lunge.elapsed += logicDt;
      if (this.lunge.elapsed >= LUNGE_SECONDS) this.lunge = null;
    }

    const head = this.beats[0];
    if (!head) {
      this.beatTimer = 0;
      return;
    }
    this.beatTimer += logicDt;
    if (this.beatTimer >= head.delay) {
      this.beats.shift();
      this.beatTimer = 0;
      head.run();
    }
  }

  private render(): void {
    renderBoard(this.viewport.ctx, this.state, this.buildView(), {
      particles: this.particles,
      feedback: this.feedback,
    });
  }

  private buildView(): RenderView {
    // 闪白强度由反馈层持有，渲染层只管读
    const flashes = new Map<string, number>();
    for (const unit of this.state.units) {
      const value = this.feedback.flashOf(unit.id);
      if (value > 0) flashes.set(unit.id, value);
    }

    return {
      hover: this.hover,
      activeUnitId: this.state.queue[0] ?? null,
      selectedUnitId: this.inspectedUnitId,
      reachable: this.reachable,
      targets: this.targets,
      warnings: warningTiles(this.state),
      offsets: this.buildOffsets(),
      flashes,
      shake: this.feedback.shakeOffset(),
    };
  }

  private buildOffsets(): ReadonlyMap<string, Vec2> {
    const offsets = new Map<string, Vec2>();

    const animation = this.animation;
    if (animation) {
      const t = Math.min(1, animation.elapsed / MOVE_ANIM_SECONDS);
      const eased = t * t * (3 - 2 * t);
      const remain = 1 - eased;
      offsets.set(animation.unitId, {
        x: (animation.from.x - animation.to.x) * TILE * remain,
        y: (animation.from.y - animation.to.y) * TILE * remain,
      });
    }

    const lunge = this.lunge;
    if (lunge) {
      const t = Math.min(1, lunge.elapsed / LUNGE_SECONDS);
      // sin 包络：0 → 最大前倾 → 0，正好是「顶一下再回位」
      const amount = Math.sin(Math.PI * t) * LUNGE_PIXELS;
      const previous = offsets.get(lunge.unitId) ?? { x: 0, y: 0 };
      offsets.set(lunge.unitId, {
        x: previous.x + lunge.dir.x * amount,
        y: previous.y + lunge.dir.y * amount,
      });
    }

    return offsets;
  }

  private handleVisibility(): void {
    if (document.hidden) {
      this.loop.stop();
      this.autosave();
      return;
    }
    this.loop.resetClock();
    this.loop.start();
  }
}
