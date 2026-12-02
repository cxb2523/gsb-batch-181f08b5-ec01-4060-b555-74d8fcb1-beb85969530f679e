# 换调重建 — 验证说明（Sound bath × tuning rebuild）

本目录提供**零依赖、零构建**的本地验证，覆盖任务要求的两种情形：

1. **声音浴运行中切换音阶 / 八度 / 基准音高** —— 旧调度链必须整体作废，新链从新钵列表继续；
2. **停止声音浴** —— 主链定时器、700 ms 派生延时敲击、500 ms 倒计时区间全部取消，倒计时文案清空，
   余音衰减后频谱回到静止网格。

被测代码就是仓库真实的 `js/bowls.js`（未复制、未分叉）；验证不修改音色模型（`PARTIALS`）、
调音表（`SETS/OCTAVES/PITCHES`）和本地设置键（`bowls-settings`），也不引入任何依赖或构建步骤。

## 文件

| 文件 | 作用 |
| --- | --- |
| `verify.html` | **主验证页**：打开即自动运行 21 项断言（虚拟时钟 + 模拟 Web Audio，确定性、秒级完成），页面内有中文报告与定时器时间线 |
| `timer-probe.js` | 真实 `index.html` 上的**计时器探针**：包装 `setTimeout/setInterval/clear*`，记录每个定时器的声音浴代次 `gen`、创建/触发/取消；可粘贴到 DevTools 控制台 |
| `serve.mjs` | 零依赖 Node 静态服务器：`node tests/serve.mjs [port]`（默认 8123） |
| `run-headless.mjs` | 用本机 Chrome/Edge 无头运行 `verify.html`，打印逐项结果并写出 `verify-result.json`；`node tests/run-headless.mjs`（可用 `CHROME_BIN` 指定浏览器） |
| `verify-result.json` | 最近一次 `run-headless.mjs` 的结构化结果（当前为 **21/21 全部通过**） |

## 方式一：直接双击打开（最简单）

用 Chrome / Edge 直接打开 `tests/verify.html`（`file://` 即可，脚本走相对路径 `../js/bowls.js`，
不需要服务器、不需要联网）。页面顶部绿色横幅显示 `✅ 验证全部通过（21/21）`，下方 `<pre>` 是逐项
`PASS/FAIL` 明细与定时器时间线。

## 方式二：本地静态服务器（推荐，和线上一致）

```bash
node tests/serve.mjs
# 打开 http://127.0.0.1:8123/tests/verify.html   （自动验证页）
# 打开 http://127.0.0.1:8123/index.html          （真实应用，配合探针手动观察）
```

## 方式三：无头命令行

```bash
node tests/run-headless.mjs
```

脚本自动查找 Windows/macOS/Linux 上的 Chrome 或 Edge，以 `--dump-dom` 运行验证页并解析页面内的
`#verify-result-json`；全部通过时退出码为 0，否则为 1。

## 验证覆盖（对应任务验收 A1–A6）

