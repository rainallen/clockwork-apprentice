import { createBattleFromParty, createInitialBattle, findUnit, moveUnit } from '../battle/battleState';
import { buildTerrain } from '../battle/terrainState';
import { pickTerrainFor, TERRAINS } from '../battle/terrain';
import { applyCard, cardDef, cardTiles, needsTile } from '../battle/cards';
import { createRng, discardHand, drawHand, pileCounts, playCard } from '../battle/deck';
import { executeIntent, moveAlongPath, planEnemyAction, refreshIntents, warningTiles } from '../battle/enemyAI';
import {
  afterEnemyHit,
  beginEnemyActivation,
  executeGimmickIntent,
  gimmickNameplate,
  lockedTiles,
} from '../battle/gimmicks';
import { reachableTiles } from '../battle/movement';
import { activeUnit, finishActivation, outcome, pruneQueue } from '../battle/queue';
import { isAlive, unitAt } from '../battle/skills';
import { createBgm, type MusicScene } from '../audio/bgm';
import { createSfx } from '../audio/sfx';
import type { CardDef, CardInstance } from '../core/cards';
import { cardDesc, cardLabel } from '../core/cards';
import { tileKey, type Vec2 } from '../core/grid';
import type { BattleState, Outcome, UnitState } from '../core/types';
import type { RunMember } from '../run/types';
import { attachPointer } from '../input/pointer';
import { renderBoard, type RenderView } from '../render/board';
import { createFeedback } from '../render/feedback';
import { createParticles } from '../render/particles';
import { createViewport, resizeViewport, TILE, type Viewport } from '../render/viewport';
import { deserializeBattle, serializeBattle } from '../save/save';
import { clearStorage, loadFromStorage, saveToStorage } from '../save/storage';
import { createCardChoice, type CardChoice } from '../ui/cardChoice';
import { createBossHud, type BossHud, type BossHudInput } from '../ui/bossHud';
import { createHud, type Hud, type QueueEntry } from '../ui/hud';
import { FixedStepLoop } from './loop';
import { loadFeedbackPrefs, saveFeedbackPrefs, type FeedbackPrefs } from './settings';

/** 战斗的启动参数：M3 起由跑图（RunFlow）提供队伍与回调。 */
export interface GameOptions {
  /** 用跑图队伍开战：血量与牌库从跑图状态带进来。 */
  party?: readonly RunMember[];
  seed?: number;
  /** 终局节点 = BOSS 战：换用 BOSS 配乐与 BOSS 阵容。 */
  boss?: boolean;
  /** 这张战斗用哪张地形模板；缺省按节点信息挑一张。 */
  terrainId?: string;
  /** 敌方档位：普通 / 精英 / BOSS（缺省按 boss 标志推断）。 */
  tier?: 'normal' | 'elite' | 'boss';
  /** 胜负已定、横幅亮出后回调一次（跑图据此结算并给奖励）。 */
  onBattleEnd?: (result: 'victory' | 'defeat') => void;
}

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

/** 三选一面板里每张牌的目标提示。 */
function hintFor(def: CardDef): string {
  switch (def.target) {
    case 'enemy':
      return '点棋盘上的敌人';
    case 'ally':
      return '点一个友方单位';
    case 'self':
      return '对自己';
    default:
      return '直接打出';
  }
}

/**
 * 唯一的装配点：状态、渲染、输入、HUD、存档在这里接起来。
 * 玩法状态只存在 this.state 里，渲染只读它，不反过来改。
 */
export class Game {
  private readonly hud: Hud;
  /** BOSS / 精英名牌：有 gimmick 敌人才亮，普通战斗整块藏起来。 */
  private readonly bossHud: BossHud;
  /** 名牌当前显示的单位 id；换人时走 show（整体替换），同人走 update（局部刷新）。 */
  private nameplateFor: string | null = null;
  private readonly viewport: Viewport;
  private readonly loop: FixedStepLoop;
  private readonly detachPointer: () => void;
  private state: BattleState;
  private hover: Vec2 | null = null;
  /** 侧栏正在看的单位（null=跟随当前行动者）。 */
  private inspectedUnitId: string | null = null;
  /** 已经选中、还在等玩家点目标的那张牌。 */
  private pendingCard: { def: CardDef; instance: CardInstance } | null = null;
  /** 本次激活内可走的空格（免费移动一次，移动不结束行动）。 */
  private reachable: Set<string> = new Set();
  private targets: Set<string> = new Set();
  /** 玩家用 × 暂时收起了手牌面板（手牌还在，只是不挡视线）。 */
  private panelDismissed = false;
  private animation: MoveAnimation | null = null;
  /** 出手前倾的临时位移（纯视觉，和移动补间一样只影响绘制）。 */
  private lunge: { unitId: string; dir: Vec2; elapsed: number } | null = null;
  /** 受击反馈（顿帧/屏震/飘字/闪白）与死亡碎屑：纯视觉，不进存档。 */
  private readonly feedback = createFeedback();
  private readonly particles = createParticles();
  private readonly sfx = createSfx();
  /** 战斗循环 BGM：程序化合成，战斗 / BOSS / 跑图三个场景各不相同。 */
  private readonly bgm = createBgm();
  private readonly cardChoice: CardChoice;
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
  /** 本场战斗的启动参数（重开同一场战斗要用它）。 */
  private battleOptions: GameOptions;

