# TouchUI Studio 1.0.0

面向嵌入式触摸屏的**可视化 UI 设计与 LVGL 8.3 代码生成平台**：在 Windows 上像使用 Figma 一样拖拽设计界面、像使用 Node-RED 一样用事件/动作编排交互（当前为“控件事件 + 动作列表”，非节点画布）、像工业 HMI 一样模拟设备运行，并一键导出可在 **STM32 + LVGL 8.3.11** 上编译运行的完整 C 工程。

> 所有文件（工程、依赖、导出、用户数据、安装包）均位于 `D:\TouchUI Studio`。
> 导出目标固定为 **LVGL 8.3.x（实测 8.3.11）**，不兼容 LVGL 9 API。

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
npm run test              # Vitest 单元测试：4 个文件 50 项（runtime / geometry / projectIO / codegen）
npm run verify:e2e        # Playwright + 本机 Chrome：79 项真实浏览器交互检查，并导出 exports/example-export.zip
npm run verify:lvgl       # 用 vendor/lvgl-8.3.11 真实源码编译导出工程 + 宿主机运行测试（93 项断言）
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
│  ├─ components\           编辑器 UI（TopBar / LeftPanel / DesignCanvas / RightPanel / PreviewSimulator / Modals / KonvaWidget）
│  ├─ core\                 纯逻辑核心
│  │  ├─ codegen\           页面/事件/变量/字体/图片/工程文件生成器
│  │  ├─ runtime.ts         实时仿真引擎（与 UI 解耦，可单测）
│  │  ├─ geometry.ts        吸附/参考线/缩放/边界限制
│  │  ├─ projectIO.ts       zod 校验、JSON 读写、版本迁移、快照/最近工程
│  │  ├─ exportProject.ts   导出流程编排与 ZIP 打包
│  │  ├─ example.ts         内置「工业电机控制面板」示例（3 页面 / 98 控件 / 11 变量）
│  │  ├─ fileOps.ts         浏览器下载 / Electron 原生保存桥接
│  │  └─ desktop.ts         Electron preload 桥类型
│  └─ store\editorStore.ts  zustand 状态、撤销重做、自动保存、复制粘贴、对齐等
├─ electron\                Electron 主进程 main.cjs 与 preload.cjs
├─ scripts\                 验证与工具脚本（见上）及 LVGL/ARM 测试入口
├─ vendor\lvgl-8.3.11\      真实 LVGL 8.3.11 源码（仅用于验证编译）
├─ vendor\fonts\            Noto Sans SC 源字体（SIL OFL 1.1）
├─ public\fonts\            内置子集字体 TouchUI-Example-CN.otf（OFL）
├─ exports\                 验证产物：example-export.zip、e2e/perf 结果、build-lvgl / build-arm / build-e2e / build-perf / build-electron
├─ release\                 electron-builder 产物（安装包 / 便携版 / win-unpacked）
├─ screenshots\             自动化验证截图
├─ userdata\electron\       Electron 用户数据（userData）
├─ docs\                    使用教程、架构说明、移植教程、测试报告、已知问题与路线图
└─ dist\                    生产构建产物（Electron 加载）
```

## 3. 已实现功能（当前版本真实可用）

**设计器**
- 15 种控件：文本 Label、按钮 Button、图片 Image、开关 Switch、滑动条 Slider、进度条 Bar、圆形仪表 Arc、LED、数值 Value、下拉框 Dropdown、复选框 Checkbox、容器 Panel、折线图 Chart、输入框 Textarea、数字键盘 Keypad。
- 深色/浅色主题、可拖动调整左右面板宽度、面板显隐、自适应/缩放/平移画布、点阵网格、对齐吸附、智能参考线、框选与多选、拖拽添加控件（点击控件库或拖入画布）、图层排序/锁定/隐藏/重命名、复制/粘贴/原地复制/删除、方向键微调（Shift 8px）、撤销/重做（60 步）、对齐/分布、屏幕预设（480×272 / 800×480 / 自定义 64–4096、横竖屏、RGB565）。
- 属性面板：位置尺寸、透明度、背景/边框/圆角/阴影、文本与字号字体对齐、数值小数位与单位、范围与步长、图表初始数据等。
- 事件与动作：点击/长按/按下/松开/数值改变 5 种触发器；跳转页面、返回、改文字、改颜色、显隐、设变量、变量加减、调用 C 函数 8 种动作，可组合多动作。
- 全局变量：int / float / bool / string，初始值、单位、说明，正弦/斜坡/随机/手动模拟源；控件只读/双向绑定；可设启动页。
- 素材：导入图片（PNG/JPG/WebP/SVG/BMP/GIF 等，浏览器解码）转 RGB565（含透明度版本）；导入 TTF/OTF 字体并在导出时按项目实际用字生成 LVGL 4bpp 位图字体子集。
- 工程管理：新建空白/示例、自动保存（localStorage）、保存/另存为 `.touchui.json`、打开 JSON（含校验与旧版补全警告）、最近工程、最多 12 个本地版本快照（创建/恢复/删除/导出）、工程重命名。
- 用户代码：编辑 `ui_user.c / ui_user.h`，导出时保留；未实现的被调用函数自动生成弱符号空桩（`ui_user_weak.c`），实机在 `ui_user.c` 中实现同名强符号即可覆盖。
- 快捷键：`Ctrl+N/O/S/Shift+S/E/Z/Shift+Z/Y/C/X/V/D/A/G/Shift+G/0/1/=/-`、`F5` 预览、`Delete`、`?` 帮助、`Esc`、方向键。完整列表见 [docs/使用教程.md](docs/使用教程.md)。

**实时仿真器**
- 独立运行时引擎驱动变量模拟、事件/动作、只读与双向绑定、页面导航历史；控件可交互（按钮点击、滑块拖动、开关/复选框切换、下拉选择、输入框编辑、数字键盘追加/退格）。
- 调试面板：事件日志、变量监控（可手改手动变量）、控件状态、C 函数调用统计；暂停/继续、单步 0.1s、重置、退出。
- 说明：仿真器不执行 `ui_user.c`（只记录调用次数与日志），绘制是 DOM 近似而非 LVGL 逐像素一致。

**导出 LVGL 8.3 C 工程**
- 输出 `TouchUI/`：`ui.c/ui.h`、`ui_events.c/.h`、`ui_variables.c/.h`、`ui_user.c/.h`、`ui_user_weak.c`、`screens/screen_*.c`、`images/*.c`、`fonts/*.c`、`port/ui_port.h`、`port/ui_display_port.h`、`port/ui_touch_port.h`、`port/ui_port_template.c`、`port/lv_conf.example.h`、`README.md`。
- 导出弹窗统计（控件/页面/事件、变量/字体/图片、源码/位图/Flash/RAM 估算、ZIP 大小）、文件树、源码预览、校验警告；生成 ZIP 可下载（浏览器）或经原生保存对话框保存（Electron，默认 `D:\TouchUI Studio\exports`）。
- 示例导出包实测：30 个文件、98 控件、3 页面、12 事件、11 变量、11 个字体子集、1 张图片，ZIP ≈ 343 KB。

**桌面应用（Electron）**
- 原生 Windows 应用，生产模式加载 `dist/index.html`；`contextIsolation=true`、`nodeIntegration=false`、`sandbox=true`、禁止新窗口与任意外部导航。
- 原生菜单（文件/编辑/视图/帮助）、原生打开/保存 `.touchui.json` 与导出 ZIP 对话框、单实例锁与命令行传入 JSON 打开、userData 位于 `D:\TouchUI Studio\userdata\electron`、导出默认目录 `D:\TouchUI Studio\exports`。
- 打包产物：`release\TouchUI Studio-Setup-1.0.0.exe`（NSIS 安装器，约 82.5 MB）、`release\TouchUI Studio-Portable-1.0.0.exe`（便携版，约 82.2 MB）、`release\win-unpacked\`。

## 4. 部分实现 / 未实现（与扩展规格的差距，如实列出）

| 项目 | 状态 | 说明 |
| --- | --- | --- |
| 类 Node-RED 的逻辑节点画布 | ❌ 未实现 | 当前为“事件 + 顺序动作列表”，不支持条件分支、连线、循环、表达式、定时器节点 |
| AI 服务商接入（OpenAI/Claude 等） | ❌ 未实现 | 无任何在线/离线 AI 调用，应用可完全离线运行 |
| 插件市场 / 插件系统 | ❌ 未实现 | 无第三方插件加载机制 |
| 组件变体 / 模板市场 | ❌ 未实现 | 仅内置 1 个工业电机示例；新建弹窗中“更多工业模板”明确标注规划中且不可用 |
| 自动布局（Flex/Grid 设计器） | ❌ 未实现 | 生成代码全部为绝对坐标定位，无自动布局引擎 |
| 设计令牌 / 主题系统 | ⚠️ 部分实现 | 仅编辑器深/浅两套主题；控件颜色为每控件属性，无全局令牌/主题切换导出 |
| 通信协议抽象（Modbus/串口/CAN 等） | ❌ 未实现 | 仅提供离线占位提示与模拟器，不含任何硬件通信协议栈 |
| 更多控件库 | ⚠️ 部分实现 | 15 种常用基础控件，无表格、列表、菜单、日历、二维码、仪表盘组合控件等 |
| LVGL 9.x 支持 | ❌ 未实现 | 仅面向 LVGL 8.3.x；9.x API 不兼容 |
| SQLite 工程存储 | ❌ 未替代 | 使用 JSON 文件 + localStorage（自动保存/最近工程/快照） |
| 16+ 变量类型 / 结构体 / 数组 | ❌ 未实现 | 仅 int / float / bool / string 四种标量 |
| CSV 数据回放 / 脚本引擎 | ❌ 未实现 | 仅正弦/斜坡/随机/手动变量模拟 |
| 性能目标“1000 控件流畅编辑” | ⚠️ 部分达成 | 平移画布已优化（8 步 163 ms）；全选、缩放、整体移动 1000 控件各约 0.2–1.4 s，未达全程 60 FPS；详见测试报告与路线图 |
| 自定义应用图标 / 代码签名 | ❌ 未实现 | 使用 Electron 默认图标，安装包未签名（SmartScreen 可能提示） |
| `.touchui.json` 系统文件关联 | ❌ 未实现 | 通过菜单/对话框/命令行参数打开，未写入注册表关联 |

## 5. 需要实机验证的部分（PC 上无法替代）

- LCD 控制器/总线（FSMC/SPI/RGB/DMA）与背光初始化：`port/ui_display_port.h`、`port/ui_port_template.c` 中相关函数均为带 TODO 的模板。
- 触摸芯片读取与坐标校准（I2C/SPI/ADC）：`ui_touch_port_read()` 当前占位返回 `false`。
- 1 ms 节拍 / FreeRTOS 集成、中断优先级、DMA 与 LVGL flush 同步。
- `Motor_Start` 等用户 C 函数在真实外设上的行为；生成的 `ui_user_weak.c` 仅保证未实现时可链接。
- 实际 Flash/RAM 占用、帧率、触摸手感与长时间稳定性。ARM 交叉编译结果（`text+data` = 536,845 B ≈ 524 KiB Flash、`data+bss` = 131,608 B ≈ 128.5 KiB RAM，含 11 个字体子集、64 KB LVGL 堆与 64 KB 40 行绘制缓冲及测试入口）只是链接期数字，需按实际 MCU 型号、LCD 与 `lv_conf.h` 复核。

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
- 主要依赖：React 18.3.1、react-konva 18 / konva 9、zustand 5、immer 10、zod 3、jszip 3、opentype.js、lucide-react、Vite 6、TypeScript 5.7、Vitest 2、Electron 31、electron-builder 24。
