# 移植教程：在 STM32 上运行导出的 LVGL 8.3 工程（Keil MDK / STM32CubeIDE / ARM GCC）

> 目标平台示例：正点原子 ALIENTEK 4.3 英寸 TFTLCD（800×480，RGB565）+ STM32（Cortex-M4 示例编译选项）
> 本教程中所有标注 **TODO / 示例** 的代码都是**需要你按实际板卡实现的骨架**，不是可直接运行的驱动。TouchUI Studio **没有**任何具体主控、LCD 控制器、触摸芯片或总线时序的内置实现，也**没有在真实开发板上运行验证**；仓库中已完成的是 PC 宿主端真实 LVGL 8.3.11 运行测试与 ARM GCC 交叉编译链接验证（见 [测试报告.md](测试报告.md)）。

---

## 1. 先确认你的硬件（不要照抄）

正点原子 4.3 寸 TFTLCD 模块存在不同版本/批次，所用的 **LCD 驱动 IC**、**触摸 IC**、**接口方式**（FSMC/8080 并口、SPI、RGB 接口等）以及 **背光/复位引脚** 可能不同。开始前请从以下渠道确认并记录：

1. 你手里模块的**原理图 / 产品页说明**：LCD 控制器型号、触摸控制器型号（电阻触摸通常是 ADC/SPI 触摸 IC，电容触摸通常是 I2C 触摸 IC）、接口类型与引脚。
2. 厂商**标准例程**（如“TFTLCD 显示实验”“触摸屏实验”）中实际使用的初始化序列、写窗口函数、写像素/读点函数、触摸读取函数。
3. 你所使用**主控的具体型号**（决定 HAL 头文件、SRAM/Flash 容量、SysTick 配置、是否带 FPU、是否有 CCM RAM）。
4. 屏幕像素格式：RGB565、**高位在前还是低位在前**（决定 `LV_COLOR_16_SWAP`）。

> 本导出工程按 **800×480、RGB565、小端像素** 生成图片（`port/ui_display_port.h` 中的 `color_swap = 0`）。

---

## 2. 准备材料

| 材料 | 说明 |
| --- | --- |
| 导出 ZIP（`TouchUI/` 目录） | 由 TouchUI Studio「导出 LVGL 工程」生成并保存，例如 `D:\TouchUI Studio\exports\example-export.zip` |
| LVGL 8.3.x 源码 | 必须是 **8.3.x**（实测 8.3.11）。仓库内 `vendor\lvgl-8.3.11` 可直接复制给固件工程使用；注意导出 ZIP 本身不含 LVGL 源码 |
| 固件工程 | 由 CubeMX / CubeIDE / Keil 或厂商 BSP 例程创建，已能点亮 LCD、读取触摸并运行主循环 |
| 工具链 | Keil MDK（AC5 或 AC6）、STM32CubeIDE（内置 arm-none-eabi-gcc），或独立 ARM GNU Toolchain |

解压 ZIP 后把整个 `TouchUI/` 文件夹复制到固件工程中（例如 `Core/TouchUI` 或工程根目录 `TouchUI`），保持内部目录结构不变（`screens/`、`fonts/`、`images/`、`port/`）。

```
TouchUI/
├─ ui.c / ui.h                  ui_init()、页面缓存、ui_nav_to_page()、ui_nav_back()
├─ ui_theme.h                   当前设计令牌主题解析后的颜色宏（UI_COLOR_PRIMARY 等，可在 ui_user.c 引用）
├─ ui_events.c / ui_events.h    事件回调、动作执行、ui_keypad_apply()
├─ ui_variables.c / .h          全局变量、setter、双向绑定同步
├─ ui_flows.c / ui_flows.h      （按需生成）逻辑流程节点函数、定时器/延时节点、启动入口 ui_flows_init()
├─ ui_replay.c / ui_replay.h    （按需生成）表达式脚本与 CSV 回放定时器、ui_replay_init() / ui_replay_tick()
├─ ui_comm.c / ui_comm.h        （按需生成）寄存器映射表、Modbus RTU/TCP 帧编解码、ui_comm_apply_value()
├─ ui_user.c / ui_user.h        你的硬件逻辑（protected，重新导出时保留工程内保存的内容）
├─ ui_user_weak.c               被事件调用但未在 ui_user.c 实现的函数弱符号空桩
├─ screens/screen_<key>.c       每个页面一个文件
├─ fonts/ui_font_*.c            LVGL 4bpp 位图字体子集（UTF-8 中文字形）
├─ images/ui_img_*.c            LV_IMG_CF_TRUE_COLOR(_ALPHA) 位图
└─ port/
   ├─ ui_port.h                 日志 + 显示 + 触摸公共头
   ├─ ui_display_port.h         显示适配接口（你要实现）
   ├─ ui_touch_port.h           触摸适配接口（你要实现）
   ├─ ui_port_template.c        可直接编译的占位模板（需你补全）
   └─ lv_conf.example.h         与生成代码匹配的 lv_conf.h 关键配置参考
```

> 1.1 起 `ui_theme.h` 总会生成；`ui_flows.*` / `ui_replay.*` / `ui_comm.*` 仅在工程中确实使用了逻辑流程 / 变量回放（expr、csv）/ 通信连接时才生成。如果导出包中没有某个文件，工程里就不要把对应 `.c` 加入编译。

---

## 3. 配置 `lv_conf.h`（必读）

以 LVGL 8.3 官方 `lv_conf_template.h` 为底稿生成 `lv_conf.h`，或至少确保以下选项与导出工程一致（完整参考见 `TouchUI/port/lv_conf.example.h`）：

