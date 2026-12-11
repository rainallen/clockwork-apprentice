// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { createBossHud, type BossHud, type BossHudInput } from '../src/ui/bossHud';

interface Harness {
  root: HTMLElement;
  hud: BossHud;
  box: HTMLElement;
}

function setup(): Harness {
  const root = document.createElement('div');
  root.id = 'app';
  document.body.replaceChildren(root);

  const hud = createBossHud(root);
  const box = root.querySelector<HTMLElement>('.boss-hud');
  if (!box) throw new Error('没有建出 .boss-hud');
  return { root, hud, box };
}

function makeInput(overrides: Partial<BossHudInput> = {}): BossHudInput {
  return {
    name: '锅炉巨像',
    hp: 48,
    maxHp: 78,
    ...overrides,
  };
}

function percent(box: HTMLElement): string {
  const fill = box.querySelector<HTMLElement>('.boss-hp-fill');
  return fill?.style.width ?? '';
}

function text(box: HTMLElement, selector: string): string | null {
  return box.querySelector(selector)?.textContent ?? null;
}

beforeEach(() => {
  document.body.replaceChildren();
});

describe('BOSS 名牌：初始状态', () => {
  it('初始不可见，节点带 hidden 且挂在 root 里', () => {
    const { hud, box, root } = setup();
    expect(hud.visible).toBe(false);
    expect(box.hasAttribute('hidden')).toBe(true);
    expect(root.contains(box)).toBe(true);
  });

  it('具备状态语义', () => {
    const { box } = setup();
    expect(box.getAttribute('role')).toBe('status');
    expect(box.getAttribute('aria-live')).toBe('polite');
    expect(box.dataset.elite).toBe('false');
  });

  it('未 show 时 update 不抛错', () => {
    const { hud } = setup();
    expect(() => {
      hud.update({ hp: 10 });
    }).not.toThrow();
    expect(hud.visible).toBe(false);
  });
});

describe('BOSS 名牌：show', () => {
  it('show 后可见，名字 / 血量文本 / 百分比宽度正确', () => {
    const { hud, box } = setup();
    hud.show(makeInput());

    expect(hud.visible).toBe(true);
    expect(box.hasAttribute('hidden')).toBe(false);
    expect(text(box, '.boss-name')).toBe('锅炉巨像');
    expect(text(box, '.boss-hp-text')).toBe('48 / 78');
    // 48 / 78 = 61.5% → 四舍五入 62%
    expect(percent(box)).toBe('62%');
  });

  it('gimmick 渲染出来', () => {
    const { hud, box } = setup();
    hud.show(makeInput({ gimmick: '每两轮加压一层' }));
    expect(text(box, '.boss-gimmick')).toBe('每两轮加压一层');
  });

  it('不带 gimmick 时为空文本，不出现 undefined', () => {
    const { hud, box } = setup();
    hud.show(makeInput());
    expect(text(box, '.boss-gimmick')).toBe('');
  });

  it('默认展示成 BOSS', () => {
    const { hud, box } = setup();
    hud.show(makeInput());
    expect(box.dataset.elite).toBe('false');
    expect(text(box, '.boss-tag')).toBe('BOSS');
  });

  it('重复 show 整体替换数据', () => {
    const { hud, box } = setup();
    hud.show(makeInput());
    hud.show(makeInput({ name: '精英巡查机', hp: 78, maxHp: 78, gimmick: '先手突进' }));

    expect(text(box, '.boss-name')).toBe('精英巡查机');
    expect(text(box, '.boss-hp-text')).toBe('78 / 78');
    expect(percent(box)).toBe('100%');
    expect(text(box, '.boss-gimmick')).toBe('先手突进');
  });
});

describe('BOSS 名牌：精英标记', () => {
  it('elite: true → data-elite=true，tag 变成「精英」', () => {
    const { hud, box } = setup();
    hud.show(makeInput({ elite: true }));
    expect(box.dataset.elite).toBe('true');
    expect(text(box, '.boss-tag')).toBe('精英');
  });

  it('重复 show 能切回普通 BOSS', () => {
    const { hud, box } = setup();
    hud.show(makeInput({ elite: true }));
    hud.show(makeInput());
    expect(box.dataset.elite).toBe('false');
    expect(text(box, '.boss-tag')).toBe('BOSS');
  });
});

