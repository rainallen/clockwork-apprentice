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

设计阶段完成，尚未开始编码。里程碑计划见设计文档附录：

| 里程碑 | 内容 |
|---|---|
| M0 | Vite + TS 脚手架、Canvas 2D 渲染 8×6 盘与移动、DOM HUD 空壳、存档地基 |
| M1 | 战斗内核：次序队列、每单位 3 个固定技能、敌人意图标记、胜负判定 |
| M2 | 卡牌化：蓝图与独立牌库、抽三选一、弃牌堆与洗牌、时序词条 |
| M3 | 跑图：分层 DAG 生成、四件套节点、节点级自动存档 + JSON 导入导出 |
| M4 | 中长局曲线：精英 / BOSS、工匠拼装与战损、局外解锁 |
| M5 | 糙像素美术替换、事件文案、平衡调整、Pages 里程碑直链 |

## 开发

```bash
npm install
npm run dev      # 本地开发
npm run build    # 产出 dist/
```

（脚手架在 M0 落地，以上命令届时可用。）