| 配置项 | 建议值 | 原因 / 注意 |
| --- | --- | --- |
| `LV_COLOR_DEPTH` | `16` | 生成代码与图片按 RGB565 输出 |
| `LV_COLOR_16_SWAP` | `0`（先按 0 调试） | 图片为小端 RGB565；若你的 LCD 控制器要求高字节在前，改 `1` 后需在实机复核颜色与字体渲染 |
| `LV_COLOR_SCREEN_TRANSP` | `0` | 不需要屏幕透明 |
| `LV_MEM_CUSTOM` | `0`（先用 LVGL 内置堆） | 也可改 `1` 使用自己的 `malloc/free` |
| `LV_MEM_SIZE` | `(48U * 1024U)` 起，推荐 `64U * 1024U` | 示例工程控件多、字体多；`lv_conf.example.h` 为 48 KB，仓库 ARM 验证用 64 KB。SRAM 紧张时先看 `lv_mem_monitor()` |
| `LV_DISP_DEF_REFR_PERIOD` | `30`（ms） | 默认刷新周期 |
| `LV_INDEV_DEF_READ_PERIOD` | `30`（ms） | 默认输入扫描周期 |
| `LV_SPRINTF_USE_FLOAT` | **`1`** | **必须开启**：数值控件/浮点变量使用 `%.0f`、`%.1f` 等格式化，关闭后浮点文本会丢失小数甚至显示异常（如 `32.0℃` 变成 `℃`） |
| `LV_TICK_CUSTOM` | `1` 或 `0` | 见下一节；用 `HAL_GetTick()` 时填 `1` |
| `LV_DRAW_COMPLEX` | `1` | 圆角、阴影、弧线（Arc）、渐变、透明样式需要 |
| `LV_USE_FONT_COMPRESSED` | `0` | 生成字体是**未压缩** 4bpp 位图 |
| `LV_FONT_MONTSERRAT_14`（及用到的字号） | `1` | `lv_conf.example.h` 使用 14 号为默认字体；纯中文界面可保留，但注意不要依赖默认字体显示中文（默认字体无中文字形） |
| `LV_FONT_DEFAULT` | `&lv_font_montserrat_14` | 生成控件都显式指定了字体；默认字体仅兜底 |
| 控件开关 | `LV_USE_LABEL / BTN / IMG / SWITCH / SLIDER / BAR / ARC / CHECKBOX / DROPDOWN / CHART / TEXTAREA / KEYBOARD` 均 `1` | 数字键盘是自定义按钮矩阵 + `lv_textarea` 操作，不依赖 `lv_keyboard`，但保留无妨 |
| 1.1 新控件开关 | `LV_USE_TABLE 1`、`LV_USE_CALENDAR 1`、`LV_USE_CALENDAR_HEADER_ARROW 1`、`LV_USE_CALENDAR_HEADER_DROPDOWN 1`、`LV_USE_ROLLER 1`、`LV_USE_LIST 1`、`LV_USE_QRCODE 1` | 工程用到 table / calendar / roller / list / qrcode 时必须开启；`LV_USE_QRCODE` 依赖 LVGL 内置的 `qrcodegen`（`src/extra/libs/qrcode`），需把该目录的 `.c` 一并加入编译。未使用的新控件可关闭以省 Flash |
| 自动布局开关 | `LV_USE_FLEX 1`、`LV_USE_GRID 1` | 工程使用 Flex / Grid 容器时开启（LVGL 8.3 的 `lv_conf_template.h` 默认即为 `1`，请确认没有被你关闭；`lv_conf.example.h` 是部分配置的参考文件，未列出该项） |
| 1.3 多级菜单开关 | `LV_USE_MENU 1`，建议 `LV_USE_THEME_DEFAULT 1` | 工程使用 `menu` 控件时必须开启 `LV_USE_MENU`（`lv_menu` 内部还用到 Flex，需保持 `LV_USE_FLEX 1`）；默认外观来自默认主题，若关闭 `LV_USE_THEME_DEFAULT` 请在 `ui_user.c` 或生成的屏幕代码中自行给菜单页面/条目/标签设置样式 |
| `LV_USE_LOG` | `1`（调试期） | 发行可 `0`；`LV_LOG_PRINTF` 需实现 `printf` 输出或 `lv_log_register_print_cb` |
| `LV_DISP_ROT_MAX_BUF` 等 | 保持默认 | — |

注意事项：

- `lv_conf.h` 必须位于编译器的 include 路径中，并定义宏 `LV_CONF_INCLUDE_SIMPLE`（此时 LVGL 通过 `#include "lv_conf.h"` 查找）；或者把 `lv_conf.h` 放在 `lvgl/` 同级目录且不定义该宏（LVGL 会 `#include "../lv_conf.h"`）。**两种方式二选一**，不要同时放两份不同的 `lv_conf.h`。
- 示例工程使用 `LV_MEM_SIZE` 48–64 KB 只是起点：页面缓存、字体（11 个子集、327 KB 位图在 Flash，运行时只有少量 glyph 缓存）、控件对象数量都会影响堆峰值。请打开 `LV_USE_MEM_MONITOR`（或调用 `lv_mem_monitor()` 打印 `total_size / used / max_used / free`）在实机上确认。
- **RAM 预算**：除 LVGL 堆外还需要绘制缓冲（见第 5 节，例如 800×40 行缓冲 = 64,000 B）、主栈、HAL 与 FreeRTOS 开销。以 128 KB SRAM 的 MCU 为例会非常紧张，请改用更小的绘制缓冲（如 800×10 = 16,000 B）或换 SRAM 更大的型号；不要做超出芯片容量的承诺。

---

## 4. 节拍（Tick）配置

LVGL 需要毫秒级递增的 `lv_tick_get()`。常见三种做法（任选其一）：

### 方案 A：使用 STM32 HAL 的 1 ms SysTick（推荐，裸机）

```c
/* lv_conf.h */
#define LV_TICK_CUSTOM 1
#define LV_TICK_CUSTOM_INCLUDE "stm32f4xx_hal.h"   /* TODO: 改成你的系列头文件，如 stm32f1xx_hal.h */
#define LV_TICK_CUSTOM_SYS_TIME_EXPR (HAL_GetTick())
```

注意：只有 `HAL_Init()` 正确配置了 1 ms SysTick 且 `HAL_IncTick()` 在 SysTick 中断里被调用时，`HAL_GetTick()` 才会递增。

### 方案 B：在 SysTick 中断里调用 `lv_tick_inc(1)`

```c
/* lv_conf.h */
#define LV_TICK_CUSTOM 0

void SysTick_Handler(void)   /* CubeMX 工程通常在 stm32fxxx_it.c 的 HAL_SYSTICK_IRQHandler 中已调用 HAL_IncTick */
{
    HAL_IncTick();
    lv_tick_inc(1);          /* 需包含 lvgl.h；只在 HAL_IncTick 已存在时补这一行 */
}
```

### 方案 C：FreeRTOS（tick 频率必须为 1000 Hz，即 1 tick = 1 ms）

```c
/* lv_conf.h —— LV_TICK_CUSTOM_INCLUDE 只能包含一个头文件，FreeRTOS 的 task.h 需经自定义头文件引入 */
#define LV_TICK_CUSTOM 1
#define LV_TICK_CUSTOM_INCLUDE "ui_rtos_tick.h"
#define LV_TICK_CUSTOM_SYS_TIME_EXPR (xTaskGetTickCount())
```

```c
/* ui_rtos_tick.h（你自己新建的桥接头文件） */
#ifndef UI_RTOS_TICK_H
#define UI_RTOS_TICK_H
#include "FreeRTOS.h"
#include "task.h"
#endif
```

- 在 `FreeRTOSConfig.h` 中确认 `configTICK_RATE_HZ == 1000`；若为其他频率，请改用毫秒换算表达式（例如 `((uint32_t)xTaskGetTickCount() * 1000u / configTICK_RATE_HZ)` 并确认 32 位回绕行为）。
- LVGL 不是线程安全的：**所有 LVGL API（包括 `lv_timer_handler()` 与事件回调）应在同一个任务上下文调用**；不要在中断或其他任务里直接操作控件。需要从其他任务更新界面时，用队列/标志位通知 GUI 任务。

---

## 5. 实现显示适配（`port/ui_display_port.h`）

接口语义（详见导出目录 `TouchUI/port/ui_display_port.h`）：

| 函数 | 你要做的事 |
| --- | --- |
| `void ui_display_port_init(void)` | 初始化 LCD（GPIO、FSMC/SPI/RGB 总线、LCD 控制器、背光）——直接调用你板卡的 BSP 函数 |
| `const ui_display_info_t * ui_display_port_info(void)` | 返回面板信息（宽 800、高 480、color_depth 16、color_swap、controller 字符串） |
| `void ui_display_port_flush(const uint16_t * pixels, uint16_t x1, uint16_t y1, uint16_t x2, uint16_t y2)` | 把 `pixels` 按行优先写入 LCD 显存区域 `(x1,y1)-(x2,y2)`（闭区间），每像素 2 字节 RGB565 小端 |
| `void ui_display_port_wait(void)` | 若 flush 使用异步 DMA，在此等待上次传输完成；同步实现留空 |

### 5.1 FIFO / 窗口式 LCD 控制器（FSMC/8080 并口常见写法）

多数 SPI/8080 并口 TFT 控制器需要“设窗口 → 连续写像素”。**以下函数名仅为示意，请替换为你 BSP 中的真实函数**：

