/**
 * BOSS / 精英名牌：战斗顶部的一块敌方状态条。
 *
 * 只负责 DOM 结构与类名；样式由 styles.css 统一提供（组件不注入 <style>）。
 * 数据全部由调用方给，组件不查怪物表、不判断规则。
 */

export interface BossHudInput {
  name: string;
  hp: number;
  maxHp: number;
  /** BOSS 的层数（例如加压 0..3），不传则不显示。 */
  stacks?: number;
  /** 一句话机制说明。 */
  gimmick?: string;
  /** true = 精英标记（展示成「精英」而不是「BOSS」）。 */
  elite?: boolean;
}

export interface BossHud {
  /** 显示并整体替换数据。 */
  show(input: BossHudInput): void;
  /** 只更新部分字段（血量变化、层数变化时调用）。 */
  update(patch: Partial<BossHudInput>): void;
  hide(): void;
  get visible(): boolean;
}

/** 内部保存的完整状态（可选字段为 undefined 表示「没有」）。 */
interface BossHudState {
  name: string;
  hp: number;
  maxHp: number;
  stacks?: number;
  gimmick?: string;
  elite?: boolean;
}

const TEMPLATE = `
  <div class="boss-row">
    <span class="boss-tag">BOSS</span>
    <span class="boss-name"></span>
    <span class="boss-stacks" hidden></span>
  </div>
  <div class="boss-hp-bar">
    <div class="boss-hp-fill"></div>
  </div>
  <div class="boss-row">
    <span class="boss-hp-text"></span>
    <span class="boss-gimmick"></span>
  </div>
`;

function must<T extends Element>(root: ParentNode, selector: string): T {
  const found = root.querySelector<T>(selector);
  if (!found) throw new Error(`BOSS 名牌缺少元素：${selector}`);
  return found;
}

/** 血量百分比取整；maxHp 非法时按 0% 处理，绝不吐出 NaN / Infinity。 */
function hpPercent(hp: number, maxHp: number): number {
  if (!(maxHp > 0)) return 0;
  const ratio = hp / maxHp;
  if (!Number.isFinite(ratio)) return 0;
  return Math.round(Math.max(0, Math.min(1, ratio)) * 100);
}

/** 从完整输入构造状态：可选字段原样带上，方便统一渲染。 */
function toState(input: BossHudInput): BossHudState {
  const state: BossHudState = { name: input.name, hp: input.hp, maxHp: input.maxHp };
  if (input.stacks !== undefined) state.stacks = input.stacks;
  if (input.gimmick !== undefined) state.gimmick = input.gimmick;
  if (input.elite !== undefined) state.elite = input.elite;
  return state;
}

/**
 * 合并 patch：用 `in` 判断字段有没有传，所以 `update({ stacks: undefined })`
 * 是「清掉层数」而不是「什么都不做」。
 */
function mergeState(base: BossHudState, patch: Partial<BossHudInput>): BossHudState {
  const next: BossHudState = { ...base };
  if (patch.name !== undefined) next.name = patch.name;
  if (patch.hp !== undefined) next.hp = patch.hp;
  if (patch.maxHp !== undefined) next.maxHp = patch.maxHp;
  if ('stacks' in patch) next.stacks = patch.stacks;
  if ('gimmick' in patch) next.gimmick = patch.gimmick;
  if ('elite' in patch) next.elite = patch.elite;
  return next;
}

export function createBossHud(root: HTMLElement): BossHud {
  const box = document.createElement('div');
  box.className = 'boss-hud';
  box.hidden = true;
  box.dataset.elite = 'false';
  // 名牌不是弹窗：role=status + polite，读屏只在血量变化时念一句，不抢焦点
  box.setAttribute('role', 'status');
  box.setAttribute('aria-live', 'polite');
  box.innerHTML = TEMPLATE;
  root.appendChild(box);

  const tagEl = must<HTMLElement>(box, '.boss-tag');
  const nameEl = must<HTMLElement>(box, '.boss-name');
  const stacksEl = must<HTMLElement>(box, '.boss-stacks');
  const fillEl = must<HTMLElement>(box, '.boss-hp-fill');
  const hpTextEl = must<HTMLElement>(box, '.boss-hp-text');
  const gimmickEl = must<HTMLElement>(box, '.boss-gimmick');

  /** 当前展示的数据；未 show 前为 null（此时 update 什么都不做）。 */
  let state: BossHudState | null = null;

  const render = (next: BossHudState): void => {
    const elite = next.elite === true;
    box.dataset.elite = elite ? 'true' : 'false';
    tagEl.textContent = elite ? '精英' : 'BOSS';
    nameEl.textContent = next.name;

    // 层数上限由调用方决定，组件不编上限，只写「层数 N」
    if (next.stacks === undefined) {
      stacksEl.hidden = true;
      stacksEl.textContent = '';
    } else {
      stacksEl.hidden = false;
      stacksEl.textContent = `层数 ${next.stacks}`;
    }

    fillEl.style.width = `${hpPercent(next.hp, next.maxHp)}%`;
    hpTextEl.textContent = `${next.hp} / ${next.maxHp}`;
    gimmickEl.textContent = next.gimmick ?? '';
  };

  return {
    show(input) {
      state = toState(input);
      render(state);
      box.hidden = false;
    },
    update(patch) {
      // 还没 show 过就没有可更新的东西，安全地什么都不做
      if (!state) return;
      state = mergeState(state, patch);
      render(state);
    },
    hide() {
      box.hidden = true;
    },
    get visible() {
      return !box.hidden;
    },
  };
}
