import type { UnitState } from '../core/types';

export interface HudHandlers {
  onEndTurn(): void;
  onExport(): void;
  onImport(file: File): void;
  onNewRun(): void;
}

export interface Hud {
  canvas: HTMLCanvasElement;
  setTurn(turn: number): void;
  setActed(acted: number, total: number): void;
  setSelected(unit: UnitState | null): void;
  setSaveTime(at: Date | null): void;
  notify(message: string): void;
}

const TEMPLATE = `
  <header class="hud-top">
    <h1 class="hud-title">发条学徒<span class="hud-sub">Clockwork Apprentice · M0 垂直切片</span></h1>
    <div class="hud-stats">
      <span class="hud-chip">回合 <b data-turn>1</b></span>
      <span class="hud-chip" data-acted>行动 0 / 3</span>
      <span class="hud-chip hud-chip-muted" data-save>自动存档：—</span>
    </div>
  </header>
  <main class="hud-main">
    <section class="board-wrap"><canvas class="board" aria-label="战斗棋盘"></canvas></section>
    <aside class="hud-side">
      <h2 class="hud-side-title">单位情报</h2>
      <div class="inspector" data-inspector></div>
      <p class="hint">点我方单位选中 → 点高亮格移动。M0 里每次移动消耗该单位本回合行动，敌人暂不行动。</p>
    </aside>
  </main>
  <footer class="hud-bottom">
    <div class="hud-actions">
      <button type="button" class="btn btn-primary" data-action="end-turn">结束回合</button>
      <button type="button" class="btn" data-action="export">导出存档</button>
      <button type="button" class="btn" data-action="import">导入存档</button>
      <button type="button" class="btn btn-danger" data-action="new-run">新开一局</button>
    </div>
    <output class="toast" data-toast></output>
    <input type="file" accept="application/json,.json" data-file hidden />
  </footer>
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
  const actedLabel = must<HTMLElement>(root, '[data-acted]');
  const saveLabel = must<HTMLElement>(root, '[data-save]');
  const inspector = must<HTMLElement>(root, '[data-inspector]');
  const toast = must<HTMLElement>(root, '[data-toast]');
  const fileInput = must<HTMLInputElement>(root, '[data-file]');

  const bind = (action: string, handler: () => void): void => {
    const button = root.querySelector<HTMLButtonElement>(`[data-action="${action}"]`);
    if (!button) return;
    button.addEventListener('click', handler);
  };

  bind('end-turn', handlers.onEndTurn);
  bind('export', handlers.onExport);
  bind('new-run', handlers.onNewRun);
  bind('import', () => fileInput.click());

  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    if (file) handlers.onImport(file);
    fileInput.value = '';
  });

  let toastTimer = 0;

  const renderInspector = (unit: UnitState | null): void => {
    if (!unit) {
      inspector.innerHTML = '<p class="inspector-empty">未选中单位</p>';
      return;
    }
    const status = unit.acted ? '已行动' : '待行动';
    inspector.innerHTML = `
      <div class="inspector-head">
        <span class="inspector-name">${unit.name}</span>
        <span class="inspector-tag">${unit.team === 'player' ? '我方' : '敌方'}</span>
      </div>
      <dl class="inspector-stats">
        <div><dt>蓝图</dt><dd>${unit.blueprint}</dd></div>
        <div><dt>生命</dt><dd>${unit.hp} / ${unit.maxHp}</dd></div>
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
    setActed(acted, total) {
      actedLabel.textContent = `行动 ${acted} / ${total}`;
    },
    setSelected(unit) {
      renderInspector(unit);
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
  };
}
