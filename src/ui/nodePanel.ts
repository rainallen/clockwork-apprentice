/**
 * 通用节点面板：事件 / 商店 / 工匠 / 战斗奖励都用它渲染，
 * 这样四种节点只需要给文案和按钮，不必各写一套覆盖层。
 */

export interface NodeAction {
  /** 回传给调用方的值（按钮 id）。 */
  value: string;
  label: string;
  hint?: string;
  disabled?: boolean;
}

export interface NodePanelInput {
  title: string;
  /** 正文（事件描述等），可空。 */
  text?: string;
  actions: readonly NodeAction[];
  /** 关闭按钮的文案；不传则不显示关闭按钮。 */
  closeLabel?: string;
  /**
   * 视觉变体：奖励面板要和「手牌三选一」明显区分开，
   * 否则玩家以为是又一次出牌。默认 default。
   */
  variant?: 'default' | 'reward' | 'shop' | 'craftsman';
}

export interface NodePanel {
  show(input: NodePanelInput): void;
  hide(): void;
  get visible(): boolean;
}

export interface NodePanelHandlers {
  onChoose(value: string): void;
  onClose?(): void;
}

const TEMPLATE = `
  <div class="node-panel-card">
    <h2 class="node-panel-title"></h2>
    <p class="node-panel-text"></p>
    <div class="node-actions"></div>
    <button type="button" class="btn node-panel-close" hidden>关闭</button>
  </div>
`;

export function createNodePanel(root: HTMLElement, handlers: NodePanelHandlers): NodePanel {
  const overlay = document.createElement('div');
  overlay.className = 'node-panel';
  overlay.hidden = true;
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.innerHTML = TEMPLATE;
  root.appendChild(overlay);

  const titleEl = overlay.querySelector<HTMLElement>('.node-panel-title');
  const textEl = overlay.querySelector<HTMLElement>('.node-panel-text');
  const actionsEl = overlay.querySelector<HTMLElement>('.node-actions');
  const closeEl = overlay.querySelector<HTMLButtonElement>('.node-panel-close');
  if (!titleEl || !textEl || !actionsEl || !closeEl) {
    throw new Error('节点面板缺少元素');
  }

  const hide = (): void => {
    overlay.hidden = true;
    document.removeEventListener('keydown', onKeydown);
  };

  const onKeydown = (event: KeyboardEvent): void => {
    if (overlay.hidden) return;
    if (event.key !== 'Escape') return;
    event.preventDefault();
    if (!closeEl.hidden && handlers.onClose) handlers.onClose();
  };

  closeEl.addEventListener('click', () => {
    hide();
    handlers.onClose?.();
  });

  return {
    show(input) {
      titleEl.textContent = input.title;
      textEl.textContent = input.text ?? '';
      textEl.hidden = !input.text;

      overlay.dataset.variant = input.variant ?? 'default';

      actionsEl.replaceChildren();
      for (const action of input.actions) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'btn node-action';
        button.dataset.value = action.value;
        button.disabled = action.disabled === true;
        // 文案分两行：主标题 + 灰色提示，避免一长串挤在一起
        const label = document.createElement('span');
        label.className = 'node-action-label';
        label.textContent = action.label;
        button.appendChild(label);
        if (action.hint) {
          const hint = document.createElement('span');
          hint.className = 'node-action-hint';
          hint.textContent = action.hint;
          button.appendChild(hint);
        }
        button.addEventListener('click', () => {
          hide();
          handlers.onChoose(action.value);
        });
        actionsEl.appendChild(button);
      }

      closeEl.hidden = !input.closeLabel;
      closeEl.textContent = input.closeLabel ?? '关闭';
      overlay.hidden = false;
      document.addEventListener('keydown', onKeydown);
    },
    hide,
    get visible() {
      return !overlay.hidden;
    },
  };
}
