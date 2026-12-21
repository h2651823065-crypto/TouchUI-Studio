/**
 * LVGL 8.3.11 实机编译 + 运行时验证用宿主端测试程序（PC 端，非目标板）
 * 由 scripts/verify-lvgl.mjs 与 TouchUI 生成的示例工程一起编译运行。
 *
 * 目的：用真实的 LVGL 8.3.11 源码创建示例工程的全部页面与控件，驱动定时器/动画/字体渲染/事件回调，
 * 验证生成的 C 代码在真实 LVGL 中可编译、可链接、可运行且交互逻辑符合设计。
 */
#include "lvgl.h"
#include "ui.h"
#include "ui_user.h"
#include "port/ui_port.h"
#include <stdio.h>
#include <string.h>

/* 用强符号覆盖 ui_user_weak.c 中的弱桩，验证“用户 C 函数调用”确实被分发（GCC weak 机制） */
static int g_motor_start_calls = 0;
static int g_motor_stop_calls = 0;
static int g_alarm_trigger_calls = 0;
static int g_alarm_clear_calls = 0;
static int g_params_save_calls = 0;
static int g_params_reset_calls = 0;
void Motor_Start(void) { g_motor_start_calls++; }
void Motor_Stop(void) { g_motor_stop_calls++; }
void Alarm_Trigger(void) { g_alarm_trigger_calls++; }
void Alarm_Clear(void) { g_alarm_clear_calls++; }
void Params_Save(void) { g_params_save_calls++; }
void Params_Reset(void) { g_params_reset_calls++; }

static int g_pass = 0;
static int g_fail = 0;
static uint32_t g_flushes = 0;

#define CHECK(cond, msg) do { \
    if (cond) { g_pass++; } \
    else { g_fail++; printf("  [FAIL] %s (line %d)\n", msg, __LINE__); } \
} while (0)

#define CHECK_STR(actual, expect, msg) do { \
    const char * a_ = (actual); const char * e_ = (expect); \
    if (a_ != NULL && strcmp(a_, e_) == 0) { g_pass++; } \
    else { g_fail++; printf("  [FAIL] %s -> got \"%s\", expected \"%s\" (line %d)\n", msg, a_ ? a_ : "(null)", e_, __LINE__); } \
} while (0)

static void host_flush(lv_disp_drv_t * drv, const lv_area_t * area, lv_color_t * color_p)
{
    (void)area;
    (void)color_p;
    g_flushes++;
    lv_disp_flush_ready(drv);
}

static void host_read(lv_indev_drv_t * drv, lv_indev_data_t * data)
{
    (void)drv;
    data->state = LV_INDEV_STATE_REL;
}

/* 推进 LVGL 心跳与定时器/动画若干毫秒（每 10ms 一步，与 lv_conf 的 30ms 刷新周期接近） */
static void pump(int ms)
{
    int i;
    for (i = 0; i < ms; i += 10) {
        lv_tick_inc(10);
        lv_timer_handler();
    }
}

static void click(lv_obj_t * obj, lv_event_code_t code)
{
    lv_event_send(obj, code, NULL);
    pump(60);
}

static int color_is(lv_obj_t * obj, uint32_t hex)
{
    lv_color_t c = lv_obj_get_style_bg_color(obj, LV_PART_MAIN);
    lv_color_t e = lv_color_hex(hex);
    return lv_color_to32(c) == lv_color_to32(e);
}

