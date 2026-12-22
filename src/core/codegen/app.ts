import type { GenContext } from './context';
import { bindingAttachSupported, bindingSupported } from './variables';
import { collectCalledFunctions, generateEventsC, generateEventsH } from './events';
import { generatePages } from './pages';
import { generateFlowsC, generateFlowsH } from './flows';
import { generateCommC, generateCommH, hasComm } from './comm';
import { generateReplayC, generateReplayH, hasReplay } from './replay';
import { generateVariablesC, generateVariablesH } from './variables';
import type { ExportFile, ExportStats, ExportWarning } from '../../types';
import type { GeneratedImage } from './images';
import type { GeneratedFont } from './fonts';
import { defaultFontWarnings } from './context';
import { formatBytes } from './util';
import { getActiveTheme, resolveColorWithTokens, TOKEN_DEFS } from '../theme';

export function hasFlows(ctx: GenContext): boolean {
  return ctx.flows.some((f) => f.flow.enabled);
}

/** 工程是否包含矢量图形控件（shape） */
export function hasShapes(ctx: GenContext): boolean {
  return ctx.widgets.some((wg) => wg.widget.type === 'shape');
}

/** 工程是否包含多级菜单控件（menu） */
export function hasMenus(ctx: GenContext): boolean {
  return ctx.widgets.some((wg) => wg.widget.type === 'menu');
}

/** 设计令牌宏（供用户代码引用当前主题颜色；页面代码中令牌已解析为十六进制） */
export function generateThemeH(ctx: GenContext): string {
  const theme = getActiveTheme(ctx.project);
  const macros = TOKEN_DEFS.map((def) => {
    const hex = resolveColorWithTokens(theme.tokens, `@${def.key}`).replace('#', '').toUpperCase();
    return `#define UI_COLOR_${def.key.toUpperCase()} 0x${hex} /* ${def.label}：${def.desc} */`;
  }).join('\n');
  return `/**
 * @file ui_theme.h
 * @brief 设计令牌主题「${theme.name}」对应的颜色宏（由 TouchUI Studio 自动生成）
 *        控件的 "@token" 颜色引用已在生成页面代码时解析为静态十六进制，
 *        本文件供 ui_user.c 等用户代码引用同一套主题色。
 */
#ifndef UI_THEME_H
#define UI_THEME_H

#define UI_THEME_NAME "${theme.name}"

${macros}

#endif /* UI_THEME_H */
`;
}

function usedAttachNames(ctx: GenContext): string[] {
  const names: string[] = [];
  for (const wg of ctx.widgets) {
    const w = wg.widget;
    if (!w.binding || !bindingSupported(w)) continue;
    const vg = ctx.varById.get(w.binding.variableId);
    if (vg && bindingAttachSupported(w, vg)) names.push(`void ui_bind_attach_${wg.uid}(lv_obj_t * obj);`);
  }
  return names;
}

export function generateUiH(ctx: GenContext): string {
  const pageEnums = ctx.pages.map((p) => `    ${p.enumName} = ${p.index},`).join('\n');
  const startPg = ctx.pageById.get(ctx.project.startPageId) ?? ctx.pages[0];
  const pageProtos = ctx.pages.map((p) => `lv_obj_t * ${p.funcName}(void);`).join('\n');
  const widgetExterns: string[] = [];
  for (const wg of ctx.widgets) {
    widgetExterns.push(`extern lv_obj_t * ${wg.cName};`);
    if (wg.labelCName) widgetExterns.push(`extern lv_obj_t * ${wg.labelCName};`);
    if (wg.valueLabelCName) widgetExterns.push(`extern lv_obj_t * ${wg.valueLabelCName};`);
  }
  const imageDecls = ctx.project.assets.filter((a) => a.kind === 'image').map((a) => `LV_IMG_DECLARE(${ctx.imageSymbols.get(a.id)});`).join('\n');
  const fontDecls = ctx.fonts.map((f) => `extern const lv_font_t ${f.symbol};`).join('\n');
  const attach = usedAttachNames(ctx).join('\n');

  return `/**
 * @file ui.h
 * @brief ${ctx.project.name} —— TouchUI Studio 自动生成的 LVGL 8.3 UI 入口
 * @note 目标 LVGL 版本：8.3.x（不兼容 LVGL 9 API）
 */
#ifndef UI_H
#define UI_H

#include "lvgl.h"
#include <stdint.h>
#include <stdbool.h>

#include "ui_variables.h"
#include "ui_events.h"
#include "ui_theme.h"
${hasFlows(ctx) ? '#include "ui_flows.h"\n' : ''}${hasReplay(ctx) ? '#include "ui_replay.h"\n' : ''}${hasComm(ctx) ? '#include "ui_comm.h"\n' : ''}
#ifdef __cplusplus
extern "C" {
#endif

#define UI_PROJECT_NAME ${JSON.stringify(ctx.project.name)}
#define UI_SCREEN_WIDTH ${ctx.width}
#define UI_SCREEN_HEIGHT ${ctx.height}
#define UI_PAGE_COUNT ${ctx.pages.length}
#define UI_NAV_HISTORY_MAX 16

/* 四舍五入到 int32_t（用于浮点变量驱动整数控件） */
#define UI_ROUND_INT(v) ((int32_t)((v) >= 0 ? ((v) + 0.5) : ((v) - 0.5)))

/* 页面编号 */
enum {
${pageEnums}
};

#define UI_START_PAGE ${startPg.enumName}

/* 图像资源（RGB565 / RGB565+Alpha） */
${imageDecls || '/* 无图像资源 */'}

/* 字体资源（按实际使用字符裁剪的 LVGL 8.3 位图字体） */
${fontDecls || '/* 未使用导入字体；默认使用 LV_FONT_DEFAULT */'}

/* 页面创建函数 */
${pageProtos}

/* 自动生成的控件句柄（供 ui_events.c / ui_variables.c / 用户代码访问） */
${widgetExterns.join('\n') || '/* 无控件 */'}

/* 双向绑定挂载函数 */
${attach || '/* 无双向绑定 */'}

/* 初始化入口：需先完成 lv_init()、显示与触摸驱动注册 */
void ui_init(void);

/* 页面导航 */
void ui_nav_to_page(uint16_t page_id);
void ui_nav_back(void);

#ifdef __cplusplus
}
#endif

#endif /* UI_H */
`;
}

