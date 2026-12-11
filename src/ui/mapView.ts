/**
 * 跑图地图界面（M3）。
 *
 * 只负责 DOM 结构与类名；样式由 styles.css 统一提供（组件不注入 <style>）。
 * 展示数据由调用方从 RunState 拼好，组件不查地图生成器、不判断规则。
 */

import type { MapNode, NodeKind, RunMap } from '../run/types';

/** 地图上要展示的一屏数据。 */
export interface MapViewInput {
  map: RunMap;
  /** 现在能去的节点 id。 */
  availableIds: readonly string[];
  /** 已完成的节点 id。 */
  clearedIds: readonly string[];
  /** 当前所在节点（可空）。 */
  currentId: string | null;
  /** 标题右侧的进度文字，例如「第 3 / 8 层 · 金币 42」。 */
  status: string;
}

export interface MapViewHandlers {
  onPick(nodeId: string): void;
  /** 点「收起地图」（回战斗继续打，不丢进度）。 */
  onClose(): void;
}

export interface MapView {
  show(input: MapViewInput): void;
  hide(): void;
  get visible(): boolean;
}

/** 节点类型的中文名；UI 上只显示这个，不透出内部 kind。 */
const KIND_LABELS: Record<NodeKind, string> = {
  battle: '战斗',
  event: '事件',
  shop: '商店',
  craftsman: '工匠',
};

/** 外层结构与固定文案；可变内容（节点/连线/状态）全部用 DOM API 写入。 */
const OVERLAY_TEMPLATE = `
  <div class="map-panel">
    <header class="map-head">
      <h2 class="map-title">跑图</h2>
      <span class="map-status"></span>
      <button type="button" class="map-close" aria-label="收起地图">×</button>
    </header>
    <div class="map-layers">
      <svg class="map-edges" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"></svg>
    </div>
    <p class="map-hint">选一个节点前进</p>
  </div>
`;

/** 节点四态：可去 / 已完成 / 所在 / 不可达。 */
type NodeState = 'available' | 'cleared' | 'current' | 'locked';

/** 连线坐标用的归一化点（0..100），只求大致形状，不追求对齐。 */
interface Point {
  x: number;
  y: number;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

/** 连线左右留白，避免线贴到容器边缘。 */
const EDGE_X_MIN = 6;
const EDGE_X_SPAN = 88;

function must<T extends Element>(root: ParentNode, selector: string): T {
  const found = root.querySelector<T>(selector);
  if (!found) throw new Error(`地图界面缺少元素：${selector}`);
  return found;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0.5;
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** 节点在 SVG 里的坐标：SVG 的 y 轴朝下，所以第 0 层画在最下面。 */
function pointFor(node: MapNode, layerCount: number): Point {
  const safeLayerCount = Math.max(1, layerCount);
  const y = 100 - ((node.layer + 0.5) / safeLayerCount) * 100;
  const x = EDGE_X_MIN + clamp01(node.x) * EDGE_X_SPAN;
  return { x: round2(x), y: round2(y) };
}

export function createMapView(root: HTMLElement, handlers: MapViewHandlers): MapView {
  const overlay = document.createElement('div');
  overlay.className = 'map-view';
  overlay.hidden = true;
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', '节点地图');
  overlay.innerHTML = OVERLAY_TEMPLATE;
  root.appendChild(overlay);

  const status = must<HTMLElement>(overlay, '.map-status');
  const layersBox = must<HTMLElement>(overlay, '.map-layers');
  const edgesBox = must<SVGSVGElement>(overlay, '.map-edges');
  const closeButton = must<HTMLButtonElement>(overlay, '.map-close');

  closeButton.addEventListener('click', () => handlers.onClose());

  /** 当前这一屏的可去节点（键盘序号用）；隐藏后清空，避免按到上一屏。 */
  let availableIds: readonly string[] = [];

  const onKeydown = (event: KeyboardEvent): void => {
    if (overlay.hidden) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      // 收起地图只是回战斗，不丢进度
      handlers.onClose();
      return;
    }
    const digit = Number.parseInt(event.key, 10);
    if (!Number.isInteger(digit) || digit < 1 || digit > 9) return;
    const nodeId = availableIds[digit - 1];
    if (nodeId === undefined) return;
    event.preventDefault();
    handlers.onPick(nodeId);
  };

  // 只在自己可见时挂全局键盘监听，隐藏时立刻摘掉，避免泄漏
  const attachKeys = (): void => {
    document.addEventListener('keydown', onKeydown);
  };
  const detachKeys = (): void => {
    document.removeEventListener('keydown', onKeydown);
  };

  const buildNode = (node: MapNode, state: NodeState): HTMLButtonElement => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'map-node';
    button.dataset.kind = node.kind;
    button.dataset.nodeId = node.id;
    button.dataset.state = state;
    // 只有可去的节点能点，其余置灰（含当前所在节点）
    button.disabled = state !== 'available';

    const kindLabel = document.createElement('span');
    kindLabel.className = 'map-node-kind';
    kindLabel.textContent = KIND_LABELS[node.kind];
    button.appendChild(kindLabel);

    if (state === 'available') {
      button.addEventListener('click', () => handlers.onPick(node.id));
    }
    return button;
  };

  const hide = (): void => {
    if (overlay.hidden) return;
    overlay.hidden = true;
    availableIds = [];
    detachKeys();
  };

  return {
    show(input) {
      status.textContent = input.status;
      availableIds = input.availableIds.slice();

      const available = new Set(input.availableIds);
      const cleared = new Set(input.clearedIds);
      const layers = input.map.layers;
      const layerCount = layers.length;

      // 优先级：可去 > 已完成 > 所在 > 不可达（同一个 id 重复出现时按这个顺序取）
      const resolveState = (node: MapNode): NodeState => {
        if (available.has(node.id)) return 'available';
        if (cleared.has(node.id)) return 'cleared';
        if (node.id === input.currentId) return 'current';
        return 'locked';
      };

      // 连线坐标按节点顺序粗略算，不做真正的布局测量
      const points = new Map<string, Point>();
      for (const layer of layers) {
        for (const node of layer) {
          points.set(node.id, pointFor(node, layerCount));
        }
      }

      const edges: SVGLineElement[] = [];
      for (const layer of layers) {
        for (const node of layer) {
          const from = points.get(node.id);
          for (const targetId of node.next) {
            // 数据坏掉（next 指向不存在的节点）时退化成零长线，保证每条 next 仍有一条边
            const to = points.get(targetId) ?? from;
            if (!from || !to) continue;
            const line = document.createElementNS(SVG_NS, 'line');
            line.setAttribute('class', 'map-edge');
            line.setAttribute('x1', String(from.x));
            line.setAttribute('y1', String(from.y));
            line.setAttribute('x2', String(to.x));
            line.setAttribute('y2', String(to.y));
            line.dataset.from = node.id;
            line.dataset.to = targetId;
            edges.push(line);
          }
        }
      }
      edgesBox.replaceChildren(...edges);

      // DOM 里第 0 层放最后（视觉上在最下面，越往上爬层号越大）
      const sections: HTMLElement[] = [];
      for (let index = layerCount - 1; index >= 0; index -= 1) {
        const nodes = layers[index];
        if (!nodes) continue;
        const section = document.createElement('section');
        section.className = 'map-layer';
        section.dataset.layer = String(index);
        section.append(...nodes.map((node) => buildNode(node, resolveState(node))));
        sections.push(section);
      }
      layersBox.replaceChildren(edgesBox, ...sections);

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
