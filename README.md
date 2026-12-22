# TouchUI Studio 1.3.0

面向嵌入式触摸屏的**可视化 UI 设计与 LVGL 8.3 代码生成平台**：在 Windows 上像使用 Figma 一样拖拽设计界面，用**事件/动作列表**与**逻辑流程节点画布**编排交互，用 Flex/Grid 自动布局与设计令牌统一界面风格，配置 Modbus 点表与变量回放，像工业 HMI 一样模拟设备运行，并一键导出可在 **STM32 + LVGL 8.3.11** 上编译运行的完整 C 工程。1.1 提供**自带 API Key 的 AI 助手**；**1.2 起成为一体化集成工具**：新增**矢量图形控件与自定义图形编辑器（扩展中心）**、**串口调试助手（Web Serial + 内置回环 Modbus 从站）**、**3D 姿态 / 陀螺仪模拟（MPU6050 风格 9 通道，可映射到工程变量）**，界面参考嘉立创 EDA 的紧凑工具栏 + 卡片化风格重新整理；**1.3 新增第 22 种控件「多级菜单 `menu`」**：树形菜单项（最多 6 级 / 64 项），根标题/返回栏，属性面板菜单树编辑器，设计画布/预览可交互，导出真实 LVGL 8.3 `lv_menu` 多级页面代码（`LV_USE_MENU 1`）。