```c
/* port/ui_port_template.c —— 示意骨架，需按实际 BSP 补全 */
#include "ui_port.h"
#include "../ui.h"
#include "lcd.h"        /* TODO: 你的 LCD BSP 头文件（厂商例程提供） */

void ui_display_port_init(void)
{
    /* TODO: 若 main() 中已经调用过 LCD_Init()，这里可留空或只做幂等保护 */
    /* lcd_init(); */
}

void ui_display_port_flush(const uint16_t * pixels, uint16_t x1, uint16_t y1, uint16_t x2, uint16_t y2)
{
    uint32_t count = (uint32_t)(x2 - x1 + 1) * (uint32_t)(y2 - y1 + 1);

    /* TODO: 用你的 LCD 控制器“开窗/写 GRAM”函数，例如厂商 BSP 常见命名：
     *   LCD_Address_Set(x1, y1, x2, y2);
     *   LCD_WriteData_16Bit / LCD_Fill / 批量写GRAM函数;
     * 不要凭空使用本文件未定义的函数名。 */
    lcd_set_window(x1, y1, x2, y2);          /* TODO 替换 */
    lcd_write_pixels(pixels, count);         /* TODO 替换：注意若 BSP 只有单像素写函数，循环写会较慢 */
    ui_display_port_wait();                  /* 若使用异步 DMA */
}
```

提示：

- 如果 BSP 只提供单像素写函数，逐像素写 800×40 行也能工作但刷新较慢；建议在 BSP 中补充连续写或 DMA 传输。
- 如果 LCD 控制器地址/数据线由 FSMC 映射，确保写入的是 **16 位数据**，且不要改变 LVGL 生成的像素字节序；颜色明显错乱（如红蓝互换、花屏）时先检查：屏幕是否要求 `LV_COLOR_16_SWAP 1`、LCD 控制器是否被配置为 RGB565（而非 RGB888/BGR）、窗口坐标是否越界。
- **DMA 注意**：若 flush 使用 DMA，`pixels` 指向的 LVGL 绘制缓冲必须在 DMA 可访问的 RAM 中（部分 STM32 的 CCM RAM 不能被通用 DMA 访问）；在 DMA 完成前不要调用 `lv_disp_flush_ready()`，否则 LVGL 可能覆盖正在传输的缓冲。

### 5.2 在 LVGL 中注册显示驱动

在应用初始化处（例如 `main.c` 或 `lv_port_disp.c`）注册：

```c
#include "lvgl.h"
#include "ui.h"
#include "port/ui_port.h"

static void disp_flush_cb(lv_disp_drv_t * drv, const lv_area_t * area, lv_color_t * color_p)
{
    ui_display_port_flush((const uint16_t *)color_p, area->x1, area->y1, area->x2, area->y2);
    lv_disp_flush_ready(drv);   /* 若 flush 为异步 DMA，应在 DMA 完成回调/等待后调用本函数 */
}

void app_lvgl_disp_init(void)
{
    static lv_disp_draw_buf_t draw_buf;
    static lv_disp_drv_t disp_drv;
    /* 40 行部分缓冲：800 * 40 * 2 B = 64,000 B，按 SRAM 预算调整行数（如 10 行 = 16,000 B） */
    static lv_color_t buf[UI_SCREEN_WIDTH * 40];

    lv_disp_draw_buf_init(&draw_buf, buf, NULL, UI_SCREEN_WIDTH * 40);

    lv_disp_drv_init(&disp_drv);
    disp_drv.hor_res = UI_SCREEN_WIDTH;     /* 800 */
    disp_drv.ver_res = UI_SCREEN_HEIGHT;    /* 480 */
    disp_drv.flush_cb = disp_flush_cb;
    disp_drv.draw_buf = &draw_buf;
    lv_disp_drv_register(&disp_drv);
}
```

- 代码中 `lv_color_t` 在 `LV_COLOR_DEPTH 16` 下即 16 位 RGB565，可直接强转为 `const uint16_t *`（`ui_display_port_flush` 期望小端 RGB565；若你开启 `LV_COLOR_16_SWAP 1`，`lv_color_t` 的字节序会变化，需要在 flush 内适配或改用 LVGL 的方式处理）。
- 单缓冲即可；双缓冲可减少撕裂但占双倍 RAM。DMA 模式下 LVGL 在 `lv_disp_flush_ready()` 之后才复用缓冲。

---

## 6. 实现触摸适配（`port/ui_touch_port.h`）

| 函数 | 语义 |
| --- | --- |
| `void ui_touch_port_init(void)` | 初始化触摸芯片（I2C/SPI/ADC 等，调用你的 BSP） |
| `bool ui_touch_port_read(ui_touch_point_t * point)` | 读一个触摸点：**成功读到状态**（包括 `pressed=false` 的抬起状态）返回 `true`；本次总线无数据/未就绪返回 `false` |
| `uint8_t ui_touch_port_read_multi(ui_touch_point_t * points, uint8_t max_points)` | 多点预留；单点触摸可返回 0 或 1（模板未实现多点） |

```c
/* 示意骨架 */
bool ui_touch_port_read(ui_touch_point_t * point)
{
    if(point == NULL) return false;

    /* TODO: 替换为你的触摸 BSP 读取函数。例如厂商 BSP 常见形式：
     *   uint8_t tp_dev_sta = tp_dev.scan(0);
     *   if (tp_dev_sta == 0) { point->pressed = false; return true; }
     *   point->x = 屏幕方向与设计一致的坐标 (0..799);
     *   point->y = 屏幕方向与设计一致的坐标 (0..479);
     *   point->pressed = true;
     *   return true;
     * 请按你的触摸芯片协议与校准参数实现，并确认坐标系原点在左上角、与 ui_display_port_info() 宽高一致。
     */
    point->x = 0;
    point->y = 0;
    point->pressed = false;
    return false;   /* 占位：始终无触摸，避免伪造输入 */
}
```

注册输入设备：

```c
static void touch_read_cb(lv_indev_drv_t * drv, lv_indev_data_t * data)
{
    static ui_touch_point_t last = {0, 0, false};
    ui_touch_point_t p;
    if(ui_touch_port_read(&p)) {
        last = p;
    }
    data->point.x = last.x;
    data->point.y = last.y;
    data->state = last.pressed ? LV_INDEV_STATE_PRESSED : LV_INDEV_STATE_REL;
}

void app_lvgl_indev_init(void)
{
    static lv_indev_drv_t indev_drv;
    lv_indev_drv_init(&indev_drv);
    indev_drv.type = LV_INDEV_TYPE_POINTER;
    indev_drv.read_cb = touch_read_cb;
    lv_indev_drv_register(&indev_drv);
}
```

注意：

- `read_cb` 中返回 `false` 时 LVGL 会**沿用上一次**的坐标/按下状态，因此触摸芯片偶尔读失败不会误触发抬起，但若一直返回 `false` 则永远无输入。
- 若触摸方向与显示不一致（例如上下/左右镜像），在驱动里调整为与显示坐标一致（不要改 LVGL 控件坐标）。
- 电阻触摸需要校准：使用你 BSP 的校准函数/参数把原始 ADC 值映射到 800×480。
- 如果触摸按下后界面按钮没有反应：先用调试器确认 `touch_read_cb` 返回 `PRESSED` 且坐标落在控件区域内；再检查是否有全屏顶层对象（如背景 Panel）遮挡了控件（LVGL 8 子对象默认在其父对象之上；从示例工程修改时不要随意改层级）。
- 键盘/输入框依赖 `lv_textarea` 与自定义按键绑定；数字键盘在导出代码中通过 `ui_keypad_apply()` 直接操作输入框，不需要弹出系统键盘。

