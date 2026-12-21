# TouchUI Studio 1.1.0

面向嵌入式触摸屏的**可视化 UI 设计与 LVGL 8.3 代码生成平台**：在 Windows 上像使用 Figma 一样拖拽设计界面，用**事件/动作列表**与**逻辑流程节点画布**编排交互，用 Flex/Grid 自动布局与设计令牌统一界面风格，配置 Modbus 点表与变量回放，像工业 HMI 一样模拟设备运行，并一键导出可在 **STM32 + LVGL 8.3.11** 上编译运行的完整 C 工程。1.1 还提供**自带 API Key 的 AI 助手**（OpenAI 兼容接口），用于生成/修改工程、生成用户代码与解释校验问题。

> 所有文件（工程、依赖、导出、用户数据、安装包）均位于 `D:\TouchUI Studio`。
> 导出目标固定为 **LVGL 8.3.x（实测 8.3.11）**，不兼容 LVGL 9 API。
> 1.1 的开发在 `develop` 分支完成，`main` / `v1.0.0` 保留 1.0 版本。

![编辑器主界面](screenshots/e2e-01-editor.png)

## 1. 快速开始

环境要求：Windows 10/11 x64、Node.js ≥ 20（实测 v22.22.2）、npm；端到端/性能验证需要本机 Chrome 或 Edge；LVGL/ARM 验证需要 GCC（w64devkit 或 MinGW）与 ARM GNU Toolchain（默认查找 `D:\Embedded\STM32\bundles\gnu-tools-for-stm32\14.3.1+st.2\bin`，可用 `ARM_GCC_BIN` 覆盖）。

```bash
cd "D:/TouchUI Studio"
npm install                 # 安装依赖（release/ 已包含打包产物，可跳过）
npm run dev                 # 浏览器开发模式：http://127.0.0.1:5173/
npm run build               # 类型检查 + 生产构建到 dist/
npm run electron:dev        # Electron 桌面开发模式（Vite + Electron）
npm run electron:start      # 用已构建的 dist/ 启动 Electron（无原生保存对话框的快速预览也可用）
npm run electron:build      # 构建 Windows 安装包与便携版到 release/
```

### 验证命令（真实执行，不是占位）

```bash
npm run test              # Vitest 单元测试：6 个文件 86 项（runtime / geometry / projectIO / codegen / v11-core / v11-export）
npm run verify:e2e        # Playwright + 本机 Chrome：132 项真实浏览器交互检查，并导出 exports/example-export.zip
npm run verify:lvgl       # 真实 LVGL 8.3.11：示例 93 项断言 + 1.1 功能夹具 116 项断言 + 3 个内置模板语法检查
npm run verify:arm        # 用 arm-none-eabi-gcc 交叉编译真实 LVGL + 导出代码为 Cortex-M4 ELF 并检查符号/体积
npm run verify:perf       # 1000 控件工程加载/全选/缩放/平移/预览/导出耗时实测
npm run verify:electron   # 通过远程调试连接打包后的 release/win-unpacked/TouchUI Studio.exe 做 13 项检查
npm run verify:all        # typecheck + test + e2e + lvgl + arm + electron（不含 perf）
```

当前验证结果与详细数据见 [docs/测试报告.md](docs/测试报告.md)。

## 2. 目录结构