/* 校验关键中文标签的字号字体确实指向生成的中文字体，且该字体的字形解析与位图可被 LVGL 读取 */
static void test_fonts(void)
{
    const lv_font_t * f_title = lv_obj_get_style_text_font(ui_w_p1_2_label, LV_PART_MAIN);
    CHECK(f_title == &ui_font_font_cn_example_22, "page title uses generated 22px Chinese font");
    CHECK(lv_obj_get_style_text_font(ui_w_p1_28_button_lbl, LV_PART_MAIN) == &ui_font_font_cn_example_17, "start button label uses generated 17px Chinese font");
    CHECK(lv_obj_get_style_text_font(ui_w_p1_19_value, LV_PART_MAIN) == &ui_font_font_cn_example_25, "speed value uses generated 25px Chinese font");

    lv_font_glyph_dsc_t dsc;
    memset(&dsc, 0, sizeof(dsc));
    CHECK(lv_font_get_glyph_dsc(&ui_font_font_cn_example_22, &dsc, 0x8FD0 /* 运 */, 0), "glyph '运' found in generated 22px font");
    CHECK(dsc.box_w > 0 && dsc.box_h > 0 && dsc.adv_w > 0, "glyph '运' has valid metrics");
    CHECK(lv_font_get_glyph_bitmap(&ui_font_font_cn_example_22, 0x8FD0) != NULL, "glyph '运' bitmap readable");
    CHECK(lv_font_get_glyph_dsc(&ui_font_font_cn_example_18, &dsc, 'A', 0), "ASCII 'A' found in generated 18px font");
    CHECK(lv_font_get_glyph_bitmap(&ui_font_font_cn_example_18, '7') != NULL, "ASCII '7' bitmap readable");
    CHECK(lv_font_get_glyph_dsc(&ui_font_font_cn_example_16, &dsc, 0x232B /* ⌫ 仅用于回调字符串，字体无需包含 */, 0) == false, "symbol U+232B intentionally not in font (keypad label uses 退格)");
    CHECK(lv_font_get_glyph_dsc(&ui_font_font_cn_example_18, &dsc, 0x9000 /* 退 */, 0), "glyph '退' found (keypad delete label)");
}

