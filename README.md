# FULGUR · 雷暴光学观测室

> 用 Three.js 实时模拟云地闪电：**中点位移分形主干与分叉 → 先导（Leader）下行的暗蓝通道 → 多次回击（Return Stroke）沿同一通道逐次点亮 → HDR 辉光、瞬时主光、天空/云底爆闪、曝光自适应与相机冲击**。

![一次放电 · 四次回击 · 同一条几何通道](screenshots/17-strike-sequence.png)

截图均为真实页面在 Edge (Chromium, D3D11 GPU) 中逐帧确定性渲染，未做后期合成。上图为默认事件（种子 `20261225`）的 8 个关键时刻，依次为：先导下行 → 接地点击穿 → 回击 I → 回击间谷值（眼睛/曝光已适应）→ 回击 II → 回击 III → 回击 IV → 余辉。

---

## 快速开始

```powershell
cd lightning-storm-threejs
npm install
npm run dev        # http://127.0.0.1:5186/
```

生产构建与预览（GitHub Pages 使用 `main` 分支 `/docs` 目录发布）：

```powershell
npm run build      # 输出 docs/（相对路径资源 + .nojekyll）
npm run preview    # http://127.0.0.1:4186/
```

在线地址：**https://guoyunfeifeifei.github.io/lightning-storm-threejs/**

需要支持 WebGL2 与半浮点渲染目标的桌面/移动浏览器（建议开启硬件加速）。测试与截图脚本默认使用本机 Edge：

```powershell
npm run test:lightning     # 纯 JS 生成器/脉冲测试，7 项
npm run test:interaction   # 真实浏览器交互与模拟测试，27 项（需 dev server 在 5186 端口运行）
# 针对生产构建：先 npm run preview，再 $env:BASE='http://127.0.0.1:4186/'; npm run test:interaction
npm run shots              # 重新生成 screenshots/01..17 与联系表素材（需 dev server）
npm run shots:sheet        # 用 Python + Pillow 合成 17-strike-sequence.png
```

---

## 一眼看懂

| 项目 | 结果 |
| --- | --- |
| 默认时间线（`seed=20261225`） | 页面加载后 **3.20 s** 自动触发英雄闪电；先导 **0.402 s**；回击峰值 3.620 / 3.839 / 3.977 / 4.166 s；事件 5.436 s 结束；之后每 5.2–10.5 s 自动巡演一次 |
| 英雄通道（事件种子 3651062313，界面显示 `062313`） | 主干 **257** 节点（8 阶中点位移，持久度 0.56 ≈ Hurst H 0.84）、**18** 条分叉（10 条主分叉 + 8 条二级分叉）、合计 **1171** 节点；一次构建 Tube 网格，由 **4** 次回击重复点亮 |
| 回击机制 | 先导亮度约为主回击峰值的 1/5；回击波前 30–41 ms 内**自地面向云底**上行；回击间指数衰减 + M 分量脉冲；第 2 次起分叉亮度降至 74% |
| 瞬时主光 | 通道中下段 `PointLight` 投影（1024² 阴影贴图，只在闪光期间更新）；回击 I 峰值实测约 **7,900 cd**（测试时刻），与天空/云底/环境半球光由同一组脉冲函数同步驱动 |
| 自适应曝光 | 首次回击后快速收缩、缓慢恢复，并带 1.05 s 亮度记忆：测试中曝光 0.97 → 0.80；联系表中 EV −0.07 → −0.59 |
| 相机冲击 | 每次回击注入一次多频衰减抖动（位置、滚转、俯仰、偏航及轻微 FOV 呼吸）；回击 I 峰值 `cameraShake` ≈ 0.78，镜头偏移可在状态中核对 |
| 性能 | 1600×1000、DPR 1、4× MSAA HDR + Bloom，在无头 Edge 的 AMD Radeon 核显上约 **44–55 fps**（dev / preview 生产构建实测 46.7–49.3 fps，含真实时间循环与 DOM 更新） |
| 验证 | 生成器/脉冲单测 **7/7**；浏览器交互与数值断言 **27/27**；`npm run build` 成功；16 张成品截图 + 联系表抓取时控制台 **0 error / 0 warning / 0 404** |