export function generateUiC(ctx: GenContext): string {
  const startPg = ctx.pageById.get(ctx.project.startPageId) ?? ctx.pages[0];
  const cases = ctx.pages.map((p) => `        case ${p.enumName}: return ${p.funcName}();`).join('\n');
  return `/**
 * @file ui.c
 * @brief 页面缓存、切换动画与导航历史（由 TouchUI Studio 自动生成）
 */
#include "ui.h"
#include "ui_user.h"

static lv_obj_t * s_screens[UI_PAGE_COUNT] = { NULL };
static uint16_t s_current_page = 0;
static uint16_t s_history[UI_NAV_HISTORY_MAX];
static uint16_t s_history_len = 0;
static bool s_started = false;

static lv_obj_t * ui_create_screen(uint16_t page_id)
{
    switch(page_id) {
${cases}
        default: return NULL;
    }
}

static lv_obj_t * ui_ensure_screen(uint16_t page_id)
{
    if(page_id >= UI_PAGE_COUNT) return NULL;
    if(s_screens[page_id] == NULL) {
        s_screens[page_id] = ui_create_screen(page_id);
    }
    return s_screens[page_id];
}

static void ui_load_page(uint16_t page_id, bool animate)
{
    lv_obj_t * scr = ui_ensure_screen(page_id);
    if(scr == NULL) return;
    s_current_page = page_id;
    if(animate) {
        lv_scr_load_anim(scr, LV_SCR_LOAD_ANIM_FADE_ON, 180, 0, false);
    } else {
        lv_scr_load(scr);
    }
    ui_bindings_sync();
}

void ui_nav_to_page(uint16_t page_id)
{
    if(page_id >= UI_PAGE_COUNT) return;
    if(!s_started) {
        s_started = true;
        s_history_len = 0;
        ui_load_page(page_id, false);
        return;
    }
    if(page_id == s_current_page) return;
    if(s_history_len < UI_NAV_HISTORY_MAX) {
        s_history[s_history_len++] = s_current_page;
    } else {
        memmove(s_history, s_history + 1, sizeof(s_history[0]) * (UI_NAV_HISTORY_MAX - 1));
        s_history[UI_NAV_HISTORY_MAX - 1] = s_current_page;
    }
    ui_load_page(page_id, true);
}

void ui_nav_back(void)
{
    if(s_history_len == 0) return;
    uint16_t prev = s_history[--s_history_len];
    ui_load_page(prev, true);
}

void ui_init(void)
{
    ui_variables_init();
    ui_user_init();
    ui_events_init();
${hasReplay(ctx) ? '    ui_replay_init(); /* 表达式 / CSV 回放定时器 */\n' : ''}${hasFlows(ctx) ? '    ui_flows_init();  /* 逻辑流程定时器节点 */\n' : ''}${hasComm(ctx) ? '    ui_comm_init();   /* 通信映射层（不包含硬件收发） */\n' : ''}    s_started = false;
    s_history_len = 0;
    ui_nav_to_page(${startPg.enumName});
}
`;
}

export function generateUserWeakC(ctx: GenContext): string | null {
  const funcs = collectCalledFunctions(ctx);
  if (!funcs.length) return null;
  const stubs = funcs.map((f) => `UI_WEAK void ${f}(void)
{
    ui_port_log("[ui_user_weak] ${f}() 未在 ui_user.c 中实现，执行空桩");
}`).join('\n\n');
  return `/**
 * @file ui_user_weak.c
 * @brief 为事件中调用但未在 ui_user.c 实现的硬件函数提供弱符号空桩，保证工程可链接。
 *        在 ui_user.c 中定义同名强符号函数即可覆盖，无需修改本文件。
 */
#include "ui.h"
#include "ui_user.h"
#include "port/ui_port.h"

#if defined(__CC_ARM)
#define UI_WEAK __weak
#elif defined(__GNUC__) || defined(__clang__) || defined(__ARMCC_VERSION)
#define UI_WEAK __attribute__((weak))
#else
#define UI_WEAK
#endif

${stubs}
`;
}

export function generateDisplayPortH(): string {
  return `/**
 * @file ui_display_port.h
 * @brief 显示适配接口（与具体 MCU / LCD 控制器解耦，由用户实现）
 *
 * 项目不假定主控型号、LCD 控制器或总线类型。请根据实际板卡在 port/ui_port_template.c
 * 或你自己的 BSP 文件中实现以下接口。
 */
#ifndef UI_DISPLAY_PORT_H
#define UI_DISPLAY_PORT_H

#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct {
    uint16_t width;
    uint16_t height;
    uint8_t color_depth;   /* 16 = RGB565 */
    uint8_t color_swap;    /* 0 = 低字节在前（LV_COLOR_16_SWAP = 0） */
    const char * controller; /* 实际 LCD 控制器名称，由适配层填写 */
    const char * bus;        /* 实际接口，如 "FSMC 16-bit" / "SPI" / "RGB" */
} ui_display_info_t;

void ui_display_port_init(void);
const ui_display_info_t * ui_display_port_info(void);

/**
 * 刷新矩形像素区域（坐标闭区间）。
 * @param pixels RGB565 像素，按行连续存放，每像素 2 字节（小端）
 * 实现方式：把 pixels 写入 LCD 显存（FSMC / SPI / RGB 均可），必要时启动 DMA。
 */
void ui_display_port_flush(const uint16_t * pixels, uint16_t x1, uint16_t y1, uint16_t x2, uint16_t y2);

/* 如果 flush 使用异步 DMA，可在此等待上一次传输完成；同步实现可为空函数。 */
void ui_display_port_wait(void);

#ifdef __cplusplus
}
#endif

#endif /* UI_DISPLAY_PORT_H */
`;
}

