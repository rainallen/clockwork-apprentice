// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CARDS } from '../src/battle/blueprints';
import { createMeta, unlockCost, unlockEntries, type MetaState } from '../src/meta/unlocks';
import { rewardPool } from '../src/meta/progression';
import { createMetaView, type MetaView, type MetaViewHandlers } from '../src/ui/metaView';

/** 给 meta 塞点数与进度，方便测「够 / 不够」与文案。 */
function withPoints(points: number): MetaState {
  return { ...createMeta(), points };
}

function setup(): {
  root: HTMLElement;
  view: MetaView;
  onUnlock: ReturnType<typeof vi.fn<MetaViewHandlers['onUnlock']>>;
  onClose: ReturnType<typeof vi.fn<() => void>>;
} {
  const root = document.createElement('div');
  document.body.append(root);
  const onUnlock = vi.fn<MetaViewHandlers['onUnlock']>();
  const onClose = vi.fn<() => void>();
  const view = createMetaView(root, { onUnlock, onClose });
  return { root, view, onUnlock, onClose };
}

/** 某个 track 在 DOM 里渲染出的项数。 */
function groupItems(root: HTMLElement, kind: 'blueprint' | 'card'): HTMLLIElement[] {
  return Array.from(
    root.querySelectorAll<HTMLLIElement>(`.meta-group[data-kind="${kind}"] .meta-item`),
  );
}

function itemOf(root: HTMLElement, id: string): HTMLLIElement {
  const item = root.querySelector<HTMLLIElement>(`.meta-item[data-id="${id}"]`);
  if (!item) throw new Error(`没有渲染出解锁项：${id}`);
  return item;
}

