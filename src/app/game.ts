import {
  actedCount,
  createInitialBattle,
  endPlayerTurn,
  findUnit,
  moveUnit,
  unitAt,
} from '../battle/battleState';
import { reachableTiles } from '../battle/movement';
import { tileKey, type Vec2 } from '../core/grid';
import type { BattleState } from '../core/types';
import { attachPointer } from '../input/pointer';
import { renderBoard } from '../render/board';
import { createViewport, resizeViewport, TILE, type Viewport } from '../render/viewport';
import { deserializeBattle, serializeBattle } from '../save/save';
import { clearStorage, loadFromStorage, saveToStorage } from '../save/storage';
import { createHud, type Hud } from '../ui/hud';
import { FixedStepLoop } from './loop';

const MOVE_ANIM_SECONDS = 0.18;

interface MoveAnimation {
  unitId: string;
  from: Vec2;
  to: Vec2;
  elapsed: number;
}

/**
 * 唯一的装配点：HUD / 渲染 / 输入 / 存档在这里接起来。
 * 玩法状态只存在 this.state 里，渲染只读它，不反过来改。
 */
export class Game {
  private readonly hud: Hud;
  private readonly viewport: Viewport;
  private readonly loop: FixedStepLoop;
  private readonly detachPointer: () => void;
  private state: BattleState;
  private hover: Vec2 | null = null;
  private selectedUnitId: string | null = null;
  private reachable: Set<string> = new Set();
  private animation: MoveAnimation | null = null;

  constructor(root: HTMLElement) {
    this.hud = createHud(root, {
      onEndTurn: () => this.endTurn(),
      onExport: () => this.exportSave(),
      onImport: (file) => void this.importSave(file),
      onNewRun: () => this.newRun(),
    });
    this.viewport = createViewport(this.hud.canvas);
    this.state = loadFromStorage() ?? createInitialBattle();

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

    this.refreshHud();
    this.autosave();
  }

  start(): void {
    this.loop.start();
  }

  destroy(): void {
    this.loop.stop();
    this.detachPointer();
  }

  // ---- 交互 ----

  private handleTap(tile: Vec2 | null): void {
    if (!tile) {
      this.clearSelection();
      return;
    }

    const clicked = unitAt(this.state, tile);
    if (clicked) {
      if (clicked.team === 'player') this.selectUnit(clicked.id);
      else this.clearSelection();
      return;
    }

    const selectedId = this.selectedUnitId;
    if (selectedId && this.reachable.has(tileKey(tile))) {
      this.commitMove(selectedId, tile);
      return;
    }

    this.clearSelection();
  }

  private selectUnit(unitId: string): void {
    this.selectedUnitId = unitId;
    this.reachable = reachableTiles(this.state, unitId);
    this.refreshHud();
  }

  private clearSelection(): void {
    this.selectedUnitId = null;
    this.reachable = new Set();
    this.refreshHud();
  }

  private commitMove(unitId: string, to: Vec2): void {
    const unit = findUnit(this.state, unitId);
    if (!unit) return;

    this.animation = { unitId, from: unit.pos, to, elapsed: 0 };
    moveUnit(this.state, unitId, to);
    // M0 的简化：一次移动 = 一次行动。M1 起由次序队列决定行动内容。
    unit.acted = true;

    this.selectedUnitId = null;
    this.reachable = new Set();
    this.autosave();
    this.refreshHud();
  }

  private endTurn(): void {
    this.animation = null;
    endPlayerTurn(this.state);
    this.selectedUnitId = null;
    this.reachable = new Set();
    this.autosave();
    this.refreshHud();
    this.hud.notify(`回合 ${this.state.turn} 开始`);
  }

  private newRun(): void {
    if (!window.confirm('新开一局会覆盖当前自动存档，确定？')) return;
    clearStorage();
    this.state = createInitialBattle();
    this.resetTransient();
    this.autosave();
    this.refreshHud();
    this.hud.notify('新一局开始');
  }

  // ---- 存档 ----

  private autosave(): void {
    const ok = saveToStorage(this.state);
    this.hud.setSaveTime(ok ? new Date() : null);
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
      this.hud.notify('存档无效或版本不匹配');
      return;
    }
    this.state = loaded;
    this.resetTransient();
    this.autosave();
    this.refreshHud();
    this.hud.notify('存档已导入');
  }

  private resetTransient(): void {
    this.animation = null;
    this.selectedUnitId = null;
    this.reachable = new Set();
  }

  // ---- 循环 ----

  private update(dt: number): void {
    if (!this.animation) return;
    this.animation.elapsed += dt;
    if (this.animation.elapsed >= MOVE_ANIM_SECONDS) this.animation = null;
  }

  private render(): void {
    renderBoard(this.viewport.ctx, this.state, {
      hover: this.hover,
      selectedUnitId: this.selectedUnitId,
      reachable: this.reachable,
      offsets: this.buildOffsets(),
    });
  }

  private buildOffsets(): ReadonlyMap<string, Vec2> {
    const offsets = new Map<string, Vec2>();
    const animation = this.animation;
    if (!animation) return offsets;

    const unit = findUnit(this.state, animation.unitId);
    if (!unit) return offsets;

    const t = Math.min(1, animation.elapsed / MOVE_ANIM_SECONDS);
    const eased = t * t * (3 - 2 * t);
    const remain = 1 - eased;
    offsets.set(unit.id, {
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

  // ---- HUD ----

  private refreshHud(): void {
    const { acted, total } = actedCount(this.state);
    this.hud.setTurn(this.state.turn);
    this.hud.setActed(acted, total);
    this.hud.setSelected(this.selectedUnitId ? findUnit(this.state, this.selectedUnitId) ?? null : null);
  }
}