export function generateTouchPortH(): string {
  return `/**
 * @file ui_touch_port.h
 * @brief 触摸适配接口（与具体触摸芯片解耦，由用户实现）
 */
#ifndef UI_TOUCH_PORT_H
#define UI_TOUCH_PORT_H

#include <stdint.h>
#include <stdbool.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct {
    uint16_t x;
    uint16_t y;
    bool pressed;
} ui_touch_point_t;

void ui_touch_port_init(void);

/**
 * 读取当前触摸点。
 * @return true 表示成功读取到触摸状态（即使 pressed == false 表示抬起）；false 表示本次无数据/未就绪。
 * 坐标系应与 ui_display_port_info() 返回的 width / height 一致。
 */
bool ui_touch_port_read(ui_touch_point_t * point);

/* 多点触摸预留接口：返回触点数量（模板未实现多点） */
uint8_t ui_touch_port_read_multi(ui_touch_point_t * points, uint8_t max_points);

#ifdef __cplusplus
}
#endif

#endif /* UI_TOUCH_PORT_H */
`;
}

export function generatePortH(): string {
  return `/**
 * @file ui_port.h
 * @brief 硬件移植公共接口（日志 + 显示 + 触摸）
 */
#ifndef UI_PORT_H
#define UI_PORT_H

#include "ui_display_port.h"
#include "ui_touch_port.h"

#ifdef __cplusplus
extern "C" {
#endif

/* 日志输出接口：可重定向到 printf / RTT / 串口，不能阻塞 LVGL 刷新。 */
void ui_port_log(const char * message);

#ifdef __cplusplus
}
#endif

#endif /* UI_PORT_H */
`;
}

export function generatePortTemplateC(ctx: GenContext): string {
  return `/**
 * @file ui_port_template.c
 * @brief 硬件适配模板（可直接编译，但尚未驱动真实 LCD / 触摸芯片）
 *
 * ★ 重要说明
 *   - 本文件只提供接口占位实现，不会虚构任何 LCD 控制器、触摸芯片或主控寄存器配置。
 *   - 请根据你的实际硬件（例如正点原子 4.3 寸 TFTLCD 模块所配的 LCD 驱动 IC、触摸 IC
 *     以及你所使用的主控）在本文件中实现 ui_display_port_* 与 ui_touch_port_*。
 *   - 本模板设计分辨率：${ctx.width} x ${ctx.height}，RGB565，像素小端。
 */
#include "ui_port.h"
#include "../ui.h"
#include <string.h>

static const ui_display_info_t s_display_info = {
    .width = UI_SCREEN_WIDTH,
    .height = UI_SCREEN_HEIGHT,
    .color_depth = 16,
    .color_swap = 0,
    .controller = "未配置（请填写实际 LCD 控制器）",
    .bus = "未配置（请填写实际总线：FSMC / SPI / RGB 等）"
};

void ui_port_log(const char * message)
{
    (void)message;
    /* TODO: 重定向到 printf / RTT / UART，例如：
     * printf("[TouchUI] %s\\n", message);
     */
}

void ui_display_port_init(void)
{
    /* TODO: 在此初始化实际 LCD（GPIO、FSMC/SPI/RGB 总线、LCD 控制器、背光）。
     * 例：LCD_Init(); 由你所使用的 BSP / 厂商例程提供。
     */
}

const ui_display_info_t * ui_display_port_info(void)
{
    return &s_display_info;
}

void ui_display_port_flush(const uint16_t * pixels, uint16_t x1, uint16_t y1, uint16_t x2, uint16_t y2)
{
    (void)pixels;
    (void)x1;
    (void)y1;
    (void)x2;
    (void)y2;
    /* TODO: 把 pixels 写入 LCD 显存区域 (x1,y1)-(x2,y2)。
     * 同步实现可直接阻塞写屏；DMA 实现在此启动传输，并在 ui_display_port_wait() 等待完成。
     * 若使用 LVGL 的双缓冲 / DMA，请在 lv_disp_drv_t.flush_cb 中调用 LVGL 的 lv_disp_flush_ready()。
     */
}

void ui_display_port_wait(void)
{
    /* TODO: 等待 DMA 完成（同步刷新可留空）。 */
}

void ui_touch_port_init(void)
{
    /* TODO: 初始化实际触摸芯片（I2C / SPI / ADC 等）。 */
}

bool ui_touch_port_read(ui_touch_point_t * point)
{
    if(point == NULL) return false;
    /* TODO: 读取实际触摸芯片，将坐标转换到 ${ctx.width} x ${ctx.height} 后返回 true。
     * 当前占位：始终报告无触摸，避免伪造硬件输入。
     */
    point->x = 0;
    point->y = 0;
    point->pressed = false;
    return false;
}

uint8_t ui_touch_port_read_multi(ui_touch_point_t * points, uint8_t max_points)
{
    (void)points;
    (void)max_points;
    /* TODO: 如触摸芯片支持多点，可在此填充最多 max_points 个触点并返回数量。 */
    return 0;
}
`;
}