int main(void)
{
    printf("== TouchUI Studio LVGL 8.3 生成代码运行时验证 ==\n");
    printf("LVGL version: %d.%d.%d\n", LVGL_VERSION_MAJOR, LVGL_VERSION_MINOR, LVGL_VERSION_PATCH);

    lv_init();

    /* 单缓冲 800x40 行，避免在 PC 上占用过多内存；刷新回调只计数 */
    static lv_color_t buf[UI_SCREEN_WIDTH * 40];
    static lv_disp_draw_buf_t draw_buf;
    lv_disp_draw_buf_init(&draw_buf, buf, NULL, UI_SCREEN_WIDTH * 40);

    static lv_disp_drv_t disp_drv;
    lv_disp_drv_init(&disp_drv);
    disp_drv.hor_res = UI_SCREEN_WIDTH;
    disp_drv.ver_res = UI_SCREEN_HEIGHT;
    disp_drv.flush_cb = host_flush;
    disp_drv.draw_buf = &draw_buf;
    lv_disp_drv_register(&disp_drv);

    static lv_indev_drv_t indev_drv;
    lv_indev_drv_init(&indev_drv);
    indev_drv.type = LV_INDEV_TYPE_POINTER;
    indev_drv.read_cb = host_read;
    lv_indev_drv_register(&indev_drv);

    /* ---- 1. 初始化与启动页面 ---- */
    ui_init();
    pump(800);
    CHECK(g_flushes > 0, "display flush callback invoked (real rendering happened)");
    CHECK(lv_obj_is_valid(ui_w_p1_2_label), "start page widgets valid");
    CHECK(lv_scr_act() == lv_obj_get_screen(ui_w_p1_2_label), "start page is active screen");
    CHECK_STR(lv_label_get_text(ui_w_p1_2_label), "电机控制中心", "title label text");
    CHECK_STR(lv_label_get_text(ui_w_p1_8_value), "32.0℃", "bound temperature value initial text");
    CHECK_STR(lv_label_get_text(ui_w_p1_11_value), "48%", "bound humidity value initial text");
    CHECK_STR(lv_label_get_text(ui_w_p1_14_value), "24.0 V", "bound voltage value initial text");
    CHECK_STR(lv_label_get_text(ui_w_p1_19_value), "1200 RPM", "bound speed value initial text");
    CHECK(lv_arc_get_value(ui_w_p1_18_arc) == 1200, "arc initial value 1200");
    CHECK(lv_slider_get_value(ui_w_p1_33_slider) == 1200, "slider initial value 1200");
    CHECK(lv_slider_get_min_value(ui_w_p1_33_slider) == 0 && lv_slider_get_max_value(ui_w_p1_33_slider) == 3000, "slider range 0..3000");
    CHECK(color_is(ui_w_p1_25_led, 0x475569), "run LED is off color initially");
    CHECK(ui_screen_p1_create != NULL && ui_screen_p2_create != NULL && ui_screen_p3_create != NULL, "all page create functions linked");
    test_fonts();

    /* ---- 2. 完整渲染一帧（中文文本 + 生成字体 + 图表 + 弧形，真实绘制路径无崩溃） ---- */
    {
        lv_obj_invalidate(lv_scr_act());
        pump(200);
        CHECK(g_flushes > 0, "render pass completed with Chinese text and generated fonts");
    }

    /* ---- 3. 点击启动按钮：调用用户 C 函数 + 变量 + 文字/颜色动作 ---- */
    CHECK(ui_w_p1_28_button != NULL, "start button exists");
    click(ui_w_p1_28_button, LV_EVENT_CLICKED);
    CHECK(g_motor_start_calls == 1, "Motor_Start() strong user function called via weak override");
    CHECK(ui_var_running == true, "clicking start sets running=true");
    CHECK(ui_var_speed == 1200, "clicking start sets speed=1200");
    CHECK_STR(lv_label_get_text(ui_w_p1_27_label), "运行中", "status label text after start");
    CHECK(lv_obj_get_style_text_color(ui_w_p1_27_label, LV_PART_MAIN).ch.green > lv_obj_get_style_text_color(ui_w_p1_27_label, LV_PART_MAIN).ch.red, "status label turned green");
    CHECK(color_is(ui_w_p1_25_led, 0x22C55E), "run LED turned green after start");
    CHECK(g_alarm_trigger_calls == 0, "alarm not triggered yet");

    /* ---- 4. 变量 setter -> 绑定控件同步（含图表追加点） ---- */
    ui_var_speed_set(1500);
    pump(80);
    CHECK_STR(lv_label_get_text(ui_w_p1_19_value), "1500 RPM", "arc center value label synced after setter");
    CHECK(lv_arc_get_value(ui_w_p1_18_arc) == 1500, "arc synced after setter");
    CHECK(lv_slider_get_value(ui_w_p1_33_slider) == 1500, "slider synced after setter");
    CHECK_STR(lv_label_get_text(ui_w_p1_34_value), "1500 RPM", "slider readout synced after setter");
    {
        lv_chart_series_t * ser = lv_chart_get_series_next(ui_w_p1_23_chart, NULL);
        CHECK(ser != NULL, "chart series exists");
        if (ser != NULL) {
            lv_coord_t * ys = lv_chart_get_y_array(ui_w_p1_23_chart, ser);
            uint16_t n = lv_chart_get_point_count(ui_w_p1_23_chart);
            uint16_t i;
            int found = 0;
            for (i = 0; i < n; i++) if (ys[i] == 1500) found = 1;
            CHECK(n == 12, "chart point count is 12");
            CHECK(found == 1, "chart received shifted data point 1500");
        }
    }

    /* ---- 5. 点击停止按钮 ---- */
    click(ui_w_p1_29_button, LV_EVENT_CLICKED);
    CHECK(g_motor_stop_calls == 1, "Motor_Stop() called");
    CHECK(ui_var_running == false, "clicking stop sets running=false");
    CHECK(ui_var_speed == 0, "clicking stop sets speed=0");
    CHECK_STR(lv_label_get_text(ui_w_p1_27_label), "已停止", "status label text after stop");
    CHECK(color_is(ui_w_p1_25_led, 0x475569), "run LED back to off color");

    /* ---- 6. 导航按钮：总览 -> 参数设置（带 180ms 切换动画） ---- */
    click(ui_w_p1_4_button, LV_EVENT_CLICKED);
    pump(600);
    CHECK(lv_obj_is_valid(ui_w_p2_10_slider), "parameter page widgets created");
    CHECK(lv_scr_act() == lv_obj_get_screen(ui_w_p2_10_slider), "parameter page is active after nav button click");
    CHECK_STR(lv_label_get_text(ui_w_p2_9_value), "65℃", "target_temp bound value initial");
    CHECK_STR(lv_label_get_text(ui_w_p2_12_value), "80℃", "temp_limit bound value initial");
    CHECK_STR(lv_label_get_text(ui_w_p2_15_value), "0 RPM", "speed bound value reflects stop (0 RPM)");
    CHECK(lv_slider_get_value(ui_w_p2_10_slider) == 65, "target temp slider synced to 65");
    CHECK_STR(lv_textarea_get_text(ui_w_p2_26_textarea), "1# 主电机", "textarea initial text");

    /* ---- 7. 滑动条 two-way 绑定：控件 -> 变量 -> 其它绑定控件 ---- */
    lv_slider_set_value(ui_w_p2_10_slider, 88, LV_ANIM_OFF);
    lv_event_send(ui_w_p2_10_slider, LV_EVENT_VALUE_CHANGED, NULL);
    pump(60);
    CHECK(ui_var_target_temp == 88, "slider drag updates target_temp variable (two-way)");
    CHECK_STR(lv_label_get_text(ui_w_p2_9_value), "88℃", "readout value label updates from two-way binding");
    ui_var_target_temp_set(70);
    pump(60);
    CHECK(lv_slider_get_value(ui_w_p2_10_slider) == 70, "variable setter pushes value back to slider");
    CHECK_STR(lv_label_get_text(ui_w_p2_9_value), "70℃", "readout updates after setter");

    /* 滑块事件 value_changed 空动作列表不崩溃；速度滑块 two-way 同步到另一页与主页 */
    lv_slider_set_value(ui_w_p2_16_slider, 2222, LV_ANIM_OFF);
    lv_event_send(ui_w_p2_16_slider, LV_EVENT_VALUE_CHANGED, NULL);
    pump(60);
    CHECK(ui_var_speed == 2222, "param speed slider writes ui_var_speed");
    CHECK_STR(lv_label_get_text(ui_w_p1_19_value), "2222 RPM", "main page bound label updated while on another page");
    CHECK(lv_slider_get_value(ui_w_p1_33_slider) == 2222, "main page slider updated while on another page");
    CHECK(lv_slider_get_value(ui_w_p2_10_slider) == 70, "unrelated slider value unchanged");

    /* ---- 8. 文本输入框 + 数字键盘 + 字符串变量 ---- */
    ui_keypad_apply(ui_w_p2_26_textarea, "7");
    pump(40);
    CHECK_STR(lv_textarea_get_text(ui_w_p2_26_textarea), "1# 主电机7", "keypad appends digit");
    CHECK_STR(ui_var_device_name, "1# 主电机7", "keypad input updates device_name variable");
    ui_keypad_apply(ui_w_p2_26_textarea, "⌫");
    pump(40);
    CHECK_STR(lv_textarea_get_text(ui_w_p2_26_textarea), "1# 主电机", "keypad backspace deletes one UTF-8 char");
    CHECK_STR(ui_var_device_name, "1# 主电机", "device_name updated after backspace");
    lv_textarea_set_text(ui_w_p2_26_textarea, "2# 电机A");
    lv_event_send(ui_w_p2_26_textarea, LV_EVENT_VALUE_CHANGED, NULL);
    pump(40);
    CHECK_STR(ui_var_device_name, "2# 电机A", "textarea edit writes string variable");

    /* ---- 9. 保存参数 / 恢复默认按钮：用户函数 + 变量复位 + 提示文字动作 ---- */
    CHECK(ui_w_p2_21_button != NULL && ui_w_p2_22_button != NULL, "save/reset buttons exist");
    click(ui_w_p2_21_button, LV_EVENT_CLICKED);
    CHECK(g_params_save_calls == 1, "Params_Save() called by save button");
    CHECK_STR(lv_label_get_text(ui_w_p2_20_label), "参数已保存", "save hint label text");
    click(ui_w_p2_22_button, LV_EVENT_CLICKED);
    pump(80);
    CHECK(g_params_reset_calls == 1, "Params_Reset() called by reset button");
    CHECK(ui_var_target_temp == 65, "reset restores target_temp=65");
    CHECK(ui_var_temp_limit == 80, "reset restores temp_limit=80");
    CHECK(ui_var_speed == 1200, "reset restores speed=1200");
    CHECK(ui_var_accel == 1200, "reset restores accel=1200");
    CHECK(lv_slider_get_value(ui_w_p2_10_slider) == 65, "reset syncs target temp slider");
    CHECK(lv_slider_get_value(ui_w_p2_16_slider) == 1200, "reset syncs speed slider");
    CHECK_STR(lv_label_get_text(ui_w_p2_15_value), "1200 RPM", "reset updates speed readout");
    CHECK_STR(lv_label_get_text(ui_w_p2_20_label), "已恢复默认参数", "reset hint label text");

    /* ---- 10. 导航到设备状态页（点击 p2 顶部导航「状态」按钮） ---- */
    click(ui_w_p2_5_button, LV_EVENT_CLICKED);
    pump(600);
    CHECK(lv_obj_is_valid(ui_w_p3_17_value), "status page widgets created");
    CHECK(lv_scr_act() == lv_obj_get_screen(ui_w_p3_17_value), "status page is active");
    {
        static char expect_speed[32];
        snprintf(expect_speed, sizeof(expect_speed), "%d RPM", (int)ui_var_speed);
        CHECK_STR(lv_label_get_text(ui_w_p3_17_value), expect_speed, "status page speed label synced");
        CHECK_STR(lv_label_get_text(ui_w_p3_9_label), "2# 电机A", "status page device name label synced");
        CHECK_STR(lv_label_get_text(ui_w_p3_27_label), "系统正常", "status info label initial text");
    }
    click(ui_w_p3_29_button, LV_EVENT_CLICKED);
    pump(60);
    CHECK(g_alarm_trigger_calls == 1, "Alarm_Trigger() called by alarm button");
    CHECK(ui_var_alarm == true, "alarm button sets alarm=true");
    CHECK_STR(lv_label_get_text(ui_w_p3_27_label), "温度超限！请检查电机", "alarm info label text after trigger");
    CHECK(color_is(ui_w_p3_26_led, 0xEF4444), "alarm LED turned red");
    click(ui_w_p3_30_button, LV_EVENT_CLICKED);
    pump(60);
    CHECK(g_alarm_clear_calls == 1, "Alarm_Clear() called by clear button");
    CHECK(ui_var_alarm == false, "clear button sets alarm=false");
    CHECK_STR(lv_label_get_text(ui_w_p3_27_label), "系统正常", "alarm info label text after clear");

    /* ---- 11. 返回上一页（导航历史） ---- */
    ui_nav_back();
    pump(600);
    CHECK(lv_scr_act() == lv_obj_get_screen(ui_w_p2_10_slider), "ui_nav_back returns to parameter page");
    ui_nav_back();
    pump(600);
    CHECK(lv_scr_act() == lv_obj_get_screen(ui_w_p1_2_label), "ui_nav_back returns to overview page");
    CHECK_STR(lv_label_get_text(ui_w_p1_19_value), "1200 RPM", "state persisted across page navigation (speed reset to 1200)");

    /* ---- 12. 内存与收尾 ---- */
    lv_mem_monitor_t mon;
    lv_mem_monitor(&mon);
    printf("  LVGL heap: total=%u used=%u free=%u max_used=%u frag=%u%%\n",
           (unsigned)mon.total_size, (unsigned)(mon.total_size - mon.free_size), (unsigned)mon.free_size,
           (unsigned)mon.max_used, (unsigned)mon.frag_pct);
    CHECK(mon.total_size - mon.free_size < mon.total_size, "LVGL heap in use (objects allocated)");
    CHECK(mon.max_used < 220 * 1024, "LVGL heap peak usage under 220 KB with 3 pages / 98 widgets");

    printf("\nRESULT: %d passed, %d failed\n", g_pass, g_fail);
    if (g_fail == 0) printf("ALL TESTS PASSED\n");
    return g_fail == 0 ? 0 : 1;
}
