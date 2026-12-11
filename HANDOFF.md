# HANDOFF · 发条学徒（交接说明）

> 读这份文件 + [README.md](./README.md) + [设计文档](./docs/web-tactics-design.md)，就能在**新会话**里满状态接手。项目记忆（target=key）会自动注入会话，也不必再翻旧对话。

## 0. 这是什么

网页单机 Roguelike 回合制战棋《发条学徒》。纯前端 TypeScript + Vite；战斗画面 Canvas 2D、HUD 用 DOM；蒸汽朋克糙像素（16 色板，美术未做，M5 换 sprite）。核心差异：**可见次序队列 + 每单位独立小牌库抽三选一 + 敌人意图不明示（只给受击预警）**。

## 1. 当前状态（2026-12-11 收口）

- **M0–M4 全部完成**并推送，`main` 与 `origin/main` 同步
- `npm run test` → **397 个测试全绿**（34 个文件），`npm run typecheck` 与 `npm run build` 均通过
- 下一站：**M5**（美术替换 / 事件文案 / 平衡 / Pages 直链）
- 玩法闭环已经能玩通：地图选路 → 战斗（普通/精英/BOSS）→ 奖励 → 事件/商店/工匠 → 整局结算 → 局外解锁

## 2. 怎么跑

```bash
npm run dev      # http://localhost:5173 （--strictPort；端口被占说明已有一个在跑）
npm run test     # vitest，约 40 秒
npm run build    # tsc + vite build，产出 dist/
```

- 页面打开就在地图上；左下角「解锁」是局外进度；终点层的战斗是 BOSS 战
- 存档键：战斗 `save:v4`、跑图 `run:v1`、局外 `meta:v1`、开关 `prefs:v1`（见 `src/app/keys.ts`）
- 浏览器里旧的战斗档（v3）会自动忽略；跑图档从 M3 起兼容

## 3. 工作约定（照做能省一半时间）

### 3.1 拆票原则

- **新文件的票可以并行**：每张票只新建自己的文件 + 自己的测试，互不 import。M4 五张票并行、**零冲突**，就是这个原因
- **共享文件只有一个人碰**：`app/game.ts`、`ui/hud.ts`、`styles.css`、`save/save.ts`、`run/runState.ts`。历史冲突全部出在这里
- 每票自带测试，合并前跑全量；全绿才 fast-forward 到 main

### 3.2 多分支（B 方案）实操

```bash
git worktree add ../wt-t1 -b feat/m4-t1     # 每个 worktree 一条分支
cmd /c mklink /J ../wt-t1/node_modules node_modules   # 复用依赖，不重复装
# 子 agent 的 cwd 指向 ../wt-t1，任务里写死「只准新建以下文件」
# 各自提交 → 依次 git merge --no-ff feat/m4-tN → 跑一次全量 → 合 main → 推 → 删 worktree/分支
```

注意：分支不阻止 agent 去改共享文件，只是把冲突推迟；所以任务提示里必须写「禁止修改其它任何文件」，收工先 `git diff --stat` 查越界。

### 3.3 编码纪律

- 严格 TS（`noUncheckedIndexedAccess`、`verbatimModuleSyntax` 等）、**零第三方依赖**、中文注释写「为什么」
- 存档一律**严格校验**，坏档返回 `null`，不静默迁移
- 内容真相只在两处：`battle/blueprints.ts`（12 张牌 + 3 套蓝图）与 `battle/enemies.ts`（BOSS/精英/普通模板）；其余模块只引用不复制
- 改文件用 `edit`/`write` 工具；**不要用 PowerShell 的 Get-Content/Set-Content 拼接中文文件**（会毁编码，踩过）

## 4. 本机环境怪癖（都踩过）

1. **git push 的 TLS**：本机出网被中间人代理接管（`Scholar Root CA v1`），schannel 报 `SEC_E_UNTRUSTED_ROOT`。当前仓库已配置：
   `http.sslBackend=openssl` + `http.sslCAInfo=C:\Users\thinkbook\.dsh\cache\sandbox-root.pem`
   CA 轮换后重跑 `node C:\Users\thinkbook\.dsh\cache\tls-root.mjs <输出.pem>`，再把 `http.sslCAInfo` 指过去。
2. **vite watcher EBUSY**：编辑器写文件时的 `.xxx.tmpdir/` 目录会让 dev server 崩溃；已在 `vite.config.ts` 的 `server.watch.ignored` 里忽略。
3. **dev server 挂掉不代表代码坏**：先看 5173 有没有监听（`Get-NetTCPConnection -LocalPort 5173 -State Listen`），再判断。
4. **子 agent 只在 worktree 里跑**，不要让它切分支或动主仓库。

## 5. 代码地图

```
src/core/      types（状态与地形契约）、cards（牌型契约）、grid（8×6 几何）
src/battle/    blueprints（12 张牌 + 3 蓝图）、deck（抽/弃/洗/删/升）、cards（牌结算 + 目标格）、
               skills（敌方技能）、queue（次序队列与胜负）、enemyAI（意图与 BFS 绕障）、
               enemies（BOSS/精英模板）、terrain（5 张布局）、terrainState（地形与物件状态）、battleState
src/run/       types（跑图契约）、mapGen（分层 DAG）、runState（进度/奖励/存档）、events（10 个事件）、shop
src/meta/      unlocks（解锁模型）、progression（结算/队伍过滤/卡池/换装）、metaStorage
src/render/    board（地形/单位/瓦砾绘制）、viewport、palette、feedback（顿帧/屏震/飘字）、particles
src/audio/     sfx（程序化音效）、bgm（战斗 / BOSS / 跑图 三场景）
src/ui/        hud、cardChoice（抽三选一）、mapView（节点地图）、nodePanel（事件/商店/工匠/奖励）、bossHud、metaView
src/app/       game（战斗装配）、runFlow（跑图↔战斗接线）、runStorage、metaStorage、loop、settings、keys
```

## 6. 已知缺口 / 诚实的 TODO

1. **BOSS 与精英的「机制」目前只是文案**：`enemies.ts` 的 `gimmick` 写了加压 / 删牌 / 锁定格，但 `enemyAI` 只按技能行动，**这些机制还没实现**。这是 M4 承诺里最大的一处欠账，建议优先补
2. 卡牌奖励固定加给主角，不能选单位（M4 原计划）
3. 精英战奖励与普通战相同，没有加码
4. 弃牌堆互动词条（回收 / 弃牌触发）未做
5. **M5**：sprite 替换几何块、事件文案润色、平衡调参、GitHub Pages 里程碑直链
6. 残渣：`tuning/m1.5` 分支 + `develop-game-tuning` worktree（内容早已并入 main）可删

## 7. 下一步建议

1. **补 BOSS/精英机制**（`enemyAI` 加行为分支 + 意图展示 + 音画反馈）——把「每个敌人是一个机制梗」落地
2. **M5 美术**：先定一张 16 色色板，再换单位 sprite（现在靠尺寸/配色/徽记区分）
3. 平衡与发布：数值区间、Pages 直链
