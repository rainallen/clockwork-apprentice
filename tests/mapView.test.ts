// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createMapView, type MapView, type MapViewHandlers, type MapViewInput } from '../src/ui/mapView';
import type { MapNode, NodeKind, RunMap } from '../src/run/types';

function makeNode(
  id: string,
  layer: number,
  kind: NodeKind,
  x: number,
  next: string[] = [],
): MapNode {
  return { id, layer, kind, x, next };
}

/**
 * 三层的样例地图：
 *   第 2 层：n-2-0（工匠）
 *   第 1 层：n-1-0（事件）、n-1-1（商店）
 *   第 0 层：n-0-0（战斗，起点）
 * next 边共 4 条。
 */
function makeMap(): RunMap {
  return {
    layers: [
      [makeNode('n-0-0', 0, 'battle', 0.5, ['n-1-0', 'n-1-1'])],
      [
        makeNode('n-1-0', 1, 'event', 0.25, ['n-2-0']),
        makeNode('n-1-1', 1, 'shop', 0.75, ['n-2-0']),
      ],
      [makeNode('n-2-0', 2, 'craftsman', 0.5, [])],
    ],
  };
}

function makeInput(overrides: Partial<MapViewInput> = {}): MapViewInput {
  return {
    map: makeMap(),
    availableIds: ['n-1-0'],
    clearedIds: ['n-0-0'],
    currentId: null,
    status: '第 2 / 3 层 · 金币 42',
    ...overrides,
  };
}

interface Harness {
  root: HTMLElement;
  onPick: ReturnType<typeof vi.fn<(nodeId: string) => void>>;
  onClose: ReturnType<typeof vi.fn<() => void>>;
  view: MapView;
  overlay: HTMLElement;
}

function setup(): Harness {
  const root = document.createElement('div');
  root.id = 'app';
  document.body.replaceChildren(root);

  const onPick = vi.fn<(nodeId: string) => void>();
  const onClose = vi.fn<() => void>();
  const handlers: MapViewHandlers = { onPick, onClose };
  const view = createMapView(root, handlers);

  return {
    root,
    onPick,
    onClose,
    view,
    overlay: root.querySelector<HTMLElement>('.map-view') as HTMLElement,
  };
}

function press(key: string): void {
  document.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
}

function nodeBy(overlay: HTMLElement, id: string): HTMLButtonElement {
  const found = overlay.querySelector<HTMLButtonElement>(`[data-node-id="${id}"]`);
  if (!found) throw new Error(`找不到节点 ${id}`);
  return found;
}

beforeEach(() => {
  document.body.replaceChildren();
});

describe('地图界面：初始状态', () => {
  it('初始不可见，覆盖层带 hidden 且挂在 root 里', () => {
    const { view, overlay, root } = setup();
    expect(view.visible).toBe(false);
    expect(overlay.hasAttribute('hidden')).toBe(true);
    expect(root.contains(overlay)).toBe(true);
    expect(overlay.className).toBe('map-view');
  });

  it('覆盖层具备对话框语义，关闭按钮有 aria-label', () => {
    const { overlay } = setup();
    expect(overlay.getAttribute('role')).toBe('dialog');
    expect(overlay.getAttribute('aria-modal')).toBe('true');
    expect(overlay.getAttribute('aria-label')).toBe('节点地图');
    expect(overlay.querySelector('.map-close')?.getAttribute('aria-label')).toBe('收起地图');
    expect(overlay.querySelector('.map-title')?.textContent).toBe('跑图');
  });
});

