/**
 * M4 局外解锁界面：浮层形式展示「蓝图」与「卡牌」两条轨的可解锁项。
 *
 * 只负责 DOM 结构与类名，样式由 styles.css 统一提供（组件不注入 <style>）。
 * 数据一律来自 meta/unlocks 的 unlockEntries / unlockCost，本文件不复制任何价格与内容；
 * 解锁本身由调用方（handlers.onUnlock）决定，界面不修改 meta、不写存档。
 */

import type { MetaState } from '../meta/unlocks';
import { unlockEntries } from '../meta/unlocks';
import type { UnlockEntry } from '../meta/unlocks';

export interface MetaViewHandlers {
  /** 用户点了某个可解锁项（调用方负责真正解锁并回写状态）。 */
  onUnlock(kind: 'blueprint' | 'card', id: string): void;
  onClose(): void;
}

export interface MetaView {
  /** 用当前进度渲染；同一个实例可反复 show。 */
  show(meta: MetaState): void;
  hide(): void;
  get visible(): boolean;
}

/** 一组解锁项的静态描述（数据每次 show 时重新算）。 */
interface GroupSpec {
  kind: 'blueprint' | 'card';
  title: string;
}

const GROUPS: readonly GroupSpec[] = [
  { kind: 'blueprint', title: '蓝图' },
  { kind: 'card', title: '卡牌' },
];

/** 项的状态：已解锁 / 点数够 / 点数不够。 */
type EntryState = 'owned' | 'affordable' | 'locked';

function stateOf(entry: UnlockEntry): EntryState {
  if (entry.unlocked) return 'owned';
  return entry.affordable ? 'affordable' : 'locked';
}

function must<T extends Element>(root: ParentNode, selector: string): T {
  const found = root.querySelector<T>(selector);
  if (!found) throw new Error(`局外解锁界面缺少元素：${selector}`);
  return found;
}

function buildItem(entry: UnlockEntry, onUnlock: MetaViewHandlers['onUnlock']): HTMLLIElement {
  const state = stateOf(entry);

  const item = document.createElement('li');
  item.className = 'meta-item';
  item.dataset.id = entry.id;
  item.dataset.state = state;

  const name = document.createElement('span');
  name.className = 'meta-item-name';
  name.textContent = entry.name;

  const cost = document.createElement('span');
  cost.className = 'meta-item-cost';
  cost.textContent = `${entry.cost} 点`;

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'btn meta-unlock';
  button.textContent = state === 'owned' ? '已解锁' : '解锁';
  // 只有点数够且未解锁的项可点；disabled 已经能挡住点击，下面再守一次防误触
  button.disabled = state !== 'affordable';
  button.addEventListener('click', () => {
    if (state !== 'affordable') return;
    onUnlock(entry.kind, entry.id);
  });

  item.append(name, cost, button);
  return item;
}

export function createMetaView(root: HTMLElement, handlers: MetaViewHandlers): MetaView {
  const overlay = document.createElement('div');
  overlay.className = 'meta-view';
  overlay.hidden = true;
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', '局外解锁');

  const panel = document.createElement('div');
  panel.className = 'meta-panel';

  const head = document.createElement('header');
  head.className = 'meta-head';

  const title = document.createElement('h2');
  title.className = 'meta-title';
  title.textContent = '蓝图与卡牌';

  const points = document.createElement('span');
  points.className = 'meta-points';

  const closeButton = document.createElement('button');
  closeButton.type = 'button';
  closeButton.className = 'meta-close';
  closeButton.setAttribute('aria-label', '关闭');
  closeButton.textContent = '×';

  head.append(title, points, closeButton);
  panel.appendChild(head);

  /** 每个轨一组：section + 标题 + 列表；列表每次 show 时替换子节点。 */
  const lists = new Map<'blueprint' | 'card', { section: HTMLElement; list: HTMLElement }>();
  for (const group of GROUPS) {
    const section = document.createElement('section');
    section.className = 'meta-group';
    section.dataset.kind = group.kind;

    const groupTitle = document.createElement('h3');
    groupTitle.className = 'meta-group-title';
    groupTitle.textContent = group.title;

    const list = document.createElement('ul');
    list.className = 'meta-list';

    section.append(groupTitle, list);
    panel.appendChild(section);
    lists.set(group.kind, { section, list });
  }

  overlay.appendChild(panel);
  root.appendChild(overlay);

  // 提前取一遍，缺结构就立刻炸掉，而不是等到 show 才报错
  must<HTMLElement>(overlay, '.meta-title');
  must<HTMLElement>(overlay, '.meta-points');
  must<HTMLButtonElement>(overlay, '.meta-close');

  const onKeydown = (event: KeyboardEvent): void => {
    if (overlay.hidden) return;
    if (event.key !== 'Escape') return;
    event.preventDefault();
    handlers.onClose();
  };

  const detachKeys = (): void => {
    document.removeEventListener('keydown', onKeydown);
  };

  closeButton.addEventListener('click', () => {
    handlers.onClose();
  });

  const hide = (): void => {
    if (overlay.hidden) return;
    overlay.hidden = true;
    detachKeys();
  };

  return {
    show(meta) {
      points.textContent = `解锁点数 ${meta.points} · 已完成 ${meta.runs} 局 · 通过 ${meta.nodesCleared} 个节点`;

      const entries = unlockEntries(meta);
      for (const group of GROUPS) {
        const target = lists.get(group.kind);
        if (!target) continue;
        const items = entries.filter((entry) => entry.kind === group.kind);
        target.list.replaceChildren(...items.map((entry) => buildItem(entry, handlers.onUnlock)));
        // 该轨没有可解锁项时整组收起，避免留一个空标题
        target.section.hidden = items.length === 0;
      }

      overlay.hidden = false;
      // 先摘再挂，防止重复 show 时叠加监听
      detachKeys();
      document.addEventListener('keydown', onKeydown);
    },
    hide,
    get visible() {
      return !overlay.hidden;
    },
  };
}