---

## 三个核心要点如何实现

### 01 · 中点位移 / 分形噪声：主干自然弯折并产生分叉

文件：`src/world/lightning-generator.js`、`src/world/lightning-system.js`

- **3D 中点位移**：`midpointDisplace(a, b)` 对每段取中点，在垂直于线段的平面内用高斯半径 + 随机角作位移；每细分一层幅度乘以 `persistence = 0.56`（分形 Hurst 指数 H ≈ 0.84）；深度 8 → 主干固定 257 个节点。主干对垂直方向做压缩（`flattenY = 0.55`），使通道保持云→地的总体走向但不断横向折返，并限制在接地点附近的走廊内。
- **递归分叉**：沿主干 5.5%–80% 区间选取 5–15 个互不重复的附着点；每个主分叉从主干节点精确出发，方向“向下 + 横向 ± + 少量纵深”，基准路径随距离向下垂坠，再做 6 层中点位移；约 70% 分叉再在 30%–66% 处派生 1–2 条二级分叉（5 层中点位移）。分叉长度随附着高度降低而缩短，尖端逐渐变细。
- **时间属性**：每个顶点携带 `aU`（先导前沿到达该处的时间坐标：云底 0 → 地面 1）、`aGate`（回击上行波前到达该处的门控坐标；分叉取其在主干上的附着时间）、`aGain`（分叉衰减）、`aTaper`（粗细）与随机种子。顶点数合计 1171（英雄事件），渲染时只生成一次。
- **稳定的三维管体**：不是依赖相机的飘带。每个通道沿折线用平行移动标架（parallel transport）扫出 8 边环，三层发光材质共享同一份单位半径管几何，着色器分别用 `uRadius` 放大为白热内核（0.074 m 级）、紧辉光（0.40 m 级）与宽光晕（1.42 m 级），由法线朝向 `pow(facing, k)` 自然衰减，避免了宽飘带在折角处的片状伪影。
- **几何复用**：`LightningSystem.setEvent()` 只在事件开始时调用 `buildChannelGeometry()`；后续回击只更新脉冲 uniform。浏览器测试记录：整次事件 `channelBuildCount === 1`、`activeGeometryId` 恒定，`strokeReplayCount` 从 0 增至 3。

### 02 · 闪电是“瞬时主光”：环境、云底与阴影同步爆闪

文件：`src/world/lightning-system.js`、`src/world/sky.js`、`src/world/weather.js`、`src/world/terrain.js`、`src/world/props.js`

- **同一组脉冲驱动所有照明**：`evaluatePulses(plan, t)` 输出 `strokesTotal / strokeAmp / flash / cloudGlow` 等量，以下全部由它同步驱动，不存在不同步的独立天空动画：
  - **主光**：`PointLight` 位于通道中下段实际折线上（`lightAnchor ≈ u 0.5`），强度 ∝ 回击包络；开启 PCF 阴影，1024² 立方体阴影贴图；仅当 `lightAmt` 或云辉光大于阈值时刷新阴影（`shadow.autoUpdate = false`），关灯时零开销。树、篱笆、农舍、石块和草叶均 castShadow / receiveShadow，闪光瞬间在地面投下放射状长影。
  - **云层补光**：一盏从云层方向照向地面的 `DirectionalLight` 与一盏 `HemisphereLight` 随 `cloudGlow` 提升强度并偏蓝；场景其余时间保持深夜低照度。
  - **云底被内部照亮**：`sky.js` 在 720 m 天穹上把视线投到 `y = 74 m` 的云底平面，叠加低频域扭曲、FBM 大团、`billow`、`cel/cel2` 中高频云絮与脊状细节；`uLightPos` 取通道顶部位置，用 `exp(-r²/R²)`（R ≈ 25 m）集中照亮附近云底，再叠加宽域散射、朝光源方向的伪浮雕 `relief` 与“热核”项，让爆闪随回击脉冲突变并迅速衰减。
  - **环境同步**：`HemisphereLight`、云辉光 Sprite、通道中段雾晕、接地点径向地面辉光、沿地面朝镜头延伸的湿润反光带、雨丝与两层低雾，全部读取同一帧的 `cloudGlow / pulseFlash`。雨丝着色器让相机附近的雨滴在闪光时变成银蓝亮线，闪光熄灭即隐入暗处 (见截图 07 / 10 / 12)。
