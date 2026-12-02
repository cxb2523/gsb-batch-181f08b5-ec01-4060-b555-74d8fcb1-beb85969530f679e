# 过渡状态链 —— 本地浏览器验证说明

本目录包含对「清空气泡 → 延迟 600ms → 关卡结算页 → 继续/重开 → 下一关」
状态链的**可重复验证**工具。全部脚本只使用 Node.js 内置能力（`fetch`、
`WebSocket`、`node:test`、`child_process`）和本机已安装的浏览器，
**不需要 `npm install`、不需要 Playwright/Puppeteer**。

- `../levelTransition.js`（仓库根目录）：纯函数式状态机，拥有唯一的
  600ms 结算定时器；与 DOM 无关，可单测。
- `transition.test.mjs`：状态机单元测试（假定时器，验证只排一次、
  重复触发不叠加、reset/markShown 取消定时器）。
- `serve.mjs`：零依赖静态服务器（正确的 ES Module MIME）。
- `verify-browser.mjs`：通过 Chrome DevTools Protocol 驱动真实浏览器，
  用**真实 Pointer/Mouse 事件**跑 4 个场景并断言全部不变量；输出
  `report.json` 与 `screenshots/*.png`。
- `make-preview-url.mjs`：生成可手动打开的预览关 `?level=...` URL。

## 1. 运行单元测试（最快，约 1 秒）

需要 Node.js 18+（在 Node v24.19 上验证通过）：

```bash
# 在仓库根目录
npm run test:transition
# 等价于：
node --test verification/transition.test.mjs
```

覆盖：600ms 常量；首次清空只武装一个定时器、20 次重复通知不叠加不重置；
599ms 不触发、600ms 只触发一次；`reset()`/`markSettlementShown()`
在触发前取消定时器；重置后下一关可重新武装。

## 2. 运行浏览器端到端验证（推荐）

```bash
npm run verify
# 或
node verification/verify-browser.mjs
```

脚本会自动：

1. 在随机端口启动 `verification/serve.mjs` 静态服务（根目录为仓库根）；
2. 自动探测一个**可被 CDP 驱动**的浏览器：优先 Playwright 缓存的
   `%LOCALAPPDATA%\ms-playwright\chromium-*\chrome-win64\chrome.exe`
   （按版本号升序，逐个实际启动并访问 `/json/version` 探测），
   其次系统安装的 Chrome / Edge；
3. 以无头模式启动该浏览器（独立临时 profile，结束后只按本次启动的
   PID 进程树清理），通过 CDP 执行真实的 `Input.dispatchMouseEvent`
   点击/长按/拖拽；
4. 跑完 4 个场景，打印 `PASS/FAIL`，写出 `verification/report.json`
   和 `verification/screenshots/NN-*.png`；
5. 全部通过时退出码为 0，否则为 1。

常用环境变量：

| 变量 | 作用 |
| --- | --- |
| `CHROME_BIN` | 显式指定浏览器可执行文件（跳过自动探测） |
| `VERIFY_HEADED=1` | 有头模式运行，可肉眼观看 |
| `VERIFY_PORT=8123` | 静态服务器端口（默认随机端口） |

例如本机已验证可用的组合：

```bash
CHROME_BIN='C:\Users\Administrator\AppData\Local\ms-playwright\chromium-1223\chrome-win64\chrome.exe' \
  node verification/verify-browser.mjs
```

> **环境注意（Chrome 136+ 安全限制）**：Chrome 136 起，使用默认用户
> 数据目录进行远程调试会被拒绝（报
> `DevTools remote debugging requires a non-default data directory`）。
> 在本机（Windows 11、系统 Chrome 158）上，即使传入独立临时
> `--user-data-dir`，系统 Chrome 158 的 CDP 端口/管道仍未启用；
> 而 Playwright 缓存的 Chromium 148（`chromium-1223`）CDP 正常，
> 因此脚本会自动探测并使用它。若在其他机器上自动探测失败，
> 请安装任意 Chrome/Chromium 14x 或用 `npx playwright install chromium`
> 后把 `CHROME_BIN` 指向其 `chrome.exe`。

### 自动化覆盖的场景与断言

- **场景 1 — 关卡 1 完整状态链 + 600ms 竞争窗口 + Continue 清理**
  （已将 `bubblesTutorialComplete` 置为 `true` 以跳过教程）：
  打开 → 点 “Play” → 倒计时结束后点击唯一气泡 → 进入
  `settlement-pending`，断言 `scheduleCount=1` 且只有一个 pending
  定时器；**立刻在空白处点一下**，断言 tap 记录数、miss 数、生命数
  （5）、ripple 数均不变，且事件日志中 `input-ignored` 的时间戳落在
  `clear-scheduled` 与 `settlement-shown` 之间；断言结算页在清空后
  约 600ms（实测 589–608ms，容差 560–1000ms）出现且定时器只触发
  一次；结算页上最后一个爆裂气泡仍 `popping` 可见；点击爆裂气泡位置
  无任何效果；注入一个真实的 pending 连击提示（`x2!`）和一个未消失的
  指针输出（验证用 seam，仅 `?verify=1` 暴露）；等按钮延迟过后点
  “Continue” → 进入 Level 2，断言：`previousLevelBalls=0`、
  `pointerOutputs=0`（注入的残留输出被清掉）、`activePointers=0`、
  `ripples=0`、`combosPending=0` 但 `combosTotal>=1`（计分记录保留）、
  新关 2 个气泡、状态机回到 `active`。