```
D:\TouchUI Studio
├─ src\                     React + TypeScript 前端源码
│  ├─ components\           编辑器 UI（TopBar / LeftPanel / DesignCanvas / RightPanel / PreviewSimulator / Modals / KonvaWidget
│  │                        + 1.1 新增 ModalShell / FlowsModal / ThemesModal / CommModal / TemplatesModal / AiModal）
│  ├─ core\                 纯逻辑核心
│  │  ├─ codegen\           页面/事件/变量/字体/图片/工程文件生成器 + 1.1 的 flows / replay / comm 生成器
│  │  ├─ runtime.ts         实时仿真引擎（与 UI 解耦，可单测）
│  │  ├─ geometry.ts        吸附/参考线/缩放/边界限制
│  │  ├─ layout.ts          Flex / Grid 自动布局引擎（设计画布、预览与导出共用同一布局结果）
│  │  ├─ theme.ts           11 个设计令牌、主题切换与 `@token` 颜色解析
│  │  ├─ flows.ts           流程节点元数据、创建与校验
│  │  ├─ comm.ts            Modbus RTU/TCP 帧编解码、CRC16、寄存器换算、仿真帧预览
│  │  ├─ replay.ts          CSV 回放解析与取值
│  │  ├─ expr.ts            变量表达式脚本（白名单解析 → JS 求值 / C 表达式）
│  │  ├─ qr.ts              二维码矩阵（基于 qrcode-generator，供画布/预览使用）
│  │  ├─ projectTemplates.ts 内置模板库（恒温箱 / 变频器 / 充电桩）
│  │  ├─ ai.ts              AI 接入层（OpenAI 兼容 /chat/completions、提示词、结果校验、Key 仅存 localStorage）
│  │  ├─ projectIO.ts       zod 校验、JSON 读写、版本迁移、快照/最近工程
│  │  ├─ exportProject.ts   导出流程编排与 ZIP 打包
│  │  ├─ example.ts         内置「工业电机控制面板」示例（3 页面 / 98 控件 / 11 变量）
│  │  ├─ fileOps.ts         浏览器下载 / Electron 原生保存桥接
│  │  └─ desktop.ts         Electron preload 桥类型
│  └─ store\editorStore.ts  zustand 状态、撤销重做、自动保存、复制粘贴、对齐等
├─ electron\                Electron 主进程 main.cjs 与 preload.cjs
├─ scripts\                 验证与工具脚本及 LVGL/ARM 测试入口（1.1 新增 lvgl_harness_v11.c）
├─ vendor\lvgl-8.3.11\      真实 LVGL 8.3.11 源码（仅用于验证编译）
├─ vendor\fonts\            Noto Sans SC 源字体（SIL OFL 1.1）
├─ public\fonts\            内置子集字体 TouchUI-Example-CN.otf（OFL）
├─ exports\                 验证产物（example-export.zip、v11-export.zip、templates/*.zip、e2e/perf 结果、build-*）
├─ release\                 electron-builder 产物（安装包 / 便携版 / win-unpacked）
├─ screenshots\             自动化验证截图
├─ userdata\electron\       Electron 用户数据（userData）
├─ docs\                    使用教程、架构说明、移植教程、测试报告、已知问题与路线图
└─ dist\                    生产构建产物（Electron 加载）
```

## 3. 已实现功能（1.1 真实可用）

**设计器**
- **20 种控件**：Label、Button、Image、Switch、Slider、Bar、Arc、LED、Value、Dropdown、Checkbox、Panel、Chart、Textarea、Keypad + 1.1 新增 **Table 表格、Calendar 日历、QRCode 二维码、Roller 滚轮、List 列表**。
- **自动布局（Flex / Grid）**：面板可设 Flex（行/列、主轴对齐、交叉轴对齐、间距、内边距）或 Grid（行列模板、间距、内边距）；子控件通过 `parentId` 归属，画布/仿真/导出共用布局引擎；导出为真实 `lv_obj_set_flex_flow` / `lv_obj_set_flex_align` / `lv_obj_set_grid_dsc_array` / `lv_obj_set_grid_cell`。
- **设计令牌与主题**：11 个颜色令牌（page/panel/surface/text/muted/primary/success/warning/danger/border/track），内置深色工业 / 浅色车间 / 高对比度 3 套主题，可新建/重命名/删除/改色；控件颜色可直接选择 `@token`，导出时静态解析为十六进制并生成 `ui_theme.h`（含 `UI_THEME_NAME` 与 `UI_COLOR_*` 宏）。
- 深色/浅色编辑器主题、面板宽度调整与显隐、自适应/缩放/平移画布、点阵网格、对齐吸附、智能参考线、框选与多选、拖拽添加控件、图层排序/锁定/隐藏/重命名、复制/粘贴/原地复制/删除、方向键微调、撤销/重做（60 步）、对齐/分布、屏幕预设（480×272 / 800×480 / 自定义 64–4096、横竖屏、RGB565）。
- 事件与动作：5 种触发器（点击/长按/按下/松开/数值改变）；8 种动作（跳转页面、返回、改文字、改颜色、显隐、设变量、变量加减、调用 C 函数）。
- 全局变量：int / float / bool / string，初始值、单位、说明；模拟模式除手动/正弦/斜坡/随机外，1.1 新增 **CSV 回放**（每行一个数值或两列 `t,v` 取第二列、间隔 ms、循环开关）与 **表达式脚本 f(t)**（`t` 为秒，支持 `+ - * / % ^`、括号、`pi`、`sin/cos/tan/abs/floor/ceil/round/sqrt/min/max/pow`，带语法白名单校验）；两者同时导出到 `ui_replay.c` 的 LVGL 定时器实现。
- 素材：导入图片转 RGB565（含透明度版本）；导入 TTF/OTF 字体并在导出时按实际用字生成 LVGL 4bpp 位图字体子集（1.1 起包含表格单元格文本；默认字体显示非 ASCII 时导出给出缺字警告）。
- 工程管理：新建空白/示例/内置模板、自动保存、保存/另存为 `.touchui.json`、打开 JSON（校验与旧版补全警告）、最近工程、最多 12 个本地版本快照、工程重命名。
- 用户代码：编辑 `ui_user.c / ui_user.h`，导出时保留；未实现函数自动生成弱符号空桩（`ui_user_weak.c`）。