- **主光源位置真实参与投影**：`PointLight` 放在闪电通道折线上，不是相机前假光；因此近处事件（`12-near-strike.png`，接地点 x≈18.3, z≈−26.3）的阴影和地面受光方向都会随之改变。
- **读图证据**：`03-return-stroke-1.png` 中枯树、篱笆与农舍的轮廓在左侧地面投出清晰长影，云底在通道顶端被点亮，而四周仍保持深蓝夜色；`06-afterglow.png` 里只剩极弱余辉时地面已几乎全暗，说明主光严格跟随回击包络而非常亮。

### 03 · 多次回击同一通道，亮度快速脉冲变化

文件：`src/world/lightning-pulse.js`、`src/world/lightning-generator.js`、`src/world/lightning-system.js`

- **回击时间表**：`createStrokePlan(seed, startTime)` 默认生成 2–5 次回击（英雄事件 4 次）。每次回击有独立的 `t0 / attack / decay / energy / wave`，部分后续回击带 1–2 个 M 分量（延迟再脉冲）。英雄事件：先导 0.402 s，四次回击峰值 3.620 / 3.839 / 3.977 / 4.166 s（相邻间隔约 0.14–0.22 s），波前上行耗时 41 / 40 / 41 / 30 ms，能量 1.00 / 0.61 / 0.64 / 0.68。最后一次峰值后进入约 1.15 s 的余辉尾。
- **波形与波前**：
  - `leaderProgress` 从云底 0 线性下行到 1；着色器在 `vU < progress` 的通道上给约 0.21 的暗蓝体亮度，在 `vU ≈ progress` 处叠加 1.0 的头部亮斑，并带 42 Hz 阶梯闪烁（`07`/先导截图中的亮头与暗蓝分叉）。
  - 回击 `strokeFront` 从 1（地面）递减到 0（云底）；`vGate >= strokeFront` 的部分被点亮，波前处再加一条 `exp(-...)` 亮带。于是同一几何先被波前自下而上扫亮，之后整条通道保持随包络衰减的亮度。
  - 后续回击通过 `uBranchDim = 0.74` 降低分叉相对亮度；`uTail` 控制余辉。
- **多峰而非单峰**：`flashHistory(plan, t)` 采样可见 4 个明显局部峰，峰间谷值低于峰值；`evaluatePulses` 的 `dominantStroke` 依次为 0 → 1 → 2 → 3，`strokeReplayCount` 同步 0 → 3。`17-strike-sequence.png` 的第 3–7 帧直观显示同一分叉形状被反复点亮；`Valley` 帧亮度显著下降，但通道仍保留微弱电离余辉。
- **曝光与余辉**：`sim.brightMemory` 以 1.05 s 衰减，`adaptation` 在亮起时快（τ≈0.06 s）、变暗时慢（τ≈0.85 s），`exposure = baseExposure × (1 − 0.64 × adaptation)`。首次回击来不及时收缩，画面最“刺眼”；后续回击与余辉阶段曝光明显更低。联系表直接标出 EV：−0.04（先导）→ −0.07（击穿）→ −0.24（回击 I）→ −0.51（谷值）→ −0.53 → −0.52 → −0.58 → −0.59。