export function generateLvConfExample(ctx: GenContext): string {
  return `/**
 * lv_conf.h 关键配置片段（LVGL 8.3.x）
 * 请基于 LVGL 8.3 官方 lv_conf_template.h 创建 lv_conf.h，并确保以下选项与生成代码匹配。
 */
#ifndef LV_CONF_H
#define LV_CONF_H

#include <stdint.h>

#define LV_COLOR_DEPTH 16        /* 生成代码按 16 位 RGB565 输出图片与颜色 */
#define LV_COLOR_16_SWAP 0       /* 图片数据按小端 RGB565 生成；如你的屏幕需要字节交换请同步修改并重新验证 */
#define LV_COLOR_SCREEN_TRANSP 0

#define LV_MEM_CUSTOM 0
#define LV_MEM_SIZE (48U * 1024U) /* 视页面数量与屏幕尺寸调整；仅 UI 对象本身通常需 16~48 KB，不含显示缓冲与图片 */

#define LV_DISP_DEF_REFR_PERIOD 30
#define LV_INDEV_DEF_READ_PERIOD 30
#define LV_TICK_CUSTOM 1
/* 示例：STM32 HAL 的 1ms 节拍。若使用 FreeRTOS 请改为 xTaskGetTickCount 等。 */
#define LV_TICK_CUSTOM_INCLUDE "stm32f4xx_hal.h" /* TODO: 替换为你的主控 HAL 头文件 */
#define LV_TICK_CUSTOM_SYS_TIME_EXPR (HAL_GetTick())

#define LV_USE_LOG 1
#define LV_LOG_LEVEL LV_LOG_LEVEL_WARN
#define LV_LOG_PRINTF 0

#define LV_DRAW_COMPLEX 1        /* 圆角、阴影、弧线、透明效果需要 */

#define LV_FONT_MONTSERRAT_14 1  /* 默认字体 */
#define LV_FONT_DEFAULT &lv_font_montserrat_14
#define LV_USE_FONT_COMPRESSED 0 /* 生成字体为未压缩 4bpp 位图 */
#define LV_SPRINTF_USE_FLOAT 1  /* 数值控件与浮点变量绑定使用 %.1f 等格式，必须为 1，否则文本会丢失小数 */

#define LV_USE_LABEL 1
#define LV_USE_BTN 1
#define LV_USE_IMG 1
#define LV_USE_SWITCH 1
#define LV_USE_SLIDER 1
#define LV_USE_BAR 1
#define LV_USE_ARC 1
#define LV_USE_CHECKBOX 1
#define LV_USE_DROPDOWN 1
#define LV_USE_CHART 1
#define LV_USE_TEXTAREA 1
#define LV_USE_KEYBOARD 1
#define LV_USE_TABLE 1             /* 表格控件 table */
#define LV_USE_CALENDAR 1          /* 日历控件 calendar */
#define LV_USE_CALENDAR_HEADER_ARROW 1
#define LV_USE_CALENDAR_HEADER_DROPDOWN 1
#define LV_USE_QRCODE 1            /* 二维码控件 qrcode（依赖 LVGL 内置 qrcode 库） */
#define LV_USE_ROLLER 1            /* 滚轮选择控件 roller */
#define LV_USE_LIST 1              /* 列表控件 list */
#define LV_USE_MENU 1              /* 多级菜单控件 menu（样式依赖 LV_USE_THEME_DEFAULT 1） */

#define LV_USE_THEME_DEFAULT 1
#define LV_THEME_DEFAULT_DARK 1

#endif /* LV_CONF_H */
/* 设计分辨率: ${ctx.width} x ${ctx.height}，RGB565。以上为最小配置参考，完整配置请以 LVGL 8.3 模板为准。 */
`;
}

function countChars(s: string): number {
  return Array.from(s).length;
}

