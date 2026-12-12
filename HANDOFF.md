# HANDOFF · 发条学徒（交接说明）

> 读这份文件 + [README.md](./README.md) + [设计文档](./docs/web-tactics-design.md)，就能在**新会话**里满状态接手。项目记忆（target=key）会自动注入会话，也不必再翻旧对话。

## 0. 这是什么

网页单机 Roguelike 回合制战棋《发条学徒》。纯前端 TypeScript + Vite；战斗画面 Canvas 2D、HUD 用 DOM；蒸汽朋克糙像素（16 色板，单位已是像素 sprite）。核心差异：**可见次序队列 + 每单位独立小牌库抽三选一 + 敌人意图不明示（只给受击预警）**。

## 1. 当前状态（2026-12-12 收口）

- **M0–M4 全部完成；M5 首轮完成**并推送，`main` 与 `origin/main` 同步
- `npm run test` → **434 个测试全绿**（38 个文件），`npm run typecheck` 与 `npm run build` 均通过
- M5 首轮落地：BOSS/精英机制实装（加压爆发/删牌/锁列 + 名牌）、像素 sprite（9 蓝图）、奖励可选单位、精英加码、弃牌堆词条、文案清理、Pages 流水线、跑图进度导出/导入
- 玩法闭环能玩通：地图选路 → 战斗（普通/精英/BOSS）→ 奖励（可选加给谁）→ 事件/商店/工匠 → 整局结算 → 局外解锁
- 发布：GitHub Actions 推 main 自动测试+构建+部署，地址 `https://rainallen.github.io/clockwork-apprentice/`（首次需在仓库 Settings → Pages 里把 Source 设为 GitHub Actions）

## 2. 怎么跑

```bash
npm run dev      # http://localhost:5173 （--strictPort；端口被占说明已有一个在跑）
npm run test     # vitest，约 25 秒
npm run build    # tsc + vite build，产出 dist/
```

- 页面打开就在地图上；左下角「解锁」是局外进度；终点层的战斗是 BOSS 战
- 存档键：战斗 `save:v5`、跑图 `run:v1`、局外 `meta:v1`、开关 `prefs:v1`（见 `src/app/keys.ts`）
- 浏览器里旧的战斗档（v4 及更早）会被忽略；跑图档仍为 `run:v1` 兼容

## 3. 工作约定（照做能省一半时间）

### 3.1 拆票原则

- **新文件的票可以并行**：每张票只新建自己的文件 + 自己的测试，互不 import
- **共享文件只有一个人碰**：`app/game.ts`、`ui/hud.ts`、`styles.css`、`save/save.ts`、`run/runState.ts`。历史冲突全部出在这里
- 每票自带测试，合并前跑全量；全绿才 fast-forward 到 main

### 3.2 多分支（B 方案）实操

```bash
git worktree add ../wt-t1 -b feat/m5-t1     # 每个 worktree 一条分支
cmd /c mklink /J ../wt-t1/node_modules node_modules   # 复用依赖，不重复装
# 子 agent 的 cwd 指向 ../wt-t1，任务里写死「只准新建以下文件」
# 各自提交 → 依次 git merge --no-ff feat/m5-tN → 跑一次全量 → 合 main → 推 → 删 worktree/分支
```

注意：分支不阻止 agent 去改共享文件，只是把冲突推迟；所以任务提示里必须写「禁止修改其它任何文件」，收工先 `git diff --stat` 查越界。

### 3.3 编码纪律

- 严格 TS（`noUncheckedIndexedAccess`、`verbatimModuleSyntax` 等）、**零第三方依赖**、中文注释写「为什么」、不用 `!` 非空断言
- 存档一律**严格校验**，坏档返回 `null`，不静默迁移；gimmick 字段必须与 gimmick 键匹配（见 `save/save.ts`）
- 内容真相只有三处：`battle/blueprints.ts`（14 张牌 + 3 蓝图）、`battle/enemies.ts`（BOSS/精英/普通模板）、`battle/gimmicks.ts`（机制结算，文案的执行版）；其余模块只引用不复制
- 改文件用 `edit`/`write` 工具；**不要用 PowerShell 的 Get-Content/Set-Content 拼接中文文件**（会毁编码，踩过）
- 审计测试是护栏：改内容表（牌数/牌库张数/数值区间）要同步更新 `tests/blueprints.test.ts`、`tests/cards.audit.test.ts` 的口径，并把改动理由写进提交

## 4. 本机环境怪癖（都踩过）

1. **git push 的 TLS**：本机出网被中间人代理接管（`Scholar Root CA v1`），schannel 报 `SEC_E_UNTRUSTED_ROOT`。当前仓库已配置：
   `http.sslBackend=openssl` + `http.sslCAInfo=C:\Users\thinkbook\.dsh\cache\sandbox-root.pem`
   CA 轮换后重跑 `node C:\Users\thinkbook\.dsh\cache\tls-root.mjs <输出.pem>`，再把 `http.sslCAInfo` 指过去。
