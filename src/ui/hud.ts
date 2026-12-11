import type { FeedbackPrefs } from '../app/settings';
import type { Outcome, Team, UnitState } from '../core/types';

export interface HudHandlers {
  /** 放弃这次行动（抽到的牌全部弃掉）。 */
  onWait(): void;
  onExport(): void;
  onImport(file: File): void;
  onNewRun(): void;
  /** 重新展开被 × 收起的手牌面板。 */
  onShowCards(): void;
  /**
   * 结局横幅上的「再来一局」。
   * 和底栏的「新开一局」分开：结局时已经没有进度可丢，不需要弹确认框
   * （浏览器会静默屏蔽重复对话框，弹它等于让按钮失灵）。
   */
  onOutcomeRestart(): void;
  /** 反馈开关变化（音效 / 屏震 / 飘字）。 */
  onToggleFeedback(kind: keyof FeedbackPrefs, on: boolean): void;
}

/** 次序队列里的一行。 */
export interface QueueEntry {
  id: string;
  name: string;
  team: Team;
  hp: number;
  maxHp: number;
  active: boolean;
}

export interface Hud {
  canvas: HTMLCanvasElement;
  setTurn(turn: number): void;
  setQueue(entries: readonly QueueEntry[]): void;
  setInspector(unit: UnitState | null): void;
  /** 牌库 / 弃牌堆 / 手牌数量；null 表示当前不是我方行动（显示「—」而不是 0）。 */
  setPiles(counts: { deck: number; discard: number; hand: number } | null, enabled: boolean): void;
  setSaveTime(at: Date | null): void;
  notify(message: string): void;
  setOutcome(outcome: Outcome): void;
  /** 把当前开关状态回显到复选框上。 */
  setFeedbackPrefs(prefs: FeedbackPrefs): void;
  /** 回合/行动切换的短帘幕（点一下就消失，不挡操作）。 */
  flashCurtain(label: string): void;
}

const TEMPLATE = `
  <header class="hud-top">
    <h1 class="hud-title">发条学徒<span class="hud-sub">Clockwork Apprentice · M1 战斗内核</span></h1>
    <div class="hud-stats">
      <span class="hud-chip">第 <b data-turn>1</b> 轮</span>
      <span class="hud-chip hud-chip-muted" data-save>自动存档：—</span>
    </div>
  </header>
  <main class="hud-main">
    <section class="board-wrap"><canvas class="board" aria-label="战斗棋盘"></canvas></section>
    <aside class="hud-side">
      <h2 class="hud-side-title">次序队列</h2>
      <ol class="queue" data-queue></ol>
      <h2 class="hud-side-title">单位情报</h2>
      <div class="inspector" data-inspector></div>
      <p class="hint">按队列从上到下行动。轮到我方：先点高亮格移动（每轮一次），再选一招打出；也可直接待机。</p>
    </aside>
  </main>
  <footer class="hud-bottom">
    <div class="pile-bar" data-piles></div>
    <div class="hud-actions">
      <button type="button" class="btn" data-action="cards">看牌</button>
      <button type="button" class="btn" data-action="wait">放弃行动</button>
      <button type="button" class="btn" data-action="export">导出存档</button>
      <button type="button" class="btn" data-action="import">导入存档</button>
      <button type="button" class="btn btn-danger" data-action="new-run">新开一局</button>
    </div>
    <div class="feedback-toggles" data-toggles aria-label="反馈开关">
      <label class="toggle"><input type="checkbox" data-toggle="sfx" /> 音效</label>
      <label class="toggle"><input type="checkbox" data-toggle="music" /> 战斗音乐</label>
      <label class="toggle"><input type="checkbox" data-toggle="shake" /> 屏幕震动</label>
      <label class="toggle"><input type="checkbox" data-toggle="numbers" /> 伤害飘字</label>
    </div>
    <output class="toast" data-toast></output>
    <input type="file" accept="application/json,.json" data-file hidden />
  </footer>
  <div class="curtain" data-curtain hidden><span data-curtain-label></span></div>
  <div class="outcome" data-outcome hidden>
    <div class="outcome-card">
      <p class="outcome-title" data-outcome-title></p>
      <p class="outcome-text" data-outcome-text></p>
      <button type="button" class="btn btn-primary" data-outcome-restart>再来一局</button>
    </div>
  </div>
`;

function must<T extends Element>(root: ParentNode, selector: string): T {
  const found = root.querySelector<T>(selector);
  if (!found) throw new Error(`HUD 缺少元素：${selector}`);
  return found;
}

function formatTime(at: Date): string {
  const hours = String(at.getHours()).padStart(2, '0');
  const minutes = String(at.getMinutes()).padStart(2, '0');
  const seconds = String(at.getSeconds()).padStart(2, '0');
  return `${hours}:${minutes}:${seconds}`;
}