function unlockButtonOf(item: HTMLLIElement): HTMLButtonElement {
  const button = item.querySelector<HTMLButtonElement>('.meta-unlock');
  if (!button) throw new Error('解锁项缺少按钮');
  return button;
}

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('局外解锁界面', () => {
  it('初始隐藏：visible 为 false 且带 hidden 属性', () => {
    const { root, view } = setup();
    expect(view.visible).toBe(false);
    expect(root.querySelector<HTMLElement>('.meta-view')?.hidden).toBe(true);
    expect(root.querySelector<HTMLElement>('.meta-view')?.getAttribute('role')).toBe('dialog');
  });

  it('show 后两条轨各自渲染 unlockEntries 对应项数，点数文案含进度', () => {
    const { root, view } = setup();
    const meta: MetaState = { ...withPoints(120), runs: 3, nodesCleared: 21 };
    view.show(meta);

    expect(view.visible).toBe(true);
    expect(root.querySelector<HTMLElement>('.meta-view')?.hidden).toBe(false);

    const entries = unlockEntries(meta);
    expect(groupItems(root, 'blueprint')).toHaveLength(
      entries.filter((entry) => entry.kind === 'blueprint').length,
    );
    expect(groupItems(root, 'card')).toHaveLength(
      entries.filter((entry) => entry.kind === 'card').length,
    );
    // 卡牌轨渲染的是 CARDS 里的全部卡
    expect(groupItems(root, 'card')).toHaveLength(Object.keys(CARDS).length);

    const pointsText = root.querySelector('.meta-points')?.textContent ?? '';
    expect(pointsText).toContain('120');
    expect(pointsText).toContain('3');
    expect(pointsText).toContain('21');

    expect(root.querySelector('.meta-title')?.textContent).toBe('蓝图与卡牌');
  });

  it('已解锁项：data-state=owned、按钮 disabled、文案「已解锁」', () => {
    const { root, view } = setup();
    const cardId = Object.keys(CARDS)[0];
    if (!cardId) throw new Error('卡表为空，无法测试');
    view.show({ ...withPoints(999), unlockedCards: [cardId] });

    const item = itemOf(root, cardId);
    expect(item.dataset.state).toBe('owned');
    const button = unlockButtonOf(item);
    expect(button.disabled).toBe(true);
    expect(button.textContent).toBe('已解锁');
  });

  it('点数够的未解锁项：data-state=affordable、按钮可点、点击回传 (kind, id)', () => {
    const { root, view, onUnlock } = setup();
    // 挑一张不在默认卡池里的牌（随蓝图来的牌天然 owned，测不了 affordable）
    const inPool = new Set(rewardPool(withPoints(0)));
    const cardId = Object.keys(CARDS).find((id) => !inPool.has(id));
    if (!cardId) throw new Error('默认卡池已包含全部卡牌，无法测试 affordable');
    view.show(withPoints(unlockCost('card')));

    const item = itemOf(root, cardId);
    expect(item.dataset.state).toBe('affordable');
    const button = unlockButtonOf(item);
    expect(button.disabled).toBe(false);
    expect(button.textContent).toBe('解锁');

    button.click();
    expect(onUnlock).toHaveBeenCalledTimes(1);
    expect(onUnlock).toHaveBeenCalledWith('card', cardId);
  });

  it('点数不够项：data-state=locked、按钮 disabled、点击不触发 onUnlock', () => {
    const { root, view, onUnlock } = setup();
    const meta = withPoints(0);
    view.show(meta);

    const entry = unlockEntries(meta).find((item) => item.kind === 'blueprint');
    if (!entry) throw new Error('没有可解锁蓝图，无法测试');
    const item = itemOf(root, entry.id);
    expect(item.dataset.state).toBe('locked');
    const button = unlockButtonOf(item);
    expect(button.disabled).toBe(true);
    button.click();
    expect(onUnlock).not.toHaveBeenCalled();
  });

  it('有足够点数时蓝图项也是 affordable，且回传 blueprint', () => {
    const { root, view, onUnlock } = setup();
    const meta = withPoints(unlockCost('blueprint'));
    view.show(meta);

    const entry = unlockEntries(meta).find((item) => item.kind === 'blueprint');
    if (!entry) throw new Error('没有可解锁蓝图，无法测试');
    const button = unlockButtonOf(itemOf(root, entry.id));
    expect(button.disabled).toBe(false);
    button.click();
    expect(onUnlock).toHaveBeenCalledWith('blueprint', entry.id);
  });

  it('关闭按钮与 Escape 各触发一次 onClose；hide 后 Escape 不再触发', () => {
    const { root, view, onClose } = setup();
    view.show(withPoints(0));

    root.querySelector<HTMLButtonElement>('.meta-close')?.click();
    expect(onClose).toHaveBeenCalledTimes(1);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(onClose).toHaveBeenCalledTimes(2);

    view.hide();
    expect(view.visible).toBe(false);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('反复 show 不叠加监听，也不残留上一轮条目', () => {
    const { root, view, onClose } = setup();
    const first = withPoints(999);
    const second: MetaState = { ...withPoints(0), runs: 7, nodesCleared: 42 };

    view.show(first);
    const firstCount = groupItems(root, 'card').length;
    view.show(first);
    view.show(second);

    // 每次 show 都重建列表，条目数等于当前 meta 算出来的数，不会翻倍
    expect(groupItems(root, 'card')).toHaveLength(Object.keys(CARDS).length);
    expect(groupItems(root, 'card').length).toBe(firstCount);
    expect(root.querySelectorAll('.meta-view')).toHaveLength(1);

    // 两次 show 之后 Escape 只触发一次 onClose（说明监听没有重复挂）
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('组的条目不重复、按 track 归组', () => {
    const { root, view } = setup();
    view.show(withPoints(0));

    for (const kind of ['blueprint', 'card'] as const) {
      const ids = groupItems(root, kind).map((item) => item.dataset.id);
      expect(new Set(ids).size).toBe(ids.length);
      const entries = unlockEntries(withPoints(0)).filter((entry) => entry.kind === kind);
      expect(ids).toEqual(entries.map((entry) => entry.id));
    }
  });
});
