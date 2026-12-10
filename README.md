# 发条学徒 (Clockwork Apprentice)

网页单机 Roguelike 回合制战棋。钟表匠学徒带着拼装的发条僚机，在分层节点地图上跑图；战斗在 6×8 小盘上进行，是一套确定性解谜：可见且可操纵的**次序队列**决定谁何时行动，轮到的单位从**自己的小牌库**翻三张选一张打出，敌人**意图全公开**。

- 局内成长 = 牌组构筑（拿牌 / 删牌 / 升级牌），局外只解锁新**蓝图**与新牌
- 中长局 1.5–2 小时（15–20 个节点），节点级自动存档
- 纯前端 TypeScript + Vite；战斗画面 Canvas 2D，HUD 用 DOM；GitHub Pages 发布
- 美术：蒸汽朋克**糙像素**（约 16 色限制色板）

## 文档

- 设计文档（24 问全落定，24 项锁定决策 + 风险 + 里程碑）：[docs/web-tactics-design.md](./docs/web-tactics-design.md)
- 糙像素风原型（v2，HTML 直接打开）：[docs/web-tactics-design-visual.html](./docs/web-tactics-design-visual.html)

## 状态

M0 / M1 已完成，M2（卡牌化）是下一步。

| 里程碑 | 内容 | 状态 |
|---|---|---|
| M0 | Vite + TS 脚手架、Canvas 2D 渲染 8×6 盘与移动、DOM HUD 空壳、存档地基 | ✅ |
| M1 | 战斗内核：次序队列、每单位固定技能、敌人意图标记、胜负判定 | ✅ |
| M2 | 卡牌化：蓝图与独立牌库、抽三选一、弃牌堆与洗牌、时序词条 | 待做 |
| M3 | 跑图：分层 DAG 生成、四件套节点、节点级自动存档 + JSON 导入导出 | 待做 |
| M4 | 中长局曲线：精英 / BOSS、工匠拼装与战损、局外解锁 | 待做 |
| M5 | 糙像素美术替换、事件文案、平衡调整、Pages 里程碑直链 | 待做 |

### M1 的战斗怎么打

- **次序队列**：每轮按速度排一条可见队列（同速按 id，保证确定性），队列从上往下行动；轮到你时先移动（每轮一次），再出招或待机。
- **技能**：我方每单位 3 招（扳手击 / 蒸汽冲击 / 上紧发条 / 铆钉迸射 按蓝图分配），敌方按行为表各带 1 招。
- **意图全公开**：每个敌人在队列和棋盘上都标出「打谁、站哪、够不够得着」；你一走位，意图立刻重算，所以预告永远等于真结算。
- **胜负**：敌人全灭＝胜利；主角倒下或全队覆灭＝整局失败（设计文档 Q18）。
- 存档：每次状态变化自动存 localStorage，可导出 / 导入 JSON（当前存档格式 v2，旧版不兼容）。

## 开发

```bash
npm install
npm run dev      # 本地开发
npm run test     # 单元测试（vitest）
npm run build    # 类型检查 + 产出 dist/
```

## 目录

```
src/
  core/     纯数据与几何（types / grid）
  battle/   规则：battleState（开局阵容）、skills（技能表与结算）、queue（次序队列与胜负）、enemyAI（意图与行为）、movement（可达格）
  render/   board（Canvas 绘制）、viewport（整数缩放）、palette（16 色）
  ui/       hud（DOM：次序队列 / 单位情报 / 技能栏 / 胜负横幅）
  input/    pointer（屏幕坐标 → 格坐标）
  save/     save（序列化与校验）、storage（localStorage）
  app/      game（唯一装配点）、loop（60Hz 固定步长）
tests/      队列 / 技能 / 敌人 / 移动 / 存档 / 几何
```