---

## 视觉与渲染管线

![第一回击 · 干净画面](screenshots/07-hero-first-stroke-clean.png)

1. **天空与云底**（`sky.js`）：天穹球壳 `BackSide`，由天顶深墨蓝到地平线灰蓝的渐变；上方主云层做域扭曲 + 多尺度 FBM 投影到云底平面，`uCoverage=0.425`，越接近地平线缺口越多并逐渐融入霾带。
2. **阶段道具**（`terrain.js` / `props.js`）：CPU 高度场地面（184×176 网格）使用程序化 512² 颜色 / 粗糙度 / 凹凸贴图；两层山脊剪影；程序化冬季枯树（递归枝干合批）、分轨木篱笆（部分横栏缺失/下垂）、带暖窗和烟囱的农舍、电线杆与下垂电线、46 块田野石块、2600 簇实例化草、一层轻雾（`weather.js`）。
3. **闪电材质**（`lightning-system.js`）：三层同心前端面发光管叠加，`AdditiveBlending`、`depthWrite=false`；核心加色由青蓝边缘过渡到近白热核，外层由蓝紫宽光晕组成。
4. **HDR 后处理**（`post.js`）：`HalfFloat` 4×MSAA 渲染目标 → **Sanitize**（NaN/负值/上限 120 清洗，避免 Bloom 把单个坏像素扩散成全屏）→ `UnrealBloomPass`（强度 0.76、半径 0.60、阈值 0.95）→ 自研终通道：随闪光增强的径向色散、镜头眩光底噪、曝光、ACES 色调映射、冷暗部/中性高光分离色调、轻微黑位抬升、暗角与随闪光加强的胶片颗粒。
5. **相机**（`camera.js`）：三套机位（原野 48° / 长焦 35° / 低机位 52°），支持拖拽环绕（±35.5° 水平 / −9°…+13° 俯仰）、滚轮缩放（0.66×–1.36×）、双击复位；竖屏自动拉远并放宽 10.5° 视角。抖动由三组不可公度频率的正弦叠加位置偏移（约 0.11 m）、滚转（约 0.47°）、俯仰/偏航（约 0.2°）与 FOV 呼吸组成，另加低幅三脚架呼吸。
6. **程序化雷声**（`audio.js`，默认关闭）：WebAudio 合成雨声与低频风声底噪；每次放电按相机距离延迟 0.14–0.72 s，叠加撕裂高频、3 层滚动低频隆隆声、逐次回击的爆裂声与 56→32 Hz 的次低频；点击「雷声」或按 `M` 后启用。

| 第一回击（带 UI） | 长焦 · 回击 | 低机位 · 回击 II | 近距落雷 |
| --- | --- | --- | --- |
| ![](screenshots/03-return-stroke-1.png) | ![](screenshots/10-telephoto-return.png) | ![](screenshots/11-low-angle-return.png) | ![](screenshots/12-near-strike.png) |

更多：`01-standby.png`（待机）、`02-stepped-leader.png`（先导 · UI）、`04-return-stroke-2.png`、`05-return-stroke-3.png`、`06-afterglow.png`、`08-idle-clean.png`、`09-telephoto-leader.png`（长焦先导）、`13-wide-1920-return.png`（1920 宽屏）、`14–16-mobile-*.png`（390×844 手机竖屏）；`sequence/frames.json` 保存联系表 8 帧的逐帧遥测数据，原始 `frame-00..07.png` 不入库，运行 `npm run shots` 会重新生成到 `screenshots/sequence/`。

---

## 操作