export function generateReadme(ctx: GenContext, stats: ExportStats, warnings: ExportWarning[]): string {
  const pagesList = ctx.pages.map((p) => `- \`screens/screen_${p.key}.c\` → 页面「${p.page.name}」（${p.page.widgets.length} 个控件）`).join('\n');
  const varsList = ctx.vars.length
    ? ctx.vars.map((v) => `- \`${v.cName}\`（${v.variable.type}，初始值 ${JSON.stringify(v.variable.initial)}${v.variable.unit ? '，单位 ' + v.variable.unit : ''}）→ setter: \`${v.setterName}()\``).join('\n')
    : '- 本工程未定义全局变量';
  const funcs = collectCalledFunctions(ctx);
  const warnBlock = warnings.length ? warnings.map((w) => `- ${w.message}`).join('\n') : '- 无警告';
  const funcBlock = funcs.length
    ? funcs.map((f) => `- \`void ${f}(void);\` —— 在 \`ui_user.c\` 中实现真实硬件逻辑；若未实现，\`ui_user_weak.c\` 提供空桩以保证可编译链接。`).join('\n')
    : '- 本工程事件未调用自定义 C 函数';

  return `# ${ctx.project.name} — TouchUI Studio 导出工程

> 生成器：TouchUI Studio 1.3 · 目标 GUI 库：**LVGL 8.3.x** · 目标屏幕：**${ctx.width} × ${ctx.height}，RGB565**
> 本工程由设计器根据工程 JSON 自动生成，核心自动生成文件请勿手动编辑（重新导出会覆盖）；用户逻辑请写在 \`ui_user.c\` / \`ui_user.h\` 中。

## 1. 目录结构

\`\`\`
TouchUI/
├── ui.c / ui.h                  UI 初始化入口 ui_init()、页面缓存与导航
├── ui_theme.h                   当前设计令牌主题对应的颜色宏（用户代码可引用）
├── ui_events.c / ui_events.h    事件回调分发、动作执行、数字键盘输入
├── ui_variables.c / .h          全局变量、setter、双向绑定与同步
${hasFlows(ctx) ? '├── ui_flows.c / ui_flows.h      逻辑流程（节点画布）生成的节点函数与定时器\n' : ''}${hasReplay(ctx) ? '├── ui_replay.c / ui_replay.h    表达式脚本（expr）与 CSV 序列（csv）回放定时器\n' : ''}${hasComm(ctx) ? '├── ui_comm.c / ui_comm.h        通信映射表与 Modbus RTU/TCP 帧编解码（不含硬件驱动）\n' : ''}├── ui_user.c / ui_user.h        用户硬件逻辑扩展（导出时保留工程中保存的用户代码）
├── ui_user_weak.c               事件调用但用户未实现函数的弱符号空桩（按需生成）
├── screens/                     每个页面独立的 C 文件
${ctx.fonts.map((f) => `├── fonts/${f.symbol}.c`).join('\n')}${ctx.fonts.length ? '\n' : ''}${ctx.project.assets.filter((a) => a.kind === 'image').map((a) => `├── images/${ctx.imageSymbols.get(a.id)}.c`).join('\n')}${ctx.project.assets.some((a) => a.kind === 'image') ? '\n' : ''}├── port/                        显示/触摸移植适配接口与模板
└── README.md
\`\`\`

## 2. 页面与控件清单

${pagesList}

## 3. 全局变量

${varsList}

## 4. 硬件适配（必须先读）

**本导出工程没有绑定任何具体主控、LCD 控制器或触摸芯片，也没有在真实开发板上验证。**
正点原子 ALIENTEK 4.3 寸 TFTLCD 模块存在不同批次/控制器版本，请以你手里模块的原理图和厂商例程为准确认 LCD 驱动 IC、触摸 IC、接口（FSMC / SPI / RGB）与主控型号。

移植步骤（与 MCU 解耦）：

1. 复制 \`port/\` 到你的固件工程，把 \`port/ui_port_template.c\` 中的 \`ui_display_port_flush()\` 对接你的 LCD 写区域函数；\`ui_touch_port_read()\` 对接触摸芯片读取函数。坐标保持 ${ctx.width} × ${ctx.height} 方向，与设计一致。
2. 在 \`lv_conf.h\` 中设置 \`LV_COLOR_DEPTH 16\`、\`LV_COLOR_16_SWAP 0\`、\`LV_DRAW_COMPLEX 1\`，并启用本工程使用的控件（参见 \`port/lv_conf.example.h\`）。生成图片为小端 RGB565；如果你的 LCD 需要高字节在前，请调整 LVGL 的字节交换设置并在实机上复核颜色。
3. 在应用入口按顺序初始化：\`lv_init()\` → 配置 1 ms tick → \`lv_disp_drv_register()\`（flush_cb 中调用 \`ui_display_port_flush()\` 并在完成后 \`lv_disp_flush_ready()\`）→ \`lv_indev_drv_register()\`（读取 \`ui_touch_port_read()\`，类型 \`LV_INDEV_TYPE_POINTER\`）→ \`ui_port_log\` 可选 → **\`ui_init()\`**。
4. 主循环中周期性调用 \`lv_timer_handler()\`（例如每 5~10 ms 或由定时器触发），保证 \`lv_tick_get()\` 正常递增。
5. 上电顺序建议：先初始化 LCD/触摸，再注册 LVGL 显示/输入驱动，最后调用 \`ui_init()\`；不要在 \`ui_init()\` 之前调用 \`lv_init()\` 之外的 LVGL 对象 API。

> 说明：\`ui_init()\` 只负责变量初始化、用户初始化钩子与加载启动页面，不会调用 \`lv_init()\`，也不会配置时钟/GPIO，避免把任何主控型号写死。

## 5. 集成到 Keil MDK / STM32CubeIDE / VS Code + ARM GCC

- **VS Code + ARM GCC（已验证的交叉编译方式见仓库测试脚本）**：把 \`TouchUI/ui_config\` 风格的头文件目录、\`lvgl\` 源目录加入编译；由 CubeMX 生成 HAL 工程后，把本目录的 \`.c\` 与 \`port/ui_port_template.c\` 加入源文件列表。为减少 Flash，可在链接选项中开启 \`-ffunction-sections -fdata-sections -Wl,--gc-sections\`（Keil 对应 \`--split_sections\` / \`--remove\`）。
- **Keil MDK**：新建或打开工程，在 Options → C/C++ 的 Include Paths 中加入 LVGL 根目录与 \`TouchUI\` 根目录；将 \`.c\` 文件按组加入工程；源文件编码选择 UTF-8（\`ui_events.c\` 等包含中文界面文字）；确认 MicroLIB 或标准 C 库支持 \`snprintf\`。
- **STM32CubeIDE**：把本文件夹链接/复制到工程 \`Core/Src/ui\` 或作为 source folder；确保包含路径；工程编码 UTF-8；检查 \`lv_conf.h\` 位于 include path。
- 三者的本质相同：编译 LVGL 8.3 源码 + 本目录 C 文件 + 你的显示/触摸适配实现，并在合适时机调用 \`ui_init()\`。具体 MCU 启动文件、链接脚本和 LCD 初始化请使用你的板卡 BSP。

## 6. 设计令牌、自动布局与扩展能力（1.1 新增）

- **设计令牌主题**：当前主题「${ctx.project.themes?.find((t) => t.id === ctx.project.activeThemeId)?.name ?? '默认'}」的令牌已解析为静态色值写入生成的控件样式；\`ui_theme.h\` 提供 \`UI_COLOR_PRIMARY\` 等宏，供 \`ui_user.c\` 复用。导出文件不包含多主题切换运行时代码，切换主题后需重新导出。
- **容器自动布局**：启用了 Flex 的 Panel 生成 \`lv_obj_set_flex_flow\` / \`lv_obj_set_flex_align\`；启用 Grid 的 Panel 生成 \`lv_obj_set_grid_dsc_array\` 与 \`lv_obj_set_grid_cell\`（按列数均分 \`LV_GRID_FR(1)\`）。子控件尺寸仍取属性面板中的宽高，不使用 \`LV_SIZE_CONTENT\`。
- **新控件**：table 使用 \`lv_table\`、calendar 使用 \`lv_calendar\` + \`lv_calendar_header_arrow_create\`、qrcode 使用 \`lv_qrcode\`（二维码边长取控件宽高较小值，范围 21~320 px）、roller 使用 \`lv_roller\`、list 使用 \`lv_list\`。需在 \`lv_conf.h\` 中启用对应 \`LV_USE_*\`（见 \`port/lv_conf.example.h\`）。
${hasFlows(ctx) ? '- **逻辑流程**：\`ui_flows.c\` 中每个节点对应一个 C 函数，连线决定后继调用；执行深度上限 64 防止循环连线；定时器节点使用 \`lv_timer\`，延时节点使用一次性 \`lv_timer\`（\`repeat_count = 1\`）。\n' : ''}${hasReplay(ctx) ? '- **变量回放**：表达式脚本变量由 \`ui_replay.c\` 中 10 ms 定时器推进的 \`ui_replay_t\`（秒）计算；CSV 变量按 \`intervalMs\` 回放采样点。表达式仅支持白名单函数（sin/cos/tan/abs/floor/ceil/round/sqrt/min/max/pow）与变量 \`t\`、\`pi\`，导出时已校验。\n' : ''}${hasComm(ctx) ? '- **通信映射**：\`ui_comm.c\` 输出变量寄存器对照表、Modbus RTU/TCP 请求帧构造、CRC16、响应解析与缩放应用；**不包含串口/网口/CAN 驱动与实际收发**，UART/CAN 协议帧需用户自行实现。\n' : ''}${hasShapes(ctx) ? '- **矢量图形控件（shape，1.2 新增）**：矩形 / 圆角矩形直接使用 LVGL 对象样式（支持圆角、边框、阴影）；椭圆、三角形、菱形、星形、六边形、箭头、直线与自定义多边形使用透明对象 + \`LV_EVENT_DRAW_MAIN\` 绘制回调，通过 \`lv_draw_polygon\` 填充、\`lv_draw_line\` 描边，**不额外占用绘制缓冲**。顶点在设计器内归一化到 0..1 并按旋转角旋转，运行时乘以对象实际宽高，对象尺寸改变时图形自动缩放。\n  - LVGL 8.3 的 \`lv_draw_polygon\` 源码注释明确“Only convex polygons are supported”，且其内部同时激活的线段掩码数量受 \`_LV_MASK_MAX_NUM\`（16）限制（顶点过多会触发掩码越界）。因此导出时：**顶点数 ≤ 8 的凸多边形单次绘制；凹多边形（星形、心形、闪电、标注框、齿轮等）以及顶点数 > 8 的凸多边形（如 32 段椭圆）由耳切法自动剖分为若干三角形后逐个填充**，每个三角形仅 3 条边掩码。半透明填充时三角形公共边可能因抗锯齿叠加出现极细接缝，建议此类图形使用不透明填充；顶点越多，每帧 \`lv_draw_polygon\` 调用次数越多，在低主频 MCU 上请控制复杂图形数量与顶点数。\n  - 矩形 / 圆角矩形不支持旋转（LVGL 8.3 不能旋转带样式的对象），旋转仅对多边形 / 线段 / 箭头生效。\n  - 自定义图形库保存在工程 JSON 的 \`customShapes\` 中，从扩展中心“插入到画布”后生成 \`shape\` 控件（\`shapeKind: "polygon"\` 或 \`"line"\`）。\n' : ''}${hasMenus(ctx) ? '- **多级菜单控件（menu，1.3 新增）**：使用 LVGL 8.3 的 \`lv_menu\`。根页面与每级子页面分别由 \`lv_menu_page_create(menu, title)\` 创建，页面标题由 \`lv_menu\` 自动显示在主区域顶部标题栏；每个菜单项是一个 \`lv_menu_cont_create(page)\` 容器，内部用 \`lv_label_create\` 显示文本（含子项的条目右侧附加 \`">"\` 箭头）。有子项的条目通过 \`lv_menu_set_load_page_event(menu, cont, child_page)\` 在点击时加载子页面；顶部返回按钮由 \`lv_menu\` 自动管理（历史栈深度 ≥ 2 时显示，启用根页面返回按钮后根层也显示）。无子项的叶子条目若配置了动作（跳转页面 / 返回上一页 / 设置变量 / 调用 C 函数），会绑定到 \`ui_events.c\` 的事件分发执行；「无动作」条目仅保留点击态。**需在 \`lv_conf.h\` 中开启 \`LV_USE_MENU 1\`**，并保持 \`LV_USE_THEME_DEFAULT 1\` 以获得菜单默认样式（否则菜单项/标题无默认外观，需要在 \`ui_user.c\` 中自行添加样式）。菜单标题与条目文字使用控件绑定的字体（\`lv_obj_set_style_text_font(menu, ...)\` 向下继承），默认字体不含中文时请绑定导入的中文字体；自定义字体生成时会额外包含返回按钮图标所需的 \`LV_SYMBOL_LEFT\` 字形。\n  - \`lv_menu\` 不包含侧边栏（\`lv_menu_set_sidebar_page\`）与图标/勾选标记；每个子页面及条目对象都占用 LVGL 堆内存，设计器限制最多 6 级嵌套、64 个条目，低内存 MCU 建议精简菜单层级。\n' : ''}
## 7. 用户代码保护（重新导出不覆盖）

自动生成文件：\`ui.c/h\`、\`ui_theme.h\`、\`ui_events.c/h\`、\`ui_variables.c/h\`、\`ui_flows.c/h\`（按需）、\`ui_replay.c/h\`（按需）、\`ui_comm.c/h\`（按需）、\`screens/*\`、\`images/*\`、\`fonts/*\`、\`ui_user_weak.c\`、\`port/*\`。
用户文件：**\`ui_user.c\` 与 \`ui_user.h\`**。TouchUI Studio 把这两个文件的内容保存在工程 JSON 中并原样导出；重新导出前请把你在外部 IDE 修改过的 \`ui_user.c/h\` 通过界面的「用户代码」面板导入/保存，生成器会做差异提示后再写入 ZIP，不会用模板覆盖工程中已有的用户代码。

本工程事件与流程中引用的用户 C 函数（统一 \`void func(void)\` 签名）：

${funcBlock}

## 8. 资源、Flash 与 RAM 估算

| 项目 | 数值 | 说明 |
|---|---:|---|
| 页面 / 控件 / 变量 / 事件 | ${stats.pageCount} / ${stats.widgetCount} / ${stats.variableCount} / ${stats.eventCount} | 来自工程 JSON |
| 图片资源 | ${stats.imageCount} 个，${formatBytes(stats.imageBytes)} | RGB565（2 B/像素）或 RGB565+Alpha（3 B/像素）原始位图字节数 |
| 字体资源 | ${stats.fontCount} 个，${formatBytes(stats.fontBytes)} | 4bpp 位图 + glyph 描述 + cmap；按实际使用字符裁剪（ASCII 95 固定 + 实际非 ASCII 字符） |
| 导出文件总大小 | ${formatBytes(stats.totalBytes)} | ZIP 内文本文件（C 源文件编码后）总字节数，不等同于 Flash 占用 |
| 预计 Flash（程序 + 只读资源） | ${formatBytes(stats.flashEstimate)} | 资源字节 + 生成的 C 代码编译后粗略估算 + LVGL 库（约 120~260 KB，随配置变化）；实际以 map 文件为准 |
| 预计运行 RAM（增量） | ${formatBytes(stats.ramEstimate)} | 字体缓存约 72 B/字体 + lv_font 结构 + 变量缓冲（字符串 48 B/个）+ 控件对象粗略估算；**不含**显示缓冲（LVGL draw buffer，通常 ≥ ${Math.ceil(ctx.width * 40 * 2 / 1024)} KB 行缓冲）与图片解码缓冲 |

估算依据：图片按像素字节精确计算；字体按生成的位图字节 + 字形描述 12 B/字 + cmap 2 B/字符 + 缓存 72 B 计算；每个 LVGL 控件对象及其样式/子对象按约 200~400 B 估算。Flash/RAM 均会在不同 LVGL 配置与编译器优化下变化，请以最终链接 map 文件为准。TouchUI 仅做工程级提示，不承诺与实机完全一致。

## 9. 生成时警告

${warnBlock}

## 10. 验证范围与限制（如实说明）

- 本生成器按 LVGL 8.3 API 生成代码；仓库验证脚本使用真实 LVGL 8.3.11 源码在主机 GCC 下编译、链接并运行冒烟测试，并使用 ARM GCC 交叉编译验证语法与可移植性。
- 未在正点原子 4.3 寸 TFTLCD 实机上运行验证；显示/触摸驱动、时序、FSMC/SPI/RGB 配置、DMA 与内存布局需由你在真实硬件上完成并验证。
- 数字键盘依赖 \`lv_textarea\`，每次按键触发 \`LV_EVENT_VALUE_CHANGED\`；导出字符含中文时请使用 UTF-8 编码保存源文件。
- 字体由浏览器 Canvas 光栅化生成 4bpp LVGL 原生格式，不是官方 lv_font_conv 的压缩格式；对于复杂文字排版/连字（阿拉伯文等）不做支持。
- 图片按像素转换时采用浏览器 Canvas 缩放；SVG 先栅格化，GIF 仅取首帧。
- 默认 LVGL 字体不含中文字形；中文界面请在工程中导入 TTF/OTF 并绑定到控件。若所选字体缺少界面文字/事件文本/流程文本中的某些字符，导出时会在「生成时警告」中列出被跳过的字符。
- 1.1 新增能力（新控件、Flex/Grid 自动布局、流程节点、表达式/CSV 回放、Modbus 编解码、设计令牌）已在本仓库真实 LVGL 8.3.11 主机编译与运行时测试中验证；通信层只验证帧编解码，不验证真实串口/网口/CAN 时序与电气层，需在实机上验证。\n- 1.2 新增的矢量图形控件已在真实 LVGL 8.3.11 主机编译与运行时测试中验证（含凸多边形填充与凹多边形三角剖分渲染结果）；图形为矢量绘制，开启 \`LV_DRAW_COMPLEX 1\` 即可，不需要额外 \`LV_USE_*\` 配置。\n- 1.3 新增的多级菜单控件（\`lv_menu\`）已在真实 LVGL 8.3.11 主机编译与运行时测试中验证（多级页面切换、返回按钮、标题同步、条目动作与根返回按钮行为）；\`lv_menu\` 依赖 \`LV_USE_MENU 1\` 与默认主题样式，未在实机上验证视觉细节与内存占用。\n- 本工程导出时统计：页面 ${stats.pageCount}，控件 ${stats.widgetCount}，事件 ${stats.eventCount}，变量 ${stats.variableCount}。
`;
}