**逻辑流程（节点画布）**
- 顶部「工具 → 逻辑流程…」打开节点画布：左侧节点库、中间可拖动节点与贝塞尔连线（点连线删除）、右侧属性面板、流程重命名/启用/删除、实时校验提示（未选变量/控件/页面、非法函数名、周期过小等）。
- 9 种节点：**触发**（控件 + 5 种事件）、**定时器**（周期 ms）、**条件判断**（变量与常量比较，是/否双分支）、**变量运算**（`= += -= *= /=`，bool 支持 `+= toggle`，string 支持 `= / +=`）、**修改文字**（label/button/value/checkbox/textarea/table/calendar/roller/list）、**跳转页面**、**调用 C 函数**、**日志**、**延时**（ms，LVGL 端一次性 `lv_timer`）。
- 导出为 `ui_flows.c/.h`：每个节点一个 C 函数（带 64 层嵌套保护），事件触发节点自动挂到控件事件（控件没有常规事件时自动补挂合成事件回调，已验证）；定时器节点在 `ui_flows_init()` 创建 `lv_timer`；流程同样在浏览器仿真器中执行，「调试 → 流程」显示各流程执行次数。
- 边界：条件只支持与常量比较（复杂逻辑拆多个节点或调用 C）；无循环/子流程/并行分支/延时取消；延时节点为一次性定时器，重复触发会产生多个并存定时器（单次流程互不干扰）。

**通信配置（Modbus / UART / CAN）**
- 顶部「工具 → 通信配置…」管理连接（Modbus RTU：从站/波特率/数据位/校验/停止位；Modbus TCP：主机/端口/Unit ID；UART 串口参数；CAN 波特率），左侧变量卡片底部为变量配置寄存器映射（保持寄存器 FC03 / 输入寄存器 FC04 / 线圈 FC01 / 离散输入 FC02、地址、scale、offset）。
- 导出 `ui_comm.c/.h`：变量映射表、`ui_comm_build_request()`（RTU FC01~04 读请求含 CRC16；TCP MBAP+PDU）、`ui_comm_parse_response()`（CRC/从站/功能码/异常码/字节计数/MBAP 长度校验）、`ui_comm_apply_value()`（raw → 变量值，触发 setter 同步绑定控件）、`ui_comm_crc16()`。
- **边界**：只生成协议帧编解码与点表，**不包含**串口/RS485/以太网/CAN 硬件驱动、中断收发与轮询任务；UART 与 CAN 连接仅保存参数并作为映射占位（请求帧构造返回 0）。仿真器「调试 → 通信」只预览请求帧，不实际打开端口/发送数据。

**内置模板库（离线本地，非在线市场）**
- 「文件 → 从模板库新建…」或新建工程弹窗第三张卡片：**恒温箱控制面板**（2 页 / 38 控件 / 9 变量 / 2 流程 / 1 Modbus RTU）、**变频器参数面板**（2 页 / 7 变量 / 2 流程 / 1 Modbus TCP）、**充电桩监控面板**（2 页 / 7 变量 / 2 流程 / 1 Modbus RTU）；覆盖 Flex/Grid、令牌、5 种新控件、CSV/表达式变量、流程与通信。模板界面文字使用 ASCII 以配合默认字体，导出无警告。

**AI 助手（自带 API Key）**
- 「工具 → AI 助手…」：填入服务商预设（OpenAI / DeepSeek / 通义千问 / Moonshot / 自定义）或任意 OpenAI 兼容的 Base URL + 模型名 + API Key；浏览器直连 `POST {baseUrl}/chat/completions`。
- 三个功能：① 自然语言生成/修改工程 JSON（结果经 `normalizeProject` + `validateProject` 校验，列出修改摘要与警告，**确认后才应用**；assets 与 userCode 自动保留原值）；② 生成 `ui_user.c/.h` 草稿（可编辑预览，含 `ui_user_init` 与 include 检查，确认后写入）；③ 解释当前工程校验问题（只输出文本，不修改工程）。支持「测试连接」「取消请求」。
- **API Key 仅保存在当前浏览器 localStorage（键名 `touchui.ai.v1`）**，不写入工程 JSON、快照或导出 ZIP；但可被访问该浏览器配置的人读取，共用电脑请用完点击「清除 Key」。AI 功能需要联网并依赖所选服务允许浏览器跨域（CORS）；模型输出质量取决于模型与提示词，校验不通过的工程不会被应用。

