/**
 * M3 随机事件内容模块（设计文档 Q17：首发 8-12 个，贵精不贵多）。
 *
 * 职责边界：本文件只产出**内容**（事件文本 + 选项 → `RunEffect[]`），
 * 一局跑图的状态、结算与存档由 run/runState.ts 统一处理；
 * 因此这里不 import 状态模块，也不碰任何可变状态。
 *
 * 抽事件必须可复现：只走 seed + tick 派生的 createRng（mulberry32），
 * 同参数永远同结果，存档回放才不会漂。
 *
 * 选项文案里的占位符策略（与 formatChoices 严格一致）：
 * - `{gold}` / `{heal}` / `{damage}`：该选项里同类效果的**绝对值合计**，
 *   方向（获得/花费、受到/回复）写在文案里，不塞符号；
 * - `{unit}`：该选项第一个带 unitId 的效果指向的成员显示名，按 blueprint 取名，
 *   队伍里找不到（或 members 为空）时回落为「同伴」；
 * - 没有对应效果时替换成**空串**（内容里不允许出现这种组合，测试会兜底）；
 * - 未知占位符原样保留——那是内容写错了。
 */

import { cardInstance, type CardId } from '../core/cards';
import { BLUEPRINTS, CARDS } from '../battle/blueprints';
import { createRng } from '../battle/deck';
import type { RunEffect, RunMember } from './types';

/** 三个合法单位 id（M3 队伍固定三人）。 */
type UnitId = 'u-apprentice' | 'u-gearling' | 'u-sentry';

/** 主角 id：治疗/伤害默认指向他，最稳妥（队友可能不在队里）。 */
const APPRENTICE: UnitId = 'u-apprentice';

/** 取牌的显示名。事件文案直接引用卡名，避免名字改了两边不一致。 */
function cardName(id: CardId, level: 1 | 2 = 1): string {
  const def = CARDS[id];
  // 卡表是静态内容，写错 id 必须立刻炸，而不是等到对局里悄悄给张空气牌。
  if (def === undefined) throw new Error(`事件引用了不存在的卡牌：${id}`);
  return level === 2 ? `${def.name}+` : def.name;
}

const gold = (amount: number): RunEffect => ({ kind: 'gold', amount });
const heal = (unitId: UnitId, amount: number): RunEffect => ({ kind: 'heal', unitId, amount });
const damage = (unitId: UnitId, amount: number): RunEffect => ({ kind: 'damage', unitId, amount });
const addCard = (unitId: UnitId, id: CardId): RunEffect => ({
  kind: 'addCard',
  unitId,
  card: cardInstance(id),
});
const removeCard = (unitId: UnitId, id: CardId): RunEffect => ({
  kind: 'removeCard',
  unitId,
  card: cardInstance(id),
});
const upgradeCard = (unitId: UnitId, id: CardId): RunEffect => ({
  kind: 'upgradeCard',
  unitId,
  card: cardInstance(id),
});

/** 事件的选项：一句按钮文案 + 结算效果，二选一或三选一的真取舍。 */
export interface EventChoice {
  /** 按钮文案，例如「拆下齿轮（获得 20 金币）」 */
  label: string;
  /** 选了之后要结算的效果。 */
  effects: RunEffect[];
}

export interface RunEvent {
  id: string;
  title: string;
  /** 正文，2-4 句，第二人称。 */
  text: string;
  choices: EventChoice[];
}

/**
 * 全部事件（10 个，蒸汽朋克：锈蚀、锅炉、发条造物、钟表匠学徒）。
 *
 * 数值骨架克制：金币 ±10~50、治疗 5~12、伤害 3~8——
 * 事件该改变走向，不该一刀删档（Q22「中数字」）。
 */