---

## 7. 启动顺序与主循环

`ui_init()` **不会**调用 `lv_init()`，也**不会**初始化时钟/GPIO/LCD/触摸；它依次执行：变量初始化 → `ui_user_init()` → 事件初始化 → `ui_replay_init()`（若生成）→ `ui_flows_init()`（若生成）→ `ui_comm_init()`（若生成）→ 加载启动页（`UI_START_PAGE`）。其中 `ui_flows_init()`/`ui_replay_init()` 会创建 `lv_timer`，因此必须在 `lv_init()` 与显示驱动注册之后调用。调用顺序必须是：

```c
#include "lvgl.h"
#include "ui.h"
#include "ui_user.h"
#include "port/ui_port.h"

/* app_lvgl_disp_init() / app_lvgl_indev_init() 见上文 */

int main(void)
{
    HAL_Init();
    SystemClock_Config();
    MX_GPIO_Init();
    /* TODO: 其他外设与你的 BSP 初始化：LCD 引脚/总线/背光/触摸（由 CubeMX + 厂商 BSP 完成） */

    lv_init();                       /* 1. LVGL 内核 */
    ui_display_port_init();          /* 2. 显示硬件（或已在 BSP 中初始化） */

    app_lvgl_disp_init();            /* 3. 注册显示驱动（内部需先 lv_init） */
    ui_touch_port_init();            /* 4. 触摸硬件 */
    app_lvgl_indev_init();           /* 5. 注册输入驱动 */

    ui_init();                       /* 6. 加载启动页面（内部调用 ui_user_init() 等） */

    for(;;) {
        /* LV_TICK_CUSTOM=1 时无需手动 lv_tick_inc；否则在 SysTick 或此处补 lv_tick_inc */
        lv_timer_handler();          /* 处理刷新、动画、事件、输入 */
        HAL_Delay(5);                /* 5~10 ms 即可；不要用超长阻塞延时 */
    }
}
```

FreeRTOS 工程中：建议创建独立的 GUI 任务（栈建议 ≥ 2–4 KB，视页面复杂度与字体缓存而定），任务内循环 `lv_timer_handler(); vTaskDelay(pdMS_TO_TICKS(5));`，并在 `ui_init()` 之后创建页面相关任务。硬件外设任务与 GUI 任务之间通过队列传递数据，由 GUI 任务调用 `ui_var_xxx_set()` 更新界面变量。

---

## 8. 实现你的用户硬件函数（`ui_user.c` / `ui_user.h`）

事件动作中的“调用 C 函数”统一假设签名为 `void Func(void)`（无参数、无返回值）。示例工程调用了 6 个函数：`Motor_Start / Motor_Stop / Params_Save / Params_Reset / Alarm_Trigger / Alarm_Clear`。

- 导出包中的 `ui_user_weak.c` 已为这些函数提供**弱符号空桩**（未实现时只打印日志，界面逻辑照常运行）。
- 在 `ui_user.c` 中写同名强符号即可覆盖（**不要**修改 `ui_user_weak.c`）：

```c
/* ui_user.c —— 示例骨架，按你的板卡自行实现 */
#include "ui_user.h"
#include "ui_user_hw.h"      /* TODO: 你自己的电机/GPIO/PWM 驱动头文件 */
#include "port/ui_port.h"

void ui_user_init(void)
{
    /* TODO: 初始化电机 PWM、继电器 GPIO、传感器等（不要在此调用 LVGL 对象 API；ui_init 前页面尚未创建） */
}

void Motor_Start(void)
{
    /* TODO: 启动电机（例如 PWM 输出使能、继电器吸合） */
}

void Motor_Stop(void)
{
    /* TODO: 停止电机 */
}

void Params_Save(void)
{
    /* TODO: 把 ui_var_target_temp / ui_var_temp_limit 等参数写入 Flash/EEPROM */
}

void Params_Reset(void)
{
    /* TODO: 恢复硬件默认参数（变量值由事件动作里的“设置变量”负责，此处只做硬件侧复位） */
}

void Alarm_Trigger(void)
{
    /* TODO: 蜂鸣器/LED/急停输出等报警动作 */
}

void Alarm_Clear(void)
{
    /* TODO: 关闭报警输出 */
}
```

- `ui_user.h` 中声明这些函数（Keil/AC6 下强符号覆盖弱符号由链接器处理，声明可有可无，但建议声明以便编译检查）。
- 不建议在 `ui_user.c` 里直接改界面对象；如需从用户代码更新界面，优先调用导出的变量 setter（`ui_var_speed_set()` 等，见 `ui_variables.h`），绑定控件会自动同步。若必须直接操作对象，请确认对象非 `NULL` 且处于 GUI 任务上下文。
- 需要为“调用 C 函数”动作新增函数时：在 TouchUI Studio 事件里填写符合 C 标识符的函数名（`[A-Za-z_][A-Za-z0-9_]*`），在 `ui_user.c/h` 添加实现并重新导出（工程中保存了你的用户代码，重新导出会保留）。

### 8.1 1.1 新增的流程 / 回放 / 通信接入点

- **逻辑流程**（`ui_flows.h`）：流程的“调用 C 函数”节点直接调用 `ui_user.c` 中的 `void Func(void)`；定时/延时节点由 `lv_timer` 驱动，精度取决于 `lv_timer_handler()` 的调用周期（主循环 `HAL_Delay(5)` 时约 5 ms 级误差）。`ui_flows_init()` 已由 `ui_init()` 调用，**不需要**你手动调用。若流程修改变量，会通过 `ui_var_xxx_set()` 自动刷新绑定控件。
- **表达式 / CSV 回放**（`ui_replay.h`）：`ui_replay.c` 内部有一个 10 ms 的 `lv_timer` 推进 `ui_replay_t`（秒）并按表达式计算，或按 `intervalMs` 回放 CSV 采样点。同样由 `ui_init()` 自动启动，无需额外代码。
- **通信映射**（`ui_comm.h`）：生成代码**只包含**寄存器映射表、CRC16、Modbus RTU/TCP 请求帧构造与响应解析、`ui_comm_apply_value()`；**不包含** UART/以太网/CAN 驱动，也不会自动发送。你需要在 `ui_user.c` 或自己的任务中完成实际收发，例如：

```c
/* 示意：在串口接收回调 / 轮询任务中（需在 GUI 任务上下文调用 UI 更新函数） */
#include "ui_comm.h"
#include "ui.h"

void my_modbus_poll(uint16_t binding_index)
{
    uint8_t frame[16];
    uint16_t n = ui_comm_build_request(binding_index, frame, sizeof(frame));
    if(n == 0) return;           /* uart / can 占位或缓冲区不足 */

    /* 1. TODO: 把 frame[0..n) 通过你的 UART/网口发送出去，并接收从站响应到 resp[] */

    uint8_t resp[64] = {0};      /* TODO: 替换为真实收到的字节 */
    uint16_t len = 0;            /* TODO: 替换为真实长度   */
    uint16_t raw = 0;
    char err[64];
    if(ui_comm_parse_response(binding_index, resp, len, &raw, err, (uint16_t)sizeof(err))) {
        /* 2. 按映射表的 scale / offset / 有符号规则换算，并调用对应变量的 setter（绑定控件自动同步） */
        ui_comm_apply_value(binding_index, raw);
    } else {
        ui_port_log("modbus parse failed: %s", err);
    }
}
```

  > 上面的 `ui_comm_build_request` / `ui_comm_parse_response` / `ui_comm_apply_value` 签名以你导出包中的 `TouchUI/ui_comm.h` 为准（`binding_index` 即 `ui_comm_bindings[]` 下标，可在 `ui_comm.c` 的映射表中查到时对应变量、连接、从站、功能码与寄存器地址）；示例中的 `resp/len` 为占位，不是真实驱动实现。UART 透传与 CAN 连接在 1.1 中仅在工程/仿真中保留配置占位，`ui_comm_build_request()` 对其返回 0，不生成协议帧代码。