export function generateCoreFiles(
  ctx: GenContext,
  images: GeneratedImage[],
  fonts: GeneratedFont[],
): { files: ExportFile[]; warnings: ExportWarning[] } {
  const files: ExportFile[] = [];
  const warnings: ExportWarning[] = [];

  files.push({ path: 'TouchUI/ui.h', content: generateUiH(ctx) });
  files.push({ path: 'TouchUI/ui.c', content: generateUiC(ctx) });
  files.push({ path: 'TouchUI/ui_theme.h', content: generateThemeH(ctx) });
  files.push({ path: 'TouchUI/ui_events.h', content: generateEventsH() });
  files.push({ path: 'TouchUI/ui_events.c', content: generateEventsC(ctx) });
  files.push({ path: 'TouchUI/ui_variables.h', content: generateVariablesH(ctx) });
  files.push({ path: 'TouchUI/ui_variables.c', content: generateVariablesC(ctx) });
  if (hasFlows(ctx)) {
    files.push({ path: 'TouchUI/ui_flows.h', content: generateFlowsH(ctx) });
    files.push({ path: 'TouchUI/ui_flows.c', content: generateFlowsC(ctx) });
  }
  if (hasReplay(ctx)) {
    files.push({ path: 'TouchUI/ui_replay.h', content: generateReplayH() });
    files.push({ path: 'TouchUI/ui_replay.c', content: generateReplayC(ctx) });
  }
  if (hasComm(ctx)) {
    files.push({ path: 'TouchUI/ui_comm.h', content: generateCommH(ctx) });
    files.push({ path: 'TouchUI/ui_comm.c', content: generateCommC(ctx) });
  }

  const userC = ctx.project.userCode?.c ?? '';
  const userH = ctx.project.userCode?.h ?? '';
  files.push({ path: 'TouchUI/ui_user.c', content: userC });
  files.push({ path: 'TouchUI/ui_user.h', content: userH });

  const weak = generateUserWeakC(ctx);
  if (weak) files.push({ path: 'TouchUI/ui_user_weak.c', content: weak });

  for (const [path, content] of generatePages(ctx)) files.push({ path: `TouchUI/${path}`, content });

  for (const img of images) files.push({ path: `TouchUI/${img.fileName}`, content: img.content });
  for (const font of fonts) files.push({ path: `TouchUI/${font.fileName}`, content: font.content });

  files.push({ path: 'TouchUI/port/ui_port.h', content: generatePortH() });
  files.push({ path: 'TouchUI/port/ui_display_port.h', content: generateDisplayPortH() });
  files.push({ path: 'TouchUI/port/ui_touch_port.h', content: generateTouchPortH() });
  files.push({ path: 'TouchUI/port/ui_port_template.c', content: generatePortTemplateC(ctx) });
  files.push({ path: 'TouchUI/port/lv_conf.example.h', content: generateLvConfExample(ctx) });

  for (const w of defaultFontWarnings(ctx.project)) warnings.push({ level: 'warn', message: w });
  for (const f of fonts) {
    if (f.skippedChars.length) {
      warnings.push({ level: 'warn', message: `字体 ${f.fileName} 不支持以下字符，已跳过：${f.skippedChars.slice(0, 20).join('')}${f.skippedChars.length > 20 ? '…' : ''}` });
    }
  }

  return { files, warnings };
}