| 检查 | 对应验收 | 断言要点 |
| --- | --- | --- |
| V01 | 基线 | 初始化 7 只钵；默认 Chakra/Middle/440 音名与频率正确（调音表未改） |
| V02 | A1 | 启动声音浴即建立会话、跟踪定时器、立即敲响（一次敲击 = 8 个振荡器） |
| V03 | A1/A5 | 点 Pentatonic 芯片触发完整重建：`rebuildCount+1`，`#bowls` 重绘为 C4 D4 E4 G4 A4 C5 D5，DOM 音名/频率同步 |
| V04 | A1 | 换调前捕获的**旧代次全部定时器 id** 在重建后均为 `CANCELED-not-fired`，`bath.gen` 已递增 |
| V05 | A1 | 直接调用旧回调（模拟“清除万一没生效”的陈旧触发）：代次守卫使其空转，不敲钵、不续链 |
| V06 | A1/A5 | 重建瞬间的敲击，其全部振荡器频率都能由**新列表**的 `钵频 × PARTIALS 泛音比` 解释 |
| V07 | A1 | 推进 60 s 虚拟时间：新链触发 ≥4 次、≥4 次敲击且频率全部符合新调；任意时刻挂起的主链 tick 只有 1 条（不叠加） |
| V08 | A5 | 键盘 1–7 逐个触发，每次恰好 8 个振荡器且基频命中新列表对应钵 |
| V09 | A5 | 合成 `pointerdown` 点击第 4 只钵，命中新列表 G4 |
| V09B | A3 | 场景结束停止浴：当前代次定时器全部取消、倒计时清空 |
| V10 | A2 | Sing 模式按 2 建立持续声部：9 个振荡器（8 泛音 + 1 个 <1 Hz 的 LFO），基频为新列表 D4 |
| V11 | A2 | **按住中切换基准音高 440→432**：旧声部 `release()` 恰好调用 1 次、9 个节点全部 `stop()`、`voices` 清空、列表按 432 重建（C4=256.87 Hz） |
| V12 | A2/A5 | 换调后重新按住 1 发声，基频命中 432 新列表；keyup 后释放 |
| V13 | 换调 | 切八度到 Low：重建为 C3 D3 E3 G3 A3 C4 D4（C3≈128.43 Hz） |
| V14a/V14 | A3 | 停止时主链 tick（≥3500 ms）与通过应用 `bathLater` 登记的 700 ms 派生敲击**都在跟踪集合中**；点 Stop 后全部 `canceled && !fired`，`bath=null`，按钮复位为 “Start sound bath”，`#bath-left` 为空白 |
| V15/V16 | A3 | 停止后直调旧回调无敲击；推进 12 s 虚拟时间（超过最大链间隔 9 s）振荡器事件数只含启动那次 +8，无任何新增自动敲击 |
| V17 | A4 | 再推进 22 s 虚拟衰减：`BowlsApp.animId===0`、无 `.bowl.ringing`、真实 Canvas 上橙色曲线像素为 0、网格像素仍在（静止网格） |
| V18 | A6 | 本说明区与探针/无头运行指引齐全；`BowlsApp` 检查句柄可用 |
| V19 | 全部 | 整个过程无未捕获页面错误 |

> 自动页用虚拟时钟替换 `setTimeout/setInterval/requestAnimationFrame`、用模拟 AudioContext 记录
> 振荡器频率与停止调用；频谱画布仍是**真实 Canvas 2D** 绘制并做像素断言。因此场景在毫秒级虚拟时间内
> 确定性完成，且验证的是产品真实代码路径（事件绑定、芯片点击、键盘事件、重建函数、调度器全部走原逻辑）。

## 如何观察“旧计时器未再触发”（真实浏览器 + 真实计时器）

### 观察点 1：自动页的时间线（无需操作）

`verify.html` 报告末尾的「定时器时间线」逐条列出 bath 相关定时器，例如一次运行中的关键序列：

```
[create ] id= 2 timeout  4959ms gen=0 @0      ← 旧浴主链（换调前）
[cancel ] id= 2 timeout  4959ms gen=0 @0      ← 换调重建：被 clearTimeout，且从未 fire
[create ] id= 3 interval   500ms gen=1 @0      ← 新代次倒计时
[create ] id= 4 timeout  8252ms gen=1 @0        ← 新代次主链（作用于新列表）
...
[cancel ] id=13 timeout  5462ms gen=1 @60000   ← 停止时挂起的新链也被取消
[cancel ] id= 3 interval   500ms gen=1 @60000   ← 倒计时区间被 clearInterval
```

V04/V05/V14/V15 还会把“旧 id 已取消且未触发”与“直接调用旧回调被代次守卫吞掉”作为硬断言。

### 观察点 2：在真实 `index.html` 上用探针看真实计时器