- **设计令牌**（`ui_theme.h`）：当前主题已在导出时解析为静态色值写入控件样式；`UI_COLOR_PRIMARY / UI_COLOR_DANGER / UI_COLOR_PANEL` 等宏可供 `ui_user.c` 复用。运行时不支持多主题切换，切换主题后需重新导出。
- **字体缺字**：1.1 起导出时会把 table 单元格文本也纳入字符收集；如控件使用默认字体显示中文或存在动态输入字符，导出面板会给出警告，请导入中文字体或补全字符后重新导出。

### 8.2 1.2 矢量图形（`shape`）的移植要点

1.2 新增的矢量图形控件（矩形/圆角矩形/椭圆/三角形/星形/六边形/菱形/箭头/直线/多边形，以及扩展中心里的自定义图形）在导出工程中**不需要额外的 `.c` 文件**：它们位于 `TouchUI/screens/screen_<页面>.c` 中，由透明容器 + `LV_EVENT_DRAW_MAIN` 绘制回调实现；矩形/圆角矩形直接使用 `lv_obj` 原生样式（背景/边框/圆角）。

- **`lv_conf.h` 要求**：
  - `LV_DRAW_COMPLEX` 必须为 `1`（LVGL 8.3 默认开启）。它控制圆角/多边形/阴影等复杂绘制；若为 `0`，`lv_draw_polygon`/`lv_draw_line` 不可用，图形会无法绘制或编译失败。
  - 不需要开启额外的 `LV_USE_*` 模块（绘制属于 `lv_draw` 基础能力）。
  - 颜色深度推荐 `LV_COLOR_DEPTH 16`（RGB565，验证夹具即此配置）；32 位色深也可工作，但需自行核对颜色混合结果。
- **凸多边形与掩码上限**：LVGL 8.3 的 `lv_draw_polygon` 只支持凸多边形，且每条边占用 1 个线段掩码槽位（同时激活上限 15 个，`_LV_MASK_MAX_NUM = 16`）。导出器已按以下规则生成代码，**请不要手动把剖分改回单次调用**：
  - 顶点数 ≤ 8 且为凸多边形（三角形、六边形、菱形等）：单次 `lv_draw_polygon(draw_ctx, &fill, pts, N)`。
  - 凹多边形（星形、闪电、心形、齿轮等）或顶点数 > 8 的图形（如 32 段椭圆）：导出时已用耳切法预剖分为三角形数组 `tris[]`，循环对每个三角形调用 `lv_draw_polygon(..., 3)`（每个三角形只用 3 个掩码槽位，安全）。
  - 描边为逐边 `lv_draw_line`（开放折线不回连首尾），因此圆角/箭头等只有填充或直线描边，不支持虚线、渐变描边。
- **性能建议**：被剖分的复杂图形每帧会多次调用 `lv_draw_polygon`（例如椭圆 30 个三角形、星形 8 个、齿轮更多）。在低主频 MCU 上，若屏幕上有多个大尺寸复杂图形，请实测帧率；可减少顶点数、缩小尺寸，或改用预先导出的图片资源。静态装饰图形建议放在不频繁重绘的区域（LVGL 默认只重绘无效区域，未变化区域不会重复调用绘制回调）。
- **半透明填充注意**：剖分三角形的公共边在抗锯齿下可能有极细接缝（宿主验证像素取样避开了公共边）。实机如需半透明复杂图形，请实测或改用不透明填充 / 图片。
- **旋转**：旋转在导出时把顶点坐标预先旋转后写入 C 代码（`pts[]` 已含旋转），矩形/圆角矩形走原生样式**不支持旋转**；`shape` 不支持变量绑定、事件、子控件与自动布局尺寸自适应。
- **内存**：每个多边形图形的 `pts[]`/`tris[]` 是 `static const` 数组（放在 Flash/RODATA），不占运行时堆；绘制时 LVGL 在栈上分配少量临时掩码结构（默认 `LV_MASK_BUF_MAX` 相关配置见 `lv_conf.h`）。
- **串口调试 / 3D 姿态与陀螺仪模拟不导出**：这两个 1.2 工具是 PC 端调试/仿真功能，导出 ZIP 中**没有**串口驱动或 IMU 代码。实机上要使用陀螺仪，请在 `ui_user.c` 中读取你的 MPU6050/ICM 等传感器（I2C/SPI 驱动按芯片手册实现），再调用导出工程 `ui_variables.h` 中的变量 setter（如 `ui_var_<name>_set(...)`）更新界面；串口同理，按 8.1 节的 `ui_comm` 接入真实 UART/RS485/网口驱动。

### 8.3 1.3 多级菜单（`menu`）的移植要点

1.3 的多级菜单控件生成在 `TouchUI/screens/screen_<页面>.c` 中，调用 LVGL 8.3 的 `lv_menu`（`lv_menu_create / lv_menu_page_create / lv_menu_cont_create / lv_menu_set_load_page_event / lv_menu_set_page / lv_menu_set_mode_header / lv_menu_set_mode_root_back_btn`），不新增导出文件；菜单叶子条目的动作通过 `ui_events_bind(cont, LV_EVENT_CLICKED, id)` 复用 `ui_events.c` 中的 `ui_events_execute()`。

- **`lv_conf.h` 要求**：
  - `LV_USE_MENU 1`（**必须**；否则编译报 `lv_menu_*` 隐式声明/链接未定义）。开启 `LV_USE_MENU` 后请确认 `LV_USE_FLEX 1`（`lv_menu` 内部布局依赖 flex）。
  - 建议 `LV_USE_THEME_DEFAULT 1`（默认主题为菜单页面、头部、返回按钮、条目提供样式与高亮色）。若关闭默认主题，菜单对象仍会创建，但外观由全局默认样式决定，请在 `ui_user.c` 中补充样式设置。
  - 字体：菜单标题/条目使用导出时收集的字符集，返回按钮为 `LV_SYMBOL_LEFT`（U+F053），子菜单箭头为 `>`；导出器已把这些字形加入字体子集。若你替换为自制/外部字体，请确认包含 `LV_SYMBOL_LEFT` 与全部菜单文字，否则显示为空白/方块。