**实时仿真器**
- 运行时引擎驱动变量模拟（含 CSV/表达式）、事件/动作、**逻辑流程**、只读与双向绑定、页面导航历史；新控件可交互（表格/日历翻月选日/滚轮滚动/列表项选中/二维码显示）。
- 调试面板：事件日志、变量监控、控件状态、C 函数调用统计、**流程执行统计**、**通信连接与请求帧预览**；暂停/继续、单步 0.1 s、重置、退出。
- 说明：仿真器不执行 `ui_user.c`（只记录调用次数与日志），绘制是 DOM 近似而非 LVGL 逐像素一致。

**导出 LVGL 8.3 C 工程**
- 基础输出 `TouchUI/`：`ui.c/ui.h`、`ui_theme.h`、`ui_events.c/.h`、`ui_variables.c/.h`、`ui_user.c/.h`、`ui_user_weak.c`、`screens/screen_*.c`、`images/*.c`、`fonts/*.c`、`port/*`、`README.md`。
- 按需输出：使用逻辑流程时生成 `ui_flows.c/.h`；使用 CSV/表达式变量时生成 `ui_replay.c/.h`；配置通信映射时生成 `ui_comm.c/.h`；按需 `#include` 已由 `ui.h` 自动处理。
- 导出弹窗统计、文件树、源码预览、校验警告；ZIP 可下载（浏览器）或经原生保存对话框保存（Electron）。
- 1.1 实测：示例工程导出 **31 个文件**（ZIP ≈ 345 KB，含 `ui_theme.h`）；1.1 验证夹具导出 24 个文件；三个模板各导出 23~24 个文件且 `validateProject` 0 错误 0 警告。