- **场景 2 — 预览关**：用 `make-preview-url.mjs` 同款双气泡编码数据
  打开 `/?level=...&verify=1`；断言先出现预览专属 “Play Preview”
  结算入口；点击后用短按 blast + 快速真实点击清空两个气泡；断言走的是
  同一条 ~600ms 链（实测 603–606ms，`via=clear-delay`）并进入预览
  结算（按钮 “Continue”，顶部 `PREVIEW`），两个爆裂气泡仍可见；
  点 Continue 后用同一预览数据重建一关，且所有残留效果/连击计数清零。
- **场景 3 — 教程路径不被破坏**：清除
  `localStorage.bubblesTutorialComplete` 后打开 `/`；断言教程第 0 步
  （中央静止气泡、无结算页）；点击该气泡后教程推进到第 1 步，
  **全程没有 `settlement-shown` 事件**、状态机始终 `active`、
  `clearScheduleCount=0`；随后两个超时步骤自动推进到 blast 教学
  （step 3），仍无关卡结算。
- **场景 4 — 「重开」路径**：教程已完成状态下进入 Level 1 并
  “Play”，不操作让唯一气泡落底 → 扣 1 命（5→4）、
  `missedFirstBubble=true`、出现 “Try Again”；点击后断言
  `advanceFromInterstitial → resetGame` 完整复位：回到 Level 1 的
  “Play” 入口、生命 5、miss/tap/连击归零、`balls=0`、所有特效数组
  为空、`settlementTimerPending=false`、phase=`active`；再点 Play
  得到一个有 1 个 in-play 气泡的全新 Level 1。
- 全程监听 CDP `Runtime.exceptionThrown`，断言游戏模块
  （`index.js`、`levelTransition.js`、`scoreStore.js` 等）
  **零未捕获异常**。外部 Datadog RUM 脚本在无外网环境会报
  `ERR_CONNECTION_CLOSED`，属已知噪声，不影响游戏与断言。

最近一次本机运行结果：**39/39 检查通过，0 场景错误，退出码 0**
（Chromium 148 无头；Node v24.19.0）。完整结果见 `report.json`，
关键截图见 `screenshots/`（`01`/`06` 入口、`03` L1 结算与爆裂、
`04` 连击提示、`05` Level 2 倒计时、`08` 预览结算双爆裂、
`10–12` 教程、`13` Try Again、`14/15` 重开复位与新关）。

## 3. 手动浏览器验证

```bash
npm run serve            # 默认 http://127.0.0.1:8123 （也可: node verification/serve.mjs 8000）
```

然后用 Chrome/Edge 打开 `http://127.0.0.1:8123/`。

- **跳过教程**（可选）：DevTools Console 执行
  `localStorage.setItem('bubblesTutorialComplete','true')` 后刷新，
  即直接进入 Level 1 的 “Play” 入口。
- **关卡 1**：点 “Play” → 等 2.4s 倒计时 → 点击下落的唯一气泡；
  气泡爆裂后约 600ms 弹出结算页；在这 600ms 内点一下空白处，
  生命数不变、不记 miss、不出现红圈 ripple；结算页上爆裂粒子继续
  飞舞但点击无效；点 “Continue” 进入 Level 2，上一关的爆裂/指针/
  连击提示均不残留。
- **预览关**：另开终端执行 `npm run preview-url` 得到
  `http://127.0.0.1:8123/?level=...` 链接并打开；点 “Play Preview”
  → 清空气泡 → 仍走预览结算（不是教程、不是 Level 1 结算）；
  点 “Continue” 会以同一预览数据重新开始。
- **教程**：用无痕窗口（或 Console 执行
  `localStorage.removeItem('bubblesTutorialComplete')` 后刷新）
  打开首页；点第一个中央气泡，教程应推进文案/步骤而**不是**弹出关卡
  结算；按提示完成按住 blast、拖拽 slingshot 等步骤即可进入正式
  关卡。

## 4. 改动文件清单

游戏代码（行为修复）：

- `levelTransition.js`（新增）：清空中断→600ms 结算的唯一状态机与
  定时器所有者。
- `index.js`：接入状态机；`onPop` 改为幂等请求；新增统一
  `presentSettlementPage()`；`advanceFromInterstitial`（Continue/
  重开）先 `reset()` 取消未触发定时器；pending 窗口屏蔽 pointerdown/
  pointerup/点击（不记 tap/miss/生命/ripple）；结算页显示期间跳过
  碰撞检测（爆裂仍由 `ball.draw` 继续动画、可见但不可点/不参与碰撞）；
  `onLevelAdvance`/`onPreviewAdvance` 清理上一关爆裂气泡
  （`previousLevelBalls=[]`）、指针输出/指针/ripple 并调用
  `scoreStore.dismissComboMessages()`；新增只读 `window.__bubbles`
  状态/事件钩子（`?verify=1` 额外暴露两个验证 seam）。
- `scoreStore.js`：新增 `dismissComboMessages()`（只停连击提示，
  保留计分记录）。
- `interstitialButton.js`：暴露当前按钮文案与主按钮逻辑中心坐标。
- `tutorial.js`：暴露当前教程步骤索引。
- `package.json`（新增）：`type: module` 与上述 npm 脚本。

验证工具（新增）：`verification/serve.mjs`、
`verification/verify-browser.mjs`、`verification/transition.test.mjs`、
`verification/make-preview-url.mjs`、本文件；`.gitignore` 增加
`verification/screenshots/`、`verification/report.json`、
`verification/run.log` 等产物忽略。