> 所有文件（工程、依赖、导出、用户数据、安装包）均位于 `D:\TouchUI Studio`。
> 导出目标固定为 **LVGL 8.3.x（实测 8.3.11）**，不兼容 LVGL 9 API。
> **发布状态**：`v1.3.0` 已发布，`main` 指向 1.3.0 收尾文档提交，标签 `v1.3.0` 指向 `687c323`，GitHub Release 已上传 `TouchUI Studio-Setup-1.3.0.exe` 与 `TouchUI Studio-Portable-1.3.0.exe`；`v1.2.0`（`59679a0`，收尾文档 `6501048`）、`v1.1.0`、`v1.0.0` 保留已发布版本且不再改动（详见 [docs/版本管理与Git工作流.md](docs/版本管理与Git工作流.md)）。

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
npm run test              # Vitest 单元测试：10 个文件 135 项（runtime / geometry / projectIO / codegen / v11-core / v11-export / v12-core / v12-export / v13-core / v13-export）
npm run verify:e2e        # Playwright + 本机 Chrome：224 项真实浏览器交互检查，并导出 exports/example-export.zip
npm run verify:lvgl       # 真实 LVGL 8.3.11：示例 93 项 + 1.1 夹具 116 项 + 1.2 图形夹具 75 项（含像素级渲染校验）+ 1.3 多级菜单夹具 91 项 + 3 个内置模板语法检查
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
│  │                        + 1.1 新增 ModalShell / FlowsModal / ThemesModal / CommModal / TemplatesModal / AiModal
│  │                        + 1.2 新增 ExtensionsModal 扩展中心 / ShapeSvg 图形预览 / SerialModal 串口调试 / ImuModal 3D 姿态与陀螺仪）
│  ├─ core\                 纯逻辑核心
│  │  ├─ codegen\           页面/事件/变量/字体/图片/工程文件生成器 + 1.1 的 flows / replay / comm 生成器 + 1.2 的 shape 绘制回调与凹多边形三角剖分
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
│  │  ├─ shapes.ts         1.2 图形几何：10 种 ShapeKind、归一化顶点、旋转、自定义图形预设、凸性判断与耳切三角剖分
│  │  ├─ serial.ts         1.2 串口调试核心：HEX/文本、CRC16、回环 Modbus RTU/TCP 从站、响应解码、帧缓冲切片、Web Serial 封装
│  │  ├─ imu.ts            1.2 3D 姿态/陀螺仪：角度→重力与角速度、正弦摆动/匀速旋转步进、Canvas 2D 3D 场景绘制
│  │  ├─ menu.ts           1.3 多级菜单：菜单项模型、默认菜单树、深度/数量上限（6 级 / 64 项）、增删改移动、层级解析、页面/变量引用清理
│  │  ├─ projectIO.ts       zod 校验、JSON 读写、版本迁移、快照/最近工程
│  │  ├─ exportProject.ts   导出流程编排与 ZIP 打包
│  │  ├─ example.ts         内置「工业电机控制面板」示例（3 页面 / 98 控件 / 11 变量）
│  │  ├─ fileOps.ts         浏览器下载 / Electron 原生保存桥接
│  │  └─ desktop.ts         Electron preload 桥类型
│  └─ store\editorStore.ts  zustand 状态、撤销重做、自动保存、复制粘贴、对齐等
├─ electron\                Electron 主进程 main.cjs 与 preload.cjs
├─ scripts\                 验证与工具脚本及 LVGL/ARM 测试入口（1.1 lvgl_harness_v11.c，1.2 lvgl_harness_v12.c，1.3 lvgl_harness_v13.c 多级菜单运行时夹具）
├─ vendor\lvgl-8.3.11\      真实 LVGL 8.3.11 源码（仅用于验证编译）
├─ vendor\fonts\            Noto Sans SC 源字体（SIL OFL 1.1）
├─ public\fonts\            内置子集字体 TouchUI-Example-CN.otf（OFL）
├─ exports\                 验证产物（example-export.zip、v11-export.zip、v12-export.zip、v13-export.zip、templates/*.zip、e2e/perf 结果、build-*）
├─ release\                 electron-builder 产物（安装包 / 便携版 / win-unpacked）
├─ screenshots\             自动化验证截图（含 1.3 菜单树编辑器/预览截图 e2e-12-v13-menu*.png）
├─ userdata\electron\       Electron 用户数据（userData）
├─ docs\                    使用教程、架构说明、移植教程、测试报告、已知问题与路线图
└─ dist\                    生产构建产物（Electron 加载）
```

## 3. 已实现功能（1.3 真实可用）

**多级菜单控件 `menu`（1.3 新增，第 22 种控件）**
- **菜单树模型**：`MenuEntry { id, label, action, pageId?, variableId?, value?, functionName?, children? }`；含非空 `children` 的条目为子菜单节点（自动忽略动作），叶子条目可执行 `none`（无动作）/ `goto_page`（跳转页面）/ `go_back`（返回上一页）/ `set_var`（设变量）/ `call_c`（调用 C 函数）；上限 **6 级嵌套 / 64 个菜单项**，标题与单项文字上限 64 字符。
- **属性面板菜单树编辑器**：根标题、根页面是否显示返回按钮；树形列表按层级缩进，可加顶级项/子项/同级项、改名、上移/下移、删除，并为叶子条目选择动作与目标（页面下拉、变量下拉 + 值输入、C 函数名输入）；新增子项时父项自动转为子菜单节点并清理其动作专属字段；删除页面/变量时自动清理菜单中的引用（工程校验对未解析的页面/变量/非法函数名报 error）。
- **设计画布与 SVG 预览**：Konva 绘制标题栏、`<` 返回图标、条目、子菜单 `>` 箭头、分隔线与空菜单提示；属性修改实时刷新。
- **运行预览交互**：预览按根标题/路径渲染当前层级，点击子菜单进入下一级、点击 `<` 返回上一级；根层返回按钮不弹栈（与 LVGL `lv_menu` 一致）；叶子条目执行动作（跳转页面、返回、设变量、调用 C 函数记录计数与日志）；预览「控件状态」显示菜单层级/项数摘要；重置仿真回到根层。
- **导出 LVGL 8.3 `lv_menu`**：每级生成 `lv_menu_page_create(parent, "标题")`（空标题根页面传 `NULL` 隐藏标题），根对象 `lv_menu_set_mode_header(o, LV_MENU_HEADER_TOP_FIXED)`、`lv_menu_set_mode_root_back_btn(o, ENABLED|DISABLED)`（在 `lv_menu_set_page` 之前调用）、`lv_menu_set_page(o, rootVar)`；条目为 `lv_menu_cont_create(page)` + 标签 + 子菜单 `>` 箭头，子菜单通过 `lv_menu_set_load_page_event(o, cont, childVar)` 挂载下一页；叶子条目加 `LV_OBJ_FLAG_CLICKABLE` 并由 `ui_events_bind(cont, LV_EVENT_CLICKED, evId)` 复用 `ui_events.c` 执行动作（`call_c` 函数自动进入 `ui_user_weak.c` 弱符号桩）。字体子集自动收集标题/条目/`>` 与返回图标 `LV_SYMBOL_LEFT`（U+F053）；`lv_conf.example.h` 与导出 README 注明开启 `LV_USE_MENU 1` 与 `LV_USE_THEME_DEFAULT 1`。
- **真实验证**：`exports/v13-export.zip` + `scripts/lvgl_harness_v13.c` 在真实 LVGL 8.3.11 宿主上运行 **91 项断言**（菜单对象与尺寸样式、根页面返回按钮、逐级进入/返回、标题与 `LV_SYMBOL_LEFT` 图标、叶子 `call_c`/`set_var` 计数与变量值、`goto_page` 页面跳转、`go_back` 返回、禁用根返回菜单、空标题隐藏、堆峰值），全部通过。

**矢量图形与自定义图形（1.2 新增）**
- **shape 图形控件（第 21 种控件）**：10 种图形种类 `rect` 矩形 / `roundRect` 圆角矩形 / `ellipse` 椭圆 / `triangle` 三角形 / `diamond` 菱形 / `star` 星形 / `hexagon` 六边形 / `arrow` 箭头 / `line` 直线（可多段折线）/ `polygon` 自定义多边形。属性面板可选择种类、设置旋转角（0~359°）、圆角半径、填充/边框色与透明度、直接编辑归一化顶点文本；画布上选中图形后可直接**拖拽顶点手柄**（旋转后的图形自动逆变换，拖动期间不写撤销历史，一次撤销回到拖动前）。
- **扩展中心（自定义图形编辑器）**：入口在顶部「工具 → 扩展中心」、顶栏快捷图标、控件库「图形控件」组底部与属性面板「扩展图形库」按钮。三栏布局：图形库列表（保存/删除/重命名）、内置 5 个预设（对勾 / 闪电 / 心形 / 标注框 / 齿轮）、SVG 矢量编辑器（移动/添加顶点模式、0.05 网格吸附、加点/删点/清空、拖拽顶点、右侧坐标精确输入、闭合/开放切换、最多 96 个顶点）；支持「插入到画布」生成 shape 控件，或「应用到选中图形控件」；图形库保存在工程 JSON 的 `customShapes` 中，随工程保存/打开。
- **统一几何、三端一致渲染**：设计画布（Konva）、运行预览（SVG `ShapeSvg`）与导出的 LVGL 8.3 代码共用 `shapes.ts` 的归一化顶点几何与旋转。导出时矩形/圆角矩形直接使用 LVGL 原生对象样式（支持圆角/边框）；其余图形生成透明对象 + `LV_EVENT_DRAW_MAIN` 绘制回调：`lv_draw_polygon` 填充 + `lv_draw_line` 逐边描边（带圆角端点）、箭杆画线 + 三角箭头填充、直线/折线逐段画线，**不额外占用绘制缓冲**。
- **LVGL 8.3 限制的工程化处理**：`lv_draw_polygon` 只支持凸多边形且同时激活的线段掩码受 `_LV_MASK_MAX_NUM`（16）限制。导出时**顶点数 ≤ 8 的凸多边形单次绘制；凹多边形（星形/心形/闪电/标注框/齿轮等）与顶点数 > 8 的凸多边形（如 32 段椭圆）用耳切法剖分为三角形逐个填充**，已在真实 LVGL 8.3.11 中做像素级验证（含星形/闪电的凹口不被误填）。仓库保留 `exports/v12-export.zip` 与 `scripts/lvgl_harness_v12.c` 可复现。

**串口调试助手（1.2 新增）**
- 顶部「工具 → 串口调试」或顶栏快捷图标打开：左侧显示当前工程的通信映射、快捷请求帧（变量 → 寄存器，来自 `listDebugFrames`，选中即填入完整 RTU/TCP 帧并自动关闭 CRC 追加）、最近一次解码结果与当前连接变量；右侧为收发日志（TX/RX/系统/解码/错误分色）与发送区（HEX/文本、自动追加 CRC16、Enter 发送、填入示例请求帧、清空）。
- **回环模拟模式（默认，无需硬件）**：内置 Modbus 从站 `loopbackModbusSlave`，支持 RTU FC01~06（含异常响应）与 TCP FC01~04；按 250 ms 时间步进模拟寄存器值（0.1 缩放等），响应经与导出工程同源的 `decodeResponseForBinding` 解码显示原始值/换算值与十六进制。非法 HEX、不完整帧、非 Modbus 文本帧都会给出明确错误日志，不会崩溃。
- **真实串口模式**：通过浏览器 Web Serial（`navigator.serial`）选择并打开串口（波特率/数据位/校验/停止位，默认取自工程连接配置），持续读取字节流并用 `extractModbusFrames` 按 Modbus RTU/TCP 切帧后解码；环境不支持或未连接时给出明确提示。Electron 主进程已为 Web Serial 启用权限与串口选择框（单设备自动选中，多设备弹选择框）。
- **边界**：Web Serial 仅 Chromium 内核（Chrome / Edge / Electron）支持，Firefox 不可用；串口参数在弹窗内临时调整，不回写工程连接；不做 DTR/RTS 流控与串口自动重连。

**3D 姿态与陀螺仪模拟（1.2 新增，仅仿真调试）**
- 顶部「工具 → 3D 姿态 / 陀螺仪模拟」或顶栏快捷图标打开：Canvas 2D 软件渲染的 3D 姿态场景（地面网格、按深度排序的 PCB 六面、MCU/IMU 贴片、随姿态旋转的坐标轴），支持在画布上拖拽：水平拖 → Yaw、垂直拖 → Pitch、Shift + 垂直拖 → Roll。
- MPU6050 风格 9 通道：三轴姿态角 `roll/pitch/yaw`、加速度 `ax/ay/az`（重力在机体轴上的投影）、角速度 `gx/gy/gz`（前后帧角度差分）。三种模式：手动姿态、正弦摆动（可调幅度 0~90°）、匀速旋转（可调周期 400~12000 ms），支持暂停/继续与重置。
- 每个通道可映射到工程变量（保存在工程 JSON 的 `imuSim` 配置中，仅覆盖 int / float / bool 变量）。运行预览时 `tickRuntime` 每帧按模式推进姿态并写入映射变量，绑定这些变量的控件同步刷新；预览调试面板新增「姿态」标签（3D 场景 + 九通道读数 + 映射目标），弹窗「应用并运行预览」可直接跳转。
- **边界**：仅用于界面仿真与调试，**不生成 IMU 硬件驱动代码**，也不读取真实传感器；实机请在 `ui_user.c` 中对接真实 MPU6050 / ICM 后写入同名变量。

**设计器**
- **22 种控件**：Label、Button、Image、Switch、Slider、Bar、Arc、LED、Value、Dropdown、Checkbox、Panel、Chart、Textarea、Keypad + 1.1 新增 **Table 表格、Calendar 日历、QRCode 二维码、Roller 滚轮、List 列表** + 1.2 新增 **Shape 矢量图形** + 1.3 新增 **Menu 多级菜单**。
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
- 运行时引擎驱动变量模拟（含 CSV/表达式）、事件/动作、**逻辑流程**、只读与双向绑定、**陀螺仪仿真映射**、页面导航历史；新控件可交互（表格/日历翻月选日/滚轮滚动/列表项选中/二维码显示、矢量图形 SVG 渲染、**1.3 多级菜单逐级进入/返回/执行动作**）。
- 调试面板：事件日志、变量监控、控件状态、C 函数调用统计、**流程执行统计**、**通信连接与请求帧预览**、**姿态（3D 场景 + 九通道读数）**；暂停/继续、单步 0.1 s、重置、退出。
- 说明：仿真器不执行 `ui_user.c`（只记录调用次数与日志），绘制是 DOM 近似而非 LVGL 逐像素一致。

**导出 LVGL 8.3 C 工程**
- 基础输出 `TouchUI/`：`ui.c/ui.h`、`ui_theme.h`、`ui_events.c/.h`、`ui_variables.c/.h`、`ui_user.c/.h`、`ui_user_weak.c`、`screens/screen_*.c`、`images/*.c`、`fonts/*.c`、`port/*`、`README.md`。
- 按需输出：使用逻辑流程时生成 `ui_flows.c/.h`；使用 CSV/表达式变量时生成 `ui_replay.c/.h`；配置通信映射时生成 `ui_comm.c/.h`；使用多级菜单时页面代码使用 `lv_menu`（需 `LV_USE_MENU 1`，1.3）；按需 `#include` 已由 `ui.h` 自动处理。
- 导出弹窗统计、文件树、源码预览、校验警告；ZIP 可下载（浏览器）或经原生保存对话框保存（Electron）。
- 1.1 实测：示例工程导出 **31 个文件**（ZIP ≈ 345 KB，含 `ui_theme.h`）；1.1 验证夹具导出 24 个文件；三个模板各导出 23~24 个文件且 `validateProject` 0 错误 0 警告。

**桌面应用（Electron）**
- 原生 Windows 应用，生产模式加载 `dist/index.html`；`contextIsolation=true`、`nodeIntegration=false`、`sandbox=true`、禁止新窗口与任意外部导航。
- 原生菜单、原生打开/保存 `.touchui.json` 与导出 ZIP 对话框、单实例锁与命令行传入 JSON 打开、userData 位于 `D:\TouchUI Studio\userdata\electron`、导出默认目录 `D:\TouchUI Studio\exports`。
- Web Serial：主进程为默认会话设置串口权限与 `select-serial-port` 选择框（1.2）。
- 打包产物：`release\TouchUI Studio-Setup-1.3.0.exe`（82,538,228 B，NSIS 安装器）、`release\TouchUI Studio-Portable-1.3.0.exe`（82,310,135 B，便携版）、`release\win-unpacked\`（1.3.0 已重新打包，1.0/1.1/1.2 安装包保留在 release 目录不进入 Git；打包版应用版本 1.3.0 已通过 13 项主链路检查）。

## 4. 未实现 / 部分实现（如实列出）

| 项目 | 状态 | 说明 |
| --- | --- | --- |
| 类 Node-RED 的逻辑节点画布 | ✅ 已实现（1.1） | 9 种节点、连线、条件双分支、定时器、延时、调 C、仿真与 LVGL 8.3 导出；不支持循环/子流程/并行、表达式节点（条件仅与常量比较） |
| AI 服务商接入 | ✅ 已实现（1.1，自带 Key） | OpenAI 兼容 `/chat/completions`，无内置 Key、无离线模型；需联网与 CORS；Key 仅存 localStorage |
| 自定义矢量图形 / 图形编辑器 | ✅ 已实现（1.2） | 10 种内置图形 + 自定义多边形/折线、拖拽顶点、扩展中心图形库、三端一致渲染与 LVGL 绘制回调；凹多边形/高顶点凸多边形自动三角剖分；半透明凹填充可能有极细接缝 |
| 串口调试助手 | ✅ 已实现（1.2） | 回环 Modbus RTU/TCP 从站 + Web Serial 真实串口（Chromium 内核）；不含保存日志到文件、自动重连、DTR/RTS 流控 |
| 3D 姿态 / 陀螺仪模拟 | ✅ 已实现（1.2，仅仿真） | Canvas 2D 3D 场景 + 9 通道 + 3 种模式 + 变量映射 + 预览姿态面板；不读取真实 IMU，不生成硬件驱动 |
| 插件市场 / 插件系统 | ❌ 未实现 | 无第三方插件加载机制（1.2 的「扩展中心」是工程内图形库，不是第三方代码插件） |
| 在线模板市场 / 组件变体 | ❌ 未实现 | 仅内置 3 个离线模板；无在线市场、无主组件/实例变体 |
| 自动布局（Flex/Grid） | ✅ 已实现（1.1） | 面板 Flex/Grid、子控件归属、画布/仿真/导出统一布局；不支持 wrap 换行、Grid 跨行跨列编辑、嵌套滚动容器 |
| 设计令牌 / 主题系统 | ⚠️ 部分实现 | 11 个**颜色**令牌 + 多主题 + `ui_theme.h`；字号/圆角/间距令牌未实现，导出不生成运行时主题切换函数 |
| 通信协议抽象 | ⚠️ 部分实现 | Modbus RTU/TCP 帧编解码 + 点表 + 导出与仿真预览；不含硬件驱动与轮询调度，UART/CAN 仅占位 |
| 多级菜单控件 `menu` | ✅ 已实现（1.3） | 树形菜单项 N 级子菜单（上限 6 级 / 64 项）、根标题与根返回按钮、属性面板菜单树编辑、预览逐级交互、导出 `lv_menu`（`LV_USE_MENU 1`）；叶子动作仅 goto_page / go_back / set_var / call_c / none；无侧边栏/图标/勾选、不支持变量绑定与条目文本动态更新 |
| 更多控件库 | ⚠️ 部分实现 | 22 种控件（1.3 新增多级菜单 `menu`；1.2 新增矢量图形 `shape`；另有 table/calendar/qrcode/roller/list）；无旋钮、组合仪表、LED 数码管、Tab/滚动容器等 |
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
- **多级菜单实机效果（1.3）**：导出使用 LVGL 8.3 `lv_menu`，需在 `lv_conf.h` 开启 `LV_USE_MENU 1`，并建议保持 `LV_USE_THEME_DEFAULT 1`（或自行给菜单页面/条目设置样式）；标题/条目中文与返回图标（`LV_SYMBOL_LEFT`，U+F053）需要包含对应字形的字体（内置子集/导入字体）；`lv_menu_set_load_page_event` 内部会为每个子菜单项分配事件数据、页面/返回按钮也占对象，堆内存需求高于普通标签控件，请在实机用 `lv_mem_monitor()` 确认；返回按钮只在 `lv_menu_back_btn_is_root()` 判定非根层时弹栈（根层点击不返回上一页，与 LVGL 行为一致）。
- **Flex/Grid 实机布局**：不同 `lv_conf.h`、字体与实际控件文字长度下子项位置可能与 PC 验证夹具不同，请在目标屏确认。
- **通信与回放**：Modbus RTU/TCP 的串口/网口收发需在 BSP 中调用 `ui_comm_build_request()` / `ui_comm_parse_response()` / `ui_comm_apply_value()` 并组织轮询线程；UART/CAN 自定义协议需自行实现；CSV/表达式回放定时器（10 ms `ui_replay_t`、CSV 间隔）在低主频 MCU 上的定时精度需实测。
- **逻辑流程**：定时器/延时节点在真实 LVGL 主循环中的触发精度、与触摸事件并发时的执行顺序。
- **矢量图形实机渲染**：矩形/圆角矩形直接使用 LVGL 对象样式，其余图形为 `LV_EVENT_DRAW_MAIN` 回调矢量绘制；已用真实 LVGL 8.3.11 源码在 PC 上做像素级校验，但**未在真实屏上验证**。低主频 MCU 上复杂图形（尤其 32 段椭圆、28 点心形等被剖分为 26~30 个三角形的图形）每帧会多次调用 `lv_draw_polygon`，建议减少数量或降低顶点数；凹多边形使用不透明填充以避免三角形公共边的抗锯齿细缝。
- **串口调试**：回环模式只在浏览器内模拟，不能替代真实 RS485/串口设备时序验证；Web Serial 真实串口需要 Chromium 内核浏览器/Electron 桌面版，且在 Windows 上依赖系统串口驱动；未在真实硬件上验证收发时序、断线重连与粘包边界。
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