describe('BOSS 名牌：层数', () => {
  it('传了 stacks 就显示成「层数 N」', () => {
    const { hud, box } = setup();
    hud.show(makeInput({ stacks: 2 }));
    const stacks = box.querySelector<HTMLElement>('.boss-stacks');
    expect(stacks?.hidden).toBe(false);
    expect(stacks?.textContent).toBe('层数 2');
  });

  it('层数为 0 也算传了，正常显示', () => {
    const { hud, box } = setup();
    hud.show(makeInput({ stacks: 0 }));
    const stacks = box.querySelector<HTMLElement>('.boss-stacks');
    expect(stacks?.hidden).toBe(false);
    expect(stacks?.textContent).toBe('层数 0');
  });

  it('不传 stacks 时 .boss-stacks 保持 hidden', () => {
    const { hud, box } = setup();
    hud.show(makeInput());
    const stacks = box.querySelector<HTMLElement>('.boss-stacks');
    expect(stacks?.hidden).toBe(true);
    expect(stacks?.textContent).toBe('');
  });

  it('重复 show 时旧层数会被清掉', () => {
    const { hud, box } = setup();
    hud.show(makeInput({ stacks: 3 }));
    hud.show(makeInput());
    expect(box.querySelector<HTMLElement>('.boss-stacks')?.hidden).toBe(true);
  });
});

describe('BOSS 名牌：update', () => {
  it('update({ hp }) 后血条宽度与文本跟着变', () => {
    const { hud, box } = setup();
    hud.show(makeInput());
    hud.update({ hp: 20 });

    expect(text(box, '.boss-hp-text')).toBe('20 / 78');
    expect(percent(box)).toBe('26%');
  });

  it('update 只改传入的字段，其余保持原值', () => {
    const { hud, box } = setup();
    hud.show(makeInput({ gimmick: '每两轮加压一层', stacks: 1, elite: true }));
    hud.update({ hp: 39 });

    expect(text(box, '.boss-name')).toBe('锅炉巨像');
    expect(text(box, '.boss-hp-text')).toBe('39 / 78');
    expect(text(box, '.boss-gimmick')).toBe('每两轮加压一层');
    expect(box.querySelector<HTMLElement>('.boss-stacks')?.textContent).toBe('层数 1');
    expect(box.dataset.elite).toBe('true');
    expect(text(box, '.boss-tag')).toBe('精英');
  });

  it('update 可以改 maxHp 并重算百分比', () => {
    const { hud, box } = setup();
    hud.show(makeInput());
    hud.update({ maxHp: 96, hp: 48 });
    expect(text(box, '.boss-hp-text')).toBe('48 / 96');
    expect(percent(box)).toBe('50%');
  });

  it('update 传 stacks 会显示，传 undefined 会隐藏', () => {
    const { hud, box } = setup();
    hud.show(makeInput());
    hud.update({ stacks: 2 });
    const stacks = box.querySelector<HTMLElement>('.boss-stacks');
    expect(stacks?.hidden).toBe(false);
    expect(stacks?.textContent).toBe('层数 2');

    hud.update({ stacks: undefined });
    expect(stacks?.hidden).toBe(true);
  });

  it('update 不会把未显示的名牌弄出来', () => {
    const { hud } = setup();
    hud.update({ hp: 1 });
    expect(hud.visible).toBe(false);
  });
});

describe('BOSS 名牌：hide 与边界', () => {
  it('hide 后不可见且带 hidden', () => {
    const { hud, box } = setup();
    hud.show(makeInput());
    hud.hide();
    expect(hud.visible).toBe(false);
    expect(box.hasAttribute('hidden')).toBe(true);
  });

  it('hide 后再 show 能重新出现并带上新数据', () => {
    const { hud, box } = setup();
    hud.show(makeInput());
    hud.hide();
    hud.show(makeInput({ name: '次代锅炉', hp: 10 }));
    expect(hud.visible).toBe(true);
    expect(text(box, '.boss-name')).toBe('次代锅炉');
    expect(percent(box)).toBe('13%');
  });

  it('maxHp 为 0 时宽度 0%，不出现 NaN / Infinity', () => {
    const { hud, box } = setup();
    hud.show(makeInput({ hp: 12, maxHp: 0 }));
    expect(percent(box)).toBe('0%');
    expect(percent(box)).not.toContain('NaN');
    expect(percent(box)).not.toContain('Infinity');
  });

  it('hp 超过 maxHp 时封顶 100%，为负时封底 0%', () => {
    const { hud, box } = setup();
    hud.show(makeInput({ hp: 999, maxHp: 78 }));
    expect(percent(box)).toBe('100%');

    hud.update({ hp: -5 });
    expect(percent(box)).toBe('0%');
  });
});