| 操作 | 作用 |
| --- | --- |
| `触发闪电` 按钮 / `Space` | 立即在随机/加权槽位生成一条新分形通道并放电；自动巡演为其让出时间窗 |
| `自动巡演` / `A` | 开关确定性风暴排程；关闭后倒计时隐藏，按钮变暗 |
| `慢放 0.16×` / `S` | 0.16 倍速慢放，可看清先导下行、波前上行与分叉；同时减速雨、云和曝光过程 |
| `原野 / 长焦 / 低机位` / `1` `2` `3` | 切换镜头构图 |
| `遥测` / `H` | 显示或隐藏右侧放电遥测面板 |
| `雷声` / `M` | 开关程序化雨声与雷声（首次点击后解锁 AudioContext） |
| 画布拖拽 / 滚轮 / 双击 | 环绕视角 / 缩放 / 复位轨道偏移 |
| 右侧面板 | 实时显示相位（先导/回击 N/余辉/待机）、曝光 EV、亮度脉冲曲线与游标、主干节点、分叉总数、回击次数、中点位移阶数与 r 值；左下角 HUD 显示当前相位文案与回击进度条 |

---

## 确定性复现、URL 参数与调试钩子

**URL 参数**

| 参数 | 取值 / 说明 |
| --- | --- |
| `seed` | 风暴种子，默认 `20261225`（影响英雄事件的通道种子、分叉与后续排程） |
| `view` | `ridge`（默认）/ `tele` / `close` |
| `auto` | `0` 关闭自动排程；默认开启 |
| `ui` / `panel` | `ui=0` 隐藏整个界面；`panel=0` 初始隐藏遥测面板 |
| `freeze` / `t` | `freeze=1` 冻结时间；`t=3.635` 直接跳到该模拟时刻并冻结（加载时以 1/60 s 步长从 0 预演到 t，保证曝光、云辉光、相机姿态一致） |
| `slow` | `slow=1` 或数值（<0.9）启用 0.16× 慢放 |
| `dpr` / `quality` | 手动指定像素比（0.75–1.75）；`quality=low` 降低雨滴数与 MSAA |

**示例**：`/?seed=20261225&t=3.635&dpr=1` → 复现 `03-return-stroke-1.png` 的画面（带 UI）；`/?t=3.635&dpr=1&ui=0` → 复现 `07-hero-first-stroke-clean.png`。

**`window.__app`**（均为同步/可等待的确定性接口）

```js
__app.planFor(0)          // 第 1 个排程事件的完整时间表（先导时长、回击峰值、波前时长、能量、结束时刻）
__app.schedule(0, 8)      // 前 8 个自动事件（槽位、坐标、种子、回击数、峰值时间）
__app.seek(t)             // 重置并以固定步长重放到模拟时刻 t；返回状态
__app.advance(dt, render) // 保持当前世界状态继续前进 dt 秒（不重置事件）
__app.trigger({seed, slot, hold}) // 手动生成一次放电；hold:true 时保持冻结以便逐步检验
__app.state()             // 相位、flash、cloudGlow、曝光/适应量、相机抖动/位置/轨道、光源强度、几何构建/回击计数等
__app.debug()             // 完整 LOOKS、光源 uniform、天空 uniform、渲染器统计
__app.setView(mode) / setAuto(on) / setSlow(on) / setPanel(open) / setFrozen(on) / setSound()
__app.setLooks({...})     // 调试用实时调整 HDR、Bloom、主光功率、天空散射增益、曝光适应等
```

`__app.state()` 中与本任务直接相关的字段：`phase`、`leaderProgress`、`leaderEnergy`、`strokeFront`、`strokeAmp`、`dominantStroke`、`strokesTotal`、`cloudGlow`、`adaptation`、`exposure`、`exposureEV`、`cameraShake`、`channelBuildCount`、`strokeReplayCount`、`activeGeometryId`、`lights.lightIntensity`、`lights.fillIntensity`。

---

## 验证记录