describe('地图界面：展示', () => {
  it('show 后层数与每层节点数与 map.layers 一致，可见', () => {
    const { view, overlay } = setup();
    view.show(makeInput());

    expect(view.visible).toBe(true);
    expect(overlay.hasAttribute('hidden')).toBe(false);
    expect(overlay.querySelectorAll('.map-layer')).toHaveLength(3);
    expect(overlay.querySelectorAll('.map-layer[data-layer="0"] .map-node')).toHaveLength(1);
    expect(overlay.querySelectorAll('.map-layer[data-layer="1"] .map-node')).toHaveLength(2);
    expect(overlay.querySelectorAll('.map-layer[data-layer="2"] .map-node')).toHaveLength(1);
  });

  it('第 0 层排在 DOM 最后（视觉上在最下面）', () => {
    const { view, overlay } = setup();
    view.show(makeInput());

    const layers = overlay.querySelectorAll<HTMLElement>('.map-layer');
    expect(layers[0]?.dataset.layer).toBe('2');
    expect(layers[1]?.dataset.layer).toBe('1');
    expect(layers[2]?.dataset.layer).toBe('0');
  });

  it('节点显示类型中文名与 data-kind', () => {
    const { view, overlay } = setup();
    view.show(makeInput());

    const battle = nodeBy(overlay, 'n-0-0');
    expect(battle.dataset.kind).toBe('battle');
    expect(battle.querySelector('.map-node-kind')?.textContent).toBe('战斗');
    expect(nodeBy(overlay, 'n-1-0').querySelector('.map-node-kind')?.textContent).toBe('事件');
    expect(nodeBy(overlay, 'n-1-1').querySelector('.map-node-kind')?.textContent).toBe('商店');
    expect(nodeBy(overlay, 'n-2-0').querySelector('.map-node-kind')?.textContent).toBe('工匠');
  });

  it('状态文字写入 .map-status', () => {
    const { view, overlay } = setup();
    view.show(makeInput({ status: '第 3 / 8 层 · 金币 42' }));
    expect(overlay.querySelector('.map-status')?.textContent).toBe('第 3 / 8 层 · 金币 42');
  });

  it('重复 show 覆盖上一次内容，键盘监听不叠加', () => {
    const { view, overlay, onPick, onClose } = setup();
    view.show(makeInput());
    view.show(
      makeInput({ map: { layers: [[makeNode('only', 0, 'battle', 0.5)]] }, availableIds: [] }),
    );

    expect(overlay.querySelectorAll('.map-layer')).toHaveLength(1);
    expect(overlay.querySelectorAll('.map-node')).toHaveLength(1);
    press('Escape');
    // 监听若叠加，这里会收到 2 次
    expect(onClose).toHaveBeenCalledTimes(1);
    press('1');
    expect(onPick).not.toHaveBeenCalled();
  });
});

describe('地图界面：data-state 四态', () => {
  it('available / cleared / current / locked 各归其位', () => {
    const { view, overlay } = setup();
    view.show(
      makeInput({
        availableIds: ['n-1-0'],
        clearedIds: ['n-0-0'],
        currentId: 'n-1-1',
      }),
    );

    expect(nodeBy(overlay, 'n-1-0').dataset.state).toBe('available');
    expect(nodeBy(overlay, 'n-0-0').dataset.state).toBe('cleared');
    expect(nodeBy(overlay, 'n-1-1').dataset.state).toBe('current');
    expect(nodeBy(overlay, 'n-2-0').dataset.state).toBe('locked');
  });

  it('只有 available 的节点可点，其余 disabled', () => {
    const { view, overlay } = setup();
    view.show(makeInput({ availableIds: ['n-1-0', 'n-1-1'], clearedIds: ['n-0-0'], currentId: null }));

    expect(nodeBy(overlay, 'n-1-0').disabled).toBe(false);
    expect(nodeBy(overlay, 'n-1-1').disabled).toBe(false);
    expect(nodeBy(overlay, 'n-0-0').disabled).toBe(true);
    expect(nodeBy(overlay, 'n-2-0').disabled).toBe(true);
  });

  it('可去优先于已完成/所在（同一 id 重复出现时）', () => {
    const { view, overlay } = setup();
    view.show(makeInput({ availableIds: ['n-0-0'], clearedIds: ['n-0-0'], currentId: 'n-0-0' }));
    expect(nodeBy(overlay, 'n-0-0').dataset.state).toBe('available');
  });
});