- **LVGL 8.3 行为要点**：
  - 生成代码先调用 `lv_menu_set_mode_root_back_btn()` 再调用 `lv_menu_set_page()`（顺序颠倒会被 `lv_menu_refr` 清空模式/历史，请勿调整）。
  - 根页面返回按钮由 `lv_menu_back_btn_is_root()` 判定：位于根层时点击返回按钮不会弹出页面（LVGL 设计如此）；非根层点击返回上一菜单层级。
  - 子菜单页面通过 `lv_menu_set_load_page_event()` 挂到父条目的点击事件上；该函数会在运行时为每个子菜单项分配 LVGL 堆数据，菜单层级/条目越多堆占用越高。1.3 验证夹具（2 页 3 个菜单、共 12 个条目，主菜单 3 级 8 项）在 LVGL 8.3.11 宿主运行峰值 `max_used = 10,524 B`（`LV_MEM_SIZE=384 KB` 的验证配置），实机请按菜单规模预留堆并用 `lv_mem_monitor()` 确认。
  - 菜单条目的动作：`goto_page` 调用 `ui_nav_to_page()` 进行整屏切页（带淡入动画并压入 `ui_nav` 历史）；`go_back` 调用 `ui_nav_back()`；`set_var` 调用对应变量 setter；`call_c` 调用 `void Func(void)`（未实现由 `ui_user_weak.c` 弱桩兜底）；菜单内部层级导航（进入子菜单/返回上一级）由 `lv_menu` 自行维护，不与 `ui_nav` 页面历史混用。
  - `lv_menu_cont_create` 条目默认高度/内边距由默认主题决定；导出的背景/边框/圆角/尺寸、文字色与字体样式都设置在 `lv_menu_create` 的根对象上（`lv_obj_set_style_pad_all(o, 0, 0)` + 样式/字体/文字色，条目标签继承根对象字体与文字色），并调用 `lv_menu_set_mode_header(o, LV_MENU_HEADER_TOP_FIXED)`。

---

## 9. Keil MDK（µVision）步骤

### 9.1 建立/准备工程

1. 用 CubeMX 生成 MDK-ARM 工程，或使用正点原子提供的、能正常显示和触摸的 MDK 例程作为起点。
2. 把 LVGL 8.3.x 源码复制到工程目录（如 `Middlewares\lvgl`），把解压的 `TouchUI\` 复制到工程目录（如 `TouchUI\`）。
3. 在 Target 的 Project 窗口中建分组并加入源文件（Add Existing Files）：
   - `LVGL`：`lvgl\src\**\*.c`（LVGL 源码子目录下所有 `.c`；**不要**加入 `lvgl\examples`、`lvgl\demos`、`lvgl\tests`、`lvgl\src\extra\libs` 中你未使用的第三方库也可不加入；若加入 `lvgl\src\extra\libs` 需同时提供其依赖，最简单做法是先只加入 `lvgl\src` 下全部 `.c` 且不启用对应 `LV_USE_*` 功能——链接器会按需保留，但编译时间变长）。
   - `TouchUI`：`TouchUI\ui.c`、`ui_events.c`、`ui_variables.c`、`ui_user.c`、`ui_user_weak.c`，以及导出包中存在的 `ui_flows.c`、`ui_replay.c`、`ui_comm.c`（按需生成，缺哪个就说明工程没用到对应功能）
   - `TouchUI_Screens`：`TouchUI\screens\*.c`
   - `TouchUI_Fonts`：`TouchUI\fonts\*.c`
   - `TouchUI_Images`：`TouchUI\images\*.c`
   - `TouchUI_Port`：`TouchUI\port\ui_port_template.c`（或者你把实现写进自己的 BSP 文件后不加入模板，**不要两处同时定义** `ui_display_port_*`/`ui_touch_port_*`/`ui_port_log`，否则重复符号）
   - `App`：你的 `main.c`、显示/触摸初始化、`lv_conf.h` 所在目录等
4. 在 `main.c` 所属位置加入第 5～7 节的初始化代码（或拆成 `app_lvgl_port.c`）。

### 9.2 配置 Target / 编译器选项

- **Target 页**：确认芯片型号与晶振；若使用 C 库 `printf` 且 Flash 紧张可选 `Use MicroLIB`。注意：MicroLIB 是精简 C 库，**请实际测试** `snprintf` 及浮点格式化文本是否正常（数值控件依赖 `lv_snprintf` 输出整数/浮点/单位）；若出现缺函数或格式化异常，取消 `Use MicroLIB` 改用标准 C 库。
- **C/C++ (AC6) 页**：
  - Preprocessor Symbols → Define：`LV_CONF_INCLUDE_SIMPLE`（如果你用此方式包含 `lv_conf.h`）、你的芯片宏（如 `STM32F407xx`）与 `USE_HAL_DRIVER`（CubeMX 已给）。
  - Include Paths：`lvgl` 根目录（`lvgl.h` 所在目录）、`lv_conf.h` 所在目录、`TouchUI`、`TouchUI\port`（如果代码里用 `"port/ui_port.h"` 则只需 `TouchUI` 与 `TouchUI\screens` 同级引用，按实际 include 写法添加）、以及 CubeMX 的头文件路径。加入 `TouchUI\screens` 不需要额外 include（`screens/*.c` 内部包含 `../ui.h`）。
  - Language C：选择 `c99` 或 `gnu99`；Optimization：`-Os`（或 `-O1/-O2`）；勾选 **One ELF Section per Function**（等价 `-ffunction-sections -fdata-sections`）。
  - Warnings：可加 `-Wno-unused-parameter`（生成的控件创建函数有未使用的样式参数）。
  - Misc Controls 可加 `-finput-charset=UTF-8 -fexec-charset=UTF-8`（源文件均为 UTF-8，无 BOM）。
- **C/C++ (AC5) 页**（若使用 Arm Compiler 5）：
  - 勾选 **C99 Mode**；同样配置 Define 与 Include Paths；勾选 **One ELF Section per Function**。
  - 链接器在 `--remove`/未使用段移除方面按 MDK 默认开启即可（可在生成的 `.map` 中确认未使用的字体/图片/控件函数是否被移除；若体积异常，检查是否每个函数独立成段）。
  - **中文编码**：AC5（armcc）对 UTF-8 源文件与中文字符串较敏感。保持所有 `.c/.h` 为 UTF-8（无 BOM），并在 Edit → Configuration → Editor 中把 Encoding 设为 UTF-8；若编译或运行时中文异常，可在 Misc Controls 尝试 `--multibyte_chars`，或（更推荐）直接使用 **AC6** 或 **STM32CubeIDE (GCC)**，因为本仓库的真实编译验证使用的是 GCC（宿主 + ARM GCC），AC5 未纳入自动化验证。
- **Linker 页**：
  - 使用芯片默认分散加载文件（CubeMX 提供）；`--specs` 等 GCC 选项不适用于 Keil。
  - 可选：勾选/确认移除未使用段，并在 Linker 的 Misc Controls 里按需加 `--map --info=sizes` 生成映射信息以便核对 Flash/RAM。
  - 关注 `.bss` 与堆栈：启动文件中的 `Stack_Size`/`Heap_Size` 适当加大（GUI 主循环调用层次 + LVGL 刷新 + 字体/图片解码会占栈；建议先设 Stack ≥ 0x1000，实测再调整）。
- 工程选项中把 **Debug → Settings → Flash Download** 配好下载算法（由 CubeMX 工程自带）。

### 9.3 编译与首次上电

1. 先完成第 5～8 节的显示、触摸、`ui_user.c` 实现。
2. 全量编译：确认没有未定义符号（若有 `ui_display_port_*`、`ui_touch_port_*` 或 `ui_port_log` 未定义，说明 `port` 模板没加入或函数被改名）。
3. 下载运行：屏幕应显示启动页；依次验证第 12 节清单。

---

## 10. STM32CubeIDE 步骤

1. 用 CubeMX 新建/打开工程，选择你的 STM32 型号，生成 STM32CubeIDE 工程（带 HAL 与启动文件），先确认能编译下载一个空工程。
2. 把 `lvgl` 源码和 `TouchUI/` 复制到工程目录（例如 `Middlewares/lvgl` 与 `Core/TouchUI`）。
3. 把源文件加入编译：
   - 在 Project Explorer 中右键工程 → **New → Folder**（或直接文件复制后 Refresh），然后右键文件夹 → **Resource Configurations → Exclude from Build** 排除 `lvgl/examples`、`lvgl/demos`、`lvgl/tests` 以及不用的 `lvgl/src/extra` 子目录（若某子目录的 `.c` 被编入但缺少依赖会报错，按报错排除未使用模块）。
   - 或直接把 `lvgl/src` 加入编译并把 `lvgl` 根目录加入 include（LVGL 8.3 的 `lvgl.h` 会包含 `src/lvgl_*` 头文件）。
4. 配置 include 路径与宏：工程 **Properties → C/C++ Build → Settings → Tool Settings**：
   - MCU GCC Compiler → Include paths：`lvgl` 根目录、`lv_conf.h` 所在目录、`Core/TouchUI`（以及 BSP 头文件目录）。
   - MCU GCC Compiler → Preprocessor：Defines 加 `LV_CONF_INCLUDE_SIMPLE`（及 CubeMX 已有宏）。
   - MCU GCC Compiler → Optimization：`-Os`；勾选 `-ffunction-sections`、`-fdata-sections`（CubeMX 工程默认常有，可保留）。
   - MCU GCC Linker：确认使用 `-specs=nano.specs -specs=nosys.specs`（CubeMX 默认通常已带 `-specs=nano.specs`；`--specs=nosys.specs` 在无系统调用时避免 `_close/_lseek` 等未定义问题）；需要 `libm` 时加 `-lm`（生成代码本身不强依赖浮点数学库，但 LVGL 可能用到）。
   - 链接脚本（`.ld`）：确认 `_Min_Stack_Size`、`_Min_Heap_Size` 足够；LVGL 堆是静态数组（`.bss`），不占 `_Min_Heap_Size`。
5. 把 `main.c` 中 USER CODE 区域按第 5～7 节补齐（CubeMX 重新生成代码时只有 `/* USER CODE BEGIN/END */` 之间会被保留）。
6. 编译（Project → Build）、下载（Run/Debug）。源文件编码在 CubeIDE 中默认为 UTF-8，无需额外处理；若从 Keil 复制来的源文件带 BOM 或 GBK，请先转为 UTF-8 无 BOM。

---

## 11. 独立 ARM GCC / Makefile 参考

仓库的 `scripts/verify-arm.mjs` 用下面这组参数把**真实 LVGL 8.3.11 + 生成的 21 个 C 文件 + 测试入口**编译链接为 Cortex-M4 ELF，可作为你的参考（实际产品请替换为你的启动文件、链接脚本与板级代码）：

```bash
# 编译选项（Cortex-M4F，按你的 MCU 调整 -mcpu / -mfpu）
CFLAGS="-mcpu=cortex-m4 -mthumb -mfpu=fpv4-sp-d16 -mfloat-abi=hard -Os \
  -ffunction-sections -fdata-sections -fno-common -std=gnu99 \
  -DLV_CONF_INCLUDE_SIMPLE \
  -ITouchUI -ITouchUI/port -I<lv_conf.h 所在目录> -I<lvgl 根目录>"

