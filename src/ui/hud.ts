import type { Outcome, SkillDef, SkillId, Team, UnitState } from '../core/types';

export interface HudHandlers {
  onUseSkill(skillId: SkillId): void;
  onWait(): void;
  onExport(): void;
  onImport(file: File): void;
  onNewRun(): void;
}

/** 次序队列里的一行。 */
export interface QueueEntry {
  id: string;
  name: string;
  team: Team;
  hp: number;
  maxHp: number;
  active: boolean;
  /** 敌方意图的一句话摘要（「打 钟表学徒」），我方为空串。 */
  intent: string;
}

export interface Hud {
  canvas: HTMLCanvasElement;
  setTurn(turn: number): void;
  setQueue(entries: readonly QueueEntry[]): void;
  setInspector(unit: UnitState | null): void;
  /** 敌方意图的一句话（由 game 层用人话拼好，HUD 不查技能表）。 */
  setIntentText(text: string | null): void;
  setSkills(defs: readonly SkillDef[], selected: SkillId | null, enabled: boolean): void;
  setSaveTime(at: Date | null): void;
  notify(message: string): void;
  setOutcome(outcome: Outcome): void;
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
    <div class="skill-bar" data-skills></div>
    <div class="hud-actions">
      <button type="button" class="btn" data-action="wait">待机</button>
      <button type="button" class="btn" data-action="export">导出存档</button>
      <button type="button" class="btn" data-action="import">导入存档</button>
      <button type="button" class="btn btn-danger" data-action="new-run">新开一局</button>
    </div>
    <output class="toast" data-toast></output>
    <input type="file" accept="application/json,.json" data-file hidden />
  </footer>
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
  root.innerHTML = TEMPLATE;

  const canvas = must<HTMLCanvasElement>(root, 'canvas.board');
  const turnLabel = must<HTMLElement>(root, '[data-turn]');
  const saveLabel = must<HTMLElement>(root, '[data-save]');
  const queueList = must<HTMLElement>(root, '[data-queue]');
  const inspector = must<HTMLElement>(root, '[data-inspector]');
  const skillBar = must<HTMLElement>(root, '[data-skills]');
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
  bind('export', handlers.onExport);
  bind('new-run', handlers.onNewRun);
  bind('import', () => fileInput.click());

  const restartButton = root.querySelector<HTMLButtonElement>('[data-outcome-restart]');
  restartButton?.addEventListener('click', handlers.onNewRun);

  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    if (file) handlers.onImport(file);
    fileInput.value = '';
  });

  let toastTimer = 0;

  let currentUnit: UnitState | null = null;
  let currentIntent: string | null = null;

  const renderInspector = (unit: UnitState | null): void => {
    currentUnit = unit;
    if (!unit) {
      inspector.innerHTML = '<p class="inspector-empty">未选中单位</p>';
      return;
    }
    const status = unit.moved ? '已移动' : '可移动';
    const intentLine =
      currentIntent === null
        ? ''
        : `<div><dt>意图</dt><dd class="intent">${currentIntent}</dd></div>`;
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
        ${intentLine}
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
          const intent = entry.intent ? `<span class="queue-intent">${entry.intent}</span>` : '';
          return `<li class="${classes.join(' ')}">
            <span class="queue-name">${entry.name}</span>
            <span class="queue-hp">${entry.hp}/${entry.maxHp}</span>
            ${intent}
          </li>`;
        })
        .join('');
    },
    setInspector(unit) {
      currentIntent = null;
      renderInspector(unit);
    },
    setIntentText(text) {
      currentIntent = text;
      renderInspector(currentUnit);
    },
    setSkills(defs, selected, enabled) {
      skillBar.innerHTML = defs
        .map((def) => {
          const classes = ['btn', 'btn-skill'];
          if (def.id === selected) classes.push('btn-skill-active');
          const disabled = enabled ? '' : ' disabled';
          return `<button type="button" class="${classes.join(' ')}" data-skill="${def.id}"${disabled}>
            <span class="skill-name">${def.name}</span>
            <span class="skill-desc">${def.desc}</span>
          </button>`;
        })
        .join('');

      for (const button of skillBar.querySelectorAll<HTMLButtonElement>('[data-skill]')) {
        button.addEventListener('click', () => {
          const id = button.dataset.skill as SkillId | undefined;
          if (id) handlers.onUseSkill(id);
        });
      }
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
  };
}