export function computeStats(ctx: GenContext, files: ExportFile[], images: GeneratedImage[], fonts: GeneratedFont[]): ExportStats {
  const encoder = new TextEncoder();
  let totalBytes = 0;
  let sourceBytes = 0;
  for (const f of files) {
    const n = typeof f.content === 'string' ? encoder.encode(f.content).length : f.content.byteLength;
    totalBytes += n;
    if (f.path.endsWith('.c') || f.path.endsWith('.h')) sourceBytes += n;
  }
  const imageBytes = images.reduce((n, i) => n + i.bytes, 0);
  const fontBytes = fonts.reduce((n, f) => n + f.flashBytes, 0);
  const widgetCount = ctx.widgets.length;
  const eventCount = Array.from(ctx.eventIds.keys()).length;
  const stringVars = ctx.vars.filter((v) => v.variable.type === 'string').length;
  // 粗略工程估算：只读资源 + 生成 C 代码编译后的指令/常量（约 0.55 系数）+ LVGL 库基线
  const flashEstimate = Math.round(imageBytes + fontBytes + sourceBytes * 0.35 + 140 * 1024);
  const ramEstimate = Math.round(fonts.length * 96 + ctx.vars.length * 4 + stringVars * 48 + widgetCount * 280 + ctx.pages.length * 24);
  return {
    totalBytes, imageCount: images.length, imageBytes, fontCount: fonts.length, fontBytes,
    widgetCount, pageCount: ctx.pages.length, eventCount, variableCount: ctx.vars.length,
    sourceBytes, flashEstimate, ramEstimate,
  };
}

export { generateEventsC, generateEventsH, generatePages, generateVariablesC, generateVariablesH };
export { generateFlowsC, generateFlowsH, generateReplayC, generateReplayH, generateCommC, generateCommH };
export { countChars };