# 源文件：lvgl/src/**/*.c + TouchUI/**/*.c + 你的 main.c/板级驱动
# 链接（示例，实际需要你的链接脚本 startup_xxx.s 与 --specs=nano.specs）
arm-none-eabi-gcc $CFLAGS ... \
  --specs=nano.specs --specs=nosys.specs -Wl,--gc-sections -lm \
  -T your_stm32.ld -Wl,-Map=build/app.map -o build/app.elf
```

仓库实测结果（LD 阶段 `arm-none-eabi-size`，含 LVGL 全库、11 个字体子集、1 张图片、64 KB LVGL 堆、40 行绘制缓冲与测试入口）：

```
text=536613  data=232  bss=131376  → Flash(text+data)=536,845 B，RAM(data+bss)=131,608 B
```

这**只是该验证配置下的链接期数字**，不含你的 LCD 初始化、HAL、FreeRTOS、栈实际消耗等；实机请以你自己的 map 文件与运行时 `lv_mem_monitor()` 为准。

---

## 12. 实机验证清单（请在真实开发板上逐项确认）

- [ ] LCD 正常点亮、背光可控；`ui_init()` 后出现启动页，无花屏/错位。
- [ ] 颜色正确（无红蓝互换、无整体偏色）；若异常检查 `LV_COLOR_16_SWAP`、LCD 的 RGB565 配置与像素写入位宽。
- [ ] 中文文本全部可读，无缺字方框或乱码；标题 22 px、数值 25 px 等字号与设计一致。
- [ ] 图片（示例中的 logo）显示正确、透明区域正常。
- [ ] 滑动条可拖动，数值文本实时变化（验证 `LV_SPRINTF_USE_FLOAT 1` 与浮点格式化；例如 `32.0℃` 带一位小数与单位）。
- [ ] 点击「启动电机」：状态文字变为「运行中」并变绿、运行 LED 变绿、转速显示 `1200 RPM`，串口/调试器确认 `Motor_Start()` 被调用。
- [ ] 点击「停止」：状态「已停止」、转速 `0 RPM`、LED 熄灭、`Motor_Stop()` 被调用。
- [ ] 在「参数设置」页编辑输入框/使用数字键盘：输入框内容变化、退格正确删除一个中文字符/字符，`device_name` 变量同步（可在 `ui_variables.c` 观察或加日志）。
- [ ] 保存参数按钮调用 `Params_Save()` 且提示「参数已保存」；恢复默认按钮恢复参数并提示。
- [ ] 页面切换按钮跳转正确；返回动作按历史栈回退（最多记录 16 个历史页面）。
- [ ] 「设备状态」页触发报警：文字与 LED 变红并调用 `Alarm_Trigger()`；清除报警恢复并调用 `Alarm_Clear()`。
- [ ] 所有事件中调用的用户函数均有真实硬件效果（或确认由弱桩空实现，日志打印 `[ui_user_weak] ...` 可读）。
- [ ] 打开 `lv_mem_monitor()`：观察 `max_used` 是否接近 `total_size`，留足余量（建议峰值 ≤ 70%）。
- [ ] 长时间运行（≥ 24 小时）无 HardFault、无内存持续增长、无卡死；反复切页/操作后堆使用稳定。
- [ ] （1.1）若工程使用了 table / calendar / qrcode / roller / list：核对表头与单元格中文不缺字、日历可翻月（左右箭头）、二维码可被真实扫码识别、滚轮选项与选中项正确、列表按钮文字渲染正常。
- [ ] （1.1）若使用了 Flex / Grid 容器：子控件位置、间距、换行/滚动方向与设计器预览一致（LVGL 8.3 的 Flex 交叉轴对齐由第 3 参 `track_cross_place` 控制，生成代码已按此输出）。
- [ ] （1.1）若使用了逻辑流程：触发/定时流程按预期执行，验证 `lv_timer` 周期在实机负载下的实际误差，确认不存在无限循环连线（生成代码有 64 层执行深度保护）。
- [ ] （1.1）若使用了表达式/CSV 回放：`ui_replay_t` 增长与采样节奏正确，长时间回放不累积内存。
- [ ] （1.1）若使用了通信配置：在 `ui_user.c` 中接入你的串口/网口收发后，用 `ui_comm_build_request()` / `ui_comm_parse_response()` / `ui_comm_apply_value()` 验证真实从站响应；UART/CAN 仅有配置占位，需自行实现协议。
- [ ] （1.3）若使用了多级菜单：确认 `LV_USE_MENU 1`；逐级点击进入子菜单、点击返回按钮回到上一级；根层点击返回不切页（预期）；叶子条目 `goto_page / go_back / set_var / call_c` 动作生效且页面历史行为符合预期；菜单标题与条目中文、返回图标（`LV_SYMBOL_LEFT`）、子菜单 `>` 均正常显示；菜单较多/层级较深时用 `lv_mem_monitor()` 确认堆峰值余量。
- [ ] 验证触摸抬起/长时间按下/快速点击不会误触发或卡在按下状态。
- [ ] 串口日志无 LVGL 断言/告警（调试期建议 `LV_USE_LOG 1` 且注册日志输出）。

---

## 13. 常见问题排查

| 现象 | 可能原因与处理 |
| --- | --- |
| 编译报 `lv_conf.h: No such file` / 找不到 LVGL 头文件 | 确认 `lv_conf.h` 在 include 路径中或与 `lvgl` 同级；使用 `LV_CONF_INCLUDE_SIMPLE` 时 include 路径必须包含 `lv_conf.h` 所在目录；Keil 中确认 `lvgl.h` 所在根目录已加入 Include Paths |
| 链接报 `undefined symbol ui_display_port_flush` 等 | `port/ui_port_template.c` 未加入工程，或你在 BSP 中改了函数名；确保 `ui_port_log / ui_display_port_* / ui_touch_port_*` 三组共 7 个函数各只有一处定义 |
| 数值控件显示成 `f`、`℃` 而没有数字，或小数丢失 | `lv_conf.h` 未开启 `#define LV_SPRINTF_USE_FLOAT 1`。必须为 1；重新全量编译 LVGL |
| 中文显示为方框 / 缺字 | 该字符未进入导出时字体子集（字体只包含导出时刻工程中可枚举的字符，如控件静态文本、动作文本、变量初值与单位、键盘数字/退格）。检查控件是否绑定了导入的中文字体（不是默认 Montserrat）；补充文本后重新导出；运行时动态输入的新汉字需另行扩充字库 |
| 中文乱码 | 源文件不是 UTF-8（无 BOM）保存，或 Keil AC5 编码设置问题；转为 UTF-8 后重新编译，AC5 可尝试 `--multibyte_chars`，推荐改用 AC6/GCC |
| 屏幕颜色错乱/花屏 | 检查 LCD 是否配置为 RGB565、FSMC/SPI 数据位宽、窗口坐标、是否越界；尝试切换 `LV_COLOR_16_SWAP`；确认 flush 区域闭区间计算正确（`x2-x1+1`） |
| 屏幕不刷新但串口有日志 | `flush_cb` 没被调用：检查显示驱动是否注册成功、draw buffer 是否有效、`lv_tick_get()` 是否递增（`LV_TICK_CUSTOM` 配置与 `HAL_GetTick` / `lv_tick_inc`）、主循环是否调用 `lv_timer_handler()` |
| 触摸无反应 | 确认 `ui_touch_port_read()` 返回 `true` 且 `pressed` 正确、坐标系与显示方向一致、`indev` 驱动已注册；检查触摸芯片初始化顺序（在 `lv_indev_drv_register` 之前完成总线初始化） |
| 触摸坐标偏移 | 进行电阻触摸校准或在驱动中做方向/比值变换；确认读取坐标范围为 0..799 / 0..479 |
| 点击按钮无响应 | 可能有全屏透明 Panel 盖在上面；检查页面中控件顺序（后创建的在上层）——可在设计器「图层」中调整顺序后重新导出；或截获点击的控件未绑定事件 |
| 运行一段时间 HardFault / 死机 | 栈太小、`LV_MEM_SIZE` 不足导致断言、DMA 与 CPU 访问同一缓冲、在中断中调用 LVGL API、FreeRTOS 任务栈不足；打开 `LV_USE_ASSERT_*` 与日志定位；加大 `Stack_Size`/GUI 任务栈与 `LV_MEM_SIZE` |
| Flash 超出 MCU 容量 | 减少字符集（少导入不必要字体/字号）、减少图片或缩小图片尺寸、关闭不用的 LVGL 模块与主题（`LV_USE_THEME_DEFAULT 0` 时注意生成代码的样式设置仍可用）、开启函数/数据分段与链接移除、`-Os`；以 map 文件为准 |
| 界面切换有卡顿/撕裂 | 使用 DMA 或双缓冲、增大刷新周期、避免在一次 `flush` 中做阻塞延时；用示波器/GPIO 翻转测量 `flush` 与 `lv_timer_handler` 耗时 |
| 编译/链接报 `lv_menu_create` / `lv_menu_page_create` 隐式声明或未定义 | `lv_conf.h` 未开启 `LV_USE_MENU 1`；开启后重新全量编译 LVGL（`lv_menu.c` 才会被编入） |
| 菜单能点但完全没样式/文字全黑或全白，或返回按钮/箭头显示空白 | 默认主题被关闭（`LV_USE_THEME_DEFAULT 0`）请自行设置样式；字体缺少 `LV_SYMBOL_LEFT`（U+F053）或中文/`>` 字形，请使用导出包内生成的字体控件或在实机换用包含这些字形的字体 |
| 菜单层级切换后标题/返回按钮异常 | 检查是否误删了生成代码中 `lv_menu_set_mode_root_back_btn()` 在 `lv_menu_set_page()` 之前的调用顺序；`lv_menu_set_mode_root_back_btn()` 之后不要再调用会重置菜单的 API |
| FreeRTOS 下在中断里调用 `lv_tick_inc` 正常但界面不动 | LVGL 非线程安全，确保 `lv_timer_handler()` 与所有控件操作都在同一任务；其他任务不要直接调用 LVGL API |