describe('地图界面：点击', () => {
  it('点 available 节点回传该 nodeId', () => {
    const { view, overlay, onPick } = setup();
    view.show(makeInput({ availableIds: ['n-1-0', 'n-1-1'] }));

    nodeBy(overlay, 'n-1-1').click();
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(onPick).toHaveBeenCalledWith('n-1-1');
  });

  it('点 locked / cleared / current 节点不触发 onPick', () => {
    const { view, overlay, onPick } = setup();
    view.show(makeInput({ availableIds: ['n-1-0'], clearedIds: ['n-0-0'], currentId: 'n-1-1' }));

    nodeBy(overlay, 'n-2-0').click();
    nodeBy(overlay, 'n-0-0').click();
    nodeBy(overlay, 'n-1-1').click();
    // 直接派发事件也不能漏过去
    nodeBy(overlay, 'n-2-0').dispatchEvent(new MouseEvent('click', { bubbles: true }));

    expect(onPick).not.toHaveBeenCalled();
  });

  it('点 .map-close 触发 onClose 一次', () => {
    const { view, overlay, onClose } = setup();
    view.show(makeInput());

    overlay.querySelector<HTMLButtonElement>('.map-close')?.click();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('地图界面：连线', () => {
  it('每个 next 恰好渲染一条 .map-edge', () => {
    const { view, overlay } = setup();
    view.show(makeInput());

    const totalNext = makeMap().layers.reduce(
      (sum, layer) => sum + layer.reduce((acc, node) => acc + node.next.length, 0),
      0,
    );
    expect(totalNext).toBe(4);
    expect(overlay.querySelectorAll('.map-edge')).toHaveLength(4);
    expect(overlay.querySelector('svg.map-edges')).not.toBeNull();
  });

  it('没有 next 的地图渲染 0 条边', () => {
    const { view, overlay } = setup();
    view.show(makeInput({ map: { layers: [[makeNode('only', 0, 'battle', 0.5)]] } }));
    expect(overlay.querySelectorAll('.map-edge')).toHaveLength(0);
  });
});

describe('地图界面：键盘', () => {
  it('数字键 1 选中 availableIds[0]', () => {
    const { view, onPick } = setup();
    view.show(makeInput({ availableIds: ['n-1-1', 'n-2-0'] }));

    press('1');
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(onPick).toHaveBeenCalledWith('n-1-1');

    press('2');
    expect(onPick).toHaveBeenCalledTimes(2);
    expect(onPick).toHaveBeenLastCalledWith('n-2-0');
  });

  it('超出可去数量的数字键不触发', () => {
    const { view, onPick } = setup();
    view.show(makeInput({ availableIds: ['n-1-0'] }));

    press('2');
    press('9');
    press('0');
    expect(onPick).not.toHaveBeenCalled();
  });

  it('Escape 触发 onClose 一次', () => {
    const { view, onClose } = setup();
    view.show(makeInput());

    press('Escape');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('还没 show 时按键盘什么都不发生', () => {
    const { view, onPick, onClose } = setup();
    press('1');
    press('Escape');
    expect(onPick).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();

    // show 之后才生效
    view.show(makeInput());
    press('1');
    expect(onPick).toHaveBeenCalledWith('n-1-0');
  });
});

describe('地图界面：隐藏', () => {
  it('hide 后不可见，再按数字键不再触发 onPick', () => {
    const { view, overlay, onPick } = setup();
    view.show(makeInput());
    view.hide();

    expect(view.visible).toBe(false);
    expect(overlay.hasAttribute('hidden')).toBe(true);
    press('1');
    expect(onPick).not.toHaveBeenCalled();
  });

  it('hide 后按 Escape 不再触发 onClose', () => {
    const { view, onClose } = setup();
    view.show(makeInput());
    view.hide();

    press('Escape');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('重新 show 后键盘重新生效', () => {
    const { view, onPick } = setup();
    view.show(makeInput({ availableIds: ['n-1-0'] }));
    view.hide();
    view.show(makeInput({ availableIds: ['n-1-0'] }));

    press('1');
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(onPick).toHaveBeenCalledWith('n-1-0');
  });
});
