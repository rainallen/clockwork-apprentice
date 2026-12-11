import { CARDS } from '../battle/blueprints';
import { settleParty } from '../battle/battleState';
import { cardDesc, cardLabel } from '../core/cards';
import { pickTerrainFor } from '../battle/terrain';
import { drawEvent } from '../run/events';
import {
  activeParty,
  applyEffects,
  availableNodes,
  completeNode,
  createRun,
  enterNode,
  isRunFinished,
  markDowned,
  memberOf,
  reviveAll,
  rollRewardCards,
} from '../run/runState';
import { buyCardEffect, buyRepairEffects, createShopOffer, type ShopOffer } from '../run/shop';
import type { RunMember, RunState } from '../run/types';
import { createMapView, type MapView } from '../ui/mapView';
import { createNodePanel, type NodePanel } from '../ui/nodePanel';
import type { Game, GameOptions } from './game';
import { clearRun, loadRun, saveRun } from './runStorage';
import { loadMeta, saveMeta } from '../meta/metaStorage';
import { filterPartyByUnlocks, settleRun } from '../meta/progression';
import { createMetaView } from '../ui/metaView';
import { tryUnlock } from '../meta/unlocks';

/** 奖励牌默认加给主角（「加到哪个单位」留到 M4 做装配时再选）。 */
const REWARD_UNIT = 'u-apprentice';

/**
 * 跑图与战斗之间的接线层：
 * 地图选点 → 进节点 → 战斗 / 事件 / 商店 / 工匠 → 结算 → 回地图。
 * 它持有 RunState 与两个覆盖层；Game 只负责战斗，靠 onBattleEnd 回传胜负。
 */
export interface RunFlow {
  gameOptions(): GameOptions;
  attach(game: Game): void;
  start(): void;
}