  constructor(root: HTMLElement, options: GameOptions = {}) {
    this.battleOptions = options;
    this.hud = createHud(root, {
      onWait: () => this.skipAction(),
      onExport: () => this.exportSave(),
      onImport: (file) => void this.importSave(file),
      onNewRun: () => this.newRun(),
      onOutcomeRestart: () => this.restartFromOutcome(),
      onShowCards: () => this.showCards(),
      onToggleFeedback: (kind, on) => this.toggleFeedback(kind, on),
    });
    this.cardChoice = createCardChoice(root, {
      onPick: (index) => this.pickCard(index),
      onSkip: () => this.skipAction(),
      onDismiss: () => this.dismissCards(),
    });
    this.bossHud = createBossHud(root);
    this.viewport = createViewport(this.hud.canvas);
    this.applyPrefs();
    this.hud.setFeedbackPrefs(this.prefs);

    // 跑图模式下由 RunFlow 提供队伍；否则沿用战斗存档 / 默认开局
    const fromParty = options.party && options.party.length > 0
      ? this.buildBattle(options)
      : null;
    const loaded = fromParty ?? loadFromStorage() ?? createInitialBattle();
    this.state = loaded;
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
      this.bgm.unlock();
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

  /**
   * 按启动参数造一场战斗：队伍 + 敌方档位 + 地形。
   * 地形模板由跑图挑好的 `terrainId` 决定；没给就按 seed 取一张非终局图。
   */
  private buildBattle(options: GameOptions): BattleState {
    const party = options.party ?? [];
    const seed = options.seed ?? 1;
    const template =
      (options.terrainId ? TERRAINS[options.terrainId] : undefined) ??
      TERRAINS[pickTerrainFor({ nodeKind: 'battle', layer: 0, layerCount: 8, nodeId: `s${seed}`, seed }).id] ??
      TERRAINS['yard'];
    const terrain = template ? buildTerrain(template) : undefined;
    const tier = options.tier ?? (options.boss ? 'boss' : 'normal');

    return createBattleFromParty(party, seed, {
      tier,
      ...(terrain ? { terrain } : {}),
    });
  }

  /** 跑图接入：用新的队伍重开一场战斗（节点切换、读档后重进都用它）。 */
  restartBattle(options: GameOptions): void {
    this.battleOptions = options;
    this.state = options.party && options.party.length > 0
      ? this.buildBattle(options)
      : createInitialBattle();
    this.resetTransient();
    pruneQueue(this.state);
    refreshIntents(this.state);
    this.autosave();
    this.refresh();
  }

  /** 把当前战斗状态交出去（跑图结算血量与牌库）。 */
  currentBattle(): BattleState {
    return this.state;
  }

  /**
   * 由跑图决定现在放哪段 BGM：地图 / 普通战斗 / BOSS 战。
   * 传 null 表示停掉（例如整局结束）。
   */
  playMusic(scene: MusicScene | null): void {
    if (scene === null) this.bgm.stop();
    else this.bgm.play(scene);
  }

  destroy(): void {
    this.loop.stop();
    this.detachPointer();
    this.sfx.dispose();
    this.bgm.dispose();
  }

  // ---- 输入 ----

  private handleTap(tile: Vec2 | null): void {
    if (!tile) {
      this.cancelPendingCard();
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

    // 已选牌、在等目标：点合法格就结算；点可达空格就顺手走位；点别处取消回面板
    if (this.pendingCard) {
      if (this.targets.has(tileKey(tile))) {
        this.playCardAt(this.pendingCard, tile);
        return;
      }
      if (!active.moved && this.reachable.has(tileKey(tile))) {
        this.moveActive(active, tile);
        return;
      }
      this.cancelPendingCard();
      this.refresh();
      return;
    }

    // 免费移动：每次激活一次，移动不结束行动（出牌才结束）
    if (!active.moved && this.reachable.has(tileKey(tile))) {
      this.moveActive(active, tile);
      return;
    }

    this.refresh();
  }

  private moveActive(unit: UnitState, to: Vec2): void {
    this.animation = { unitId: unit.id, from: unit.pos, to, elapsed: 0 };
    moveUnit(this.state, unit.id, to);
    this.sfx.play('move');
    // 走位会改变敌人的可达目标与卡牌的目标集合，两者都立刻重算
    refreshIntents(this.state);
    if (this.pendingCard) this.targets = cardTiles(this.state, unit.id, this.pendingCard.def);
    this.autosave();
    this.refresh();
  }

  /** 三选一里选一张：无目标牌直接打出，需要目标的进入「选目标」状态。 */
  private pickCard(index: number): void {
    const active = activeUnit(this.state);
    if (outcome(this.state) !== 'ongoing' || !active || active.team !== 'player') return;
    const piles = active.cards;
    if (!piles) return;

    const instance = piles.hand[index];
    if (!instance) return;
    const def = cardDef(instance.id);
    if (!def) return;

    this.sfx.play('ui');

    if (!needsTile(def)) {
      this.playCardAt({ def, instance }, null);
      return;
    }

    this.pendingCard = { def, instance };
    this.targets = cardTiles(this.state, active.id, def);
    this.cardChoice.hide();
    if (this.targets.size === 0) {
      this.hud.notify(`「${def.name}」现在没有合法目标`);
    }
    this.saveAndRefresh();
  }

  private cancelPendingCard(): void {
    if (!this.pendingCard) return;
    this.pendingCard = null;
    this.targets = new Set();
  }

  /** × / Esc：只是把手牌面板收起来，手牌一张不少（和「放弃行动」是两件事）。 */
  private dismissCards(): void {
    this.panelDismissed = true;
    this.cardChoice.hide();
    this.hud.notify('手牌已收起——点「看牌」可再展开');
  }

  private showCards(): void {
    const active = activeUnit(this.state);
    if (!active || active.team !== 'player' || !active.cards) return;
    this.panelDismissed = false;
    this.sfx.play('ui');
    this.refresh();
  }

  // ---- 行动结算 ----

  /** 打出这张牌：结算 → 弃牌 → 反馈 → 结束行动。tile 为空表示无目标牌。 */
  private playCardAt(pending: { def: CardDef; instance: CardInstance }, tile: Vec2 | null): void {
    const active = activeUnit(this.state);
    if (!active || !active.cards) return;
    const piles = active.cards;

    // 飘字/闪白要用「被打中的那格」，推撞与突进之后坐标会变，所以先记下来
    const targetId = tile ? unitAt(this.state, tile)?.id : undefined;
    const targetTile = targetId ? findUnit(this.state, targetId)?.pos : (tile ?? undefined);

    const result = applyCard(this.state, active.id, pending.def, pending.instance.level, tile);

    if (!result.ok) {
      // 多半是点错了目标：不消耗这张牌，回到三选一
      this.hud.notify(result.log);
      this.cancelPendingCard();
      this.saveAndRefresh();
      return;
    }

    // 选中的进弃牌堆，手里剩下的一起弃掉（抽三选一，不保留）
    playCard(piles, pending.instance);
    this.cancelPendingCard();
    this.hud.notify(result.log);

    if (result.move) {
      const mover = findUnit(this.state, result.move.unitId);
      if (mover) {
        this.animation = { unitId: mover.id, from: result.move.from, to: result.move.to, elapsed: 0 };
      }
      this.sfx.play('move');
    }

    if (result.damage > 0 || result.heal > 0) {
      this.playHitFeedback(
        active.id,
        targetId ?? active.id,
        targetTile,
        result.damage,
        result.heal,
        result.killed !== null || result.propDestroyed === true,
        false,
        result.damage,
      );
    } else if (result.shifted > 0) {
      this.sfx.play('turn');
      this.hud.flashCurtain(pending.def.name);
    } else {
      this.sfx.play('ui');
    }

    this.endActivation();
  }

  /** 放弃这次行动：抽到的牌全部进弃牌堆。 */
  private skipAction(): void {
    const active = activeUnit(this.state);
    if (outcome(this.state) !== 'ongoing' || !active || active.team !== 'player') return;
    this.cancelPendingCard();
    if (active.cards) discardHand(active.cards);
    this.sfx.play('ui');
    this.hud.notify(`${active.name} 放弃这次行动`);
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
    // 换人了，「收起手牌」的状态不带到下一个单位
    this.panelDismissed = false;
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

    // 轮到我方：保证手里有 3 张（没抽过就抽），并把三选一面板亮出来
    if (myTurn && active?.cards) {
      this.ensureHand(active);
      if (this.pendingCard || this.panelDismissed) this.cardChoice.hide();
      else this.openCardChoice(active);
    } else {
      this.cardChoice.hide();
    }

    // 免费移动的可达格：每激活一次，走完就没了
    this.reachable = new Set();
    if (myTurn && active && !active.moved) {
      this.reachable = reachableTiles(this.state, active.id);
    }

    if (this.pendingCard && active) {
      this.targets = cardTiles(this.state, active.id, this.pendingCard.def);
    } else {
      this.targets = new Set();
    }

    this.hud.setTurn(this.state.turn);
    this.hud.setQueue(this.buildQueueView());
    const inspected = this.inspectedUnit() ?? (this.inspectedUnitId ? null : active);
    this.hud.setInspector(inspected ?? null);
    this.hud.setPiles(active?.cards ? pileCounts(active.cards) : null, myTurn);
    this.hud.setSaveTime(this.lastSaveAt);
    this.syncNameplate();

    // 胜负横幅延迟亮：最后一击的顿帧/碎屑/飘字先演完（结算停顿）
    if (current === 'ongoing') {
      this.hud.setOutcome('ongoing');
    } else if (this.outcomeRevealed) {
      this.hud.setOutcome(current);
    } else if (!this.beats.some((beat) => beat.revealsOutcome)) {
      // 胜负只回调一次：跑图据此结算血量/牌库并给奖励
      const ended: 'victory' | 'defeat' = current === 'victory' ? 'victory' : 'defeat';
      this.pushBeat(OUTCOME_PAUSE_SECONDS, () => {
        this.outcomeRevealed = true;
        this.hud.setOutcome(current);
        this.battleOptions.onBattleEnd?.(ended);
      }, true);
    }

    // BGM 的场景切换由跑图统一决定（playMusic）；这里不抢方向盘，
    // 否则地图界面会被战斗曲盖掉。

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

  /** 轮到单位时抽三张。手里还有牌就不重抽——读档回来接着用同一手。 */
  private ensureHand(unit: UnitState): void {
    const piles = unit.cards;
    if (!piles || piles.hand.length > 0) return;
    const rng = createRng((this.state.seed + this.state.shuffleTick) >>> 0);
    const { reshuffled } = drawHand(piles, rng, 3);
    // 发生过「弃牌堆洗回牌库」就把计数 +1：下一次的随机源跟着变，存档也可复现
    if (reshuffled) this.state.shuffleTick += 1;
    this.autosave();
  }

  /** 把手里三张渲染成三选一面板（不可用的牌置灰但仍显示）。 */
  private openCardChoice(unit: UnitState): void {
    const piles = unit.cards;
    if (!piles || piles.hand.length === 0) {
      this.cardChoice.hide();
      return;
    }

    const options = piles.hand.map((instance) => {
      const def = cardDef(instance.id);
      if (!def) {
        return { id: instance.id, label: instance.id, desc: '（未知卡牌）', hint: '', usable: false };
      }
      const usable = !needsTile(def) || cardTiles(this.state, unit.id, def).size > 0;
      return {
        id: def.id,
        label: cardLabel(def, instance.level),
        desc: cardDesc(def, instance.level),
        hint: hintFor(def),
        usable,
      };
    });

    this.cardChoice.show({ title: `${unit.name} · 抽三选一`, options });
  }

  private saveAndRefresh(): void {
    this.autosave();
    this.refresh();
  }

  private buildQueueView(): QueueEntry[] {    const entries: QueueEntry[] = [];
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

  /**
   * BOSS / 精英名牌同步：血量与加压层数随时跟着战斗状态走。
   * 数据全部来自 gimmicks.gimmickNameplate；普通战斗返回 null，名牌整体隐藏。
   */
  private syncNameplate(): void {
    const plate = gimmickNameplate(this.state);
    if (!plate) {
      this.bossHud.hide();
      this.nameplateFor = null;
      return;
    }

    const input: BossHudInput = {
      name: plate.name,
      hp: plate.hp,
      maxHp: plate.maxHp,
      gimmick: plate.gimmick,
      elite: plate.elite,
    };
    if (plate.stacks !== undefined) input.stacks = plate.stacks;

    if (this.nameplateFor !== plate.unitId) {
      this.bossHud.show(input);
      this.nameplateFor = plate.unitId;
    } else {
      this.bossHud.update(input);
    }
  }

  private scheduleEnemy(enemyId: string): void {
    if (this.enemyActing || this.scheduledFor === enemyId) return;
    this.enemyActing = true;
    this.scheduledFor = enemyId;
    this.pushBeat(ENEMY_THINK_SECONDS, () => this.runEnemyTurn(enemyId));
  }

  private runEnemyTurn(enemyId: string): void {
    // gimmick 轮起钩子：锅炉巨像先泄压（按损失生命）再加压（偶数轮），然后才规划这一拍
    for (const effect of beginEnemyActivation(this.state, enemyId)) {
      const name = findUnit(this.state, effect.unitId)?.name ?? '敌人';
      if (effect.kind === 'pressure-up') {
        this.hud.notify(`${name} 加压：${effect.stacks}/${3}`);
        this.sfx.play('turn');
      } else if (effect.kind === 'pressure-release') {
        this.hud.notify(`${name} 泄压一层（剩 ${effect.stacks} 层）`);
      }
      this.syncNameplate();
    }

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
    const targetTile = intent.targetUnitId ? findUnit(this.state, intent.targetUnitId)?.pos : undefined;

    if (intent.kind === 'vent' || intent.kind === 'lockfire') {
      // gimmick 意图：vent 是全场 AoE（多个 hit），lockfire 是锁定价；都不走技能表
      const strike = executeGimmickIntent(this.state, enemyId, intent);
      this.hud.notify(strike.log);
      if (strike.ok) {
        for (const hit of strike.hits) {
          this.playHitFeedback(enemyId, hit.unitId, hit.tile, hit.damage, 0, hit.killed, false, hit.damage);
        }
      } else {
        const attacker = findUnit(this.state, enemyId);
        if (attacker) this.playHitFeedback(enemyId, enemyId, attacker.pos, 0, 0, false, true, 0);
      }
      this.syncNameplate();
    } else {
      const result = executeIntent(this.state, enemyId, intent);

      if (result.ok) {
        this.hud.notify(result.log);
        this.playHitFeedback(
          enemyId,
          intent.targetUnitId ?? '',
          targetTile,
          result.damage,
          result.heal,
          result.killed !== null,
          false,
          result.damage,
        );
        // 拆解者：命中后把一张牌从目标牌库里拆走（事件转 toast，音效走 ui 声）
        if (result.damage > 0 && intent.targetUnitId) {
          for (const effect of afterEnemyHit(this.state, enemyId, intent.targetUnitId)) {
            if (effect.kind !== 'dismantle') continue;
            const victim = findUnit(this.state, effect.targetUnitId)?.name ?? '目标';
            this.hud.notify(`「${effect.cardName}」被从${victim}的牌库里拆走了`);
            this.sfx.play('ui');
          }
        }
      } else {
        const name = findUnit(this.state, enemyId)?.name ?? '敌人';
        this.hud.notify(`${name} 没能打中：${result.log}`);
        this.playHitFeedback(enemyId, intent.targetUnitId ?? '', targetTile, 0, 0, false, true, 0);
      }
    }

    pruneQueue(this.state);
    refreshIntents(this.state);
    this.autosave();
    this.hud.setQueue(this.buildQueueView());
    this.syncNameplate();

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

  /** 把开关状态灌进反馈层与音频。顿帧不做开关（它不引起晕动）。 */
  private applyPrefs(): void {
    this.feedback.setOptions({ shake: this.prefs.shake, numbers: this.prefs.numbers });
    this.sfx.setEnabled(this.prefs.sfx);
    this.bgm.setEnabled(this.prefs.music);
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
      this.hud.notify('存档无效或版本不匹配（当前战斗存档为 v5）');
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

  /** 底栏「新开一局」：战斗中会有进度损失，所以先问一句。 */
  private newRun(): void {
    if (!window.confirm('新开一局会覆盖当前自动存档，确定？')) return;
    this.startFreshRun();
  }

  /**
   * 结局横幅「再来一局」：这一局已经结束，没有可丢的进度，
   * 直接开新局——不走 confirm，避免浏览器屏蔽重复对话框导致按钮看起来失灵。
   */
  private restartFromOutcome(): void {
    this.startFreshRun();
  }

  private startFreshRun(): void {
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
    this.pendingCard = null;
    this.panelDismissed = false;
    this.inspectedUnitId = null;
    this.nameplateFor = null;
    this.reachable = new Set();
    this.targets = new Set();
    this.cardChoice.hide();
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
      lockedTiles: lockedTiles(this.state),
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