export const EVENTS: RunEvent[] = [
  {
    id: 'leaky-boiler',
    title: '漏汽的锅炉',
    text: '走廊尽头的锅炉裂了道口子，白汽嘶嘶地往你脸上扑。蒸汽里带着铁锈味，烫得你退后半步。修好它能省下路上的麻烦，可那层厚铜皮也能卖个好价。',
    choices: [
      {
        label: '用补板封住裂口（你回复 {heal} 生命）',
        effects: [heal(APPRENTICE, 10)],
      },
      {
        label: '撬下铜皮去卖（获得 {gold} 金币）',
        effects: [gold(25)],
      },
    ],
  },
  {
    id: 'humming-gear',
    title: '会哼歌的齿轮',
    text: '一台半塌的发条人还挂在墙上，胸腔里那枚齿轮转得很慢，每转一圈就哼出一个音。你认得这个调子，是学徒第一课教的上弦曲。它还活着，只是快停了。',
    choices: [
      {
        label: `把齿轮收进工具袋（获得卡牌「${cardName('wind-up')}」）`,
        effects: [addCard(APPRENTICE, 'wind-up')],
      },
      {
        label: '连齿轮带铜壳卖给收破烂的（获得 {gold} 金币）',
        effects: [gold(30)],
      },
    ],
  },
  {
    id: 'rust-market',
    title: '锈市的老技师',
    text: '锈市的摊位挤在两根倒塌的烟囱之间。戴铜制单片镜的老技师打量你的牌，说能替你「清掉一张用不上的」。他手边还摆着一叠别人退回来的牌，等着出手。',
    choices: [
      {
        label: `让他清掉一张「${cardName('cut-in')}」`,
        effects: [removeCard(APPRENTICE, 'cut-in')],
      },
      {
        label: `花 {gold} 金币买一张「${cardName('spark-shot')}」`,
        effects: [gold(-20), addCard(APPRENTICE, 'spark-shot')],
      },
      {
        label: '帮他把摊位挪正，换几枚零钱（获得 {gold} 金币）',
        effects: [gold(15)],
      },
    ],
  },
  {
    id: 'stuck-sentry',
    title: '被卡住的哨兵',
    text: '一具发条哨兵单膝跪在废料里，关节被锈死，眼窝里的灯还亮着。它的膝盖抵着一块上好的重锤锻件，看得出它到最后一刻都在护着这个。',
    choices: [
      {
        label: `硬掰开它的关节（你受到 {damage} 点伤害，获得卡牌「${cardName('heavy-hammer')}」）`,
        effects: [damage(APPRENTICE, 5), addCard(APPRENTICE, 'heavy-hammer')],
      },
      {
        label: '只拿走它脚边的碎料（获得 {gold} 金币）',
        effects: [gold(35)],
      },
    ],
  },
  {
    id: 'scrap-heap',
    title: '废料山',
    text: '废料山在炉渣河边堆了三层楼高，风一吹就叮当作响。你花了一刻钟才爬上去，脚下的零件每踩一步都在往下滑。这里的每样东西都还能用，只是不能全带走。',
    choices: [
      {
        label: `挑一捆铆钉带走（获得卡牌「${cardName('rivet-volley')}」）`,
        effects: [addCard(APPRENTICE, 'rivet-volley')],
      },
      {
        label: '把能卖的都卖了（获得 {gold} 金币）',
        effects: [gold(40)],
      },
      {
        label: '捡些软铜把护板重新垫一遍（你回复 {heal} 生命）',
        effects: [heal(APPRENTICE, 12)],
      },
    ],
  },
  {
    id: 'clockmaker-notes',
    title: '钟表匠的旧笔记',
    text: '工坊的抽屉里压着一本笔记，页脚全是齿轮剖面图。有一页写着「上弦不是力气活，是数拍子」。收破烂的肯为这本书出价，你的牌库也认得这句话。',
    choices: [
      {
        label: `照着笔记重校发力（升级「${cardName('wrench-strike')}」）`,
        effects: [upgradeCard(APPRENTICE, 'wrench-strike')],
      },
      {
        label: '把笔记卖给收破烂的（获得 {gold} 金币）',
        effects: [gold(30)],
      },
    ],
  },
  {
    id: 'pressure-valve',
    title: '高压蒸汽阀',
    text: '管廊尽头的阀门烫得发红，压力表的指针已经顶到限位销上。再拖下去整段管子会炸；可要是关得干脆，喷出来的热风能替你挡一挡身后的追兵。',
    choices: [
      {
        label: '一把关上阀门，撬走阀体里的焊锡（你受到 {damage} 点伤害，获得 {gold} 金币）',
        effects: [damage(APPRENTICE, 6), gold(45)],
      },
      {
        label: '慢慢泄压，等它凉下来（你回复 {heal} 生命）',
        effects: [heal(APPRENTICE, 8)],
      },
    ],
  },
  {
    id: 'pickpocket-apprentice',
    title: '偷零件的学徒',
    text: '一个小学徒撞了你一下就跑，兜里鼓出一角牌背。你抓住他的领口，他哆嗦着说自己只是想换块能上弦的铜。他的手很稳，比很多成年匠人都稳。',
    choices: [
      {
        label: '收下他赔的零件（获得 {gold} 金币）',
        effects: [gold(25)],
      },
      {
        label: `留他打下手（{unit} 回复 {heal} 生命，并升级「${cardName('slide-strike')}」）`,
        effects: [heal(APPRENTICE, 5), upgradeCard(APPRENTICE, 'slide-strike')],
      },
    ],
  },
  {
    id: 'flooded-tunnel',
    title: '灌水的管廊',
    text: '管廊里积了半人高的锈水，水面漂着油花和齿轮碎屑。对岸的闸门半开着，水下有什么东西一抽一抽地动，看上去不像零件。',
    choices: [
      {
        label: '蹚过去捞沉底的钱袋（你受到 {damage} 点伤害，获得 {gold} 金币）',
        effects: [damage(APPRENTICE, 6), gold(45)],
      },
      {
        label: `抽干管廊，让水底的东西露出来（获得卡牌「${cardName('gear-dash')}」）`,
        effects: [addCard(APPRENTICE, 'gear-dash')],
      },
    ],
  },
  {
    id: 'fortune-parrot',
    title: '占卜的机械鹦鹉',
    text: '锈市拐角蹲着一只会算命的机械鹦鹉，爪子抓着一把刻满符号的铜片。它歪头看你，嘴里发出上弦的咔哒声：「先付钱，还是先许愿？」',
    choices: [
      {
        label: `先付钱让它改改牌运（花 {gold} 金币，升级「${cardName('patch-plate')}」）`,
        effects: [gold(-15), upgradeCard(APPRENTICE, 'patch-plate')],
      },
      {
        label: `先许愿（它叼走一张「${cardName('cut-in')}」，塞给你一袋铜板：获得 {gold} 金币）`,
        effects: [removeCard(APPRENTICE, 'cut-in'), gold(20)],
      },
    ],
  },
];