export function createRunFlow(root: HTMLElement): RunFlow {
  let run: RunState = loadRun() ?? createRun();
  let game: Game | null = null;
  let battleParty: RunMember[] = [];
  /** 局外进度：解锁点数与已解锁内容（跨局保留）。 */
  let meta = loadMeta();
  /** 这一局是否已经结算过点数（避免同一局重复给）。 */
  let runSettled = false;
  /** 一条要带到下一个面板上的提示（战损、修补等），显示一次就清空。 */
  let pendingNote: string | null = null;

  /** 面板按钮的语义按当前流程切换；每次 show 前赋值。 */
  let onValue: ((value: string) => void) | null = null;
  let onContinue: (() => void) | null = null;

  const panel: NodePanel = createNodePanel(root, {
    onChoose: (value) => {
      if (value === 'ok') {
        const next = onContinue;
        onContinue = null;
        onValue = null;
        next?.();
        return;
      }
      onValue?.(value);
    },
    onClose: () => {
      onValue = null;
      onContinue = null;
    },
  });

  const mapView: MapView = createMapView(root, {
    onPick: (nodeId) => enterChosenNode(nodeId),
    onClose: () => mapView.hide(),
  });

  const metaView = createMetaView(root, {
    onUnlock: (kind, id) => {
      const result = tryUnlock(meta, kind, id);
      if (!result.ok) return;
      meta = result.meta;
      saveMeta(meta);
      metaView.show(meta);
      // 解锁了蓝图也不必立刻改当前队伍：下一局开新局时按解锁过滤
    },
    onClose: () => metaView.hide(),
  });

  // 局外解锁的入口：固定左下角的小按钮（不占战斗界面）
  const metaButton = document.createElement('button');
  metaButton.type = 'button';
  metaButton.className = 'btn meta-entry';
  metaButton.textContent = '解锁';
  metaButton.addEventListener('click', () => {
    metaView.show(meta);
  });
  root.appendChild(metaButton);

  function save(): void {
    saveRun(run);
  }

  function showMap(): void {
    game?.playMusic('map');
    panel.hide();
    const downed = run.party.filter((member) => member.downed === true).length;
    const noteSuffix = pendingNote ? ` · ${pendingNote}` : '';
    pendingNote = null;
    mapView.show({
      map: run.map,
      availableIds: availableNodes(run).map((node) => node.id),
      clearedIds: run.clearedNodeIds,
      currentId: run.currentNodeId,
      status: `第 ${Math.min(run.layer + 1, run.map.layers.length)} / ${run.map.layers.length} 层 · 金币 ${run.gold}${
        downed > 0 ? ` · 缺席 ${downed} 台` : ''
      } · 已过 ${run.clearedNodeIds.length} 个节点${noteSuffix}`,
    });
  }

  /** 一条只读的结算提示，"继续" 后走下一步。 */
  function showMessage(title: string, text: string, next: () => void): void {
    mapView.hide();
    onValue = null;
    onContinue = next;
    panel.show({ title, text, actions: [{ value: 'ok', label: '继续' }] });
  }

  function member(): RunMember {
    return memberOf(run, REWARD_UNIT) ?? run.party[0] ?? { unitId: REWARD_UNIT, blueprint: 'apprentice', deck: [], hp: 1, maxHp: 1 };
  }

  function enterChosenNode(nodeId: string): void {
    const node = run.map.layers.flat().find((candidate) => candidate.id === nodeId);
    if (!node) return;
    if (!enterNode(run, nodeId)) return;
    save();
    mapView.hide();

    switch (node.kind) {
      case 'battle':
        startBattle();
        return;
      case 'elite':
        startBattle();
        return;
      case 'event':
        startEvent();
        return;
      case 'shop':
        startShop();
        return;
      case 'craftsman':
        startCraftsman();
        return;
      default:
        finishNode();
    }
  }

  // ---- 战斗 ----

  function startBattle(): void {
    // 缺席的僚机不上场；剩下的人按试玩要求开打前回满血
    const ready = activeParty(run);
    const roster = ready.length > 0 ? ready : run.party;
    battleParty = roster.map((entry) => ({
      ...entry,
      hp: entry.maxHp,
      deck: entry.deck.map((card) => ({ ...card })),
    }));

    const node = run.currentNodeId
      ? run.map.layers.flat().find((candidate) => candidate.id === run.currentNodeId)
      : undefined;
    const boss = isBossNode();
    const elite = node?.kind === 'elite';
    // 精英固定堆料场（推撞拆箱的主场），其余按节点与种子挑；终点恒竞技场
    const templateId = elite
      ? 'scrap-yard'
      : pickTerrainFor({
          nodeKind: node?.kind ?? 'battle',
          layer: node?.layer ?? 0,
          layerCount: run.map.layers.length,
          nodeId: node?.id ?? `n-${run.rngTick}`,
          seed: run.seed,
        }).id;

    game?.restartBattle({
      ...flow.gameOptions(),
      terrainId: templateId,
      tier: boss ? 'boss' : elite ? 'elite' : 'normal',
    });
    game?.playMusic(boss ? 'boss' : 'battle');
  }

  /** 最后一层的战斗节点就是 BOSS 战（M4 会换成真正的 BOSS 单位）。 */
  function isBossNode(): boolean {
    const node = run.currentNodeId
      ? run.map.layers.flat().find((candidate) => candidate.id === run.currentNodeId)
      : undefined;
    if (!node) return false;
    return node.layer === run.map.layers.length - 1;
  }

  /** 结算当前这一局的局外点数（同一局只给一次）。 */
  function settleCurrentRun(victory: boolean): number {
    if (runSettled) return 0;
    runSettled = true;
    const outcome = settleRun(meta, run, victory);
    meta = outcome.meta;
    saveMeta(meta);
    return outcome.pointsGained;
  }

  /** 新开一局：按已解锁蓝图过滤队伍，并重置“已结算”标记。 */
  function newRun(): RunState {
    const fresh = createRun();
    filterPartyByUnlocks(fresh, meta);
    runSettled = false;
    return fresh;
  }

  function onBattleEnd(result: 'victory' | 'defeat'): void {
    if (!game) return;
    const settled = settleParty(game.currentBattle());
    run.party = run.party.map((entry) => {
      const after = settled.find((candidate) => candidate.unitId === entry.unitId);
      return after ? { ...entry, deck: after.deck } : entry;
    });

    if (result === 'defeat') {
      // 整局失败也要结算局外点数（连败也得有进展）
      settleCurrentRun(false);
      clearRun();
      run = newRun();
      showMessage('整局失败', '钟表学徒倒下了。这一局到此为止——局外解锁留到 M4。', () => showMap());
      return;
    }

    // 战损：这一战被打倒的人缺席到下一个工匠节点；其余人回满血（M3 的试玩要求）
    const downed = settled.filter((after) => after.hp <= 0).map((after) => after.unitId);
    markDowned(run, downed);
    for (const member of run.party) {
      if (member.downed !== true) member.hp = member.maxHp;
    }
    save();

    if (downed.length > 0) {
      const names = downed
        .map((unitId) => run.party.find((member) => member.unitId === unitId)?.unitId ?? unitId)
        .join('、');
      // 只在有战损时提示，避免每场都弹
      pendingNote = `战损：${names} 缺席，到下一个工匠节点才能修好。`;
    }

    // 战斗给金币：不然商店与修补永远买不起（试玩反馈里的第一条）
    run.rngTick += 1;
    const goldReward = 18 + ((run.seed + run.rngTick * 13) % 13);
    applyEffects(run, [{ kind: 'gold', amount: goldReward }]);
    save();
    offerReward(goldReward);
  }

  function offerReward(goldReward: number): void {
    const cards = rollRewardCards(run, 3);
    if (cards.length === 0) {
      finishNode();
      return;
    }

    const actions = cards.map((card, index) => {
      const def = CARDS[card.id];
      return {
        value: String(index),
        label: def ? cardLabel(def, card.level) : card.id,
        hint: def ? cardDesc(def, card.level) : '',
      };
    });
    actions.push({ value: 'skip', label: '不要这张', hint: '空手继续' });

    onValue = (value) => {
      if (value === 'skip') {
        finishNode();
        return;
      }
      const card = cards[Number(value)];
      if (!card) {
        finishNode();
        return;
      }
      const outcomes = applyEffects(run, [{ kind: 'addCard', unitId: REWARD_UNIT, card }]);
      save();
      const ok = outcomes.every((outcome) => outcome.ok);
      showMessage(ok ? '收下了' : '没能收下', outcomes.map((outcome) => outcome.log).join('\n'), () => finishNode());
    };

    // 面板关闭时当作跳过奖励，避免卡在「已赢但没结算」
    onContinue = null;
    const note = pendingNote;
    pendingNote = null;
    panel.show({
      title: `选一张战利品 · 金币 +${goldReward}`,
      text: `${note ?? ''}这张牌加进钟表学徒的牌库，本局有效。金币可以拿去商店买牌或修补。`,
      actions,
      closeLabel: '不要了',
      variant: 'reward',
    });
  }

  // ---- 事件 ----

  function startEvent(): void {
    run.rngTick += 1;
    const event = drawEvent(run.seed, run.rngTick);
    save();

    onValue = (value) => {
      const choice = event.choices[Number(value)];
      if (!choice) {
        finishNode();
        return;
      }
      const outcomes = applyEffects(run, choice.effects);
      save();
      showMessage(event.title, outcomes.map((outcome) => outcome.log).join('\n') || '什么也没发生', () => finishNode());
    };

    panel.show({
      title: event.title,
      text: event.text,
      actions: event.choices.map((choice, index) => ({ value: String(index), label: choice.label })),
    });
  }

  // ---- 商店 ----

  function startShop(): void {
    run.rngTick += 1;
    renderShop(createShopOffer(run.seed, run.rngTick));
    save();
  }

  function renderShop(offer: ShopOffer): void {
    const actions = offer.items.map((item, index) => {
      const def = CARDS[item.card];
      const affordable = run.gold >= item.price;
      return {
        value: `buy-${index}`,
        label: `${def ? cardLabel(def, item.level) : item.card} · ${item.price} 金`,
        hint: affordable ? (def ? cardDesc(def, item.level) : '') : `金币不足（现有 ${run.gold}）`,
        disabled: !affordable,
      };
    });
    actions.push({
      value: 'repair',
      label: `修补全队 · ${offer.repair.price} 金`,
      hint: `每个成员回复 ${offer.repair.heal} 点生命`,
      disabled: run.gold < offer.repair.price,
    });

    onValue = (value) => {
      if (value === 'repair') {
        applyEffects(run, [
          { kind: 'gold', amount: -offer.repair.price },
          ...buyRepairEffects(run.party.map((entry) => entry.unitId), offer.repair.heal),
        ]);
        save();
        renderShop(offer);
        return;
      }
      const item = offer.items[Number(value.replace('buy-', ''))];
      if (!item) {
        renderShop(offer);
        return;
      }
      applyEffects(run, buyCardEffect(REWARD_UNIT, item));
      save();
      renderShop(offer);
    };
    onContinue = () => finishNode();

    panel.show({
      title: `商店 · 金币 ${run.gold}`,
      text: '买牌或修整队伍；买完可以继续挑。',
      actions,
      closeLabel: '离开商店',
      variant: 'shop',
    });
  }

  // ---- 工匠 ----

  function startCraftsman(): void {
    const owner = member();
    const unique = new Map<string, number>();
    for (const card of owner.deck) {
      if (card.level !== 1) continue;
      unique.set(card.id, (unique.get(card.id) ?? 0) + 1);
    }

    const actions = [...unique.entries()].slice(0, 6).map(([cardId, count]) => {
      const def = CARDS[cardId];
      return {
        value: cardId,
        label: `${def ? def.name : cardId} ×${count}`,
        hint: def ? `升级后：${def.upgradedDesc ?? def.desc}` : '',
      };
    });
    actions.push({ value: 'skip', label: '暂时不升级', hint: '免费升级，下次再来就没了' });

    onValue = (value) => {
      if (value === 'skip') {
        finishNode();
        return;
      }
      const card = owner.deck.find((candidate) => candidate.id === value && candidate.level === 1);
      if (!card) {
        finishNode();
        return;
      }
      const outcomes = applyEffects(run, [{ kind: 'upgradeCard', unitId: owner.unitId, card }]);
      save();
      showMessage('工匠', outcomes.map((outcome) => outcome.log).join('\n'), () => finishNode());
    };

    panel.show({
      title: '工匠 · 免费升级一张牌',
      text: '挑一张牌升到二级（伤害/治疗 +50%）。',
      actions,
      variant: 'craftsman',
    });
  }

  // ---- 收尾 ----

  function finishNode(): void {
    const finished = run.currentNodeId ? run.map.layers.flat().find((node) => node.id === run.currentNodeId) : undefined;
    // 工匠节点：把缺席的僚机全部修好（M4 战损的唯一恢复点）
    if (finished?.kind === 'craftsman') {
      const sleeping = run.party.filter((member) => member.downed === true);
      reviveAll(run);
      if (sleeping.length > 0) pendingNote = `工匠修好了 ${sleeping.length} 台僚机，全员归队。`;
    }

    completeNode(run);
    save();
    if (isRunFinished(run)) {
      const gained = settleCurrentRun(true);
      showMessage(
        '这一局跑完了',
        `你走完了整张地图（${run.clearedNodeIds.length} 个节点），拿到 ${gained} 点解锁点数。M5 会把终点换成正式通关结算。`,
        () => {
          clearRun();
          run = newRun();
          save();
          showMap();
        },
      );
      return;
    }
    showMap();
  }

  const flow: RunFlow = {
    gameOptions() {
      return {
        party: battleParty.length > 0 ? battleParty : run.party,
        seed: run.seed + run.rngTick,
        boss: isBossNode(),
        onBattleEnd: (result) => onBattleEnd(result),
      };
    },
    attach(instance) {
      game = instance;
    },
    start() {
      // 读进来的旧跑图存档也要按当前解锁过滤（蓝图被锁时不该出现在队伍里）
      filterPartyByUnlocks(run, meta);
      const node = run.currentNodeId
        ? run.map.layers.flat().find((candidate) => candidate.id === run.currentNodeId)
        : undefined;
      if (node && node.kind === 'battle') {
        // 刷新在战斗节点里：重开这一场（战斗内进度另有战斗存档兜底）
        startBattle();
        return;
      }
      if (node) {
        // 事件/商店/工匠没做完就刷新：直接算完成，别把玩家卡在节点里
        completeNode(run);
        save();
      }
      showMap();
    },
  };

  return flow;
}