2. **沙箱里跑 vitest 会 EPERM**：DSH 文件沙箱下 esbuild spawn 服务进程报 `EPERM`（管道边界）。现在会话已是 danger-full-access；若沙箱收紧，跑测试前先确认权限，别反复重试。
3. **vite watcher EBUSY**：编辑器写文件时的 `.xxx.tmpdir/` 目录会让 dev server 崩溃；已在 `vite.config.ts` 的 `server.watch.ignored` 里忽略。
4. **dev server 挂掉不代表代码坏**：先看 5173 有没有监听（`Get-NetTCPConnection -LocalPort 5173 -State Listen`），再判断。
5. **子 agent 只在 worktree 里跑**，不要让它切分支或动主仓库。

## 5. 代码地图

```
src/core/      types（状态/地形/gimmick 契约）、cards（牌型契约）、grid（8×6 几何）
src/battle/    blueprints（14 张牌 + 3 蓝图）、deck（抽/弃/洗/删/升）、cards（牌结算 + 目标格）、
               skills（敌方技能）、queue（次序队列与胜负）、enemyAI（意图与 BFS 绕障 + gimmick 分支）、
               gimmicks（BOSS 加压/爆发、哨塔锁列、拆解者删牌——机制结算真相）、
               enemies（BOSS/精英模板）、terrain（5 张布局）、terrainState（地形与物件状态）、battleState
src/run/       types（跑图契约）、mapGen（分层 DAG）、runState（进度/奖励/存档/金币）、events（10 个事件）、shop
src/meta/      unlocks（解锁模型）、progression（结算/队伍过滤/卡池/换装）、metaStorage
src/render/    board（地形/单位绘制 + 锁定格红框）、sprites（16×16 像素 sprite）、viewport、palette、
               feedback（顿帧/屏震/飘字）、particles
src/audio/     sfx（程序化音效）、bgm（战斗 / BOSS / 跑图 三场景）
src/ui/        hud、cardChoice（抽三选一）、mapView（节点地图）、nodePanel（事件/商店/工匠/奖励）、
               bossHud（BOSS/精英名牌）、metaView
src/app/       game（战斗装配 + gimmick 演出）、runFlow（跑图↔战斗接线 + 奖励选单位）、
               runStorage、metaStorage、loop、settings、keys
.github/workflows/deploy.yml   Pages 发布流水线（推 main 自动测试+构建+部署）
docs/render-sprites-preview.py sprite 预览出图脚本（Pillow），验收像素画用
```

## 6. 已知缺口 / 诚实的 TODO

1. **事件 heal/damage 是风味效果**：试玩规则是每战回满血，场间治疗/受伤没有真实代价。要么取消场间回满、要么让事件伤害能触发战损标记——留待试玩后定（设计文档「已知留白」）。
2. **战斗数值未经真机试玩**：HP/伤害/速度/金币区间全部沿用设计骨架，没做过平衡轮。
3. 布阵（战前站位选择）未做，跑图进战斗仍是固定站位。
4. 音频仍是程序化合成；CC0 采样素材轨按计划排在 M5 之后单独开一轮。
5. Pages 首次部署后要人工确认一次 workflow 跑绿、页面可达（本地推上去时无法代验）。

> 已清：跑图侧存档 JSON 导入导出 UI（「导出进度/导入进度」按钮，节点进行中拦截，战斗节点重开语义与刷新一致）——原缺口 #4。顺手修了一个刷新 bug：刷新落在精英节点会被当成节点完成跳过，现在正确重开精英战。
>
> 已修（试玩反馈 2026-12-12）：**可破坏物件破坏不了**——M4 写了「途径① 直接选为目标攻击」但从未实装（cardTiles 只收单位、damageProp 只有推撞调用点）。现已补：伤害/突进类卡牌可选中射程内物件（`tests/propDestruction.test.ts` 钉死）；砸塌物件走击杀反馈（顿帧+碎裂声+碎屑）。教训：**验收要点里写了的交互必须有对应测试**，否则文档会先于实现「完成」。

## 7. 下一步建议

1. **真机试玩一整局**（浏览器开 dev 或 Pages），记录：单局时长、BOSS 战节奏（加压爆发是否压迫感足够）、精英加码是否改变选路、废料重铸强度
2. 按试玩数据做平衡轮（改前把区间写进设计文档，改后同步审计测试口径）
3. 音频采样素材轨（CC0，见「延后」章节）
4. 新手第一局的 onboarding 分步（「延后」章节留白，建议试玩后开访谈）
