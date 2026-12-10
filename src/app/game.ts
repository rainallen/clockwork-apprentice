import { createInitialBattle, findUnit, moveUnit } from '../battle/battleState';
import { executeIntent, moveAlongPath, planEnemyAction, refreshIntents } from '../battle/enemyAI';
import { reachableTiles } from '../battle/movement';
import { activeUnit, finishActivation, outcome, pruneQueue } from '../battle/queue';
import { applySkill, isAlive, skillDef, targetTiles } from '../battle/skills';
import { tileKey, type Vec2 } from '../core/grid';
import type { BattleState, SkillId, UnitState } from '../core/types';
import { attachPointer } from '../input/pointer';
import { renderBoard, type RenderView } from '../render/board';
import { createViewport, resizeViewport, TILE, type Viewport } from '../render/viewport';
import { deserializeBattle, serializeBattle } from '../save/save';
import { clearStorage, loadFromStorage, saveToStorage } from '../save/storage';
import { createHud, type Hud, type QueueEntry } from '../ui/hud';
import { FixedStepLoop } from './loop';

const MOVE_ANIM_SECONDS = 0.18;
/** 敌方行动前的停顿、两次节拍之间的间隔：给玩家看清「他要干什么」。 */
const ENEMY_THINK_SECONDS = 0.4;
const BEAT_GAP_SECONDS = 0.45;

interface MoveAnimation {
  unitId: string;
  from: Vec2;
  to: Vec2;
  elapsed: number;
}

interface Beat {
  delay: number;
  run: () => void;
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
  private flashes = new Map<string, number>();
  private beats: Beat[] = [];
  private beatTimer = 0;
  /** 敌方演出进行中：禁止输入，避免玩家抢在动画里操作。 */
  private enemyActing = false;
  private scheduledFor: string | null = null;
  private lastSaveAt: Date | null = null;

  constructor(root: HTMLElement) {
    this.hud = createHud(root, {
      onUseSkill: (id) => this.chooseSkill(id),
      onWait: () => this.waitAction(),
      onExport: () => this.exportSave(),
      onImport: (file) => void this.importSave(file),
      onNewRun: () => this.newRun(),
    });
    this.viewport = createViewport(this.hud.canvas);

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
    this.hud.notify(`${active.name} 待机`);
    this.endActivation();
  }

  // ---- 行动结算 ----

  private moveActive(unit: UnitState, to: Vec2): void {
    this.animation = { unitId: unit.id, from: unit.pos, to, elapsed: 0 };
    moveUnit(this.state, unit.id, to);
    // 走位会改变敌人的可达目标——意图必须立刻重算，预告才不骗人。
    refreshIntents(this.state);
    this.autosave();
    this.refresh();
  }

  private castSkill(attacker: UnitState, skillId: SkillId, targetUnitId: string): void {
    const result = applySkill(this.state, attacker.id, skillId, targetUnitId);
    this.selectedSkill = null;

    if (!result.ok) {
      this.hud.notify(result.log);
      this.refresh();
      return;
    }

    this.flash(targetUnitId);
    this.hud.notify(result.log);
    this.endActivation();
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
    this.hud.setIntentText(inspected ? this.describeIntent(inspected) : null);
    this.hud.setSkills(myTurn && active ? active.skills.map(skillDef) : [], this.selectedSkill, myTurn);
    this.hud.setSaveTime(this.lastSaveAt);
    this.hud.setOutcome(current);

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
        intent: unit.intent ? this.describeQueueIntent(unit) : '',
      });
    }
    return entries;
  }

  private describeQueueIntent(unit: UnitState): string {
    const intent = unit.intent;
    if (!intent) return '';
    const target = findUnit(this.state, intent.targetUnitId);
    const skill = skillDef(intent.skill).name;
    if (!target) return skill;
    return `${skill}→${target.name}${intent.willHit ? '' : '（够不着）'}`;
  }

  private describeIntent(unit: UnitState): string | null {
    const intent = unit.intent;
    if (!intent) return null;
    const target = findUnit(this.state, intent.targetUnitId);
    const label = `${skillDef(intent.skill).name} → ${target?.name ?? '目标已倒下'}`;
    const reach = intent.willHit
      ? `站到 ${intent.plannedTile.x},${intent.plannedTile.y} 打得到`
      : '这轮够不着，只会走位';
    return `${label}，${reach}`;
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
    const result = executeIntent(this.state, enemyId, intent);
    if (result.ok) {
      this.flash(intent.targetUnitId);
      this.hud.notify(result.log);
    } else {
      const name = findUnit(this.state, enemyId)?.name ?? '敌人';
      this.hud.notify(`${name} 没能打中：${result.log}`);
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

  private pushBeat(delay: number, run: () => void): void {
    this.beats.push({ delay, run });
  }

  private flash(unitId: string): void {
    this.flashes.set(unitId, 1);
  }

  // ---- 存档 ----

  private autosave(): void {
    const ok = saveToStorage(this.state);
    if (ok) this.lastSaveAt = new Date();
    if (!ok) this.hud.notify('自动存档失败（浏览器禁止本地存储？），请用「导出存档」保留进度');
  }

  private exportSave(): void {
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
    this.flashes.clear();
    this.selectedSkill = null;
    this.inspectedUnitId = null;
    this.reachable = new Set();
    this.targets = new Set();
  }

  // ---- 循环 ----

  private update(dt: number): void {
    if (this.animation) {
      this.animation.elapsed += dt;
      if (this.animation.elapsed >= MOVE_ANIM_SECONDS) this.animation = null;
    }

    if (this.flashes.size > 0) {
      for (const [id, value] of this.flashes) {
        const next = value - dt * 6;
        if (next <= 0) this.flashes.delete(id);
        else this.flashes.set(id, next);
      }
    }

    const head = this.beats[0];
    if (!head) {
      this.beatTimer = 0;
      return;
    }
    this.beatTimer += dt;
    if (this.beatTimer >= head.delay) {
      this.beats.shift();
      this.beatTimer = 0;
      head.run();
    }
  }

  private render(): void {
    renderBoard(this.viewport.ctx, this.state, this.buildView());
  }

  private buildView(): RenderView {
    const intentTiles = new Set<string>();
    const intentTargets = new Set<string>();
    for (const unit of this.state.units) {
      if (!isAlive(unit) || !unit.intent) continue;
      intentTiles.add(tileKey(unit.intent.plannedTile));
      const target = findUnit(this.state, unit.intent.targetUnitId);
      if (target && isAlive(target)) intentTargets.add(tileKey(target.pos));
    }

    return {
      hover: this.hover,
      activeUnitId: this.state.queue[0] ?? null,
      selectedUnitId: this.inspectedUnitId,
      reachable: this.reachable,
      targets: this.targets,
      intentTiles,
      intentTargets,
      offsets: this.buildOffsets(),
      flashes: this.flashes,
    };
  }

  private buildOffsets(): ReadonlyMap<string, Vec2> {
    const offsets = new Map<string, Vec2>();
    const animation = this.animation;
    if (!animation) return offsets;

    const t = Math.min(1, animation.elapsed / MOVE_ANIM_SECONDS);
    const eased = t * t * (3 - 2 * t);
    const remain = 1 - eased;
    offsets.set(animation.unitId, {
      x: (animation.from.x - animation.to.x) * TILE * remain,
      y: (animation.from.y - animation.to.y) * TILE * remain,
    });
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
