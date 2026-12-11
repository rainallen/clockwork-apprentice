/**
 * 抽三选一卡片界面。
 *
 * 只负责 DOM 结构与类名；样式由 styles.css 统一提供（组件不注入 <style>）。
 * 展示数据由调用方从卡表 + 等级拼好，组件不查卡表、不判断规则。
 */

/** 一张待选的牌的展示数据（由调用方从 CardDef + level 拼好，组件不查卡表）。 */
export interface CardOptionView {
  id: string;
  label: string;
  desc: string;
  /** 目标提示，例如「选一个相邻敌人」。 */
  hint: string;
  /** 当前是否可选（不可选时置灰但可见，让玩家知道抽到了什么）。 */
  usable: boolean;
}

export interface CardChoiceHandlers {
  /** 点击第 index 张（0..n-1）。 */
  onPick(index: number): void;
  /** 点「放弃/待机」。 */
  onSkip(): void;
  /** 点 × 或按 Esc：只是暂时收起面板，手牌还在（不同于放弃）。 */
  onDismiss(): void;
}

export interface CardChoice {
  /** 显示 n 张牌（1-3 张都允许）；重复调用会覆盖上一次的内容。 */
  show(piles: { title: string; options: readonly CardOptionView[] }): void;
  /** 隐藏（打完牌/换单位/读档时调用）。 */
  hide(): void;
  /** 是否正在显示。 */
  get visible(): boolean;
}

/** 面板内部结构；外层 .card-choice 由组件自己建，便于挂在任意 root 里。 */
const PANEL_TEMPLATE = `
  <div class="card-choice-panel">
    <button type="button" class="card-choice-close" aria-label="暂时收起手牌">×</button>
    <h2 class="card-choice-title" id="__TITLE_ID__">抽牌</h2>
    <ul class="card-list"></ul>
    <button type="button" class="btn card-skip">放弃这次行动</button>
  </div>
`;

function must<T extends Element>(root: ParentNode, selector: string): T {
  const found = root.querySelector<T>(selector);
  if (!found) throw new Error(`抽牌界面缺少元素：${selector}`);
  return found;
}

/** aria-labelledby 需要文档内唯一的 id。 */
let titleSerial = 0;

export function createCardChoice(root: HTMLElement, handlers: CardChoiceHandlers): CardChoice {
  titleSerial += 1;
  const titleId = `card-choice-title-${titleSerial}`;

  const overlay = document.createElement('div');
  overlay.className = 'card-choice';
  overlay.hidden = true;
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-labelledby', titleId);
  overlay.innerHTML = PANEL_TEMPLATE.replace('__TITLE_ID__', titleId);
  root.appendChild(overlay);

  const title = must<HTMLElement>(overlay, '.card-choice-title');
  const list = must<HTMLElement>(overlay, '.card-list');
  const skipButton = must<HTMLButtonElement>(overlay, '.card-skip');
  const closeButton = must<HTMLButtonElement>(overlay, '.card-choice-close');
  closeButton.addEventListener('click', () => handlers.onDismiss());

  /** 当前这手牌（供键盘序号使用）；隐藏后清空，避免点到上一手。 */
  let current: readonly CardOptionView[] = [];

  const onKeydown = (event: KeyboardEvent): void => {
    if (overlay.hidden) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      // Esc 只是收起，不等于放弃（放弃是不可逆的，别让一个误按就丢掉整手牌）
      handlers.onDismiss();
      return;
    }
    const digit = Number.parseInt(event.key, 10);
    if (!Number.isInteger(digit) || digit < 1 || digit > 3) return;
    const index = digit - 1;
    const option = current[index];
    // 不可选的牌不给键盘入口，和按钮 disabled 保持一致
    if (!option || !option.usable) return;
    event.preventDefault();
    handlers.onPick(index);
  };

  // 只在自己可见时挂全局键盘监听，隐藏时立刻摘掉，避免泄漏
  const attachKeys = (): void => {
    document.addEventListener('keydown', onKeydown);
  };
  const detachKeys = (): void => {
    document.removeEventListener('keydown', onKeydown);
  };

  const buildItem = (option: CardOptionView, index: number): HTMLLIElement => {
    const item = document.createElement('li');
    item.className = 'card-item';
    item.dataset.usable = option.usable ? 'true' : 'false';

    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'card-btn';
    button.disabled = !option.usable;

    const label = document.createElement('span');
    label.className = 'card-label';
    label.textContent = option.label;

    const desc = document.createElement('span');
    desc.className = 'card-desc';
    desc.textContent = option.desc;

    const hint = document.createElement('span');
    hint.className = 'card-hint';
    hint.textContent = option.hint;

    button.append(label, desc, hint);
    button.addEventListener('click', () => {
      // 双保险：disabled 已经能挡住点击，这里再守一次，避免误触发
      if (!option.usable) return;
      handlers.onPick(index);
    });

    item.appendChild(button);
    return item;
  };

  const hide = (): void => {
    if (overlay.hidden) return;
    overlay.hidden = true;
    current = [];
    detachKeys();
  };

  skipButton.addEventListener('click', () => {
    handlers.onSkip();
  });

  return {
    show(piles) {
      title.textContent = piles.title;
      list.replaceChildren(...piles.options.map((option, index) => buildItem(option, index)));
      current = piles.options.slice();
      overlay.hidden = false;
      // 先摘再挂，防止重复 show 时叠加监听
      detachKeys();
      attachKeys();
    },
    hide,
    get visible() {
      return !overlay.hidden;
    },
  };
}