---

## 14. 验证范围声明

- 已完成（PC 上真实执行）：用真实 LVGL 8.3.11 源码 + GCC 编译导出示例并在宿主机运行 93 项断言；用 1.1 专用验证工程（`exports/v11-export.zip`，含新控件 / Flex+Grid / 设计令牌 / 逻辑流程 / 表达式与 CSV 回放 / Modbus 通信映射）在真实 LVGL 8.3.11 上运行 116 项断言；用 1.2 图形验证工程（`exports/v12-export.zip`，13 个 `shape` 控件）在真实 LVGL 8.3.11 上以 800×480 RGB565 整屏缓冲做 75 项像素级断言；用 1.3 多级菜单验证工程（`exports/v13-export.zip`，两页 3 个 `menu` 控件）在真实 LVGL 8.3.11 上运行 91 项 `lv_menu` 运行时断言；3 个内置模板的导出代码在真实 LVGL 头文件下通过 `-fsyntax-only -Wall` 语法检查；用 `arm-none-eabi-gcc` 以 Cortex-M4 参数交叉编译示例的全部 LVGL 与生成代码、链接 ELF，确认关键符号存在、无未定义符号并统计体积（1.3 菜单夹具另做过 ARM GCC 语法检查，未链接 ELF）。详见 [测试报告.md](测试报告.md)。
- 未完成、必须由你在实机上完成并验证：LCD 控制器/总线初始化、显示刷写与时序、触摸芯片读取与校准、背光、SysTick/FreeRTOS 节拍集成、用户硬件函数（电机/报警/参数存储）的真实行为、新控件（表格/日历/二维码/滚轮/列表/多级菜单）与自动布局的实机渲染效果、逻辑流程在实机负载下的定时精度、通信映射与真实串口/网口/CAN 驱动的联调、实际 Flash/RAM 与帧率。
- 本仓库不包含任何厂商 LCD/触摸驱动代码，也没有对正点原子 4.3 寸模块的控制器型号做假设或内置初始化序列；请以你手中模块的厂商例程为准实现 `port/` 下的接口。