**桌面应用（Electron）**
- 原生 Windows 应用，生产模式加载 `dist/index.html`；`contextIsolation=true`、`nodeIntegration=false`、`sandbox=true`、禁止新窗口与任意外部导航。
- 原生菜单、原生打开/保存 `.touchui.json` 与导出 ZIP 对话框、单实例锁与命令行传入 JSON 打开、userData 位于 `D:\TouchUI Studio\userdata\electron`、导出默认目录 `D:\TouchUI Studio\exports`。
- 打包产物：`release\TouchUI Studio-Setup-1.1.0.exe`（NSIS 安装器）、`release\TouchUI Studio-Portable-1.1.0.exe`（便携版）、`release\win-unpacked\`。

## 4. 未实现 / 部分实现（如实列出）

| 项目 | 状态 | 说明 |
| --- | --- | --- |
| 类 Node-RED 的逻辑节点画布 | ✅ 已实现（1.1） | 9 种节点、连线、条件双分支、定时器、延时、调 C、仿真与 LVGL 8.3 导出；不支持循环/子流程/并行、表达式节点（条件仅与常量比较） |
| AI 服务商接入 | ✅ 已实现（1.1，自带 Key） | OpenAI 兼容 `/chat/completions`，无内置 Key、无离线模型；需联网与 CORS；Key 仅存 localStorage |
| 插件市场 / 插件系统 | ❌ 未实现 | 无第三方插件加载机制 |
| 在线模板市场 / 组件变体 | ❌ 未实现 | 仅内置 3 个离线模板；无在线市场、无主组件/实例变体 |
| 自动布局（Flex/Grid） | ✅ 已实现（1.1） | 面板 Flex/Grid、子控件归属、画布/仿真/导出统一布局；不支持 wrap 换行、Grid 跨行跨列编辑、嵌套滚动容器 |
| 设计令牌 / 主题系统 | ⚠️ 部分实现 | 11 个**颜色**令牌 + 多主题 + `ui_theme.h`；字号/圆角/间距令牌未实现，导出不生成运行时主题切换函数 |
| 通信协议抽象 | ⚠️ 部分实现 | Modbus RTU/TCP 帧编解码 + 点表 + 导出与仿真预览；不含硬件驱动与轮询调度，UART/CAN 仅占位 |
| 更多控件库 | ⚠️ 部分实现 | 20 种控件（新增 table/calendar/qrcode/roller/list）；无菜单、旋钮、组合仪表、LED 数码管等 |
| LVGL 9.x 支持 | ❌ 未实现 | 仅面向 LVGL 8.3.x；9.x API 不兼容 |
| SQLite 工程存储 | ❌ 未替代 | 使用 JSON 文件 + localStorage（自动保存/最近工程/快照） |
| 16+ 变量类型 / 结构体 / 数组 | ❌ 未实现 | 仍为 int / float / bool / string 四种标量 |
| CSV 回放 / 表达式脚本 | ✅ 已实现（1.1） | CSV 序列与白名单表达式 f(t)，仿真与导出 C 均支持；不是通用 JS/Lua 脚本引擎 |
| 性能目标“1000 控件流畅编辑” | ⚠️ 部分达成 | 1.0 实测数据；1.1 未针对画布性能做新优化（见测试报告第 7 节） |
| 自定义应用图标 / 代码签名 | ❌ 未实现 | 使用 Electron 默认图标，安装包未签名（SmartScreen 可能提示） |
| `.touchui.json` 系统文件关联 | ❌ 未实现 | 通过菜单/对话框/命令行参数打开，未写入注册表关联 |

## 5. 需要实机验证的部分（PC 上无法替代）

- LCD 控制器/总线（FSMC/SPI/RGB/DMA）与背光初始化、触摸芯片读取与坐标校准：`port/ui_display_port.h`、`port/ui_port_template.c` 中为带 TODO 的模板。
- 1 ms 节拍 / FreeRTOS 集成、中断优先级、DMA 与 LVGL flush 同步。
- **新控件实机效果**：table / calendar / qrcode / roller / list 的显示与触摸（需在 `lv_conf.h` 开启 `LV_USE_TABLE`、`LV_USE_CALENDAR`、`LV_USE_QRCODE`、`LV_USE_ROLLER`、`LV_USE_LIST`；`port/lv_conf.example.h` 已列出这些开关）。
- **Flex/Grid 实机布局**：不同 `lv_conf.h`、字体与实际控件文字长度下子项位置可能与 PC 验证夹具不同，请在目标屏确认。
- **通信与回放**：Modbus RTU/TCP 的串口/网口收发需在 BSP 中调用 `ui_comm_build_request()` / `ui_comm_parse_response()` / `ui_comm_apply_value()` 并组织轮询线程；UART/CAN 自定义协议需自行实现；CSV/表达式回放定时器（10 ms `ui_replay_t`、CSV 间隔）在低主频 MCU 上的定时精度需实测。
- **逻辑流程**：定时器/延时节点在真实 LVGL 主循环中的触发精度、与触摸事件并发时的执行顺序。
- **AI 助手**：浏览器与 Electron 网络环境下的可达性/证书/CORS；模型输出质量与提示词效果无法自动断言（自动化测试使用本地 mock 接口验证链路，未调用真实 AI 服务）。
- 实际 Flash/RAM 占用、帧率、触摸手感与长时间稳定性；ARM 交叉编译结果仅为链接期数字（见测试报告）。

详细移植步骤见 [docs/移植教程_STM32_Keil_CubeIDE.md](docs/移植教程_STM32_Keil_CubeIDE.md)。

## 6. 文档

- [docs/使用教程.md](docs/使用教程.md)
- [docs/架构说明.md](docs/架构说明.md)
- [docs/移植教程_STM32_Keil_CubeIDE.md](docs/移植教程_STM32_Keil_CubeIDE.md)
- [docs/测试报告.md](docs/测试报告.md)
- [docs/已知问题与路线图.md](docs/已知问题与路线图.md)
- [docs/版本管理与Git工作流.md](docs/版本管理与Git工作流.md)

## 7. 许可与第三方组件

- LVGL 8.3.11（MIT，`vendor/lvgl-8.3.11`）仅用于本地真实编译验证，导出的 ZIP 不包含 LVGL 源码本身。
- Noto Sans SC（SIL OFL 1.1，`vendor/fonts` 与 `public/fonts/OFL.txt`）用于内置示例子集字体。
- qrcode-generator（MIT）用于二维码矩阵生成。
- 主要依赖：React 18.3.1、react-konva 18 / konva 9、zustand 5、immer 10、zod 3、jszip 3、opentype.js、qrcode-generator、lucide-react、Vite 6、TypeScript 5.7、Vitest 2、Electron 31、electron-builder 24。