| 检查 | 结果 | 证据 |
| --- | --- | --- |
| 生成器/脉冲单元测试 | **7 / 7 通过** | `scripts/test-lightning.mjs`；日志 `verification/test-lightning.log`：中点位移节点数 257、端点保持、位移非零；分叉精确附着于主干；40 个种子通道去重与分支范围；4 次回击峰值分离；先导 → 回击 → 余辉状态机；波前 1→0；后续回击 `branchDim=0.74`；60 个事件统计；排程确定性且互不重叠 |
| 浏览器交互与数值断言 | **27 / 27 通过** | `scripts/interaction-test.mjs`；日志 `verification/test-interaction.log`。关键实测：先导阶段 `channelBuildCount=1, strokeReplayCount=0, lightIntensity<8000`；回击 I 峰值 `strokeAmp>0.55, cameraShake>0.3, lightIntensity=7902, cloudGlow=0.39`；曝光 0.97→0.80；同一几何 `activeGeometryId` 恒定、回放计数 0→3；波前 0.93→0.40→0.00；慢放 0.62 s 实际时间仅推进 0.102 s 模拟时间；自动排程触发英雄事件；指针环绕/滚轮/双击复位、面板/视角按钮、键盘 Space/S/H、音频开关、窗口 resize 全部通过；两次运行 0 console error/warning/404 |
| 生产构建 | **成功** | `npm run build`（Vite 8 / Rolldown），JS ≈ 673 kB（gzip ≈ 177 kB），CSS ≈ 18 kB，字体与资源共 ≈ 1.09 MB；日志 `verification/build.log` |
| 截图回归 | **16 张 + 联系表，0 错误** | `screenshots/shots-report.json`、`screenshots/sequence/frames.json`；覆盖 1600×1000、1920×1080、390×844、三套机位、idle/先导/回击 I–IV/余辉/近距落雷 |
| 实机帧率 | 44–55 fps | 无头 Edge 1600×1000，DPR 1，AMD Radeon 核显（D3D11），实时模式在 dev 测得 46.7 fps、preview 生产构建测得 49.3 fps |
| 截图检查 | 无 NaN/黑帧/漏光 | HDR 渲染目标前置 Sanitize 通道；`UnrealBloomPass` 只接收清洗后的像素；16 张截图人工目检构图与 UI 对比度（含 390×844 竖屏） |

生产预览冒烟：用 `npm run preview` 提供 `docs/` 构建产物后，在 1280×800 下加载并通过 `seek(firstPeak + 0.014)` 核对：`phase=return`、主光 7663 cd、`cloudGlow=0.40`、`EV=-0.25`、`cameraShake=0.78`、`builds=1`、`mainNodes=257`、`branches=18`，控制台 0 error/warning/404（`verification/preview-smoke.log`）。

> 说明：截图脚本为无头浏览器中的确定性捕获；实时页面的相机抖动与手持呼吸随真实模拟时间连续变化。

---

## 局限与工程取舍（如实说明）

- **云不是全三维体积渲染**：云底是投影到水平切面的 2.5D 程序化层，用多尺度 FBM + 伪浮雕 + 局部散射近似“云内被闪电照亮”，没有做光线步进体积云；在英雄回击 I 峰值处云顶亮区偏柔和，这是当前画面最明显的非物理近似。
- **反光为近似**：标准材质地面使用程序化粗糙度/凹凸贴图；湿地反光带是贴合地形、朝向相机延伸的加色条带，不是屏幕空间反射。默认原野视角下它很克制（近处被地形/物体遮挡），低机位更明显。
- **照明合成**：点光 + 方向补光 + 半球光的组合追求观感与实时性，不是全局光照；阴影只由主点光生成（1024² PCF）。
- **声音是合成音**：雷声由 WebAudio 噪声/滤波/振荡器合成，不是实录采样；因浏览器自动播放策略默认关闭，需用户手势解锁。
- **“真实”边界**：中点位移分形、先导/回击状态机与多次回击复用同一通道是物理启发式；参数（0.402 s 先导、30–41 ms 波前）为了 60 fps 可读性做了实时化选择，慢放 0.16× 用于观察细节。不同种子/槽位会生成不同通道拓扑，分叉可能在部分种子下显得较密。
- **移动端**：隐藏遥测面板与机位缩放交互，仅保留拖拽环绕；未做双指捏合缩放；触屏设备建议横屏或使用桌面浏览器查看完整仪表。