export function createHud(root: HTMLElement, handlers: HudHandlers): Hud {
  // 不直接写 root.innerHTML：M3 起地图与节点面板也挂在同一个 root 上，
  // 清空会把它们一起抹掉。HUD 只占自己那层壳。
  const shell = document.createElement('div');
  shell.className = 'hud-shell';
  shell.innerHTML = TEMPLATE;
  root.appendChild(shell);

  const canvas = must<HTMLCanvasElement>(root, 'canvas.board');
  const turnLabel = must<HTMLElement>(root, '[data-turn]');
  const saveLabel = must<HTMLElement>(root, '[data-save]');
  const queueList = must<HTMLElement>(root, '[data-queue]');
  const inspector = must<HTMLElement>(root, '[data-inspector]');
  const pileBar = must<HTMLElement>(root, '[data-piles]');
  const toast = must<HTMLElement>(root, '[data-toast]');
  const fileInput = must<HTMLInputElement>(root, '[data-file]');
  const outcomePanel = must<HTMLElement>(root, '[data-outcome]');
  const outcomeTitle = must<HTMLElement>(root, '[data-outcome-title]');
  const outcomeText = must<HTMLElement>(root, '[data-outcome-text]');

  const bind = (action: string, handler: () => void): void => {
    const button = root.querySelector<HTMLButtonElement>(`[data-action="${action}"]`);
    if (!button) return;
    button.addEventListener('click', handler);
  };

  bind('wait', handlers.onWait);
  bind('cards', handlers.onShowCards);
  bind('export', handlers.onExport);
  bind('new-run', handlers.onNewRun);
  bind('import', () => fileInput.click());

  const restartButton = root.querySelector<HTMLButtonElement>('[data-outcome-restart]');
  restartButton?.addEventListener('click', handlers.onOutcomeRestart);

  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    if (file) handlers.onImport(file);
    fileInput.value = '';
  });

  const toggleInputs = root.querySelectorAll<HTMLInputElement>('[data-toggle]');
  for (const input of toggleInputs) {
    input.addEventListener('change', () => {
      const kind = input.dataset.toggle as keyof FeedbackPrefs | undefined;
      if (kind) handlers.onToggleFeedback(kind, input.checked);
    });
  }

  const curtain = must<HTMLElement>(root, '[data-curtain]');
  const curtainLabel = must<HTMLElement>(root, '[data-curtain-label]');
  let curtainTimer = 0;

  let toastTimer = 0;

  const renderInspector = (unit: UnitState | null): void => {
    if (!unit) {
      inspector.innerHTML = '<p class="inspector-empty">未选中单位</p>';
      return;
    }
    const status = unit.moved ? '已移动' : '可移动';
    inspector.innerHTML = `
      <div class="inspector-head">
        <span class="inspector-name">${unit.name}</span>
        <span class="inspector-tag">${unit.team === 'player' ? '我方' : '敌方'}</span>
      </div>
      <dl class="inspector-stats">
        <div><dt>生命</dt><dd>${unit.hp} / ${unit.maxHp}</dd></div>
        <div><dt>速度</dt><dd>${unit.speed}</dd></div>
        <div><dt>移动</dt><dd>${unit.moveRange} 格</dd></div>
        <div><dt>坐标</dt><dd>${unit.pos.x}, ${unit.pos.y}</dd></div>
        <div><dt>状态</dt><dd>${status}</dd></div>
      </dl>
    `;
  };

  return {
    canvas,
    setTurn(turn) {
      turnLabel.textContent = String(turn);
    },
    setQueue(entries) {
      queueList.innerHTML = entries
        .map((entry) => {
          const classes = ['queue-item'];
          if (entry.active) classes.push('queue-item-active');
          classes.push(entry.team === 'player' ? 'queue-player' : 'queue-enemy');
          return `<li class="${classes.join(' ')}">
            <span class="queue-name">${entry.name}</span>
            <span class="queue-hp">${entry.hp}/${entry.maxHp}</span>
          </li>`;
        })
        .join('');
    },
    setInspector(unit) {
      renderInspector(unit);
    },
    setPiles(counts, enabled) {
      const show = (value: number | undefined, label: string): string =>
        `<span class="pile-chip${enabled ? '' : ' pile-chip-muted'}">${label} <b>${value ?? '—'}</b></span>`;
      pileBar.innerHTML =
        counts === null
          ? `${show(undefined, '牌库')}${show(undefined, '弃牌')}${show(undefined, '手牌')}`
          : `${show(counts.deck, '牌库')}${show(counts.discard, '弃牌')}${show(counts.hand, '手牌')}`;
    },
    setSaveTime(at) {
      saveLabel.textContent = at ? `自动存档：${formatTime(at)}` : '自动存档：失败';
    },
    notify(message) {
      toast.textContent = message;
      toast.classList.add('toast-visible');
      window.clearTimeout(toastTimer);
      toastTimer = window.setTimeout(() => toast.classList.remove('toast-visible'), 2600);
    },
    setOutcome(outcome) {
      if (outcome === 'ongoing') {
        outcomePanel.hidden = true;
        return;
      }
      outcomePanel.hidden = false;
      outcomeTitle.textContent = outcome === 'victory' ? '战斗胜利' : '整局失败';
      outcomeText.textContent =
        outcome === 'victory'
          ? '机械造物全部停摆。M2 会把这里接成「跑图 → 下一场战斗」。'
          : '钟表学徒倒下了。这一局结束——肉鸽的单局到此为止，局外解锁留到 M4。';
    },
    setFeedbackPrefs(prefs) {
      for (const input of toggleInputs) {
        const kind = input.dataset.toggle as keyof FeedbackPrefs | undefined;
        if (kind) input.checked = prefs[kind];
      }
    },
    flashCurtain(label) {
      curtainLabel.textContent = label;
      curtain.hidden = false;
      curtain.classList.remove('curtain-play');
      // 读一次 offsetWidth 逼重排，连续切换回合时动画才会重播
      void curtain.offsetWidth;
      curtain.classList.add('curtain-play');
      window.clearTimeout(curtainTimer);
      curtainTimer = window.setTimeout(() => {
        curtain.hidden = true;
        curtain.classList.remove('curtain-play');
      }, 700);
    },
  };
}