1. `node tests/serve.mjs`，打开 <http://127.0.0.1:8123/index.html>；
2. F12 → Console，把 [`timer-probe.js`](timer-probe.js) 全文粘贴回车（右下角出现探针面板）；
3. 点 **Start sound bath**；运行中点 **Pentatonic**（或 **Low** / **A = 432 Hz**）换调；
4. 再点 **Stop sound bath**；
5. 在控制台执行：
   - `__timerProbe.report()` —— 打印每个定时器的 `gen / id / delay / 状态`；
   - `__timerProbe.canceledWithoutFiring(0)` —— 列出**旧代次“已取消且从未触发”**的定时器，这就是
     “旧计时器未再触发”的直接证据。

一次真实 Chrome（158，真实计时器 + 真实 Web Audio）端到端抽查得到的探针报告（两次换调 + 停止）：

```
gen=0 interval id=31 delay= 500ms  -> CANCELED     # 首次浴倒计时，音阶换调时取消
gen=0 timeout  id=32 delay= 8931ms -> CANCELED     # 旧主链，换调时取消、未触发
gen=1 interval id=34 delay= 500ms  -> CANCELED     # 音阶重建后的倒计时（音高换调时取消）
gen=1 timeout  id=35 delay= 8627ms -> FIRED        # 新链在新列表上正常敲响
gen=1 timeout  id=38 delay= 7576ms -> CANCELED     # 音高换调时挂起的链被取消、未触发
gen=2 interval id=48 delay= 500ms  -> CANCELED      # 音高重建后的倒计时，停止浴时取消
gen=2 timeout  id=49 delay= 7901ms -> CANCELED     # 停止时挂起的主链被取消、未触发
```

同一次真实页面抽查的机器判定为 `E2E_ALL_PASS`：换调后音名变为
`C4 D4 E4 G4 A4 C5 D5`；换调后 24 个振荡器事件的频率全部符合新调音模型、无错音；
键盘 1–7 七键全部命中新列表基频（各 8 个振荡器）；按住钵 2 时切 432 Hz，旧持续音
`release()` 调用 1 次、`voices` 清空、新按住命中 256.87 Hz；停止后 `bath=null`、按钮与文案复位、
链与区间均 `CANCELED`，再等 18 s 真实余音衰减后 `animId=0`、`.ringing` 为 0、画布橙色曲线像素为 0。

> 探针报告里 `80/100/250/300/400/11500ms` 的小延时是自动化驱动脚本自身的等待定时器，
> 不是应用定时器；应用派生定时器只有 `700ms` 二次敲击、`3500–9000ms` 主链与 `500ms` 倒计时。

## 修复实现要点（`js/bowls.js`）

- 新增**代次化浴会话** `bath = { end, last, gen, timers: Set, tick }`：所有浴派生定时器统一经
  `bathLater()` 登记，回调执行前校验 `bath === session && gen === currentGen`；
- `cancelBathTimers()` 一次性 `clearTimeout` 全部链/派生定时器、`clearInterval` 倒计时并递增 `gen`；
- 新增 `rebuildTuning()` 作为换调唯一入口，顺序为：
  **释放全部 Sing 持续音 → 取消旧浴调度代次 → 清空旧索引辉光状态并停帧循环 →
  `buildBowls()` + `renderBowls()` 重建重绘 → 若浴在运行则保留 `end`（倒计时不重置）、
  重建倒计时区间并从新列表立即敲第一声、续新链**；
- `setSetting('set'|'octave'|'pitch')` 改为调用 `rebuildTuning()`；
- 修正 `singStop` 的索引归一化（`Object.keys(voices)` 是字符串，而 `ringing` 是严格键 `Map`）；
- `stopBath()` 现在取消全部派生延时、清空 `#bath-left`、复位按钮，并保活帧循环以排空余音，
  排空后 `frame()` 自动 `drawSpectrum(true)` 只画网格；
- 额外暴露只读检查句柄 `window.BowlsApp`（状态 getter + 现有动作），仅供验证/控制台观察；
- `sw.js` 缓存版本 `v3 → v4`，确保回访用户拿到修复后的 `js/bowls.js`。

音色合成（`PARTIALS`、`makeVoice`）、调音表、本地存储键与所有既有交互绑定均未改变。