---

## 目录结构

```text
lightning-storm-threejs/
├─ index.html                 页面骨架、HUD/遥测/控制条
├─ vite.config.js             端口 5186 / 4186，base './'，outDir 'docs'
├─ src/
│  ├─ main.js                 渲染器、世界组装、确定性排程、曝光/颤振控制、__app API
│  ├─ ui.js                   DOM 更新、脉冲曲线 Canvas、回击进度条
│  ├─ audio.js                程序化雨声/雷声（WebAudio）
│  ├─ style.css               深色观测站风格 UI 与响应式
│  └─ world/
│     ├─ lightning-generator.js  纯 JS：中点位移主干、递归分叉、平行移动标架提示数据
│     ├─ lightning-pulse.js      纯 JS：回击排程、包络、波前、余辉、相机激励
│     ├─ lightning-schedule.js   纯 JS：确定性风暴槽位与排程
│     ├─ lightning-system.js     三层发光管、点光/补光/辉光/反光带、几何一次构建
│     ├─ sky.js                  天穹渐变 + 投影云底 + 闪电散射
│     ├─ terrain.js              高度场、程序化湿地面贴图、山脊剪影
│     ├─ props.js                枯树、篱笆、农舍、电线杆、石块、草丛
│     ├─ weather.js              雨丝与低雾
│     ├─ camera.js               三机位、拖拽/缩放、曝光无关的相机抖动
│     ├─ post.js                 Sanitize + UnrealBloom + ACES/颗粒/暗角/色散终通道
│     └─ noise.js                CPU 值噪声/FBM 工具
├─ scripts/
│  ├─ test-lightning.mjs      Node 单测（7 项）
│  ├─ interaction-test.mjs    Playwright 真实浏览器测试（27 项）
│  ├─ shots.mjs               确定性截图套件
│  ├─ contact-sheet.py        联系表合成（Pillow）
├─ docs/                      GitHub Pages 静态构建（Vite outDir='docs'，base './'，含 .nojekyll）
├─ verification/              测试与构建日志
├─ public/.nojekyll           关闭 Jekyll 处理，原样发布构建产物
└─ screenshots/               成品截图、联系表与逐帧遥测 JSON
```

---

## English summary

**FULGUR** is a real-time, procedural Three.js study of cloud-to-ground lightning. A deterministic 3D midpoint-displacement generator (`depth 8`, persistence `0.56`, H≈0.84) produces a 257-node trunk, 18 branches and 1171 total nodes for the hero flash. The discharge is a three-stage state machine: a violet-blue stepped leader descends (0.402 s), then 4 return strokes replay the **same** tube geometry via pulse uniforms, each with a 30–41 ms upward-travelling wavefront, exponential decay, M-components and an afterglow tail. A shadow-casting point light at the channel, cloud-fill directional light, hemisphere light, cloud-deck scattering shader, glow sprites, wet-ground reflection, rain and low mist are all driven synchronously by the same pulse envelope. HDR rendering flows through a NaN/overflow sanitizer, UnrealBloom and a custom ACES/split-tone/grain/chromatic-aberration pass; eye-like exposure adaptation and multi-frequency camera shake respond to every stroke. The UI includes live telemetry (pulse graph, exposure EV, node/branch/stroke counts), three camera presets, orbit/zoom, 0.16× slow motion, auto-tour, manual triggering and optional synthesized WebAudio thunder. Verified by 7 Node tests, 27 real-browser checks and 16 deterministic screenshots in headless Edge on a Radeon iGPU (≈44–55 fps at 1600×1000, DPR 1). See `README.md` (this file) for the full Chinese documentation; all commands and `window.__app` hooks are listed above.