/** 占位符：只认这四种，写法与文件头注释一致。 */
const PLACEHOLDER_PATTERN = /\{(gold|heal|damage|unit)\}/g;

/** 某类效果的绝对值合计；没有该类效果就是 0。 */
function sumAmount(effects: readonly RunEffect[], kind: 'gold' | 'heal' | 'damage'): number {
  let total = 0;
  for (const effect of effects) {
    if (effect.kind === 'gold' && kind === 'gold') total += Math.abs(effect.amount);
    if (effect.kind === 'heal' && kind === 'heal') total += Math.abs(effect.amount);
    if (effect.kind === 'damage' && kind === 'damage') total += Math.abs(effect.amount);
  }
  return total;
}

/** 选项指向的成员显示名：按 blueprint 取名，找不到回落「同伴」。 */
function unitLabel(effects: readonly RunEffect[], members: readonly RunMember[]): string {
  let unitId: string | null = null;
  for (const effect of effects) {
    if (effect.kind === 'gold') continue;
    unitId = effect.unitId;
    break;
  }
  if (unitId === null) return '同伴';

  const member = members.find((candidate) => candidate.unitId === unitId);
  if (member === undefined) return '同伴';
  return BLUEPRINTS[member.blueprint]?.name ?? '同伴';
}

/** 数值占位符换成空串（内容里不该出现的组合），其余换成合计值。 */
function amountText(total: number): string {
  return total === 0 ? '' : String(total);
}

/** 把事件的选项文案里的占位符替换成实际数值，供 UI 直接显示。 */
export function formatChoices(event: RunEvent, members: readonly RunMember[]): string[] {
  return event.choices.map((choice) => {
    const values: Record<string, string> = {
      gold: amountText(sumAmount(choice.effects, 'gold')),
      heal: amountText(sumAmount(choice.effects, 'heal')),
      damage: amountText(sumAmount(choice.effects, 'damage')),
      unit: unitLabel(choice.effects, members),
    };
    return choice.label.replace(
      PLACEHOLDER_PATTERN,
      (placeholder: string, key: string) => values[key] ?? placeholder,
    );
  });
}

/** 黄金比例混子：让 tick 的一位变化也能打散到整个 uint32。 */
const TICK_MIX = 0x9e3779b1;

/**
 * 按 seed+tick 抽一个事件（确定、可复现；同 tick 多次调用必须同结果）。
 *
 * 走 createRng 而不是自造散列：mulberry32 已是项目内统一的随机源约定，
 * 跨平台结果一致，回放对得上。
 */
export function drawEvent(seed: number, tick: number): RunEvent {
  const mixed = ((seed >>> 0) ^ Math.imul((tick >>> 0) + 1, TICK_MIX)) >>> 0;
  const rng = createRng(mixed);
  const index = Math.min(Math.floor(rng() * EVENTS.length), EVENTS.length - 1);
  const event = EVENTS[index];
  // 事件表是静态内容且非空，抽不到只可能是表被清空了——直接抛，不返回空事件。
  if (event === undefined) throw new Error('事件表为空：EVENTS 至少有 1 个事件');
  return event;
}
